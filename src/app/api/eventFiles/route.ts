// Agrega UN archivo recién subido a la lista de un evento (Archivos o Música)
// con $push en el servidor. El navegador no manda la lista entera: así no pisa
// lo que cambió mientras subía (otro archivo borrado, otra pestaña). Permiso:
// canUploadFiles, el mismo que subir en pantalla.
import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { EVENTS_BUCKET, publicS3Url } from '@/lib/s3Client';
import { planFileAppend } from '@/utils/eventFileAppend';

export const POST = withAuth(async (_context: AuthContext, req: Request) => {
  const body = await req.json().catch(() => null);
  const id = body?._id;
  if (typeof id !== 'string' || !ObjectId.isValid(id)) {
    return NextResponse.json({ error: 'Evento no válido' }, { status: 400 });
  }
  try {
    const db = (await clientPromise).db(DB_NAME);
    const events = db.collection('events');
    const _id = new ObjectId(id);
    const event = await events.findOne(
      { _id },
      { projection: { folderId: 1, eventKind: 1, files: 1, musicFiles: 1 } }
    );
    if (!event) return NextResponse.json({ error: 'El evento no existe' }, { status: 404 });

    const plan = planFileAppend(body, event, new URL(publicS3Url(EVENTS_BUCKET, 'x')).hostname);
    if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 });

    if (!plan.alreadyThere) {
      const folder = plan.setFolderId ? { folderId: plan.setFolderId } : {};
      // Lista que no es array (vacía en eventos viejos: null): $push fallaría
      const update = Array.isArray(event[plan.field])
        ? { $push: { [plan.field]: plan.file } as any, ...(plan.setFolderId ? { $set: folder } : {}) }
        : { $set: { [plan.field]: [plan.file], ...folder } };
      await events.updateOne({ _id }, update);
    }
    const updated = await events.findOne({ _id }, { projection: { [plan.field]: 1, folderId: 1 } });
    return NextResponse.json({ list: updated?.[plan.field] || [], folderId: updated?.folderId });
  } catch (err) {
    console.error('eventFiles:', err);
    return NextResponse.json({ error: 'No se pudo guardar el archivo en el evento' }, { status: 500 });
  }
  // Mismo permiso que subir archivos en pantalla (hoy solo admin)
}, { requiredPermission: 'canUploadFiles' });
