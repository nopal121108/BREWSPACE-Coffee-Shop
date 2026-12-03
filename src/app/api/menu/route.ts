import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = await createClient();

    const { data: sbCategories, error: catError } = await supabase
      .from('categories')
      .select('id, name, slug, description')
      .eq('status', 'active')
      .order('name', { ascending: true });

    const { data: sbProducts, error: prodError } = await supabase
      .from('products')
      .select(`
        id, name, price, stock, min_stock, image_url, description, status, category_id,
        categories ( id, name, slug )
      `)
      .eq('status', 'active')
      .order('name', { ascending: true });

    if (catError) throw new Error(catError.message);
    if (prodError) throw new Error(prodError.message);

    const formattedProducts = (sbProducts || []).map((p: any) => {
      const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
      return {
        id: p.id,
        name: p.name,
        price: Number(p.price),
        stock: Number(p.stock),
        min_stock: Number(p.min_stock),
        image_url: p.image_url,
        description: p.description,
        status: p.status,
        category_id: p.category_id,
        category_name: cat?.name || 'Umum',
        category_slug: cat?.slug || 'umum',
      };
    });

    return NextResponse.json({
      success: true,
      source: 'supabase',
      products: formattedProducts,
      categories: sbCategories || [],
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat menu dari Supabase.' },
      { status: 500 }
    );
  }
}
