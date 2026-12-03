import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseEnv } from '@/lib/supabase/config';

/**
 * Read-only health check endpoint to verify Supabase configuration and
 * connectivity to both Supabase Auth and the application tables.
 */
export async function GET() {
  try {
    const { supabaseUrl, supabaseKey } = getSupabaseEnv();
    const supabase = await createClient();

    const { error: sessionError } = await supabase.auth.getSession();

    const healthRes = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      method: 'GET',
      headers: { apikey: supabaseKey },
      cache: 'no-store',
    });

    if (!healthRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachable: false,
          status: healthRes.status,
          error: `Supabase Auth endpoint returned HTTP ${healthRes.status}`,
        },
        { status: 502 }
      );
    }

    const tables: Record<string, { ok: boolean; count?: number; error?: string }> = {};
    for (const table of ['users', 'categories', 'products', 'transactions', 'stock_movements', 'settings']) {
      const { count, error } = await supabase
        .from(table)
        .select('*', { count: 'exact', head: true });

      tables[table] = error
        ? { ok: false, error: error.message }
        : { ok: true, count: count ?? 0 };
    }

    const databaseOk = Object.values(tables).every((t) => t.ok);

    return NextResponse.json({
      ok: databaseOk,
      configured: true,
      reachable: true,
      projectUrl: supabaseUrl,
      sessionCheck: sessionError ? sessionError.message : 'ok',
      database: { ok: databaseOk, tables },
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
