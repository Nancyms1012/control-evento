'use client';

import { useState, useEffect, Fragment } from 'react';
import { supabaseClient } from '@/lib/supabase-client';
import { clasificar, formatoTiempo, textoDiferencia, EstadoReg, FilaClasif } from '@/lib/clasificacion';

interface Paso {
  id: string;
  carrera_id: string;
  dorsal: string;
  vuelta: number;
  tiempo_ms: number;
  nombre: string;
  equipo: string;
  categoria?: string;
  timestamp?: string;
  es_rezagado: boolean;
}

interface EventoTanda {
  id: string;
  categoria: string;
  tipo: string;
}

export default function VivoPage() {
  const [horaTanda, setHoraTanda] = useState<string>(''); // hora de salida de la tanda en curso
  const [eventosTanda, setEventosTanda] = useState<EventoTanda[]>([]); // categorías de esa tanda
  const [pasos, setPasos] = useState<Paso[]>([]); // pasos de TODA la tanda
  const [estados, setEstados] = useState<EstadoReg[]>([]); // -X lap / DNF / DSQ / DNS
  const [cargando, setCargando] = useState(true);
  const [expandida, setExpandida] = useState<string | null>(null); // "carreraId|dorsal"
  const [todasAbiertas, setTodasAbiertas] = useState(false); // mostrar las vueltas de todos los corredores

  // Detecta la TANDA EN CURSO por la hora de salida del evento al que pertenece el
  // paso más reciente, y muestra TODAS las categorías de esa tanda (ej. las dos Élite).
  const cargar = async () => {
    try {
      // 1) Último paso registrado -> su carrera_id
      const { data: ultimo } = await supabaseClient
        .from('pasos_carrera')
        .select('carrera_id')
        .order('timestamp', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!ultimo || !ultimo.carrera_id) {
        setHoraTanda('');
        setEventosTanda([]);
        setPasos([]);
        return;
      }

      // 2) Fecha + hora de salida de ese evento (define la tanda)
      const { data: ev } = await supabaseClient
        .from('cronograma')
        .select('fecha, hora_salida')
        .eq('id', ultimo.carrera_id)
        .maybeSingle();
      if (!ev) return;

      // 3) Todos los eventos (categorías) de esa misma fecha+hora = la tanda completa
      const { data: evs } = await supabaseClient
        .from('cronograma')
        .select('id, categoria, tipo')
        .eq('fecha', ev.fecha)
        .eq('hora_salida', ev.hora_salida);
      const lista = (evs || []) as EventoTanda[];
      setEventosTanda(lista);
      setHoraTanda(ev.hora_salida);

      // 4) Pasos de todas las categorías de la tanda
      const ids = lista.map((e) => e.id);
      if (ids.length > 0) {
        const { data } = await supabaseClient
          .from('pasos_carrera')
          .select('*')
          .in('carrera_id', ids);
        setPasos((data || []) as Paso[]);
        const est = await supabaseClient.from('estados_corredor').select('*').in('carrera_id', ids);
        setEstados(est.error ? [] : ((est.data || []) as EstadoReg[]));
      } else {
        setPasos([]);
        setEstados([]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 5000); // auto-refresco cada 5 s
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clasificación de UNA categoría (ver src/lib/clasificacion.ts): la vuelta se recalcula por
  // orden de tiempo y se aplican los estados manuales (-X lap, DNF, DSQ, DNS).
  const clasificacionDe = (carreraId: string): FilaClasif[] =>
    clasificar(pasos.filter((p) => p.carrera_id === carreraId), estados.filter((e) => e.carrera_id === carreraId)).filas;

  const hayDatos = eventosTanda.length > 0;

  return (
    <div className="min-h-screen bg-[#0d2240] text-white p-4">
      <div className="max-w-5xl mx-auto">
        {/* Encabezado */}
        <div className="text-center mb-6 pt-4">
          <p className="text-sm uppercase tracking-widest text-blue-300">VII Fecha Sarapiquí · La Copa · EN VIVO</p>
          {hayDatos ? (
            <h1 className="text-3xl md:text-4xl font-bold mt-2">
              Salida {horaTanda?.slice(0, 5)}
            </h1>
          ) : (
            <h1 className="text-3xl font-bold mt-2 text-blue-200">Esperando inicio de carrera…</h1>
          )}
        </div>

        {cargando ? (
          <p className="text-center text-blue-200">Cargando…</p>
        ) : !hayDatos ? (
          <p className="text-center text-blue-200 py-10">Aún no hay tiempos registrados.</p>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-blue-200">
              <span>Tocá un corredor para ver el tiempo de cada una de sus vueltas.</span>
              <button
                onClick={() => setTodasAbiertas((v) => !v)}
                className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/30 text-white font-semibold hover:bg-white/20"
              >
                {todasAbiertas ? 'Ocultar vueltas de todos' : 'Ver vueltas de todos'}
              </button>
            </div>
            {eventosTanda.map((ev) => {
              const clasif = clasificacionDe(ev.id);
              const vueltaActual = clasif.length > 0 ? Math.max(...clasif.filter((c) => !c.estado).map((c) => c.vueltas), 0) : 0;
              return (
                <div key={ev.id} className="bg-white text-gray-900 rounded-xl overflow-hidden shadow-2xl">
                  <div className="bg-[#1a4f8b] text-white px-4 py-3 flex items-center justify-between flex-wrap gap-1">
                    <h2 className="text-xl font-bold">
                      {ev.categoria} <span className="text-blue-200 text-sm font-normal">· {ev.tipo}</span>
                    </h2>
                    <span className="text-blue-200 text-sm">Vuelta {vueltaActual} · {clasif.length} corredores</span>
                  </div>
                  {clasif.length === 0 ? (
                    <p className="px-4 py-5 text-center text-gray-500 text-sm">Sin tiempos aún</p>
                  ) : (
                    <table className="w-full">
                      <thead className="bg-gray-100">
                        <tr>
                          <th className="px-2 py-2 w-6"></th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">POS</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">Dorsal</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">Nombre</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700 hidden sm:table-cell">Equipo</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">Vueltas</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">Última vuelta</th>
                          <th className="px-4 py-2 text-left font-bold text-gray-700">Dif.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {clasif.map((c, idx) => {
                          const claveFila = `${ev.id}|${c.dorsal}`;
                          const abierta = todasAbiertas || expandida === claveFila;
                          return (
                          <Fragment key={c.dorsal}>
                            <tr
                              onClick={() => setExpandida(abierta ? null : claveFila)}
                              className={`border-b border-gray-200 cursor-pointer hover:bg-blue-50 ${c.pos === 1 ? 'bg-yellow-50' : ''}`}
                            >
                              <td className="px-2 py-2 text-gray-400 text-center">{abierta ? '▾' : '▸'}</td>
                              <td className="px-4 py-2 font-bold text-lg text-[#0d2240]">
                                {c.pos == null ? '—' : c.pos === 1 ? '🥇' : c.pos === 2 ? '🥈' : c.pos === 3 ? '🥉' : c.pos}
                              </td>
                              <td className="px-4 py-2 font-bold text-lg">{c.dorsal}</td>
                              <td className="px-4 py-2">{c.nombre}</td>
                              <td className="px-4 py-2 text-gray-600 text-sm hidden sm:table-cell">{c.equipo}</td>
                              <td className="px-4 py-2 font-bold text-green-600">{c.vueltas}</td>
                              <td className="px-4 py-2 font-mono">{c.tiempo_ms != null && c.tiempo_ms > 0 ? formatoTiempo(c.tiempo_ms) : '-'}</td>
                              <td className="px-4 py-2 font-mono text-xs">{c.estado ? <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 font-semibold">{textoDiferencia(c)}</span> : textoDiferencia(c)}</td>
                            </tr>
                            {abierta && (
                              <tr className="bg-gray-50">
                                <td colSpan={8} className="px-6 py-3">
                                  <p className="text-xs font-semibold text-gray-600 mb-2">Desglose por vuelta · dorsal {c.dorsal}</p>
                                  <table className="w-full max-w-md text-xs">
                                    <thead>
                                      <tr className="text-gray-500">
                                        <th className="text-left py-1 pr-4">Vuelta</th>
                                        <th className="text-left py-1 pr-4">Pos</th>
                                        <th className="text-left py-1 pr-4">Acumulado</th>
                                        <th className="text-left py-1">Tiempo de la vuelta</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {c.detalle.map((v) => (
                                        <tr key={v.vuelta} className="border-t border-gray-200">
                                          <td className="py-1 pr-4 font-semibold text-[#0d2240]">{v.vuelta}</td>
                                          <td className="py-1 pr-4 font-bold text-green-700">{v.posicion}º</td>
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
                  )}
                </div>
              );
            })}
          </div>
        )}

        <p className="text-center text-blue-400 text-xs mt-4">Se actualiza automáticamente · mtbcostarica.org</p>
      </div>
    </div>
  );
}
