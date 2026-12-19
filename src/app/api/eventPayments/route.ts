// src/app/api/eventPayments/route.ts
// "Saldar total" y "Deshacer" (SOLO ADMIN). El saldo lo calcula el servidor con lo
// guardado; la escritura es atómica por la versión de los pagos (paymentRev): si
// algo cambió mientras tanto (otra pestaña, otro admin) → 409 y no se toca nada.
// Lógica pura en utils/eventPayment.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAdminAuth } from '@/lib/withAuth';
import { isFutureArDay, planSettle, planUndo, revFilter, revOf, settleDateIso } from '@/utils/eventPayment';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const changed = (remaining?: number) =>
  NextResponse.json(
    {
      error: 'Los pagos de este evento cambiaron mientras tanto. Revisalo y volvé a intentar.',
      code: 'payment_conflict',
      ...(remaining !== undefined ? { remaining } : {})
    },
    { status: 409 }
  );

export const POST = withAdminAuth(async (context, req: Request) => {
  try {
    const body = await req.json().catch(() => ({}));
    const { action, eventId, paymentRev } = body ?? {};
    if (action !== 'settle' && action !== 'undo') return bad('Acción inválida');
    if (typeof eventId !== 'string' || !ObjectId.isValid(eventId)) return bad('Evento inválido');
    if (typeof paymentRev !== 'number') return bad('Falta la versión de los pagos');

    const db = (await clientPromise).db(DB_NAME);
    const events = db.collection('events');
    const ev = await events.findOne({ _id: new ObjectId(eventId) }, { projection: { payment: 1, paymentRev: 1 } });
    if (!ev) return bad('No se encontró el evento', 404);
    const current = revOf(ev);
    if (paymentRev !== current) return changed();
    const payment = ev.payment && typeof ev.payment === 'object' ? ev.payment : {};

    let next: any;
    let paymentId: string | undefined;
    if (action === 'settle') {
      const date = settleDateIso(body.date);
      if (!date) return bad('Fecha del pago inválida');
      if (isFutureArDay(body.date)) return bad('La fecha del pago no puede ser futura');
      if (typeof body.expected !== 'number') return bad('Falta el monto');
      paymentId = new ObjectId().toHexString();
      const plan = planSettle(payment, { expected: body.expected, date, id: paymentId });
      if (!plan.ok) {
        return plan.reason === 'nothing'
          ? NextResponse.json({ error: 'Este evento ya no tiene saldo pendiente', code: 'nothing_pending' }, { status: 409 })
          : changed(plan.remaining);
      }
      next = plan.payment;
    } else {
      if (typeof body.paymentId !== 'string') return bad('Falta el pago');
      const plan = planUndo(payment, body.paymentId);
      if (!plan.ok) return bad('Ese pago ya no está en el evento (lo borraron o lo cambiaron).', 409);
      next = plan.payment;
    }

    const nextRev = current + 1;
    const res = await events.updateOne(
      { _id: new ObjectId(eventId), ...revFilter(current) },
      { $set: { payment: next, paymentRev: nextRev, updatedAt: new Date() } }
    );
    if (!res.matchedCount) return changed();
    console.log(`[eventPayments] ${action} evento ${eventId} por ${context.user?.sub || '?'}`);
    return NextResponse.json({ payment: next, paymentRev: nextRev, ...(paymentId ? { paymentId } : {}) });
  } catch (error) {
    console.error('[eventPayments POST]', error);
    return NextResponse.json({ error: 'No se pudo registrar el pago' }, { status: 500 });
  }
});
