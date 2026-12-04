/** Link de descarga (misma origin) que atiende el service worker de /descargas/. */
export function videoDownloadHref(v: { fileId: string; name: string; size: number }): string {
  return `/descargas/video/${v.fileId}/${encodeURIComponent(v.name)}?s=${v.size}`;
}

let workerPromise: Promise<boolean> | null = null;

/** Registra el service worker de descargas (una vez por pestaña). Nunca tira: false si no se pudo. */
export function ensureDownloadWorker(): Promise<boolean> {
  if (workerPromise) return workerPromise;
  workerPromise = register();
  return workerPromise;
}

async function register(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
    if (typeof window !== 'undefined' && !window.isSecureContext) return false;
    const key = process.env.NEXT_PUBLIC_GAPICONFIG_APIKEY || '';
    if (!key) return false;
    const reg = await navigator.serviceWorker.register(
      '/descargas/sw.js?k=' + encodeURIComponent(key),
      { scope: '/descargas/' }
    );
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 5000);
      const worker = reg.active ?? reg.waiting ?? reg.installing;
      if (!worker) {
        clearTimeout(timer);
        resolve(false);
        return;
      }
      const check = () => {
        if (worker.state === 'activated') {
          clearTimeout(timer);
          resolve(true);
        } else if (worker.state === 'redundant') {
          clearTimeout(timer);
          resolve(false);
        }
      };
      worker.addEventListener('statechange', check);
      check();
    });
  } catch {
    return false;
  }
}
