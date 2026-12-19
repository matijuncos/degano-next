# Saldar total (pago de la totalidad de un evento) — diseño corto

Pedido de Juan (18/12/2026), aprobado por el usuario. SOLO ADMIN (regla "Pagos = solo admin").

## Qué y por qué
"Falta cobrar" en Estadísticas da un número enorme porque muchos eventos cobrados nunca
se cargaron como pagados. Juan quiere saldarlos de un clic: desde la ventana "Falta cobrar"
(yendo evento por evento) y desde la pestaña Presupuesto del evento.

## Comportamiento
- Botón **"Saldar total"** (mismo nombre en los dos lugares; no "Cancelar…" para no
  confundir con el botón Cancelar de las confirmaciones). Solo si falta plata.
- Confirmación con el monto y la fecha del pago (hoy AR, editable).
- Agrega UN pago en `payment.subsequentPayments` por **lo que falta** (total + anexos −
  adelanto − pagos), concepto "Saldo total", `kind: 'saldo'`. Es un pago común: se edita o
  borra como cualquier otro.
- **"Pagado total" (`payment.totalPayed`) lo calcula SIEMPRE el servidor** al guardar pagos:
  `total > 0 && falta <= 0`. Si después se agrega un anexo o se borra el pago, vuelve solo a
  pendiente.
- **Ventana Falta cobrar:** la fila queda apagada con "Pagado" + **"Deshacer"** (sin límite de
  tiempo, mientras la ventana siga abierta; cerrada, ya no). El total de la ventana se
  actualiza al instante; la pantalla de atrás se vuelve a pedir al cerrar si hubo cambios
  (1 request).
- **Presupuesto:** botón junto a "Agregar pago"; el pago aparece en la lista (deshacer = tachito).

## Seguridad de los datos (revisión de los guardados)
Hallazgos: Presupuesto (`EditablePayments`), Spotify y la tabla de Equipamiento mandan una
copia del evento entero (incluido `payment`) y `updateEvent` reemplaza `payment` completo:
una copia vieja borraría un pago (ya puede pasar hoy al guardar equipos después de un pago).

- **Versión de los pagos `paymentRev`** (número; sin campo = 0). Toda escritura de `payment`
  la exige y la sube en 1, de forma atómica (filtro por la versión en el update):
  - `updateEvent`: `payment` **sin** `paymentRev` → se ignora `payment` (viene de otra
    sección) y se guarda el resto. Con versión distinta a la guardada → 409 "Los pagos
    cambiaron mientras tanto" (Presupuesto recarga el evento).
  - `postEvent`: guarda `totalPayed` calculado (sin versión: arranca en 0).
- **Endpoint nuevo `POST /api/eventPayments`** (`withAdminAuth`):
  - `{ action: 'settle', eventId, expected, date, paymentRev }`: el servidor calcula lo que falta
    con lo guardado; si no coincide con `expected` o cambió la versión → 409 y no escribe.
  - `{ action: 'undo', eventId, paymentId, paymentRev }`: saca SOLO un pago `kind: 'saldo'` con
    ese id; misma protección de versión.
  - Devuelve `{ payment, paymentRev, paymentId }`.
- Presupuesto y Spotify pasan a mandar solo `_id` + lo que cambian (regla 10).
- Lógica pura en `src/utils/eventPayment.ts` (testeada), usada por Presupuesto, Estadísticas
  y el servidor (una sola cuenta).

## Integración
- Estadísticas: pendiente = falta > 0 y sin "pagado total" (misma función; la marca la calcula el
  servidor, así que un anexo nuevo lo vuelve a pendiente; un evento viejo marcado a mano se respeta — hoy hay 0). PDF de pagos ("Pagado total: Sí/No"),
  Recibo y drawer leen los pagos como siempre (el saldo es un pago más).
- `getEvent` ya devuelve el evento completo al admin (`paymentRev` incluido).
- Mobile: la ventana ya es pantalla completa en celular; botones con texto corto.
- Performance: saldar/deshacer = 1 request cada uno; 0 requests para abrir la confirmación.
- Datos viejos: sin migración (sin `paymentRev` = 0; `totalPayed` se recalcula al próximo
  guardado de pagos).

- Presupuesto guarda cada cambio como una operación (agregar este pago, cambiar los anexos…):
  si hay conflicto de versión, trae lo último y la vuelve a aplicar encima una vez
  (`utils/eventPaymentSave`); lo tipeado no se pierde si falla.
- Un cuerpo con `payment` junto con otros campos del evento (copia entera) ignora los pagos
  aunque traiga versión. La tabla de Equipamiento además ya no los manda.
- Saldo guardado como entero hacia arriba (los montos no llevan centavos). Fecha futura → 400.

## Fuera de alcance (informado)
- La tabla de Equipamiento sigue mandando una copia del evento para el resto de los campos
  (los pagos quedan protegidos por `paymentRev`).
