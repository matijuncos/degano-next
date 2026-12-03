import { describe, it, expect } from 'vitest';
import { planFileAppend, overlayFileLists } from './eventFileAppend';

const file = (url: string) => ({ url, name: 'set.wav', mimeType: 'audio/wav', uploadedAt: '2026-12-03T10:00:00.000Z' });
const BUCKET = 'https://degano-events-files.s3.us-east-2.amazonaws.com';

describe('planFileAppend', () => {
  const event = { _id: 'e1', folderId: 'evt-1', files: [file(`${BUCKET}/evt-1/a-x.pdf`)] };

  it('agrega el archivo de la carpeta del evento', () => {
    const r = planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-1/b-set.wav`), folderId: 'evt-1' }, event);
    expect(r).toEqual({ ok: true, field: 'files', file: file(`${BUCKET}/evt-1/b-set.wav`), setFolderId: undefined });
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

  it('evento viejo sin carpeta: toma la del pedido', () => {
    const r = planFileAppend({ field: 'files', file: file(`${BUCKET}/evt-9/b.wav`), folderId: 'evt-9' }, { _id: 'e2' });
    expect(r).toMatchObject({ ok: true, setFolderId: 'evt-9' });
  });

  it('un alquiler no tiene archivos de Música', () => {
    const rental = { ...event, eventKind: 'alquiler' };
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
