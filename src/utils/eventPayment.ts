// Pagos de un evento (lógica pura). UNA sola cuenta para Presupuesto,
// Estadísticas y el servidor: total = presupuesto + anexos; cobrado = adelanto +
// pagos posteriores; falta = la resta. "Pagado total" lo calcula el servidor.
// "Saldar total" agrega un pago por lo que falta; "Deshacer" saca solo ese pago.
// Montos: hay eventos con números guardados como texto ("1.250.000", "$ 350.000,50")
export function parseMoney(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v).replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

export const SETTLE_DESCRIPTION = 'Saldo total';
export const SETTLE_KIND = 'saldo';

export interface PaymentLike {
  totalToPay?: unknown;
  upfrontAmount?: unknown;
  annexes?: { amount?: unknown; [k: string]: any }[];
  subsequentPayments?: { id?: string; amount?: unknown; kind?: string; [k: string]: any }[];
  totalPayed?: boolean;
  [k: string]: any;
}

export function paymentTotal(p: PaymentLike | null | undefined): number {
  if (!p) return 0;
  const annexes = Array.isArray(p.annexes) ? p.annexes : [];
  return parseMoney(p.totalToPay) + annexes.reduce((s, a) => s + parseMoney(a?.amount), 0);
}

export function paymentPaid(p: PaymentLike | null | undefined): number {
  if (!p) return 0;
  const pays = Array.isArray(p.subsequentPayments) ? p.subsequentPayments : [];
  return parseMoney(p.upfrontAmount) + pays.reduce((s, x) => s + parseMoney(x?.amount), 0);
}

export const paymentRemaining = (p: PaymentLike | null | undefined): number => paymentTotal(p) - paymentPaid(p);

// "Pagado total": hay presupuesto y no falta nada. Nunca se toma lo que manda el navegador.
export function withDerivedPaid<T extends PaymentLike>(p: T): T {
  return { ...p, totalPayed: paymentTotal(p) > 0 && paymentRemaining(p) <= 0 };
}

// Versión de los pagos (sin campo = 0): protege de copias viejas del evento
export const revOf = (ev: { paymentRev?: unknown; [k: string]: any } | null | undefined): number =>
  typeof ev?.paymentRev === 'number' && Number.isInteger(ev.paymentRev) ? ev.paymentRev : 0;

export type SettlePlan<T> =
  | { ok: true; payment: T }
  | { ok: false; reason: 'changed' | 'nothing'; remaining: number };

export function planSettle<T extends PaymentLike>(
  p: T,
  { expected, date, id }: { expected: number; date: string; id: string }
): SettlePlan<T> {
  const remaining = paymentRemaining(p);
  if (remaining <= 0) return { ok: false, reason: 'nothing', remaining: Math.max(0, remaining) };
  if (remaining !== expected) return { ok: false, reason: 'changed', remaining };
  const pays = Array.isArray(p.subsequentPayments) ? p.subsequentPayments : [];
  const payment = {
    ...p,
    // Entero hacia arriba: los montos se guardan sin centavos (parseMoney toma el
    // punto como separador de miles) y así el evento queda saldado
    subsequentPayments: [...pays, { id, amount: String(Math.ceil(remaining)), date, description: SETTLE_DESCRIPTION, kind: SETTLE_KIND }]
  };
  return { ok: true, payment: withDerivedPaid(payment) };
}

export type UndoPlan<T> = { ok: true; payment: T } | { ok: false; reason: 'not_found' };

// Solo un pago hecho con "Saldar total" (kind: 'saldo'): nunca un pago común
export function planUndo<T extends PaymentLike>(p: T, paymentId: string): UndoPlan<T> {
  const pays = Array.isArray(p.subsequentPayments) ? p.subsequentPayments : [];
  if (!pays.some((x) => x?.id === paymentId && x?.kind === SETTLE_KIND)) return { ok: false, reason: 'not_found' };
  return { ok: true, payment: withDerivedPaid({ ...p, subsequentPayments: pays.filter((x) => x?.id !== paymentId) }) };
}

export type PaymentWritePlan<T> =
  | { action: 'none' }
  | { action: 'ignore' }
  | { action: 'conflict' }
  | { action: 'write'; payment: T; expectedRev: number; nextRev: number };

// updateEvent: los pagos se guardan SOLO si vienen con su versión (Presupuesto).
// Sin versión, o junto con otros campos, vienen de una copia del evento de otra
// sección (equipos, Spotify…) y se ignoran: una copia vieja nunca borra un pago.
// Versión vieja → conflicto.
export function planPaymentWrite<T extends PaymentLike>(
  body: { payment?: unknown; paymentRev?: unknown; [k: string]: any },
  oldEvent: { paymentRev?: unknown; [k: string]: any } | null | undefined
): PaymentWritePlan<T> {
  if (!('payment' in body)) return { action: 'none' };
  // Presupuesto manda SOLO los pagos: si vienen junto con otros datos del evento,
  // es una copia del evento entero (ej. tabla de Equipamiento) → no se tocan.
  if (Object.keys(body).some((k) => k !== 'payment' && k !== 'paymentRev')) return { action: 'ignore' };
  const sentRev = body.paymentRev;
  if (!body.payment || typeof body.payment !== 'object' || typeof sentRev !== 'number') return { action: 'ignore' };
  const current = revOf(oldEvent);
  if (sentRev !== current) return { action: 'conflict' };
  return { action: 'write', payment: withDerivedPaid(body.payment as T), expectedRev: current, nextRev: current + 1 };
}

// Filtro de Mongo para "la versión guardada sigue siendo esta" (sin campo = 0)
export const revFilter = (rev: number) =>
  rev === 0 ? { $or: [{ paymentRev: { $exists: false } }, { paymentRev: 0 }] } : { paymentRev: rev };

// Fecha elegida (día argentino 'YYYY-MM-DD') → ISO a las 12:00 AR, como los demás pagos
export function settleDateIso(day: unknown): string | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T12:00:00.000-03:00`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) return null;
  return d.toISOString();
}

// ¿El día ('YYYY-MM-DD') es posterior a hoy en Argentina? (un pago no se registra a futuro)
export const isFutureArDay = (day: string, now: Date = new Date()): boolean =>
  day > new Date(now.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
