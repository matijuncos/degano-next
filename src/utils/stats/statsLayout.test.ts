import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  PANEL_IDS,
  addPanel,
  availableFor,
  movePanel,
  removePanel,
  replacePanel,
  resolveLayout,
  toSaved,
  validateLayout
} from './statsLayout';

describe('resolveLayout', () => {
  it('sin nada guardado es el diseño original', () => {
    expect(resolveLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(resolveLayout(undefined)).toEqual(DEFAULT_LAYOUT);
    expect(resolveLayout({})).toEqual(DEFAULT_LAYOUT);
  });

  it('el diseño original es el de hoy', () => {
    expect(DEFAULT_LAYOUT).toEqual({
      resumen: ['eventosMes', 'tipos', 'clientes', 'lugares', 'staff'],
      equipos: ['masUsados', 'masGeneran', 'comprar', 'revisar'],
      plata: ['presupuestadoMes', 'cuantoDeja', 'cuando']
    });
  });

  it('ignora ids desconocidos y repetidos; null usa el original', () => {
    const r = resolveLayout({ resumen: ['x', 'tipos', 'tipos'], equipos: null, plata: 'tipos' });
    expect(r.resumen).toEqual(['tipos']);
    expect(r.equipos).toEqual(DEFAULT_LAYOUT.equipos);
    expect(r.plata).toEqual(DEFAULT_LAYOUT.plata);
  });

  it('una pantalla vacía queda vacía', () => {
    expect(resolveLayout({ resumen: [] }).resumen).toEqual([]);
  });
});

describe('validateLayout', () => {
  const ok = { resumen: ['tipos'], equipos: null, plata: [] };
  it('acepta listas, null y vacías', () => {
    expect(validateLayout(ok)).toEqual({ ok: true, layout: ok });
  });
  it.each([
    ['falta una pantalla', { resumen: [], equipos: [] }],
    ['clave de más', { ...ok, otra: [] }],
    ['id inventado', { ...ok, resumen: ['inventado'] }],
    ['repetido', { ...ok, resumen: ['tipos', 'tipos'] }],
    ['texto en vez de lista', { ...ok, resumen: 'tipos' }],
    ['más ids que el catálogo', { ...ok, resumen: [...PANEL_IDS, 'tipos'] }],
    ['no es objeto', 'hola'],
    ['null', null]
  ])('rechaza: %s', (_n, body) => {
    const r = validateLayout(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/\S/);
  });
});

describe('toSaved', () => {
  it('lo igual al original se guarda como null', () => {
    expect(toSaved(DEFAULT_LAYOUT)).toEqual({ resumen: null, equipos: null, plata: null });
  });
  it('solo guarda la pantalla cambiada', () => {
    const s = toSaved({ ...DEFAULT_LAYOUT, resumen: ['tipos'] });
    expect(s).toEqual({ resumen: ['tipos'], equipos: null, plata: null });
  });
});

describe('edición', () => {
  const l = ['eventosMes', 'tipos', 'clientes'] as const;
  it('mueve sin mutar y no se pasa del borde', () => {
    const list = [...l];
    expect(movePanel(list, 1, -1)).toEqual(['tipos', 'eventosMes', 'clientes']);
    expect(movePanel(list, 0, -1)).toEqual(list);
    expect(movePanel(list, 2, 1)).toEqual(list);
    expect(list).toEqual([...l]);
  });
  it('quita, cambia y agrega', () => {
    expect(removePanel([...l], 0)).toEqual(['tipos', 'clientes']);
    expect(replacePanel([...l], 2, 'lugares')).toEqual(['eventosMes', 'tipos', 'lugares']);
    expect(addPanel([...l], 'rentabilidadMes')).toEqual(['rentabilidadMes', ...l]);
    expect(addPanel([...l], 'tipos')).toEqual([...l]);
  });
  it('ofrece solo lo que no está en la pantalla', () => {
    const av = availableFor(DEFAULT_LAYOUT.resumen);
    expect(av).not.toContain('tipos');
    expect(av).toContain('rentabilidadMes');
    expect(av).toContain('presupuestadoMes');
    expect(av.length).toBe(PANEL_IDS.length - DEFAULT_LAYOUT.resumen.length);
  });
});
