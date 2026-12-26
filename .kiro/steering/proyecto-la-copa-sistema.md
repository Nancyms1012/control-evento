# Memoria del proyecto: Sistema de cronometraje e inscripciones "La Copa" (ANCM)

Actualizado: 7 nov 2026. Leer completo al iniciar cualquier sesión sobre este proyecto.

## Usuaria y forma de trabajo
- Nancy (GitHub: Nancyms1012). Gestiona eventos de ciclismo de montaña (ANCM / La Copa) y triatlón (XTERRA CR). Dominio: raceclubhub.com.
- Trabaja solo desde el navegador. No puede instalar software. Todo deploy es `git push` a `main` (Cloudflare auto-deploy).
- UI y comunicación en español (voseo). Después de cada cambio debe recargar con Ctrl+Shift+R.
- Su Excel exporta CSV con separador `;` y codificación Windows-1252. Todo parser CSV debe aceptar `,` y `;` y tildes.
- Cédulas en notación científica al exportar de Excel (ej. 1,55831E+11): hay que formatear la columna como Texto.

## Apps y repos (todos en Cloudflare + Supabase compartida)
| App | Repo | URL | Rol |
|---|---|---|---|
| formulario-inscripciones | Nancyms1012/formulario-inscripciones | inscripciones.raceclubhub.com | Formulario, Admin, Check-in, Boxes, tab Consolidado |
| control-evento | Nancyms1012/control-evento | control.raceclubhub.com | Control de tiempos el día del evento (cronograma, control, tracking, /vivo) |
| admin-central | Nancyms1012/admin-central | admin-central-1u1.pages.dev | Carga de dorsales y boxes |
| control-competencia | Nancyms1012/control-competencia | n/d | App estática antigua |
| MTB-Costa_Rica | Nancyms1012/MTB-Costa_Rica (rama sitio-web-nuevo) | mtbcostarica.org | Sitio público ANCM (ver su propio .kiro/steering/proyecto-mtb.md) |

Clonar en el sandbox con `git clone https://github.com/Nancyms1012/<repo>.git`. El remote usa un gateway autenticado.

## Supabase (compartida)
- URL: https://ijqalxopeqyqfzwpfmfj.supabase.co. La anon key está en `src/lib/` de cada app (buscar con grep `supabase`). No copiarla a otros documentos.
- RLS deshabilitado en todas las tablas (acceso anónimo desde el navegador).
- GOTCHA: tablas nuevas se crean con RLS activo y el insert falla con `42501`. Correr `ALTER TABLE public.<t> DISABLE ROW LEVEL SECURITY;` y crear policy `FOR ALL TO anon USING(true) WITH CHECK(true)`.
- Nancy corre el SQL a mano en el SQL Editor de Supabase. Guardar el SQL en `supabase/*.sql` del repo.
- Plan gratuito: se pausa tras ~7 días de inactividad. Verificar que esté activo antes de un evento.
- Operaciones masivas de datos: se hacen por API REST con fetch desde node, no por SQL (la anon key no lista tablas vía OpenAPI).

### Tablas clave
- `inscripciones`: corredores de la fecha vigente (dorsal, nombre, cédula `numero_identificacion`, evento, categoria, provincia, canton, etc.).
- `inscripciones_historico`: copia por fecha (`fecha_evento` = 'VI' o 'VII', más `cargado_en`). Creada con `formulario-inscripciones/supabase/crear-inscripciones-historico.sql`. Cargadas: 709 filas (367 VI + 342 VII); 471 cédulas únicas, 227 en ambas fechas, 137 solo VI, 107 solo VII.
- `cronograma`: id, fecha, hora_salida, tipo (XCC/XCO), categoria, duracion_minutos, vueltas_totales.
- `pasos_carrera`: id, carrera_id (FK a cronograma), dorsal, vuelta, tiempo_ms, nombre, equipo, categoria, es_rezagado, timestamp, estado (columna existe, aún sin uso). Restricción única `unique_paso (carrera_id, dorsal, vuelta)`: para renumerar vueltas hay que hacerlo en 2 fases (temporales 101+, luego 1..n).
- `carreras` (vacía, heredada) y `usuarios_evento` (sin dorsales): no usar para tiempos.

## Reglas de negocio
- Evento interno `XCO+XCC+XCE` = inscritos de Cyclocross combinado. Se muestra "XCO+XCC+Cyclocross" al usuario. En el admin queda con el nombre interno (Nancy decidió dejarlo).
- XCE = Cyclocross. Quien corrió Cyclocross con dorsal distinto tiene una inscripción aparte con evento "XCE".
- Cupo Copa Kids: 130. Talla de camiseta en Kids: quitada. "Ligas menores": desactivada.
- Cyclocross sin pago por tarjeta (solo SINPE/efectivo).
- Match de un corredor entre fechas: por cédula (el nombre puede variar).
- Regla 80% XCC/XCO (por categoría, no por tanda): 80% = 80% del tiempo de la 1ª vuelta del líder de esa categoría (fijo). Desde la 2ª vuelta, límite de corte = acumulado del líder en su última vuelta + ese 80%. Los sacados se marcan "-X lap" con X = vueltas totales del líder menos vueltas completadas del corredor. Orden final: completos por tiempo, luego sacados con menos vueltas perdidas primero.

## Arquitectura de formulario-inscripciones
- Next.js 16 como servidor (NO static export). NO agregar `output: export`: rompe las rutas API (`/api/email`, `/api/inscripciones`, `/api/checkin`).
- Emails con Resend (`RESEND_API_KEY` en env). QR vía api.qrserver.com enlazando a `/mi-inscripcion?codigo=XXX`.
- Pago con tarjeta por links Tilopay por categoría. SINPE Móvil 6349-0950.
- Admin: `src/app/admin/page.tsx`. Tabs: inscripciones, resumen, cantones, control, consolidado. Usa `MapaProvincias` y `CANTONES_POR_PROVINCIA` (`@/lib/cantones`).
- Tab Consolidado (hecho, nov 2026): cards por fecha, mapa con filtro Ambas/VI/VII, detalle por cantón con %, detalle por corredor con columnas VI/VII ("—" si no corrió). Filtros globales evento/categoría (cards y mapa) y filtros propios en el detalle por corredor (`detEvento`, `detCategoria`). Datos de `inscripciones_historico`.
- Build de verificación: `cd formulario-inscripciones && bash -lc 'npm run build'`. Antes de commitear: `git checkout -- package-lock.json`.
- Respaldo de la VI Fecha: `formulario-inscripciones/respaldos/inscripciones_la_copa_2026-09-26.csv` (367 filas).

## Arquitectura de control-evento (en producción)
- Cronómetro por hora real (`Date.now()`), sobrevive a bloqueo de pantalla y recarga (localStorage `controlEvento_salidas`). Formato `h:mm:ss.cc`.
- /cronograma: select de categorías (`src/lib/categorias.ts`), selección múltiple, carga CSV (`fecha;hora_salida;categoria;tiempo_vueltas;evento`), editar, "Eliminar todo". Cyclocross se carga como XCC.
- /control: elegir tanda, marcar categorías, "Dar salida". Desfase por categoría (m:ss). Solo se digita el dorsal; categoría se toma de `inscripciones`. Tabs "Registro" y "Por vuelta". Panel 80% en vivo. Cerrar/reabrir salida.
- /tracking: por salida y categoría, desglose por vuelta, refresco cada 5 s. La vuelta se recalcula por orden de tiempo (ignora el campo guardado).
- /vivo: página pública para transmisión, detecta la tanda en curso.
- Respaldos de las 2 fechas: `control-evento/respaldos/resultados_pasos.csv` y `resultados_backup.json` (819 pasos: 346 del 31/10 y 473 del 01/11).
- Handoff histórico más largo: `control-evento/HANDOFF-CONTEXTO-ACTUAL.md`.

## DNF y -X lap manual (dic 2026)
- Los resultados oficiales de La Copa se publican en mtbcostarica.org (repo MTB-Costa_Rica, `data/resultados.json` y `data/general.json`). NO hay página de resultados en control-evento (se probó una `/resultados` y Nancy pidió quitarla). El banner "Carrera en vivo" del inicio del sitio llevaba a `https://control.raceclubhub.com/vivo` (hoy desactivado; se reactiva cambiando el bloque `.live-race-link` en `index.html`).
- SQL a correr UNA vez en Supabase: `control-evento/supabase/estados-corredor.sql` (tabla `estados_corredor`, RLS deshabilitado + policy anon). Mientras no se corra, el panel muestra un aviso y todo lo demás funciona.
- `src/lib/clasificacion.ts`: única fuente de la clasificación (vuelta recalculada por tiempo + estados). Orden: sin estado → -X lap → DNF → DSQ → DNS. X = vueltas del líder − vueltas del corredor (se puede forzar con `vueltas_perdidas`).
- /control: panel "Sacados y no finalizados" (`control/EstadosPanel.tsx`): dorsal + estado (LAP/DNF/DSQ/DNS) + nota. /tracking y /vivo: columna "Dif." (`+0:20.00`, `-1 lap`, `DNF`).
- Datos de la VII Fecha con problemas: dorsal 752 aparece en Máster A con 1 vuelta ("Por definir") además de Máster B; dorsales 714 y 764 también con "Por definir".
- El Cronómetro de Ciclismo tendrá su propia página oficial de tiempos, separada de La Copa (decisión de Nancy, dic 2026).

## Archivo de fechas (dic 2026)
- Decisión de Nancy: los datos de cada fecha SE ARCHIVAN (no se borran). SQL a correr una vez: `control-evento/supabase/historico-fechas.sql` (tablas `historico_cronograma`, `historico_pasos`, `historico_estados`: id original, `carrera_id`, `fecha_evento` ('VII'...), fila completa en `datos` jsonb, sin FK).
- /cronograma tiene el panel "📦 Archivar fecha" (`ArchivarFecha.tsx`, lógica en `src/lib/archivo.ts`): copia la fecha elegida al histórico y VERIFICA conteos. "Eliminar todo" avisa y pide confirmación extra si hay datos sin archivar (borrar cronograma borra sus pasos por la FK en cascada).
- Pendiente: archivar la VII Fecha (31/10 = 25 categorías y 346 pasos; 01/11 = 18 categorías y 473 pasos; etiqueta 'VII') en cuanto Nancy corra el SQL. Respaldo extra en `respaldos/`.

## Correcciones de datos ya aplicadas (VII Fecha, vía API REST)
- Dorsales viejos vaciados y dorsales de la VII cargados por cédula + categoría.
- 5 inscripciones XCE creadas: Jeffrey Herrera, Enrique Artavia, Elber Herrera, Francisco Mora (Cyclocross Máster Masc) y Ean Sunsin (Cyclocross Élite Masc).
- Dorsal 91 (Isabel García): su paso del 01/11 se movió a Élite Femenino.
- Vueltas renumeradas por tiempo en dorsales 163, 316 y 345.
- Tanda 7 (Máster B XCO 01/11), dorsal 752: Nancy decidió dejarlo con el tiempo v3 = 49:30.84 (−30 s).

## Trampas del sandbox
- `node` no está en el PATH: usar `bash -lc 'node ...'`.
- El repo local de formulario-inscripciones se corrompió una vez ("bad object"). Si pasa: clonar fresco a `fi-fresh`, copiar los archivos editados, commitear desde ahí y borrar `fi-fresh`.
- Hay archivos sueltos `_*.json` y `_cargar_vi.mjs` en `/projects/sandbox/` (datos temporales de cargas). No son parte de ningún repo.

## Pendientes
1. Histórico: cronograma/pasos YA tienen "Archivar fecha" (ver arriba). Falta lo mismo para `inscripciones` (archivar en `inscripciones_historico` antes de limpiar para la fecha nueva). Falta diseñar (propuesta: botón "Cerrar fecha" en el admin que copia `inscripciones` a la tabla histórica con el `fecha_evento` elegido).
2. (HECHO; falta correr `supabase/estados-corredor.sql` y probar en carrera) DNF y "-X lap" manual.
3. Mujeres de la tanda 8 (01/11): salieron +1:00 y no +1:30 como se cargó el desfase. Sin corregir (diferencia de 30 s en esos pasos).
4. Tiempos de tanda 7 vueltas 2-4 (Máster B carrera 250c71d3 y Open 75c8c890): el desfase se aplicó solo a la vuelta 1. Nancy lo dejó así. Si se retoma, verificar antes por riesgo de doble resta.
5. Puntos por categoría (Guía Técnica), pasos editables con audit trail.
6. Respaldo periódico de resultados.
