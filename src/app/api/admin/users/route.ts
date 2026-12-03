import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { hashPassword } from '@/lib/password';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('users')
      .select('id, username, full_name, role, status, created_at')
      .order('role', { ascending: true })
      .order('full_name', { ascending: true });

    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true, users: data || [] });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat pengguna dari Supabase.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { username, fullName, password, role, status } = body || {};

    if (!username || !String(username).trim()) {
      return NextResponse.json({ success: false, error: 'Username wajib diisi.' }, { status: 400 });
    }
    if (!fullName || !String(fullName).trim()) {
      return NextResponse.json({ success: false, error: 'Nama lengkap wajib diisi.' }, { status: 400 });
    }
    if (!password || String(password).length < 5) {
      return NextResponse.json(
        { success: false, error: 'Password minimal 5 karakter.' },
        { status: 400 }
      );
    }
    if (!['admin', 'kasir'].includes(role)) {
      return NextResponse.json(
        { success: false, error: 'Role harus Admin atau Kasir.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const cleanUsername = String(username).trim();

    const { data: existing, error: findError } = await supabase
      .from('users')
      .select('id')
      .ilike('username', cleanUsername)
      .limit(1)
      .maybeSingle();

    if (findError) throw new Error(findError.message);
    if (existing) {
      return NextResponse.json(
        { success: false, error: 'Username sudah digunakan.' },
        { status: 400 }
      );
    }

    const hashed = hashPassword(String(password));

    const { data: newUser, error } = await supabase
      .from('users')
      .insert({
        username: cleanUsername,
        password_hash: hashed.hash,
        salt: hashed.salt,
        full_name: String(fullName).trim(),
        role,
        status: status || 'active',
      })
      .select('id, username, full_name, role, status, created_at')
      .single();

    if (error) throw new Error(error.message);

    return NextResponse.json(
      {
        success: true,
        message: 'Pengguna baru berhasil ditambahkan.',
        user: newUser,
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal menyimpan pengguna ke Supabase.' },
      { status: 500 }
    );
  }
}
