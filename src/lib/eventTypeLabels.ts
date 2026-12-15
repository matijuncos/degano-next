// src/lib/eventTypeLabels.ts
// Cuando cambia el tipo (`type`) de eventos sin pasar por el diff de equipos
// (cambiar la categoría, renombrarla, asignarla en lote, migración), las
// reservas de sus equipos (scheduledUses.eventType / eventName) se actualizan
// con el nombre nuevo, con su entrada en el historial (regla: nunca tocar
// scheduledUses sin historial). Solo cambia lo que tenía otro nombre.
import { Db, ObjectId } from 'mongodb';
import { createHistoryEntries } from '@/utils/equipmentHistoryUtils';

export async function refreshReservationTypes(db: Db, eventIds: string[], userId?: string): Promise<number> {
  const ids = [...new Set(eventIds.filter((id) => ObjectId.isValid(id)))];
  if (!ids.length) return 0;
  const [events, equipment] = await Promise.all([
    db
      .collection('events')
      .find(
        { _id: { $in: ids.map((id) => new ObjectId(id)) } },
        { projection: { type: 1, name: 1, fullName: 1, date: 1, endDate: 1, lugar: 1 } }
      )
      .toArray(),
    db
      .collection('equipment')
      .find({ 'scheduledUses.eventId': { $in: ids } }, { projection: { name: 1, code: 1, scheduledUses: 1 } })
      .toArray()
  ]);
  if (!equipment.length) return 0;
  const entries: any[] = [];
  const ops: any[] = [];
  for (const ev of events as any[]) {
    const id = String(ev._id);
    const eventType = ev.type || '';
    const eventName = ev.name || ev.type || '';
    let touched = false;
    for (const eq of equipment as any[]) {
      for (const u of eq.scheduledUses ?? []) {
        if (String(u.eventId) !== id || (u.eventType === eventType && u.eventName === eventName)) continue;
        touched = true;
        entries.push({
          equipmentId: String(eq._id),
          equipmentName: eq.name,
          equipmentCode: eq.code,
          action: 'edicion' as const,
          userId,
          eventId: id,
          eventName,
          eventDate: ev.date,
          eventEndDate: ev.endDate,
          eventLocation: ev.lugar,
          eventClientName: ev.fullName,
          fromValue: u.eventType ?? '',
          toValue: eventType,
          details: `Tipo del evento cambiado: "${u.eventType ?? ''}" → "${eventType}"`
        });
      }
    }
    if (touched) {
      ops.push({
        updateMany: {
          filter: { 'scheduledUses.eventId': id },
          update: { $set: { 'scheduledUses.$[u].eventType': eventType, 'scheduledUses.$[u].eventName': eventName } },
          arrayFilters: [{ 'u.eventId': id }]
        }
      });
    }
  }
  if (!ops.length) return 0;
  await db.collection('equipment').bulkWrite(ops);
  await createHistoryEntries(db, entries);
  return entries.length;
}
