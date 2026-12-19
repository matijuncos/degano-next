// Estadísticas: cada panel del diseño B como pieza suelta (id → componente), para
// que cada persona elija cuáles ve en cada pantalla (PanelGrid). El contenido es
// el mismo de antes, movido tal cual desde views.tsx; se suma Rentabilidad por mes.
import React, { useContext, useMemo } from 'react';
import type { StatsBlock, StatsPayload } from '@/utils/stats/buildStats';
import type { DetailPayload } from '@/utils/stats/buildDetail';
import { monthlyProfit, type DetailFilter, type DetailView, type ProfitMonth } from '@/utils/stats/detailViews';
import type { PanelId, Screen } from '@/utils/stats/statsLayout';
import { PANEL_TITLES } from '@/utils/stats/statsLayout';
import styles from '@/app/estadisticas/estadisticas.module.css';
import { DIAS, DIASL, Donut, LineChart, Money, moneyFull, PanelTitle, Rank, cap, clickable, int, leadText, money, pctN, ymLong } from './charts';
import { lugarKey, type DetailState } from './DetailModal';

// Abrir la ventana de detalle desde cualquier pieza (lo provee la página).
// backView/backMark: la ventana arranca en un grupo con "‹ Volver a" esa vista.
export type OpenExtra = Omit<Partial<DetailState>, 'back' | 'view' | 'f'> & {
  backView?: DetailView;
  backMark?: string;
};
export type OpenDetailFn = (view: DetailView, patch?: Partial<DetailFilter>, extra?: OpenExtra) => void;
export const OpenDetail = React.createContext<OpenDetailFn | null>(null);
export const useOpen = () => React.useContext(OpenDetail);

// Colores por tipo: se los pasa la página (vienen en el payload)
export const TypeColors = React.createContext<Record<string, string>>({});
export const StatsYear = React.createContext<number>(new Date().getFullYear());

// Lo que necesita cualquier panel, esté en la pantalla que esté
export interface PanelContextValue {
  d: StatsBlock;
  data: StatsPayload;
  p: string;
  k: string;
  detail?: DetailPayload;
  detailError?: Error;
  onRetryDetail: () => void;
}
export const PanelCtx = React.createContext<PanelContextValue | null>(null);
const usePanel = () => {
  const v = useContext(PanelCtx);
  if (!v) throw new Error('PanelCtx sin proveer');
  return v;
};

export const NOT_A_TYPE = new Set(['Sin categoría', 'Otros']);

type PanelProps = { screen: Screen };

function EventosMes() {
  const { d, data } = usePanel();
  const open = useOpen();
  const monthEvents = (k: string) => open?.('eventos', { mes: k }, { title: cap(ymLong(k)) });
  return (
    <>
      <PanelTitle onAll={open ? () => open('eventos') : undefined}>{PANEL_TITLES.eventosMes}</PanelTitle>
      <p className='d'>Pasá el mouse por un punto para ver el detalle</p>
      <LineChart
        d={d}
        year={data.year}
        valueOf={(m) => m.n}
        fmtTick={(t) => int(t)}
        fmtTip={(k, m) => `${cap(ymLong(k))}: ${m.n} eventos`}
        onPickMonth={open ? monthEvents : undefined}
      />
    </>
  );
}

function Tipos() {
  const { d, data } = usePanel();
  const open = useOpen();
  const typeEvents = (t: string) =>
    t === 'Resto' ? open?.('tipos') : open?.('eventos', { tipo: t }, { title: t, backView: 'tipos', backMark: t });
  return (
    <>
      <PanelTitle onAll={open ? () => open('tipos') : undefined}>{PANEL_TITLES.tipos}</PanelTitle>
      <Donut cats={d.cats} colors={data.catColors} onPick={open ? typeEvents : undefined} />
      {d.cats['Sin categoría'] ? (
        <p className='note'>
          &quot;Sin categoría&quot; son eventos que todavía no tienen tipo elegido. Se asignan en Administrar tipos de evento.
        </p>
      ) : null}
    </>
  );
}

function Clientes() {
  const { d } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('clientes') : undefined}>{PANEL_TITLES.clientes}</PanelTitle>
      <Rank
        items={d.clients.slice(0, 6).map((c) => ({
          k: c.c,
          id: c.ck,
          v: c.n,
          s: (
            <>
              <Money v={c.f} /> facturado
            </>
          )
        }))}
        color='var(--blue)'
        fmt={(v) => v + ' ev.'}
        full={(v) => `${int(v)} eventos`}
        sub
        onPick={open ? (ck) => open('clientes', {}, { mark: ck }) : undefined}
      />
    </>
  );
}

function Lugares() {
  const { d } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('lugares') : undefined}>{PANEL_TITLES.lugares}</PanelTitle>
      <Rank
        items={d.lugares.slice(0, 5).map(([k, v]) => ({ k, v }))}
        color='var(--indigo)'
        fmt={(v) => v + ' ev.'}
        full={(v) => `${int(v)} eventos`}
        onPick={open ? (k) => open('lugares', {}, { mark: lugarKey(k) }) : undefined}
      />
    </>
  );
}

function Staff() {
  const { d } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('staff') : undefined}>{PANEL_TITLES.staff}</PanelTitle>
      <Rank
        items={d.staff.slice(0, 5).map(([k, v]) => ({ k, v }))}
        color='var(--green)'
        fmt={(v) => v + ' ev.'}
        full={(v) => `${int(v)} eventos`}
        onPick={open ? (k) => open('staff', {}, { markName: k }) : undefined}
      />
    </>
  );
}

// El uso y la rentabilidad de equipos se cuentan con eventos ya realizados
const useUsed = () => {
  const { data, p, k } = usePanel();
  return data.data[(p === 'proximos' ? 'todo' : p) + '|' + k];
};

// Fuera de Equipos (que lo avisa arriba), el panel aclara lo de "Próximos"
function ProximosNote({ screen }: PanelProps) {
  const { p } = usePanel();
  if (p !== 'proximos' || screen === 'equipos') return null;
  return <p className='note'>Se cuenta con eventos ya realizados: se muestra todo el período.</p>;
}

function MasUsados({ screen }: PanelProps) {
  const used = useUsed();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('equipos', {}, { sort: { col: 'uses', dir: 'desc' } }) : undefined}>
        {PANEL_TITLES.masUsados}
      </PanelTitle>
      <p className='d'>Veces que salió cada modelo, sumando sus unidades</p>
      <ProximosNote screen={screen} />
      <Rank
        items={used.mostUsed.slice(0, 7).map((m) => ({
          k: m.k,
          v: m.u,
          s: `${m.units} unidades · ${Math.round(m.u / m.units)} por unidad`
        }))}
        color='var(--blue)'
        fmt={int}
        sub
        onPick={open ? (m) => open('equipos', {}, { mark: m, sort: { col: 'uses', dir: 'desc' } }) : undefined}
      />
    </>
  );
}

function MasGeneran({ screen }: PanelProps) {
  const used = useUsed();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('equipos', {}, { sort: { col: 'incPer', dir: 'desc' } }) : undefined}>
        {PANEL_TITLES.masGeneran}
      </PanelTitle>
      <p className='d'>Ingreso por unidad, a precio de lista de alquiler</p>
      <ProximosNote screen={screen} />
      <Rank
        items={used.rent.slice(0, 7).map((r) => ({
          k: r.k,
          v: r.per,
          s: (
            <>
              <Money v={r.inc} /> en total
            </>
          )
        }))}
        color='var(--green)'
        fmt={money}
        full={moneyFull}
        sub
        onPick={open ? (m) => open('equipos', {}, { mark: m, sort: { col: 'incPer', dir: 'desc' } }) : undefined}
      />
      <p className='note'>
        Solo cuenta equipos con precio de alquiler cargado. Con el costo de compra se suma &quot;% de la inversión recuperada&quot;.
      </p>
    </>
  );
}

function Comprar() {
  const { d } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('ter') : undefined}>{PANEL_TITLES.comprar}</PanelTitle>
      <p className='d'>Lo que más se tuvo que tercerizar</p>
      <Rank
        items={d.ter.slice(0, 5).map((t) => ({ k: t.k, v: t.q, s: `${t.ev} eventos` }))}
        color='var(--orange)'
        fmt={(v) => v + ' u.'}
        full={(v) => `${int(v)} unidades`}
        sub
        onPick={open ? (t) => open('ter', {}, { mark: t }) : undefined}
      />
    </>
  );
}

function Revisar() {
  const { data } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('revisar') : undefined}>{PANEL_TITLES.revisar}</PanelTitle>
      <p className='d'>Stock que nunca salió y bajas del historial</p>
      <Rank
        items={data.parado.slice(0, 4).map(([k, v]) => ({ k, v }))}
        color='var(--gray)'
        fmt={(v) => v + ' sin usar'}
        onPick={open ? (m) => open('revisar', {}, { mark: m }) : undefined}
      />
      <div className='rank'>
        {data.bajas.slice(0, 4).map((b, n) => (
          <div className='rk' key={b.k + n}>
            <span className='pos' aria-hidden='true'>
              !
            </span>
            <span className='nm'>
              <span>{b.k}</span>
              <small style={{ color: 'var(--muted)' }}>{b.d}</small>
            </span>
            <span />
          </div>
        ))}
      </div>
    </>
  );
}

// Montos del eje: "$3M" desde el millón (con signo si Queda da negativo)
const fmtMoneyTick = (t: number) => {
  if (!t) return '0';
  const a = Math.abs(t);
  return a < 1e6 ? money(t) : (t < 0 ? '-' : '') + '$' + (a / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 0 }) + 'M';
};

function PresupuestadoMes() {
  const { d } = usePanel();
  const open = useOpen();
  const year = useContext(StatsYear);
  return (
    <>
      <PanelTitle onAll={open ? () => open('eventos') : undefined}>{PANEL_TITLES.presupuestadoMes}</PanelTitle>
      <p className='d'>
        Total: <Money v={d.fact} /> · cobrado y cargado: <Money v={d.cob} /> · se cobra en promedio el {pctN(d.cobLista, d.lista)}% del
        precio de lista
      </p>
      <LineChart
        d={d}
        year={year}
        valueOf={(m) => m.fact}
        fmtTick={fmtMoneyTick}
        fmtTip={(k, m) => `${cap(ymLong(k))}: ${money(m.fact)} en ${m.n} eventos`}
        onPickMonth={open ? (k) => open('eventos', { mes: k }, { title: cap(ymLong(k)) }) : undefined}
      />
    </>
  );
}

function TypeDot({ k }: { k: string }) {
  const colors = React.useContext(TypeColors);
  return (
    <span
      style={{
        display: 'inline-block',
        width: 9,
        height: 9,
        borderRadius: 2,
        background: colors[k] || 'var(--gray)',
        marginRight: 8,
        flexShrink: 0
      }}
    />
  );
}

function CuantoDeja() {
  const { d } = usePanel();
  const open = useOpen();
  return (
    <>
      <PanelTitle onAll={open ? () => open('tipos', {}, { sort: { col: 'avgInc', dir: 'desc' } }) : undefined}>
        {PANEL_TITLES.cuantoDeja}
      </PanelTitle>
      <div className='tbl'>
        <table>
          <thead>
            <tr>
              <th scope='col' style={{ width: '32%' }}>
                Tipo
              </th>
              <th scope='col' className='num' style={{ width: '26%' }}>
                Promedio
              </th>
              <th scope='col' className='num' style={{ width: '18%' }}>
                Invitados
              </th>
              <th scope='col' className='num' style={{ width: '24%' }}>
                Por invitado
              </th>
            </tr>
          </thead>
          <tbody>
            {d.ticket.length ? (
              d.ticket.map((t) => (
                <tr
                  key={t.k}
                  {...clickable(
                    open ? () => open('eventos', { tipo: t.k }, { title: t.k, backView: 'tipos', backMark: t.k }) : undefined,
                    'Ver sus eventos'
                  )}
                >
                  <th scope='row'>
                    {/* El cuadradito va siempre al lado del nombre, aunque el nombre ocupe 2 líneas */}
                    <span style={{ display: 'flex', alignItems: 'baseline' }}>
                      <TypeDot k={t.k} />
                      <span>{t.k}</span>
                    </span>
                  </th>
                  <td className='num'>
                    <b>
                      <Money v={t.avg} />
                    </b>
                  </td>
                  <td className='num'>{t.inv ?? '–'}</td>
                  <td className='num'>{t.pg ? <Money v={Math.round(t.pg / 100) * 100} /> : '–'}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={4} className='empty'>
                  Sin datos
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Cuando() {
  const { d } = usePanel();
  const open = useOpen();
  const dayEvents = (i: number) => open?.('eventos', { dow: i }, { title: cap(DIASL[i]) });
  // Anticipación: la ventana muestra la mediana por tipo (el número del cartel)
  const leadEvents = (t: string) => open?.('anticipacion', {}, { mark: t });
  const wmax = Math.max(...d.wd) || 1;
  return (
    <>
      <h2>{PANEL_TITLES.cuando}</h2>
      <p className='d'>Eventos por día de la semana</p>
      <div className='week'>
        {d.wd.map((v, i) => {
          const s = 18 + 52 * Math.sqrt(v / wmax);
          return (
            <div key={i} {...clickable(open && v ? () => dayEvents(i) : undefined, `Ver los eventos de los ${DIASL[i]}`)}>
              <span className='dotbox'>
                {/* Nunca más ancho que su columna (si no, el sábado pisa al viernes) */}
                <span className='dot' style={{ width: s, opacity: v ? 1 : 0.25 }}>
                  {s > 30 ? v : ''}
                </span>
              </span>
              <span title={cap(DIASL[i])}>{DIAS[i]}</span>
              {s > 30 ? null : <b>{v}</b>}
            </div>
          );
        })}
      </div>
      <h2 style={{ fontSize: 15, marginTop: 8 }}>Con cuánta anticipación reservan</h2>
      <Rank items={d.lead.map((l) => ({ k: l.k, v: l.d }))} color='var(--indigo)' fmt={leadText} onPick={open ? (t) => leadEvents(t) : undefined} />
    </>
  );
}

// Rentabilidad por mes (opción A): solo eventos con montos de staff cargados
function RentabilidadMes() {
  const { d, p, k, detail, detailError, onRetryDetail } = usePanel();
  const open = useOpen();
  const year = useContext(StatsYear);
  const keysSig = Object.keys(d.months).join();
  const months = useMemo(
    () => (detail ? monthlyProfit(detail, { p: p as DetailFilter['p'], k: k as DetailFilter['k'] }, keysSig ? keysSig.split(',') : []) : null),
    [detail, p, k, keysSig]
  );
  const title = (
    <PanelTitle onAll={open && months ? () => open('eventos') : undefined}>{PANEL_TITLES.rentabilidadMes}</PanelTitle>
  );
  if (detailError)
    return (
      <>
        {title}
        <p className='empty' style={{ color: 'var(--orange)' }}>
          {detailError.message}{' '}
          <button type='button' className='vertodo' onClick={onRetryDetail}>
            Reintentar
          </button>
        </p>
      </>
    );
  if (!months)
    return (
      <>
        {title}
        <div aria-busy='true' role='status' aria-label='Cargando rentabilidad' style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className={styles.sk} style={{ height: 16, width: '60%' }} />
          <div className={styles.sk} style={{ height: 220 }} />
        </div>
      </>
    );
  const t = Object.values(months).reduce(
    (a, m) => ({ n: a.n + m.n, w: a.w + m.withCost, inc: a.inc + m.inc, cost: a.cost + m.cost, queda: a.queda + m.queda }),
    { n: 0, w: 0, inc: 0, cost: 0, queda: 0 }
  );
  const sub = (_k: string, m: ProfitMonth) =>
    m.withCost
      ? `Entra ${money(m.inc)} − sale ${money(m.cost)} · ${m.withCost} de ${m.n} eventos con gastos${m.fut ? ' · estimado' : ''}`
      : m.n
        ? `Ningún evento con gastos cargados (${m.n} eventos)`
        : 'Sin eventos';
  return (
    <>
      {title}
      <p className='d'>
        Entra <Money v={t.inc} /> · Sale (staff) <Money v={t.cost} /> · Queda <Money v={t.queda} /> · con gastos cargados: {int(t.w)} de{' '}
        {int(t.n)} eventos{p === 'proximos' ? ' · estimado' : ''}
      </p>
      <LineChart<ProfitMonth>
        d={{ months }}
        year={year}
        valueOf={(m) => m.queda}
        fmtTick={fmtMoneyTick}
        fmtTip={(key, m) => `${cap(ymLong(key))}: queda ${money(m.queda)}`}
        sub={sub}
        muted={(m) => !m.withCost}
        legend={
          <>
            <span>
              <i style={{ background: 'var(--paper)', border: '2px solid var(--blue)' }} />
              Lo que queda: entra − sale (staff)
            </span>
            <span>
              <i style={{ background: 'var(--orange)' }} />
              Con eventos agendados (estimado)
            </span>
            <span>
              <i style={{ background: 'var(--paper)', border: '1.5px solid var(--muted)' }} />
              Sin gastos cargados (no es $0)
            </span>
          </>
        }
        onPickMonth={open ? (key) => open('eventos', { mes: key }, { title: cap(ymLong(key)) }) : undefined}
      />
      <p className='note'>Solo cuenta eventos con montos de staff cargados en Cobros. Los demás no entran en la cuenta.</p>
    </>
  );
}

export const PANELS: Record<PanelId, (props: PanelProps) => React.JSX.Element> = {
  eventosMes: EventosMes,
  tipos: Tipos,
  clientes: Clientes,
  lugares: Lugares,
  staff: Staff,
  masUsados: MasUsados,
  masGeneran: MasGeneran,
  comprar: Comprar,
  revisar: Revisar,
  presupuestadoMes: PresupuestadoMes,
  cuantoDeja: CuantoDeja,
  cuando: Cuando,
  rentabilidadMes: RentabilidadMes
};
