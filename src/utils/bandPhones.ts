// Bandas de un evento (/api/updateBands). Lógica pura, testeada.
import { ObjectId } from 'mongodb';
import { obfuscatePhone } from './roleUtils';
import type { UserRole } from '@/types/auth';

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
        // Sin id del contacto no se adivina (no tomar el teléfono de otro)
        const id = c?._id ? String(c._id) : '';
        const real = id ? (savedBand?.contacts || []).find((s: any) => s?._id && String(s._id) === id)?.phone : undefined;
        return { ...c, phone: isObfuscated(real) || typeof real !== 'string' ? '' : real };
      })
    };
  });
}

/** Todas las bandas con un _id válido (si no, new ObjectId inventaba uno o daba 500). */
export function validBandIds(bands: unknown): bands is Array<{ _id: string }> {
  return Array.isArray(bands) && bands.every((b: any) => typeof b?._id === 'string' && ObjectId.isValid(b._id) && b._id.length === 24);
}

/** Update de un contacto: un teléfono ofuscado no se guarda (se saca del $set y queda el real). */
export function withoutObfuscatedPhone<T extends Record<string, any>>(update: T): T {
  if (!isObfuscated(update.phone)) return update;
  const { phone: _p, ...rest } = update;
  return rest as T;
}

/** Contactos de shows para un rol: el viewer los recibe ofuscados (como en los eventos). */
export function contactsForRole<T extends Record<string, any>>(contacts: T[], role: UserRole | undefined): T[] {
  return (contacts || []).map((c) => (c?.phone ? { ...c, phone: obfuscatePhone(c.phone, role, 'show') } : c));
}

/** Bandas para un rol: teléfonos de sus contactos según canViewShowPhones. */
export function bandsForRole<T extends Record<string, any>>(bands: T[], role: UserRole | undefined): T[] {
  return (bands || []).map((b) => (Array.isArray(b?.contacts) ? { ...b, contacts: contactsForRole(b.contacts, role) } : b));
}

/** Respuesta del PUT de un contacto: lo guardado; si no estaba en la colección, lo enviado (como antes, sin 404). */
export function contactPutResponse(saved: Record<string, any> | null, _id: unknown, sent: Record<string, any>) {
  return saved ?? { _id, ...sent };
}
