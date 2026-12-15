# Parte 2 — Categorías de evento · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El "Tipo de evento" deja de ser texto libre: se elige de una lista administrable (`event_categories`); el evento guarda `categoryId` y `type` = nombre de la categoría.

**Architecture:** Lógica pura en `src/utils/eventCategories.ts` (clave de nombre, validación, resolver el update de un evento, mapa de migración). API `/api/eventCategories` (GET todos; POST/PUT solo admin; listar y asignar "sin categoría"). Hook SWR `useEventCategories` con precarga. `CategorySelect` en Nuevo evento, `CategoryField` en la página del evento, `EventCategoriesModal` (ABM + asignar sin categoría) para el admin. Migración por script (simulación → apply).

**Tech Stack:** Next.js 14 App Router, MongoDB, Mantine v8, SWR, Vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-12-15-estadisticas-categorias-design.md` (Parte 2)

## Global Constraints

- Independiente de Evento/Alquiler (`eventKind`): no lo lee para decidir nada salvo precargar "Alquiler" en un alquiler (comportamiento actual de `withKind`).
- Elegir = admin y manager (`canEditEvents`/`canCreateEvents`). Crear, renombrar, archivar, asignar sin categoría = **solo admin** (front + `withAdminAuth`). Ver = todos.
- Las categorías no se borran: se archivan. Archivada = no aparece para elegir; un evento que ya la tiene la conserva.
- Nombre único sin mayúsculas, tildes ni espacios de más → 409 `Ya existe la categoría "<nombre>"`.
- El evento guarda `categoryId` (string) + `type` = nombre de la categoría. El servidor pone `type`; nunca toma `type` suelto si el evento tiene categoría.
- Renombrar → `type` de todos los eventos con ese `categoryId`.
- Cuerpos parciales: sin `categoryId` en el body no se toca la categoría.
- Lista inicial (en este orden): Boda · Fiesta de XV · Empresarial / Corporativo · Fiesta de Fin de Año · Show en Vivo · Alquiler · Cumpleaños de 40 · Cumpleaños de 50 · Cumpleaños de 55 · Cumpleaños de 60 · Cumpleaños de 70 · Cumpleaños de 80 · Cumpleaños de 90 · Otros.
- Manager sin la categoría: `No está en la lista: pedile a un admin que la agregue`.
- Performance: la lista se precarga al montar Nuevo evento y la página del evento (0 requests al abrir el select); el modal del admin pide "sin categoría" una vez al abrirse, con loader.

## Review Focus

1. Evento viejo SIN categoría editado por EditableData (manda el evento entero, con `type` y sin `categoryId`) → no falla y no cambia el `type`. Test en Task 1 (`resolveCategoryUpdate`).
2. Evento con una categoría que después se archivó → se edita otro campo y no da error. Test en Task 1.
3. Renombrar "Boda" a "Casamiento" → los eventos de esa categoría muestran "Casamiento" en calendario/lista. Verificación en Task 2.
4. Alquiler en Nuevo evento → la categoría Alquiler queda elegida; pasar a Evento la limpia. Test en Task 1 (`withKind`).
5. Borrador restaurado con `categoryId` de una categoría archivada → no se puede finalizar sin elegir otra (el servidor rechaza con mensaje). Test en Task 1.

---

### Task 1: Lógica pura `eventCategories`

**Files:** Create `src/utils/eventCategories.ts`, `src/utils/eventCategories.test.ts`; Modify `src/utils/eventKind.ts` (`withKind`), `src/utils/eventKind.test.ts`

**Interfaces — Produces:**
```ts
export const EVENT_CATEGORIES_COLLECTION = 'event_categories';
export interface EventCategory { _id: string; name: string; archived?: boolean; order?: number }
export const INITIAL_CATEGORIES: string[]; // la lista de Global Constraints, en orden
export function categoryKey(name: string | null | undefined): string; // trim, espacios simples, minúsculas, sin tildes
export function parseCategoryName(raw: unknown): { ok: true; name: string } | { ok: false; error: string }; // vacío → 'Falta el nombre'; > 60 → 'El nombre es muy largo'
export function categoryNameTaken(cats: EventCategory[], name: string, exceptId?: string): EventCategory | undefined;
export const categoryTakenError: (name: string) => string; // `Ya existe la categoría "<name>"`
export type CategoryUpdate = { ok: true; set: { categoryId?: string; type?: string }; dropType: boolean } | { ok: false; error: string };
export function resolveCategoryUpdate(body: Record<string, unknown>, old: { categoryId?: string } | null, cats: EventCategory[], opts: { required: boolean }): CategoryUpdate;
export function categoryForOldType(type: string | null | undefined, eventKind: string | null | undefined): string | null; // nombre de la categoría inicial o null
```
Reglas `resolveCategoryUpdate`:
- `categoryId` en body: debe existir (`'Elegí una categoría de la lista'` si no). Archivada → solo si `old.categoryId === categoryId`, si no `'La categoría "<n>" está archivada: elegí otra'`. OK → `set = { categoryId, type: cat.name }`, `dropType: false`.
- Sin `categoryId` en body: si `opts.required` (postEvent) → `'Elegí la categoría del evento'`. Si no: `set = {}`; `dropType = !!old?.categoryId` (un `type` suelto no pisa el de la categoría).
`categoryForOldType` (texto normalizado con `categoryKey`): `boda`→Boda; `fiesta de xv`,`fiesa de xv`,`xv`→Fiesta de XV; `fiesta de fin de ano`,`evento de fin de ano`→Fiesta de Fin de Año; `evento empresarial`,`evento corporativo`,`empresarial`,`corporativo`→Empresarial / Corporativo; `show en vivo`→Show en Vivo; `alquiler` o `eventKind==='alquiler'`→Alquiler; `cumpleanos de N`/`cumpeanos de N` con N ∈ {40,50,55,60,70,80,90}→`Cumpleaños de N`; `cumpleanos de 1`→Otros; resto → null.
`withKind`: al pasar a `evento` con `type === 'Alquiler'`, además de limpiar `type`, quita `categoryId`.

- [ ] **Step 1:** Tests: `categoryKey(' Cumpleaños  de 50 ')==='cumpleanos de 50'`; `parseCategoryName('')` error; `categoryNameTaken` con "boda" vs "Boda"; `resolveCategoryUpdate` — (a) id válido → set con nombre; (b) id inexistente → error; (c) archivada ajena → error; (d) archivada propia → ok; (e) body sin categoryId, old con categoría → `dropType: true`; (f) old sin categoría → `dropType: false`, `set {}`; (g) required sin id → error. `categoryForOldType`: 'Cumpeaños de 50'→'Cumpleaños de 50', 'fiesa de xv'→'Fiesta de XV', 'Cumpleaños de 1'→'Otros', ('Evento', 'alquiler')→'Alquiler', 'Bat Mitzva'→null, 'Evento corporativo'→'Empresarial / Corporativo'. `withKind({type:'Alquiler',categoryId:'c'},'evento')` → sin `categoryId`.
- [ ] **Step 2:** `npx vitest run src/utils/eventCategories.test.ts src/utils/eventKind.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Mismo comando → PASS.
- [ ] **Step 5:** Commit `feat: lógica pura de categorías de evento`.

### Task 2: API `/api/eventCategories` + servidor de eventos

**Files:** Create `src/app/api/eventCategories/route.ts`; Modify `src/app/api/postEvent/route.ts`, `src/app/api/updateEvent/route.ts`, `src/app/api/getEvents/route.ts` (projection `categoryId: 1`)

- `GET` (withAuth): `{ categories }` ordenadas por `order` y nombre. `GET ?uncategorized=1` (withAdminAuth): `{ events: [{ _id, date, type, lugar, fullName, eventKind }] }` de eventos sin `categoryId` (más nuevos primero, TODOS: sin tope).
- `POST` (withAdminAuth) `{ name }` → crea (409 si existe) → `{ categories, createdId }`. `POST { action: 'assign', eventIds: string[], categoryId }` → `updateMany` `{ categoryId, type: name }` solo a eventos SIN `categoryId` → `{ assigned: n }`. Categoría archivada o inexistente → 400.
- `PUT` (withAdminAuth) `{ _id, name? , archived? }` → renombrar (409 si existe; `updateMany events { categoryId } → { type: nuevo }`) / archivar. → `{ categories }`.
- `postEvent`: `resolveCategoryUpdate(restBody, null, cats, { required: true })` antes de crear (400 con el error); aplica `set`.
- `updateEvent`: `resolveCategoryUpdate(updateData, oldEvent, cats, { required: false })` (400); aplica `set`; si `dropType` → `delete updateData.type`.
- Categorías leídas con UNA consulta (en `Promise.all` con lo que ya haya).

- [ ] **Step 1:** Implementar endpoint + cambios.
- [ ] **Step 2:** `npx tsc --noEmit && npm test` → OK.
- [ ] **Step 3:** Commit `feat: API de categorías de evento y validación en postEvent/updateEvent`.

### Task 3: Hook + `CategorySelect` en Nuevo evento

**Files:** Create `src/hooks/useEventCategories.ts`, `src/components/EventCategories/CategorySelect.tsx`; Modify `src/components/EventForm/EventForm.tsx` (input "Tipo de evento *" ~L486), `src/app/new-event/page.tsx` (precarga), `src/context/types.ts` (`categoryId?: string`)

**Interfaces — Produces:**
```ts
export const EVENT_CATEGORIES_KEY = '/api/eventCategories';
export const useEventCategories: () => SWRResponse<EventCategory[]>;
export const preloadEventCategories: () => void;
export async function eventCategoriesRequest(method: 'POST' | 'PUT', body: Record<string, unknown>): Promise<{ categories: EventCategory[]; createdId?: string }>; // pisa la caché
<CategorySelect value={categoryId} onChange={(cat: EventCategory | null) => void} error?: boolean disabled?: boolean />
```
- `CategorySelect`: Select buscable con las no archivadas (más la actual si está archivada, marcada "(archivada)"). Admin: opción `Crear categoría "<texto>"` y link "Administrar" que abre `EventCategoriesModal` (Task 5). Manager: `nothingFoundMessage` = el texto de Global Constraints. Mientras carga: "Cargando categorías…" + disabled.
- `EventForm`: reemplaza el Input por `CategorySelect`; al elegir → `{ ...eventData, categoryId, type: name }` y `updateEvent(...)` como los demás campos. `requiredFields` sigue con `type`. Alquiler: si `eventKind==='alquiler'` y no hay `categoryId`, al cargar la lista elegir la categoría "Alquiler" (por `categoryKey`).
- `new-event/page.tsx`: `preloadEventCategories()` al montar.

- [ ] **Step 1–3:** Implementar. **Step 4:** `npx tsc --noEmit && npx next lint --quiet`. **Step 5:** Commit `feat: el tipo de evento se elige de la lista de categorías`.

### Task 4: `CategoryField` en la página del evento

**Files:** Create `src/components/EventCategories/CategoryField.tsx`; Modify `src/app/event/[id]/page.tsx` (los dos `EditableData property='type'` ~L606 y ~L2612, precarga)

- Se ve como `VenueField` ("Tipo de evento:", valor, lápiz). Sin categoría → badge "sin categoría". Al editar: `CategorySelect`; elegir → `saveEvent({ _id, categoryId })`; error → notificar `result.error`; ok → `setSelectedEvent(keepFileLists(...))` + `updateEventInList`.
- [ ] Implementar, tsc + lint, commit `feat: tipo de evento como lista en la página del evento`.

### Task 5: `EventCategoriesModal` (admin)

**Files:** Create `src/components/EventCategories/EventCategoriesModal.tsx`

- Pestaña "Lista": todas las categorías (activas y archivadas) con renombrar inline, archivar/restaurar, crear. Errores del servidor visibles.
- Pestaña "Sin categoría (N)": pide `GET ?uncategorized=1` al abrir (loader; nunca "no hay" antes de la respuesta); tabla fecha/tipo escrito/lugar con checkbox por fila + "Elegir todos con el mismo tipo escrito" (agrupado por `categoryKey(type)`), un `CategorySelect` "Asignar a" y botón "Asignar (n)". Tras asignar: quita las filas y `mutate` de `/api/getEvents`.
- `fullScreen` en celular (`useResponsive`).
- [ ] Implementar, tsc + lint, commit `feat: administrar categorías y asignar eventos sin categoría`.

### Task 6: Migración

**Files:** Create `scripts/migrate-event-categories.ts` (local, `/scripts` está en .gitignore)

- `--db=<base>` obligatorio; simulación por defecto; `--apply` escribe. Crea las categorías de `INITIAL_CATEGORIES` que falten (por `categoryKey`, con `order`), y a cada evento SIN `categoryId` le asigna `categoryForOldType(type, eventKind)` (`$set categoryId, type`). Lista: por categoría cuántos; lo que queda sin categoría agrupado por texto con cantidad.
- [ ] Correr en QA en simulación → revisar números (≈ 223 eventos; boda 55, xv 38, cumpleaños 50: 19…). Con OK del usuario, `--apply` en QA.

### Task 7: Cierre

- [ ] tsc, lint, `npm test`, diagnósticos; revisión independiente (opus) de la Parte 2; arreglos con test que falle primero; `next build` si :3000 libre; informar requests/loaders y pendientes (Juan define categorías faltantes; `--apply` en prod lo decide el usuario).
