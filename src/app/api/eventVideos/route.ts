// Videos del evento en Google Drive (se suben directo del navegador con sesión reanudable).
//   GET  ?folderId=            → lista de videos de la carpeta
//   POST { action: 'start' }   → abre la sesión de subida y devuelve su URL
//   POST { action: 'status' }  → consulta a Drive cuánto recibió (Google no expone Range al navegador)
//   POST { action: 'attach' }  → registra el video ya subido (verificado contra Drive)
//   POST { action: 'remove' }  → borra el video (marca en la base y borra de Drive)
import { ObjectId } from 'mongodb';
import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { rateLimit } from '@/lib/rateLimit';
import { hasPermission } from '@/utils/roleUtils';
import { isEventFolder } from '@/utils/uploadRules';
import {
  isDriveUploadSessionUrl,
  MAX_EVENT_VIDEO_BYTES,
  mapDriveStatusResponse,
  planVideoAttach,
  planVideoStart,
} from '@/utils/eventVideos';
import { getDriveFile, makeAnyoneReader, startResumableUpload, driveFreeBytes } from '@/lib/googleDrive';
import {
  deleteFromDrive,
  ensureVideoIndexes,
  eventInfoByFolder,
  listVideos,
  markDeleted,
  serializeVideo,
  videosCollection,
} from '@/lib/eventVideosServer';

// La consulta de estado tiene que entrar en los 10 s de Vercel Hobby
const STATUS_TIMEOUT_MS = 8000;

const err = (error: string, status = 400) => NextResponse.json({ error }, { status });
const validFolder = (v: unknown): v is string => typeof v === 'string' && isEventFolder(v) && !v.includes('/');

// Una vez por instancia; si falla se reintenta en el próximo pedido
let indexesReady: Promise<void> | null = null;
async function ensureIndexesOnce(db: Parameters<typeof ensureVideoIndexes>[0]) {
  if (!indexesReady) {
    indexesReady = ensureVideoIndexes(db).catch((e) => {
      indexesReady = null;
      console.error('eventVideos: no se pudieron crear los índices:', (e as Error).message);
    });
  }
  await indexesReady;
}

export const GET = withAuth(async (_context: AuthContext, req: Request) => {
  const folderId = new URL(req.url).searchParams.get('folderId');
  if (!validFolder(folderId)) return err('Carpeta de evento inválida.');
  try {
    const db = (await clientPromise).db(DB_NAME);
    return NextResponse.json({ videos: await listVideos(db, folderId) });
  } catch (e) {
    console.error('eventVideos GET:', (e as Error).message);
    return err('No se pudieron cargar los videos.', 500);
  }
});

export const POST = withAuth(async (context: AuthContext, req: Request) => {
  const body = await req.json().catch(() => null);
  const action = body?.action;
  if (action !== 'start' && action !== 'attach' && action !== 'remove' && action !== 'status') {
    return err('Acción no válida.');
  }

  const needed = action === 'remove' ? 'canDeleteFiles' : 'canUploadFiles';
  if (!hasPermission(context.role, needed)) return err('No tenés permisos para esta acción.', 403);

  if (action === 'status') {
    // Sin base: la URL de sesión es la credencial. Solo la de Google (evita SSRF).
    const { sessionUrl, size } = body;
    if (!isDriveUploadSessionUrl(sessionUrl)) return err('Sesión de subida inválida.');
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_EVENT_VIDEO_BYTES) return err('Tamaño inválido.');
    try {
      const res = await fetch(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes */${size}` },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      });
      const done = res.status === 200 || res.status === 201;
      const json = done ? await res.json().catch(() => null) : null;
      // Cuerpos que no se leen se cancelan para liberar la conexión
      if (!done) await res.body?.cancel().catch(() => {});
      const mapped = mapDriveStatusResponse(res.status, res.headers.get('range'), json);
      if (mapped.status === 502) console.error('eventVideos status: Drive respondió', res.status);
      return NextResponse.json(mapped.body, { status: mapped.status });
    } catch (e) {
      // Sin la URL de sesión en el log: es la credencial de la subida
      if ((e as Error)?.name === 'TimeoutError') {
        console.error('eventVideos status: Drive no respondió a tiempo');
        return err('Drive tardó demasiado en responder. Probá de nuevo.', 504);
      }
      console.error('eventVideos status:', (e as Error)?.name);
      return err('No se pudo consultar el estado de la subida en Drive. Probá de nuevo.', 502);
    }
  }

  try {
    const db = (await clientPromise).db(DB_NAME);
    await ensureIndexesOnce(db);
    const by: string = context.user?.name ?? '';

    if (action === 'start') {
      const limited = rateLimit(req, { key: 'eventVideosStart', limit: 30, windowMs: 60_000 });
      if (limited) return limited;

      const origin = req.headers.get('origin');
      if (!origin || origin !== new URL(req.url).origin) return err('Origen no permitido.');
      if (!validFolder(body.folderId)) return err('Carpeta de evento inválida.');

      const [event, freeBytes] = await Promise.all([eventInfoByFolder(db, body.folderId), driveFreeBytes()]);
      const plan = planVideoStart({
        folderId: body.folderId,
        name: body.name,
        size: body.size,
        type: body.type,
        event,
        freeBytes,
        now: new Date(),
      });
      if (!plan.ok) return err(plan.error, plan.status);

      const sessionUrl = await startResumableUpload(
        { name: plan.name, mimeType: plan.mimeType, size: plan.size, folderId: body.folderId },
        origin
      );
      return NextResponse.json({ sessionUrl });
    }

    if (action === 'attach') {
      const { folderId, fileId } = body;
      if (!validFolder(folderId)) return err('Carpeta de evento inválida.');
      if (typeof fileId !== 'string' || !fileId.trim()) return err('Falta el archivo de Drive.');

      const col = videosCollection(db);
      const [driveFile, existing] = await Promise.all([getDriveFile(fileId), col.findOne({ fileId })]);
      const plan = planVideoAttach({ folderId, dbName: DB_NAME, driveFile, known: !!existing });
      if (!plan.ok) return err(plan.error, 400);
      if (plan.alreadyThere && existing) return NextResponse.json({ video: serializeVideo(existing) });

      await makeAnyoneReader(fileId);
      const doc = {
        _id: new ObjectId(),
        folderId,
        fileId,
        name: driveFile!.name,
        size: plan.size,
        mimeType: driveFile!.mimeType,
        uploadedAt: new Date(),
        uploadedBy: by,
        status: 'active' as const,
      };
      try {
        await col.insertOne(doc);
      } catch (e: any) {
        // Clave duplicada: otro pedido lo registró primero
        if (e?.code === 11000) {
          const prior = await col.findOne({ fileId });
          if (prior) return NextResponse.json({ video: serializeVideo(prior) });
        }
        throw e;
      }
      return NextResponse.json({ video: serializeVideo(doc) });
    }

    // remove
    const id = body.id;
    if (typeof id !== 'string' || !ObjectId.isValid(id)) return err('Video no válido.');
    const _id = new ObjectId(id);
    const video = await videosCollection(db).findOne({ _id });
    if (!video || video.status !== 'active') return err('El video no existe o ya fue borrado.', 404);
    await markDeleted(db, _id, 'manual', by || null);
    // Si Drive falla queda pendiente y el cron lo reintenta
    await deleteFromDrive(db, { _id, fileId: video.fileId });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(`eventVideos ${action}:`, (e as Error).message);
    return err('No se pudo completar la acción con el video.', 500);
  }
});
