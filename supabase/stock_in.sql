-- Shubhangi Collection: Phase 1 Stock-In & Per-Piece Inventory Migration
-- Review and run this in Supabase > SQL Editor. Non-destructive and idempotent.

-- 1. Promote Stock-In / Inventory columns onto `products`
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_quantity INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS rack_number TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS box_number TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS slot_number TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS vendor_id TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_includes_shipping BOOLEAN DEFAULT false;

-- 2. One-time backfill from legacy <!-- SC_META:{...} --> embedded in products.description
UPDATE products
SET
  barcode = COALESCE(barcode, NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'barcode', '')),
  stock_quantity = COALESCE(
    NULLIF(stock_quantity, 0),
    NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'stock_quantity', '')::integer,
    0
  ),
  rack_number = COALESCE(rack_number, NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'rack_number', '')),
  box_number = COALESCE(box_number, NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'box_number', '')),
  slot_number = COALESCE(slot_number, NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'slot_number', '')),
  vendor_id = COALESCE(vendor_id, NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'vendor_id', '')),
  price_includes_shipping = COALESCE(
    price_includes_shipping,
    NULLIF((substring(description FROM '<!-- SC_META:(\{.*?\}) -->'))::jsonb ->> 'price_includes_shipping', '')::boolean,
    false
  )
WHERE description LIKE '%<!-- SC_META:%';

-- 3. Create per-piece inventory tracking table (`inventory_items`)
CREATE TABLE IF NOT EXISTS inventory_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  item_code        TEXT UNIQUE NOT NULL,
  status           TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'reserved', 'sold', 'damaged')),
  location         TEXT,
  label_printed_at TIMESTAMPTZ,
  received_at      TIMESTAMPTZ DEFAULT NOW(),
  sold_at          TIMESTAMPTZ,
  order_number     TEXT,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- Indices for barcode scanning, stock counts, and today's receiving list
CREATE INDEX IF NOT EXISTS inventory_items_product_status_idx ON inventory_items (product_id, status);
CREATE INDEX IF NOT EXISTS inventory_items_item_code_idx ON inventory_items (item_code);
CREATE INDEX IF NOT EXISTS inventory_items_received_at_idx ON inventory_items (received_at DESC);

-- Enable Row Level Security
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role has full access" ON inventory_items;
CREATE POLICY "Service role has full access"
  ON inventory_items FOR ALL
  USING (auth.role() = 'service_role');
