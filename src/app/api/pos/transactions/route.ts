import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const date = searchParams.get('date');

  try {
    const supabase = await createClient();
    let query = supabase
      .from('transactions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (session.role === 'kasir') {
      query = query.eq('user_id', session.userId);
    }

    if (date) {
      const start = new Date(`${date}T00:00:00`);
      const end = new Date(`${date}T23:59:59.999`);
      query = query.gte('created_at', start.toISOString()).lte('created_at', end.toISOString());
    }

    const { data: transactions, error } = await query;
    if (error) throw new Error(error.message);

    const ids = (transactions || []).map((t: any) => t.id);
    const counts = new Map<number, number>();

    if (ids.length > 0) {
      const { data: details, error: detailError } = await supabase
        .from('transaction_details')
        .select('transaction_id')
        .in('transaction_id', ids);
      if (detailError) throw new Error(detailError.message);

      for (const d of details || []) {
        const key = Number((d as any).transaction_id);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }

    const formatted = (transactions || []).map((t: any) => ({
      ...t,
      total_amount: Number(t.total_amount),
      subtotal: Number(t.subtotal),
      tax: Number(t.tax),
      discount: Number(t.discount),
      cash_received: Number(t.cash_received),
      change_amount: Number(t.change_amount),
      total_items: counts.get(Number(t.id)) || 0,
    }));

    return NextResponse.json({ success: true, transactions: formatted });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat transaksi dari Supabase.' },
      { status: 500 }
    );
  }
}
