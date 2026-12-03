import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { verifyPassword, db } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { getSupabaseEnv } from '@/lib/supabase/config';

export const dynamic = 'force-dynamic';

// Pemetaan username halaman login ke email akun Supabase Auth
const USERNAME_TO_SUPABASE_EMAIL: Record<string, string> = {
  admin: 'admin@gmail.com',
};

function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  return proto === 'https';
}

function isMissingTableError(error: any): boolean {
  const code = error?.code || '';
  const msg = String(error?.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || msg.includes('schema cache') || msg.includes('does not exist');
}

async function fetchProfileByAuthUid(supabase: any, authUid: string) {
  const columnsToTry = ['id', 'user_id', 'auth_uid'];

  for (const col of columnsToTry) {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq(col, authUid)
      .maybeSingle();

    if (!error) {
      return { profile: data, tableMissing: false, error: null };
    }

    if (isMissingTableError(error)) {
      return { profile: null, tableMissing: true, error };
    }

    // 42703 = undefined column; try next candidate column
    if (error.code === '42703') {
      continue;
    }

    return { profile: null, tableMissing: false, error };
  }

  return { profile: null, tableMissing: false, error: null };
}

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

    const trimmedUsername = String(username).trim();
    const normalizedInput = trimmedUsername.toLowerCase();
    const mappedEmail =
      USERNAME_TO_SUPABASE_EMAIL[normalizedInput] ||
      (normalizedInput === 'admin@gmail.com' ? 'admin@gmail.com' : null);

    // Kumpulkan cookie Supabase Auth agar ikut dikirim pada NextResponse
    const supabaseCookiesToSet: Array<{ name: string; value: string; options?: any }> = [];
    let supabase: any = null;

    try {
      const { supabaseUrl, supabaseKey } = getSupabaseEnv();
      supabase = createServerClient(supabaseUrl, supabaseKey, {
        cookies: {
          getAll() {
            return req.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach((c) => supabaseCookiesToSet.push(c));
          },
        },
      });
    } catch (envErr) {
      console.warn('[Auth] Supabase client initialization failed:', (envErr as any)?.message);
    }

    // =========================================================
    // 1. ALUR LOGIN ADMIN: Pemetaan username 'admin' -> 'admin@gmail.com'
    //    Autentikasi menggunakan Supabase Auth signInWithPassword
    // =========================================================
    if (mappedEmail) {
      if (!supabase) {
        return NextResponse.json(
          { success: false, error: 'Konfigurasi Supabase belum tersedia untuk autentikasi Admin.' },
          { status: 500 }
        );
      }

      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: mappedEmail,
        password: String(password),
      });

      if (authError || !authData?.user) {
        return NextResponse.json(
          { success: false, error: 'Username atau kata sandi salah.' },
          { status: 401 }
        );
      }

      const authUid = authData.user.id;
      let resolvedRole: 'admin' | 'kasir' | null = null;
      let resolvedFullName = 'Administrator BrewSpace';
      let resolvedUserId = 1;
      let resolvedStatus = 'active';

      // Baca role Admin dari tabel profil berdasarkan Auth UID
      const { profile, tableMissing, error: profileError } = await fetchProfileByAuthUid(supabase, authUid);

      if (!tableMissing) {
        if (profileError) {
          console.error('[Auth] Error reading profiles table:', profileError);
          return NextResponse.json(
            { success: false, error: 'Gagal membaca profil pengguna dari database.' },
            { status: 500 }
          );
        }

        if (!profile) {
          return NextResponse.json(
            { success: false, error: 'Profil pengguna tidak ditemukan untuk akun ini.' },
            { status: 403 }
          );
        }

        resolvedStatus = String(profile.status || 'active').toLowerCase();
        if (resolvedStatus !== 'active') {
          return NextResponse.json(
            { success: false, error: 'Akun Anda dinonaktifkan. Hubungi Admin.' },
            { status: 403 }
          );
        }

        const roleVal = String(profile.role || '').toLowerCase();
        if (roleVal !== 'admin') {
          return NextResponse.json(
            { success: false, error: 'Akses ditolak: Akun tidak memiliki hak akses Admin.' },
            { status: 403 }
          );
        }

        resolvedRole = 'admin';
        resolvedFullName =
          profile.full_name || profile.fullName || profile.name || 'Administrator BrewSpace';

        // Cari integer user ID dari tabel users agar kompatibel dengan relasi transaksi
        const { data: legacyAdmin } = await supabase
          .from('users')
          .select('id, full_name')
          .ilike('username', 'admin')
          .maybeSingle();

        if (legacyAdmin?.id) {
          resolvedUserId = Number(legacyAdmin.id);
        } else if (profile.legacy_user_id) {
          resolvedUserId = Number(profile.legacy_user_id);
        }
      } else {
        // Fallback aman bila tabel 'profiles' belum dibuat di schema Supabase
        console.warn(
          "[Auth] Tabel 'profiles' tidak ditemukan di Supabase (PGRST205). Menggunakan fallback tabel 'users' untuk metadata Admin."
        );
        const { data: sbAdminUser } = await supabase
          .from('users')
          .select('id, username, full_name, role, status')
          .ilike('username', 'admin')
          .maybeSingle();

        let adminRecord: any = sbAdminUser;
        if (!adminRecord) {
          try {
            adminRecord = db
              .prepare("SELECT id, username, full_name, role, status FROM users WHERE LOWER(TRIM(username)) = 'admin'")
              .get();
          } catch {
            // Ignore local SQLite error in serverless
          }
        }

        if (adminRecord) {
          if (adminRecord.status !== 'active') {
            return NextResponse.json(
              { success: false, error: 'Akun Anda dinonaktifkan. Hubungi Admin.' },
              { status: 403 }
            );
          }
          if (String(adminRecord.role).toLowerCase() !== 'admin') {
            return NextResponse.json(
              { success: false, error: 'Akses ditolak: Akun tidak memiliki role Admin.' },
              { status: 403 }
            );
          }
          resolvedUserId = Number(adminRecord.id);
          resolvedFullName = adminRecord.full_name || 'Administrator BrewSpace';
          resolvedRole = 'admin';
        } else {
          resolvedRole = 'admin';
        }
      }

      const token = createSession({
        id: resolvedUserId,
        username: 'admin',
        role: resolvedRole,
        full_name: resolvedFullName,
        authUid,
        email: authData.user.email || mappedEmail,
      });

      const response = NextResponse.json({
        success: true,
        message: `Selamat datang kembali, ${resolvedFullName}!`,
        token,
        user: {
          id: resolvedUserId,
          username: 'admin',
          fullName: resolvedFullName,
          role: resolvedRole,
          authUid,
          email: authData.user.email || mappedEmail,
        },
      });

      const secureCookie = isSecureRequest(req);

      // Set semua cookie Supabase Auth SSR
      for (const { name, value, options } of supabaseCookiesToSet) {
        response.cookies.set(name, value, {
          ...options,
          secure: options?.secure ?? secureCookie,
        });
      }

      // Set HTTP-only brewspace_token cookie
      response.cookies.set('brewspace_token', token, {
        path: '/',
        maxAge: 86400,
        httpOnly: true,
        sameSite: 'lax',
        secure: secureCookie,
      });

      return response;
    }

    // =========================================================
    // 2. ALUR LOGIN KASIR (dan pengguna non-admin lainnya)
    // =========================================================
    let user: any = null;

    if (supabase) {
      try {
        const { data: sbUser, error: sbError } = await supabase
          .from('users')
          .select('*')
          .ilike('username', trimmedUsername)
          .maybeSingle();

        if (!sbError && sbUser) {
          user = sbUser;
        }
      } catch {
        console.warn('[Auth] Supabase users lookup failed, checking local SQLite fallback');
      }
    }

    if (!user) {
      try {
        user = db
          .prepare('SELECT * FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?))')
          .get(trimmedUsername) as any;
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

    const valid = verifyPassword(String(password), user.password_hash, user.salt);
    if (!valid) {
      return NextResponse.json(
        { success: false, error: 'Username atau kata sandi salah.' },
        { status: 401 }
      );
    }

    const token = createSession({
      id: Number(user.id),
      username: user.username,
      role: user.role,
      full_name: user.full_name,
    });

    const response = NextResponse.json({
      success: true,
      message: `Selamat datang kembali, ${user.full_name}!`,
      token,
      user: {
        id: Number(user.id),
        username: user.username,
        fullName: user.full_name,
        role: user.role,
      },
    });

    response.cookies.set('brewspace_token', token, {
      path: '/',
      maxAge: 86400,
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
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
