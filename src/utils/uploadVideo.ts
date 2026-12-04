// Sube UN video del evento a Google Drive, directo del navegador, con el protocolo de
// subida reanudable de Drive (partes de 16 MiB). Las dependencias (API y PUT) se inyectan
// para testearlo sin navegador (uploadVideo.test.ts).
import { validateVideoFile, offsetFromRange, VIDEO_CHUNK_BYTES, type EventVideo } from './eventVideos';
import { UploadHttpError, isRetryable, retryDelayMs, withRetry } from './uploadQueue';
import { STALL_TIMEOUT_MS, type UploadApi } from './uploadFile';

export type DrivePutResult = { status: number; range: string | null; json: any };

/** PUT a la sesión de Drive. 308 = parte recibida (no es error). Rechaza UploadHttpError (0 = red, o el status si >= 400). */
export type DrivePutFn = (
  url: string,
  body: Blob | null,
  contentRange: string,
  onProgress: (loaded: number) => void,
  signal: AbortSignal
) => Promise<DrivePutResult>;

/** Fallas seguidas sin avanzar que se toleran (~34 s de esperas en total: 1+3+5×6 s). */
export const VIDEO_MAX_STALLS = 8;

const abortError = () => {
  const e = new Error('abort');
  e.name = 'AbortError';
  return e;
};

const isDone = (r: DrivePutResult) => (r.status === 200 || r.status === 201) && !!r.json?.id;

export async function uploadVideo(
  file: File,
  folderId: string,
  deps: {
    api: UploadApi;
    put: DrivePutFn;
    signal: AbortSignal;
    onProgress: (loaded: number, total: number) => void;
    onRetry?: () => void;
    sleep?: (ms: number) => Promise<void>;
  }
): Promise<EventVideo> {
  const { api, put, signal, onProgress, onRetry, sleep } = deps;
  const invalid = validateVideoFile({ name: file.name, size: file.size, type: file.type });
  if (invalid) throw new Error(invalid);

  const total = file.size;
  const retry = { sleep, signal, onRetry: () => onRetry?.() };

  const { sessionUrl } = await withRetry(
    () => api.post('/api/eventVideos', { action: 'start', folderId, name: file.name, size: total, type: file.type }),
    retry
  );

  // Espera entre intentos; cancelar la corta enseguida
  const wait = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(abortError());
      const onAbort = () => reject(abortError());
      signal.addEventListener('abort', onAbort, { once: true });
      (sleep ?? ((n: number) => new Promise<void>((r) => setTimeout(r, n))))(ms).then(
        () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        (e) => {
          signal.removeEventListener('abort', onAbort);
          reject(e);
        }
      );
    });

  let fileId: string | null = null;
  let offset = 0;
  // Fallas seguidas sin avanzar (red cortada, consulta fallida o 308 que no avanza)
  let failures = 0;
  // Después de un corte se pregunta qué recibió Drive antes de mandar otra parte
  let needStatus = false;
  while (fileId === null) {
    if (signal.aborted) throw abortError();
    const end = Math.min(offset + VIDEO_CHUNK_BYTES, total);
    const base = offset;
    const asking = needStatus;
    let res: DrivePutResult;
    try {
      res = asking
        ? await put(sessionUrl, null, `bytes */${total}`, () => {}, signal)
        : await put(
            sessionUrl,
            file.slice(offset, end),
            `bytes ${offset}-${end - 1}/${total}`,
            (loaded) => onProgress(Math.min(base + loaded, total), total),
            signal
          );
    } catch (err) {
      if (signal.aborted || (err as any)?.name === 'AbortError') throw err;
      if (!isRetryable(err)) {
        const status = (err as UploadHttpError).status;
        if (asking && (status === 404 || status === 410)) {
          throw new Error(`La subida de «${file.name}» venció en Drive: volvé a subir el video.`);
        }
        throw new Error(`Drive rechazó el video (${status ?? 'error'}). Probá de nuevo.`);
      }
      onRetry?.();
      failures++;
      if (failures >= VIDEO_MAX_STALLS) throw err;
      needStatus = true;
      await wait(retryDelayMs(failures));
      continue;
    }
    needStatus = false;
    if (isDone(res)) {
      fileId = res.json.id;
      break;
    }
    if (res.status === 308) {
      // Sin Range legible se asume la parte completa (en la consulta de estado, nada recibido)
      const next = res.range ? offsetFromRange(res.range) : asking ? 0 : end;
      if (next > offset) {
        failures = 0;
      } else if (!asking) {
        failures++;
        if (failures >= VIDEO_MAX_STALLS) {
          throw new Error(`Drive no avanza con la subida de «${file.name}». Probá de nuevo.`);
        }
        await wait(retryDelayMs(failures));
      }
      offset = next;
      onProgress(offset, total);
      continue;
    }
    throw new Error('Drive respondió algo inesperado al subir el video.');
  }

  onProgress(total, total);
  const { video } = await withRetry(() => api.post('/api/eventVideos', { action: 'attach', folderId, fileId }), retry);
  return video as EventVideo;
}

/** PUT real con XMLHttpRequest (fetch no informa el progreso de subida). */
export const xhrDrivePut: DrivePutFn = (url, body, contentRange, onProgress, signal) =>
  new Promise<DrivePutResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Range', contentRange);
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
    xhr.onload = () => {
      const s = xhr.status;
      if (s === 308 || (s >= 200 && s < 300)) {
        let json: any = null;
        try {
          json = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          json = null;
        }
        resolve({ status: s, range: xhr.getResponseHeader('Range'), json });
      } else {
        reject(new UploadHttpError(s));
      }
    };
    xhr.onerror = () => reject(new UploadHttpError(0));
    xhr.ontimeout = () => reject(new UploadHttpError(0));
    const onAbort = () => xhr.abort();
    xhr.onabort = () => {
      if (stalled) return reject(new UploadHttpError(0, 'Conexión trabada'));
      reject(abortError());
    };
    // Abortar antes de send() no dispara eventos: rechazar acá o queda colgado
    if (signal.aborted) return reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.onloadend = () => {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    watch();
    xhr.send(body);
  });
