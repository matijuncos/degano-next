// route.ts
import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { nanoid } from 'nanoid';
import { requireAuth } from '@/lib/requireAuth';
import { rateLimit } from '@/lib/rateLimit';
import { s3, EVENTS_BUCKET, publicS3Url } from '@/lib/s3Client';
import { isAllowedFileType, SINGLE_URL_EXPIRES_S } from '@/utils/uploadRules';

const bucketMap: Record<string, string> = {
  equipment: process.env.AWS_S3_EQUIPMENT_BUCKET_NAME!,
  bands: process.env.AWS_S3_BANDS_BUCKET_NAME!,
  budgets: process.env.AWS_S3_BUDGETS_BUCKET_NAME!,
  events: EVENTS_BUCKET,
};

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, { key: 'uploadToS3', limit: 40, windowMs: 60_000 });
  if (limited) return limited;

  const unauth = await requireAuth();
  if (unauth) return unauth;

  const { fileName, fileType, bucket, folder } = await req.json();

  if (!fileName || !fileType || !bucket) {
    return NextResponse.json({ error: 'Missing fileName, fileType or bucket' }, { status: 400 });
  }
  if (!bucketMap[bucket]) {
    return NextResponse.json({ error: 'Bucket no válido' }, { status: 400 });
  }
  if (!isAllowedFileType(fileType)) {
    return NextResponse.json({ error: 'Tipo de archivo no permitido' }, { status: 400 });
  }

  const uniqueFileName = `${nanoid()}-${fileName}`;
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
