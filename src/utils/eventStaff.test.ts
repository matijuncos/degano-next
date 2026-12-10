import { describe, it, expect } from 'vitest';
import {
  addStaffMember,
  editStaffMember,
  removeStaffMember,
  withEmployeeNames,
  EventStaffMember
} from './eventStaff';

const PEDRO = { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', fullName: 'Pedro Gómez' };
const ANA = { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', fullName: 'Ana Díaz' };
const DJ = 'cccccccccccccccccccccccc';
const SONIDO = 'dddddddddddddddddddddddd';

const pedroDj: EventStaffMember = { employeeId: PEDRO._id, employeeName: 'Pedro Gómez', rol: 'DJ', roleIds: [DJ] };

describe('addStaffMember', () => {
  it('agrega con id, nombre real y roles', () => {
    const r = addStaffMember([], ANA, [SONIDO], 'Sonido');
    expect(r).toEqual({
      ok: true,
      staff: [{ employeeId: ANA._id, employeeName: 'Ana Díaz', rol: 'Sonido', roleIds: [SONIDO] }]
    });
  });

  it('no agrega dos veces a la misma persona', () => {
    const r = addStaffMember([pedroDj], PEDRO, [], '');
    expect(r.ok).toBe(false);
  });
});

describe('editStaffMember', () => {
  it('reemplazar a la persona cambia el employeeId (Cobros cuenta por id) y conserva los roles', () => {
    const r = editStaffMember([pedroDj], 0, ANA, [DJ], 'DJ');
    expect(r).toEqual({
      ok: true,
      staff: [{ employeeId: ANA._id, employeeName: 'Ana Díaz', rol: 'DJ', roleIds: [DJ] }]
    });
  });

  it('cambiar los roles cambia roleIds (de ahí sale el monto), no solo el texto', () => {
    const r = editStaffMember([pedroDj], 0, PEDRO, [DJ, SONIDO], 'DJ / Sonido');
    expect(r.ok && r.staff[0]).toEqual({
      employeeId: PEDRO._id,
      employeeName: 'Pedro Gómez',
      rol: 'DJ / Sonido',
      roleIds: [DJ, SONIDO]
    });
  });

  it('no deja reemplazar por alguien que ya está en el evento', () => {
    const anaSonido: EventStaffMember = { employeeId: ANA._id, employeeName: 'Ana Díaz', rol: 'Sonido', roleIds: [SONIDO] };
    const r = editStaffMember([pedroDj, anaSonido], 0, ANA, [DJ], 'DJ');
    expect(r.ok).toBe(false);
  });

  it('no toca a los demás', () => {
    const anaSonido: EventStaffMember = { employeeId: ANA._id, employeeName: 'Ana Díaz', rol: 'Sonido', roleIds: [SONIDO] };
    const r = editStaffMember([pedroDj, anaSonido], 1, ANA, [], '');
    expect(r.ok && r.staff[0]).toBe(pedroDj);
  });

  it('índice inválido → error', () => {
    expect(editStaffMember([pedroDj], 3, ANA, [], '').ok).toBe(false);
  });
});

describe('removeStaffMember', () => {
  it('saca solo ese renglón', () => {
    const anaSonido: EventStaffMember = { employeeId: ANA._id, employeeName: 'Ana Díaz', rol: 'Sonido' };
    expect(removeStaffMember([pedroDj, anaSonido], 0)).toEqual([anaSonido]);
  });
});

describe('withEmployeeNames (servidor)', () => {
  const names = new Map([
    [PEDRO._id, 'Pedro Gómez'],
    [ANA._id, 'Ana Díaz']
  ]);

  it('el nombre sale siempre del empleado del employeeId', () => {
    const staff = [{ ...pedroDj, employeeName: 'Juan Pérez' }];
    expect(withEmployeeNames(staff, names)).toEqual([pedroDj]);
  });

  it('sin employeeId o con uno que no existe, deja lo que había (datos viejos)', () => {
    const staff = [
      { employeeId: '', employeeName: 'Escrito a mano', rol: '' },
      { employeeId: 'eeeeeeeeeeeeeeeeeeeeeeee', employeeName: 'Borrado', rol: '' }
    ];
    expect(withEmployeeNames(staff, names)).toEqual(staff);
  });

  it('no saca renglones repetidos de eventos viejos (se perdería un rol)', () => {
    const staff = [pedroDj, { ...pedroDj, rol: 'Sonido', roleIds: [SONIDO] }];
    expect(withEmployeeNames(staff, names)).toEqual(staff);
  });

  it('lo que no es una lista se devuelve igual (lo valida otro lado)', () => {
    expect(withEmployeeNames(null as any, names)).toBe(null);
  });
});
