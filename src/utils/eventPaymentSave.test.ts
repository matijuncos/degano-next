import { describe, it, expect, vi } from 'vitest';
import { savePaymentWithRetry } from './eventPaymentSave';

const conflict = { status: 409, data: { code: 'payment_conflict', error: 'Los pagos cambiaron' } };
const ok = (event: any) => ({ status: 201, data: { event } });
const addPay = (p: any) => ({ ...p, subsequentPayments: [...(p.subsequentPayments || []), { id: 'mio', amount: '100' }] });

describe('guardar pagos con reintento (Presupuesto)', () => {
  it('primer intento ok: manda solo _id + pagos + versión', async () => {
    const put = vi.fn(async (body: any) => ok({ _id: 'e', payment: body.payment, paymentRev: 1 }));
    const r = await savePaymentWithRetry({ base: { _id: 'e', payment: {}, paymentRev: 0 }, op: addPay, put, fetchFresh: vi.fn() });
    expect(r.ok).toBe(true);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toEqual({ _id: 'e', payment: { subsequentPayments: [{ id: 'mio', amount: '100' }] }, paymentRev: 0 });
  });

  it('conflicto (ej. lo saldaron desde Estadísticas): trae lo último y vuelve a aplicar EL MISMO cambio encima', async () => {
    const fresh = { _id: 'e', paymentRev: 3, payment: { subsequentPayments: [{ id: 'saldo', amount: '500', kind: 'saldo' }] } };
    const put = vi.fn().mockResolvedValueOnce(conflict).mockImplementationOnce(async (body: any) => ok({ ...fresh, payment: body.payment, paymentRev: 4 }));
    const onFresh = vi.fn();
    const r = await savePaymentWithRetry({ base: { _id: 'e', payment: {}, paymentRev: 1 }, op: addPay, put, fetchFresh: async () => fresh, onFresh });
    expect(r.ok).toBe(true);
    expect(onFresh).toHaveBeenCalledWith(fresh);
    // no se pierde el saldo de la otra pestaña ni el pago tipeado
    expect(put.mock.calls[1][0]).toEqual({
      _id: 'e',
      paymentRev: 3,
      payment: { subsequentPayments: [{ id: 'saldo', amount: '500', kind: 'saldo' }, { id: 'mio', amount: '100' }] }
    });
  });

  it('si el conflicto trae el evento, no lo vuelve a pedir', async () => {
    const fresh = { _id: 'e', paymentRev: 2, payment: {} };
    const put = vi.fn().mockResolvedValueOnce({ status: 409, data: { code: 'payment_conflict', event: fresh } }).mockResolvedValueOnce(ok(fresh));
    const fetchFresh = vi.fn();
    await savePaymentWithRetry({ base: { _id: 'e', payment: {}, paymentRev: 1 }, op: addPay, put, fetchFresh });
    expect(fetchFresh).not.toHaveBeenCalled();
    expect(put.mock.calls[1][0].paymentRev).toBe(2);
  });

  it('dos conflictos seguidos: se rinde con el mensaje del servidor (sin loop)', async () => {
    const put = vi.fn().mockResolvedValue(conflict);
    const r = await savePaymentWithRetry({ base: { _id: 'e', payment: {}, paymentRev: 0 }, op: addPay, put, fetchFresh: async () => ({ _id: 'e', payment: {}, paymentRev: 5 }) });
    expect(r).toEqual({ ok: false, error: 'Los pagos cambiaron' });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('otro error: devuelve el mensaje real, sin reintentar', async () => {
    const put = vi.fn().mockResolvedValue({ status: 500, data: { error: 'Internal Server Error' } });
    const r = await savePaymentWithRetry({ base: { _id: 'e', payment: {} }, op: addPay, put, fetchFresh: vi.fn() });
    expect(r).toEqual({ ok: false, error: 'Internal Server Error' });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('conflicto y no se pudo traer lo último: error, no manda a ciegas', async () => {
    const put = vi.fn().mockResolvedValue(conflict);
    const r = await savePaymentWithRetry({ base: { _id: 'e', payment: {} }, op: addPay, put, fetchFresh: async () => null });
    expect(r.ok).toBe(false);
    expect(put).toHaveBeenCalledTimes(1);
  });
});

import { mergeAnnexEdit } from './eventPaymentSave';

describe('anexos: el reintento aplica SOLO lo que cambió el usuario', () => {
  const a = { id: 'a', description: 'A', amount: '100' };
  const b = { id: 'b', description: 'B', amount: '200' };
  const otro = { id: 'x', description: 'De otra pestaña', amount: '50' };
  it('sin cambios ajenos: queda exactamente lo del usuario', () => {
    const mine = [a, { ...b, amount: '250' }, { id: 'n', description: 'Nuevo', amount: '10' }];
    expect(mergeAnnexEdit([a, b], mine, [a, b])).toEqual(mine);
  });
  it('un anexo agregado en otra pestaña NO se pierde', () => {
    const mine = [a, b, { id: 'n', description: 'Nuevo', amount: '10' }];
    expect(mergeAnnexEdit([a, b], mine, [a, b, otro])).toEqual([a, b, otro, { id: 'n', description: 'Nuevo', amount: '10' }]);
  });
  it('borrar y editar se aplican sobre lo nuevo', () => {
    const mine = [{ ...a, amount: '999' }];
    expect(mergeAnnexEdit([a, b], mine, [a, b, otro])).toEqual([{ ...a, amount: '999' }, otro]);
  });
  it('un anexo que el usuario no tocó y otro editó: gana lo del otro', () => {
    const bOtro = { ...b, amount: '777' };
    expect(mergeAnnexEdit([a, b], [a, b], [a, bOtro])).toEqual([a, bOtro]);
  });
});
