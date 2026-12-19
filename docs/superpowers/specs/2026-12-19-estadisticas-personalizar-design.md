# Estadísticas: personalizar qué gráficos ve cada pantalla + Rentabilidad por mes

Fecha: 19/12/2026 · Rama: `feat/estadisticas-categorias` · Estado: diseño para aprobar

## Intención

Juan (admin) va a querer ver en cada pantalla de Estadísticas los gráficos que le sirven. Por ejemplo, en Resumen podría reemplazar "Dónde trabajamos" por "Presupuestado por mes". El usuario lo anticipa porque lo conoce; Juan todavía no lo pidió. Se suma **un solo gráfico nuevo**: **Rentabilidad por mes**, ligado a su objetivo de saber "qué le deja más plata".

## Objetivos / no objetivos / anti-objetivos

- **Objetivos:** sacar, agregar y reordenar paneles en cada pantalla (Resumen, Equipos, Plata y temporada) eligiendo de un catálogo con todos los gráficos existentes más Rentabilidad por mes. Volver al diseño original con un botón. La elección es por persona y se ve igual en compu y celular.
- **No objetivos:** cambiar cómo se dibuja un gráfico (barras/torta/línea; el "nivel 2" quedó descartado). Personalizar los números de arriba (Insights), el cartel "Falta cobrar" o el menú lateral. Agregar otros gráficos nuevos (descartado explícitamente: "staff por tipo de evento").
- **Anti-objetivos:**
  - Que sin personalizar algo se vea distinto al diseño B: el layout por defecto es **exactamente** el de hoy.
  - Huecos o paneles pisados en algún ancho.
  - Requests extra para mostrar la pantalla.

## Enfoques considerados

- **A. Modo "Personalizar" en cada pantalla (ELEGIDO por el usuario).** Un botón pone la pantalla en edición. Cada panel muestra Cambiar ▾ / ↑ / ↓ / ✕, y abajo aparecen "+ Agregar gráfico", "Volver al diseño original", "Cancelar" y "Listo". Es lo más flexible y queda donde Juan mira; requiere más interfaz.
- B. Solo "Cambiar por…" en lugares fijos. Es más simple, pero no permite sacar ni agregar.
- C. Pantalla nueva "Mi tablero". No toca el diseño B, pero es una pantalla más y los cambios no quedan donde él mira.

## Decisiones

### Catálogo (12 paneles, ids estables)

| id | Panel actual | Pantalla por defecto | Ancho |
|---|---|---|---|
| `eventosMes` | Eventos por mes | Resumen | completo |
| `tipos` | De qué tipo son | Resumen | normal |
| `clientes` | Clientes que más eventos dieron | Resumen | normal |
| `lugares` | Dónde trabajamos | Resumen | normal |
| `staff` | Quién trabajó más | Resumen | normal |
| `masUsados` | Los que más trabajan | Equipos | normal |
| `masGeneran` | Los que más generan (estimado) | Equipos | normal |
| `comprar` | Conviene comprar | Equipos | normal |
| `revisar` | Conviene revisar | Equipos | normal |
| `presupuestadoMes` | Presupuestado por mes | Plata | completo |
| `cuantoDeja` | Cuánto deja cada tipo | Plata | normal |
| `cuando` | Cuándo se trabaja (día de la semana + anticipación) | Plata | normal |
| `rentabilidadMes` | **Rentabilidad por mes (nuevo)** | ninguna (se agrega a mano) | completo |

- **Por defecto:** cada pantalla con sus paneles de hoy, en el orden de hoy. Rentabilidad por mes no aparece en ninguna hasta que Juan la agregue.
- **Un panel se puede poner en cualquier pantalla,** también en más de una a la vez, pero no dos veces en la misma.
- **Cada panel se comporta igual en cualquier pantalla:** mismos datos, mismo "Ver todo ›" y mismos clics a la ventana de detalle, que siguen el filtro de período y tipo de la página.
- **Paneles de Equipos fuera de su pantalla:** en "Próximos" muestran dentro del panel la misma aclaración que hoy está arriba de Equipos ("se cuenta con eventos realizados: se muestra todo el período").
- **Paneles de ancho completo:** van siempre a todo el ancho. Los normales se acomodan de a dos, y si uno queda solo ocupa la fila entera (`.cols` ya lo hace con flex; hay que verificarlo en los 6 anchos).
- **Pantalla sin paneles:** se permite. Quedan los números de arriba y, en modo edición, "+ Agregar gráfico". Fuera de edición se muestra una línea tenue: "No elegiste gráficos para esta pantalla · Personalizar".

### Modo edición (UI)

- **Botón "Personalizar esta pantalla":** va en el **menú lateral**, encima de "Administrar tipos de evento", donde ya van los agregados al diseño B. Cambió durante la revisión: arriba de los paneles sumaba ~28 px de alto y la pantalla sin personalizar tiene que quedar idéntica al diseño B. Si no se puede personalizar, el motivo se ve como texto debajo del botón, no solo en `title` (en el celular no hay mouse). Al tocarlo, la pantalla entra en edición.
- **Cada panel en edición** se ve con un borde punteado y una barra arriba: nombre del panel + **Cambiar ▾** (lista de los paneles del catálogo que no están en esa pantalla) + **↑ ↓** (mover) + **✕** (quitar). El contenido del panel queda atenuado y sin clics, para no abrir la ventana de detalle por error.
  - Para reordenar uso **flechas en vez de arrastrar** (mi decisión): funcionan con el dedo en 390 px y con teclado.
- **Arriba de los paneles** (pedido del usuario, 19/12): **+ Agregar gráfico** (misma lista; el gráfico se agrega al principio para que quede a la vista), **Volver al diseño original** (solo esa pantalla), **Cancelar** (descarta los cambios) y **Listo** (guarda).
- **Listo:** el botón muestra `loading` hasta que el servidor responde. Si sale bien se sale de edición; si falla se queda en edición con el mensaje real del servidor (se valida `res.ok`).
- **Salir de la página con cambios sin guardar:** se descartan, sin aviso (mi decisión: es una preferencia visual, no un dato).
- **En edición se pueden cambiar período y tipo** (el filtro de arriba). Cambiar de pantalla en el menú lateral sale de edición y descarta los cambios de esa pantalla.
- La barra del panel en edición entra en una línea a 390 px. Solo lleva los controles: el nombre del panel ya se ve debajo, en el contenido atenuado, y repetirlo duplicaba el título. Los botones lo nombran en `aria-label`.

### Guardado

- **Colección nueva `stats_layouts`:** `{ employeeId (ObjectId, único), layout: { resumen: string[], equipos: string[], plata: string[] }, updatedAt }`. Uso una colección aparte en vez de un campo en `employees` (mi decisión) para no tocar los POST/PUT/projections de STAFF: el formulario de STAFF podría pisar el campo con una copia vieja.
- **Identidad:** `resolveEmployee(db, user)`, sin adivinar nunca (regla 4). Si falla, `GET /api/stats` devuelve `layout: null` + `layoutError` (mensaje de `RESOLVE_MESSAGES`), y "Personalizar" aparece deshabilitado con ese texto en `title`.
- **Lectura:** sin requests extra. `GET /api/stats` busca el layout dentro del mismo `Promise.all` y lo devuelve como `layout` (o `null` = por defecto).
- **Escritura:** `PUT /api/stats/layout` con `withAdminAuth`, que recibe `{ layout }` completo con las 3 pantallas. Cada pantalla es un array o `null` = "diseño original" (decisión mía: así, si un día cambia el default, quien no tocó esa pantalla lo ve). "Volver al diseño original" manda `null`, y el front también manda `null` cuando la lista queda igual al default. Validación estricta:
  - exactamente esas 3 claves, cada una `null` o un array de ids del catálogo, sin repetidos dentro de la misma pantalla;
  - largo máximo = tamaño del catálogo;
  - si algo no cumple → 400 con mensaje claro (no se descarta en silencio).
  
  Responde `{ layout }`, y el front actualiza la caché con `mutate(STATS_KEY, {...data, layout}, { revalidate: false })`: 1 request al guardar, 0 para volver a mostrar.
- **Al leer, los ids desconocidos se ignoran** (por ejemplo, si un día se retira un panel). Una pantalla que falta en el documento guardado usa su default.
- **Unificación de STAFF** (regla 4, entrada de directorio → registro de STAFF): se agrega `stats_layouts` a las referencias que se migran. Si el registro de STAFF ya tiene layout, gana el suyo y se borra el de la entrada de directorio.

### Rentabilidad por mes (panel nuevo)

- **Datos:** salen del detalle (`/api/stats/detail`), que ya se pide en paralelo, así que no suma requests. Se arma con una función pura nueva, `monthlyProfit(pl, f)` en `src/utils/stats/detailViews.ts`, testeada. Usa los eventos de `filterEvents(pl, {p, k})` agrupados por mes (`d.slice(0,7)`) **sobre los mismos meses del eje que los otros gráficos** (`Object.keys(d.months)` del `StatsBlock`, que se le pasan; decisión mía: así los ejes coinciden y un mes sin eventos aparece en 0), y por mes calcula `n` (eventos), `withCost` (los que tienen gastos cargados), `inc`, `cost` y `queda`.
- **Regla de cuenta:** opción A, la misma de la ventana de detalle. Entra, Sale y Queda solo cuentan eventos con gastos cargados (`completo`/`parcial`); los demás se cuentan aparte, en "n".
- **Cómo se ve:** igual que los otros "por mes" del diseño B. Es una línea con lo que **Queda** por mes, hecha con `LineChart` (adaptarlo si hace falta para recibir meses que no sean `StatsBlock`; los valores negativos tienen que dibujarse bien, con el 0 visible).
  - Subtítulo: "Entra $X · Sale (staff) $Y · Queda $Z · con gastos cargados: N de M eventos".
  - Tooltip por mes: "<Mes>: queda $Z (entra $X − sale $Y) · N de M eventos con gastos".
  - Mes sin ningún evento con gastos: valor 0, dibujado con un punto gris hueco y con la leyenda "Sin gastos cargados (no es $0)". El tooltip lo dice ("ningún evento con gastos cargados").
- **"Próximos" (decisión mía):** se respeta el filtro, porque los eventos futuros sí tienen gasto estimado por los roles del staff (regla de Cobros desde el 1/10/2026). El subtítulo dice "estimado" y el tooltip marca los meses futuros como estimados. No se cambia a lo realizado como hace Equipos.
- **Aviso fijo en el panel:** "Solo cuenta eventos con montos de staff cargados en Cobros. Los demás no entran en la cuenta." (es el pedido de Juan: saber qué se cuenta como salida).
- **Clics:** "Ver todo ›" abre la ventana `eventos` (que ya muestra Entra/Sale/Queda). Tocar un mes abre `eventos` filtrado por ese mes, como los otros gráficos por mes.
- **Mientras carga el detalle:** placeholder con el brillo de carga que ya existe (nunca "sin datos" antes de tiempo). Si el detalle falla, se muestra su error dentro del panel.

## Puntos de integración

- **Dónde se muestra:** solo `/estadisticas` (admin). La tarjeta de Estadísticas en Home no cambia.
- **Permisos:** todo es solo admin, igual que Estadísticas (`withAdminAuth` en el PUT; el GET ya lo tiene). La preferencia es de cada persona, y ningún otro endpoint la devuelve.
- **Ventana de detalle y "volver atrás":** no cambian. El estado `?detalle=` sigue igual; el modo edición no va en la URL.
- **Borrador de Nuevo evento, PDFs, drawer, mis-cobros:** no aplican.
- **Projections:** la colección es nueva y solo la lee `/api/stats`.
- **Datos viejos:** no hay; sin documento = diseño B.
- **Mobile y anchos:** medir en los 6 anchos el modo normal y el de edición, con paneles sueltos, una pantalla con 1 panel, otra con todos y Rentabilidad agregada.
- **Performance:**
  - Mostrar: 0 requests extra (el layout viaja con `/api/stats`; Rentabilidad usa el detalle que ya se pide).
  - Guardar: 1 request (PUT) con `loading` en "Listo".
  - Entrar y salir de edición: 0 requests.

## Qué queda para quien lo construya

- **Cómo separar los paneles de `views.tsx`:** por ejemplo, un registro `id → componente` que recibe `{ d, data, p, k, detail }`. La idea es que cada pantalla renderice su lista y que los Insights sigan en cada vista.
- **El texto exacto de los botones** y los íconos (Tabler).
- **Cómo adaptar `LineChart`** para Rentabilidad sin cambiar cómo se ven los dos gráficos actuales.
