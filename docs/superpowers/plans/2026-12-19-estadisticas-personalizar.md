# Estadísticas: personalizar pantallas + Rentabilidad por mes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada admin elige qué paneles ve en Resumen / Equipos / Plata (catálogo de 12, con Rentabilidad por mes nueva), guardado por persona.

**Architecture:** Lógica pura del layout en `utils/stats/statsLayout.ts`. Los paneles salen de `views.tsx` a un registro `id → componente` (`components/Stats/panels.tsx`), y `PanelGrid` los dibuja con el modo edición. El layout viaja con `GET /api/stats` y se guarda con `PUT /api/stats/layout` (colección `stats_layouts`). Rentabilidad usa `monthlyProfit` sobre el detalle que ya se pide.

**Tech Stack:** Next.js 14, React, SWR, MongoDB, Vitest.

**Spec:** docs/superpowers/specs/2026-12-19-estadisticas-personalizar-design.md

## Global Constraints

- Sin personalizar, cada pantalla se ve **idéntica** al diseño B actual (mismos paneles, mismo orden).
- Solo admin (`withAdminAuth`). Identidad con `resolveEmployee`, nunca adivinar. `employeeId` se guarda como string (como `boards.ownerId`).
- 0 requests extra para mostrar; 1 PUT al guardar, con `loading` y validación de `res.ok`.
- Strings de UI en español, código en inglés. Sin commits (pedido del usuario).
- Medir en 390/768/900/1100/1440/1920; todo lo abreviado con `title`.

## Review Focus

- Layout guardado con un id que ya no existe o repetido → se ignora al leer, sin romper (test en Task 1).
- PUT con cuerpo malformado (sin una pantalla, id inventado, repetido, string en vez de array, más ids que el catálogo) → 400 con mensaje (test en Task 1, `validateLayout`).
- Queda negativa en un mes → el gráfico dibuja el 0 visible y el punto bajo el 0 (Task 3, `lineScale` testeada).
- Mes del eje sin eventos en el detalle → aparece con 0 (test en Task 2).
- Pantalla igual al default después de editar → se guarda `null` (test en Task 1, `toSaved`).

---

### Task 1: Lógica pura del layout

**Files:** Create `src/utils/stats/statsLayout.ts`, `src/utils/stats/statsLayout.test.ts`

**Produces:**
- `type Screen = 'resumen' | 'equipos' | 'plata'`; `SCREENS: Screen[]`
- `type PanelId` = `'eventosMes' | 'tipos' | 'clientes' | 'lugares' | 'staff' | 'masUsados' | 'masGeneran' | 'comprar' | 'revisar' | 'presupuestadoMes' | 'cuantoDeja' | 'cuando' | 'rentabilidadMes'`; `PANEL_IDS: PanelId[]` (en ese orden)
- `WIDE_PANELS: Set<PanelId>` = eventosMes, presupuestadoMes, rentabilidadMes
- `PANEL_TITLES: Record<PanelId, string>` (títulos del spec)
- `DEFAULT_LAYOUT: Record<Screen, PanelId[]>` (tabla del spec)
- `type SavedLayout = Record<Screen, PanelId[] | null>`
- `resolveLayout(saved: unknown): Record<Screen, PanelId[]>`: null/ausente/no-array → default; ids desconocidos y repetidos se descartan
- `validateLayout(body: unknown): { ok: true; layout: SavedLayout } | { ok: false; error: string }`
- `toSaved(screens: Record<Screen, PanelId[]>): SavedLayout`: una lista igual al default se guarda como `null`
- `movePanel(list, i, dir: -1 | 1)`, `removePanel(list, i)`, `replacePanel(list, i, id)`, `addPanel(list, id)`, `availableFor(list): PanelId[]`, todas sin mutar

- [ ] Tests: default con `null`/`undefined`/`{}`; `resolveLayout({resumen:['x','tipos','tipos'],equipos:null})` → resumen `['tipos']`, equipos default; validate rechaza: falta `plata`, clave extra, id desconocido, repetido, `'tipos'` string, 14 ids; acepta `null` y `[]`; `toSaved` con defaults → todo `null`; con un cambio → solo esa lista; movePanel en el borde no cambia nada; `availableFor(DEFAULT_LAYOUT.resumen)` no incluye `tipos` y sí `rentabilidadMes`.
- [ ] Correr `npx vitest run src/utils/stats/statsLayout.test.ts` → FAIL (no existe el módulo).
- [ ] Implementar → PASS.

### Task 2: `monthlyProfit`

**Files:** Modify `src/utils/stats/detailViews.ts`, `src/utils/stats/detailViews.test.ts`

**Produces:** `interface ProfitMonth { n: number; fut: number; withCost: number; inc: number; cost: number; queda: number }` and `monthlyProfit(pl: DetailPayload, f: { p: StatsPeriod; k: StatsKind }, keys: string[]): Record<string, ProfitMonth>`

Recorre `filterEvents(pl, f)`. Solo cuenta meses que estén en `keys` (cada key arranca en 0). `n`/`fut` = todos los eventos del mes. `inc`/`cost`/`queda` y `withCost` = solo los eventos con costState `completo`/`parcial` (`eventQueda`).

- [ ] Tests:
  - un mes con 1 evento completo (inc 1000, cost 300) y 1 sin datos (inc 500) → `{n:2, withCost:1, inc:1000, cost:300, queda:700}`;
  - una key sin eventos → todo 0;
  - un evento futuro suma a `fut`;
  - `k:'eventos'` excluye alquileres;
  - un evento de un mes que no está en keys no crea esa clave.
- [ ] FAIL → implementar → PASS.

### Task 3: `LineChart` genérico y con negativos

**Files:** Modify `src/components/Stats/charts.tsx`; Create `src/components/Stats/lineScale.ts`, `lineScale.test.ts`

**Produces:** `lineScale(vals: number[]): { min: number; max: number; ticks: number[] }`.
- Todos ≥ 0 → `min: 0` y el mismo `max`/`ticks` que hoy (`[0, max/2, max]`).
- Con negativos → `min` redondeado al mismo paso; ticks `[min, 0, max]` (o `[min, 0]` si max ≤ 0).

`LineChart` pasa a ser genérico, `<M extends { n: number; fut: number }>({ d: { months: Record<string, M> }, valueOf(m: M), fmtTip(k, m: M), sub?: (k, m: M) => ReactNode, legend?: ReactNode, ... })`:
- `sub` reemplaza la 2.ª línea del tooltip;
- `legend` reemplaza los dos textos de la leyenda;
- el área se cierra en `y(0)`;
- los dos gráficos actuales no cambian.

- [ ] Tests de `lineScale`: `[0, 7, 12]` → `{min:0, max:15, ticks:[0,7.5,15]}` (lo mismo que hoy); `[-300, 1200]` → `min < 0`, `ticks` incluye 0; `[0, 0]` → `max 1`.
- [ ] FAIL → implementar `lineScale` y usarlo en `LineChart` → PASS + `npx tsc --noEmit`.

### Task 4: Servidor — leer y guardar

**Files:**
- Modify `src/app/api/stats/route.ts`
- Create `src/app/api/stats/layout/route.ts`
- Modify `src/app/api/employees/route.ts` (`migrateEmployeeRefs`)
- Modify `src/utils/stats/buildStats.ts` (tipo `StatsPayload`: `layout?: SavedLayout | null; layoutError?: string`)

**Lectura (`GET /api/stats`):** el handler recibe `ctx`. En el mismo `Promise.all`, `loadLayout(db, ctx.user)` = `resolveEmployee` + `stats_layouts.findOne({ employeeId })`. Si `resolveEmployee` falla → `layoutError = RESOLVE_MESSAGES[reason]`.

**Escritura (`PUT /api/stats/layout`):**
- `validateLayout(body.layout)`; si no es válido → 400 `{error}`.
- `resolveEmployee`; si falla → 400 con el mensaje.
- `updateOne({employeeId}, {$set: {layout, updatedAt}}, {upsert: true})` y responde `{ layout }`.
- Crea el índice único `{employeeId:1}` con nombre `stats_layouts_employee` (best effort, `.catch`).

**Unificación de STAFF (`migrateEmployeeRefs`):** si `toId` no tiene documento en `stats_layouts`, el de `fromId` pasa a `toId`; si lo tiene, se borra el de `fromId`. Dos pasos.

- [ ] `npx tsc --noEmit` limpio.

### Task 5: Paneles, PanelGrid y modo edición

**Files:**
- Create `src/components/Stats/panels.tsx`, `src/components/Stats/PanelGrid.tsx`
- Modify `src/components/Stats/views.tsx`, `src/app/estadisticas/page.tsx`, `src/app/estadisticas/estadisticas.module.css`

**`panels.tsx`:**
- `PanelCtx = React.createContext<PanelContextValue | null>`, con `{ d, data, p, k, detail?: DetailPayload; detailError?: Error; onRetryDetail }`.
- `PANELS: Record<PanelId, () => JSX.Element>`: cada uno es el `<div className='panel'>` movido tal cual de `views.tsx`. `span` sale de `WIDE_PANELS`, no del JSX.
- Los paneles de Equipos calculan `used` como hoy y, con `p==='proximos'`, muestran la nota dentro del panel cuando la pantalla no es `equipos`.
- `RentabilidadMes`: `monthlyProfit(detail, {p,k}, Object.keys(d.months))` + `LineChart` (valor = queda) + subtítulo/tooltip/aviso del spec. Sin detalle → `styles.sk` con el brillo; con error → mensaje + Reintentar.

**`PanelGrid({ screen })`** (lee `LayoutCtx { layout: SavedLayout|null; layoutError?: string; save(next: SavedLayout): Promise<void> }`):
- Lista = `resolveLayout(layout)[screen]`.
- Botón "Personalizar" (deshabilitado con `title=layoutError`).
- En edición: borrador local, barra por panel (nombre + select "Cambiar" + ↑ ↓ ✕), contenido con `inert` y opacidad, pie con "+ Agregar gráfico" (select), "Volver al diseño original", "Cancelar" y "Listo" (`loading`, error real).
- Listo → `save(toSaved({...resolved, [screen]: draft}))`.
- Lista vacía fuera de edición → línea tenue con botón.

**`views.tsx`:** cada vista deja sus Insights (+ callout en Plata) y reemplaza su `<section className='cols'>` por `<PanelGrid screen='…' />`; la nota de "Próximos" arriba de Equipos queda.

**`page.tsx`:** provee `PanelCtx` y `LayoutCtx`. `save` hace PUT con `res.ok` y `mutate(STATS_KEY, {...data, layout}, {revalidate:false})`.

- [ ] `npx tsc --noEmit`, `npx next lint --quiet`, `npm test` limpios.
- [ ] Navegador (QA, admin):
  - sin layout se ve igual que antes;
  - cambiar "Dónde trabajamos" por "Presupuestado por mes", reordenar, quitar todo, agregar Rentabilidad;
  - Listo → recargar → persiste; Volver al diseño original → `null` en la base;
  - medir los 6 anchos en modo normal y en edición.

### Task 6: Revisión, docs y memoria

- [ ] Revisor independiente (modelo más capaz) sobre todo lo nuevo; arreglar lo encontrado con test primero.
- [ ] CLAUDE.md: `stats_layouts` en la tabla de colecciones + una línea en Estadísticas.
- [ ] Memoria del proyecto actualizada.
