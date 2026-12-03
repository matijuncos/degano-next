import { MongoClient, ObjectId } from 'mongodb';
import type { NextApiResponse } from 'next';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { NextResponse } from 'next/server';
import { withAuth, AuthContext } from '@/lib/withAuth';
import { sanitizeEventForRole } from '@/lib/sanitizeEvent';

export const PUT = withAuth(async (context: AuthContext, req: Request) => {
  try {
    const typedClientPromise: Promise<MongoClient> =
      clientPromise as Promise<MongoClient>;
    const client = await typedClientPromise;
    const body = await req.json();
    const db = client.db(DB_NAME);
    const eventId = body._id;
    const bandsWithIds = (body.bands || []).map((b: any) => ({
      ...b,
      _id: new ObjectId(b._id)
    }));

    if (!eventId || !bandsWithIds) {
      return NextResponse.json(
        { error: 'Missing eventId or bands' },
        { status: 400 }
      );
    }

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
