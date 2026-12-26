-- ============================================================
-- Histórico de fechas: archivo de cronograma, pasos y estados
-- ============================================================
-- Guarda una COPIA de cada fecha (cronograma + pasos + estados) antes de limpiar la app
-- para la siguiente fecha. Cada fila original se guarda completa en `datos` (jsonb),
-- así no se pierde nada aunque la estructura de las tablas cambie.
-- Sin llaves foráneas: se puede vaciar el cronograma sin tocar el histórico.
--
-- Cómo correrlo: pegar TODO este bloque en Supabase -> SQL Editor -> Run.
-- Es seguro volver a correrlo (usa IF NOT EXISTS).

create table if not exists public.historico_cronograma (
  id           uuid primary key,          -- el mismo id que tenía en cronograma
  fecha_evento text not null,             -- etiqueta de la fecha: 'VII', 'VIII', ...
  datos        jsonb not null,
  archivado_en timestamptz not null default now()
);

create table if not exists public.historico_pasos (
  id           uuid primary key,          -- el mismo id que tenía en pasos_carrera
  carrera_id   uuid not null,
  fecha_evento text not null,
  datos        jsonb not null,
  archivado_en timestamptz not null default now()
);
create index if not exists historico_pasos_carrera_idx on public.historico_pasos (carrera_id);

create table if not exists public.historico_estados (
  id           uuid primary key,          -- el mismo id que tenía en estados_corredor
  carrera_id   uuid not null,
  fecha_evento text not null,
  datos        jsonb not null,
  archivado_en timestamptz not null default now()
);

alter table public.historico_cronograma disable row level security;
alter table public.historico_pasos      disable row level security;
alter table public.historico_estados    disable row level security;

drop policy if exists "historico_cronograma anon" on public.historico_cronograma;
create policy "historico_cronograma anon" on public.historico_cronograma for all to anon using (true) with check (true);
drop policy if exists "historico_pasos anon" on public.historico_pasos;
create policy "historico_pasos anon" on public.historico_pasos for all to anon using (true) with check (true);
drop policy if exists "historico_estados anon" on public.historico_estados;
create policy "historico_estados anon" on public.historico_estados for all to anon using (true) with check (true);

grant select, insert, update, delete on public.historico_cronograma to anon;
grant select, insert, update, delete on public.historico_pasos      to anon;
grant select, insert, update, delete on public.historico_estados    to anon;
