// Clasificación de una categoría (carrera) a partir de sus pasos y de los estados manuales
// (-X lap, DNF, DSQ, DNS). La usan Control, Tracking y /vivo.
//
// Reglas:
// - La vuelta se RECALCULA por orden de tiempo (se ignora el campo `vuelta` guardado).
// - Orden: 1) corredores sin estado (más vueltas primero, luego menor tiempo)
//          2) "-X lap" (sacados por el 80%): menos vueltas perdidas primero
//          3) DNF  4) DSQ  5) DNS
// - X (vueltas perdidas) = vueltas del líder − vueltas del corredor (se puede forzar a mano).

export type EstadoCorredor = 'LAP' | 'DNF' | 'DSQ' | 'DNS';

export interface PasoBase {
  id?: string;
  carrera_id: string;
  dorsal: string;
  vuelta?: number;
  tiempo_ms: number;
  nombre?: string;
  equipo?: string;
  categoria?: string;
  es_rezagado?: boolean;
}

export interface EstadoReg {
  id?: string;
  carrera_id: string;
  dorsal: string;
  estado: EstadoCorredor;
  vueltas_perdidas?: number | null;
  nombre?: string | null;
  equipo?: string | null;
  nota?: string | null;
}

export interface VueltaDetalle {
  vuelta: number;
  acumulado: number; // tiempo del crono al cruzar esa vuelta
  parcial: number; // lo que tardó esa vuelta
  posicion: number; // posición con que cruzó esa vuelta (dentro de la categoría)
}

export interface FilaClasif {
  pos: number | null; // null = sin posición (DNF/DSQ/DNS)
  dorsal: string;
  nombre: string;
  equipo: string;
  vueltas: number;
  tiempo_ms: number | null; // acumulado al cruzar su última vuelta
  estado: EstadoCorredor | null;
  vueltas_perdidas: number; // para LAP, o vueltas de diferencia con el líder
  dif_ms: number | null; // diferencia de tiempo con el líder (solo si está en la misma vuelta)
  nota: string | null;
  detalle: VueltaDetalle[];
}

export interface Clasificacion {
  filas: FilaClasif[];
  vueltasLider: number;
  tiempoLider: number | null;
}

const ORDEN_GRUPO: Record<string, number> = { '': 0, LAP: 1, DNF: 2, DSQ: 3, DNS: 4 };

export function clasificar(pasos: PasoBase[], estados: EstadoReg[] = []): Clasificacion {
  const porDorsal = new Map<string, PasoBase[]>();
  pasos.forEach((p) => {
    if (!porDorsal.has(p.dorsal)) porDorsal.set(p.dorsal, []);
    porDorsal.get(p.dorsal)!.push(p);
  });

  // Acumulados por vuelta recalculada (para la posición con que cada uno cruzó esa vuelta)
  const acumPorVuelta = new Map<number, number[]>();
  porDorsal.forEach((lista) => {
    [...lista].sort((a, b) => a.tiempo_ms - b.tiempo_ms).forEach((p, i) => {
      const v = i + 1;
      if (!acumPorVuelta.has(v)) acumPorVuelta.set(v, []);
      acumPorVuelta.get(v)!.push(p.tiempo_ms);
    });
  });
  acumPorVuelta.forEach((arr) => arr.sort((a, b) => a - b));

  const estadoDe = new Map<string, EstadoReg>();
  estados.forEach((e) => estadoDe.set(e.dorsal, e));

  const filas: FilaClasif[] = [];
  const dorsales = new Set<string>([...porDorsal.keys(), ...estadoDe.keys()]);
  dorsales.forEach((dorsal) => {
    const lista = [...(porDorsal.get(dorsal) || [])].sort((a, b) => a.tiempo_ms - b.tiempo_ms);
    const est = estadoDe.get(dorsal) || null;
    let anterior = 0;
    const detalle: VueltaDetalle[] = lista.map((p, i) => {
      const d = {
        vuelta: i + 1,
        acumulado: p.tiempo_ms,
        parcial: p.tiempo_ms - anterior,
        posicion: (acumPorVuelta.get(i + 1) || []).indexOf(p.tiempo_ms) + 1,
      };
      anterior = p.tiempo_ms;
      return d;
    });
    const ultimo = lista[lista.length - 1];
    filas.push({
      pos: null,
      dorsal,
      nombre: (ultimo && ultimo.nombre) || (est && est.nombre) || 'Por definir',
      equipo: (ultimo && ultimo.equipo) || (est && est.equipo) || '',
      vueltas: lista.length,
      tiempo_ms: ultimo ? ultimo.tiempo_ms : null,
      estado: est ? est.estado : null,
      vueltas_perdidas: est && est.vueltas_perdidas != null ? est.vueltas_perdidas : 0,
      dif_ms: null,
      nota: est && est.nota ? est.nota : null,
      detalle,
    });
  });

  // Vueltas del líder = máximo entre los que siguen en carrera (sin estado); si no hay, el máximo general
  const enCarrera = filas.filter((f) => !f.estado && f.vueltas > 0);
  const base = enCarrera.length ? enCarrera : filas.filter((f) => f.vueltas > 0);
  const vueltasLider = base.length ? Math.max(...base.map((f) => f.vueltas)) : 0;

  const porTiempo = (a: FilaClasif, b: FilaClasif) =>
    b.vueltas - a.vueltas || (a.tiempo_ms ?? Infinity) - (b.tiempo_ms ?? Infinity);

  filas.sort((a, b) => {
    const ga = ORDEN_GRUPO[a.estado || ''], gb = ORDEN_GRUPO[b.estado || ''];
    if (ga !== gb) return ga - gb;
    return porTiempo(a, b);
  });

  // Posiciones, vueltas perdidas y diferencias
  const lider = filas.find((f) => !f.estado && f.vueltas === vueltasLider && f.tiempo_ms != null);
  let n = 0;
  filas.forEach((f) => {
    if (f.estado === 'DNF' || f.estado === 'DSQ' || f.estado === 'DNS') {
      f.pos = null;
      return;
    }
    n++;
    f.pos = n;
    if (f.estado === 'LAP') {
      // X automático salvo que se haya forzado a mano. Si todavía nadie registró vueltas, X no se puede
      // calcular (0 = "-? lap"); si el corredor ya está al día con el líder, se cuenta al menos 1.
      if (f.vueltas_perdidas <= 0) {
        f.vueltas_perdidas = vueltasLider === 0 ? 0 : Math.max(1, vueltasLider - f.vueltas);
      }
    } else {
      f.vueltas_perdidas = Math.max(0, vueltasLider - f.vueltas);
      if (lider && f.vueltas === vueltasLider && f.tiempo_ms != null && f !== lider) {
        f.dif_ms = f.tiempo_ms - (lider.tiempo_ms as number);
      }
    }
  });

  return { filas, vueltasLider, tiempoLider: lider ? (lider.tiempo_ms as number) : null };
}

// Texto corto del estado/diferencia de una fila: "-2 lap", "DNF", "+0:23.45", ""
export function textoDiferencia(f: FilaClasif): string {
  if (f.estado === 'DNF' || f.estado === 'DSQ' || f.estado === 'DNS') return f.estado;
  if (f.estado === 'LAP') return f.vueltas_perdidas > 0 ? `-${f.vueltas_perdidas} lap` : '-? lap';
  if (f.vueltas_perdidas > 0) return `-${f.vueltas_perdidas} lap`;
  if (f.dif_ms != null) return '+' + formatoTiempo(f.dif_ms);
  return '';
}

export function formatoTiempo(ms: number): string {
  const totalSeg = Math.floor(ms / 1000);
  const horas = Math.floor(totalSeg / 3600);
  const min = Math.floor((totalSeg % 3600) / 60);
  const seg = totalSeg % 60;
  const cc = Math.floor((ms % 1000) / 10).toString().padStart(2, '0');
  const ss = seg.toString().padStart(2, '0');
  if (horas > 0) return `${horas}:${min.toString().padStart(2, '0')}:${ss}.${cc}`;
  return `${min}:${ss}.${cc}`;
}

// Cuando la tabla de estados aún no existe (SQL sin correr) o falla, se trata como "sin estados".
export function esErrorTablaInexistente(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|Could not find the table/i.test(e.message || ''));
}
