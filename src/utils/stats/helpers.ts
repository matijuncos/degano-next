// Helpers de Estadísticas (lógica pura). Fechas en hora argentina (UTC-3 fijo).

// Montos: hay eventos con números guardados como texto ("1.250.000", "$ 350.000,50")
export function parseMoney(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v).replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

const AR_OFFSET_MS = 3 * 3600e3;

// Fecha corrida a hora argentina: leer con getUTC*
export const arDate = (d: string | Date): Date => new Date(new Date(d).getTime() - AR_OFFSET_MS);

export const arMonthKey = (d: string | Date): string => arDate(d).toISOString().slice(0, 7);

// Un mismo cliente: por el teléfono (últimos 8 de los 10 dígitos; así un evento
// viejo sin clientId y uno nuevo del mismo cliente coinciden); si no hay, por el
// cliente elegido de la lista; si no, por el nombre; sin nada, el evento solo.
export function clientKey(ev: { _id?: string; phoneNumber?: string; fullName?: string; clientId?: string }): string {
  const digits = String(ev.phoneNumber ?? '').replace(/\D/g, '').slice(-10);
  if (digits.length >= 8) return `tel:${digits.slice(-8)}`;
  if (ev.clientId) return `id:${ev.clientId}`;
  const name = String(ev.fullName ?? '').trim().toLowerCase();
  return name ? `nombre:${name}` : `ev:${ev._id ?? ''}`;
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
export function eventTotal(ev: any): number {
  const p = ev?.payment;
  if (!p) return 0;
  return parseMoney(p.totalToPay) + (Array.isArray(p.annexes) ? p.annexes : []).reduce((s: number, a: any) => s + parseMoney(a?.amount), 0);
}

export function eventPaid(ev: any): number {
  const p = ev?.payment;
  if (!p) return 0;
  return (
    parseMoney(p.upfrontAmount) +
    (Array.isArray(p.subsequentPayments) ? p.subsequentPayments : []).reduce((s: number, x: any) => s + parseMoney(x?.amount), 0)
  );
}

// Mediana (para cantidad par toma el de arriba, como el prototipo)
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
