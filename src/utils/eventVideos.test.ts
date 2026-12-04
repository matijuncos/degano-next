import { test, expect } from 'vitest';
import {
  videoExpiresAt, isVideoExpired, validateVideoFile, planVideoStart,
  planVideoAttach, planVideoCleanup, planDriveSweep, offsetFromRange, mergeVideoList, type EventVideo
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
  const f = { id: 'f1', name: 'a.mp4', size: '100', mimeType: 'video/mp4', appProperties: { kind: 'event-video', folderId: 'evt-a' } };
  expect(planVideoAttach({ folderId: 'evt-a', driveFile: f, known: false })).toEqual({ ok: true, size: 100 });
  expect(planVideoAttach({ folderId: 'evt-a', driveFile: f, known: true })).toEqual({ ok: true, size: 100, alreadyThere: true });
  expect(planVideoAttach({ folderId: 'evt-b', driveFile: f, known: false }).ok).toBe(false);
  expect(planVideoAttach({ folderId: 'evt-a', driveFile: { ...f, size: String(2 * 1024 ** 3 + 1) }, known: false }).ok).toBe(false);
  expect(planVideoAttach({ folderId: 'evt-a', driveFile: null, known: false }).ok).toBe(false);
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
test('planDriveSweep: desconocidos con más de 48 h', () => {
  expect(planDriveSweep(
    [{ id: 'a', createdTime: '2026-12-01T00:00:00Z' }, { id: 'b', createdTime: '2026-12-10T00:00:00Z' }, { id: 'c', createdTime: '2026-12-01T00:00:00Z' }],
    new Set(['c']), NOW)).toEqual(['a']);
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
test('mergeVideoList: la caché gana sobre el fallback', () => {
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
