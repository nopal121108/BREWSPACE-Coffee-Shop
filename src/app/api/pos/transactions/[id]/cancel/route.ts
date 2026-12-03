import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { cancelTransactionInSupabase, CancelTransactionError } from '@/lib/supabase/cancel-transaction';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = extractSession(req);
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const trxId = parseInt(id, 10);
  if (!Number.isFinite(trxId)) {
    return NextResponse.json({ success: false, error: 'ID transaksi tidak valid.' }, { status: 400 });
  }

  try {
    const { reason } = await req.json();
    const supabase = await createClient();
    const result = await cancelTransactionInSupabase(supabase, trxId, session, reason);

    return NextResponse.json({
      success: true,
      message: `Transaksi ${result.invoiceNumber} berhasil dibatalkan dan stok produk telah dikembalikan.`,
      invoiceNumber: result.invoiceNumber,
    });
  } catch (error: any) {
    const status = error instanceof CancelTransactionError ? error.status : 500;
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal membatalkan transaksi.' },
      { status }
    );
  }
}
