// Estadísticas: piezas visuales del diseño B (port 1:1 del prototipo que eligió
// Juan): "Lo que hay que saber", rankings, línea por mes y dona.
import React, { useEffect, useRef, useState } from 'react';
import type { StatsBlock } from '@/utils/stats/buildStats';
import { lineScale } from './lineScale';

export const MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MESL = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre'
];
export const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const DIASL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];

export const int = (n: number) => Math.round(n).toLocaleString('es-AR');
// Negativos (Rentabilidad en rojo): mismo formato que el positivo, con el signo adelante
export const money = (v: number): string =>
  v < 0
    ? '-' + money(-v)
    : v >= 1e6
      ? '$' +
        (v / 1e6).toLocaleString('es-AR', {
          maximumFractionDigits: v >= 1e8 ? 0 : v >= 1e7 ? 1 : 2
        }) +
        ' M'
      : '$' + int(v);
// Monto completo (para la ayuda al pasar el mouse sobre "$95,3 M")
export const moneyFull = (v: number): string => (v < 0 ? '-' + moneyFull(-v) : '$ ' + int(v));
// Monto abreviado en millones con el monto exacto al pasar el mouse
export function Money({ v }: { v: number }) {
  return Math.abs(v) >= 1e6 ? <span title={moneyFull(v)}>{money(v)}</span> : <>{money(v)}</>;
}
export const pctN = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const leadText = (d: number) => (d < 14 ? d + ' días' : d < 60 ? Math.round(d / 7) + ' semanas' : Math.round(d / 30) + ' meses');
export const ymLabel = (k: string, year: number) => {
  const [y, m] = k.split('-');
  return MES[+m - 1] + (+y !== year ? " '" + y.slice(2) : '');
};
export const ymLong = (k: string) => {
  const [y, m] = k.split('-');
  return MESL[+m - 1] + ' ' + y;
};

export interface Insight {
  big: React.ReactNode;
  txt: React.ReactNode;
  c?: string;
  onClick?: () => void; // abre su detalle
}

// Tocar con teclado (Enter / espacio) igual que con el mouse
export const pickKeys = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};
export const clickable = (fn: (() => void) | undefined, label?: string) =>
  fn
    ? {
        onClick: fn,
        onKeyDown: pickKeys(fn),
        role: 'button',
        tabIndex: 0,
        title: label,
        'data-pick': ''
      }
    : {};

// Título de panel con "Ver todo ›" (para que se entienda que se toca)
export function PanelTitle({ children, onAll }: { children: React.ReactNode; onAll?: () => void }) {
  return (
    <div className='phead'>
      <h2>{children}</h2>
      {onAll ? (
        <button type='button' className='vertodo' onClick={onAll}>
          Ver todo ›
        </button>
      ) : null}
    </div>
  );
}

export function Insights({ items }: { items: (Insight | null)[] }) {
  return (
    <section className='insights'>
      <h2 className='insh'>Lo que hay que saber</h2>
      {items.filter(Boolean).map((i, n) => (
        <div className='ins' key={n} {...clickable(i!.onClick, 'Ver el detalle')}>
          <span className='big' style={{ color: i!.c || 'var(--ink)' }}>
            {i!.big}
          </span>
          <p>{i!.txt}</p>
          {i!.onClick ? <span className='vermas'>Ver detalle ›</span> : null}
        </div>
      ))}
    </section>
  );
}

export interface RankItem {
  k: string;
  id?: string; // lo que se pasa al tocarlo (si no, el nombre)
  v: number;
  s?: React.ReactNode;
}

export function Rank({
  items,
  color,
  fmt,
  sub,
  onPick,
  full
}: {
  items: RankItem[];
  color: string;
  fmt: (v: number) => string;
  sub?: boolean;
  onPick?: (k: string) => void;
  full?: (v: number) => string; // texto completo del valor abreviado ("6 ev." → "6 eventos")
}) {
  if (!items.length) return <p className='empty'>Sin datos para este filtro.</p>;
  const max = Math.max(...items.map((i) => i.v)) || 1;
  return (
    <div className='rank'>
      {items.map((i, n) => (
        <div className='rk' key={i.k + n} {...clickable(onPick && (() => onPick(i.id ?? i.k)), 'Ver el detalle')}>
          <span className='pos'>{n + 1}</span>
          <span className='nm'>
            <span title={i.k}>{i.k}</span>
            <span className='bar'>
              <b
                style={{
                  width: `${Math.max(3, (i.v * 100) / max)}%`,
                  background: color
                }}
              />
            </span>
          </span>
          <span className='val' title={full ? full(i.v) : undefined}>
            {fmt(i.v)}
            {sub && i.s ? <small>{i.s}</small> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

type Month = StatsBlock['months'][string];

export function LineChart<M extends { n: number; fut: number } = Month>({
  d,
  year,
  valueOf,
  fmtTick,
  fmtTip,
  sub,
  legend,
  muted,
  onPickMonth
}: {
  d: { months: Record<string, M> };
  year: number;
  valueOf: (m: M) => number;
  fmtTick: (t: number) => string;
  fmtTip: (k: string, m: M) => string;
  sub?: (k: string, m: M) => React.ReactNode; // 2.ª línea del cartel (por defecto: realizado / agendado)
  legend?: React.ReactNode; // reemplaza "Ya realizado / Con eventos agendados"
  muted?: (m: M) => boolean; // punto gris hueco: el mes no tiene dato (no es un 0 real)
  onPickMonth?: (k: string) => void; // "Ver los eventos de <mes>"
}) {
  // Ocupa todo el ancho del panel (si hay muchos meses, se desplaza de costado)
  const keys = Object.keys(d.months).sort();
  const keysSig = keys.join();
  const hasKeys = keys.length > 0;
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  // Se mide cuando el gráfico aparece (si arrancó vacío, el contenedor no existía)
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, [hasKeys]);
  // Punto elegido: al pasar el mouse o al tocarlo (en celular), dice qué es
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  // Otro filtro = otros meses: el punto elegido ya no vale
  useEffect(() => {
    setHover(null);
    setPinned(null);
  }, [keysSig]);
  const rawSel = hover ?? pinned;
  const sel = rawSel !== null && rawSel < keys.length ? rawSel : null;
  const pinnedOk = pinned !== null && pinned < keys.length ? pinned : null;

  if (!keys.length) return <p className='empty'>Sin eventos para este filtro.</p>;
  // R deja lugar para la última etiqueta del mes ("Dic '27") sin cortarla
  const W = Math.max(boxW || 560, keys.length * 52),
    H = 250,
    L = 46,
    R = 28,
    T = 16,
    B = 30;
  const vals = keys.map((k) => valueOf(d.months[k]));
  const { min, max, ticks } = lineScale(vals);
  const x = (i: number) => (keys.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (keys.length - 1));
  const y = (v: number) => T + ((H - T - B) * (max - v)) / (max - min);
  const pts = keys.map((k, i) => [x(i), y(vals[i])]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L ${pts[pts.length - 1][0].toFixed(1)} ${y(0)} L ${pts[0][0].toFixed(1)} ${y(0)} Z`;
  const selM = sel !== null ? d.months[keys[sel]] : null;
  return (
    <>
      <div className='svgbox' ref={boxRef} style={{ position: 'relative' }} onMouseLeave={() => setHover(null)}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role='img' aria-label='Evolución por mes'>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke='var(--line)' strokeWidth='1' />
              <text x={L - 8} y={y(t) + 4} textAnchor='end' fontSize='11' fill='var(--muted)'>
                {fmtTick(t)}
              </text>
            </g>
          ))}
          <path d={area} fill='var(--blue)' fillOpacity='.10' />
          <path d={line} fill='none' stroke='var(--blue)' strokeWidth='2.5' strokeLinejoin='round' />
          {sel !== null ? <line x1={pts[sel][0]} x2={pts[sel][0]} y1={T} y2={y(0)} stroke='var(--muted)' strokeDasharray='3 3' /> : null}
          {keys.map((k, i) => {
            const m = d.months[k];
            const fut = m.fut > 0;
            const off = muted?.(m) ?? false;
            return (
              <g key={k}>
                <circle
                  cx={pts[i][0]}
                  cy={pts[i][1]}
                  r={(off ? 3.5 : fut ? 5.5 : 4.5) + (sel === i ? 1.5 : 0)}
                  fill={off ? 'var(--paper)' : fut ? 'var(--orange)' : 'var(--paper)'}
                  stroke={off ? 'var(--muted)' : fut ? 'var(--orange)' : 'var(--blue)'}
                  strokeWidth={off ? 1.5 : 2.5}
                />
                <circle
                  cx={pts[i][0]}
                  cy={pts[i][1]}
                  r='14'
                  fill='transparent'
                  style={{ cursor: 'pointer', outline: 'none' }}
                  tabIndex={0}
                  role='button'
                  aria-label={fmtTip(k, m)}
                  onMouseEnter={() => setHover(i)}
                  onClick={() => setPinned((p) => (p === i ? null : i))}
                  onKeyDown={pickKeys(() => setPinned((p) => (p === i ? null : i)))}
                />
                <text x={pts[i][0]} y={H - 10} textAnchor='middle' fontSize='11' fill='var(--muted)'>
                  <title>{cap(ymLong(k))}</title>
                  {ymLabel(k, year)}
                </text>
              </g>
            );
          })}
        </svg>
        {sel !== null && selM ? (
          <div
            role='status'
            style={{
              position: 'absolute',
              top: Math.max(0, pts[sel][1] - 62),
              left: Math.min(Math.max(pts[sel][0], 90), W - 90),
              transform: 'translateX(-50%)',
              background: 'var(--soft)',
              border: '1px solid var(--line)',
              borderRadius: 8,
              padding: '6px 10px',
              fontSize: 12.5,
              color: 'var(--ink)',
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              boxShadow: '0 4px 12px rgba(0,0,0,.35)'
            }}
          >
            <b>{fmtTip(keys[sel], selM)}</b>
            <div style={{ color: selM.fut ? 'var(--orange)' : 'var(--muted)' }}>
              {sub
                ? sub(keys[sel], selM)
                : selM.fut
                ? selM.fut === selM.n
                  ? 'Todos agendados: todavía no se hicieron'
                  : `${selM.fut} de los ${selM.n} eventos todavía no se hicieron`
                : 'Mes ya realizado'}
            </div>
          </div>
        ) : null}
      </div>
      <div className='legend'>
        {legend ?? (
          <>
            <span>
              <i
                style={{
                  background: 'var(--paper)',
                  border: '2px solid var(--blue)'
                }}
              />
              Ya realizado
            </span>
            <span>
              <i style={{ background: 'var(--orange)' }} />
              Con eventos agendados (todavía no se hicieron)
            </span>
          </>
        )}
        {pinnedOk !== null && onPickMonth ? (
          <button type='button' className='vertodo' onClick={() => onPickMonth(keys[pinnedOk])}>
            Ver los eventos de {ymLong(keys[pinnedOk])} ›
          </button>
        ) : (
          <span style={{ color: 'var(--muted)' }}>Tocá un punto para ver el detalle</span>
        )}
      </div>
    </>
  );
}

// Dona: las 6 categorías más grandes + "Resto" (resumen visual); la leyenda
// lista TODAS. "Sin categoría" va al final.
const DONUT_SLICES = 6;
const REST_COLOR = '#5c5f66';
const isUnassigned = (k: string) => k === 'Sin categoría';

export function Donut({
  cats,
  colors,
  onPick
}: {
  cats: Record<string, number>;
  colors: Record<string, string>;
  onPick?: (k: string) => void;
}) {
  const entries = Object.entries(cats).sort((a, b) => Number(isUnassigned(a[0])) - Number(isUnassigned(b[0])) || b[1] - a[1]);
  const total = entries.reduce((s, e) => s + e[1], 0);
  if (!total) return <p className='empty'>Sin eventos para este filtro.</p>;
  const main = entries.filter(([k]) => !isUnassigned(k));
  const shown = main.slice(0, DONUT_SLICES);
  const restN = main.slice(DONUT_SLICES).reduce((s, e) => s + e[1], 0);
  const slices: [string, number, string][] = [
    ...shown.map(([k, v]) => [k, v, colors[k] || 'var(--gray)'] as [string, number, string]),
    ...(restN ? [['Resto', restN, REST_COLOR] as [string, number, string]] : []),
    ...entries.filter(([k]) => isUnassigned(k)).map(([k, v]) => [k, v, 'var(--gray)'] as [string, number, string])
  ];
  const restRows = main.slice(DONUT_SLICES);
  const r = 62,
    C = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className='donutwrap'>
      <svg width='180' height='180' viewBox='0 0 180 180' role='img' aria-label='Eventos por tipo'>
        {slices.map(([k, v, color]) => {
          const len = (C * v) / total;
          const dash = Math.max(0, len - 2);
          const el = (
            <circle
              key={k}
              r={r}
              cx='90'
              cy='90'
              fill='none'
              stroke={color}
              strokeWidth='26'
              strokeDasharray={`${dash.toFixed(2)} ${(C - dash).toFixed(2)}`}
              strokeDashoffset={(-off).toFixed(2)}
              transform='rotate(-90 90 90)'
              style={onPick ? { cursor: 'pointer' } : undefined}
              onClick={onPick ? () => onPick(k) : undefined}
            >
              <title>{`${k}: ${v}`}</title>
            </circle>
          );
          off += len;
          return el;
        })}
        <text x='90' y='88' textAnchor='middle' fontSize='26' fontWeight='800' fill='var(--ink)' style={{ fontFamily: 'var(--display)' }}>
          {total}
        </text>
        <text x='90' y='108' textAnchor='middle' fontSize='12' fill='var(--muted)'>
          eventos
        </text>
      </svg>
      <DonutLegend
        shown={shown}
        rest={restRows}
        restN={restN}
        unassigned={entries.filter(([k]) => isUnassigned(k))}
        total={total}
        colors={colors}
        onPick={onPick}
      />
    </div>
  );
}

// Leyenda como en B (pocos renglones): las 6 principales, "Resto" (se abre para
// ver todas, no se esconde nada) y "Sin categoría" al final
function DonutLegend({
  shown,
  rest,
  restN,
  unassigned,
  total,
  colors,
  onPick
}: {
  shown: [string, number][];
  rest: [string, number][];
  restN: number;
  unassigned: [string, number][];
  total: number;
  colors: Record<string, string>;
  onPick?: (k: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const row = (k: string, v: number, color: string, label: React.ReactNode = k) => (
    <div key={k} {...(k === '__resto' ? {} : clickable(onPick && (() => onPick(k)), 'Ver sus eventos'))}>
      <i style={{ background: color }} />
      <span>{label}</span>
      <b>{v}</b>
      <small>{pctN(v, total)}%</small>
    </div>
  );
  return (
    <div className='dleg'>
      {shown.map(([k, v]) => row(k, v, colors[k] || 'var(--gray)'))}
      {restN
        ? row(
            '__resto',
            restN,
            REST_COLOR,
            <button
              type='button'
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              style={{
                background: 'none',
                border: 0,
                padding: 0,
                font: 'inherit',
                color: 'inherit',
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              Resto ({rest.length} tipos) <span style={{ color: 'var(--blue)' }}>{open ? 'ocultar' : 'ver todos'}</span>
            </button>
          )
        : null}
      {open ? rest.map(([k, v]) => row(k, v, REST_COLOR, <span style={{ paddingLeft: 12, color: 'var(--ink2)' }}>{k}</span>)) : null}
      {unassigned.map(([k, v]) => row(k, v, 'var(--gray)'))}
    </div>
  );
}
