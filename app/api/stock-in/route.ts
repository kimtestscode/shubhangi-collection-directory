import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isAdminRequest } from '@/lib/adminAuth';
import { attachProductMetadata } from '@/lib/productMetadata';
import { formatPieceCode, generateProductSku } from '@/lib/stockIn';
import { slugify } from '@/lib/utils';

/**
 * GET /api/stock-in
 * Lists Stock-In products with their `inventory_items`.
 * Supports ?filter=today|unprinted|all & ?q=... & ?availability=...
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();
  const { searchParams } = new URL(req.url);
  const filter = searchParams.get('filter') || 'all';
  const q = (searchParams.get('q') || '').trim().toLowerCase();
  const productId = searchParams.get('product_id');

  let itemsQuery = supabase
    .from('inventory_items')
    .select('*')
    .order('received_at', { ascending: false })
    .limit(500);

  if (productId) {
    itemsQuery = itemsQuery.eq('product_id', productId);
  }
  if (filter === 'unprinted') {
    itemsQuery = itemsQuery.is('label_printed_at', null);
  } else if (filter === 'today') {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    itemsQuery = itemsQuery.gte('received_at', startOfDay.toISOString());
  }

  const { data: items, error: itemsErr } = await itemsQuery;
  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 500 });
  }

  const productIds = Array.from(new Set((items || []).map((i) => i.product_id)));
  let productsMap: Record<string, any> = {};

  if (productIds.length > 0) {
    const { data: products, error: prodErr } = await supabase
      .from('products')
      .select('*')
      .in('id', productIds);
    if (prodErr) {
      return NextResponse.json({ error: prodErr.message }, { status: 500 });
    }
    for (const p of products || []) {
      productsMap[p.id] = attachProductMetadata(p);
    }
  }

  const grouped: Record<string, { product: any; items: any[] }> = {};
  for (const item of items || []) {
    const product = productsMap[item.product_id];
    if (!product) continue;

    if (q) {
      const matchesCode =
        item.item_code.toLowerCase().includes(q) ||
        (product.sku || '').toLowerCase().includes(q) ||
        (product.name || '').toLowerCase().includes(q) ||
        (product.category || '').toLowerCase().includes(q);
      if (!matchesCode) continue;
    }

    if (!grouped[product.id]) {
      grouped[product.id] = { product, items: [] };
    }
    grouped[product.id].items.push(item);
  }

  // Sort items ascending inside each product (-01, -02, -03...)
  const groups = Object.values(grouped).map((g) => ({
    product: g.product,
    items: g.items.sort((a, b) => a.item_code.localeCompare(b.item_code)),
  }));

  return NextResponse.json({ groups });
}

/**
 * POST /api/stock-in
 * Creates a product + N per-piece `inventory_items` rows in one call.
 */
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();
  const body = await req.json().catch(() => ({}));

  const quantity = Math.max(1, Math.min(200, Math.floor(Number(body.quantity) || 1)));
  const price = Number(body.price);
  if (isNaN(price) || price <= 0) {
    return NextResponse.json({ error: 'Valid selling price is required' }, { status: 400 });
  }

  const regularPrice =
    body.regular_price && Number(body.regular_price) > 0 ? Number(body.regular_price) : null;
  const category = String(body.category || 'Jewelry').trim() || 'Jewelry';
  const availability =
    body.availability === 'hidden' ? 'hidden' : 'available';
  const priceIncludesShipping = Boolean(body.price_includes_shipping);
  const images: string[] = Array.isArray(body.images) ? body.images.filter(Boolean) : [];
  const thumbnail = body.thumbnail || images[0] || null;
  const explicitSku = typeof body.sku === 'string' && body.sku.trim() ? body.sku.trim().toUpperCase() : null;

  let createdProduct: any = null;
  let finalSku = explicitSku || generateProductSku(category);

  // Retry auto-generated SKUs up to 5 times if collision occurs; reject explicit duplicate SKUs
  for (let attempt = 0; attempt < (explicitSku ? 1 : 5); attempt++) {
    if (!explicitSku && attempt > 0) {
      finalSku = generateProductSku(category);
    }

    const rawName = String(body.name || '').trim();
    const productName = rawName || `${category} ${finalSku}`;
    const slug = `${slugify(productName)}-${finalSku.toLowerCase()}`;

    const insertPayload = {
      sku: finalSku,
      barcode: finalSku,
      name: productName,
      slug,
      category,
      description: body.description ? String(body.description).trim() : null,
      price,
      regular_price: regularPrice,
      currency: 'INR',
      availability,
      images,
      thumbnail,
      featured: false,
      product_type: 'simple',
      stock_quantity: quantity,
      price_includes_shipping: priceIncludesShipping,
      rack_number: body.rack_number ? String(body.rack_number).trim() : null,
      box_number: body.box_number ? String(body.box_number).trim() : null,
      slot_number: body.slot_number ? String(body.slot_number).trim() : null,
      vendor_id: body.vendor_id ? String(body.vendor_id).trim() : null,
    };

    const { data, error } = await supabase
      .from('products')
      .insert(insertPayload)
      .select()
      .single();

    if (!error && data) {
      createdProduct = data;
      break;
    }

    if (error?.code === '23505') {
      if (explicitSku) {
        return NextResponse.json(
          { error: `SKU "${explicitSku}" already exists. Please use a different code.` },
          { status: 409 }
        );
      }
      continue;
    }

    return NextResponse.json(
      { error: error?.message || 'Failed to create product' },
      { status: 500 }
    );
  }

  if (!createdProduct) {
    return NextResponse.json(
      { error: 'Could not generate a unique product SKU. Please retry.' },
      { status: 500 }
    );
  }

  // Create `quantity` rows in `inventory_items`
  const nowIso = new Date().toISOString();
  const pieceRows = Array.from({ length: quantity }, (_, idx) => ({
    product_id: createdProduct.id,
    item_code: formatPieceCode(finalSku, idx + 1),
    status: 'in_stock',
    received_at: nowIso,
  }));

  const { data: createdItems, error: itemsErr } = await supabase
    .from('inventory_items')
    .insert(pieceRows)
    .select();

  if (itemsErr) {
    // Roll back product if inventory_items insert failed
    await supabase.from('products').delete().eq('id', createdProduct.id);
    return NextResponse.json({ error: itemsErr.message }, { status: 500 });
  }

  return NextResponse.json(
    {
      product: attachProductMetadata(createdProduct),
      items: createdItems || [],
    },
    { status: 201 }
  );
}

/**
 * PATCH /api/stock-in
 * Supports:
 * - action: 'mark_printed' with item_ids[]
 * - action: 'update_status' with product_id & availability
 */
export async function PATCH(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createAdminClient();
  const body = await req.json().catch(() => ({}));

  if (body.action === 'mark_printed' && Array.isArray(body.item_ids) && body.item_ids.length > 0) {
    const nowIso = new Date().toISOString();
    const { error } = await supabase
      .from('inventory_items')
      .update({ label_printed_at: nowIso })
      .in('id', body.item_ids);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, label_printed_at: nowIso });
  }

  if (body.action === 'update_status' && body.product_id && body.availability) {
    const allowed = new Set(['available', 'coming_soon', 'out_of_stock', 'hidden']);
    if (!allowed.has(body.availability)) {
      return NextResponse.json({ error: 'Invalid availability status' }, { status: 400 });
    }
    const { data, error } = await supabase
      .from('products')
      .update({ availability: body.availability })
      .eq('id', body.product_id)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, product: attachProductMetadata(data) });
  }

  return NextResponse.json({ error: 'Invalid PATCH action' }, { status: 400 });
}
