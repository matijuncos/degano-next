// src/lib/eventStaffServer.ts
// Staff de un evento al guardar: el nombre de cada persona sale de STAFF según
// su employeeId (ver withEmployeeNames). Una sola consulta, solo de esos ids.
import { Db, ObjectId } from 'mongodb';
import { staffEmployeeIds, withEmployeeNames } from '@/utils/eventStaff';

export async function withRealStaffNames<T>(db: Db, staff: T): Promise<T> {
  const ids = staffEmployeeIds(staff);
  if (!ids.length) return withEmployeeNames(staff, new Map());
  const employees = await db
    .collection('employees')
    .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } }, { projection: { fullName: 1 } })
    .toArray();
  const names = new Map<string, string>();
  for (const e of employees) if (e.fullName) names.set(String(e._id), String(e.fullName));
  return withEmployeeNames(staff, names);
}
