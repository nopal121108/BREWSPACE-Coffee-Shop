import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  const resolvedParams = await Promise.resolve(context.params);
  const id = parseInt(resolvedParams.id, 10);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ success: false, error: 'ID kategori tidak valid.' }, { status: 400 });
  }

  try {
    const body = await req.json();
    const { name, description, status } = body || {};

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, error: 'Nama kategori wajib diisi.' }, { status: 400 });
    }

    const cleanName = String(name).trim();
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    const supabase = await createClient();
    const { error } = await supabase
      .from('categories')
      .update({
        name: cleanName,
        slug,
        description: description ? String(description).trim() : null,
        status: status || 'active',
      })
      .eq('id', id);

    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true, message: 'Kategori berhasil diperbarui.' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memperbarui kategori di Supabase.' },
      { status: 500 }
    );
  }
}
