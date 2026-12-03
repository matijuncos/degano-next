import { MongoClient, ObjectId } from 'mongodb';
import type { NextApiResponse } from 'next';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { NextResponse } from 'next/server';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { sanitizeEventForRole } from '@/lib/sanitizeEvent';
import { restoreBandPhones, validBandIds } from '@/utils/bandPhones';

export const PUT = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const typedClientPromise: Promise<MongoClient> =
      clientPromise as Promise<MongoClient>;
    const client = await typedClientPromise;
    const body = await req.json();
    const db = client.db(DB_NAME);
    const eventId = body._id;
    if (typeof eventId !== 'string' || !ObjectId.isValid(eventId)) {
      return NextResponse.json({ error: 'Evento no válido' }, { status: 400 });
    }
    // Sin la lista no se toca nada (no borrar las bandas por ausencia de la clave)
    const bands = body.bands;
    if (!validBandIds(bands)) {
      return NextResponse.json({ error: 'Hay una banda sin identificador válido' }, { status: 400 });
    }
    // Un teléfono ofuscado ('****') nunca se guarda: se restaura el real del evento
    const saved = await db.collection('events').findOne({ _id: new ObjectId(eventId) }, { projection: { bands: 1 } });
    if (!saved) return NextResponse.json({ error: 'El evento no existe' }, { status: 404 });
    const bandsWithIds = restoreBandPhones(bands, saved.bands).map((b: any) => ({
      ...b,
      _id: new ObjectId(b._id)
    }));

    const event = await db
      .collection('events')
      .findOneAndUpdate(
        { _id: new ObjectId(eventId) },
        { $set: { bands: bandsWithIds } },
        { returnDocument: 'after' }
      );
    if (!event) return NextResponse.json({ error: 'El evento no existe' }, { status: 404 });
    // Mismo recorte por rol que updateEvent: un manager no recibe teléfonos de clientes, precios ni pagos
    return NextResponse.json({ event: sanitizeEventForRole(event, context.role) }, { status: 201 });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 }
    );
  }
}, { requiredPermission: 'canEditShows' });
