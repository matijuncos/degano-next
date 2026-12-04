# Videos del evento en Google Drive — Diseño

Fecha: 2026-12-03. Decisiones de Juan + acordadas con el usuario.

## Requisitos (Juan)
- Costo **$0**: los videos van al Google Drive de la cuenta **Degano App** (la ya conectada, scope `drive.file`, 15 GB, ~14,96 GB libres).
- Se suben **uno o varios** videos por evento, al **crear** o al **editar** el evento. Uno nuevo no reemplaza a otro.
- **Todos** los usuarios (admin, manager, viewer) descargan.
- Permisos de subir/borrar: **iguales a los archivos de hoy** — subir `canUploadFiles` (solo admin), borrar `canDeleteFiles` (admin y manager).
- Borrado automático **3 días después de FINALIZADO el evento**. Si cambia la fecha del evento, el borrado se mueve.
- Máximo **2 GB** por video hoy; el sistema preparado para más (constante, sin cargar el archivo en memoria).
- Borrado manual con **confirmación previa**: lo saca del evento y de Drive.
- Nadie entra al Drive: subir y descargar solo desde la app.

## Decisiones técnicas
1. **Colección propia `event_videos`**, atada al evento por `folderId` (todos los eventos nuevos lo tienen; a los viejos se les asigna con `/api/eventFiles` `action:'folder'`). El evento NO guarda los videos: así Nuevo evento no necesita formulario/borrador para ellos (se listan por carpeta), `postEvent`/`updateEvent` no cambian y una copia vieja del evento nunca pisa la lista.
   ```
   { _id, folderId, fileId (único), name, size, mimeType, uploadedAt, uploadedBy,
     status: 'active' | 'deleted', deletedAt?, deletedBy?,
     deleteReason?: 'manual' | 'expired' | 'orphan' | 'rental', driveDeletedAt? }
   ```
   Los borrados quedan como registro ("Video X eliminado el …").
2. **Vencimiento calculado al leer, nunca guardado:** `fin del evento (endDate, o date si no hay) + 72 h`. Cambiar la fecha del evento mueve el borrado sin sincronizar nada. Fechas como string ISO o `Date`.
3. **Subida directa navegador → Google** (subida retomable de Drive): el servidor abre la sesión (control de permiso, tipo, tamaño, espacio libre, evento vencido) mandando el `Origin` del navegador para que el PUT tenga CORS; el navegador sube partes de 16 MiB en orden, retoma desde lo recibido (consulta `Content-Range: bytes */total`). Después `attach`: el servidor verifica el archivo en Drive (marca `appProperties`, tamaño, tipo), lo hace "cualquiera con el link (lector)" y lo inserta en `event_videos` (idempotente por `fileId`). Nada pasa por Vercel.
4. **Descarga directa desde Google:** `https://drive.usercontent.google.com/download?id=<fileId>&export=download&confirm=t` (`confirm=t` saltea la página de virus). Se abre sin salir de la app (Google responde como descarga). En Drive el archivo lleva el nombre original. Plan B aceptado: si Google muestra su página, se toca "Descargar de todos modos".
   - **Por qué no por Vercel:** Hobby tiene 10 GB/mes de Fast Origin Transfer y al pasarse pausa TODA la app (503) hasta 30 días.
5. **Borrado:** primero `status:'deleted'` en Mongo, después `files.delete` definitivo en Drive (sin papelera). Si Drive falla, queda sin `driveDeletedAt` y el cron reintenta.
6. **Cron diario de Vercel** (`/api/cron/eventVideos`, 09:00 UTC = 06:00 AR, protegido con `CRON_SECRET`):
   - vencidos → `expired`; evento alquiler → `rental`; sin evento y subido hace > 2 días → `orphan` (Nuevo evento abandonado, "empezar de cero", evento borrado).
   - reintenta borrados de Drive pendientes.
   - barrido de Drive: archivos de la app con `appProperties.kind = 'event-video'` que no están en `event_videos` y tienen > 2 días (subida que nunca se guardó) → se borran.
7. **Sin carpeta de Drive ni variable nueva para la carpeta:** los videos se identifican por `appProperties` (`kind: 'event-video'`, `folderId`). Única variable nueva: `CRON_SECRET`.

## Puntos de integración
- **Nuevo evento** (pestaña Archivos): bloque "Videos" con el `folderId` del formulario. Pasar a alquiler borra los videos subidos (con el aviso que ya existe). No se finaliza con videos subiendo (la clave del `uploadStore` es `<folderId>|videos`, ya la cubren `anyActiveFor`/`anyPendingFor`).
- **Página del evento:** pestaña Archivos y acordeón "Archivos" (no en alquiler).
- **Drawer del calendario:** lista con Descargar (sin subir/borrar).
- **`getEvent`:** agrega `videos` del evento (misma request) → la página y el drawer no hacen requests extra. `updateEvent` ignora `videos` del cuerpo (`withoutFileFields`).
- **Permisos:** listar/descargar `withAuth` (todos); `start`/`attach` `canUploadFiles`; `remove` `canDeleteFiles`. `sanitizeEventForRole` no toca `videos`.
- **Alquiler:** sin videos (UI oculta; servidor rechaza `start` si el evento es alquiler; cron los borra).
- **PDF:** sin videos. **Mobile 390px:** subir desde la galería y descargar.
- **Datos viejos:** nada que migrar.
- **Performance:** ver evento 0 requests extra; Nuevo evento 1 (precargada al montar); subir 2 a la app por video (`start`, `attach`) + partes directo a Google; descargar 0.

## Riesgos a verificar primero (Tarea 4)
- CORS del PUT a Drive desde el navegador y lectura del header `Range` en la respuesta 308.
- Descarga con `confirm=t` de un video > 100 MB en compu y iPhone, sin página de Google.
