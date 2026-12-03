import { describe, expect, it } from 'vitest';
import { restoreBandPhones, validBandIds } from './bandPhones';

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
