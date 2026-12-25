-- ============================================================
-- Resultados oficiales: estados de corredor (-X lap, DNF, DSQ, DNS)
-- y resultados publicados (snapshot oficial por categoría).
-- ============================================================
-- Cómo correrlo: pegar TODO este bloque en Supabase -> SQL Editor -> Run.
-- Es seguro volver a correrlo (usa IF NOT EXISTS).
-- La app escribe con la anon key desde el navegador, por eso RLS queda
-- deshabilitado y con política abierta (igual que pasos_carrera).

-- 1) Estado de un corredor en una categoría (una fila por corredor)
--    LAP = sacado por la regla del 80% (se muestra como "-X lap")
--    DNF = no terminó · DSQ = descalificado · DNS = no salió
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

-- 2) Resultado oficial publicado de una categoría (copia fija, no cambia si luego se edita un paso)
create table if not exists public.resultados_publicados (
  carrera_id   uuid primary key references public.cronograma(id) on delete cascade,
  publicado_en timestamptz not null default now(),
  publicado_por text,
  datos        jsonb not null
);

alter table public.estados_corredor      disable row level security;
alter table public.resultados_publicados disable row level security;

drop policy if exists "estados_corredor anon" on public.estados_corredor;
create policy "estados_corredor anon" on public.estados_corredor
  for all to anon using (true) with check (true);

drop policy if exists "resultados_publicados anon" on public.resultados_publicados;
create policy "resultados_publicados anon" on public.resultados_publicados
  for all to anon using (true) with check (true);

grant select, insert, update, delete on public.estados_corredor      to anon;
grant select, insert, update, delete on public.resultados_publicados to anon;
