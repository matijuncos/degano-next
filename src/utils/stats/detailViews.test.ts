import { describe, it, expect } from 'vitest';
import type { DetailEvent, DetailPayload } from './buildDetail';
import { eventQueda, filterEvents, groupRows, lugarKey, modelRows, monthlyProfit, sortRows, staffRows, terRows, totalsOf } from './detailViews';

const E = (o: Partial<DetailEvent>): DetailEvent => ({
  id: 'x',
  c: 'Cliente',
  ck: 'ck',
  t: 'Boda',
  kind: 'evento',
  d: '2026-11-07',
  fut: false,
  inc: 1000,
  paid: 0,
  lugar: 'Quinta',
  lead: null,
  guests: 0,
  ter: 0,
  staff: [],
  cost: 0,
  costState: 'sin_datos',
  ...o
});

const events: DetailEvent[] = [
  E({
    id: 'a',
    c: 'Ana Pérez',
    ck: 'c1',
    t: 'Boda',
    d: '2025-12-06',
    inc: 1000,
    cost: 200,
    costState: 'completo',
    lugar: 'Quinta X',
    staff: [{ id: 'p1', n: 'Juan', rol: 'DJ', cost: 200 }],
    guests: 100
  }),
  E({
    id: 'b',
    c: 'Ana Perez',
    ck: 'c1',
    t: 'Boda',
    d: '2026-03-07',
    inc: 3000,
    cost: 500,
    costState: 'parcial',
    lugar: 'quinta x',
    staff: [
      { id: 'p1', n: 'Juan', rol: 'DJ', cost: 500 },
      { id: 'nombre:pepe', n: 'Pepe', rol: '', cost: null }
    ],
    ter: 2,
    guests: 300
  }),
  E({ id: 'c', c: 'Beto', ck: 'c2', t: 'Fiesta de XV', d: '2026-03-14', inc: 2000, costState: 'sin_datos', lugar: '' }),
  E({
    id: 'd',
    c: 'Empresa SA',
    ck: 'c3',
    t: 'Alquiler',
    kind: 'alquiler',
    d: '2026-12-20',
    fut: true,
    inc: 500,
    cost: 100,
    costState: 'completo',
    staff: [{ id: 'p2', n: 'Ana', rol: '', cost: 100 }]
  }),
  E({
    id: 'e',
    c: 'Sin plata',
    ck: 'c4',
    t: 'Boda',
    d: '2026-04-04',
    inc: 0,
    cost: 50,
    costState: 'sin_presupuesto',
    staff: [
      { id: 'p1', n: 'Juan', rol: '', cost: 50 },
      { id: 'p3', n: 'Leo', rol: '', cost: 70, gone: true }
    ]
  })
];
const pl: DetailPayload = {
  generated: '2026-12-15T15:00:00.000Z',
  year: 2026,
  events,
  models: [
    {
      k: 'Parlante X',
      units: 2,
      price: 100,
      cat: 'Audio',
      ev: [
        [0, 2, 200],
        [1, 1, 100]
      ]
    },
    { k: 'Luz Y', units: 4, price: 0, cat: 'Luces', ev: [[2, 4, 0]] }
  ],
  terItems: [
    {
      k: 'Humo',
      q: 3,
      ev: [
        [1, 2],
        [2, 1]
      ]
    }
  ],
  parado: [],
  bajas: [],
  equipCats: ['Audio', 'Luces'],
  ledgerStart: '2026-10-01',
  rolesStart: '2026-10-21'
};
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('filtrar eventos', () => {
  it('período: año actual (día AR) y próximos', () => {
    expect(ids(filterEvents(pl, { p: 'anio', k: 'todos' }))).toEqual(['b', 'c', 'd', 'e']);
    expect(ids(filterEvents(pl, { p: 'proximos', k: 'todos' }))).toEqual(['d']);
  });
  it('eventos / alquileres', () => {
    expect(ids(filterEvents(pl, { p: 'todo', k: 'alquileres' }))).toEqual(['d']);
    expect(ids(filterEvents(pl, { p: 'todo', k: 'eventos' }))).toEqual(['a', 'b', 'c', 'e']);
  });
  it('búsqueda sin tildes ni mayúsculas, por cliente, tipo, lugar o persona', () => {
    expect(ids(filterEvents(pl, { p: 'todo', k: 'todos', q: 'PEREZ' }))).toEqual(['a', 'b']);
    expect(ids(filterEvents(pl, { p: 'todo', k: 'todos', q: 'pepe' }))).toEqual(['b']);
  });
  it('tipo, mes, día de la semana, cliente, lugar y persona', () => {
    const all = { p: 'todo' as const, k: 'todos' as const };
    expect(ids(filterEvents(pl, { ...all, tipo: 'Fiesta de XV' }))).toEqual(['c']);
    expect(ids(filterEvents(pl, { ...all, mes: '2026-03' }))).toEqual(['b', 'c']);
    expect(ids(filterEvents(pl, { ...all, dow: 6 }))).toEqual(['a', 'b', 'c', 'e']);
    expect(ids(filterEvents(pl, { ...all, cliente: 'c1' }))).toEqual(['a', 'b']);
    expect(ids(filterEvents(pl, { ...all, lugar: lugarKey('Quinta  X ') }))).toEqual(['a', 'b']);
    expect(ids(filterEvents(pl, { ...all, persona: 'p3' }))).toEqual(['e']);
  });
  it('equipo y tercerizado: los eventos donde estuvo', () => {
    expect(ids(filterEvents(pl, { p: 'todo', k: 'todos', modelo: 'Parlante X' }))).toEqual(['a', 'b']);
    expect(ids(filterEvents(pl, { p: 'todo', k: 'todos', ter: 'humo' }))).toEqual(['b', 'c']);
  });
});

describe('lo que queda (opción A: solo eventos con gastos)', () => {
  it('Queda del evento: null si no hay gastos o no hay presupuesto', () => {
    expect(eventQueda(events[0])).toBe(800);
    expect(eventQueda(events[1])).toBe(2500);
    expect(eventQueda(events[2])).toBeNull();
    expect(eventQueda(events[4])).toBeNull();
  });
  it('totales: Entra de todos; Entra/Sale/Queda solo con gastos; avisos', () => {
    expect(totalsOf(events)).toEqual({
      n: 5,
      inc: 6500,
      withCost: { n: 3, inc: 4500, cost: 800, queda: 3700, partial: 1, future: 1 },
      noCost: 2,
      terUnits: 2,
      staffNoAmount: 1
    });
  });
});

describe('agrupar', () => {
  it('por tipo: Queda y promedio solo con sus eventos con gastos; sin ninguno → null', () => {
    const rows = groupRows(events, 'tipos');
    const boda = rows.find((r) => r.key === 'Boda')!;
    expect(boda).toEqual({
      key: 'Boda',
      label: 'Boda',
      n: 3,
      inc: 4000,
      avgInc: 1333,
      costN: 2,
      cost: 700,
      queda: 3300,
      avgQueda: 1650,
      guests: 200,
      perGuest: 10
    });
    expect(rows.find((r) => r.key === 'Fiesta de XV')).toMatchObject({ costN: 0, queda: null, avgQueda: null, guests: null });
  });
  it('por cliente (el nombre más reciente) y "solo los que volvieron"', () => {
    const rows = groupRows(events, 'clientes');
    expect(rows.find((r) => r.key === 'c1')).toMatchObject({ label: 'Ana Perez', n: 2 });
    expect(groupRows(events, 'clientes', { repeat: true }).map((r) => r.key)).toEqual(['c1']);
  });
  it('por lugar sin mayúsculas; sin lugar cargado aparte', () => {
    const rows = groupRows(events, 'lugares');
    expect(rows.find((r) => r.key === lugarKey('Quinta X'))!.n).toBe(2);
    expect(rows.find((r) => r.key === '')!.label).toBe('Sin lugar cargado');
  });
  it('staff: por persona (id o nombre), eventos donde figura, lo que cobra y sin monto', () => {
    const rows = staffRows(events);
    expect(rows.find((r) => r.key === 'p1')).toEqual({ key: 'p1', label: 'Juan', n: 3, cost: 750, noAmount: 0, gone: 0 });
    expect(rows.find((r) => r.key === 'nombre:pepe')).toMatchObject({ n: 1, cost: 0, noAmount: 1 });
    expect(rows.find((r) => r.key === 'p3')).toMatchObject({ n: 0, cost: 70, gone: 1 });
  });
});

describe('equipos y tercerizados', () => {
  it('modelos: usos e ingreso estimado en los eventos del filtro; categoría', () => {
    expect(modelRows(pl, { p: 'todo', k: 'todos' })).toEqual([
      { k: 'Parlante X', cat: 'Audio', units: 2, uses: 3, usesPer: 1.5, inc: 300, incPer: 150, evN: 2 },
      { k: 'Luz Y', cat: 'Luces', units: 4, uses: 4, usesPer: 1, inc: 0, incPer: 0, evN: 1 }
    ]);
    expect(modelRows(pl, { p: 'anio', k: 'todos', cat: 'Audio' })).toEqual([
      { k: 'Parlante X', cat: 'Audio', units: 2, uses: 1, usesPer: 0.5, inc: 100, incPer: 50, evN: 1 }
    ]);
  });
  it('"Próximos": el uso se cuenta con lo realizado de todo el período (como la pantalla)', () => {
    expect(modelRows(pl, { p: 'proximos', k: 'todos' }).map((m) => m.k)).toEqual(['Parlante X', 'Luz Y']);
  });
  it('tercerizados con unidades y eventos del filtro', () => {
    expect(terRows(pl, { p: 'todo', k: 'todos' })).toEqual([{ k: 'Humo', q: 3, evN: 2 }]);
    expect(terRows(pl, { p: 'todo', k: 'todos', tipo: 'Boda' })).toEqual([{ k: 'Humo', q: 2, evN: 1 }]);
  });
});

describe('ordenar', () => {
  const rows = [
    { k: 'b', q: null as number | null },
    { k: 'a', q: 5 },
    { k: 'c', q: 1 }
  ];
  it('los vacíos van siempre al final', () => {
    expect(sortRows(rows, 'q', 'desc').map((r) => r.k)).toEqual(['a', 'c', 'b']);
    expect(sortRows(rows, 'q', 'asc').map((r) => r.k)).toEqual(['c', 'a', 'b']);
  });
  it('texto en orden alfabético español', () => {
    expect(sortRows(rows, 'k', 'asc').map((r) => r.k)).toEqual(['a', 'b', 'c']);
  });
});

describe('hallazgos de la revisión', () => {
  it('"Próximos" + un equipo: muestra los eventos realizados donde estuvo (el uso se cuenta con realizados)', () => {
    expect(ids(filterEvents(pl, { p: 'proximos', k: 'todos', modelo: 'Parlante X' }))).toEqual(['a', 'b']);
  });
  it('usos por unidad con un decimal (1 uso en 4 unidades no es 0)', () => {
    const one: DetailPayload = { ...pl, models: [{ k: 'Luz Y', units: 4, price: 0, cat: 'Luces', ev: [[2, 1, 0]] }] };
    expect(modelRows(one, { p: 'todo', k: 'todos' })[0].usesPer).toBe(0.3);
  });
  it('ingreso del equipo = suma real de lo que se guardó por evento', () => {
    const two: DetailPayload = {
      ...pl,
      models: [
        {
          k: 'Parlante X',
          units: 2,
          price: 100,
          cat: 'Audio',
          ev: [
            [0, 2, 400],
            [1, 1, 300]
          ]
        }
      ]
    };
    expect(modelRows(two, { p: 'todo', k: 'todos' })[0]).toMatchObject({ inc: 700, incPer: 350 });
  });
  it('por invitado: solo con los eventos que tienen invitados cargados', () => {
    const evs = [E({ id: 'x1', t: 'Boda', inc: 1000, guests: 100 }), E({ id: 'x2', t: 'Boda', inc: 3000, guests: 0 })];
    expect(groupRows(evs, 'tipos')[0].perGuest).toBe(10);
  });
});

describe('segunda revisión', () => {
  it('por invitado: un evento con invitados pero sin presupuesto no baja el valor (igual que el informe)', () => {
    const evs = [E({ id: 'y1', t: 'Boda', inc: 1000, guests: 100 }), E({ id: 'y2', t: 'Boda', inc: 0, guests: 100 })];
    expect(groupRows(evs, 'tipos')[0].perGuest).toBe(10);
  });
});

import { leadRows } from './detailViews';
describe('anticipación por tipo (el número de "Lo que hay que saber")', () => {
  it('mediana como el informe (par: la de arriba), mínimo, máximo y eventos con dato', () => {
    const evs = [
      E({ id: 'l1', t: 'Boda', lead: 100 }),
      E({ id: 'l2', t: 'Boda', lead: 200 }),
      E({ id: 'l3', t: 'Boda', lead: 10 }),
      E({ id: 'l4', t: 'Boda', lead: 300 }),
      E({ id: 'l5', t: 'Boda', lead: null }),
      E({ id: 'l6', t: 'Empresarial', lead: 13 })
    ];
    expect(leadRows(evs)).toEqual([
      { key: 'Boda', label: 'Boda', n: 4, med: 200, min: 10, max: 300 },
      { key: 'Empresarial', label: 'Empresarial', n: 1, med: 13, min: 13, max: 13 }
    ]);
  });
});

describe('monthlyProfit', () => {
  const mk = (evs: DetailEvent[]): DetailPayload => ({
    generated: '',
    year: 2026,
    events: evs,
    models: [],
    terItems: [],
    parado: [],
    bajas: [],
    equipCats: [],
    ledgerStart: '2026-10-01',
    rolesStart: '2026-10-21'
  });
  const pl = mk([
    E({ id: '1', d: '2026-11-07', inc: 1000, cost: 300, costState: 'completo' }),
    E({ id: '2', d: '2026-11-14', inc: 500, costState: 'sin_datos' }),
    E({ id: '3', d: '2026-12-05', inc: 800, cost: 900, costState: 'parcial', fut: true }),
    E({ id: '4', d: '2026-12-12', inc: 400, cost: 100, costState: 'completo', kind: 'alquiler' }),
    E({ id: '5', d: '2025-01-10', inc: 100, cost: 10, costState: 'completo' })
  ]);
  const keys = ['2026-10', '2026-11', '2026-12'];

  it('Queda solo con eventos con gastos; n cuenta todos', () => {
    const r = monthlyProfit(pl, { p: 'todo', k: 'todos' }, keys);
    expect(r['2026-11']).toEqual({ n: 2, fut: 0, withCost: 1, inc: 1000, cost: 300, queda: 700 });
  });
  it('un mes del eje sin eventos queda en 0', () => {
    expect(monthlyProfit(pl, { p: 'todo', k: 'todos' }, keys)['2026-10']).toEqual({ n: 0, fut: 0, withCost: 0, inc: 0, cost: 0, queda: 0 });
  });
  it('futuros y negativos', () => {
    const r = monthlyProfit(pl, { p: 'todo', k: 'todos' }, keys)['2026-12'];
    expect(r).toEqual({ n: 2, fut: 1, withCost: 2, inc: 1200, cost: 1000, queda: 200 });
    const ev = monthlyProfit(pl, { p: 'todo', k: 'eventos' }, keys)['2026-12'];
    expect(ev).toEqual({ n: 1, fut: 1, withCost: 1, inc: 800, cost: 900, queda: -100 });
  });
  it('un mes fuera del eje no aparece', () => {
    expect(Object.keys(monthlyProfit(pl, { p: 'todo', k: 'todos' }, keys))).toEqual(keys);
  });
});
