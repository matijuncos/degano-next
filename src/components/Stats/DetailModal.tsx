// Ventana de detalle de Estadísticas (diseño B): la lista completa de lo que se
// tocó, con filtros, orden por columna y lo que entra / sale / queda. Filtra en
// el navegador sobre /api/stats/detail (0 requests). Desde un grupo (tipo,
// cliente, lugar, persona, equipo, tercerizado) se baja a sus eventos; desde un
// evento se abre el evento (con "Abriendo…" y, al volver, la ventana reabierta).
'use client';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DetailEvent, DetailPayload } from '@/utils/stats/buildDetail';
import {
  type DetailFilter,
  type DetailView,
  dowOf,
  eventQueda,
  filterEvents,
  groupRows,
  leadRows,
  lugarKey,
  modelRows,
  sortRows,
  staffRows,
  terRows,
  totalsOf
} from '@/utils/stats/detailViews';
import { DIASL, MESL, Money, cap, int, leadText } from './charts';
import styles from '@/app/estadisticas/estadisticas.module.css';

export interface DetailState {
  view: DetailView;
  f: DetailFilter;
  title?: string; // grupo elegido ("Boda", "Juan Gómez"…)
  sort?: { col: string; dir: 'asc' | 'desc' };
  lead?: boolean; // muestra la columna de anticipación
  repeat?: boolean; // clientes: solo los que volvieron
  mark?: string; // fila a marcar (la que se tocó o la que se abrió antes de volver)
  markName?: string; // staff: marcar por el nombre (el ranking principal cuenta por nombre)
  back?: DetailState;
}

export const VIEW_TITLES: Record<DetailView, string> = {
  eventos: 'Eventos',
  tipos: 'Tipos de evento',
  clientes: 'Clientes',
  lugares: 'Lugares',
  staff: 'Staff',
  equipos: 'Equipos',
  ter: 'Tercerizados',
  revisar: 'Conviene revisar',
  anticipacion: 'Anticipación'
};

const DEFAULT_SORT: Record<DetailView, { col: string; dir: 'asc' | 'desc' }> = {
  eventos: { col: 'd', dir: 'desc' },
  tipos: { col: 'inc', dir: 'desc' },
  clientes: { col: 'inc', dir: 'desc' },
  lugares: { col: 'n', dir: 'desc' },
  staff: { col: 'n', dir: 'desc' },
  equipos: { col: 'inc', dir: 'desc' },
  ter: { col: 'q', dir: 'desc' },
  revisar: { col: 'k', dir: 'asc' },
  anticipacion: { col: 'med', dir: 'desc' }
};

const INFO_KEY = 'degano-stats-detalle-info';

// Con una ventana abierta la página de atrás no se mueve (ni con la rueda ni en celular).
// La que scrollea es <html>: se bloquean html y body y se compensa el ancho de la barra.
// Contador compartido: con varias ventanas abiertas, se libera al cerrar la última.
let locks = 0;
let saved = { html: '', body: '', pad: '' };
export function lockPageScroll(): () => void {
  const html = document.documentElement;
  const body = document.body;
  if (locks++ === 0) {
    saved = { html: html.style.overflow, body: body.style.overflow, pad: body.style.paddingRight };
    const bar = window.innerWidth - html.clientWidth;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (bar > 0) body.style.paddingRight = `${bar}px`;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--locks > 0) return;
    html.style.overflow = saved.html;
    body.style.overflow = saved.body;
    body.style.paddingRight = saved.pad;
  };
}
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const dmy = (d: string) => d.split('-').reverse().join('/');
const dash = <span style={{ color: 'var(--muted)' }}>—</span>;
const ym = (k: string) => {
  const [y, m] = k.split('-');
  return `${MESL[+m - 1]} ${y}`;
};

type Col<T> = {
  key: string;
  label: string;
  full?: string; // qué es la columna, completo (ayuda al pasar el mouse)
  num?: boolean;
  render: (r: T) => React.ReactNode;
  head?: boolean; // primera celda (encabezado de fila)
};

export default function DetailModal({
  payload,
  error,
  onRetry,
  state,
  onState,
  onClose,
  onOpenEvent
}: {
  payload?: DetailPayload;
  error?: Error;
  onRetry: () => void;
  state: DetailState;
  onState: (s: DetailState) => void;
  onClose: () => void;
  onOpenEvent: (id: string) => void;
}) {
  const [opening, setOpening] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const { view, f } = state;
  const sort = state.sort ?? DEFAULT_SORT[view];
  const set = (patch: Partial<DetailState>) => onState({ ...state, ...patch, mark: patch.mark });
  const setF = (patch: Partial<DetailFilter>) => onState({ ...state, f: { ...f, ...patch }, mark: undefined });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const unlock = lockPageScroll();
    return () => {
      document.removeEventListener('keydown', onKey);
      unlock();
    };
  }, [onClose]);

  // La fila marcada (la que se abrió antes de volver atrás) queda a la vista
  // Una sola vez por fila marcada: si después llega el detalle actualizado, no se
  // vuelve a mover la lista que el usuario ya scrolleó
  const scrolledMark = useRef<string | null>(null);
  useEffect(() => {
    if (!payload || !state.mark || scrolledMark.current === `${view}|${state.mark}`) return;
    scrolledMark.current = `${view}|${state.mark}`;
    requestAnimationFrame(() =>
      modalRef.current?.querySelector(`[data-row="${CSS.escape(state.mark!)}"]`)?.scrollIntoView({ block: 'center' })
    );
  }, [payload, state.mark, view]);

  const trap = (e: React.KeyboardEvent) => {
    const box = modalRef.current;
    if (e.key !== 'Tab' || !box) return;
    const items = box.querySelectorAll<HTMLElement>('input, select, button:not(:disabled), [tabindex="0"]');
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Eventos del filtro (sin la búsqueda, que en las vistas agrupadas busca en el grupo)
  const evs = useMemo(() => (payload ? filterEvents(payload, view === 'eventos' ? f : { ...f, q: undefined }) : []), [payload, f, view]);
  const base = useMemo(() => (payload ? filterEvents(payload, { p: f.p, k: f.k }) : []), [payload, f.p, f.k]);

  const drill = (patch: Partial<DetailFilter>, title: string, mark: string, extra: Partial<DetailState> = {}) =>
    onState({
      view: 'eventos',
      f: { p: f.p, k: f.k, ...patch },
      title,
      ...extra,
      back: { ...state, mark },
      mark: undefined
    });
  const openEvent = (id: string) => {
    if (opening) return;
    setOpening(id);
    onOpenEvent(id);
  };

  const title = state.title ? `${VIEW_TITLES[view]} · ${state.title}` : VIEW_TITLES[view];
  const periodLabel = {
    todo: 'Todo',
    anio: String(payload?.year ?? new Date().getFullYear()),
    proximos: 'Próximos'
  };

  return (
    <div className='modal-bg' onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${styles.detModal}`} role='dialog' aria-modal='true' aria-labelledby='dt' ref={modalRef} onKeyDown={trap}>
        <header>
          <div style={{ minWidth: 0 }}>
            {state.back ? (
              <button type='button' className={styles.detBack} onClick={() => onState(state.back!)}>
                ‹ Volver a {state.back.title ? `${VIEW_TITLES[state.back.view]} · ${state.back.title}` : VIEW_TITLES[state.back.view]}
              </button>
            ) : null}
            <h3 id='dt'>{title}</h3>
          </div>
          <button type='button' className='x' aria-label='Cerrar' onClick={onClose} autoFocus>
            ×
          </button>
        </header>

        <div className={styles.detFilters}>
          <div className='chipsf' role='group' aria-label='Período'>
            {(['todo', 'anio', 'proximos'] as const).map((p) => (
              <button key={p} type='button' aria-pressed={f.p === p} onClick={() => setF({ p })}>
                {periodLabel[p]}
              </button>
            ))}
            <span className='sep' aria-hidden='true' />
            {(
              [
                ['todos', 'Todo'],
                ['eventos', 'Eventos'],
                ['alquileres', 'Alquileres']
              ] as const
            ).map(([k, label]) => (
              <button key={k} type='button' aria-pressed={f.k === k} onClick={() => setF({ k })}>
                {label}
              </button>
            ))}
          </div>
          {view !== 'revisar' ? (
            <div className={styles.detRow}>
              <input
                type='search'
                className={styles.detInput}
                placeholder={view === 'equipos' ? 'Buscar equipo…' : view === 'ter' ? 'Buscar ítem…' : 'Buscar…'}
                aria-label='Buscar'
                value={f.q ?? ''}
                onChange={(e) => setF({ q: e.target.value || undefined })}
              />
              {payload && view === 'eventos' ? <EventFilters base={base} f={f} setF={setF} /> : null}
              {payload && view === 'equipos' ? (
                <select
                  className={styles.detInput}
                  aria-label='Categoría'
                  value={f.cat ?? ''}
                  onChange={(e) => setF({ cat: e.target.value || undefined })}
                >
                  <option value=''>Todas las categorías</option>
                  {payload.equipCats.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              ) : null}
              {view === 'clientes' ? (
                <label className={styles.detCheck}>
                  <input type='checkbox' checked={!!state.repeat} onChange={(e) => set({ repeat: e.target.checked })} />
                  Solo los que volvieron
                </label>
              ) : null}
            </div>
          ) : null}
        </div>

        {error && !payload ? (
          <div className={styles.detEmpty}>
            <p className='empty' style={{ color: 'var(--orange)' }}>
              {error.message}
            </p>
            <button type='button' className={styles.act} onClick={onRetry}>
              Reintentar
            </button>
          </div>
        ) : !payload ? (
          <div className={`${styles.loading} ${styles.detEmpty}`} role='status'>
            <span className={styles.spin} aria-hidden='true' />
            Cargando el detalle…
          </div>
        ) : (
          <>
            {['eventos', 'tipos', 'clientes', 'lugares', 'staff'].includes(view) ? <Summary evs={evs} payload={payload} /> : null}
            {view === 'equipos' ? (
              <p className='note'>
                Los equipos no tienen costo cargado (compra, arreglos): se muestra lo que entra, estimado a precio de lista de alquiler, en
                eventos ya realizados.
                {f.p === 'proximos' ? ' En "Próximos" se cuenta todo lo realizado.' : ''}
              </p>
            ) : null}
            {view === 'anticipacion' ? (
              <p className='note'>
                Días entre que el evento se cargó en la app y su fecha (no el día en que el cliente reservó, que no se guarda). La mediana
                es el número de &quot;Lo que hay que saber&quot;: la mitad de los eventos se cargó con más anticipación y la otra mitad con
                menos.
              </p>
            ) : null}
            {view === 'ter' ? (
              <p className='note'>Lo tercerizado no tiene costo cargado en la app: se muestran unidades y eventos.</p>
            ) : null}
            {view === 'staff' ? (
              <p className='note'>
                Agrupado por persona del STAFF: puede diferir en 1 o 2 del ranking principal, que cuenta por el nombre escrito.
              </p>
            ) : null}
            <ViewTable
              payload={payload}
              state={state}
              evs={evs}
              sort={sort}
              onSort={(col) =>
                set({
                  sort: {
                    col,
                    dir: sort.col === col && sort.dir === 'desc' ? 'asc' : sort.col === col ? 'desc' : DEFAULT_DIR(col)
                  }
                })
              }
              opening={opening}
              openEvent={openEvent}
              drill={drill}
            />
          </>
        )}
      </div>
    </div>
  );
}

// Columnas de texto arrancan A→Z; las de números, de mayor a menor
const DEFAULT_DIR = (col: string): 'asc' | 'desc' => (['c', 't', 'k', 'label', 'cat', 'lugar'].includes(col) ? 'asc' : 'desc');

function EventFilters({ base, f, setF }: { base: DetailEvent[]; f: DetailFilter; setF: (p: Partial<DetailFilter>) => void }) {
  const types = [...new Set(base.map((e) => e.t))].sort((a, b) => a.localeCompare(b, 'es'));
  const months = [...new Set(base.map((e) => e.d.slice(0, 7)))].sort().reverse();
  return (
    <>
      <select
        className={styles.detInput}
        aria-label='Tipo de evento'
        value={f.tipo ?? ''}
        onChange={(e) => setF({ tipo: e.target.value || undefined })}
      >
        <option value=''>Todos los tipos</option>
        {types.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <select className={styles.detInput} aria-label='Mes' value={f.mes ?? ''} onChange={(e) => setF({ mes: e.target.value || undefined })}>
        <option value=''>Todos los meses</option>
        {months.map((m) => (
          <option key={m} value={m}>
            {ym(m)}
          </option>
        ))}
      </select>
      <select
        className={styles.detInput}
        aria-label='Día de la semana'
        value={f.dow ?? ''}
        onChange={(e) =>
          setF({
            dow: e.target.value === '' ? undefined : Number(e.target.value)
          })
        }
      >
        <option value=''>Todos los días</option>
        {DIASL.map((d, i) => (
          <option key={d} value={i}>
            {cap(d)}
          </option>
        ))}
      </select>
    </>
  );
}

// Lo que entra, lo que sale y lo que queda (opción A) + qué gastos se cuentan
function Summary({ evs, payload }: { evs: DetailEvent[]; payload: DetailPayload }) {
  const t = totalsOf(evs);
  const w = t.withCost;
  // La explicación arranca abierta; se puede plegar (queda recordado) para dar lugar a la lista
  const [info, setInfo] = useState(() => {
    try {
      return localStorage.getItem(INFO_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const toggleInfo = () =>
    setInfo((v) => {
      try {
        localStorage.setItem(INFO_KEY, v ? '0' : '1');
      } catch {}
      return !v;
    });
  return (
    <section className={styles.detSum} aria-label='Lo que entra y lo que sale'>
      <div className={styles.detNums}>
        <div>
          <small>Entra (todos)</small>
          <b>{<Money v={t.inc} />}</b>
          <span>{int(t.n)} eventos</span>
        </div>
        <div className={styles.detWith}>
          <small>Con gastos cargados · {int(w.n)} eventos</small>
          <div className={styles.detTrio}>
            <span>
              Entra <b>{<Money v={w.inc} />}</b>
            </span>
            <span>
              Sale <b style={{ color: 'var(--orange)' }}>{<Money v={w.cost} />}</b>
            </span>
            <span>
              Queda <b style={{ color: 'var(--green)' }}>{w.n ? <Money v={w.queda} /> : '—'}</b>
            </span>
          </div>
        </div>
        <button type='button' className={styles.detInfoBtn} aria-expanded={info} aria-controls='det-info' onClick={toggleInfo}>
          {info ? 'Ocultar explicación ▴' : 'Qué se cuenta ▾'}
        </button>
      </div>
      {info ? (
        <div id='det-info' className={styles.detInfo}>
          <ul className={styles.detNotes}>
            {t.noCost ? (
              <li>
                <b>{int(t.noCost)}</b> eventos sin gastos cargados (o sin presupuesto): no entran en &quot;Queda&quot;.
              </li>
            ) : null}
            {w.partial ? (
              <li>
                <b>{int(w.partial)}</b> con gastos a medias (alguna persona sin monto).
              </li>
            ) : null}
            {w.future ? (
              <li>
                Incluye <b>{int(w.future)}</b> eventos que todavía no se hicieron (gasto estimado con los roles).
              </li>
            ) : null}
          </ul>
          <p className={styles.detCover}>
            <b>Contamos:</b> pagos al staff por evento (el monto de Cobros o el de sus roles). Hay montos desde el{' '}
            {dmy(payload.ledgerStart)}: los eventos anteriores van con &quot;—&quot;.
            <br />
            <b>No contamos:</b> equipos tercerizados
            {t.terUnits ? ` (${int(t.terUnits)} unidades en estos eventos, sin costo cargado)` : ''}; fijos mensuales y extras del staff (no
            están atados a un evento); traslados, viáticos y otros gastos (no se cargan en la app).
            {t.staffNoAmount ? ` ${int(t.staffNoAmount)} personas asignadas sin monto cargado.` : ''}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function ViewTable({
  payload,
  state,
  evs,
  sort,
  onSort,
  opening,
  openEvent,
  drill
}: {
  payload: DetailPayload;
  state: DetailState;
  evs: DetailEvent[];
  sort: { col: string; dir: 'asc' | 'desc' };
  onSort: (col: string) => void;
  opening: string | null;
  openEvent: (id: string) => void;
  drill: (patch: Partial<DetailFilter>, title: string, mark: string, extra?: Partial<DetailState>) => void;
}) {
  const { view, f } = state;
  const q = f.q ? fold(f.q) : '';
  const byLabel = <T extends { label: string }>(rows: T[]) => (q ? rows.filter((r) => fold(r.label).includes(q)) : rows);

  if (view === 'revisar') {
    return (
      <div className={styles.detTwo}>
        <div>
          <h4 className={styles.detH}>Stock que nunca salió a un evento ({int(payload.parado.reduce((s, [, n]) => s + n, 0))} unidades)</h4>
          <Table
            rows={payload.parado.map(([k, n]) => ({ k, n }))}
            rowKey={(r) => r.k}
            mark={state.mark}
            cols={[
              { key: 'k', label: 'Modelo', head: true, render: (r) => r.k },
              {
                key: 'n',
                label: 'Unidades sin usar',
                num: true,
                render: (r) => int(r.n)
              }
            ]}
          />
        </div>
        <div>
          <h4 className={styles.detH}>Bajas del historial ({int(payload.bajas.length)})</h4>
          <Table
            rows={payload.bajas.map((b, i) => ({ ...b, i }))}
            rowKey={(r) => r.k + r.i}
            cols={[
              { key: 'k', label: 'Equipo', head: true, render: (r) => r.k },
              { key: 'd', label: 'Motivo y fecha', render: (r) => r.d }
            ]}
          />
        </div>
      </div>
    );
  }

  const sortable = { sort, onSort };

  if (view === 'eventos') {
    const model = f.modelo ? payload.models.find((m) => m.k === f.modelo) : undefined;
    const terItem = f.ter ? payload.terItems.find((t) => t.k.toLowerCase() === f.ter) : undefined;
    const idx = new Map(payload.events.map((e, i) => [e, i]));
    const unitsIn = (pairs: (readonly number[])[] | undefined, e: DetailEvent) => pairs?.find(([i]) => i === idx.get(e))?.[1] ?? 0;
    const rows = sortRows(
      evs.map((e) => ({
        ...e,
        queda: eventQueda(e),
        costShown: e.costState === 'sin_datos' ? null : e.cost,
        person: f.persona ? e.staff.find((s) => s.id === f.persona) : undefined,
        personCost: f.persona ? (e.staff.find((s) => s.id === f.persona)?.cost ?? null) : null,
        units: model ? unitsIn(model.ev, e) : terItem ? unitsIn(terItem.ev, e) : 0
      })),
      sort.col as any,
      sort.dir
    );
    type R = (typeof rows)[number];
    const cols: Col<R>[] = [
      {
        key: 'c',
        label: 'Cliente',
        head: true,
        render: (r) =>
          opening === r.id ? (
            <span className={styles.loading} role='status'>
              <span className={styles.spin} aria-hidden='true' />
              Abriendo…
            </span>
          ) : (
            r.c || 'Sin nombre'
          )
      },
      {
        key: 't',
        label: 'Tipo',
        render: (r) => <span className='tag'>{r.t}</span>
      },
      {
        key: 'd',
        label: 'Fecha',
        render: (r) => dmy(r.d) + (r.fut ? ' · por venir' : '')
      },
      {
        key: 'inc',
        label: 'Entra',
        full: 'Presupuestado: total + anexos',
        num: true,
        render: (r) => (r.inc > 0 ? <Money v={r.inc} /> : <span style={{ color: 'var(--muted)' }}>sin presupuesto</span>)
      },
      {
        key: 'costShown',
        label: 'Sale',
        full: 'Pagos al staff cargados (monto de Cobros o de sus roles)',
        num: true,
        render: (r) =>
          r.costShown == null ? (
            dash
          ) : (
            <>
              {<Money v={r.costShown} />}
              {r.costState === 'parcial' ? <small className={styles.detPart}> parcial</small> : null}
            </>
          )
      },
      {
        key: 'queda',
        label: 'Queda',
        full: 'Entra menos Sale, solo con eventos que tienen gastos cargados',
        num: true,
        render: (r) => (r.queda == null ? dash : <b>{<Money v={r.queda} />}</b>)
      },
      ...(state.lead
        ? [
            {
              key: 'lead',
              label: 'Anticipación',
              num: true,
              render: (r: R) => (r.lead == null ? dash : leadText(r.lead))
            }
          ]
        : []),
      ...(f.persona
        ? [
            {
              key: 'personCost',
              label: 'Cobra',
              num: true,
              render: (r: R) => (
                <>
                  {r.personCost == null ? dash : <Money v={r.personCost} />}
                  {r.person?.rol ? <small className={styles.detSub}>{r.person.rol}</small> : null}
                  {r.person?.gone ? <small className={styles.detSub}>ya no figura</small> : null}
                </>
              )
            }
          ]
        : []),
      ...(model || terItem
        ? [
            {
              key: 'units',
              label: 'Unidades',
              num: true,
              render: (r: R) => int(r.units)
            }
          ]
        : []),
      ...(!model && !terItem
        ? [
            {
              key: 'ter',
              label: 'Terc.',
              full: 'Unidades tercerizadas en el evento',
              num: true,
              render: (r: R) => (r.ter ? int(r.ter) : dash)
            }
          ]
        : [])
    ];
    return (
      <Table
        rows={rows}
        rowKey={(r) => r.id}
        cols={cols}
        mark={state.mark ?? opening ?? undefined}
        onRow={(r) => openEvent(r.id)}
        rowLabel='Abrir el evento'
        {...sortable}
        empty='No hay eventos con estos filtros.'
      />
    );
  }

  if (view === 'tipos' || view === 'clientes' || view === 'lugares') {
    const rows = sortRows(
      byLabel(groupRows(evs, view, { repeat: view === 'clientes' && state.repeat })).map((r) => ({
        ...r,
        sale: r.costN ? r.cost : null, // sin eventos con gastos: "—", no $0
        perGuest: r.perGuest == null ? null : Math.round(r.perGuest / 100) * 100
      })),
      sort.col as any,
      sort.dir
    );
    type R = (typeof rows)[number];
    const first = { tipos: 'Tipo', clientes: 'Cliente', lugares: 'Lugar' }[view];
    const quedaCell = (r: R) =>
      r.queda == null ? (
        dash
      ) : (
        <>
          <b>{<Money v={r.queda} />}</b>
          {r.costN < r.n ? <small className={styles.detSub}>de {r.costN} con gastos</small> : null}
        </>
      );
    const cols: Col<R>[] = [
      { key: 'label', label: first, head: true, render: (r) => r.label },
      { key: 'n', label: 'Eventos', num: true, render: (r) => int(r.n) },
      { key: 'inc', label: 'Entra', full: 'Presupuestado: total + anexos', num: true, render: (r) => <Money v={r.inc} /> },
      ...(view === 'tipos'
        ? [
            {
              key: 'avgInc',
              label: 'Promedio',
              full: 'Entra promedio por evento',
              num: true,
              render: (r: R) => <Money v={r.avgInc} />
            }
          ]
        : []),
      {
        key: 'sale',
        label: 'Sale',
        full: 'Pagos al staff cargados (monto de Cobros o de sus roles)',
        num: true,
        render: (r) => (r.sale == null ? dash : <Money v={r.sale} />)
      },
      { key: 'queda', label: 'Queda', full: 'Entra menos Sale, solo con eventos que tienen gastos cargados', num: true, render: quedaCell },
      ...(view === 'tipos'
        ? [
            {
              key: 'avgQueda',
              label: 'Queda prom.',
              full: 'Queda promedio por evento (solo eventos con gastos cargados)',
              num: true,
              render: (r: R) => (r.avgQueda == null ? dash : <Money v={r.avgQueda} />)
            },
            {
              key: 'guests',
              label: 'Invitados',
              num: true,
              render: (r: R) => (r.guests == null ? dash : int(r.guests))
            },
            {
              key: 'perGuest',
              label: 'Por invitado',
              full: 'Entra dividido por invitados (solo eventos con invitados cargados)',
              num: true,
              render: (r: R) => (r.perGuest == null ? dash : <Money v={r.perGuest} />)
            }
          ]
        : [])
    ];
    const patch = (r: R): Partial<DetailFilter> =>
      view === 'tipos' ? { tipo: r.key } : view === 'clientes' ? { cliente: r.key } : { lugar: r.key };
    return (
      <Table
        rows={rows}
        rowKey={(r) => r.key}
        cols={cols}
        mark={state.mark}
        onRow={(r) => drill(patch(r), r.label, r.key)}
        rowLabel='Ver sus eventos'
        {...sortable}
        empty='No hay datos con estos filtros.'
      />
    );
  }

  if (view === 'staff') {
    const rows = sortRows(byLabel(staffRows(evs)), sort.col as any, sort.dir);
    type R = (typeof rows)[number];
    const named = state.markName ? fold(state.markName) : '';
    return (
      <Table
        rows={rows}
        rowKey={(r) => r.key}
        mark={state.mark ?? (named ? rows.find((r) => fold(r.label) === named)?.key : undefined)}
        onRow={(r) => drill({ persona: r.key }, r.label, r.key)}
        rowLabel='Ver sus eventos'
        {...sortable}
        empty='No hay staff con estos filtros.'
        cols={[
          {
            key: 'label',
            label: 'Persona',
            head: true,
            render: (r: R) => r.label
          },
          { key: 'n', label: 'Eventos', num: true, render: (r: R) => int(r.n) },
          {
            key: 'cost',
            label: 'Cobra',
            num: true,
            render: (r: R) => (
              <>
                {r.cost ? <Money v={r.cost} /> : dash}
                {r.gone ? <small className={styles.detSub}>+{r.gone} donde ya no figura</small> : null}
              </>
            )
          },
          {
            key: 'noAmount',
            label: 'Sin monto',
            num: true,
            render: (r: R) => (r.noAmount ? int(r.noAmount) : dash)
          }
        ]}
      />
    );
  }

  if (view === 'anticipacion') {
    const rows = sortRows(byLabel(leadRows(evs)), sort.col as any, sort.dir);
    type R = (typeof rows)[number];
    return (
      <Table
        rows={rows}
        rowKey={(r) => r.key}
        mark={state.mark}
        onRow={(r) => drill({ tipo: r.key }, r.label, r.key, { lead: true, sort: { col: 'lead', dir: 'desc' } })}
        rowLabel='Ver sus eventos'
        {...sortable}
        empty='No hay eventos con fecha de carga para estos filtros.'
        cols={[
          { key: 'label', label: 'Tipo', head: true, render: (r: R) => r.label },
          { key: 'n', label: 'Eventos con dato', num: true, render: (r: R) => int(r.n) },
          { key: 'med', label: 'Mediana', num: true, render: (r: R) => <b>{leadText(r.med)}</b> },
          { key: 'min', label: 'La más corta', num: true, render: (r: R) => leadText(r.min) },
          { key: 'max', label: 'La más larga', num: true, render: (r: R) => leadText(r.max) }
        ]}
      />
    );
  }

  if (view === 'equipos') {
    const rows = sortRows(modelRows(payload, f), sort.col as any, sort.dir);
    type R = (typeof rows)[number];
    return (
      <Table
        rows={rows}
        rowKey={(r) => r.k}
        mark={state.mark}
        onRow={(r) => drill({ modelo: r.k }, r.k, r.k)}
        rowLabel='Ver los eventos donde estuvo'
        {...sortable}
        empty='No hay equipos con estos filtros.'
        cols={[
          { key: 'k', label: 'Modelo', head: true, render: (r: R) => r.k },
          {
            key: 'cat',
            label: 'Categoría',
            render: (r: R) => <span className='tag'>{r.cat}</span>
          },
          {
            key: 'units',
            label: 'Unidades',
            num: true,
            render: (r: R) => int(r.units)
          },
          {
            key: 'uses',
            label: 'Usos',
            num: true,
            render: (r: R) => int(r.uses)
          },
          {
            key: 'usesPer',
            label: 'Por unidad',
            full: 'Usos por unidad: veces que salió cada unidad del modelo',
            num: true,
            render: (r: R) => r.usesPer.toLocaleString('es-AR', { maximumFractionDigits: 1 })
          },
          {
            key: 'inc',
            label: 'Entra (est.)',
            full: 'Entra estimado: precio de lista de alquiler de cada unidad, por cada uso, en eventos realizados',
            num: true,
            render: (r: R) => (r.inc ? <Money v={r.inc} /> : dash)
          },
          {
            key: 'incPer',
            label: '$ por unidad',
            full: 'Entra estimado dividido por la cantidad de unidades del modelo',
            num: true,
            render: (r: R) => (r.incPer ? <Money v={r.incPer} /> : dash)
          }
        ]}
      />
    );
  }

  // Tercerizados
  const rows = sortRows(terRows(payload, f), sort.col as any, sort.dir);
  type R = (typeof rows)[number];
  return (
    <Table
      rows={rows}
      rowKey={(r) => r.k}
      mark={state.mark}
      onRow={(r) => drill({ ter: r.k.toLowerCase() }, r.k, r.k)}
      rowLabel='Ver los eventos donde se tercerizó'
      {...sortable}
      empty='No hay tercerizados con estos filtros.'
      cols={[
        { key: 'k', label: 'Ítem', head: true, render: (r: R) => r.k },
        { key: 'q', label: 'Unidades', num: true, render: (r: R) => int(r.q) },
        {
          key: 'evN',
          label: 'Eventos',
          num: true,
          render: (r: R) => int(r.evN)
        }
      ]}
    />
  );
}

function Table<T>({
  rows,
  cols,
  rowKey,
  onRow,
  rowLabel,
  mark,
  sort,
  onSort,
  empty = 'Sin datos.'
}: {
  rows: T[];
  cols: Col<T>[];
  rowKey: (r: T) => string;
  onRow?: (r: T) => void;
  rowLabel?: string;
  mark?: string;
  sort?: { col: string; dir: 'asc' | 'desc' };
  onSort?: (col: string) => void;
  empty?: string;
}) {
  if (!rows.length) return <p className='empty'>{empty}</p>;
  return (
    <div className='tbl'>
      <table className={styles.detTable}>
        <thead>
          <tr>
            {cols.map((c) => (
              <th
                key={c.key}
                scope='col'
                className={c.num ? 'num' : undefined}
                title={c.full}
                aria-sort={sort?.col === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                {onSort ? (
                  <button type='button' className={styles.detSort} onClick={() => onSort(c.key)}>
                    {c.label}
                    <span aria-hidden='true'>{sort?.col === c.key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const key = rowKey(r);
            return (
              <tr
                key={key}
                data-row={key}
                className={mark === key ? styles.lastRow : undefined}
                {...(onRow
                  ? {
                      onClick: () => onRow(r),
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRow(r);
                        }
                      },
                      tabIndex: 0,
                      role: 'link',
                      title: rowLabel,
                      style: { cursor: 'pointer' }
                    }
                  : {})}
              >
                {cols.map((c) =>
                  c.head ? (
                    <th key={c.key} scope='row' data-label={c.label}>
                      {c.render(r)}
                    </th>
                  ) : (
                    <td key={c.key} className={c.num ? 'num' : undefined} data-label={c.label}>
                      {c.render(r)}
                    </td>
                  )
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Para los puntos de entrada: claves con las que filtra cada vista
export { lugarKey, dowOf };
