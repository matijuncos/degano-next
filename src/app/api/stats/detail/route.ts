// src/app/api/stats/detail/route.ts
// Detalle de Estadísticas (SOLO ADMIN): fila por evento con lo que entra y lo que
// sale (staff), equipos por modelo y tercerizados (utils/stats/buildDetail). La
// página lo pide en paralelo al informe; las ventanas filtran sin más requests.
// No devuelve teléfonos (solo la clave de cliente ya calculada).
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAdminAuth } from '@/lib/withAuth';
import { listCategories } from '@/lib/eventCategoriesServer';
import { STAFF_ROLES_COLLECTION } from '@/utils/staffRoles';
import { buildDetail } from '@/utils/stats/buildDetail';

const cleanText = (s: unknown) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const arDay = (d: unknown) => {
  const t = new Date(d as any).getTime();
  if (!Number.isFinite(t)) return '';
  return new Date(t - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
};
const str = (v: unknown) => (v == null ? undefined : String(v));

export const GET = withAdminAuth(async () => {
  try {
    const t0 = performance.now();
    const db = (await clientPromise).db(DB_NAME);
    const [events, ledger, roles, employees, equipment, equipCats, categories, bajasRaw] = await Promise.all([
      db
        .collection('events')
        .find(
          {},
          {
            projection: {
              type: 1,
              categoryId: 1,
              eventKind: 1,
              date: 1,
              fullName: 1,
              phoneNumber: 1,
              clientId: 1,
              guests: 1,
              lugar: 1,
              payment: 1,
              'equipment._id': 1,
              extraEquipment: 1,
              createdAt: 1,
              'staff.employeeId': 1,
              'staff.employeeName': 1,
              'staff.rol': 1,
              'staff.roleIds': 1
            }
          }
        )
        .toArray(),
      db
        .collection('staff_ledger')
        .find(
          { type: 'evento', eventId: { $exists: true }, source: { $ne: 'calendar' } },
          { projection: { employeeId: 1, eventId: 1, amount: 1 } }
        )
        .toArray(),
      db
        .collection(STAFF_ROLES_COLLECTION)
        .find({}, { projection: { name: 1, rates: 1 } })
        .toArray(),
      db
        .collection('employees')
        .find({}, { projection: { fullName: 1 } })
        .toArray(),
      db
        .collection('equipment')
        .find({}, { projection: { name: 1, rentalPrice: 1, categoryId: 1 } })
        .toArray(),
      db
        .collection('categories')
        .find({}, { projection: { name: 1, parentId: 1 } })
        .toArray(),
      listCategories(db),
      // Todas las bajas del historial (la pantalla muestra pocas; acá, todas)
      db
        .collection('equipmentHistory')
        .find(
          { action: 'cambio_estado', toValue: 'Fuera de servicio', details: { $not: /evento|colocaci/i } },
          { projection: { equipmentName: 1, details: 1, date: 1, createdAt: 1 } }
        )
        .sort({ date: -1, createdAt: -1 })
        .toArray()
    ]);

    const t1 = performance.now();
    const payload = buildDetail({
      now: new Date(),
      events: events.map((e: any) => ({ ...e, _id: String(e._id), clientId: str(e.clientId) })),
      ledger: ledger.map((l: any) => ({ employeeId: String(l.employeeId), eventId: String(l.eventId), amount: Number(l.amount) || 0 })),
      roles: roles.map((r: any) => ({ _id: String(r._id), name: r.name, rates: r.rates })),
      employees: employees.map((e: any) => ({ _id: String(e._id), fullName: e.fullName })),
      equipment: equipment.map((q: any) => ({
        _id: String(q._id),
        name: q.name,
        rentalPrice: Number(q.rentalPrice) || 0,
        categoryId: str(q.categoryId)
      })),
      equipCats: equipCats.map((c: any) => ({ _id: String(c._id), name: c.name, parentId: str(c.parentId) })),
      categories,
      bajas: bajasRaw.map((b: any) => ({
        k: cleanText(b.equipmentName),
        d: [cleanText(b.details) || 'Sin motivo cargado', arDay(b.date ?? b.createdAt)].filter(Boolean).join(' · ')
      }))
    });
    const t2 = performance.now();
    const serverTiming = `db;dur=${(t1 - t0).toFixed(0)}, build;dur=${(t2 - t1).toFixed(0)}`;
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store', 'Server-Timing': serverTiming } });
  } catch (error) {
    console.error('[stats detail GET]', error);
    return NextResponse.json({ error: 'No se pudo cargar el detalle' }, { status: 500 });
  }
});
