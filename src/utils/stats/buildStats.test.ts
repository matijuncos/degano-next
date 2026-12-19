import { describe, it, expect } from 'vitest';
import { buildStats, StatsInput } from './buildStats';

const now = new Date('2026-12-15T15:00:00.000Z');
const cats = [
  { _id: 'boda', name: 'Boda' },
  { _id: 'xv', name: 'Fiesta de XV' },
  { _id: 'alq', name: 'Alquiler' }
];
const equipment = [
  { _id: 'e1', name: 'Parlante X', rentalPrice: 10000 },
  { _id: 'e2', name: 'Parlante X', rentalPrice: 10000 },
  { _id: 'e3', name: 'Luz Y', rentalPrice: 0 },
  { _id: 'e4', name: 'Consola Z', rentalPrice: 50000 }
];

const ev = (o: Record<string, any>) => ({ _id: o._id ?? Math.random().toString(36).slice(2), ...o });

const events = [
  // Boda pasada, sábado 07/03/2026 (AR), con saldo pendiente
  ev({
    _id: 'a',
    categoryId: 'boda',
    type: 'Boda',
    date: '2026-03-07T23:00:00.000Z',
    createdAt: '2026-01-06T12:00:00.000Z',
    fullName: 'Ana Pérez',
    phoneNumber: '351 555-1234',
    lugar: 'Quinta X',
    guests: '200',
    payment: { totalToPay: '1.000.000', upfrontAmount: '400.000' },
    equipmentPrice: 900000,
    equipment: [{ _id: 'e1' }, { _id: 'e2' }, { _id: 'borrado' }],
    staff: [{ employeeName: 'Juan Gómez' }],
    extraEquipment: [{ name: 'Humo', quantity: 2 }]
  }),
  // Otra boda pasada del mismo cliente (teléfono escrito distinto), pagada
  ev({
    _id: 'b',
    categoryId: 'boda',
    type: 'Boda',
    date: new Date('2026-05-09T23:00:00.000Z'),
    createdAt: '2026-03-10T12:00:00.000Z',
    fullName: 'Ana Perez',
    phoneNumber: '+54 9 351 5551234',
    lugar: 'quinta x ',
    guests: 100,
    payment: { totalToPay: 500000, totalPayed: true },
    equipment: [{ _id: 'e1' }, { _id: 'e4' }],
    staff: [{ employeeName: 'Juan Gómez' }]
  }),
  // XV sin categoría elegida todavía (viejo) → "Sin categoría"
  ev({ _id: 'c', type: 'fiesa de xv', date: '2026-06-06T23:00:00.000Z', fullName: 'Beto', equipment: [] }),
  // Alquiler futuro
  ev({
    _id: 'd',
    categoryId: 'alq',
    eventKind: 'alquiler',
    type: 'Alquiler',
    date: '2027-01-10T15:00:00.000Z',
    fullName: 'Empresa SA',
    payment: { totalToPay: '300000' }
  }),
  // Evento de prueba y sin fecha: no cuentan
  ev({ _id: 'e', type: 'PRUEBA subida', date: '2026-04-01T15:00:00.000Z' }),
  ev({ _id: 'f', categoryId: 'boda', type: 'Boda' })
];

const input: StatsInput = { now, events, equipment, categories: cats, bajas: [{ k: 'Luz Y', d: 'Rota' }] };

describe('buildStats', () => {
  const out = buildStats(input);
  const all = out.data['todo|todos'];

  it('cuenta pasados y futuros (sin prueba ni sin fecha)', () => {
    expect(all.total).toBe(4);
    expect(all.past).toBe(3);
    expect(all.fut).toBe(1);
  });

  it('meses en hora AR y agendados', () => {
    expect(Object.keys(all.months).sort()).toEqual(['2026-03', '2026-05', '2026-06', '2027-01']);
    expect(all.months['2027-01']).toEqual({ n: 1, fut: 1, fact: 300000 });
  });

  it('tipos por categoría; sin categoría aparte', () => {
    expect(all.cats).toEqual({ Boda: 2, 'Sin categoría': 1, Alquiler: 1 });
  });

  it('plata: presupuestado, cobrado y falta cobrar (solo pasados sin totalPayed)', () => {
    expect(all.fact).toBe(1800000);
    expect(all.cob).toBe(400000);
    expect(all.pend).toBe(600000);
    expect(all.pendN).toBe(1);
    expect(all.pendList[0]).toMatchObject({ id: 'a', c: 'Ana Pérez', t: 'Boda', d: '2026-03-07', tot: 1000000, pag: 400000, rev: 0 });
  });

  it('clientes: el mismo cliente con teléfono escrito distinto es uno', () => {
    expect(all.nClients).toBe(3);
    expect(all.repeat).toBe(1);
    expect(all.clients[0]).toMatchObject({ c: 'Ana Pérez', n: 2, f: 1500000 });
  });

  it('lugares agrupados sin mayúsculas/espacios; staff', () => {
    expect(all.lugares[0]).toEqual(['Quinta X', 2]);
    expect(all.staff[0]).toEqual(['Juan Gómez', 2]);
  });

  it('día de semana (AR) y anticipación (mediana, ≥ 2 eventos del tipo)', () => {
    expect(all.wd[6]).toBe(3); // sábados
    expect(all.lead).toEqual([{ k: 'Boda', d: 60 }]);
  });

  it('equipos: uso por modelo, rentabilidad estimada; borrados se ignoran', () => {
    expect(all.mostUsed[0]).toMatchObject({ k: 'Parlante X', units: 2, u: 3, inc: 30000, per: 15000 });
    expect(all.rent[0]).toMatchObject({ k: 'Consola Z', per: 50000 });
    expect(all.unitsUsed).toBe(3);
    expect(all.ter[0]).toEqual({ k: 'Humo', q: 2, ev: 1 });
    expect(out.parado).toEqual([['Luz Y', 1]]);
    expect(out.paradoTotal).toBe(1);
    expect(out.stockUnits).toBe(4);
  });

  it('ticket por tipo (≥ 2 eventos con monto) con invitados', () => {
    expect(all.ticket).toEqual([{ k: 'Boda', avg: 750000, inv: 150, pg: 5000, n: 2 }]);
  });

  it('período año actual y próximos; tipo alquileres', () => {
    expect(out.year).toBe(2026);
    expect(out.data['anio|todos'].total).toBe(3);
    expect(out.data['proximos|todos'].total).toBe(1);
    expect(out.data['todo|alquileres'].total).toBe(1);
    expect(out.data['todo|eventos'].total).toBe(3);
  });

  it('filtro sin eventos: todo en cero, sin NaN', () => {
    const empty = out.data['proximos|eventos'];
    expect(empty.total).toBe(0);
    expect(JSON.stringify(empty)).not.toMatch(/NaN|Infinity|null/);
  });

  it('colores: Alquiler naranja, Sin categoría gris, el resto con la paleta por cantidad', () => {
    expect(out.catColors).toEqual({ Boda: 'var(--blue)', Alquiler: 'var(--orange)', 'Sin categoría': 'var(--gray)' });
  });

  it('desde: mes del primer evento', () => {
    expect(out.since).toBe('2026-03');
  });
});

describe('colores de más de 6 tipos', () => {
  it('desde el 7º tipo, el gris del "Resto" (no se repite el color del 1º)', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ _id: 'c' + i, name: 'Tipo ' + i }));
    const evs = many.flatMap((c, i) =>
      Array.from({ length: 10 - i }, (_, j) => ({ _id: c._id + j, categoryId: c._id, type: c.name, date: '2026-03-07T23:00:00.000Z' }))
    );
    const out = buildStats({ now, events: evs, equipment: [], categories: many, bajas: [] });
    expect(out.catColors['Tipo 0']).toBe('var(--blue)');
    expect(out.catColors['Tipo 6']).toBe('#5c5f66');
  });
});

describe('alineado con la ventana de detalle (revisión)', () => {
  const base = { now, categories: cats, bajas: [] as { k: string; d: string }[] };
  it('modelos agrupados sin espacios de más (igual que el detalle)', () => {
    const equipment = [
      { _id: 'u1', name: 'Parlante  X', rentalPrice: 100 },
      { _id: 'u2', name: 'Parlante X', rentalPrice: 300 }
    ];
    const out = buildStats({
      ...base,
      equipment,
      events: [ev({ _id: 'a', date: '2026-03-07T23:00:00.000Z', equipment: [{ _id: 'u1' }, { _id: 'u2' }] })]
    });
    expect(out.data['todo|todos'].mostUsed).toEqual([{ k: 'Parlante X', units: 2, u: 2, inc: 400, per: 200 }]);
  });
  it('clave de cliente sin el teléfono', () => {
    const out = buildStats({
      ...base,
      equipment: [],
      events: [ev({ _id: 'a', date: '2026-03-07T23:00:00.000Z', phoneNumber: '351 555-1234', fullName: 'Ana' })]
    });
    expect(out.data['todo|todos'].clients[0].ck).not.toMatch(/1234/);
  });
  it('por invitado: solo con los eventos que tienen invitados', () => {
    const out = buildStats({
      ...base,
      equipment: [],
      events: [
        ev({ _id: 'a', categoryId: 'boda', date: '2026-03-07T23:00:00.000Z', guests: 100, payment: { totalToPay: 1000 } }),
        ev({ _id: 'b', categoryId: 'boda', date: '2026-03-14T23:00:00.000Z', payment: { totalToPay: 3000 } })
      ]
    });
    expect(out.data['todo|todos'].ticket[0]).toMatchObject({ k: 'Boda', avg: 2000, inv: 100, pg: 10 });
  });
  it('tercerizado con cantidad 0 no cuenta', () => {
    const out = buildStats({
      ...base,
      equipment: [],
      events: [ev({ _id: 'a', date: '2026-03-07T23:00:00.000Z', extraEquipment: [{ name: 'Humo', quantity: 0 }] })]
    });
    expect(out.data['todo|todos'].ter).toEqual([]);
  });
});
