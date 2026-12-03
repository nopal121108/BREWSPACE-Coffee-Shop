import { NextRequest, NextResponse } from 'next/server';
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

    if (product_id) query = query.eq('product_id', product_id);

    const { data: movements, error } = await query;
    if (error) throw new Error(error.message);

    const history = (movements || []).map((m: any) => {
      const product = Array.isArray(m.products) ? m.products[0] : m.products;
      const category = Array.isArray(product?.categories)
        ? product.categories[0]
        : product?.categories;

      return {
        id: m.id,
        product_id: m.product_id,
        change_type: m.change_type,
        quantity_change: Number(m.quantity_change),
        previous_stock: Number(m.previous_stock),
        current_stock: Number(m.current_stock),
        reference_id: m.reference_id,
        notes: m.notes,
        created_by: m.created_by,
        created_at: m.created_at,
        product_name: product?.name || 'Produk',
        image_url: product?.image_url,
        category_name: category?.name || 'Umum',
      };
    });

    return NextResponse.json({ success: true, history });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat riwayat stok dari Supabase.' },
      { status: 500 }
    );
  }
}
