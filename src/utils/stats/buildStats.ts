// Estadísticas (Propuesta B): todo pre-agregado por período × tipo en una sola
// respuesta, así cambiar filtros o sección no hace requests. Lógica pura.
// Misma lógica que el prototipo que vio Juan, con datos reales de la app.
import type { SavedLayout } from './statsLayout';
import { revOf } from '../eventPayment';
import {
  arDate,
  arMonthKey,
  clientKey,
  eventPaid,
  eventTotal,
  median,
  parseGuests,
  parseMoney,
  publicClientKey,
  terQuantity
} from './helpers';

export type StatsPeriod = 'todo' | 'anio' | 'proximos';
export type StatsKind = 'todos' | 'eventos' | 'alquileres';

export const NO_CATEGORY = 'Sin categoría';
// Los datos de la app arrancan en febrero 2026
export const STATS_START = '2026-02-01T03:00:00.000Z';

export interface StatsInput {
  now: Date;
  events: any[];
  equipment: { _id: string; name: string; rentalPrice?: number }[];
  categories: { _id: string; name: string }[];
  bajas: { k: string; d: string }[];
}

export interface ModelUse {
  k: string;
  units: number;
  u: number;
  inc: number;
  per: number;
}

export interface StatsBlock {
  total: number;
  past: number;
  fut: number;
  months: Record<string, { n: number; fut: number; fact: number }>;
  cats: Record<string, number>;
  fact: number;
  cob: number;
  pend: number;
  pendN: number;
  // rev = versión de los pagos (para "Saldar total" desde la ventana)
  pendList: { id: string; c: string; t: string; d: string; tot: number; pag: number; rev: number }[];
  lista: number;
  cobLista: number;
  clients: { c: string; n: number; f: number; ck: string }[];
  nClients: number;
  repeat: number;
  ticket: { k: string; avg: number; inv: number | null; pg: number | null; n: number }[];
  wd: number[];
  lead: { k: string; d: number }[];
  lugares: [string, number][];
  staff: [string, number][];
  mostUsed: ModelUse[];
  rent: ModelUse[];
  ter: { k: string; q: number; ev: number }[];
  unitsUsed: number;
}

export interface StatsPayload {
  generated: string;
  since: string;
  year: number;
  stockUnits: number;
  stockModels: number;
  parado: [string, number][];
  paradoTotal: number;
  bajas: { k: string; d: string }[];
  catColors: Record<string, string>;
  data: Record<string, StatsBlock>;
  layout?: SavedLayout | null; // gráficos elegidos por pantalla (lo agrega /api/stats)
  layoutError?: string; // por qué no se puede personalizar (usuario sin vincular)
}

// Rankings: la vista muestra menos (resumen visual); el payload trae hasta 10
const TOP = 10;
export const REST_COLOR = '#5c5f66';
const PALETTE = ['var(--blue)', 'var(--pink)', 'var(--indigo)', 'var(--amber)', 'var(--green)', 'var(--purple)'];

export const cleanName = (s: unknown) =>
  String(s ?? '')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const looseKey = (s: unknown) => cleanName(s).toLowerCase();
export const isFuture = (ev: any, now: Date) => new Date(ev.date).getTime() >= now.getTime();

// Eventos que entran en Estadísticas: desde STATS_START, con fecha válida y sin "prueba"
export function inStatsRange(e: any): boolean {
  if (!e?.date) return false;
  const t = new Date(e.date).getTime();
  if (!Number.isFinite(t) || t < new Date(STATS_START).getTime()) return false;
  return !/prueba/i.test(String(e.type ?? ''));
}

// Ranking por cantidad, agrupando sin mayúsculas/espacios (muestra el primer nombre visto)
function topCount(evs: any[], pick: (e: any) => unknown[]): [string, number][] {
  const m = new Map<string, { label: string; n: number }>();
  for (const e of evs) {
    for (const raw of pick(e)) {
      const label = cleanName(raw);
      if (!label) continue;
      const key = label.toLowerCase();
      const row = m.get(key) ?? { label, n: 0 };
      row.n++;
      m.set(key, row);
    }
  }
  return [...m.values()]
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .slice(0, TOP)
    .map((r) => [r.label, r.n]);
}

export function buildStats({ now, events, equipment, categories, bajas }: StatsInput): StatsPayload {
  const catName = new Map(categories.map((c) => [String(c._id), c.name]));
  const typeOf = (e: any) => (e.categoryId && catName.get(String(e.categoryId))) || NO_CATEGORY;
  const isRental = (e: any) => e.eventKind === 'alquiler';

  const all = events.filter(inStatsRange);

  const eqById = new Map(equipment.map((q) => [String(q._id), q]));
  const unitsByModel = new Map<string, number>();
  // Modelo = nombre sin espacios de más (igual que la ventana de detalle)
  for (const q of equipment) unitsByModel.set(cleanName(q.name), (unitsByModel.get(cleanName(q.name)) ?? 0) + 1);

  const year = arDate(now).getUTCFullYear();

  const build = (evs: any[]): StatsBlock => {
    const past = evs.filter((e) => !isFuture(e, now));

    const months: StatsBlock['months'] = {};
    const cats: StatsBlock['cats'] = {};
    let fact = 0;
    let cob = 0;
    let pend = 0;
    const pendList: StatsBlock['pendList'] = [];
    let lista = 0;
    let cobLista = 0;
    const cl = new Map<string, { c: string; n: number; f: number; ck: string }>();
    const tk = new Map<string, { s: number; n: number; g: number; gn: number; gs: number }>();
    const wd = [0, 0, 0, 0, 0, 0, 0];
    const lead = new Map<string, number[]>();
    const ter = new Map<string, { k: string; q: number; ev: number }>();

    for (const e of evs) {
      const fut = isFuture(e, now);
      const type = typeOf(e);
      const tot = eventTotal(e);
      const paid = eventPaid(e);

      const mk = arMonthKey(e.date);
      const m = (months[mk] ??= { n: 0, fut: 0, fact: 0 });
      m.n++;
      if (fut) m.fut++;
      m.fact += tot;

      cats[type] = (cats[type] ?? 0) + 1;

      fact += tot;
      cob += paid;
      if (!fut && !e.payment?.totalPayed && tot - paid > 0) {
        pend += tot - paid;
        pendList.push({
          id: String(e._id),
          c: cleanName(e.fullName),
          t: type,
          d: arDate(e.date).toISOString().slice(0, 10),
          tot,
          pag: paid,
          rev: revOf(e)
        });
      }

      const listPrice = parseMoney(e.equipmentPrice);
      const charged = parseMoney(e.payment?.totalToPay);
      if (listPrice > 0 && charged > 0) {
        lista += listPrice;
        cobLista += charged;
      }

      const ck = clientKey(e);
      const c = cl.get(ck) ?? { c: cleanName(e.fullName), n: 0, f: 0, ck: publicClientKey(e) };
      c.n++;
      c.f += tot;
      cl.set(ck, c);

      if (tot) {
        const t = tk.get(type) ?? { s: 0, n: 0, g: 0, gn: 0, gs: 0 };
        t.s += tot;
        t.n++;
        const g = parseGuests(e.guests);
        if (g) {
          t.g += g;
          t.gn++;
          t.gs += tot;
        }
        tk.set(type, t);
      }

      wd[arDate(e.date).getUTCDay()]++;

      if (e.createdAt) {
        const days = (new Date(e.date).getTime() - new Date(e.createdAt).getTime()) / 864e5;
        if (Number.isFinite(days) && days >= 0) lead.set(type, [...(lead.get(type) ?? []), days]);
      }

      for (const x of Array.isArray(e.extraEquipment) ? e.extraEquipment : []) {
        const label = cleanName(x?.name);
        if (!label) continue;
        const key = label.toLowerCase();
        const row = ter.get(key) ?? { k: label, q: 0, ev: 0 };
        const q = terQuantity(x?.quantity);
        if (!q) continue;
        row.q += q;
        row.ev++;
        ter.set(key, row);
      }
    }

    pendList.sort((a, b) => b.tot - b.pag - (a.tot - a.pag));

    // Uso de equipos: solo eventos ya realizados; un equipo borrado no cuenta
    const uses = new Map<string, { u: number; inc: number }>();
    const unitsSeen = new Set<string>();
    for (const e of past) {
      for (const unit of Array.isArray(e.equipment) ? e.equipment : []) {
        const q = eqById.get(String(unit?._id));
        if (!q) continue;
        unitsSeen.add(String(q._id));
        const name = cleanName(q.name);
        const u = uses.get(name) ?? { u: 0, inc: 0 };
        u.u++;
        u.inc += Number(q.rentalPrice) || 0;
        uses.set(name, u);
      }
    }
    const used: ModelUse[] = [...uses.entries()].map(([name, u]) => {
      const units = unitsByModel.get(name) ?? 1;
      return { k: cleanName(name), units, u: u.u, inc: u.inc, per: Math.round(u.inc / units) };
    });

    const clients = [...cl.values()].sort((a, b) => b.n - a.n || b.f - a.f);

    return {
      total: evs.length,
      past: past.length,
      fut: evs.length - past.length,
      months,
      cats,
      fact,
      cob,
      pend,
      pendN: pendList.length,
      pendList,
      lista,
      cobLista,
      clients: clients.slice(0, TOP),
      nClients: clients.length,
      repeat: clients.filter((c) => c.n > 1).length,
      ticket: [...tk.entries()]
        .filter(([, v]) => v.n >= 2)
        .map(([k, v]) => ({
          k,
          avg: Math.round(v.s / v.n),
          inv: v.gn ? Math.round(v.g / v.gn) : null,
          // Por invitado: solo con los eventos que tienen invitados cargados
          pg: v.g ? Math.round(v.gs / v.g) : null,
          n: v.n
        }))
        .sort((a, b) => b.avg - a.avg),
      wd,
      lead: [...lead.entries()]
        .filter(([, v]) => v.length >= 2)
        .map(([k, v]) => ({ k, d: Math.round(median(v)) }))
        .sort((a, b) => b.d - a.d),
      lugares: topCount(evs, (e) => [e.lugar]),
      staff: topCount(evs, (e) => (Array.isArray(e.staff) ? e.staff : []).map((s: any) => s?.employeeName)),
      mostUsed: [...used].sort((a, b) => b.u - a.u).slice(0, TOP),
      rent: used
        .filter((x) => x.inc > 0)
        .sort((a, b) => b.per - a.per)
        .slice(0, TOP),
      ter: [...ter.values()].sort((a, b) => b.q - a.q).slice(0, TOP),
      unitsUsed: unitsSeen.size
    };
  };

  const periods: Record<StatsPeriod, (e: any) => boolean> = {
    todo: () => true,
    anio: (e) => arDate(e.date).getUTCFullYear() === year,
    proximos: (e) => isFuture(e, now)
  };
  const kinds: Record<StatsKind, (e: any) => boolean> = {
    todos: () => true,
    eventos: (e) => !isRental(e),
    alquileres: (e) => isRental(e)
  };
  const data: Record<string, StatsBlock> = {};
  for (const p of Object.keys(periods) as StatsPeriod[]) {
    for (const k of Object.keys(kinds) as StatsKind[]) {
      data[`${p}|${k}`] = build(all.filter((e) => periods[p](e) && kinds[k](e)));
    }
  }

  // Stock que nunca salió a un evento ya realizado
  const usedAll = new Set<string>();
  for (const e of all) {
    if (isFuture(e, now)) continue;
    for (const unit of Array.isArray(e.equipment) ? e.equipment : []) usedAll.add(String(unit?._id));
  }
  const idle = new Map<string, number>();
  for (const q of equipment) {
    if (usedAll.has(String(q._id))) continue;
    const k = cleanName(q.name);
    idle.set(k, (idle.get(k) ?? 0) + 1);
  }
  const unusedUnits = equipment.filter((q) => !usedAll.has(String(q._id))).length;

  // Colores por tipo (paleta del diseño B): Alquiler naranja, Sin categoría gris
  const catColors: Record<string, string> = {};
  let i = 0;
  for (const [k] of Object.entries(data['todo|todos'].cats).sort((a, b) => b[1] - a[1])) {
    if (k === 'Alquiler') catColors[k] = 'var(--orange)';
    else if (k === NO_CATEGORY || k === 'Otros') catColors[k] = 'var(--gray)';
    // Más tipos que colores: los que siguen van con el gris del "Resto" de la dona
    else catColors[k] = PALETTE[i++] ?? REST_COLOR;
  }

  const first = all.reduce<number | null>((min, e) => {
    const t = new Date(e.date).getTime();
    return min === null || t < min ? t : min;
  }, null);

  return {
    generated: now.toISOString(),
    since: first === null ? arMonthKey(now) : arMonthKey(new Date(first)),
    year,
    stockUnits: equipment.length,
    stockModels: unitsByModel.size,
    parado: [...idle.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP),
    paradoTotal: unusedUnits,
    bajas,
    catColors,
    data
  };
}
