// route.ts
import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { nanoid } from 'nanoid';
import { requireAuth, requirePermission } from '@/lib/requireAuth';
import { rateLimit } from '@/lib/rateLimit';
import { s3, EVENTS_BUCKET, publicS3Url } from '@/lib/s3Client';
import { isAllowedFileType, isEventFolder, safeFileName, SINGLE_URL_EXPIRES_S } from '@/utils/uploadRules';

const bucketMap: Record<string, string> = {
  equipment: process.env.AWS_S3_EQUIPMENT_BUCKET_NAME!,
  bands: process.env.AWS_S3_BANDS_BUCKET_NAME!,
  budgets: process.env.AWS_S3_BUDGETS_BUCKET_NAME!,
  events: EVENTS_BUCKET,
};

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, { key: 'uploadToS3', limit: 120, windowMs: 60_000 });
  if (limited) return limited;

  const { fileName, fileType, bucket, folder } = await req.json().catch(() => ({}));
  // Archivos de eventos: mismo permiso que subir en pantalla (hoy solo admin).
  // Los otros buckets (equipos, bandas, presupuestos, póliza) siguen igual.
  const isEvents = bucket === 'events';
  const unauth = isEvents ? await requirePermission('canUploadFiles') : await requireAuth();
  if (unauth) return unauth;

  if (!fileName || !fileType || !bucket) {
    return NextResponse.json({ error: 'Missing fileName, fileType or bucket' }, { status: 400 });
  }
  if (!bucketMap[bucket]) {
    return NextResponse.json({ error: 'Bucket no válido' }, { status: 400 });
  }
  if (!isAllowedFileType(fileType)) {
    return NextResponse.json({ error: 'Tipo de archivo no permitido' }, { status: 400 });
  }

  // Eventos: solo a la carpeta de un evento y con nombre limpio
  if (isEvents) {
    if (!folder || !isEventFolder(folder)) {
      return NextResponse.json({ error: 'Carpeta no válida' }, { status: 400 });
    }
  }

  const uniqueFileName = `${nanoid()}-${isEvents ? safeFileName(fileName) : fileName}`;
  // Si viene un folder, se usa como prefijo => "carpeta" virtual en S3.
  // Ej: <folder>/<nanoid>-archivo.pdf. Sin folder, queda en la raíz (compat).
  const key = folder ? `${folder}/${uniqueFileName}` : uniqueFileName;
  const bucketName = bucketMap[bucket];

  const command = new PutObjectCommand({
    Bucket: bucketName!,
    Key: key,
    ContentType: fileType
  });

  const signedUrl = await getSignedUrl(s3, command, { expiresIn: SINGLE_URL_EXPIRES_S });

  const publicUrl = publicS3Url(bucketName, key);

  return NextResponse.json({ signedUrl, url: publicUrl });
}
