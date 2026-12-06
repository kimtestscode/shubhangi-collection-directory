'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Camera,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  Maximize2,
  Move,
  Plus,
  Printer,
  RotateCw,
  Share2,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Upload,
  ZoomIn,
} from 'lucide-react';
import { generateProductSku } from '@/lib/stockIn';
import {
  CustomTextBox,
  DrawnBoxRect,
  ImageTransform,
  StampedImageResult,
  TextBoxPreset,
  drawStampedToCanvas,
  loadImageFromFile,
  renderStampedImage,
} from '@/lib/imageStamper';
import { consumeSharedFiles } from '@/lib/shareTargetDb';
import { CategoryItem } from '@/lib/types';

export default function StockInPage() {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);

  // Product & Pricing Form State
  const [category, setCategory] = useState('Necklaces');
  const [sku, setSku] = useState(() => generateProductSku('Necklaces'));
  const [name, setName] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [mrpPrice, setMrpPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [priceIncludesShipping, setPriceIncludesShipping] = useState(false);

  // Linked Title Box in upper section of image
  const [addTitleToImage, setAddTitleToImage] = useState(false);
  const [titleBoxPos, setTitleBoxPos] = useState<{ x: number; y: number; scale: number; preset: TextBoxPreset }>({
    x: 0.04,
    y: 0.04,
    scale: 1.0,
    preset: 'brand',
  });

  // Interactive Photo Transform (Rotate, Zoom, Pan/Crop)
  const [transform, setTransform] = useState<ImageTransform>({
    rotation: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  const [imageLocked, setImageLocked] = useState(false);

  // Draggable & Resizable Price/Code Badge
  const [showBadge, setShowBadge] = useState(true);
  const [badgeX, setBadgeX] = useState(0.04);
  const [badgeY, setBadgeY] = useState(0.72);
  const [badgeScale, setBadgeScale] = useState(1.0);

  // Extra Custom Text Boxes (Black, Brand Brown+Gold, Red)
  const [customBoxes, setCustomBoxes] = useState<CustomTextBox[]>([]);

  // Combine linked Title Box (if enabled) + custom text boxes
  const allTextBoxes = useMemo<CustomTextBox[]>(() => {
    const list: CustomTextBox[] = [];
    if (addTitleToImage && name.trim()) {
      list.push({
        id: '__title__',
        text: name.trim(),
        preset: titleBoxPos.preset,
        x: titleBoxPos.x,
        y: titleBoxPos.y,
        scale: titleBoxPos.scale,
      });
    }
    return [...list, ...customBoxes];
  }, [addTitleToImage, name, titleBoxPos, customBoxes]);

  // Live Canvas & Pointer Gesture Refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitRectsRef = useRef<DrawnBoxRect[]>([]);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragTargetRef = useRef<{
    kind: 'photo' | 'badge' | 'textbox';
    id?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);

  // Save / Post-save state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<{
    product: any;
    items: any[];
    stampedFiles: StampedImageResult[];
  } | null>(null);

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

  // Load active File into HTMLImageElement
  useEffect(() => {
    const active = files[selectedIdx];
    if (!active || !active.type.startsWith('image/')) {
      setLoadedImg(null);
      return;
    }
    let cancelled = false;
    loadImageFromFile(active)
      .then((img) => {
        if (!cancelled) setLoadedImg(img);
      })
      .catch(() => {
        if (!cancelled) setLoadedImg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [files, selectedIdx]);

  // 60fps Canvas Redraw
  useEffect(() => {
    if (!canvasRef.current || !loadedImg) return;
    hitRectsRef.current = drawStampedToCanvas(canvasRef.current, loadedImg, {
      code: sku.trim().toUpperCase() || 'SC001',
      salePrice: salePrice ? Number(salePrice) : null,
      mrpPrice: mrpPrice ? Number(mrpPrice) : null,
      priceIncludesShipping,
      showBadge,
      badgeX,
      badgeY,
      badgeScale,
      transform,
      customBoxes: allTextBoxes,
    });
  }, [
    loadedImg,
    sku,
    salePrice,
    mrpPrice,
    priceIncludesShipping,
    showBadge,
    badgeX,
    badgeY,
    badgeScale,
    transform,
    allTextBoxes,
  ]);

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { cx: 0, cy: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      cx: ((clientX - rect.left) / rect.width) * 1080,
      cy: ((clientY - rect.top) / rect.height) * 1080,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImg) return;
    canvas.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      if (imageLocked) return;
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartDistRef.current = dist;
      pinchStartZoomRef.current = transform.zoom;
      dragTargetRef.current = null;
      return;
    }

    if (pointersRef.current.size === 1) {
      const { cx, cy } = getCanvasPoint(e.clientX, e.clientY);
      const rects = hitRectsRef.current;
      for (let i = rects.length - 1; i >= 0; i--) {
        const r = rects[i];
        if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) {
          if (r.kind === 'badge') {
            dragTargetRef.current = {
              kind: 'badge',
              startX: e.clientX,
              startY: e.clientY,
              origX: badgeX,
              origY: badgeY,
            };
            return;
          }
          if (r.kind === 'textbox' && r.id) {
            if (r.id === '__title__') {
              dragTargetRef.current = {
                kind: 'textbox',
                id: '__title__',
                startX: e.clientX,
                startY: e.clientY,
                origX: titleBoxPos.x,
                origY: titleBoxPos.y,
              };
              return;
            }
            const tb = customBoxes.find((b) => b.id === r.id);
            if (tb) {
              dragTargetRef.current = {
                kind: 'textbox',
                id: tb.id,
                startX: e.clientX,
                startY: e.clientY,
                origX: tb.x,
                origY: tb.y,
              };
              return;
            }
          }
        }
      }

      if (!imageLocked) {
        dragTargetRef.current = {
          kind: 'photo',
          startX: e.clientX,
          startY: e.clientY,
          origX: transform.panX,
          origY: transform.panY,
        };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / Math.max(10, pinchStartDistRef.current);
      const nextZoom = Math.max(1, Math.min(3.5, pinchStartZoomRef.current * ratio));
      setTransform((prev) => ({ ...prev, zoom: Number(nextZoom.toFixed(2)) }));
      return;
    }

    const drag = dragTargetRef.current;
    if (!drag) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    if (drag.kind === 'badge') {
      setBadgeX(Math.max(0, Math.min(0.85, drag.origX + dx)));
      setBadgeY(Math.max(0, Math.min(0.9, drag.origY + dy)));
    } else if (drag.kind === 'textbox' && drag.id) {
      if (drag.id === '__title__') {
        setTitleBoxPos((prev) => ({
          ...prev,
          x: Math.max(0, Math.min(0.85, drag.origX + dx)),
          y: Math.max(0, Math.min(0.9, drag.origY + dy)),
        }));
      } else {
        const targetId = drag.id;
        setCustomBoxes((prev) =>
          prev.map((b) =>
            b.id === targetId
              ? {
                  ...b,
                  x: Math.max(0, Math.min(0.85, drag.origX + dx)),
                  y: Math.max(0, Math.min(0.9, drag.origY + dy)),
                }
              : b
          )
        );
      }
    } else if (drag.kind === 'photo') {
      setTransform((prev) => ({
        ...prev,
        panX: Math.max(-0.5, Math.min(0.5, drag.origX + dx)),
        panY: Math.max(-0.5, Math.min(0.5, drag.origY + dy)),
      }));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchStartDistRef.current = null;
    if (pointersRef.current.size === 0) dragTargetRef.current = null;
  };

  const handleRotate = () => {
    setTransform((prev) => ({ ...prev, rotation: (prev.rotation + 90) % 360 }));
  };

  const handleFitScreen = () => {
    setTransform((prev) => ({ ...prev, zoom: 1, panX: 0, panY: 0 }));
  };

  const handleAddTextBox = () => {
    const defaultText = !addTitleToImage && customBoxes.length === 0 && name.trim()
      ? name.trim()
      : 'Limited Stock';
    const newBox: CustomTextBox = {
      id: `tb_${Date.now()}`,
      text: defaultText,
      preset: 'black',
      x: 0.05,
      y: 0.14 + (customBoxes.length % 3) * 0.1,
      scale: 1.0,
    };
    setCustomBoxes((prev) => [...prev, newBox]);
  };

  const updateTextBox = (id: string, patch: Partial<CustomTextBox>) => {
    setCustomBoxes((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const removeTextBox = (id: string) => {
    setCustomBoxes((prev) => prev.filter((b) => b.id !== id));
  };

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
    if (!name.trim()) {
      setError('Please enter a Product Name / Title.');
      return;
    }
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
              priceIncludesShipping,
              showBadge,
              badgeX,
              badgeY,
              badgeScale,
              transform: i === selectedIdx ? transform : { rotation: 0, zoom: 1, panX: 0, panY: 0 },
              customBoxes: allTextBoxes,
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
        // fallback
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
    setLoadedImg(null);
    setName('');
    setSalePrice('');
    setMrpPrice('');
    setQuantity('1');
    setCustomBoxes([]);
    setAddTitleToImage(false);
    setTransform({ rotation: 0, zoom: 1, panX: 0, panY: 0 });
    setSavedRecord(null);
    setError(null);
    setSku(generateProductSku(category));
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Camera className="w-5 h-5 text-gold" />
          <h1 className="font-serif text-xl sm:text-2xl font-bold text-charcoal">
            Stock In &amp; Status Studio
          </h1>
        </div>

        <Link
          href="/admin/stock-in/list"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-border-warm text-xs font-semibold text-charcoal hover:bg-ivory shadow-2xs"
        >
          <Printer className="w-3.5 h-3.5 text-gold" />
          Receiving &amp; Barcodes
        </Link>
      </div>

      {/* Post-Save Success Card */}
      {savedRecord && (
        <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-base font-bold text-emerald-950">
                ✓ Saved {savedRecord.product.sku} ({savedRecord.items.length} piece
                {savedRecord.items.length === 1 ? '' : 's'})
              </h2>
              <p className="text-xs text-emerald-800">
                {savedRecord.product.availability === 'available' ? 'Published Live' : 'Saved Draft'} •{' '}
                <span className="font-mono font-semibold">
                  {savedRecord.items.map((i) => i.item_code).join(', ')}
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-charcoal text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Next Product
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => handleShareToWhatsApp(savedRecord.stampedFiles.map((s) => s.file))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share to Status
            </button>
            <button
              type="button"
              onClick={() => handleDownloadImages(savedRecord.stampedFiles.map((s) => s.file))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Photo
            </button>
            <Link
              href={`/admin/stock-in/list?product_id=${savedRecord.product.id}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gold text-charcoal text-xs font-bold"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Barcodes
            </Link>
          </div>
        </div>
      )}

      {/* One-Screen Layout: Sticky Image Preview on Top (Mobile) / Left (Desktop) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT / TOP STICKY PREVIEW */}
        <div className="lg:col-span-5 sticky top-14 md:top-4 z-20 bg-white rounded-3xl border border-border-warm p-3 sm:p-4 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between text-[11px] text-charcoal-light">
            <span className="font-bold uppercase tracking-wider text-gold">Live Preview</span>
            {loadedImg && (
              <span className="inline-flex items-center gap-1">
                <Move className="w-3 h-3 text-gold" />
                Drag boxes • {imageLocked ? 'Locked' : 'Pinch/drag photo'}
              </span>
            )}
          </div>

          {/* Compact Canvas Viewport so details fit on the same screen */}
          <div className="relative mx-auto w-full max-w-[300px] sm:max-w-[360px] lg:max-w-none aspect-square rounded-2xl bg-charcoal/5 border-2 border-dashed border-border-warm flex items-center justify-center overflow-hidden">
            {loadedImg ? (
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{ touchAction: imageLocked ? 'pan-y' : 'none' }}
                className={`w-full h-full object-contain select-none ${
                  imageLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                }`}
              />
            ) : (
              <label className="cursor-pointer flex flex-col items-center justify-center p-6 text-center w-full h-full hover:bg-gold/5 transition-colors">
                <Upload className="w-9 h-9 text-gold mb-2" />
                <span className="text-xs sm:text-sm font-semibold text-charcoal">
                  Tap to select vendor photos
                </span>
                <span className="text-[11px] text-charcoal-light mt-0.5">
                  Multi-photo supported • &lt;250 KB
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

          {/* Rotate, Zoom, Fit Screen & Lock */}
          {loadedImg && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5 bg-ivory/80 p-1.5 rounded-xl border border-border-warm">
                <button
                  type="button"
                  disabled={imageLocked}
                  onClick={handleRotate}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-border-warm text-[11px] font-semibold text-charcoal cursor-pointer disabled:opacity-40"
                >
                  <RotateCw className="w-3 h-3 text-gold" />
                  {transform.rotation}°
                </button>

                <div className="flex items-center gap-1.5 flex-1 min-w-[100px] px-1">
                  <ZoomIn className="w-3.5 h-3.5 text-gold shrink-0" />
                  <input
                    type="range"
                    min={1}
                    max={3.5}
                    step={0.05}
                    disabled={imageLocked}
                    value={transform.zoom}
                    onChange={(e) =>
                      setTransform((prev) => ({ ...prev, zoom: Number(e.target.value) }))
                    }
                    className="w-full accent-amber-600 disabled:opacity-40"
                  />
                </div>

                <button
                  type="button"
                  disabled={imageLocked}
                  onClick={handleFitScreen}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-border-warm text-[11px] font-semibold text-charcoal hover:bg-ivory cursor-pointer disabled:opacity-40"
                  title="Fit image to remove any black spaces"
                >
                  <Maximize2 className="w-3 h-3 text-gold" />
                  Fit Screen
                </button>
              </div>

              <button
                type="button"
                onClick={() => setImageLocked((prev) => !prev)}
                className={`w-full py-1.5 px-3 rounded-xl text-[11px] font-bold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  imageLocked
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-white text-charcoal border-border-warm hover:bg-ivory'
                }`}
              >
                {imageLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3 text-gold" />}
                <span>{imageLocked ? 'Image Locked (Tap to Unlock)' : 'Lock Image Position'}</span>
              </button>
            </div>
          )}

          {/* Thumbnails */}
          {files.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {files.map((f, idx) => (
                <div
                  key={`${f.name}-${idx}`}
                  onClick={() => setSelectedIdx(idx)}
                  className={`relative shrink-0 w-11 h-11 rounded-lg border-2 overflow-hidden cursor-pointer ${
                    selectedIdx === idx ? 'border-gold ring-1 ring-gold' : 'border-border-warm'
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
                    className="absolute top-0 right-0 p-0.5 bg-black/70 text-white"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
              <label className="shrink-0 w-11 h-11 rounded-lg border-2 border-dashed border-gold/50 flex items-center justify-center text-gold cursor-pointer">
                <Plus className="w-4 h-4" />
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
        </div>

        {/* RIGHT / BOTTOM COMPACT DETAILS & FORMATTING */}
        <div className="lg:col-span-7 space-y-3.5">
          <div className="bg-white rounded-3xl border border-border-warm p-4 space-y-3.5 shadow-2xs">
            {error && (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                {error}
              </div>
            )}

            {/* 1. Compulsory Product Name + "Add to Image" upper section option */}
            <div>
              <label className="block text-xs font-semibold text-charcoal mb-1">
                Product Name / Title <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Royal Polki Choker Set"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
              />
              <div className="mt-1.5 flex items-center justify-between flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-charcoal cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addTitleToImage}
                    onChange={(e) => setAddTitleToImage(e.target.checked)}
                    className="rounded border-border-warm accent-amber-600"
                  />
                  <span>Add title to upper section of image</span>
                </label>
                {addTitleToImage && (
                  <div className="flex items-center gap-1">
                    {(['black', 'brand', 'red'] as TextBoxPreset[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setTitleBoxPos((prev) => ({ ...prev, preset: p }))}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                          p === 'black'
                            ? 'bg-[#12100f] text-white border-gray-600'
                            : p === 'brand'
                            ? 'bg-[#482e16] text-white border-[#d4af37]'
                            : 'bg-[#cc1c1c] text-white border-red-400'
                        } ${titleBoxPos.preset === p ? 'ring-2 ring-gold' : 'opacity-65'}`}
                      >
                        {p === 'brand' ? 'Gold' : p}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 2. Synced Selling Price + MRP */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Sale / Status Price (₹) <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 499"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  className="w-full px-3 py-2 text-base font-bold rounded-xl border border-gold/60 bg-white focus:outline-none focus:ring-2 focus:ring-gold/30"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  MRP / Regular Price (₹)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 799"
                  value={mrpPrice}
                  onChange={(e) => setMrpPrice(e.target.value)}
                  className="w-full px-3 py-2 text-base font-semibold rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                />
              </div>
            </div>

            {/* 3. Shipping (+$) + Internal Quantity */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Shipping
                </label>
                <div className="grid grid-cols-2 gap-1 bg-ivory p-1 rounded-xl border border-border-warm">
                  <button
                    type="button"
                    onClick={() => setPriceIncludesShipping(false)}
                    className={`py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                      !priceIncludesShipping
                        ? 'bg-charcoal text-white'
                        : 'text-charcoal-light'
                    }`}
                  >
                    + Ship (+$)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceIncludesShipping(true)}
                    className={`py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                      priceIncludesShipping
                        ? 'bg-emerald-600 text-white'
                        : 'text-charcoal-light'
                    }`}
                  >
                    Free Ship
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Internal Quantity *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={200}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-1.5 text-base font-bold rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
                />
              </div>
            </div>

            {/* 4. Category & SKU */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs sm:text-sm rounded-xl border border-border-warm bg-white focus:outline-none focus:border-gold"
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
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value.toUpperCase())}
                    className="w-full px-2.5 py-2 text-xs sm:text-sm font-mono font-bold rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold"
                  />
                  <button
                    type="button"
                    onClick={() => setSku(generateProductSku(category))}
                    className="px-2 rounded-xl border border-border-warm text-[11px] font-semibold text-charcoal hover:bg-ivory cursor-pointer"
                  >
                    New
                  </button>
                </div>
              </div>
            </div>

            {/* 5. Price Box Size + Show/Hide */}
            <div className="pt-2 border-t border-border-warm flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-charcoal cursor-pointer">
                <input
                  type="checkbox"
                  checked={showBadge}
                  onChange={(e) => setShowBadge(e.target.checked)}
                  className="rounded border-border-warm"
                />
                <Sparkles className="w-3.5 h-3.5 text-gold" />
                Show Price/Code Box
              </label>

              <div className="flex items-center gap-2 w-44">
                <span className="text-[11px] text-charcoal-light whitespace-nowrap">
                  Size {Math.round(badgeScale * 100)}%
                </span>
                <input
                  type="range"
                  min={0.6}
                  max={1.8}
                  step={0.05}
                  value={badgeScale}
                  onChange={(e) => setBadgeScale(Number(e.target.value))}
                  className="w-full accent-amber-600"
                />
              </div>
            </div>

            {/* 6. Extra Custom Text Boxes */}
            <div className="pt-2 border-t border-border-warm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-charcoal flex items-center gap-1.5">
                  <Type className="w-3.5 h-3.5 text-gold" />
                  Custom Text Boxes
                </span>
                <button
                  type="button"
                  onClick={handleAddTextBox}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-charcoal text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-gold" />
                  Add Text Box
                </button>
              </div>

              {customBoxes.map((tb) => (
                <div
                  key={tb.id}
                  className="p-2 rounded-xl bg-ivory/70 border border-border-warm space-y-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={tb.text}
                      onChange={(e) => updateTextBox(tb.id, { text: e.target.value })}
                      placeholder="Custom note..."
                      className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-border-warm bg-white focus:outline-none focus:border-gold"
                    />
                    <button
                      type="button"
                      onClick={() => removeTextBox(tb.id)}
                      className="p-1 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'black', label: 'Black', cls: 'bg-[#12100f] text-white border-gray-600' },
                          { id: 'brand', label: 'Brown + Gold', cls: 'bg-[#482e16] text-white border-[#d4af37]' },
                          { id: 'red', label: 'Red', cls: 'bg-[#cc1c1c] text-white border-red-400' },
                        ] as Array<{ id: TextBoxPreset; label: string; cls: string }>
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => updateTextBox(tb.id, { preset: p.id })}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                            p.cls
                          } ${tb.preset === p.id ? 'ring-2 ring-gold' : 'opacity-70'}`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="range"
                      min={0.6}
                      max={1.8}
                      step={0.05}
                      value={tb.scale}
                      onChange={(e) => updateTextBox(tb.id, { scale: Number(e.target.value) })}
                      className="w-24 accent-amber-600"
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* 7. Publish & Save Draft Buttons */}
            <div className="pt-2 border-t border-border-warm grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('available')}
                className="py-3 px-4 rounded-xl bg-gold text-charcoal font-bold text-xs sm:text-sm hover:bg-gold/90 flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Publish Live ({Math.max(1, Number(quantity) || 1)})</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave('hidden')}
                className="py-3 px-4 rounded-xl border border-border-warm bg-ivory text-charcoal text-xs sm:text-sm font-semibold hover:bg-ivory-dark disabled:opacity-50 cursor-pointer"
              >
                Save Draft (Hidden)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
