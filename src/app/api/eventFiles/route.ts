// Cambios sobre la lista de archivos de un evento YA CREADO (Archivos o Música),
// de a UN archivo y en el servidor. El navegador nunca manda la lista entera:
// así una subida, un borrado y un renombre al mismo tiempo no se pisan.
//   action 'append' (default) → agrega un archivo recién subido ($push)
//   action 'remove'           → lo quita de la lista ($pull) — el borrado de S3 lo hace el navegador después
//   action 'rename'           → cambia el nombre visible
//   action 'folder'           → asigna carpeta a un evento viejo que no tiene (antes de subir)
// Permisos: los mismos que en pantalla (subir/renombrar canUploadFiles, quitar canDeleteFiles).
import { nanoid } from 'nanoid';
import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { EVENTS_BUCKET, publicS3Url } from '@/lib/s3Client';
import { hasPermission } from '@/utils/roleUtils';
import { applyFileOp, clampFileName, planFileAppend } from '@/utils/eventFileAppend';
import type { FileListField } from '@/utils/eventScope';

const FIELDS: FileListField[] = ['files', 'musicFiles'];
const err = (error: string, status = 400) => NextResponse.json({ error }, { status });

export const POST = withAuth(async (context: AuthContext, req: Request) => {
  const body = await req.json().catch(() => null);
  const id = body?._id;
  const action: string = body?.action || 'append';
  if (typeof id !== 'string' || !ObjectId.isValid(id)) return err('Evento no válido');

  const needed = action === 'remove' ? 'canDeleteFiles' : 'canUploadFiles';
  if (!hasPermission(context.role, needed)) return err('No tenés permisos para esta acción', 403);

  try {
    const events = (await clientPromise).db(DB_NAME).collection('events');
    const _id = new ObjectId(id);

    if (action === 'folder') {
      // Atómico: si dos subidas piden carpeta a la vez, gana una y las dos usan esa
      await events.updateOne(
        { _id, $or: [{ folderId: { $exists: false } }, { folderId: null }, { folderId: '' }] },
        { $set: { folderId: `evt-${nanoid()}` } }
      );
      const ev = await events.findOne({ _id }, { projection: { folderId: 1 } });
      if (!ev) return err('El evento no existe', 404);
      return NextResponse.json({ folderId: ev.folderId });
    }

    const event = await events.findOne(
      { _id },
      { projection: { folderId: 1, eventKind: 1, files: 1, musicFiles: 1 } }
    );
    if (!event) return err('El evento no existe', 404);

    if (action === 'remove' || action === 'rename') {
      const field = body?.field as FileListField;
      const url = body?.url;
      if (!FIELDS.includes(field) || typeof url !== 'string' || !url) return err('Archivo no válido');
      if (action === 'remove') {
        // $pull sobre null falla: sin lista no hay nada que quitar
        if (Array.isArray(event[field])) await events.updateOne({ _id }, { $pull: { [field]: { url } } as any });
      } else {
        const list: any[] = Array.isArray(event[field]) ? event[field] : [];
        const renamed = applyFileOp(list, { op: 'rename', url, name: clampFileName(String(body?.name ?? '')) });
        const target = renamed.find((f) => f.url === url);
        if (target) {
          await events.updateOne({ _id, [`${field}.url`]: url }, { $set: { [`${field}.$.name`]: target.name } });
        }
      }
      const updated = await events.findOne({ _id }, { projection: { [field]: 1 } });
      return NextResponse.json({ list: updated?.[field] || [] });
    }

    if (action !== 'append') return err('Acción no válida');
    const plan = planFileAppend(body, event, new URL(publicS3Url(EVENTS_BUCKET, 'x')).hostname);
    if (!plan.ok) return err(plan.error);

    if (!plan.alreadyThere) {
      const current = event[plan.field];
      if (current === null) {
        // Lista en null (eventos viejos): $push fallaría. Solo si sigue en null;
        // si otra subida ya la creó, se agrega normal
        const r = await events.updateOne({ _id, [plan.field]: null }, { $set: { [plan.field]: [plan.file] } });
        if (!r.modifiedCount) await events.updateOne({ _id }, { $push: { [plan.field]: plan.file } as any });
      } else {
        // $push crea la lista si no existe
        await events.updateOne({ _id }, { $push: { [plan.field]: plan.file } as any });
      }
    }
    const updated = await events.findOne({ _id }, { projection: { [plan.field]: 1 } });
    return NextResponse.json({ list: updated?.[plan.field] || [] });
  } catch (e) {
    console.error('eventFiles:', e);
    return err('No se pudo guardar el cambio de archivos en el evento', 500);
  }
});
