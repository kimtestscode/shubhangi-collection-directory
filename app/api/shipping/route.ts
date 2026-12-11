import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isAdminRequest } from '@/lib/adminAuth';
import {
  normalizeOrderNumber,
  COURIER_META,
  CourierPartner,
  setNoteTag,
  splitPrimaryAndAltMobiles,
  appendAltMobilesToAddress,
} from '@/lib/shipping';

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

// List shipping master records (newest first)
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('shipping_master')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(2000);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data || []);
}

// Record a scan OR sync printed orders
export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return unauthorized();

  const body = await req.json().catch(() => ({}));
  const supabase = createAdminClient();

  // ─── ACTION: Bulk sync orders from Address Printer with QR ───────────────
  if (body.action === 'sync_orders' && Array.isArray(body.orders)) {
    const orders = body.orders;
    if (orders.length === 0) {
      return NextResponse.json({ synced: 0 });
    }

    let syncedCount = 0;
    const nowIso = new Date().toISOString();

    for (const rawOrder of orders) {
      const orderNo = normalizeOrderNumber(String(rawOrder.orderNumber || rawOrder.order_number || ''));
      if (!orderNo) continue;

      const previousOrderNo = rawOrder.previousOrderNumber || rawOrder.previous_order_number
        ? normalizeOrderNumber(String(rawOrder.previousOrderNumber || rawOrder.previous_order_number))
        : null;

      const to = rawOrder.to || {};
      const customerName = to.name?.trim() || rawOrder.customer_name?.trim() || null;
      const rawMobile = to.mobile?.trim() || rawOrder.customer_mobile?.trim() || null;
      const { primary: primaryMobile, alternates: altMobiles } = splitPrimaryAndAltMobiles(rawMobile);
      const customerMobile = primaryMobile || null;

      // Compose full delivery address including landmark so it is preserved for courier delivery & Shiprocket
      const baseAddress = (to.address || rawOrder.customer_address || '').trim();
      const landmark = (to.landmark || rawOrder.customer_landmark || '').trim();
      let customerAddress: string | null = null;

      if (baseAddress && landmark) {
        const normBase = baseAddress.toLowerCase();
        const normLm = landmark.toLowerCase();
        if (normBase.includes(normLm)) {
          customerAddress = baseAddress;
        } else {
          const formattedLm = /^landmark\b/i.test(landmark) ? landmark : `Landmark: ${landmark}`;
          customerAddress = `${baseAddress}, ${formattedLm}`;
        }
      } else if (baseAddress) {
        customerAddress = baseAddress;
      } else if (landmark) {
        customerAddress = /^landmark\b/i.test(landmark) ? landmark : `Landmark: ${landmark}`;
      }

      const customerCity = to.city?.trim() || to.district?.trim() || rawOrder.customer_city?.trim() || null;
      if (altMobiles.length > 0) {
        customerAddress = appendAltMobilesToAddress(customerAddress, altMobiles);
      }
      const rawPin = String(to.pincode || rawOrder.customer_pincode || '').trim();
      const cleanPin = rawPin.replace(/\D/g, '').slice(-6);
      const customerPincode = cleanPin || rawPin || null;

      const rawAmt = rawOrder.amount ?? rawOrder.order_amount;
      let orderAmount: number | null = null;
      if (typeof rawAmt === 'number' && rawAmt > 0) {
        orderAmount = rawAmt;
      } else if (typeof rawAmt === 'string' && rawAmt.trim().length > 0) {
        const cleanAmt = parseFloat(rawAmt.replace(/,/g, '').trim());
        if (!isNaN(cleanAmt) && cleanAmt > 0) {
          orderAmount = cleanAmt;
        }
      }

      // Check existing entry - either by previousOrderNo (if renamed) or current orderNo
      let existing: any = null;
      if (previousOrderNo && previousOrderNo !== orderNo) {
        const { data: prevExisting } = await supabase
          .from('shipping_master')
          .select('*')
          .eq('order_number', previousOrderNo)
          .maybeSingle();
        if (prevExisting) {
          existing = prevExisting;
        }
      }

      if (!existing) {
        const { data: currentExisting } = await supabase
          .from('shipping_master')
          .select('*')
          .eq('order_number', orderNo)
          .maybeSingle();
        existing = currentExisting;
      }

      if (existing) {
        // Update customer details and refresh printed_at for this print session
        const updates: Record<string, unknown> = {
          printed_at: nowIso,
        };
        if (previousOrderNo && previousOrderNo !== orderNo) {
          updates.order_number = orderNo;
        }
        if (customerName) updates.customer_name = customerName;
        if (customerMobile) updates.customer_mobile = customerMobile;
        if (customerAddress) updates.customer_address = customerAddress;
        if (customerCity) updates.customer_city = customerCity;
        if (customerPincode) updates.customer_pincode = customerPincode;
        if (orderAmount) {
          updates.notes = setNoteTag(existing.notes, 'amt', String(orderAmount));
        }

        const { error: updateErr } = await supabase
          .from('shipping_master')
          .update(updates)
          .eq('id', existing.id);

        if (updateErr) {
          console.error(`Failed to update existing order ${orderNo}:`, updateErr);
        }
      } else {
        // Insert new pending order
        let initialNotes: string | null = null;
        if (orderAmount) {
          initialNotes = setNoteTag(null, 'amt', String(orderAmount));
        }

        const { error: insertErr } = await supabase.from('shipping_master').insert({
          order_number: orderNo,
          status: 'pending',
          customer_name: customerName,
          customer_mobile: customerMobile,
          customer_address: customerAddress,
          customer_city: customerCity,
          customer_pincode: customerPincode,
          printed_at: nowIso,
          shipped_at: null,
          handed_to: null,
          notes: initialNotes,
        });

        if (insertErr) {
          console.error(`Failed to insert order ${orderNo}:`, insertErr);
        }
      }
      syncedCount++;
    }

    return NextResponse.json({ status: 'synced', count: syncedCount });
  }

  // ─── ACTION: Scan / Mark order picked up ─────────────────────────────────
  const orderNumber = normalizeOrderNumber(String(body.order_number ?? ''));
  if (!orderNumber) {
    return NextResponse.json({ error: 'Order number is required' }, { status: 400 });
  }
  const handedTo = typeof body.handed_to === 'string' && body.handed_to.trim() ? body.handed_to.trim() : null;

  const { data: existing, error: existingError } = await supabase
    .from('shipping_master')
    .select('*')
    .eq('order_number', orderNumber)
    .maybeSingle();

  if (existingError) return NextResponse.json({ error: existingError.message }, { status: 500 });

  const nowIso = new Date().toISOString();
  let pickupTime = nowIso;
  if (body.shipped_at && typeof body.shipped_at === 'string') {
    const parsed = new Date(body.shipped_at);
    if (!isNaN(parsed.getTime())) {
      pickupTime = parsed.toISOString();
    }
  }

  if (existing) {
    const isNewDate = !existing.shipped_at || existing.shipped_at.slice(0, 10) !== pickupTime.slice(0, 10) || body.force_update === true;
    const shouldUpdate = existing.status === 'pending' || isNewDate;

    if (shouldUpdate) {
      const nextStatus = existing.status === 'dispatched' ? 'dispatched' : 'picked_up';
      const { data: updated, error: updateError } = await supabase
        .from('shipping_master')
        .update({
          status: nextStatus,
          shipped_at: pickupTime,
          handed_to: handedTo ?? existing.handed_to,
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
      return NextResponse.json({
        status: existing.status === 'pending' ? 'created' : 'updated',
        entry: updated,
      });
    }

    // Already picked up with the same date
    return NextResponse.json({ status: 'duplicate', entry: existing });
  }

  // Not previously in system (e.g. ad-hoc scan directly at pickup)
  const { data, error } = await supabase
    .from('shipping_master')
    .insert({
      order_number: orderNumber,
      status: 'picked_up',
      shipped_at: pickupTime,
      handed_to: handedTo,
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      const { data: again } = await supabase.from('shipping_master').select('*').eq('order_number', orderNumber).single();
      if (again) return NextResponse.json({ status: 'duplicate', entry: again });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ status: 'created', entry: data }, { status: 201 });
}
