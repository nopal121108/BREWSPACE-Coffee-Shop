import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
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
      return NextResponse.json({ success: false, error: 'Bahan atau produk wajib dipilih.' }, { status: 400 });
    }

    let prodName = '';
    let currentStock = 0;

    // 1. Dapatkan stok produk saat ini dari Supabase atau SQLite
    let supabase: any = null;
    try {
      supabase = await createClient();
      const { data: pData } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('id', productId)
        .single();

      if (pData) {
        prodName = pData.name;
        currentStock = Number(pData.stock) || 0;
      }
    } catch {
      // Supabase lookup fallback
    }

    if (!prodName) {
      try {
        const prod = db.prepare('SELECT id, name, stock FROM products WHERE id = ?').get(productId) as any;
        if (prod) {
          prodName = prod.name;
          currentStock = Number(prod.stock) || 0;
        }
      } catch {
        // Local lookup fallback
      }
    }

    if (!prodName) {
      return NextResponse.json({ success: false, error: 'Produk tidak ditemukan.' }, { status: 404 });
    }

    let quantityChange = 0;
    let newStock = currentStock;

    if (changeType === 'restock') {
      const qty = parseInt(quantity, 10);
      if (!qty || isNaN(qty) || qty <= 0) {
        return NextResponse.json({ success: false, error: 'Jumlah stok masuk harus lebih dari 0 unit.' }, { status: 400 });
      }
      quantityChange = qty;
      newStock = currentStock + qty;
    } else if (changeType === 'adjustment') {
      if (actualStock !== undefined && actualStock !== null && actualStock !== '') {
        const actual = parseInt(actualStock, 10);
        if (isNaN(actual) || actual < 0) {
          return NextResponse.json({ success: false, error: 'Jumlah stok fisik sebenarnya tidak boleh bernilai negatif.' }, { status: 400 });
        }
        quantityChange = actual - currentStock;
        newStock = actual;
      } else {
        const qty = parseInt(quantity, 10);
        if (isNaN(qty) || qty <= 0) {
          return NextResponse.json({ success: false, error: 'Jumlah unit koreksi tidak valid.' }, { status: 400 });
        }
        const dir = direction === 'subtract' ? -1 : 1;
        quantityChange = dir * qty;
        newStock = currentStock + quantityChange;
      }

      if (newStock < 0) {
        return NextResponse.json({ success: false, error: `Stok tidak boleh minus/negatif. Stok saat ini: ${currentStock}` }, { status: 400 });
      }
    } else {
      return NextResponse.json({ success: false, error: 'Jenis perubahan stok tidak valid (restock / adjustment).' }, { status: 400 });
    }

    const noteText = notes || (changeType === 'restock' ? 'Restock bahan masuk' : 'Koreksi stok fisik');

    // 2. Update stok dan catat stock_movements ke Supabase PostgreSQL
    if (supabase) {
      try {
        await supabase
          .from('products')
          .update({
            stock: newStock,
            updated_at: new Date().toISOString()
          })
          .eq('id', productId);

        await supabase
          .from('stock_movements')
          .insert({
            product_id: productId,
            change_type: changeType,
            quantity_change: quantityChange,
            previous_stock: currentStock,
            current_stock: newStock,
            notes: noteText,
            created_by: session.fullName
          });
      } catch (sbErr) {
        console.warn('Failed to update stock in Supabase:', sbErr);
      }
    }

    // 3. Update lokal SQLite jika aktif
    try {
      db.prepare('UPDATE products SET stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newStock, productId);
      db.prepare(`
        INSERT INTO stock_movements (product_id, change_type, quantity_change, previous_stock, current_stock, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(productId, changeType, quantityChange, currentStock, newStock, noteText, session.fullName);
    } catch {
      // Ignore local db error on serverless
    }

    const diffText = quantityChange >= 0 ? `+${quantityChange}` : `${quantityChange}`;
    return NextResponse.json({
      success: true,
      message: changeType === 'restock'
        ? `Berhasil restock ${prodName} sebanyak +${quantityChange} unit. Stok baru: ${newStock}.`
        : `Berhasil koreksi stok ${prodName} (Selisih: ${diffText}). Stok fisik saat ini: ${newStock}.`,
      currentStock: newStock,
      quantityChange
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
