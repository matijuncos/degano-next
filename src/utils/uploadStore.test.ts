import { describe, it, expect, vi } from 'vitest';
import { createUploadStore, needsUpload, statusText, type PendingUpload } from './uploadStore';

const item = (id: string, status: PendingUpload['status'] = 'pending'): PendingUpload => ({
  id,
  file: { name: `${id}.wav`, size: 10 } as File,
  status,
  loaded: 0
});

describe('uploadStore', () => {
  it('guarda los pendientes por evento+lista y avisa a quien escucha', () => {
    const store = createUploadStore();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.add('e1|files', [item('a'), item('b')]);
    store.update('e1|files', 'a', { status: 'uploading', loaded: 5 });
    expect(store.get('e1|files').map((p) => [p.id, p.status, p.loaded])).toEqual([
      ['a', 'uploading', 5],
      ['b', 'pending', 0]
    ]);
    expect(store.get('e1|musicFiles')).toEqual([]);
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    store.add('e1|files', [item('c')]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('la misma referencia si no cambió nada (sin re-renders de más)', () => {
    const store = createUploadStore();
    expect(store.get('x')).toBe(store.get('x'));
    store.add('k', [item('a')]);
    const first = store.get('k');
    expect(store.get('k')).toBe(first);
  });

  it('quitar un pendiente que todavía no empezó lo cancela', () => {
    const store = createUploadStore();
    store.add('k', [item('a'), item('b')]);
    store.remove('k', 'b');
    expect(store.has('k', 'b')).toBe(false);
    expect(store.has('k', 'a')).toBe(true);
  });

  it('activo mientras alguno sube o reintenta (para el aviso al cerrar)', () => {
    const store = createUploadStore();
    store.add('k', [item('a')]);
    expect(store.anyActive()).toBe(false);
    store.update('k', 'a', { status: 'retrying' });
    expect(store.anyActive()).toBe(true);
    store.update('k', 'a', { status: 'done' });
    expect(store.anyActive()).toBe(false);
  });

  it('borra los terminados de una lista', () => {
    const store = createUploadStore();
    store.add('k', [item('a', 'done'), item('b', 'error')]);
    store.removeWhere('k', (p) => p.status === 'done');
    expect(store.get('k').map((p) => p.id)).toEqual(['b']);
  });
});

describe('needsUpload', () => {
  it('si ya se subió y solo falló el guardado, no se vuelve a subir', () => {
    expect(needsUpload(item('a'))).toBe(true);
    const saved = { url: 'u', name: 'a.wav', mimeType: 'audio/wav', uploadedAt: 'x' };
    expect(needsUpload({ ...item('a', 'error'), saved })).toBe(false);
  });
});

describe('statusText', () => {
  const MB = 1024 ** 2;
  const big = (patch: Partial<PendingUpload>): PendingUpload => ({ ...item('a'), file: { name: 'a.wav', size: 20 * MB } as File, ...patch });
  it('muestra avance y reintentos', () => {
    expect(statusText(big({ status: 'pending' }))).toBe('20 MB');
    expect(statusText(big({ status: 'uploading', loaded: 5 * MB }))).toBe('5.0 MB de 20 MB');
    expect(statusText(big({ status: 'uploading', loaded: 12 * MB, retries: 2 }))).toBe('12 MB de 20 MB · reintentando (2)');
    expect(statusText(big({ status: 'error', saved: { url: 'u', name: 'a', mimeType: 'x', uploadedAt: 'y' } }))).toBe(
      'Subido, falta guardarlo en el evento'
    );
  });
});
