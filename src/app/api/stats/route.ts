// src/app/api/stats/route.ts
// Estadísticas (SOLO ADMIN): todo pre-agregado en una respuesta (utils/stats).
// Cambiar filtros o sección en la página no hace requests. No devuelve teléfonos.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAdminAuth } from '@/lib/withAuth';
import { listCategories } from '@/lib/eventCategoriesServer';
import { buildStats } from '@/utils/stats/buildStats';
import { loadLayout } from '@/lib/statsLayoutServer';

const cleanText = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const arDay = (d: unknown) => {
  const t = new Date(d as any).getTime();
  if (!Number.isFinite(t)) return '';
  return new Date(t - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
};

export const GET = withAdminAuth(async (ctx) => {
  try {
    const t0 = performance.now();
    const db = (await clientPromise).db(DB_NAME);
    const [events, equipment, categories, bajasRaw, mine] = await Promise.all([
      db
        .collection('events')
        .find(
          {},
          {
            projection: {
              type: 1, categoryId: 1, eventKind: 1, date: 1, fullName: 1, phoneNumber: 1, clientId: 1, guests: 1,
              lugar: 1, payment: 1, paymentRev: 1, equipmentPrice: 1, 'equipment._id': 1, extraEquipment: 1, 'staff.employeeName': 1,
              createdAt: 1
            }
          }
        )
        .toArray(),
      db.collection('equipment').find({}, { projection: { name: 1, rentalPrice: 1 } }).toArray(),
      listCategories(db),
      // Bajas del historial (fuera de servicio que no son por un evento)
      db
        .collection('equipmentHistory')
        .find(
          { action: 'cambio_estado', toValue: 'Fuera de servicio', details: { $not: /evento|colocaci/i } },
          { projection: { equipmentName: 1, details: 1, date: 1, createdAt: 1 } }
        )
        .sort({ date: -1, createdAt: -1 })
        .limit(6)
        .toArray(),
      // Qué gráficos eligió ver esta persona en cada pantalla (null = diseño original)
      // Si falla, el informe se muestra igual (solo no se puede personalizar)
      loadLayout(db, ctx.user).catch((e) => {
        console.error('[stats layout GET]', e);
        return { layout: null, layoutError: 'No se pudieron leer tus pantallas. Volvé a cargar la página.' };
      })
    ]);

    const t1 = performance.now();
    const payload = buildStats({
      now: new Date(),
      events: events.map((e: any) => ({ ...e, _id: String(e._id), clientId: e.clientId ? String(e.clientId) : undefined })),
      equipment: equipment.map((q: any) => ({ _id: String(q._id), name: q.name, rentalPrice: Number(q.rentalPrice) || 0 })),
      categories,
      bajas: bajasRaw.map((b: any) => ({
        k: cleanText(b.equipmentName),
        d: [cleanText(b.details) || 'Sin motivo cargado', arDay(b.date ?? b.createdAt)].filter(Boolean).join(' · ')
      }))
    });
    const t2 = performance.now();
    const withLayout = { ...payload, layout: mine.layout, ...(mine.layoutError ? { layoutError: mine.layoutError } : {}) };
    // Tiempos reales visibles en DevTools (Network → Timing): base de datos y cálculo
    const serverTiming = `db;dur=${(t1 - t0).toFixed(0)}, build;dur=${(t2 - t1).toFixed(0)}`;
    return NextResponse.json(withLayout, { headers: { 'Cache-Control': 'no-store', 'Server-Timing': serverTiming } });
  } catch (error) {
    console.error('[stats GET]', error);
    return NextResponse.json({ error: 'No se pudieron calcular las estadísticas' }, { status: 500 });
  }
});
