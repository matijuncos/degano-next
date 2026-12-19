// Estadísticas: qué paneles ve cada persona en cada pantalla (Resumen / Equipos /
// Plata). Sin nada guardado = el diseño B tal cual. Una pantalla guardada como
// null sigue al diseño original (si un día cambia, quien no la tocó lo ve).
// Lógica pura.

export type Screen = 'resumen' | 'equipos' | 'plata';
export const SCREENS: Screen[] = ['resumen', 'equipos', 'plata'];

export const PANEL_IDS = [
  'eventosMes',
  'tipos',
  'clientes',
  'lugares',
  'staff',
  'masUsados',
  'masGeneran',
  'comprar',
  'revisar',
  'presupuestadoMes',
  'cuantoDeja',
  'cuando',
  'rentabilidadMes'
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

const KNOWN = new Set<string>(PANEL_IDS);
export const isPanelId = (v: unknown): v is PanelId => typeof v === 'string' && KNOWN.has(v);

// Van siempre a todo el ancho
export const WIDE_PANELS = new Set<PanelId>(['eventosMes', 'presupuestadoMes', 'rentabilidadMes']);

export const PANEL_TITLES: Record<PanelId, string> = {
  eventosMes: 'Eventos por mes',
  tipos: 'De qué tipo son',
  clientes: 'Clientes que más eventos dieron',
  lugares: 'Dónde trabajamos',
  staff: 'Quién trabajó más',
  masUsados: 'Los que más trabajan',
  masGeneran: 'Los que más generan (estimado)',
  comprar: 'Conviene comprar',
  revisar: 'Conviene revisar',
  presupuestadoMes: 'Presupuestado por mes',
  cuantoDeja: 'Cuánto deja cada tipo',
  cuando: 'Cuándo se trabaja',
  rentabilidadMes: 'Rentabilidad por mes'
};

export const DEFAULT_LAYOUT: Record<Screen, PanelId[]> = {
  resumen: ['eventosMes', 'tipos', 'clientes', 'lugares', 'staff'],
  equipos: ['masUsados', 'masGeneran', 'comprar', 'revisar'],
  plata: ['presupuestadoMes', 'cuantoDeja', 'cuando']
};

export type SavedLayout = Record<Screen, PanelId[] | null>;

export function resolveLayout(saved: unknown): Record<Screen, PanelId[]> {
  const src = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  const out = {} as Record<Screen, PanelId[]>;
  for (const s of SCREENS) {
    const list = src[s];
    out[s] = Array.isArray(list) ? [...new Set(list.filter(isPanelId))] : [...DEFAULT_LAYOUT[s]];
  }
  return out;
}

export function validateLayout(body: unknown): { ok: true; layout: SavedLayout } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Formato de pantallas inválido' };
  const obj = body as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== SCREENS.length || !SCREENS.every((s) => keys.includes(s)))
    return { ok: false, error: 'Tienen que venir las 3 pantallas: resumen, equipos y plata' };
  const layout = {} as SavedLayout;
  for (const s of SCREENS) {
    const list = obj[s];
    if (list === null) {
      layout[s] = null;
      continue;
    }
    if (!Array.isArray(list)) return { ok: false, error: `La pantalla "${s}" no es una lista` };
    if (list.length > PANEL_IDS.length) return { ok: false, error: `La pantalla "${s}" tiene demasiados gráficos` };
    if (!list.every(isPanelId)) return { ok: false, error: `La pantalla "${s}" tiene un gráfico que no existe` };
    if (new Set(list).size !== list.length) return { ok: false, error: `La pantalla "${s}" repite un gráfico` };
    layout[s] = [...list];
  }
  return { ok: true, layout };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function toSaved(screens: Record<Screen, PanelId[]>): SavedLayout {
  const out = {} as SavedLayout;
  for (const s of SCREENS) out[s] = same(screens[s], DEFAULT_LAYOUT[s]) ? null : [...screens[s]];
  return out;
}

export function movePanel(list: PanelId[], i: number, dir: -1 | 1): PanelId[] {
  const j = i + dir;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export const removePanel = (list: PanelId[], i: number): PanelId[] => list.filter((_, n) => n !== i);

export function replacePanel(list: PanelId[], i: number, id: PanelId): PanelId[] {
  if (list.includes(id)) return [...list];
  return list.map((x, n) => (n === i ? id : x));
}

// Se agrega al principio: la barra de edición está arriba y así el gráfico nuevo queda a la vista
export const addPanel = (list: PanelId[], id: PanelId): PanelId[] => (list.includes(id) ? [...list] : [id, ...list]);

export const availableFor = (list: PanelId[]): PanelId[] => PANEL_IDS.filter((id) => !list.includes(id));
