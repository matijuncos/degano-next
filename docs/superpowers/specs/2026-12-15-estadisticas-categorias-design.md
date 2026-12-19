# Estadísticas + Categorías de evento + permisos de clientes/lugares

Fecha: 15/12/2026. Pedido de Juan (dueño), diseño elegido: **Propuesta B** (informe con menú lateral,
artefacto https://claude.ai/artifact/H1gG5xbbXbBrS7iYFsQxSm).

## Por qué

Juan quiere saber cómo viene la empresa sin pedir planillas: cuántos eventos se hacen (total, por mes,
por año, por tipo), qué clientes dan más trabajo, qué equipos rinden y cuáles conviene comprar o revisar,
y cuánta plata se presupuestó y falta cobrar. Hoy el "Tipo de evento" es texto libre (55 variantes, con
errores: "Cumpeaños", "fiesa de xv", "mltiempresarial"), así que no se puede contar por tipo sin adivinar.
Por eso el tipo pasa a ser una **lista administrable** (categorías).

Además, el manager hoy crea clientes y deja lugares a medias aunque la regla dice que no puede:
quedan datos fantasma. Se corrige.

## Se entrega en 3 partes (cada una con su revisión)

1. **Permisos de clientes y lugares** (bugs).
2. **Categorías de evento.**
3. **Estadísticas.**

---

## Parte 1 — Permisos de clientes y lugares (opción A, decidida)

Regla (ya en `src/types/auth.ts`): manager **no crea** clientes ni lugares. Decisión del usuario
(15/12/2026): **se bloquea**, nada de guardar a medias ("si el admin no lo hace quedan datos fantasma").

**Clientes**
- `ClientForm`: sin `canCreateClients` no aparece "Crear Nuevo Cliente" (principal ni extra). Solo elige
  de la lista. Aviso: "¿Cliente nuevo? Pedile a un admin que lo cargue."
- `postEvent`: si el cliente principal o un extra no existe y el rol no tiene `canCreateClients` → **403
  con mensaje claro y no se crea nada** (validación ANTES de crear el evento).
- **Bug encontrado — teléfonos `****`:** `postEvent` no restaura teléfonos ofuscados (sí lo hace
  `updateEvent`). Manager elige un cliente existente → el evento se guarda con `****` y, si es extra con
  `_id`, se **pisa el teléfono real en `clients`**. En QA: 1 evento con `****` en el principal y 1 en un
  extra. Arreglo: el cliente principal y los extras se identifican por `_id` (el form lo manda) y el
  servidor toma el teléfono real de `clients`; un valor `/^\*+$/` nunca se persiste ni pisa `clients`
  (misma lógica pura que `updateEvent`, extraída y testeada). Nunca se actualiza `clients` con datos de
  quien no los puede ver.
- Datos viejos con `****`: script de simulación que lista los eventos afectados y propone el teléfono
  real desde `clients` (por `_id`/nombre); `--apply` solo si el usuario lo aprueba.

**Lugares**
- Nuevo evento (`EventForm`): sin `canCreateSalons` el campo Lugar solo elige lugares existentes; si
  escribe uno que no existe → aviso "Lugar nuevo: pedile a un admin que lo cree en Lugares" y **no se puede
  finalizar** con ese lugar. Hoy el POST falla y solo queda en consola.
- Página del evento: "Lugar" hoy es texto libre (`EditableData property='lugar'`). Pasa a elegir de la
  lista de lugares (todos los roles; el admin además puede crear uno nuevo, como en Nuevo evento) y al
  elegir copia los datos del lugar igual que Nuevo evento.
- `postEvent`/`updateEvent`: si `lugar` no existe en `salons` y el rol no tiene `canCreateSalons` → 400/403
  con mensaje claro. (Comparación con `venueNameFilter`.)
- Datos viejos: en QA hay 5 lugares usados en eventos sin ficha. Se listan con un script (solo lectura) para
  que el admin los cree o los una desde `/lugares`. No se crean solos.

---

## Parte 2 — Categorías de evento

**Qué es:** una lista administrable (colección `event_categories`: `name`, `archived?`, `createdAt`).
Es **independiente** de Evento/Alquiler (`eventKind`): no lo cambia ni depende de él. "Alquiler" es una
categoría más.

**Permisos** (decidido): elegir la categoría = quien crea/edita eventos (**admin y manager**). Crear,
renombrar y archivar = **solo admin** (también desde el formulario, como los roles de STAFF). Ver = todos.
Manager sin la categoría que necesita → aviso "pedile a un admin que la agregue".

**Lista inicial** (Juan + datos): Boda · Fiesta de XV · Empresarial / Corporativo · Fiesta de Fin de Año ·
Show en Vivo · Alquiler · Cumpleaños de 40 · de 50 · de 55 · de 60 · de 70 · de 80 · de 90 · **Otros**.
Pendiente que Juan defina: Egresados/Colación, escolares (Kinder, maestro, feria), Bat mitzvá, etc. Se
cargan como datos (no cambia código). "Cumpleaños de 1" va a Otros (pedido del usuario: es un error).

**En el evento:** campo nuevo `categoryId` + se sigue guardando **`type` = nombre de la categoría**.
`type` se usa en más de 15 lugares (título del calendario, carpeta, PDFs, Cobros, choques, historial de
equipos): así todo sigue igual sin tocarlos. Renombrar una categoría actualiza `type` de los eventos con
ese `categoryId` (como `refreshRoleLabels`).
- Nuevo evento: el input "Tipo de evento *" pasa a un `Select` buscable (obligatorio). Alquiler: hoy
  `type` se precarga "Alquiler" (regla 11) → se precarga la categoría Alquiler, editable.
- Página del evento: "Tipo de evento" pasa a `Select`. Manda `{ _id, categoryId }` (cuerpo parcial);
  el servidor completa `type`.
- Servidor (`postEvent`/`updateEvent`): valida que `categoryId` exista y no esté archivada (archivada se
  acepta si el evento ya la tenía), y pone `type` desde la categoría. Nunca toma `type` suelto si viene
  `categoryId`. Si un cuerpo parcial no trae `categoryId`, no se toca nada.
- Evento viejo sin categoría: se ve su `type` de siempre + "Sin categoría"; no se obliga a elegir al
  editar otra cosa.

**Datos viejos (migración):** `scripts/migrate-event-categories.ts --db=<base>`: simulación por defecto,
`--apply` para escribir. Asigna `categoryId` por coincidencia normalizada + mapa de errores conocidos
("cumpeaños de 50" → de 50, "fiesa de xv" → XV, "evento empresarial/corporativo" → Empresarial…) y
deja `type` = nombre de la categoría en los que asigna. Lo que no coincide queda sin categoría.
Pantalla admin "Sin categoría" (en la misma pantalla de la lista) para asignarlos de a varios.

**Pantalla de la lista:** dentro de Estadísticas o como ítem propio del menú admin (decisión del builder:
propongo una pestaña "Categorías" en Estadísticas, admin) con: crear, renombrar, archivar/restaurar,
cantidad de eventos por categoría y la lista "Sin categoría" para asignar.

---

## Parte 3 — Estadísticas (Propuesta B)

**Solo admin**: ítem "Estadísticas" en el NavBar solo para admin; `/estadisticas` redirige si no es
admin; `GET /api/stats` con `withAdminAuth`.

**Datos desde que arrancó la app** (feb 2026). Los montos son **estimados** (Juan lo sabe: no todos los
eventos tienen datos completos); la pantalla lo dice.

**Secciones** (las del artefacto B, menú lateral):
- **Resumen:** "Lo que hay que saber" (frases calculadas), eventos por mes (línea, hechos vs agendados),
  de qué tipo son (por categoría), clientes que más eventos dieron, dónde trabajamos (lugares), próximos.
- **Equipos:** los que más trabajan (usos/días), los que más generan (estimado = usos × precio de lista),
  conviene comprar (más tercerizados), conviene revisar (stock parado).
- **Plata y temporada:** presupuestado por mes, cuánto deja cada tipo (ticket promedio), falta cobrar
  (cartel + lista), cuándo se trabaja (día de semana), anticipación de reserva, quién trabajó más (staff).

**Filtros:** período (2026 / todo / próximos) y Evento / Alquiler / Todos. Se recuerdan en el navegador.

**Agrupación por tipo:** por categoría. Con ~14 categorías la dona muestra las 6 más grandes + "Resto"
(resumen visual, permitido) y al lado la lista **completa** de categorías con su número. Eventos sin
categoría → "Sin categoría".

**Performance:** 1 request al entrar (`/api/stats` devuelve todo pre-agregado por período × tipo, como
el prototipo: ~30 KB). Cambiar filtro o sección = 0 requests. Spinner/esqueleto mientras carga, nunca
"sin datos" antes de la respuesta. En el servidor, consultas independientes con `Promise.all` y
projections mínimas. Hoy son 223 eventos; crece ~300/año: sin problema.

**Lógica pura testeada** (`src/utils/stats/`): agrupar clientes (teléfono normalizado, si no nombre),
montos guardados como texto → número, presupuestado/cobrado/pendiente, uso y rentabilidad estimada de
equipos, stock parado, insights. El endpoint solo junta datos y llama a estas funciones.

**Charts:** `@mantine/charts` (ya instalado) con los colores de la app (los del artefacto B).

---

## Puntos de integración (para validar)

| Punto | Qué pasa |
|---|---|
| Crear evento | Select de categoría obligatorio; cliente/lugar solo existentes para manager |
| Editar evento (página) | Tipo y Lugar pasan a Select; cuerpos parciales `{ _id, categoryId }` / `{ _id, lugar… }` |
| Drawer del calendario | Muestra `type` (sin cambios) |
| Borrador Nuevo evento | Guarda y restaura `categoryId` |
| Listas / calendario / PDFs / Cobros / choques | Siguen leyendo `type` (sin cambios) |
| Projections | `getEvents` y `getEvent` suman `categoryId` |
| Permisos | Stats y ABM de categorías: admin (front + `withAdminAuth`). Elegir: admin+manager. Clientes/lugares nuevos: solo admin, front + servidor |
| Ofuscación | `postEvent` deja de guardar `****`; `/api/stats` no devuelve teléfonos |
| Datos viejos | Migración de categorías (simulación → apply), script de `****`, lista de lugares sin ficha |
| Mobile 390px | Selects y estadísticas (menú lateral → arriba en celular, como el prototipo) |
| Tema claro `/calendar` | No aplica |
| Performance | Stats 1 request; categorías precargadas al montar el formulario (0 al abrir el select) |

## No entra

- Pagos que no están cargados en la app (el "falta cobrar" refleja lo que hay).
- Recuperación de inversión de equipos (`investmentPrice` parece estar en USD: falta confirmar con Juan).
- Agrupar categorías (ej. todos los cumpleaños juntos): se puede después si Juan lo pide.

## Decisiones tomadas por mí (corregibles)

- `type` se mantiene como copia del nombre de la categoría (no se borra el campo).
- La migración reescribe `type` de los eventos que categoriza (ej. "Evento corporativo" pasa a
  "Empresarial / Corporativo" en el calendario).
- Pantalla de categorías como pestaña dentro de Estadísticas.
- Dona: 6 + "Resto", lista completa al lado.
- En la página del evento, el Lugar pasa a lista para todos los roles (el admin puede crear desde ahí).

## Orden del deploy a prod (OBLIGATORIO)

1. **Antes del deploy**: `npx tsx scripts/migrate-event-categories.ts --db=degano-app` (simulación), revisar, y `--apply`. Crea las 18 categorías (con su clave única; el 18/12 se sumaron Fiesta de Egresados, Colación, Evento Escolar y Bar / Bat Mitzvá) y asigna las de los eventos viejos. También crea el índice `stats_bajas` en `equipmentHistory` (bajas de Estadísticas; en QA pasó de recorrer todo el historial a 6 registros). Sin esto, el manager no puede crear eventos (la lista estaría vacía).
2. Deploy.
3. Admin: Administrar tipos de evento → "Sin categoría" para asignar lo que quedó (cuando Juan defina Egresados, escolares, etc.).
4. Opcional: `scripts/fix-obfuscated-phones.ts --db=degano-app` (simulación → `--apply`) y `scripts/report-venues-without-record.ts --db=degano-app`.
Una pestaña abierta con la versión anterior sigue pudiendo crear eventos si su "Tipo" coincide con una categoría.
