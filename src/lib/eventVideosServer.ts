// Acceso a datos de los videos del evento (colección event_videos) y borrado en Drive.
import { ObjectId, type Db } from 'mongodb';
import { DB_NAME } from '@/lib/mongodb';
import { deleteDriveFile, getDriveFile } from '@/lib/googleDrive';
import { planDriveDelete, type EventVideo, type VideoDeleteReason, type VideoEventInfo } from '@/utils/eventVideos';

export const videosCollection = (db: Db) => db.collection('event_videos');

/** Pasa el documento de Mongo al tipo del front (_id como string, fechas ISO). */
export function serializeVideo(doc: any): EventVideo {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : (v as string | undefined));
  const out: any = { ...doc, _id: String(doc._id) };
  for (const k of ['uploadedAt', 'deletedAt', 'driveDeletedAt', 'driveSkippedAt']) {
    if (out[k] !== undefined) out[k] = iso(out[k]);
  }
  return out as EventVideo;
}

export async function ensureVideoIndexes(db: Db): Promise<void> {
  const col = videosCollection(db);
  await Promise.all([
    col.createIndex({ fileId: 1 }, { unique: true }),
    col.createIndex({ folderId: 1 }),
  ]);
}

export async function listVideos(db: Db, folderId: string): Promise<EventVideo[]> {
  const docs = await videosCollection(db).find({ folderId }).sort({ uploadedAt: 1 }).toArray();
  return docs.map(serializeVideo);
}

export async function eventInfoByFolder(db: Db, folderId: string): Promise<VideoEventInfo | null> {
  const ev = await db
    .collection('events')
    .findOne({ folderId }, { projection: { folderId: 1, date: 1, endDate: 1, eventKind: 1 } });
  return ev ? ({ folderId: ev.folderId, date: ev.date, endDate: ev.endDate, eventKind: ev.eventKind } as VideoEventInfo) : null;
}

/** Marca el video como borrado, solo si seguía activo. true si lo marcó. */
export async function markDeleted(db: Db, id: ObjectId, reason: VideoDeleteReason, by: string | null): Promise<boolean> {
  const set: Record<string, unknown> = { status: 'deleted', deletedAt: new Date(), deleteReason: reason };
  if (by) set.deletedBy = by;
  const r = await videosCollection(db).updateOne({ _id: id, status: 'active' }, { $set: set });
  return r.modifiedCount > 0;
}

/**
 * Borra el archivo en Drive y recién después anota driveDeletedAt; si falla queda
 * pendiente para el cron. Antes mira el archivo: si ya no existe se da por borrado;
 * si es de OTRA base (QA/prod comparten Drive, el borrado es definitivo) NO se borra
 * y se anota driveSkippedAt para no reintentarlo. true = resuelto.
 */
export async function deleteFromDrive(db: Db, video: { _id: ObjectId | string; fileId: string }): Promise<boolean> {
  try {
    const _id = new ObjectId(String(video._id));
    const plan = planDriveDelete(await getDriveFile(video.fileId), DB_NAME);
    if (plan === 'skip') {
      console.error(`eventVideos: el archivo de Drive del video ${String(video._id)} no es de esta base; no se borra.`);
      await videosCollection(db).updateOne({ _id }, { $set: { driveSkippedAt: new Date(), driveSkipReason: 'otra base' } });
      return true;
    }
    if (plan === 'delete') await deleteDriveFile(video.fileId);
    await videosCollection(db).updateOne({ _id }, { $set: { driveDeletedAt: new Date() } });
    return true;
  } catch (e) {
    console.error('eventVideos: no se pudo borrar de Drive, queda pendiente:', (e as Error).message);
    return false;
  }
}
