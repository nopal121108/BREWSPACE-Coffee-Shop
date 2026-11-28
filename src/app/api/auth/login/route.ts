import { NextRequest, NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { username, password } = body || {};

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: 'Username dan kata sandi wajib diisi.' },
        { status: 400 }
      );
    }

    const trimmedUsername = username.trim();
    let user: any = null;

    // 1. Coba verifikasi user via Supabase terlebih dahulu
    try {
      const supabase = await createClient();
      const { data: sbUser, error: sbError } = await supabase
        .from('users')
        .select('*')
        .ilike('username', trimmedUsername)
        .maybeSingle();

      if (!sbError && sbUser) {
        user = sbUser;
      }
    } catch (e) {
      console.warn('Supabase auth lookup failed, checking local database fallback');
    }

    // 2. Fallback ke database lokal jika tidak ditemukan atau offline (tanpa throw jika serverless)
    if (!user) {
      try {
        user = db.prepare('SELECT * FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))').get(trimmedUsername) as any;
      } catch {
        // Fallback local db lookup failed
      }
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Username atau kata sandi salah.' },
        { status: 401 }
      );
    }

    if (user.status !== 'active') {
      return NextResponse.json(
        { success: false, error: 'Akun Anda dinonaktifkan. Hubungi Admin.' },
        { status: 403 }
      );
    }

    const valid = verifyPassword(password, user.password_hash, user.salt);
    if (!valid) {
      return NextResponse.json(
        { success: false, error: 'Username atau kata sandi salah.' },
        { status: 401 }
      );
    }

    const sessionPayload = {
      id: user.id,
      username: user.username,
      role: user.role,
      full_name: user.full_name
    };

    const token = createSession(sessionPayload);
    const response = NextResponse.json({
      success: true,
      message: `Selamat datang kembali, ${user.full_name}!`,
      token,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        role: user.role
      }
    });

    // Set secure HTTP-only cookie dengan masa berlaku 24 jam
    response.cookies.set('brewspace_token', token, {
      path: '/',
      maxAge: 86400,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production'
    });

    return response;
  } catch (error: any) {
    console.error('Error in /api/auth/login:', error);
    return NextResponse.json(
      { success: false, error: 'Terjadi kesalahan sistem saat memproses login.' },
      { status: 500 }
    );
  }
}
