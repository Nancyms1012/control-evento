'use client';

import { useState, useEffect, useRef } from 'react';
import { supabaseClient } from '@/lib/supabase-client';
import Link from 'next/link';
import EstadosPanel from './EstadosPanel';

interface Evento {
  id: string;
  tipo: 'XCC' | 'XCO';
  categoria: string;
  duracion_minutos?: number;
  vueltas_totales?: number;
  hora_salida: string;
  fecha: string;
}

interface Paso {
  id: string;
  carrera_id: string;
  dorsal: string;
  vuelta: number;
  tiempo_ms: number;
  nombre?: string;
  equipo?: string;
  categoria?: string;
  es_rezagado: boolean;
  timestamp?: string;
}

export default function ControlPage() {
  const [eventos, setEventos] = useState<Evento[]>([]);
  // Tanda = conjunto de eventos (categorías) que salen a la misma fecha + hora
  const [tandaSeleccionada, setTandaSeleccionada] = useState<string | null>(null); // clave "fecha|hora"
  const [categoriasSeleccionadas, setCategoriasSeleccionadas] = useState<string[]>([]);
  // Desfase de salida por categoría (salidas escalonadas): categoría -> ms a restar.
  // Ej: Máster A sale 0:00, Máster B 0:30 después -> su tiempo real = crono - 30s.
  const [desfases, setDesfases] = useState<Record<string, number>>({});
  const [desfaseTexto, setDesfaseTexto] = useState<Record<string, string>>({}); // lo que se escribe (m:ss)
  const [controlActivo, setControlActivo] = useState(false); // ya se eligió la tanda y se está cronometrando
  const [salidaCerrada, setSalidaCerrada] = useState(false); // la tanda abierta en pantalla está cerrada (solo lectura)
  const [pasos, setPasos] = useState<Paso[]>([]);
  // CRONÓMETRO POR HORA REAL (no por acumulación): así no se atrasa aunque se
  // bloquee la pantalla o la pestaña pase a segundo plano, y se recupera al recargar.
  // salidaAt = timestamp (ms) de cuándo se dio la salida (null = sin salida)
  // pausadoEn = tiempo transcurrido congelado (ms) cuando está en pausa; null = corriendo
  const [salidaAt, setSalidaAt] = useState<number | null>(null);
  const [pausadoEn, setPausadoEn] = useState<number | null>(null);
  const [cronometroMs, setCronometroMs] = useState(0); // solo para refrescar la pantalla
  const [dorsal, setDorsal] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [tabPasos, setTabPasos] = useState<'registro' | 'porVuelta'>('registro'); // vista de la tabla de pasos
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const corriendo = salidaAt != null && pausadoEn == null;

  // Tiempo transcurrido actual en ms, calculado SIEMPRE contra el reloj real
  const calcularMs = () => {
    if (salidaAt == null) return 0;
    if (pausadoEn != null) return pausadoEn;
    return Date.now() - salidaAt;
  };

  useEffect(() => {
    cargarEventos();
  }, []);

  const cargarEventos = async () => {
    try {
      const { data, error } = await supabaseClient
        .from('cronograma')
        .select('*')
        .order('fecha', { ascending: true })
        .order('hora_salida', { ascending: true });

      if (error) throw error;
      setEventos(data || []);
    } catch (err) {
      console.error('Error cargando eventos:', err);
    }
  };

  // Agrupar eventos por tanda (fecha|hora). Devuelve clave -> {fecha, hora, tipo, eventos[]}
  const tandas = (() => {
    const mapa = new Map<string, { fecha: string; hora: string; eventos: Evento[] }>();
    for (const ev of eventos) {
      const clave = `${ev.fecha}|${ev.hora_salida}`;
      if (!mapa.has(clave)) mapa.set(clave, { fecha: ev.fecha, hora: ev.hora_salida, eventos: [] });
      mapa.get(clave)!.eventos.push(ev);
    }
    return mapa;
  })();

  // Eventos de la tanda elegida
  const eventosTanda = tandaSeleccionada ? tandas.get(tandaSeleccionada)?.eventos || [] : [];
  // Eventos realmente activos (categorías marcadas)
  const eventosActivos = eventosTanda.filter((e) => categoriasSeleccionadas.includes(e.categoria));
  const idsActivos = eventosActivos.map((e) => e.id);

  // Cargar pasos de los eventos activos
  const cargarPasos = async (ids: string[]) => {
    if (ids.length === 0) {
      setPasos([]);
      return;
    }
    try {
      const { data, error } = await supabaseClient
        .from('pasos_carrera')
        .select('*')
        .in('carrera_id', ids)
        // ORDEN DE DIGITACIÓN: el ÚLTIMO registrado arriba (lo más reciente primero),
        // para no tener que bajar hasta el final con muchos corredores.
        .order('timestamp', { ascending: false });
      if (error) throw error;
      setPasos(data || []);
    } catch (err) {
      console.error('Error cargando pasos:', err);
    }
  };

  const toggleCategoria = (cat: string) => {
    setCategoriasSeleccionadas((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  // Al elegir una tanda, por defecto marca todas sus categorías
  const elegirTanda = (clave: string) => {
    setTandaSeleccionada(clave);
    const cats = (tandas.get(clave)?.eventos || []).map((e) => e.categoria);
    setCategoriasSeleccionadas(cats);
  };

  // ¿Esta tanda ya tiene salida dada (guardada)?
  const tandaYaSalio = (clave: string | null) => {
    if (!clave) return false;
    return leerSalidas()[clave] != null;
  };

  // Estado de una tanda: 'nueva' | 'en_curso' | 'cerrada'
  const estadoTanda = (clave: string): 'nueva' | 'en_curso' | 'cerrada' => {
    const s = leerSalidas()[clave];
    if (!s) return 'nueva';
    return s.cerrada ? 'cerrada' : 'en_curso';
  };

  // Estado de salidas por tanda guardado en localStorage (cada hora recuerda su propia
  // salida). Clave = "fecha|hora" -> { salidaAt, pausadoEn }. Sobrevive recargas/caídas.
  const LS_KEY = 'controlEvento_salidas';
  type SalidaLS = { salidaAt: number; pausadoEn: number | null; cerrada?: boolean };
  const leerSalidas = (): Record<string, SalidaLS> => {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    } catch {
      return {};
    }
  };
  // Guardar/actualizar la salida de UNA tanda (sin borrar las demás)
  const guardarSalidaTanda = (clave: string, salida: number, pausa: number | null, cerrada = false) => {
    try {
      const todas = leerSalidas();
      todas[clave] = { salidaAt: salida, pausadoEn: pausa, cerrada };
      localStorage.setItem(LS_KEY, JSON.stringify(todas));
    } catch {}
  };

  // Comenzar el control de la tanda con las categorías marcadas.
  // "Dar salida": si la tanda NUNCA salió, da la salida ahora (crono nuevo en 0).
  // Si la tanda YA salió antes, la RETOMA con su hora y pasos originales (no reinicia).
  const comenzarControl = async () => {
    if (!tandaSeleccionada || categoriasSeleccionadas.length === 0) {
      alert('Seleccioná una tanda y al menos una categoría');
      return;
    }
    // Parsear los desfases (m:ss) escritos a milisegundos, por categoría marcada
    const nuevosDesfases: Record<string, number> = {};
    for (const cat of categoriasSeleccionadas) {
      const txt = (desfaseTexto[cat] ?? '').trim();
      if (!txt || txt === '0:00' || txt === '0') {
        nuevosDesfases[cat] = 0;
      } else {
        const ms = parseTiempo(txt);
        if (ms == null) {
          alert(`Desfase inválido para "${cat}": "${txt}". Usá m:ss (ej. 0:30).`);
          return;
        }
        nuevosDesfases[cat] = ms;
      }
    }
    setDesfases(nuevosDesfases);

    const guardadas = leerSalidas();
    const existente = guardadas[tandaSeleccionada];

    if (existente) {
      // Retomar/REABRIR una salida ya dada: mostrar su crono y sus pasos (y marcarla NO cerrada)
      setControlActivo(true);
      setSalidaCerrada(false);
      setSalidaAt(existente.salidaAt);
      setPausadoEn(existente.pausadoEn ?? null);
      setCronometroMs(0);
      guardarSalidaTanda(tandaSeleccionada, existente.salidaAt, existente.pausadoEn ?? null, false);
      cargarPasos(idsActivos);
    } else {
      // Salida nueva: arranca el crono al instante
      const ahora = Date.now();
      setControlActivo(true);
      setSalidaCerrada(false);
      setSalidaAt(ahora);
      setPausadoEn(null);
      setCronometroMs(0);
      guardarSalidaTanda(tandaSeleccionada, ahora, null);
      setPasos([]); // pantalla limpia para la nueva salida
      cargarPasos(idsActivos);
    }
  };

  // Cerrar la salida: detiene el crono, LIMPIA la pantalla y vuelve a la selección.
  // La salida queda GUARDADA (se puede volver a abrir esa hora y ver sus pasos).
  // Los tiempos registrados quedan en la base (Tracking los conserva todos).
  // Cerrar la salida: detiene el crono y deja la tanda en pantalla en modo SOLO LECTURA
  // (estado "Cerrada"). No vuelve a la selección; para eso está "Volver a salidas".
  const salirControl = () => {
    if (!confirm('¿Cerrar esta salida?\n\nEl cronómetro se detiene y la tanda queda cerrada (solo lectura).\nLos tiempos quedan guardados. Podés reabrirla después desde la lista de salidas.')) return;
    // Congelar el crono en el tiempo actual y marcar la tanda como CERRADA
    const ms = calcularMs();
    setPausadoEn(ms);
    setCronometroMs(ms);
    setSalidaCerrada(true);
    if (tandaSeleccionada && salidaAt != null) {
      guardarSalidaTanda(tandaSeleccionada, salidaAt, ms, true);
    }
  };

  // Volver a la lista de salidas (sin cerrar; solo sale de la pantalla de control)
  const volverASalidas = () => {
    setControlActivo(false);
    setSalidaCerrada(false);
    setSalidaAt(null);
    setPausadoEn(null);
    setCronometroMs(0);
    setPasos([]);
    setTandaSeleccionada(null);
    setCategoriasSeleccionadas([]);
  };

  // Pausar: congela el tiempo transcurrido actual.
  const pausarCrono = () => {
    const ms = calcularMs();
    setPausadoEn(ms);
    if (tandaSeleccionada && salidaAt != null) guardarSalidaTanda(tandaSeleccionada, salidaAt, ms);
  };

  // Reanudar: recalcula la salida para que el tiempo siga desde donde estaba.
  const reanudarCrono = () => {
    if (pausadoEn == null) return;
    const nuevaSalida = Date.now() - pausadoEn;
    setSalidaAt(nuevaSalida);
    setPausadoEn(null);
    if (tandaSeleccionada) guardarSalidaTanda(tandaSeleccionada, nuevaSalida, null);
  };

  // Refrescar la pantalla cada 100ms recalculando contra el reloj real.
  // (No acumula; aunque la pestaña se congele, al volver muestra el tiempo correcto.)
  useEffect(() => {
    timerRef.current = setInterval(() => {
      setCronometroMs(calcularMs());
    }, 100);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salidaAt, pausadoEn]);

  // Al cargar la página, recuperar una tanda en curso (si la hay) tras recargar/caída.
  // Nota: al cargar la página se entra por la pantalla de selección de tanda.
  // Como cada salida queda guardada por hora, al elegir una tanda que ya salió y
  // tocar "Dar salida" se retoma su crono y pasos (no se reinicia).

  // Registrar paso: busca la categoría del dorsal y lo asigna al evento correcto
  const registrarPaso = async () => {
    if (!dorsal.trim()) return;
    setAviso(null);
    setGuardando(true);
    try {
      const d = dorsal.trim();
      // Buscar al corredor por dorsal en inscripciones (trae su categoría y su evento de inscripción)
      const { data: inscritoData } = await supabaseClient
        .from('inscripciones')
        .select('nombre, primer_apellido, segundo_apellido, equipo, categoria, evento')
        .eq('dorsal', d)
        .limit(1)
        .maybeSingle();

      let nombre = 'Por definir';
      let equipo = 'Por definir';
      let categoria = '';

      if (inscritoData) {
        nombre =
          [inscritoData.nombre, inscritoData.primer_apellido, inscritoData.segundo_apellido]
            .filter(Boolean)
            .join(' ')
            .trim() || 'Por definir';
        equipo = inscritoData.equipo || 'Por definir';
        categoria = inscritoData.categoria || '';
      }

      // Match por CATEGORÍA: el paso va al evento activo cuya categoría coincida con la
      // del corredor. NO se valida el tipo (XCC/XCO) contra el evento de inscripción:
      // en pista manda la realidad (si el corredor está corriendo esta tanda, su tiempo
      // se registra en su categoría), sin importar en qué modalidad se inscribió.
      // Si la tanda tiene la misma categoría en XCC y XCO (raro), se prioriza el tipo de la tanda.
      let eventoDestino: Evento | undefined;
      if (categoria) {
        eventoDestino = eventosActivos.find((e) => e.categoria === categoria);
      }

      // REGLA CLAVE: el tiempo SIEMPRE se registra, aunque el dorsal no tenga datos.
      // Si no se puede determinar la categoría exacta, se registra en la primera
      // categoría activa de la tanda y se avisa para revisarlo/corregirlo luego.
      let avisoReg: string;
      if (eventoDestino) {
        avisoReg = `✓ Dorsal ${d} → ${eventoDestino.categoria} (${nombre})`;
      } else {
        eventoDestino = eventosActivos[0];
        avisoReg = `⚠️ Dorsal ${d} SIN datos (${categoria ? `categoría "${categoria}" no calza` : 'no está en inscripciones'}). Tiempo registrado en "${eventoDestino.categoria}" — revisá/corregí luego.`;
      }

      const vuelta = pasos.filter((p) => p.dorsal === d && p.carrera_id === eventoDestino!.id).length + 1;

      // Tiempo real = crono − desfase de la categoría (salidas escalonadas).
      // Ej: si Máster B salió 30s después, su cronómetro efectivo empezó 30s más tarde.
      const desfaseCat = desfases[eventoDestino.categoria] || 0;
      const tiempoReal = Math.max(0, calcularMs() - desfaseCat);

      const nuevoPaso = {
        carrera_id: eventoDestino.id,
        dorsal: d,
        vuelta,
        tiempo_ms: tiempoReal,
        nombre,
        equipo,
        categoria: eventoDestino.categoria,
        es_rezagado: false,
      };

      const { data, error } = await supabaseClient
        .from('pasos_carrera')
        .insert(nuevoPaso)
        .select()
        .single();

      if (error) throw error;

      // Orden de digitación: el último arriba, así el nuevo paso va PRIMERO.
      setPasos((prev) => [data as Paso, ...prev]);
      setDorsal('');
      setAviso(avisoReg);
    } catch (err) {
      console.error(err);
      alert('Error al registrar paso: ' + (err instanceof Error ? err.message : 'Desconocido'));
    } finally {
      setGuardando(false);
    }
  };

  // Editar el dorsal de un paso ya registrado (por si se tecleó mal).
  // Mantiene el tiempo y la vuelta, pero re-busca nombre/equipo/categoría del nuevo
  // dorsal y reasigna el paso a la categoría que corresponda (si está en la tanda).
  const editarDorsalPaso = async (paso: Paso) => {
    // 1) Dorsal
    const nuevo = prompt(`Editar DORSAL (vuelta ${paso.vuelta}).\nDorsal actual: ${paso.dorsal}\n\nNuevo dorsal (dejá igual para no cambiarlo):`, paso.dorsal);
    if (nuevo == null) return;
    const d = nuevo.trim();
    if (!d) return;

    // 2) Tiempo (acumulado) en formato m:ss.cc
    const tActual = formatoTiempo(paso.tiempo_ms);
    const nuevoT = prompt(`Editar TIEMPO acumulado del paso.\nFormato m:ss.cc (ej. 9:05.81)\n\nTiempo actual: ${tActual}`, tActual);
    if (nuevoT == null) return;
    const tiempoMs = parseTiempo(nuevoT);
    if (tiempoMs == null) {
      alert('Formato de tiempo inválido. Usá m:ss.cc (ej. 9:05.81 o 9:05).');
      return;
    }

    try {
      // Buscar al corredor del nuevo dorsal
      const { data: ins } = await supabaseClient
        .from('inscripciones')
        .select('nombre, primer_apellido, segundo_apellido, equipo, categoria')
        .eq('dorsal', d)
        .limit(1)
        .maybeSingle();

      let nombre = 'Por definir';
      let equipo = 'Por definir';
      let categoria = '';
      if (ins) {
        nombre = [ins.nombre, ins.primer_apellido, ins.segundo_apellido].filter(Boolean).join(' ').trim() || 'Por definir';
        equipo = ins.equipo || 'Por definir';
        categoria = ins.categoria || '';
      }

      // Decidir carrera_id según la categoría del nuevo dorsal (si calza en la tanda)
      let destino = eventosActivos.find((e) => e.categoria === categoria);
      let avisoTxt = '';
      if (destino) {
        avisoTxt = `✓ Paso corregido: dorsal ${d} · ${formatoTiempo(tiempoMs)} → ${destino.categoria} (${nombre})`;
      } else {
        // Si no calza, se queda en la misma carrera del paso original
        destino = eventosActivos.find((e) => e.id === paso.carrera_id) || eventosActivos[0];
        avisoTxt = `⚠️ Paso corregido a dorsal ${d} · ${formatoTiempo(tiempoMs)}, pero ${categoria ? `su categoría "${categoria}" no está en la tanda` : 'no está en inscripciones'}. Quedó en "${destino?.categoria}".`;
      }

      const { data, error } = await supabaseClient
        .from('pasos_carrera')
        .update({ dorsal: d, tiempo_ms: tiempoMs, nombre, equipo, categoria: destino?.categoria, carrera_id: destino?.id })
        .eq('id', paso.id)
        .select()
        .single();
      if (error) throw error;

      // Actualizar en su lugar (sin reordenar: se respeta el orden de digitación)
      setPasos((prev) => prev.map((p) => (p.id === paso.id ? (data as Paso) : p)));
      setAviso(avisoTxt);
    } catch (err) {
      console.error(err);
      alert('Error al editar el paso: ' + (err instanceof Error ? err.message : 'Desconocido'));
    }
  };

  // Borrar un paso (por si el juez tecleó mal un dorsal)
  const borrarPaso = async (paso: Paso) => {
    if (!confirm(`¿Borrar el paso del dorsal ${paso.dorsal} (${formatoTiempo(paso.tiempo_ms)})?`)) return;
    try {
      const { error } = await supabaseClient
        .from('pasos_carrera')
        .delete()
        .eq('id', paso.id);
      if (error) throw error;
      setPasos((prev) => prev.filter((p) => p.id !== paso.id));
      setAviso(`🗑️ Paso del dorsal ${paso.dorsal} borrado.`);
    } catch (err) {
      console.error(err);
      alert('Error al borrar el paso: ' + (err instanceof Error ? err.message : 'Desconocido'));
    }
  };

  const formatoTiempo = (ms: number) => {
    const totalSeg = Math.floor(ms / 1000);
    const horas = Math.floor(totalSeg / 3600);
    const min = Math.floor((totalSeg % 3600) / 60);
    const seg = totalSeg % 60;
    const centesimas = Math.floor((ms % 1000) / 10);
    const mm = min.toString().padStart(2, '0');
    const ss = seg.toString().padStart(2, '0');
    const cc = centesimas.toString().padStart(2, '0');
    // A partir de 1 hora muestra h:mm:ss.cc (ej. 1:09:47.xx); si no, m:ss.cc
    if (horas > 0) return `${horas}:${mm}:${ss}.${cc}`;
    return `${min}:${ss}.${cc}`;
  };

  // Cálculo del 80% EN VIVO por categoría (indicador de solo lectura).
  // - ochentaPct = 80% del tiempo de la 1ª vuelta del LÍDER (fijo toda la carrera).
  // - corte = acumulado del líder en su última vuelta completada + ochentaPct (desde la 2ª vuelta).
  // "líder" = el primer corredor de la categoría en cruzar cada vuelta (menor tiempo en esa vuelta).
  const calculo80 = (carreraId: string): { ochentaPct: number | null; vueltaLider: number; corte: number | null } => {
    const ps = pasos.filter((p) => p.carrera_id === carreraId);
    if (ps.length === 0) return { ochentaPct: null, vueltaLider: 0, corte: null };

    // Primer corredor en cruzar la vuelta 1 = menor tiempo_ms en vuelta 1
    const vuelta1 = ps.filter((p) => p.vuelta === 1);
    if (vuelta1.length === 0) return { ochentaPct: null, vueltaLider: 0, corte: null };
    const tiempo1Lider = Math.min(...vuelta1.map((p) => p.tiempo_ms));
    const ochentaPct = Math.round(tiempo1Lider * 0.8);

    // Vuelta más alta ya cruzada por algún corredor (la del líder de la carrera)
    const vueltaLider = Math.max(...ps.map((p) => p.vuelta));

    // Desde la 2ª vuelta: acumulado del primero en cruzar la vuelta más alta + 80%
    let corte: number | null = null;
    if (vueltaLider >= 2) {
      const enVueltaMax = ps.filter((p) => p.vuelta === vueltaLider);
      const acumuladoLider = Math.min(...enVueltaMax.map((p) => p.tiempo_ms));
      corte = acumuladoLider + ochentaPct;
    }
    return { ochentaPct, vueltaLider, corte };
  };

  // Convertir un texto "m:ss.cc" (o "m:ss") a milisegundos. Devuelve null si es inválido.
  const parseTiempo = (txt: string): number | null => {
    const t = txt.trim();
    // h:mm:ss.cc  (con horas)
    let m = t.match(/^(\d+):([0-5]?\d):([0-5]?\d)(?:\.(\d{1,2}))?$/);
    if (m) {
      const h = parseInt(m[1], 10);
      const min = parseInt(m[2], 10);
      const seg = parseInt(m[3], 10);
      const cent = m[4] ? parseInt(m[4].padEnd(2, '0'), 10) : 0;
      return ((h * 60 + min) * 60 + seg) * 1000 + cent * 10;
    }
    // m:ss.cc  (sin horas)
    m = t.match(/^(\d+):([0-5]?\d)(?:\.(\d{1,2}))?$/);
    if (m) {
      const min = parseInt(m[1], 10);
      const seg = parseInt(m[2], 10);
      const cent = m[3] ? parseInt(m[3].padEnd(2, '0'), 10) : 0;
      return (min * 60 + seg) * 1000 + cent * 10;
    }
    return null;
  };

  // Hora exacta a la que se dio la salida (banderazo), formato CR HH:MM:SS
  const horaSalidaStr = () => {
    if (salidaAt == null) return '—';
    return new Date(salidaAt).toLocaleTimeString('es-CR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'America/Costa_Rica',
    });
  };

  // Lista de tandas ordenada
  const listaTandas = Array.from(tandas.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  return (
    <div className={`bg-gray-50 p-4 min-h-screen ${controlActivo ? 'lg:h-screen lg:overflow-hidden' : ''}`}>
      <div className={`max-w-6xl mx-auto ${controlActivo ? 'lg:h-full lg:flex lg:flex-col' : ''}`}>
        {/* Header */}
        <div className="bg-[#0d2240] text-white rounded-xl p-4 lg:p-5 mb-4 lg:mb-4 flex justify-between items-center lg:shrink-0">
          <div>
            <h1 className="text-3xl font-bold mb-2">Control de Carrera</h1>
            <p className="text-gray-300">VII Fecha Sarapiquí - La Copa</p>
          </div>
          <Link href="/" className="bg-gray-600 text-white px-4 py-2 rounded-lg hover:bg-gray-700">
            ← Volver
          </Link>
        </div>

        {/* PASO 1: elegir tanda (hora) y categorías */}
        {!controlActivo && (
          <div className="bg-white rounded-xl shadow-md p-6 space-y-6">
            {eventos.length === 0 ? (
              <p className="text-sm text-gray-500 text-center">
                No hay eventos programados. Ve a Cronograma para crear uno.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Filtro por hora */}
                <div>
                  <h2 className="text-lg font-bold text-[#0d2240] mb-3">1. Hora de salida</h2>
                  <div className="space-y-2">
                    {listaTandas.map(([clave, t]) => (
                      <button
                        key={clave}
                        onClick={() => elegirTanda(clave)}
                        className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                          tandaSeleccionada === clave
                            ? 'border-[#1a4f8b] bg-blue-50 ring-2 ring-[#1a4f8b]'
                            : 'border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        <span className="font-bold text-[#0d2240]">{t.hora}</span>
                        <span className="text-gray-500 text-sm ml-2">{t.fecha}</span>
                        {estadoTanda(clave) === 'en_curso' && (
                          <span className="ml-2 text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">▶️ en curso</span>
                        )}
                        {estadoTanda(clave) === 'cerrada' && (
                          <span className="ml-2 text-xs bg-gray-200 text-gray-600 px-2 py-0.5 rounded-full">🏁 cerrada</span>
                        )}
                        <span className="block text-xs text-gray-500 mt-0.5">
                          {t.eventos.length} categoría{t.eventos.length !== 1 ? 's' : ''} · {t.eventos[0].tipo}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filtro por categorías de la tanda */}
                <div>
                  <h2 className="text-lg font-bold text-[#0d2240] mb-3">2. Categorías</h2>
                  {!tandaSeleccionada ? (
                    <p className="text-sm text-gray-500">Elegí primero una hora de salida.</p>
                  ) : (
                    <>
                      <div className="border border-gray-300 rounded-lg max-h-64 overflow-y-auto divide-y divide-gray-100">
                        {eventosTanda.map((ev) => {
                          const marcada = categoriasSeleccionadas.includes(ev.categoria);
                          return (
                          <div key={ev.id} className="px-3 py-2 text-sm hover:bg-gray-50">
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2 cursor-pointer flex-1">
                                <input
                                  type="checkbox"
                                  checked={marcada}
                                  onChange={() => toggleCategoria(ev.categoria)}
                                  className="rounded border-gray-300 text-[#1a4f8b] focus:ring-[#1a4f8b]"
                                />
                                <span>
                                  {ev.categoria}{' '}
                                  <span className="text-gray-400 text-xs">({ev.tipo})</span>
                                </span>
                              </label>
                              {marcada && (
                                <span className="flex items-center gap-1 text-xs text-gray-500">
                                  Desfase
                                  <input
                                    type="text"
                                    value={desfaseTexto[ev.categoria] ?? '0:00'}
                                    onChange={(e) => setDesfaseTexto((prev) => ({ ...prev, [ev.categoria]: e.target.value }))}
                                    placeholder="m:ss"
                                    className="w-16 px-2 py-1 border border-gray-300 rounded text-center font-mono"
                                    title="Tiempo que salió DESPUÉS de la primera (m:ss). 0:00 = salió con el crono."
                                  />
                                </span>
                              )}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                      <p className="text-xs text-gray-500 mt-1">
                        <strong>Desfase</strong> = cuánto DESPUÉS del crono salió esa categoría (m:ss). Ej: si Máster B salió 30s después, poné <span className="font-mono">0:30</span>. Su tiempo real = crono − desfase.
                      </p>
                      <p className="text-xs text-gray-500 mt-2">
                        {categoriasSeleccionadas.length} categoría(s) seleccionada(s). Todas se cronometran juntas.
                      </p>
                      <button
                        onClick={comenzarControl}
                        disabled={categoriasSeleccionadas.length === 0}
                        className={`mt-3 w-full text-white font-bold py-3 rounded-lg disabled:opacity-50 text-lg ${
                          tandaYaSalio(tandaSeleccionada) ? 'bg-[#1a4f8b] hover:bg-[#0d2240]' : 'bg-green-600 hover:bg-green-700'
                        }`}
                      >
                        {estadoTanda(tandaSeleccionada!) === 'cerrada'
                          ? '🔓 Reabrir salida'
                          : estadoTanda(tandaSeleccionada!) === 'en_curso'
                            ? '📂 Abrir salida (ya iniciada)'
                            : '▶️ Dar salida (inicia el crono)'}
                      </button>
                      <p className="text-xs text-gray-500 mt-1 text-center">
                        {estadoTanda(tandaSeleccionada!) === 'cerrada'
                          ? 'Esta salida está cerrada: reabrirla vuelve a activar el crono y muestra sus pasos.'
                          : estadoTanda(tandaSeleccionada!) === 'en_curso'
                            ? 'Esta salida ya fue dada: se retoma su crono y sus pasos (no se reinicia).'
                            : 'El cronómetro arranca al instante con este botón.'}
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* PASO 2: control en vivo */}
        {controlActivo && (
          <div className="grid grid-cols-1 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] gap-6 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
            {/* COLUMNA IZQUIERDA: un solo cuadro con tanda, regla del 80% y sacados (fijo al desplazarse) */}
            <div className="lg:h-full lg:min-h-0 lg:overflow-y-auto">
            {/* Info de la tanda */}
            <div className="bg-white rounded-xl shadow-md p-6">
              <div className="flex flex-wrap justify-between items-start gap-x-5 gap-y-3 mb-3">
                <div>
                  <p className="text-gray-600 text-sm">Tanda</p>
                  <p className="text-xl font-bold text-[#0d2240] whitespace-nowrap">
                    {tandas.get(tandaSeleccionada!)?.hora} · {tandas.get(tandaSeleccionada!)?.fecha}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-gray-600 text-sm">Salida (banderazo)</p>
                  <p className="text-xl font-bold text-[#1a4f8b] font-mono whitespace-nowrap">🚩 {horaSalidaStr()}</p>
                </div>
                <div className="text-right">
                  <p className="text-gray-600 text-sm">Estado</p>
                  <p className={`text-xl font-bold whitespace-nowrap ${salidaCerrada ? 'text-gray-500' : corriendo ? 'text-green-600' : 'text-yellow-600'}`}>
                    {salidaCerrada ? '🏁 Cerrada' : corriendo ? 'EN VIVO' : 'Parado'}
                  </p>
                </div>
                {salidaCerrada ? (
                  <button onClick={volverASalidas} className="bg-gray-600 text-white px-3 py-1.5 rounded-lg hover:bg-gray-700 font-medium sm:ml-auto text-sm whitespace-nowrap">
                    ← Volver a salidas
                  </button>
                ) : (
                  <button onClick={salirControl} className="bg-red-600 text-white px-3 py-1.5 rounded-lg hover:bg-red-700 font-medium sm:ml-auto text-sm whitespace-nowrap">
                    🏁 Cerrar salida
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1 mb-4">
                {eventosActivos.map((e) => (
                  <span key={e.id} className="bg-[#1a4f8b] text-white text-xs px-2 py-1 rounded-full">
                    {e.categoria} ({e.tipo})
                    {desfases[e.categoria] ? <span className="ml-1 opacity-80">· +{formatoTiempo(desfases[e.categoria])}</span> : null}
                  </span>
                ))}
              </div>

              {/* Panel 80% en vivo por categoría */}
              <div className="border-t border-gray-100 pt-3">
                <p className="text-sm font-bold text-[#0d2240] uppercase mb-2 px-3 py-2 rounded-lg border border-[#1a4f8b] bg-[#DFEAFF]">Regla del 80% (por categoría)</p>
                <div className="space-y-1.5">
                  {eventosActivos.map((e) => {
                    const r = calculo80(e.id);
                    return (
                      <div key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm bg-gray-50 rounded-lg px-3 py-2">
                        <span className="font-semibold text-[#0d2240] min-w-[140px]">{e.categoria}</span>
                        {r.ochentaPct == null ? (
                          <span className="text-gray-400">Esperando 1ª vuelta…</span>
                        ) : (
                          <>
                            <span className="text-gray-600">80%: <span className="font-mono font-bold text-[#1a4f8b]">{formatoTiempo(r.ochentaPct)}</span></span>
                            {r.corte == null ? (
                              <span className="text-gray-400 text-xs">(corte desde la 2ª vuelta)</span>
                            ) : (
                              <span className="text-red-700 font-semibold">
                                ✂️ Sacar si pasa después de <span className="font-mono">{formatoTiempo(r.corte)}</span>
                                <span className="text-gray-400 font-normal text-xs ml-1">(vta {r.vueltaLider})</span>
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sacados (-X lap) y no finalizados (DNF/DSQ/DNS) */}
              <EstadosPanel eventos={eventosActivos} pasos={pasos} />
            </div>
            </div>

            {/* COLUMNA DERECHA: cronómetro y dorsal FIJOS; solo la lista de pasos se desplaza */}
            <div className="flex flex-col gap-6 lg:h-full lg:min-h-0">
            {/* Cronómetro y entrada */}
            <div className="bg-white rounded-xl shadow-md p-4 shrink-0 max-lg:sticky max-lg:top-0 max-lg:z-20">
              <div className="text-center mb-3">
                <p className="text-sm text-gray-500 mb-1">🚩 Salida: <span className="font-mono font-bold text-[#1a4f8b]">{horaSalidaStr()}</span></p>
                <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
                <div className="text-5xl font-bold text-[#0d2240] font-mono">
                  {formatoTiempo(cronometroMs)}
                </div>
                {!salidaCerrada && (
                  <button
                    onClick={corriendo ? pausarCrono : reanudarCrono}
                    className={`px-6 py-2 rounded-lg font-bold text-white text-lg ${
                      corriendo ? 'bg-red-600 hover:bg-red-700' : 'bg-green-600 hover:bg-green-700'
                    }`}
                  >
                    {corriendo ? '⏸️ Pausar' : '▶️ Reanudar'}
                  </button>
                )}
                {salidaCerrada && (
                  <p className="text-gray-500 font-semibold">Salida cerrada · tiempo final</p>
                )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                <div className="flex-1">
                  <label className="block text-sm font-medium text-gray-700 mb-1">Dorsal</label>
                  <input
                    type="text"
                    value={dorsal}
                    onChange={(e) => setDorsal(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && registrarPaso()}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg text-lg focus:ring-2 focus:ring-[#1a4f8b]"
                    placeholder="101"
                    autoFocus
                  />
                </div>

                <button
                  onClick={registrarPaso}
                  disabled={guardando || !corriendo || !dorsal.trim()}
                  className="bg-[#1a4f8b] text-white font-bold py-2.5 px-6 rounded-lg hover:bg-[#0d2240] disabled:opacity-50 whitespace-nowrap"
                >
                  {guardando ? 'Registrando...' : '✓ Registrar paso'}
                </button>
                </div>
                <p className="text-xs text-gray-500">
                  El sistema detecta la categoría del dorsal y registra el paso en la que corresponde.
                </p>

                {aviso && (
                  <p
                    className={`text-sm rounded-lg p-2 ${
                      aviso.startsWith('⚠️')
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-green-50 text-green-800'
                    }`}
                  >
                    {aviso}
                  </p>
                )}
              </div>
            </div>

            {/* Últimos pasos — con dos vistas (tabs) */}
            <div className="bg-white rounded-xl shadow-md overflow-hidden flex flex-col lg:flex-1 lg:min-h-0">
              <div className="p-4 border-b border-gray-200 flex items-center justify-between flex-wrap gap-2 shrink-0">
                <h2 className="text-lg font-bold text-[#0d2240]">Pasos ({pasos.length})</h2>
                <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
                  <button
                    onClick={() => setTabPasos('registro')}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium ${tabPasos === 'registro' ? 'bg-white shadow text-[#0d2240]' : 'text-gray-500'}`}
                  >
                    Registro
                  </button>
                  <button
                    onClick={() => setTabPasos('porVuelta')}
                    className={`px-3 py-1.5 rounded-md text-sm font-medium ${tabPasos === 'porVuelta' ? 'bg-white shadow text-[#0d2240]' : 'text-gray-500'}`}
                  >
                    Por vuelta
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto lg:flex-1 lg:overflow-y-auto lg:min-h-0">
                <table className="w-full text-sm">
                  <thead className="bg-gray-100 sticky top-0 z-10">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold text-gray-700">#</th>
                      <th className="px-4 py-2 text-left font-semibold text-gray-700">Vuelta</th>
                      <th className="px-4 py-2 text-left font-semibold text-gray-700">Dorsal</th>
                      <th className="px-4 py-2 text-left font-semibold text-gray-700">Categoría</th>
                      <th className="px-4 py-2 text-left font-semibold text-gray-700">Tiempo</th>
                      <th className="px-4 py-2 text-center font-semibold text-gray-700">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      // "registro" = orden de llegada (último arriba, como viene en `pasos`).
                      // "porVuelta" = agrupado por vuelta (más alta arriba), manteniendo
                      // dentro de cada vuelta el orden de llegada.
                      const lista =
                        tabPasos === 'registro'
                          ? pasos
                          : [...pasos].sort((a, b) => b.vuelta - a.vuelta); // sort estable
                      return lista.map((paso, idx) => {
                      const nuevaVuelta = tabPasos === 'porVuelta' && (idx === 0 || lista[idx - 1].vuelta !== paso.vuelta);
                      return (
                      <tr key={paso.id} className={`hover:bg-gray-50 ${nuevaVuelta ? 'border-t-4 border-t-[#1a4f8b]' : 'border-b border-gray-200'}`}>
                        <td className="px-4 py-2 text-gray-400">{idx + 1}</td>
                        <td className="px-4 py-2 font-semibold text-[#0d2240]">{paso.vuelta}</td>
                        <td className="px-4 py-2 font-bold text-lg">{paso.dorsal}</td>
                        <td className="px-4 py-2 text-xs text-gray-600">{paso.categoria || '—'}</td>
                        <td className="px-4 py-2 font-mono">{formatoTiempo(paso.tiempo_ms)}</td>
                        <td className="px-4 py-2 text-center whitespace-nowrap">
                          <button
                            onClick={() => editarDorsalPaso(paso)}
                            className="text-[#1a4f8b] hover:text-[#0d2240] text-sm font-medium mr-3"
                            title="Editar el dorsal de este paso"
                          >
                            ✏️ Editar
                          </button>
                          <button
                            onClick={() => borrarPaso(paso)}
                            className="text-red-600 hover:text-red-800 text-sm font-medium"
                            title="Borrar este paso"
                          >
                            🗑️ Borrar
                          </button>
                        </td>
                      </tr>
                      );
                    });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Cerrar salida (solo si no está ya cerrada) */}
            {!salidaCerrada ? (
              <>
                <button
                  onClick={salirControl}
                  className="w-full bg-red-600 text-white font-bold py-3 rounded-lg hover:bg-red-700 shrink-0"
                >
                  🏁 Cerrar salida
                </button>
                <p className="text-xs text-gray-500 text-center -mt-3 shrink-0">
                  Detiene el crono y marca la salida como cerrada. Los tiempos quedan guardados.
                </p>
              </>
            ) : (
              <button
                onClick={volverASalidas}
                className="w-full bg-gray-600 text-white font-bold py-3 rounded-lg hover:bg-gray-700 shrink-0"
              >
                ← Volver a salidas
              </button>
            )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
