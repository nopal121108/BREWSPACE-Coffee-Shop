import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 1. Jika sesi memiliki Auth UID (login via Supabase Auth), cek tabel profiles dulu
    if (session.authUid) {
      try {
        const supabase = await createClient();
        for (const col of ['id', 'user_id', 'auth_uid']) {
          const { data: profile, error: profErr } = await supabase
            .from('profiles')
            .select('*')
            .eq(col, session.authUid)
            .maybeSingle();

          if (!profErr && profile) {
            if (profile.status && profile.status !== 'active') {
              return NextResponse.json({ success: false, error: 'Akun Anda dinonaktifkan.' }, { status: 401 });
            }
            return NextResponse.json({
              success: true,
              user: {
                id: session.userId,
                username: session.username,
                fullName: profile.full_name || profile.fullName || session.fullName,
                role: profile.role || session.role,
                authUid: session.authUid,
                email: session.email,
              },
            });
          }

          if (profErr && profErr.code !== '42703') {
            break;
          }
        }
      } catch {
        // Profiles lookup fallback
      }
    }

    // 2. Verifikasi user aktif dari tabel users di Supabase
    try {
      const supabase = await createClient();
      const { data: sbUser, error: sbErr } = await supabase
        .from('users')
        .select('id, username, full_name, role, status')
        .eq('id', session.userId)
        .maybeSingle();

      if (!sbErr && sbUser) {
        if (sbUser.status !== 'active') {
          return NextResponse.json({ success: false, error: 'Akun Anda dinonaktifkan.' }, { status: 401 });
        }
        return NextResponse.json({
          success: true,
          user: {
            id: sbUser.id,
            username: sbUser.username,
            fullName: sbUser.full_name,
            role: sbUser.role,
            ...(session.authUid ? { authUid: session.authUid } : {}),
            ...(session.email ? { email: session.email } : {}),
          },
        });
      }
    } catch {
      // Supabase lookup fallback
    }

    // 3. Coba cek database lokal jika bukan serverless
    try {
      const user = db.prepare('SELECT id, username, full_name, role, status FROM users WHERE id = ?').get(session.userId) as any;
      if (user) {
        if (user.status !== 'active') {
          return NextResponse.json({ success: false, error: 'Akun Anda dinonaktifkan.' }, { status: 401 });
        }
        return NextResponse.json({
          success: true,
          user: {
            id: user.id,
            username: user.username,
            fullName: user.full_name,
            role: user.role,
          },
        });
      }
    } catch {
      // Local db fallback
    }

    // 4. Fallback aman menggunakan session kriptografis yang valid
    return NextResponse.json({
      success: true,
      user: {
        id: session.userId,
        username: session.username,
        fullName: session.fullName,
        role: session.role,
        ...(session.authUid ? { authUid: session.authUid } : {}),
        ...(session.email ? { email: session.email } : {}),
      },
    });
  } catch (error: any) {
    console.error('Error in /api/auth/me:', error);
    return NextResponse.json({
      success: true,
      user: {
        id: session.userId,
        username: session.username,
        fullName: session.fullName,
        role: session.role,
      },
    });
  }
}
