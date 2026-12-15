// Estadísticas: piezas visuales del diseño B (port 1:1 del prototipo que eligió
// Juan): "Lo que hay que saber", rankings, línea por mes y dona.
import React, { useState } from 'react';
import type { StatsBlock } from '@/utils/stats/buildStats';

export const MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MESL = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const DIASL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];

export const int = (n: number) => Math.round(n).toLocaleString('es-AR');
export const money = (v: number) =>
  v >= 1e6
    ? '$' + (v / 1e6).toLocaleString('es-AR', { maximumFractionDigits: v >= 1e8 ? 0 : v >= 1e7 ? 1 : 2 }) + ' M'
    : '$' + int(v);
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
}

export function Insights({ items }: { items: (Insight | null)[] }) {
  return (
    <section className='insights'>
      <h2 className='insh'>Lo que hay que saber</h2>
      {items.filter(Boolean).map((i, n) => (
        <div className='ins' key={n}>
          <span className='big' style={{ color: i!.c || 'var(--ink)' }}>
            {i!.big}
          </span>
          <p>{i!.txt}</p>
        </div>
      ))}
    </section>
  );
}

export interface RankItem {
  k: string;
  v: number;
  s?: string;
}

export function Rank({ items, color, fmt, sub }: { items: RankItem[]; color: string; fmt: (v: number) => string; sub?: boolean }) {
  if (!items.length) return <p className='empty'>Sin datos para este filtro.</p>;
  const max = Math.max(...items.map((i) => i.v)) || 1;
  return (
    <div className='rank'>
      {items.map((i, n) => (
        <div className='rk' key={i.k + n}>
          <span className='pos'>{n + 1}</span>
          <span className='nm'>
            <span title={i.k}>{i.k}</span>
            <span className='bar'>
              <b style={{ width: `${Math.max(3, (i.v * 100) / max)}%`, background: color }} />
            </span>
          </span>
          <span className='val'>
            {fmt(i.v)}
            {sub && i.s ? <small>{i.s}</small> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

type Month = StatsBlock['months'][string];

export function LineChart({
  d,
  year,
  valueOf,
  fmtTick,
  fmtTip
}: {
  d: StatsBlock;
  year: number;
  valueOf: (m: Month) => number;
  fmtTick: (t: number) => string;
  fmtTip: (k: string, m: Month) => string;
}) {
  const keys = Object.keys(d.months).sort();
  if (!keys.length) return <p className='empty'>Sin eventos para este filtro.</p>;
  const W = Math.max(560, keys.length * 52), H = 250, L = 46, R = 16, T = 16, B = 30;
  const vals = keys.map((k) => valueOf(d.months[k]));
  const rawMax = Math.max(...vals) || 1;
  const step = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = Math.ceil(rawMax / (step / 2)) * (step / 2);
  const x = (i: number) => (keys.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (keys.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max];
  const pts = keys.map((k, i) => [x(i), y(vals[i])]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L ${pts[pts.length - 1][0].toFixed(1)} ${y(0)} L ${pts[0][0].toFixed(1)} ${y(0)} Z`;
  return (
    <div className='svgbox'>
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
        {keys.map((k, i) => {
          const m = d.months[k];
          const fut = m.fut > 0;
          return (
            <g key={k}>
              <title>{fmtTip(k, m)}</title>
              <circle
                cx={pts[i][0]}
                cy={pts[i][1]}
                r={fut ? 5.5 : 4.5}
                fill={fut ? 'var(--orange)' : 'var(--paper)'}
                stroke={fut ? 'var(--orange)' : 'var(--blue)'}
                strokeWidth='2.5'
              />
              <circle cx={pts[i][0]} cy={pts[i][1]} r='14' fill='transparent' />
              <text x={pts[i][0]} y={H - 10} textAnchor='middle' fontSize='11' fill='var(--muted)'>
                {ymLabel(k, year)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// Dona: las 6 categorías más grandes + "Resto" (resumen visual); la leyenda
// lista TODAS. "Sin categoría" va al final.
const DONUT_SLICES = 6;
const REST_COLOR = '#5c5f66';
const isUnassigned = (k: string) => k === 'Sin categoría';

export function Donut({ cats, colors }: { cats: Record<string, number>; colors: Record<string, string> }) {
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
  const r = 62, C = 2 * Math.PI * r;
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
      <DonutLegend shown={shown} rest={restRows} restN={restN} unassigned={entries.filter(([k]) => isUnassigned(k))} total={total} colors={colors} />
    </div>
  );
}

// Leyenda como en B (pocos renglones): las 6 principales, "Resto" (se abre para
// ver todas, no se esconde nada) y "Sin categoría" al final
function DonutLegend({
  shown, rest, restN, unassigned, total, colors
}: {
  shown: [string, number][];
  rest: [string, number][];
  restN: number;
  unassigned: [string, number][];
  total: number;
  colors: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const row = (k: string, v: number, color: string, label: React.ReactNode = k) => (
    <div key={k}>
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
              style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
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
