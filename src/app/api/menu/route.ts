import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { db } from '@/lib/db';
import { MOCK_PRODUCTS, MOCK_CATEGORIES } from '@/lib/orders-store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();

    // 1. Fetch live categories from Supabase
    const { data: sbCategories, error: catError } = await supabase
      .from('categories')
      .select('id, name, slug, description')
      .eq('status', 'active')
      .order('name', { ascending: true });

    // 2. Fetch live products from Supabase
    const { data: sbProducts, error: prodError } = await supabase
      .from('products')
      .select(`
        id, name, price, stock, min_stock, image_url, description, status, category_id,
        categories ( id, name, slug )
      `)
      .eq('status', 'active')
      .order('name', { ascending: true });

    if (!catError && !prodError && sbProducts && sbProducts.length > 0) {
      const formattedProducts = sbProducts.map((p: any) => ({
        id: p.id,
        name: p.name,
        price: Number(p.price),
        stock: p.stock,
        min_stock: p.min_stock,
        image_url: p.image_url,
        description: p.description,
        status: p.status,
        category_id: p.category_id,
        category_name: p.categories?.name || 'Umum',
        category_slug: p.categories?.slug || 'umum'
      }));

      return NextResponse.json({
        success: true,
        source: 'supabase',
        products: formattedProducts,
        categories: sbCategories && sbCategories.length > 0 ? sbCategories : MOCK_CATEGORIES
      });
    }

    // Fallback ke SQLite lokal jika ada kendala jaringan
    const localProducts = db.prepare(`
      SELECT 
        p.id, p.name, p.price, p.stock, p.min_stock, p.image_url, p.description, p.status,
        c.id AS category_id, c.name AS category_name, c.slug AS category_slug
      FROM products p
      INNER JOIN categories c ON p.category_id = c.id
      WHERE p.status = 'active' AND c.status = 'active'
      ORDER BY c.name ASC, p.name ASC
    `).all() as any[];

    const localCategories = db.prepare(`
      SELECT id, name, slug, description 
      FROM categories 
      WHERE status = 'active' 
      ORDER BY name ASC
    `).all() as any[];

    if (localProducts && localProducts.length > 0) {
      return NextResponse.json({
        success: true,
        source: 'database_local',
        products: localProducts,
        categories: localCategories && localCategories.length > 0 ? localCategories : MOCK_CATEGORIES
      });
    }

    return NextResponse.json({
      success: true,
      source: 'mock',
      products: MOCK_PRODUCTS,
      categories: MOCK_CATEGORIES
    });
  } catch (error: any) {
    return NextResponse.json({
      success: true,
      source: 'fallback',
      products: MOCK_PRODUCTS,
      categories: MOCK_CATEGORIES
    });
  }
}
