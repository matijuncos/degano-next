import { NextRequest, NextResponse } from 'next/server';
import { withAuth, AuthContext } from '@/lib/withAuth';

export const dynamic = 'force-dynamic';

// Misma validación que public/descargas/download-headers.js
const FILE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

// Respaldo cuando el service worker no está activo: redirige a la API de Drive
// (el archivo baja con el nombre de código en vez del real).
export const GET = withAuth(
  async (
    _context: AuthContext,
    _req: NextRequest,
    { params }: { params: { fileId: string; name: string } }
  ) => {
    const fileId = params.fileId;
    if (!fileId || !FILE_ID_RE.test(fileId)) {
      return NextResponse.json({ error: 'Video no encontrado' }, { status: 404 });
    }
    const key = process.env.NEXT_PUBLIC_GAPICONFIG_APIKEY;
    if (!key) {
      return NextResponse.json(
        { error: 'Falta configurar la clave de Google para descargar videos.' },
        { status: 500 }
      );
    }
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${key}`;
    return NextResponse.redirect(url, 302);
  }
);
