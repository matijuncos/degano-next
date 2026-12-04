# Videos del evento en Google Drive — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Subir uno o varios videos por evento a Google Drive (cuenta Degano App), que todos los descarguen desde la app y que se borren solos 3 días después del fin del evento, o a mano con confirmación.

**Architecture:** Colección `event_videos` atada al evento por `folderId`. El navegador sube directo a Drive (subida retomable) con una sesión que abre el servidor; el servidor verifica y registra (`attach`). Descarga por link directo de Google. Un cron diario borra vencidos, huérfanos y alquileres. Toda la lógica de decisión es pura y testeada en `src/utils/eventVideos.ts`.

**Tech Stack:** Next.js 14 App Router, MongoDB, Google Drive API v3 por `fetch` (sin librería nueva), Mantine v8, SWR, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-event-videos-drive-design.md`

## Global Constraints

- Código en inglés; comentarios, textos de UI y mensajes en español; commits en español terminando con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commitear SOLO los archivos tocados (`git add <archivo>`), nunca `-A`.
- Credenciales: `NEXT_PUBLIC_GAPICONFIG_CLIENTID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` (ya existen, quedan como variables de entorno comunes). Nueva: `CRON_SECRET`. Nunca imprimir ni loguear credenciales ni tokens.
- `MAX_EVENT_VIDEO_BYTES = 2 * 1024 ** 3`; `VIDEO_CHUNK_BYTES = 16 * 1024 ** 2` (múltiplo de 256 KiB, lo exige Drive); `VIDEO_EXPIRY_MS = 72 h`; `ORPHAN_GRACE_MS = 48 h`; `DRIVE_FREE_MARGIN_BYTES = 200 * 1024 ** 2`.
- Marca en Drive: `appProperties: { kind: 'event-video', folderId }`.
- Descarga: service worker `/descargas/video/<fileId>/<nombre>?s=<tamaño>` → API `https://www.googleapis.com/drive/v3/files/<fileId>?alt=media&key=<API_KEY>` (ver spec, punto 4).
- Permisos: GET/listar `withAuth` (todos); `start`/`attach` `canUploadFiles`; `remove` `canDeleteFiles`.
- Base: `DB_NAME` de `@/lib/mongodb`, nunca `'degano-app'`. En local escribe a QA (confirmar `MONGODB_DB` antes de probar). Drive es el MISMO en QA y prod: en pruebas borrar solo videos de prueba.
- Regla 10: los componentes reciben el evento/carpeta por props, nunca `selectedEvent` a ciegas.
- Antes de "listo": `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`, diagnósticos del editor, revisor independiente, `next build`.

## Review Focus

1. **Evento con fecha cambiada después de subir:** el vencimiento mostrado y el del cron siguen la fecha nueva (test en Tarea 1: `videoExpiresAt` con `endDate` como string y como `Date`).
2. **Corte de red a mitad de un video de 2 GB:** retoma desde lo que Google confirmó, no desde 0 (test en Tarea 3: error de red → consulta de estado → sigue desde `Range`).
3. **`attach` repetido (reintento tras un 500):** no duplica el video (test en Tarea 1: `planVideoAttach` con `fileId` ya registrado → `alreadyThere`; índice único en Tarea 2).
4. **Nuevo evento abandonado o "Empezar de cero":** sus videos se borran a las 48 h, y nunca antes (test en Tarea 1: `planVideoCleanup` huérfano con 47 h → se queda; 49 h → `orphan`).
5. **Drive lleno:** mensaje claro ANTES de subir, no al 90 % (test en Tarea 1: `planVideoStart` con espacio libre menor a tamaño + margen → error).

---

### Task 1: Lógica pura de videos

**Files:**
- Create: `src/utils/eventVideos.ts`
- Test: `src/utils/eventVideos.test.ts`

**Interfaces:**
- Produces:
  - `type EventVideo = { _id: string; folderId: string; fileId: string; name: string; size: number; mimeType: string; uploadedAt: string; uploadedBy: string; status: 'active' | 'deleted'; deletedAt?: string; deletedBy?: string; deleteReason?: VideoDeleteReason; driveDeletedAt?: string }`
  - `type VideoDeleteReason = 'manual' | 'expired' | 'orphan' | 'rental'`
  - `type VideoEventInfo = { folderId: string; date?: unknown; endDate?: unknown; eventKind?: unknown }`
  - las constantes de Global Constraints
  - `videoExpiresAt(ev: { date?: unknown; endDate?: unknown }): Date | null`
  - `isVideoExpired(ev, now: Date): boolean`
  - `driveDownloadUrl(fileId: string): string`
  - `validateVideoFile(f: { name: string; size: number; type: string }): string | null` (mensaje en español o null)
  - `planVideoStart(input: { folderId: unknown; name: unknown; size: unknown; type: unknown; event: VideoEventInfo | null; freeBytes: number | null; now: Date }): { ok: true; name: string; mimeType: string; size: number } | { ok: false; error: string; status: number }`
  - `planVideoAttach(input: { folderId: string; driveFile: { id: string; name: string; size?: string; mimeType: string; appProperties?: Record<string, string>; trashed?: boolean } | null; known: boolean }): { ok: true; size: number; alreadyThere?: true } | { ok: false; error: string }`
  - `planVideoCleanup(videos: EventVideo[], events: Map<string, VideoEventInfo>, now: Date): Array<{ id: string; fileId: string; reason: Exclude<VideoDeleteReason, 'manual'> }>`
  - `planDriveSweep(files: Array<{ id: string; createdTime: string }>, knownFileIds: Set<string>, now: Date): string[]`
  - `offsetFromRange(range: string | null): number`

- [ ] **Step 1: Escribir los tests que fallan** en `src/utils/eventVideos.test.ts`:

```ts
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
test('link directo con confirm=t', () => {
  expect(driveDownloadUrl('abc_1')).toBe('https://drive.usercontent.google.com/download?id=abc_1&export=download&confirm=t');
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
```

- [ ] **Step 2: Correr** `npx vitest run src/utils/eventVideos.test.ts`. Esperado: FAIL (módulo no existe).
- [ ] **Step 3: Implementar** `src/utils/eventVideos.ts` con las firmas del bloque Interfaces. Reusar `resolveFileType` e `isEventFolder` de `./uploadRules` (carpeta válida = `isEventFolder(folderId) && !folderId.includes('/')`) e `isRental` de `./eventKind`. Fecha: `new Date(v)` aceptando string o `Date`; inválida → siguiente opción. `planVideoStart` devuelve status 400 (datos), 409 (alquiler o vencido) y 507 (Drive lleno: `freeBytes !== null && size + DRIVE_FREE_MARGIN_BYTES > freeBytes`). Mensaje de vencido: `"El evento terminó hace más de 3 días: el video se borraría enseguida."`. Mensaje de lleno: `"No hay espacio en Drive para este video (quedan X GB)."`. El orden del resultado de `planVideoCleanup` sigue el de la entrada.
- [ ] **Step 4: Correr** `npx vitest run src/utils/eventVideos.test.ts`. Esperado: PASS.
- [ ] **Step 5: Commit**: `git add src/utils/eventVideos.ts src/utils/eventVideos.test.ts && git commit -m "feat: videos del evento — lógica pura (vencimiento, validación, limpieza)"`

### Task 2: Cliente de Drive y endpoint `/api/eventVideos`

**Files:**
- Create: `src/lib/googleDrive.ts`
- Create: `src/lib/eventVideosServer.ts`
- Create: `src/app/api/eventVideos/route.ts`

**Interfaces:**
- Consumes: Task 1 (`planVideoStart`, `planVideoAttach`, `EventVideo`, `VideoEventInfo`).
- Produces:
  - `googleDrive.ts`: `driveAccessToken(): Promise<string>` (cachea el token hasta 60 s antes de vencer); `driveFreeBytes(): Promise<number | null>`; `startResumableUpload(meta: { name: string; mimeType: string; size: number; folderId: string }, origin: string): Promise<string>` (URL de sesión); `getDriveFile(id: string): Promise<DriveFile | null>` (404 → null); `makeAnyoneReader(id: string): Promise<void>`; `deleteDriveFile(id: string): Promise<void>` (404 = ya borrado, no es error); `listEventVideoFiles(): Promise<Array<{ id: string; createdTime: string }>>` (pagina con `pageToken`, query `appProperties has { key='kind' and value='event-video' } and trashed=false`).
  - `eventVideosServer.ts`: `videosCollection(db)`, `ensureVideoIndexes(db)` (único `fileId`, índice `folderId`), `listVideos(db, folderId: string): Promise<EventVideo[]>` (orden `uploadedAt` ascendente, `_id` como string), `eventInfoByFolder(db, folderId): Promise<VideoEventInfo | null>`, `markDeleted(db, id, reason, by: string | null)` (solo si `status:'active'`), `deleteFromDrive(db, video)` (llama `deleteDriveFile`, después `$set driveDeletedAt`; si falla, loguea y deja pendiente).
  - Endpoint:
    - `GET ?folderId=` → `{ videos: EventVideo[] }` (`withAuth`).
    - `POST {action:'start', folderId, name, size, type}` → `{ sessionUrl }` (`canUploadFiles`; `rateLimit` key `eventVideosStart`, 30/min).
    - `POST {action:'attach', folderId, fileId}` → `{ video: EventVideo }` (`canUploadFiles`).
    - `POST {action:'remove', id}` → `{ ok: true }` (`canDeleteFiles`).

- [ ] **Step 1: `googleDrive.ts`**: token con `POST https://oauth2.googleapis.com/token` (`grant_type=refresh_token`); sesión con `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id`, headers `Authorization`, `Content-Type: application/json; charset=UTF-8`, `X-Upload-Content-Type`, `X-Upload-Content-Length`, `Origin: <origin>`; cuerpo `{ name, mimeType, appProperties: { kind: 'event-video', folderId } }`; devolver el header `Location`. Espacio: `GET /drive/v3/about?fields=storageQuota` → `limit - usage` (`limit` ausente → null). Archivo: `GET /drive/v3/files/<id>?fields=id,name,size,mimeType,appProperties,trashed,createdTime`. Público: `POST /drive/v3/files/<id>/permissions` `{ role: 'reader', type: 'anyone' }`. Borrar: `DELETE /drive/v3/files/<id>` (definitivo). Todo error de Google → `Error` con status y mensaje, sin tokens.
- [ ] **Step 2: `eventVideosServer.ts`** con las firmas del bloque Interfaces. `eventInfoByFolder` busca en `events` por `folderId` con proyección `{ folderId, date, endDate, eventKind }`.
- [ ] **Step 3: `route.ts`**:
  - `start`: `planVideoStart` con `eventInfoByFolder` + `driveFreeBytes` en `Promise.all`. `origin` = header `Origin` del pedido; si no coincide con `new URL(req.url).origin` → 400.
  - `attach`: `getDriveFile` + `findOne({fileId})` en `Promise.all` → `planVideoAttach`. Si no `alreadyThere`: `makeAnyoneReader` y después `insertOne` con `status:'active'`, `uploadedBy: context.user.name`, nombre y tipo de Drive. Un error de clave duplicada (11000) se toma como ya guardado y devuelve el existente.
  - `remove`: si el video no existe o ya está borrado → 404. Si no: `markDeleted(…, 'manual', context.user.name)` y después `deleteFromDrive`. Responde ok aunque falle Drive (el cron reintenta).
  - Llamar `ensureVideoIndexes` una vez por instancia (promesa a nivel de módulo; nunca una `NextResponse` a nivel de módulo).
- [ ] **Step 4: Verificar** con `npx tsc --noEmit` y `npx next lint --quiet` (sin errores) y diagnósticos del editor en los 3 archivos.
- [ ] **Step 5: Commit**: `git add src/lib/googleDrive.ts src/lib/eventVideosServer.ts src/app/api/eventVideos/route.ts && git commit -m "feat: videos del evento — cliente de Drive y /api/eventVideos"`

### Task 3: Subida del navegador a Drive

**Files:**
- Create: `src/utils/uploadVideo.ts`
- Test: `src/utils/uploadVideo.test.ts`

**Interfaces:**
- Consumes: Task 1 (`validateVideoFile`, `offsetFromRange`, `VIDEO_CHUNK_BYTES`, `EventVideo`); `withRetry`, `UploadHttpError` de `./uploadQueue`; `jsonApi`, `UploadApi` de `./uploadFile`.
- Produces:
  - `type DrivePutResult = { status: number; range: string | null; json: any }`
  - `type DrivePutFn = (url: string, body: Blob | null, contentRange: string, onProgress: (loaded: number) => void, signal: AbortSignal) => Promise<DrivePutResult>` (rechaza `UploadHttpError(0)` en corte de red y `UploadHttpError(status)` en ≥ 400)
  - `uploadVideo(file: File, folderId: string, deps: { api: UploadApi; put: DrivePutFn; signal: AbortSignal; onProgress: (loaded: number, total: number) => void; onRetry?: () => void; sleep?: (ms: number) => Promise<void> }): Promise<EventVideo>`
  - `xhrDrivePut: DrivePutFn` (XMLHttpRequest, lee `getResponseHeader('Range')`, el mismo vigilante de conexión trabada `STALL_TIMEOUT_MS` de `uploadFile.ts`)

- [ ] **Step 1: Escribir los tests que fallan** (`put` y `api` falsos, `sleep` instantáneo):
  - `'sube en partes de 16 MiB en orden con Content-Range'`: archivo de 40 MiB → 3 PUT con `bytes 0-16777215/41943040`, `bytes 16777216-33554431/41943040`, `bytes 33554432-41943039/41943040`; los 2 primeros responden 308 con su `Range`, el último 200 con `{ id: 'F1' }`; después `api.post('/api/eventVideos', { action: 'attach', folderId, fileId: 'F1' })`; devuelve el `video`.
  - `'corte de red: consulta el estado y sigue desde lo recibido'`: la 2.ª parte rechaza `UploadHttpError(0)` → el siguiente PUT es con `body` null y `bytes */41943040` → responde 308 `Range: bytes=0-20971519` → el siguiente PUT arranca en `bytes 20971520-…`.
  - `'308 sin Range legible: asume la parte completa'`: una respuesta 308 con `range` null avanza al final de la parte enviada.
  - `'archivo inválido no llama a la API'`: un `.pdf` rechaza con el mensaje de `validateVideoFile` y `api.post` no se llama.
  - `'cancelar corta sin attach'`: `signal` abortado durante la parte 1 → rechaza con `name === 'AbortError'` y nunca hay `attach`.
  - `'falla el attach: reintenta solo el attach'`: el primer `attach` rechaza `UploadHttpError(500)`, el segundo resuelve; los PUT no se repiten.
- [ ] **Step 2: Correr** `npx vitest run src/utils/uploadVideo.test.ts`. Esperado: FAIL.
- [ ] **Step 3: Implementar** `uploadVideo`: `start` → `sessionUrl`; bucle `offset < total` con `file.slice(offset, end)` (nunca el archivo entero en memoria); cada PUT dentro de `withRetry`; ante `UploadHttpError` con status 0 o ≥ 500, consultar el estado (`put(url, null, 'bytes */total')`) y seguir desde `offsetFromRange`; 200/201 → `json.id`; `attach` dentro de `withRetry`. Progreso = `offset + loaded` de la parte actual.
- [ ] **Step 4: Correr** `npx vitest run src/utils/uploadVideo.test.ts`. Esperado: PASS.
- [ ] **Step 5: Commit**: `git add src/utils/uploadVideo.ts src/utils/uploadVideo.test.ts && git commit -m "feat: videos del evento — subida retomable del navegador a Drive"`

### Task 4: Componente `EventVideos` en la página del evento + verificación real

**Files:**
- Create: `src/components/EventVideos/EventVideos.tsx`
- Modify: `src/app/event/[id]/page.tsx` (`files:` en la línea ~2545 y acordeón "Archivos" en la ~2753)

**Interfaces:**
- Consumes: Tasks 1–3; `uploadStore`, `ensureUnloadGuard`, `statusText` de `@/utils/uploadStore`; `usePermissions`.
- Produces: `<EventVideos folderId={string | undefined} ensureFolderId={() => Promise<string>} expiresAt={Date | null} initialVideos?={EventVideo[]} readOnly?={boolean} />`. SWR key `` `/api/eventVideos?folderId=${folderId}` `` (`revalidateOnFocus: false`; con `initialVideos`, `fallbackData` y `revalidateOnMount: false`). Clave de `uploadStore`: `` `${folderId}|videos` ``.

- [ ] **Step 1: Componente**:
  - Lista de activos: nombre, tamaño, botón **Descargar**. La descarga es un `<a href={driveDownloadUrl(fileId)}>` sin `target`: Google responde como descarga y no se sale de la app.
  - Texto `"Se borran a partir del dd/mm"` con `expiresAt`, en hora AR.
  - Borrados: `"<nombre> — eliminado el dd/mm"` (manual: "a mano").
  - Botón **Subir videos** (`multiple`, `accept="video/*"`), solo con `canUploadFiles`, no `readOnly` y no vencido. Al elegir, `ensureFolderId()`. Subida de a uno con `processSequentially`, con progreso y reintentos en `uploadStore`. Al terminar cada video, `mutate` agregándolo a la lista sin refetch.
  - **Borrar** solo con `canDeleteFiles`, con modal de confirmación: `"¿Borrar el video «X»? Se elimina del evento y de Drive. No se puede deshacer."`. Validar `res.ok` y mostrar el error real.
  - Loader mientras `!data`; nunca "No hay videos" antes de la respuesta.
  - En 390 px, botones a lo ancho.
- [ ] **Step 2: Montar en la página del evento** (pestaña Archivos y acordeón, solo `!rental`), debajo de `FilesHandlerComponent`:
  - `folderId={eventForFiles?.folderId}`.
  - `ensureFolderId` = `POST /api/eventFiles {_id, action:'folder'}` (el mismo que usa `FilesHandlerComponent`, línea ~218).
  - `expiresAt={videoExpiresAt(eventForFiles)}`.
- [ ] **Step 3: Verificación real (GATE: no seguir si falla)** con el server :3000 del usuario y `MONGODB_DB` en QA confirmado:
  1. Subir un video de prueba de más de 100 MB a un evento de QA. Mirar en la consola que el PUT a `googleapis.com` no tenga error de CORS y que el `Range` del 308 se lea (o que funcione el plan B de la Tarea 3).
  2. Cortar el wifi a mitad: tiene que retomar.
  3. Descargar en la compu y en el iPhone: tiene que bajar sin la página de virus de Google.
  4. Borrarlo a mano: verificar en QA (`event_videos` con `status:'deleted'` y `driveDeletedAt`) y con el script de solo lectura que ya no está en Drive.
  5. Si falla la parte 1 o la 3, parar y avisar al usuario con lo observado.
- [ ] **Step 4: Verificar** `npx tsc --noEmit`, `npx next lint --quiet` y diagnósticos del editor.
- [ ] **Step 5: Commit**: `git add src/components/EventVideos/EventVideos.tsx "src/app/event/[id]/page.tsx" && git commit -m "feat: videos del evento — componente y página del evento"`

### Task 5: Nuevo evento, drawer, getEvent y alquiler

**Files:**
- Modify: `src/app/api/getEvent/route.ts`
- Modify: `src/utils/eventScope.ts` (`withoutFileFields`) + `src/utils/eventScope.test.ts`
- Modify: `src/app/new-event/page.tsx` (pestaña FILES, línea ~638; cambio a alquiler, línea ~392; precarga)
- Modify: `src/components/DrawerContent/DrawerContent.tsx` (junto a la lista de archivos, línea ~951)
- Modify: `src/app/event/[id]/page.tsx` (pasar `initialVideos`)

**Interfaces:**
- Consumes: Task 2 (`listVideos`), Task 4 (`EventVideos`).
- Produces: `getEvent` responde `event.videos: EventVideo[]` (lista vacía si no hay `folderId`).

- [ ] **Step 1: Test que falla** en `eventScope.test.ts`: `withoutFileFields({ _id: 'x', videos: [1], files: [], type: 'Boda' })` → `{ _id: 'x', type: 'Boda' }`.
- [ ] **Step 2: Correr** `npx vitest run src/utils/eventScope.test.ts`. Esperado: FAIL.
- [ ] **Step 3: Implementar**: `withoutFileFields` también saca `videos`, con el tipo de retorno actualizado. Correr el test: PASS.
- [ ] **Step 4: `getEvent`**: después de `findOne`, si hay `folderId`, `event.videos = await listVideos(db, event.folderId)` antes de `sanitizeEventForRole`.
- [ ] **Step 5: Página del evento**: `initialVideos={eventForFiles?.videos}`.
- [ ] **Step 6: Drawer**: `<EventVideos readOnly folderId=… initialVideos={selectedEvent?.videos} expiresAt=… ensureFolderId={…} />`, solo si no es alquiler y hay videos activos. Confirmar que el drawer recibe el evento de `getEvent`; si no, la lista va con su SWR key (1 request al abrir) y se informa.
- [ ] **Step 7: Nuevo evento**:
  - En la pestaña FILES, `<EventVideos folderId={event.folderId} ensureFolderId={async () => currentFormDataRef.current.folderId} expiresAt={videoExpiresAt(event)} />`. El vencimiento se actualiza si cambian las fechas del formulario.
  - Precargar con `preload(key, fetcher)` cuando `draftReady`.
  - Al pasar a alquiler, con videos activos en la carpeta: sumar al aviso existente `"y N videos"` y borrarlos con `remove`.
  - El bloqueo de finalizar ya lo cubre `uploadStore` (clave `<folderId>|videos`): verificarlo a mano.
- [ ] **Step 8: Verificar** `npm test`, `npx tsc --noEmit`, `npx next lint --quiet` y diagnósticos. A mano en QA:
  - Subir en Nuevo evento, cambiar de pestaña y volver: sigue el progreso.
  - Finalizar: el video aparece en la página del evento.
  - El drawer lo muestra.
  - Mobile 390 px.
- [ ] **Step 9: Commit**: `git add src/app/api/getEvent/route.ts src/utils/eventScope.ts src/utils/eventScope.test.ts src/app/new-event/page.tsx src/components/DrawerContent/DrawerContent.tsx "src/app/event/[id]/page.tsx" && git commit -m "feat: videos del evento — Nuevo evento, drawer y getEvent"`

### Task 6: Cron diario de borrado

**Files:**
- Create: `src/app/api/cron/eventVideos/route.ts`
- Modify: `vercel.json` (hoy `{}`)

**Interfaces:**
- Consumes: Task 1 (`planVideoCleanup`, `planDriveSweep`), Task 2 (`markDeleted`, `deleteFromDrive`, `listEventVideoFiles`, `deleteDriveFile`).

- [ ] **Step 1: `vercel.json`**: `{ "crons": [{ "path": "/api/cron/eventVideos", "schedule": "0 9 * * *" }] }`.
- [ ] **Step 2: Endpoint `GET`** (sin `withAuth`; exige `Authorization: Bearer ${process.env.CRON_SECRET}`, sin `CRON_SECRET` → 500 y no hace nada; secreto distinto → 401):
  1. Activos de `event_videos` + eventos de sus `folderId` (un `find` con `$in`, proyección de `VideoEventInfo`) → `planVideoCleanup`.
  2. Para cada uno: `markDeleted(reason, null)` → `deleteFromDrive`.
  3. Reintentar `status:'deleted'` sin `driveDeletedAt`.
  4. `listEventVideoFiles` + todos los `fileId` de `event_videos` → `planDriveSweep` → `deleteDriveFile`.
  5. Responder `{ expired, rental, orphan, retried, swept, failed }`.
  - Corte de seguridad: como mucho 200 borrados por corrida; lo que quede, al día siguiente.
- [ ] **Step 3: Verificar** con `npx tsc --noEmit` y `npx next lint --quiet`. A mano en local, con `CRON_SECRET` en `.env.local` y QA: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/eventVideos` con un video de prueba en un evento de QA de fecha vieja → aparece en `expired` y se borra de Drive. Sin header → 401.
- [ ] **Step 4: Commit**: `git add vercel.json src/app/api/cron/eventVideos/route.ts && git commit -m "feat: videos del evento — cron diario de borrado"`

### Task 7: Documentación y revisión antes de prod

**Files:**
- Modify: `CLAUDE.md` (regla nueva "Videos del evento", colección `event_videos`, `CRON_SECRET` en variables, quitar "La carpeta `videos/` está reservada…" de la sección de subidas)

- [ ] **Step 1: CLAUDE.md**: resumen de la spec en el estilo de las otras reglas:
  - Drive Degano App y por qué no S3 ni Vercel.
  - Vencimiento calculado.
  - Permisos.
  - Cron y huérfanos.
  - Drive es el mismo en QA y prod.
- [ ] **Step 2: Correr** `npm test`, `npx tsc --noEmit` y `npx next lint --quiet` (todo sin errores).
- [ ] **Step 3: Revisión independiente** (subagente revisor, modelo más capaz) de todo lo de las Tareas 1–6. Arreglar lo Crítico/Importante con un test que falle primero.
- [ ] **Step 4: `next build`** si :3000 está libre; si no, pedírselo al usuario.
- [ ] **Step 5: Antes del deploy, el usuario** carga `CRON_SECRET` en Vercel Production.
- [ ] **Step 6: Commit**: `git add CLAUDE.md && git commit -m "docs: videos del evento en CLAUDE.md"`
