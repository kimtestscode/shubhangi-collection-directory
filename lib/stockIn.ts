/**
 * Stock-In & Barcode Helpers
 * Alphabet excludes ambiguous characters (I, O, 0, 1).
 */

export const SKU_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * 40 labels per plain A4 sheet (4 columns x 10 rows).
 * Change these constants if you switch label density or paper size.
 */
export const BARCODE_GRID_CONFIG = {
  cols: 4,
  rows: 10,
  perPage: 40,
};

export function getCategoryPrefix(category?: string | null): string {
  const cleaned = (category || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!cleaned) return 'S';
  const ch = cleaned[0];
  // Avoid I and O in generated codes
  if (ch === 'I') return 'J';
  if (ch === 'O') return 'Q';
  return ch;
}

export function generateProductSku(category?: string | null): string {
  const prefix = getCategoryPrefix(category);
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += SKU_ALPHABET[Math.floor(Math.random() * SKU_ALPHABET.length)];
  }
  return `${prefix}${suffix}`;
}

export function formatPieceCode(sku: string, indexOneBased: number): string {
  return `${sku}-${String(indexOneBased).padStart(2, '0')}`;
}

export interface InventoryItemRecord {
  id: string;
  product_id: string;
  item_code: string;
  status: 'in_stock' | 'reserved' | 'sold' | 'damaged';
  location: string | null;
  label_printed_at: string | null;
  received_at: string;
  sold_at: string | null;
  order_number: string | null;
  created_at: string;
}
