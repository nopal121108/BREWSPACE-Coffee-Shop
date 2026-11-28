import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/config';

/**
 * Read-only health check endpoint to verify Supabase configuration and connectivity.
 * Does not create, alter, or query any application tables.
 */
export async function GET() {
  try {
    const { supabaseUrl, supabaseKey } = getSupabaseEnv();
    const supabase = await createClient();

    // Verify SSR client instantiation & cookie session read
    const { error: sessionError } = await supabase.auth.getSession();

    // Verify live HTTP connectivity to Supabase Auth settings endpoint
    const healthRes = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: supabaseKey,
      },
      cache: 'no-store',
    });

    if (!healthRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachable: false,
          status: healthRes.status,
          error: `Supabase endpoint returned HTTP ${healthRes.status}`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      reachable: true,
      projectUrl: supabaseUrl,
      sessionCheck: sessionError ? sessionError.message : 'ok',
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachable: false,
        error: error?.message || 'Supabase health check failed',
      },
      { status: 500 }
    );
  }
}
