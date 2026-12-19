// "Saldar total" / "Deshacer" desde el navegador (ventana Falta cobrar y
// Presupuesto). Siempre valida res.ok y devuelve el mensaje real del servidor.
export const SETTLE_LABEL = 'Saldar total';

export interface SettleResult {
  payment: any;
  paymentRev: number;
  paymentId?: string;
}

type Outcome = { ok: true; data: SettleResult } | { ok: false; error: string; conflict: boolean; code?: string };

async function post(body: Record<string, unknown>): Promise<Outcome> {
  try {
    const res = await fetch('/api/eventPayments', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.error || 'No se pudo registrar el pago', conflict: res.status === 409, code: data?.code };
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Sin conexión: no se registró el pago', conflict: false };
  }
}

export const settleEvent = (p: { eventId: string; expected: number; date: string; paymentRev: number }) =>
  post({ action: 'settle', ...p });

export const undoSettle = (p: { eventId: string; paymentId: string; paymentRev: number }) =>
  post({ action: 'undo', ...p });

// Hoy en Argentina, 'YYYY-MM-DD' (valor inicial de la fecha del pago)
export const todayAr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
