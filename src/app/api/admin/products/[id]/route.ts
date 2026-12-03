import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  const resolvedParams = await Promise.resolve(context.params);
  const id = parseInt(resolvedParams.id, 10);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ success: false, error: 'ID produk tidak valid.' }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data: existing, error: findError } = await supabase
      .from('products')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (findError) throw new Error(findError.message);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Produk tidak ditemukan.' }, { status: 404 });
    }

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

    const oldStock = Number(existing.stock) || 0;
    const newPrice = parseInt(String(price), 10);
    const newStock = stock !== undefined ? parseInt(String(stock), 10) : oldStock;
    const newMinStock =
      min_stock !== undefined ? parseInt(String(min_stock), 10) : Number(existing.min_stock) || 5;
    const newStatus = status || existing.status;
    const newImage = image_url || existing.image_url;

    const { error: updateError } = await supabase
      .from('products')
      .update({
        category_id: Number(category_id),
        name: String(name).trim(),
        description: description ? String(description).trim() : null,
        price: newPrice,
        stock: newStock,
        min_stock: newMinStock,
        image_url: newImage,
        status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (updateError) throw new Error(updateError.message);

    if (newStock !== oldStock) {
      const { error: movementError } = await supabase.from('stock_movements').insert({
        product_id: id,
        change_type: 'adjustment',
        quantity_change: newStock - oldStock,
        previous_stock: oldStock,
        current_stock: newStock,
        notes: 'Penyesuaian Manual saat Edit Produk',
        created_by: session.fullName,
      });
      if (movementError) {
        console.warn('Product updated but stock movement failed:', movementError.message);
      }
    }

    return NextResponse.json({ success: true, message: 'Produk berhasil diperbarui.' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memperbarui produk di Supabase.' },
      { status: 500 }
    );
  }
}
