import { NextRequest, NextResponse } from 'next/server';
import { checkCourierServiceability, getShiprocketWalletBalance, ServiceabilityResult } from '@/lib/shiprocket';

/**
 * Run async tasks with a fixed concurrency limit so large batches (30-100+ orders)
 * never trigger Shiprocket rate limits or Vercel function timeouts.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const orders: Array<{
      order_number: string;
      customer_pincode: string;
      weight_kg?: number;
      dimensions_cm?: { length?: number; breadth?: number; height?: number };
    }> = body.orders || [];

    if (!Array.isArray(orders) || orders.length === 0) {
      return NextResponse.json({ error: 'No orders provided.' }, { status: 400 });
    }

    // Cache in-flight promises by pincode + weight + dimensions so duplicate pincodes
    // only trigger a single Shiprocket serviceability lookup
    const pincodePromiseCache = new Map<string, Promise<ServiceabilityResult>>();

    const [results, walletBalance] = await Promise.all([
      mapWithConcurrency(orders, 8, async (item) => {
        const pin = String(item.customer_pincode || '').replace(/\D/g, '').trim();
        const weight = typeof item.weight_kg === 'number' && item.weight_kg > 0 ? item.weight_kg : 0.2;
        const dims = {
          length: Number(item.dimensions_cm?.length) || 18,
          breadth: Number(item.dimensions_cm?.breadth) || 12,
          height: Number(item.dimensions_cm?.height) || 4,
        };

        if (!pin || pin.length !== 6) {
          return {
            order_number: item.order_number,
            pincode: pin,
            error: 'Missing or invalid 6-digit destination pincode',
            available_couriers: [],
            selected_courier: null,
          };
        }

        const cacheKey = `${pin}_${weight}_${dims.length}x${dims.breadth}x${dims.height}`;
        let promise = pincodePromiseCache.get(cacheKey);
        if (!promise) {
          promise = checkCourierServiceability(pin, weight, 0, dims);
          pincodePromiseCache.set(cacheKey, promise);
        }
        const res = await promise;

        return {
          order_number: item.order_number,
          pincode: pin,
          weight_kg: weight,
          dimensions_cm: dims,
          recommended: res.recommended,
          cheapest: res.cheapest,
          delhivery: res.delhivery,
          available_couriers: res.available_couriers || [],
          selected_courier: res.recommended, // default selection
          error: res.error,
        };
      }),
      getShiprocketWalletBalance(),
    ]);

    return NextResponse.json({ success: true, results, wallet_balance: walletBalance });
  } catch (err: any) {
    console.error('Shiprocket check-rates error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to check courier rates' },
      { status: 500 }
    );
  }
}
