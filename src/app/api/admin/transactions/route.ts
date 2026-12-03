import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const search = searchParams.get('search');

  try {
    const supabase = await createClient();
    let query = supabase.from('transactions').select('*').order('created_at', { ascending: false });

    if (startDate) query = query.gte('created_at', `${startDate}T00:00:00`);
    if (endDate) query = query.lte('created_at', `${endDate}T23:59:59.999`);
    if (search && search.trim()) {
      const s = search.trim().replace(/[,()%]/g, ' ').trim();
      if (s) {
        query = query.or(
          `invoice_number.ilike.%${s}%,cashier_name.ilike.%${s}%,customer_name.ilike.%${s}%`
        );
      }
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
