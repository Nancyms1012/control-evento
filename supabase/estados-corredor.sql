-- ============================================================
-- Estados de corredor: -X lap (sacado por el 80%), DNF, DSQ, DNS
-- ============================================================
-- Cómo correrlo: pegar TODO este bloque en Supabase -> SQL Editor -> Run.
-- Es seguro volver a correrlo (usa IF NOT EXISTS).
-- La app escribe con la anon key desde el navegador, por eso RLS queda
-- deshabilitado y con política abierta (igual que pasos_carrera).

create table if not exists public.estados_corredor (
  id               uuid primary key default gen_random_uuid(),
  carrera_id       uuid not null references public.cronograma(id) on delete cascade,
  dorsal           text not null,
  estado           text not null check (estado in ('LAP', 'DNF', 'DSQ', 'DNS')),
  vueltas_perdidas integer,            -- opcional: si es null se calcula (vueltas del líder - vueltas del corredor)
  nombre           text,
  equipo           text,
  nota             text,
  creado_en        timestamptz not null default now(),
  unique (carrera_id, dorsal)
);

alter table public.estados_corredor disable row level security;

drop policy if exists "estados_corredor anon" on public.estados_corredor;
create policy "estados_corredor anon" on public.estados_corredor
  for all to anon using (true) with check (true);

grant select, insert, update, delete on public.estados_corredor to anon;
