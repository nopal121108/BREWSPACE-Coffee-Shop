import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { destroySession } from '@/lib/auth';
import { getSupabaseEnv } from '@/lib/supabase/config';

export async function POST(req: NextRequest) {
  const cookieToken = req.cookies.get('brewspace_token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7).trim() : null;

  destroySession(cookieToken || bearerToken);

  const supabaseCookiesToSet: Array<{ name: string; value: string; options?: any }> = [];
  try {
    const { supabaseUrl, supabaseKey } = getSupabaseEnv();
    const supabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach((c) => supabaseCookiesToSet.push(c));
        },
      },
    });
    await supabase.auth.signOut();
  } catch {
    // Ignore Supabase signOut error when offline/unconfigured
  }

  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  const secureCookie = proto === 'https';

  const response = NextResponse.json({ success: true, message: 'Logout berhasil.' });
  response.cookies.set('brewspace_token', '', {
    path: '/',
    maxAge: 0,
    expires: new Date(0),
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookie,
  });

  for (const { name, value, options } of supabaseCookiesToSet) {
    response.cookies.set(name, value, {
      ...options,
      secure: options?.secure ?? secureCookie,
    });
  }

  return response;
}
