// Guardar pagos desde Presupuesto: se manda SOLO `_id` + pagos + versión. Si los
// pagos cambiaron mientras tanto (otra pestaña, otro admin, "Saldar total" desde
// Estadísticas) se trae lo último guardado y se vuelve a aplicar EL MISMO cambio
// (agregar este pago, cambiar los anexos…) encima: no se pisa lo ajeno ni se
// pierde lo tipeado. Un solo reintento.
import { revOf } from './eventPayment';

type PutResult = { status: number; data: any };

export async function savePaymentWithRetry({
  base,
  op,
  put,
  fetchFresh,
  onFresh
}: {
  base: { _id: string; payment?: any; paymentRev?: unknown };
  op: (payment: any) => any;
  put: (body: { _id: string; payment: any; paymentRev: number }) => Promise<PutResult>;
  fetchFresh: () => Promise<any | null>;
  onFresh?: (event: any) => void;
}): Promise<{ ok: true; event: any } | { ok: false; error: string }> {
  let current: any = base;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { status, data } = await put({ _id: base._id, payment: op(current.payment || {}), paymentRev: revOf(current) });
    if (status === 409 && data?.code === 'payment_conflict') {
      if (attempt === 1) return { ok: false, error: data.error || 'Los pagos cambiaron mientras tanto' };
      const fresh = data.event ?? (await fetchFresh());
      if (!fresh) return { ok: false, error: data.error || 'Los pagos cambiaron mientras tanto' };
      onFresh?.(fresh);
      current = fresh;
      continue;
    }
    if (status < 200 || status >= 300) return { ok: false, error: data?.error || 'No se pudo guardar' };
    return { ok: true, event: data?.event };
  }
  return { ok: false, error: 'No se pudo guardar' };
}

type Annex = { id: string; [k: string]: any };
const sameAnnex = (x: Annex, y: Annex) => JSON.stringify(x) === JSON.stringify(y);

// Anexos: el usuario editó la lista que vio (`base`) y quedó `mine`. Se aplican SOLO
// sus cambios (agregar, borrar, editar) sobre lo último guardado (`fresh`): lo que
// otra pestaña agregó o editó y el usuario no tocó, queda.
export function mergeAnnexEdit<T extends Annex>(base: T[], mine: T[], fresh: T[]): T[] {
  const baseById = new Map(base.map((x) => [x.id, x]));
  const mineById = new Map(mine.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const f of fresh) {
    const wasBase = baseById.get(f.id);
    if (!wasBase) {
      out.push(f); // agregado en otro lado
      continue;
    }
    const m = mineById.get(f.id);
    if (!m) continue; // el usuario lo borró
    out.push(sameAnnex(m, wasBase) ? f : m); // editado por el usuario → lo suyo; si no, lo nuevo
  }
  const freshIds = new Set(fresh.map((x) => x.id));
  for (const m of mine) if (!baseById.has(m.id) && !freshIds.has(m.id)) out.push(m); // agregados por el usuario
  return out;
}
