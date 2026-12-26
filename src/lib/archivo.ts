// Archivo de fechas: copia cronograma + pasos + estados a las tablas historico_* y verifica
// que quedó todo antes de permitir limpiar la app (ver supabase/historico-fechas.sql).

import { supabaseClient } from './supabase-client';
import { esErrorTablaInexistente } from './clasificacion';

type Fila = Record<string, unknown> & { id: string; carrera_id?: string };

const trozos = <T,>(lista: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += n) out.push(lista.slice(i, i + n));
  return out;
};

// Trae TODAS las filas de una tabla para unos carrera_id (Supabase limita a 1000 por consulta)
async function traerPorCarreras(tabla: string, ids: string[], tolerarFaltante = false): Promise<Fila[]> {
  const todas: Fila[] = [];
  for (const grupo of trozos(ids, 40)) {
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabaseClient.from(tabla).select('*').in('carrera_id', grupo).range(desde, desde + 999);
      if (error) {
        if (tolerarFaltante && esErrorTablaInexistente(error)) return [];
        throw new Error(`${tabla}: ${error.message}`);
      }
      todas.push(...((data || []) as Fila[]));
      if (!data || data.length < 1000) break;
    }
  }
  return todas;
}

async function contar(tabla: string, ids: string[]): Promise<number> {
  let total = 0;
  for (const grupo of trozos(ids, 40)) {
    const { count, error } = await supabaseClient.from(tabla).select('id', { count: 'exact', head: true }).in('carrera_id', grupo);
    if (error) throw error;
    total += count || 0;
  }
  return total;
}

export interface ResumenArchivo { categorias: number; pasos: number; estados: number }

// Copia (sin borrar nada) todo lo de una fecha al histórico y verifica los conteos.
export async function archivarFecha(fecha: string, etiqueta: string): Promise<ResumenArchivo> {
  const { data: cron, error: eC } = await supabaseClient.from('cronograma').select('*').eq('fecha', fecha);
  if (eC) throw new Error('cronograma: ' + eC.message);
  const categorias = (cron || []) as Fila[];
  if (categorias.length === 0) throw new Error('No hay eventos en esa fecha.');
  const ids = categorias.map((c) => c.id);
  const pasos = await traerPorCarreras('pasos_carrera', ids);
  const estados = await traerPorCarreras('estados_corredor', ids, true);

  const subir = async (tabla: string, filas: Record<string, unknown>[]) => {
    for (const lote of trozos(filas, 400)) {
      const { error } = await supabaseClient.from(tabla).upsert(lote, { onConflict: 'id' });
      if (error) throw new Error(`${tabla}: ${error.message}`);
    }
  };
  await subir('historico_cronograma', categorias.map((c) => ({ id: c.id, fecha_evento: etiqueta, datos: c })));
  await subir('historico_pasos', pasos.map((p) => ({ id: p.id, carrera_id: p.carrera_id, fecha_evento: etiqueta, datos: p })));
  await subir('historico_estados', estados.map((e) => ({ id: e.id, carrera_id: e.carrera_id, fecha_evento: etiqueta, datos: e })));

  // Verificación: lo archivado debe ser igual a lo que hay en vivo
  const [hPasos, hEstados] = [await contar('historico_pasos', ids), await contar('historico_estados', ids)];
  const { count: hCron } = await supabaseClient.from('historico_cronograma').select('id', { count: 'exact', head: true }).in('id', ids);
  if (hCron !== categorias.length || hPasos < pasos.length || hEstados < estados.length) {
    throw new Error(`La verificación falló (categorías ${hCron}/${categorias.length}, pasos ${hPasos}/${pasos.length}). No borres nada.`);
  }
  return { categorias: categorias.length, pasos: pasos.length, estados: estados.length };
}

// ¿Todo lo que hay en vivo para estos eventos ya está en el histórico? (para proteger el borrado)
export async function estadoArchivo(ids: string[]): Promise<{ sinTabla: boolean; faltanCategorias: number; faltanPasos: number }> {
  if (ids.length === 0) return { sinTabla: false, faltanCategorias: 0, faltanPasos: 0 };
  try {
    const { count: hCron, error } = await supabaseClient.from('historico_cronograma').select('id', { count: 'exact', head: true }).in('id', ids);
    if (error) throw error;
    const [vivos, archivados] = [await contar('pasos_carrera', ids), await contar('historico_pasos', ids)];
    return { sinTabla: false, faltanCategorias: Math.max(0, ids.length - (hCron || 0)), faltanPasos: Math.max(0, vivos - archivados) };
  } catch (err) {
    if (esErrorTablaInexistente(err)) return { sinTabla: true, faltanCategorias: ids.length, faltanPasos: 0 };
    throw err;
  }
}
