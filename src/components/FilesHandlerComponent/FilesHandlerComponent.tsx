'use client';
import '@mantine/dropzone/styles.css';
import { Box, Button, Flex, Loader, Progress, TextInput, Tooltip } from '@mantine/core';
import { Group, Text, rem } from '@mantine/core';
import {
  IconUpload,
  IconPhoto,
  IconTrash,
  IconFile,
  IconFileMusic,
  IconVideo,
  IconFileTypePdf,
  IconFileText,
  IconFileZip,
  IconDownload,
  IconEye,
  IconPencil
} from '@tabler/icons-react';
import { Dropzone } from '@mantine/dropzone';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { nanoid } from 'nanoid';
import { useDeganoCtx } from '@/context/DeganoContext';
import { fileInFolder, renameFile, FileListField } from '@/utils/eventScope';
import { applyFileOp, clampFileName, type FileOp } from '@/utils/eventFileAppend';
import { MAX_FILE_BYTES, uploadErrorMessage, validateUpload, type UploadErrorReason } from '@/utils/uploadRules';
import { processSequentially } from '@/utils/uploadQueue';
import { jsonApi, uploadFile, UploadFailure, xhrPut } from '@/utils/uploadFile';
import { ensureUnloadGuard, needsUpload, statusText, uploadStore, type PendingUpload } from '@/utils/uploadStore';
import { openS3File } from '@/utils/s3Utils';
import useNotification from '@/hooks/useNotification';
import { usePermissions } from '@/hooks/usePermissions';

interface EventFile {
  url: string;
  name: string;
  mimeType: string;
  uploadedAt: string;
}


// Tandas de subida en curso por lista (evento|campo). Fuera de React: la subida
// sigue aunque se cambie de pestaña, y al volver no se puede largar otra encima.
const runningKeys = new Set<string>();
const controllers = new Map<string, AbortController>();
const lastProgress = new Map<string, number>();

// Cambios de la lista de un evento creado, de a UN archivo en el servidor
// (/api/eventFiles). Al responder se aplica LA MISMA operación a lo que se
// muestra (no se reemplaza la lista con la respuesta: dos cambios pueden
// responder en otro orden). Se aplica al evento abierto solo si es ESE evento,
// y a quien lo muestre (Nuevo evento recién creado) por `onFileOp`.
type ApplyOp = (eventId: string, field: FileListField, op: FileOp) => void;
async function eventFilesRequest(eventId: string, field: FileListField, op: FileOp, apply: ApplyOp): Promise<void> {
  const body =
    op.op === 'append'
      ? { action: 'append', file: op.file }
      : op.op === 'remove'
        ? { action: 'remove', url: op.url }
        : { action: 'rename', url: op.url, name: op.name };
  const res = await fetch('/api/eventFiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ _id: eventId, field, ...body })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
  apply(eventId, field, op);
}

/** Borra de S3 un archivo que quedó sin evento (se canceló después de subirlo). */
const discardUploaded = (url: string) =>
  fetch('/api/deleteFromS3', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, bucket: 'events' })
  }).catch(() => {});

interface LoadingState {
  fetchingFiles: boolean;
  uploading: boolean;
  deletingFile: string | null;
}

// `event`: el evento al que pertenecen los archivos. En Nuevo evento SIEMPRE se
// pasa el evento del formulario: el "evento seleccionado" global es el último
// que se abrió en la app y subir/borrar terminaba actuando sobre OTRO evento.
// Sin `event` (página del evento) se usa el seleccionado, que es ese mismo.
// Evento todavía NO creado (sin _id, Nuevo evento): los archivos se suben a SU
// carpeta (folderId único del formulario) y quedan en el formulario; se
// guardan junto con el evento al finalizar.
// `field`: qué lista de archivos maneja ('files' = Archivos del evento,
// 'musicFiles' = archivos de Música). `subfolder`: subcarpeta dentro de la del
// evento en S3 (ej. 'musica'). Se guarda SOLO esa lista (cuerpo parcial).
export default function FilesHandlerComponent({
  event,
  onEventUpdated,
  onFileOp,
  field = 'files',
  subfolder,
  title = 'Archivos del evento'
}: {
  event?: any;
  onEventUpdated?: (event: any) => void;
  /** Evento ya creado mostrado fuera de la página del evento (Nuevo evento): recibe cada cambio de archivo */
  onFileOp?: ApplyOp;
  field?: FileListField;
  subfolder?: string;
  title?: string;
} = {}) {
  const { can } = usePermissions();
  const canUploadFiles = can('canUploadFiles');
  const canDeleteFiles = can('canDeleteFiles');
  const ctx = useDeganoCtx();
  const selectedEvent = event !== undefined ? event : ctx.selectedEvent;
  const setSelectedEvent = onEventUpdated ?? ctx.setSelectedEvent;
  const notify = useNotification();
  // Archivos elegidos para subir, con su estado y progreso. Viven en
  // `uploadStore` (fuera del componente): siguen y se ven al volver a la pestaña
  const storeKey = `${selectedEvent?._id || selectedEvent?.folderId || 'sin-evento'}|${field}`;
  const pending = useSyncExternalStore(
    uploadStore.subscribe,
    () => uploadStore.get(storeKey),
    () => uploadStore.get(storeKey)
  );
  const uploading = pending.some((p) => p.status === 'uploading' || p.status === 'retrying');
  // Siempre la última versión del evento: una subida larga termina varios
  // renders después y no tiene que usar una copia vieja
  const eventRef = useRef(selectedEvent);
  eventRef.current = selectedEvent;
  // Aplica un cambio ya guardado: al evento abierto (si es ese) y a quien lo muestre
  const applyOp: ApplyOp = (eventId, opField, op) => {
    (ctx.setSelectedEvent as (u: (prev: any) => any) => void)((prev: any) =>
      prev && String(prev._id) === eventId ? { ...prev, [opField]: applyFileOp(prev[opField] || [], op) } : prev
    );
    onFileOp?.(eventId, opField, op);
  };
  // Al volver a la pestaña con subidas en curso (o archivos elegidos), la sección arranca abierta
  const [showUploadSection, setShowUploadSection] = useState(() => pending.length > 0);
  // Si el evento llega después (o cambia), y ese tiene subidas, también se abre
  useEffect(() => {
    if (uploadStore.get(storeKey).length > 0) setShowUploadSection(true);
  }, [storeKey]);
  const [loading, setLoading] = useState<LoadingState>({
    fetchingFiles: false,
    uploading: false,
    deletingFile: null
  });

  const addFiles = (dropped: File[]) => {
    const rejected: string[] = [];
    const accepted: PendingUpload[] = [];
    for (const file of dropped) {
      const reason = validateUpload({ name: file.name, size: file.size, type: file.type });
      if (reason) rejected.push(uploadErrorMessage(reason, file.name));
      else accepted.push({ id: nanoid(), file, status: 'pending', loaded: 0 });
    }
    if (rejected.length) notify({ type: 'defaultError', message: rejected.join(' ') });
    if (accepted.length) uploadStore.add(storeKey, accepted);
  };

  // Quitar: si está subiendo se cancela; si todavía no empezó, ya no se sube
  const removePending = (id: string) => {
    controllers.get(id)?.abort();
    uploadStore.remove(storeKey, id);
  };

  // Archivos de esta lista (guardados en MongoDB)
  const files: EventFile[] = selectedEvent?.[field] || [];
  // Renombrar: archivo en edición y nombre escrito
  const [editingUrl, setEditingUrl] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  // Enter / Escape ya resolvieron: el blur que dispara el campo al cerrarse no
  // tiene que volver a guardar (ni guardar al cancelar con Escape)
  const renameDoneRef = useRef(false);
  const [renaming, setRenaming] = useState(false);

  // Función para obtener el ícono según el tipo de archivo
  const getFileIcon = (mimeType: string, fileName: string) => {
    const size = 20;

    if (mimeType?.startsWith('image/')) return <IconPhoto size={size} />;
    if (mimeType?.startsWith('video/')) return <IconVideo size={size} />;
    if (mimeType?.startsWith('audio/')) return <IconFileMusic size={size} />;
    if (mimeType === 'application/pdf') return <IconFileTypePdf size={size} />;

    const extension = fileName?.split('.').pop()?.toLowerCase();
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(extension || '')) return <IconFileMusic size={size} />;
    if (['mp4', 'avi', 'mov', 'wmv', 'flv', 'mkv'].includes(extension || '')) return <IconVideo size={size} />;
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(extension || '')) return <IconPhoto size={size} />;
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension || '')) return <IconFileZip size={size} />;
    if (['txt', 'doc', 'docx'].includes(extension || '')) return <IconFileText size={size} />;

    return <IconFile size={size} />;
  };

  // Sube los pendientes de a uno (cada archivo en partes si es grande) y GUARDA
  // cada archivo en el evento apenas termina: si falla uno, los anteriores ya
  // quedaron y los siguientes se suben igual. Todo lo que usa la tanda se toma
  // al tocar "Subir" (evento, carpeta, a dónde se guarda): si después se cambia
  // de pestaña o de evento, la tanda sigue guardando en ESE evento.
  const handleUploadClick = async () => {
    const key = storeKey;
    const toUpload = pending.filter((p) => p.status === 'pending' || p.status === 'error');
    const ev = eventRef.current;
    if (toUpload.length === 0 || !ev || runningKeys.has(key)) return;
    const eventId: string | null = ev._id ? String(ev._id) : null;
    // Sin crear todavía: solo a la carpeta propia del formulario (nunca otra)
    if (!eventId && !ev.folderId) return;

    const setCtxEvent = ctx.setSelectedEvent as (updater: (prev: any) => any) => void;
    const apply = applyOp;
    runningKeys.add(key);
    ensureUnloadGuard();

    // Carpeta de los archivos del evento. Evento viejo sin carpeta: el servidor
    // le asigna una ANTES de subir (atómico: Archivos y Música a la vez usan la misma)
    let folderId: string = ev.folderId;
    if (!folderId && eventId) {
      try {
        const res = await fetch('/api/eventFiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ _id: eventId, action: 'folder' })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.folderId) throw new Error(data?.error || 'No se pudo preparar la carpeta del evento');
        folderId = data.folderId;
        setCtxEvent((prev: any) => (prev && String(prev._id) === eventId ? { ...prev, folderId } : prev));
      } catch (error: any) {
        runningKeys.delete(key);
        notify({ type: 'defaultError', message: error?.message || 'No se pudo preparar la carpeta del evento' });
        return;
      }
    }
    const folder = subfolder ? `${folderId}/${subfolder}` : folderId;

    // Guarda UN archivo terminado
    const persist = async (saved: EventFile, fileName: string) => {
      if (!eventId) {
        // Nuevo evento: queda registrado por carpeta y la página lo agrega a su
        // formulario (aunque se haya cambiado de pestaña, o se fue y volvió)
        uploadStore.recordFinished(folderId, field, saved);
        return;
      }
      // Evento creado: el servidor lo agrega ($push) sin pisar otros cambios
      try {
        await eventFilesRequest(eventId, field, { op: 'append', file: saved }, apply);
      } catch (error: any) {
        throw new UploadFailure('save', fileName, error?.message === 'Failed to fetch' ? 'sin conexión' : error?.message);
      }
    };

    const results = await processSequentially(toUpload, async (p) => {
      // Lo quitaron mientras esperaba su turno
      if (!uploadStore.has(key, p.id)) throw new UploadFailure('aborted', p.file.name);
      const ctrl = new AbortController();
      controllers.set(p.id, ctrl);
      uploadStore.update(key, p.id, { status: 'uploading', loaded: p.saved ? p.file.size : 0, message: undefined, retries: 0 });
      try {
        // Ya estaba en S3 (solo había fallado el guardado): no se vuelve a subir
        const saved = !needsUpload(p) ? p.saved! : await uploadFile(p.file, folder, {
          api: jsonApi,
          put: xhrPut,
          signal: ctrl.signal,
          // Progreso: como mucho cada 200 ms por archivo (XHR avisa muy seguido)
          onProgress: (loaded, total) => {
            const now = Date.now();
            if (loaded < total && now - (lastProgress.get(p.id) || 0) < 200) return;
            lastProgress.set(p.id, now);
            uploadStore.update(key, p.id, { loaded });
          },
          onRetry: () => {
            const current = uploadStore.get(key).find((x) => x.id === p.id);
            uploadStore.update(key, p.id, { retries: (current?.retries || 0) + 1 });
          }
        });
        // Lo quitaron justo cuando terminaba de subirse: no va al evento
        if (!uploadStore.has(key, p.id)) {
          if (needsUpload(p)) discardUploaded(saved.url);
          throw new UploadFailure('aborted', p.file.name);
        }
        uploadStore.update(key, p.id, { saved });
        await persist(saved, p.file.name);
        uploadStore.update(key, p.id, { status: 'done', loaded: p.file.size });
      } catch (error) {
        const message = error instanceof Error ? error.message : uploadErrorMessage('server', p.file.name);
        uploadStore.update(key, p.id, { status: 'error', message });
        throw error;
      } finally {
        controllers.delete(p.id);
        lastProgress.delete(p.id);
      }
    });
    runningKeys.delete(key);
    uploadStore.removeWhere(key, (p) => p.status === 'done');

    const ok = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok && (r.error as any)?.reason !== 'aborted').length;
    if (failed) {
      notify({
        type: 'defaultError',
        message: ok
          ? `${ok} ${ok === 1 ? 'archivo subido' : 'archivos subidos'}, ${failed} con error (ver el detalle).`
          : results.length === 1
            ? (results[0] as any).error?.message
            : `${failed} archivos con error (ver el detalle).`
      });
    } else if (ok) {
      notify({
        message: `${ok === 1 ? 'Archivo subido' : `${ok} archivos subidos`}${
          eventId ? '' : '. Se guardan con el evento al finalizar.'
        }`
      });
    }
  };

  const handleDeleteFile = async (fileUrl: string, fileName: string) => {
    if (!confirm(`¿Eliminar "${fileName}"?`)) return;
    if (!selectedEvent) return;
    const persisted = !!selectedEvent._id;
    // Sin crear todavía: solo se puede borrar un archivo de SU carpeta
    if (!persisted && !fileInFolder(fileUrl, selectedEvent.folderId)) return;

    setLoading((prev) => ({ ...prev, deletingFile: fileUrl }));
    try {
      if (!persisted) {
        const updatedFiles = files.filter((f) => f.url !== fileUrl);
        setSelectedEvent({ ...selectedEvent, [field]: updatedFiles });
        await fetch('/api/deleteFromS3', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: fileUrl, bucket: 'events' })
        });
        notify({ message: 'Archivo eliminado' });
        return;
      }

      // 1. Sacarlo del evento (en el servidor, solo ESE archivo: no pisa una
      // subida en curso). Si esto falla, el archivo NO se borra de S3
      await eventFilesRequest(String(selectedEvent._id), field, { op: 'remove', url: fileUrl }, applyOp).catch((error) => {
        throw new Error(error?.message || 'No se pudo quitar el archivo del evento');
      });

      // 2. Recién ahora, borrarlo de S3
      await fetch('/api/deleteFromS3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: fileUrl, bucket: 'events' })
      });

      notify({ message: 'Archivo eliminado' });
    } catch (error: any) {
      console.error('Error deleting file:', error);
      notify({ type: 'defaultError', message: error?.message || 'Error al eliminar archivo' });
    } finally {
      setLoading((prev) => ({ ...prev, deletingFile: null }));
    }
  };

  // Renombrar: solo cambia el nombre visible (el archivo en S3 no se toca)
  const saveRename = async (fileUrl: string) => {
    const newName = clampFileName(editName);
    const updated = renameFile(files, fileUrl, newName);
    setEditingUrl(null);
    if (updated === files || !selectedEvent) return;
    if (!selectedEvent._id) {
      setSelectedEvent({ ...selectedEvent, [field]: updated });
      return;
    }
    // El aviso de la app actualiza el de "Cargando…": hay que abrirlo antes
    notify({ loading: true });
    setRenaming(true);
    try {
      await eventFilesRequest(String(selectedEvent._id), field, { op: 'rename', url: fileUrl, name: newName }, applyOp);
      notify({ message: 'Nombre actualizado' });
    } catch (error: any) {
      notify({ type: 'defaultError', message: error?.message });
    } finally {
      setRenaming(false);
    }
  };

  return (
    <>
      {typeof window !== 'undefined' && (
        <>
          {canUploadFiles && (
            <Button
              onClick={() => setShowUploadSection((prev) => !prev)}
              w='100%'
              my='18px'
            >
              {showUploadSection
                ? 'Ocultar sección de carga de archivos'
                : 'Mostrar sección de carga de archivos'}
            </Button>
          )}

          {showUploadSection && (
            <>
              <Flex w='100%'>
                <Dropzone
                  multiple
                  onDrop={addFiles}
                  onReject={(rejectedFiles) => {
                    // El motivo real de cada archivo (tamaño con el máximo / tipo)
                    const messages = rejectedFiles.map(({ file, errors }) => {
                      const reason: UploadErrorReason = errors.some((e) => e.code === 'file-too-large')
                        ? 'too_large'
                        : errors.some((e) => e.code === 'file-invalid-type')
                          ? 'type_not_allowed'
                          : 'server';
                      return uploadErrorMessage(reason, file.name, errors[0]?.message);
                    });
                    notify({ type: 'defaultError', message: messages.join(' ') });
                  }}
                  maxSize={MAX_FILE_BYTES}
                  accept={{
                    'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp'],
                    'video/*': ['.mp4', '.avi', '.mov', '.wmv', '.flv', '.mkv'],
                    'audio/*': ['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac'],
                    'application/pdf': ['.pdf'],
                    'application/msword': ['.doc'],
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
                    'application/vnd.ms-excel': ['.xls'],
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
                    'text/*': ['.txt', '.csv']
                  }}
                  style={{ width: '100%', flex: 5 }}
                >
                  <Group
                    justify='center'
                    gap='xl'
                    mih={220}
                    style={{ pointerEvents: 'none' }}
                  >
                    {!pending.length ? (
                      <>
                        <Dropzone.Accept>
                          <IconUpload
                            style={{
                              width: rem(52),
                              height: rem(52),
                              color: 'var(--mantine-color-blue-6)'
                            }}
                            stroke={1.5}
                          />
                        </Dropzone.Accept>
                        <Dropzone.Idle>
                          <IconPhoto
                            style={{
                              width: rem(52),
                              height: rem(52),
                              color: 'var(--mantine-color-dimmed)'
                            }}
                            stroke={1.5}
                          />
                        </Dropzone.Idle>
                        <div>
                          <Text size='xl' inline>
                            Arrastra archivos o haz click
                          </Text>
                          <Text size='sm' c='dimmed' inline mt={7}>
                            Adjunta la cantidad de archivos que quieras (imágenes, videos, audio, PDFs, etc.). Cada
                            archivo puede pesar hasta 1 GB (los videos, hasta 100 MB)
                          </Text>
                        </div>
                      </>
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          gap: '22px',
                          width: '90%',
                          flexWrap: 'wrap',
                          justifyContent: 'flex-start',
                          alignItems: 'flex-start'
                        }}
                      >
                        {pending.map(({ id, file }) => (
                          <div
                            key={id}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              width: '120px',
                              justifyContent: 'flex-start',
                              flex: 1
                            }}
                          >
                            {getFileIcon(file.type, file.name)}
                            <div
                              style={{
                                width: '100px',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}
                            >
                              {file.name}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Group>
                </Dropzone>
              </Flex>
              {!!pending.length && (
                <Flex direction='column' gap='10px' mt='12px' w='100%'>
                  {pending.map((p) => {
                    const busy = p.status === 'uploading' || p.status === 'retrying';
                    return (
                      <Box key={p.id} w='100%'>
                        <Flex gap='12px' justify='space-between' align='center'>
                          <Text size='sm' truncate='end' style={{ flex: 1, minWidth: 0 }}>
                            {p.file.name}
                          </Text>
                          <Text size='xs' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                            {statusText(p)}
                          </Text>
                          <Tooltip label={busy ? 'Cancelar' : 'Quitar'}>
                            <IconTrash
                              color='red'
                              size={18}
                              style={{ cursor: 'pointer', flexShrink: 0 }}
                              onClick={() => removePending(p.id)}
                            />
                          </Tooltip>
                        </Flex>
                        {(busy || p.status === 'done') && (
                          <Progress
                            mt='4px'
                            size='sm'
                            color={p.retries ? 'yellow' : 'blue'}
                            value={p.file.size ? (p.loaded / p.file.size) * 100 : 0}
                          />
                        )}
                        {p.status === 'error' && p.message && (
                          <Text size='xs' c='red' mt='2px'>
                            {p.message}
                          </Text>
                        )}
                      </Box>
                    );
                  })}
                </Flex>
              )}
              <Button
                disabled={uploading || !pending.some((p) => p.status === 'pending' || p.status === 'error')}
                mt='18px'
                w='100%'
                onClick={handleUploadClick}
                leftSection={
                  uploading && <Loader size='sm' color='white' />
                }
              >
                {uploading ? 'Subiendo...' : 'Subir Archivos'}
              </Button>
              <Box py='24px'>
                <hr />
              </Box>
            </>
          )}

          <Flex direction='column' gap='12px' align='flex-start' pb='100px'>
            <h2>{title}</h2>
            {files.length === 0 ? (
              <Text size='sm' c='dimmed'>No hay archivos subidos.</Text>
            ) : (
              files.map((file) => (
                <Flex
                  gap='12px'
                  key={file.url}
                  justify='space-between'
                  align='center'
                  p='12px 18px'
                  flex={1}
                  w='100%'
                  maw='450px'
                  style={{
                    border: 'solid 1px rgba(180, 180, 180, 0.3)',
                    borderRadius: '6px',
                    width: '100%',
                    maxWidth: '450px',
                    cursor: 'pointer',
                    transition: 'background-color 0.2s, transform 0.1s'
                  }}
                  onClick={() => editingUrl !== file.url && openS3File(file.url)}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'rgba(0, 0, 0, 0.02)';
                    e.currentTarget.style.transform = 'translateX(4px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = '';
                    e.currentTarget.style.transform = 'translateX(0)';
                  }}
                >
                  {getFileIcon(file.mimeType, file.name)}
                  <div
                    style={{
                      flex: 1,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {editingUrl === file.url ? (
                      <TextInput
                        size='xs'
                        value={editName}
                        autoFocus
                        aria-label='Nuevo nombre del archivo'
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditName(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            renameDoneRef.current = true;
                            saveRename(file.url);
                          }
                          if (e.key === 'Escape') {
                            renameDoneRef.current = true; // cancelar: no guarda
                            setEditingUrl(null);
                          }
                        }}
                        onBlur={() => {
                          if (renameDoneRef.current) return;
                          saveRename(file.url);
                        }}
                      />
                    ) : (
                      file.name
                    )}
                  </div>
                  <Flex gap='6px' align='center' style={{ flexShrink: 0 }}>
                    <Tooltip label='Ver'>
                      <IconEye
                        size={18}
                        style={{ opacity: 0.6, cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          openS3File(file.url);
                        }}
                      />
                    </Tooltip>
                    {canUploadFiles && (
                      <Tooltip label='Renombrar'>
                        <IconPencil
                          size={18}
                          style={{ opacity: renaming ? 0.2 : 0.6, cursor: renaming ? 'not-allowed' : 'pointer' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            // Mientras se guarda un nombre, no se edita otro (pisaría el primero)
                            if (renaming) return;
                            renameDoneRef.current = false;
                            setEditName(file.name);
                            setEditingUrl(file.url);
                          }}
                        />
                      </Tooltip>
                    )}
                    <IconDownload
                      size={18}
                      style={{ opacity: 0.6, cursor: 'pointer' }}
                      onClick={async (e) => {
                        e.stopPropagation();
                        try {
                          const res = await fetch('/api/downloadFromS3', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              url: file.url,
                              fileName: file.name,
                              bucket: 'events'
                            })
                          });
                          const { signedUrl } = await res.json();
                          const a = document.createElement('a');
                          a.href = signedUrl;
                          a.download = file.name;
                          a.click();
                        } catch {
                          window.open(file.url, '_blank');
                        }
                      }}
                    />
                    {canDeleteFiles && (
                      loading.deletingFile === file.url ? (
                        <Loader size={16} />
                      ) : (
                        <IconTrash
                          size={18}
                          color='red'
                          style={{ opacity: 0.6, cursor: 'pointer' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteFile(file.url, file.name);
                          }}
                        />
                      )
                    )}
                  </Flex>
                </Flex>
              ))
            )}
          </Flex>
        </>
      )}
    </>
  );
}
