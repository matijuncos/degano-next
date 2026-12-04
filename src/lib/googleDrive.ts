// Cliente mínimo de Google Drive (fetch plano, sin dependencias). Credenciales solo por env; nunca se loguean.
import type { DriveVideoFile } from '@/utils/eventVideos';
import { DB_NAME } from '@/lib/mongodb';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_FIELDS = 'id,name,size,mimeType,appProperties,trashed,createdTime';

let cachedToken: { value: string; expiresAt: number } | null = null;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable de entorno ${name} para usar Google Drive.`);
  return v;
}

/** Error de Google con status y mensaje, sin tokens. */
async function driveError(res: Response, what: string): Promise<Error> {
  let msg = '';
  try {
    const j = await res.json();
    msg = j?.error?.message || j?.error_description || (typeof j?.error === 'string' ? j.error : '');
  } catch {
    // cuerpo no JSON
  }
  return new Error(`Drive: ${what} falló (${res.status})${msg ? `: ${msg}` : ''}`);
}

/** Token de acceso; se cachea hasta 60 s antes de vencer. */
export async function driveAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - 60_000 > Date.now()) return cachedToken.value;
  const body = new URLSearchParams({
    client_id: requireEnv('NEXT_PUBLIC_GAPICONFIG_CLIENTID'),
    client_secret: requireEnv('GOOGLE_CLIENT_SECRET'),
    refresh_token: requireEnv('GOOGLE_REFRESH_TOKEN'),
    grant_type: 'refresh_token',
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw await driveError(res, 'obtener el token');
  const j = await res.json();
  if (!j?.access_token) throw new Error('Drive: la respuesta del token no trae access_token.');
  cachedToken = { value: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return cachedToken.value;
}

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await driveAccessToken()}`, ...extra };
}

/** Bytes libres en Drive; null si la cuenta no tiene límite. */
export async function driveFreeBytes(): Promise<number | null> {
  const res = await fetch(`${API}/about?fields=storageQuota`, { headers: await authHeaders() });
  if (!res.ok) throw await driveError(res, 'consultar el espacio');
  const q = (await res.json())?.storageQuota;
  if (!q || q.limit === undefined || q.limit === null) return null;
  const limit = Number(q.limit);
  if (!Number.isFinite(limit)) return null;
  return limit - (Number(q.usage) || 0);
}

/** Abre una sesión de subida reanudable y devuelve su URL. */
export async function startResumableUpload(
  meta: { name: string; mimeType: string; size: number; folderId: string },
  origin: string
): Promise<string> {
  const res = await fetch(`${UPLOAD_API}?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: await authHeaders({
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': meta.mimeType,
      'X-Upload-Content-Length': String(meta.size),
      Origin: origin,
    }),
    body: JSON.stringify({
      name: meta.name,
      mimeType: meta.mimeType,
      // db: el Drive es el mismo en QA y prod; cada base solo borra/registra los suyos
      appProperties: { kind: 'event-video', folderId: meta.folderId, db: DB_NAME },
    }),
  });
  if (!res.ok) throw await driveError(res, 'abrir la subida');
  const location = res.headers.get('Location');
  if (!location) throw new Error('Drive: la respuesta no trae la URL de la sesión de subida.');
  return location;
}

/** Datos del archivo; null si no existe (404). */
export async function getDriveFile(id: string): Promise<DriveVideoFile | null> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}?fields=${FILE_FIELDS}`, { headers: await authHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw await driveError(res, 'leer el archivo');
  return (await res.json()) as DriveVideoFile;
}

/** Cualquiera con el link puede ver/descargar. */
export async function makeAnyoneReader(id: string): Promise<void> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}/permissions`, {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ role: 'reader', type: 'anyone' }),
  });
  if (!res.ok) throw await driveError(res, 'compartir el archivo');
}

/** Borra definitivamente; 404 = ya borrado, no es error. */
export async function deleteDriveFile(id: string): Promise<void> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}`, { method: 'DELETE', headers: await authHeaders() });
  if (res.status === 404) return;
  if (!res.ok) throw await driveError(res, 'borrar el archivo');
}

type DriveListedFile = { id: string; createdTime: string; appProperties?: Record<string, string> };

/** Todos los videos de evento que hay en Drive, de cualquier base (pagina con pageToken). */
export async function listEventVideoFiles(): Promise<DriveListedFile[]> {
  const out: DriveListedFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: "appProperties has { key='kind' and value='event-video' } and trashed=false",
      fields: 'nextPageToken,files(id,createdTime,appProperties)',
      pageSize: '1000',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await fetch(`${API}/files?${params.toString()}`, { headers: await authHeaders() });
    if (!res.ok) throw await driveError(res, 'listar los videos');
    const j = await res.json();
    for (const f of j.files ?? []) out.push({ id: f.id, createdTime: f.createdTime, appProperties: f.appProperties });
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}
