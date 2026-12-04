// Agregar UN archivo subido a la lista de un evento, en el servidor ($push).
// Mandar la lista entera desde el navegador pisaba cambios hechos mientras subía
// (otro archivo borrado, o una lista vieja después de cambiar de pestaña).
// Lógica pura, testeada en eventFileAppend.test.ts.
import { isRental } from './eventKind';
import { isEventFolder } from './uploadRules';
import { renameFile, type FileListField } from './eventScope';

export interface AppendedFile {
  url: string;
  name: string;
  mimeType: string;
  uploadedAt: string;
}

const FIELDS: FileListField[] = ['files', 'musicFiles'];

export type FileAppendPlan =
  | { ok: true; field: FileListField; file: AppendedFile; alreadyThere?: true }
  | { ok: false; error: string };

function asFile(f: any): AppendedFile | null {
  if (!f || typeof f !== 'object') return null;
  const { url, name, mimeType, uploadedAt } = f;
  if ([url, name, mimeType, uploadedAt].some((v) => typeof v !== 'string' || !v)) return null;
  return { url, name, mimeType, uploadedAt };
}

/**
 * Valida el pedido contra el evento guardado: el archivo tiene que estar en la
 * carpeta del evento en el bucket de eventos (Música, en `<carpeta>/musica/`).
 */
export function planFileAppend(
  body: { field?: unknown; file?: unknown; folderId?: unknown },
  event: Record<string, any>,
  /** Host EXACTO del bucket de eventos (el de las URLs públicas que arma el servidor) */
  bucketHost = 'degano-events-files.s3.us-east-2.amazonaws.com'
): FileAppendPlan {
  const field = body.field as FileListField;
  if (!FIELDS.includes(field)) return { ok: false, error: 'Lista de archivos no válida' };
  // Un alquiler no tiene Archivos ni Música (regla 11)
  if (isRental(event)) return { ok: false, error: 'Un alquiler no tiene archivos' };
  const file = asFile(body.file);
  if (!file) return { ok: false, error: 'Archivo no válido' };

  // La carpeta es SIEMPRE la del evento (a los eventos viejos se les asigna antes de subir)
  const folderId: string = typeof event.folderId === 'string' ? event.folderId : '';
  if (!folderId || !isEventFolder(folderId) || folderId.includes('/')) return { ok: false, error: 'El evento no tiene carpeta de archivos' };

  let url: URL;
  try {
    url = new URL(file.url);
  } catch {
    return { ok: false, error: 'Archivo no válido' };
  }
  const prefix = field === 'musicFiles' ? `/${folderId}/musica/` : `/${folderId}/`;
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== bucketHost.toLowerCase() || !url.pathname.startsWith(prefix)) {
    return { ok: false, error: 'El archivo no es de este evento' };
  }

  const already = Array.isArray(event[field]) && event[field].some((f: any) => f?.url === file.url);
  return already ? { ok: true, field, file, alreadyThere: true } : { ok: true, field, file };
}

/**
 * Nuevo evento: las listas de archivos las maneja el formulario (no cada
 * pestaña). Se aplican sobre la copia que manda cada pestaña, que puede ser vieja.
 */
export function overlayFileLists<T extends object>(data: T, lists: Partial<Record<FileListField, unknown[]>>): T {
  const keys = Object.keys(lists) as FileListField[];
  if (!keys.length) return data;
  return { ...data, ...lists };
}

export interface FinishedFile {
  field: FileListField;
  file: AppendedFile;
}

/**
 * Nuevo evento: agrega al formulario los archivos que terminaron de subirse (aunque
 * la página se haya ido y vuelto). Solo AGREGA lo que falta: nunca devuelve una
 * lista entera, así no resucita lo que se borró ni deshace un renombre.
 */
export function mergeFinishedFiles<T extends Record<string, any>>(data: T, finished: FinishedFile[]): T {
  let next: Record<string, any> = data;
  for (const { field, file } of finished) {
    const list: any[] = Array.isArray(next[field]) ? next[field] : [];
    if (list.some((f) => f?.url === file.url)) continue;
    next = { ...next, [field]: [...list, file] };
  }
  return next as T;
}

export type FileOp =
  | { op: 'append'; file: AppendedFile }
  | { op: 'remove'; url: string }
  | { op: 'rename'; url: string; name: string };

/**
 * Agregar / quitar / renombrar UN archivo de una lista. Lo usa el servidor sobre
 * la lista guardada y el navegador sobre la que muestra: aplicar la operación
 * (en vez de reemplazar la lista con la respuesta) no depende del orden en que
 * llegan las respuestas.
 */
export function applyFileOp<T extends { url: string; name: string }>(list: T[], op: FileOp): T[] {
  if (op.op === 'append') return list.some((f) => f.url === op.file.url) ? list : [...list, op.file as unknown as T];
  if (op.op === 'remove') return list.filter((f) => f.url !== op.url);
  return renameFile(list, op.url, op.name);
}

/** Nombre visible de un archivo: hasta 200 caracteres (igual en el navegador y en el servidor). */
export const MAX_FILE_NAME = 200;
export const clampFileName = (name: string) => String(name ?? '').slice(0, MAX_FILE_NAME);

/** Nuevo evento ya creado: aplica el cambio de archivo solo si el formulario es ESE evento (si no, null). */
export function applyOpToForm<T extends Record<string, any>>(form: T, eventId: string, field: FileListField, op: FileOp): T | null {
  if (!form?._id || String(form._id) !== eventId) return null;
  return { ...form, [field]: applyFileOp(Array.isArray(form[field]) ? form[field] : [], op) };
}

/**
 * Respuesta de un guardado de OTRO campo (updateEvent): las listas de archivos
 * las maneja /api/eventFiles, así que se conservan las que ya se muestran (la
 * respuesta puede ser anterior a una subida que terminó). Los videos también se
 * conservan si la respuesta no los trae.
 */
export function keepFileLists<T extends Record<string, any>>(saved: T, prev: Record<string, any> | null | undefined): T {
  if (!prev || !saved || String(prev._id) !== String(saved._id)) return saved;
  // Los videos los agrega getEvent al leer (colección aparte): updateEvent no los devuelve
  const videos = saved.videos ?? prev.videos;
  return { ...saved, files: prev.files, musicFiles: prev.musicFiles, ...(videos !== undefined ? { videos } : {}) };
}

/**
 * Sin borrador: se adopta la carpeta con archivos terminados. Si hay varias, la
 * del ÚLTIMO archivo terminado (el formulario más reciente). Las otras NO se
 * borran: si se perdió la respuesta de postEvent, una puede ser de un evento que
 * sí se creó.
 */
export function pickAbandonedFolder(
  folders: Array<{ folderId: string; finished: Array<{ file: { uploadedAt?: string } }> }>
): string | null {
  let best: string | null = null;
  let bestAt = '';
  for (const { folderId, finished } of folders) {
    const last = finished.reduce((max, f) => (f.file.uploadedAt && f.file.uploadedAt > max ? f.file.uploadedAt : max), '');
    if (best === null || last > bestAt) {
      best = folderId;
      bestAt = last;
    }
  }
  return best;
}
