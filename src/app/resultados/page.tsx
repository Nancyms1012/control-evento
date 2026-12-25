'use client';

// Página OFICIAL de resultados de La Copa.
// - Pública: muestra solo las categorías que el comisario publicó como oficiales (copia fija).
// - Modo comisario (/resultados?staff=1): ve el resultado en vivo de cada categoría y puede
//   publicarlo, actualizarlo o retirarlo.

import { Fragment, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { supabaseClient } from '@/lib/supabase-client';
import {
  clasificar, formatoTiempo, textoDiferencia, esErrorTablaInexistente,
  Clasificacion, EstadoReg, FilaClasif, PasoBase,
} from '@/lib/clasificacion';

interface Carrera {
  id: string;
  tipo: string;
  categoria: string;
  fecha: string;
  hora_salida: string;
  duracion_minutos?: number | null;
  vueltas_totales?: number | null;
}

interface Publicado {
  carrera_id: string;
  publicado_en: string;
  publicado_por?: string | null;
  datos: Clasificacion & { categoria?: string };
}

const fmtFecha = (f: string) => {
  const [a, m, d] = f.split('-');
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${parseInt(d)} de ${meses[parseInt(m) - 1]} de ${a}`;
};

function ResultadosContenido() {
  const staff = useSearchParams().get('staff') === '1';
  const [carreras, setCarreras] = useState<Carrera[]>([]);
  const [fecha, setFecha] = useState('');
  const [pasos, setPasos] = useState<PasoBase[]>([]);
  const [estados, setEstados] = useState<EstadoReg[]>([]);
  const [publicados, setPublicados] = useState<Publicado[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [faltaSql, setFaltaSql] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // 1) Cronograma completo
  useEffect(() => {
    (async () => {
      const { data, error } = await supabaseClient
        .from('cronograma').select('*').order('fecha', { ascending: true }).order('hora_salida', { ascending: true });
      if (error) { setError('No se pudo cargar el cronograma: ' + error.message); setCargando(false); return; }
      const lista = (data || []) as Carrera[];
      setCarreras(lista);
      const fechas = Array.from(new Set(lista.map((c) => c.fecha)));
      if (fechas.length) setFecha(fechas[fechas.length - 1]);
      setCargando(false);
    })();
  }, []);

  const fechas = useMemo(() => Array.from(new Set(carreras.map((c) => c.fecha))), [carreras]);
  const carrerasFecha = useMemo(() => carreras.filter((c) => c.fecha === fecha), [carreras, fecha]);
  const idsFecha = useMemo(() => carrerasFecha.map((c) => c.id), [carrerasFecha]);
  const claveIds = idsFecha.join(',');

  // 2) Datos de la fecha elegida (publicados siempre; pasos y estados solo para el comisario)
  const cargarFecha = useCallback(async () => {
    if (!idsFecha.length) { setPasos([]); setEstados([]); setPublicados([]); return; }
    // Publicados
    const pub = await supabaseClient.from('resultados_publicados').select('*').in('carrera_id', idsFecha);
    if (pub.error) {
      if (esErrorTablaInexistente(pub.error)) setFaltaSql(true); else setError(pub.error.message);
      setPublicados([]);
    } else {
      setFaltaSql(false);
      setPublicados((pub.data || []) as Publicado[]);
    }
    if (!staff) return;
    // Pasos (paginado de 1000 en 1000: Supabase limita cada consulta)
    const todos: PasoBase[] = [];
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabaseClient
        .from('pasos_carrera').select('*').in('carrera_id', idsFecha).order('tiempo_ms', { ascending: true }).range(desde, desde + 999);
      if (error) { setError('No se pudieron cargar los pasos: ' + error.message); break; }
      todos.push(...((data || []) as PasoBase[]));
      if (!data || data.length < 1000) break;
    }
    setPasos(todos);
    const est = await supabaseClient.from('estados_corredor').select('*').in('carrera_id', idsFecha);
    setEstados(est.error ? [] : ((est.data || []) as EstadoReg[]));
  }, [idsFecha, staff]);

  useEffect(() => { cargarFecha(); }, [claveIds, staff]); // eslint-disable-line react-hooks/exhaustive-deps

  const publicadoDe = (id: string) => publicados.find((p) => p.carrera_id === id);
  const vivoDe = (id: string): Clasificacion =>
    clasificar(pasos.filter((p) => p.carrera_id === id), estados.filter((e) => e.carrera_id === id));

  // Lo que se muestra de una categoría: la copia oficial, o (comisario) el resultado en vivo
  const datosDe = (c: Carrera): { clasif: Clasificacion | null; oficial: boolean; publicadoEn?: string } => {
    const p = publicadoDe(c.id);
    if (p) return { clasif: p.datos, oficial: true, publicadoEn: p.publicado_en };
    if (staff) return { clasif: vivoDe(c.id), oficial: false };
    return { clasif: null, oficial: false };
  };

  const publicar = async (c: Carrera) => {
    const vivo = vivoDe(c.id);
    if (!vivo.filas.length) { setAviso('No hay pasos en esta categoría para publicar.'); return; }
    const ya = publicadoDe(c.id);
    if (!confirm(`${ya ? 'Actualizar' : 'Publicar'} como OFICIAL el resultado de ${c.categoria}?\n(${vivo.filas.length} corredores)`)) return;
    const { error } = await supabaseClient.from('resultados_publicados').upsert({
      carrera_id: c.id,
      publicado_en: new Date().toISOString(),
      publicado_por: 'comisario',
      datos: { ...vivo, categoria: c.categoria, tipo: c.tipo, fecha: c.fecha, hora_salida: c.hora_salida },
    }, { onConflict: 'carrera_id' });
    if (error) { setAviso('No se pudo publicar: ' + error.message); return; }
    setAviso(`✓ ${c.categoria} publicada como oficial.`);
    cargarFecha();
  };

  const retirar = async (c: Carrera) => {
    if (!confirm(`¿Retirar la publicación oficial de ${c.categoria}?`)) return;
    const { error } = await supabaseClient.from('resultados_publicados').delete().eq('carrera_id', c.id);
    if (error) { setAviso('No se pudo retirar: ' + error.message); return; }
    setAviso(`${c.categoria}: publicación retirada.`);
    cargarFecha();
  };

  const csvDe = (cs: Carrera[]) => {
    const filasCsv: string[][] = [['Fecha', 'Categoria', 'Pos', 'Dorsal', 'Nombre', 'Equipo', 'Vueltas', 'Tiempo', 'Diferencia']];
    cs.forEach((c) => {
      const d = datosDe(c);
      if (!d.clasif) return;
      d.clasif.filas.forEach((f) => filasCsv.push([
        c.fecha, c.categoria, f.pos != null ? String(f.pos) : '', f.dorsal, f.nombre, f.equipo,
        String(f.vueltas), f.tiempo_ms != null ? formatoTiempo(f.tiempo_ms) : '', textoDiferencia(f),
      ]));
    });
    return filasCsv;
  };
  const descargarCsv = (cs: Carrera[], nombre: string) => {
    const filasCsv = csvDe(cs);
    if (filasCsv.length < 2) { setAviso('No hay resultados oficiales para descargar.'); return; }
    // Separador ; y BOM para que Excel (configuración regional de Costa Rica) lo abra bien con tildes
    const texto = '\uFEFF' + filasCsv.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = nombre; a.click();
    URL.revokeObjectURL(url);
  };

  const tandas = useMemo(() => {
    const mapa = new Map<string, Carrera[]>();
    carrerasFecha.forEach((c) => { const k = c.hora_salida; if (!mapa.has(k)) mapa.set(k, []); mapa.get(k)!.push(c); });
    return Array.from(mapa.entries());
  }, [carrerasFecha]);

  const nOficiales = carrerasFecha.filter((c) => publicadoDe(c.id)).length;

  return (
    <div className="min-h-screen bg-gray-50 p-4 print:bg-white print:p-0">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between mb-6 print:hidden">
          <div>
            <h1 className="text-3xl font-bold text-[#0d2240]">Resultados oficiales</h1>
            <p className="text-gray-600">La Copa · tiempos y clasificaciones por categoría{staff ? ' · modo comisario' : ''}</p>
          </div>
          <Link href="/" className="bg-gray-600 text-white px-4 py-2 rounded-lg hover:bg-gray-700">← Inicio</Link>
        </div>

        {error && <p className="bg-red-50 text-red-700 rounded-lg px-4 py-2 mb-4 print:hidden">{error}</p>}
        {faltaSql && (
          <p className="bg-amber-50 text-amber-800 rounded-lg px-4 py-2 mb-4 print:hidden">
            ⚠ Falta crear las tablas de resultados. Corré <code>supabase/resultados-oficiales.sql</code> en Supabase → SQL Editor.
          </p>
        )}
        {aviso && <p className="bg-blue-50 text-blue-800 rounded-lg px-4 py-2 mb-4 print:hidden">{aviso}</p>}

        {cargando ? (
          <p className="text-center text-gray-600">Cargando…</p>
        ) : fechas.length === 0 ? (
          <p className="bg-white rounded-xl shadow p-8 text-center text-gray-600">Todavía no hay carreras en el cronograma.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3 mb-6 print:hidden">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Fecha</label>
                <select value={fecha} onChange={(e) => { setFecha(e.target.value); setAbierta(null); setAviso(null); }}
                  className="px-4 py-2 border border-gray-300 rounded-lg">
                  {fechas.map((f) => <option key={f} value={f}>{fmtFecha(f)}</option>)}
                </select>
              </div>
              <button onClick={() => descargarCsv(carrerasFecha, `resultados_${fecha}.csv`)}
                className="px-4 py-2 rounded-lg bg-[#1a4f8b] text-white font-semibold">⬇ CSV de la fecha</button>
              <button onClick={() => window.print()} className="px-4 py-2 rounded-lg bg-gray-700 text-white font-semibold">🖨 Imprimir / PDF</button>
              <span className="text-sm text-gray-500">{nOficiales} de {carrerasFecha.length} categorías con resultado oficial</span>
            </div>

            <h2 className="hidden print:block text-2xl font-bold mb-1">Resultados oficiales · La Copa</h2>
            <p className="hidden print:block mb-4">{fmtFecha(fecha)}</p>

            <div className="space-y-6">
              {tandas.map(([hora, cs]) => (
                <div key={hora}>
                  <h3 className="text-sm font-semibold text-gray-500 uppercase mb-2">Salida {hora.slice(0, 5)}</h3>
                  <div className="space-y-4">
                    {cs.map((c) => {
                      const d = datosDe(c);
                      const filas: FilaClasif[] = d.clasif ? d.clasif.filas : [];
                      return (
                        <div key={c.id} className="bg-white rounded-xl shadow-md overflow-hidden print:shadow-none print:border print:break-inside-avoid">
                          <div className="p-4 border-b border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-2">
                            <h2 className="text-lg font-bold text-[#0d2240]">
                              {c.categoria} <span className="text-gray-400 text-sm font-normal">· {c.tipo}</span>
                            </h2>
                            <div className="flex items-center gap-2 text-sm">
                              {d.oficial ? (
                                <span className="px-2 py-1 rounded bg-green-100 text-green-800 font-semibold">✔ Oficial</span>
                              ) : staff && filas.length ? (
                                <span className="px-2 py-1 rounded bg-amber-100 text-amber-800 font-semibold">Provisional (sin publicar)</span>
                              ) : (
                                <span className="px-2 py-1 rounded bg-gray-100 text-gray-600">En proceso</span>
                              )}
                              {d.clasif && <span className="text-gray-500">Vueltas del líder: <strong>{d.clasif.vueltasLider}</strong></span>}
                              {staff && (
                                <span className="flex gap-2 print:hidden">
                                  <button onClick={() => publicar(c)} className="px-3 py-1 rounded bg-green-600 text-white font-semibold">
                                    {d.oficial ? 'Actualizar oficial' : 'Publicar como oficial'}
                                  </button>
                                  {d.oficial && <button onClick={() => retirar(c)} className="px-3 py-1 rounded bg-red-100 text-red-700 font-semibold">Retirar</button>}
                                </span>
                              )}
                              {d.clasif && filas.length > 0 && (
                                <button onClick={() => descargarCsv([c], `resultados_${c.fecha}_${c.categoria.replace(/\s+/g, '_')}.csv`)}
                                  className="text-[#1a4f8b] font-semibold print:hidden" title="Descargar esta categoría">⬇ CSV</button>
                              )}
                            </div>
                          </div>

                          {filas.length === 0 ? (
                            <p className="p-5 text-center text-gray-500 text-sm">
                              {d.clasif ? 'Sin corredores registrados.' : 'Los resultados oficiales de esta categoría se publicarán al terminar.'}
                            </p>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm">
                                <thead className="bg-gray-100">
                                  <tr>
                                    {['', 'Pos', 'Dorsal', 'Nombre', 'Equipo', 'Vueltas', 'Tiempo', 'Dif.'].map((h) => (
                                      <th key={h} className="px-3 py-2 text-left font-semibold text-gray-700">{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {filas.map((f, i) => {
                                    const clave = `${c.id}|${f.dorsal}`;
                                    const abierto = abierta === clave;
                                    return (
                                      <Fragment key={clave}>
                                        <tr onClick={() => setAbierta(abierto ? null : clave)}
                                          className={`border-b border-gray-100 cursor-pointer hover:bg-blue-50 ${i === 0 && f.pos === 1 ? 'bg-yellow-50' : ''}`}>
                                          <td className="px-3 py-2 text-gray-400 print:hidden">{abierto ? '▾' : '▸'}</td>
                                          <td className="px-3 py-2 font-bold text-[#0d2240]">
                                            {f.pos == null ? '—' : f.pos === 1 ? '🥇' : f.pos === 2 ? '🥈' : f.pos === 3 ? '🥉' : f.pos}
                                          </td>
                                          <td className="px-3 py-2 font-bold">{f.dorsal}</td>
                                          <td className="px-3 py-2">{f.nombre}{f.nota ? <span className="text-xs text-gray-400"> · {f.nota}</span> : null}</td>
                                          <td className="px-3 py-2 text-gray-600 text-xs">{f.equipo}</td>
                                          <td className="px-3 py-2 font-semibold">{f.vueltas}</td>
                                          <td className="px-3 py-2 font-mono">{f.tiempo_ms != null && f.estado !== 'DNS' ? formatoTiempo(f.tiempo_ms) : '—'}</td>
                                          <td className="px-3 py-2 font-mono text-xs">
                                            {f.estado ? <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 font-semibold">{textoDiferencia(f)}</span> : textoDiferencia(f)}
                                          </td>
                                        </tr>
                                        {abierto && f.detalle.length > 0 && (
                                          <tr className="bg-gray-50 print:hidden">
                                            <td colSpan={8} className="px-6 py-3">
                                              <table className="text-xs max-w-md w-full">
                                                <thead><tr className="text-gray-500">
                                                  <th className="text-left py-1 pr-4">Vuelta</th><th className="text-left py-1 pr-4">Pos</th>
                                                  <th className="text-left py-1 pr-4">Acumulado</th><th className="text-left py-1">Tiempo de la vuelta</th>
                                                </tr></thead>
                                                <tbody>
                                                  {f.detalle.map((v) => (
                                                    <tr key={v.vuelta} className="border-t border-gray-200">
                                                      <td className="py-1 pr-4 font-semibold text-[#0d2240]">{v.vuelta}</td>
                                                      <td className="py-1 pr-4">{v.posicion}º</td>
                                                      <td className="py-1 pr-4 font-mono">{formatoTiempo(v.acumulado)}</td>
                                                      <td className="py-1 font-mono text-[#1a4f8b]">{formatoTiempo(v.parcial)}</td>
                                                    </tr>
                                                  ))}
                                                </tbody>
                                              </table>
                                            </td>
                                          </tr>
                                        )}
                                      </Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {d.oficial && d.publicadoEn && (
                            <p className="px-4 py-2 text-xs text-gray-400 border-t border-gray-100">
                              Publicado el {new Date(d.publicadoEn).toLocaleString('es-CR')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function ResultadosPage() {
  return (
    <Suspense fallback={<p className="p-8 text-center text-gray-600">Cargando…</p>}>
      <ResultadosContenido />
    </Suspense>
  );
}
