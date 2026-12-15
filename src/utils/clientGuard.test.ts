import { describe, it, expect } from 'vitest';
import {
  isObfuscatedPhone,
  planClient,
  clientNotLoadedError,
  isNewExtraClient,
  clientIdFor,
  ClientLookup,
  StoredClient
} from './clientGuard';

const ana: StoredClient = { _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '3511234567' };

const lookupOf = (clients: StoredClient[]): ClientLookup => ({
  byId: new Map(clients.map((c) => [c._id, c])),
  byNamePhone: (name, phone) => clients.find((c) => c.fullName === name && c.phoneNumber === phone)
});

const manager = { canCreate: false, canViewPhones: false };
const admin = { canCreate: true, canViewPhones: true };

describe('isObfuscatedPhone', () => {
  it('detecta solo valores de asteriscos', () => {
    expect(isObfuscatedPhone('****')).toBe(true);
    expect(isObfuscatedPhone(' ** ')).toBe(true);
    expect(isObfuscatedPhone('')).toBe(false);
    expect(isObfuscatedPhone('351**')).toBe(false);
    expect(isObfuscatedPhone(undefined)).toBe(false);
  });
});

describe('planClient', () => {
  it('manager elige existente por _id con **** → teléfono real y sin tocar el teléfono en clients', () => {
    const plan = planClient(
      { _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '****', rol: 'Madre' },
      lookupOf([ana]),
      manager,
      { updateExisting: true }
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.client.phoneNumber).toBe('3511234567');
    expect(plan.client._id).toBe('a1');
    expect(plan.insert).toBe(false);
    // quien no puede cargar clientes tampoco modifica sus fichas
    expect(plan.update).toBeNull();
  });

  it('manager elige existente y le cambia el nombre → queda el nombre de la ficha', () => {
    const plan = planClient({ _id: 'a1', fullName: 'Pedro Gómez', phoneNumber: '****' }, lookupOf([ana]), manager, {
      updateExisting: true
    });
    expect(plan.ok && plan.client.fullName).toBe('Ana Pérez');
    expect(plan.ok && plan.update).toBeNull();
  });

  it('extra sin teléfono ya cargado se reconoce por nombre (no se duplica)', () => {
    const sinTel: StoredClient = { _id: 's1', fullName: 'Tío Carlos', phoneNumber: '' };
    const plan = planClient({ fullName: 'Tío Carlos', phoneNumber: '' }, lookupOf([sinTel]), admin, {
      updateExisting: false
    });
    expect(plan.ok && plan.insert).toBe(false);
    expect(plan.ok && plan.client._id).toBe('s1');
  });

  it('manager con cliente nuevo → error claro', () => {
    const plan = planClient({ fullName: 'Ana Pérez', phoneNumber: '351999' }, lookupOf([]), manager, {
      updateExisting: false
    });
    expect(plan).toEqual({
      ok: false,
      error: 'El cliente "Ana Pérez" no está cargado. Solo un admin puede cargar clientes nuevos.'
    });
    expect(clientNotLoadedError('Ana Pérez')).toBe(
      'El cliente "Ana Pérez" no está cargado. Solo un admin puede cargar clientes nuevos.'
    );
  });

  it('admin con cliente nuevo → se inserta', () => {
    const plan = planClient({ fullName: 'Juan Gómez', phoneNumber: '351999' }, lookupOf([ana]), admin, {
      updateExisting: false
    });
    expect(plan.ok && plan.insert).toBe(true);
    expect(plan.ok && plan.existing).toBeNull();
  });

  it('admin nuevo con **** → teléfono vacío', () => {
    const plan = planClient({ fullName: 'Juan Gómez', phoneNumber: '****' }, lookupOf([]), admin, {
      updateExisting: false
    });
    expect(plan.ok && plan.client.phoneNumber).toBe('');
  });

  it('reintento: sin _id pero nombre+teléfono coinciden → no duplica', () => {
    const plan = planClient({ fullName: 'Ana Pérez', phoneNumber: '3511234567' }, lookupOf([ana]), admin, {
      updateExisting: false
    });
    expect(plan.ok && plan.insert).toBe(false);
    expect(plan.ok && plan.client._id).toBe('a1');
  });

  it('**** sin _id no busca por nombre+teléfono', () => {
    const fake: StoredClient = { _id: 'x', fullName: 'Ana Pérez', phoneNumber: '****' };
    const asManager = planClient({ fullName: 'Ana Pérez', phoneNumber: '****' }, lookupOf([fake]), manager, {
      updateExisting: false
    });
    expect(asManager.ok).toBe(false);
    const asAdmin = planClient({ fullName: 'Ana Pérez', phoneNumber: '****' }, lookupOf([fake]), admin, {
      updateExisting: false
    });
    expect(asAdmin.ok && asAdmin.insert).toBe(true);
    expect(asAdmin.ok && asAdmin.client.phoneNumber).toBe('');
  });

  it('admin edita existente con teléfono nuevo → se actualiza el teléfono', () => {
    const plan = planClient({ _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '3517777777' }, lookupOf([ana]), admin, {
      updateExisting: true
    });
    expect(plan.ok && plan.client.phoneNumber).toBe('3517777777');
    expect(plan.ok && plan.update?.phoneNumber).toBe('3517777777');
  });

  it('sin updateExisting no hay update', () => {
    const plan = planClient({ _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '3511234567' }, lookupOf([ana]), admin, {
      updateExisting: false
    });
    expect(plan.ok && plan.update).toBeNull();
  });
});

describe('isNewExtraClient', () => {
  const old = [
    { _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '351' },
    { _id: '', fullName: 'Tío Carlos', phoneNumber: '352' }
  ];
  it('un extra que ya estaba (por _id) no es nuevo', () => {
    expect(isNewExtraClient({ _id: 'a1', fullName: 'Ana Pérez', phoneNumber: '****' }, old)).toBe(false);
  });
  it('un extra viejo sin _id (eventos anteriores) se reconoce por nombre', () => {
    expect(isNewExtraClient({ _id: '', fullName: 'Tío Carlos', phoneNumber: '****' }, old)).toBe(false);
  });
  it('uno que no estaba es nuevo', () => {
    expect(isNewExtraClient({ _id: 'b2', fullName: 'Beto', phoneNumber: '353' }, old)).toBe(true);
    expect(isNewExtraClient({ fullName: 'Beto', phoneNumber: '353' }, old)).toBe(true);
  });
  it('sin nombre no se controla', () => {
    expect(isNewExtraClient({ fullName: '' }, old)).toBe(false);
  });
});

describe('clientIdFor', () => {
  const existingPlan = planClient({ _id: 'a1', fullName: 'Ana Pérez' }, lookupOf([ana]), admin, { updateExisting: false });
  const insertPlan = planClient({ fullName: 'Nuevo', phoneNumber: '351' }, lookupOf([]), admin, { updateExisting: false });
  it('existente → su id', () => {
    expect(clientIdFor(existingPlan, 'r9', () => 'n1')).toBe('a1');
  });
  it('nuevo en un reintento → reusa el id que ya tiene el evento', () => {
    expect(clientIdFor(insertPlan, 'r9', () => 'n1')).toBe('r9');
  });
  it('nuevo sin evento previo → id nuevo', () => {
    expect(clientIdFor(insertPlan, undefined, () => 'n1')).toBe('n1');
  });
});
