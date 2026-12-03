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
import { useEffect, useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import { useDeganoCtx } from '@/context/DeganoContext';
import { listUpdateBody, fileInFolder, renameFile, withFileList, FileListField } from '@/utils/eventScope';
import { MAX_FILE_BYTES, uploadErrorMessage, validateUpload, type UploadErrorReason } from '@/utils/uploadRules';
import { processSequentially } from '@/utils/uploadQueue';
import { jsonApi, uploadFile, UploadFailure, xhrPut } from '@/utils/uploadFile';
import { openS3File } from '@/utils/s3Utils';
import useNotification from '@/hooks/useNotification';
import { usePermissions } from '@/hooks/usePermissions';

interface EventFile {
  url: string;
  name: string;
  mimeType: string;
  uploadedAt: string;
}

interface PendingUpload {
  id: string;
  file: File;
  status: 'pending' | 'uploading' | 'retrying' | 'done' | 'error';
  loaded: number;
  message?: string;
}

const MB = 1024 ** 2;
const formatMB = (bytes: number) => `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;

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
  field = 'files',
  subfolder,
  title = 'Archivos del evento'
}: {
  event?: any;
  onEventUpdated?: (event: any) => void;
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
  // Archivos elegidos para subir, con su estado y progreso
  const [pending, setPending] = useState<PendingUpload[]>([]);
  // Siempre la última versión del evento y del setter: una subida larga termina
  // varios renders después y no tiene que usar una copia vieja
  const eventRef = useRef(selectedEvent);
  eventRef.current = selectedEvent;
  const setSelectedEventRef = useRef(setSelectedEvent);
  setSelectedEventRef.current = setSelectedEvent;
  const uploadingRef = useRef(false);
  const controllersRef = useRef(new Map<string, AbortController>());
  const lastProgressRef = useRef(new Map<string, number>());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [showUploadSection, setShowUploadSection] = useState(false);
  const [loading, setLoading] = useState<LoadingState>({
    fetchingFiles: false,
    uploading: false,
    deletingFile: null
  });

  const updatePending = (id: string, patch: Partial<PendingUpload>) => {
    if (!mountedRef.current) return;
    setPending((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  // Progreso: como mucho cada 200 ms por archivo (XHR avisa muy seguido y cada
  // aviso re-renderiza la lista)
  const reportProgress = (id: string, loaded: number, total: number) => {
    const now = Date.now();
    if (loaded < total && now - (lastProgressRef.current.get(id) || 0) < 200) return;
    lastProgressRef.current.set(id, now);
    updatePending(id, { loaded, status: 'uploading' });
  };

  // Aviso al cerrar la pestaña mientras sube (en la app, cambiar de pestaña no corta la subida)
  useEffect(() => {
    if (!loading.uploading) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [loading.uploading]);

  const addFiles = (dropped: File[]) => {
    const rejected: string[] = [];
    const accepted: PendingUpload[] = [];
    for (const file of dropped) {
      const reason = validateUpload({ name: file.name, size: file.size, type: file.type });
      if (reason) rejected.push(uploadErrorMessage(reason, file.name));
      else accepted.push({ id: nanoid(), file, status: 'pending', loaded: 0 });
    }
    if (rejected.length) notify({ type: 'defaultError', message: rejected.join(' ') });
    if (accepted.length) setPending((prev) => [...prev, ...accepted]);
  };

  const removePending = (id: string) => {
    controllersRef.current.get(id)?.abort();
    setPending((prev) => prev.filter((p) => p.id !== id));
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
  // quedaron y los siguientes se suben igual.
  const handleUploadClick = async () => {
    const toUpload = pending.filter((p) => p.status === 'pending' || p.status === 'error');
    const ev = eventRef.current;
    if (toUpload.length === 0 || !ev || uploadingRef.current) return;
    const persisted = !!ev._id;
    // Sin crear todavía: solo a la carpeta propia del formulario (nunca otra)
    if (!persisted && !ev.folderId) return;

    // folderId único para los archivos de este evento. Si el evento ya tiene
    // uno se reutiliza; si no (eventos viejos), se genera y se persiste con el
    // evento para que quede estable.
    const folderId: string = ev.folderId || `evt-${nanoid()}`;
    const folder = subfolder ? `${folderId}/${subfolder}` : folderId;
    // Lista que se va guardando (parte de la última versión del evento)
    let list: EventFile[] = [...(ev[field] || [])];

    uploadingRef.current = true;
    setLoading((prev) => ({ ...prev, uploading: true }));

    const results = await processSequentially(toUpload, async (p) => {
      const ctrl = new AbortController();
      controllersRef.current.set(p.id, ctrl);
      updatePending(p.id, { status: 'uploading', loaded: 0, message: undefined });
      try {
        const saved = await uploadFile(p.file, folder, {
          api: jsonApi,
          put: xhrPut,
          signal: ctrl.signal,
          onProgress: (loaded, total) => reportProgress(p.id, loaded, total),
          onRetry: () => updatePending(p.id, { status: 'retrying' })
        });
        const next = [...list, saved];
        await persistList(next, folderId, p.file.name);
        list = next;
        updatePending(p.id, { status: 'done', loaded: p.file.size });
      } catch (error) {
        const message = error instanceof Error ? error.message : uploadErrorMessage('server', p.file.name);
        updatePending(p.id, { status: 'error', message });
        throw error;
      } finally {
        controllersRef.current.delete(p.id);
      }
    });

    uploadingRef.current = false;
    if (!mountedRef.current) return;
    setLoading((prev) => ({ ...prev, uploading: false }));
    setPending((prev) => prev.filter((p) => p.status !== 'done'));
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
          persisted ? '' : '. Se guardan con el evento al finalizar.'
        }`
      });
    }
  };

  // Guarda la lista en el evento (solo esa lista: cuerpo parcial) o, si el
  // evento no está creado, en el formulario (el padre agrega solo la lista).
  const persistList = async (next: EventFile[], folderId: string, fileName: string) => {
    const ev = eventRef.current;
    if (!ev?._id) {
      setSelectedEventRef.current(withFileList(ev, field, next, folderId));
      return;
    }
    let res: Response;
    try {
      res = await fetch('/api/updateEvent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(listUpdateBody(ev._id, field, next, folderId))
      });
    } catch {
      throw new UploadFailure('save', fileName, 'sin conexión');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new UploadFailure('save', fileName, data?.error);
    // Si ya se fue de la pantalla, no tocar el evento abierto (puede ser otro);
    // lo guardado queda en la base y se relee al abrir el evento
    if (mountedRef.current) setSelectedEventRef.current(data.event || withFileList(ev, field, next, folderId));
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

      // 1. Sacarlo del evento (solo esta lista). Si esto falla, el archivo NO se
      // borra de S3 (antes se borraba primero y podía perderse)
      const updatedFiles = files.filter((f) => f.url !== fileUrl);
      const saveRes = await fetch('/api/updateEvent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(listUpdateBody(selectedEvent._id, field, updatedFiles))
      });
      const data = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) throw new Error(data?.error || 'No se pudo quitar el archivo del evento');
      setSelectedEvent(data.event || { ...selectedEvent, [field]: updatedFiles });

      // 2. Recién ahora, borrarlo de S3
      await fetch('/api/deleteFromS3', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: fileUrl, bucket: 'events' })
      });

      notify({ message: 'Archivo eliminado' });
    } catch (error) {
      console.error('Error deleting file:', error);
      notify({ type: 'defaultError', message: 'Error al eliminar archivo' });
    } finally {
      setLoading((prev) => ({ ...prev, deletingFile: null }));
    }
  };

  // Renombrar: solo cambia el nombre visible (el archivo en S3 no se toca)
  const saveRename = async (fileUrl: string) => {
    const updated = renameFile(files, fileUrl, editName);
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
      const res = await fetch('/api/updateEvent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(listUpdateBody(selectedEvent._id, field, updated))
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'No se pudo renombrar');
      setSelectedEvent(data.event || { ...selectedEvent, [field]: updated });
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
                            {p.status === 'retrying'
                              ? 'Reintentando…'
                              : p.status === 'pending' || p.status === 'error'
                                ? formatMB(p.file.size)
                                : `${formatMB(p.loaded)} de ${formatMB(p.file.size)}`}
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
                            color={p.status === 'retrying' ? 'yellow' : 'blue'}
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
                disabled={loading.uploading || !pending.some((p) => p.status === 'pending' || p.status === 'error')}
                mt='18px'
                w='100%'
                onClick={handleUploadClick}
                leftSection={
                  loading.uploading && <Loader size='sm' color='white' />
                }
              >
                {loading.uploading ? 'Subiendo...' : 'Subir Archivos'}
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
