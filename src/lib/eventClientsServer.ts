// Consultas de servidor para los clientes y el lugar de un evento
// (la decisión está en utils/clientGuard y utils/venues, que son puras).
import { Db, ObjectId } from 'mongodb';
import { ClientInput, ClientLookup, StoredClient, isObfuscatedPhone } from '@/utils/clientGuard';
import { venueNameFilter } from '@/utils/venues';

// UNA consulta con todos los clientes que el evento puede referenciar:
// por _id y por nombre + teléfono (nunca por un teléfono ofuscado)
export async function loadClientLookup(db: Db, inputs: ClientInput[]): Promise<ClientLookup> {
  const ids = inputs
    .map((c) => (c?._id ? String(c._id) : ''))
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));
  const pairs = inputs
    .filter((c) => c?.fullName && !isObfuscatedPhone(c.phoneNumber))
    .map((c) =>
      c.phoneNumber
        ? { fullName: c.fullName, phoneNumber: c.phoneNumber }
        : { fullName: c.fullName, phoneNumber: { $in: ['', null] } }
    );
  const or: Record<string, unknown>[] = [];
  if (ids.length) or.push({ _id: { $in: ids } });
  or.push(...pairs);
  const docs = or.length
    ? await db
        .collection('clients')
        .find({ $or: or }, { projection: { fullName: 1, phoneNumber: 1 } })
        .toArray()
    : [];
  const clients: StoredClient[] = docs.map((d: any) => ({
    _id: String(d._id),
    fullName: d.fullName,
    phoneNumber: d.phoneNumber
  }));
  return {
    byId: new Map(clients.map((c) => [c._id, c])),
    byNamePhone: (fullName, phone) =>
      clients.find((c) => c.fullName === fullName && (c.phoneNumber ?? '') === phone)
  };
}

// ¿El lugar tiene ficha en Lugares? (mismo criterio de nombre que el panel)
export async function venueIsLoaded(db: Db, name: unknown): Promise<boolean> {
  if (typeof name !== 'string' || !name.trim()) return false;
  const found = await db
    .collection('salons')
    .findOne({ name: venueNameFilter(name) }, { projection: { _id: 1 } });
  return !!found;
}

// Datos de un cliente nuevo para `clients` (id generado antes para poder
// guardarlo en el evento). Idempotente: un reintento no lo duplica.
export async function insertClient(db: Db, id: string, client: ClientInput) {
  const { _id: _skip, ...data } = client as any;
  const now = new Date();
  const doc: Record<string, unknown> = {
    fullName: data.fullName,
    phoneNumber: data.phoneNumber ?? '',
    age: data.age || '',
    address: data.address || '',
    createdAt: now,
    updatedAt: now
  };
  if (data.rol) doc.rol = data.rol;
  if (data.email) doc.email = data.email;
  await db
    .collection('clients')
    .updateOne({ _id: new ObjectId(id) }, { $setOnInsert: doc }, { upsert: true });
}
