import { NextResponse } from 'next/server';
import clientPromise, { DB_NAME } from '@/lib/mongodb';
import { ObjectId } from 'mongodb';
import { requireAuth } from '@/lib/requireAuth';
import { withoutObfuscatedPhone } from '@/utils/bandPhones';

export async function GET() {
  const unauth = await requireAuth();
  if (unauth) return unauth;
  try {
    const client = await clientPromise;
    const db = client.db(DB_NAME);
    const contacts = await db.collection('contacts').find().toArray();
    return NextResponse.json(contacts);
  } catch (error) {
    console.error('Error GET /contacts', error);
    return NextResponse.json(
      { error: 'Error fetching contacts' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const unauth = await requireAuth(['admin', 'manager']);
  if (unauth) return unauth;
  try {
    const body = await req.json();
    if (!body._id) {
      delete body._id;
    }

    const client = await clientPromise;
    const db = client.db(DB_NAME);
    const res = await db.collection('contacts').insertOne(body);
    return NextResponse.json({ ...body, _id: res.insertedId });
  } catch (error) {
    console.error('Error POST /contacts', error);
    return NextResponse.json(
      { error: 'Error creating contact' },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  const unauth = await requireAuth(['admin', 'manager']);
  if (unauth) return unauth;
  try {
    const body = await req.json();
    if (!body._id) {
      return NextResponse.json({ error: 'Missing _id' }, { status: 400 });
    }
    const client = await clientPromise;
    const db = client.db(DB_NAME);
    const { _id, ...body2 } = body;
    // '****' es solo para mostrar: nunca pisa el teléfono real
    const rest = withoutObfuscatedPhone(body2);
    await db
      .collection('contacts')
      .updateOne({ _id: new ObjectId(String(_id)) }, { $set: rest });
    return NextResponse.json({ _id, ...rest });
  } catch (error) {
    console.error('Error PUT /contacts', error);
    return NextResponse.json(
      { error: 'Error updating contact' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const unauth = await requireAuth(['admin', 'manager']);
  if (unauth) return unauth;
  try {
    const { _id } = await req.json();
    if (!_id) {
      return NextResponse.json({ error: 'Missing _id' }, { status: 400 });
    }

    const client = await clientPromise;
    const db = client.db(DB_NAME);

    await db
      .collection('contacts')
      .deleteOne({ _id: new ObjectId(String(_id)) });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error DELETE /contacts', error);
    return NextResponse.json(
      { error: 'Error deleting contact' },
      { status: 500 }
    );
  }
}
