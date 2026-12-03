import { describe, it, expect, vi } from 'vitest';
import { UploadHttpError, isRetryable, retryDelayMs, withRetry, runPool, processSequentially } from './uploadQueue';

const noSleep = () => Promise.resolve();

describe('isRetryable / retryDelayMs', () => {
  it('reintenta red, 408, 429 y 5xx; no otros 4xx ni cancelación', () => {
    expect(isRetryable(new UploadHttpError(0))).toBe(true);
    expect(isRetryable(new UploadHttpError(503))).toBe(true);
    expect(isRetryable(new UploadHttpError(429))).toBe(true);
    expect(isRetryable(new UploadHttpError(403))).toBe(false);
    const abort = new Error('x');
    abort.name = 'AbortError';
    expect(isRetryable(abort)).toBe(false);
    expect(isRetryable(new Error('cualquiera'))).toBe(false);
  });
  it('espera creciente', () => {
    expect([retryDelayMs(1), retryDelayMs(2), retryDelayMs(3)]).toEqual([1000, 3000, 6000]);
  });
});

describe('withRetry', () => {
  it('reintenta errores transitorios y termina bien', async () => {
    let calls = 0;
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new UploadHttpError(500);
        return 'ok';
      },
      { sleep }
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
  });
  it('no reintenta un 403', async () => {
    let calls = 0;
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new UploadHttpError(403);
        },
        { sleep: noSleep }
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(calls).toBe(1);
  });
  it('corta a los 3 intentos con el último error', async () => {
    let calls = 0;
    const onRetry = vi.fn();
    await expect(
      withRetry(
        async () => {
          calls++;
          throw new UploadHttpError(0);
        },
        { sleep: noSleep, onRetry }
      )
    ).rejects.toMatchObject({ status: 0 });
    expect(calls).toBe(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe('runPool', () => {
  it('nunca más de N a la vez y procesa todo', async () => {
    let active = 0;
    let max = 0;
    const done: number[] = [];
    await runPool([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (n) => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      done.push(n);
    });
    expect(max).toBe(4);
    expect(done.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
  it('ante un error no arranca más y rechaza con ese error', async () => {
    const started: number[] = [];
    await expect(
      runPool([1, 2, 3, 4, 5], 1, async (n) => {
        started.push(n);
        if (n === 2) throw new Error('falló 2');
      })
    ).rejects.toThrow('falló 2');
    expect(started).toEqual([1, 2]);
  });
  it('espera a los que estaban en curso antes de rechazar', async () => {
    let finished = false;
    await expect(
      runPool([1, 2], 2, async (n) => {
        if (n === 1) throw new Error('x');
        await new Promise((r) => setTimeout(r, 5));
        finished = true;
      })
    ).rejects.toThrow('x');
    expect(finished).toBe(true);
  });
});

describe('processSequentially', () => {
  it('si falla uno, sigue con el siguiente', async () => {
    const fn = vi.fn(async (s: string) => {
      if (s === 'b') throw new Error('b falló');
      return s.toUpperCase();
    });
    const res = await processSequentially(['a', 'b', 'c'], fn);
    expect(res.map((r) => r.ok)).toEqual([true, false, true]);
    expect(res[2]).toMatchObject({ item: 'c', ok: true, value: 'C' });
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('withRetry con cancelación', () => {
  it('cancelar durante la espera corta enseguida', async () => {
    const ctrl = new AbortController();
    let calls = 0;
    const p = withRetry(
      async () => {
        calls++;
        throw new UploadHttpError(0);
      },
      { signal: ctrl.signal }
    ).catch((e) => e.name);
    setTimeout(() => ctrl.abort(), 10);
    const started = Date.now();
    expect(await p).toBe('AbortError');
    expect(Date.now() - started).toBeLessThan(500);
    expect(calls).toBe(1);
  });
});
