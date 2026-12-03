import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function formatOrder(o: any) {
  return {
    id: o.id,
    orderNumber: o.order_number,
    customerId: o.customer_id,
    customerName: o.customer_name,
    tableNumber: o.table_number,
    notes: o.notes,
    items: o.items || [],
    subtotal: Number(o.subtotal),
    tax: Number(o.tax),
    totalAmount: Number(o.total_amount),
    status: o.status,
    statusNotes: o.status_notes,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    confirmedAt: o.confirmed_at,
    confirmedBy: o.confirmed_by,
    rejectedReason: o.rejected_reason,
    cancelledAt: o.cancelled_at,
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const customerId = searchParams.get('customerId');
    const catalog = searchParams.get('catalog');

    const supabase = await createClient();

    if (catalog === 'true') {
      const [{ data: products, error: productError }, { data: categories, error: categoryError }] =
        await Promise.all([
          supabase
            .from('products')
            .select('*, categories(id, name, slug)')
            .eq('status', 'active')
            .order('name', { ascending: true }),
          supabase.from('categories').select('*').eq('status', 'active').order('name', { ascending: true }),
        ]);

      if (productError) throw new Error(productError.message);
      if (categoryError) throw new Error(categoryError.message);

      return NextResponse.json({
        success: true,
        source: 'supabase',
        products: (products || []).map((p: any) => {
          const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
          return {
            ...p,
            price: Number(p.price),
            stock: Number(p.stock),
            min_stock: Number(p.min_stock),
            category_name: cat?.name || 'Umum',
            category_slug: cat?.slug || 'umum',
          };
        }),
        categories: categories || [],
      });
    }

    let query = supabase.from('orders').select('*').order('created_at', { ascending: false });
    if (customerId) query = query.eq('customer_id', customerId);

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    return NextResponse.json({
      success: true,
      source: 'supabase',
      orders: (data || []).map(formatOrder),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat pesanan dari Supabase.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { customerId, customerName, tableNumber, notes, items } = body || {};

    if (!customerName || !String(customerName).trim()) {
      return NextResponse.json(
        { success: false, error: 'Nama pelanggan wajib diisi.' },
        { status: 400 }
      );
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Keranjang belanja tidak boleh kosong.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const productIds = items
      .map((item: any) => Number(item.productId ?? item.id))
      .filter(Number.isFinite);

    const { data: dbProducts, error: productError } = await supabase
      .from('products')
      .select('id, name, price, status, categories(name)')
      .in('id', productIds);

    if (productError) throw new Error(productError.message);

    const productMap = new Map<number, any>();
    for (const p of dbProducts || []) {
      const cat = Array.isArray((p as any).categories) ? (p as any).categories[0] : (p as any).categories;
      productMap.set(Number((p as any).id), {
        ...(p as any),
        category_name: cat?.name || 'Umum',
      });
    }

    let subtotal = 0;
    const orderItems = items.map((item: any) => {
      const product = productMap.get(Number(item.productId ?? item.id));
      if (!product) {
        throw new Error(`Produk "${item.name || item.productId}" tidak ditemukan di Supabase.`);
      }
      if (product.status !== 'active') {
        throw new Error(`Produk "${product.name}" sedang nonaktif.`);
      }

      const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
      const price = Number(product.price) || 0;
      const itemSubtotal = price * qty;
      subtotal += itemSubtotal;

      return {
        productId: Number(product.id),
        name: product.name,
        categoryName: product.category_name,
        price,
        quantity: qty,
        subtotal: itemSubtotal,
        notes: item.notes || '',
      };
    });

    const tax = 0;
    const totalAmount = subtotal + tax;

    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(start);
    end.setDate(end.getDate() + 1);

    const { count } = await supabase
      .from('orders')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', start.toISOString())
      .lt('created_at', end.toISOString());

    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const orderNumber = `ORD-${y}${m}${d}-${String((count || 0) + 1).padStart(4, '0')}`;
    const finalCustomerId =
      customerId || `cust_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = now.toISOString();

    const { data: inserted, error: insertError } = await supabase
      .from('orders')
      .insert({
        id: orderNumber,
        order_number: orderNumber,
        customer_id: finalCustomerId,
        customer_name: String(customerName).trim(),
        table_number: tableNumber ? String(tableNumber).trim() : 'Meja Umum',
        notes: notes ? String(notes).trim() : '',
        items: orderItems,
        subtotal,
        tax,
        total_amount: totalAmount,
        status: 'menunggu_konfirmasi',
        status_notes: 'Pesanan telah diajukan dan sedang menunggu konfirmasi kasir.',
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('*')
      .single();

    if (insertError) throw new Error(insertError.message);

    return NextResponse.json(
      {
        success: true,
        message: 'Pesanan Anda berhasil diajukan! Menunggu konfirmasi kasir.',
        order: formatOrder(inserted),
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Terjadi kesalahan saat mengajukan pesanan.' },
      { status: 500 }
    );
  }
}
