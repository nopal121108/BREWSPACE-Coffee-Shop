import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    // 1. Ambil data dari Supabase PostgreSQL
    try {
      const supabase = await createClient();

      const [trxsRes, prodsRes, catsRes, recentTrxRes] = await Promise.all([
        supabase.from('transactions').select('total_amount, payment_status'),
        supabase.from('products').select('id, name, stock, min_stock, price, status, categories(name)'),
        supabase.from('categories').select('id, status'),
        supabase.from('transactions').select('*').order('created_at', { ascending: false }).limit(5)
      ]);

      if (prodsRes.data) {
        const allProducts = prodsRes.data;
        const activeProducts = allProducts.filter((p: any) => p.status === 'active');
        const activeCategories = catsRes.data ? catsRes.data.filter((c: any) => c.status === 'active') : [];

        let totalRevenue = 0;
        let totalTransactions = 0;
        if (trxsRes.data) {
          trxsRes.data.forEach((t: any) => {
            if (t.payment_status !== 'cancelled') {
              totalRevenue += Number(t.total_amount) || 0;
              totalTransactions += 1;
            }
          });
        }

        const lowStockProducts = activeProducts
          .filter((p: any) => Number(p.stock) <= Number(p.min_stock))
          .map((p: any) => ({
            id: p.id,
            name: p.name,
            stock: Number(p.stock),
            min_stock: Number(p.min_stock),
            price: Number(p.price),
            category_name: p.categories?.name || 'Umum'
          }))
          .sort((a, b) => a.stock - b.stock);

        return NextResponse.json({
          success: true,
          stats: {
            totalRevenue,
            totalTransactions,
            activeProducts: activeProducts.length,
            activeCategories: activeCategories.length,
            lowStockCount: lowStockProducts.length
          },
          lowStockProducts,
          recentTransactions: recentTrxRes.data || [],
          salesChart: [],
          topProducts: []
        });
      }
    } catch {
      // Supabase fallback
    }

    // 2. Fallback SQLite jika ada
    try {
      const revenueStats = (db.prepare(`
        SELECT 
          COALESCE(SUM(total_amount), 0) AS total_revenue,
          COUNT(id) AS total_transactions
        FROM transactions
        WHERE payment_status != 'cancelled'
      `).get() as any) || { total_revenue: 0, total_transactions: 0 };

      const activeProductsCount = (db.prepare(`
        SELECT COUNT(id) AS count FROM products WHERE status = 'active'
      `).get() as any)?.count || 0;

      const activeCategoriesCount = (db.prepare(`
        SELECT COUNT(id) AS count FROM categories WHERE status = 'active'
      `).get() as any)?.count || 0;

      const lowStockProducts = db.prepare(`
        SELECT p.id, p.name, p.stock, p.min_stock, p.price, c.name AS category_name
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.status = 'active' AND p.stock <= p.min_stock
        ORDER BY p.stock ASC
      `).all() || [];

      const recentTransactions = db.prepare(`
        SELECT t.id, t.invoice_number, t.cashier_name, t.total_amount, t.payment_method, t.payment_status, t.cancel_reason, t.created_at,
               COUNT(td.id) AS total_items
        FROM transactions t
        LEFT JOIN transaction_details td ON t.id = td.transaction_id
        GROUP BY t.id
        ORDER BY t.created_at DESC
        LIMIT 5
      `).all() || [];

      return NextResponse.json({
        success: true,
        stats: {
          totalRevenue: revenueStats.total_revenue,
          totalTransactions: revenueStats.total_transactions,
          activeProducts: activeProductsCount,
          activeCategories: activeCategoriesCount,
          lowStockCount: lowStockProducts.length
        },
        lowStockProducts,
        recentTransactions,
        salesChart: [],
        topProducts: []
      });
    } catch {
      // Local fallback
    }

    return NextResponse.json({
      success: true,
      stats: { totalRevenue: 0, totalTransactions: 0, activeProducts: 0, activeCategories: 0, lowStockCount: 0 },
      lowStockProducts: [],
      recentTransactions: [],
      salesChart: [],
      topProducts: []
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
