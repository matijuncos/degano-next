# Parte 1 — Permisos de clientes y lugares · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El manager (y cualquiera sin `canCreateClients`/`canCreateSalons`) solo elige clientes y lugares existentes, en el front y en el servidor; y nunca se persiste un teléfono `****`.

**Architecture:** Lógica pura nueva en `src/utils/clientGuard.ts` (decide qué cliente es existente, qué teléfono vale, qué se inserta/actualiza o qué error devolver) y `venueExists` en `src/utils/venues.ts`. `postEvent`/`updateEvent` la usan antes de escribir nada. El front esconde "crear nuevo" y bloquea lugares inexistentes. Scripts de solo lectura/simulación para los datos viejos.

**Tech Stack:** Next.js 14 App Router, MongoDB driver, Mantine v8, Vitest, tsx para scripts.

**Spec:** `docs/superpowers/specs/2026-12-15-estadisticas-categorias-design.md` (Parte 1)

## Global Constraints

- Código en inglés; comentarios, mensajes y UI en español.
- Permisos desde `getPermissions(context.role)` (`canCreateClients`, `canCreateSalons`, `canViewClientPhones`). Admin tiene todos; manager y viewer no crean clientes ni lugares.
- Un valor `/^\*+$/` (trim) jamás se guarda en `events` ni en `clients`.
- Validación de permisos ANTES de crear/modificar nada (ni evento, ni reservas, ni clientes).
- Cuerpos parciales: `updateEvent` solo valida `lugar`/`extraClients` si vienen en el body.
- Nombres de lugar se comparan con `venueMatchKey` (sin mayúsculas ni espacios de más).
- Mensajes exactos:
  - Cliente: `El cliente "<nombre>" no está cargado. Solo un admin puede cargar clientes nuevos.`
  - Lugar: `El lugar "<nombre>" no está cargado. Pedile a un admin que lo cree en Lugares.`
- Scripts: `--db=<base>` obligatorio, simulación por defecto, `--apply` para escribir. Nunca `'degano-app'` en `src/` (usar `DB_NAME`).

## Review Focus

1. Evento viejo cuyo `lugar` no tiene ficha (hay 5 en QA): un manager edita OTRO campo (EditableData manda el evento entero) → no debe dar 403. Test en Task 2 (`lugarChangeNeedsCheck`).
2. Manager elige un cliente existente (le llega `****`) → el evento queda con el teléfono real y `clients` no se toca. Test en Task 1.
3. Reintento de `postEvent` (mismo `folderId`) después de que el cliente ya se insertó → encontrado por `_id` o nombre+teléfono, no se duplica. Test en Task 1.
4. "Salón  Los Pinos " vs "salón los pinos" cuenta como existente. Test en Task 2.
5. Borrador de Nuevo evento restaurado con un lugar escrito a mano que no existe, abierto por un manager → bloqueado al pasar de pestaña con el mensaje. Verificación manual en Task 4.

---

### Task 1: `clientGuard` — lógica pura de clientes del evento

**Files:**
- Create: `src/utils/clientGuard.ts`
- Test: `src/utils/clientGuard.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const isObfuscatedPhone: (v: unknown) => boolean;
  export interface ClientInput { _id?: string; fullName: string; phoneNumber?: string; email?: string; age?: string; address?: string; rol?: string }
  export interface StoredClient { _id: string; fullName: string; phoneNumber?: string }
  export interface ClientLookup { byId: Map<string, StoredClient>; byNamePhone: (fullName: string, phone: string) => StoredClient | undefined }
  export interface ClientPerms { canCreate: boolean; canViewPhones: boolean }
  export type ClientPlan =
    | { ok: true; client: ClientInput & { _id?: string }; existing: StoredClient | null; insert: boolean; update: Record<string, unknown> | null }
    | { ok: false; error: string };
  export function planClient(input: ClientInput, lookup: ClientLookup, perms: ClientPerms, opts: { updateExisting: boolean }): ClientPlan;
  export const clientNotLoadedError: (name: string) => string;
  ```

Reglas de `planClient`:
- Existente = `_id` presente en `lookup.byId`; si no, `byNamePhone(fullName, phone)` solo cuando el teléfono no es ofuscado.
- Existente: `client._id` = id del existente; teléfono = el real (`existing.phoneNumber ?? ''`) si el enviado es ofuscado o `!perms.canViewPhones`. `update` = `null` si `!opts.updateExisting`; si no, `{ fullName, age, address, rol, email?, updatedAt }` + `phoneNumber` solo si `perms.canViewPhones` y no ofuscado.
- No existente y `!perms.canCreate` → `{ ok: false, error: clientNotLoadedError(fullName) }`.
- No existente y `canCreate` → `insert: true`, teléfono ofuscado → `''`, sin `_id` en `client`.

- [ ] **Step 1: Write the failing tests** (`clientGuard.test.ts`)
  - `isObfuscatedPhone`: `'****'`, `' ** '` → true; `''`, `'351**'`, `undefined` → false.
  - `manager elige existente por _id con '****'` → ok, `client.phoneNumber === '3511234567'` (el real), `insert false`, `update` sin `phoneNumber` aun con `updateExisting: true`.
  - `manager con cliente nuevo` → `{ ok: false, error: 'El cliente "Ana Pérez" no está cargado. Solo un admin puede cargar clientes nuevos.' }`.
  - `admin con cliente nuevo` → `insert true`, `existing null`.
  - `admin nuevo con '****'` → `client.phoneNumber === ''`.
  - `reintento: sin _id pero nombre+teléfono coinciden` → `insert false`, `client._id` = el existente.
  - `'****' sin _id no busca por nombre+teléfono` → manager: error; admin: insert con `''`.
  - `admin edita existente con teléfono nuevo y updateExisting` → `update.phoneNumber === nuevo`.
- [ ] **Step 2: Run** `npx vitest run src/utils/clientGuard.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3: Implement** `src/utils/clientGuard.ts` según las reglas.
- [ ] **Step 4: Run** `npx vitest run src/utils/clientGuard.test.ts` → PASS.
- [ ] **Step 5: Commit** `git add src/utils/clientGuard.ts src/utils/clientGuard.test.ts && git commit -m "feat: lógica pura de clientes del evento (permiso de crear y teléfonos ocultos)"`

### Task 2: `venueExists` + `lugarChangeNeedsCheck`

**Files:**
- Modify: `src/utils/venues.ts` (agregar al final)
- Test: `src/utils/venues.test.ts` (agregar `describe`)

**Interfaces:**
- Produces:
  ```ts
  export function venueExists(name: string | undefined | null, salons: Pick<Salon, 'name'>[]): boolean; // por venueMatchKey; '' → false
  export function lugarChangeNeedsCheck(body: { lugar?: unknown }, oldLugar: string | undefined | null): boolean; // true solo si 'lugar' viene y su venueMatchKey difiere del viejo
  export const venueNotLoadedError: (name: string) => string;
  ```
- [ ] **Step 1: Tests**: `venueExists('Salón  Los Pinos ', [{name:'salón los pinos'}])` → true; `venueExists('Otro', [...])` → false; `venueExists('', [...])` → false. `lugarChangeNeedsCheck({}, 'X')` → false; `({lugar:'x '}, 'X')` → false; `({lugar:'Y'}, 'X')` → true; `({lugar:'Y'}, undefined)` → true. `venueNotLoadedError('Quinta')` === `'El lugar "Quinta" no está cargado. Pedile a un admin que lo cree en Lugares.'`
- [ ] **Step 2: Run** `npx vitest run src/utils/venues.test.ts` → FAIL.
- [ ] **Step 3: Implement** en `venues.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: venueExists y control de cambio de lugar`

### Task 3: Servidor — `postEvent` y `updateEvent`

**Files:**
- Create: `src/lib/eventClientsServer.ts`
- Modify: `src/app/api/postEvent/route.ts` (validación antes del bloque de idempotencia ~L65; reemplazar el bloque de clientes ~L202-276)
- Modify: `src/app/api/updateEvent/route.ts` (junto al GUARD teléfonos ~L106-146)

**Interfaces:**
- Consumes: Task 1 (`planClient`, `isObfuscatedPhone`), Task 2 (`venueExists`, `lugarChangeNeedsCheck`, `venueNotLoadedError`).
- Produces:
  ```ts
  // src/lib/eventClientsServer.ts
  export async function loadClientLookup(db: Db, inputs: ClientInput[]): Promise<ClientLookup>; // UNA consulta: $or de _ids válidos + {fullName, phoneNumber} no ofuscados
  export async function venueIsLoaded(db: Db, name: string): Promise<boolean>; // findOne salons con venueNameFilter
  ```

`postEvent`:
- Permisos: `perms = getPermissions(context.role)`; `{ canCreate: perms.canCreateClients, canViewPhones: perms.canViewClientPhones }`.
- Antes de crear: `planClient` para el principal (`_id: body.clientId`, `updateExisting: false`) y cada extra (`updateExisting: true`). Cualquier `ok:false` → `403 { error }`. Si `!perms.canCreateSalons && !(await venueIsLoaded(db, restBody.lugar))` → `403 { error: venueNotLoadedError(lugar) }`. Lookup y salón en `Promise.all`.
- El documento se guarda con `phoneNumber`, `clientId` (= `_id` del existente o del insertado) y `extraClients` ya resueltos por el plan (`_id` incluidos).
- Después de crear: inserts (`insertOne`, guardar el `_id` en `clientId`/extra) y `update` con `updateOne` (nunca `phoneNumber` ofuscado). Reemplaza el bloque actual.
- En reintento (`existing`) se usa el mismo plan: lookup encuentra lo insertado → no duplica.

`updateEvent`:
- Si `lugarChangeNeedsCheck(body, oldEvent?.lugar)` y `!perms.canCreateSalons` y `!(await venueIsLoaded(...))` → 403.
- Si viene `extraClients`: los que no están en `oldEvent.extraClients` (por `_id`) pasan por `planClient` (`updateExisting: false`); error → 403; nuevos de admin → `insertOne` en `clients` y se guarda su `_id` en el extra. Los ya existentes en el evento siguen con la restauración de teléfono actual (reemplazar el `isObfuscatedPhone` local por el de `clientGuard`).

- [ ] **Step 1:** Implementar `src/lib/eventClientsServer.ts`.
- [ ] **Step 2:** Cablear `postEvent` según lo de arriba.
- [ ] **Step 3:** Cablear `updateEvent` según lo de arriba.
- [ ] **Step 4: Run** `npx tsc --noEmit && npm test` → sin errores, todo PASS.
- [ ] **Step 5: Commit** `fix: el servidor no crea clientes ni lugares sin permiso y no guarda teléfonos ocultos`

### Task 4: Front — `ClientForm`, cliente extra en la página, Lugar en Nuevo evento

**Files:**
- Modify: `src/components/ClientForm/ClientForm.tsx` (`handleClientSelect` ~L132, `handleExtraClientSelect` ~L316, botones "Crear Nuevo Cliente" ~L446 y extra ~L595-611)
- Modify: `src/app/event/[id]/page.tsx` (agregar cliente extra ~L835-906, `handleAddExtraClient` ~L322)
- Modify: `src/components/EventForm/EventForm.tsx` (onBlur del lugar ~L579, `next()` ~L429)
- Modify: `src/context/types.ts` (`clientId?: string` en `EventModel`)

- `ClientForm`: al elegir existente setear `clientId` (principal) / `_id` (extra); al pasar a "nuevo" limpiarlos. Sin `can('canCreateClients')` no se muestra "Crear Nuevo Cliente" (principal ni extra) y debajo del select va el texto `¿Cliente nuevo? Pedile a un admin que lo cargue.`
- Página del evento: mismo criterio para "Crear Nuevo Cliente Extra"; el extra elegido lleva `_id`; si el PUT responde no-ok mostrar `data.error` (hoy muestra error genérico).
- `EventForm` (Nuevo evento): sin `canCreateSalons`, el onBlur con un nombre que no está en `salons` NO lo agrega a la lista; se guarda en un estado `unknownVenue` y el campo muestra `venueNotLoadedError(nombre)`. `next()` no avanza si `!canCreateSalons && !venueExists(eventData.lugar, salonObjects)` (cubre el borrador restaurado). Admin: sin cambios.
- Mientras `loadingSalons`, el campo ya está deshabilitado (sin cambios).

- [ ] **Step 1:** `EventModel.clientId` + `ClientForm`.
- [ ] **Step 2:** Página del evento, cliente extra.
- [ ] **Step 3:** `EventForm` lugar.
- [ ] **Step 4: Run** `npx tsc --noEmit && npx next lint --quiet` → sin errores; diagnósticos del editor de los 4 archivos sin errores.
- [ ] **Step 5: Commit** `fix: el manager solo elige clientes y lugares cargados`

### Task 5: Página del evento — Lugar como lista

**Files:**
- Create: `src/components/VenueField/VenueField.tsx`
- Modify: `src/app/event/[id]/page.tsx` (reemplazar los dos `EditableData property='lugar'` ~L631 y ~L2630)

**Interfaces:**
- Consumes: `eventSetFromSalon` (`venues.ts`), `useEventSave` (`DateConflictProvider`), `venueExists`.
- Produces: `<VenueField event={selectedEvent} disabled={!canEditEvents} />`

- Se ve igual que `EditableData` (título "Lugar", valor, lápiz). Al editar: `Select` searchable con los lugares (`useSWR('/api/salons')`, precargado con `preload` al montar la página del evento: 0 requests al abrir). Si el lugar actual no tiene ficha, se muestra igual con la marca "sin ficha".
- Elegir un lugar → `saveEvent({ _id, lugar: salon.name, ...eventSetFromSalon(salon) })`; si `!result.ok` notificar `result.error`; si ok `setSelectedEvent(keepFileLists(...))` + `updateEventInList`.
- Admin (`canCreateSalons`): si lo buscado no existe, opción `Crear lugar "<texto>"` → `POST /api/salons { name, city: event.eventCity, province: event.eventProvince, address: event.eventAddress, contactName: event.venueContactName, contactPhone: event.venueContactPhone }`; con `res.ok` mutar la caché `/api/salons` y guardar el evento con ese lugar; si no, mostrar el error del servidor.
- 390px: el Select ocupa el ancho.

- [ ] **Step 1:** Crear `VenueField`.
- [ ] **Step 2:** Reemplazar en la página + `preload('/api/salons', fetcher)`.
- [ ] **Step 3: Run** `npx tsc --noEmit && npx next lint --quiet` → sin errores.
- [ ] **Step 4: Commit** `feat: en la página del evento el lugar se elige de la lista`

### Task 6: Scripts de datos viejos

**Files:**
- Create: `scripts/fix-obfuscated-phones.ts`
- Create: `scripts/report-venues-without-record.ts`

- `fix-obfuscated-phones.ts --db=<base> [--apply]`: busca eventos con `phoneNumber` o `extraClients.phoneNumber` ofuscado; propone el real desde `clients` (por `clientId`/`_id`, si no por `fullName` exacto con UN solo match); lista evento (fecha, tipo, nombre) y propuesta; sin propuesta → "revisar a mano". `--apply` escribe solo los que tienen propuesta. También informa clientes con teléfono ofuscado en `clients` (no los toca).
- `report-venues-without-record.ts --db=<base>`: solo lectura; lugares usados en eventos sin ficha (por `venueMatchKey`), con cantidad de eventos y la próxima fecha.

- [ ] **Step 1:** Escribir ambos (patrón de `scripts/migrate-arrival-reservations.ts`).
- [ ] **Step 2: Run** `npx tsx scripts/fix-obfuscated-phones.ts --db=degano-app-qa` → lista los 2 casos de QA (1 principal, 1 extra), no escribe.
- [ ] **Step 3: Run** `npx tsx scripts/report-venues-without-record.ts --db=degano-app-qa` → 5 lugares.
- [ ] **Step 4: Commit** `chore: scripts para teléfonos ocultos guardados y lugares sin ficha`

### Task 7: Cierre de la Parte 1

- [ ] `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`, diagnósticos del editor → sin errores.
- [ ] Revisión independiente (revisor, modelo más capaz) de todo el diff de la Parte 1; arreglar Crítico/Importante/menores con test que falle primero.
- [ ] Prueba en navegador contra QA (si el usuario tiene :3000, usar ese): manager no ve "Crear Nuevo Cliente"; lugar nuevo bloqueado; admin crea cliente y lugar; editar otro campo de un evento con lugar sin ficha no falla.
- [ ] `next build` si :3000 está libre; si no, pedírselo al usuario.
- [ ] Informar qué se revisó, qué se arregló y qué queda (aplicar los scripts en prod: decisión del usuario).
