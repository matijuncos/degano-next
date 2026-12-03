import { describe, it, expect } from 'vitest';
import {
  resolveFileType,
  validateUpload,
  needsMultipart,
  planParts,
  isEventFolder,
  isEventUploadKey,
  uploadErrorMessage,
  isAllowedFileType,
  planStart,
  safeFileName,
  maxBytesForKey,
  MAX_FILE_BYTES,
  MAX_VIDEO_BYTES
} from './uploadRules';

const MB = 1024 ** 2;

describe('resolveFileType', () => {
  it('deduce el tipo por la extensión si el navegador no lo manda', () => {
    expect(resolveFileType('set.WAV', '')).toBe('audio/wav');
    expect(resolveFileType('tema.mp3', '')).toBe('audio/mpeg');
    expect(resolveFileType('x.zzz', '')).toBe('');
    expect(resolveFileType('sinextension', '')).toBe('');
  });
  it('tipo genérico (binario) → se deduce por la extensión', () => {
    expect(resolveFileType('set.flac', 'application/octet-stream')).toBe('audio/flac');
    expect(validateUpload({ name: 'set.wav', size: 10, type: 'application/octet-stream' })).toBeNull();
  });
  it('respeta el tipo que manda el navegador', () => {
    expect(resolveFileType('a.wav', 'audio/x-wav')).toBe('audio/x-wav');
  });
});

describe('validateUpload', () => {
  it('acepta hasta 1 GB exacto', () => {
    expect(validateUpload({ name: 'a.wav', size: 1024 ** 3, type: '' })).toBeNull();
    expect(validateUpload({ name: 'a.wav', size: 1024 ** 3 + 1, type: '' })).toBe('too_large');
  });
  it('video: hasta 100 MB', () => {
    expect(validateUpload({ name: 'v.mp4', size: 100 * MB, type: 'video/mp4' })).toBeNull();
    expect(validateUpload({ name: 'v.mp4', size: 100 * MB + 1, type: 'video/mp4' })).toBe('video_too_large');
    expect(validateUpload({ name: 'v.mov', size: 100 * MB + 1, type: '' })).toBe('video_too_large');
  });
  it('tipos no permitidos, desconocidos y vacíos', () => {
    expect(validateUpload({ name: 'i.svg', size: 10, type: 'image/svg+xml' })).toBe('type_not_allowed');
    expect(validateUpload({ name: 'x.zzz', size: 10, type: '' })).toBe('type_unknown');
    expect(validateUpload({ name: 'p.html', size: 10, type: 'text/html' })).toBe('type_not_allowed');
    expect(validateUpload({ name: 'a.wav', size: 0, type: '' })).toBe('empty');
  });
});

describe('isAllowedFileType', () => {
  it('mismos tipos que hoy', () => {
    expect(isAllowedFileType('audio/wav')).toBe(true);
    expect(isAllowedFileType('application/pdf')).toBe(true);
    expect(isAllowedFileType('image/svg+xml')).toBe(false);
    expect(isAllowedFileType('')).toBe(false);
  });
});

describe('needsMultipart', () => {
  it('en partes solo arriba de 15 MB', () => {
    expect(needsMultipart(15 * MB)).toBe(false);
    expect(needsMultipart(15 * MB + 1)).toBe(true);
  });
});

describe('planParts', () => {
  it('múltiplo exacto: sin parte vacía', () => {
    const parts = planParts(30 * MB);
    expect(parts).toHaveLength(3);
    expect(parts[2]).toEqual({ partNumber: 3, start: 20 * MB, end: 30 * MB });
  });
  it('última parte más chica', () => {
    const parts = planParts(25 * MB);
    expect(parts).toHaveLength(3);
    expect(parts[2].end - parts[2].start).toBe(5 * MB);
  });
  it('1 GB = 103 partes; 1 byte = 1 parte', () => {
    expect(planParts(1024 ** 3)).toHaveLength(103);
    expect(planParts(1)).toEqual([{ partNumber: 1, start: 0, end: 1 }]);
  });
});

describe('isEventFolder / isEventUploadKey', () => {
  it('solo carpeta del evento o su subcarpeta musica', () => {
    expect(isEventFolder('evt-abc_1')).toBe(true);
    expect(isEventFolder('evt-abc/musica')).toBe(true);
    expect(isEventFolder('evt-abc/otra')).toBe(false);
    expect(isEventFolder('videos/evt-abc')).toBe(false);
    expect(isEventFolder('videos')).toBe(false);
    expect(isEventFolder('../x')).toBe(false);
    expect(isEventFolder('')).toBe(false);
    expect(isEventFolder('a/b/c')).toBe(false);
  });
  it('keys dentro de esas carpetas', () => {
    expect(isEventUploadKey('evt-a/xyz-set.wav')).toBe(true);
    expect(isEventUploadKey('evt-a/musica/xyz-s.wav')).toBe(true);
    expect(isEventUploadKey('videos/evt-a/x.mp4')).toBe(false);
    expect(isEventUploadKey('evt-a/')).toBe(false);
    expect(isEventUploadKey('x.wav')).toBe(false);
  });
});

describe('uploadErrorMessage', () => {
  it('dice el motivo y el archivo', () => {
    const m = uploadErrorMessage('too_large', 'a.wav');
    expect(m).toContain('1 GB');
    expect(m).toContain('a.wav');
    expect(uploadErrorMessage('video_too_large', 'v.mp4')).toContain('100 MB');
    expect(uploadErrorMessage('server', 'a.wav', 'Bucket no válido')).toContain('Bucket no válido');
    expect(uploadErrorMessage('network', 'a.wav')).toContain('conexión');
  });
});

describe('planStart', () => {
  const ok = { fileName: 'set.wav', fileType: '', fileSize: 65 * MB, folder: 'evt-a/musica' };
  it('wav de 65 MB → 7 partes, tipo deducido', () => {
    const r = planStart(ok);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.partCount).toBe(7);
      expect(r.fileType).toBe('audio/wav');
    }
  });
  it('rechaza carpeta reservada, archivo chico, muy grande o sin nombre', () => {
    expect(planStart({ ...ok, folder: 'videos/x' }).ok).toBe(false);
    expect(planStart({ ...ok, fileSize: 5 }).ok).toBe(false);
    const big = planStart({ ...ok, fileSize: 1024 ** 3 + 1 });
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error).toContain('1 GB');
    expect(planStart({ ...ok, fileName: '' }).ok).toBe(false);
    expect(planStart(null).ok).toBe(false);
  });
});

describe('safeFileName', () => {
  it('saca barras y caracteres de control, conserva el resto', () => {
    expect(safeFileName('set final.wav')).toBe('set final.wav');
    expect(safeFileName('a/b\\c.wav')).toBe('a-b-c.wav');
    expect(safeFileName('x\u0000\u001fy.mp3')).toBe('xy.mp3');
    expect(safeFileName('   ')).toBe('archivo');
    expect(safeFileName('a'.repeat(300) + '.wav').length).toBeLessThanOrEqual(200);
    expect(safeFileName('a'.repeat(300) + '.wav').endsWith('.wav')).toBe(true);
  });
  it('planStart usa el nombre limpio', () => {
    const r = planStart({ fileName: 'a/b.wav', fileType: '', fileSize: 20 * MB, folder: 'evt-a' });
    expect(r.ok && r.fileName).toBe('a-b.wav');
  });
});

describe('maxBytesForKey', () => {
  it('video por extensión: 100 MB; el resto: 1 GB', () => {
    expect(maxBytesForKey('evt-a/x-clip.MP4')).toBe(MAX_VIDEO_BYTES);
    expect(maxBytesForKey('evt-a/x-set.wav')).toBe(MAX_FILE_BYTES);
    expect(maxBytesForKey('evt-a/x-sinext')).toBe(MAX_FILE_BYTES);
  });
});
