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

  const { searchParams } = new URL(req.url);
  const product_id = searchParams.get('product_id');

  try {
    // 1. Ambil histori mutasi dari Supabase PostgreSQL
    try {
      const supabase = await createClient();
      let query = supabase
        .from('stock_movements')
        .select(`
          id, product_id, change_type, quantity_change, previous_stock, current_stock,
          reference_id, notes, created_by, created_at,
          products ( id, name, image_url, categories ( name ) )
        `)
        .order('created_at', { ascending: false })
        .limit(100);

      if (product_id) {
        query = query.eq('product_id', product_id);
      }

      const { data: movements, error } = await query;
      if (!error && movements) {
        const history = movements.map((m: any) => ({
          id: m.id,
          product_id: m.product_id,
          change_type: m.change_type,
          quantity_change: m.quantity_change,
          previous_stock: m.previous_stock,
          current_stock: m.current_stock,
          reference_id: m.reference_id,
          notes: m.notes,
          created_by: m.created_by,
          created_at: m.created_at,
          product_name: m.products?.name || 'Produk',
          image_url: m.products?.image_url,
          category_name: m.products?.categories?.name || 'Umum'
        }));
        return NextResponse.json({ success: true, history });
      }
    } catch {
      // Supabase fallback
    }

    // 2. Fallback SQLite jika ada
    try {
      let sql = `
        SELECT sm.*, p.name AS product_name, p.image_url, c.name AS category_name
        FROM stock_movements sm
        LEFT JOIN products p ON sm.product_id = p.id
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE 1=1
      `;
      const params: any[] = [];
      if (product_id) {
        sql += ' AND sm.product_id = ?';
        params.push(product_id);
      }
      sql += ' ORDER BY sm.created_at DESC LIMIT 100';

      const history = db.prepare(sql).all(...params);
      if (history) {
        return NextResponse.json({ success: true, history });
      }
    } catch {
      // Local db fallback
    }

    return NextResponse.json({ success: true, history: [] });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
