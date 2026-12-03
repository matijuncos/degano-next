import { describe, expect, it } from 'vitest';
import { isErrorNotice, notifyMode } from './notifyMode';

describe('notifyMode', () => {
  it('muestra una notificación nueva si no hay ninguna con ese id (si no, no se ve nada)', () => {
    expect(notifyMode([], 'notify-notification')).toBe('show');
    expect(notifyMode([{ id: 'otra' }], 'notify-notification')).toBe('show');
  });
  it('actualiza la que ya está (ej. el "Cargando..." pasa a éxito o error)', () => {
    expect(notifyMode([{ id: 'notify-notification' }], 'notify-notification')).toBe('update');
  });
});

describe('isErrorNotice', () => {
  it("'error' es error igual que 'defaultError' (antes salía verde 'Operación exitosa')", () => {
    expect(isErrorNotice('error')).toBe(true);
    expect(isErrorNotice('defaultError')).toBe(true);
    expect(isErrorNotice('success')).toBe(false);
    expect(isErrorNotice(undefined)).toBe(false);
  });
});
