// notifications.update de Mantine NO muestra nada si no hay una notificación con
// ese id en pantalla: sin un "Cargando..." antes, el mensaje se perdía.
/** 'update' si ya hay una con ese id (en pantalla o en cola); si no, 'show'. */
export function notifyMode(current: Array<{ id?: string }>, id: string): 'show' | 'update' {
  return current.some((n) => n.id === id) ? 'update' : 'show';
}

/** Tipos de notify que son error (rojo, "Operación errónea"). */
export function isErrorNotice(type: string | undefined): boolean {
  return type === 'defaultError' || type === 'error';
}
