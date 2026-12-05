import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isAdminRequest } from '@/lib/adminAuth';
import { attachProductMetadata, buildFallbackProductPayload } from '@/lib/productMetadata';

export async function GET(req: NextRequest) {
  const supabase = createAdminClient();
  const { searchParams } = new URL(req.url);
  const showHidden = searchParams.get('all') === '1' && isAdminRequest(req);

  let query = supabase.from('products').select('*').order('created_at', { ascending: false });

  if (!showHidden) {
    query = query.neq('availability', 'hidden');
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const mapped = Array.isArray(data) ? data.map(attachProductMetadata) : [];
  return NextResponse.json(mapped);
}

export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const supabase = createAdminClient();
  const body = await req.json();

  // Try direct insert first (uses real columns when stock_in.sql is applied)
  let { data, error } = await supabase.from('products').insert(body).select().single();

  if (error && (error.message.includes('schema cache') || error.message.includes('does not exist'))) {
    const fallbackPayload = buildFallbackProductPayload(body);
    const retry = await supabase.from('products').insert(fallbackPayload).select().single();
    data = retry.data;
    error = retry.error;
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(attachProductMetadata(data), { status: 201 });
}
