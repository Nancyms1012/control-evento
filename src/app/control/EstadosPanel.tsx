'use client';

// Panel del Control para marcar a un corredor como "-X lap" (sacado por el 80%), DNF, DSQ o DNS.
// El X se calcula solo (vueltas del líder − vueltas del corredor). Se guarda en `estados_corredor`.

import { useEffect, useMemo, useState } from 'react';
import { supabaseClient } from '@/lib/supabase-client';
import { clasificar, esErrorTablaInexistente, textoDiferencia, EstadoCorredor, EstadoReg, PasoBase } from '@/lib/clasificacion';

interface Props {
  eventos: { id: string; categoria: string }[];
  pasos: PasoBase[];
}

const OPCIONES: { valor: EstadoCorredor; texto: string }[] = [
  { valor: 'LAP', texto: '-X lap (sacado por el 80%)' },
  { valor: 'DNF', texto: 'DNF (no terminó)' },
  { valor: 'DSQ', texto: 'DSQ (descalificado)' },
  { valor: 'DNS', texto: 'DNS (no salió)' },
];

export default function EstadosPanel({ eventos, pasos }: Props) {
  const [estados, setEstados] = useState<EstadoReg[]>([]);
  const [faltaSql, setFaltaSql] = useState(false);
  const [dorsal, setDorsal] = useState('');
  const [estado, setEstado] = useState<EstadoCorredor>('LAP');
  const [nota, setNota] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const claveIds = eventos.map((e) => e.id).join(',');

  const cargar = async () => {
    if (!claveIds) { setEstados([]); return; }
    const { data, error } = await supabaseClient.from('estados_corredor').select('*').in('carrera_id', claveIds.split(','));
    if (error) {
      if (esErrorTablaInexistente(error)) setFaltaSql(true);
      return;
    }
    setFaltaSql(false);
    setEstados((data || []) as EstadoReg[]);
  };

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveIds]);

  const marcar = async () => {
    const d = dorsal.trim();
    if (!d) return;
    setGuardando(true);
    setMsg(null);
    try {
      // 1) ¿A qué categoría pertenece? Primero por sus pasos; si no tiene, por inscripciones.
      let carreraId = pasos.find((p) => p.dorsal === d && eventos.some((e) => e.id === p.carrera_id))?.carrera_id;
      let nombre = pasos.find((p) => p.dorsal === d)?.nombre || '';
      let equipo = pasos.find((p) => p.dorsal === d)?.equipo || '';
      if (!carreraId || !nombre) {
        const { data: ins } = await supabaseClient
          .from('inscripciones')
          .select('nombre, primer_apellido, segundo_apellido, equipo, categoria')
          .eq('dorsal', d)
          .limit(1)
          .maybeSingle();
        if (ins) {
          nombre = nombre || [ins.nombre, ins.primer_apellido, ins.segundo_apellido].filter(Boolean).join(' ').trim();
          equipo = equipo || ins.equipo || '';
          if (!carreraId) carreraId = eventos.find((e) => e.categoria === ins.categoria)?.id;
        }
      }
      if (!carreraId && eventos.length === 1) carreraId = eventos[0].id;
      if (!carreraId) {
        setMsg({ tipo: 'error', texto: `No sé a qué categoría de esta salida pertenece el dorsal ${d}. Regístrale al menos un paso o revisa que esté inscrito.` });
        return;
      }
      const { error } = await supabaseClient
        .from('estados_corredor')
        .upsert({ carrera_id: carreraId, dorsal: d, estado, nombre: nombre || null, equipo: equipo || null, nota: nota.trim() || null },
          { onConflict: 'carrera_id,dorsal' });
      if (error) throw error;
      setMsg({ tipo: 'ok', texto: `✓ Dorsal ${d}${nombre ? ' (' + nombre + ')' : ''} marcado como ${estado === 'LAP' ? '-X lap' : estado}.` });
      setDorsal('');
      setNota('');
      await cargar();
    } catch (err) {
      if (esErrorTablaInexistente(err)) setFaltaSql(true);
      setMsg({ tipo: 'error', texto: 'No se pudo guardar: ' + (err instanceof Error ? err.message : (err as { message?: string })?.message || 'error desconocido') });
    } finally {
      setGuardando(false);
    }
  };

  const quitar = async (carreraId: string, d: string) => {
    if (!confirm(`¿Quitar el estado del dorsal ${d}?`)) return;
    const { error } = await supabaseClient.from('estados_corredor').delete().eq('carrera_id', carreraId).eq('dorsal', d);
    if (error) { setMsg({ tipo: 'error', texto: 'No se pudo quitar: ' + error.message }); return; }
    await cargar();
  };

  // Por categoría: filas con estado ya calculadas (X automático)
  const porCategoria = useMemo(() => {
    return eventos.map((e) => {
      const ps = pasos.filter((p) => p.carrera_id === e.id);
      const es = estados.filter((x) => x.carrera_id === e.id);
      const filas = clasificar(ps, es).filas.filter((f) => f.estado);
      return { evento: e, filas };
    }).filter((x) => x.filas.length > 0);
  }, [eventos, pasos, estados]);

  return (
    <div className="border-t border-gray-100 pt-3 mt-3">
      <p className="text-sm font-bold text-[#0d2240] uppercase mb-2 px-3 py-2 rounded-lg border border-[#0d2240] bg-[#EEFFB3]">Sacados y no finalizados (-X lap · DNF · DSQ · DNS)</p>

      {faltaSql && (
        <p className="text-sm bg-amber-50 text-amber-800 rounded-lg px-3 py-2 mb-2">
          ⚠ Falta crear las tablas. Corré <code>supabase/estados-corredor.sql</code> en Supabase → SQL Editor.
        </p>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Dorsal</label>
          <input
            value={dorsal}
            onChange={(e) => setDorsal(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && marcar()}
            className="w-24 px-3 py-2 border border-gray-300 rounded-lg"
            placeholder="101"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Estado</label>
          <select value={estado} onChange={(e) => setEstado(e.target.value as EstadoCorredor)} className="px-3 py-2 border border-gray-300 rounded-lg">
            {OPCIONES.map((o) => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
          </select>
        </div>
        <div className="flex-1 min-w-[160px]">
          <label className="block text-xs text-gray-500 mb-1">Nota (opcional)</label>
          <input value={nota} onChange={(e) => setNota(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="Ej: caída, mecánico" />
        </div>
        <button onClick={marcar} disabled={guardando || !dorsal.trim()} className="px-4 py-2 rounded-lg bg-[#1a4f8b] text-white font-semibold disabled:opacity-50">
          Marcar
        </button>
      </div>
      <p className="text-xs text-gray-400 mt-1">En “-X lap”, la X se calcula sola (vueltas del líder − vueltas del corredor).</p>
      {msg && <p className={`text-sm mt-2 ${msg.tipo === 'ok' ? 'text-green-700' : 'text-red-700'}`}>{msg.texto}</p>}

      {porCategoria.length > 0 && (
        <div className="mt-3 space-y-2">
          {porCategoria.map(({ evento, filas }) => (
            <div key={evento.id} className="bg-gray-50 rounded-lg px-3 py-2">
              <p className="text-sm font-semibold text-[#0d2240] mb-1">{evento.categoria}</p>
              <ul className="text-sm space-y-1">
                {filas.map((f) => (
                  <li key={f.dorsal} className="flex items-center gap-2">
                    <span className="font-bold w-12">#{f.dorsal}</span>
                    <span className="flex-1 truncate">{f.nombre}</span>
                    <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-xs font-semibold">{textoDiferencia(f)}</span>
                    {f.nota && <span className="text-xs text-gray-500 truncate max-w-[140px]">{f.nota}</span>}
                    <button onClick={() => quitar(evento.id, f.dorsal)} className="text-gray-400 hover:text-red-700" title="Quitar">✕</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
