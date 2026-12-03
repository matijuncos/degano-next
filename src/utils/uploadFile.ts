// Sube UN archivo de un evento a S3: en una request si es chico, en partes si es
// grande (4 a la vez, reintento por parte). Las dependencias (API y PUT) se
// inyectan para poder testearlo sin navegador (uploadFile.test.ts).
import {
  MAX_FILE_BYTES,
  PARALLEL_PARTS,
  needsMultipart,
  planParts,
  resolveFileType,
  uploadErrorMessage,
  validateUpload,
  type UploadErrorReason
} from './uploadRules';
import { UploadHttpError, runPool, withRetry } from './uploadQueue';

/** PUT directo a S3. Rechaza con UploadHttpError (status 0 = red). contentType null = sin header. */
export type PutFn = (
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
  signal: AbortSignal
) => Promise<void>;

/** POST JSON a la app. Rechaza con Error(mensaje del servidor); status >= 500 → UploadHttpError. */
export type UploadApi = { post: (path: string, body: object) => Promise<any> };

export interface UploadedFile {
  url: string;
  name: string;
  mimeType: string;
  uploadedAt: string;
}

export class UploadFailure extends Error {
  reason: UploadErrorReason;
  constructor(reason: UploadErrorReason, fileName: string, detail?: string) {
    super(uploadErrorMessage(reason, fileName, detail));
    this.name = 'UploadFailure';
    this.reason = reason;
  }
}

const isAbort = (err: unknown) => (err as any)?.name === 'AbortError';

/** Traduce cualquier error a un motivo para la persona. */
function toFailure(err: unknown, fileName: string, signal: AbortSignal): UploadFailure {
  if (err instanceof UploadFailure) return err;
  if (signal.aborted || isAbort(err)) return new UploadFailure('aborted', fileName);
  if (err instanceof UploadHttpError) {
    if (err.status === 0) return new UploadFailure('network', fileName);
    if (err.status === 403) return new UploadFailure('expired', fileName);
    return new UploadFailure('server', fileName, err.message);
  }
  return new UploadFailure('server', fileName, (err as Error)?.message);
}

export async function uploadFile(
  file: File,
  folder: string,
  deps: {
    api: UploadApi;
    put: PutFn;
    signal: AbortSignal;
    onProgress: (loaded: number, total: number) => void;
    onRetry?: () => void;
    sleep?: (ms: number) => Promise<void>;
  }
): Promise<UploadedFile> {
  const { api, put, signal, onProgress, onRetry, sleep } = deps;
  const rejection = validateUpload({ name: file.name, size: file.size, type: file.type });
  if (rejection) throw new UploadFailure(rejection, file.name);
  const fileType = resolveFileType(file.name, file.type);
  const total = file.size;
  const retry = { sleep, signal, onRetry: () => onRetry?.() };
  const done = (url: string, mimeType: string): UploadedFile => {
    onProgress(total, total);
    return { url, name: file.name, mimeType, uploadedAt: new Date().toISOString() };
  };

  // Chico: una sola request
  if (!needsMultipart(total)) {
    try {
      const { signedUrl, url } = await withRetry(
        () => api.post('/api/uploadToS3', { fileName: file.name, fileType, bucket: 'events', folder }),
        retry
      );
      await withRetry(() => put(signedUrl, file, fileType, (loaded) => onProgress(loaded, total), signal), retry);
      return done(url, fileType);
    } catch (err) {
      throw toFailure(err, file.name, signal);
    }
  }

  // Grande: en partes
  let started: { uploadId: string; key: string; url: string; fileType?: string; token?: string; partUrls: string[] };
  try {
    started = await withRetry(
      () => api.post('/api/uploadMultipart', { action: 'start', fileName: file.name, fileType, fileSize: total, folder }),
      retry
    );
  } catch (err) {
    throw toFailure(err, file.name, signal);
  }

  // Lo cancelaron mientras arrancaba: no subir nada
  if (signal.aborted) {
    api.post('/api/uploadMultipart', { action: 'abort', key: started.key, uploadId: started.uploadId, token: started.token }).catch(() => {});
    throw new UploadFailure('aborted', file.name);
  }

  const parts = planParts(total);
  if (started.partUrls?.length !== parts.length || total > MAX_FILE_BYTES) {
    api.post('/api/uploadMultipart', { action: 'abort', key: started.key, uploadId: started.uploadId, token: started.token }).catch(() => {});
    throw new UploadFailure('server', file.name, 'la subida no coincide con el archivo');
  }

  // Progreso: lo subido de cada parte (un reintento vuelve esa parte a 0)
  const loadedByPart = new Map<number, number>();
  const report = () => {
    let sum = 0;
    loadedByPart.forEach((v) => (sum += v));
    onProgress(Math.min(sum, total), total);
  };

  // Si una parte falla del todo, se cortan las demás (no siguen subiendo en vano)
  const partsCtrl = new AbortController();
  const stopParts = () => partsCtrl.abort();
  signal.addEventListener('abort', stopParts, { once: true });

  try {
    await runPool(parts, PARALLEL_PARTS, (part) =>
      withRetry(() => {
        if (partsCtrl.signal.aborted) {
          const e = new Error('abort');
          e.name = 'AbortError';
          throw e;
        }
        loadedByPart.set(part.partNumber, 0);
        report();
        return put(
          started.partUrls[part.partNumber - 1],
          file.slice(part.start, part.end),
          null,
          (loaded) => {
            loadedByPart.set(part.partNumber, Math.min(loaded, part.end - part.start));
            report();
          },
          partsCtrl.signal
        );
      }, { ...retry, signal: partsCtrl.signal }).catch((err) => {
        stopParts();
        throw err;
      })
    );
    // El cierre también se reintenta (un 500 de arranque en frío no tira 1 GB subido)
    const { url } = await withRetry(
      () => api.post('/api/uploadMultipart', { action: 'complete', key: started.key, uploadId: started.uploadId }),
      retry
    );
    return done(url || started.url, started.fileType || fileType);
  } catch (err) {
    // Cancelar en S3 para no dejar partes cobrando (sin esperar: el motivo importa más)
    api.post('/api/uploadMultipart', { action: 'abort', key: started.key, uploadId: started.uploadId, token: started.token }).catch(() => {});
    throw toFailure(err, file.name, signal);
  } finally {
    signal.removeEventListener('abort', stopParts);
  }
}

/** Sin ningún avance durante este tiempo, la conexión se da por trabada (y se reintenta). */
export const STALL_TIMEOUT_MS = 60_000;

/** PUT real con XMLHttpRequest (fetch no informa el progreso de subida). */
export const xhrPut: PutFn = (url, body, contentType, onProgress, signal) =>
  new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (contentType) xhr.setRequestHeader('Content-Type', contentType);
    // Conexión trabada: sin avance durante STALL_TIMEOUT_MS → error de red (se reintenta)
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, STALL_TIMEOUT_MS);
    };
    xhr.upload.onprogress = (e) => {
      watch();
      onProgress(e.loaded);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadHttpError(xhr.status)));
    xhr.onerror = () => reject(new UploadHttpError(0));
    xhr.ontimeout = () => reject(new UploadHttpError(0));
    const onAbort = () => xhr.abort();
    xhr.onabort = () => {
      if (stalled) return reject(new UploadHttpError(0, 'Conexión trabada'));
      const e = new Error('abort');
      e.name = 'AbortError';
      reject(e);
    };
    // Abortar antes de send() no dispara eventos: rechazar acá o queda colgado
    if (signal.aborted) {
      const e = new Error('abort');
      e.name = 'AbortError';
      return reject(e);
    }
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.onloadend = () => {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    watch();
    xhr.send(body);
  });

/** POST JSON real a la app: valida res.ok y devuelve el error real del servidor. */
export const jsonApi: UploadApi = {
  post: async (path, body) => {
    let res: Response;
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch {
      throw new UploadHttpError(0);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error || `Error ${res.status}`;
      if (res.status >= 500 || res.status === 429) throw new UploadHttpError(res.status, msg);
      throw new Error(msg);
    }
    return data;
  }
};
