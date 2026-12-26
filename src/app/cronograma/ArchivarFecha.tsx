'use client';

// Archiva una fecha completa (cronograma + pasos + estados) en las tablas historico_*.
// No borra nada: primero se archiva y se verifica; recién después se puede usar "Eliminar todo".

import { useEffect, useState } from 'react';
import { archivarFecha, estadoArchivo } from '@/lib/archivo';

interface Props {
  eventos: { id: string; fecha: string }[];
}

const SUGERENCIAS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export default function ArchivarFecha({ eventos }: Props) {
  const fechas = Array.from(new Set(eventos.map((e) => e.fecha))).sort();
  const [fecha, setFecha] = useState('');
  const [etiqueta, setEtiqueta] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);
  const [estado, setEstado] = useState<string>('');

  useEffect(() => { if (!fecha && fechas.length) setFecha(fechas[0]); }, [fechas, fecha]);

  useEffect(() => {
    (async () => {
      if (!fecha) { setEstado(''); return; }
      try {
        const e = await estadoArchivo(eventos.filter((x) => x.fecha === fecha).map((x) => x.id));
        if (e.sinTabla) setEstado('Falta correr supabase/historico-fechas.sql en Supabase.');
        else if (e.faltanCategorias === 0 && e.faltanPasos === 0) setEstado('✓ Esta fecha ya está archivada.');
        else setEstado(`Sin archivar (${e.faltanCategorias} categorías, ${e.faltanPasos} pasos).`);
      } catch { setEstado(''); }
    })();
  }, [fecha, eventos, msg]);

  const archivar = async () => {
    if (!fecha || !etiqueta.trim()) { setMsg({ tipo: 'error', texto: 'Elegí la fecha y escribí cómo se llama (ej. VII).' }); return; }
    if (!confirm(`Archivar la fecha ${fecha} como "${etiqueta.trim()}"?\n\nSe COPIA al histórico. No se borra nada de la app.`)) return;
    setTrabajando(true);
    setMsg(null);
    try {
      const r = await archivarFecha(fecha, etiqueta.trim());
      setMsg({ tipo: 'ok', texto: `✓ Archivado y verificado: ${r.categorias} categorías, ${r.pasos} pasos, ${r.estados} estados. Ya podés usar "Eliminar todo" si querés limpiar la app.` });
    } catch (err) {
      const t = err instanceof Error ? err.message : String(err);
      setMsg({ tipo: 'error', texto: /does not exist|schema cache/i.test(t) ? 'Falta crear las tablas del histórico: corré supabase/historico-fechas.sql en Supabase → SQL Editor.' : 'No se pudo archivar: ' + t });
    } finally {
      setTrabajando(false);
    }
  };

  if (fechas.length === 0) return null;

  return (
    <div className="bg-white rounded-xl shadow-md p-6 mb-6">
      <h2 className="text-lg font-bold text-[#0d2240] mb-1">📦 Archivar fecha</h2>
      <p className="text-sm text-gray-600 mb-3">
        Guarda una copia de la fecha (cronograma, pasos y -X lap/DNF) en el histórico. Hacelo ANTES de “Eliminar todo” y de cargar la fecha siguiente.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs text-gray-500 mb-1">Fecha</label>
          <select value={fecha} onChange={(e) => { setFecha(e.target.value); setMsg(null); }} className="px-3 py-2 border border-gray-300 rounded-lg">
            {fechas.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 mb-1">Nombre de la fecha</label>
          <input value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)} list="etiquetas-fecha" placeholder="VII" className="w-28 px-3 py-2 border border-gray-300 rounded-lg" />
          <datalist id="etiquetas-fecha">{SUGERENCIAS.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <button onClick={archivar} disabled={trabajando} className="px-4 py-2 rounded-lg bg-[#1a4f8b] text-white font-semibold disabled:opacity-50">
          {trabajando ? 'Archivando…' : 'Archivar esta fecha'}
        </button>
        {estado && <span className="text-sm text-gray-600">{estado}</span>}
      </div>
      {msg && <p className={`text-sm mt-3 ${msg.tipo === 'ok' ? 'text-green-700' : 'text-red-700'}`}>{msg.texto}</p>}
    </div>
  );
}
