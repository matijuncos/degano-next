# Subida de archivos pesados — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que `FilesHandlerComponent` suba archivos de hasta 1 GB (ej. `.wav` de 65 MB) en partes, con progreso, reintentos, mensajes con el motivo real y guardado por archivo.

**Architecture:** Lógica pura (límites, tipo por extensión, partes, reintentos, cola) en `src/utils/` con tests. Un endpoint nuevo `POST /api/uploadMultipart` (start/complete/abort) firma todas las partes en una respuesta. En el navegador, un orquestador con dependencias inyectadas (testeable) sube con `XMLHttpRequest`; el componente solo muestra la cola y guarda cada archivo al terminar.

**Tech Stack:** Next.js 14 App Router, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (ya instalados), Mantine v8 (`Progress`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-large-file-uploads-design.md`

## Global Constraints

- Código en inglés; comentarios, textos de UI y mensajes en español; commits en español con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commitear SOLO los archivos tocados (`git add <archivo>`), nunca `-A`.
- Límite por archivo: `MAX_FILE_BYTES = 1024 ** 3` (1 GB). Video: `MAX_VIDEO_BYTES = 100 * 1024 ** 2` (100 MB).
- Umbral de subida en partes: `MULTIPART_THRESHOLD = 15 * 1024 ** 2`; parte: `PART_SIZE = 10 * 1024 ** 2`; `PARALLEL_PARTS = 4`; `MAX_ATTEMPTS = 3`.
- URLs de partes: `PART_URL_EXPIRES_S = 12 * 60 * 60`. URL de subida simple (`/api/uploadToS3`): `900` s (antes 60).
- Bucket solo `degano-events-files` (`AWS_S3_EVENTS_BUCKET_NAME`); carpetas `<folderId>/` y `<folderId>/musica/`; key `<folder>/<nanoid>-<nombre>`; URL pública `https://<bucket>.s3.<AWS_REGION>.amazonaws.com/<key>` (igual que hoy).
- La carpeta `videos/` queda reservada (no se acepta como `folder`).
- Tipos permitidos: los de hoy (`image/` salvo `image/svg+xml`, `audio/`, `video/`, PDF, Word, Excel, `text/plain`, `text/csv`). El selector deja de ofrecer `.svg`.
- Regla 10 de CLAUDE.md: el evento llega por props; nunca `{...selectedEvent}` viejo al guardar; solo `listUpdateBody`.
- Antes de "listo": `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`, diagnósticos del editor, revisor independiente, `next build`.

## Review Focus

1. **Archivo con `type` vacío** (`.wav` en Windows/algunos navegadores): se deduce por extensión y el MISMO tipo va en la firma y en el header del PUT (hoy firma `''` y manda `''` → posible causa del error). Tests: Task 1 (`resolveFileType`) y Task 4 (el `put` recibe el tipo deducido).
2. **Cambiar de pestaña o de página mientras sube en Nuevo evento:** al terminar, solo se agrega la lista de archivos al formulario, sin pisar lo que se editó mientras tanto. Test: Task 1 (`withFileList`) + prueba manual Task 6.
3. **Falla el 2.º de 3 archivos:** el 1.º queda guardado en el evento y el 3.º se sube igual. Test: Task 2 (`processSequentially`).
4. **Bordes de tamaño:** exactamente 15 MB (va simple), 15 MB + 1 (partes), múltiplo exacto de 10 MB (sin parte vacía), 1 GB exacto (ok), 1 GB + 1 (rechazo), video 100 MB + 1 (rechazo). Tests: Task 1.
5. **Cerrar la pestaña a mitad:** aviso `beforeunload`; si igual se cierra, las partes las borra la regla de S3 (requisito de deploy, Task 6). Prueba manual Task 6.

---

### Task 0: Reproducir la falla en QA (sin código)

- [ ] **Step 1:** Con el server del usuario en :3000 (`MONGODB_DB=degano-app-qa`), abrir un evento de QA → Archivos, DevTools → Network → "Slow 4G", subir un `.wav` de ~65 MB con el código actual.
- [ ] **Step 2:** Anotar en el resumen de la tarea qué falló (request, status, mensaje de consola). Probar también un `.wav` con `file.type` vacío si se puede (Chrome en Windows). No bloquea el resto: el diseño cubre todas las causas.
- [ ] **Step 3:** Si se subió algo, NO borrarlo de S3 desde QA sin avisar (S3 es el de prod); quitarlo solo del evento de QA.

---

### Task 1: Reglas de subida (puras)

**Files:**
- Create: `src/utils/uploadRules.ts`
- Test: `src/utils/uploadRules.test.ts`
- Modify: `src/utils/eventScope.ts` (agregar `withFileList`), `src/utils/eventScope.test.ts` si existe (si no, en `uploadRules.test.ts`)
- Modify: `src/app/api/uploadToS3/route.ts` (usar `isAllowedFileType` de acá; `expiresIn: 900`)

**Interfaces:**
- Produces:
  - constantes de Global Constraints (exportadas).
  - `isAllowedFileType(type: string): boolean` (movida tal cual desde `uploadToS3/route.ts`).
  - `resolveFileType(name: string, type: string): string` → `type` si no está vacío; si no, por extensión (mapa: wav→audio/wav, mp3→audio/mpeg, ogg→audio/ogg, flac→audio/flac, m4a→audio/mp4, aac→audio/aac, mp4→video/mp4, mov→video/quicktime, avi→video/x-msvideo, wmv→video/x-ms-wmv, flv→video/x-flv, mkv→video/x-matroska, png, jpg/jpeg, gif, webp, pdf, doc, docx, xls, xlsx, txt→text/plain, csv→text/csv); desconocida → `''`.
  - `type UploadRejection = 'too_large' | 'video_too_large' | 'type_unknown' | 'type_not_allowed' | 'empty'`
  - `validateUpload(f: { name: string; size: number; type: string }): UploadRejection | null` (usa `resolveFileType`; `size === 0` → `'empty'`).
  - `needsMultipart(size: number): boolean` → `size > MULTIPART_THRESHOLD`.
  - `planParts(size: number, partSize = PART_SIZE): { partNumber: number; start: number; end: number }[]` (`end` exclusivo, `partNumber` desde 1).
  - `isEventFolder(folder: string): boolean` → segmentos `[A-Za-z0-9_-]+`, 1 o 2 segmentos, el 2.º solo `musica`, el 1.º distinto de `videos`.
  - `isEventUploadKey(key: string): boolean` → `<folder válido>/<algo sin '/'>`.
  - `type UploadErrorReason = UploadRejection | 'network' | 'expired' | 'server' | 'save' | 'aborted'`
  - `uploadErrorMessage(reason: UploadErrorReason, fileName: string, detail?: string): string` (español; `too_large` menciona "1 GB", `video_too_large` "100 MB", `network` "se cortó la conexión… reintentamos 3 veces", `server`/`save` incluyen `detail` si viene).
  - `withFileList<T extends object>(prev: T, field: FileListField, list: unknown[], folderId?: string): T` en `eventScope.ts` → copia de `prev` con solo esa lista (y `folderId` si viene).

- [ ] **Step 1: Tests que fallan** — en `uploadRules.test.ts`:
  - `resolveFileType('set.WAV', '')` → `'audio/wav'`; `resolveFileType('a.wav', 'audio/x-wav')` → `'audio/x-wav'`; `resolveFileType('x.zzz', '')` → `''`.
  - `validateUpload({name:'a.wav', size:1024**3, type:''})` → `null`; con `1024**3 + 1` → `'too_large'`; `{name:'v.mp4', size:100*1024**2 + 1, type:'video/mp4'}` → `'video_too_large'`; `{name:'i.svg', size:10, type:'image/svg+xml'}` → `'type_not_allowed'`; `{name:'x.zzz', size:10, type:''}` → `'type_unknown'`; size 0 → `'empty'`.
  - `needsMultipart(15*1024**2)` → false; `+1` → true.
  - `planParts(30*1024**2)` → 3 partes, última `end === 30*1024**2`; `planParts(25*1024**2)` → 3, última de 5 MB; `planParts(1024**3).length` → 103 (1 GB / 10 MB, redondeo hacia arriba); `planParts(1)` → `[{partNumber:1,start:0,end:1}]`.
  - `isEventFolder('evt-abc_1')` true; `'evt-abc/musica'` true; `'evt-abc/otra'` false; `'videos/evt-abc'` false; `'../x'` false; `''` false; `'a/b/c'` false.
  - `isEventUploadKey('evt-a/xyz-set.wav')` true; `'evt-a/musica/xyz-s.wav'` true; `'videos/evt-a/x.mp4'` false.
  - `uploadErrorMessage('too_large','a.wav')` contiene `'1 GB'` y `'a.wav'`; `('server','a.wav','Bucket no válido')` contiene `'Bucket no válido'`.
  - `withFileList({ a: 1, files: [] }, 'files', [{url:'u'}], 'evt-1')` → `{ a: 1, files: [{url:'u'}], folderId: 'evt-1' }` y no muta `prev`.
- [ ] **Step 2:** `npx vitest run src/utils/uploadRules.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar. Nota sobre `planParts(1024**3)`: S3 exige ≤ 10 000 partes y ≥ 5 MB salvo la última, ok con 10 MB.
- [ ] **Step 4:** Mover `isAllowedFileType` y sus sets de `uploadToS3/route.ts` a `uploadRules.ts` (importarla en la ruta); `expiresIn: 900`.
- [ ] **Step 5:** `npx vitest run src/utils/uploadRules.test.ts` → PASS; `npx tsc --noEmit` sin errores.
- [ ] **Step 6: Commit** `feat: reglas de subida de archivos (tipo por extensión, límites, partes)`.

---

### Task 2: Cola y reintentos (puros, async)

**Files:**
- Create: `src/utils/uploadQueue.ts`
- Test: `src/utils/uploadQueue.test.ts`

**Interfaces:**
- Produces:
  - `class UploadHttpError extends Error { status: number }` (status `0` = red).
  - `isRetryable(err: unknown): boolean` → `UploadHttpError` con status `0`, `408`, `429` o `>= 500`; resto false. `AbortError` (`err.name === 'AbortError'`) → false.
  - `retryDelayMs(attempt: number): number` → `[1000, 3000][attempt - 1] ?? 6000` (attempt desde 1, espera ANTES del reintento).
  - `withRetry<T>(fn: (attempt: number) => Promise<T>, opts?: { attempts?: number; sleep?: (ms: number) => Promise<void>; onRetry?: (attempt: number, err: unknown) => void }): Promise<T>` (default `attempts = MAX_ATTEMPTS`).
  - `runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void>` → nunca más de `concurrency` a la vez; al primer error deja de tomar items nuevos, espera los que están en curso y rechaza con ese error.
  - `processSequentially<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<Array<{ item: T; ok: true; value: R } | { item: T; ok: false; error: unknown }>>` → de a uno, sigue con el siguiente aunque uno falle.

- [ ] **Step 1: Tests que fallan:**
  - `withRetry`: falla con `new UploadHttpError(500)` dos veces y luego resuelve → resuelve, `fn` llamada 3 veces, `sleep` llamado con `1000` y `3000`.
  - `withRetry`: `UploadHttpError(403)` → rechaza en el 1.er intento (no reintenta).
  - `withRetry`: `UploadHttpError(0)` siempre → rechaza tras 3 intentos con ese error.
  - `runPool` con 10 items, concurrency 4, workers que esperan una promesa controlada → máximo simultáneo observado `=== 4`; todos procesados.
  - `runPool`: item 2 falla → rechaza con ese error y los items no iniciados no se procesan.
  - `processSequentially(['a','b','c'], fn)` con `fn('b')` rechazando → `[{ok:true}, {ok:false}, {ok:true}]` y `fn` llamada para `'c'` (Review Focus 3).
- [ ] **Step 2:** `npx vitest run src/utils/uploadQueue.test.ts` → FAIL.
- [ ] **Step 3:** Implementar (sleep por defecto con `setTimeout`).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat: cola de subida con reintentos y paralelismo`.

---

### Task 3: Endpoint `POST /api/uploadMultipart`

**Files:**
- Create: `src/lib/s3Client.ts` → `export const s3: S3Client` (mismas credenciales/región que hoy) y `export const EVENTS_BUCKET = process.env.AWS_S3_EVENTS_BUCKET_NAME || 'degano-events-files'`, `export function publicS3Url(bucket: string, key: string): string`.
- Modify: `src/app/api/uploadToS3/route.ts` → usar `s3` y `publicS3Url` de `s3Client.ts` (sin cambiar comportamiento).
- Create: `src/app/api/uploadMultipart/route.ts`
- Modify: `src/utils/uploadRules.ts` + test → `planStart(body: unknown): { ok: true; fileName: string; fileType: string; fileSize: number; folder: string; partCount: number } | { ok: false; error: string }` (valida campos, `isEventFolder`, `validateUpload` con el mensaje de `uploadErrorMessage`, y `needsMultipart(fileSize)` true; si es chico → error "usar subida simple").

**Interfaces:**
- Consumes: Task 1 (`planStart`, `isEventUploadKey`, `PART_SIZE`, `PART_URL_EXPIRES_S`, `MAX_FILE_BYTES`, `MAX_VIDEO_BYTES`).
- Produces (contrato HTTP, todas `POST` con `{ action, ... }`, errores `{ error: string }`):
  - `start` `{ fileName, fileType, fileSize, folder }` → `200 { uploadId, key, url, partSize, partUrls: string[] }` (`partUrls[i]` = parte `i+1`) | `400`.
  - `complete` `{ key, uploadId }` → `200 { url }` | `400` (key inválida, sin partes, o tamaño total > límite: en ese caso hace `AbortMultipartUpload` antes de responder).
  - `abort` `{ key, uploadId }` → `200 { ok: true }` (si S3 dice `NoSuchUpload`, también 200).

- [ ] **Step 1: Tests que fallan** de `planStart`: body válido de 65 MB `.wav` en `'evt-a/musica'` → `ok`, `partCount === 7`, `fileType === 'audio/wav'` cuando viene `''`; `folder: 'videos/x'` → error; `fileSize: 5` → error (chico); `fileSize: 1024**3 + 1` → error con "1 GB"; falta `fileName` → error.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar `planStart` → PASS.
- [ ] **Step 4:** Ruta: `rateLimit(req, { key: 'uploadMultipart', limit: 60, windowMs: 60_000 })` + `requireAuth()` como `uploadToS3`. `start`: `CreateMultipartUploadCommand({ Bucket: EVENTS_BUCKET, Key, ContentType: fileType })`, key `${folder}/${nanoid()}-${fileName}`, firmar `UploadPartCommand` por parte con `Promise.all` y `expiresIn: PART_URL_EXPIRES_S`. `complete`: `isEventUploadKey`, `ListPartsCommand` (≤ 1000 partes, alcanza), sumar `Size`, si > `MAX_FILE_BYTES` → abort + 400; `CompleteMultipartUploadCommand` con `Parts: [{ PartNumber, ETag }]` ordenadas. `abort`: `isEventUploadKey` + `AbortMultipartUploadCommand`. `try/catch` → `500 { error: 'No se pudo … (S3)' }` con `console.error`.
- [ ] **Step 5:** Prueba de humo en QA con el server del usuario (si está en :3000): `curl` no sirve (Auth0); queda para Task 6 en navegador. Acá: `npx tsc --noEmit` y `npx next lint --quiet` sin errores.
- [ ] **Step 6: Commit** `feat: endpoint de subida en partes a S3 (start/complete/abort)`.

---

### Task 4: Orquestador de subida en el navegador

**Files:**
- Create: `src/utils/uploadFile.ts`
- Test: `src/utils/uploadFile.test.ts`

**Interfaces:**
- Consumes: Task 1 (`resolveFileType`, `needsMultipart`, `planParts`, `validateUpload`, `uploadErrorMessage`, `PARALLEL_PARTS`), Task 2 (`withRetry`, `runPool`, `UploadHttpError`).
- Produces:
  - `type PutFn = (url: string, body: Blob, contentType: string | null, onProgress: (loaded: number) => void, signal: AbortSignal) => Promise<void>` (rechaza con `UploadHttpError`).
  - `type UploadApi = { post: (path: string, body: object) => Promise<any> }` (rechaza con `Error(mensaje del servidor)`; status ≥ 500 → `UploadHttpError`).
  - `class UploadFailure extends Error { reason: UploadErrorReason }` (mensaje = `uploadErrorMessage`).
  - `uploadFile(file: File, folder: string, deps: { api: UploadApi; put: PutFn; signal: AbortSignal; onProgress: (loaded: number, total: number) => void; onRetry?: () => void }): Promise<{ url: string; name: string; mimeType: string; uploadedAt: string }>`
    - Chico: `api.post('/api/uploadToS3', { fileName, fileType, bucket: 'events', folder })` → `put(signedUrl, file, fileType, …)` con `withRetry`.
    - Grande: `start` → `runPool(planParts, PARALLEL_PARTS, part => withRetry(() => put(partUrls[n-1], file.slice(start,end), null, …)))` → `complete`. Ante cualquier falla después de `start`: `abort` (sin esperar a que salga bien) y rechazar con `UploadFailure`.
    - Progreso agregado: suma del `loaded` actual de cada parte (un reintento vuelve esa parte a 0).
    - Motivo: rechazo de `validateUpload` → esa razón sin llamar a la API; `UploadHttpError(403)` del PUT → `'expired'`; status 0 tras reintentos → `'network'`; error de la API → `'server'` con el texto; `signal.aborted` → `'aborted'`.
  - `xhrPut: PutFn` (implementación real con `XMLHttpRequest`, `upload.onprogress`, `onerror` → `UploadHttpError(0)`, status ≥ 300 → `UploadHttpError(status)`, `signal` → `xhr.abort()`; `contentType` null → no setea header). Sin test unitario (DOM).
  - `jsonApi: UploadApi` (fetch real; valida `res.ok` y usa `data.error`).

- [ ] **Step 1: Tests que fallan** (con `api`/`put` falsos y `new File([new Uint8Array(n)], name, { type })`; para no reservar 65 MB reales, mockear `File` con `{ name, type, size, slice }`):
  - Archivo de 1 KB, `type: ''`, nombre `a.wav` → llama `/api/uploadToS3` con `fileType: 'audio/wav'` y `put` con `contentType 'audio/wav'` (Review Focus 1).
  - 30 MB → `start`, 3 `put` con `contentType null`, `complete`; devuelve la `url` de `complete`; `mimeType` resuelto.
  - Parte 2 falla con `UploadHttpError(0)` una vez → se reintenta y termina; `onRetry` llamado.
  - Parte 2 falla siempre con 403 → `abort` llamado con `{ key, uploadId }` y rechaza con `reason === 'expired'`.
  - `validateUpload` rechaza (`.svg`) → rechaza con `'type_not_allowed'` sin llamar a `api.post`.
  - Último `onProgress` antes de resolver: `loaded === total`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat: subida de un archivo en partes con progreso y reintentos`.

---

### Task 5: `FilesHandlerComponent` + padres

**Files:**
- Modify: `src/components/FilesHandlerComponent/FilesHandlerComponent.tsx` (`handleUploadClick`, Dropzone, lista de pendientes)
- Modify: `src/app/new-event/page.tsx:514-520` (`onEventUpdated` mergea solo la lista)
- Revisar sin cambio: `src/components/MusicForm/MusicForm.tsx:1326` (ya mergea solo `musicFiles`/`folderId`), `src/app/event/[id]/page.tsx` (usa el contexto; el servidor devuelve el evento completo).

**Interfaces:**
- Consumes: Task 4 (`uploadFile`, `xhrPut`, `jsonApi`, `UploadFailure`), Task 1 (`validateUpload`, `uploadErrorMessage`, `MAX_FILE_BYTES`, `withFileList`), Task 2 (`processSequentially`).

- [ ] **Step 1:** Estado por archivo pendiente: `{ id, file, status: 'pending' | 'uploading' | 'retrying' | 'done' | 'error', loaded, message? }` (key `id` = `nanoid()` al soltar). Barra Mantine `Progress` + texto "`nombre` — `X` de `Y` MB" (o "Reintentando…", o el mensaje de error en rojo). En 390 px se apilan (un renglón por archivo, nombre con `truncate`). El progreso se actualiza con throttle (como mucho cada ~200 ms por archivo) para no re-renderizar en cada evento de XHR.
- [ ] **Step 2:** `handleUploadClick`: `folderId` como hoy; lista base = `filesRef.current` (ref con la lista de la última render). `processSequentially(pendientes, async p => { const saved = await uploadFile(...); base = [...base, saved]; await persist(base) })`:
  - Evento creado: `PUT /api/updateEvent` con `listUpdateBody(_id, field, base, folderId)`; `!res.ok` → `UploadFailure('save', data.error)`. Con respuesta ok: si el componente sigue montado (`mountedRef`) → `setSelectedEvent(data.event || withFileList(selectedEvent, field, base, folderId))`; si ya no está montado, no tocar el contexto (lo guardado en la base queda; el evento se relee al abrirlo).
  - Sin crear: `setSelectedEvent(withFileList(eventRef.current, field, base, folderId))` (`eventRef` = último `selectedEvent` recibido).
  - Al terminar: los `done` salen de la lista de pendientes; los `error` quedan con su mensaje y botón quitar. Un aviso final: "N archivos subidos" / "N subidos, M con error".
  - El botón "Subir Archivos" sube solo los `pending`/`error` (reintentar = volver a tocar).
- [ ] **Step 3:** `beforeunload` (`e.preventDefault(); e.returnValue = ''`) mientras haya alguno `uploading`/`retrying`. **No se aborta al desmontar:** en Nuevo evento cambiar de pestaña desmonta el componente y la subida tiene que seguir (el resultado llega al padre por `onEventUpdated`). `signal` = un `AbortController` por tanda, solo para el botón quitar de un archivo en curso.
- [ ] **Step 4:** Dropzone: `maxSize={MAX_FILE_BYTES}`, quitar `.svg` del `accept`, `onReject` → `notify({ type: 'defaultError', message })` por archivo con `uploadErrorMessage` (`file-too-large` → `'too_large'`, `file-invalid-type` → `'type_not_allowed'`) en vez de `alert`. Al soltar, correr `validateUpload` (detecta video > 100 MB y tipo desconocido) y no agregar los rechazados (mismo aviso).
- [ ] **Step 5:** `new-event/page.tsx`: `onEventUpdated={(ev) => setEvent((prev) => { const next = withFileList(prev, 'files', ev.files, ev.folderId); onFormDataChange(next); return next; })}` (Review Focus 2).
- [ ] **Step 6:** `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`, getDiagnostics de los 3 archivos → sin errores.
- [ ] **Step 7: Commit** `feat: subida de archivos pesados con progreso, reintentos y guardado por archivo`.

---

### Task 6: Verificación, deploy y documentación

**Files:**
- Modify: `CLAUDE.md` (Convenciones → Archivos: subida en partes, límites, `/api/uploadMultipart`, regla de S3).
- Create: `docs/s3-lifecycle-abort-multipart.md` (pasos para el usuario).

- [ ] **Step 1: Pasos de la regla de S3** en el doc: S3 → `degano-events-files` → Management → mirar reglas existentes → Create lifecycle rule "abortar-subidas-incompletas", alcance todo el bucket (aceptar el aviso), solo "Delete expired object delete markers or incomplete multipart uploads" → "Delete incomplete multipart uploads" = 1 día. No tildar nada que borre objetos ni versiones.
- [ ] **Step 2: Prueba en navegador** (server del usuario en :3000, base QA): en un evento de QA, con "Slow 4G": `.wav` de 65 MB (en partes, progreso, termina, queda en el evento, se descarga bien), 3 archivos con uno inválido, cortar la red a mitad (DevTools Offline unos segundos → "Reintentando…" → termina), `.mp4` > 100 MB (rechazo con motivo), cerrar pestaña a mitad (aviso). En Nuevo evento: subir y mientras sube cambiar a la pestaña Cliente y editar un campo → al terminar el dato editado sigue y el archivo está en Archivos. Música: mismo caso en `musica/`. 390 px: barras legibles.
- [ ] **Step 3:** `npx tsc --noEmit`, `npx next lint --quiet`, `npm test`.
- [ ] **Step 4: Revisión independiente** (subagente revisor, modelo más capaz) de todo el diff desde `54dd007`: bugs con escenario, regla 10, permisos, performance, Vercel 10 s. Arreglar Crítico/Importante con test que falle primero.
- [ ] **Step 5:** `next build` si :3000 está libre; si no, pedírselo al usuario.
- [ ] **Step 6: Commit** `docs: subida en partes (CLAUDE.md y regla de S3)`; avisar al usuario que la regla de S3 va ANTES del deploy y cuántas requests hace (archivo grande: 1 start + N partes a S3 + 1 complete + 1 updateEvent; chico: 1 + 1 + 1).
