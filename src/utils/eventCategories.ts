// Categorías de evento (Boda, Fiesta de XV, Cumpleaños de 50…): lista
// administrable que reemplaza al "Tipo de evento" escrito a mano. Independiente
// de Evento/Alquiler (eventKind). El evento guarda `categoryId` y una copia del
// nombre en `type` (lo leen calendario, PDFs, Cobros, etc. sin cambios).
// Solo el admin crea, renombra y archiva; admin y manager eligen.

export const EVENT_CATEGORIES_COLLECTION = 'event_categories';

export interface EventCategory {
  _id: string;
  name: string;
  archived?: boolean;
  order?: number;
}

// Lista inicial (Juan + lo que aparece en los eventos cargados)
export const INITIAL_CATEGORIES: string[] = [
  'Boda',
  'Fiesta de XV',
  'Empresarial / Corporativo',
  'Fiesta de Fin de Año',
  'Show en Vivo',
  'Alquiler',
  'Cumpleaños de 40',
  'Cumpleaños de 50',
  'Cumpleaños de 55',
  'Cumpleaños de 60',
  'Cumpleaños de 70',
  'Cumpleaños de 80',
  'Cumpleaños de 90',
  // Agregados 18/12/2026 (lo que pidió Juan + lo que aparece en los eventos)
  'Fiesta de Egresados',
  'Colación',
  'Evento Escolar',
  'Bar / Bat Mitzvá',
  'Otros'
];

const MAX_NAME = 60;

// Cómo se comparan los nombres: sin mayúsculas, tildes ni espacios de más
export function categoryKey(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function parseCategoryName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) return { ok: false, error: 'Falta el nombre' };
  if (name.length > MAX_NAME) return { ok: false, error: 'El nombre es muy largo' };
  return { ok: true, name };
}

export function categoryNameTaken(cats: EventCategory[], name: string, exceptId?: string) {
  const key = categoryKey(name);
  return cats.find((c) => c._id !== exceptId && categoryKey(c.name) === key);
}

export const categoryTakenError = (name: string) => `Ya existe la categoría "${name}"`;

export type CategoryUpdate =
  | { ok: true; set: { categoryId?: string; type?: string }; dropType: boolean }
  | { ok: false; error: string };

// Qué categoría queda en el evento según el cuerpo que llega (crear o editar).
// - Con `categoryId`: tiene que existir; archivada solo si el evento ya la tenía.
//   El `type` sale SIEMPRE del nombre de la categoría.
// - Sin `categoryId` (cuerpo parcial o el evento entero de EditableData): no se
//   toca; si el evento tiene categoría, un `type` suelto no la pisa (`dropType`).
export function resolveCategoryUpdate(
  body: Record<string, unknown>,
  old: { categoryId?: string } | null,
  cats: EventCategory[],
  opts: { required: boolean }
): CategoryUpdate {
  const id = typeof body.categoryId === 'string' ? body.categoryId : '';
  if (!id) {
    if (opts.required) {
      // Transición: una pestaña con la versión anterior manda solo el texto. Si
      // coincide exacto con una categoría activa, se usa esa.
      const key = categoryKey(typeof body.type === 'string' ? body.type : '');
      const byName = key ? cats.find((c) => !c.archived && categoryKey(c.name) === key) : undefined;
      if (byName) return { ok: true, set: { categoryId: byName._id, type: byName.name }, dropType: false };
      return { ok: false, error: 'Elegí la categoría del evento' };
    }
    return { ok: true, set: {}, dropType: !!old?.categoryId };
  }
  const cat = cats.find((c) => c._id === id);
  if (!cat) return { ok: false, error: 'Elegí una categoría de la lista' };
  if (cat.archived && old?.categoryId !== id) {
    return { ok: false, error: `La categoría "${cat.name}" está archivada: elegí otra` };
  }
  return { ok: true, set: { categoryId: id, type: cat.name }, dropType: false };
}

// Migración: categoría de la lista inicial que corresponde a un "Tipo de evento"
// viejo escrito a mano (incluye errores de tipeo vistos en los datos). Lo que no
// es claro queda sin categoría para asignarlo a mano.
const OLD_TYPE_MAP: Record<string, string> = {
  boda: 'Boda',
  'fiesta de xv': 'Fiesta de XV',
  'fiesa de xv': 'Fiesta de XV',
  xv: 'Fiesta de XV',
  'fiesta de fin de ano': 'Fiesta de Fin de Año',
  'evento de fin de ano': 'Fiesta de Fin de Año',
  'evento empresarial': 'Empresarial / Corporativo',
  'evento corporativo': 'Empresarial / Corporativo',
  empresarial: 'Empresarial / Corporativo',
  corporativo: 'Empresarial / Corporativo',
  'show en vivo': 'Show en Vivo',
  alquiler: 'Alquiler',
  'cumpleanos de 1': 'Otros', // error de carga (pedido del usuario)
  // Agregados 18/12/2026. Lo ambiguo (Evento, Presentación, Evento Recreativo,
  // Bodas de Oro, Pre Boda, Sunset…) sigue sin categoría para asignar a mano.
  'fiesta de egresados': 'Fiesta de Egresados',
  egresados: 'Fiesta de Egresados',
  colacion: 'Colación',
  'bat mitzva': 'Bar / Bat Mitzvá',
  'bat mitzvah': 'Bar / Bat Mitzvá',
  'bar mitzva': 'Bar / Bat Mitzvá',
  'bar mitzvah': 'Bar / Bat Mitzvá',
  'evento kinder': 'Evento Escolar',
  'evento primario': 'Evento Escolar',
  'inicio ciclo lectivo': 'Evento Escolar',
  'acto de fin de ano': 'Evento Escolar',
  'fiesta del maestro': 'Evento Escolar',
  'feria de ciencias': 'Evento Escolar',
  'evento escolar': 'Evento Escolar',
  'sunset empresarial': 'Empresarial / Corporativo',
  'work day': 'Empresarial / Corporativo',
  'working day': 'Empresarial / Corporativo',
  conferencia: 'Empresarial / Corporativo',
  'conferencia de prensa': 'Empresarial / Corporativo',
  asamblea: 'Empresarial / Corporativo',
  'aniversario empresa': 'Empresarial / Corporativo',
  multiempresarial: 'Empresarial / Corporativo',
  mltiempresarial: 'Empresarial / Corporativo',
  'fiesta del trabajador': 'Empresarial / Corporativo',
  inauguracion: 'Empresarial / Corporativo'
};
const BIRTHDAY_AGES = new Set(['40', '50', '55', '60', '70', '80', '90']);

export function categoryForOldType(
  type: string | null | undefined,
  eventKind: string | null | undefined
): string | null {
  const key = categoryKey(type);
  // Un alquiler va a Alquiler solo si no tiene una descripción propia (no se pierde el texto)
  if (eventKind === 'alquiler') return !key || key === 'alquiler' ? 'Alquiler' : null;
  if (OLD_TYPE_MAP[key]) return OLD_TYPE_MAP[key];
  const age = key.match(/^cump(?:le|e)anos de (\d+)$/)?.[1];
  if (age && BIRTHDAY_AGES.has(age)) return `Cumpleaños de ${age}`;
  return null;
}
