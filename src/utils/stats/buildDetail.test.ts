import { describe, it, expect } from 'vitest';
import { buildDetail, type DetailInput } from './buildDetail';

const now = new Date('2026-12-15T15:00:00.000Z');
const base: DetailInput = {
  now,
  events: [],
  ledger: [],
  roles: [
    { _id: 'dj', name: 'DJ', rates: [{ amount: 50000, from: '2026-10-21' }] },
    { _id: 'son', name: 'Sonido', rates: [{ amount: 30000, from: '2026-10-21' }] }
  ],
  employees: [
    { _id: 'p1', fullName: 'Juan Gómez' },
    { _id: 'p2', fullName: 'Ana Ruiz' },
    { _id: 'p3', fullName: 'Leo Sacado' }
  ],
  equipment: [
    { _id: 'e1', name: 'Parlante X', rentalPrice: 10000, categoryId: 'sub' },
    { _id: 'e2', name: 'Parlante X', rentalPrice: 10000, categoryId: 'sub' },
    { _id: 'e3', name: 'Luz Y', rentalPrice: 0 }
  ],
  equipCats: [
    { _id: 'audio', name: 'Audio' },
    { _id: 'sub', name: 'Parlantes', parentId: 'audio' }
  ],
  categories: [{ _id: 'boda', name: 'Boda' }],
  bajas: []
};
const ev = (o: Record<string, any>) => ({
  _id: 'x',
  categoryId: 'boda',
  type: 'Boda',
  date: '2026-11-07T23:00:00.000Z',
  fullName: 'Cliente',
  payment: { totalToPay: '1000000' },
  ...o
});
const run = (events: any[], extra: Partial<DetailInput> = {}) => buildDetail({ ...base, ...extra, events });

describe('gasto de staff por persona (misma regla que Cobros)', () => {
  it('el monto cargado en Cobros gana sobre el de los roles', () => {
    const out = run([ev({ _id: 'a', staff: [{ employeeId: 'p1', employeeName: 'Juan', roleIds: ['dj'] }] })], {
      ledger: [{ employeeId: 'p1', eventId: 'a', amount: 80000 }]
    });
    expect(out.events[0].staff[0]).toMatchObject({ id: 'p1', cost: 80000 });
    expect(out.events[0].cost).toBe(80000);
  });
  it('sin renglón: el monto de sus roles a la fecha del evento', () => {
    const out = run([ev({ _id: 'a', staff: [{ employeeId: 'p1', roleIds: ['dj', 'son'] }] })]);
    expect(out.events[0].staff[0].cost).toBe(80000);
  });
  it('sin renglón ni roles con monto: null (no es $0)', () => {
    const out = run([ev({ _id: 'a', date: '2026-05-02T23:00:00.000Z', staff: [{ employeeId: 'p1', roleIds: ['dj'] }] })]);
    expect(out.events[0].staff[0].cost).toBeNull();
    expect(out.events[0].costState).toBe('sin_datos');
  });
});

describe('estado del gasto del evento', () => {
  it('todos con monto → completo; alguno sin → parcial', () => {
    const out = run([
      ev({ _id: 'a', staff: [{ employeeId: 'p1', roleIds: ['dj'] }] }),
      ev({ _id: 'b', staff: [{ employeeId: 'p1', roleIds: ['dj'] }, { employeeId: 'p2' }] })
    ]);
    expect(out.events.find((e) => e.id === 'a')!.costState).toBe('completo');
    const b = out.events.find((e) => e.id === 'b')!;
    expect(b.costState).toBe('parcial');
    expect(b.cost).toBe(50000);
  });
  it('sin staff cargado → sin_datos', () => {
    expect(run([ev({ _id: 'a' })]).events[0].costState).toBe('sin_datos');
  });
  it('sin presupuesto pero con gasto → sin_presupuesto', () => {
    const out = run([ev({ _id: 'a', payment: {}, staff: [{ employeeId: 'p1', roleIds: ['dj'] }] })]);
    expect(out.events[0]).toMatchObject({ inc: 0, costState: 'sin_presupuesto', cost: 50000 });
  });
});

describe('personas', () => {
  it('renglón de alguien que ya no figura en el evento: suma al gasto, marcado', () => {
    const out = run([ev({ _id: 'a', staff: [{ employeeId: 'p1', roleIds: ['dj'] }] })], {
      ledger: [{ employeeId: 'p3', eventId: 'a', amount: 20000 }]
    });
    const gone = out.events[0].staff.find((s) => s.id === 'p3')!;
    expect(gone).toMatchObject({ n: 'Leo Sacado', cost: 20000, gone: true });
    expect(out.events[0].cost).toBe(70000);
    expect(out.events[0].costState).toBe('completo');
  });
  it('staff viejo de texto libre: id por nombre, sin monto', () => {
    const out = run([ev({ _id: 'a', staff: [{ employeeName: '  Pepe  Viejo ' }] })]);
    expect(out.events[0].staff[0]).toEqual({ id: 'nombre:pepe viejo', n: 'Pepe Viejo', rol: '', cost: null });
  });
  it('rol visible: nombres del catálogo; si no, el texto guardado', () => {
    const out = run([
      ev({
        _id: 'a',
        staff: [
          { employeeId: 'p1', roleIds: ['dj', 'son'] },
          { employeeId: 'p2', rol: 'Mozo' }
        ]
      })
    ]);
    expect(out.events[0].staff.map((s) => s.rol)).toEqual(['DJ / Sonido', 'Mozo']);
  });
});

describe('eventos', () => {
  it('respeta el inicio de Estadísticas y excluye pruebas; día y futuro en hora AR', () => {
    const out = run([
      ev({ _id: 'viejo', date: '2026-01-10T15:00:00.000Z' }),
      ev({ _id: 'prueba', type: 'PRUEBA' }),
      ev({ _id: 'a', date: '2026-11-08T01:00:00.000Z' }),
      ev({ _id: 'f', date: '2027-01-10T15:00:00.000Z' })
    ]);
    expect(out.events.map((e) => e.id)).toEqual(['a', 'f']);
    expect(out.events[0]).toMatchObject({ d: '2026-11-07', fut: false });
    expect(out.events[1].fut).toBe(true);
  });
  it('datos del evento: tipo, cliente, lugar, cobrado, invitados, anticipación y tercerizados', () => {
    const out = run([
      ev({
        _id: 'a',
        fullName: ' Ana | Pérez ',
        phoneNumber: '351 555-1234',
        lugar: ' Quinta  X ',
        guests: '150 a 200',
        createdAt: '2026-10-08T23:00:00.000Z',
        payment: { totalToPay: '1.000.000', upfrontAmount: '400.000', subsequentPayments: [{ amount: '100000' }] },
        extraEquipment: [
          { name: 'Humo', quantity: 2 },
          { name: 'Luz', quantity: 1 }
        ]
      })
    ]);
    expect(out.events[0]).toMatchObject({
      t: 'Boda',
      c: 'Ana Pérez',
      lugar: 'Quinta X',
      inc: 1000000,
      paid: 500000,
      guests: 150,
      lead: 30,
      ter: 3,
      kind: 'evento'
    });
  });
});

describe('equipos y tercerizados', () => {
  it('modelos: unidades por evento realizado, categoría raíz; borrados y futuros no cuentan', () => {
    const out = run([
      ev({ _id: 'a', equipment: [{ _id: 'e1' }, { _id: 'e2' }, { _id: 'borrado' }] }),
      ev({ _id: 'b', date: '2026-11-21T23:00:00.000Z', equipment: [{ _id: 'e1' }, { _id: 'e3' }] }),
      ev({ _id: 'f', date: '2027-01-10T15:00:00.000Z', equipment: [{ _id: 'e1' }] })
    ]);
    const px = out.models.find((m) => m.k === 'Parlante X')!;
    expect(px).toEqual({
      k: 'Parlante X',
      units: 2,
      price: 10000,
      cat: 'Audio',
      ev: [
        [0, 2, 20000],
        [1, 1, 10000]
      ]
    });
    expect(out.models.find((m) => m.k === 'Luz Y')).toMatchObject({ cat: 'Sin categoría', ev: [[1, 1, 0]] });
    expect(out.equipCats).toEqual(['Audio', 'Sin categoría']);
  });
  it('tercerizados agrupados sin mayúsculas, con unidades por evento', () => {
    const out = run([
      ev({ _id: 'a', extraEquipment: [{ name: 'Humo', quantity: 2 }] }),
      ev({ _id: 'b', extraEquipment: [{ name: 'humo ' }] })
    ]);
    expect(out.terItems).toEqual([
      {
        k: 'Humo',
        q: 3,
        ev: [
          [0, 2],
          [1, 1]
        ]
      }
    ]);
  });
  it('stock que nunca salió: lista completa (sin recorte)', () => {
    const equipment = Array.from({ length: 14 }, (_, i) => ({ _id: 'q' + i, name: 'Modelo ' + i }));
    const out = run([], { equipment });
    expect(out.parado).toHaveLength(14);
  });
});

describe('hallazgos de la revisión', () => {
  it('equipos: ingreso por uso = precio real de cada unidad (como el informe), agrupado sin espacios de más', () => {
    const equipment = [
      { _id: 'u1', name: 'Parlante  X', rentalPrice: 100 },
      { _id: 'u2', name: 'Parlante X', rentalPrice: 300 }
    ];
    const out = run([ev({ _id: 'a', equipment: [{ _id: 'u1' }, { _id: 'u2' }] })], { equipment });
    expect(out.models).toHaveLength(1);
    expect(out.models[0]).toMatchObject({ k: 'Parlante X', units: 2, ev: [[0, 2, 400]] });
  });
  it('staff: antes del inicio de cobros (1/10/2026) los roles no cuentan sin renglón (como Cobros)', () => {
    const roles = [{ _id: 'dj', name: 'DJ', rates: [{ amount: 50000, from: '2026-01-01' }] }];
    const out = run([ev({ _id: 'a', date: '2026-09-12T23:00:00.000Z', staff: [{ employeeId: 'p1', roleIds: ['dj'] }] })], { roles });
    expect(out.events[0].staff[0].cost).toBeNull();
  });
  it('fecha guardada como día suelto (YYYY-MM-DD): no se corre un día', () => {
    const out = run([ev({ _id: 'a', date: '2026-11-07' })]);
    expect(out.events[0].d).toBe('2026-11-07');
  });
  it('la clave de cliente no lleva el teléfono (va a la URL) y es la misma para el mismo cliente', () => {
    const out = run([
      ev({ _id: 'a', phoneNumber: '351 555-1234' }),
      ev({ _id: 'b', phoneNumber: '+54 9 351 5551234', date: '2026-11-08T23:00:00.000Z' })
    ]);
    expect(out.events[0].ck).not.toMatch(/5551234|1234/);
    expect(out.events[0].ck).toBe(out.events[1].ck);
  });
  it('tercerizado con cantidad 0 no suma unidades', () => {
    const out = run([
      ev({
        _id: 'a',
        extraEquipment: [
          { name: 'Humo', quantity: 0 },
          { name: 'Luz', quantity: 2 }
        ]
      })
    ]);
    expect(out.events[0].ter).toBe(2);
    expect(out.terItems.map((t) => t.k)).toEqual(['Luz']);
  });
});
