// src/components/EventCategories/CategorySelect.tsx
// Categoría del evento: se elige de la lista (nunca texto libre). El admin puede
// crear una nueva desde acá; el manager solo elige (si falta, se la pide a un admin).
'use client';
import { useMemo, useState } from 'react';
import { Select, SelectProps } from '@mantine/core';
import { usePermissions } from '@/hooks/usePermissions';
import useNotification from '@/hooks/useNotification';
import { useEventCategories, eventCategoriesRequest } from '@/hooks/useEventCategories';
import { EventCategory, categoryNameTaken } from '@/utils/eventCategories';

const NEW_PREFIX = '__new__:';

type Props = Omit<SelectProps, 'value' | 'onChange' | 'data'> & {
  value: string | null | undefined;
  onChange: (cat: EventCategory | null) => void;
  // false = no ofrecer "Crear categoría" (ej. asignar en lote)
  allowCreate?: boolean;
};

export default function CategorySelect({ value, onChange, allowCreate = true, ...rest }: Props) {
  const { data: categories, error } = useEventCategories();
  const { isAdmin } = usePermissions();
  const notify = useNotification();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);

  const data = useMemo(() => {
    const list = (categories ?? [])
      .filter((c) => !c.archived || c._id === value)
      .map((c) => ({ value: c._id, label: c.archived ? `${c.name} (archivada)` : c.name }));
    const typed = search.trim();
    if (isAdmin && allowCreate && typed && !categoryNameTaken(categories ?? [], typed)) {
      list.push({ value: NEW_PREFIX + typed, label: `Crear categoría "${typed}"` });
    }
    return list;
  }, [categories, value, search, isAdmin, allowCreate]);

  const handleChange = async (v: string | null) => {
    if (!v) return onChange(null);
    if (!v.startsWith(NEW_PREFIX)) return onChange(categories?.find((c) => c._id === v) ?? null);
    setCreating(true);
    try {
      const { categories: next, createdId } = await eventCategoriesRequest('POST', { name: v.slice(NEW_PREFIX.length) });
      setSearch('');
      onChange(next.find((c) => c._id === createdId) ?? null);
    } catch (e: any) {
      notify({ title: 'Operación errónea', message: e?.message || 'No se pudo crear la categoría', color: 'red' });
    } finally {
      setCreating(false);
    }
  };

  // El texto que se ve: el de la categoría elegida (no lo que se está buscando)
  const selected = categories?.find((c) => c._id === value);

  return (
    <Select
      searchable
      allowDeselect={false}
      {...rest}
      data={data}
      value={selected ? value : null}
      onChange={handleChange}
      onSearchChange={setSearch}
      disabled={!categories || creating || rest.disabled}
      placeholder={!categories ? (error ? error.message : 'Cargando categorías…') : rest.placeholder}
      nothingFoundMessage={
        isAdmin ? 'Escribí el nombre para crearla' : 'No está en la lista: pedile a un admin que la agregue'
      }
      comboboxProps={{ withinPortal: true, ...rest.comboboxProps }}
    />
  );
}
