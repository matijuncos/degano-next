/* Lógica pura de la descarga con nombre real. JS plano: lo cargan el service
   worker (importScripts → self.DeganoDownload) y los tests (require). */
(function (root) {
  var FILE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

  function parseDownloadPath(pathname, search) {
    var parts = String(pathname).split('/');
    // ['', 'descargas', 'video', fileId, name]
    if (parts.length !== 5 || parts[0] !== '' || parts[1] !== 'descargas' || parts[2] !== 'video') return null;
    var fileId = parts[3];
    if (!FILE_ID_RE.test(fileId)) return null;
    var name;
    try {
      name = decodeURIComponent(parts[4]);
    } catch (e) {
      return null;
    }
    if (!name || name.indexOf('/') !== -1 || name.indexOf('\\') !== -1) return null;
    var size = null;
    var m = /(?:^|[?&])s=([^&]*)/.exec(String(search || ''));
    if (m && /^\d+$/.test(m[1])) {
      var n = Number(m[1]);
      if (Number.isSafeInteger(n) && n > 0) size = n;
    }
    return { fileId: fileId, name: name, size: size };
  }

  function apiMediaUrl(fileId, apiKey) {
    return 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) +
      '?alt=media&key=' + apiKey;
  }

  function encodeRFC5987(s) {
    return encodeURIComponent(s).replace(/['()*]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function contentDisposition(name) {
    var ascii = String(name).replace(/[^\x20-\x7E]|["\\]/g, '_');
    return 'attachment; filename="' + ascii + "\"; filename*=UTF-8''" + encodeRFC5987(name);
  }

  function buildDownloadHeaders(o) {
    var h = {
      'Content-Type': o.upstreamType || 'video/mp4',
      'Content-Disposition': contentDisposition(o.name),
      'Accept-Ranges': 'bytes'
    };
    if (o.upstreamLength) h['Content-Length'] = String(o.upstreamLength);
    if (o.upstreamStatus === 206 && o.rangeHeader && o.size) {
      var m = /^bytes=(\d+)-(\d*)$/.exec(o.rangeHeader);
      if (m) {
        var end = m[2] !== '' ? Number(m[2]) : o.size - 1;
        h['Content-Range'] = 'bytes ' + Number(m[1]) + '-' + end + '/' + o.size;
      }
    }
    return h;
  }

  var api = {
    parseDownloadPath: parseDownloadPath,
    apiMediaUrl: apiMediaUrl,
    contentDisposition: contentDisposition,
    buildDownloadHeaders: buildDownloadHeaders
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeganoDownload = api;
})(typeof self !== 'undefined' ? self : this);
