// Lógica pura de los videos del evento (Google Drive): vencimiento, validación y limpieza.
import { resolveFileType, isEventFolder } from './uploadRules';
import { isRental } from './eventKind';

export const MAX_EVENT_VIDEO_BYTES = 2 * 1024 ** 3;
// Múltiplo de 256 KiB, lo exige Drive para subida reanudable
export const VIDEO_CHUNK_BYTES = 16 * 1024 ** 2;
export const VIDEO_EXPIRY_MS = 72 * 60 * 60 * 1000;
export const ORPHAN_GRACE_MS = 48 * 60 * 60 * 1000;
export const DRIVE_FREE_MARGIN_BYTES = 200 * 1024 ** 2;

export type VideoDeleteReason = 'manual' | 'expired' | 'orphan' | 'rental';

export type EventVideo = {
  _id: string;
  folderId: string;
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  uploadedBy: string;
  status: 'active' | 'deleted';
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: VideoDeleteReason;
  driveDeletedAt?: string;
};

export type VideoListOp = { add: EventVideo } | { removeId: string; deletedAt: string; by?: string };

/**
 * Lista de videos después de subir/borrar uno en el navegador. `current` es la de
 * la caché SWR; si todavía no hay (la vista arrancó con los que trajo getEvent),
 * se parte de `fallback`: nunca de una lista vacía, que haría desaparecer los otros.
 */
export function mergeVideoList(
  current: EventVideo[] | undefined,
  fallback: EventVideo[] | undefined,
  op: VideoListOp
): EventVideo[] {
  const base = current ?? fallback ?? [];
  if ('add' in op) return [...base.filter((v) => v._id !== op.add._id), op.add];
  return base.map((v) =>
    v._id === op.removeId
      ? { ...v, status: 'deleted' as const, deletedAt: op.deletedAt, deleteReason: 'manual' as const, ...(op.by ? { deletedBy: op.by } : {}) }
      : v
  );
}

export type VideoEventInfo = { folderId: string; date?: unknown; endDate?: unknown; eventKind?: unknown };

const GB = 1024 ** 3;

/** Fecha válida desde string o Date; null si no se puede. */
function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number' && !(v instanceof Date)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Cuándo vence el video: 72 h después del fin del evento (o del inicio si no hay fin). null = no vence. */
export function videoExpiresAt(ev: { date?: unknown; endDate?: unknown }): Date | null {
  const base = toDate(ev.endDate) ?? toDate(ev.date);
  return base ? new Date(base.getTime() + VIDEO_EXPIRY_MS) : null;
}

export function isVideoExpired(ev: { date?: unknown; endDate?: unknown }, now: Date): boolean {
  const exp = videoExpiresAt(ev);
  return exp !== null && exp.getTime() <= now.getTime();
}

/** Mensaje en español si el archivo no sirve como video del evento; null si está bien. */
export function validateVideoFile(f: { name: string; size: number; type: string }): string | null {
  if (!Number.isFinite(f.size) || f.size <= 0) return 'El archivo está vacío.';
  if (!resolveFileType(f.name, f.type).startsWith('video/')) return 'Solo se pueden subir archivos de video.';
  if (f.size > MAX_EVENT_VIDEO_BYTES) return 'El video supera el máximo de 2 GB.';
  return null;
}

export type VideoStartPlan =
  | { ok: true; name: string; mimeType: string; size: number }
  | { ok: false; error: string; status: number };

export function planVideoStart(input: {
  folderId: unknown;
  name: unknown;
  size: unknown;
  type: unknown;
  event: VideoEventInfo | null;
  freeBytes: number | null;
  now: Date;
}): VideoStartPlan {
  const { folderId, name, size, type, event, freeBytes, now } = input;
  const fail = (error: string, status: number): VideoStartPlan => ({ ok: false, error, status });

  if (typeof folderId !== 'string' || !isEventFolder(folderId) || folderId.includes('/')) {
    return fail('Carpeta de evento inválida.', 400);
  }
  if (typeof name !== 'string' || !name.trim()) return fail('Falta el nombre del archivo.', 400);
  if (typeof size !== 'number' || !Number.isFinite(size)) return fail('Falta el tamaño del archivo.', 400);
  const fileType = typeof type === 'string' ? type : '';
  const invalid = validateVideoFile({ name, size, type: fileType });
  if (invalid) return fail(invalid, 400);

  if (event) {
    if (isRental(event)) return fail('Los alquileres no llevan videos.', 409);
    if (isVideoExpired(event, now)) {
      return fail('El evento terminó hace más de 3 días: el video se borraría enseguida.', 409);
    }
  }
  if (freeBytes !== null && size + DRIVE_FREE_MARGIN_BYTES > freeBytes) {
    const left = (Math.max(freeBytes, 0) / GB).toFixed(1);
    return fail(`No hay espacio en Drive para este video (quedan ${left} GB).`, 507);
  }
  return { ok: true, name: name.trim(), mimeType: resolveFileType(name, fileType), size };
}

export type DriveVideoFile = {
  id: string;
  name: string;
  size?: string;
  mimeType: string;
  appProperties?: Record<string, string>;
  trashed?: boolean;
};

/** Verifica contra lo que dice Drive que el archivo es un video de ESTA carpeta; idempotente si ya estaba registrado. */
export function planVideoAttach(input: {
  folderId: string;
  driveFile: DriveVideoFile | null;
  known: boolean;
}): { ok: true; size: number; alreadyThere?: true } | { ok: false; error: string } {
  const { folderId, driveFile, known } = input;
  if (!driveFile || driveFile.trashed) return { ok: false, error: 'No se encontró el video en Drive.' };
  const props = driveFile.appProperties;
  if (props?.kind !== 'event-video' || props?.folderId !== folderId) {
    return { ok: false, error: 'El archivo de Drive no pertenece a este evento.' };
  }
  const size = Number(driveFile.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: 'El video en Drive está vacío o no terminó de subirse.' };
  if (size > MAX_EVENT_VIDEO_BYTES) return { ok: false, error: 'El video supera el máximo de 2 GB.' };
  return known ? { ok: true, size, alreadyThere: true } : { ok: true, size };
}

/** Videos activos que hay que borrar: alquiler, vencido o huérfano (evento inexistente pasada la gracia de 48 h). */
export function planVideoCleanup(
  videos: EventVideo[],
  events: Map<string, VideoEventInfo>,
  now: Date
): Array<{ id: string; fileId: string; reason: Exclude<VideoDeleteReason, 'manual'> }> {
  const out: Array<{ id: string; fileId: string; reason: Exclude<VideoDeleteReason, 'manual'> }> = [];
  for (const v of videos) {
    if (v.status !== 'active') continue;
    const event = events.get(v.folderId);
    if (!event) {
      const up = toDate(v.uploadedAt);
      if (up && now.getTime() - up.getTime() > ORPHAN_GRACE_MS) out.push({ id: v._id, fileId: v.fileId, reason: 'orphan' });
    } else if (isRental(event)) {
      out.push({ id: v._id, fileId: v.fileId, reason: 'rental' });
    } else if (isVideoExpired(event, now)) {
      out.push({ id: v._id, fileId: v.fileId, reason: 'expired' });
    }
  }
  return out;
}

/** Archivos de Drive sin registro en la base y con más de 48 h (subidas que nunca se registraron). */
export function planDriveSweep(
  files: Array<{ id: string; createdTime: string }>,
  knownFileIds: Set<string>,
  now: Date
): string[] {
  return files
    .filter((f) => {
      if (knownFileIds.has(f.id)) return false;
      const created = toDate(f.createdTime);
      return created !== null && now.getTime() - created.getTime() > ORPHAN_GRACE_MS;
    })
    .map((f) => f.id);
}

/** Desde qué byte seguir según el header `Range` que confirma Drive ("bytes=0-N" → N+1). */
export function offsetFromRange(range: string | null): number {
  const m = /^bytes=0-(\d+)$/.exec(range ?? '');
  return m ? Number(m[1]) + 1 : 0;
}
