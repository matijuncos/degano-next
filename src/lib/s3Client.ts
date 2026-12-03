import { S3Client } from '@aws-sdk/client-s3';

// Cliente S3 compartido por las rutas de subida.
export const s3 = new S3Client({
  region: process.env.AWS_REGION!,
  // Sin esto el SDK mete en las URLs firmadas el checksum de un cuerpo VACÍO
  // (x-amz-checksum-crc32=AAAAAA==): hoy S3 no lo valida, pero si lo hiciera
  // fallarían todas las subidas desde el navegador
  requestChecksumCalculation: 'WHEN_REQUIRED',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!
  }
});

export const EVENTS_BUCKET = process.env.AWS_S3_EVENTS_BUCKET_NAME || 'degano-events-files';

export function publicS3Url(bucket: string, key: string): string {
  return `https://${bucket}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
}
