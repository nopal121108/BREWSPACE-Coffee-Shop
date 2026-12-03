import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function categoryOf(p: any) {
  return Array.isArray(p?.categories) ? p.categories[0] : p?.categories;
}

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const category_id = searchParams.get('category_id');
  const status = searchParams.get('status');
  const search = searchParams.get('search');

  try {
    const supabase = await createClient();
    let query = supabase
      .from('products')
      .select('*, categories(id, name, slug)')
      .order('id', { ascending: false });

    if (category_id) query = query.eq('category_id', category_id);
    if (status) query = query.eq('status', status);
    if (search && search.trim()) {
      const s = search.trim().replace(/[,()%]/g, ' ').trim();
      if (s) query = query.or(`name.ilike.%${s}%,description.ilike.%${s}%`);
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const products = (data || []).map((p: any) => {
      const cat = categoryOf(p);
      return {
        ...p,
        price: Number(p.price),
        stock: Number(p.stock),
        min_stock: Number(p.min_stock),
        category_name: cat?.name || 'Umum',
        category_slug: cat?.slug || 'umum',
      };
    });

    return NextResponse.json({ success: true, products });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat produk dari Supabase.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { name, category_id, price, stock, min_stock, description, image_url, status } = body || {};

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, error: 'Nama produk wajib diisi.' }, { status: 400 });
    }
    if (!category_id) {
      return NextResponse.json({ success: false, error: 'Kategori produk wajib dipilih.' }, { status: 400 });
    }
    if (price === undefined || isNaN(Number(price)) || Number(price) < 0) {
      return NextResponse.json({ success: false, error: 'Harga produk tidak valid.' }, { status: 400 });
    }

    const prodPrice = parseInt(String(price), 10);
    const prodStock = parseInt(String(stock || 0), 10);
    const prodMinStock = parseInt(String(min_stock || 5), 10);
    const prodStatus = status === 'inactive' ? 'inactive' : 'active';

    const supabase = await createClient();
    const { data: product, error } = await supabase
      .from('products')
      .insert({
        category_id: Number(category_id),
        name: String(name).trim(),
        description: description ? String(description).trim() : null,
        price: prodPrice,
        stock: prodStock,
        min_stock: prodMinStock,
        image_url: image_url || 'default-coffee.jpg',
        status: prodStatus,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);

    if (prodStock > 0) {
      const { error: movementError } = await supabase.from('stock_movements').insert({
        product_id: product.id,
        change_type: 'initial',
        quantity_change: prodStock,
        previous_stock: 0,
        current_stock: prodStock,
        notes: 'Stok Awal Produk Baru',
        created_by: session.fullName,
      });
      if (movementError) {
        console.warn('Product created but initial stock movement failed:', movementError.message);
      }
    }

    return NextResponse.json(
      { success: true, message: 'Produk berhasil ditambahkan.', productId: product.id },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal menyimpan produk ke Supabase.' },
      { status: 500 }
    );
  }
}
