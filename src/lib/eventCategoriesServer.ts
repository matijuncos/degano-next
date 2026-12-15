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

// Nombre único (sin mayúsculas/tildes): índice sobre `key`. Parcial: las que se
// crearon sin key (si las hubiera) no lo rompen.
export async function ensureCategoryIndex(db: Db) {
  await db
    .collection(EVENT_CATEGORIES_COLLECTION)
    .createIndex({ key: 1 }, { unique: true, name: 'event_categories_key_unique', partialFilterExpression: { key: { $type: 'string' } } });
}

// Cantidad de eventos por categoría (para administrar)
export async function categoryCounts(db: Db): Promise<Record<string, number>> {
  const rows = await db
    .collection('events')
    .aggregate([{ $match: { categoryId: { $type: 'string' } } }, { $group: { _id: '$categoryId', n: { $sum: 1 } } }])
    .toArray();
  return Object.fromEntries(rows.map((r: any) => [String(r._id), r.n]));
}
