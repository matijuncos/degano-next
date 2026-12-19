// Estadísticas: las tres secciones del diseño B (port 1:1 de viewResumen,
// viewEquipos y viewPlata del prototipo que eligió Juan), con datos reales.
import type { StatsBlock, StatsPayload } from '@/utils/stats/buildStats';
import { categoryKey } from '@/utils/eventCategories';
import { DIASL, Insights, Money, cap, int, leadText, pctN, ymLabel, ymLong } from './charts';
import { NOT_A_TYPE, useOpen } from './panels';
import { PanelGrid } from './PanelGrid';

// Los contextos viven con los paneles; se reexportan para la página
export { OpenDetail, StatsYear, TypeColors, type OpenDetailFn, type OpenExtra } from './panels';

export function ViewResumen({ d, data }: { d: StatsBlock; data: StatsPayload }) {
  const open = useOpen();
  const monthEvents = (k: string) => open?.('eventos', { mes: k }, { title: cap(ymLong(k)) });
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
            ),
            onClick: open ? () => open('eventos') : undefined
          },
          rec
            ? {
                big: (
                  <span title={cap(ymLong(rec))}>
                    {cap(ymLabel(rec, data.year)) + (rec.startsWith(String(data.year)) ? ' ' + data.year : '')}
                  </span>
                ),
                txt: (
                  <>
                    fue el mes con más eventos: <b>{d.months[rec].n}</b>.
                  </>
                ),
                c: 'var(--blue)',
                onClick: open ? () => monthEvents(rec) : undefined
              }
            : null,
          cats[0]
            ? {
                big: cats[0][0],
                txt: `es el tipo más frecuente (${cats[0][1]})${cats[1] ? `, seguido de ${cats[1][0]} (${cats[1][1]})` : ''}.`,
                onClick: open ? () => open('tipos', {}, { mark: cats[0][0] }) : undefined
              }
            : null,
          {
            big: d.repeat + ' de ' + d.nClients,
            txt: 'clientes volvieron a contratar.',
            onClick: open ? () => open('clientes', {}, { repeat: true }) : undefined
          }
        ]}
      />
      <PanelGrid screen='resumen' />
    </>
  );
}

export function ViewEquipos({ d, data, p, k }: { d: StatsBlock; data: StatsPayload; p: string; k: string }) {
  // El uso y la rentabilidad se cuentan con eventos ya realizados
  const used = data.data[(p === 'proximos' ? 'todo' : p) + '|' + k];
  const open = useOpen();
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
                c: 'var(--blue)',
                onClick: open ? () => open('equipos', {}, { mark: top.k, sort: { col: 'uses', dir: 'desc' } }) : undefined
              }
            : null,
          ter
            ? {
                big: <span title={`${int(ter.q)} unidades`}>{ter.q + ' u.'}</span>,
                txt: (
                  <>
                    de <b>{ter.k}</b> se tercerizaron en {ter.ev} eventos. Es el primer candidato a comprar.
                  </>
                ),
                c: 'var(--orange)',
                onClick: open ? () => open('ter', {}, { mark: ter.k }) : undefined
              }
            : null,
          {
            big: pctN(used.unitsUsed, data.stockUnits) + '%',
            txt: `del stock (${int(used.unitsUsed)} de ${int(data.stockUnits)} unidades) salió al menos una vez a un evento.`,
            onClick: open ? () => open('revisar') : undefined
          }
        ]}
      />
      <PanelGrid screen='equipos' />
    </>
  );
}

// "Boda" y lo empresarial por nombre de categoría (sin mayúsculas/tildes)
const findType = (rows: { k: string }[], key: string) => rows.find((r) => categoryKey(r.k).startsWith(key));

export function ViewPlata({ d, onOpenPending }: { d: StatsBlock; onOpenPending: () => void }) {
  const open = useOpen();
  const dayEvents = (i: number) => open?.('eventos', { dow: i }, { title: cap(DIASL[i]) });
  // Anticipación: la ventana muestra la mediana por tipo (el número del cartel)
  const leadEvents = (t?: string) => open?.('anticipacion', {}, t ? { mark: t } : {});
  const tk = d.ticket.filter((t) => !NOT_A_TYPE.has(t.k) && t.k !== 'Alquiler');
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
                big: <Money v={tk[0].avg} />,
                txt: (
                  <>
                    deja en promedio <b>{categoryKey(tk[0].k) === 'boda' ? 'una boda' : tk[0].k}</b>, el tipo de evento que más factura.
                  </>
                ),
                c: 'var(--blue)',
                onClick: open ? () => open('tipos', {}, { mark: tk[0].k, sort: { col: 'avgInc', dir: 'desc' } }) : undefined
              }
            : null,
          wtot
            ? {
                big: pctN(d.wd[topDay], wtot) + '%',
                txt: (
                  <>
                    de los eventos son los <b>{DIASL[topDay]}</b>.
                  </>
                ),
                onClick: open ? () => dayEvents(topDay) : undefined
              }
            : null,
          boda
            ? {
                big: leadText(boda.d),
                txt: `de anticipación reservan las bodas${emp ? `; lo empresarial, ${leadText(emp.d)}` : ''}.`,
                onClick: open ? () => leadEvents(boda.k) : undefined
              }
            : null
        ]}
      />
      {d.pendN ? (
        <section className='callout'>
          <div>
            <span className='big'>
              <Money v={d.pend} />
            </span>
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
      <PanelGrid screen='plata' />
    </>
  );
}
