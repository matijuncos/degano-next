# Estadísticas: detalle completo con lo que entra y lo que sale — diseño

Pedido del usuario (18/12/2026), para Juan. SOLO ADMIN (como todo Estadísticas).
Base: `docs/superpowers/specs/2026-12-15-estadisticas-categorias-design.md` (diseño B, el
que eligió Juan: **siempre fiel a ese diseño**; lo nuevo va en ventanas con su mismo estilo).

## Intención
Juan quiere saber **qué le deja más plata**. Hoy Estadísticas muestra rankings recortados
(los primeros 5–7). El pedido: que **cada gráfico, ranking y dato de "Lo que hay que saber" se
pueda tocar** y abra una ventana con **la lista completa y filtros** (ej. "quién trabajó más:
quiero ver todos", "filtrar el equipo que quiera", "elegir un tipo de evento y ver qué genera
cada evento").

Cada ventana muestra **lo que entra y lo que sale**, y dice siempre **qué gastos se cuentan y
cuáles no**, para que Juan sepa hasta dónde llega el número y pueda afinarlo (pedido explícito).

## Objetivos
- Toda pieza de Estadísticas (Resumen, Equipos, Plata) abre su detalle completo.
- Detalle con filtros, búsqueda y orden por columna; desde un grupo (tipo, cliente, lugar,
  persona, equipo, tercerizado) se baja a **sus eventos**; desde un evento se abre el evento.
- Entra / Sale / Queda con el aviso de qué se cuenta.

## No objetivos
- Cargar costos nuevos (tercerizados, traslados, viáticos, costo de compra de equipos): es otra
  feature. Acá solo se **nombran** como "no contamos".
- Cambiar la pantalla principal de Estadísticas (sus números y su diseño quedan iguales).
- Exportar a Excel/PDF.

## Anti-objetivos (sería un fracaso aunque funcione)
- Mostrar $0 de gasto donde en realidad **no hay datos** (parecería que no costó nada).
- Una "Queda" sin el aviso de qué gastos faltan.
- Recortar listas en silencio (regla "Nunca recortar opciones en silencio").
- Que abrir una ventana espere un request (regla de performance 2) o que un clic no responda.
- Mostrar montos de staff a quien no sea admin.

## Enfoques considerados
- **A. Segundo pedido en paralelo al montar la página (ELEGIDO por el usuario).** La pantalla
  carga como hoy con `/api/stats`; al mismo tiempo se pide `/api/stats/detail` sin esperarlo.
  Las ventanas abren al instante y filtran en el navegador. Costo: 1 request más por visita.
- B. Todo en `/api/stats`: un request, pero la primera carga (hoy ~1,9 s) se vuelve más lenta
  siempre, incluso para mirar solo el resumen.
- C. Un request al abrir cada ventana: ~1 s de espera por clic; va contra la regla de precarga.

## Lo que entra y lo que sale (definiciones)
- **Entra** = presupuestado del evento: total + anexos (`paymentTotal`, la misma cuenta que
  Presupuesto y "Cuánto deja cada tipo"). Se muestra también "cobrado y cargado"
  (`paymentPaid`) como dato secundario en la fila del evento.
- **Sale (staff)**, por persona del evento, la misma cuenta que Cobros (`buildCharges`):
  1. si hay renglón `evento` en `staff_ledger` para ese empleado y evento → ese monto
     (cargado a mano o fijado al pagar);
  2. si no, el monto de sus roles a la fecha del evento (`rolesAmount`, desde
     `ROLE_RATES_START`);
  3. si no hay ninguno → **sin monto** (no es $0).
  Un renglón de un empleado que ya no está en el evento (quedó marcado en Cobros) **también
  cuenta**: es plata que se le debe/pagó por ese evento.
- **Estado del gasto del evento:** `completo` (todos con monto), `parcial` (algunos sin
  monto), `sin datos` (nadie con monto, o sin staff cargado). En la tabla: monto,
  monto + "parcial" o "—".
- **Queda** = Entra − Sale conocido. Con gasto `sin datos` → "—" (no se resta nada ni se
  muestra la Entra como ganancia).
- **Sin presupuesto** (Entra = 0) con gasto: estado "sin presupuesto", Queda "—" (no un
  negativo que parezca pérdida). Tampoco entra en "Queda" de los totales. *(decisión del
  builder, informada al usuario)*
- **Totales y filas agrupadas (opción A, elegida por el usuario 18/12/2026):**
  - **Entra (todos)**: suma de todos los eventos del filtro.
  - Bloque **"Con gastos cargados"** (eventos `completo` o `parcial` y con presupuesto):
    Entra, Sale y Queda **solo de esos eventos**; los `parcial` marcados ("N con gastos a
    medias").
  - "N eventos sin gastos cargados: no entran en Queda".
  - En Tipos/Clientes/Lugares: columna Queda y "queda promedio" calculadas solo con sus
    eventos con gastos (+ "de N" eventos); sin ninguno → "—". Ordenar por Queda deja los
    "—" al final.
- **Eventos futuros:** su gasto (de los roles) es un estimado; se cuentan igual y los totales
  avisan "incluye N eventos que todavía no se hicieron (gasto estimado)". *(decisión del
  builder, informada)*
- **Aviso de qué se cuenta** (siempre visible arriba de la tabla, calculado con el filtro):
  - *Contamos:* pagos al staff por evento (monto de Cobros o de sus roles). Antes del
    1/10/2026 (`LEDGER_START_DAY`) no hay montos: esos eventos van con "—".
  - *No contamos:* equipos tercerizados (**N en estos eventos, sin costo cargado**); fijos
    mensuales y extras del staff (no están atados a un evento); traslados, viáticos y otros
    gastos (no se cargan en la app). Si hay personas sin monto: "**M personas sin monto
    cargado**".
- Ventanas sin gasto propio (Equipos, Tercerizados, Conviene revisar): solo lo que entra,
  con su aviso ("los equipos no tienen costo cargado: se muestra el ingreso estimado a precio
  de lista").

## Ventanas (qué abre cada cosa)
Una sola ventana de detalle (componente reutilizable) con varias "vistas". Todas: búsqueda,
orden por columna (clic en el encabezado), filtros de **Período** y **Eventos/Alquileres**
(arrancan con los de la página; cambiarlos en la ventana no cambia la página) y totales.

| Vista | Filas y columnas | Filtros propios | Al tocar una fila |
|---|---|---|---|
| **Eventos** | cliente, tipo, fecha, entra, sale, queda, tercerizados | tipo, mes, día de la semana | abre el evento |
| **Tipos de evento** | tipo, eventos, entra, promedio, sale, queda, queda promedio, invitados, por invitado | — | Eventos de ese tipo |
| **Clientes** | cliente, eventos, entra, sale, queda | "solo los que volvieron" | Eventos de ese cliente |
| **Lugares** | lugar, eventos, entra, sale, queda | — | Eventos en ese lugar |
| **Staff** | persona, eventos, cobra (sale), sin monto | — | Eventos de esa persona (con su monto y rol) |

Staff se agrupa por `employeeId` (staff viejo de texto libre: por nombre). "Eventos" = eventos
donde figura asignado; los renglones de Cobros de alguien que sacaron del evento suman a su
"cobra" y al gasto del evento, marcados "ya no figura". Nota en la vista: "puede diferir del
ranking principal, que cuenta por nombre". *(decisión del builder, informada)*
| **Equipos** | modelo, unidades, usos, por unidad, entra estimado, entra por unidad | categoría (raíz del árbol de equipos) | Eventos donde estuvo (cantidad de unidades) |
| **Tercerizados** | ítem, unidades, eventos | — | Eventos donde se tercerizó |
| **Conviene revisar** | stock que nunca salió (completo) + bajas del historial (todas) | — | — (bajas: solo lectura) |

**Puntos de entrada** (todo lo que hoy se ve):
- Resumen: insight "eventos en el período" → Eventos; "mes con más eventos" → Eventos de ese
  mes; "tipo más frecuente" → Tipos; "N de M clientes volvieron" → Clientes con "solo los que
  volvieron". "Eventos por mes": el cartel del punto suma "Ver los eventos de <mes>" →
  Eventos de ese mes. Dona "De qué tipo son" (tocar porción o leyenda; "Resto" incluido) →
  Tipos o Eventos de ese tipo. "Clientes que más eventos dieron" → Clientes. "Dónde
  trabajamos" → Lugares. "Quién trabajó más" → Staff.
- Equipos: los 3 insights → Equipos (con ese modelo marcado) / Tercerizados / Equipos;
  "Los que más trabajan" y "Los que más generan" → Equipos (ordenado por usos o por
  ingreso); "Conviene comprar" → Tercerizados; "Conviene revisar" → Conviene revisar.
- Plata: "deja en promedio…" → Tipos ordenado por promedio; "% los <día>" → Eventos de ese
  día; "anticipación" → Eventos con columna anticipación; "Presupuestado por mes" (cartel
  del punto) → Eventos de ese mes; "Cuánto deja cada tipo" → Tipos; "Cuándo se trabaja"
  (tocar un día) → Eventos de ese día; "Con cuánta anticipación reservan" → Eventos de ese
  tipo con columna anticipación. "Falta cobrar" queda como está.
- Cada panel tocable lleva un "Ver todo ›" en el encabezado (para que se entienda que se
  toca) y cada fila de ranking abre directo con esa fila elegida.

**Bajar a los eventos de un grupo** ocurre dentro de la misma ventana, con "‹ Volver a
<vista>" arriba (conserva filtros y scroll de la vista anterior).

## Comportamiento (reglas del proyecto)
- **Clic con respuesta inmediata:** abrir la ventana es instantáneo; abrir un evento muestra
  "Abriendo…" con ruedita en la fila + `setLoadingCursor(true)` antes de `router.push`.
- **Volver atrás** reabre la ventana donde estaba: estado en la URL (`?detalle=<vista>` +
  grupo elegido) y la fila abierta marcada y centrada (`sessionStorage` + `scrollIntoView`),
  igual que "Falta cobrar".
- **Si el detalle todavía no llegó** al abrir una ventana: ruedita con "Cargando el
  detalle…" (nunca "Sin datos" antes de la respuesta). Si falló: mensaje real + "Reintentar".
- **Listas completas**, sin `slice`. Si una lista llega a ser larga se usa el buscador; sin
  paginado (con los datos actuales: 225 eventos en total).
- **Mobile (390 px):** ventana a pantalla completa; filas como tarjetas (como "Falta
  cobrar"); filtros en una fila con scroll horizontal propio o apilados. Medir en
  390/768/900/1100/1440/1920.

## Datos: `GET /api/stats/detail` (withAdminAuth)
Mismo recorte que `/api/stats` (desde `STATS_START`, sin eventos "prueba"). Lecturas en
paralelo (`Promise.all`): eventos (proyección liviana + `staff.employeeId`, `staff.roleIds`,
`staff.employeeName`, `staff.rol`, `equipment._id`, `extraEquipment`, `createdAt`,
`guests`), `staff_ledger` solo `type: 'evento'` sin `source: 'calendar'`, `staff_roles`,
equipos (`name`, `rentalPrice`, `categoryId`), categorías de equipos (raíz), categorías de
eventos, bajas (todas). Respuesta compacta:
- `events[]`: `id, c (cliente), ck (clientKey), t (tipo), kind, d (día AR), fut, inc, paid,
  lugar, lead (días o null), guests, ter (unidades tercerizadas), staff: [{ id, n, rol,
  cost | null }]`, `cost` (suma conocida), `costState`.
- `models[]`: `k, units, price, cat, ev: [[índice de evento, unidades]]` (solo eventos ya
  realizados, como hoy). Agrupado por modelo: no viajan los ~17.000 renglones.
- `terItems[]`: `k, q, ev: [[índice, unidades]]`.
- `parado` y `bajas` completos.
- `ledgerStart`, `rolesStart`.
- Sin teléfonos (`ck` es la clave ya calculada, no el número). `Server-Timing` como `/api/stats`.

La pantalla principal NO usa este endpoint (sigue con `/api/stats` sin cambios).

## Lógica pura (testeada, TDD)
- `src/utils/stats/buildDetail.ts` (servidor): arma `events/models/terItems`; gasto por
  persona con la misma regla que Cobros (reusar `rolesAmount`; NO duplicar la lógica de
  `buildCharges` si se puede reusar), estado del gasto.
- `src/utils/stats/detailViews.ts` (navegador): filtrar, agrupar por vista, totales
  Entra/Sale/Queda, conteos del aviso (tercerizados, personas sin monto, eventos sin datos),
  orden.

## Integración (puntos que se tocan)
- `src/app/estadisticas/page.tsx`: SWR de `/api/stats/detail` al montar (en paralelo,
  `revalidateOnFocus: false`), estado de la ventana en la URL, reapertura al volver.
- `src/components/Stats/views.tsx` y `charts.tsx`: hacer tocables insights, paneles, filas,
  dona, días y puntos del gráfico (accesibles: `button`/teclado).
- Nuevo `src/components/Stats/DetailModal.tsx` (+ estilos en `estadisticas.module.css`,
  mismas clases del diseño B).
- Nuevo `src/app/api/stats/detail/route.ts`.
- Permisos: solo admin (front ya está gateado; endpoint con `withAdminAuth`). Montos de staff
  nunca salen de ese endpoint.
- Datos viejos: sin migración; eventos sin `staff.employeeId` (texto libre viejo) cuentan
  como persona sin monto.
- Performance: 1 request extra en paralelo al cargar; 0 requests al abrir, filtrar o bajar a
  un grupo; 1 navegación al abrir un evento.
- Borrador de Nuevo evento, drawer, PDFs, mis-cobros: no se tocan.

## Queda para el builder
- Forma exacta de los componentes, nombres internos y cómo se reparte el código.
- Diseño visual dentro del estilo B (tipografía, colores y clases existentes).
