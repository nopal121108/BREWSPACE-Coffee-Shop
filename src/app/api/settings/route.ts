import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.from('settings').select('key, value');

    if (error) throw new Error(error.message);

    const settings: Record<string, string> = {};
    for (const row of data || []) {
      settings[(row as any).key] = String((row as any).value ?? '');
    }

    return NextResponse.json({ success: true, settings, source: 'supabase' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat pengaturan dari Supabase.' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const entries = Object.entries(body || {}).filter(
      ([key, value]) => typeof key === 'string' && key.length > 0 && value !== undefined
    );

    if (entries.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Tidak ada pengaturan yang dikirim.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const rows = entries.map(([key, value]) => ({ key, value: String(value) }));

    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    if (error) throw new Error(error.message);

    return NextResponse.json({ success: true, message: 'Pengaturan berhasil diperbarui.' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal menyimpan pengaturan ke Supabase.' },
      { status: 500 }
    );
  }
}
