import { describe, it, expect, vi } from 'vitest';
import { uploadVideo, VIDEO_MAX_STALLS, type DrivePutFn, type DrivePutResult } from './uploadVideo';
import type { UploadApi } from './uploadFile';
import { UploadHttpError } from './uploadQueue';

const MB = 1024 ** 2;
const TOTAL = 40 * MB;
const noSleep = () => Promise.resolve();
const VIDEO = { _id: 'v1', fileId: 'F1' };

function fakeFile(name: string, size: number, type = 'video/mp4'): File {
  return { name, size, type, slice: (s: number, e: number) => ({ size: e - s }) as unknown as Blob } as unknown as File;
}

function fakeApi(
  attach: (n: number) => any = () => ({ video: VIDEO }),
  status: (n: number) => any = () => {
    throw new Error('consulta de estado inesperada');
  }
) {
  const calls: Array<{ path: string; body: any }> = [];
  let attaches = 0;
  let statuses = 0;
  const api: UploadApi = {
    post: async (path, body: any) => {
      calls.push({ path, body });
      if (body.action === 'start') return { sessionUrl: 'https://drive/session' };
      if (body.action === 'attach') return attach(++attaches);
      if (body.action === 'status') return status(++statuses);
      throw new Error('inesperado');
    }
  };
  return { api, calls };
}

const r = (status: number, range: string | null = null, json: any = null): DrivePutResult => ({ status, range, json });
const run = (api: UploadApi, put: DrivePutFn, extra: any = {}, file = fakeFile('v.mp4', TOTAL)) =>
  uploadVideo(file, 'evt-1', { api, put, signal: new AbortController().signal, onProgress: vi.fn(), sleep: noSleep, ...extra });

describe('uploadVideo', () => {
  it('sube en partes de 16 MiB en orden con Content-Range', async () => {
    const { api, calls } = fakeApi();
    const put = vi.fn<DrivePutFn>()
      .mockResolvedValueOnce(r(308, `bytes=0-${16 * MB - 1}`))
      .mockResolvedValueOnce(r(308, `bytes=0-${32 * MB - 1}`))
      .mockResolvedValueOnce(r(200, null, { id: 'F1' }));
    const res = await run(api, put);
    expect(put.mock.calls.map((c) => c[2])).toEqual([
      `bytes 0-16777215/41943040`,
      `bytes 16777216-33554431/41943040`,
      `bytes 33554432-41943039/41943040`
    ]);
    expect(calls[calls.length - 1]).toEqual({ path: '/api/eventVideos', body: { action: 'attach', folderId: 'evt-1', fileId: 'F1' } });
    expect(res).toBe(VIDEO);
  });

  it('corte de red: consulta el estado al servidor y sigue desde lo recibido', async () => {
    const { api, calls } = fakeApi(undefined, () => ({ offset: 20 * MB }));
    const put = vi.fn<DrivePutFn>()
      .mockResolvedValueOnce(r(308, `bytes=0-${16 * MB - 1}`))
      .mockRejectedValueOnce(new UploadHttpError(0))
      .mockResolvedValueOnce(r(308, `bytes=0-${36 * MB - 1}`))
      .mockResolvedValueOnce(r(200, null, { id: 'F1' }));
    await run(api, put);
    // El navegador nunca manda la consulta de estado (no puede leer Range)
    expect(put.mock.calls.every((c) => c[1] !== null)).toBe(true);
    expect(calls.filter((c) => c.body.action === 'status')).toEqual([
      { path: '/api/eventVideos', body: { action: 'status', sessionUrl: 'https://drive/session', size: TOTAL } }
    ]);
    expect(put.mock.calls[2][2]).toBe(`bytes 20971520-37748735/41943040`);
  });

  it('estado done: termina sin re-subir', async () => {
    const { api, calls } = fakeApi(undefined, () => ({ done: true, fileId: 'F9' }));
    const put = vi.fn<DrivePutFn>().mockRejectedValueOnce(new UploadHttpError(0));
    await run(api, put);
    expect(put).toHaveBeenCalledTimes(1);
    expect(calls[calls.length - 1].body).toEqual({ action: 'attach', folderId: 'evt-1', fileId: 'F9' });
  });

  it('308 sin Range legible: asume la parte completa', async () => {
    const { api } = fakeApi();
    const put = vi.fn<DrivePutFn>()
      .mockResolvedValueOnce(r(308, null))
      .mockResolvedValueOnce(r(308, null))
      .mockResolvedValueOnce(r(201, null, { id: 'F1' }));
    await run(api, put);
    expect(put.mock.calls[1][2]).toBe('bytes 16777216-33554431/41943040');
    expect(put.mock.calls[2][2]).toBe('bytes 33554432-41943039/41943040');
  });

  it('sin progreso tras varios cortes: se rinde', async () => {
    const { api } = fakeApi(undefined, () => ({ offset: 0 }));
    const put = vi.fn<DrivePutFn>(async () => {
      throw new UploadHttpError(0);
    });
    await expect(run(api, put)).rejects.toBeInstanceOf(UploadHttpError);
    expect(put).toHaveBeenCalledTimes(VIDEO_MAX_STALLS);
  });

  it('error no reintentable (4xx): falla enseguida con mensaje claro', async () => {
    const { api, calls } = fakeApi();
    const put = vi.fn<DrivePutFn>().mockRejectedValueOnce(new UploadHttpError(403));
    await expect(run(api, put)).rejects.toThrow(/Drive rechazó el video/);
    expect(put).toHaveBeenCalledTimes(1);
    expect(calls.some((c) => c.body.action === 'attach')).toBe(false);
  });

  it('archivo inválido no llama a la API', async () => {
    const { api, calls } = fakeApi();
    const put = vi.fn<DrivePutFn>();
    await expect(run(api, put, {}, fakeFile('a.pdf', MB, 'application/pdf'))).rejects.toThrow('Solo se pueden subir archivos de video.');
    expect(calls).toHaveLength(0);
    expect(put).not.toHaveBeenCalled();
  });

  it('cancelar corta sin attach', async () => {
    const { api, calls } = fakeApi();
    const ctrl = new AbortController();
    const put: DrivePutFn = (_u, _b, _c, _p, signal) =>
      new Promise((_res, rej) => {
        ctrl.abort();
        signal.addEventListener('abort', () => {});
        const e = new Error('abort');
        e.name = 'AbortError';
        rej(e);
      });
    await expect(run(api, put, { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.some((c) => c.body.action === 'attach')).toBe(false);
  });

  it('falla el attach: reintenta solo el attach', async () => {
    const { api, calls } = fakeApi((n) => {
      if (n === 1) throw new UploadHttpError(500);
      return { video: VIDEO };
    });
    const put = vi.fn<DrivePutFn>().mockResolvedValue(r(200, null, { id: 'F1' }));
    const res = await run(api, put, {}, fakeFile('v.mp4', 10 * MB));
    expect(res).toBe(VIDEO);
    expect(put).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.body.action === 'attach')).toHaveLength(2);
  });

  it('308 que no avanza: se rinde con un mensaje claro y un número finito de PUT', async () => {
    const { api } = fakeApi();
    const put = vi.fn<DrivePutFn>(async () => r(308, 'bytes=0-0'));
    await expect(run(api, put)).rejects.toThrow(/no avanza/);
    expect(put).toHaveBeenCalledTimes(VIDEO_MAX_STALLS + 1);
  });

  it('estado vencido (410 del servidor): mensaje claro en español', async () => {
    const { api } = fakeApi(undefined, () => {
      throw new Error('La subida venció en Drive: volvé a subir el video.');
    });
    const put = vi.fn<DrivePutFn>().mockRejectedValueOnce(new UploadHttpError(0));
    await expect(run(api, put)).rejects.toThrow('La subida de «v.mp4» venció en Drive: volvé a subir el video.');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('corte de wifi largo: la consulta al servidor falla varias veces y sigue desde lo recibido', async () => {
    const { api, calls } = fakeApi(undefined, (n) => {
      if (n <= 4) throw new UploadHttpError(0);
      return { offset: 20 * MB };
    });
    const put = vi.fn<DrivePutFn>()
      .mockRejectedValueOnce(new UploadHttpError(0))
      .mockResolvedValueOnce(r(308, `bytes=0-${36 * MB - 1}`))
      .mockResolvedValueOnce(r(200, null, { id: 'F1' }));
    const res = await run(api, put);
    expect(res).toBe(VIDEO);
    expect(calls.filter((c) => c.body.action === 'status')).toHaveLength(5);
    expect(put.mock.calls[1][2]).toBe('bytes 20971520-37748735/41943040');
  });

  it('la consulta al servidor nunca responde: se rinde tras VIDEO_MAX_STALLS fallas', async () => {
    const { api, calls } = fakeApi(undefined, () => {
      throw new UploadHttpError(503);
    });
    const put = vi.fn<DrivePutFn>().mockRejectedValueOnce(new UploadHttpError(0));
    await expect(run(api, put)).rejects.toBeInstanceOf(UploadHttpError);
    expect(calls.filter((c) => c.body.action === 'status')).toHaveLength(VIDEO_MAX_STALLS - 1);
  });

  it('Drive confirmó el archivo: avisa onSaving antes del attach', async () => {
    const order: string[] = [];
    const { api } = fakeApi(() => {
      order.push('attach');
      return { video: VIDEO };
    });
    const put = vi.fn<DrivePutFn>().mockResolvedValue(r(200, null, { id: 'F1' }));
    await run(api, put, { onSaving: () => order.push('saving') }, fakeFile('v.mp4', 10 * MB));
    expect(order).toEqual(['saving', 'attach']);
  });

  it('cancelado mientras se consultaba el estado: no registra aunque Drive diga done', async () => {
    const ctrl = new AbortController();
    const { api, calls } = fakeApi(undefined, () => {
      ctrl.abort();
      return { done: true, fileId: 'F1' };
    });
    const onSaving = vi.fn();
    const put = vi.fn<DrivePutFn>().mockRejectedValueOnce(new UploadHttpError(0));
    await expect(run(api, put, { signal: ctrl.signal, onSaving })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.some((c) => c.body.action === 'attach')).toBe(false);
    expect(onSaving).not.toHaveBeenCalled();
  });

  it('último pedazo con 308 sin Range: no lo da por completo, pregunta al servidor', async () => {
    const { api, calls } = fakeApi(undefined, () => ({ done: true, fileId: 'F1' }));
    const put = vi.fn<DrivePutFn>()
      .mockResolvedValueOnce(r(308, `bytes=0-${16 * MB - 1}`))
      .mockResolvedValueOnce(r(308, `bytes=0-${32 * MB - 1}`))
      .mockResolvedValueOnce(r(308, null));
    const res = await run(api, put);
    expect(res).toBe(VIDEO);
    expect(put).toHaveBeenCalledTimes(3);
    expect(calls.filter((c) => c.body.action === 'status')).toHaveLength(1);
  });

  it('último pedazo sin Range y el servidor dice que falta: re-sube desde lo recibido', async () => {
    const { api } = fakeApi(undefined, () => ({ offset: 36 * MB }));
    const put = vi.fn<DrivePutFn>()
      .mockResolvedValueOnce(r(308, `bytes=0-${16 * MB - 1}`))
      .mockResolvedValueOnce(r(308, `bytes=0-${32 * MB - 1}`))
      .mockResolvedValueOnce(r(308, null))
      .mockResolvedValueOnce(r(200, null, { id: 'F1' }));
    await run(api, put);
    expect(put.mock.calls[3][2]).toBe('bytes 37748736-41943039/41943040');
  });
});
