import { describe, it, expect, vi } from 'vitest';
import { uploadFile, UploadFailure, xhrPut, type PutFn, type UploadApi } from './uploadFile';
import { UploadHttpError } from './uploadQueue';

const MB = 1024 ** 2;
const noSleep = () => Promise.resolve();

// Archivo falso: no reserva memoria real (un .wav de 30 MB de verdad no hace falta)
function fakeFile(name: string, size: number, type = ''): File {
  return {
    name,
    size,
    type,
    slice: (start: number, end: number) => ({ size: end - start }) as unknown as Blob
  } as unknown as File;
}

function fakeApi(overrides: Record<string, (body: any) => any> = {}) {
  const calls: Array<{ path: string; body: any }> = [];
  const api: UploadApi = {
    post: async (path, body: any) => {
      calls.push({ path, body });
      const key = path === '/api/uploadToS3' ? 'single' : body.action;
      if (overrides[key]) return overrides[key](body);
      if (key === 'single') return { signedUrl: 'https://s3/put', url: 'https://s3/evt-1/x-a.wav' };
      if (key === 'start') {
        const n = Math.ceil(body.fileSize / (10 * MB));
        return {
          uploadId: 'up-1',
          key: 'evt-1/x-big.wav',
          url: 'https://s3/evt-1/x-big.wav',
          partSize: 10 * MB,
          fileType: 'audio/wav',
          token: 'tok-1',
          partUrls: Array.from({ length: n }, (_, i) => `https://s3/part/${i + 1}`)
        };
      }
      if (key === 'complete') return { url: 'https://s3/evt-1/x-big.wav' };
      if (key === 'abort') return { ok: true };
      throw new Error('inesperado');
    }
  };
  return { api, calls };
}

const okPut: PutFn = async (_url, body, _type, onProgress) => {
  onProgress((body as any).size ?? 0);
};

function deps(api: UploadApi, put: PutFn, extra: Partial<Parameters<typeof uploadFile>[2]> = {}) {
  return { api, put, signal: new AbortController().signal, onProgress: vi.fn(), sleep: noSleep, ...extra };
}

describe('uploadFile', () => {
  it('archivo chico sin tipo: deduce audio/wav y lo usa en la firma y en el PUT', async () => {
    const { api, calls } = fakeApi();
    const put = vi.fn(okPut);
    const res = await uploadFile(fakeFile('a.wav', 1024), 'evt-1', deps(api, put));
    expect(calls[0]).toMatchObject({ path: '/api/uploadToS3', body: { fileType: 'audio/wav', bucket: 'events', folder: 'evt-1' } });
    expect(put.mock.calls[0][2]).toBe('audio/wav');
    expect(res).toMatchObject({ url: 'https://s3/evt-1/x-a.wav', name: 'a.wav', mimeType: 'audio/wav' });
  });

  it('archivo grande: start → 3 partes sin header de tipo → complete', async () => {
    const { api, calls } = fakeApi();
    const put = vi.fn(okPut);
    const onProgress = vi.fn();
    const res = await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1/musica', deps(api, put, { onProgress }));
    expect(calls.map((c) => c.body.action)).toEqual(['start', 'complete']);
    expect(calls[0].body).toMatchObject({ fileName: 'big.wav', fileType: 'audio/wav', fileSize: 30 * MB, folder: 'evt-1/musica' });
    expect(put).toHaveBeenCalledTimes(3);
    expect(put.mock.calls.every((c) => c[2] === null)).toBe(true);
    expect(res.url).toBe('https://s3/evt-1/x-big.wav');
    expect(res.mimeType).toBe('audio/wav');
    expect(onProgress).toHaveBeenLastCalledWith(30 * MB, 30 * MB);
  });

  it('una parte que se corta se reintenta y termina', async () => {
    const { api } = fakeApi();
    let failedOnce = false;
    const put: PutFn = async (url, body, type, onProgress) => {
      if (url.endsWith('/2') && !failedOnce) {
        failedOnce = true;
        onProgress(1000);
        throw new UploadHttpError(0);
      }
      return okPut(url, body, type, onProgress, new AbortController().signal);
    };
    const onRetry = vi.fn();
    const onProgress = vi.fn();
    await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', deps(api, put, { onRetry, onProgress }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    // el reintento vuelve esa parte a 0: el total nunca pasa del tamaño
    expect(Math.max(...onProgress.mock.calls.map((c) => c[0]))).toBe(30 * MB);
  });

  it('parte con 403: cancela la subida y avisa que venció el permiso', async () => {
    const { api, calls } = fakeApi();
    const put: PutFn = async (url) => {
      if (url.endsWith('/2')) throw new UploadHttpError(403);
    };
    await expect(uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', deps(api, put))).rejects.toMatchObject({
      reason: 'expired'
    });
    expect(calls.find((c) => c.body.action === 'abort')?.body).toEqual({
      action: 'abort',
      key: 'evt-1/x-big.wav',
      uploadId: 'up-1',
      token: 'tok-1'
    });
  });

  it('corte de red persistente → motivo network', async () => {
    const { api } = fakeApi();
    const put: PutFn = async () => {
      throw new UploadHttpError(0);
    };
    const err = await uploadFile(fakeFile('a.wav', 1024), 'evt-1', deps(api, put)).catch((e) => e);
    expect(err).toBeInstanceOf(UploadFailure);
    expect(err.reason).toBe('network');
    expect(err.message).toContain('a.wav');
  });

  it('tipo no permitido: no llama a la API', async () => {
    const { api, calls } = fakeApi();
    await expect(uploadFile(fakeFile('i.svg', 10, 'image/svg+xml'), 'evt-1', deps(api, okPut))).rejects.toMatchObject({
      reason: 'type_not_allowed'
    });
    expect(calls).toHaveLength(0);
  });

  it('error del servidor al iniciar: motivo server con el texto del servidor', async () => {
    const { api } = fakeApi({
      start: () => {
        throw new Error('Carpeta no válida');
      }
    });
    const err = await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', deps(api, okPut)).catch((e) => e);
    expect(err.reason).toBe('server');
    expect(err.message).toContain('Carpeta no válida');
  });

  it('cancelado: motivo aborted y cancela en S3', async () => {
    const { api, calls } = fakeApi();
    const ctrl = new AbortController();
    const put: PutFn = async () => {
      ctrl.abort();
      const e = new Error('abort');
      e.name = 'AbortError';
      throw e;
    };
    const err = await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', { ...deps(api, put), signal: ctrl.signal }).catch(
      (e) => e
    );
    expect(err.reason).toBe('aborted');
    expect(calls.some((c) => c.body.action === 'abort')).toBe(true);
  });
});

describe('uploadFile: cierre de la subida en partes', () => {
  it('si el cierre falla una vez (500), se reintenta y no se cancela', async () => {
    let completeCalls = 0;
    const { api, calls } = fakeApi({
      complete: () => {
        completeCalls++;
        if (completeCalls === 1) throw new UploadHttpError(500, 'frío');
        return { url: 'https://s3/evt-1/x-big.wav' };
      }
    });
    const res = await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', deps(api, okPut));
    expect(res.url).toBe('https://s3/evt-1/x-big.wav');
    expect(completeCalls).toBe(2);
    expect(calls.some((c) => c.body.action === 'abort')).toBe(false);
  });
});

describe('xhrPut', () => {
  it('con la señal ya cancelada, rechaza enseguida (no queda colgado)', async () => {
    class FakeXHR {
      upload: any = {};
      open() {}
      setRequestHeader() {}
      send() {}
      abort() {} // como el navegador: abortar antes de send no dispara eventos
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const ctrl = new AbortController();
    ctrl.abort();
    const result = await Promise.race([
      xhrPut('https://s3/x', {} as Blob, null, () => {}, ctrl.signal).then(
        () => 'resolvió',
        (e) => e.name
      ),
      new Promise((r) => setTimeout(() => r('colgado'), 50))
    ]);
    vi.unstubAllGlobals();
    expect(result).toBe('AbortError');
  });
});

describe('uploadFile: fallas', () => {
  it('si una parte falla del todo, corta las demás enseguida', async () => {
    const { api } = fakeApi();
    let siblingAborted = false;
    const put: PutFn = (url, _body, _type, _onProgress, signal) =>
      url.endsWith('/1')
        ? new Promise((_r, reject) =>
            signal.addEventListener('abort', () => {
              siblingAborted = true;
              const e = new Error('abort');
              e.name = 'AbortError';
              reject(e);
            })
          )
        : Promise.reject(new UploadHttpError(403));
    const err = await uploadFile(fakeFile('big.wav', 20 * MB), 'evt-1', deps(api, put)).catch((e) => e);
    expect(siblingAborted).toBe(true);
    expect(err.reason).toBe('expired'); // el motivo real, no "cancelado"
  });

  it('el pedido de permiso se reintenta si el servidor dice "demasiadas" (429)', async () => {
    let n = 0;
    const { api } = fakeApi({
      single: () => {
        n++;
        if (n === 1) throw new UploadHttpError(429, 'Demasiadas solicitudes');
        return { signedUrl: 'https://s3/put', url: 'https://s3/evt-1/x-a.wav' };
      }
    });
    const res = await uploadFile(fakeFile('a.wav', 1024), 'evt-1', deps(api, okPut));
    expect(res.url).toBe('https://s3/evt-1/x-a.wav');
    expect(n).toBe(2);
  });
});

describe('xhrPut: conexión trabada', () => {
  it('sin avance durante 60 s corta con error de red (se reintenta)', async () => {
    vi.useFakeTimers();
    let aborted = false;
    class FakeXHR {
      upload: any = {};
      onabort: any;
      onloadend: any;
      open() {}
      setRequestHeader() {}
      send() {}
      abort() {
        aborted = true;
        this.onabort?.();
        this.onloadend?.();
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const p = xhrPut('https://s3/x', {} as Blob, null, () => {}, new AbortController().signal).catch((e) => e);
    await vi.advanceTimersByTimeAsync(60_001);
    const err = await p;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    expect(aborted).toBe(true);
    expect(err).toBeInstanceOf(UploadHttpError);
    expect(err.status).toBe(0);
  });
});

describe('uploadFile: cancelar mientras arranca', () => {
  it('cancelado durante start: no sube ninguna parte y cancela en S3', async () => {
    const ctrl = new AbortController();
    const { api, calls } = fakeApi({
      start: (body) => {
        ctrl.abort(); // el usuario tocó quitar mientras arrancaba
        return {
          uploadId: 'up-1',
          key: 'evt-1/x-big.wav',
          url: 'u',
          partSize: 10 * MB,
          partUrls: Array.from({ length: Math.ceil(body.fileSize / (10 * MB)) }, (_, i) => `p/${i + 1}`)
        };
      }
    });
    const put = vi.fn(okPut);
    const err = await uploadFile(fakeFile('big.wav', 30 * MB), 'evt-1', { ...deps(api, put), signal: ctrl.signal }).catch((e) => e);
    expect(err.reason).toBe('aborted');
    expect(put).not.toHaveBeenCalled();
    expect(calls.some((c) => c.body.action === 'abort')).toBe(true);
  });
});
