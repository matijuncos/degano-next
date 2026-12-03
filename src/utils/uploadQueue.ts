// Cola de subida: reintentos y paralelismo. Lógica pura (sin DOM), testeada en
// uploadQueue.test.ts.
import { MAX_ATTEMPTS } from './uploadRules';

/** Error HTTP de una subida. status 0 = sin respuesta (corte de red). */
export class UploadHttpError extends Error {
  status: number;
  constructor(status: number, message?: string) {
    super(message || (status ? `HTTP ${status}` : 'Error de red'));
    this.name = 'UploadHttpError';
    this.status = status;
  }
}

export function isRetryable(err: unknown): boolean {
  if (!(err instanceof UploadHttpError)) return false;
  const s = err.status;
  return s === 0 || s === 408 || s === 429 || s >= 500;
}

/** Espera antes del reintento número `attempt` (desde 1). */
export function retryDelayMs(attempt: number): number {
  return [1000, 3000][attempt - 1] ?? 6000;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: {
    attempts?: number;
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (attempt: number, err: unknown) => void;
    /** Cancelar corta también la espera entre intentos */
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const attempts = opts.attempts ?? MAX_ATTEMPTS;
  const sleep = opts.sleep ?? defaultSleep;
  const { signal } = opts;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= attempts || !isRetryable(err) || signal?.aborted) throw err;
      opts.onRetry?.(attempt, err);
      await (signal ? abortable(sleep(retryDelayMs(attempt)), signal) : sleep(retryDelayMs(attempt)));
    }
  }
}

const abortError = () => {
  const e = new Error('abort');
  e.name = 'AbortError';
  return e;
};

/** La promesa, o AbortError apenas se cancela. */
function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * Procesa `items` con como mucho `concurrency` a la vez. Al primer error deja de
 * tomar items nuevos, espera los que están en curso y rechaza con ese error.
 */
export async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  let firstError: unknown;
  const lane = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await worker(item);
      } catch (err) {
        if (!failed) {
          failed = true;
          firstError = err;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
  if (failed) throw firstError;
}

export type SequentialResult<T, R> = { item: T; ok: true; value: R } | { item: T; ok: false; error: unknown };

/** De a uno; si uno falla, sigue con el siguiente. */
export async function processSequentially<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>
): Promise<Array<SequentialResult<T, R>>> {
  const results: Array<SequentialResult<T, R>> = [];
  for (const item of items) {
    try {
      results.push({ item, ok: true, value: await fn(item) });
    } catch (error) {
      results.push({ item, ok: false, error });
    }
  }
  return results;
}
