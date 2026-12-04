// Cron diario: borra de Drive los videos de evento vencidos, de alquileres o huérfanos.
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { ObjectId } from 'mongodb';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { deleteDriveFile, listEventVideoFiles } from '@/lib/googleDrive';
import { deleteFromDrive, markDeleted, serializeVideo, videosCollection } from '@/lib/eventVideosServer';
import { planDriveSweep, planVideoCleanup, type VideoEventInfo } from '@/utils/eventVideos';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Pasado este tiempo no se empiezan borrados nuevos (queda margen bajo maxDuration). */
const TIME_BUDGET_MS = 240_000;

/** Corte de seguridad: borrados por corrida (los tres tipos juntos). Lo que quede, al día siguiente. */
const MAX_DELETIONS_PER_RUN = 200;

function validSecret(header: string | null, secret: string): boolean {
  const a = Buffer.from(header ?? '');
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET no configurado' }, { status: 500 });
  if (!validSecret(req.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const db = (await clientPromise).db(DB_NAME);
    const col = videosCollection(db);
    const now = new Date();
    const counts = { expired: 0, rental: 0, orphan: 0, retried: 0, swept: 0, failed: 0 };
    let budget = MAX_DELETIONS_PER_RUN;
    const startedAt = Date.now();
    let stoppedEarly = false;
    /** true si no hay que empezar más borrados (cupo agotado o se acabó el tiempo). */
    const exhausted = () => {
      if (Date.now() - startedAt > TIME_BUDGET_MS) stoppedEarly = true;
      return budget <= 0 || stoppedEarly;
    };

    // 1 y 2. Activos que corresponde borrar (secuencial: límites de Drive).
    const active = (await col.find({ status: 'active' }).toArray()).map(serializeVideo);
    const folderIds = Array.from(new Set(active.map((v) => v.folderId)));
    const events = new Map<string, VideoEventInfo>();
    if (folderIds.length > 0) {
      const docs = await db
        .collection('events')
        .find({ folderId: { $in: folderIds } }, { projection: { folderId: 1, date: 1, endDate: 1, eventKind: 1 } })
        .toArray();
      for (const e of docs) {
        events.set(e.folderId, { folderId: e.folderId, date: e.date, endDate: e.endDate, eventKind: e.eventKind });
      }
    }
    for (const item of planVideoCleanup(active, events, now)) {
      if (exhausted()) break;
      try {
        if (!(await markDeleted(db, new ObjectId(item.id), item.reason, null))) continue;
        budget--;
        if (await deleteFromDrive(db, { _id: item.id, fileId: item.fileId })) counts[item.reason]++;
        else counts.failed++;
      } catch (e) {
        counts.failed++;
        console.error('cron eventVideos: falló un video:', (e as Error).message);
      }
    }

    // 3. Reintentar los ya marcados como borrados cuyo borrado en Drive quedó pendiente.
    const pending = await col
      .find({ status: 'deleted', driveDeletedAt: { $exists: false }, driveSkippedAt: { $exists: false } })
      .toArray();
    for (const doc of pending) {
      if (exhausted()) break;
      budget--;
      try {
        if (await deleteFromDrive(db, { _id: doc._id, fileId: doc.fileId })) counts.retried++;
        else counts.failed++;
      } catch (e) {
        counts.failed++;
        console.error('cron eventVideos: falló un reintento:', (e as Error).message);
      }
    }

    // 4. Archivos de Drive de ESTA base que nunca se registraron (los de otra base no se tocan).
    if (!exhausted()) {
      // Primero Drive y DESPUÉS la base: un attach que termine en el medio queda contado como conocido.
      // Sin `distinct`: el cliente usa la API estricta v1 (apiStrict) y no lo permite.
      const files = await listEventVideoFiles();
      const known = (await col.find({}, { projection: { fileId: 1 } }).toArray()).map((d) => String(d.fileId));
      for (const id of planDriveSweep(files, new Set<string>(known), now, DB_NAME)) {
        if (exhausted()) break;
        budget--;
        try {
          await deleteDriveFile(id);
          counts.swept++;
        } catch (e) {
          counts.failed++;
          console.error('cron eventVideos: falló un borrado huérfano:', (e as Error).message);
        }
      }
    }

    return NextResponse.json({ ...counts, stoppedEarly });
  } catch (e) {
    console.error('cron eventVideos:', (e as Error).message);
    return NextResponse.json({ error: 'Falló el cron de videos' }, { status: 500 });
  }
}
