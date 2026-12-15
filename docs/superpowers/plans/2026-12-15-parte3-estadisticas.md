# Parte 3 — Estadísticas (Propuesta B) · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página `/estadisticas` (solo admin) que es la **Propuesta B elegida por Juan**, con datos reales de la app.

**Architecture:** Un endpoint `GET /api/stats` (withAdminAuth) lee eventos/equipos/historial/categorías en `Promise.all` y devuelve TODO pre-agregado por período × tipo (como el prototipo, ~30 KB). La agregación es lógica pura en `src/utils/stats/` (testeada). La página es un **port 1:1 del HTML/CSS del prototipo B** a React + CSS module: mismo layout (menú lateral Resumen / Equipos / Plata y temporada, chips de filtros, "Lo que hay que saber", gráficos SVG propios, rankings, puntos por día, cartel naranja "Falta cobrar" + ventana). Filtros y secciones = 0 requests.

**Tech Stack:** Next.js 14 App Router, MongoDB, SWR, CSS modules, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-estadisticas-categorias-design.md` (Parte 3). **Fuente de verdad visual:** el prototipo B (`stats-b/src.html` del scratchpad de la sesión, publicado en https://claude.ai/artifact/H1gG5xbbXbBrS7iYFsQxSm).

## Global Constraints

- **FIEL AL DISEÑO B (pedido del usuario):** misma estructura, textos, colores (variables `--bg #1a1b1e`, `--bar #141517`, `--paper #25262b`, `--blue #4dabf7`, `--blue-bg #1c3a57`, `--blue-strong #1971c2`, `--orange #ffa94d`… copiadas tal cual), tipografías Manrope (títulos/números) + Inter, radios, gráficos (línea SVG con área, puntos naranjas = meses con agendados; dona; rankings numerados con barra; puntos por día de semana), cartel naranja y ventana. Nada nuevo dentro del layout de B salvo lo indicado abajo.
- Diferencias con el prototipo, todas por pasar a datos reales: nombres completos (no abreviados); "2026" = año actual (AR); kicker "Todo · desde <mes año del primer evento>"; footer = "Datos desde <mes año>. Montos estimados: dependen de lo cargado en cada evento."; "← Volver a la app" va a `/home`; la ventana "Falta cobrar" lista **todos** los eventos (no 12; texto `Los <N> eventos, de mayor a menor saldo. Tocá uno para abrirlo.`) y cada fila abre `/event/<id>`; "Conviene revisar" usa las bajas reales del historial; la nota de la dona dice `"Sin categoría" son eventos que todavía no tienen tipo elegido. Se asignan en Administrar tipos de evento.`
- Tipos = **categorías** (`categoryId` → nombre; sin categoría → "Sin categoría"). Colores por categoría en orden de cantidad con la paleta de B (`--blue, --pink, --indigo, --amber, --green, --purple`), "Alquiler" siempre `--orange`, "Sin categoría"/"Otros" `--gray`. Dona: las 6 más grandes + "Resto"; la leyenda lista TODAS.
- Botón "Tipos de evento" (solo admin) en la fila de filtros abre `EventCategoriesModal` (Parte 2): único agregado al layout.
- Solo admin: link en NavBar solo `isAdmin`; la página muestra "No tenés acceso" a otros roles; `/api/stats` con `withAdminAuth`.
- Performance: 1 request al entrar; mientras carga, esqueleto con el layout de B (nunca "sin datos" antes de la respuesta). `/api/stats` con projections mínimas y `Promise.all`. SWR `revalidateOnFocus: false`.
- Fechas en hora AR (UTC-3 fijo). Montos: `payment.totalToPay` + `annexes[].amount` (presupuestado), `upfrontAmount` + `subsequentPayments[].amount` (cobrado), números guardados como texto → `parseMoney`.
- Filtros recordados en `localStorage` (`degano-stats`), sección en el hash (`#resumen`, `#equipos`, `#plata`).
- Mobile (≤860px): menú lateral pasa arriba en fila con scroll (igual que B).

## Review Focus

1. Montos guardados como texto con puntos/comas ("1.250.000", "$ 350.000,50") → número correcto. Test en Task 1.
2. Período/tipo sin eventos (ej. Próximos · Alquileres) → cada panel muestra su vacío de B, sin NaN/Infinity. Test en Task 2.
3. Evento sin `createdAt`, sin `payment`, sin `equipment`, `date` como string o `Date` → no rompe. Test en Task 2.
4. Mismo cliente con teléfono escrito distinto ("351 555-1234" / "+54 9 351 5551234") → un solo cliente. Test en Task 1.
5. Equipo borrado que sigue en eventos viejos → se ignora en uso/rentabilidad. Test en Task 2.

---

### Task 1: Helpers puros

**Files:** Create `src/utils/stats/helpers.ts`, `src/utils/stats/helpers.test.ts`

**Produces:**
```ts
export function parseMoney(v: unknown): number;            // "1.250.000"→1250000, "$ 350.000,50"→350000.5, 1200→1200, null→0
export function arDate(d: string | Date): Date;            // corrida -3 h (leer con getUTC*)
export function arMonthKey(d: string | Date): string;      // 'YYYY-MM'
export function clientKey(ev: { phoneNumber?: string; fullName?: string; clientId?: string }): string; // clientId > últimos 10 dígitos (≥8) > nombre en minúsculas
export function eventTotal(ev: any): number;               // totalToPay + annexes
export function eventPaid(ev: any): number;                // upfront + subsequentPayments
export function median(xs: number[]): number;
```
- [ ] Tests (incluye Review Focus 1 y 4), FAIL, implementar, PASS, commit `feat: helpers de estadísticas`.

### Task 2: `buildStats` (agregación)

**Files:** Create `src/utils/stats/buildStats.ts`, `src/utils/stats/buildStats.test.ts`

**Produces:**
```ts
export type StatsPeriod = 'todo' | 'anio' | 'proximos';
export type StatsKind = 'todos' | 'eventos' | 'alquileres';
export interface StatsInput { now: Date; events: any[]; equipment: { _id: string; name: string; rentalPrice?: number }[]; categories: { _id: string; name: string }[]; bajas: { k: string; d: string }[] }
export interface StatsBlock { /* mismas claves que el prototipo: */ total; past; fut; months: Record<string,{n;fut;fact}>; cats: Record<string,number>; fact; cob; pend; pendN; pendList: {id;c;t;d;tot;pag}[]; lista; cobLista; clients: {c;n;f}[]; nClients; repeat; ticket: {k;avg;inv;n}[]; wd: number[]; lead: {k;d}[]; lugares: [string,number][]; staff: [string,number][]; mostUsed: {k;units;u;inc;per}[]; rent: same[]; ter: {k;q;ev}[]; unitsUsed }
export interface StatsPayload { generated: string; since: string; year: number; stockUnits: number; stockModels: number; parado: [string,number][]; paradoTotal: number; bajas: {k;d}[]; catColors: Record<string,string>; data: Record<`${StatsPeriod}|${StatsKind}`, StatsBlock> }
export function buildStats(input: StatsInput): StatsPayload;
```
- Misma lógica que el prototipo (`probe4.js`), con estos cambios: tipo = nombre de la categoría (`categoryId`; si no, "Sin categoría"); alquiler = `eventKind === 'alquiler'`; excluye eventos sin fecha y los que tienen "prueba" en el tipo; `pendList` completo con `id`; `clients`/`lugares`/`staff` con nombres completos; rankings: los que muestra B (clientes 6, lugares 5, staff 5, equipos 7, tercerizados 5, parado 4) se cortan en la vista, el payload trae hasta 10 (resumen visual).
- `catColors`: ver Global Constraints.
- [ ] Tests con eventos armados: conteos past/fut, meses AR (evento 01/03 00:30 AR cae en marzo), cats, pendientes (pasado con saldo, `totalPayed` excluye), wd, lead (mediana, ≥2), uso/rentabilidad (equipo borrado ignorado), período `anio` y `proximos`, filtro vacío sin NaN. FAIL → implementar → PASS → commit `feat: agregación de estadísticas`.

### Task 3: `GET /api/stats`

**Files:** Create `src/app/api/stats/route.ts`

- `withAdminAuth`. `Promise.all`: events (projection: `type, categoryId, eventKind, date, fullName, phoneNumber, clientId, guests, lugar, payment, equipmentPrice, equipment._id, extraEquipment, staff.employeeName, createdAt`), equipment (`name, rentalPrice`), categories (`listCategories`), equipmentHistory bajas (`action:'cambio_estado', toValue:'Fuera de servicio', details !~ /evento|colocaci/i`, orden por fecha desc, 6). → `buildStats`. Sin teléfonos en la respuesta.
- [ ] Implementar, tsc, commit `feat: endpoint de estadísticas`.

### Task 4: Página `/estadisticas` (port de B)

**Files:** Create `src/app/estadisticas/page.tsx`, `src/app/estadisticas/estadisticas.module.css`, `src/components/Stats/{charts.tsx,views.tsx,PendingModal.tsx}`; Modify `src/components/NavBar/NavBar.tsx` (link "Estadísticas", solo admin), `BottomNavBar` si lista links.

- CSS: copiar el `<style>` de B a un module (clases locales; `:root` → variables en el contenedor `.shell`). Fuentes Manrope/Inter con `next/font/google` aplicadas al contenedor.
- `charts.tsx`: `LineChart`, `Donut`, `Rank`, `Week`, `Insights` = port exacto de las funciones de B a JSX (mismos cálculos de ejes, tamaños, títulos/tooltip con `<title>`).
- `views.tsx`: `ViewResumen`, `ViewEquipos`, `ViewPlata` = port exacto de `viewResumen/viewEquipos/viewPlata` (mismos textos).
- `page.tsx`: estado `{p,k,tab}` (hash + localStorage), `useSWR('/api/stats')`, esqueleto mientras carga, botón "Tipos de evento" → `EventCategoriesModal`.
- `PendingModal`: ventana de B; filas → `router.push('/event/<id>')`.
- [ ] Implementar, tsc + lint, commit `feat: página de estadísticas (diseño B)`.

### Task 5: Cierre

- [ ] tsc, lint, `npm test`, diagnósticos; revisión independiente (opus) incluyendo **comparación visual con el prototipo B** (Playwright contra :3000 si el usuario tiene server; si no, levantar uno y apagarlo); arreglos con test; `next build`; informar requests/loaders.
