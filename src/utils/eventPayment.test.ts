import { describe, it, expect } from 'vitest';
import {
  paymentTotal,
  paymentPaid,
  paymentRemaining,
  withDerivedPaid,
  planSettle,
  planUndo,
  revOf,
  planPaymentWrite,
  settleDateIso,
  isFutureArDay,
  SETTLE_DESCRIPTION,
  type PaymentLike
} from './eventPayment';

const base = {
  totalToPay: '1000000',
  annexes: [{ id: 'a', description: 'Extra', amount: '200000' }],
  upfrontAmount: '300000',
  subsequentPayments: [{ id: 'p1', amount: '100000', date: '2026-10-01', description: 'Pago' }],
  totalPayed: false
};

describe('cuenta de pagos (la misma que muestra Presupuesto)', () => {
  it('total = presupuesto + anexos; cobrado = adelanto + pagos; falta = la resta', () => {
    expect(paymentTotal(base)).toBe(1200000);
    expect(paymentPaid(base)).toBe(400000);
    expect(paymentRemaining(base)).toBe(800000);
  });
  it('sin pagos cargados o con payment vacío no rompe', () => {
    expect(paymentRemaining(null)).toBe(0);
    expect(paymentRemaining({ totalToPay: '' })).toBe(0);
    expect(paymentRemaining({ totalToPay: '500', upfrontAmount: '' })).toBe(500);
  });
});

describe('pagado total: lo calcula el servidor', () => {
  it('queda pagado si falta 0 o menos y hay total', () => {
    expect(withDerivedPaid({ ...base, upfrontAmount: '1100000' }).totalPayed).toBe(true);
    expect(withDerivedPaid({ ...base, upfrontAmount: '5000000' }).totalPayed).toBe(true);
  });
  it('con saldo pendiente o sin presupuesto queda sin pagar (aunque viniera tildado)', () => {
    expect(withDerivedPaid({ ...base, totalPayed: true }).totalPayed).toBe(false);
    expect(withDerivedPaid({ totalToPay: '', totalPayed: true }).totalPayed).toBe(false);
  });
  it('agregar un anexo a un evento pagado lo vuelve a pendiente', () => {
    const paid = withDerivedPaid({ ...base, upfrontAmount: '1100000' });
    const withAnnex = withDerivedPaid({ ...paid, annexes: [...paid.annexes!, { id: 'b', description: 'Más', amount: '50000' }] });
    expect(withAnnex.totalPayed).toBe(false);
  });
});

describe('versión de los pagos', () => {
  it('sin campo = 0', () => {
    expect(revOf({})).toBe(0);
    expect(revOf({ paymentRev: 3 })).toBe(3);
    expect(revOf({ paymentRev: 'x' })).toBe(0);
  });
});

describe('Saldar total', () => {
  const at = '2026-12-18T15:00:00.000Z';
  it('agrega un pago por lo que falta y queda pagado', () => {
    const r = planSettle(base, { expected: 800000, date: at, id: 'nuevo' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const last = r.payment.subsequentPayments!.at(-1);
    expect(last).toEqual({ id: 'nuevo', amount: '800000', date: at, description: SETTLE_DESCRIPTION, kind: 'saldo' });
    expect(r.payment.subsequentPayments).toHaveLength(2);
    expect(paymentRemaining(r.payment)).toBe(0);
    expect(r.payment.totalPayed).toBe(true);
    // no toca el resto
    expect(r.payment.annexes).toEqual(base.annexes);
    expect(r.payment.upfrontAmount).toBe('300000');
  });
  it('si el saldo cambió desde que se mostró, no escribe', () => {
    const r = planSettle(base, { expected: 900000, date: at, id: 'x' });
    expect(r).toEqual({ ok: false, reason: 'changed', remaining: 800000 });
  });
  it('si no falta nada, no escribe', () => {
    const r = planSettle({ ...base, upfrontAmount: '1100000' }, { expected: 0, date: at, id: 'x' });
    expect(r).toEqual({ ok: false, reason: 'nothing', remaining: 0 });
  });
  it('acepta un evento sin pagos previos (sin subsequentPayments)', () => {
    const r = planSettle({ totalToPay: '500000' } as PaymentLike, { expected: 500000, date: at, id: 'x' });
    expect(r.ok && r.payment.subsequentPayments).toHaveLength(1);
  });
});

describe('Deshacer el saldo', () => {
  const at = '2026-12-18T15:00:00.000Z';
  it('saca solo ese pago y vuelve a pendiente', () => {
    const s = planSettle(base, { expected: 800000, date: at, id: 'nuevo' });
    if (!s.ok) throw new Error('settle');
    const u = planUndo(s.payment, 'nuevo');
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    expect(u.payment.subsequentPayments).toEqual(base.subsequentPayments);
    expect(u.payment.totalPayed).toBe(false);
    expect(paymentRemaining(u.payment)).toBe(800000);
  });
  it('nunca borra un pago común', () => {
    expect(planUndo(base, 'p1')).toEqual({ ok: false, reason: 'not_found' });
  });
  it('si el pago ya no está (lo borraron), avisa', () => {
    expect(planUndo(base, 'otro')).toEqual({ ok: false, reason: 'not_found' });
  });
});

describe('guardar pagos desde updateEvent (copias viejas)', () => {
  const old = { paymentRev: 2, payment: base };
  it('pagos SIN versión (vienen de otra sección: equipos, Spotify…) → se ignoran', () => {
    expect(planPaymentWrite({ payment: { ...base, subsequentPayments: [] } }, old)).toEqual({ action: 'ignore' });
  });
  it('versión vieja → conflicto, no se escribe', () => {
    expect(planPaymentWrite({ payment: base, paymentRev: 1 }, old)).toEqual({ action: 'conflict' });
  });
  it('versión al día → se escribe con "pagado total" calculado y la versión siguiente', () => {
    const r = planPaymentWrite({ payment: { ...base, upfrontAmount: '1100000', totalPayed: false }, paymentRev: 2 }, old);
    expect(r).toMatchObject({ action: 'write', expectedRev: 2, nextRev: 3 });
    expect(r.action === 'write' && r.payment.totalPayed).toBe(true);
  });
  it('evento viejo sin versión: la versión 0 vale', () => {
    expect(planPaymentWrite({ payment: base, paymentRev: 0 }, { payment: base })).toMatchObject({ action: 'write', expectedRev: 0, nextRev: 1 });
  });
  it('copia del evento CON versión vieja + equipos (tabla de Equipamiento) → se ignoran los pagos, sin conflicto', () => {
    expect(planPaymentWrite({ payment: base, paymentRev: 1, equipment: [], date: 'x' }, old)).toEqual({ action: 'ignore' });
    expect(planPaymentWrite({ payment: base, paymentRev: 2, equipment: [] }, old)).toEqual({ action: 'ignore' });
  });
  it('sin payment en el cuerpo → nada que hacer', () => {
    expect(planPaymentWrite({ staff: [] }, old)).toEqual({ action: 'none' });
  });
  it('payment que no es un objeto → se ignora', () => {
    expect(planPaymentWrite({ payment: null, paymentRev: 2 }, old)).toEqual({ action: 'ignore' });
  });
});

describe('saldo con centavos (montos viejos en texto)', () => {
  it('se guarda entero hacia arriba y se lee bien: queda pagado', () => {
    const p = { totalToPay: '$ 350.000,50' };
    const r = planSettle(p as PaymentLike, { expected: 350000.5, date: '2026-12-18T15:00:00.000Z', id: 'x' });
    expect(r.ok && r.payment.subsequentPayments![0].amount).toBe('350001');
    expect(r.ok && paymentPaid(r.payment)).toBe(350001);
    expect(r.ok && r.payment.totalPayed).toBe(true);
  });
});

describe('fecha del pago de saldo', () => {
  it('día argentino → mediodía AR (no se corre de día en ningún huso)', () => {
    expect(settleDateIso('2026-12-18')).toBe('2026-12-18T15:00:00.000Z');
  });
  it('rechaza lo que no es una fecha', () => {
    expect(settleDateIso('18/12/2026')).toBeNull();
    expect(settleDateIso('2026-02-30')).toBeNull();
    expect(settleDateIso(undefined)).toBeNull();
  });
});

describe('fecha futura', () => {
  const now = new Date('2026-12-18T02:00:00.000Z'); // 17/12 23:00 en Argentina
  it('compara contra el día argentino', () => {
    expect(isFutureArDay('2026-12-17', now)).toBe(false);
    expect(isFutureArDay('2026-12-18', now)).toBe(true);
    expect(isFutureArDay('2026-11-30', now)).toBe(false);
  });
});
