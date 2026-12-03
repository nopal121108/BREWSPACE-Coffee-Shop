import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { hashPassword } from '@/lib/password';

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
    return NextResponse.json({ success: false, error: 'ID pengguna tidak valid.' }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data: targetUser, error: findError } = await supabase
      .from('users')
      .select('id, username, role, status')
      .eq('id', id)
      .maybeSingle();

    if (findError) throw new Error(findError.message);
    if (!targetUser) {
      return NextResponse.json({ success: false, error: 'Pengguna tidak ditemukan.' }, { status: 404 });
    }

    const body = await req.json();
    const { fullName, role, status, password } = body || {};

    if (!fullName || !String(fullName).trim()) {
      return NextResponse.json({ success: false, error: 'Nama lengkap wajib diisi.' }, { status: 400 });
    }
    if (!['admin', 'kasir'].includes(role)) {
      return NextResponse.json({ success: false, error: 'Role tidak valid.' }, { status: 400 });
    }

    if (session.userId === id && (status === 'inactive' || role !== 'admin')) {
      return NextResponse.json(
        { success: false, error: 'Anda tidak dapat menonaktifkan akun sendiri.' },
        { status: 400 }
      );
    }

    const updateData: Record<string, any> = {
      full_name: String(fullName).trim(),
      role,
      status: status || 'active',
    };

    if (password && String(password).trim()) {
      const hashed = hashPassword(String(password).trim());
      updateData.password_hash = hashed.hash;
      updateData.salt = hashed.salt;
    }

    const { error } = await supabase.from('users').update(updateData).eq('id', id);
    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true, message: 'Data pengguna berhasil diperbarui.' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memperbarui pengguna di Supabase.' },
      { status: 500 }
    );
  }
}
