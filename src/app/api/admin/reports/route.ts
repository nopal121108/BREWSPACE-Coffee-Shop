import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function localDateKey(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const period = searchParams.get('period') || '7days';
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');

  try {
    const supabase = await createClient();

    let start: Date | null = null;
    let end: Date | null = null;
    const now = new Date();

    if (period === 'today') {
      start = startOfDay(now);
      end = new Date(start);
      end.setDate(end.getDate() + 1);
    } else if (period === 'yesterday') {
      start = startOfDay(now);
      start.setDate(start.getDate() - 1);
      end = new Date(start);
      end.setDate(end.getDate() + 1);
    } else if (period === '7days') {
      start = startOfDay(now);
      start.setDate(start.getDate() - 6);
      end = new Date(start);
      end.setDate(end.getDate() + 7);
    } else if (period === 'this_month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    } else if (startDate && endDate) {
      start = new Date(`${startDate}T00:00:00`);
      end = new Date(`${endDate}T23:59:59.999`);
    }

    let trxQuery = supabase
      .from('transactions')
      .select('id, total_amount, payment_status, created_at')
      .neq('payment_status', 'cancelled');

    if (start) trxQuery = trxQuery.gte('created_at', start.toISOString());
    if (end) trxQuery = trxQuery.lte('created_at', end.toISOString());

    const { data: transactions, error: trxError } = await trxQuery;
    if (trxError) throw new Error(trxError.message);

    const trxs = (transactions || []).map((t: any) => ({
      ...t,
      total_amount: Number(t.total_amount) || 0,
    }));
    const ids = trxs.map((t: any) => t.id);

    let details: any[] = [];
    if (ids.length > 0) {
      const { data, error } = await supabase
        .from('transaction_details')
        .select('transaction_id, product_name, category_name, quantity, subtotal')
        .in('transaction_id', ids);
      if (error) throw new Error(error.message);
      details = data || [];
    }

    const totalRevenue = trxs.reduce((sum: number, t: any) => sum + t.total_amount, 0);
    const totalTransactions = trxs.length;
    const totalItemsSold = details.reduce(
      (sum: number, d: any) => sum + (Number(d.quantity) || 0),
      0
    );

    const dailyMap = new Map<string, { date: string; transaction_count: number; revenue: number }>();
    for (const t of trxs) {
      const key = localDateKey(new Date(t.created_at));
      const row = dailyMap.get(key) || { date: key, transaction_count: 0, revenue: 0 };
      row.transaction_count += 1;
      row.revenue += t.total_amount;
      dailyMap.set(key, row);
    }
    const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    const productMap = new Map<
      string,
      { product_name: string; category_name: string; total_quantity: number; total_revenue: number }
    >();
    const categoryMap = new Map<
      string,
      { category_name: string; total_quantity: number; total_revenue: number }
    >();

    for (const d of details) {
      const productName = d.product_name || 'Produk';
      const categoryName = d.category_name || 'Lainnya';
      const qty = Number(d.quantity) || 0;
      const revenue = Number(d.subtotal) || 0;

      const p = productMap.get(productName) || {
        product_name: productName,
        category_name: categoryName,
        total_quantity: 0,
        total_revenue: 0,
      };
      p.total_quantity += qty;
      p.total_revenue += revenue;
      productMap.set(productName, p);

      const c = categoryMap.get(categoryName) || {
        category_name: categoryName,
        total_quantity: 0,
        total_revenue: 0,
      };
      c.total_quantity += qty;
      c.total_revenue += revenue;
      categoryMap.set(categoryName, c);
    }

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.total_quantity - a.total_quantity)
      .slice(0, 10);
    const categoryBreakdown = Array.from(categoryMap.values()).sort(
      (a, b) => b.total_revenue - a.total_revenue
    );

    return NextResponse.json({
      success: true,
      report: {
        period: period || 'custom',
        summary: {
          totalRevenue,
          totalTransactions,
          averageOrderValue:
            totalTransactions > 0 ? Math.round(totalRevenue / totalTransactions) : 0,
          totalItemsSold,
        },
        dailyTrend,
        topProducts,
        categoryBreakdown,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat laporan dari Supabase.' },
      { status: 500 }
    );
  }
}
