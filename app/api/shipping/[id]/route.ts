import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isAdminRequest } from '@/lib/adminAuth';
import { COURIER_META, CourierPartner, setNoteTag, setDelayRemark } from '@/lib/shipping';

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

// Update shipping record (courier, tracking ID, photo, whatsapp_sent status, notes)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(req)) return unauthorized();

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const supabase = createAdminClient();

  const updates: Record<string, unknown> = {};

  if (typeof body.courier_partner !== 'undefined') {
    updates.courier_partner = body.courier_partner || null;
  }

  if (typeof body.tracking_number !== 'undefined') {
    const docket = typeof body.tracking_number === 'string' ? body.tracking_number.trim() : null;
    updates.tracking_number = docket;

    // Automatically compute tracking URL if not explicitly given
    if (body.courier_partner && docket) {
      const partnerMeta = COURIER_META[body.courier_partner as CourierPartner];
      if (partnerMeta) {
        updates.tracking_url = partnerMeta.getTrackingUrl(docket);
      }
    }
  }

  if (typeof body.tracking_url !== 'undefined') {
    updates.tracking_url = typeof body.tracking_url === 'string' ? body.tracking_url.trim() : null;
  }

  if (typeof body.docket_photo_url !== 'undefined') {
    updates.docket_photo_url = typeof body.docket_photo_url === 'string' ? body.docket_photo_url.trim() : null;
  }

  if (typeof body.shipping_cost !== 'undefined') {
    updates.shipping_cost = body.shipping_cost === null || body.shipping_cost === '' ? null : Number(body.shipping_cost);
  }

  if (typeof body.partner_submitted_at !== 'undefined') {
    updates.partner_submitted_at = body.partner_submitted_at;
  }

  if (typeof body.whatsapp_sent === 'boolean') {
    updates.whatsapp_sent = body.whatsapp_sent;
    updates.whatsapp_sent_at = body.whatsapp_sent ? new Date().toISOString() : null;
  }

  if (typeof body.status === 'string') {
    updates.status = body.status;
  } else if (updates.tracking_number) {
    // If tracking number was added, promote status to dispatched
    updates.status = 'dispatched';
  }

  if (typeof body.customer_name !== 'undefined') {
    updates.customer_name = body.customer_name ? String(body.customer_name).trim() : null;
  }

  if (typeof body.customer_mobile !== 'undefined') {
    updates.customer_mobile = body.customer_mobile ? String(body.customer_mobile).trim() : null;
  }

  if (typeof body.customer_address !== 'undefined') {
    updates.customer_address = body.customer_address ? String(body.customer_address).trim() : null;
  }

  if (typeof body.customer_landmark !== 'undefined' && body.customer_landmark) {
    const lm = String(body.customer_landmark).trim();
    if (lm) {
      const currentAddr = typeof updates.customer_address === 'string' ? updates.customer_address : '';
      if (currentAddr) {
        if (!currentAddr.toLowerCase().includes(lm.toLowerCase())) {
          const formattedLm = /^landmark\b/i.test(lm) ? lm : `Landmark: ${lm}`;
          updates.customer_address = `${currentAddr}, ${formattedLm}`;
        }
      } else {
        updates.customer_address = /^landmark\b/i.test(lm) ? lm : `Landmark: ${lm}`;
      }
    }
  }

  if (typeof body.customer_city !== 'undefined') {
    updates.customer_city = body.customer_city ? String(body.customer_city).trim() : null;
  }

  if (typeof body.customer_pincode !== 'undefined') {
    updates.customer_pincode = body.customer_pincode ? String(body.customer_pincode).trim() : null;
  }

  if (typeof body.shipped_at !== 'undefined') {
    if (body.shipped_at === null || body.shipped_at === '') {
      updates.shipped_at = null;
    } else {
      const parsed = new Date(body.shipped_at);
      if (!isNaN(parsed.getTime())) {
        updates.shipped_at = parsed.toISOString();
      }
    }
  }

  if (typeof body.handed_to !== 'undefined') {
    updates.handed_to = typeof body.handed_to === 'string' ? body.handed_to.trim() : null;
  }

  if (typeof body.notes !== 'undefined') {
    updates.notes = typeof body.notes === 'string' ? body.notes.trim() : null;
  }

  if (typeof body.order_amount !== 'undefined' || typeof body.amount !== 'undefined') {
    const rawVal = body.order_amount ?? body.amount;
    const num =
      typeof rawVal === 'number'
        ? rawVal
        : parseFloat(String(rawVal || '').replace(/,/g, '').trim());
    if (!isNaN(num) && num > 0) {
      let currentNotes =
        typeof updates.notes === 'string'
          ? updates.notes
          : typeof body.notes === 'string'
            ? body.notes
            : undefined;
      if (typeof currentNotes === 'undefined') {
        const { data: curr } = await supabase.from('shipping_master').select('notes').eq('id', id).single();
        currentNotes = curr?.notes || '';
      }
      updates.notes = setNoteTag(currentNotes, 'amt', String(num));
    }
  }

  if (typeof body.delay_remark !== 'undefined') {
    let currentNotes =
      typeof updates.notes === 'string'
        ? updates.notes
        : typeof body.notes === 'string'
          ? body.notes
          : undefined;
    if (typeof currentNotes === 'undefined') {
      const { data: curr } = await supabase.from('shipping_master').select('notes').eq('id', id).single();
      currentNotes = curr?.notes || '';
    }
    updates.notes = setDelayRemark(currentNotes, String(body.delay_remark || ''));
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('shipping_master')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

// Undo a mistaken scan / delete entry
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(req)) return unauthorized();

  const { id } = await params;
  const supabase = createAdminClient();
  const { error } = await supabase.from('shipping_master').delete().eq('id', id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
