/**
 * Client-side HTML5 Canvas image compressor & WhatsApp-Status-style editor.
 * Supports:
 * - Rotate (0/90/180/270), pinch/slider zoom, and pan/crop
 * - Freely draggable & resizable Price + Product Code badge (+$ for +Shipping)
 * - Multiple draggable/resizable Custom Text Boxes with 3 brand presets:
 *   1. 'black' (black bg, white text)
 *   2. 'brand' (dark golden-brown bg, gold border, white text)
 *   3. 'red'   (red bg, white text)
 */

export type TextBoxPreset = 'black' | 'brand' | 'red';

export interface CustomTextBox {
  id: string;
  text: string;
  preset: TextBoxPreset;
  /** Normalized top-left position in 0..1 */
  x: number;
  y: number;
  /** Font scale multiplier (default 1.0) */
  scale: number;
}

export interface ImageTransform {
  rotation: number; // 0, 90, 180, 270
  zoom: number;     // 1.0 .. 3.5
  panX: number;     // -0.5 .. 0.5
  panY: number;     // -0.5 .. 0.5
}

export interface StampOptions {
  code: string;
  salePrice: number | null;
  mrpPrice?: number | null;
  displayPrice?: number | null;
  priceIncludesShipping?: boolean;
  offerTag?: string;
  showBadge?: boolean;
  badgeX?: number;      // 0..1 normalized left
  badgeY?: number;      // 0..1 normalized top
  badgeScale?: number;  // 0.6..1.8
  transform?: ImageTransform;
  customBoxes?: CustomTextBox[];
}

export interface StampedImageResult {
  dataUrl: string;
  file: File;
  sizeKb: number;
  width: number;
  height: number;
}

export interface DrawnBoxRect {
  kind: 'badge' | 'textbox';
  id?: string;
  x: number; // in canvas px
  y: number;
  w: number;
  h: number;
}

export function loadImageFromFile(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Draws the rotated/zoomed/panned image + Price/Code badge + Custom Text Boxes
 * onto any target canvas, returning hit-test rectangles for interactive dragging.
 */
export function drawStampedToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  opts: StampOptions
): DrawnBoxRect[] {
  const SIZE = 1080;
  if (canvas.width !== SIZE) canvas.width = SIZE;
  if (canvas.height !== SIZE) canvas.height = SIZE;

  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const tr = opts.transform || { rotation: 0, zoom: 1, panX: 0, panY: 0 };
  const rotRad = ((tr.rotation % 360) * Math.PI) / 180;
  const isOddRot = Math.abs(tr.rotation % 180) === 90;
  const effW = isOddRot ? img.height : img.width;
  const effH = isOddRot ? img.width : img.height;

  // Cover-fit into 1080x1080, then apply zoom & clamped pan so no black borders appear
  const coverScale = Math.max(SIZE / effW, SIZE / effH) * Math.max(1, tr.zoom);
  const drawnW = effW * coverScale;
  const drawnH = effH * coverScale;
  const maxPanX = Math.max(0, (drawnW - SIZE) / (2 * SIZE));
  const maxPanY = Math.max(0, (drawnH - SIZE) / (2 * SIZE));
  const clampedPanX = Math.max(-maxPanX, Math.min(maxPanX, tr.panX));
  const clampedPanY = Math.max(-maxPanY, Math.min(maxPanY, tr.panY));

  ctx.save();
  ctx.fillStyle = '#14110f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.translate(SIZE / 2 + clampedPanX * SIZE, SIZE / 2 + clampedPanY * SIZE);
  ctx.rotate(rotRad);
  ctx.scale(coverScale, coverScale);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  ctx.restore();

  const rects: DrawnBoxRect[] = [];

  // 1. Price + Product Code Badge
  if (opts.showBadge !== false) {
    const bScale = opts.badgeScale ?? 1.0;
    const baseUnit = Math.round(48 * bScale);
    const padX = Math.round(baseUnit * 0.7);
    const padY = Math.round(baseUnit * 0.5);

    const effectivePrice =
      opts.displayPrice && opts.displayPrice > 0
        ? opts.displayPrice
        : opts.salePrice && opts.salePrice > 0
        ? opts.salePrice
        : null;

    // Bigger, prominent Product Code
    const codeText = opts.code.trim() || 'SC001';
    const shippingSuffix = opts.priceIncludesShipping ? '' : ' +$';
    const priceText = effectivePrice ? `₹${Math.round(effectivePrice)}${shippingSuffix}` : '';
    const hasOfferMrp = Boolean(
      opts.mrpPrice && effectivePrice && opts.mrpPrice > effectivePrice
    );
    const mrpText = hasOfferMrp ? `₹${Math.round(opts.mrpPrice!)}` : '';
    const subTag = opts.offerTag?.trim()
      ? opts.offerTag.trim()
      : opts.priceIncludesShipping
      ? 'Free Shipping'
      : '';

    const codeFont = `800 ${Math.round(baseUnit * 0.92)}px system-ui, -apple-system, sans-serif`;
    const priceFont = `800 ${Math.round(baseUnit * 1.15)}px system-ui, -apple-system, sans-serif`;
    const mrpFont = `600 ${Math.round(baseUnit * 0.68)}px system-ui, -apple-system, sans-serif`;
    const subFont = `700 ${Math.round(baseUnit * 0.52)}px system-ui, -apple-system, sans-serif`;

    ctx.font = codeFont;
    const codeW = ctx.measureText(codeText).width;
    ctx.font = priceFont;
    const priceW = priceText ? ctx.measureText(priceText).width : 0;
    ctx.font = mrpFont;
    const mrpW = mrpText ? ctx.measureText(mrpText).width + 12 : 0;
    ctx.font = subFont;
    const subW = subTag ? ctx.measureText(subTag).width : 0;

    const contentW = Math.max(codeW, priceW + mrpW, subW);
    const boxW = Math.round(contentW + padX * 2);
    const line1H = Math.round(baseUnit * 1.08);
    const line2H = priceText ? Math.round(baseUnit * 1.32) : 0;
    const line3H = subTag ? Math.round(baseUnit * 0.72) : 0;
    const boxH = Math.round(padY * 2 + line1H + line2H + line3H);

    const rawX = (opts.badgeX ?? 0.04) * SIZE;
    const rawY = (opts.badgeY ?? 0.74) * SIZE;
    const bx = Math.max(8, Math.min(SIZE - boxW - 8, rawX));
    const by = Math.max(8, Math.min(SIZE - boxH - 8, rawY));

    ctx.save();
    ctx.fillStyle = 'rgba(20, 17, 15, 0.90)';
    drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(baseUnit * 0.42));
    ctx.fill();
    ctx.lineWidth = Math.max(2, Math.round(2.5 * bScale));
    ctx.strokeStyle = '#d4af37';
    ctx.stroke();

    let curY = by + padY;
    ctx.textBaseline = 'top';

    // Product Code (larger & bold)
    ctx.font = codeFont;
    ctx.fillStyle = '#f5d77f';
    ctx.fillText(codeText, bx + padX, curY);
    curY += line1H;

    // Price (+$ if +Shipping) + struck-through MRP
    if (priceText) {
      ctx.font = priceFont;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(priceText, bx + padX, curY);

      if (mrpText) {
        const mrpX = bx + padX + priceW + 12;
        const mrpY = curY + Math.round(baseUnit * 0.36);
        ctx.font = mrpFont;
        ctx.fillStyle = '#a8a29e';
        ctx.fillText(mrpText, mrpX, mrpY);
        const actualMrpW = ctx.measureText(mrpText).width;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(2, Math.round(2.5 * bScale));
        ctx.beginPath();
        ctx.moveTo(mrpX - 2, mrpY + Math.round(baseUnit * 0.34));
        ctx.lineTo(mrpX + actualMrpW + 2, mrpY + Math.round(baseUnit * 0.34));
        ctx.stroke();
      }
      curY += line2H;
    }

    if (subTag) {
      ctx.font = subFont;
      ctx.fillStyle = opts.priceIncludesShipping ? '#6ee7b7' : '#e7e5e4';
      ctx.fillText(subTag, bx + padX, curY + 2);
    }
    ctx.restore();

    rects.push({ kind: 'badge', x: bx, y: by, w: boxW, h: boxH });
  }

  // 2. Custom Text Boxes (Black, Brand Brown+Gold, Red)
  for (const tb of opts.customBoxes || []) {
    const text = tb.text.trim();
    if (!text) continue;

    const tScale = tb.scale ?? 1.0;
    const fontSize = Math.round(36 * tScale);
    const lineHeight = Math.round(fontSize * 1.28);
    const padX = Math.round(fontSize * 0.75);
    const padY = Math.round(fontSize * 0.45);
    const font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;

    ctx.font = font;
    const lines = text.split('\n');
    let maxW = 0;
    for (const l of lines) {
      maxW = Math.max(maxW, ctx.measureText(l).width);
    }
    const boxW = Math.round(maxW + padX * 2);
    const boxH = Math.round(lines.length * lineHeight + padY * 2);

    const bx = Math.max(8, Math.min(SIZE - boxW - 8, tb.x * SIZE));
    const by = Math.max(8, Math.min(SIZE - boxH - 8, tb.y * SIZE));

    ctx.save();
    if (tb.preset === 'brand') {
      ctx.fillStyle = 'rgba(72, 46, 22, 0.94)'; // dark golden-brown
      drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(18 * tScale));
      ctx.fill();
      ctx.lineWidth = Math.max(2, Math.round(3 * tScale));
      ctx.strokeStyle = '#d4af37';
      ctx.stroke();
    } else if (tb.preset === 'red') {
      ctx.fillStyle = 'rgba(204, 28, 28, 0.94)';
      drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(18 * tScale));
      ctx.fill();
    } else {
      // 'black'
      ctx.fillStyle = 'rgba(18, 16, 15, 0.92)';
      drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(18 * tScale));
      ctx.fill();
    }

    ctx.font = font;
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    lines.forEach((l, idx) => {
      ctx.fillText(l, bx + padX, by + padY + idx * lineHeight);
    });
    ctx.restore();

    rects.push({ kind: 'textbox', id: tb.id, x: bx, y: by, w: boxW, h: boxH });
  }

  return rects;
}

export async function renderStampedImage(
  sourceFile: File | Blob,
  opts: StampOptions,
  outputFilename = 'status-photo.jpg'
): Promise<StampedImageResult> {
  const img = await loadImageFromFile(sourceFile);
  const canvas = document.createElement('canvas');
  drawStampedToCanvas(canvas, img, opts);

  // Export JPEG, stepping quality down if > 250 KB
  let quality = 0.82;
  let blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  while (blob && blob.size > 250 * 1024 && quality > 0.45) {
    quality -= 0.1;
    blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  }
  if (!blob) throw new Error('Failed to encode stamped image');

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const file = new File([blob], outputFilename, { type: 'image/jpeg' });
  return {
    dataUrl,
    file,
    sizeKb: Math.round(blob.size / 1024),
    width: canvas.width,
    height: canvas.height,
  };
}
