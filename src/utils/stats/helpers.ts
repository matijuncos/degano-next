// Helpers de Estadísticas (lógica pura). Fechas en hora argentina (UTC-3 fijo).

// Montos ("1.250.000", "$ 350.000,50"): misma función que la cuenta de pagos
import { parseMoney, paymentPaid, paymentTotal } from '../eventPayment';
export { parseMoney };

const AR_OFFSET_MS = 3 * 3600e3;

// Fecha corrida a hora argentina: leer con getUTC*
export const arDate = (d: string | Date): Date => new Date(new Date(d).getTime() - AR_OFFSET_MS);

export const arMonthKey = (d: string | Date): string => arDate(d).toISOString().slice(0, 7);

// Un mismo cliente: por el teléfono (últimos 8 de los 10 dígitos; así un evento
// viejo sin clientId y uno nuevo del mismo cliente coinciden); si no hay, por el
// cliente elegido de la lista; si no, por el nombre; sin nada, el evento solo.
export function clientKey(ev: { _id?: string; phoneNumber?: string; fullName?: string; clientId?: string }): string {
  const digits = String(ev.phoneNumber ?? '')
    .replace(/\D/g, '')
    .slice(-10);
  if (digits.length >= 8) return `tel:${digits.slice(-8)}`;
  if (ev.clientId) return `id:${ev.clientId}`;
  const name = String(ev.fullName ?? '')
    .trim()
    .toLowerCase();
  return name ? `nombre:${name}` : `ev:${ev._id ?? ''}`;
}

// Clave de cliente que puede salir al navegador (y a la URL): sin el teléfono.
// Mismo cliente → misma clave (FNV-1a de la clave interna).
export function publicClientKey(ev: Parameters<typeof clientKey>[0]): string {
  const s = clientKey(ev);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return 'c' + h.toString(36);
}

// Unidades de un tercerizado: sin cantidad cargada = 1; 0 o negativo = no suma
export function terQuantity(q: unknown): number {
  if (q == null || q === '') return 1;
  const n = Number(q);
  if (!Number.isFinite(n)) return 1;
  return n > 0 ? n : 0;
}

// Invitados: es texto libre ("150 a 200"): el primer número; lo imposible no cuenta
const MAX_GUESTS = 5000;
export function parseGuests(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 && v <= MAX_GUESTS ? v : 0;
  const m = String(v ?? '').match(/\d[\d.]*/);
  if (!m) return 0;
  const n = Number(m[0].replace(/\./g, ''));
  return Number.isFinite(n) && n > 0 && n <= MAX_GUESTS ? n : 0;
}

// Presupuestado = total + anexos; cobrado = adelanto + pagos posteriores
// (la misma cuenta que Presupuesto y el servidor: utils/eventPayment)
export const eventTotal = (ev: any): number => paymentTotal(ev?.payment);
export const eventPaid = (ev: any): number => paymentPaid(ev?.payment);

// Mediana (para cantidad par toma el de arriba, como el prototipo)
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
