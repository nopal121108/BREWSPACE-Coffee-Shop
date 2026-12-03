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

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const supabase = await createClient();

    const [trxsRes, prodsRes, catsRes, recentTrxRes, detailsRes] = await Promise.all([
      supabase.from('transactions').select('id, total_amount, payment_status, created_at'),
      supabase.from('products').select('id, name, stock, min_stock, price, status, categories(name)'),
      supabase.from('categories').select('id, status'),
      supabase.from('transactions').select('*').order('created_at', { ascending: false }).limit(5),
      supabase
        .from('transaction_details')
        .select('transaction_id, product_name, category_name, quantity, subtotal'),
    ]);

    for (const res of [trxsRes, prodsRes, catsRes, recentTrxRes, detailsRes]) {
      if (res.error) throw new Error(res.error.message);
    }

    const transactions = trxsRes.data || [];
    const allProducts = prodsRes.data || [];
    const activeProducts = allProducts.filter((p: any) => p.status === 'active');
    const activeCategories = (catsRes.data || []).filter((c: any) => c.status === 'active');
    const completedTransactions = transactions.filter(
      (t: any) => t.payment_status !== 'cancelled'
    );
    const completedIds = new Set(completedTransactions.map((t: any) => t.id));

    const totalRevenue = completedTransactions.reduce(
      (sum: number, t: any) => sum + (Number(t.total_amount) || 0),
      0
    );

    const lowStockProducts = activeProducts
      .filter((p: any) => Number(p.stock) <= Number(p.min_stock))
      .map((p: any) => {
        const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
        return {
          id: p.id,
          name: p.name,
          stock: Number(p.stock),
          min_stock: Number(p.min_stock),
          price: Number(p.price),
          category_name: cat?.name || 'Umum',
        };
      })
      .sort((a, b) => a.stock - b.stock);

    // 7-day sales trend (includes today).
    const today = new Date();
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      days.push(localDateKey(d));
    }
    const trendMap = new Map<string, { date: string; daily_revenue: number; transaction_count: number }>();
    for (const day of days) {
      trendMap.set(day, { date: day, daily_revenue: 0, transaction_count: 0 });
    }
    for (const t of completedTransactions) {
      const key = localDateKey(new Date(t.created_at));
      const row = trendMap.get(key);
      if (row) {
        row.daily_revenue += Number(t.total_amount) || 0;
        row.transaction_count += 1;
      }
    }
    const salesChart7Days = Array.from(trendMap.values());

    // Top products across non-cancelled transactions.
    const productMap = new Map<string, { product_name: string; category_name: string; total_sold: number; total_revenue: number }>();
    for (const d of detailsRes.data || []) {
      if (!completedIds.has((d as any).transaction_id)) continue;
      const name = (d as any).product_name || 'Produk';
      const row = productMap.get(name) || {
        product_name: name,
        category_name: (d as any).category_name || 'Umum',
        total_sold: 0,
        total_revenue: 0,
      };
      row.total_sold += Number((d as any).quantity) || 0;
      row.total_revenue += Number((d as any).subtotal) || 0;
      productMap.set(name, row);
    }
    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.total_sold - a.total_sold)
      .slice(0, 5);

    return NextResponse.json({
      success: true,
      stats: {
        totalRevenue,
        totalTransactions: completedTransactions.length,
        activeProducts: activeProducts.length,
        activeCategories: activeCategories.length,
        lowStockCount: lowStockProducts.length,
        salesChart7Days,
        topProducts,
      },
      lowStockProducts,
      recentTransactions: recentTrxRes.data || [],
      salesChart: salesChart7Days,
      topProducts,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat statistik dari Supabase.' },
      { status: 500 }
    );
  }
}
