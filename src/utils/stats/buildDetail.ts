// Detalle de Estadísticas (SOLO ADMIN): una fila liviana por evento con lo que
// entra (presupuestado) y lo que sale (staff, la misma regla que Cobros), más
// equipos agrupados por modelo y tercerizados. La página lo pide en paralelo al
// informe y las ventanas filtran en el navegador (0 requests al abrirlas).
// Lógica pura.
import { LEDGER_START_DAY, arDay } from '../staffLedger';
import { ROLE_RATES_START, rolesAmount, rolesLabel, type StaffRole } from '../staffRoles';
import { NO_CATEGORY, cleanName, inStatsRange, isFuture } from './buildStats';
import { arDate, eventPaid, eventTotal, parseGuests, publicClientKey, terQuantity } from './helpers';

export type CostState = 'completo' | 'parcial' | 'sin_datos' | 'sin_presupuesto';

export interface DetailStaff {
  id: string; // _id del empleado; staff viejo de texto libre: 'nombre:<nombre>'
  n: string;
  rol: string;
  cost: number | null; // null = sin monto (no es $0)
  gone?: true; // tiene renglón en Cobros pero ya no figura en el evento
}

export interface DetailEvent {
  id: string;
  c: string; // cliente
  ck: string; // clave del cliente (sin el teléfono)
  t: string; // tipo (categoría)
  kind: 'evento' | 'alquiler';
  d: string; // día AR YYYY-MM-DD
  fut: boolean;
  inc: number; // entra: presupuestado (total + anexos)
  paid: number; // cobrado y cargado
  lugar: string;
  lead: number | null; // días de anticipación con que se cargó
  guests: number;
  ter: number; // unidades tercerizadas
  staff: DetailStaff[];
  cost: number; // suma de lo conocido
  costState: CostState;
}

export interface DetailModel {
  k: string;
  units: number;
  price: number;
  cat: string; // categoría raíz del árbol de equipos
  ev: [number, number, number][]; // [índice en events, unidades, ingreso a precio de lista de cada unidad] — solo realizados
}

export interface DetailTer {
  k: string;
  q: number;
  ev: [number, number][];
}

export interface DetailPayload {
  generated: string;
  year: number;
  events: DetailEvent[];
  models: DetailModel[];
  terItems: DetailTer[];
  parado: [string, number][];
  bajas: { k: string; d: string }[];
  equipCats: string[];
  ledgerStart: string;
  rolesStart: string;
}

export interface DetailInput {
  now: Date;
  events: any[];
  ledger: { employeeId: string; eventId: string; amount: number }[];
  roles: StaffRole[];
  employees: { _id: string; fullName?: string }[];
  equipment: { _id: string; name: string; rentalPrice?: number; categoryId?: string }[];
  equipCats: { _id: string; name: string; parentId?: string }[];
  categories: { _id: string; name: string }[];
  bajas: { k: string; d: string }[];
}

// Día AR; un 'YYYY-MM-DD' guardado se respeta tal cual (misma función que Cobros)
const dayAr = (d: unknown) => arDay(d as any) ?? '';

export function buildDetail(input: DetailInput): DetailPayload {
  const { now } = input;
  const catName = new Map(input.categories.map((c) => [String(c._id), c.name]));
  const rolesById = new Map(input.roles.map((r) => [String(r._id), r]));
  const empName = new Map(input.employees.map((e) => [String(e._id), cleanName(e.fullName)]));
  const lines = new Map<string, Map<string, number>>(); // evento → empleado → monto
  for (const l of input.ledger) {
    const m = lines.get(String(l.eventId)) ?? new Map<string, number>();
    m.set(String(l.employeeId), Number(l.amount) || 0);
    lines.set(String(l.eventId), m);
  }

  const evs = input.events.filter(inStatsRange).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const events: DetailEvent[] = evs.map((e) => {
    const id = String(e._id);
    const day = dayAr(e.date);
    const own = lines.get(id) ?? new Map<string, number>();
    const staff: DetailStaff[] = [];
    const seen = new Set<string>();
    for (const s of Array.isArray(e.staff) ? e.staff : []) {
      const empId = s?.employeeId ? String(s.employeeId) : '';
      const name = (empId && empName.get(empId)) || cleanName(s?.employeeName);
      if (!empId) {
        if (!name) continue;
        staff.push({ id: `nombre:${name.toLowerCase()}`, n: name, rol: cleanName(s?.rol), cost: null });
        continue;
      }
      if (seen.has(empId)) continue;
      seen.add(empId);
      const roleIds = Array.isArray(s.roleIds) && s.roleIds.length ? s.roleIds.map(String) : undefined;
      // Como Cobros: lo cargado gana; los roles cuentan solo desde el inicio de cobros
      const cost = own.has(empId)
        ? (own.get(empId) as number)
        : roleIds && day >= LEDGER_START_DAY
          ? rolesAmount(roleIds, rolesById, day)
          : null;
      const rol = (roleIds && rolesLabel(roleIds, rolesById)) || cleanName(s.rol);
      staff.push({ id: empId, n: name || 'Sin nombre', rol, cost });
    }
    // Renglones de Cobros de personas que ya no figuran: es plata de este evento
    for (const [empId, amount] of own) {
      if (seen.has(empId)) continue;
      staff.push({ id: empId, n: empName.get(empId) || 'Sin nombre', rol: '', cost: amount, gone: true });
    }

    const inc = eventTotal(e);
    const known = staff.filter((s) => s.cost != null);
    const cost = Math.round(known.reduce((sum, s) => sum + (s.cost as number), 0) * 100) / 100;
    const costState: CostState = !known.length
      ? 'sin_datos'
      : inc <= 0
        ? 'sin_presupuesto'
        : known.length < staff.length
          ? 'parcial'
          : 'completo';

    let lead: number | null = null;
    if (e.createdAt) {
      const days = (new Date(e.date).getTime() - new Date(e.createdAt).getTime()) / 864e5;
      if (Number.isFinite(days) && days >= 0) lead = Math.round(days);
    }
    const ter = (Array.isArray(e.extraEquipment) ? e.extraEquipment : []).reduce(
      (sum: number, x: any) => sum + (cleanName(x?.name) ? terQuantity(x?.quantity) : 0),
      0
    );

    return {
      id,
      c: cleanName(e.fullName),
      ck: publicClientKey({ ...e, _id: id, clientId: e.clientId ? String(e.clientId) : undefined }),
      t: (e.categoryId && catName.get(String(e.categoryId))) || NO_CATEGORY,
      kind: e.eventKind === 'alquiler' ? 'alquiler' : 'evento',
      d: day,
      fut: isFuture(e, now),
      inc,
      paid: eventPaid(e),
      lugar: cleanName(e.lugar),
      lead,
      guests: parseGuests(e.guests),
      ter,
      staff,
      cost,
      costState
    };
  });

  // Categoría raíz de cada equipo (el árbol puede tener varios niveles)
  const catById = new Map(input.equipCats.map((c) => [String(c._id), c]));
  const rootOf = (catId?: string) => {
    let cur = catId ? catById.get(String(catId)) : undefined;
    const guard = new Set<string>();
    while (cur?.parentId && catById.has(String(cur.parentId)) && !guard.has(String(cur._id))) {
      guard.add(String(cur._id));
      cur = catById.get(String(cur.parentId));
    }
    return cur ? cleanName(cur.name) : NO_CATEGORY;
  };

  const eqById = new Map(input.equipment.map((q) => [String(q._id), q]));
  const models = new Map<string, DetailModel & { evMap: Map<number, [number, number]> }>();
  for (const q of input.equipment) {
    const k = cleanName(q.name);
    const m = models.get(k) ?? { k, units: 0, price: Number(q.rentalPrice) || 0, cat: rootOf(q.categoryId), ev: [], evMap: new Map() };
    m.units++;
    models.set(k, m);
  }
  const usedUnits = new Set<string>();
  const terMap = new Map<string, DetailTer>();
  evs.forEach((e, i) => {
    if (!events[i].fut) {
      for (const unit of Array.isArray(e.equipment) ? e.equipment : []) {
        const q = eqById.get(String(unit?._id));
        if (!q) continue;
        usedUnits.add(String(q._id));
        const m = models.get(cleanName(q.name))!;
        const cur = m.evMap.get(i) ?? [0, 0];
        m.evMap.set(i, [cur[0] + 1, cur[1] + (Number(q.rentalPrice) || 0)]);
      }
    }
    for (const x of Array.isArray(e.extraEquipment) ? e.extraEquipment : []) {
      const label = cleanName(x?.name);
      if (!label) continue;
      const q = terQuantity(x?.quantity);
      if (!q) continue;
      const row = terMap.get(label.toLowerCase()) ?? { k: label, q: 0, ev: [] };
      row.q += q;
      const last = row.ev[row.ev.length - 1];
      if (last && last[0] === i) last[1] += q;
      else row.ev.push([i, q]);
      terMap.set(label.toLowerCase(), row);
    }
  });

  const modelList: DetailModel[] = [...models.values()]
    .filter((m) => m.evMap.size)
    .map(({ evMap, ...m }) => ({
      ...m,
      ev: [...evMap.entries()].sort((a, b) => a[0] - b[0]).map(([i, [u, inc]]) => [i, u, inc] as [number, number, number])
    }));

  const idle = new Map<string, number>();
  for (const q of input.equipment) {
    if (usedUnits.has(String(q._id))) continue;
    const k = cleanName(q.name);
    idle.set(k, (idle.get(k) ?? 0) + 1);
  }

  const cats = [...new Set(modelList.map((m) => m.cat))].sort(
    (a, b) => Number(a === NO_CATEGORY) - Number(b === NO_CATEGORY) || a.localeCompare(b)
  );

  return {
    generated: now.toISOString(),
    year: arDate(now).getUTCFullYear(),
    events,
    models: modelList,
    terItems: [...terMap.values()].sort((a, b) => b.q - a.q),
    parado: [...idle.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    bajas: input.bajas,
    equipCats: cats,
    ledgerStart: LEDGER_START_DAY,
    rolesStart: ROLE_RATES_START
  };
}
