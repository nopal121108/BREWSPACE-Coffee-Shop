import type { SupabaseClient } from '@supabase/supabase-js';
import type { SessionData } from '@/lib/auth';

export class CancelTransactionError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

/**
 * Cancels a transaction in Supabase and restores product stock. Shared by the
 * admin and POS cancellation endpoints so both follow the same rules.
 */
export async function cancelTransactionInSupabase(
  supabase: SupabaseClient,
  trxId: number,
  session: SessionData,
  reason: string,
  options: { adminOnly?: boolean } = {}
) {
  if (!reason || !reason.trim()) {
    throw new CancelTransactionError('Alasan pembatalan transaksi wajib diisi.', 400);
  }

  const { data: trx, error: trxError } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', trxId)
    .maybeSingle();

  if (trxError) throw new CancelTransactionError(trxError.message);
  if (!trx) throw new CancelTransactionError('Transaksi tidak ditemukan.', 404);
  if ((trx as any).payment_status === 'cancelled') {
    throw new CancelTransactionError('Transaksi ini sudah pernah dibatalkan sebelumnya.', 400);
  }
  if (options.adminOnly && session.role !== 'admin') {
    throw new CancelTransactionError('Unauthorized: Admin role required', 403);
  }
  if (session.role === 'kasir' && Number((trx as any).user_id) !== Number(session.userId)) {
    throw new CancelTransactionError(
      'Kasir hanya berhak membatalkan transaksi yang dibuat sendiri.',
      403
    );
  }

  const { data: details, error: detailError } = await supabase
    .from('transaction_details')
    .select('product_id, product_name, quantity')
    .eq('transaction_id', trxId);

  if (detailError) throw new CancelTransactionError(detailError.message);

  const productIds = Array.from(
    new Set((details || []).map((d: any) => Number(d.product_id)).filter(Number.isFinite))
  );

  const stockMap = new Map<number, number>();
  if (productIds.length > 0) {
    const { data: products, error: productError } = await supabase
      .from('products')
      .select('id, stock')
      .in('id', productIds);
    if (productError) throw new CancelTransactionError(productError.message);
    for (const p of products || []) {
      stockMap.set(Number((p as any).id), Number((p as any).stock) || 0);
    }
  }

  const previousStatus = (trx as any).payment_status;
  const nowIso = new Date().toISOString();
  const invoiceNumber = (trx as any).invoice_number;

  const { error: cancelError } = await supabase
    .from('transactions')
    .update({
      payment_status: 'cancelled',
      cancel_reason: reason.trim(),
      cancelled_at: nowIso,
      cancelled_by: session.fullName,
    })
    .eq('id', trxId);

  if (cancelError) throw new CancelTransactionError(cancelError.message);

  const restored: { id: number; previousStock: number }[] = [];

  try {
    for (const item of details || []) {
      const productId = Number((item as any).product_id);
      const qty = Number((item as any).quantity) || 0;
      const previousStock = stockMap.get(productId) ?? 0;
      const restoredStock = previousStock + qty;

      const { error: stockError } = await supabase
        .from('products')
        .update({ stock: restoredStock, updated_at: nowIso })
        .eq('id', productId);
      if (stockError) throw new Error(stockError.message);
      restored.push({ id: productId, previousStock });

      const { error: movementError } = await supabase.from('stock_movements').insert({
        product_id: productId,
        change_type: 'adjustment',
        quantity_change: qty,
        previous_stock: previousStock,
        current_stock: restoredStock,
        reference_id: invoiceNumber,
        notes: `Pembatalan Transaksi ${invoiceNumber}: ${reason.trim()}`,
        created_by: session.fullName,
        created_at: nowIso,
      });
      if (movementError) throw new Error(movementError.message);
    }
  } catch (error: any) {
    // Best-effort rollback: restore the transaction status and any stock already changed.
    await supabase
      .from('transactions')
      .update({
        payment_status: previousStatus,
        cancel_reason: null,
        cancelled_at: null,
        cancelled_by: null,
      })
      .eq('id', trxId);

    for (const row of restored) {
      await supabase.from('products').update({ stock: row.previousStock }).eq('id', row.id);
    }

    throw new CancelTransactionError(
      `Gagal mengembalikan stok: ${error?.message || 'unknown error'}`
    );
  }

  return { invoiceNumber };
}
