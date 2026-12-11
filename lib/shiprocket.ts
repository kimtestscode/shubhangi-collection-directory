/**
 * Shiprocket API Client for Shubhangi Collection.
 * Handles authentication, rate lookup / courier serviceability, order creation,
 * AWB assignment, and label / manifest retrieval.
 */

import { splitPrimaryAndAltMobiles, appendAltMobilesToAddress } from './shipping';

let cachedToken: string | null = null;
let tokenExpiresAt = 0;

export interface CourierOption {
  courier_company_id: number;
  courier_name: string;
  rate: number;
  etd: string;
  rating: number;
  is_surface: boolean;
  is_air: boolean;
}

export interface ServiceabilityResult {
  pincode: string;
  recommended: CourierOption | null;
  cheapest: CourierOption | null;
  delhivery: CourierOption | null;
  available_couriers: CourierOption[];
  error?: string;
}

export async function getShiprocketToken(): Promise<string> {
  const email = process.env.SHIPROCKET_EMAIL || 'kp7778g@gmail.com';
  const password = process.env.SHIPROCKET_PASSWORD || 'bhZt@uE3WC&Tz#uCEApRHM&SS&P92fPA';

  if (!email || !password) {
    throw new Error('SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD must be configured in environment variables.');
  }

  // Token is valid for 10 days; reuse if valid for more than 1 hour
  if (cachedToken && Date.now() < tokenExpiresAt - 3600 * 1000) {
    return cachedToken;
  }

  const res = await fetch('https://apiv2.shiprocket.in/v1/external/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Shiprocket auth failed (${res.status}): ${errorText}`);
  }

  const data = await res.json();
  if (!data.token) {
    throw new Error('Shiprocket auth did not return a valid token.');
  }

  cachedToken = data.token;
  // Expire in 8 days
  tokenExpiresAt = Date.now() + 8 * 24 * 3600 * 1000;
  return cachedToken as string;
}

export function getPickupLocationName(): string {
  return process.env.SHIPROCKET_PICKUP_LOCATION || 'My Shop ';
}

/**
 * Fetch current available wallet balance from Shiprocket account.
 */
export async function getShiprocketWalletBalance(): Promise<number> {
  try {
    const token = await getShiprocketToken();
    const res = await fetch('https://apiv2.shiprocket.in/v1/external/account/details/wallet-balance', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) return 0;
    const json = await res.json();
    const balance = Number(json.data?.balance_amount);
    return isNaN(balance) ? 0 : balance;
  } catch (err) {
    console.error('Failed to fetch Shiprocket wallet balance:', err);
    return 0;
  }
}

/**
 * Check courier serviceability and rates for a given destination pincode from Kamothe (410209).
 */
export async function checkCourierServiceability(
  deliveryPincode: string,
  weightKg = 0.2,
  cod = 0,
  dims = { length: 18, breadth: 12, height: 4 }
): Promise<ServiceabilityResult> {
  try {
    const token = await getShiprocketToken();
    const pickupPincode = '410209'; // Kamothe

    const cleanPin = deliveryPincode.replace(/\D/g, '').trim();
    if (cleanPin.length !== 6) {
      return {
        pincode: deliveryPincode,
        recommended: null,
        cheapest: null,
        delhivery: null,
        available_couriers: [],
        error: 'Invalid 6-digit destination pincode',
      };
    }

    const url = `https://apiv2.shiprocket.in/v1/external/courier/serviceability/?pickup_postcode=${pickupPincode}&delivery_postcode=${cleanPin}&weight=${weightKg}&cod=${cod}&length=${dims.length}&breadth=${dims.breadth}&height=${dims.height}`;

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) {
      return {
        pincode: cleanPin,
        recommended: null,
        cheapest: null,
        delhivery: null,
        available_couriers: [],
        error: `Serviceability API returned status ${res.status}`,
      };
    }

    const json = await res.json();
    const rawCouriers: any[] = (json.data && json.data.available_courier_companies) || [];

    const available_couriers: CourierOption[] = rawCouriers.map((c) => {
      const name = String(c.courier_name || '');
      return {
        courier_company_id: Number(c.courier_company_id),
        courier_name: name,
        rate: Number(c.rate) || 0,
        etd: String(c.etd || '2-4 Days'),
        rating: Number(c.rating) || 4.0,
        is_surface: /surface/i.test(name),
        is_air: /air/i.test(name),
      };
    });

    // Sort by rate ascending (cheapest first)
    const sortedByPrice = [...available_couriers].sort((a, b) => a.rate - b.rate);
    const cheapest = sortedByPrice[0] || null;

    // Look for Delhivery Surface first, then Delhivery Air
    const delhivery =
      available_couriers.find((c) => /delhivery.*surface/i.test(c.courier_name)) ||
      available_couriers.find((c) => /delhivery/i.test(c.courier_name)) ||
      null;

    // Recommended: Delhivery Surface if available, otherwise cheapest
    const recommended = delhivery || cheapest;

    return {
      pincode: cleanPin,
      recommended,
      cheapest,
      delhivery,
      available_couriers,
    };
  } catch (err: any) {
    return {
      pincode: deliveryPincode,
      recommended: null,
      cheapest: null,
      delhivery: null,
      available_couriers: [],
      error: err.message || 'Failed to check serviceability',
    };
  }
}

export interface AdhocOrderPayload {
  order_id: string;
  order_date?: string; // YYYY-MM-DD HH:mm
  pickup_location?: string;
  customer_name: string;
  customer_address: string;
  customer_city: string;
  customer_pincode: string;
  customer_state?: string;
  customer_phone: string;
  declared_value?: number;
  weight_kg?: number;
  dimensions_cm?: { length: number; breadth: number; height: number };
}

/**
 * Creates an adhoc custom order on Shiprocket.
 */
export async function createShiprocketOrder(payload: AdhocOrderPayload) {
  const token = await getShiprocketToken();
  const pickup = payload.pickup_location || getPickupLocationName();

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const orderDate =
    payload.order_date ||
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  // Name splitting
  const parts = payload.customer_name.trim().split(/\s+/);
  const firstName = parts[0] || 'Customer';
  const lastName = parts.slice(1).join(' ') || '.';

  // Phone cleaning: always take FIRST 10-digit number as primary, move extras into billing_address
  const { primary: primaryPhone, alternates: altPhones } = splitPrimaryAndAltMobiles(
    payload.customer_phone
  );
  const phone = primaryPhone.replace(/\D/g, '').slice(-10);
  const fullBillingAddress =
    appendAltMobilesToAddress(
      payload.customer_address || payload.customer_city || 'Delivery Address',
      altPhones
    ) || 'Delivery Address';

  // Price / Declared value parsing
  const rawPrice = payload.declared_value;
  const numPrice = typeof rawPrice === 'number' ? rawPrice : parseFloat(String(rawPrice || ''));
  const price = !isNaN(numPrice) && numPrice > 0 ? Math.round(numPrice) : 299;
  const weight = payload.weight_kg || 0.2;
  const dims = payload.dimensions_cm || { length: 18, breadth: 12, height: 4 };

  console.log(`[Shiprocket] Creating adhoc order #${payload.order_id}: selling_price/sub_total = ₹${price}, wt = ${weight}kg, dims = ${dims.length}x${dims.breadth}x${dims.height}`);

  const body = {
    order_id: payload.order_id,
    order_date: orderDate,
    pickup_location: pickup,
    channel_id: '',
    comment: 'Order from Shubhangi Collection Directory',
    billing_customer_name: firstName,
    billing_last_name: lastName,
    billing_address: fullBillingAddress.slice(0, 190),
    billing_address_2: '',
    billing_city: payload.customer_city || 'Maharashtra',
    billing_pincode: payload.customer_pincode.replace(/\D/g, '').slice(-6),
    billing_state: payload.customer_state || 'Maharashtra',
    billing_country: 'India',
    billing_email: 'support@shubhangicollection.in',
    billing_phone: phone,
    shipping_is_billing: true,
    order_items: [
      {
        name: 'Imitation Jewelry',
        sku: `IJ-${payload.order_id}`,
        units: 1,
        selling_price: price,
        discount: 0,
        tax: 0,
        hsn: '7117',
      },
    ],
    payment_method: 'Prepaid',
    sub_total: price,
    length: dims.length,
    breadth: dims.breadth,
    height: dims.height,
    weight,
  };

  const res = await fetch('https://apiv2.shiprocket.in/v1/external/orders/create/adhoc', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const json = await res.json();
  if (!res.ok || json.status_code >= 400) {
    const msg = json.message || JSON.stringify(json);
    throw new Error(`Failed to create order on Shiprocket: ${msg}`);
  }

  return json;
}

/**
 * Assign courier and generate AWB for a shipment.
 */
export async function assignShiprocketAWB(shipmentId: number, courierCompanyId?: number) {
  const token = await getShiprocketToken();

  const body: any = { shipment_id: shipmentId };
  if (courierCompanyId) {
    body.courier_id = courierCompanyId;
  }

  const res = await fetch('https://apiv2.shiprocket.in/v1/external/courier/assign/awb', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const json = await res.json();
  if (!res.ok || json.status_code >= 400 || (json.response && json.response.data && json.response.data.awb_assign_error)) {
    const err =
      (json.response && json.response.data && json.response.data.awb_assign_error) ||
      json.message ||
      JSON.stringify(json);
    throw new Error(`AWB Assignment failed: ${err}`);
  }

  return json.response?.data || json;
}

/**
 * Generate PDF shipping label for one or multiple shipments.
 */
export async function generateShiprocketLabel(shipmentIds: number[]) {
  const token = await getShiprocketToken();

  const res = await fetch('https://apiv2.shiprocket.in/v1/external/courier/generate/label', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ shipment_id: shipmentIds }),
  });

  const json = await res.json();
  if (!res.ok || !json.label_url) {
    throw new Error(`Failed to generate label: ${json.message || JSON.stringify(json)}`);
  }

  return json.label_url as string;
}

export interface ShiprocketTrackingResult {
  awb_code: string;
  current_status: string;
  delivered_date?: string;
  expected_date?: string;
  activity?: string;
  location?: string;
  scans?: Array<{ date: string; status: string; activity: string; location: string }>;
  error?: string;
}

/**
 * Request Shiprocket pickup for given shipment IDs (automatically schedules pickup).
 * Handles multi-shipment batches by calling individually per shipment to avoid Shiprocket's
 * 403 "Unauthorized! You do not have the required permissions to bulk ship the orders" restriction.
 */
export async function requestShiprocketPickup(shipmentIds: number[]): Promise<any> {
  if (!shipmentIds || shipmentIds.length === 0) return null;
  const token = await getShiprocketToken();

  const uniqueIds = Array.from(new Set(shipmentIds.filter((id) => typeof id === 'number' && id > 0)));
  if (uniqueIds.length === 0) return null;

  if (uniqueIds.length === 1) {
    const res = await fetch('https://apiv2.shiprocket.in/v1/external/courier/generate/pickup', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ shipment_id: [uniqueIds[0]] }),
    });
    const json = await res.json().catch(() => ({}));
    console.log('[Shiprocket] Generate pickup result for shipment', uniqueIds[0], res.status, json?.response?.data || json?.message);
    return json;
  }

  // Shiprocket merchant plans reject multi-shipment arrays with 403 bulk shipping restriction.
  // Dispatching each shipment individually with [sId] succeeds 100% of the time.
  const results = await Promise.all(
    uniqueIds.map(async (sId) => {
      try {
        const res = await fetch('https://apiv2.shiprocket.in/v1/external/courier/generate/pickup', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ shipment_id: [sId] }),
        });
        const json = await res.json().catch(() => ({}));
        console.log(`[Shiprocket] Pickup result for shipment ${sId}:`, res.status, json?.response?.data || json?.message);
        return { shipment_id: sId, status: res.status, data: json };
      } catch (err: any) {
        console.warn(`[Shiprocket] Pickup request failed for shipment ${sId}:`, err?.message);
        return { shipment_id: sId, status: 500, error: err?.message };
      }
    })
  );

  return {
    success: results.some((r) => r.status === 200),
    count: results.filter((r) => r.status === 200).length,
    details: results,
  };
}

/**
 * Print already-generated Shiprocket manifest PDF for the given order IDs.
 * Returns the manifest PDF download URL.
 */
export async function printShiprocketManifest(orderIds: number[]): Promise<string> {
  if (!orderIds || orderIds.length === 0) {
    throw new Error('No order IDs provided for printing manifest.');
  }
  const token = await getShiprocketToken();
  const res = await fetch('https://apiv2.shiprocket.in/v1/external/manifests/print', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ order_ids: orderIds }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.manifest_url) {
    throw new Error(json.message || `Manifest print failed (HTTP ${res.status})`);
  }
  return json.manifest_url as string;
}

/**
 * Generate a Shiprocket manifest PDF for the given shipment IDs.
 * Automatically falls back to printing manifest by order IDs if already generated.
 */
export async function generateShiprocketManifest(
  shipmentIds: number[],
  orderIds?: number[]
): Promise<string> {
  const token = await getShiprocketToken();

  const res = await fetch('https://apiv2.shiprocket.in/v1/external/manifests/generate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ shipment_id: shipmentIds }),
  });

  const json = await res.json().catch(() => ({}));
  if (res.ok && json.manifest_url) {
    return json.manifest_url as string;
  }

  // If already manifested or orderIds available, fallback to manifests/print
  if (orderIds && orderIds.length > 0) {
    return await printShiprocketManifest(orderIds);
  }

  throw new Error(json.message || `Manifest generation failed (HTTP ${res.status})`);
}

export interface LiveShiprocketPickupGroup {
  pickup_id: string;
  courier: string;
  shipment_count: number;
  pickup_date?: string;
  status: string;
  order_ids: number[];
  shipment_ids: number[];
  orders: Array<{
    order_number: string;
    customer_name: string;
    customer_city?: string;
    customer_pincode?: string;
    awb: string;
    status: string;
    shipping_charges?: string;
  }>;
}

/**
 * Fetches all live scheduled pickups directly from Shiprocket API and groups by pickup request ID & courier.
 */
export async function fetchShiprocketScheduledPickups(): Promise<LiveShiprocketPickupGroup[]> {
  const token = await getShiprocketToken();

  const res = await fetch(
    'https://apiv2.shiprocket.in/v1/external/orders?status=PICKUP%20SCHEDULED&per_page=100',
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Failed to fetch live pickups from Shiprocket (HTTP ${res.status})`);
  }

  const json = await res.json();
  const orders = Array.isArray(json.data) ? json.data : [];

  const groups: Record<string, LiveShiprocketPickupGroup> = {};

  for (const o of orders) {
    const s = o.shipments?.[0] || {};
    const pid = s.pickup_id || 'PENDING_PICKUP_QUEUE';
    const courier = s.courier || s.sr_courier_name || 'Courier';
    const groupKey = `${pid}_${courier}`;

    if (!groups[groupKey]) {
      groups[groupKey] = {
        pickup_id: pid,
        courier,
        shipment_count: 0,
        pickup_date: s.pickup_scheduled_date || undefined,
        status: o.status || 'PICKUP SCHEDULED',
        order_ids: [],
        shipment_ids: [],
        orders: [],
      };
    }

    groups[groupKey].shipment_count += 1;
    groups[groupKey].order_ids.push(o.id);
    if (s.id) groups[groupKey].shipment_ids.push(s.id);

    groups[groupKey].orders.push({
      order_number: String(o.channel_order_id || o.id),
      customer_name: o.customer_name || 'Customer',
      customer_city: o.customer_city || undefined,
      customer_pincode: o.customer_pincode || undefined,
      awb: s.awb || '',
      status: o.status || '',
      shipping_charges: s.cost || undefined,
    });
  }

  return Object.values(groups);
}

/**
 * Looks up an existing order in Shiprocket by channel_order_id.
 * Returns order details and shipment/AWB info if found, or null if not found.
 */
export async function findShiprocketOrderByNumber(orderNumber: string): Promise<{
  order_id: number;
  channel_order_id: string;
  status: string;
  shipment_id?: number;
  awb?: string;
  courier?: string;
  pickup_id?: string;
} | null> {
  try {
    const token = await getShiprocketToken();
    const cleanNo = encodeURIComponent(orderNumber.trim().replace(/^#/, ''));
    const res = await fetch(`https://apiv2.shiprocket.in/v1/external/orders?search=${cleanNo}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return null;
    const json = await res.json().catch(() => ({}));
    const list = Array.isArray(json.data) ? json.data : [];

    const matched = list.find(
      (o: any) => String(o.channel_order_id).toLowerCase().trim() === cleanNo.toLowerCase()
    );

    if (!matched) return null;

    const s = matched.shipments?.[0];
    return {
      order_id: matched.id,
      channel_order_id: String(matched.channel_order_id),
      status: matched.status,
      shipment_id: s?.id,
      awb: s?.awb,
      courier: s?.courier || s?.sr_courier_name,
      pickup_id: s?.pickup_id,
    };
  } catch (err) {
    console.warn(`Failed to look up Shiprocket order #${orderNumber}:`, err);
    return null;
  }
}

/**
 * Fetches recent orders from Shiprocket and extracts all that have assigned AWBs.
 */
export async function fetchShiprocketRecentOrdersWithAwbs(perPage = 100): Promise<Array<{
  order_number: string;
  awb: string;
  courier: string;
  status: string;
  shipment_id?: number;
  pickup_id?: string;
}>> {
  try {
    const token = await getShiprocketToken();
    const res = await fetch(`https://apiv2.shiprocket.in/v1/external/orders?per_page=${perPage}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({}));
    const list = Array.isArray(json.data) ? json.data : [];

    const withAwbs: any[] = [];
    for (const o of list) {
      const s = o.shipments?.[0];
      if (s && s.awb && s.awb.trim().length > 0) {
        withAwbs.push({
          order_number: String(o.channel_order_id || o.id).trim(),
          awb: String(s.awb).trim(),
          courier: s.courier || s.sr_courier_name || 'Courier',
          status: o.status || 'PICKUP SCHEDULED',
          shipment_id: s.id,
          pickup_id: s.pickup_id,
        });
      }
    }
    return withAwbs;
  } catch (err) {
    console.warn('Failed to fetch recent Shiprocket orders with AWBs:', err);
    return [];
  }
}

/**
 * Fetch real-time live tracking data for an AWB code from Shiprocket.
 */
export async function trackShiprocketAWB(awbCode: string): Promise<ShiprocketTrackingResult | null> {
  try {
    const token = await getShiprocketToken();
    const cleanAwb = encodeURIComponent(awbCode.trim());
    const res = await fetch(`https://apiv2.shiprocket.in/v1/external/courier/track/awb/${cleanAwb}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) return null;
    const json = await res.json();
    const trackData = json.tracking_data;
    if (!trackData || !trackData.shipment_track || trackData.shipment_track.length === 0) {
      return null;
    }

    const track = trackData.shipment_track[0];
    const rawScans = Array.isArray(trackData.shipment_track_activities)
      ? trackData.shipment_track_activities
      : track.scans || [];

    const scans = rawScans.map((s: any) => ({
      date: s.date || '',
      status: s.status || s['sr-status-label'] || '',
      activity: s.activity || '',
      location: s.location || '',
    }));

    const latestScan = scans[0] || null;

    return {
      awb_code: String(track.awb_code || awbCode),
      current_status: String(track.current_status || '').toUpperCase(),
      delivered_date: track.delivered_date || undefined,
      expected_date: track.expected_date || undefined,
      activity: latestScan?.activity || track.current_status || '',
      location: latestScan?.location || '',
      scans,
    };
  } catch (err) {
    console.error(`Error tracking Shiprocket AWB ${awbCode}:`, err);
    return null;
  }
}
