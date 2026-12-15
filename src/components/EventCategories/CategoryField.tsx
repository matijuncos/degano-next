'use client';
// "Tipo de evento" en la página del evento: se elige de la lista de categorías
// (nunca texto libre). Se guarda SOLO `_id` + `categoryId` (regla 10); el
// servidor pone el `type` con el nombre de la categoría.
import { useState } from 'react';
import { Badge, Box, CloseIcon, Flex, Loader, Text } from '@mantine/core';
import { IconEdit } from '@tabler/icons-react';
import { useDeganoCtx } from '@/context/DeganoContext';
import { useEventSave } from '@/components/DateConflictModal/DateConflictProvider';
import useNotification from '@/hooks/useNotification';
import { keepFileLists } from '@/utils/eventFileAppend';
import type { EventCategory } from '@/utils/eventCategories';
import CategorySelect from './CategorySelect';

export default function CategoryField({ event, disabled }: { event: any; disabled?: boolean }) {
  const { setSelectedEvent, updateEventInList } = useDeganoCtx();
  const saveEvent = useEventSave();
  const notify = useNotification();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  const onPick = async (cat: EventCategory | null) => {
    if (!cat || saving) return;
    if (cat._id === event.categoryId) return setEditing(false);
    setSaving(true);
    try {
      const result = await saveEvent({ _id: String(event._id), categoryId: cat._id });
      if (!result.ok) {
        if (!result.cancelled) {
          notify({ title: 'Operación errónea', message: result.error || 'No se pudo cambiar el tipo', color: 'red' });
        }
        return;
      }
      const updated = result.event || { ...event, categoryId: cat._id, type: cat.name };
      setSelectedEvent((prev: any) => keepFileLists(updated, prev));
      updateEventInList(updated);
      notify({ message: `Tipo de evento: ${cat.name}` });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box py='4px' mb='4px' style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.05)' }} c='white'>
      <Flex align='center' gap='8px' wrap='wrap'>
        <Text fw={600} size='sm' c='white' style={{ minWidth: 'fit-content' }}>
          Tipo de evento:
        </Text>
        {editing ? (
          <Flex flex={1} align='center' gap='8px' miw={200}>
            <CategorySelect
              flex={1}
              size='sm'
              value={event.categoryId}
              onChange={onPick}
              placeholder='Elegí la categoría'
              disabled={saving}
              rightSection={saving ? <Loader size={14} /> : undefined}
              autoFocus
            />
            <CloseIcon cursor='pointer' size='18' color='red' onClick={() => setEditing(false)} />
          </Flex>
        ) : (
          <>
            <Text flex={1} size='sm' c='white'>
              {event.type}
            </Text>
            {!event.categoryId && (
              <Badge size='xs' color='yellow' variant='light'>
                sin categoría
              </Badge>
            )}
            {!disabled && (
              <IconEdit cursor='pointer' size={18} onClick={() => setEditing(true)} aria-label='Cambiar tipo de evento' />
            )}
          </>
        )}
      </Flex>
    </Box>
  );
}
