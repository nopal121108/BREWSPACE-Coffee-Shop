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
    // 1. Ambil data stok produk dari Supabase PostgreSQL
    try {
      const supabase = await createClient();
      const { data: prods, error } = await supabase
        .from('products')
        .select(`
          id, name, price, stock, min_stock, status, image_url, category_id,
          categories ( id, name, slug )
        `)
        .order('stock', { ascending: true });

      if (!error && prods && prods.length > 0) {
        const stocks = prods.map((p: any) => {
          const currentStock = Number(p.stock) || 0;
          const minStock = Number(p.min_stock) || 5;
          let stockStatus: 'out_of_stock' | 'low_stock' | 'in_stock' = 'in_stock';

          if (currentStock <= 0) {
            stockStatus = 'out_of_stock';
          } else if (currentStock <= minStock) {
            stockStatus = 'low_stock';
          }

          return {
            id: p.id,
            name: p.name,
            price: Number(p.price),
            stock: currentStock,
            min_stock: minStock,
            status: p.status,
            image_url: p.image_url,
            category_name: p.categories?.name || 'Umum',
            stock_status: stockStatus
          };
        });

        // Urutkan: stok habis dan stok menipis berada di atas
        stocks.sort((a, b) => {
          const aPriority = a.stock_status === 'out_of_stock' ? 0 : a.stock_status === 'low_stock' ? 1 : 2;
          const bPriority = b.stock_status === 'out_of_stock' ? 0 : b.stock_status === 'low_stock' ? 1 : 2;
          if (aPriority !== bPriority) return aPriority - bPriority;
          return a.stock - b.stock;
        });

        return NextResponse.json({ success: true, stocks });
      }
    } catch {
      // Supabase fallback
    }

    // 2. Fallback database lokal jika ada
    try {
      const stocks = db.prepare(`
        SELECT 
          p.id, p.name, p.price, p.stock, p.min_stock, p.status, p.image_url,
          c.name AS category_name,
          CASE 
            WHEN p.stock <= 0 THEN 'out_of_stock'
            WHEN p.stock <= p.min_stock THEN 'low_stock'
            ELSE 'in_stock'
          END AS stock_status
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        ORDER BY 
          CASE WHEN p.stock <= p.min_stock THEN 0 ELSE 1 END,
          p.stock ASC
      `).all();

      if (stocks && stocks.length > 0) {
        return NextResponse.json({ success: true, stocks });
      }
    } catch {
      // Local db fallback
    }

    return NextResponse.json({ success: true, stocks: [] });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
