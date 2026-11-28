import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  getAllOrders,
  getCustomerOrders,
  createOrder,
  generateOrderNumber,
  MOCK_PRODUCTS,
  MOCK_CATEGORIES
} from '@/lib/orders-store';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const customerId = searchParams.get('customerId');
    const catalog = searchParams.get('catalog');

    const supabase = await createClient();

    // If requested for menu catalog
    if (catalog === 'true') {
      const { data: sbProds } = await supabase
        .from('products')
        .select('*, categories(id, name, slug)')
        .eq('status', 'active');
      const { data: sbCats } = await supabase
        .from('categories')
        .select('*')
        .eq('status', 'active');

      if (sbProds && sbProds.length > 0) {
        return NextResponse.json({
          success: true,
          products: sbProds.map((p: any) => ({
            ...p,
            category_name: p.categories?.name,
            category_slug: p.categories?.slug
          })),
          categories: sbCats || MOCK_CATEGORIES
        });
      }

      return NextResponse.json({
        success: true,
        products: MOCK_PRODUCTS,
        categories: MOCK_CATEGORIES
      });
    }

    // Try fetching orders from Supabase
    let query = supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (customerId) {
      query = query.eq('customer_id', customerId);
    }

    const { data: sbOrders, error } = await query;

    if (!error && sbOrders) {
      const formatted = sbOrders.map((o: any) => ({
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
        cancelledAt: o.cancelled_at
      }));

      return NextResponse.json({
        success: true,
        orders: formatted
      });
    }

    // Fallback to in-memory orders if error
    if (customerId) {
      return NextResponse.json({
        success: true,
        orders: getCustomerOrders(customerId)
      });
    }

    return NextResponse.json({
      success: true,
      orders: getAllOrders()
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Gagal memuat pesanan.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { customerId, customerName, tableNumber, notes, items } = body || {};

    if (!customerName || !customerName.trim()) {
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

    // Calculate subtotal and verified items
    let subtotal = 0;
    const orderItems = items.map((item: any) => {
      const price = Number(item.price) || 0;
      const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
      const itemSubtotal = price * qty;
      subtotal += itemSubtotal;

      return {
        productId: item.productId || item.id,
        name: item.name,
        categoryName: item.categoryName || item.category_name,
        price,
        quantity: qty,
        subtotal: itemSubtotal,
        notes: item.notes || ''
      };
    });

    const tax = 0;
    const totalAmount = subtotal + tax;
    const orderNumber = generateOrderNumber();
    const now = new Date().toISOString();
    const finalCustomerId = customerId || `cust_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const newOrder = {
      id: orderNumber,
      orderNumber,
      customerId: finalCustomerId,
      customerName: customerName.trim(),
      tableNumber: tableNumber ? tableNumber.trim() : 'Meja Umum',
      notes: notes ? notes.trim() : '',
      items: orderItems,
      subtotal,
      tax,
      totalAmount,
      status: 'menunggu_konfirmasi',
      statusNotes: 'Pesanan telah diajukan dan sedang menunggu konfirmasi kasir.',
      createdAt: now,
      updatedAt: now
    };

    // Save to Supabase
    try {
      const supabase = await createClient();
      await supabase.from('orders').insert({
        id: newOrder.id,
        order_number: newOrder.orderNumber,
        customer_id: newOrder.customerId,
        customer_name: newOrder.customerName,
        table_number: newOrder.tableNumber,
        notes: newOrder.notes,
        items: newOrder.items,
        subtotal: newOrder.subtotal,
        tax: newOrder.tax,
        total_amount: newOrder.totalAmount,
        status: newOrder.status,
        status_notes: newOrder.statusNotes,
        created_at: newOrder.createdAt,
        updated_at: newOrder.updatedAt
      });
    } catch (sbErr) {
      console.warn('Failed to insert order to Supabase, keeping local copy:', sbErr);
    }

    // Keep in-memory store synchronized as fallback
    createOrder({
      customerId: finalCustomerId,
      customerName: customerName.trim(),
      tableNumber,
      notes,
      items: orderItems,
      subtotal,
      tax,
      totalAmount
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Pesanan Anda berhasil diajukan! Menunggu konfirmasi kasir.',
        order: newOrder
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Terjadi kesalahan saat mengajukan pesanan.' },
      { status: 500 }
    );
  }
}
