import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { productId, changeType, quantity, actualStock, notes, direction } = body || {};

    if (!productId) {
      return NextResponse.json(
        { success: false, error: 'Bahan atau produk wajib dipilih.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const { data: product, error: findError } = await supabase
      .from('products')
      .select('id, name, stock')
      .eq('id', productId)
      .maybeSingle();

    if (findError) throw new Error(findError.message);
    if (!product) {
      return NextResponse.json({ success: false, error: 'Produk tidak ditemukan.' }, { status: 404 });
    }

    const prodName = product.name;
    const currentStock = Number(product.stock) || 0;
    let quantityChange = 0;
    let newStock = currentStock;

    if (changeType === 'restock') {
      const qty = parseInt(String(quantity), 10);
      if (!qty || isNaN(qty) || qty <= 0) {
        return NextResponse.json(
          { success: false, error: 'Jumlah stok masuk harus lebih dari 0 unit.' },
          { status: 400 }
        );
      }
      quantityChange = qty;
      newStock = currentStock + qty;
    } else if (changeType === 'adjustment') {
      if (actualStock !== undefined && actualStock !== null && actualStock !== '') {
        const actual = parseInt(String(actualStock), 10);
        if (isNaN(actual) || actual < 0) {
          return NextResponse.json(
            { success: false, error: 'Jumlah stok fisik sebenarnya tidak boleh bernilai negatif.' },
            { status: 400 }
          );
        }
        quantityChange = actual - currentStock;
        newStock = actual;
      } else {
        const qty = parseInt(String(quantity), 10);
        if (isNaN(qty) || qty <= 0) {
          return NextResponse.json(
            { success: false, error: 'Jumlah unit koreksi tidak valid.' },
            { status: 400 }
          );
        }
        const dir = direction === 'subtract' ? -1 : 1;
        quantityChange = dir * qty;
        newStock = currentStock + quantityChange;
      }

      if (newStock < 0) {
        return NextResponse.json(
          { success: false, error: `Stok tidak boleh minus/negatif. Stok saat ini: ${currentStock}` },
          { status: 400 }
        );
      }
    } else {
      return NextResponse.json(
        { success: false, error: 'Jenis perubahan stok tidak valid (restock / adjustment).' },
        { status: 400 }
      );
    }

    const noteText =
      notes || (changeType === 'restock' ? 'Restock bahan masuk' : 'Koreksi stok fisik');

    const { error: updateError } = await supabase
      .from('products')
      .update({ stock: newStock, updated_at: new Date().toISOString() })
      .eq('id', productId);

    if (updateError) throw new Error(updateError.message);

    const { error: movementError } = await supabase.from('stock_movements').insert({
      product_id: productId,
      change_type: changeType,
      quantity_change: quantityChange,
      previous_stock: currentStock,
      current_stock: newStock,
      notes: noteText,
      created_by: session.fullName,
    });

    if (movementError) throw new Error(movementError.message);

    const diffText = quantityChange >= 0 ? `+${quantityChange}` : `${quantityChange}`;
    return NextResponse.json({
      success: true,
      message:
        changeType === 'restock'
          ? `Berhasil restock ${prodName} sebanyak +${quantityChange} unit. Stok baru: ${newStock}.`
          : `Berhasil koreksi stok ${prodName} (Selisih: ${diffText}). Stok fisik saat ini: ${newStock}.`,
      currentStock: newStock,
      quantityChange,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memperbarui stok di Supabase.' },
      { status: 500 }
    );
  }
}
