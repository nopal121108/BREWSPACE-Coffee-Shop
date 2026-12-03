import { NextRequest, NextResponse } from 'next/server';
import { extractSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const supabase = await createClient();
    const [categoriesRes, productsRes] = await Promise.all([
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase.from('products').select('category_id'),
    ]);

    if (categoriesRes.error) throw new Error(categoriesRes.error.message);
    if (productsRes.error) throw new Error(productsRes.error.message);

    const counts = new Map<number, number>();
    for (const p of productsRes.data || []) {
      const key = Number((p as any).category_id);
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    const categories = (categoriesRes.data || []).map((c: any) => ({
      ...c,
      product_count: counts.get(Number(c.id)) || 0,
    }));

    return NextResponse.json({ success: true, categories });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal memuat kategori dari Supabase.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = extractSession(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Akses ditolak.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { name, description } = body || {};

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, error: 'Nama kategori wajib diisi.' }, { status: 400 });
    }

    const cleanName = String(name).trim();
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    const supabase = await createClient();
    const { data: existing, error: findError } = await supabase
      .from('categories')
      .select('id')
      .eq('slug', slug)
      .limit(1)
      .maybeSingle();

    if (findError) throw new Error(findError.message);
    if (existing) {
      return NextResponse.json(
        { success: false, error: 'Kategori dengan nama atau slug serupa sudah ada.' },
        { status: 400 }
      );
    }

    const { data: category, error } = await supabase
      .from('categories')
      .insert({
        name: cleanName,
        slug,
        description: description ? String(description).trim() : null,
        status: 'active',
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);

    return NextResponse.json(
      {
        success: true,
        message: 'Kategori berhasil ditambahkan.',
        category: { ...category, product_count: 0 },
      },
      { status: 201 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal menyimpan kategori ke Supabase.' },
      { status: 500 }
    );
  }
}
