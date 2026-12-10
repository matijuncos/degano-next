// src/utils/eventStaff.ts
// Staff de un evento (`events.staff`). Cobros de STAFF cuenta a cada persona por
// su `employeeId` y el monto sale de sus `roleIds`: por eso agregar, reemplazar
// o cambiar roles SIEMPRE cambia esos campos, nunca solo el texto que se ve
// (antes la página del evento editaba el nombre como texto libre y Cobros le
// seguía cargando el evento a la persona anterior).

// Misma forma que el staff de los calendarios de cobros (un solo tipo)
import type { EventStaffMember } from './staffLedger';
export type { EventStaffMember };

type Employee = { _id: string; fullName?: string };

export type StaffEditResult = { ok: true; staff: EventStaffMember[] } | { ok: false; error: string };

const ALREADY = 'Esa persona ya está en el staff de este evento';

const memberFor = (employee: Employee, roleIds: string[], rol: string): EventStaffMember => ({
  employeeId: String(employee._id),
  employeeName: employee.fullName || '',
  rol,
  roleIds
});

export function addStaffMember(
  staff: EventStaffMember[],
  employee: Employee,
  roleIds: string[],
  rol: string
): StaffEditResult {
  if (staff.some((m) => m.employeeId === String(employee._id))) return { ok: false, error: ALREADY };
  return { ok: true, staff: [...staff, memberFor(employee, roleIds, rol)] };
}

// Editar un renglón: cambiar la persona (reemplazo) y/o sus roles en el evento
export function editStaffMember(
  staff: EventStaffMember[],
  index: number,
  employee: Employee,
  roleIds: string[],
  rol: string
): StaffEditResult {
  if (index < 0 || index >= staff.length) return { ok: false, error: 'Ese renglón ya no existe. Actualizá la página.' };
  const id = String(employee._id);
  if (staff.some((m, i) => i !== index && m.employeeId === id)) return { ok: false, error: ALREADY };
  return { ok: true, staff: staff.map((m, i) => (i === index ? memberFor(employee, roleIds, rol) : m)) };
}

export function removeStaffMember(staff: EventStaffMember[], index: number): EventStaffMember[] {
  return staff.filter((_, i) => i !== index);
}

// Servidor (postEvent/updateEvent): el nombre sale del empleado del `employeeId`,
// así nunca queda un nombre que apunta a otra persona. Renglones viejos sin id o
// con un empleado que ya no existe quedan como estaban. No se sacan repetidos:
// el editor ya no deja repetir, y en eventos viejos se perdería un rol.
export function withEmployeeNames<T>(staff: T, namesById: Map<string, string>): T {
  if (!Array.isArray(staff)) return staff;
  return staff.map((m) => {
    const id = m && typeof m === 'object' && m.employeeId ? String(m.employeeId) : '';
    const name = id ? namesById.get(id) : undefined;
    return name ? { ...m, employeeName: name } : m;
  }) as T;
}

// Ids de empleado válidos (ObjectId en hex) de un staff, para buscar sus nombres
export function staffEmployeeIds(staff: unknown): string[] {
  if (!Array.isArray(staff)) return [];
  const ids = staff
    .map((m) => (m && typeof m === 'object' ? String((m as any).employeeId ?? '') : ''))
    .filter((id) => /^[a-f\d]{24}$/i.test(id));
  return Array.from(new Set(ids));
}
