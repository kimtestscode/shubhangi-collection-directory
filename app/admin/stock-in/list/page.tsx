'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import JsBarcode from 'jsbarcode';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Share2,
} from 'lucide-react';
import { BARCODE_GRID_CONFIG } from '@/lib/stockIn';

interface StockGroup {
  product: any;
  items: any[];
}

function BarcodeStickerSvg({ code }: { code: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !code) return;
    try {
      JsBarcode(svgRef.current, code, {
        format: 'CODE128',
        width: 1.3,
        height: 28,
        displayValue: false,
        margin: 0,
      });
    } catch {
      // ignore invalid barcode string
    }
  }, [code]);

  return <svg ref={svgRef} className="w-full h-7 max-w-[155px] mx-auto" />;
}

export default function StockInListPage() {
  const [groups, setGroups] = useState<StockGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'today' | 'unprinted'>('all');
  const [search, setSearch] = useState('');
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState(false);

  const fetchGroups = async (f = filter, q = search, productId?: string | null) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ filter: f });
      if (q.trim()) params.set('q', q.trim());
      if (productId) params.set('product_id', productId);

      const res = await fetch(`/api/stock-in?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        const loaded: StockGroup[] = json.groups || [];
        setGroups(loaded);
        if (productId) {
          const autoSelect = new Set<string>();
          for (const g of loaded) {
            for (const item of g.items) autoSelect.add(item.id);
          }
          setSelectedItemIds(autoSelect);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pid = params.get('product_id');
    fetchGroups(filter, search, pid);
  }, [filter]);

  const allItems = useMemo(() => {
    const flat: Array<{ item: any; product: any }> = [];
    for (const g of groups) {
      for (const item of g.items) {
        flat.push({ item, product: g.product });
      }
    }
    return flat;
  }, [groups]);

  const selectedItemsForPrint = useMemo(
    () => allItems.filter((x) => selectedItemIds.has(x.item.id)),
    [allItems, selectedItemIds]
  );

  const toggleItem = (id: string) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroup = (g: StockGroup) => {
    const ids = g.items.map((i) => i.id);
    const allSelected = ids.every((id) => selectedItemIds.has(id));
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const selectAllUnprinted = () => {
    const next = new Set<string>();
    for (const { item } of allItems) {
      if (!item.label_printed_at) next.add(item.id);
    }
    setSelectedItemIds(next);
  };

  const handleStatusChange = async (productId: string, availability: string) => {
    const res = await fetch('/api/stock-in', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_status', product_id: productId, availability }),
    });
    if (res.ok) {
      setGroups((prev) =>
        prev.map((g) =>
          g.product.id === productId
            ? { ...g, product: { ...g.product, availability } }
            : g
        )
      );
    }
  };

  const handleRepostPhoto = async (product: any) => {
    const imgUrl = product.thumbnail || product.images?.[0];
    if (!imgUrl) return;
    try {
      const res = await fetch(imgUrl);
      const blob = await res.blob();
      const file = new File([blob], `${product.sku}.jpg`, { type: blob.type || 'image/jpeg' });
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          files: [file],
          title: product.name,
          text: `${product.sku} — ₹${product.price || ''}`,
        });
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${product.sku}.jpg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // ignore cancelled share
    }
  };

  const handlePrintA4Stickers = async () => {
    if (selectedItemsForPrint.length === 0) return;
    setPrinting(true);
    try {
      window.print();
      const itemIds = selectedItemsForPrint.map((x) => x.item.id);
      await fetch('/api/stock-in', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_printed', item_ids: itemIds }),
      });
      const nowIso = new Date().toISOString();
      setGroups((prev) =>
        prev.map((g) => ({
          ...g,
          items: g.items.map((i) =>
            selectedItemIds.has(i.id) ? { ...i, label_printed_at: nowIso } : i
          ),
        }))
      );
    } finally {
      setPrinting(false);
    }
  };

  // Chunk selected stickers into A4 pages of BARCODE_GRID_CONFIG.perPage (40 = 4x10)
  const stickerPages = useMemo(() => {
    const pages: Array<typeof selectedItemsForPrint> = [];
    for (let i = 0; i < selectedItemsForPrint.length; i += BARCODE_GRID_CONFIG.perPage) {
      pages.push(selectedItemsForPrint.slice(i, i + BARCODE_GRID_CONFIG.perPage));
    }
    return pages;
  }, [selectedItemsForPrint]);

  return (
    <>
      {/* Screen UI (hidden when printing) */}
      <div className="max-w-6xl mx-auto space-y-5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-serif text-2xl font-bold text-charcoal">
              Stock-In Receiving &amp; A4 Barcodes
            </h1>
            <p className="text-xs sm:text-sm text-charcoal-light">
              Approve/toggle live status, repost WhatsApp Status photos, and print 40-per-page Code 128 barcodes on plain A4.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/admin/stock-in"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border-warm bg-white text-xs sm:text-sm font-semibold text-charcoal hover:bg-ivory"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Stock-In
            </Link>

            <button
              type="button"
              disabled={selectedItemsForPrint.length === 0 || printing}
              onClick={handlePrintA4Stickers}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-charcoal text-white text-xs sm:text-sm font-bold hover:bg-charcoal/90 disabled:opacity-40 cursor-pointer shadow-xs"
            >
              <Printer className="w-4 h-4 text-gold" />
              Print A4 Barcodes ({selectedItemsForPrint.length})
            </button>
          </div>
        </div>

        {/* Filters & Search */}
        <div className="bg-white rounded-2xl border border-border-warm p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['all', 'today', 'unprinted'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  filter === f
                    ? 'bg-gold text-charcoal font-bold'
                    : 'bg-ivory text-charcoal-light hover:text-charcoal'
                }`}
              >
                {f === 'all' ? 'All Items' : f === 'today' ? "Today's Arrivals" : 'Unprinted Labels'}
              </button>
            ))}

            <button
              type="button"
              onClick={selectAllUnprinted}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
            >
              Select Unprinted
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-charcoal-light absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search code or name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && fetchGroups(filter, search)}
                className="pl-8 pr-3 py-1.5 text-xs sm:text-sm rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
              />
            </div>
            <button
              type="button"
              onClick={() => fetchGroups(filter, search)}
              className="p-2 rounded-xl border border-border-warm hover:bg-ivory cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4 text-charcoal" />
            </button>
          </div>
        </div>

        {/* Product Groups */}
        {loading ? (
          <div className="p-12 text-center text-charcoal-light">
            <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-gold" />
            <span className="text-xs">Loading stock-in items…</span>
          </div>
        ) : groups.length === 0 ? (
          <div className="bg-white rounded-3xl border border-border-warm p-10 text-center text-sm text-charcoal-light">
            No stock-in items found for this filter.
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => {
              const allSelected = g.items.every((i) => selectedItemIds.has(i.id));
              const isLive = g.product.availability === 'available';

              return (
                <div
                  key={g.product.id}
                  className="bg-white rounded-3xl border border-border-warm p-4 shadow-2xs space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleGroup(g)}
                        className={`w-6 h-6 rounded-lg border flex items-center justify-center cursor-pointer ${
                          allSelected
                            ? 'bg-gold border-gold text-charcoal'
                            : 'border-border-warm bg-ivory'
                        }`}
                      >
                        {allSelected && <Check className="w-4 h-4" />}
                      </button>

                      {g.product.thumbnail && (
                        <img
                          src={g.product.thumbnail}
                          alt={g.product.name}
                          className="w-12 h-12 rounded-xl object-cover border border-border-warm"
                        />
                      )}

                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-sm text-charcoal bg-gold/15 px-2 py-0.5 rounded-lg">
                            {g.product.sku}
                          </span>
                          <span className="font-semibold text-sm text-charcoal">
                            {g.product.name}
                          </span>
                          <span className="text-xs font-bold text-emerald-700">
                            ₹{g.product.price}
                          </span>
                        </div>
                        <div className="text-[11px] text-charcoal-light mt-0.5">
                          {g.product.category} • {g.items.length} piece{g.items.length === 1 ? '' : 's'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={g.product.availability}
                        onChange={(e) => handleStatusChange(g.product.id, e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                          isLive
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-amber-50 border-amber-300 text-amber-800'
                        }`}
                      >
                        <option value="available">Live (In Stock)</option>
                        <option value="coming_soon">On Order (Coming Soon)</option>
                        <option value="out_of_stock">Sold Out</option>
                        <option value="hidden">Draft (Hidden)</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => handleRepostPhoto(g.product)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-border-warm text-xs font-semibold text-charcoal hover:bg-ivory cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5 text-emerald-600" />
                        Repost
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleStatusChange(g.product.id, isLive ? 'hidden' : 'available')
                        }
                        className="p-1.5 rounded-xl border border-border-warm text-charcoal-light hover:text-charcoal cursor-pointer"
                        title={isLive ? 'Hide from catalog' : 'Publish live'}
                      >
                        {isLive ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Piece Chips */}
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-border-warm/60">
                    {g.items.map((item) => {
                      const checked = selectedItemIds.has(item.id);
                      const printed = Boolean(item.label_printed_at);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleItem(item.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-mono border transition-colors cursor-pointer ${
                            checked
                              ? 'bg-charcoal text-white border-charcoal font-bold'
                              : 'bg-ivory/60 text-charcoal border-border-warm hover:bg-ivory'
                          }`}
                        >
                          <span>{item.item_code}</span>
                          {printed && (
                            <CheckCircle2
                              className={`w-3.5 h-3.5 ${checked ? 'text-gold' : 'text-emerald-600'}`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Print-Only Plain A4 40-per-page (4x10) Code 128 Barcode Sheets */}
      <div className="hidden print:block">
        <style>{`
          @page {
            size: A4 portrait;
            margin: 6mm;
          }
          @media print {
            body {
              background: white !important;
              margin: 0 !important;
              padding: 0 !important;
            }
          }
        `}</style>
        {stickerPages.map((pageItems, pIdx) => (
          <div
            key={pIdx}
            className="grid grid-cols-4 gap-1.5"
            style={{
              pageBreakAfter: pIdx < stickerPages.length - 1 ? 'always' : 'auto',
            }}
          >
            {pageItems.map(({ item, product }) => (
              <div
                key={item.id}
                className="border border-dashed border-gray-400 rounded p-1.5 text-center flex flex-col justify-between"
                style={{ height: '26.5mm' }}
              >
                <div className="text-[11px] font-mono font-extrabold text-black leading-none tracking-wide">
                  {item.item_code}
                </div>
                <BarcodeStickerSvg code={item.item_code} />
                <div className="flex items-center justify-between text-[8px] font-semibold text-black px-1 truncate">
                  <span className="truncate max-w-[95px]">{product.name}</span>
                  <span className="font-bold">₹{product.price}</span>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
