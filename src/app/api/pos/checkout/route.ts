import { NextRequest, NextResponse } from 'next/server';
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
      return NextResponse.json(
        { success: false, error: 'Keranjang belanja tidak boleh kosong.' },
        { status: 400 }
      );
    }

    const finalMethod = ['cash', 'qris', 'transfer', 'debit'].includes(paymentMethod)
      ? paymentMethod
      : 'cash';

    const supabase = await createClient();
    const productIds = items.map((i: any) => Number(i.productId)).filter(Number.isFinite);

    const { data: dbProds, error: productError } = await supabase
      .from('products')
      .select('id, name, price, stock, status, categories(name)')
      .in('id', productIds);

    if (productError) throw new Error(productError.message);

    const productMap = new Map<number, any>();
    for (const p of dbProds || []) {
      const cat = Array.isArray((p as any).categories)
        ? (p as any).categories[0]
        : (p as any).categories;
      productMap.set(Number((p as any).id), {
        ...(p as any),
        price: Number((p as any).price),
        stock: Number((p as any).stock),
        category_name: cat?.name || 'Umum',
      });
    }

    let calculatedSubtotal = 0;
    const verifiedItems: any[] = [];
    const stockUpdates: { id: number; prevStock: number; newStock: number; qty: number; name: string }[] = [];

    for (const item of items) {
      const qty = parseInt(String(item.quantity), 10);
      if (isNaN(qty) || qty <= 0) {
        return NextResponse.json(
          { success: false, error: 'Jumlah produk harus lebih dari 0.' },
          { status: 400 }
        );
      }

      const prod = productMap.get(Number(item.productId));
      if (!prod) {
        return NextResponse.json(
          { success: false, error: `Produk ID #${item.productId} tidak ditemukan di Supabase.` },
          { status: 404 }
        );
      }
      if (prod.status !== 'active') {
        return NextResponse.json(
          { success: false, error: `Produk "${prod.name}" sedang nonaktif.` },
          { status: 400 }
        );
      }
      if (prod.stock < qty) {
        return NextResponse.json(
          {
            success: false,
            error: `Stok produk "${prod.name}" tidak mencukupi. Sisa stok: ${prod.stock}, diminta: ${qty}.`,
          },
          { status: 400 }
        );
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
        subtotal: subtotalItem,
      });

      stockUpdates.push({
        id: prod.id,
        prevStock: prod.stock,
        newStock: prod.stock - qty,
        qty,
        name: prod.name,
      });
    }

    let taxPercentage = 0;
    const { data: taxSetting } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'tax_percentage')
      .maybeSingle();
    if (taxSetting?.value) taxPercentage = parseFloat(String(taxSetting.value)) || 0;

    const calculatedTax = Math.round((calculatedSubtotal * taxPercentage) / 100);
    const calculatedDiscount = 0;
    const finalTotalAmount = calculatedSubtotal + calculatedTax - calculatedDiscount;

    const cashReceivedNum = Number(cashReceived) || 0;
    if (finalMethod === 'cash' && cashReceivedNum < finalTotalAmount) {
      return NextResponse.json(
        {
          success: false,
          error: `Uang tunai yang diterima (Rp ${cashReceivedNum.toLocaleString('id-ID')}) kurang dari total tagihan (Rp ${finalTotalAmount.toLocaleString('id-ID')}).`,
        },
        { status: 400 }
      );
    }

    const changeAmount = finalMethod === 'cash' ? Math.max(0, cashReceivedNum - finalTotalAmount) : 0;
    const cashReceivedFinal = finalMethod === 'cash' ? cashReceivedNum : finalTotalAmount;

    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const { count } = await supabase
      .from('transactions')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', dayStart.toISOString())
      .lt('created_at', dayEnd.toISOString());

    const invoiceNumber = generateInvoiceNumber((count || 0) + 1);
    const nowIso = now.toISOString();

    const { data: transaction, error: trxError } = await supabase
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
        customer_name: customerName ? String(customerName).trim() : 'Pelanggan Umum',
        notes: notes ? String(notes).trim() : null,
        created_at: nowIso,
      })
      .select('*')
      .single();

    if (trxError) throw new Error(trxError.message);

    const { error: detailError } = await supabase.from('transaction_details').insert(
      verifiedItems.map((vi) => ({
        transaction_id: transaction.id,
        product_id: vi.product_id,
        product_name: vi.product_name,
        category_name: vi.category_name,
        price: vi.price,
        quantity: vi.quantity,
        subtotal: vi.subtotal,
      }))
    );

    if (detailError) {
      await supabase.from('transactions').delete().eq('id', transaction.id);
      throw new Error(detailError.message);
    }

    const processed: { id: number; prevStock: number }[] = [];

    try {
      for (const su of stockUpdates) {
        const { error: stockError } = await supabase
          .from('products')
          .update({ stock: su.newStock, updated_at: nowIso })
          .eq('id', su.id);
        if (stockError) throw new Error(stockError.message);
        processed.push({ id: su.id, prevStock: su.prevStock });

        const { error: movementError } = await supabase.from('stock_movements').insert({
          product_id: su.id,
          change_type: 'sale',
          quantity_change: -su.qty,
          previous_stock: su.prevStock,
          current_stock: su.newStock,
          reference_id: invoiceNumber,
          notes: `Penjualan POS - No. Faktur ${invoiceNumber}`,
          created_by: session.fullName,
          created_at: nowIso,
        });
        if (movementError) throw new Error(movementError.message);
      }
    } catch (stockFailure) {
      // Best-effort rollback so a failed checkout does not leave partial stock.
      for (const p of processed) {
        await supabase.from('products').update({ stock: p.prevStock }).eq('id', p.id);
      }
      await supabase.from('transaction_details').delete().eq('transaction_id', transaction.id);
      await supabase.from('transactions').delete().eq('id', transaction.id);
      throw stockFailure;
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Transaksi berhasil diselesaikan.',
        transaction: {
          ...transaction,
          items: verifiedItems,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Terjadi kesalahan sistem saat checkout.' },
      { status: 500 }
    );
  }
}
