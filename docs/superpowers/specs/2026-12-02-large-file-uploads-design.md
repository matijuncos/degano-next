# Subida de archivos pesados (en partes, con progreso y reintentos)

Fecha: 02/12/2026 · Estado: aprobado por el usuario (03/12/2026)

## Por qué

Un cliente subió un `.wav` de 65 MB a un evento: tardaba y terminaba en error ("Error al subir archivos"). En local
funcionaba. Hoy `FilesHandlerComponent` sube cada archivo en **una sola request** `PUT` a S3 (URL firmada de 60 s,
sin progreso, sin reintento, archivos de a uno). En una conexión doméstica, 65 MB son 1-3 min de subida: cualquier corte
tira el archivo entero, el cliente no ve avance y el error no dice el motivo. Si falla el 3.º de 3 archivos, los 2
primeros quedan en S3 pero no se guardan en el evento (huérfanos).

## Objetivo

Que subir archivos pesados (audio sin comprimir, sets, documentos grandes) **funcione en conexiones comunes**:

- Archivos grandes en **partes** (S3 multipart): varias partes en paralelo, **reintento por parte**, sin reenviar todo.
- **Barra de progreso real** por archivo ("set.wav — 42 de 65 MB").
- **Mensajes con el motivo real** (tamaño, tipo, corte de red y reintento).
- Cada archivo que termina **se guarda en el evento** en ese momento (un fallo posterior no se lleva a los anteriores).
- Aviso si se intenta cerrar la pestaña mientras sube.

### No-objetivos

- **Videos grandes / borrado automático al mes del evento:** NO ahora (Juan analiza costos). Queda preparado (ver
  "Pensado para después").
- No cambia dónde se guardan los archivos (`degano-events-files`, `<folderId>/` y Música en `<folderId>/musica`) ni
  cómo se descargan, renombran o borran.
- No cambia las otras subidas de la app (presupuestos, bandas, póliza, equipos): siguen con `/api/uploadToS3`.

### Anti-objetivos

- Que un archivo quede en el evento sin estar completo en S3, o en S3 a medias cobrando (partes huérfanas).
- Que se puedan subir videos grandes antes de que Juan lo decida.
- Requests de más: no pedir una URL por parte en requests separadas.
- Tocar la configuración del bucket (CORS) si se puede evitar.

## Enfoques considerados

- **A. Subida en partes (S3 multipart)** ← **elegido por el usuario.** Partes de ~10 MB, 4 en paralelo, reintento por
  parte, progreso. Archivos chicos: una sola request (con progreso y reintento).
- **B. Arreglo mínimo:** una sola request con progreso, reintento del archivo entero, URL más larga y mensajes claros.
  Más simple, pero en conexión inestable cada reintento reenvía todo el archivo.

## Diseño (decidido)

### Límites (decisión de Claude, a validar)

- **Hasta 1 GB por archivo** (audio, imágenes, documentos, texto).
- **Video: se mantiene el límite actual de 100 MB** hasta que Juan decida (evita subir videos grandes antes de tiempo).
- Tipos permitidos: los mismos de hoy (servidor: `image/` salvo SVG, `audio/`, `video/`, PDF, Word, Excel, txt, csv).
  El selector deja de ofrecer `.svg` (el servidor ya lo rechaza).
- Si el navegador manda el tipo vacío, se deduce por la extensión (`.wav` → `audio/wav`, etc.); si no se puede
  deducir, se rechaza con mensaje claro.

### Servidor

Endpoint nuevo `POST /api/uploadMultipart` (solo bucket de eventos, mismo `requireAuth` y `rateLimit` que
`/api/uploadToS3`), con `action`:

- `start` `{ fileName, fileType, fileSize, folder }` → valida tipo y tamaño (límites de arriba, **también en el
  servidor**), crea el multipart (`CreateMultipartUpload`, `ContentType`) y devuelve `{ uploadId, key, url, partSize,
  partUrls: string[] }` con **todas** las URLs firmadas de las partes en la misma respuesta (1 GB / 10 MB = 100 URLs).
  URLs con vencimiento largo (**12 h**, decisión de Claude) para que ni un archivo de 1 GB en una conexión lenta
  (~1 Mbps ≈ 2,5 h) se quede sin URL; no hace falta una acción para renovarlas.
- `complete` `{ key, uploadId }` → el servidor arma la lista de partes con `ListParts` (así el navegador **no necesita
  leer el `ETag`** y no hay que tocar el CORS del bucket) y llama `CompleteMultipartUpload`. Devuelve `{ url }`.
- `abort` `{ key, uploadId }` → `AbortMultipartUpload` (al cancelar o fallar del todo).
- `key` siempre dentro de la carpeta pedida (`<folderId>/...` o `<folderId>/musica/...`, misma regla de nombre que hoy:
  `<nanoid>-<nombre>`); `complete`/`abort` solo aceptan keys de ese bucket.

Archivos chicos (< ~15 MB): siguen por `/api/uploadToS3` (una request), pero con progreso y reintento en el
navegador y URL con más vencimiento.

### Navegador

- Lógica de partes/reintentos en una función pura testeada (`src/utils/multipartPlan.ts` o similar): cuántas partes,
  rangos de bytes, progreso agregado, política de reintento (p. ej. 3 intentos con espera creciente), deducción de tipo
  por extensión, validación de tamaño/tipo y textos de error.
- Subida de cada parte con `XMLHttpRequest` (para tener progreso de subida; `fetch` no lo da), 4 en paralelo.
- `FilesHandlerComponent`:
  - Cola de archivos; por cada uno: barra de progreso + estado (subiendo / reintentando / listo / error con motivo).
  - **Al terminar cada archivo**, se guarda en el evento (evento ya creado: `updateEvent` con cuerpo parcial
    `listUpdateBody`, como hoy; Nuevo evento: queda en el formulario/borrador, como hoy).
  - Si un archivo falla definitivamente: `abort` de su multipart, mensaje con el motivo, y los demás siguen.
  - `beforeunload` mientras haya subidas en curso.
  - El rechazo del selector muestra el motivo real (tamaño con el máximo / tipo).
- Funciona igual en Archivos y Música, en la página del evento y en Nuevo evento (regla 10: el evento llega por
  props; nunca `selectedEvent` a ciegas).

### Limpieza de partes huérfanas

Si una subida en partes se corta y nunca se completa ni aborta (cerraron la pestaña), S3 **guarda y cobra** esas
partes. Se agrega una regla de ciclo de vida en el bucket **"AbortIncompleteMultipartUpload a 1 día"** (configuración
única en la consola de AWS; la hace el usuario con instrucciones).

### Performance

- Por archivo grande: 1 request `start` (con todas las URLs) + N partes directo a S3 + 1 `complete` + 1 `updateEvent`.
- Archivo chico: 1 `uploadToS3` + 1 PUT + 1 `updateEvent`.
- Mientras sube: barra de progreso por archivo; nada bloquea el resto de la página.

### Integración con lo existente

- Dónde se sube: `FilesHandlerComponent` en página del evento (Archivos y Música), Nuevo evento y `MusicForm`.
- Borrador de Nuevo evento: los archivos terminados quedan en el formulario como hoy (sin cambio de formato).
- Dónde se muestran/descargan/renombran/borran: sin cambios (mismos `EventFile` `{ url, name, mimeType, uploadedAt }`).
- Permisos: igual que hoy. En pantalla sube solo quien tiene `canUploadFiles` (hoy solo admin); el control de archivos
  queda solo por pantalla (decisión previa del usuario); el servidor exige sesión (`requireAuth`) como `/api/uploadToS3`.
- Datos viejos: nada que migrar.
- Mobile 390px: barras de progreso apiladas.
- Vercel Hobby (10 s, 4,5 MB): los bytes nunca pasan por Vercel; `start`/`complete` son rápidos.

### Tests (lógica pura, Vitest)

Partes y rangos (archivo justo en el borde, 1 parte, 100 partes), progreso agregado, reintentos (cuándo reintentar y
cuándo abortar), deducción de tipo por extensión, validación de tamaño/tipo (incluido video > 100 MB) y textos de error.

## Decisiones de la revisión (decisión de Claude, a validar)

1. **Causa del error del cliente:** no hay registro del incidente. El diseño cubre todas las causas posibles (corte en
   una subida larga, vencimiento de la URL, tipo vacío o distinto al firmado, falla del guardado en el evento) y los
   mensajes nuevos dirán cuál fue. **Primer paso del plan:** reproducir en QA con la red limitada del navegador (DevTools
   → "Slow 4G") el `.wav` de 65 MB con el código actual, para confirmar la falla antes de construir.
2. **La regla de limpieza de partes huérfanas es requisito para el deploy** (no una nota): se configura antes de subir
   el código a producción, con instrucciones paso a paso. Antes de agregarla, mirar si el bucket ya tiene reglas de
   ciclo de vida, para sumarla sin pisar las que haya.
3. **Permisos de AWS:** la clave de la app tiene `AmazonS3FullAccess` (confirmado por el usuario, 03/12/2026), que
   incluye `ListMultipartUploadParts` y `AbortMultipartUpload`. No hay que tocar IAM.

## Pensado para después (videos con borrado)

Cuando Juan lo apruebe: los videos irían a `videos/<folderId>/...` (prefijo propio al principio de la ruta para que una
regla de S3 los alcance), con límite propio (p. ej. 5 GB), tarea diaria que los borra al mes del fin del evento y
regla que elimina sus versiones viejas a los 7 días. Este diseño no cierra ese camino: el `start` ya decide la carpeta
y el límite según el tipo.

## Queda para el builder

- Nombres exactos de archivos/funciones y del endpoint.
- Umbral exacto chico/grande, tamaño de parte y paralelismo (dentro de lo propuesto).
- Textos finales de los mensajes (español, tono de la app).
