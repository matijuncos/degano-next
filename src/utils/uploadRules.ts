// Reglas de subida de archivos de eventos (Archivos y Música), compartidas por
// el navegador y el servidor. Lógica pura, testeada en uploadRules.test.ts.

/** Límite por archivo: 1 GB. */
export const MAX_FILE_BYTES = 1024 ** 3;
/** Videos: se mantiene el límite anterior hasta que se decida otra cosa. */
export const MAX_VIDEO_BYTES = 100 * 1024 ** 2;
/** Arriba de esto, el archivo se sube en partes. */
export const MULTIPART_THRESHOLD = 15 * 1024 ** 2;
export const PART_SIZE = 10 * 1024 ** 2;
export const PARALLEL_PARTS = 4;
export const MAX_ATTEMPTS = 3;
/** Vencimiento de las URLs de las partes: alcanza para 1 GB en una conexión lenta. */
export const PART_URL_EXPIRES_S = 12 * 60 * 60;
/** Vencimiento de la URL de una subida simple. */
export const SINGLE_URL_EXPIRES_S = 900;

// Tipos permitidos: imágenes (no SVG), audio, video, PDF, docs y texto.
// Bloquea SVG (XSS), HTML/JS y ejecutables.
const ALLOWED_PREFIXES = ['image/', 'audio/', 'video/'];
const ALLOWED_EXACT = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv'
]);
const BLOCKED_EXACT = new Set(['image/svg+xml']);

export const isAllowedFileType = (fileType: string): boolean => {
  if (!fileType || BLOCKED_EXACT.has(fileType)) return false;
  if (ALLOWED_EXACT.has(fileType)) return true;
  return ALLOWED_PREFIXES.some((p) => fileType.startsWith(p));
};

const TYPE_BY_EXTENSION: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  mkv: 'video/x-matroska',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv'
};

/** Tipo del archivo: el que informa el navegador o, si viene vacío, el de la extensión ('' si no se sabe). */
export function resolveFileType(name: string, type: string): string {
  // Tipo genérico (algunos sistemas mandan esto para .wav/.flac/.mkv): por extensión
  if (type && type !== 'application/octet-stream') return type;
  const ext = /\.([a-z0-9]+)$/i.exec(name || '')?.[1]?.toLowerCase();
  return (ext && TYPE_BY_EXTENSION[ext]) || '';
}

export type UploadRejection = 'too_large' | 'video_too_large' | 'type_unknown' | 'type_not_allowed' | 'empty';

/** Motivo por el que no se puede subir el archivo, o null si se puede. */
export function validateUpload(f: { name: string; size: number; type: string }): UploadRejection | null {
  const type = resolveFileType(f.name, f.type);
  if (!type) return 'type_unknown';
  if (!isAllowedFileType(type)) return 'type_not_allowed';
  if (!(f.size > 0)) return 'empty';
  if (f.size > MAX_FILE_BYTES) return 'too_large';
  if (type.startsWith('video/') && f.size > MAX_VIDEO_BYTES) return 'video_too_large';
  return null;
}

export function needsMultipart(size: number): boolean {
  return size > MULTIPART_THRESHOLD;
}

export interface PartRange {
  partNumber: number;
  start: number;
  /** exclusivo */
  end: number;
}

export function planParts(size: number, partSize = PART_SIZE): PartRange[] {
  const parts: PartRange[] = [];
  for (let start = 0, n = 1; start < size; start += partSize, n++) {
    parts.push({ partNumber: n, start, end: Math.min(start + partSize, size) });
  }
  return parts;
}

const SEGMENT = /^[A-Za-z0-9_-]+$/;

/** Carpeta de un evento (`<folderId>`) o su Música (`<folderId>/musica`). `videos/` queda reservada. */
export function isEventFolder(folder: string): boolean {
  if (typeof folder !== 'string') return false;
  const segs = folder.split('/');
  if (segs.length < 1 || segs.length > 2) return false;
  if (!segs.every((s) => SEGMENT.test(s))) return false;
  if (segs[0] === 'videos') return false;
  return segs.length === 1 || segs[1] === 'musica';
}

/** Key de un archivo dentro de la carpeta de un evento. */
export function isEventUploadKey(key: string): boolean {
  if (typeof key !== 'string') return false;
  const i = key.lastIndexOf('/');
  if (i <= 0) return false;
  const name = key.slice(i + 1);
  return name.length > 0 && isEventFolder(key.slice(0, i));
}

export type UploadErrorReason = UploadRejection | 'network' | 'expired' | 'server' | 'save' | 'aborted';

export function uploadErrorMessage(reason: UploadErrorReason, fileName: string, detail?: string): string {
  const f = `"${fileName}"`;
  const extra = detail ? `: ${detail}` : '.';
  switch (reason) {
    case 'too_large':
      return `${f} pesa más de 1 GB, el máximo permitido.`;
    case 'video_too_large':
      return `${f}: los videos pueden pesar hasta 100 MB por ahora.`;
    case 'type_unknown':
      return `${f}: no se reconoce el tipo de archivo. Probá con audio, imagen, video, PDF, Word, Excel o texto.`;
    case 'type_not_allowed':
      return `${f}: ese tipo de archivo no está permitido.`;
    case 'empty':
      return `${f} está vacío.`;
    case 'network':
      return `${f}: se cortó la conexión y no se pudo subir (reintentamos ${MAX_ATTEMPTS} veces). Revisá la conexión y volvé a intentar.`;
    case 'expired':
      return `${f}: venció el permiso de subida. Volvé a intentar.`;
    case 'save':
      return `${f} se subió pero no se pudo guardar en el evento${extra}`;
    case 'aborted':
      return `${f}: subida cancelada.`;
    case 'server':
    default:
      return `${f}: no se pudo subir${extra}`;
  }
}

/** Nombre seguro para la ruta en S3: sin barras ni caracteres de control, hasta 200 caracteres (conserva la extensión). */
export function safeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  let clean = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\/\\]/g, '-').trim();
  if (!clean) return 'archivo';
  if (clean.length > 200) {
    const ext = /\.[a-z0-9]{1,5}$/i.exec(clean)?.[0] || '';
    clean = clean.slice(0, 200 - ext.length) + ext;
  }
  return clean;
}

/** Máximo para una key ya subida (al cerrar la subida en partes): video por extensión 100 MB, el resto 1 GB. */
export function maxBytesForKey(key: string): number {
  return resolveFileType(key, '').startsWith('video/') ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
}

export type StartPlan =
  | { ok: true; fileName: string; fileType: string; fileSize: number; folder: string; partCount: number }
  | { ok: false; error: string };

/** Valida el pedido de inicio de una subida en partes (lo usa /api/uploadMultipart). */
export function planStart(body: unknown): StartPlan {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const rawName = typeof b.fileName === 'string' ? b.fileName.trim() : '';
  const fileName = rawName ? safeFileName(rawName) : '';
  const fileSize = typeof b.fileSize === 'number' ? b.fileSize : NaN;
  const folder = typeof b.folder === 'string' ? b.folder : '';
  if (!fileName || !Number.isFinite(fileSize)) return { ok: false, error: 'Faltan datos del archivo' };
  if (!isEventFolder(folder)) return { ok: false, error: 'Carpeta no válida' };
  const fileType = resolveFileType(fileName, typeof b.fileType === 'string' ? b.fileType : '');
  const rejection = validateUpload({ name: fileName, size: fileSize, type: fileType });
  if (rejection) return { ok: false, error: uploadErrorMessage(rejection, fileName) };
  if (!needsMultipart(fileSize)) return { ok: false, error: 'Archivo chico: usar la subida simple' };
  return { ok: true, fileName, fileType, fileSize, folder, partCount: planParts(fileSize).length };
}
