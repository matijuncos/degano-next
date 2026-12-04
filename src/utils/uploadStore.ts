// Subidas en curso, FUERA de React: siguen y se ven aunque el componente se
// desmonte (cambiar de pestaña en la página del evento o en Nuevo evento) y
// vuelven a verse al volver. Clave = `<evento>|<lista>`. Testeado en
// uploadStore.test.ts.

export interface PendingUpload {
  id: string;
  file: File;
  status: 'pending' | 'uploading' | 'retrying' | 'done' | 'error';
  loaded: number;
  message?: string;
  /** Cuántas veces se reintentó algo de este archivo (red, partes) */
  retries?: number;
  /** Ya está en S3: si falló el guardado en el evento, reintentar solo guarda */
  saved?: { url: string; name: string; mimeType: string; uploadedAt: string };
  /** Video: Drive ya tiene el archivo y se está registrando en el evento (no se puede cancelar) */
  saving?: boolean;
}

export const needsUpload = (p: PendingUpload) => !p.saved;

const MB = 1024 ** 2;
export const formatMB = (bytes: number) => `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;

/** Texto de estado de un archivo en la lista de subida. */
export function statusText(p: PendingUpload): string {
  if (p.status === 'error' && p.saved) return 'Subido, falta guardarlo en el evento';
  if (p.status === 'pending' || p.status === 'error') return formatMB(p.file.size);
  const base = `${formatMB(p.loaded)} de ${formatMB(p.file.size)}`;
  return p.retries ? `${base} · reintentando (${p.retries})` : base;
}

const EMPTY: PendingUpload[] = [];
type Finished = { field: 'files' | 'musicFiles'; file: { url: string; name: string; mimeType: string; uploadedAt: string } };
const NO_FINISHED: Finished[] = [];

export function createUploadStore() {
  const state = new Map<string, PendingUpload[]>();
  // Nuevo evento: archivos terminados por carpeta, hasta que la página los agrega
  const finished = new Map<string, Finished[]>();
  const keysFor = (folderId: string) => Array.from(state.keys()).filter((k) => k.startsWith(`${folderId}|`));
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((fn) => fn());
  const set = (key: string, list: PendingUpload[]) => {
    if (list.length) state.set(key, list);
    else state.delete(key);
    emit();
  };

  return {
    get: (key: string): PendingUpload[] => state.get(key) ?? EMPTY,
    has: (key: string, id: string) => (state.get(key) ?? EMPTY).some((p) => p.id === id),
    add(key: string, items: PendingUpload[]) {
      set(key, [...(state.get(key) ?? EMPTY), ...items]);
    },
    update(key: string, id: string, patch: Partial<PendingUpload>) {
      const list = state.get(key);
      if (!list?.some((p) => p.id === id)) return;
      set(key, list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    },
    remove(key: string, id: string) {
      set(key, (state.get(key) ?? EMPTY).filter((p) => p.id !== id));
    },
    removeWhere(key: string, pred: (p: PendingUpload) => boolean) {
      set(key, (state.get(key) ?? EMPTY).filter((p) => !pred(p)));
    },
    anyActiveFor(folderId: string): boolean {
      return keysFor(folderId).some((k) => state.get(k)!.some((p) => p.status === 'uploading' || p.status === 'retrying'));
    },
    /** Elegidos y todavía no subidos (o con error) */
    anyPendingFor(folderId: string): boolean {
      return keysFor(folderId).some((k) => state.get(k)!.some((p) => p.status !== 'done'));
    },
    clearFor(folderId: string) {
      keysFor(folderId).forEach((k) => state.delete(k));
      finished.delete(folderId);
      emit();
    },
    recordFinished(folderId: string, field: Finished['field'], file: Finished['file']) {
      finished.set(folderId, [...(finished.get(folderId) ?? NO_FINISHED), { field, file }]);
      emit();
    },
    finishedFor: (folderId: string): Finished[] => finished.get(folderId) ?? NO_FINISHED,
    /** Carpetas con archivos terminados que ninguna página agregó todavía */
    foldersWithFinished: (): string[] => Array.from(finished.keys()),
    /** Todas las filas (Archivos y Música) de una carpeta */
    rowsFor: (folderId: string): PendingUpload[] => keysFor(folderId).flatMap((k) => state.get(k)!),
    consumeFinished(folderId: string, urls: string[]) {
      const rest = (finished.get(folderId) ?? NO_FINISHED).filter((f) => !urls.includes(f.file.url));
      if (rest.length) finished.set(folderId, rest);
      else finished.delete(folderId);
      emit();
    },
    anyActive(): boolean {
      for (const list of state.values()) {
        if (list.some((p) => p.status === 'uploading' || p.status === 'retrying')) return true;
      }
      return false;
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    }
  };
}

/** El de la app (uno por pestaña del navegador). */
export const uploadStore = createUploadStore();

let unloadGuard = false;
/** Aviso al cerrar la pestaña mientras haya subidas: vive con la página, no con el componente. */
export function ensureUnloadGuard() {
  if (unloadGuard || typeof window === 'undefined') return;
  unloadGuard = true;
  window.addEventListener('beforeunload', (e) => {
    if (!uploadStore.anyActive()) return;
    e.preventDefault();
    e.returnValue = '';
  });
}
