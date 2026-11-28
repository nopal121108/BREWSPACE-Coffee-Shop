import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { MOCK_PRODUCTS, MOCK_CATEGORIES } from '@/lib/orders-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // 1. Ambil data dari Supabase
    try {
      const supabase = await createClient();
      const { data: sbProds, error: pErr } = await supabase
        .from('products')
        .select('*, categories(id, name, slug)')
        .eq('status', 'active')
        .order('name', { ascending: true });

      const { data: sbCats, error: cErr } = await supabase
        .from('categories')
        .select('*')
        .eq('status', 'active')
        .order('name', { ascending: true });

      if (!pErr && !cErr && sbProds && sbProds.length > 0) {
        const formatted = sbProds.map((p: any) => ({
          ...p,
          price: Number(p.price),
          category_name: p.categories?.name,
          category_slug: p.categories?.slug
        }));
        return NextResponse.json({
          success: true,
          products: formatted,
          categories: sbCats || MOCK_CATEGORIES
        });
      }
    } catch {
      // Supabase fallback
    }

    // 2. Fallback local sqlite jika ada
    try {
      const products = db.prepare(`
        SELECT 
          p.id, p.name, p.price, p.stock, p.min_stock, p.image_url, p.description, p.status,
          c.id AS category_id, c.name AS category_name, c.slug AS category_slug
        FROM products p
        INNER JOIN categories c ON p.category_id = c.id
        WHERE p.status = 'active' AND c.status = 'active'
        ORDER BY c.name ASC, p.name ASC
      `).all() as any[];

      const categories = db.prepare(`
        SELECT id, name, slug 
        FROM categories 
        WHERE status = 'active' 
        ORDER BY name ASC
      `).all() as any[];

      if (products && products.length > 0) {
        return NextResponse.json({ success: true, products, categories });
      }
    } catch {
      // Local fallback
    }

    return NextResponse.json({
      success: true,
      products: MOCK_PRODUCTS,
      categories: MOCK_CATEGORIES
    });
  } catch (error: any) {
    return NextResponse.json({
      success: true,
      products: MOCK_PRODUCTS,
      categories: MOCK_CATEGORIES
    });
  }
}
