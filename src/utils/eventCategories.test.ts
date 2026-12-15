import { describe, it, expect } from 'vitest';
import {
  INITIAL_CATEGORIES,
  categoryKey,
  parseCategoryName,
  categoryNameTaken,
  categoryTakenError,
  resolveCategoryUpdate,
  categoryForOldType,
  EventCategory
} from './eventCategories';

const cats: EventCategory[] = [
  { _id: 'b', name: 'Boda' },
  { _id: 'x', name: 'Fiesta de XV' },
  { _id: 'old', name: 'Vieja', archived: true }
];

describe('nombres de categoría', () => {
  it('categoryKey sin mayúsculas, tildes ni espacios de más', () => {
    expect(categoryKey(' Cumpleaños  de 50 ')).toBe('cumpleanos de 50');
    expect(categoryKey(undefined)).toBe('');
  });
  it('parseCategoryName', () => {
    expect(parseCategoryName('  ')).toEqual({ ok: false, error: 'Falta el nombre' });
    expect(parseCategoryName('x'.repeat(61))).toEqual({ ok: false, error: 'El nombre es muy largo' });
    expect(parseCategoryName('  Boda   civil ')).toEqual({ ok: true, name: 'Boda civil' });
  });
  it('categoryNameTaken compara por clave y respeta el exceptId', () => {
    expect(categoryNameTaken(cats, 'boda')?._id).toBe('b');
    expect(categoryNameTaken(cats, 'boda', 'b')).toBeUndefined();
    expect(categoryTakenError('Boda')).toBe('Ya existe la categoría "Boda"');
  });
  it('lista inicial', () => {
    expect(INITIAL_CATEGORIES).toEqual([
      'Boda',
      'Fiesta de XV',
      'Empresarial / Corporativo',
      'Fiesta de Fin de Año',
      'Show en Vivo',
      'Alquiler',
      'Cumpleaños de 40',
      'Cumpleaños de 50',
      'Cumpleaños de 55',
      'Cumpleaños de 60',
      'Cumpleaños de 70',
      'Cumpleaños de 80',
      'Cumpleaños de 90',
      'Otros'
    ]);
  });
});

describe('resolveCategoryUpdate', () => {
  it('id válido → categoryId + type con el nombre', () => {
    expect(resolveCategoryUpdate({ categoryId: 'b', type: 'cualquier cosa' }, null, cats, { required: true })).toEqual({
      ok: true,
      set: { categoryId: 'b', type: 'Boda' },
      dropType: false
    });
  });
  it('id inexistente → error', () => {
    expect(resolveCategoryUpdate({ categoryId: 'zz' }, null, cats, { required: false })).toEqual({
      ok: false,
      error: 'Elegí una categoría de la lista'
    });
  });
  it('archivada que el evento no tenía → error', () => {
    expect(resolveCategoryUpdate({ categoryId: 'old' }, { categoryId: 'b' }, cats, { required: false })).toEqual({
      ok: false,
      error: 'La categoría "Vieja" está archivada: elegí otra'
    });
  });
  it('archivada que el evento ya tenía → ok', () => {
    const r = resolveCategoryUpdate({ categoryId: 'old' }, { categoryId: 'old' }, cats, { required: false });
    expect(r.ok && r.set.type).toBe('Vieja');
  });
  it('sin categoryId y el evento tiene categoría → el type suelto no pisa', () => {
    expect(resolveCategoryUpdate({ type: 'Otro texto' }, { categoryId: 'b' }, cats, { required: false })).toEqual({
      ok: true,
      set: {},
      dropType: true
    });
  });
  it('evento viejo sin categoría editado con el evento entero → sin cambios', () => {
    expect(resolveCategoryUpdate({ type: 'Bat Mitzva' }, {}, cats, { required: false })).toEqual({
      ok: true,
      set: {},
      dropType: false
    });
  });
  it('al crear es obligatoria', () => {
    expect(resolveCategoryUpdate({ type: 'Bat Mitzva' }, null, cats, { required: true })).toEqual({
      ok: false,
      error: 'Elegí la categoría del evento'
    });
  });
});

describe('categoryForOldType (migración)', () => {
  it('mapea textos conocidos y errores de tipeo', () => {
    expect(categoryForOldType('Cumpeaños de 50', 'evento')).toBe('Cumpleaños de 50');
    expect(categoryForOldType('fiesa de xv', undefined)).toBe('Fiesta de XV');
    expect(categoryForOldType('Cumpleaños de 1', undefined)).toBe('Otros');
    expect(categoryForOldType('Evento', 'alquiler')).toBeNull(); // descripción propia: a mano
    expect(categoryForOldType('Bat Mitzva', 'evento')).toBeNull();
    expect(categoryForOldType('Evento corporativo', undefined)).toBe('Empresarial / Corporativo');
    expect(categoryForOldType('Fiesta de fin de año', undefined)).toBe('Fiesta de Fin de Año');
    expect(categoryForOldType('BODA ', undefined)).toBe('Boda');
    expect(categoryForOldType('Cumpleaños de 45', undefined)).toBeNull();
  });
});

describe('transición y alquileres (revisión)', () => {
  it('al crear sin categoryId pero con un type igual a una categoría (pestaña con la versión vieja) → la toma', () => {
    expect(resolveCategoryUpdate({ type: ' boda ' }, null, cats, { required: true })).toEqual({
      ok: true,
      set: { categoryId: 'b', type: 'Boda' },
      dropType: false
    });
  });
  it('un type que coincide con una categoría ARCHIVADA no se toma solo', () => {
    expect(resolveCategoryUpdate({ type: 'Vieja' }, null, cats, { required: true }).ok).toBe(false);
  });
  it('un alquiler con descripción propia no se reescribe en la migración', () => {
    expect(categoryForOldType('Alquiler sonido Municipalidad', 'alquiler')).toBeNull();
    expect(categoryForOldType('', 'alquiler')).toBe('Alquiler');
    expect(categoryForOldType('ALQUILER', 'alquiler')).toBe('Alquiler');
  });
});
