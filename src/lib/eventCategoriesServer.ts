// Lectura de la lista de categorías de evento (la usan /api/eventCategories,
// postEvent y updateEvent). Una sola consulta.
import { Db } from 'mongodb';
import { EVENT_CATEGORIES_COLLECTION, EventCategory } from '@/utils/eventCategories';

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

export async function listCategories(db: Db): Promise<EventCategory[]> {
  const docs = await db
    .collection(EVENT_CATEGORIES_COLLECTION)
    .find({}, { projection: { name: 1, archived: 1, order: 1 } })
    .toArray();
  return docs
    .map((d: any) => ({ ...d, _id: String(d._id) }) as EventCategory)
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || collator.compare(a.name, b.name));
}
