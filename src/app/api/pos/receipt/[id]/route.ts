import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const resolvedParams = await Promise.resolve(context.params);
  const id = resolvedParams.id;
  const isNum = /^\d+$/.test(id);

  try {
    const supabase = await createClient();
    let query = supabase.from('transactions').select('*');
    query = isNum ? query.eq('id', parseInt(id, 10)) : query.eq('invoice_number', id);

    const { data: trx, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    if (!trx) {
      return NextResponse.json({ success: false, error: 'Transaksi tidak ditemukan.' }, { status: 404 });
    }

    const [itemsRes, settingsRes] = await Promise.all([
      supabase.from('transaction_details').select('*').eq('transaction_id', (trx as any).id),
      supabase.from('settings').select('key, value'),
    ]);

    if (itemsRes.error) throw new Error(itemsRes.error.message);
    if (settingsRes.error) throw new Error(settingsRes.error.message);

    const settings: Record<string, string> = {};
    for (const row of settingsRes.data || []) {
      settings[(row as any).key] = String((row as any).value ?? '');
    }

    return NextResponse.json({
      success: true,
      receipt: {
        ...trx,
        subtotal: Number((trx as any).subtotal),
        tax: Number((trx as any).tax),
        discount: Number((trx as any).discount),
        total_amount: Number((trx as any).total_amount),
        cash_received: Number((trx as any).cash_received),
        change_amount: Number((trx as any).change_amount),
        items: itemsRes.data || [],
        settings,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat struk dari Supabase.' },
      { status: 500 }
    );
  }
}
