'use client';
// "Lugar" en la página del evento: se elige de la lista de Lugares (nunca texto
// libre: así no quedan lugares sin ficha). Solo el admin puede crear uno nuevo
// desde acá. Al elegir se copian los datos del lugar al evento, igual que en
// Nuevo evento. Se guarda SOLO `_id` + los campos del lugar (regla 10).
import { useMemo, useState } from 'react';
import useSWR, { preload, mutate } from 'swr';
import { Badge, Box, CloseIcon, Flex, Loader, Select, Text } from '@mantine/core';
import { IconEdit } from '@tabler/icons-react';
import { useDeganoCtx } from '@/context/DeganoContext';
import { useEventSave } from '@/components/DateConflictModal/DateConflictProvider';
import { usePermissions } from '@/hooks/usePermissions';
import useNotification from '@/hooks/useNotification';
import { keepFileLists } from '@/utils/eventFileAppend';
import { Salon, eventSetFromSalon, venueExists } from '@/utils/venues';

const SALONS_KEY = '/api/salons';
const NEW_PREFIX = '__new__:';

const salonsFetcher = async (url: string): Promise<Salon[]> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudieron cargar los lugares');
  return (data.salons || []).map((s: any) => ({ ...s, _id: String(s._id) }));
};

// Se llama al montar la página del evento: abrir la lista no hace requests
export const preloadVenues = () => preload(SALONS_KEY, salonsFetcher).catch(() => {});

export default function VenueField({ event, disabled }: { event: any; disabled?: boolean }) {
  const { data: salons, error } = useSWR(SALONS_KEY, salonsFetcher, { revalidateOnFocus: false });
  const { setSelectedEvent, updateEventInList } = useDeganoCtx();
  const saveEvent = useEventSave();
  const notify = useNotification();
  const { can } = usePermissions();
  const canCreate = can('canCreateSalons');
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const lugar: string = event?.lugar || '';
  const hasRecord = !salons || venueExists(lugar, salons);

  const options = useMemo(() => {
    const list = (salons || []).map((s) => ({ value: s._id, label: s.name }));
    const typed = search.trim();
    if (canCreate && typed && !venueExists(typed, salons || [])) {
      list.unshift({ value: NEW_PREFIX + typed, label: `Crear lugar "${typed}"` });
    }
    return list;
  }, [salons, search, canCreate]);

  const save = async (salon: Partial<Salon>) => {
    const result = await saveEvent({ _id: String(event._id), ...eventSetFromSalon(salon) });
    if (!result.ok) {
      if (!result.cancelled) {
        notify({ title: 'Operación errónea', message: result.error || 'No se pudo cambiar el lugar', color: 'red' });
      }
      return false;
    }
    const updated = result.event || { ...event, ...eventSetFromSalon(salon) };
    setSelectedEvent((prev: any) => keepFileLists(updated, prev));
    updateEventInList(updated);
    notify({ message: `Lugar: ${salon.name}` });
    return true;
  };

  const createSalon = async (name: string): Promise<Salon | null> => {
    const res = await fetch(SALONS_KEY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        city: event.eventCity || '',
        province: event.eventProvince || '',
        address: event.eventAddress || '',
        contactName: event.venueContactName || '',
        contactPhone: event.venueContactPhone || ''
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.salon) {
      notify({ title: 'Operación errónea', message: data.error || 'No se pudo crear el lugar', color: 'red' });
      return null;
    }
    const salon: Salon = { ...data.salon, _id: String(data.salon._id) };
    mutate(SALONS_KEY, (prev: Salon[] = []) => [...prev, salon], { revalidate: false });
    return salon;
  };

  const onPick = async (value: string | null) => {
    if (!value || saving) return;
    setSaving(true);
    try {
      let salon: Partial<Salon> | null | undefined;
      if (value.startsWith(NEW_PREFIX)) salon = await createSalon(value.slice(NEW_PREFIX.length));
      else salon = salons?.find((s) => s._id === value);
      if (!salon) return;
      if (await save(salon)) {
        setEditing(false);
        setSearch('');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box py='4px' mb='4px' style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.05)' }} c='white'>
      <Flex align='center' gap='8px' wrap='wrap'>
        <Text fw={600} size='sm' c='white' style={{ minWidth: 'fit-content' }}>
          Lugar:
        </Text>
        {editing ? (
          <Flex flex={1} align='center' gap='8px' miw={200}>
            <Select
              flex={1}
              size='sm'
              data={options}
              searchable
              searchValue={search}
              onSearchChange={setSearch}
              onChange={onPick}
              placeholder={salons ? 'Buscar lugar…' : 'Cargando lugares…'}
              rightSection={!salons || saving ? <Loader size={14} /> : undefined}
              disabled={!salons || saving}
              nothingFoundMessage={
                canCreate ? 'Escribí el nombre para crearlo' : 'No está cargado: pedile a un admin que lo cree en Lugares'
              }
              autoFocus
            />
            <CloseIcon
              cursor='pointer'
              size='18'
              color='red'
              onClick={() => {
                setEditing(false);
                setSearch('');
              }}
            />
          </Flex>
        ) : (
          <>
            <Text flex={1} size='sm' c='white'>
              {lugar}
            </Text>
            {salons && !hasRecord && (
              <Badge size='xs' color='yellow' variant='light'>
                sin ficha
              </Badge>
            )}
            {!disabled && (
              <IconEdit cursor='pointer' size={18} onClick={() => setEditing(true)} aria-label='Cambiar lugar' />
            )}
          </>
        )}
      </Flex>
      {editing && error && (
        <Text size='xs' c='red' mt={4}>
          {error.message}
        </Text>
      )}
    </Box>
  );
}
