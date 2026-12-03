import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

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

    if (pErr) throw new Error(pErr.message);
    if (cErr) throw new Error(cErr.message);

    const products = (sbProds || []).map((p: any) => {
      const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
      return {
        ...p,
        price: Number(p.price),
        stock: Number(p.stock),
        min_stock: Number(p.min_stock),
        category_name: cat?.name || 'Umum',
        category_slug: cat?.slug || 'umum',
      };
    });

    return NextResponse.json({
      success: true,
      source: 'supabase',
      products,
      categories: sbCats || [],
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat produk POS dari Supabase.' },
      { status: 500 }
    );
  }
}
