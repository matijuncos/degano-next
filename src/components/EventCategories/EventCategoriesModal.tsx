// src/components/EventCategories/EventCategoriesModal.tsx
// Administrar las categorías de evento (SOLO ADMIN): crear, renombrar, archivar
// y asignar una categoría a los eventos que todavía no tienen (los viejos con
// el tipo escrito a mano). Las categorías no se borran: se archivan.
'use client';
import { useMemo, useState } from 'react';
import useSWR, { mutate } from 'swr';
import {
  ActionIcon, Badge, Button, Center, Checkbox, Group, Loader, Modal, Paper, ScrollArea, Stack, Switch, Tabs, Text,
  TextInput, Tooltip
} from '@mantine/core';
import { IconArchive, IconArchiveOff, IconPencil, IconPlus } from '@tabler/icons-react';
import { useEventCategories, eventCategoriesRequest, EVENT_CATEGORIES_KEY } from '@/hooks/useEventCategories';
import { useResponsive } from '@/hooks/useResponsive';
import useNotification from '@/hooks/useNotification';
import { EventCategory, categoryKey } from '@/utils/eventCategories';
import CategorySelect from './CategorySelect';

const UNCATEGORIZED_KEY = `${EVENT_CATEGORIES_KEY}?uncategorized=1`;
const COUNTS_KEY = `${EVENT_CATEGORIES_KEY}?withCounts=1`;

const fetchCounts = async (url: string): Promise<Record<string, number>> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'No se pudieron cargar las cantidades');
  return data.counts ?? {};
};

interface UncategorizedEvent {
  _id: string;
  date?: string;
  type?: string;
  lugar?: string;
  fullName?: string;
}

const fetchUncategorized = async (url: string): Promise<UncategorizedEvent[]> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'No se pudieron cargar los eventos');
  return data.events ?? [];
};

const dayLabel = (d?: string) =>
  d ? new Date(d).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }) : '—';

export default function EventCategoriesModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { isMobile } = useResponsive();
  return (
    <Modal opened={opened} onClose={onClose} title='Tipos de evento (categorías)' size='lg' fullScreen={isMobile}>
      {opened && (
        <Tabs defaultValue='list' keepMounted={false}>
          <Tabs.List mb='md'>
            <Tabs.Tab value='list'>Lista</Tabs.Tab>
            <Tabs.Tab value='assign'>Sin categoría</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value='list'>
            <CategoryList />
          </Tabs.Panel>
          <Tabs.Panel value='assign'>
            <AssignUncategorized />
          </Tabs.Panel>
        </Tabs>
      )}
    </Modal>
  );
}

function CategoryList() {
  const { data: categories, error } = useEventCategories();
  // Cuántos eventos tiene cada una (se pide al abrir la ventana)
  const { data: counts } = useSWR(COUNTS_KEY, fetchCounts, { revalidateOnFocus: false });
  const notify = useNotification();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const run = async (method: 'POST' | 'PUT', body: Record<string, unknown>, ok: string) => {
    setSaving(true);
    try {
      await eventCategoriesRequest(method, body);
      notify({ message: ok });
      setEditingId(null);
      setName('');
    } catch (e: any) {
      notify({ title: 'Operación errónea', message: e?.message || 'No se pudo guardar', color: 'red' });
    } finally {
      setSaving(false);
    }
  };

  if (error) return <Text c='red'>{error.message}</Text>;
  if (!categories) return <Center py='lg'><Loader /></Center>;

  const visible = categories.filter((c) => showArchived || !c.archived);
  return (
    <Stack gap='xs'>
      <Group justify='space-between'>
        <Switch
          size='xs'
          label={`Ver archivadas (${categories.filter((c) => c.archived).length})`}
          checked={showArchived}
          onChange={(e) => setShowArchived(e.currentTarget.checked)}
        />
        <Button size='xs' leftSection={<IconPlus size={14} />} onClick={() => { setEditingId('new'); setName(''); }}>
          Nueva categoría
        </Button>
      </Group>
      {editingId === 'new' && (
        <Paper withBorder p='xs'>
          <Group gap='xs' wrap='nowrap'>
            <TextInput flex={1} size='xs' placeholder='Nombre' value={name} onChange={(e) => setName(e.currentTarget.value)} autoFocus />
            <Button size='xs' loading={saving} onClick={() => run('POST', { name }, `Categoría "${name.trim()}" creada`)}>Crear</Button>
            <Button size='xs' variant='subtle' onClick={() => setEditingId(null)}>Cancelar</Button>
          </Group>
        </Paper>
      )}
      {visible.map((c) => (
        <Paper key={c._id} withBorder p='xs'>
          {editingId === c._id ? (
            <Group gap='xs' wrap='nowrap'>
              <TextInput flex={1} size='xs' value={name} onChange={(e) => setName(e.currentTarget.value)} autoFocus />
              <Button size='xs' loading={saving} onClick={() => run('PUT', { _id: c._id, name }, 'Categoría renombrada (se actualizan sus eventos)')}>
                Guardar
              </Button>
              <Button size='xs' variant='subtle' onClick={() => setEditingId(null)}>Cancelar</Button>
            </Group>
          ) : (
            <Group justify='space-between' wrap='nowrap'>
              <Group gap='xs'>
                <Text size='sm' c={c.archived ? 'dimmed' : undefined}>{c.name}</Text>
                <Text size='xs' c='dimmed'>{counts ? `${counts[c._id] ?? 0} eventos` : '…'}</Text>
                {c.archived && <Badge size='xs' color='gray'>archivada</Badge>}
              </Group>
              <Group gap={4} wrap='nowrap'>
                <Tooltip label='Renombrar'>
                  <ActionIcon variant='subtle' onClick={() => { setEditingId(c._id); setName(c.name); }} aria-label='Renombrar'>
                    <IconPencil size={16} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={c.archived ? 'Restaurar' : 'Archivar (deja de aparecer para elegir)'}>
                  <ActionIcon
                    variant='subtle'
                    disabled={saving}
                    onClick={() =>
                      run('PUT', { _id: c._id, archived: !c.archived }, c.archived ? 'Categoría restaurada' : 'Categoría archivada')
                    }
                    aria-label={c.archived ? 'Restaurar' : 'Archivar'}
                  >
                    {c.archived ? <IconArchiveOff size={16} /> : <IconArchive size={16} />}
                  </ActionIcon>
                </Tooltip>
              </Group>
            </Group>
          )}
        </Paper>
      ))}
    </Stack>
  );
}

function AssignUncategorized() {
  const { data: events, error } = useSWR(UNCATEGORIZED_KEY, fetchUncategorized, { revalidateOnFocus: false });
  const notify = useNotification();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<EventCategory | null>(null);
  const [saving, setSaving] = useState(false);

  // Agrupados por el tipo escrito (sin mayúsculas/tildes): se pueden elegir todos juntos
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; rows: UncategorizedEvent[] }>();
    for (const ev of events ?? []) {
      const key = categoryKey(ev.type) || '(sin tipo)';
      const g = map.get(key) ?? { label: ev.type?.trim() || '(sin tipo)', rows: [] };
      g.rows.push(ev);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label));
  }, [events]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const assign = async () => {
    if (!target || !selected.size) return;
    setSaving(true);
    try {
      const ids = [...selected];
      const res = await fetch(EVENT_CATEGORIES_KEY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'assign', eventIds: ids, categoryId: target._id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'No se pudo asignar');
      const done = new Set(ids);
      await mutate(UNCATEGORIZED_KEY, (prev: UncategorizedEvent[] = []) => prev.filter((e) => !done.has(e._id)), {
        revalidate: false
      });
      mutate((key) => typeof key === 'string' && key.startsWith('/api/getEvents'));
      setSelected(new Set());
      mutate(COUNTS_KEY);
      notify({ message: `${data.assigned ?? ids.length} eventos pasaron a "${target.name}"` });
    } catch (e: any) {
      notify({ title: 'Operación errónea', message: e?.message || 'No se pudo asignar', color: 'red' });
    } finally {
      setSaving(false);
    }
  };

  if (error) return <Text c='red'>{error.message}</Text>;
  if (!events) return <Center py='lg'><Loader /></Center>;
  if (!events.length) return <Text c='dimmed' ta='center' py='lg'>Todos los eventos tienen categoría.</Text>;

  return (
    <Stack gap='sm'>
      <Text size='sm' c='dimmed'>
        {events.length} eventos sin categoría. Marcalos (o un grupo entero) y elegí a qué categoría pasan.
      </Text>
      <Group gap='xs' align='flex-end' wrap='wrap'>
        <CategorySelect
          flex={1}
          miw={200}
          size='sm'
          label='Asignar a'
          value={target?._id}
          onChange={setTarget}
          allowCreate={false}
          placeholder='Elegí la categoría'
        />
        <Button onClick={assign} loading={saving} disabled={!target || !selected.size}>
          Asignar ({selected.size})
        </Button>
      </Group>
      <ScrollArea.Autosize mah='55vh'>
        <Stack gap='xs'>
          {groups.map((g) => {
            const ids = g.rows.map((r) => r._id);
            const all = ids.every((id) => selected.has(id));
            const some = !all && ids.some((id) => selected.has(id));
            return (
              <Paper key={g.label} withBorder p='xs'>
                <Checkbox
                  fw={600}
                  label={`${g.label} (${g.rows.length})`}
                  checked={all}
                  indeterminate={some}
                  onChange={(e) => toggle(ids, e.currentTarget.checked)}
                />
                <Stack gap={4} mt={6} pl='lg'>
                  {g.rows.map((ev) => (
                    <Checkbox
                      key={ev._id}
                      size='xs'
                      checked={selected.has(ev._id)}
                      onChange={(e) => toggle([ev._id], e.currentTarget.checked)}
                      label={`${dayLabel(ev.date)} · ${ev.lugar || 'sin lugar'}${ev.fullName ? ` · ${ev.fullName}` : ''}`}
                    />
                  ))}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      </ScrollArea.Autosize>
    </Stack>
  );
}
