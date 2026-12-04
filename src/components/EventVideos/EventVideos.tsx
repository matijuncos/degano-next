'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import useSWR, { mutate as globalMutate, preload } from 'swr';
import { nanoid } from 'nanoid';
import { Box, Button, Flex, Group, Loader, Modal, Paper, Progress, Stack, Text } from '@mantine/core';
import { IconDownload, IconTrash, IconUpload, IconVideo, IconX } from '@tabler/icons-react';
import { cancelUploadOutcome, mergeVideoList, reconcileVideoLists, validateVideoFile, videoExpiryText, arDdMm, type EventVideo } from '@/utils/eventVideos';
import { ensureDownloadWorker, videoDownloadHref } from '@/utils/videoDownloadClient';
import { uploadVideo, xhrDrivePut } from '@/utils/uploadVideo';
import { jsonApi, UploadFailure } from '@/utils/uploadFile';
import { processSequentially } from '@/utils/uploadQueue';
import { ensureUnloadGuard, formatMB, statusText, uploadStore, type PendingUpload } from '@/utils/uploadStore';
import useNotification from '@/hooks/useNotification';
import { usePermissions } from '@/hooks/usePermissions';

const finishedText = (name: string) => `«${name}» ya terminó de subirse. Si no lo querés, borralo de la lista.`;
const savingText = (name: string) => `«${name}» ya se subió y se está guardando en el evento: no se puede cancelar. Si no lo querés, borralo de la lista cuando aparezca.`;

// Subidas en curso, fuera de React: siguen aunque se cambie de pestaña (igual que Archivos).
const runningKeys = new Set<string>();
const controllers = new Map<string, AbortController>();
const lastProgress = new Map<string, number>();
// Subidas que el cartel de cancelar ya avisó como terminadas: no se repite "Video subido"
const finishedNoticed = new Set<string>();
const noticeFinished = (p: PendingUpload, notify: (o: any) => void) => {
  finishedNoticed.add(p.id);
  notify({ message: finishedText(p.file.name) });
};

type VideosData = { videos: EventVideo[] };
const swrKey = (folderId: string) => `/api/eventVideos?folderId=${folderId}`;

const fetcher = async (url: string): Promise<VideosData> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
  return data;
};


/** Clave SWR de la lista de videos de una carpeta (todos los estados). */
export const eventVideosKey = swrKey;

/** Pide la lista de videos de una carpeta (error con el mensaje real del servidor). */
export const fetchEventVideos = (folderId: string) => fetcher(swrKey(folderId));

/** Precarga la lista (ej. Nuevo evento con borrador: al abrir Archivos ya está). */
export const preloadEventVideos = (folderId: string) => preload(swrKey(folderId), fetcher);

/**
 * Pone en la caché la lista que trajo el servidor (la de getEvent, o una recién
 * pedida), JUNTÁNDOLA con la que ya había (`reconcileVideoLists`): gana el servidor
 * (borrados por el cron o por otra persona, subidas de otros) y se conservan los
 * activos de la caché que el servidor todavía no trae (una subida recién terminada).
 */
export const seedEventVideos = (folderId: string, videos: EventVideo[]) =>
  globalMutate(
    swrKey(folderId),
    (cur?: VideosData) => ({ videos: reconcileVideoLists(cur?.videos, videos) }),
    { revalidate: false }
  );

/**
 * Borra un video (Drive + registro) y lo marca borrado en la caché. `fallback` =
 * lista conocida por si la caché está vacía. Tira error con el motivo real.
 */
export async function removeEventVideo(folderId: string, id: string, fallback?: EventVideo[]): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/eventVideos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove', id })
    });
  } catch {
    throw new Error('Sin conexión');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
  await globalMutate(
    swrKey(folderId),
    (cur?: VideosData) => ({
      videos: mergeVideoList(cur?.videos, fallback, { removeId: id, deletedAt: new Date().toISOString() })
    }),
    { revalidate: false }
  );
}

/**
 * Corta las subidas de videos de la carpeta y saca sus filas. Llamarla ANTES de
 * `uploadStore.clearFor(folderId)`: clearFor borra las filas pero no aborta las
 * subidas en curso (seguirían subiendo sin verse).
 */
export function cancelVideoUploads(folderId: string): void {
  const key = `${folderId}|videos`;
  uploadStore.get(key).forEach((p) => controllers.get(p.id)?.abort());
  uploadStore.removeWhere(key, () => true);
}

const addVideo = (folderId: string, video: EventVideo) =>
  globalMutate(
    swrKey(folderId),
    // La caché ya tiene la lista conocida (seedEventVideos al montar): nunca se parte de vacío
    (cur?: VideosData) => ({ videos: mergeVideoList(cur?.videos, undefined, { add: video }) }),
    { revalidate: false }
  );

/** Sube de a un video los pendientes de la clave; cada uno se guarda en el evento apenas termina. */
async function runBatch(key: string, folderId: string, notify: (o: any) => void) {
  if (runningKeys.has(key)) return;
  runningKeys.add(key);
  ensureUnloadGuard();
  let ok = 0;
  let failed = 0;
  let lastError = '';
  try {
    for (;;) {
      const toUpload = uploadStore.get(key).filter((p) => p.status === 'pending');
      if (toUpload.length === 0) break;
      const results = await processSequentially(toUpload, async (p) => {
        if (!uploadStore.has(key, p.id)) throw new UploadFailure('aborted', p.file.name);
        const ctrl = new AbortController();
        controllers.set(p.id, ctrl);
        uploadStore.update(key, p.id, { status: 'uploading', loaded: 0, message: undefined, retries: 0 });
        try {
          const video = await uploadVideo(p.file, folderId, {
            api: jsonApi,
            put: xhrDrivePut,
            signal: ctrl.signal,
            onProgress: (loaded, total) => {
              const now = Date.now();
              if (loaded < total && now - (lastProgress.get(p.id) || 0) < 200) return;
              lastProgress.set(p.id, now);
              uploadStore.update(key, p.id, { loaded });
            },
            onRetry: () => {
              const cur = uploadStore.get(key).find((x) => x.id === p.id);
              uploadStore.update(key, p.id, { retries: (cur?.retries || 0) + 1 });
            },
            // Drive ya lo tiene: desde acá se guarda en el evento y no se puede cancelar
            onSaving: () => uploadStore.update(key, p.id, { saving: true })
          });
          await addVideo(folderId, video);
          uploadStore.update(key, p.id, { status: 'done', loaded: p.file.size, saving: false });
          return p.id;
        } catch (error) {
          const aborted = ctrl.signal.aborted || (error as any)?.name === 'AbortError';
          const message = aborted ? 'Cancelado' : error instanceof Error ? error.message : 'Error al subir el video';
          finishedNoticed.delete(p.id);
          if (aborted) uploadStore.remove(key, p.id);
          else uploadStore.update(key, p.id, { status: 'error', message, saving: false });
          throw aborted ? new UploadFailure('aborted', p.file.name) : error;
        } finally {
          controllers.delete(p.id);
          lastProgress.delete(p.id);
        }
      });
      for (const r of results) {
        // Ya avisado por el cartel de cancelar (aunque haya sido después de terminar,
        // mientras la fila seguía en la lista): no se cuenta para el aviso "Video subido"
        if (r.ok) {
          if (finishedNoticed.has(r.value)) finishedNoticed.delete(r.value);
          else ok++;
        }
        else if ((r.error as any)?.reason !== 'aborted') {
          failed++;
          lastError = (r.error as Error)?.message || '';
        }
      }
    }
  } finally {
    runningKeys.delete(key);
    uploadStore.removeWhere(key, (p) => p.status === 'done');
  }
  if (failed) {
    notify({
      type: 'defaultError',
      message: ok ? `${ok} ${ok === 1 ? 'video subido' : 'videos subidos'}, ${failed} con error (ver el detalle).` : lastError || 'Error al subir el video'
    });
  } else if (ok) {
    notify({ message: ok === 1 ? 'Video subido' : `${ok} videos subidos` });
  }
}

interface Props {
  folderId: string | undefined;
  /** Asigna carpeta a un evento viejo que no tiene (antes de subir) */
  ensureFolderId: () => Promise<string>;
  expiresAt: Date | null;
  initialVideos?: EventVideo[];
  readOnly?: boolean;
}

export default function EventVideos({ folderId, ensureFolderId, expiresAt, initialVideos, readOnly }: Props) {
  const { can } = usePermissions();
  const notify = useNotification();
  const inputRef = useRef<HTMLInputElement>(null);
  // Deja listo el service worker que descarga con el nombre real
  useEffect(() => {
    void ensureDownloadWorker();
  }, []);
  const [toDelete, setToDelete] = useState<EventVideo | null>(null);
  const [deleting, setDeleting] = useState(false);

  const key = folderId ? `${folderId}|videos` : '';
  const pending = useSyncExternalStore(
    uploadStore.subscribe,
    () => (key ? uploadStore.get(key) : uploadStore.get('sin-carpeta|videos')),
    () => uploadStore.get('sin-carpeta|videos')
  );

  const { data, error } = useSWR<VideosData>(folderId ? swrKey(folderId) : null, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 30_000,
    ...(initialVideos ? { fallbackData: { videos: initialVideos }, revalidateOnMount: false } : {})
  });

  // fallbackData no entra a la caché: cada lista nueva que trae getEvent se junta
  // con la caché (gana el servidor), así una lista vieja de la sesión no queda
  // pegada y una subida o un borrado no hacen desaparecer los otros videos
  useEffect(() => {
    if (folderId && initialVideos) void seedEventVideos(folderId, initialVideos);
  }, [folderId, initialVideos]);

  const expired = !!expiresAt && expiresAt.getTime() <= Date.now();
  const canUpload = can('canUploadFiles') && !readOnly && !expired;
  const canDelete = can('canDeleteFiles') && !readOnly;

  const active = (data?.videos ?? []).filter((v) => v.status === 'active');
  const removed = (data?.videos ?? []).filter((v) => v.status === 'deleted');

  const handlePick = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (inputRef.current) inputRef.current.value = '';
    if (!files.length) return;
    const rejected: string[] = [];
    const accepted: PendingUpload[] = [];
    for (const file of files) {
      const reason = validateVideoFile({ name: file.name, size: file.size, type: file.type });
      if (reason) rejected.push(`${file.name}: ${reason}`);
      else accepted.push({ id: nanoid(), file, status: 'pending', loaded: 0 });
    }
    if (rejected.length) notify({ type: 'defaultError', message: rejected.join(' ') });
    if (!accepted.length) return;
    let folder = folderId;
    if (!folder) {
      try {
        folder = await ensureFolderId();
      } catch (e: any) {
        notify({ type: 'defaultError', message: e?.message || 'No se pudo preparar la carpeta del evento' });
        return;
      }
    }
    const k = `${folder}|videos`;
    uploadStore.add(k, accepted);
    void runBatch(k, folder, notify);
  };

  const [toCancel, setToCancel] = useState<PendingUpload | null>(null);

  const dropUpload = (p: PendingUpload) => {
    controllers.get(p.id)?.abort();
    uploadStore.remove(key, p.id);
  };

  // La subida sigue mientras el cartel está abierto: si termina o falla antes de confirmar,
  // el cartel se cierra solo (si no, "Cancelar subida" no haría nada y el video quedaría guardado)
  const cancelOutcome = toCancel ? cancelUploadOutcome(pending.find((p) => p.id === toCancel.id)) : 'open';
  useEffect(() => {
    if (!toCancel || cancelOutcome === 'open') return;
    if (cancelOutcome === 'finished') noticeFinished(toCancel, notify);
    // Guardándose: se avisa sin marcarlo como avisado, así llega "Video subido" (o el error) cuando termina
    else if (cancelOutcome === 'saving') notify({ message: savingText(toCancel.file.name) });
    setToCancel(null);
  }, [cancelOutcome, toCancel, notify]);

  const confirmCancel = () => {
    if (!toCancel) return;
    // Se decide con el estado de ESTE momento: solo se aborta si sigue subiendo
    const outcome = cancelUploadOutcome(uploadStore.get(key).find((p) => p.id === toCancel.id));
    if (outcome === 'open') dropUpload(toCancel);
    else if (outcome === 'finished') noticeFinished(toCancel, notify);
    else if (outcome === 'saving') notify({ message: savingText(toCancel.file.name) });
    setToCancel(null);
  };

  // Una subida en curso se pierde al cancelar: se pide confirmación. Errores y en espera se quitan directo.
  const cancelOrDismiss = (p: PendingUpload) => {
    if (p.status === 'uploading' || p.status === 'retrying') setToCancel(p);
    else dropUpload(p);
  };

  const retry = (p: PendingUpload) => {
    if (!folderId) return;
    uploadStore.update(key, p.id, { status: 'pending', message: undefined, loaded: 0 });
    void runBatch(key, folderId, notify);
  };

  const confirmDelete = async () => {
    if (!toDelete || !folderId) return;
    setDeleting(true);
    try {
      await removeEventVideo(folderId, toDelete._id, data?.videos);
      notify({ message: 'Video eliminado' });
      setToDelete(null);
    } catch (e: any) {
      notify({ type: 'defaultError', message: e?.message || 'No se pudo borrar el video' });
    } finally {
      setDeleting(false);
    }
  };

  const loading = !!folderId && !data && !error;
  // Evento viejo sin carpeta: todavía no tiene videos
  const noFolder = !folderId;

  return (
    <Box mt='lg'>
      <Group gap='xs' mb='xs'>
        <IconVideo size={20} />
        <Text fw={600}>Videos del evento</Text>
      </Group>
      {expiresAt && (
        <Text size='sm' c='dimmed' mb='sm'>
          {videoExpiryText(expiresAt, new Date())}
        </Text>
      )}

      {canUpload && (
        <>
          <input
            ref={inputRef}
            type='file'
            multiple
            accept='video/*'
            hidden
            onChange={(e) => void handlePick(e.target.files)}
          />
          <Button
            leftSection={<IconUpload size={16} />}
            onClick={() => inputRef.current?.click()}
            fullWidth
            hiddenFrom='sm'
            mb='sm'
          >
            Subir videos
          </Button>
          <Button leftSection={<IconUpload size={16} />} onClick={() => inputRef.current?.click()} visibleFrom='sm' mb='sm'>
            Subir videos
          </Button>
        </>
      )}

      {pending.length > 0 && (
        <Stack gap='xs' mb='sm'>
          {pending.map((p) => (
            <Paper key={p.id} withBorder p='xs'>
              <Flex justify='space-between' align='center' gap='xs'>
                <Box style={{ minWidth: 0 }}>
                  <Text size='sm' truncate>
                    {p.file.name}
                  </Text>
                  <Text size='xs' c={p.status === 'error' ? 'red' : 'dimmed'}>
                    {p.status === 'error'
                      ? p.message
                      : p.status === 'pending'
                        ? `En espera · ${formatMB(p.file.size)}`
                        : p.saving
                          ? 'Guardando…'
                          : statusText(p)}
                  </Text>
                </Box>
                <Group gap={4} wrap='nowrap'>
                  {p.status === 'error' && (
                    <Button size='compact-xs' variant='light' onClick={() => retry(p)}>
                      Reintentar
                    </Button>
                  )}
                  {!p.saving && (
                    <Button size='compact-xs' variant='subtle' color='gray' onClick={() => cancelOrDismiss(p)} aria-label='Quitar'>
                      <IconX size={14} />
                    </Button>
                  )}
                </Group>
              </Flex>
              {(p.status === 'uploading' || p.status === 'retrying') && (
                <Progress mt={6} size='sm' value={p.file.size ? (p.loaded / p.file.size) * 100 : 0} animated />
              )}
            </Paper>
          ))}
        </Stack>
      )}

      {loading && (
        <Flex justify='center' py='sm'>
          <Loader size='sm' />
        </Flex>
      )}
      {error && !data && (
        <Text size='sm' c='red'>
          No se pudieron cargar los videos: {error.message}
        </Text>
      )}
      {(data || noFolder) && active.length === 0 && pending.length === 0 && (
        <Text size='sm' c='dimmed'>
          No hay videos cargados.
        </Text>
      )}

      <Stack gap='xs'>
        {active.map((v) => (
          <Paper key={v._id} withBorder p='xs'>
            <Flex justify='space-between' align='center' gap='xs' wrap='wrap'>
              <Box style={{ minWidth: 0, flex: 1 }}>
                <Text size='sm' truncate>
                  {v.name}
                </Text>
                <Text size='xs' c='dimmed'>
                  {formatMB(v.size)}
                </Text>
              </Box>
              <Group gap='xs' wrap='nowrap'>
                <Button
                  component='a'
                  // Sin atributo download: Chrome saltea el service worker y baja con el código como nombre
                  href={videoDownloadHref(v)}
                  size='xs'
                  variant='light'
                  leftSection={<IconDownload size={14} />}
                >
                  Descargar
                </Button>
                {canDelete && (
                  <Button size='xs' variant='light' color='red' onClick={() => setToDelete(v)} aria-label='Borrar video'>
                    <IconTrash size={14} />
                  </Button>
                )}
              </Group>
            </Flex>
          </Paper>
        ))}
      </Stack>

      {removed.length > 0 && (
        <Stack gap={2} mt='sm'>
          {removed.map((v) => (
            <Text key={v._id} size='xs' c='dimmed'>
              {v.name} — eliminado el {v.deletedAt ? arDdMm(v.deletedAt) : ''}
              {v.deleteReason === 'manual' ? ' (a mano)' : ''}
            </Text>
          ))}
        </Stack>
      )}

      <Modal opened={!!toCancel} onClose={() => setToCancel(null)} title='Cancelar subida' centered>
        <Text size='sm' mb='md'>
          {`¿Cancelar la subida de «${toCancel?.file.name ?? ''}»? Se pierde lo subido.`}
        </Text>
        <Group justify='flex-end'>
          <Button variant='default' onClick={() => setToCancel(null)}>
            Seguir subiendo
          </Button>
          <Button color='red' onClick={confirmCancel}>
            Cancelar subida
          </Button>
        </Group>
      </Modal>

      <Modal opened={!!toDelete} onClose={() => !deleting && setToDelete(null)} title='Borrar video' centered>
        <Text size='sm' mb='md'>
          {`¿Borrar el video «${toDelete?.name ?? ''}»? Se elimina del evento y de Drive. No se puede deshacer.`}
        </Text>
        <Group justify='flex-end'>
          <Button variant='default' onClick={() => setToDelete(null)} disabled={deleting}>
            Cancelar
          </Button>
          <Button color='red' onClick={() => void confirmDelete()} loading={deleting}>
            Borrar
          </Button>
        </Group>
      </Modal>
    </Box>
  );
}
