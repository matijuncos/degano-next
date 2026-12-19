# Estadísticas: detalle con entra/sale — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (elegido: inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Cada gráfico, ranking e insight de Estadísticas abre una ventana con la lista completa, filtros y Entra/Sale/Queda con aviso de qué gastos se cuentan.

**Architecture:** `/api/stats/detail` (admin) devuelve filas compactas por evento + modelos + tercerizados; la página lo pide en paralelo al montar (SWR). Una `DetailModal` filtra/agrupa en el navegador con lógica pura (`detailViews`). Puntos de entrada vía un contexto `OpenDetail` usado por views/charts.

**Tech Stack:** Next.js 14, SWR, MongoDB, Vitest, CSS module de Estadísticas (clases del diseño B).

**Spec:** `docs/superpowers/specs/2026-12-18-estadisticas-detalle-design.md`

## Global Constraints
- SOLO admin (`withAdminAuth`); montos de staff nunca salen de otro endpoint.
- Sin commits (pedido del usuario). Sin `slice` en listas de la ventana.
- Gasto `sin datos` → "—", nunca $0. Totales opción A: Queda solo con eventos con gastos.
- `LEDGER_START_DAY` = 2026-10-01, `ROLE_RATES_START` = 2026-10-21 (se informan en el aviso).
- Clic → feedback inmediato ("Abriendo…" + `setLoadingCursor(true)`); atrás reabre la ventana (`?detalle=`).
- Medir 390/768/900/1100/1440/1920.

## Review Focus
1. Evento con staff de texto libre (sin `employeeId`) → persona sin monto, agrupada por nombre.
2. Renglón de Cobros de un empleado sacado del evento → suma al gasto, marcado "ya no figura".
3. Evento con presupuesto 0 y gasto → `sin_presupuesto`, fuera de Queda.
4. Detalle aún no llegó al abrir → ruedita; error → mensaje + Reintentar.
5. Período "Próximos" en Equipos → usa realizados de todo el período con nota (como la página).

---

### Task 1: `buildDetail` (lógica pura del servidor)
**Files:** Create `src/utils/stats/buildDetail.ts`, `src/utils/stats/buildDetail.test.ts`; Modify `src/utils/stats/buildStats.ts` (exportar `inStatsRange(e)` y `cleanName` reutilizados, sin cambiar resultados).

**Produces:**
```ts
type CostState = 'completo' | 'parcial' | 'sin_datos' | 'sin_presupuesto';
interface DetailStaff { id: string; n: string; rol: string; cost: number | null; gone?: true }
interface DetailEvent { id; c; ck; t; kind: 'evento'|'alquiler'; d: string /*YYYY-MM-DD AR*/; fut: boolean; inc: number; paid: number; lugar: string; lead: number|null; guests: number; ter: number; staff: DetailStaff[]; cost: number; costState: CostState }
interface DetailModel { k: string; units: number; price: number; cat: string; ev: [number, number][] } // índice de evento, unidades (solo realizados)
interface DetailTer { k: string; q: number; ev: [number, number][] }
interface DetailPayload { generated: string; year: number; events: DetailEvent[]; models: DetailModel[]; terItems: DetailTer[]; parado: [string, number][]; bajas: {k:string; d:string}[]; equipCats: string[]; ledgerStart: string; rolesStart: string }
function buildDetail(input: { now: Date; events: any[]; ledger: {employeeId: string; eventId: string; amount: number}[]; roles: StaffRole[]; employees: {_id: string; fullName?: string}[]; equipment: {_id: string; name: string; rentalPrice?: number; categoryId?: string}[]; equipCats: {_id: string; name: string; parentId?: string}[]; categories: {_id: string; name: string}[]; bajas: {k: string; d: string}[] }): DetailPayload
```
Tests (`buildDetail.test.ts`):
- gasto por persona: renglón de Cobros gana; sin renglón → `rolesAmount` a la fecha; sin nada → `null`.
- `costState`: todos con monto → completo; alguno null → parcial; ninguno / sin staff → sin_datos; inc 0 con gasto → sin_presupuesto.
- renglón de un empleado que ya no figura → persona con `gone: true`, nombre de `employees`, suma al gasto.
- staff texto libre sin `employeeId` → `id: 'nombre:<lower>'`, cost null.
- respeta `STATS_START` y excluye "prueba"; `d` en día AR; `fut` según ahora.
- modelos: agrupa por nombre, cuenta unidades por evento realizado, `cat` = raíz del árbol, equipo borrado no cuenta.
- tercerizados agrupados sin mayúsculas, `ev` con unidades.
- `parado` completo (más de 10 modelos → todos).

Steps: escribir tests → correr `npx vitest run src/utils/stats/buildDetail.test.ts` (FAIL: módulo no existe) → implementar → PASS → `npm test` verde.

### Task 2: `GET /api/stats/detail`
**Files:** Create `src/app/api/stats/detail/route.ts`.
- `withAdminAuth`, `force-dynamic`, `Promise.all`: events (proyección de `/api/stats` + `staff.employeeId`, `staff.roleIds`, `staff.rol`, `guests`), `staff_ledger` `{type:'evento', source:{$ne:'calendar'}}` (`employeeId,eventId,amount`), `staff_roles`, `employees` (`fullName`), `equipment` (`name,rentalPrice,categoryId`), `categories` (equipos, `name,parentId`), `listCategories(db)`, bajas sin límite (mismo filtro que `/api/stats`). `Server-Timing`, `Cache-Control: no-store`. Sin teléfonos en la respuesta.
- Verificación: `npx tsc --noEmit`; en navegador (admin, QA) respuesta 200 y tamaño medido.

### Task 3: `detailViews` (lógica pura del navegador)
**Files:** Create `src/utils/stats/detailViews.ts`, `src/utils/stats/detailViews.test.ts`.

**Produces:**
```ts
type DetailView = 'eventos'|'tipos'|'clientes'|'lugares'|'staff'|'equipos'|'ter'|'revisar';
interface DetailFilter { p: StatsPeriod; k: StatsKind; q?: string; tipo?: string; mes?: string; dow?: number; cliente?: string; lugar?: string; persona?: string; modelo?: string; ter?: string; cat?: string; repeat?: boolean }
function filterEvents(pl: DetailPayload, f: DetailFilter): DetailEvent[]
function eventQueda(e: DetailEvent): number | null       // null si sin_datos / sin_presupuesto
interface Totals { n; inc; withCost: { n; inc; cost; queda; partial }; noCost: number; future: number; terUnits: number; staffNoAmount: number }
function totalsOf(evs: DetailEvent[]): Totals
interface GroupRow { key; label; n; inc; avgInc; costN; cost; queda: number|null; avgQueda: number|null; guests: number|null }
function groupRows(evs: DetailEvent[], by: 'tipos'|'clientes'|'lugares'): GroupRow[]
function staffRows(evs: DetailEvent[]): { key; label; n; cost; noAmount; gone }[]
function modelRows(pl: DetailPayload, f: DetailFilter): { k; units; uses; per; inc; incPer; cat; evN }[]
function terRows(pl: DetailPayload, f: DetailFilter): { k; q; evN }[]
function sortRows<T>(rows: T[], col: keyof T, dir: 'asc'|'desc'): T[] // null al final siempre
const lugarKey = (s: string) => string
```
Tests: período (`anio` por año AR, `proximos` = fut), kind, búsqueda sin tildes/mayúsculas, filtros mes/dow/tipo/cliente/lugar/persona/modelo/ter; totales opción A (sin_datos y sin_presupuesto fuera de Queda, parcial contado y marcado, futuros contados); `groupRows` queda null sin eventos con gasto y `avgQueda` solo con ellos; `repeat` filtra clientes con >1 evento; `staffRows` por id y por nombre; `modelRows` con `proximos` usa realizados de todo; `sortRows` nulls al final en asc y desc.

### Task 4: `DetailModal` + estilos
**Files:** Create `src/components/Stats/DetailModal.tsx`; Modify `src/app/estadisticas/estadisticas.module.css`.
- Props: `{ payload?: DetailPayload; error?: Error; onRetry; state: DetailState; onState(s); onClose; onOpenEvent(id) }` con `DetailState = { view; f: DetailFilter; back?: DetailState; mark?: string }`.
- Encabezado con título + "‹ Volver a <vista>" si `back`; fila de filtros (Período, Eventos/Alquileres, buscar, selects propios de la vista); bloque Entra (todos) / "Con gastos cargados" Entra·Sale·Queda / avisos; aviso "Contamos / No contamos" con conteos del filtro; tabla ordenable (`aria-sort`), filas como tarjetas en mobile.
- Loader si `!payload`, error + Reintentar. Escape / clic afuera cierra; foco atrapado (misma técnica que `PendingModal`, extraer `trapIn` a helper compartido en el mismo archivo de página o en `DetailModal`).
- Fila de evento: "Abriendo…" con ruedita, `data-row`, marcada al volver.

### Task 5: Página + puntos de entrada
**Files:** Modify `src/app/estadisticas/page.tsx`, `src/components/Stats/views.tsx`, `src/components/Stats/charts.tsx`.
- `useSWR(isAdmin ? '/api/stats/detail' : null, …)` al montar (en paralelo con `/api/stats`).
- Contexto `OpenDetail = (view, f?: Partial<DetailFilter>, mark?) => void`; la página arma `f` con `p`,`k` actuales.
- URL: `?detalle=<view>` + `g=<json corto del filtro del grupo>`; al volver se reabre y se marca la fila abierta (`sessionStorage` `degano-stats-detalle`).
- `Insights` items aceptan `onClick` (botón accesible); `Rank` acepta `onPick(k)` y el panel lleva "Ver todo ›"; `Donut` y su leyenda `onPick(tipo)`; días de la semana tocables; `LineChart` con punto fijado muestra botón "Ver los eventos de <mes>" (`onPickMonth`).
- Entradas exactamente como la tabla "Puntos de entrada" del spec.

### Task 6: Verificación
- `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`, diagnósticos del editor.
- Navegador (server del usuario en :3000, admin, QA): abrir cada vista desde cada entrada, bajar a grupo, abrir evento y volver, filtros; medir 6 anchos con script.
- Revisor independiente (modelo más capaz) de todo lo nuevo; arreglar Crítico/Importante con test primero y también los menores.
