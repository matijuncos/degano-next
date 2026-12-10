import { describe, it, expect } from 'vitest';
import {
  buildConflictReport,
  defaultResolution,
  defaultResolutions,
  hasDuplicateTargets,
  resolutionErrorMessage,
  pruneResolutions,
  reservationUpdateHistory,
  otherEventOps,
  changeText,
  appliedSummary,
  isChoiceValid,
  unresolvedAfter,
  noUnitsText,
  unitMatchesSearch,
  remainingOptionsText,
  validateResolutions,
  applyLocalResolutions,
  buildChangeNotice,
  stripServerOnlyFields,
  DateConflict,
  OtherEventInfo
} from './dateChangeConflicts';

// Feria extendida: lun 23/11 13:00 → jue 26/11 20:00 (hora AR)
const START = new Date('2026-11-23T16:00:00Z');
const END = new Date('2026-11-26T23:00:00Z');
// Cumpleaños: jue 26/11 17:00 → 23:00 AR
const CUMPLE = { eventId: 'cumple', eventName: 'Cumpleaños de 50', eventType: 'Cumpleaños de 50', location: 'Villa Golf', startDate: '2026-11-26T20:00:00.000Z', endDate: '2026-11-27T02:00:00.000Z' };
const BODA = { eventId: 'boda', eventName: 'Boda', eventType: 'Boda', location: 'Casas Viejas', startDate: '2026-11-26T21:00:00.000Z', endDate: '2026-11-27T05:00:00.000Z' };
const NOW = new Date('2026-11-21T15:00:00Z');

const unit = (id: string, name: string, code: string, uses: any[] = [], extra: any = {}) => ({
  _id: id, name, code, categoryId: 'consolas', scheduledUses: uses, rentalPrice: 1000, ...extra
});

const CNSL03 = unit('c03', 'Zed 12FX', 'CNSL-03', [{ eventId: 'feria', startDate: START, endDate: '2026-11-25T23:00:00Z' }, CUMPLE]);
const CNSL07 = unit('c07', 'Zed 12FX', 'CNSL-07');
const CNSL10 = unit('c10', 'Zed 12FX', 'CNSL-10', [BODA]); // ocupada el 26
const QU16 = unit('q16', 'QU-16', 'CNSL-20');
const ROTA = unit('rota', 'Zed 12FX', 'CNSL-99', [], { outOfService: { isOut: true, reason: 'Reparación' } });

const cumpleInfo: OtherEventInfo = { _id: 'cumple', equipmentIds: ['c03', 'tp01'], start: new Date(CUMPLE.startDate), end: new Date(CUMPLE.endDate) };

const report = (over: Partial<Parameters<typeof buildConflictReport>[0]> = {}) =>
  buildConflictReport({
    eventId: 'feria',
    start: START,
    end: END,
    eventEquipmentIds: ['c03'],
    conflictingIds: ['c03'],
    pool: [CNSL03, CNSL07, CNSL10, QU16, ROTA],
    otherEvents: new Map([['cumple', cumpleInfo]]),
    now: NOW,
    ...over
  });

describe('buildConflictReport', () => {
  it('ofrece acá unidades del mismo modelo libres en todo el rango nuevo, mejor primero', () => {
    const [c] = report();
    expect(c.code).toBe('CNSL-03');
    expect(c.busyWith).toHaveLength(1);
    expect(c.busyWith[0]).toMatchObject({ eventId: 'cumple', eventName: 'Cumpleaños de 50', stale: false });
    expect(c.hereCandidates[0]).toMatchObject({ _id: 'c07', code: 'CNSL-07', isEquivalent: false });
    expect(c.hereCandidates.map((u) => u._id)).not.toContain('c10');
  });

  it('agrega equivalentes de la misma categoría después del mismo modelo', () => {
    const [c] = report();
    expect(c.hereCandidates.map((u) => u.code)).toEqual(['CNSL-07', 'CNSL-20']);
    expect(c.hereCandidates[1].isEquivalent).toBe(true);
  });

  it('nunca propone unidades dadas de baja ni las que ya están en este evento', () => {
    const [c] = report({ eventEquipmentIds: ['c03', 'c07'] });
    const ids = c.hereCandidates.map((u) => u._id);
    expect(ids).not.toContain('rota');
    expect(ids).not.toContain('c07');
  });

  it('otherCandidates: libres en el rango del OTRO evento y que no estén ya en él', () => {
    const [c] = report({ otherEvents: new Map([['cumple', { ...cumpleInfo, equipmentIds: ['c03', 'c07'] }]]) });
    const ids = c.otherCandidates.map((u) => u._id);
    expect(ids).not.toContain('c07');
    expect(ids).not.toContain('c10'); // la boda la ocupa en el horario del cumple
    expect(ids).toContain('q16');
  });

  it('sin otherCandidates si choca con dos eventos', () => {
    const doble = { ...CNSL03, scheduledUses: [...CNSL03.scheduledUses, BODA] };
    const [c] = report({
      pool: [doble, CNSL07, QU16],
      otherEvents: new Map([
        ['cumple', cumpleInfo],
        ['boda', { _id: 'boda', equipmentIds: ['c03'], start: new Date(BODA.startDate), end: new Date(BODA.endDate) }]
      ])
    });
    expect(c.busyWith).toHaveLength(2);
    expect(c.otherCandidates).toEqual([]);
    expect(c.hereCandidates.length).toBeGreaterThan(0);
  });

  it('marca stale si el evento no existe o el equipo ya no está en su lista', () => {
    const [sinEvento] = report({ otherEvents: new Map() });
    expect(sinEvento.busyWith[0].stale).toBe(true);
    expect(sinEvento.otherCandidates).toEqual([]);
    const [sinEquipo] = report({ otherEvents: new Map([['cumple', { ...cumpleInfo, equipmentIds: ['tp01'] }]]) });
    expect(sinEquipo.busyWith[0].stale).toBe(true);
  });

  // Caso real 10/12/2026: 16 bolas de espejos chocaban, había 33 libres y la lista
  // traía las mismas 8 para todas: desde la novena no se podía elegir unidad
  describe('muchas unidades del mismo equipo chocan a la vez', () => {
    const bola = (n: number, uses: any[] = [], name = 'Bola N50') => unit(`${name}-${n}`, name, `BE50-${String(n).padStart(2, '0')}`, uses);
    const ocupadas = Array.from({ length: 16 }, (_, i) => bola(i + 1, [CUMPLE]));
    const ids = ocupadas.map((u) => u._id);
    const masivo = (libres: any[]) =>
      report({
        eventEquipmentIds: ids,
        conflictingIds: ids,
        pool: [...ocupadas, ...libres],
        otherEvents: new Map([['cumple', { ...cumpleInfo, equipmentIds: ids }]])
      });

    it('ofrece TODAS las libres (acá y en el otro evento) y alcanza una distinta para cada una', () => {
      const r = masivo(Array.from({ length: 33 }, (_, i) => bola(i + 19)));
      expect(r).toHaveLength(16);
      for (const c of r) {
        expect(c.hereCandidates).toHaveLength(33);
        expect(c.otherCandidates).toHaveLength(33);
      }
      const elegidas = Array.from(defaultResolutions(r).values());
      expect(elegidas.every((x) => x && 'toId' in x)).toBe(true);
      expect(validateResolutions(r, elegidas as any)).toEqual([]);
    });

    it('las del mismo modelo se reparten antes que los equivalentes: un modelo no le saca unidades a otro', () => {
      const n40 = Array.from({ length: 10 }, (_, i) => bola(i + 1, [CUMPLE], 'Bola N40'));
      const todos = [...ocupadas, ...n40];
      const r = report({
        eventEquipmentIds: todos.map((u) => u._id),
        conflictingIds: todos.map((u) => u._id), // primero las 16 N50, después las 10 N40
        pool: [
          ...todos,
          ...Array.from({ length: 10 }, (_, i) => bola(i + 101)),
          ...Array.from({ length: 12 }, (_, i) => bola(i + 101, [], 'Bola N40'))
        ],
        otherEvents: new Map([['cumple', { ...cumpleInfo, equipmentIds: todos.map((u) => u._id) }]])
      });
      const d = defaultResolutions(r);
      const modeloElegido = (id: string) => String((d.get(id) as any)?.toId ?? '').split('-')[0];
      expect(n40.map((u) => modeloElegido(u._id))).toEqual(Array(10).fill('Bola N40'));
      const n50 = ocupadas.map((u) => modeloElegido(u._id));
      expect(n50.filter((m) => m === 'Bola N50')).toHaveLength(10);
      expect(n50.filter((m) => m === 'Bola N40')).toHaveLength(2); // solo lo que sobra
      expect(n50.filter((m) => m === '')).toHaveLength(4);
    });

    it('tampoco recorta los equivalentes', () => {
      const r = masivo(Array.from({ length: 20 }, (_, i) => bola(i + 1, [], 'Bola N40')));
      expect(r[0].hereCandidates).toHaveLength(20);
      expect(r[0].hereCandidates.every((u) => u.isEquivalent)).toBe(true);
    });
  });

  it('marca otherStartsLater si el otro evento empieza después que el actual', () => {
    const [c] = report();
    expect(c.busyWith[0].otherStartsLater).toBe(true);
    const [antes] = report({ start: new Date('2026-11-27T00:00:00Z'), end: new Date('2026-11-28T00:00:00Z') });
    expect(antes.busyWith[0].otherStartsLater).toBe(false);
  });

  it('marca otherEventInProgress cuando now está dentro del rango del otro', () => {
    const [c] = report({ now: new Date('2026-11-26T22:00:00Z') });
    expect(c.busyWith[0].otherEventInProgress).toBe(true);
    expect(c.busyWith[0].otherEventEnded).toBe(false);
  });
});

describe('unitMatchesSearch', () => {
  const u = { _id: 'x', code: 'BE50-25', name: 'Bola de Espejos | N50', sameDay: false, isEquivalent: false };
  it('busca por código o nombre, sin importar mayúsculas ni espacios', () => {
    expect(unitMatchesSearch(u, ' be50-25 ')).toBe(true);
    expect(unitMatchesSearch(u, 'espejos')).toBe(true);
    expect(unitMatchesSearch(u, '')).toBe(true);
    expect(unitMatchesSearch(u, 'BE50-03')).toBe(false);
  });
});

const conflict = (over: Partial<DateConflict> = {}): DateConflict => ({
  equipmentId: 'c03', name: 'Zed 12FX', code: 'CNSL-03', categoryId: 'consolas',
  busyWith: [{ eventId: 'cumple', eventName: 'Cumpleaños de 50', eventType: 'Cumpleaños de 50', location: 'Villa Golf', startDate: CUMPLE.startDate, endDate: CUMPLE.endDate, stale: false, otherEventEnded: false, otherEventInProgress: false, otherStartsLater: false }],
  hereCandidates: [{ _id: 'c07', name: 'Zed 12FX', code: 'CNSL-07', sameDay: false, isEquivalent: false }],
  otherCandidates: [{ _id: 'q16', name: 'QU-16', code: 'CNSL-20', sameDay: false, isEquivalent: true }],
  ...over
});

describe('defaultResolution', () => {
  it('el otro evento empieza después y tiene unidad libre → cambiar en el otro (aunque haya acá)', () => {
    const c = conflict({ busyWith: [{ ...conflict().busyWith[0], otherStartsLater: true }] });
    expect(defaultResolution(c)).toEqual({ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' });
  });
  it('el otro evento empieza después pero sin unidad libre allá → otra unidad acá', () => {
    const c = conflict({ otherCandidates: [], busyWith: [{ ...conflict().busyWith[0], otherStartsLater: true }] });
    expect(defaultResolution(c)).toEqual({ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' });
  });
  it('el otro evento empieza después pero está en curso → otra unidad acá', () => {
    const c = conflict({ busyWith: [{ ...conflict().busyWith[0], otherStartsLater: true, otherEventInProgress: true }] });
    expect(defaultResolution(c)).toEqual({ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' });
  });
  it('reserva sobrante → liberarla', () => {
    const c = conflict({ busyWith: [{ ...conflict().busyWith[0], stale: true }] });
    expect(defaultResolution(c)).toEqual({ equipmentId: 'c03', action: 'releaseOrphan', orphanEventId: 'cumple' });
  });
  it('con unidad libre acá → reemplazar acá con la primera', () => {
    expect(defaultResolution(conflict())).toEqual({ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' });
  });
  it('sin unidad acá y con otro evento no en curso → cambiar en el otro', () => {
    expect(defaultResolution(conflict({ hereCandidates: [] }))).toEqual({ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' });
  });
  it('otro evento en curso y sin unidad acá → que elija el usuario', () => {
    const c = conflict({ hereCandidates: [], busyWith: [{ ...conflict().busyWith[0], otherEventInProgress: true }] });
    expect(defaultResolution(c)).toBeNull();
  });
  it('sin candidatos → null', () => {
    expect(defaultResolution(conflict({ hereCandidates: [], otherCandidates: [] }))).toBeNull();
  });
});

describe('validateResolutions', () => {
  const two = [conflict(), conflict({ equipmentId: 'tp01', code: 'TP-01', hereCandidates: [{ _id: 'c07', name: 'x', code: 'CNSL-07', sameDay: false, isEquivalent: false }] })];

  it('acepta resoluciones válidas', () => {
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' }])).toEqual([]);
  });
  it('rechaza toId repetido', () => {
    const errs = validateResolutions(two, [
      { equipmentId: 'c03', action: 'replaceHere', toId: 'c07' },
      { equipmentId: 'tp01', action: 'replaceHere', toId: 'c07' }
    ]);
    expect(errs).toContainEqual({ equipmentId: 'tp01', code: 'duplicate_to' });
  });
  it('rechaza toId que no está entre los candidatos', () => {
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'replaceHere', toId: 'c10' }])).toEqual([{ equipmentId: 'c03', code: 'toId_busy' }]);
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'c07' }])).toEqual([{ equipmentId: 'c03', code: 'toId_busy' }]);
  });
  it('rechaza replaceInOther si hay más de un evento o es stale', () => {
    const b = conflict().busyWith[0];
    const doble = conflict({ busyWith: [b, { ...b, eventId: 'boda' }] });
    expect(validateResolutions([doble], [{ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
    const stale = conflict({ busyWith: [{ ...b, stale: true }] });
    expect(validateResolutions([stale], [{ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'otro', toId: 'q16' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
  });
  it('rechaza releaseOrphan sobre una reserva real', () => {
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'releaseOrphan', orphanEventId: 'cumple' }])).toEqual([{ equipmentId: 'c03', code: 'not_stale' }]);
  });
  it('pide resolución para cada choque', () => {
    expect(validateResolutions(two, [{ equipmentId: 'c03', action: 'remove' }])).toEqual([{ equipmentId: 'tp01', code: 'missing' }]);
  });
  it('rechaza resoluciones de equipos que no chocan', () => {
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'remove' }, { equipmentId: 'zz', action: 'remove' }])).toEqual([{ equipmentId: 'zz', code: 'not_conflicting' }]);
  });
});

describe('applyLocalResolutions', () => {
  const row = (id: string, name: string, code: string, extra: any = {}) => ({ _id: id, name, code, rentalPrice: 500, mainCategoryId: 'm', mainCategoryName: 'Sonido', ...extra });
  const units = new Map<string, any>([['c07', { ...CNSL07, rentalPrice: 1500, investmentPrice: 9 }]]);

  it('replaceHere cambia el renglón por la unidad nueva con su precio real, en la misma posición', () => {
    const eq = [row('a', 'A', 'A-1'), row('c03', 'Zed 12FX', 'CNSL-03', { note: 'ojo', rentalPrice: 1 }), row('b', 'B', 'B-1')];
    const out = applyLocalResolutions(eq, [], [{ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' }], units);
    expect(out.equipment.map((e) => e._id)).toEqual(['a', 'c07', 'b']);
    expect(out.equipment[1]).toMatchObject({ code: 'CNSL-07', rentalPrice: 1500, investmentPrice: 9, mainCategoryName: 'Sonido', note: 'ojo' });
    expect(out.equipment[1].scheduledUses).toBeUndefined();
  });
  it('outsource quita el renglón y suma 1 al tercerizado del mismo modelo', () => {
    const eq = [row('c03', 'Zed 12FX', 'CNSL-03', { categoryId: 'consolas' })];
    const a = applyLocalResolutions(eq, [{ name: 'Zed 12FX', quantity: 2 }], [{ equipmentId: 'c03', action: 'outsource' }], units);
    expect(a.equipment).toEqual([]);
    expect(a.extraEquipment).toEqual([{ name: 'Zed 12FX', quantity: 3 }]);
    const b = applyLocalResolutions(eq, [], [{ equipmentId: 'c03', action: 'outsource' }], units);
    expect(b.extraEquipment).toEqual([{ name: 'Zed 12FX', categoryId: 'consolas', mainCategoryName: 'Sonido', quantity: 1 }]);
  });
  it('remove quita el renglón; replaceInOther y releaseOrphan no tocan este evento', () => {
    const eq = [row('c03', 'Zed 12FX', 'CNSL-03'), row('tp01', 'Tripode', 'TP-01'), row('x', 'X', 'X')];
    const out = applyLocalResolutions(eq, [], [
      { equipmentId: 'c03', action: 'remove' },
      { equipmentId: 'tp01', action: 'replaceInOther', otherEventId: 'cumple', toId: 'tp02' },
      { equipmentId: 'x', action: 'releaseOrphan', orphanEventId: 'viejo' }
    ], units);
    expect(out.equipment.map((e) => e._id)).toEqual(['tp01', 'x']);
  });
  it('cuerpo parcial: con el equipo guardado completo solo cambian los renglones resueltos', () => {
    const eq = Array.from({ length: 59 }, (_, i) => row(`e${i}`, 'N', `N-${i}`));
    eq[10] = row('c03', 'Zed 12FX', 'CNSL-03');
    const out = applyLocalResolutions(eq, [], [{ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' }], units);
    expect(out.equipment).toHaveLength(59);
    expect(out.equipment[10]._id).toBe('c07');
    expect(out.equipment.filter((_, i) => i !== 10)).toEqual(eq.filter((_, i) => i !== 10));
  });
});

describe('buildChangeNotice / stripServerOnlyFields', () => {
  it('arma el aviso sin precios', () => {
    const n = buildChangeNotice({ byName: 'Juan', fromEventId: 'feria', fromEventName: 'Feria de Ciencias', now: NOW, changes: [{ fromName: 'Zed 12FX', fromCode: 'CNSL-03', toName: 'Zed 12FX', toCode: 'CNSL-07' }] });
    expect(n.id).toBeTruthy();
    expect(n.at).toBe(NOW.toISOString());
    expect(n).toMatchObject({ byName: 'Juan', fromEventId: 'feria', fromEventName: 'Feria de Ciencias' });
    expect(JSON.stringify(n)).not.toMatch(/price/i);
  });
  it('ignora los avisos que manda el cliente', () => {
    expect(stripServerOnlyFields({ _id: 'x', endDate: 'y', equipmentChangeNotices: [] })).toEqual({ _id: 'x', endDate: 'y' });
  });
});

describe('revisión final', () => {
  const sameModel = (id: string, code: string) =>
    conflict({ equipmentId: id, code, hereCandidates: [
      { _id: 'c07', name: 'Zed 12FX', code: 'CNSL-07', sameDay: false, isEquivalent: false },
      { _id: 'c08', name: 'Zed 12FX', code: 'CNSL-08', sameDay: false, isEquivalent: false }
    ] });

  it('defaultResolutions no pre-elige la misma unidad para dos choques', () => {
    const out = defaultResolutions([sameModel('c03', 'CNSL-03'), sameModel('c04', 'CNSL-04')]);
    expect(out.get('c03')).toEqual({ equipmentId: 'c03', action: 'replaceHere', toId: 'c07' });
    expect(out.get('c04')).toEqual({ equipmentId: 'c04', action: 'replaceHere', toId: 'c08' });
  });

  it('defaultResolutions: si no queda unidad acá, cae al otro evento o a null', () => {
    const one = (id: string) => conflict({ equipmentId: id, hereCandidates: [{ _id: 'c07', name: 'Zed 12FX', code: 'CNSL-07', sameDay: false, isEquivalent: false }], otherCandidates: [] });
    const out = defaultResolutions([one('c03'), one('c04')]);
    expect(out.get('c03')).toMatchObject({ toId: 'c07' });
    expect(out.get('c04')).toBeNull();
  });

  it('hasDuplicateTargets detecta la misma unidad elegida dos veces', () => {
    expect(hasDuplicateTargets([{ equipmentId: 'a', action: 'replaceHere', toId: 'x' }, { equipmentId: 'b', action: 'replaceInOther', otherEventId: 'o', toId: 'x' }])).toBe(true);
    expect(hasDuplicateTargets([{ equipmentId: 'a', action: 'replaceHere', toId: 'x' }, { equipmentId: 'b', action: 'remove' }])).toBe(false);
  });

  it('resolutionErrorMessage distingue la unidad repetida de un cambio de datos', () => {
    expect(resolutionErrorMessage([{ equipmentId: 'a', code: 'duplicate_to' }])).toBe('Elegiste la misma unidad para dos equipos. Elegí otra para uno de ellos.');
    expect(resolutionErrorMessage([{ equipmentId: 'a', code: 'toId_busy' }])).toBe('Los equipos cambiaron mientras elegías. Revisá de nuevo.');
  });

  it('pruneResolutions descarta lo elegido para equipos que ya no chocan', () => {
    const r = [{ equipmentId: 'c03', action: 'remove' as const }, { equipmentId: 'zz', action: 'remove' as const }];
    expect(pruneResolutions([conflict()], r)).toEqual([{ equipmentId: 'c03', action: 'remove' }]);
    expect(pruneResolutions([], r)).toEqual([]);
  });

  it('reservationUpdateHistory arma una entrada uso_evento por equipo con el rango nuevo', () => {
    const entries = reservationUpdateHistory(
      [{ _id: 'a', name: 'A', code: 'A-1' }],
      { eventId: 'feria', type: 'Feria de Ciencias', lugar: 'Hotel Luz y Fuerza', fullName: 'Lucas', start: START, end: END, userId: 'u1', reason: 'cambio de fechas' }
    );
    expect(entries).toEqual([expect.objectContaining({
      equipmentId: 'a', equipmentName: 'A', equipmentCode: 'A-1', action: 'uso_evento', userId: 'u1',
      eventId: 'feria', eventName: 'Feria de Ciencias', eventDate: START, eventEndDate: END, eventLocation: 'Hotel Luz y Fuerza', eventClientName: 'Lucas'
    })]);
    expect(entries[0].details).toMatch(/^Reserva actualizada \(cambio de fechas\): /);
  });
});

describe('tercerizar / quitar en el otro evento', () => {
  it('validateResolutions acepta tercerizar o quitar en el otro evento si choca solo con ese', () => {
    expect(validateResolutions([conflict({ otherCandidates: [] })], [{ equipmentId: 'c03', action: 'outsourceInOther', otherEventId: 'cumple' }])).toEqual([]);
    expect(validateResolutions([conflict({ otherCandidates: [] })], [{ equipmentId: 'c03', action: 'removeInOther', otherEventId: 'cumple' }])).toEqual([]);
  });

  it('validateResolutions rechaza tercerizar/quitar en otro evento si es otro id, sobrante o choca con dos', () => {
    const b = conflict().busyWith[0];
    expect(validateResolutions([conflict()], [{ equipmentId: 'c03', action: 'outsourceInOther', otherEventId: 'otro' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
    expect(validateResolutions([conflict({ busyWith: [{ ...b, stale: true }] })], [{ equipmentId: 'c03', action: 'removeInOther', otherEventId: 'cumple' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
    expect(validateResolutions([conflict({ busyWith: [b, { ...b, eventId: 'boda' }] })], [{ equipmentId: 'c03', action: 'removeInOther', otherEventId: 'cumple' }])).toEqual([{ equipmentId: 'c03', code: 'other_not_allowed' }]);
  });

  it('applyLocalResolutions: tercerizar/quitar en el otro evento no toca el evento actual', () => {
    const eq = [{ _id: 'c03', name: 'Zed 12FX', code: 'CNSL-03' }, { _id: 'tp01', name: 'Tripode', code: 'TP-01' }];
    const out = applyLocalResolutions(eq, [], [
      { equipmentId: 'c03', action: 'outsourceInOther', otherEventId: 'cumple' },
      { equipmentId: 'tp01', action: 'removeInOther', otherEventId: 'cumple' }
    ], new Map());
    expect(out.equipment).toEqual(eq);
    expect(out.extraEquipment).toEqual([]);
  });

  it('otherEventOps agrupa por evento los cambios en otros eventos', () => {
    const ops = otherEventOps([
      { equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'c07' },
      { equipmentId: 'tp01', action: 'outsourceInOther', otherEventId: 'cumple' },
      { equipmentId: 'pa01', action: 'removeInOther', otherEventId: 'boda' },
      { equipmentId: 'x', action: 'remove' }
    ]);
    expect(ops.get('cumple')).toEqual([
      { fromId: 'c03', kind: 'replace', toId: 'c07' },
      { fromId: 'tp01', kind: 'outsource' }
    ]);
    expect(ops.get('boda')).toEqual([{ fromId: 'pa01', kind: 'remove' }]);
    expect(ops.size).toBe(2);
  });

  it('changeText describe cada cambio del aviso', () => {
    expect(changeText({ fromName: 'Zed', fromCode: 'CNSL-03', toName: 'Zed', toCode: 'CNSL-07' })).toBe('CNSL-03 → CNSL-07');
    expect(changeText({ fromName: 'Tripode', fromCode: 'TP-01', toName: '', toCode: '', kind: 'outsource' })).toBe('TP-01 pasa a tercerizado');
    expect(changeText({ fromName: 'Tripode', fromCode: 'TP-01', toName: '', toCode: '', kind: 'remove' })).toBe('TP-01 se quitó del evento');
  });

  it('buildChangeNotice conserva el tipo de cambio', () => {
    const n = buildChangeNotice({ byName: 'Juan', fromEventId: 'feria', fromEventName: 'Feria', now: NOW, changes: [{ fromName: 'Tripode', fromCode: 'TP-01', toName: '', toCode: '', kind: 'outsource' }] });
    expect(n.changes[0].kind).toBe('outsource');
  });
});

describe('appliedSummary', () => {
  it('resume por evento con el texto de cada cambio', () => {
    expect(appliedSummary([
      { otherEventId: 'cumple', otherEventName: 'Cumpleaños de 50', fromName: 'Zed', fromCode: 'CNSL-03', toName: 'Zed', toCode: 'CNSL-07', kind: 'replace' },
      { otherEventId: 'cumple', otherEventName: 'Cumpleaños de 50', fromName: 'Tripode', fromCode: 'TP-01', toName: '', toCode: '', kind: 'outsource' },
      { otherEventId: 'boda', otherEventName: '', fromName: 'PA', fromCode: 'PA-01', toName: '', toCode: '', kind: 'remove' }
    ])).toBe('En Cumpleaños de 50: CNSL-03 → CNSL-07, TP-01 pasa a tercerizado. En el otro evento: PA-01 se quitó del evento');
  });
});

describe('revisión 2', () => {
  it('validateResolutions rechaza dos resoluciones para el mismo equipo', () => {
    const errs = validateResolutions([conflict()], [
      { equipmentId: 'c03', action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' },
      { equipmentId: 'c03', action: 'removeInOther', otherEventId: 'cumple' }
    ]);
    expect(errs).toContainEqual({ equipmentId: 'c03', code: 'duplicate_resolution' });
  });

  it('isChoiceValid invalida una opción del otro evento si ahora choca con OTRO evento', () => {
    const c = conflict();
    expect(isChoiceValid(c, { action: 'removeInOther', otherEventId: 'cumple' })).toBe(true);
    expect(isChoiceValid(c, { action: 'removeInOther', otherEventId: 'boda' })).toBe(false);
    expect(isChoiceValid(c, { action: 'replaceInOther', otherEventId: 'boda', toId: 'q16' })).toBe(false);
    expect(isChoiceValid(c, { action: 'replaceInOther', otherEventId: 'cumple', toId: 'q16' })).toBe(true);
    expect(isChoiceValid(c, { action: 'replaceHere', toId: 'c07' })).toBe(true);
    expect(isChoiceValid(c, { action: 'replaceHere', toId: 'zz' })).toBe(false);
    expect(isChoiceValid(c, { action: 'remove' })).toBe(true);
  });

  it('unresolvedAfter: lo que choca con el evento que se resuelve no cuenta; otro choque nuevo sí', () => {
    const b = conflict().busyWith[0];
    const resolved = conflict();
    const nuevo = conflict({ equipmentId: 'tp01', code: 'TP-01', busyWith: [{ ...b, eventId: 'boda' }] });
    const res = [{ equipmentId: 'c03', action: 'removeInOther' as const, otherEventId: 'cumple' }];
    expect(unresolvedAfter([resolved], res)).toEqual([]);
    expect(unresolvedAfter([resolved, nuevo], res).map((c) => c.equipmentId)).toEqual(['tp01']);
    // la resolución apunta a otro evento distinto del que choca → sigue sin resolver
    expect(unresolvedAfter([resolved], [{ equipmentId: 'c03', action: 'removeInOther', otherEventId: 'boda' }])).toHaveLength(1);
    // reserva sobrante liberada → resuelto
    const stale = conflict({ busyWith: [{ ...b, stale: true }] });
    expect(unresolvedAfter([stale], [{ equipmentId: 'c03', action: 'releaseOrphan', orphanEventId: 'cumple' }])).toEqual([]);
  });
});

describe('por qué no hay unidades', () => {
  it('hereSummary: dónde están las otras unidades del modelo cuando no hay libre acá', () => {
    const [c] = report({ eventEquipmentIds: ['c03', 'c07'], pool: [CNSL03, CNSL07, CNSL10, ROTA] });
    expect(c.hereCandidates).toEqual([]);
    expect(c.hereSummary).toEqual({ total: 3, inThisEvent: 1, inOtherEvent: 0, outOfService: 1, busy: [{ eventId: 'boda', eventName: 'Boda', location: 'Casas Viejas', startDate: BODA.startDate, count: 1 }] });
  });

  it('sin summary cuando sí hay unidades', () => {
    const [c] = report();
    expect(c.hereSummary).toBeUndefined();
  });

  it('otherSummary: cuenta las que ya están en el otro evento y en el actual', () => {
    const [c] = report({
      eventEquipmentIds: ['c03', 'c07'],
      pool: [CNSL03, CNSL07, CNSL10],
      otherEvents: new Map([['cumple', cumpleInfo]])
    });
    expect(c.otherCandidates).toEqual([]);
    expect(c.otherSummary).toEqual({ total: 2, inThisEvent: 1, inOtherEvent: 0, outOfService: 0, busy: [{ eventId: 'boda', eventName: 'Boda', location: 'Casas Viejas', startDate: BODA.startDate, count: 1 }] });
  });

  it('noUnitsText arma la explicación', () => {
    const acto = { eventId: 'acto', eventName: 'Acto de Cierre', location: 'Anfiteatro Municipal La Falda', startDate: '2026-11-25T13:00:00.000Z' };
    expect(noUnitsText({ total: 15, inThisEvent: 9, inOtherEvent: 0, outOfService: 0, busy: [{ ...acto, count: 6 }] }))
      .toBe('9 ya están en el evento actual y 6 ocupadas en Acto de Cierre (Anfiteatro Municipal La Falda)');
    expect(noUnitsText({ total: 4, inThisEvent: 0, inOtherEvent: 1, outOfService: 1, busy: [
      { eventId: 'b', eventName: 'Boda', location: '', startDate: BODA.startDate, count: 1 },
      { eventId: 'f', eventName: 'Fiesta', location: 'Villa Golf', startDate: BODA.startDate, count: 1 }
    ] })).toBe('1 ya está en ese evento, 1 ocupada en Boda, 1 ocupada en Fiesta (Villa Golf) y 1 fuera de servicio');
    expect(noUnitsText({ total: 0, inThisEvent: 0, inOtherEvent: 0, outOfService: 0, busy: [] })).toBe('es la única unidad de este equipo');
  });
});

describe('por qué no hay unidades (nombres)', () => {
  it('recorta espacios del nombre del evento ocupante', () => {
    const conEspacio = { ...CNSL10, scheduledUses: [{ ...BODA, eventName: 'Acto de Cierre ' }] };
    const [c] = report({ eventEquipmentIds: ['c03', 'c07'], pool: [CNSL03, CNSL07, conEspacio] });
    expect(c.hereSummary?.busy).toEqual([{ eventId: 'boda', eventName: 'Acto de Cierre', location: 'Casas Viejas', startDate: BODA.startDate, count: 1 }]);
  });
});

describe('qué opciones quedan', () => {
  const b = conflict().busyWith[0];
  it('reserva sobrante: ofrece liberarla además de tercerizar o quitar', () => {
    expect(remainingOptionsText(conflict({ busyWith: [{ ...b, stale: true }] }))).toBe(
      'Por eso conviene liberar la reserva sobrante; si no, tercerizar o quitar.'
    );
  });
  it('con otro evento: tercerizar o quitar en cualquiera de los dos', () => {
    expect(remainingOptionsText(conflict())).toBe('Por eso queda tercerizar o quitar, en el evento actual o en "Cumpleaños de 50".');
  });
  it('choca con dos eventos: solo en el evento actual', () => {
    expect(remainingOptionsText(conflict({ busyWith: [b, { ...b, eventId: 'boda' }] }))).toBe('Por eso queda tercerizar o quitar del evento actual.');
  });
});

describe('ocupadas por evento (no por nombre)', () => {
  it('dos eventos con el mismo nombre no se suman', () => {
    const bodaA = { ...BODA, eventId: 'bodaA', location: 'Villa Golf', startDate: '2026-11-24T21:00:00.000Z', endDate: '2026-11-25T05:00:00.000Z' };
    const bodaB = { ...BODA, eventId: 'bodaB', location: 'Villa Golf' };
    const u1 = unit('u1', 'Zed 12FX', 'CNSL-11', [bodaA]);
    const u2 = unit('u2', 'Zed 12FX', 'CNSL-12', [bodaB]);
    const [c] = report({ eventEquipmentIds: ['c03'], pool: [CNSL03, u1, u2] });
    expect(c.hereSummary?.busy.map((b) => [b.eventId, b.count])).toEqual([['bodaA', 1], ['bodaB', 1]]);
  });
  it('mismo nombre y lugar: agrega la fecha para distinguirlos', () => {
    const text = noUnitsText({ total: 2, inThisEvent: 0, inOtherEvent: 0, outOfService: 0, busy: [
      { eventId: 'a', eventName: 'Boda', location: 'Villa Golf', startDate: '2026-11-24T21:00:00.000Z', count: 1 },
      { eventId: 'b', eventName: 'Boda', location: 'Villa Golf', startDate: '2026-11-26T21:00:00.000Z', count: 1 }
    ] });
    expect(text).toBe('1 ocupada en Boda (Villa Golf, mar 24/11 18:00) y 1 ocupada en Boda (Villa Golf, jue 26/11 18:00)');
  });
});

describe('appliedSummary por id de evento', () => {
  it('dos eventos con el mismo nombre van por separado', () => {
    expect(appliedSummary([
      { otherEventId: 'a', otherEventName: 'Boda', fromName: 'X', fromCode: 'TP-01', toName: '', toCode: '', kind: 'remove' },
      { otherEventId: 'b', otherEventName: 'Boda', fromName: 'X', fromCode: 'TP-02', toName: '', toCode: '', kind: 'remove' }
    ])).toBe('En Boda: TP-01 se quitó del evento. En Boda: TP-02 se quitó del evento');
  });
});
