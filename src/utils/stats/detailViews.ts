// Ventanas de detalle de Estadísticas: filtrar, agrupar y totalizar en el
// navegador sobre lo que trae /api/stats/detail (0 requests). Lógica pura.
// "Queda" (opción A, elegida por el usuario): solo con eventos que tienen gastos
// cargados; los que no tienen, o no tienen presupuesto, quedan fuera y se avisa.
import type { StatsKind, StatsPeriod } from './buildStats';
import type { DetailEvent, DetailPayload } from './buildDetail';
import { median } from './helpers';

export type DetailView = 'eventos' | 'tipos' | 'clientes' | 'lugares' | 'staff' | 'equipos' | 'ter' | 'revisar' | 'anticipacion';

export interface DetailFilter {
  p: StatsPeriod;
  k: StatsKind;
  q?: string; // búsqueda
  tipo?: string;
  mes?: string; // YYYY-MM
  dow?: number; // 0 = domingo
  cliente?: string; // clave de cliente
  lugar?: string; // lugarKey
  persona?: string; // id de staff
  modelo?: string;
  ter?: string; // nombre de tercerizado en minúsculas
  cat?: string; // categoría raíz de equipos
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const lugarKey = (s: string) => fold(s);
export const dowOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

const withCost = (e: DetailEvent) => e.costState === 'completo' || e.costState === 'parcial';
export const eventQueda = (e: DetailEvent): number | null => (withCost(e) ? e.inc - e.cost : null);

export function filterEvents(pl: DetailPayload, f: DetailFilter): DetailEvent[] {
  const q = f.q ? fold(f.q) : '';
  const year = String(pl.year);
  let only: Set<number> | null = null;
  if (f.modelo) only = new Set(pl.models.find((m) => m.k === f.modelo)?.ev.map((x) => x[0]) ?? []);
  if (f.ter) {
    const t = new Set(pl.terItems.find((x) => x.k.toLowerCase() === f.ter)?.ev.map((x) => x[0]) ?? []);
    only = only ? new Set([...only].filter((i) => t.has(i))) : t;
  }
  return pl.events.filter((e, i) => {
    if (only && !only.has(i)) return false;
    if (f.p === 'anio' && !e.d.startsWith(year)) return false;
    // El uso de un equipo se cuenta con eventos realizados: en "Próximos" se ven esos
    if (f.p === 'proximos' && !e.fut && !f.modelo) return false;
    if (f.k === 'eventos' && e.kind === 'alquiler') return false;
    if (f.k === 'alquileres' && e.kind !== 'alquiler') return false;
    if (f.tipo && e.t !== f.tipo) return false;
    if (f.mes && !e.d.startsWith(f.mes)) return false;
    if (f.dow != null && dowOf(e.d) !== f.dow) return false;
    if (f.cliente && e.ck !== f.cliente) return false;
    if (f.lugar !== undefined && lugarKey(e.lugar) !== f.lugar) return false;
    if (f.persona && !e.staff.some((s) => s.id === f.persona)) return false;
    if (q && !fold([e.c, e.t, e.lugar, ...e.staff.map((s) => s.n)].join(' ')).includes(q)) return false;
    return true;
  });
}

export interface Totals {
  n: number;
  inc: number; // entra de todos
  withCost: { n: number; inc: number; cost: number; queda: number; partial: number; future: number };
  noCost: number; // sin gastos cargados o sin presupuesto: fuera de Queda
  terUnits: number;
  staffNoAmount: number;
}

export function totalsOf(evs: DetailEvent[]): Totals {
  const t: Totals = {
    n: evs.length,
    inc: 0,
    withCost: { n: 0, inc: 0, cost: 0, queda: 0, partial: 0, future: 0 },
    noCost: 0,
    terUnits: 0,
    staffNoAmount: 0
  };
  for (const e of evs) {
    t.inc += e.inc;
    t.terUnits += e.ter;
    t.staffNoAmount += e.staff.filter((s) => s.cost == null).length;
    if (!withCost(e)) {
      t.noCost++;
      continue;
    }
    const w = t.withCost;
    w.n++;
    w.inc += e.inc;
    w.cost += e.cost;
    w.queda += e.inc - e.cost;
    if (e.costState === 'parcial') w.partial++;
    if (e.fut) w.future++;
  }
  return t;
}

// Rentabilidad por mes (opción A): Entra / Sale (staff) / Queda solo con eventos
// con gastos cargados; n y fut cuentan todos. Los meses son los del eje de los
// otros gráficos por mes (un mes sin eventos queda en 0).
export interface ProfitMonth {
  n: number;
  fut: number;
  withCost: number;
  inc: number;
  cost: number;
  queda: number;
}

export function monthlyProfit(pl: DetailPayload, f: { p: StatsPeriod; k: StatsKind }, keys: string[]): Record<string, ProfitMonth> {
  const out: Record<string, ProfitMonth> = {};
  for (const k of keys) out[k] = { n: 0, fut: 0, withCost: 0, inc: 0, cost: 0, queda: 0 };
  for (const e of filterEvents(pl, f)) {
    const m = out[e.d.slice(0, 7)];
    if (!m) continue;
    m.n++;
    if (e.fut) m.fut++;
    const q = eventQueda(e);
    if (q == null) continue;
    m.withCost++;
    m.inc += e.inc;
    m.cost += e.cost;
    m.queda += q;
  }
  return out;
}

export interface GroupRow {
  key: string;
  label: string;
  n: number;
  inc: number;
  avgInc: number;
  costN: number;
  cost: number;
  queda: number | null;
  avgQueda: number | null;
  guests: number | null;
  perGuest: number | null; // entra / invitados, solo con eventos que tienen invitados
}

export function groupRows(evs: DetailEvent[], by: 'tipos' | 'clientes' | 'lugares', opts: { repeat?: boolean } = {}): GroupRow[] {
  const m = new Map<string, GroupRow & { d: string; gs: number; gn: number; gi: number }>();
  for (const e of evs) {
    const key = by === 'tipos' ? e.t : by === 'clientes' ? e.ck : lugarKey(e.lugar);
    const label = by === 'tipos' ? e.t : by === 'clientes' ? e.c || 'Sin nombre' : e.lugar || 'Sin lugar cargado';
    const r = m.get(key) ?? {
      key,
      label,
      n: 0,
      inc: 0,
      avgInc: 0,
      costN: 0,
      cost: 0,
      queda: null,
      avgQueda: null,
      guests: null,
      perGuest: null,
      d: '',
      gs: 0,
      gn: 0,
      gi: 0
    };
    if (e.d >= r.d) {
      r.label = label; // el nombre más reciente
      r.d = e.d;
    }
    r.n++;
    r.inc += e.inc;
    const q = eventQueda(e);
    if (q != null) {
      r.costN++;
      r.cost += e.cost;
      r.queda = (r.queda ?? 0) + q;
    }
    // Invitados, como el informe: solo de eventos con presupuesto
    if (e.guests > 0 && e.inc > 0) {
      r.gs += e.guests;
      r.gn++;
      r.gi += e.inc;
    }
    m.set(key, r);
  }
  return [...m.values()]
    .filter((r) => !opts.repeat || r.n > 1)
    .map(({ d: _d, gs, gn, gi, ...r }) => ({
      ...r,
      avgInc: Math.round(r.inc / r.n),
      avgQueda: r.queda == null ? null : Math.round(r.queda / r.costN),
      guests: gn ? Math.round(gs / gn) : null,
      perGuest: gs && gi ? Math.round(gi / gs) : null
    }))
    .sort((a, b) => b.inc - a.inc || a.label.localeCompare(b.label, 'es'));
}

// Anticipación por tipo: días entre que el evento se cargó en la app y su fecha.
// La mediana es la misma cuenta que el dato de "Lo que hay que saber".
export interface LeadRow {
  key: string;
  label: string;
  n: number; // eventos con el dato
  med: number;
  min: number;
  max: number;
}

export function leadRows(evs: DetailEvent[]): LeadRow[] {
  const m = new Map<string, number[]>();
  for (const e of evs) {
    if (e.lead == null) continue;
    m.set(e.t, [...(m.get(e.t) ?? []), e.lead]);
  }
  return [...m.entries()]
    .map(([t, xs]) => ({ key: t, label: t, n: xs.length, med: median(xs), min: Math.min(...xs), max: Math.max(...xs) }))
    .sort((a, b) => b.med - a.med || a.label.localeCompare(b.label, 'es'));
}

export interface StaffRow {
  key: string;
  label: string;
  n: number; // eventos donde figura
  cost: number; // lo que cobra (conocido)
  noAmount: number; // eventos sin monto
  gone: number; // renglones de eventos donde ya no figura
}

export function staffRows(evs: DetailEvent[]): StaffRow[] {
  const m = new Map<string, StaffRow>();
  for (const e of evs) {
    for (const s of e.staff) {
      const r = m.get(s.id) ?? { key: s.id, label: s.n, n: 0, cost: 0, noAmount: 0, gone: 0 };
      if (s.gone) r.gone++;
      else r.n++;
      if (s.cost == null) r.noAmount++;
      else r.cost += s.cost;
      m.set(s.id, r);
    }
  }
  return [...m.values()].sort((a, b) => b.n - a.n || b.cost - a.cost || a.label.localeCompare(b.label, 'es'));
}

export interface ModelRow {
  k: string;
  cat: string;
  units: number;
  uses: number;
  usesPer: number;
  inc: number; // estimado a precio de lista
  incPer: number;
  evN: number;
}

// Uso de equipos: solo eventos realizados ("Próximos" usa lo realizado de todo el período)
function eventIndexes(pl: DetailPayload, f: DetailFilter): Set<number> {
  const base = { ...f, p: f.p === 'proximos' ? ('todo' as const) : f.p, q: undefined, modelo: undefined, ter: undefined };
  const keep = new Set(filterEvents(pl, base));
  const out = new Set<number>();
  pl.events.forEach((e, i) => {
    if (keep.has(e)) out.add(i);
  });
  return out;
}

export function modelRows(pl: DetailPayload, f: DetailFilter): ModelRow[] {
  const idx = eventIndexes(pl, f);
  const q = f.q ? fold(f.q) : '';
  const rows: ModelRow[] = [];
  for (const m of pl.models) {
    if (f.cat && m.cat !== f.cat) continue;
    if (q && !fold(m.k).includes(q)) continue;
    let uses = 0;
    let evN = 0;
    let inc = 0;
    for (const [i, u, money] of m.ev) {
      if (!idx.has(i) || pl.events[i].fut) continue;
      uses += u;
      inc += money;
      evN++;
    }
    if (!uses) continue;
    rows.push({
      k: m.k,
      cat: m.cat,
      units: m.units,
      uses,
      usesPer: Math.round((uses / m.units) * 10) / 10,
      inc,
      incPer: Math.round(inc / m.units),
      evN
    });
  }
  return rows.sort((a, b) => b.inc - a.inc || b.uses - a.uses || a.k.localeCompare(b.k, 'es'));
}

export function terRows(pl: DetailPayload, f: DetailFilter): { k: string; q: number; evN: number }[] {
  const keep = new Set(filterEvents(pl, { ...f, q: undefined, modelo: undefined, ter: undefined }));
  const q = f.q ? fold(f.q) : '';
  const rows: { k: string; q: number; evN: number }[] = [];
  for (const t of pl.terItems) {
    if (q && !fold(t.k).includes(q)) continue;
    let units = 0;
    let evN = 0;
    for (const [i, u] of t.ev) {
      if (!keep.has(pl.events[i])) continue;
      units += u;
      evN++;
    }
    if (units) rows.push({ k: t.k, q: units, evN });
  }
  return rows.sort((a, b) => b.q - a.q || a.k.localeCompare(b.k, 'es'));
}

// Orden por columna; los vacíos (null / "—") van siempre al final
export function sortRows<T>(rows: T[], col: keyof T, dir: 'asc' | 'desc'): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[col] as unknown;
    const y = b[col] as unknown;
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'es') * sign;
  });
}
