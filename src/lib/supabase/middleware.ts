import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseEnv } from './config';

/**
 * Helper to create a Supabase client inside Next.js Middleware when needed.
 * Preserved as a separate helper so the existing custom auth middleware stays untouched.
 */
export function createMiddlewareClient(request: NextRequest, response?: NextResponse) {
  const supabaseResponse = response ?? NextResponse.next();
  const { supabaseUrl, supabaseKey } = getSupabaseEnv();

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  return { supabase, response: supabaseResponse };
}
