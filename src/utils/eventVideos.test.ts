import { test, expect } from 'vitest';
import {
  videoExpiresAt, isVideoExpired, validateVideoFile, planVideoStart,
  planVideoAttach, planVideoCleanup, planDriveSweep, offsetFromRange, mergeVideoList, reconcileVideoLists, driveFileBelongsToDb, planDriveDelete, isDriveUploadSessionUrl, cancelUploadOutcome, mapDriveStatusResponse, videoExpiryText, arDdMm, type EventVideo
} from './eventVideos';

const NOW = new Date('2026-12-10T12:00:00Z');
const ev = (endDate: unknown, extra = {}) => ({ folderId: 'evt-a', date: '2026-12-01T20:00:00.000Z', endDate, ...extra });

test('vence 72 h después del fin (string o Date)', () => {
  expect(videoExpiresAt(ev('2026-12-07T04:00:00.000Z'))!.toISOString()).toBe('2026-12-10T04:00:00.000Z');
  expect(videoExpiresAt(ev(new Date('2026-12-07T04:00:00.000Z')))!.toISOString()).toBe('2026-12-10T04:00:00.000Z');
});
test('sin endDate usa date; fechas rotas → null y no vence', () => {
  expect(videoExpiresAt({ date: '2026-12-01T20:00:00.000Z' })!.toISOString()).toBe('2026-12-04T20:00:00.000Z');
  expect(videoExpiresAt({ date: 'x', endDate: null })).toBeNull();
  expect(isVideoExpired({ date: 'x' }, NOW)).toBe(false);
});
test('vence con la MÁS TARDE de date y endDate (endDate anterior a date no borra antes)', () => {
  expect(videoExpiresAt({ date: '2026-12-07T04:00:00.000Z', endDate: '2026-12-01T00:00:00.000Z' })!.toISOString()).toBe('2026-12-10T04:00:00.000Z');
  expect(videoExpiresAt({ date: '2026-12-01T00:00:00.000Z', endDate: 'roto' })!.toISOString()).toBe('2026-12-04T00:00:00.000Z');
  expect(isVideoExpired({ date: '2026-12-09T00:00:00.000Z', endDate: '2026-12-01T00:00:00.000Z' }, NOW)).toBe(false);
});
test('cambiar la fecha mueve el vencimiento', () => {
  expect(isVideoExpired(ev('2026-12-07T04:00:00.000Z'), NOW)).toBe(true);
  expect(isVideoExpired(ev('2026-12-08T04:00:00.000Z'), NOW)).toBe(false);
});
test('validateVideoFile: solo video, hasta 2 GB, tipo por extensión si viene vacío', () => {
  expect(validateVideoFile({ name: 'a.mp4', size: 2 * 1024 ** 3, type: 'video/mp4' })).toBeNull();
  expect(validateVideoFile({ name: 'a.mov', size: 10, type: '' })).toBeNull();
  expect(validateVideoFile({ name: 'a.mp4', size: 2 * 1024 ** 3 + 1, type: 'video/mp4' })).toMatch(/2 GB/);
  expect(validateVideoFile({ name: 'a.pdf', size: 10, type: 'application/pdf' })).toMatch(/video/);
  expect(validateVideoFile({ name: 'a.mp4', size: 0, type: 'video/mp4' })).toMatch(/vacío/);
});
test('planVideoStart: Drive lleno corta antes de subir', () => {
  const base = { folderId: 'evt-a', name: 'a.mp4', size: 1024 ** 3, type: 'video/mp4', event: null, now: NOW };
  expect(planVideoStart({ ...base, freeBytes: 1024 ** 3 + 100 * 1024 ** 2 })).toMatchObject({ ok: false, status: 507 });
  expect(planVideoStart({ ...base, freeBytes: 5 * 1024 ** 3 })).toMatchObject({ ok: true, mimeType: 'video/mp4' });
});
test('planVideoStart: carpeta inválida, alquiler y evento vencido', () => {
  const base = { name: 'a.mp4', size: 10, type: 'video/mp4', freeBytes: 1e12, now: NOW };
  expect(planVideoStart({ ...base, folderId: 'videos/x', event: null })).toMatchObject({ ok: false, status: 400 });
  expect(planVideoStart({ ...base, folderId: 'evt-a', event: ev('2026-12-20T00:00:00Z', { eventKind: 'alquiler' }) })).toMatchObject({ ok: false });
  expect(planVideoStart({ ...base, folderId: 'evt-a', event: ev('2026-12-06T00:00:00Z') })).toMatchObject({ ok: false, error: expect.stringMatching(/3 días/) });
});
test('planVideoAttach: verifica marca, tamaño y es idempotente', () => {
  const f = { id: 'f1', name: 'a.mp4', size: '100', mimeType: 'video/mp4', appProperties: { kind: 'event-video', folderId: 'evt-a', db: 'qa' } };
  const base = { folderId: 'evt-a', dbName: 'qa', known: false };
  expect(planVideoAttach({ ...base, driveFile: f })).toEqual({ ok: true, size: 100 });
  expect(planVideoAttach({ ...base, driveFile: f, known: true })).toEqual({ ok: true, size: 100, alreadyThere: true });
  expect(planVideoAttach({ ...base, folderId: 'evt-b', driveFile: f }).ok).toBe(false);
  expect(planVideoAttach({ ...base, driveFile: { ...f, size: String(2 * 1024 ** 3 + 1) } }).ok).toBe(false);
  expect(planVideoAttach({ ...base, driveFile: null }).ok).toBe(false);
});
test('planVideoAttach: rechaza un archivo de Drive de OTRA base (QA/prod comparten Drive)', () => {
  const f = { id: 'f1', name: 'a.mp4', size: '100', mimeType: 'video/mp4', appProperties: { kind: 'event-video', folderId: 'evt-a', db: 'prod' } };
  expect(planVideoAttach({ folderId: 'evt-a', dbName: 'qa', driveFile: f, known: false }).ok).toBe(false);
  const { db: _db, ...noDb } = f.appProperties;
  expect(planVideoAttach({ folderId: 'evt-a', dbName: 'qa', driveFile: { ...f, appProperties: noDb }, known: false }).ok).toBe(false);
});
test('driveFileBelongsToDb: solo videos de evento marcados con esta base', () => {
  expect(driveFileBelongsToDb({ appProperties: { kind: 'event-video', db: 'qa' } }, 'qa')).toBe(true);
  expect(driveFileBelongsToDb({ appProperties: { kind: 'event-video', db: 'prod' } }, 'qa')).toBe(false);
  expect(driveFileBelongsToDb({ appProperties: { kind: 'event-video' } }, 'qa')).toBe(false);
  expect(driveFileBelongsToDb({ appProperties: { kind: 'otro', db: 'qa' } }, 'qa')).toBe(false);
  expect(driveFileBelongsToDb({}, 'qa')).toBe(false);
  expect(driveFileBelongsToDb(null, 'qa')).toBe(false);
});
test('planDriveDelete: ya no está → gone; de otra base → skip; de esta base → delete', () => {
  expect(planDriveDelete(null, 'qa')).toBe('gone');
  expect(planDriveDelete({ appProperties: { kind: 'event-video', db: 'prod' } }, 'qa')).toBe('skip');
  expect(planDriveDelete({ appProperties: { kind: 'event-video', db: 'qa' } }, 'qa')).toBe('delete');
});
test('planVideoCleanup: vencido, alquiler, huérfano con gracia de 48 h', () => {
  const v = (id: string, folderId: string, uploadedAt: string) =>
    ({ _id: id, fileId: 'F' + id, folderId, uploadedAt, status: 'active' }) as EventVideo;
  const events = new Map([
    ['evt-old', ev('2026-12-06T00:00:00Z', { folderId: 'evt-old' })],
    ['evt-new', ev('2026-12-20T00:00:00Z', { folderId: 'evt-new' })],
    ['evt-rent', ev('2026-12-20T00:00:00Z', { folderId: 'evt-rent', eventKind: 'alquiler' })]
  ]);
  const out = planVideoCleanup(
    [v('1', 'evt-old', '2026-12-01T00:00:00Z'), v('2', 'evt-new', '2026-12-01T00:00:00Z'), v('3', 'evt-rent', '2026-12-09T00:00:00Z'),
     v('4', 'evt-gone', '2026-12-08T13:00:00Z'), v('5', 'evt-gone', '2026-12-08T11:00:00Z')],
    events, NOW);
  expect(out).toEqual([
    { id: '1', fileId: 'F1', reason: 'expired' },
    { id: '3', fileId: 'F3', reason: 'rental' },
    { id: '5', fileId: 'F5', reason: 'orphan' }
  ]);
});
test('planDriveSweep: desconocidos con más de 48 h, solo de esta base', () => {
  const mine = { kind: 'event-video', db: 'qa' };
  expect(planDriveSweep(
    [{ id: 'a', createdTime: '2026-12-01T00:00:00Z', appProperties: mine },
     { id: 'b', createdTime: '2026-12-10T00:00:00Z', appProperties: mine },
     { id: 'c', createdTime: '2026-12-01T00:00:00Z', appProperties: mine },
     { id: 'd', createdTime: '2026-12-01T00:00:00Z', appProperties: { kind: 'event-video', db: 'prod' } },
     { id: 'e', createdTime: '2026-12-01T00:00:00Z', appProperties: { kind: 'event-video' } }],
    new Set(['c']), NOW, 'qa')).toEqual(['a']);
});
test('offsetFromRange', () => {
  expect(offsetFromRange('bytes=0-16777215')).toBe(16777216);
  expect(offsetFromRange(null)).toBe(0);
  expect(offsetFromRange('basura')).toBe(0);
});

const vid = (id: string, extra: Partial<EventVideo> = {}): EventVideo => ({
  _id: id, folderId: 'evt-a', fileId: `f-${id}`, name: `${id}.mp4`, size: 10, mimeType: 'video/mp4',
  uploadedAt: '2026-12-01T10:00:00.000Z', uploadedBy: 'x', status: 'active', ...extra
});

test('mergeVideoList: agregar sin caché conserva los que ya se mostraban (fallback)', () => {
  const r = mergeVideoList(undefined, [vid('a'), vid('b')], { add: vid('c') });
  expect(r.map((v) => v._id)).toEqual(['a', 'b', 'c']);
});
test('mergeVideoList: el fallback solo se usa sin caché (la lista del servidor la reconcilia reconcileVideoLists)', () => {
  expect(mergeVideoList([vid('a')], [vid('a'), vid('b')], { add: vid('c') }).map((v) => v._id)).toEqual(['a', 'c']);
});
test('mergeVideoList: agregar es idempotente por _id (reemplaza)', () => {
  const r = mergeVideoList([vid('a'), vid('b')], undefined, { add: vid('a', { name: 'nuevo.mp4' }) });
  expect(r.map((v) => v._id)).toEqual(['b', 'a']);
  expect(r.find((v) => v._id === 'a')!.name).toBe('nuevo.mp4');
});
test('mergeVideoList: borrar marca borrado y conserva los otros (también desde el fallback)', () => {
  const r = mergeVideoList(undefined, [vid('a'), vid('b')], { removeId: 'a', deletedAt: '2026-12-02T00:00:00.000Z', by: 'u1' });
  expect(r).toHaveLength(2);
  expect(r[0]).toMatchObject({ _id: 'a', status: 'deleted', deletedAt: '2026-12-02T00:00:00.000Z', deleteReason: 'manual', deletedBy: 'u1' });
  expect(r[1]).toEqual(vid('b'));
  expect(mergeVideoList(undefined, undefined, { removeId: 'a', deletedAt: 'x' })).toEqual([]);
});

test('reconcileVideoLists: el registro del servidor gana (borrado por el cron o por otro)', () => {
  const r = reconcileVideoLists([vid('a'), vid('b')], [vid('a', { status: 'deleted', deletedAt: '2026-12-04T09:00:00.000Z', deleteReason: 'expired' }), vid('b')]);
  expect(r.find((v) => v._id === 'a')).toMatchObject({ status: 'deleted', deleteReason: 'expired' });
  expect(r).toHaveLength(2);
});
test('reconcileVideoLists: conserva un activo de la caché que el servidor todavía no trae (subida recién terminada)', () => {
  const r = reconcileVideoLists([vid('a'), vid('new', { uploadedAt: '2026-12-03T10:00:00.000Z' })], [vid('a')]);
  expect(r.map((v) => v._id)).toEqual(['a', 'new']);
});
test('reconcileVideoLists: no conserva un borrado que solo está en caché; agrega los nuevos del servidor; ordena por uploadedAt', () => {
  const r = reconcileVideoLists(
    [vid('x', { status: 'deleted', uploadedAt: '2026-12-01T00:00:00.000Z' }), vid('c', { uploadedAt: '2026-12-03T00:00:00.000Z' })],
    [vid('b', { uploadedAt: '2026-12-02T00:00:00.000Z' }), vid('a', { uploadedAt: '2026-12-01T00:00:00.000Z' })]
  );
  expect(r.map((v) => v._id)).toEqual(['a', 'b', 'c']);
});
test('reconcileVideoLists: sin caché = lista del servidor', () => {
  expect(reconcileVideoLists(undefined, [vid('a')])).toEqual([vid('a')]);
});
test('reconcileVideoLists: borrar es definitivo — una copia vieja (activo) no revive un borrado de la caché', () => {
  const deleted = vid('a', { status: 'deleted', deletedAt: '2026-12-04T00:00:00.000Z', deleteReason: 'manual' });
  const r = reconcileVideoLists([deleted, vid('b')], [vid('a'), vid('b')]);
  expect(r.find((v) => v._id === 'a')).toEqual(deleted);
});

test('URL de sesión de subida de Drive: solo la de Google (evita SSRF)', () => {
  const ok = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=ABC123';
  expect(isDriveUploadSessionUrl(ok)).toBe(true);
  expect(isDriveUploadSessionUrl(ok.replace('https:', 'http:'))).toBe(false);
  expect(isDriveUploadSessionUrl(ok.replace('www.googleapis.com', 'www.googleapis.com.evil.com'))).toBe(false);
  expect(isDriveUploadSessionUrl('https://evil.com/upload/drive/v3/files?upload_id=ABC')).toBe(false);
  expect(isDriveUploadSessionUrl('https://user@www.googleapis.com/upload/drive/v3/files?upload_id=ABC')).toBe(false);
  expect(isDriveUploadSessionUrl('https://www.googleapis.com:8443/upload/drive/v3/files?upload_id=ABC')).toBe(false);
  expect(isDriveUploadSessionUrl('https://www.googleapis.com/drive/v3/files?upload_id=ABC')).toBe(false);
  expect(isDriveUploadSessionUrl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')).toBe(false);
  expect(isDriveUploadSessionUrl('https://www.googleapis.com/upload/drive/v3/files?upload_id=')).toBe(false);
  expect(isDriveUploadSessionUrl(ok.replace('www.googleapis.com', 'www.googleapis.com.'))).toBe(false);
  expect(isDriveUploadSessionUrl(ok.replace('www.googleapis.com', 'WWW.GoogleAPIs.com'))).toBe(true);
  expect(isDriveUploadSessionUrl('no es url')).toBe(false);
  expect(isDriveUploadSessionUrl(null)).toBe(false);
  expect(isDriveUploadSessionUrl(42)).toBe(false);
});

test('cartel de cancelar: sigue abierto solo mientras la subida sigue en curso', () => {
  expect(cancelUploadOutcome({ status: 'uploading' })).toBe('open');
  expect(cancelUploadOutcome({ status: 'retrying' })).toBe('open');
  // Terminó: la fila queda 'done' hasta que termina el lote, después desaparece
  expect(cancelUploadOutcome({ status: 'done' })).toBe('finished');
  // Ya confirmado por Drive y guardándose: no se puede cancelar, pero todavía NO terminó
  expect(cancelUploadOutcome({ status: 'uploading', saving: true })).toBe('saving');
  // Desapareció sin terminar (cancelVideoUploads, cambio de carpeta): se cierra sin aviso
  expect(cancelUploadOutcome(undefined)).toBe('stopped');
  expect(cancelUploadOutcome({ status: 'error' })).toBe('stopped');
  expect(cancelUploadOutcome({ status: 'pending' })).toBe('stopped');
});

test('respuesta de Drive a la consulta de estado → respuesta de la API', () => {
  expect(mapDriveStatusResponse(308, 'bytes=0-999', null)).toEqual({ status: 200, body: { offset: 1000 } });
  expect(mapDriveStatusResponse(308, null, null)).toEqual({ status: 200, body: { offset: 0 } });
  expect(mapDriveStatusResponse(200, null, { id: 'F1' })).toEqual({ status: 200, body: { done: true, fileId: 'F1' } });
  expect(mapDriveStatusResponse(201, null, { id: 'F2' })).toEqual({ status: 200, body: { done: true, fileId: 'F2' } });
  const noId = mapDriveStatusResponse(200, null, null);
  expect(noId.status).toBe(502);
  expect(noId.body).toHaveProperty('error');
  expect(mapDriveStatusResponse(404, null, null)).toEqual({ status: 410, body: { error: 'La subida venció en Drive: volvé a subir el video.' } });
  expect(mapDriveStatusResponse(410, null, null).status).toBe(410);
  const other = mapDriveStatusResponse(500, null, null);
  expect(other.status).toBe(502);
  expect(other.body).toHaveProperty('error');
});

test('texto del vencimiento: futuro con fecha, pasado como vencido', () => {
  expect(videoExpiryText(new Date('2026-12-12T15:00:00Z'), NOW)).toBe('Se borran a partir del 12/12');
  expect(videoExpiryText(new Date('2026-12-08T15:00:00Z'), NOW)).toBe('Vencido el 08/12: los videos se borran en la limpieza automática diaria');
  expect(videoExpiryText(NOW, NOW)).toMatch(/^Vencido/);
  expect(videoExpiryText(new Date('x'), NOW)).toBe('');
  expect(arDdMm('2026-12-01T02:00:00.000Z')).toBe('30/11');
  expect(arDdMm('roto')).toBe('');
});
