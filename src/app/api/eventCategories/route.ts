// src/app/api/eventCategories/route.ts
// Categorías de evento (ver utils/eventCategories).
// - GET: todos los logueados (para elegir la categoría del evento).
//   GET ?uncategorized=1: SOLO ADMIN, eventos sin categoría para asignarlos.
// - POST { name }: crear. POST { action: 'assign', eventIds, categoryId }: asignar
//   una categoría a eventos que no tienen. SOLO ADMIN.
// - PUT { _id, name?, archived? }: renombrar (actualiza el `type` de sus eventos)
//   o archivar. SOLO ADMIN. Las categorías no se borran.
// Las mutaciones devuelven la lista completa para pisar la caché sin otra request.
export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { Db, ObjectId } from 'mongodb';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAuth, withAdminAuth, AuthContext } from '@/lib/withAuth';
import { listCategories, ensureCategoryIndex, categoryCounts } from '@/lib/eventCategoriesServer';
import { refreshReservationTypes } from '@/lib/eventTypeLabels';
import {
  EVENT_CATEGORIES_COLLECTION,
  categoryNameTaken,
  categoryTakenError,
  parseCategoryName,
  categoryKey
} from '@/utils/eventCategories';

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

async function getDb(): Promise<Db> {
  const client = await clientPromise;
  return client.db(DB_NAME);
}

export const GET = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const db = await getDb();
    if (new URL(req.url).searchParams.get('uncategorized') === '1') {
      if (context.role !== 'admin') return NextResponse.json({ error: 'Solo un admin' }, { status: 403 });
      const events = await db
        .collection('events')
        .find(
          { $or: [{ categoryId: { $exists: false } }, { categoryId: null }, { categoryId: '' }] },
          { projection: { date: 1, type: 1, lugar: 1, fullName: 1, eventKind: 1 } }
        )
        .sort({ date: -1 })
        .toArray();
      return NextResponse.json({ events: events.map((e: any) => ({ ...e, _id: String(e._id) })) });
    }
    // ?withCounts=1 (admin, para administrar): cuántos eventos tiene cada categoría
    if (new URL(req.url).searchParams.get('withCounts') === '1' && context.role === 'admin') {
      const [categories, counts] = await Promise.all([listCategories(db), categoryCounts(db)]);
      return NextResponse.json({ categories, counts });
    }
    return NextResponse.json({ categories: await listCategories(db) });
  } catch (error) {
    console.error('[eventCategories GET]', error);
    return NextResponse.json({ error: 'Error al obtener las categorías' }, { status: 500 });
  }
});

export const POST = withAdminAuth(async (ctx: AuthContext, req: Request) => {
  try {
    const body = await req.json();
    const db = await getDb();
    const categories = await listCategories(db);

    if (body?.action === 'assign') {
      const cat = categories.find((c) => c._id === String(body.categoryId));
      if (!cat) return badRequest('Elegí una categoría de la lista');
      if (cat.archived) return badRequest(`La categoría "${cat.name}" está archivada: elegí otra`);
      const ids: ObjectId[] = (Array.isArray(body.eventIds) ? body.eventIds : [])
        .map(String)
        .filter((id: string) => ObjectId.isValid(id))
        .map((id: string) => new ObjectId(id));
      if (!ids.length) return badRequest('No hay eventos para asignar');
      // Solo eventos SIN categoría: no se pisa una elegida (por otra persona, mientras tanto)
      const { modifiedCount } = await db.collection('events').updateMany(
        { _id: { $in: ids }, $or: [{ categoryId: { $exists: false } }, { categoryId: null }, { categoryId: '' }] },
        { $set: { categoryId: cat._id, type: cat.name, updatedAt: new Date() } }
      );
      // Las reservas de equipos de esos eventos muestran el tipo nuevo (si falla,
      // lo asignado ya quedó: no se responde error)
      await refreshReservationTypes(db, ids.map(String), ctx.user?.sub).catch((e) =>
        console.error('[eventCategories assign] reservas', e)
      );
      return NextResponse.json({ assigned: modifiedCount });
    }

    const parsed = parseCategoryName(body?.name);
    if (!parsed.ok) return badRequest(parsed.error);
    const taken = categoryNameTaken(categories, parsed.name);
    if (taken) return NextResponse.json({ error: categoryTakenError(taken.name) }, { status: 409 });
    const now = new Date();
    const order = categories.reduce((max, c) => Math.max(max, c.order ?? 0), 0) + 1;
    await ensureCategoryIndex(db);
    const { insertedId } = await db.collection(EVENT_CATEGORIES_COLLECTION).insertOne({
      name: parsed.name,
      key: categoryKey(parsed.name),
      order,
      createdAt: now,
      updatedAt: now,
      createdBy: ctx.user?.email || ''
    });
    return NextResponse.json({ categories: await listCategories(db), createdId: String(insertedId) }, { status: 201 });
  } catch (error: any) {
    if (error?.code === 11000) return NextResponse.json({ error: 'Ya existe una categoría con ese nombre' }, { status: 409 });
    console.error('[eventCategories POST]', error);
    return NextResponse.json({ error: 'Error al guardar la categoría' }, { status: 500 });
  }
});

export const PUT = withAdminAuth(async (ctx: AuthContext, req: Request) => {
  try {
    const body = await req.json();
    if (!body?._id || !ObjectId.isValid(String(body._id))) return badRequest('Falta la categoría');
    const db = await getDb();
    const categories = await listCategories(db);
    const cat = categories.find((c) => c._id === String(body._id));
    if (!cat) return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });

    const set: Record<string, unknown> = { updatedAt: new Date() };
    let newName: string | null = null;
    if ('name' in body) {
      const parsed = parseCategoryName(body.name);
      if (!parsed.ok) return badRequest(parsed.error);
      const taken = categoryNameTaken(categories, parsed.name, cat._id);
      if (taken) return NextResponse.json({ error: categoryTakenError(taken.name) }, { status: 409 });
      if (parsed.name !== cat.name) {
        newName = set.name = parsed.name;
        set.key = categoryKey(parsed.name);
      }
    }
    if ('archived' in body) set.archived = !!body.archived;
    if (newName) await ensureCategoryIndex(db);
    await db.collection(EVENT_CATEGORIES_COLLECTION).updateOne({ _id: new ObjectId(cat._id) }, { $set: set });
    // Renombrar: el nombre que se muestra en los eventos (`type`) se actualiza
    if (newName) {
      await db.collection('events').updateMany({ categoryId: cat._id }, { $set: { type: newName } });
      const evIds = await db.collection('events').find({ categoryId: cat._id }, { projection: { _id: 1 } }).toArray();
      await refreshReservationTypes(db, evIds.map((e) => String(e._id)), ctx.user?.sub).catch((e) =>
        console.error('[eventCategories rename] reservas', e)
      );
    }
    return NextResponse.json({ categories: await listCategories(db) });
  } catch (error: any) {
    if (error?.code === 11000) return NextResponse.json({ error: 'Ya existe una categoría con ese nombre' }, { status: 409 });
    console.error('[eventCategories PUT]', error);
    return NextResponse.json({ error: 'Error al actualizar la categoría' }, { status: 500 });
  }
});
