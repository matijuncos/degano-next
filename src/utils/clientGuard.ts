// Clientes de un evento (principal y extras): decide si cada uno es un cliente
// ya cargado, qué teléfono vale y si hay que insertarlo/actualizarlo en `clients`.
// Reglas:
// - Solo quien tiene `canCreateClients` (admin) carga clientes nuevos: el resto
//   elige de la lista (si no, quedan clientes fantasma).
// - Un teléfono ofuscado ('****') nunca se guarda: quien no ve teléfonos recibe
//   '****' y ese valor no puede pisar el real (ni en el evento ni en `clients`).

export const isObfuscatedPhone = (v: unknown): boolean =>
  typeof v === 'string' && /^\*+$/.test(v.trim());

export interface ClientInput {
  _id?: string;
  fullName: string;
  phoneNumber?: string;
  email?: string;
  age?: string;
  address?: string;
  rol?: string;
}

export interface StoredClient {
  _id: string;
  fullName: string;
  phoneNumber?: string;
}

export interface ClientLookup {
  byId: Map<string, StoredClient>;
  byNamePhone: (fullName: string, phone: string) => StoredClient | undefined;
}

export interface ClientPerms {
  canCreate: boolean;
  canViewPhones: boolean;
}

export type ClientPlan =
  | {
      ok: true;
      client: ClientInput & { _id?: string };
      existing: StoredClient | null;
      insert: boolean;
      update: Record<string, unknown> | null;
    }
  | { ok: false; error: string };

export const clientNotLoadedError = (name: string) =>
  `El cliente "${name}" no está cargado. Solo un admin puede cargar clientes nuevos.`;

export function planClient(
  input: ClientInput,
  lookup: ClientLookup,
  perms: ClientPerms,
  opts: { updateExisting: boolean }
): ClientPlan {
  const sentPhone = input.phoneNumber ?? '';
  const hidden = isObfuscatedPhone(sentPhone);
  const id = input._id ? String(input._id) : '';
  const existing =
    (id && lookup.byId.get(id)) ||
    // Por nombre + teléfono (también sin teléfono: así un reintento no duplica un
    // extra cargado sin teléfono). Nunca con un teléfono ofuscado.
    (!hidden ? lookup.byNamePhone(input.fullName, sentPhone) : undefined) ||
    null;

  if (existing) {
    const keepRealPhone = hidden || !perms.canViewPhones;
    const phoneNumber = keepRealPhone ? existing.phoneNumber ?? '' : sentPhone;
    // Quien no puede cargar clientes tampoco modifica sus fichas (renombrar un
    // cliente elegido sería crear otro pisando al existente)
    const fullName = perms.canCreate ? input.fullName : existing.fullName;
    let update: Record<string, unknown> | null = null;
    if (opts.updateExisting && perms.canCreate) {
      update = {
        fullName: input.fullName,
        age: input.age || '',
        address: input.address || '',
        rol: input.rol,
        updatedAt: new Date()
      };
      if (input.email) update.email = input.email;
      if (!keepRealPhone) update.phoneNumber = sentPhone;
    }
    return {
      ok: true,
      client: { ...input, _id: existing._id, fullName, phoneNumber },
      existing,
      insert: false,
      update
    };
  }

  if (!perms.canCreate) return { ok: false, error: clientNotLoadedError(input.fullName) };

  const { _id: _ignored, ...rest } = input;
  return {
    ok: true,
    client: { ...rest, phoneNumber: hidden ? '' : sentPhone },
    existing: null,
    insert: true,
    update: null
  };
}

// ¿Este cliente extra se está AGREGANDO al evento? (los que ya estaban no se
// controlan). Los eventos viejos guardaban los extras sin `_id`: esos se
// reconocen por nombre entre los extras sin `_id` del evento guardado.
export function isNewExtraClient(
  sent: Partial<ClientInput>,
  oldExtras: Partial<ClientInput>[]
): boolean {
  if (!sent?.fullName) return false;
  const id = sent._id ? String(sent._id) : '';
  if (id && oldExtras.some((o) => o?._id && String(o._id) === id)) return false;
  return !oldExtras.some((o) => !o?._id && o?.fullName === sent.fullName);
}

// Id del cliente en el evento: el del existente; si es nuevo, el que el evento ya
// tiene guardado (reintento de postEvent: así el evento y `clients` coinciden), o
// uno nuevo.
export function clientIdFor(plan: ClientPlan, reuseId: string | undefined, newId: () => string): string {
  if (plan.ok && !plan.insert && plan.client._id) return String(plan.client._id);
  return reuseId || newId();
}
