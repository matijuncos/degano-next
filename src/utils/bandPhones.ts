// Bandas de un evento (/api/updateBands). Lógica pura, testeada.
import { ObjectId } from 'mongodb';

const isObfuscated = (v: unknown) => typeof v === 'string' && /^\*+$/.test(v.trim());

/**
 * '****' es solo para mostrar: si llega un teléfono ofuscado se restaura el real
 * guardado (misma banda y mismo contacto, por _id). Sin dato real → vacío.
 */
export function restoreBandPhones<T extends { _id?: any; contacts?: any[] }>(next: T[], saved: any[] | null | undefined): T[] {
  const savedBands = Array.isArray(saved) ? saved : [];
  return next.map((band) => {
    if (!Array.isArray(band.contacts)) return band;
    const savedBand = savedBands.find((b) => String(b?._id) === String(band._id));
    return {
      ...band,
      contacts: band.contacts.map((c) => {
        if (!isObfuscated(c?.phone)) return c;
        const real = (savedBand?.contacts || []).find((s: any) => String(s?._id) === String(c._id))?.phone;
        return { ...c, phone: isObfuscated(real) || typeof real !== 'string' ? '' : real };
      })
    };
  });
}

/** Todas las bandas con un _id válido (si no, new ObjectId inventaba uno o daba 500). */
export function validBandIds(bands: unknown): bands is Array<{ _id: string }> {
  return Array.isArray(bands) && bands.every((b: any) => typeof b?._id === 'string' && ObjectId.isValid(b._id) && b._id.length === 24);
}
