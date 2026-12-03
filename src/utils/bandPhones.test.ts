import { describe, expect, it } from 'vitest';
import { bandsForRole, contactPutResponse, contactsForRole, restoreBandPhones, validBandIds, withoutObfuscatedPhone } from './bandPhones';

const old = [{ _id: 'b1', contacts: [{ _id: 'c1', name: 'Ana', phone: '351-111' }, { _id: 'c2', name: 'Leo', phone: '351-222' }] }];

describe('restoreBandPhones', () => {
  it("un teléfono '****' vuelve al real guardado (misma banda, mismo contacto): nunca se persiste ofuscado", () => {
    const next = [{ _id: 'b1', contacts: [{ _id: 'c1', name: 'Ana (renombrada)', phone: '****' }, { _id: 'c2', name: 'Leo', phone: '351-999' }] }];
    expect(restoreBandPhones(next, old)[0].contacts).toEqual([
      { _id: 'c1', name: 'Ana (renombrada)', phone: '351-111' },
      { _id: 'c2', name: 'Leo', phone: '351-999' }
    ]);
  });
  it('sin dato real para restaurar queda vacío (no se guarda el ****)', () => {
    const next = [{ _id: 'b9', contacts: [{ _id: 'c1', name: 'X', phone: '***' }] }];
    expect(restoreBandPhones(next, old)[0].contacts[0].phone).toBe('');
  });
});

describe('validBandIds', () => {
  it('todas las bandas con id válido', () => {
    expect(validBandIds([{ _id: '6b11f139e6607cf1cb55287b' }])).toBe(true);
  });
  it('id vacío o inválido → no (antes se inventaba un id o daba 500)', () => {
    expect(validBandIds([{ _id: '' }])).toBe(false);
    expect(validBandIds([{}])).toBe(false);
    expect(validBandIds([{ _id: 'xx' }])).toBe(false);
    expect(validBandIds('nope' as any)).toBe(false);
  });
});

describe('restoreBandPhones sin id de contacto', () => {
  it('un contacto sin _id no toma el teléfono de otro contacto sin _id: queda vacío', () => {
    const saved = [{ _id: 'b1', contacts: [{ name: 'Viejo', phone: '351-000' }] }];
    const next = [{ _id: 'b1', contacts: [{ name: 'Otro', phone: '****' }] }];
    expect(restoreBandPhones(next, saved)[0].contacts[0].phone).toBe('');
  });
});

describe('validBandIds sin lista', () => {
  it('sin bands (o null) no es válido: no se borran las bandas por ausencia de la clave', () => {
    expect(validBandIds(undefined)).toBe(false);
    expect(validBandIds(null)).toBe(false);
    expect(validBandIds([])).toBe(true);
  });
});

describe('withoutObfuscatedPhone', () => {
  it("un contacto con teléfono '****' no pisa el guardado: se saca el campo del update", () => {
    expect(withoutObfuscatedPhone({ name: 'Ana', phone: '****' })).toEqual({ name: 'Ana' });
    expect(withoutObfuscatedPhone({ name: 'Ana', phone: '351-1' })).toEqual({ name: 'Ana', phone: '351-1' });
  });
});

describe('bandsForRole / contactsForRole', () => {
  const bands = [{ _id: 'b1', name: 'Banda', contacts: [{ _id: 'c1', name: 'Ana', phone: '351-111' }] }];
  it('viewer recibe los teléfonos de shows ofuscados (antes los GET los mandaban reales)', () => {
    expect(bandsForRole(bands, 'viewer')[0].contacts[0].phone).toBe('****');
    expect(contactsForRole([{ _id: 'c1', phone: '351-111' }], 'viewer')[0].phone).toBe('****');
  });
  it('admin y manager los ven reales', () => {
    expect(bandsForRole(bands, 'manager')[0].contacts[0].phone).toBe('351-111');
    expect(contactsForRole([{ _id: 'c1', phone: '351-111' }], 'admin')[0].phone).toBe('351-111');
  });
});

describe('contactPutResponse', () => {
  it('devuelve lo guardado (con el teléfono real)', () => {
    expect(contactPutResponse({ _id: 'c1', name: 'Ana', phone: '351' }, 'c1', { name: 'Ana' })).toEqual({ _id: 'c1', name: 'Ana', phone: '351' });
  });
  it('contacto que ya no está en la colección: responde lo enviado como antes (no corta el guardado de la banda)', () => {
    expect(contactPutResponse(null, 'c1', { name: 'Ana', phone: '351' })).toEqual({ _id: 'c1', name: 'Ana', phone: '351' });
  });
});
