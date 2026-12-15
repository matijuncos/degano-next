// src/app/estadisticas/page.tsx
// Estadísticas (SOLO ADMIN). Es la Propuesta B que eligió Juan, con datos reales:
// menú lateral (Resumen / Equipos / Plata y temporada), filtros en chips, "Lo que
// hay que saber", gráficos y rankings. Requests: 1 al entrar (/api/stats trae
// todo pre-agregado); cambiar filtros o sección = 0 requests. Mientras carga se
// ve el esqueleto con el mismo layout (nunca "sin datos" antes de la respuesta).
'use client';
import { useCallback, useEffect, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';
import { Inter, Manrope } from 'next/font/google';
import { usePermissions } from '@/hooks/usePermissions';
import { preloadEventCategories } from '@/hooks/useEventCategories';
import EventCategoriesModal from '@/components/EventCategories/EventCategoriesModal';
import type { StatsPayload, StatsBlock } from '@/utils/stats/buildStats';
import { MESL, money } from '@/components/Stats/charts';
import { StatsYear, TypeColors, ViewEquipos, ViewPlata, ViewResumen } from '@/components/Stats/views';
import styles from './estadisticas.module.css';

const manrope = Manrope({ subsets: ['latin'], weight: ['500', '700', '800'], variable: '--font-manrope' });
const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter' });

type Tab = 'resumen' | 'equipos' | 'plata';
type Period = 'todo' | 'anio' | 'proximos';
type Kind = 'todos' | 'eventos' | 'alquileres';

const TITLES: Record<Tab, string> = { resumen: 'Resumen', equipos: 'Equipos', plata: 'Plata y temporada' };
const STORAGE_KEY = 'degano-stats';
const PERIODS: Period[] = ['todo', 'anio', 'proximos'];
const KINDS: Kind[] = ['todos', 'eventos', 'alquileres'];
const STATS_KEY = '/api/stats';

const fetcher = async (url: string): Promise<StatsPayload> => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'No se pudieron cargar las estadísticas');
  return data;
};

const monthYear = (k: string) => {
  const [y, m] = k.split('-');
  return `${MESL[+m - 1].slice(0, 3)} ${y}`;
};

function StatsPage() {
  const { isAdmin, isLoading } = usePermissions();
  const router = useRouter();
  const { data, error } = useSWR(isAdmin ? STATS_KEY : null, fetcher, { revalidateOnFocus: false });
  const [tab, setTab] = useState<Tab>('resumen');
  const [p, setP] = useState<Period>('todo');
  const [k, setK] = useState<Kind>('todos');
  const [pendOpen, setPendOpen] = useState(false);
  const [catsOpen, setCatsOpen] = useState(false);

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

  const openEvent = useCallback((id: string) => router.push(`/event/${id}`), [router]);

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

  const d: StatsBlock | undefined = data?.data[`${p}|${k}`];
  const year = data?.year ?? new Date().getFullYear();
  const kicker =
    { todo: `Todo · desde ${data ? monthYear(data.since) : '…'}`, anio: `Año ${year}`, proximos: 'Próximos eventos' }[p] +
    ' · ' +
    { todos: 'eventos y alquileres', eventos: 'solo eventos', alquileres: 'solo alquileres' }[k];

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
        {/* Único agregado al diseño B: administrar los tipos de evento (fuera del informe) */}
        <button
          type='button'
          onClick={() => setCatsOpen(true)}
          style={{ marginTop: 'auto', background: 'none', border: 0, padding: 0, textAlign: 'left', font: 'inherit', fontSize: 12.5, color: 'var(--blue)', cursor: 'pointer' }}
        >
          Administrar tipos de evento
        </button>
        <Link className='back' href='/home' style={{ textDecoration: 'none', marginTop: 0 }}>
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
                <TypeColors.Provider value={data.catColors}>
                  {tab === 'equipos' ? (
                    <ViewEquipos d={d} data={data} p={p} k={k} />
                  ) : tab === 'plata' ? (
                    <ViewPlata d={d} onOpenPending={() => setPendOpen(true)} />
                  ) : (
                    <ViewResumen d={d} data={data} />
                  )}
                </TypeColors.Provider>
              </StatsYear.Provider>
            )}
          </div>
          <footer>
            {data
              ? `Datos desde ${monthYear(data.since)}. Montos estimados: dependen de lo cargado en cada evento.`
              : 'Cargando…'}
          </footer>
        </div>
      </main>

      {pendOpen && d ? <PendingModal d={d} onClose={() => setPendOpen(false)} onOpen={openEvent} /> : null}
      <EventCategoriesModal
        opened={catsOpen}
        onClose={() => {
          setCatsOpen(false);
          // Asignar o renombrar tipos cambia el informe: se vuelve a pedir
          mutate(STATS_KEY);
        }}
      />
    </div>
  );
}

// Esqueleto con el layout de B mientras llega la respuesta
function Skeleton() {
  const box = (h: number) => (
    <div style={{ height: h, borderRadius: 12, background: 'var(--soft)', opacity: 0.6 }} />
  );
  return (
    <>
      <section className='insights' aria-busy='true'>
        <h2 className='insh'>Lo que hay que saber</h2>
        {[0, 1, 2].map((i) => (
          <div className='ins' key={i}>
            {box(34)}
            {box(16)}
          </div>
        ))}
      </section>
      <section className='cols'>
        <div className='panel span'>{box(250)}</div>
        <div className='panel'>{box(180)}</div>
        <div className='panel'>{box(180)}</div>
      </section>
    </>
  );
}

// Ventana "Falta cobrar" (diseño B): todos los eventos, de mayor a menor saldo.
// Cada fila abre el evento.
function PendingModal({ d, onClose, onOpen }: { d: StatsBlock; onClose: () => void; onOpen: (id: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    // Sin scroll de fondo mientras está abierta
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div className='modal-bg' onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className='modal' role='dialog' aria-modal='true' aria-labelledby='mt'>
        <header>
          <h3 id='mt'>Falta cobrar · {money(d.pend)}</h3>
          <button type='button' className='x' aria-label='Cerrar' onClick={onClose} autoFocus>
            ×
          </button>
        </header>
        <p className='note'>Los {d.pendList.length} eventos, de mayor a menor saldo. Tocá uno para abrirlo.</p>
        <div className='tbl'>
          <table>
            <thead>
              <tr>
                <th scope='col'>Cliente</th>
                <th scope='col'>Tipo</th>
                <th scope='col'>Fecha</th>
                <th scope='col' className='num'>Total</th>
                <th scope='col' className='num'>Falta</th>
              </tr>
            </thead>
            <tbody>
              {d.pendList.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => onOpen(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpen(r.id);
                    }
                  }}
                  tabIndex={0}
                  role='link'
                  style={{ cursor: 'pointer' }}
                >
                  <th scope='row'>{r.c}</th>
                  <td>
                    <span className='tag'>{r.t}</span>
                  </td>
                  <td>{r.d.split('-').reverse().join('/')}</td>
                  <td className='num'>{money(r.tot)}</td>
                  <td className='num' style={{ color: 'var(--orange)' }}>
                    <b>{money(r.tot - r.pag)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default withPageAuthRequired(StatsPage);
