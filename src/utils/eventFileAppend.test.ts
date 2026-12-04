import { describe, it, expect } from 'vitest';
import {
  planFileAppend,
  overlayFileLists,
  mergeFinishedFiles,
  applyFileOp,
  applyOpToForm,
  keepFileLists,
  clampFileName,
  pickAbandonedFolder
} from './eventFileAppend';

const file = (url: string) => ({ url, name: 'set.wav', mimeType: 'audio/wav', uploadedAt: '2026-12-03T10:00:00.000Z' });
const BUCKET = 'https://degano-events-files.s3.us-east-2.amazonaws.com';

describe('planFileAppend', () => {
  const event = { _id: 'e1', folderId: 'evt-1', files: [file(`${BUCKET}/evt-1/a-x.pdf`)] };

  it('agrega el archivo de la carpeta del evento', () => {
    const r = planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-1/b-set.wav`), folderId: 'evt-1' }, event);
    expect(r).toEqual({ ok: true, field: 'files', file: file(`${BUCKET}/evt-1/b-set.wav`) });
  });

  it('música: solo de la subcarpeta musica', () => {
    expect(planFileAppend({ field: 'musicFiles', file: file(`${BUCKET}/evt-1/musica/b-s.wav`), folderId: 'evt-1' }, event).ok).toBe(true);
    expect(planFileAppend({ field: 'musicFiles', file: file(`${BUCKET}/evt-1/b-s.wav`), folderId: 'evt-1' }, event).ok).toBe(false);
  });

  it('rechaza archivos de otra carpeta, otra carpeta del evento o campos no válidos', () => {
    expect(planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-2/b.wav`), folderId: 'evt-2' }, event).ok).toBe(false);
    expect(planFileAppend({ field: 'files', file: file('https://otro.com/evt-1/b.wav'), folderId: 'evt-1' }, event).ok).toBe(false);
    // dominio parecido pero de otro sitio
    expect(
      planFileAppend({ field: 'files', file: file('https://degano-events-files.s3.evil.com/evt-1/b.wav'), folderId: 'evt-1' }, event).ok
    ).toBe(false);
    expect(planFileAppend({ field: 'equipment', file: file(`${BUCKET}/evt-1/b.wav`), folderId: 'evt-1' }, event).ok).toBe(false);
    expect(planFileAppend({ field: 'files', file: { url: `${BUCKET}/evt-1/b.wav` }, folderId: 'evt-1' }, event).ok).toBe(false);
  });

  it('evento sin carpeta: no se acepta (la carpeta se asigna antes de subir)', () => {
    const r = planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-9/b.wav`), folderId: 'evt-9' }, { _id: 'e2' });
    expect(r.ok).toBe(false);
  });

  it('un alquiler no tiene archivos (ni Archivos ni Música)', () => {
    const rental = { ...event, eventKind: 'alquiler' };
    expect(planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-1/b.wav`), folderId: 'evt-1' }, rental).ok).toBe(false);
    expect(planFileAppend({ field: 'musicFiles', file: file(`${BUCKET}/evt-1/musica/b.wav`), folderId: 'evt-1' }, rental).ok).toBe(false);
  });

  it('no duplica un archivo que ya está', () => {
    const r = planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-1/a-x.pdf`), folderId: 'evt-1' }, event);
    expect(r).toMatchObject({ ok: true, alreadyThere: true });
  });
});

describe('overlayFileLists', () => {
  it('las listas de archivos del formulario mandan sobre la copia de cada pestaña', () => {
    const stale = { type: 'Boda', clientName: 'Nuevo', files: [], musicFiles: [], folderId: 'evt-1' };
    const next = overlayFileLists(stale, { files: [file('u1')] });
    expect(next).toEqual({ ...stale, files: [file('u1')] });
    expect(overlayFileLists(stale, {})).toBe(stale);
  });
});

describe('mergeFinishedFiles', () => {
  const base = { type: 'Boda', folderId: 'evt-1', files: [file('a')], musicFiles: [] as any[] };
  it('agrega los terminados que faltan, una sola vez', () => {
    const r = mergeFinishedFiles(base, [
      { field: 'files', file: file('b') },
      { field: 'musicFiles', file: file('m') },
      { field: 'files', file: file('a') }
    ]);
    expect(r.files.map((f: any) => f.url)).toEqual(['a', 'b']);
    expect(r.musicFiles.map((f: any) => f.url)).toEqual(['m']);
    expect(r.type).toBe('Boda');
  });
  it('sin nada nuevo: el mismo objeto', () => {
    expect(mergeFinishedFiles(base, [])).toBe(base);
    expect(mergeFinishedFiles(base, [{ field: 'files', file: file('a') }])).toBe(base);
  });
  it('no resucita lo borrado: solo agrega lo que llega', () => {
    const withoutA = { ...base, files: [] };
    expect(mergeFinishedFiles(withoutA, [{ field: 'files', file: file('b') }]).files.map((f: any) => f.url)).toEqual(['b']);
  });
});

describe('applyFileOp', () => {
  const list = [file('a'), file('b')];
  it('quita por url', () => {
    expect(applyFileOp(list, { op: 'remove', url: 'a' }).map((f) => f.url)).toEqual(['b']);
  });
  it('renombra conservando la extensión', () => {
    const r = applyFileOp([{ ...file('a'), name: 'set.wav' }], { op: 'rename', url: 'a', name: 'final' });
    expect(r[0].name).toBe('final.wav');
  });
});

describe('applyFileOp: agregar', () => {
  it('agrega si falta (orden de respuestas no importa)', () => {
    const list = [file('a')];
    expect(applyFileOp(list, { op: 'append', file: file('b') }).map((f) => f.url)).toEqual(['a', 'b']);
    expect(applyFileOp(list, { op: 'append', file: file('a') })).toBe(list);
  });
  it('quitar y agregar en cualquier orden dan lo mismo', () => {
    const list = [file('a'), file('b')];
    const x = applyFileOp(applyFileOp(list, { op: 'append', file: file('c') }), { op: 'remove', url: 'b' });
    const y = applyFileOp(applyFileOp(list, { op: 'remove', url: 'b' }), { op: 'append', file: file('c') });
    expect(x.map((f) => f.url)).toEqual(y.map((f) => f.url));
  });
});

describe('applyOpToForm', () => {
  it('solo si el formulario es ESE evento ya creado', () => {
    const form = { _id: 'e1', files: [file('a')] };
    expect(applyOpToForm(form, 'e1', 'files', { op: 'append', file: file('b') })?.files.map((f: any) => f.url)).toEqual(['a', 'b']);
    expect(applyOpToForm(form, 'otro', 'files', { op: 'append', file: file('b') })).toBeNull();
    expect(applyOpToForm({ files: [] }, 'e1', 'files', { op: 'append', file: file('b') })).toBeNull();
  });
});

describe('keepFileLists', () => {
  it('un guardado de otro campo no reemplaza las listas de archivos que se muestran', () => {
    const prev = { _id: 'e1', type: 'Boda', files: [file('a'), file('nuevo')], musicFiles: [] };
    const saved = { _id: 'e1', type: 'Fiesta', files: [file('a')], musicFiles: [] };
    expect(keepFileLists(saved, prev)).toEqual({ ...saved, files: prev.files, musicFiles: prev.musicFiles });
    expect(keepFileLists(saved, { _id: 'otro', files: [] })).toBe(saved);
    expect(keepFileLists(saved, null)).toBe(saved);
  });

  it('conserva los videos (la respuesta de updateEvent no los trae)', () => {
    const videos = [{ _id: 'v1', status: 'active' }];
    const prev = { _id: 'e1', files: [], musicFiles: [], videos };
    const saved: Record<string, any> = { _id: 'e1', type: 'Fiesta', files: [], musicFiles: [] };
    expect(keepFileLists(saved, prev).videos).toBe(videos);
    // Si la respuesta sí los trae y antes no había, quedan los de la respuesta
    const withVideos = { ...saved, videos };
    expect(keepFileLists(withVideos, { _id: 'e1' }).videos).toBe(videos);
    expect('videos' in keepFileLists(saved, { _id: 'e1' })).toBe(false);
  });
});

describe('clampFileName / pickAbandonedFolder', () => {
  it('nombre hasta 200', () => {
    expect(clampFileName('a'.repeat(250))).toHaveLength(200);
    expect(clampFileName('corto')).toBe('corto');
  });
  const at = (iso: string) => ({ file: { uploadedAt: iso } });
  it('sin carpetas no adopta nada; con una, esa', () => {
    expect(pickAbandonedFolder([])).toBeNull();
    expect(pickAbandonedFolder([{ folderId: 'evt-1', finished: [at('2026-12-03T10:00:00.000Z')] }])).toBe('evt-1');
  });
  it('con varias adopta la del último archivo terminado (antes no adoptaba ninguna y quedaban sin evento)', () => {
    expect(
      pickAbandonedFolder([
        { folderId: 'evt-1', finished: [at('2026-12-03T10:00:00.000Z'), at('2026-12-03T12:00:00.000Z')] },
        { folderId: 'evt-2', finished: [at('2026-12-03T11:00:00.000Z')] }
      ])
    ).toBe('evt-1');
  });
});
