// Estadísticas: los paneles de una pantalla, en el orden que eligió cada persona,
// con el modo "Personalizar" (cambiar, mover, quitar, agregar, volver al original).
// Sin nada elegido se ve el diseño B tal cual. Guardar = 1 request (lo hace la página).
import React, { useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LAYOUT,
  PANEL_TITLES,
  WIDE_PANELS,
  addPanel,
  availableFor,
  movePanel,
  removePanel,
  replacePanel,
  resolveLayout,
  toSaved,
  isPanelId,
  type PanelId,
  type SavedLayout,
  type Screen
} from '@/utils/stats/statsLayout';
import styles from '@/app/estadisticas/estadisticas.module.css';
import { PANELS } from './panels';

export interface LayoutContextValue {
  layout: SavedLayout | null;
  layoutError?: string; // si no se puede personalizar (usuario sin vincular a STAFF)
  save: (next: SavedLayout) => Promise<void>;
  // El botón "Personalizar" vive en el menú lateral (fuera del diseño B): la página
  // dice si la pantalla está en edición
  editing: boolean;
  setEditing: (on: boolean) => void;
}
export const LayoutCtx = React.createContext<LayoutContextValue | null>(null);

// El contenido de un panel en edición no se puede tocar (no abre ventanas por error)
const inertRef = (on: boolean) => (el: HTMLDivElement | null) => {
  if (!el) return;
  if (on) el.setAttribute('inert', '');
  else el.removeAttribute('inert');
};

export function PanelGrid({ screen }: { screen: Screen }) {
  const ctx = useContext(LayoutCtx);
  const resolved = useMemo(() => resolveLayout(ctx?.layout), [ctx?.layout]);
  const [draft, setDraft] = useState<PanelId[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const editing = !!ctx?.editing;
  // Borrador: arranca en lo guardado y vive solo mientras se edita
  const list = editing ? (draft ?? resolved[screen]) : resolved[screen];
  const avail = availableFor(list);
  const canEdit = !!ctx && !ctx.layoutError;
  useEffect(() => {
    if (!editing) {
      setDraft(null);
      setErr('');
    }
  }, [editing]);

  const cancel = () => ctx?.setEditing(false);
  const done = async () => {
    if (!ctx) return;
    if (!draft) return ctx.setEditing(false); // sin cambios: no hace falta guardar
    setSaving(true);
    setErr('');
    try {
      await ctx.save(toSaved({ ...resolved, [screen]: draft }));
      ctx.setEditing(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {editing ? (
        <div className={styles.editTools}>
          <select
            className={styles.editSelect}
            aria-label='Agregar un gráfico a esta pantalla'
            value=''
            disabled={saving || !avail.length}
            onChange={(e) => isPanelId(e.target.value) && setDraft(addPanel(list, e.target.value))}
          >
            <option value=''>{avail.length ? '+ Agregar gráfico' : 'Ya están todos los gráficos'}</option>
            {avail.map((a) => (
              <option key={a} value={a}>
                {PANEL_TITLES[a]}
              </option>
            ))}
          </select>
          <button type='button' className={styles.act} onClick={() => setDraft([...DEFAULT_LAYOUT[screen]])} disabled={saving}>
            Volver al diseño original
          </button>
          <span className={styles.editSpacer} />
          {err ? (
            <span className={styles.rowErr} role='alert'>
              {err}
            </span>
          ) : null}
          <button type='button' className={styles.act} onClick={cancel} disabled={saving}>
            Cancelar
          </button>
          <button type='button' className='btn' onClick={done} disabled={saving} aria-busy={saving}>
            {saving ? 'Guardando…' : 'Listo'}
          </button>
        </div>
      ) : null}
      {list.length ? (
        <section className='cols'>
          {list.map((id, i) => {
            const Panel = PANELS[id];
            return (
              <div key={id} className={`panel${WIDE_PANELS.has(id) ? ' span' : ''}${editing ? ' ' + styles.editing : ''}`}>
                {editing ? (
                  <div className={styles.editBar}>
                    <select
                      className={styles.editSelect}
                      aria-label={`Cambiar ${PANEL_TITLES[id]} por otro gráfico`}
                      title='Cambiar por otro gráfico'
                      value=''
                      disabled={saving || !avail.length}
                      onChange={(e) => isPanelId(e.target.value) && setDraft(replacePanel(list, i, e.target.value))}
                    >
                      <option value=''>Cambiar…</option>
                      {avail.map((a) => (
                        <option key={a} value={a}>
                          {PANEL_TITLES[a]}
                        </option>
                      ))}
                    </select>
                    <button
                      type='button'
                      className={styles.editIcon}
                      onClick={() => setDraft(movePanel(list, i, -1))}
                      disabled={saving || i === 0}
                      aria-label={`Subir ${PANEL_TITLES[id]}`}
                      title='Mover antes'
                    >
                      ↑
                    </button>
                    <button
                      type='button'
                      className={styles.editIcon}
                      onClick={() => setDraft(movePanel(list, i, 1))}
                      disabled={saving || i === list.length - 1}
                      aria-label={`Bajar ${PANEL_TITLES[id]}`}
                      title='Mover después'
                    >
                      ↓
                    </button>
                    <button
                      type='button'
                      className={styles.editIcon}
                      onClick={() => setDraft(removePanel(list, i))}
                      disabled={saving}
                      aria-label={`Quitar ${PANEL_TITLES[id]}`}
                      title='Quitar de esta pantalla'
                    >
                      ✕
                    </button>
                  </div>
                ) : null}
                <div ref={inertRef(editing)} className={editing ? styles.editDim : styles.panelBody}>
                  <Panel screen={screen} />
                </div>
              </div>
            );
          })}
        </section>
      ) : !editing ? (
        <p className='note'>
          No elegiste gráficos para esta pantalla ·{' '}
          <button type='button' className='vertodo' onClick={() => ctx?.setEditing(true)} disabled={!canEdit} title={ctx?.layoutError}>
            Personalizar
          </button>
        </p>
      ) : (
        <p className='note'>Esta pantalla no tiene gráficos. Agregá alguno con &quot;+ Agregar gráfico&quot;.</p>
      )}
    </>
  );
}
