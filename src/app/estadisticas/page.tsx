// src/app/estadisticas/page.tsx
// Estadísticas (SOLO ADMIN). Es la Propuesta B que eligió Juan, con datos reales:
// menú lateral (Resumen / Equipos / Plata y temporada), filtros en chips, "Lo que
// hay que saber", gráficos y rankings. Requests: 1 al entrar (/api/stats trae
// todo pre-agregado); cambiar filtros o sección = 0 requests. Mientras carga se
// ve el esqueleto con el mismo layout (nunca "sin datos" antes de la respuesta).
'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';
import { Inter, Manrope } from 'next/font/google';
import { usePermissions } from '@/hooks/usePermissions';
import useLoadingCursor from '@/hooks/useLoadingCursor';
import { preloadEventCategories } from '@/hooks/useEventCategories';
import EventCategoriesModal from '@/components/EventCategories/EventCategoriesModal';
import type { StatsPayload, StatsBlock } from '@/utils/stats/buildStats';
import { MESL, int, money } from '@/components/Stats/charts';
import { SETTLE_LABEL, settleEvent, todayAr, undoSettle } from '@/utils/eventPaymentClient';
import { paymentPaid, paymentTotal, revOf } from '@/utils/eventPayment';
import { OpenDetail, StatsYear, TypeColors, ViewEquipos, ViewPlata, ViewResumen, type OpenDetailFn } from '@/components/Stats/views';
import { PanelCtx } from '@/components/Stats/panels';
import { LayoutCtx, type LayoutContextValue } from '@/components/Stats/PanelGrid';
import type { SavedLayout } from '@/utils/stats/statsLayout';
import DetailModal, { lockPageScroll, type DetailState } from '@/components/Stats/DetailModal';
import type { DetailPayload } from '@/utils/stats/buildDetail';
import styles from './estadisticas.module.css';

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['500', '700', '800'],
  variable: '--font-manrope'
});
const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-inter'
});

type Tab = 'resumen' | 'equipos' | 'plata';
type Period = 'todo' | 'anio' | 'proximos';
type Kind = 'todos' | 'eventos' | 'alquileres';

const TITLES: Record<Tab, string> = {
  resumen: 'Resumen',
  equipos: 'Equipos',
  plata: 'Plata y temporada'
};
const STORAGE_KEY = 'degano-stats';
const PERIODS: Period[] = ['todo', 'anio', 'proximos'];
const KINDS: Kind[] = ['todos', 'eventos', 'alquileres'];
const STATS_KEY = '/api/stats';
// "Falta cobrar" abierta queda en la URL (?falta=1): al volver de un evento se reabre
const PEND_PARAM = 'falta';
const PEND_RETURN_KEY = 'degano-stats-falta';
const setPendInUrl = (open: boolean) => {
  const url = new URL(window.location.href);
  if (open) url.searchParams.set(PEND_PARAM, '1');
  else url.searchParams.delete(PEND_PARAM);
  window.history.replaceState(window.history.state, '', url.toString());
};

// Ventana de detalle abierta: su estado va en la URL (?detalle=…) para que, al
// volver de un evento, se reabra igual y con el evento abierto marcado
const DETAIL_KEY = '/api/stats/detail';
const DETAIL_PARAM = 'detalle';
// Guardar qué gráficos ve cada pantalla: 1 request; la caché se actualiza sin volver a pedir el informe.
// Si justo se estaba actualizando el informe (ej. después de saldar), se vuelve a pedir: escribir la
// caché descarta esa respuesta y quedarían los pagos viejos
const saveLayout = async (layout: SavedLayout) => {
  const res = await fetch('/api/stats/layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout })
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || 'No se pudo guardar cómo se ven las pantallas');
  await mutate(STATS_KEY, (cur?: StatsPayload) => (cur ? { ...cur, layout: body.layout } : cur), { revalidate: false });
  if (statsRefreshes) mutate(STATS_KEY);
};

// Informe y detalle cambian juntos (saldar, administrar tipos): se vuelven a pedir los dos
let statsRefreshes = 0;
const refreshStats = () => {
  statsRefreshes++;
  Promise.resolve(mutate(STATS_KEY)).finally(() => statsRefreshes--);
  mutate(DETAIL_KEY);
};
// Escribir la URL en cada tecla del buscador satura a Safari (límite de replaceState):
// se agrupa; abrir un evento la escribe al instante
let urlTimer: ReturnType<typeof setTimeout> | undefined;
const setDetailInUrlSoon = (s: DetailState | null) => {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => setDetailInUrl(s), 400);
};
const setDetailInUrl = (s: DetailState | null) => {
  clearTimeout(urlTimer);
  // Nunca escribir en la URL de otra página (si se navegó mientras tanto)
  if (window.location.pathname !== '/estadisticas') return;
  const url = new URL(window.location.href);
  if (s) url.searchParams.set(DETAIL_PARAM, JSON.stringify(s));
  else url.searchParams.delete(DETAIL_PARAM);
  window.history.replaceState(window.history.state, '', url.toString());
};
const detailFromUrl = (): DetailState | null => {
  try {
    const raw = new URLSearchParams(window.location.search).get(DETAIL_PARAM);
    const s = raw ? JSON.parse(raw) : null;
    return s && typeof s.view === 'string' && s.f && typeof s.f === 'object' ? s : null;
  } catch {
    return null;
  }
};

const fetcher = async (url: string): Promise<any> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(data?.error || (url === DETAIL_KEY ? 'No se pudo cargar el detalle' : 'No se pudieron cargar las estadísticas'));
  return data;
};

const monthYear = (k: string) => {
  const [y, m] = k.split('-');
  return `${MESL[+m - 1].slice(0, 3)} ${y}`;
};

function StatsPage() {
  const { isAdmin, isLoading } = usePermissions();
  const router = useRouter();
  const { data, error, isValidating } = useSWR<StatsPayload>(isAdmin ? STATS_KEY : null, fetcher, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false
  });
  // El detalle (todas las ventanas) se pide en paralelo, sin esperarlo: abrir una ventana no espera
  const detailSWR = useSWR<DetailPayload>(isAdmin ? DETAIL_KEY : null, fetcher, { revalidateOnFocus: false, revalidateOnReconnect: false });
  const [detail, setDetailState] = useState<DetailState | null>(null);
  // Al salir de la página, la escritura pendiente de la URL se cancela
  useEffect(() => () => clearTimeout(urlTimer), []);
  const setDetail = useCallback((s: DetailState | null) => {
    setDetailState(s);
    if (s) setDetailInUrlSoon(s);
    else setDetailInUrl(null);
  }, []);
  const [tab, setTab] = useState<Tab>('resumen');
  const [p, setP] = useState<Period>('todo');
  const [k, setK] = useState<Kind>('todos');
  // "Falta cobrar" trabaja sobre una foto de los datos tomada al abrirla: si el informe
  // se vuelve a pedir mientras está abierta, las filas saldadas no desaparecen
  const [pendSnap, setPendSnap] = useState<StatsBlock | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const layoutCtx = useMemo<LayoutContextValue>(
    () => ({ layout: data?.layout ?? null, layoutError: data?.layoutError, save: saveLayout, editing, setEditing }),
    [data?.layout, data?.layoutError, editing]
  );
  // Cambiar de pantalla sale de la edición (lo no guardado se descarta)
  useEffect(() => setEditing(false), [tab]);

  // Sección desde el hash (#resumen, #equipos, #plata) y filtros recordados
  useEffect(() => {
    const route = () => {
      const h = window.location.hash.replace('#', '') as Tab;
      setTab(TITLES[h] ? h : 'resumen');
      window.scrollTo(0, 0);
    };
    route();
    window.addEventListener('hashchange', route);
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (PERIODS.includes(s?.p) && KINDS.includes(s?.k)) {
        setP(s.p);
        setK(s.k);
      }
    } catch {}
    return () => window.removeEventListener('hashchange', route);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ p, k }));
    } catch {}
  }, [p, k]);
  // La ventana de tipos de evento abre sin esperar
  useEffect(() => {
    if (isAdmin) preloadEventCategories();
  }, [isAdmin]);

  const d: StatsBlock | undefined = data?.data[`${p}|${k}`];
  const setLoadingCursor = useLoadingCursor();
  const openEvent = useCallback(
    (id: string, changed: boolean) => {
      // Si se saldó algo, el informe se vuelve a pedir al volver
      if (changed) refreshStats();
      // Al volver atrás se reabre "Falta cobrar" donde estaba, con este evento marcado
      try {
        sessionStorage.setItem(PEND_RETURN_KEY, JSON.stringify({ id }));
      } catch {}
      setLoadingCursor(true);
      router.push(`/event/${id}`);
    },
    [router, setLoadingCursor]
  );
  const openPending = useCallback(() => {
    if (!d) return;
    setPendSnap(d);
    setPendInUrl(true);
  }, [d]);
  // Al cerrar "Falta cobrar": si se saldó algo, se vuelve a pedir el informe
  const closePending = useCallback((changed: boolean) => {
    setPendSnap(null);
    setPendInUrl(false);
    try {
      sessionStorage.removeItem(PEND_RETURN_KEY);
    } catch {}
    if (changed) refreshStats();
  }, []);
  // Volver atrás desde un evento: la URL dice que la ventana estaba abierta → se reabre
  const reopened = useRef(false);
  useEffect(() => {
    // Espera la respuesta fresca (no la de la caché de antes de salir): lo saldado se ve
    if (reopened.current || !d || isValidating) return;
    reopened.current = true;
    if (new URLSearchParams(window.location.search).get(PEND_PARAM) === '1') setPendSnap(d);
    const saved = detailFromUrl();
    if (saved) setDetailState(saved);
  }, [d, isValidating]);

  const openDetail = useCallback<OpenDetailFn>(
    (view, patch = {}, extra = {}) => {
      const { backView, backMark, ...rest } = extra;
      setDetail({
        view,
        f: { p, k, ...patch },
        ...rest,
        ...(backView ? { back: { view: backView, f: { p, k }, mark: backMark } } : {})
      });
    },
    [p, k, setDetail]
  );
  const openDetailEvent = useCallback(
    (id: string) => {
      // Al volver atrás, la ventana se reabre con este evento marcado
      if (detail) setDetailInUrl({ ...detail, mark: id });
      setLoadingCursor(true);
      router.push(`/event/${id}`);
    },
    [detail, router, setLoadingCursor]
  );
  const closeDetail = useCallback(() => setDetail(null), [setDetail]);

  if (!isLoading && !isAdmin) {
    return (
      <div className={`${styles.shell} ${manrope.variable} ${inter.variable}`}>
        <main className='content'>
          <div className='inner'>
            <p className='empty'>Estadísticas es solo para administradores.</p>
          </div>
        </main>
      </div>
    );
  }

  const year = data?.year ?? new Date().getFullYear();
  const kicker =
    {
      todo: `Todo · desde ${data ? monthYear(data.since) : '…'}`,
      anio: `Año ${year}`,
      proximos: 'Próximos eventos'
    }[p] +
    ' · ' +
    {
      todos: 'eventos y alquileres',
      eventos: 'solo eventos',
      alquileres: 'solo alquileres'
    }[k];

  return (
    <div className={`${styles.shell} ${manrope.variable} ${inter.variable}`}>
      <aside className='side'>
        <div className='logo'>
          DEGANO<small>Estadísticas</small>
        </div>
        <nav className='snav' aria-label='Vistas'>
          {(
            [
              ['resumen', 'Resumen', 'Eventos, tipos y clientes'],
              ['equipos', 'Equipos', 'Uso, rentabilidad y compras'],
              ['plata', 'Plata y temporada', 'Cobros, tickets y fechas']
            ] as [Tab, string, string][]
          ).map(([id, label, sub]) => (
            <a key={id} href={`#${id}`} aria-current={tab === id ? 'page' : undefined}>
              <span>{label}</span>
              <small>{sub}</small>
            </a>
          ))}
        </nav>
        {/* Agregados al diseño B, fuera del informe: personalizar la pantalla y administrar los tipos */}
        <div className={styles.sideTools}>
          <button
            type='button'
            className={styles.customBtn}
            onClick={() => setEditing(true)}
            disabled={!data || !!data.layoutError || editing}
            aria-pressed={editing}
            title={data?.layoutError || 'Elegir qué gráficos ves en esta pantalla y en qué orden'}
          >
            {editing ? 'Personalizando…' : 'Personalizar esta pantalla'}
          </button>
          {data?.layoutError ? <small className={styles.sideNote}>{data.layoutError}</small> : null}
        </div>
        <button
          type='button'
          onClick={() => setCatsOpen(true)}
          style={{
            marginTop: 'auto',
            background: 'none',
            border: 0,
            padding: 0,
            textAlign: 'left',
            font: 'inherit',
            fontSize: 12.5,
            color: 'var(--blue)',
            cursor: 'pointer'
          }}
        >
          Administrar tipos de evento
        </button>
        <Link className='back' href='/home' style={{ textDecoration: 'none', marginTop: 0 }} onClick={() => setLoadingCursor(true)}>
          ← Volver a la app
        </Link>
      </aside>

      <main className='content'>
        <div className='inner'>
          <div className='toprow'>
            <div>
              <div className='kicker'>{kicker}</div>
              <h1>{TITLES[tab]}</h1>
            </div>
            <div className='chipsf' role='group' aria-label='Filtros'>
              <span className='lbl'>Período</span>
              {(
                [
                  ['todo', 'Todo'],
                  ['anio', String(year)],
                  ['proximos', 'Próximos']
                ] as [Period, string][]
              ).map(([id, label]) => (
                <button key={id} type='button' aria-pressed={p === id} onClick={() => setP(id)}>
                  {label}
                </button>
              ))}
              <span className='sep' aria-hidden='true' />
              {(
                [
                  ['todos', 'Todo'],
                  ['eventos', 'Eventos'],
                  ['alquileres', 'Alquileres']
                ] as [Kind, string][]
              ).map(([id, label]) => (
                <button key={id} type='button' aria-pressed={k === id} onClick={() => setK(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {error ? (
              <section className='panel'>
                <p className='empty' style={{ color: 'var(--orange)' }}>
                  {error.message}
                </p>
              </section>
            ) : !data || !d ? (
              <Skeleton />
            ) : (
              <StatsYear.Provider value={year}>
                <OpenDetail.Provider value={openDetail}>
                  <TypeColors.Provider value={data.catColors}>
                    <LayoutCtx.Provider value={layoutCtx}>
                      <PanelCtx.Provider value={{ d, data, p, k, detail: detailSWR.data, detailError: detailSWR.error, onRetryDetail: () => detailSWR.mutate() }}>
                        {tab === 'equipos' ? (
                          <ViewEquipos d={d} data={data} p={p} k={k} />
                        ) : tab === 'plata' ? (
                          <ViewPlata d={d} onOpenPending={openPending} />
                        ) : (
                          <ViewResumen d={d} data={data} />
                        )}
                      </PanelCtx.Provider>
                    </LayoutCtx.Provider>
                  </TypeColors.Provider>
                </OpenDetail.Provider>
              </StatsYear.Provider>
            )}
          </div>
          <footer>
            {data ? `Datos desde ${monthYear(data.since)}. Montos estimados: dependen de lo cargado en cada evento.` : 'Cargando…'}
          </footer>
        </div>
      </main>

      {pendSnap ? <PendingModal d={pendSnap} onClose={closePending} onOpen={openEvent} /> : null}
      {detail ? (
        <DetailModal
          payload={detailSWR.data}
          error={detailSWR.error}
          onRetry={() => detailSWR.mutate()}
          state={detail}
          onState={setDetail}
          onClose={closeDetail}
          onOpenEvent={openDetailEvent}
        />
      ) : null}
      <EventCategoriesModal
        opened={catsOpen}
        onClose={() => {
          setCatsOpen(false);
          // Asignar o renombrar tipos cambia el informe: se vuelve a pedir
          refreshStats();
        }}
      />
    </div>
  );
}

// Esqueleto con el layout de B mientras llega la respuesta: brillo animado en
// cada bloque + indicador "Cargando…" para que se note que está trabajando
function Skeleton() {
  const box = (h: number) => <div className={styles.sk} style={{ height: h }} />;
  return (
    <>
      <div className={styles.loading} role='status' aria-live='polite'>
        <span className={styles.spin} aria-hidden='true' />
        Cargando estadísticas…
      </div>
      <section className='insights' aria-busy='true'>
        <h2 className='insh'>Lo que hay que saber</h2>
        {[0, 1, 2].map((i) => (
          <div className='ins' key={i}>
            {box(34)}
            {box(16)}
          </div>
        ))}
      </section>
      <section className='cols' aria-hidden='true'>
        <div className='panel span'>{box(250)}</div>
        <div className='panel'>{box(180)}</div>
        <div className='panel'>{box(180)}</div>
      </section>
    </>
  );
}

// Ventana "Falta cobrar" (diseño B): todos los eventos, de mayor a menor saldo.
// Cada fila abre el evento. "Saldar total" (solo admin, ya es una página de admin)
// registra un pago por lo que falta; la fila queda apagada con "Pagado" y
// "Deshacer" mientras la ventana siga abierta. Al cerrar, si hubo cambios, la
// pantalla de atrás se vuelve a pedir (1 request).
// paymentId null = ya estaba saldado en otro lado (sin Deshacer)
type Settled = { paymentId: string | null; rev: number; amount: number };
type PendRow = StatsBlock['pendList'][number];

function PendingModal({
  d,
  onClose,
  onOpen
}: {
  d: StatsBlock;
  onClose: (changed: boolean) => void;
  onOpen: (id: string, changed: boolean) => void;
}) {
  // Evento que se está abriendo: la fila lo muestra al instante (nunca un clic sin respuesta)
  const [opening, setOpening] = useState<string | null>(null);
  // Al volver de un evento: el que se abrió queda marcado y la lista donde estaba
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  const openRow = (id: string) => {
    if (opening) return;
    setOpening(id);
    onOpen(id, changed.current);
  };
  const [settled, setSettled] = useState<Record<string, Settled>>({});
  // Versión de los pagos de cada fila (sube con cada saldar/deshacer)
  const [revs, setRevs] = useState<Record<string, number>>({});
  // Filas con un pedido en curso (se puede saldar una mientras otra registra)
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<PendRow | null>(null);
  const [day, setDay] = useState(todayAr());
  const changed = useRef(false);

  const close = useCallback(() => onClose(changed.current), [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirm) setConfirm(null);
      else close();
    };
    document.addEventListener('keydown', onKey);
    // Sin scroll de fondo mientras está abierta
    const unlock = lockPageScroll();
    return () => {
      document.removeEventListener('keydown', onKey);
      unlock();
    };
  }, [close, confirm]);

  // Filas releídas del servidor después de un conflicto (versión y montos al día)
  const [fresh, setFresh] = useState<Record<string, { tot: number; pag: number }>>({});
  // La versión más nueva que se conoce: la propia (saldar/deshacer/releída) o la del informe
  const revOfRow = (r: PendRow) => Math.max(revs[r.id] ?? 0, r.rev);
  const rowOf = (r: PendRow): PendRow => (fresh[r.id] ? { ...r, ...fresh[r.id] } : r);
  // Otro cambió los pagos de este evento mientras la ventana estaba abierta: se relee
  // SOLO ese evento (no todo el informe: las filas saldadas acá conservan su Deshacer)
  const refreshRow = async (id: string, after: 'settle' | 'undo') => {
    setRowBusy(id, true);
    try {
      const res = await fetch(`/api/getEvent?id=${id}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.event) return;
      changed.current = true;
      const tot = paymentTotal(data.event.payment);
      const pag = paymentPaid(data.event.payment);
      setRevs((v) => ({ ...v, [id]: revOf(data.event) }));
      setFresh((v) => ({ ...v, [id]: { tot, pag } }));
      setErrors((e) => ({
        ...e,
        [id]:
          after === 'undo'
            ? 'Los pagos cambiaron en otro lado: volvé a tocar Deshacer.'
            : tot - pag <= 0
              ? 'Ya no tiene saldo pendiente.'
              : 'Los pagos cambiaron: se actualizó lo que falta. Volvé a intentar.'
      }));
    } catch (e) {
      console.error('[Falta cobrar] releer evento', e);
    } finally {
      setRowBusy(id, false);
    }
  };
  // Después de saldar/deshacer, la fila toma los montos que devolvió el servidor
  // (si se había releído antes, no queda con montos viejos)
  const keepServerAmounts = (id: string, payment: any) =>
    setFresh((v) =>
      v[id]
        ? {
            ...v,
            [id]: { tot: paymentTotal(payment), pag: paymentPaid(payment) }
          }
        : v
    );
  const setRowBusy = (id: string, on: boolean) =>
    setBusy((b) => {
      const n = new Set(b);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const confirmRef = useRef<HTMLDivElement>(null);
  // Al cerrar la confirmación, el foco vuelve a la fila que se tocó (no a otra)
  // (espera a que la fila termine de registrar: un botón deshabilitado no toma el foco)
  const triggerRef = useRef<{ cell: HTMLElement | null; id: string } | null>(null);
  useEffect(() => {
    const t = triggerRef.current;
    if (confirm || !t || busy.has(t.id)) return;
    triggerRef.current = null;
    requestAnimationFrame(() => t.cell?.querySelector<HTMLElement>('button:not(:disabled)')?.focus());
  }, [confirm, busy]);
  const modalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PEND_RETURN_KEY) || 'null');
      sessionStorage.removeItem(PEND_RETURN_KEY);
      if (!saved?.id) return;
      setLastOpened(saved.id);
      // La lista vuelve a mostrar el evento que se abrió
      requestAnimationFrame(() =>
        modalRef.current?.querySelector(`[data-row="${CSS.escape(String(saved.id))}"]`)?.scrollIntoView({ block: 'center' })
      );
    } catch {}
  }, []);
  // Foco atrapado (Tab no se va a la página de atrás): en la ventana y en la confirmación
  const trapIn = (ref: React.RefObject<HTMLDivElement>) => (e: React.KeyboardEvent) => {
    const box = ref.current;
    if (e.key !== 'Tab' || !box) return;
    const items = box.querySelectorAll<HTMLElement>('input, button:not(:disabled), [tabindex="0"]');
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
  // Lo que falta, fila por fila (con las releídas y sin las saldadas acá o en otro lado)
  const remainingOf = (row: PendRow) => {
    const r = rowOf(row);
    // Saldada acá: 0, salvo que al releerla falte plata (ej. subieron el presupuesto)
    if (settled[r.id]) return fresh[r.id] ? Math.max(0, r.tot - r.pag) : 0;
    return Math.max(0, r.tot - r.pag);
  };
  const pendingNow = d.pendList.reduce((s, row) => s + remainingOf(row), 0);
  const leftCount = d.pendList.filter((row) => remainingOf(row) > 0).length;

  const doSettle = async () => {
    if (!confirm) return;
    const r = rowOf(confirm);
    const amount = r.tot - r.pag;
    setConfirm(null);
    setRowBusy(r.id, true);
    setErrors((e) => ({ ...e, [r.id]: '' }));
    // Antes de esperar: si se cierra la ventana mientras tanto, igual se refresca
    changed.current = true;
    const out = await settleEvent({
      eventId: r.id,
      expected: amount,
      date: day,
      paymentRev: revOfRow(r)
    });
    setRowBusy(r.id, false);
    if (!out.ok && out.code === 'nothing_pending') {
      // Ya lo saldaron en otro lado: se muestra pagado, sin Deshacer
      setSettled((v) => ({
        ...v,
        [r.id]: { paymentId: null, rev: revOfRow(r), amount }
      }));
      return;
    }
    if (!out.ok || !out.data.paymentId) {
      setErrors((e) => ({
        ...e,
        [r.id]: out.ok ? 'No se pudo registrar el pago' : out.error
      }));
      // Cambió en otro lado: se relee ese evento para el próximo intento
      if (!out.ok && out.conflict) refreshRow(r.id, 'settle');
      return;
    }
    setRevs((v) => ({ ...v, [r.id]: out.data.paymentRev }));
    keepServerAmounts(r.id, out.data.payment);
    setSettled((v) => ({
      ...v,
      [r.id]: {
        paymentId: out.data.paymentId!,
        rev: out.data.paymentRev,
        amount
      }
    }));
  };

  const doUndo = async (r: PendRow) => {
    const s = settled[r.id];
    if (!s?.paymentId) return;
    setRowBusy(r.id, true);
    setErrors((e) => ({ ...e, [r.id]: '' }));
    changed.current = true;
    // La versión más nueva conocida (si otro cambió el evento y se releyó, la de ahora)
    const out = await undoSettle({
      eventId: r.id,
      paymentId: s.paymentId,
      paymentRev: Math.max(s.rev, revs[r.id] ?? 0)
    });
    setRowBusy(r.id, false);
    if (!out.ok) {
      setErrors((e) => ({ ...e, [r.id]: out.error }));
      if (out.conflict) refreshRow(r.id, 'undo');
      return;
    }
    setRevs((v) => ({ ...v, [r.id]: out.data.paymentRev }));
    keepServerAmounts(r.id, out.data.payment);
    setSettled((v) => {
      const { [r.id]: _gone, ...rest } = v;
      return rest;
    });
  };

  return (
    <div className='modal-bg' onClick={(e) => e.target === e.currentTarget && close()}>
      <div
        className={`modal ${styles.pendModal}`}
        role='dialog'
        aria-modal='true'
        aria-labelledby='mt'
        ref={modalRef}
        onKeyDown={trapIn(modalRef)}
      >
        <header>
          <h3 id='mt'>Falta cobrar · {money(pendingNow)}</h3>
          <button type='button' className='x' aria-label='Cerrar' onClick={close} autoFocus>
            ×
          </button>
        </header>
        <p className='note'>
          {leftCount === d.pendList.length
            ? `Los ${d.pendList.length} eventos, de mayor a menor saldo. Tocá uno para abrirlo.`
            : `Quedan ${leftCount} de ${d.pendList.length} eventos.${
                Object.values(settled).some((x) => x.paymentId) ? ' Lo saldado se puede deshacer mientras esta ventana siga abierta.' : ''
              }`}
        </p>
        <div className='tbl'>
          <table className={styles.pendTable}>
            <thead>
              <tr>
                <th scope='col'>Cliente</th>
                <th scope='col'>Tipo</th>
                <th scope='col'>Fecha</th>
                <th scope='col' className='num'>
                  Total
                </th>
                <th scope='col' className='num'>
                  Falta
                </th>
                <th scope='col' aria-label='Acciones' />
              </tr>
            </thead>
            <tbody>
              {d.pendList.map((row) => {
                const r = rowOf(row);
                // Saldado acá (con Deshacer) o, al releerlo, ya saldado en otro lado (sin Deshacer)
                const paid = settled[r.id] ?? (fresh[r.id] && r.tot - r.pag <= 0 ? { paymentId: null, rev: 0, amount: 0 } : undefined);
                return (
                  <tr
                    key={r.id}
                    className={
                      [paid ? styles.paidRow : '', lastOpened === r.id || opening === r.id ? styles.lastRow : '']
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    aria-busy={opening === r.id || undefined}
                    data-row={r.id}
                    onClick={() => openRow(r.id)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        openRow(r.id);
                      }
                    }}
                    tabIndex={0}
                    role='link'
                    style={{ cursor: 'pointer' }}
                  >
                    <th scope='row' className={styles.cCli}>
                      {r.c}
                    </th>
                    <td className={styles.cTipo}>
                      <span className='tag'>{r.t}</span>
                    </td>
                    <td className={styles.cFecha}>{r.d.split('-').reverse().join('/')}</td>
                    <td className={`num ${styles.cTotal}`}>{money(r.tot)}</td>
                    <td
                      className={`num ${styles.cFalta}`}
                      style={{
                        color: remainingOf(row) > 0 ? 'var(--orange)' : 'var(--muted)'
                      }}
                    >
                      <b>{money(remainingOf(row))}</b>
                    </td>
                    <td className={styles.actCell} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      {opening === r.id ? (
                        <span className={styles.loading} role='status'>
                          <span className={styles.spin} aria-hidden='true' />
                          Abriendo…
                        </span>
                      ) : paid ? (
                        <>
                          {remainingOf(row) === 0 ? <span className={styles.paidTag}>Pagado</span> : null}
                          {paid.paymentId ? (
                            <button type='button' className={styles.act} disabled={busy.has(r.id)} onClick={() => doUndo(r)}>
                              {busy.has(r.id) ? 'Deshaciendo…' : 'Deshacer'}
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <button
                          type='button'
                          className={styles.act}
                          disabled={busy.has(r.id)}
                          onClick={(e) => {
                            triggerRef.current = {
                              cell: e.currentTarget.closest('td'),
                              id: r.id
                            };
                            setDay(todayAr());
                            setConfirm(r);
                          }}
                        >
                          {busy.has(r.id) ? 'Registrando…' : SETTLE_LABEL}
                        </button>
                      )}
                      {errors[r.id] ? <span className={styles.rowErr}>{errors[r.id]}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {confirm ? (
        <div className={styles.confirmBg} onClick={(e) => e.target === e.currentTarget && setConfirm(null)}>
          <div
            className={styles.confirm}
            role='alertdialog'
            aria-modal='true'
            aria-labelledby='st'
            ref={confirmRef}
            onKeyDown={trapIn(confirmRef)}
          >
            <h4 id='st'>
              {SETTLE_LABEL} · {confirm.c}
            </h4>
            <p className='note' style={{ color: 'var(--ink2)' }}>
              Se registra un pago de <b>${int(Math.ceil(rowOf(confirm).tot - rowOf(confirm).pag))}</b> (lo que falta) y el evento queda
              pagado.
            </p>
            <label>
              Fecha del pago
              <input type='date' value={day} max={todayAr()} onChange={(e) => setDay(e.target.value)} />
            </label>
            <div className={styles.confirmBtns}>
              {/* Foco en Volver: un Enter accidental no registra el pago */}
              <button type='button' className={styles.act} onClick={() => setConfirm(null)} autoFocus>
                Volver
              </button>
              <button type='button' className={`${styles.act} ${styles.actMain}`} disabled={!day} onClick={doSettle}>
                Registrar pago
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default withPageAuthRequired(StatsPage);
