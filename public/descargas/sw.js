/* Service worker de descargas de videos (scope /descargas/).
   Trae el video de la API de Drive y le pone el nombre real.
   Se registra como /descargas/sw.js?k=<apiKey>. */
importScripts('/descargas/download-headers.js');

var D = self.DeganoDownload;
var API_KEY = new URL(self.location.href).searchParams.get('k') || '';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || !API_KEY) return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var info = D.parseDownloadPath(url.pathname, url.search);
  if (!info) return;
  event.respondWith(handle(req, info));
});

function handle(req, info) {
  var apiUrl = D.apiMediaUrl(info.fileId, API_KEY);
  var rangeHeader = req.headers.get('Range');
  var headers = {};
  if (rangeHeader) headers['Range'] = rangeHeader;
  return fetch(apiUrl, { mode: 'cors', credentials: 'omit', headers: headers })
    .then(function (upstream) {
      if (upstream.status !== 200 && upstream.status !== 206) {
        return Response.redirect(apiUrl, 302);
      }
      var out = D.buildDownloadHeaders({
        name: info.name,
        size: info.size,
        rangeHeader: rangeHeader,
        upstreamStatus: upstream.status,
        upstreamType: upstream.headers.get('Content-Type'),
        upstreamLength: upstream.headers.get('Content-Length')
      });
      return new Response(upstream.body, { status: upstream.status, headers: out });
    })
    .catch(function () {
      return Response.redirect(apiUrl, 302);
    });
}
