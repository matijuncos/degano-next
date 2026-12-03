// Subida en partes a S3 (archivos de eventos y de Música).
// start → crea la subida y devuelve TODAS las URLs firmadas de las partes en una
// respuesta; el navegador sube las partes directo a S3 (nunca pasan por Vercel).
// complete → el servidor arma la lista de partes con ListParts (así el navegador
// no necesita leer el ETag y no hay que tocar el CORS del bucket).
// abort → cancela (al fallar o cancelar). Las que nadie cancela las borra la
// regla de ciclo de vida del bucket (subidas incompletas, 1 día).
import { NextRequest, NextResponse } from 'next/server';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  UploadPartCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { nanoid } from 'nanoid';
import { requirePermission } from '@/lib/requireAuth';
import { rateLimit } from '@/lib/rateLimit';
import { s3, EVENTS_BUCKET, publicS3Url } from '@/lib/s3Client';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { isEventUploadKey, maxBytesForKey, PART_SIZE, PART_URL_EXPIRES_S, planStart } from '@/utils/uploadRules';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

async function abortUpload(key: string, uploadId: string, token?: string) {
  try {
    await s3.send(new AbortMultipartUploadCommand({ Bucket: EVENTS_BUCKET, Key: key, UploadId: uploadId }));
  } catch (err: any) {
    if (err?.name !== 'NoSuchUpload') throw err;
    // Ya no existe la subida. Si llegó a cerrarse (el navegador no se enteró y
    // la dio por fallida), el archivo quedó en S3 sin ningún evento: se borra
    // (el bucket tiene versionado, se puede recuperar)
    const head = await s3.send(new HeadObjectCommand({ Bucket: EVENTS_BUCKET, Key: key })).catch(() => null);
    // Solo lo borra quien inició ESA subida (contraseña de un solo uso guardada
    // en el archivo al empezar) y solo si es de las últimas 24 h
    if (!head || !token || head.Metadata?.['upload-token'] !== token) return;
    if (!head.LastModified || Date.now() - head.LastModified.getTime() > 24 * 60 * 60 * 1000) return;
    // Nunca borrar un archivo que algún evento usa
    const url = publicS3Url(EVENTS_BUCKET, key);
    const db = (await clientPromise).db(DB_NAME);
    const used = await db
      .collection('events')
      .findOne({ $or: [{ 'files.url': url }, { 'musicFiles.url': url }] }, { projection: { _id: 1 } });
    if (!used) await s3.send(new DeleteObjectCommand({ Bucket: EVENTS_BUCKET, Key: key }));
  }
}

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, { key: 'uploadMultipart', limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  // Mismo permiso que subir archivos en pantalla (hoy solo admin)
  const unauth = await requirePermission('canUploadFiles');
  if (unauth) return unauth;

  const body = await req.json().catch(() => null);
  const action = body?.action;

  if (action === 'start') {
    const plan = planStart(body);
    if (!plan.ok) return bad(plan.error);
    const key = `${plan.folder}/${nanoid()}-${plan.fileName}`;
    const token = nanoid(32);
    try {
      const created = await s3.send(
        new CreateMultipartUploadCommand({
          Bucket: EVENTS_BUCKET,
          Key: key,
          ContentType: plan.fileType,
          Metadata: { 'upload-token': token }
        })
      );
      const uploadId = created.UploadId!;
      const partUrls = await Promise.all(
        Array.from({ length: plan.partCount }, (_, i) =>
          getSignedUrl(
            s3,
            new UploadPartCommand({ Bucket: EVENTS_BUCKET, Key: key, UploadId: uploadId, PartNumber: i + 1 }),
            { expiresIn: PART_URL_EXPIRES_S }
          )
        )
      );
      return NextResponse.json({
        uploadId,
        key,
        url: publicS3Url(EVENTS_BUCKET, key),
        partSize: PART_SIZE,
        fileType: plan.fileType,
        token,
        partUrls
      });
    } catch (err) {
      console.error('uploadMultipart start:', err);
      return NextResponse.json({ error: 'No se pudo iniciar la subida (S3)' }, { status: 500 });
    }
  }

  if (action === 'complete' || action === 'abort') {
    const key = typeof body?.key === 'string' ? body.key : '';
    const uploadId = typeof body?.uploadId === 'string' ? body.uploadId : '';
    if (!isEventUploadKey(key) || !uploadId) return bad('Subida no válida');

    if (action === 'abort') {
      try {
        await abortUpload(key, uploadId, typeof body?.token === 'string' ? body.token : undefined);
        return NextResponse.json({ ok: true });
      } catch (err) {
        console.error('uploadMultipart abort:', err);
        return NextResponse.json({ error: 'No se pudo cancelar la subida (S3)' }, { status: 500 });
      }
    }

    try {
      let listed;
      try {
        listed = await s3.send(
          new ListPartsCommand({ Bucket: EVENTS_BUCKET, Key: key, UploadId: uploadId, MaxParts: 1000 })
        );
      } catch (err: any) {
        // Reintento de un cierre que SÍ había funcionado (se perdió la respuesta):
        // la subida ya no existe pero el archivo sí
        if (err?.name !== 'NoSuchUpload') throw err;
        const head = await s3.send(new HeadObjectCommand({ Bucket: EVENTS_BUCKET, Key: key })).catch(() => null);
        if (head) return NextResponse.json({ url: publicS3Url(EVENTS_BUCKET, key) });
        return bad('La subida ya no existe. Volvé a subir el archivo.');
      }
      const parts = (listed.Parts || [])
        .filter((p) => p.PartNumber && p.ETag)
        .sort((a, b) => a.PartNumber! - b.PartNumber!);
      if (!parts.length) return bad('La subida no tiene partes');
      const total = parts.reduce((sum, p) => sum + (p.Size || 0), 0);
      // Límite real según la key (video 100 MB, el resto 1 GB), aunque el inicio dijera otra cosa
      if (total > maxBytesForKey(key)) {
        await abortUpload(key, uploadId);
        return bad('El archivo supera el máximo permitido.');
      }
      await s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: EVENTS_BUCKET,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.PartNumber, ETag: p.ETag })) }
        })
      );
      return NextResponse.json({ url: publicS3Url(EVENTS_BUCKET, key) });
    } catch (err) {
      console.error('uploadMultipart complete:', err);
      return NextResponse.json({ error: 'No se pudo terminar la subida (S3)' }, { status: 500 });
    }
  }

  return bad('Acción no válida');
}
