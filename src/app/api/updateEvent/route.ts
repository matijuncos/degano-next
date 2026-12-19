import { planPaymentWrite, revFilter } from '@/utils/eventPayment';
import { MongoClient, ObjectId } from 'mongodb'; // Import ObjectId
import type { NextApiResponse } from 'next';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { NextResponse } from 'next/server';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { withoutFileFields } from '@/utils/eventScope';
import { sanitizeStaffRoleIds } from '@/utils/staffRoles';
import { withRealStaffNames } from '@/lib/eventStaffServer';
import { createHistoryEntries } from '@/utils/equipmentHistoryUtils';
import { releaseEquipmentFromEvent } from '@/lib/equipmentRelease';
import { NewEquipment } from '@/components/equipmentStockTable/types';
import { normalizeMapsUrl, MAPS_URL_ERROR } from '@/utils/mapsUtils';
import { getPermissions } from '@/utils/roleUtils';
import { withRealEquipmentPrices } from '@/lib/equipmentPriceGuard';
import { sanitizeEventForRole } from '@/lib/sanitizeEvent';
import { checkBookingConflicts } from '@/lib/bookingGuard';
import { eventKindOf, sanitizeKindUpdate } from '@/utils/eventKind';
import { withoutCategoryItems } from '@/utils/categoryItemGuard';
import { categoryIdsAmong } from '@/lib/categoryItemGuardServer';
import { reservationStart } from '@/utils/reservationRange';
import { ClientInput, isNewExtraClient, isObfuscatedPhone, planClient } from '@/utils/clientGuard';
import { lugarChangeNeedsCheck, venueNotLoadedError } from '@/utils/venues';
import { loadClientLookup, venueIsLoaded, insertClient } from '@/lib/eventClientsServer';
import { resolveCategoryUpdate } from '@/utils/eventCategories';
import { listCategories } from '@/lib/eventCategoriesServer';
import { refreshReservationTypes } from '@/lib/eventTypeLabels';
import { sumRentalPrice } from '@/utils/equipmentPrices';
import { bookingConflictMessage } from '@/utils/equipmentSuggestions';
import {
  stripServerOnlyFields,
  validateResolutions,
  applyLocalResolutions,
  pruneResolutions,
  resolutionErrorMessage,
  reservationUpdateHistory,
  otherEventOps,
  unresolvedAfter,
  NoticeChange,
  ConflictResolution,
  DateConflict
} from '@/utils/dateChangeConflicts';
import {
  loadConflictReport,
  prepareOtherEventChange,
  applyOtherEventChange,
  type OtherEventChangePlan,
  releaseStaleUse,
  ConflictChangedError
} from '@/lib/dateConflictsServer';

const conflictText = (conflicts: DateConflict[]) =>
  bookingConflictMessage(conflicts.map((c) => ({ name: c.name, code: c.code, busyWith: c.busyWith })));

// Solo admin y manager pueden editar eventos
// Los pagos cambiaron mientras tanto (otra pestaña, otro admin, "Saldar total"):
// no se pisa nada. Con `event` = se guardó el resto y vuelve el evento actual.
const paymentConflict = (event?: any) =>
  NextResponse.json(
    { error: 'Los pagos de este evento cambiaron mientras tanto. Se recargó la información: revisalo y volvé a intentar.', code: 'payment_conflict', ...(event ? { event } : {}) },
    { status: 409 }
  );

export const PUT = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const typedClientPromise: Promise<MongoClient> =
      clientPromise as Promise<MongoClient>;
    const client = await typedClientPromise;
    // `conflictResolutions` (lo elegido en la ventana de choques) y
    // `markNoticeSeen` (botón "Visto" de un aviso) no se guardan tal cual; los
    // avisos (`equipmentChangeNotices`) solo los escribe el servidor.
    const {
      conflictResolutions,
      markNoticeSeen,
      paymentRev: sentPaymentRev,
      ...body
    }: { conflictResolutions?: ConflictResolution[]; markNoticeSeen?: string; paymentRev?: unknown; [k: string]: any } =
      // Las listas de archivos y la carpeta cambian solo por /api/eventFiles: una
      // copia vieja del evento ({...selectedEvent, ...}) no pisa una subida
      withoutFileFields(stripServerOnlyFields(await req.json()));
    const db = client.db(DB_NAME);
    const eventId = body._id;
    // Una categoría nunca se guarda como equipo (pasaba al tocar una subcategoría
    // en la tabla de Equipamiento). Antes de todo: el diff de equipos usa esto.
    if (Array.isArray(body.equipment)) {
      body.equipment = withoutCategoryItems(body.equipment, await categoryIdsAmong(db, body.equipment)).equipment;
      // `nearWith` (aviso de eventos a menos de 6 h) es solo para mostrar: no se guarda
      body.equipment = body.equipment.map(({ nearWith: _near, ...e }: any) => e);
    }
    let eventEquipment = body.equipment;
    delete body._id;

    console.log('=== UPDATE EVENT CALLED ===');
    console.log('Event ID:', eventId);
    console.log('Equipment in body:', eventEquipment?.length || 0, 'items');
    console.log('Nueva fecha:', body.date);
    console.log('Nueva fecha fin:', body.endDate);

    // Obtener evento antiguo para comparar equipos (y la lista de categorías en
    // paralelo, solo si el cuerpo trae una categoría)
    const wantsCategory = typeof body.categoryId === 'string' && !!body.categoryId;
    const [oldEvent, categoryList] = await Promise.all([
      db.collection('events').findOne({ _id: new ObjectId(eventId) }),
      wantsCategory ? listCategories(db) : Promise.resolve([])
    ]);

    // Preparar datos para actualizar. El tipo (evento / alquiler) queda fijo una
    // vez creado, y un alquiler no guarda Show, Música, Timing ni Archivos.
    const { createdAt, updatedAt, ...rawUpdateData } = body;
    const updateData: any = sanitizeKindUpdate(rawUpdateData, eventKindOf(oldEvent));
    delete updateData.paymentRev;

    // PAGOS (utils/eventPayment): se guardan solo con su versión (Presupuesto).
    // Sin versión = copia del evento de otra sección → se ignoran (una copia vieja
    // nunca borra un pago). Versión vieja → 409 ANTES de cualquier efecto.
    // "Pagado total" lo calcula el servidor. Solo admin.
    let paymentRevGuard: number | null = null;
    if ('payment' in updateData) {
      const plan = getPermissions(context.role).canViewPayments
        ? planPaymentWrite({ ...updateData, paymentRev: sentPaymentRev }, oldEvent)
        : ({ action: 'ignore' } as const);
      if (plan.action === 'conflict') return paymentConflict();
      if (plan.action === 'write') {
        updateData.payment = plan.payment;
        updateData.paymentRev = plan.nextRev;
        paymentRevGuard = plan.expectedRev;
      } else {
        delete updateData.payment;
      }
    }

    // CATEGORÍA (utils/eventCategories): solo si viene `categoryId`; el `type` sale
    // de su nombre. Un `type` suelto no pisa el de una categoría ya elegida.
    if (typeof updateData.categoryId !== 'string' || !updateData.categoryId) delete updateData.categoryId;
    const categoryUpdate = resolveCategoryUpdate(
      updateData,
      oldEvent as { categoryId?: string } | null,
      categoryList,
      { required: false }
    );
    if (!categoryUpdate.ok) return NextResponse.json({ error: categoryUpdate.error }, { status: 400 });
    if (categoryUpdate.dropType) {
      delete updateData.type;
      // las reservas de equipos usan body.type: queda el nombre guardado
      if ('type' in body) body.type = oldEvent?.type;
    }
    Object.assign(updateData, categoryUpdate.set);
    Object.assign(body, categoryUpdate.set);

    // Link de Google Maps del lugar: normalizar si viene, rechazar si no es de Maps
    if ('venueMapsUrl' in updateData) {
      const venueMapsUrl = normalizeMapsUrl(updateData.venueMapsUrl);
      if (venueMapsUrl === null) {
        return NextResponse.json({ error: MAPS_URL_ERROR }, { status: 400 });
      }
      updateData.venueMapsUrl = venueMapsUrl;
    }
    // Roles del staff (catálogo): solo ids válidos
    if ('staff' in updateData) updateData.staff = sanitizeStaffRoleIds(updateData.staff);
    // Staff: el nombre sale de STAFF según el employeeId (Cobros cuenta por id):
    // nunca queda un nombre que apunta a otra persona
    if ('staff' in updateData) updateData.staff = await withRealStaffNames(db, updateData.staff);

    // GUARD teléfonos: nunca persistir un teléfono ofuscado ('****'). Si un rol
    // sin permiso para ver teléfonos edita el evento, el phoneNumber llega como
    // '****'; restauramos el real (del evento viejo, o del cliente referenciado)
    // para no corromper el dato. Aplica a cliente principal y clientes extra.
    const perms = getPermissions(context.role);

    // LUGAR: quien no puede cargar lugares solo elige uno con ficha. Solo se
    // controla si el cuerpo CAMBIA el lugar (un evento viejo con un lugar sin
    // ficha se sigue pudiendo editar).
    if (
      !perms.canCreateSalons &&
      lugarChangeNeedsCheck(updateData, oldEvent?.lugar) &&
      !(await venueIsLoaded(db, updateData.lugar))
    ) {
      return NextResponse.json({ error: venueNotLoadedError(String(updateData.lugar || '')) }, { status: 403 });
    }

    // CLIENTES EXTRA NUEVOS en el evento (los que no estaban): solo existentes
    // para quien no puede cargar clientes; el admin los carga en `clients`.
    const oldExtras: ClientInput[] = Array.isArray(oldEvent?.extraClients) ? oldEvent!.extraClients : [];
    if (Array.isArray(updateData.extraClients)) {
      const newInputs: ClientInput[] = updateData.extraClients.filter((ec: any) => isNewExtraClient(ec, oldExtras));
      if (newInputs.length) {
        const lookup = await loadClientLookup(db, newInputs);
        const clientPerms = { canCreate: perms.canCreateClients, canViewPhones: perms.canViewClientPhones };
        const plans = new Map(
          newInputs.map((ec) => [ec, planClient(ec, lookup, clientPerms, { updateExisting: false })] as const)
        );
        for (const p of plans.values()) {
          if (!p.ok) return NextResponse.json({ error: p.error }, { status: 403 });
        }
        updateData.extraClients = await Promise.all(
          updateData.extraClients.map(async (ec: any) => {
            const p = plans.get(ec);
            if (!p || !p.ok) return ec;
            if (!p.insert) return p.client;
            const id = new ObjectId().toString();
            await insertClient(db, id, p.client);
            return { ...p.client, _id: id };
          })
        );
      }
    }

    if (isObfuscatedPhone(updateData.phoneNumber)) {
      updateData.phoneNumber = oldEvent?.phoneNumber ?? '';
    }

    if (Array.isArray(updateData.extraClients)) {
      updateData.extraClients = await Promise.all(
        updateData.extraClients.map(async (ec: any) => {
          if (!isObfuscatedPhone(ec?.phoneNumber)) return ec;
          // 1) restaurar desde el mismo extra client del evento viejo (por _id)
          const match = Array.isArray(oldEvent?.extraClients)
            ? oldEvent!.extraClients.find(
                (e: any) => e?._id && ec?._id && String(e._id) === String(ec._id)
              )
            : null;
          if (match) return { ...ec, phoneNumber: match.phoneNumber ?? '' };
          // 2) si referencia un cliente existente, tomar el teléfono real
          if (ec?._id) {
            try {
              const realClient = await db
                .collection('clients')
                .findOne({ _id: new ObjectId(String(ec._id)) });
              if (realClient) {
                return { ...ec, phoneNumber: realClient.phoneNumber ?? '' };
              }
            } catch {
              /* _id no es ObjectId válido; caemos al default */
            }
          }
          // 3) sin forma de resolverlo → no persistir '****'
          return { ...ec, phoneNumber: '' };
        })
      );
    }

    // Rango de la RESERVA de equipos (arranca con la llegada del equipamiento si
    // corresponde, ver utils/reservationRange). Con cuerpos parciales se completa
    // con lo guardado.
    const mergedForRange: any = { ...(oldEvent || {}), ...body };
    const newResStart = reservationStart(mergedForRange);
    const newResEnd = new Date(mergedForRange.endDate);
    const rangeChanged =
      !!oldEvent &&
      Number.isFinite(newResStart.getTime()) &&
      Number.isFinite(newResEnd.getTime()) &&
      (reservationStart(oldEvent as any).getTime() !== newResStart.getTime() ||
        +new Date(oldEvent.endDate as any) !== newResEnd.getTime());
    // Choques al cambiar el RANGO: el 409 trae los datos para la ventana
    // (`DateConflictModal`), sin requests extra para abrirla.
    const applied: (NoticeChange & { otherEventId: string; otherEventName: string })[] = [];
    const rangeConflictResponse = async (equipmentIds: string[], error?: string) => {
      const conflicts = await loadConflictReport(db, {
        eventId: String(eventId),
        start: newResStart,
        end: newResEnd,
        eventEquipmentIds: equipmentIds
      });
      if (!conflicts.length) return null;
      return NextResponse.json(
        { error: error || conflictText(conflicts), conflicts, ...(applied.length ? { applied } : {}) },
        { status: 409 }
      );
    };

    // Lo elegido en la ventana: se revalida TODO contra la base y se aplica
    // (primero en los otros eventos, después en este) antes del guard normal.
    if (Array.isArray(conflictResolutions) && conflictResolutions.length && rangeChanged) {
      const baseEquipment: any[] = Array.isArray(body.equipment) ? body.equipment : oldEvent?.equipment || [];
      const baseExtra: any[] = Array.isArray(body.extraEquipment) ? body.extraEquipment : oldEvent?.extraEquipment || [];
      const baseIds = baseEquipment.map((e: any) => String(e._id));
      const report = await loadConflictReport(db, {
        eventId: String(eventId),
        start: newResStart,
        end: newResEnd,
        eventEquipmentIds: baseIds
      });
      // Lo elegido para equipos que ya no chocan se descarta (ej. movieron el
      // otro evento mientras se elegía); si no queda nada, sigue el guardado normal
      const resolutions = pruneResolutions(report, conflictResolutions);
      const resolutionErrors = resolutions.length ? validateResolutions(report, resolutions) : [];
      if (resolutionErrors.length) {
        return NextResponse.json(
          { error: resolutionErrorMessage(resolutionErrors), conflicts: report },
          { status: 409 }
        );
      }
      if (resolutions.length) {
        const fromEventName = mergedForRange.type || mergedForRange.name || 'otro evento';
        const byName = context.user?.name || context.user?.email || '';
        const changedResponse = async () =>
          (await rangeConflictResponse(baseIds, 'Los equipos cambiaron mientras elegías. Revisá de nuevo.')) ||
          NextResponse.json({ error: 'Los equipos cambiaron mientras elegías. Revisá de nuevo.', conflicts: [] }, { status: 409 });

        // Cómo queda ESTE evento (unidades nuevas leídas de la base, con precio)
        const toIds = resolutions.flatMap((r) => (r.action === 'replaceHere' ? [String(r.toId)] : []));
        const units = toIds.length
          ? await db
              .collection('equipment')
              .find(
                { _id: { $in: toIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id)) } },
                { projection: { history: 0 } }
              )
              .toArray()
          : [];
        const local = applyLocalResolutions(
          baseEquipment,
          baseExtra,
          resolutions,
          new Map(units.map((u: any) => [String(u._id), u]))
        );

        // Todo se verifica ANTES de escribir en otro evento: (1) que con lo elegido
        // este evento ya no choque con nada más, (2) que cada cambio en otro evento
        // siga valiendo. Si algo no cierra → 409 y no se toca ningún evento.
        const pre = await loadConflictReport(db, {
          eventId: String(eventId),
          start: newResStart,
          end: newResEnd,
          eventEquipmentIds: local.equipment.map((e: any) => String(e._id))
        });
        if (unresolvedAfter(pre, resolutions).length) return changedResponse();
        let plans: OtherEventChangePlan[];
        try {
          plans = await Promise.all(
            Array.from(otherEventOps(resolutions).entries()).map(([otherEventId, ops]) =>
              prepareOtherEventChange(db, {
                otherEventId,
                ops,
                fromEventId: String(eventId),
                fromEventName,
                userSub: context.user?.sub,
                byName
              })
            )
          );
        } catch (err) {
          if (!(err instanceof ConflictChangedError)) throw err;
          return changedResponse();
        }

        // Recién ahora se escribe: otros eventos (UN aviso por evento) y reservas sobrantes
        try {
          for (const plan of plans) {
            const otherEventId = plan.args.otherEventId;
            const changes = await applyOtherEventChange(db, plan);
            const otherEventName =
              report.find((c) => c.busyWith[0]?.eventId === otherEventId)?.busyWith[0]?.eventName || '';
            applied.push(...changes.map((c) => ({ otherEventId, otherEventName, ...c })));
          }
          for (const r of resolutions) {
            if (r.action === 'releaseOrphan') {
              await releaseStaleUse(db, { equipmentId: r.equipmentId, orphanEventId: r.orphanEventId, userSub: context.user?.sub });
            }
          }
        } catch (err) {
          if (!(err instanceof ConflictChangedError)) throw err;
          const res = await rangeConflictResponse(baseIds, 'Los equipos cambiaron mientras elegías. Revisá de nuevo.');
          if (res) return res;
        }

        // El cuerpo queda completo para que corra el diff normal de equipos
        // (reservas + historial de agregados/quitados), aunque haya llegado parcial
        for (const k of ['date', 'endDate', 'type', 'name', 'lugar', 'fullName']) {
          if (!(k in body)) body[k] = mergedForRange[k];
        }
        body.equipment = local.equipment;
        body.extraEquipment = local.extraEquipment;
        eventEquipment = local.equipment;
        Object.assign(updateData, {
          date: body.date,
          endDate: body.endDate,
          equipment: local.equipment,
          extraEquipment: local.extraEquipment,
          equipmentPrice: sumRentalPrice(local.equipment)
        });
      }
    }

    const fullEquipmentBody = Array.isArray(eventEquipment) && !!body.date && !!body.endDate;

    // GUARD doble asignación: los equipos NUEVOS del evento (o todos, si
    // cambió el rango de la reserva) no pueden estar reservados por otro evento
    // en esas fechas. Se valida ANTES de escribir nada.
    if (fullEquipmentBody) {
      if (rangeChanged) {
        const res = await rangeConflictResponse(eventEquipment.map((e: any) => String(e._id)));
        if (res) return res;
      } else {
        const prevIds = new Set((oldEvent?.equipment || []).map((e: any) => String(e._id)));
        const toCheck = eventEquipment.map((e: any) => String(e._id)).filter((id: string) => !prevIds.has(id));
        const conflictMsg = await checkBookingConflicts(db, toCheck, newResStart, newResEnd, eventId);
        if (conflictMsg) {
          return NextResponse.json({ error: conflictMsg }, { status: 409 });
        }
      }
    } else if (rangeChanged && (oldEvent?.equipment || []).length) {
      // Cuerpo parcial que cambia el rango (ej. solo la llegada del equipamiento
      // desde la página del evento): se chequean los equipos ya guardados
      const res = await rangeConflictResponse((oldEvent?.equipment || []).map((e: any) => String(e._id)));
      if (res) return res;
    }

    // GUARD datos ocultos: lo que el rol no puede ver le llega vacío/null desde
    // getEvent, así que NUNCA se persiste lo que manda (pisaría lo real).
    const permissions = getPermissions(context.role);
    // Pagos/presupuesto: solo admin. Al resto le llega payment: null.
    if (!permissions.canViewPayments) delete updateData.payment;
    // Precios de equipos: solo admin. Se completan con los reales.
    if (!permissions.canViewEquipmentPrices) {
      if (Array.isArray(updateData.equipment)) {
        const priced = await withRealEquipmentPrices(db, updateData.equipment, oldEvent?.equipment);
        updateData.equipment = priced.equipment;
        updateData.equipmentPrice = priced.equipmentPrice;
      } else {
        delete updateData.equipmentPrice;
      }
    }

    // Asegurar que updatedAt sea un timestamp y no sobrescribir createdAt
    const runMainUpdate = (data: any, guard: number | null) => db
      .collection('events')
      .findOneAndUpdate(
        { _id: new ObjectId(eventId), ...(guard === null ? {} : revFilter(guard)) },
        {
          $set: {
            ...data,
            ...(markNoticeSeen
              ? {
                  'equipmentChangeNotices.$[n].seenAt': new Date().toISOString(),
                  'equipmentChangeNotices.$[n].seenByName': context.user?.name || context.user?.email || ''
                }
              : {}),
            updatedAt: new Date()
          }
        },
        {
          returnDocument: 'after',
          ...(markNoticeSeen ? { arrayFilters: [{ 'n.id': String(markNoticeSeen) }] } : {})
        }
      );
    let event = await runMainUpdate(updateData, paymentRevGuard);
    let paymentLost = false;
    if (!event && paymentRevGuard !== null) {
      // Otro guardado de pagos ganó la carrera: se guarda el resto SIN los pagos
      const { payment: _p, paymentRev: _r, ...rest } = updateData;
      event = await runMainUpdate(rest, null);
      if (!event) return NextResponse.json({ error: 'No se encontró el evento' }, { status: 404 });
      paymentLost = true;
    }

    // PERF: detectar si cambió algo relacionado a equipamiento. Los scheduledUses
    // dependen de: equipos, fechas, lugar, tipo y nombre del evento. Si nada de eso
    // cambió, NO hay que reprocesarlos (evita 2-3 updateMany pesados en cada edición
    // de otros campos, ej. el nombre del cliente).
    const oldEqIds = (oldEvent?.equipment || [])
      .map((e: any) => e._id?.toString())
      .sort();
    const newEqIds = (eventEquipment || [])
      .map((e: any) => e._id?.toString())
      .sort();
    const equipmentRelatedChanged =
      oldEqIds.length !== newEqIds.length ||
      oldEqIds.some((id: string, i: number) => id !== newEqIds[i]) ||
      +new Date(oldEvent?.date as any) !== +new Date(body.date) ||
      +new Date(oldEvent?.endDate as any) !== +new Date(body.endDate) ||
      (oldEvent?.lugar || '') !== (body.lugar || '') ||
      (oldEvent?.type || '') !== (body.type || '') ||
      (oldEvent?.name || '') !== (body.name || '') ||
      rangeChanged;

    // Solo procesar diff de equipamiento si el body incluye equipment (evita
    // corrupción en ediciones parciales) Y realmente cambió algo relevante.
    const diffRuns = eventEquipment !== undefined && !!body.date && !!body.endDate && equipmentRelatedChanged;
    if (diffRuns) {
      const oldEquipmentIds = (oldEvent?.equipment || []).map(
        (eq: any) => eq._id.toString()
      );
      const newEquipmentIds = (eventEquipment || []).map((eq: any) =>
        eq._id.toString()
      );
      const addedEquipmentIds = newEquipmentIds.filter(
        (id: string) => !oldEquipmentIds.includes(id)
      );
      const removedEquipmentIds = oldEquipmentIds.filter(
        (id: string) => !newEquipmentIds.includes(id)
      );
      const keptEquipmentIds = oldEquipmentIds.filter(
        (id: string) => newEquipmentIds.includes(id)
      );

      // La reserva arranca con la llegada del equipamiento (si corresponde)
      const eventStart = newResStart;
      const eventEnd = new Date(body.endDate);
      const now = new Date();

      // Resetear horas para comparación
      const eventStartDate = new Date(eventStart);
      eventStartDate.setHours(0, 0, 0, 0);
      const nowDate = new Date(now);
      nowDate.setHours(0, 0, 0, 0);

      // Determinar si el evento empieza HOY o ya empezó
      const isCurrentOrPast = eventStartDate <= nowDate;
      const eventoActivo = now <= eventEnd;

      // Crear el objeto scheduledUse actualizado
      const scheduledUse = {
        eventId: eventId,
        eventName: body.name || body.type,
        eventType: body.type,
        startDate: eventStart,
        endDate: eventEnd,
        location: body.lugar
      };

      // PASO 1: Actualizar scheduledUse para equipos que SIGUEN en el evento
      if (keptEquipmentIds.length > 0) {
        const keptObjectIds = keptEquipmentIds.map((id: string) => new ObjectId(id));

        // Remover el scheduledUse viejo y agregar el nuevo
        await db.collection<NewEquipment>('equipment').updateMany(
          { _id: { $in: keptObjectIds } },
          {
            $pull: { scheduledUses: { eventId: eventId } }
          }
        );

        await db.collection<NewEquipment>('equipment').updateMany(
          { _id: { $in: keptObjectIds } },
          {
            $push: { scheduledUses: {$each: [scheduledUse]} }
          }
        );

        // Regla 1: si cambió el rango de la reserva, queda en el historial (en lote)
        if (rangeChanged) {
          await createHistoryEntries(
            db,
            reservationUpdateHistory(
              (eventEquipment || []).filter((eq: any) => keptEquipmentIds.includes(eq._id.toString())),
              {
                eventId: String(eventId),
                type: body.type,
                lugar: body.lugar,
                fullName: body.fullName,
                start: eventStart,
                end: eventEnd,
                userId: context.user?.sub,
                reason: 'cambio de fechas'
              }
            )
          );
        }

        // Si el evento es actual/pasado, actualizar estado
        if (isCurrentOrPast && eventoActivo) {
          await db.collection('equipment').updateMany(
            { _id: { $in: keptObjectIds } },
            {
              $set: {
                lastUsedStartDate: eventStart,
                lastUsedEndDate: eventEnd,
                location: body.lugar,
                outOfService: {
                  isOut: true,
                  reason: 'En Evento',
                  details: `${body.type} - ${body.lugar}`
                }
              }
            }
          );
        } else if (!eventoActivo) {
          // Si el evento ya terminó, limpiar
          await db.collection('equipment').updateMany(
            { _id: { $in: keptObjectIds } },
            {
              $set: {
                lastUsedStartDate: null,
                lastUsedEndDate: null,
                location: 'Deposito',
                outOfService: {
                  isOut: false,
                  reason: null,
                  details: null
                }
              }
            }
          );
        }
      }

      // PASO 2: Agregar scheduledUse para equipos NUEVOS
      if (addedEquipmentIds.length > 0) {
        const addedObjectIds = addedEquipmentIds.map((id: string) => new ObjectId(id));

        await db.collection<NewEquipment>('equipment').updateMany(
          { _id: { $in: addedObjectIds } },
          {
            $push: { scheduledUses: scheduledUse }
          }
        );

        // Si el evento es actual/pasado, actualizar estado
        if (isCurrentOrPast && eventoActivo) {
          await db.collection('equipment').updateMany(
            { _id: { $in: addedObjectIds } },
            {
              $set: {
                lastUsedStartDate: eventStart,
                lastUsedEndDate: eventEnd,
                location: body.lugar,
                outOfService: {
                  isOut: true,
                  reason: 'En Evento',
                  details: `${body.type} - ${body.lugar}`
                }
              }
            }
          );
        }

        // Registrar en historial: UNA sola escritura (antes una por equipo)
        await createHistoryEntries(
          db,
          eventEquipment
            .filter((eq: any) => addedEquipmentIds.includes(eq._id.toString()))
            .map((eq: any) => ({
              equipmentId: eq._id,
              equipmentName: eq.name,
              equipmentCode: eq.code,
              action: 'uso_evento' as const,
              userId: context.user?.sub,
              eventId: eventId,
              eventName: body.type,
              eventDate: eventStart,
              eventEndDate: eventEnd,
              eventLocation: body.lugar,
              eventClientName: body.fullName,
              details: `${isCurrentOrPast ? 'Agregado a' : 'Programado para'} ${body.type} - ${body.lugar}`
            }))
        );
      }

      // PASO 3: Equipos REMOVIDOS: sacar la reserva de este evento y liberar
      // los que figuraban "En Evento" sin otro uso hoy (nunca los dados de
      // baja / en reparación). Escrituras agrupadas (ver lib/equipmentRelease).
      if (removedEquipmentIds.length > 0) {
        const released = await releaseEquipmentFromEvent(db, removedEquipmentIds, eventId);
        const oldById = new Map(
          (oldEvent?.equipment || []).map((eq: any) => [eq._id.toString(), eq])
        );
        await createHistoryEntries(
          db,
          released
            .filter((r) => oldById.has(r._id.toString()))
            .map((r) => {
              const old: any = oldById.get(r._id.toString());
              return {
                equipmentId: r._id.toString(),
                equipmentName: old.name,
                equipmentCode: old.code,
                action: 'cambio_estado' as const,
                userId: context.user?.sub,
                fromValue: 'En Evento',
                toValue:
                  r.decision === 'active'
                    ? 'En Evento (otro)'
                    : r.decision === 'free'
                    ? 'Disponible'
                    : 'Sin cambios (fuera de servicio o ya disponible)',
                details: `Removido de ${oldEvent?.type} - ${oldEvent?.lugar}`
              };
            })
        );
      }
    }
    // Cuerpo parcial que cambió el rango de la reserva (ej. solo la llegada del
    // equipamiento o su confirmación): se actualizan las fechas de las reservas
    // de ESTE evento en sus equipos (ya validado arriba que no chocan)
    if (!diffRuns && rangeChanged && (oldEvent?.equipment || []).length) {
      const ids = (oldEvent?.equipment || [])
        .map((e: any) => String(e._id))
        .filter((id: string) => ObjectId.isValid(id))
        .map((id: string) => new ObjectId(id));
      // Solo los equipos que de verdad tienen la reserva de este evento
      const withUse = new Set(
        (
          await db
            .collection('equipment')
            .find({ _id: { $in: ids }, 'scheduledUses.eventId': { $in: [eventId, String(eventId)] } }, { projection: { _id: 1 } })
            .toArray()
        ).map((e: any) => String(e._id))
      );
      await db.collection('equipment').updateMany(
        { _id: { $in: ids } },
        { $set: { 'scheduledUses.$[u].startDate': newResStart, 'scheduledUses.$[u].endDate': newResEnd } },
        { arrayFilters: [{ 'u.eventId': { $in: [eventId, String(eventId)] } }] }
      );
      // Regla 1: nunca cambiar scheduledUses sin historial (en lote)
      await createHistoryEntries(
        db,
        reservationUpdateHistory(
          (oldEvent?.equipment || []).filter((eq: any) => withUse.has(String(eq._id))),
          {
            eventId: String(eventId),
            type: mergedForRange.type,
            lugar: mergedForRange.lugar,
            fullName: mergedForRange.fullName,
            start: newResStart,
            end: newResEnd,
            userId: context.user?.sub,
            reason: 'cambio de fechas o llegada del equipamiento'
          }
        )
      );
    }

    // Cambió el tipo por la categoría: las reservas de sus equipos muestran el
    // nombre nuevo (si el diff de equipos ya lo hizo, no hay nada que cambiar)
    if (categoryUpdate.set.type && categoryUpdate.set.type !== oldEvent?.type) {
      // Si falla, el evento ya se guardó: no se responde error
      await refreshReservationTypes(db, [String(eventId)], context.user?.sub).catch((e) =>
        console.error('[updateEvent] reservas con el tipo nuevo', e)
      );
    }

    if (paymentLost) return paymentConflict(sanitizeEventForRole(event, context.role));
    return NextResponse.json(
      { event: sanitizeEventForRole(event, context.role), ...(applied.length ? { applied } : {}) },
      { status: 201 }
    );
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 }
    );
  }
}, { requiredPermission: 'canEditEvents' });

// PATCH: Actualizar solo el orden de equipamiento (categorías y/o items dentro
// de cada categoría). Liviano, sin tocar equipos ni scheduledUses.
export const PATCH = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const typedClientPromise: Promise<MongoClient> =
      clientPromise as Promise<MongoClient>;
    const client = await typedClientPromise;
    const body = await req.json();
    const db = client.db(DB_NAME);

    const { eventId, equipmentCategoryOrder, equipmentItemOrder } = body;

    if (!eventId) {
      return NextResponse.json({ error: 'eventId is required' }, { status: 400 });
    }

    // Setear solo los campos de orden que vengan en el body
    const update: Record<string, any> = { updatedAt: new Date() };
    if (Array.isArray(equipmentCategoryOrder)) {
      update.equipmentCategoryOrder = equipmentCategoryOrder;
    }
    if (equipmentItemOrder && typeof equipmentItemOrder === 'object') {
      update.equipmentItemOrder = equipmentItemOrder;
    }

    if (Object.keys(update).length === 1) {
      return NextResponse.json(
        { error: 'equipmentCategoryOrder or equipmentItemOrder is required' },
        { status: 400 }
      );
    }

    const event = await db
      .collection('events')
      .findOneAndUpdate(
        { _id: new ObjectId(eventId) },
        { $set: update },
        { returnDocument: 'after' }
      );

    return NextResponse.json({ event: sanitizeEventForRole(event, context.role) }, { status: 200 });
  } catch (error) {
    console.error('Error updating equipment order:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 }
    );
  }
}, { requiredPermission: 'canEditEvents' });
