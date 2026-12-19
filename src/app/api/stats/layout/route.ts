// src/app/api/stats/layout/route.ts
// Guardar qué gráficos ve cada pantalla de Estadísticas (SOLO ADMIN, por persona).
// Llegan las 3 pantallas: lista de gráficos, o null = diseño original.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAdminAuth } from '@/lib/withAuth';
import { resolveEmployee, RESOLVE_MESSAGES } from '@/lib/resolveEmployee';
import { STATS_LAYOUTS, ensureLayoutIndex } from '@/lib/statsLayoutServer';
import { validateLayout } from '@/utils/stats/statsLayout';

export const PUT = withAdminAuth(async (ctx, req: Request) => {
  try {
    const body = await req.json().catch(() => null);
    const v = validateLayout(body?.layout);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const db = (await clientPromise).db(DB_NAME);
    const r = await resolveEmployee(db, ctx.user);
    if (!r.ok) return NextResponse.json({ error: RESOLVE_MESSAGES[r.reason] }, { status: 400 });
    const employeeId = String(r.employee._id);
    await ensureLayoutIndex(db);
    await db
      .collection(STATS_LAYOUTS)
      .updateOne({ employeeId }, { $set: { layout: v.layout, updatedAt: new Date() } }, { upsert: true });
    return NextResponse.json({ layout: v.layout });
  } catch (error) {
    console.error('[stats layout PUT]', error);
    return NextResponse.json({ error: 'No se pudo guardar cómo se ven las pantallas' }, { status: 500 });
  }
});
