'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Camera,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  Printer,
  Share2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { generateProductSku } from '@/lib/stockIn';
import { renderStampedImage, StampOptions, StampedImageResult } from '@/lib/imageStamper';
import { consumeSharedFiles } from '@/lib/shareTargetDb';
import { CategoryItem } from '@/lib/types';

export default function StockInPage() {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);

  // Product & Pricing Form State
  const [category, setCategory] = useState('Necklaces');
  const [sku, setSku] = useState(() => generateProductSku('Necklaces'));
  const [name, setName] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [mrpPrice, setMrpPrice] = useState('');
  const [displayPrice, setDisplayPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [priceIncludesShipping, setPriceIncludesShipping] = useState(false);

  // Formatting controls for WhatsApp Status photo
  const [offerTag, setOfferTag] = useState('');
  const [corner, setCorner] = useState<StampOptions['corner']>('bottom-left');
  const [showBadge, setShowBadge] = useState(true);
  const [previewResult, setPreviewResult] = useState<StampedImageResult | null>(null);
  const [renderingPreview, setRenderingPreview] = useState(false);

  // Save / Post-save state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<{
    product: any;
    items: any[];
    stampedFiles: StampedImageResult[];
  } | null>(null);

  // Load categories + remembered category + any shared WhatsApp files
  useEffect(() => {
    const savedCat = localStorage.getItem('sc_last_stockin_category');
    if (savedCat) {
      setCategory(savedCat);
      setSku(generateProductSku(savedCat));
    }

    fetch('/api/categories')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list)) setCategories(list);
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    if (params.get('shared') === '1') {
      consumeSharedFiles().then((shared) => {
        if (shared.length > 0) {
          setFiles(shared);
          setSelectedIdx(0);
        }
      });
    }
  }, []);

  // Re-render live stamped preview whenever photo or formatting options change
  useEffect(() => {
    const activeFile = files[selectedIdx];
    if (!activeFile || !activeFile.type.startsWith('image/')) {
      setPreviewResult(null);
      return;
    }

    let cancelled = false;
    setRenderingPreview(true);
    const timer = setTimeout(async () => {
      try {
        const res = await renderStampedImage(
          activeFile,
          {
            code: sku.trim().toUpperCase() || 'SC001',
            salePrice: salePrice ? Number(salePrice) : null,
            mrpPrice: mrpPrice ? Number(mrpPrice) : null,
            displayPrice: displayPrice ? Number(displayPrice) : null,
            priceIncludesShipping,
            offerTag,
            corner,
            showBadge,
          },
          `${sku || 'status'}-${selectedIdx + 1}.jpg`
        );
        if (!cancelled) setPreviewResult(res);
      } catch {
        if (!cancelled) setPreviewResult(null);
      } finally {
        if (!cancelled) setRenderingPreview(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    files,
    selectedIdx,
    sku,
    salePrice,
    mrpPrice,
    displayPrice,
    priceIncludesShipping,
    offerTag,
    corner,
    showBadge,
  ]);

  const handleCategoryChange = (nextCat: string) => {
    setCategory(nextCat);
    localStorage.setItem('sc_last_stockin_category', nextCat);
    setSku(generateProductSku(nextCat));
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length > 0) {
      setFiles((prev) => [...prev, ...picked]);
      setSavedRecord(null);
    }
    e.target.value = '';
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    setSelectedIdx(0);
  };

  const handleSave = async (availability: 'available' | 'hidden') => {
    setError(null);
    const numPrice = Number(salePrice);
    if (!salePrice || isNaN(numPrice) || numPrice <= 0) {
      setError('Please enter a valid Selling Price.');
      return;
    }
    if (files.length === 0) {
      setError('Please select at least 1 photo from camera or gallery.');
      return;
    }

    setSaving(true);
    try {
      const cleanSku = sku.trim().toUpperCase();
      const stampedList: StampedImageResult[] = [];
      const uploadedUrls: string[] = [];

      // Compress, stamp, and upload each selected photo
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        let fileToUpload: File = f;
        if (f.type.startsWith('image/')) {
          const stamped = await renderStampedImage(
            f,
            {
              code: cleanSku,
              salePrice: numPrice,
              mrpPrice: mrpPrice ? Number(mrpPrice) : null,
              displayPrice: displayPrice ? Number(displayPrice) : null,
              priceIncludesShipping,
              offerTag,
              corner,
              showBadge,
            },
            `${cleanSku}-${i + 1}.jpg`
          );
          stampedList.push(stamped);
          fileToUpload = stamped.file;
        }

        const fd = new FormData();
        fd.append('file', fileToUpload);
        const upRes = await fetch('/api/upload', { method: 'POST', body: fd });
        const upJson = await upRes.json();
        if (!upRes.ok || !upJson.url) {
          throw new Error(upJson.error || 'Image upload failed');
        }
        uploadedUrls.push(upJson.url);
      }

      const res = await fetch('/api/stock-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: cleanSku,
          name: name.trim(),
          category,
          price: numPrice,
          regular_price: mrpPrice ? Number(mrpPrice) : null,
          quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
          price_includes_shipping: priceIncludesShipping,
          availability,
          images: uploadedUrls,
          thumbnail: uploadedUrls[0] || null,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to save stock-in item');
      }

      setSavedRecord({
        product: json.product,
        items: json.items || [],
        stampedFiles: stampedList,
      });
    } catch (err: any) {
      setError(err.message || 'Failed to save product');
    } finally {
      setSaving(false);
    }
  };

  const handleShareToWhatsApp = async (filesToShare: File[]) => {
    if (filesToShare.length === 0) return;
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: filesToShare }))) {
      try {
        await navigator.share({
          files: filesToShare,
          title: savedRecord?.product?.name || sku,
          text: `${savedRecord?.product?.sku || sku} — ₹${salePrice}`,
        });
        return;
      } catch {
        // User cancelled or share unsupported — fall through to download
      }
    }
    handleDownloadImages(filesToShare);
  };

  const handleDownloadImages = (filesToDl: File[]) => {
    for (const f of filesToDl) {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const handleReset = () => {
    setFiles([]);
    setSelectedIdx(0);
    setName('');
    setSalePrice('');
    setMrpPrice('');
    setDisplayPrice('');
    setQuantity('1');
    setOfferTag('');
    setSavedRecord(null);
    setError(null);
    setSku(generateProductSku(category));
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold text-charcoal flex items-center gap-2">
            <Camera className="w-6 h-6 text-gold" />
            Stock In &amp; Status Formatter
          </h1>
          <p className="text-xs sm:text-sm text-charcoal-light mt-0.5">
            Select vendor photos, format code &amp; pricing for WhatsApp Status, publish live, and generate piece barcodes.
          </p>
        </div>

        <Link
          href="/admin/stock-in/list"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-border-warm text-xs sm:text-sm font-semibold text-charcoal hover:bg-ivory transition-colors shadow-2xs"
        >
          <Printer className="w-4 h-4 text-gold" />
          Receiving List &amp; A4 Barcodes
        </Link>
      </div>

      {/* Post-Save Success Card */}
      {savedRecord && (
        <div className="bg-emerald-50 border-2 border-emerald-300 rounded-3xl p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-serif text-lg font-bold text-emerald-950">
                  Saved {savedRecord.product.sku} ({savedRecord.items.length} piece
                  {savedRecord.items.length === 1 ? '' : 's'})
                </h2>
                <p className="text-xs text-emerald-800">
                  Status:{' '}
                  <strong>
                    {savedRecord.product.availability === 'available'
                      ? 'Published Live on Catalog'
                      : 'Saved as Draft (Hidden)'}
                  </strong>{' '}
                  • Piece codes:{' '}
                  <span className="font-mono font-semibold">
                    {savedRecord.items.map((i) => i.item_code).join(', ')}
                  </span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-charcoal text-white text-xs font-semibold hover:bg-charcoal/90 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Next Product
            </button>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() =>
                handleShareToWhatsApp(savedRecord.stampedFiles.map((s) => s.file))
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 cursor-pointer shadow-xs"
            >
              <Share2 className="w-4 h-4" />
              Share to WhatsApp Status
            </button>

            <button
              type="button"
              onClick={() =>
                handleDownloadImages(savedRecord.stampedFiles.map((s) => s.file))
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs sm:text-sm font-semibold hover:bg-emerald-100/60 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download Formatted Photo
            </button>

            <Link
              href={`/admin/stock-in/list?product_id=${savedRecord.product.id}`}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gold text-charcoal text-xs sm:text-sm font-bold hover:bg-gold/90 shadow-xs"
            >
              <Printer className="w-4 h-4" />
              Print Barcodes ({savedRecord.items.length})
            </Link>
          </div>
        </div>
      )}

      {/* Main 2-column Studio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Photo Picker & Live Stamped Preview */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-white rounded-3xl border border-border-warm p-4 sm:p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-gold">
                1. Vendor Photos &amp; Live Status Preview
              </span>
              {previewResult && (
                <span className="text-[11px] font-mono text-charcoal-light bg-ivory px-2 py-0.5 rounded-lg border border-border-warm">
                  {previewResult.width}×{previewResult.height} • {previewResult.sizeKb} KB
                </span>
              )}
            </div>

            {/* Live Canvas Preview */}
            <div className="relative aspect-square w-full rounded-2xl bg-ivory border-2 border-dashed border-border-warm flex items-center justify-center overflow-hidden">
              {previewResult ? (
                <img
                  src={previewResult.dataUrl}
                  alt="Stamped preview"
                  className="w-full h-full object-contain"
                />
              ) : files[selectedIdx] ? (
                <div className="text-center p-4 text-xs text-charcoal-light">
                  {renderingPreview ? 'Formatting photo…' : 'Preview ready'}
                </div>
              ) : (
                <label className="cursor-pointer flex flex-col items-center justify-center p-8 text-center w-full h-full hover:bg-gold/5 transition-colors">
                  <Upload className="w-10 h-10 text-gold mb-2" />
                  <span className="text-sm font-semibold text-charcoal">
                    Tap to select vendor photos or take a picture
                  </span>
                  <span className="text-xs text-charcoal-light mt-1">
                    Multiple photos supported • Auto-compressed under 250 KB
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            {/* Thumbnails + Add More */}
            {files.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {files.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    onClick={() => setSelectedIdx(idx)}
                    className={`relative shrink-0 w-16 h-16 rounded-xl border-2 overflow-hidden cursor-pointer ${
                      selectedIdx === idx ? 'border-gold ring-2 ring-gold/30' : 'border-border-warm'
                    }`}
                  >
                    <img
                      src={URL.createObjectURL(f)}
                      alt={f.name}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFile(idx);
                      }}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded bg-black/70 text-white hover:bg-red-600"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                <label className="shrink-0 w-16 h-16 rounded-xl border-2 border-dashed border-gold/50 flex flex-col items-center justify-center text-gold hover:bg-gold/5 cursor-pointer text-[10px] font-semibold">
                  <Plus className="w-4 h-4" />
                  Add
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </label>
              </div>
            )}

            {/* Photo Formatting Controls */}
            <div className="pt-2 border-t border-border-warm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-charcoal flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-gold" />
                  Status Stamp Formatting
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs text-charcoal cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBadge}
                    onChange={(e) => setShowBadge(e.target.checked)}
                    className="rounded border-border-warm"
                  />
                  Show Stamp on Photo
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                    Status Label Price (₹)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    placeholder={salePrice || 'Same as Sale Price'}
                    value={displayPrice}
                    onChange={(e) => setDisplayPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                    Stamp Corner
                  </label>
                  <select
                    value={corner}
                    onChange={(e) => setCorner(e.target.value as any)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                  >
                    <option value="bottom-left">Bottom Left</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="top-left">Top Left</option>
                    <option value="top-right">Top Right</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                  Custom Offer / Status Note (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Festive Offer • Limited Pieces"
                  value={offerTag}
                  onChange={(e) => setOfferTag(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Pricing, Internal Qty, Details & Publish */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-white rounded-3xl border border-border-warm p-4 sm:p-5 space-y-4 shadow-2xs">
            <span className="block text-xs font-bold uppercase tracking-wider text-gold">
              2. Pricing, Internal Stock &amp; Publish
            </span>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                {error}
              </div>
            )}

            {/* Sale Price & MRP */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Selling / Sale Price (₹) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 499"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-lg font-bold rounded-xl border border-gold/50 bg-white focus:outline-none focus:ring-2 focus:ring-gold/30"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  MRP / Regular Price (₹)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 799 (for offer)"
                  value={mrpPrice}
                  onChange={(e) => setMrpPrice(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-lg font-semibold rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                />
              </div>
            </div>

            {/* Shipping Toggle + Internal Quantity */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Shipping Included?
                </label>
                <div className="grid grid-cols-2 gap-1.5 bg-ivory p-1 rounded-xl border border-border-warm">
                  <button
                    type="button"
                    onClick={() => setPriceIncludesShipping(false)}
                    className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      !priceIncludesShipping
                        ? 'bg-charcoal text-white shadow-2xs'
                        : 'text-charcoal-light hover:text-charcoal'
                    }`}
                  >
                    + Shipping
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceIncludesShipping(true)}
                    className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      priceIncludesShipping
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-charcoal-light hover:text-charcoal'
                    }`}
                  >
                    Free Ship
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Internal Quantity (Pieces) *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={200}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3.5 py-2 text-base font-bold rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
                />
              </div>
            </div>

            {/* Title & Category */}
            <div>
              <label className="block text-xs font-semibold text-charcoal mb-1">
                Product Name / Title (optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Royal Polki Choker Set"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
                >
                  {categories.length > 0 ? (
                    categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="Necklaces">Necklaces</option>
                      <option value="Earrings">Earrings</option>
                      <option value="Bangles">Bangles</option>
                      <option value="Mangalsutra">Mangalsutra</option>
                      <option value="Rings">Rings</option>
                      <option value="Bracelets">Bracelets</option>
                      <option value="Combo Sets">Combo Sets</option>
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Product Code (SKU)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-sm font-mono font-bold rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                  />
                  <button
                    type="button"
                    onClick={() => setSku(generateProductSku(category))}
                    title="Regenerate code"
                    className="px-2.5 rounded-xl border border-border-warm text-xs font-semibold text-charcoal hover:bg-ivory cursor-pointer"
                  >
                    New
                  </button>
                </div>
              </div>
            </div>

            {/* Save Buttons */}
            <div className="pt-3 border-t border-border-warm space-y-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('available')}
                className="w-full py-3.5 rounded-2xl bg-gold text-charcoal font-bold text-sm sm:text-base hover:bg-gold/90 transition-all shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
                <span>Publish Live &amp; Create {Math.max(1, Number(quantity) || 1)} Barcodes</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('hidden')}
                className="w-full py-2.5 rounded-xl border border-border-warm bg-ivory text-charcoal text-xs sm:text-sm font-semibold hover:bg-ivory-dark transition-colors disabled:opacity-50 cursor-pointer"
              >
                Save as Draft (Hidden for Review)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
