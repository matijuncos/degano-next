// Pantallas de Estadísticas elegidas por cada persona (colección stats_layouts,
// una por empleado). La identidad sale de resolveEmployee: nunca se adivina.
import type { Db } from 'mongodb';
import { resolveEmployee, RESOLVE_MESSAGES } from '@/lib/resolveEmployee';
import type { SavedLayout } from '@/utils/stats/statsLayout';

export const STATS_LAYOUTS = 'stats_layouts';

export type LoadedLayout = { layout: SavedLayout | null; layoutError?: string; employeeId?: string };

export async function loadLayout(db: Db, user: unknown): Promise<LoadedLayout> {
  const r = await resolveEmployee(db, user as any);
  if (!r.ok) return { layout: null, layoutError: RESOLVE_MESSAGES[r.reason] };
  const employeeId = String(r.employee._id);
  const doc = await db.collection(STATS_LAYOUTS).findOne({ employeeId }, { projection: { layout: 1 } });
  return { layout: (doc?.layout as SavedLayout) ?? null, employeeId };
}

// Índice único por empleado: una vez por proceso (si falla, se reintenta en el próximo guardado)
let indexReady = false;
export async function ensureLayoutIndex(db: Db) {
  if (indexReady) return;
  try {
    await db.collection(STATS_LAYOUTS).createIndex({ employeeId: 1 }, { unique: true, name: 'stats_layouts_employee' });
    indexReady = true;
  } catch (e) {
    console.error('[stats_layouts index]', e);
  }
}
