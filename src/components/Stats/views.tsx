// Estadísticas: las tres secciones del diseño B (port 1:1 de viewResumen,
// viewEquipos y viewPlata del prototipo que eligió Juan), con datos reales.
import React from 'react';
import type { StatsBlock, StatsPayload } from '@/utils/stats/buildStats';
import { categoryKey } from '@/utils/eventCategories';
import {
  DIAS, DIASL, Donut, Insights, LineChart, Rank, cap, int, leadText, money, pctN, ymLabel, ymLong
} from './charts';

const NOT_A_TYPE = new Set(['Sin categoría', 'Otros']);

export function ViewResumen({ d, data }: { d: StatsBlock; data: StatsPayload }) {
  const keys = Object.keys(d.months);
  const rec = [...keys].sort((a, b) => d.months[b].n - d.months[a].n)[0];
  const cats = Object.entries(d.cats)
    .filter(([k]) => !NOT_A_TYPE.has(k))
    .sort((a, b) => b[1] - a[1]);
  return (
    <>
      <Insights
        items={[
          {
            big: int(d.total),
            txt: (
              <>
                eventos en el período: <b>{int(d.past)}</b> realizados y <b>{int(d.fut)}</b> ya agendados.
              </>
            )
          },
          rec
            ? {
                big: cap(ymLabel(rec, data.year)) + (rec.startsWith(String(data.year)) ? ' ' + data.year : ''),
                txt: (
                  <>
                    fue el mes con más eventos: <b>{d.months[rec].n}</b>.
                  </>
                ),
                c: 'var(--blue)'
              }
            : null,
          cats[0]
            ? {
                big: cats[0][0],
                txt: `es el tipo más frecuente (${cats[0][1]})${cats[1] ? `, seguido de ${cats[1][0]} (${cats[1][1]})` : ''}.`
              }
            : null,
          { big: d.repeat + ' de ' + d.nClients, txt: 'clientes volvieron a contratar.' }
        ]}
      />
      <section className='cols'>
        <div className='panel span'>
          <h2>Eventos por mes</h2>
          <p className='d'>Pasá el mouse por un punto para ver el detalle</p>
          <LineChart
            d={d}
            year={data.year}
            valueOf={(m) => m.n}
            fmtTick={(t) => int(t)}
            fmtTip={(k, m) => `${cap(ymLong(k))}: ${m.n} eventos${m.fut ? ` (${m.fut} agendados)` : ''}`}
          />
          <div className='legend'>
            <span>
              <i style={{ background: 'var(--paper)', border: '2px solid var(--blue)' }} />
              Realizados
            </span>
            <span>
              <i style={{ background: 'var(--orange)' }} />
              Con eventos agendados
            </span>
          </div>
        </div>
        <div className='panel'>
          <h2>De qué tipo son</h2>
          <Donut cats={d.cats} colors={data.catColors} />
          {d.cats['Sin categoría'] ? (
            <p className='note'>
              &quot;Sin categoría&quot; son eventos que todavía no tienen tipo elegido. Se asignan en Administrar tipos de evento.
            </p>
          ) : null}
        </div>
        <div className='panel'>
          <h2>Clientes que más eventos dieron</h2>
          <Rank
            items={d.clients.slice(0, 6).map((c) => ({ k: c.c, v: c.n, s: money(c.f) + ' facturado' }))}
            color='var(--blue)'
            fmt={(v) => v + ' ev.'}
            sub
          />
        </div>
        <div className='panel'>
          <h2>Dónde trabajamos</h2>
          <Rank items={d.lugares.slice(0, 5).map(([k, v]) => ({ k, v }))} color='var(--indigo)' fmt={(v) => v + ' ev.'} />
        </div>
        <div className='panel'>
          <h2>Quién trabajó más</h2>
          <Rank items={d.staff.slice(0, 5).map(([k, v]) => ({ k, v }))} color='var(--green)' fmt={(v) => v + ' ev.'} />
        </div>
      </section>
    </>
  );
}

export function ViewEquipos({ d, data, p, k }: { d: StatsBlock; data: StatsPayload; p: string; k: string }) {
  // El uso y la rentabilidad se cuentan con eventos ya realizados
  const used = data.data[(p === 'proximos' ? 'todo' : p) + '|' + k];
  const top = used.mostUsed[0];
  const ter = d.ter[0];
  return (
    <>
      {p === 'proximos' ? (
        <p className='note'>El uso y la rentabilidad se cuentan con eventos ya realizados: se muestra todo el período.</p>
      ) : null}
      <Insights
        items={[
          top
            ? {
                big: int(top.u),
                txt: (
                  <>
                    usos tuvo <b>{top.k}</b>, el equipo que más trabaja ({top.units} unidades).
                  </>
                ),
                c: 'var(--blue)'
              }
            : null,
          ter
            ? {
                big: ter.q + ' u.',
                txt: (
                  <>
                    de <b>{ter.k}</b> se tercerizaron en {ter.ev} eventos. Es el primer candidato a comprar.
                  </>
                ),
                c: 'var(--orange)'
              }
            : null,
          {
            big: pctN(used.unitsUsed, data.stockUnits) + '%',
            txt: `del stock (${int(used.unitsUsed)} de ${int(data.stockUnits)} unidades) salió al menos una vez a un evento.`
          }
        ]}
      />
      <section className='cols'>
        <div className='panel'>
          <h2>Los que más trabajan</h2>
          <p className='d'>Veces que salió cada modelo, sumando sus unidades</p>
          <Rank
            items={used.mostUsed.slice(0, 7).map((m) => ({
              k: m.k,
              v: m.u,
              s: `${m.units} unidades · ${Math.round(m.u / m.units)} por unidad`
            }))}
            color='var(--blue)'
            fmt={int}
            sub
          />
        </div>
        <div className='panel'>
          <h2>Los que más generan (estimado)</h2>
          <p className='d'>Ingreso por unidad, a precio de lista de alquiler</p>
          <Rank
            items={used.rent.slice(0, 7).map((r) => ({ k: r.k, v: r.per, s: `${money(r.inc)} en total` }))}
            color='var(--green)'
            fmt={money}
            sub
          />
          <p className='note'>
            Solo cuenta equipos con precio de alquiler cargado. Con el costo de compra se suma &quot;% de la inversión
            recuperada&quot;.
          </p>
        </div>
        <div className='panel'>
          <h2>Conviene comprar</h2>
          <p className='d'>Lo que más se tuvo que tercerizar</p>
          <Rank items={d.ter.slice(0, 5).map((t) => ({ k: t.k, v: t.q, s: `${t.ev} eventos` }))} color='var(--orange)' fmt={(v) => v + ' u.'} sub />
        </div>
        <div className='panel'>
          <h2>Conviene revisar</h2>
          <p className='d'>Stock que nunca salió y bajas del historial</p>
          <Rank items={data.parado.slice(0, 4).map(([k, v]) => ({ k, v }))} color='var(--gray)' fmt={(v) => v + ' sin usar'} />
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
        </div>
      </section>
    </>
  );
}

// "Boda" y lo empresarial por nombre de categoría (sin mayúsculas/tildes)
const findType = (rows: { k: string }[], key: string) => rows.find((r) => categoryKey(r.k).startsWith(key));

export function ViewPlata({ d, onOpenPending }: { d: StatsBlock; onOpenPending: () => void }) {
  const tk = d.ticket.filter((t) => !NOT_A_TYPE.has(t.k) && t.k !== 'Alquiler');
  const wmax = Math.max(...d.wd) || 1;
  const wtot = d.wd.reduce((a, b) => a + b, 0);
  const topDay = d.wd.indexOf(Math.max(...d.wd));
  const boda = findType(d.lead, 'boda') as { k: string; d: number } | undefined;
  const emp = findType(d.lead, 'empresarial') as { k: string; d: number } | undefined;
  return (
    <>
      <Insights
        items={[
          tk[0]
            ? {
                big: money(tk[0].avg),
                txt: (
                  <>
                    deja en promedio <b>{categoryKey(tk[0].k) === 'boda' ? 'una boda' : tk[0].k}</b>, el tipo de evento que más factura.
                  </>
                ),
                c: 'var(--blue)'
              }
            : null,
          wtot
            ? {
                big: pctN(d.wd[topDay], wtot) + '%',
                txt: (
                  <>
                    de los eventos son los <b>{DIASL[topDay]}</b>.
                  </>
                )
              }
            : null,
          boda
            ? { big: leadText(boda.d), txt: `de anticipación reservan las bodas${emp ? `; lo empresarial, ${leadText(emp.d)}` : ''}.` }
            : null
        ]}
      />
      {d.pendN ? (
        <section className='callout'>
          <div>
            <span className='big'>{money(d.pend)}</span>
            <p>
              falta cobrar de <b>{d.pendN}</b> eventos ya realizados, según los pagos cargados en la app. Si un pago no se cargó, figura
              como pendiente.
            </p>
          </div>
          <button type='button' className='btn' onClick={onOpenPending}>
            Ver los eventos
          </button>
        </section>
      ) : null}
      <section className='cols'>
        <div className='panel span'>
          <h2>Presupuestado por mes</h2>
          <p className='d'>
            Total: {money(d.fact)} · cobrado y cargado: {money(d.cob)} · se cobra en promedio el {pctN(d.cobLista, d.lista)}% del precio de
            lista
          </p>
          <PlataLine d={d} />
        </div>
        <div className='panel'>
          <h2>Cuánto deja cada tipo</h2>
          <div className='tbl'>
            <table>
              <thead>
                <tr>
                  <th scope='col' style={{ width: '32%' }}>Tipo</th>
                  <th scope='col' className='num' style={{ width: '26%' }}>Promedio</th>
                  <th scope='col' className='num' style={{ width: '18%' }}>Invitados</th>
                  <th scope='col' className='num' style={{ width: '24%' }}>Por invitado</th>
                </tr>
              </thead>
              <tbody>
                {d.ticket.length ? (
                  d.ticket.map((t) => (
                    <tr key={t.k}>
                      <th scope='row'>
                        <TypeDot k={t.k} />
                        {t.k}
                      </th>
                      <td className='num'>
                        <b>{money(t.avg)}</b>
                      </td>
                      <td className='num'>{t.inv ?? '–'}</td>
                      <td className='num'>{t.inv ? money(Math.round(t.avg / t.inv / 100) * 100) : '–'}</td>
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
        </div>
        <div className='panel'>
          <h2>Cuándo se trabaja</h2>
          <p className='d'>Eventos por día de la semana</p>
          <div className='week'>
            {d.wd.map((v, i) => {
              const s = 18 + 52 * Math.sqrt(v / wmax);
              return (
                <div key={i}>
                  <span className='dotbox'>
                    <span className='dot' style={{ width: s, height: s, opacity: v ? 1 : 0.25 }}>
                      {s > 30 ? v : ''}
                    </span>
                  </span>
                  <span>{DIAS[i]}</span>
                  {s > 30 ? null : <b>{v}</b>}
                </div>
              );
            })}
          </div>
          <h2 style={{ fontSize: 15, marginTop: 8 }}>Con cuánta anticipación reservan</h2>
          <Rank items={d.lead.map((l) => ({ k: l.k, v: l.d }))} color='var(--indigo)' fmt={leadText} />
        </div>
      </section>
    </>
  );
}

// Colores por tipo: se los pasa la página (vienen en el payload)
export const TypeColors = React.createContext<Record<string, string>>({});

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
        marginRight: 8
      }}
    />
  );
}

function PlataLine({ d }: { d: StatsBlock }) {
  const year = React.useContext(StatsYear);
  return (
    <LineChart
      d={d}
      year={year}
      valueOf={(m) => m.fact}
      fmtTick={(t) => (!t ? '0' : t < 1e6 ? money(t) : '$' + (t / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 0 }) + 'M')}
      fmtTip={(k, m) => `${cap(ymLong(k))}: ${money(m.fact)} en ${m.n} eventos`}
    />
  );
}

export const StatsYear = React.createContext<number>(new Date().getFullYear());
