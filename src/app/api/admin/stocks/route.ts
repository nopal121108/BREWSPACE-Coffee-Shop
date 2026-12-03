import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const supabase = await createClient();
    const { data: prods, error } = await supabase
      .from('products')
      .select(`
        id, name, price, stock, min_stock, status, image_url, category_id,
        categories ( id, name, slug )
      `)
      .order('stock', { ascending: true });

    if (error) throw new Error(error.message);

    const stocks = (prods || []).map((p: any) => {
      const currentStock = Number(p.stock) || 0;
      const minStock = Number(p.min_stock) || 5;
      const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
      let stockStatus: 'out_of_stock' | 'low_stock' | 'in_stock' = 'in_stock';

      if (currentStock <= 0) stockStatus = 'out_of_stock';
      else if (currentStock <= minStock) stockStatus = 'low_stock';

      return {
        id: p.id,
        name: p.name,
        price: Number(p.price),
        stock: currentStock,
        min_stock: minStock,
        status: p.status,
        image_url: p.image_url,
        category_name: cat?.name || 'Umum',
        stock_status: stockStatus,
      };
    });

    stocks.sort((a, b) => {
      const priority = (s: string) =>
        s === 'out_of_stock' ? 0 : s === 'low_stock' ? 1 : 2;
      const diff = priority(a.stock_status) - priority(b.stock_status);
      return diff !== 0 ? diff : a.stock - b.stock;
    });

    return NextResponse.json({ success: true, stocks });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat stok dari Supabase.' },
      { status: 500 }
    );
  }
}
