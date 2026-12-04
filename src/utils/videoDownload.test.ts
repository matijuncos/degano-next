import { test, expect } from 'vitest';
import { createRequire } from 'module';
import { videoDownloadHref } from './videoDownloadClient';

const { parseDownloadPath, apiMediaUrl, contentDisposition, buildDownloadHeaders } =
  createRequire(import.meta.url)('../../public/descargas/download-headers.js');

const ID = '1Z3nme11C1GFGDOQ3zs6hbOZqmbhdRt7a';

test('parseDownloadPath: válido', () => {
  expect(
    parseDownloadPath(`/descargas/video/${ID}/Fiesta%20Mart%C3%ADna.mp4`, '?s=2147483648')
  ).toEqual({ fileId: ID, name: 'Fiesta Martína.mp4', size: 2147483648 });
});
test('parseDownloadPath: sin s → size null', () => {
  expect(parseDownloadPath(`/descargas/video/${ID}/a.mp4`, '').size).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/a.mp4`, '?s=abc').size).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/a.mp4`, '?s=0').size).toBeNull();
});
test('parseDownloadPath: inválidos → null', () => {
  expect(parseDownloadPath('/descargas/video/abc/a.mp4', '')).toBeNull();
  expect(parseDownloadPath('/descargas/video/..%2F..%2Fx1234567890/a.mp4', '')).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/`, '')).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/a%2Fb.mp4`, '')).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/a%5Cb.mp4`, '')).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/a/b.mp4`, '')).toBeNull();
  expect(parseDownloadPath(`/otro/video/${ID}/a.mp4`, '')).toBeNull();
  expect(parseDownloadPath(`/descargas/video/${ID}/%E0%A4%A`, '')).toBeNull();
});
test('apiMediaUrl', () => {
  expect(apiMediaUrl('abc_1', 'K')).toBe('https://www.googleapis.com/drive/v3/files/abc_1?alt=media&key=K');
});
test('contentDisposition', () => {
  expect(contentDisposition('Fiesta Martína "1".mp4')).toBe(
    `attachment; filename="Fiesta Mart_na _1_.mp4"; filename*=UTF-8''Fiesta%20Mart%C3%ADna%20%221%22.mp4`
  );
});
test('buildDownloadHeaders: 206 con rango', () => {
  const h = buildDownloadHeaders({
    name: 'a.mp4', size: 1000, rangeHeader: 'bytes=100-', upstreamStatus: 206,
    upstreamType: 'video/mp4', upstreamLength: '900'
  });
  expect(h['Content-Range']).toBe('bytes 100-999/1000');
  expect(h['Content-Length']).toBe('900');
  expect(h['Accept-Ranges']).toBe('bytes');
  expect(h['Content-Disposition']).toContain('attachment; filename="a.mp4"');
  const h2 = buildDownloadHeaders({
    name: 'a.mp4', size: 1000, rangeHeader: 'bytes=100-199', upstreamStatus: 206, upstreamLength: '100'
  });
  expect(h2['Content-Range']).toBe('bytes 100-199/1000');
});
test('buildDownloadHeaders: 200 sin Content-Range, tipo por defecto', () => {
  const h = buildDownloadHeaders({ name: 'a.mp4', size: 1000, upstreamStatus: 200 });
  expect(h['Content-Range']).toBeUndefined();
  expect(h['Content-Type']).toBe('video/mp4');
  expect(h['Content-Length']).toBeUndefined();
});
test('videoDownloadHref: ida y vuelta', () => {
  const href = videoDownloadHref({ fileId: 'ABCDEFGHIJ12', name: 'Fiesta Martína.mp4', size: 5 });
  expect(href).toBe('/descargas/video/ABCDEFGHIJ12/Fiesta%20Mart%C3%ADna.mp4?s=5');
  const [path, search] = href.split('?');
  expect(parseDownloadPath(path, '?' + search)).toEqual({ fileId: 'ABCDEFGHIJ12', name: 'Fiesta Martína.mp4', size: 5 });
});
