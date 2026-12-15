// src/hooks/useEventCategories.ts
// Lista de categorías de evento. Una sola clave SWR para todos los selectores
// (Nuevo evento, página del evento, administrar): se pide una vez y se comparte.
'use client';
import useSWR, { mutate, preload } from 'swr';
import type { EventCategory } from '@/utils/eventCategories';

export const EVENT_CATEGORIES_KEY = '/api/eventCategories';

const fetcher = async (url: string): Promise<EventCategory[]> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Error al cargar las categorías');
  return data.categories ?? [];
};

const SWR_OPTS = { revalidateOnFocus: false, dedupingInterval: 60_000 };

export const useEventCategories = () => useSWR<EventCategory[]>(EVENT_CATEGORIES_KEY, fetcher, SWR_OPTS);

// Al montar la vista: abrir el selector no hace requests
export const preloadEventCategories = () => {
  preload(EVENT_CATEGORIES_KEY, fetcher).catch(() => {});
};

// Alta / edición (solo admin). El servidor devuelve la lista completa: se pisa
// la caché sin otra request. Renombrar cambia el `type` de los eventos → se
// revalidan las listas de eventos en caché.
export async function eventCategoriesRequest(
  method: 'POST' | 'PUT',
  body: Record<string, unknown>
): Promise<{ categories: EventCategory[]; createdId?: string }> {
  const res = await fetch(EVENT_CATEGORIES_KEY, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'No se pudo guardar la categoría');
  await mutate(EVENT_CATEGORIES_KEY, data.categories, { revalidate: false });
  if ('name' in body && method === 'PUT') {
    mutate((key) => typeof key === 'string' && key.startsWith('/api/getEvents'));
  }
  return data;
}
