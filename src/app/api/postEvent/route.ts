import { withDerivedPaid } from '@/utils/eventPayment';
import { MongoClient, ObjectId } from 'mongodb';
import type { NextApiResponse } from 'next';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { NextResponse } from 'next/server';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { sanitizeStaffRoleIds } from '@/utils/staffRoles';
import { withRealStaffNames } from '@/lib/eventStaffServer';
import { ownFiles } from '@/utils/eventScope';
import { createHistoryEntries } from '@/utils/equipmentHistoryUtils';
import { NewEquipment } from '@/components/equipmentStockTable/types';
import { normalizeMapsUrl, MAPS_URL_ERROR } from '@/utils/mapsUtils';
import { getPermissions } from '@/utils/roleUtils';
import { withRealEquipmentPrices } from '@/lib/equipmentPriceGuard';
import { sanitizeEventForRole } from '@/lib/sanitizeEvent';
import { checkBookingConflicts } from '@/lib/bookingGuard';
import { eventKindOf, stripRentalFields } from '@/utils/eventKind';
import { withoutCategoryItems } from '@/utils/categoryItemGuard';
import { categoryIdsAmong } from '@/lib/categoryItemGuardServer';
import { reservationStart } from '@/utils/reservationRange';
import { ClientInput, clientIdFor, planClient } from '@/utils/clientGuard';
import { venueNotLoadedError } from '@/utils/venues';
import { loadClientLookup, venueIsLoaded, insertClient } from '@/lib/eventClientsServer';
import { resolveCategoryUpdate } from '@/utils/eventCategories';
import { listCategories } from '@/lib/eventCategoriesServer';

// Todos pueden crear eventos según especificación
export const POST = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const typedClientPromise: Promise<MongoClient> =
      clientPromise as Promise<MongoClient>;
    const client = await typedClientPromise;
    const body = await req.json();
    const { _id, createdAt, updatedAt, ...body0 } = body;
    // Tipo de evento: solo 'alquiler' o 'evento'. Un alquiler no guarda Show,
    // Música, Timing ni Archivos aunque vengan en el cuerpo.
    const eventKind = eventKindOf(body0);
    const { bands, ...restBody } = eventKind === 'alquiler' ? stripRentalFields(body0) : body0;
    restBody.eventKind = eventKind;
    let equipment = body.equipment;
    // Link de Google Maps del lugar: normalizar si viene, rechazar si no es de Maps
    if ('venueMapsUrl' in restBody) {
      const venueMapsUrl = normalizeMapsUrl(restBody.venueMapsUrl);
      if (venueMapsUrl === null) {
        return NextResponse.json({ error: MAPS_URL_ERROR }, { status: 400 });
      }
      restBody.venueMapsUrl = venueMapsUrl;
    }
    // Roles del staff (catálogo): solo ids válidos
    if ('staff' in restBody) restBody.staff = sanitizeStaffRoleIds(restBody.staff);
    // Archivos subidos antes de finalizar: solo los de la carpeta de ESTE evento
    if ('files' in restBody) restBody.files = ownFiles(restBody.files, restBody.folderId);
    if ('musicFiles' in restBody) restBody.musicFiles = ownFiles(restBody.musicFiles, restBody.folderId);
    const db = client.db(DB_NAME);
    // Staff: el nombre sale de STAFF según el employeeId (Cobros cuenta por id)
    if ('staff' in restBody) restBody.staff = await withRealStaffNames(db, restBody.staff);
    // Una categoría nunca se guarda como equipo (pasaba al tocar una subcategoría
    // en la tabla de Equipamiento)
    if (Array.isArray(equipment)) {
      equipment = withoutCategoryItems(equipment, await categoryIdsAmong(db, equipment)).equipment;
      // `nearWith` (aviso de eventos a menos de 6 h) es solo para mostrar: no se guarda
      equipment = equipment.map(({ nearWith: _near, ...e }: any) => e);
    }
    // Precios: quien no los ve arma el evento con equipos sin precio → se
    // completan con los reales de la base (y el total de alquiler).
    if (!getPermissions(context.role).canViewEquipmentPrices && Array.isArray(equipment)) {
      const priced = await withRealEquipmentPrices(db, equipment, []);
      equipment = priced.equipment;
      restBody.equipmentPrice = priced.equipmentPrice;
    }
    delete restBody.equipment;

    // IDEMPOTENCIA: si la request anterior se cortó (timeout) el evento puede
    // haber quedado creado. El folderId es único por formulario: si ya existe
    // un evento con ese folderId es un REINTENTO → no se crea otro, se
    // completa lo que haya quedado a medias y se devuelve el existente.
    const folderId =
      typeof restBody.folderId === 'string' && restBody.folderId ? restBody.folderId : null;
    const existing = folderId ? await db.collection('events').findOne({ folderId }) : null;

    // CLIENTES Y LUGAR (utils/clientGuard): quien no puede cargarlos solo elige
    // los que ya existen (403 ANTES de crear nada, así no quedan fantasmas) y un
    // teléfono ofuscado ('****') nunca se guarda ni pisa el real en `clients`.
    const perms = getPermissions(context.role);
    const clientPerms = { canCreate: perms.canCreateClients, canViewPhones: perms.canViewClientPhones };
    const mainInput: ClientInput | null = restBody.fullName
      ? {
          _id: restBody.clientId || existing?.clientId || undefined,
          fullName: restBody.fullName,
          phoneNumber: restBody.phoneNumber,
          email: restBody.email,
          age: restBody.age,
          address: restBody.address
        }
      : null;
    const extraInputs: ClientInput[] = Array.isArray(restBody.extraClients)
      ? restBody.extraClients.filter((ec: any) => ec?.fullName)
      : [];
    if (!perms.canCreateSalons && !String(restBody.lugar || '').trim()) {
      return NextResponse.json({ error: 'Falta el lugar del evento' }, { status: 400 });
    }
    const [lookup, venueOk, categories] = await Promise.all([
      loadClientLookup(db, mainInput ? [mainInput, ...extraInputs] : extraInputs),
      perms.canCreateSalons ? Promise.resolve(true) : venueIsLoaded(db, restBody.lugar),
      listCategories(db)
    ]);
    // CATEGORÍA (utils/eventCategories): obligatoria; el `type` sale de su nombre
    // En un reintento vale la categoría que el evento ya tiene (aunque la hayan archivado)
    const categoryUpdate = resolveCategoryUpdate(restBody, existing as { categoryId?: string } | null, categories, { required: true });
    if (!categoryUpdate.ok) return NextResponse.json({ error: categoryUpdate.error }, { status: 400 });
    Object.assign(restBody, categoryUpdate.set);
    if (!venueOk) {
      return NextResponse.json({ error: venueNotLoadedError(String(restBody.lugar || '')) }, { status: 403 });
    }
    const mainPlan = mainInput ? planClient(mainInput, lookup, clientPerms, { updateExisting: false }) : null;
    const extraPlans = extraInputs.map((ec) => planClient(ec, lookup, clientPerms, { updateExisting: true }));
    const refused = [mainPlan, ...extraPlans].find((p) => p && !p.ok);
    if (refused && !refused.ok) {
      return NextResponse.json({ error: refused.error }, { status: 403 });
    }
    // Id de cada cliente: el existente o uno nuevo. En un REINTENTO se reusan los
    // ids que el evento ya tiene, así el evento y `clients` siempre coinciden.
    const newId = () => new ObjectId().toString();
    const existingExtras: any[] = Array.isArray(existing?.extraClients) ? existing!.extraClients : [];
    const mainId = mainPlan ? clientIdFor(mainPlan, existing?.clientId ? String(existing.clientId) : undefined, newId) : null;
    const extraIds = extraPlans.map((p, i) => {
      const prev = existingExtras.find((e) => e?._id && e.fullName === extraInputs[i].fullName);
      return clientIdFor(p, prev ? String(prev._id) : undefined, newId);
    });
    if (mainPlan?.ok) {
      restBody.phoneNumber = mainPlan.client.phoneNumber;
      restBody.clientId = mainId;
    }
    if (Array.isArray(restBody.extraClients)) {
      restBody.extraClients = extraPlans.map((p, i) => (p.ok ? { ...p.client, _id: extraIds[i] } : p));
    }

    // GUARD doble asignación: ningún equipo puede estar reservado por otro
    // evento en esas fechas. Se valida ANTES de crear nada. (En un reintento,
    // las reservas del propio evento no cuentan.)
    if (Array.isArray(equipment) && equipment.length && restBody.date && restBody.endDate) {
      // Rango de la RESERVA: desde la llegada del equipamiento (si corresponde)
      const conflictMsg = await checkBookingConflicts(
        db,
        equipment.map((e: any) => String(e._id)),
        reservationStart(restBody),
        restBody.endDate,
        existing ? String(existing._id) : null
      );
      if (conflictMsg) {
        return NextResponse.json({ error: conflictMsg }, { status: 409 });
      }
    }
    const timestamp = new Date();
    const bandsWithIds = (bands || []).map((b: any) => ({
      ...b,
      _id: new ObjectId(b._id)
    }));
    // La versión de los pagos la maneja el servidor; "pagado total" se calcula (utils/eventPayment)
    const { paymentRev: _rev, ...eventBody } = restBody;
    const document = {
      ...eventBody,
      ...(eventBody.payment && typeof eventBody.payment === 'object' ? { payment: withDerivedPaid(eventBody.payment) } : {}),
      ...(eventKind !== 'alquiler' && { bands: bandsWithIds }),
      equipment,
      ...(!_id && { createdAt: timestamp }),
      updatedAt: timestamp
    };
    // Los clientes van ANTES del evento: si la request se corta después, el
    // evento nunca apunta a un cliente que no existe (los upserts no duplican).
    await Promise.all([
      ...(mainPlan?.ok && mainPlan.insert && mainId ? [insertClient(db, mainId, mainPlan.client)] : []),
      ...extraPlans.map((p, i) => {
        if (!p.ok) return null;
        if (p.insert) return insertClient(db, extraIds[i], p.client);
        if (p.update) {
          return db.collection('clients').updateOne({ _id: new ObjectId(extraIds[i]) }, { $set: p.update });
        }
        return null;
      })
    ]);
    let newEvent = existing;
    if (!newEvent) {
      const event = await db.collection('events').insertOne(document);
      newEvent = await db.collection('events').findOne({ _id: event.insertedId });
    }

    if (equipment?.length && newEvent) {
      // La reserva arranca con la llegada del equipamiento (utils/reservationRange)
      const eventStart = reservationStart(document);
      const eventEnd = new Date(document.endDate);
      const now = new Date();

      // Resetear horas para comparación
      const eventStartDate = new Date(eventStart);
      eventStartDate.setHours(0, 0, 0, 0);
      const nowDate = new Date(now);
      nowDate.setHours(0, 0, 0, 0);

      // Crear el objeto scheduledUse para este evento
      const scheduledUse = {
        eventId: newEvent._id.toString(),
        eventName: document.name || document.type,
        eventType: document.type,
        startDate: eventStart,
        endDate: eventEnd,
        location: document.lugar
      };

      // Determinar si el evento empieza HOY o ya empezó
      const isCurrentOrPast = eventStartDate <= nowDate;

      // PASO 1: Agregar scheduledUse a todos los equipos (sin duplicar: en un
      // reintento los que ya la tienen no se tocan)
      await db.collection<NewEquipment>('equipment').updateMany(
        {
          _id: { $in: equipment.map((eq: any) => new ObjectId(eq._id)) },
          'scheduledUses.eventId': { $ne: newEvent._id.toString() }
        },
        {
          $push: { scheduledUses: scheduledUse }
        }
      );

      // PASO 2: Si el evento empieza HOY o ya empezó, actualizar estado actual
      if (isCurrentOrPast) {
        await db.collection('equipment').updateMany(
          { _id: { $in: equipment.map((eq: any) => new ObjectId(eq._id)) } },
          {
            $set: {
              lastUsedStartDate: eventStart,
              lastUsedEndDate: eventEnd,
              location: document.lugar,
              outOfService: {
                isOut: true,
                reason: 'En Evento',
                details: `${document.type} - ${document.lugar}`
              }
            }
          }
        );
      }

      // Registrar uso en evento para cada equipo: UNA sola escritura (antes era
      // una por equipo y en eventos grandes la request se cortaba por tiempo).
      // En un reintento solo se agregan las que faltan.
      const alreadyLogged = existing
        ? new Set(
            (
              await db
                .collection('equipmentHistory')
                .find(
                  { eventId: newEvent._id.toString(), action: 'uso_evento' },
                  { projection: { equipmentId: 1 } }
                )
                .toArray()
            ).map((h: any) => String(h.equipmentId))
          )
        : new Set<string>();
      await createHistoryEntries(
        db,
        equipment
          .filter((eq: any) => !alreadyLogged.has(String(eq._id)))
          .map((eq: any) => ({
            equipmentId: eq._id,
            equipmentName: eq.name,
            equipmentCode: eq.code,
            action: 'uso_evento' as const,
            userId: context.user?.sub,
            eventId: newEvent!._id.toString(),
            eventName: document.type,
            eventDate: eventStart,
            eventEndDate: eventEnd,
            eventLocation: document.lugar,
            eventClientName: document.fullName,
            details: `${isCurrentOrPast ? 'Usado' : 'Programado para usar'} en ${document.type} - ${document.lugar}`
          }))
      );
    }


    return NextResponse.json({ event: sanitizeEventForRole(newEvent, context.role) }, { status: 200 });
  } catch (error) {
    console.error('Error creating event:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 }
    );
  }
}, { requiredPermission: 'canCreateEvents' });
