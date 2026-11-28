import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  getOrderById,
  updateOrderStatus,
  cancelCustomerOrder
} from '@/lib/orders-store';
import { extractSession } from '@/lib/auth';

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabase = await createClient();
    const { data: o, error } = await supabase
      .from('orders')
      .select('*')
      .or(`id.eq.${params.id},order_number.eq.${params.id}`)
      .single();

    if (!error && o) {
      const formatted = {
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
      };
      return NextResponse.json({ success: true, order: formatted });
    }

    // Fallback to in-memory
    const order = getOrderById(params.id);
    if (!order) {
      return NextResponse.json(
        { success: false, error: 'Pesanan tidak ditemukan.' },
        { status: 404 }
      );
    }
    return NextResponse.json({ success: true, order });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Gagal memuat detail pesanan.' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const body = await req.json();
    const { action, customerId, rejectedReason, statusNotes } = body || {};

    const supabase = await createClient();

    // Check order from Supabase
    const { data: o } = await supabase
      .from('orders')
      .select('*')
      .or(`id.eq.${params.id},order_number.eq.${params.id}`)
      .single();

    const currentOrder = o || getOrderById(params.id);
    if (!currentOrder) {
      return NextResponse.json(
        { success: false, error: 'Pesanan tidak ditemukan.' },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();

    // Customer cancellation
    if (action === 'cancel') {
      const orderCustId = o ? o.customer_id : currentOrder.customerId;
      const orderStatus = o ? o.status : currentOrder.status;

      if (!customerId || customerId !== orderCustId) {
        return NextResponse.json(
          { success: false, error: 'Anda hanya memiliki wewenang membatalkan pesanan milik Anda sendiri.' },
          { status: 400 }
        );
      }

      if (orderStatus !== 'menunggu_konfirmasi') {
        return NextResponse.json(
          { success: false, error: 'Pesanan tidak dapat dibatalkan karena sudah dikonfirmasi atau sedang diproses oleh kasir.' },
          { status: 400 }
        );
      }

      // Update Supabase
      if (o) {
        await supabase
          .from('orders')
          .update({
            status: 'dibatalkan',
            status_notes: 'Pesanan dibatalkan oleh pelanggan.',
            cancelled_at: now,
            updated_at: now
          })
          .eq('id', o.id);
      }

      cancelCustomerOrder(params.id, customerId);

      return NextResponse.json({
        success: true,
        message: 'Pesanan Anda telah berhasil dibatalkan.'
      });
    }

    // Cashier / Admin operations
    const session = extractSession(req);
    const cashierName = session?.fullName || 'Kasir';

    let targetStatus: any = null;
    let defaultNote = '';

    if (action === 'confirm') {
      targetStatus = 'dikonfirmasi';
      defaultNote = 'Pesanan dikonfirmasi oleh kasir dan masuk antrean.';
    } else if (action === 'reject') {
      targetStatus = 'ditolak';
      defaultNote = 'Pesanan tidak dapat diproses: ' + (rejectedReason || 'Ditolak');
    } else if (action === 'prepare') {
      targetStatus = 'sedang_disiapkan';
      defaultNote = 'Pesanan sedang disiapkan di bar / dapur.';
    } else if (action === 'ready') {
      targetStatus = 'siap_diambil';
      defaultNote = 'Pesanan siap diambil di counter pick-up.';
    } else if (action === 'complete') {
      targetStatus = 'selesai';
      defaultNote = 'Pesanan telah selesai diserahkan kepada pelanggan.';
    } else {
      return NextResponse.json(
        { success: false, error: 'Aksi pesanan tidak valid.' },
        { status: 400 }
      );
    }

    if (o) {
      const updateData: any = {
        status: targetStatus,
        status_notes: statusNotes || defaultNote,
        updated_at: now
      };

      if (targetStatus === 'dikonfirmasi') {
        updateData.confirmed_at = now;
        updateData.confirmed_by = cashierName;
      } else if (targetStatus === 'ditolak') {
        updateData.rejected_reason = rejectedReason || 'Pesanan ditolak oleh kasir.';
      }

      await supabase
        .from('orders')
        .update(updateData)
        .eq('id', o.id);
    }

    updateOrderStatus(params.id, targetStatus, {
      cashierName,
      rejectedReason,
      statusNotes
    });

    return NextResponse.json({
      success: true,
      message: `Status pesanan berhasil diperbarui menjadi ${targetStatus}.`
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Gagal memperbarui status pesanan.' },
      { status: 500 }
    );
  }
}
