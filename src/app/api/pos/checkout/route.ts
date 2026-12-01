import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function generateInvoiceNumber(prefixNum: number) {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const prefix = `TRX-${year}${month}${day}-`;
  return `${prefix}${String(prefixNum).padStart(4, '0')}`;
}

export async function POST(req: NextRequest) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { items, cashReceived, customerName, notes, paymentMethod } = body || {};

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ success: false, error: 'Keranjang belanja tidak boleh kosong.' }, { status: 400 });
    }

    const finalMethod = ['cash', 'qris', 'transfer', 'debit'].includes(paymentMethod) ? paymentMethod : 'cash';
    let supabase: any = null;
    try {
      supabase = await createClient();
    } catch {
      // Supabase client fallback
    }

    // 1. Validasi & Ambil data produk (dari Supabase atau SQLite)
    let productMap = new Map<number, any>();
    if (supabase) {
      const pIds = items.map((i: any) => i.productId);
      const { data: dbProds, error } = await supabase
        .from('products')
        .select('id, name, price, stock, status, categories(name)')
        .in('id', pIds);

      if (!error && dbProds) {
        dbProds.forEach((p: any) => productMap.set(Number(p.id), {
          ...p,
          price: Number(p.price),
          stock: Number(p.stock),
          category_name: p.categories?.name || 'Umum'
        }));
      }
    }

    if (productMap.size === 0) {
      try {
        for (const item of items) {
          const prod = db.prepare(`
            SELECT p.id, p.name, p.price, p.stock, p.status, c.name AS category_name
            FROM products p
            LEFT JOIN categories c ON p.category_id = c.id
            WHERE p.id = ?
          `).get(item.productId) as any;
          if (prod) productMap.set(Number(prod.id), prod);
        }
      } catch {
        // Local db fallback
      }
    }

    let calculatedSubtotal = 0;
    const verifiedItems: any[] = [];
    const stockUpdates: { id: number; prevStock: number; newStock: number; qty: number; name: string }[] = [];

    for (const item of items) {
      const qty = parseInt(item.quantity, 10);
      if (isNaN(qty) || qty <= 0) {
        return NextResponse.json({ success: false, error: 'Jumlah produk harus lebih dari 0.' }, { status: 400 });
      }

      const prod = productMap.get(Number(item.productId));
      if (!prod) {
        return NextResponse.json({ success: false, error: `Produk ID #${item.productId} tidak ditemukan.` }, { status: 404 });
      }

      if (prod.status !== 'active') {
        return NextResponse.json({ success: false, error: `Produk "${prod.name}" sedang nonaktif.` }, { status: 400 });
      }

      if (prod.stock < qty) {
        return NextResponse.json({
          success: false,
          error: `Stok produk "${prod.name}" tidak mencukupi. Sisa stok: ${prod.stock}, diminta: ${qty}.`
        }, { status: 400 });
      }

      const itemPrice = Number(prod.price);
      const subtotalItem = itemPrice * qty;
      calculatedSubtotal += subtotalItem;

      verifiedItems.push({
        product_id: prod.id,
        product_name: prod.name,
        category_name: prod.category_name || 'Umum',
        price: itemPrice,
        quantity: qty,
        subtotal: subtotalItem
      });

      stockUpdates.push({
        id: prod.id,
        prevStock: prod.stock,
        newStock: prod.stock - qty,
        qty,
        name: prod.name
      });
    }

    // Ambil tax settings
    let taxPercentage = 0;
    try {
      if (supabase) {
        const { data: st } = await supabase.from('settings').select('value').eq('key', 'tax_percentage').single();
        if (st && st.value) taxPercentage = parseFloat(st.value) || 0;
      }
    } catch {
      // Tax settings fallback
    }

    const calculatedTax = Math.round((calculatedSubtotal * taxPercentage) / 100);
    const calculatedDiscount = 0;
    const finalTotalAmount = calculatedSubtotal + calculatedTax - calculatedDiscount;

    const cashReceivedNum = Number(cashReceived) || 0;
    if (finalMethod === 'cash' && cashReceivedNum < finalTotalAmount) {
      return NextResponse.json({
        success: false,
        error: `Uang tunai yang diterima (Rp ${cashReceivedNum.toLocaleString('id-ID')}) kurang dari total tagihan (Rp ${finalTotalAmount.toLocaleString('id-ID')}).`
      }, { status: 400 });
    }

    const changeAmount = finalMethod === 'cash' ? Math.max(0, cashReceivedNum - finalTotalAmount) : 0;
    const cashReceivedFinal = finalMethod === 'cash' ? cashReceivedNum : finalTotalAmount;

    // Generate Invoice Number
    let nextSeq = 1;
    if (supabase) {
      try {
        const { count } = await supabase.from('transactions').select('*', { count: 'exact', head: true });
        nextSeq = (count || 0) + 1;
      } catch {
        nextSeq = Date.now() % 10000;
      }
    }
    const invoiceNumber = generateInvoiceNumber(nextSeq);
    const nowIso = new Date().toISOString();

    let transactionId = Date.now();

    // 2. Simpan Transaksi & Detail ke Supabase PostgreSQL
    if (supabase) {
      try {
        const { data: trxData, error: trxErr } = await supabase
          .from('transactions')
          .insert({
            invoice_number: invoiceNumber,
            user_id: session.userId,
            cashier_name: session.fullName,
            subtotal: calculatedSubtotal,
            tax: calculatedTax,
            discount: calculatedDiscount,
            total_amount: finalTotalAmount,
            cash_received: cashReceivedFinal,
            change_amount: changeAmount,
            payment_method: finalMethod,
            payment_status: 'completed',
            customer_name: customerName ? customerName.trim() : 'Pelanggan Umum',
            notes: notes ? notes.trim() : null,
            created_at: nowIso
          })
          .select('id')
          .single();

        if (trxData) {
          transactionId = trxData.id;

          // Insert Transaction Details
          const detailInserts = verifiedItems.map((vi) => ({
            transaction_id: transactionId,
            product_id: vi.product_id,
            product_name: vi.product_name,
            category_name: vi.category_name,
            price: vi.price,
            quantity: vi.quantity,
            subtotal: vi.subtotal
          }));
          await supabase.from('transaction_details').insert(detailInserts);

          // Update Stock & Catat Stock Movement untuk setiap item
          for (const su of stockUpdates) {
            await supabase
              .from('products')
              .update({ stock: su.newStock, updated_at: nowIso })
              .eq('id', su.id);

            await supabase
              .from('stock_movements')
              .insert({
                product_id: su.id,
                change_type: 'sale',
                quantity_change: -su.qty,
                previous_stock: su.prevStock,
                current_stock: su.newStock,
                reference_id: invoiceNumber,
                notes: `Penjualan POS - No. Faktur ${invoiceNumber}`,
                created_by: session.fullName,
                created_at: nowIso
              });
          }
        }
      } catch (sbErr) {
        console.warn('Failed to commit POS transaction to Supabase:', sbErr);
      }
    }

    // 3. Simpan ke database lokal SQLite jika aktif
    try {
      db.prepare(`
        INSERT INTO transactions (
          invoice_number, user_id, cashier_name, subtotal, tax, discount,
          total_amount, cash_received, change_amount, payment_method, payment_status,
          customer_name, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceNumber, session.userId, session.fullName, calculatedSubtotal, calculatedTax, calculatedDiscount,
        finalTotalAmount, cashReceivedFinal, changeAmount, finalMethod, 'completed',
        customerName ? customerName.trim() : 'Pelanggan Umum', notes ? notes.trim() : null, nowIso
      );

      for (const vi of verifiedItems) {
        db.prepare(`
          INSERT INTO transaction_details (transaction_id, product_id, product_name, category_name, price, quantity, subtotal)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(transactionId, vi.product_id, vi.product_name, vi.category_name, vi.price, vi.quantity, vi.subtotal);
      }

      for (const su of stockUpdates) {
        db.prepare('UPDATE products SET stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(su.newStock, su.id);
        db.prepare(`
          INSERT INTO stock_movements (product_id, change_type, quantity_change, previous_stock, current_stock, reference_id, notes, created_by)
          VALUES (?, 'sale', ?, ?, ?, ?, ?, ?)
        `).run(su.id, -su.qty, su.prevStock, su.newStock, invoiceNumber, `Penjualan POS - No. Faktur ${invoiceNumber}`, session.fullName);
      }
    } catch {
      // Local db fallback
    }

    return NextResponse.json({
      success: true,
      message: 'Transaksi berhasil diselesaikan.',
      transaction: {
        id: transactionId,
        invoice_number: invoiceNumber,
        cashier_name: session.fullName,
        subtotal: calculatedSubtotal,
        tax: calculatedTax,
        discount: calculatedDiscount,
        total_amount: finalTotalAmount,
        cash_received: cashReceivedFinal,
        change_amount: changeAmount,
        payment_method: finalMethod,
        customer_name: customerName ? customerName.trim() : 'Pelanggan Umum',
        notes,
        created_at: nowIso,
        items: verifiedItems
      }
    }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Terjadi kesalahan sistem.' }, { status: 500 });
  }
}
