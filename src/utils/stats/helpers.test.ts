import { describe, it, expect } from 'vitest';
import { parseGuests, parseMoney, arDate, arMonthKey, clientKey, eventTotal, eventPaid, median } from './helpers';

describe('parseMoney', () => {
  it('números guardados como texto', () => {
    expect(parseMoney('1.250.000')).toBe(1250000);
    expect(parseMoney('$ 350.000,50')).toBe(350000.5);
    expect(parseMoney(1200)).toBe(1200);
    expect(parseMoney(null)).toBe(0);
    expect(parseMoney('')).toBe(0);
    expect(parseMoney('a convenir')).toBe(0);
    expect(parseMoney(NaN)).toBe(0);
  });
});

describe('fechas AR', () => {
  it('01/03 00:30 AR (03:30 UTC) cae en marzo; 28/02 23:30 AR en febrero', () => {
    expect(arMonthKey('2026-03-01T03:30:00.000Z')).toBe('2026-03');
    expect(arMonthKey(new Date('2026-03-01T02:30:00.000Z'))).toBe('2026-02');
    expect(arDate('2026-03-01T03:30:00.000Z').getUTCDate()).toBe(1);
  });
});

describe('clientKey', () => {
  it('mismo teléfono escrito distinto → misma clave', () => {
    expect(clientKey({ phoneNumber: '351 555-1234' })).toBe(clientKey({ phoneNumber: '+54 9 351 5551234' }));
  });
  it('evento viejo sin clientId y uno nuevo con clientId, mismo teléfono → mismo cliente', () => {
    expect(clientKey({ clientId: 'c1', phoneNumber: '351 555-1234' })).toBe(clientKey({ phoneNumber: '3515551234' }));
  });
  it('sin teléfono: clientId, después nombre, y si no hay nada, el evento', () => {
    expect(clientKey({ clientId: 'c1', phoneNumber: '****' })).toBe('id:c1');
    expect(clientKey({ _id: 'e1' })).toBe('ev:e1');
    expect(clientKey({ _id: 'e1', fullName: '  ' })).toBe('ev:e1');
    expect(clientKey({ fullName: '  Ana Pérez ' })).toBe('nombre:ana pérez');
    expect(clientKey({ phoneNumber: '123', fullName: 'Ana' })).toBe('nombre:ana');
  });
});

describe('montos del evento', () => {
  const ev = {
    payment: {
      totalToPay: '1.000.000',
      annexes: [{ amount: '200.000' }, { amount: null }],
      upfrontAmount: '300.000',
      subsequentPayments: [{ amount: 100000 }]
    }
  };
  it('presupuestado = total + anexos; cobrado = adelanto + pagos', () => {
    expect(eventTotal(ev)).toBe(1200000);
    expect(eventPaid(ev)).toBe(400000);
    expect(eventTotal({})).toBe(0);
    expect(eventPaid({ payment: null })).toBe(0);
  });
});

describe('median', () => {
  it('mediana (para pares, el de arriba como el prototipo)', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(3);
    expect(median([])).toBe(0);
  });
});

describe('parseGuests', () => {
  it('toma el primer número y descarta lo imposible', () => {
    expect(parseGuests('150 a 200')).toBe(150);
    expect(parseGuests('150/200')).toBe(150);
    expect(parseGuests('entre 150 y 200')).toBe(150);
    expect(parseGuests(200)).toBe(200);
    expect(parseGuests('1.200')).toBe(1200);
    expect(parseGuests('99999')).toBe(0);
    expect(parseGuests('muchos')).toBe(0);
    expect(parseGuests(null)).toBe(0);
  });
});
