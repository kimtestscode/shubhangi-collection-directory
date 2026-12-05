/**
 * Client-side HTML5 Canvas image compressor & WhatsApp Status formatter.
 * Resizes to <= 1080px on the long side, JPEG quality ~0.82 (targeting < 250 KB),
 * and stamps product code + formatted price/offer/shipping badge in a fixed corner.
 */

export interface StampOptions {
  code: string;
  salePrice: number | null;
  mrpPrice?: number | null;
  displayPrice?: number | null;
  priceIncludesShipping?: boolean;
  offerTag?: string;
  corner?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
  showBadge?: boolean;
}

export interface StampedImageResult {
  dataUrl: string;
  file: File;
  sizeKb: number;
  width: number;
  height: number;
}

function loadImageFromFile(file: File | Blob): Promise<HTMLImageElement> {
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
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function renderStampedImage(
  sourceFile: File | Blob,
  opts: StampOptions,
  outputFilename = 'status-photo.jpg'
): Promise<StampedImageResult> {
  const img = await loadImageFromFile(sourceFile);
  const MAX_SIDE = 1080;
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.drawImage(img, 0, 0, w, h);

  if (opts.showBadge !== false) {
    const baseUnit = Math.max(24, Math.round(Math.min(w, h) * 0.045));
    const padX = Math.round(baseUnit * 0.75);
    const padY = Math.round(baseUnit * 0.55);
    const margin = Math.round(baseUnit * 0.65);

    const effectivePrice =
      opts.displayPrice && opts.displayPrice > 0
        ? opts.displayPrice
        : opts.salePrice && opts.salePrice > 0
        ? opts.salePrice
        : null;

    const codeText = `CODE: ${opts.code}`;
    const priceText = effectivePrice ? `₹${Math.round(effectivePrice)}` : '';
    const hasOfferMrp = Boolean(
      opts.mrpPrice && effectivePrice && opts.mrpPrice > effectivePrice
    );
    const mrpText = hasOfferMrp ? `₹${Math.round(opts.mrpPrice!)}` : '';
    const subTag = opts.offerTag?.trim()
      ? opts.offerTag.trim()
      : opts.priceIncludesShipping
      ? 'Free Shipping'
      : '+ Shipping';

    const codeFont = `700 ${Math.round(baseUnit * 0.68)}px system-ui, -apple-system, sans-serif`;
    const priceFont = `800 ${Math.round(baseUnit * 1.15)}px system-ui, -apple-system, sans-serif`;
    const mrpFont = `600 ${Math.round(baseUnit * 0.68)}px system-ui, -apple-system, sans-serif`;
    const subFont = `700 ${Math.round(baseUnit * 0.52)}px system-ui, -apple-system, sans-serif`;

    ctx.font = codeFont;
    const codeW = ctx.measureText(codeText).width;
    ctx.font = priceFont;
    const priceW = priceText ? ctx.measureText(priceText).width : 0;
    ctx.font = mrpFont;
    const mrpW = mrpText ? ctx.measureText(mrpText).width + 10 : 0;
    ctx.font = subFont;
    const subW = subTag ? ctx.measureText(subTag).width : 0;

    const contentW = Math.max(codeW, priceW + mrpW, subW);
    const boxW = Math.round(contentW + padX * 2);
    const line1H = Math.round(baseUnit * 0.85);
    const line2H = priceText ? Math.round(baseUnit * 1.35) : 0;
    const line3H = subTag ? Math.round(baseUnit * 0.75) : 0;
    const boxH = Math.round(padY * 2 + line1H + line2H + line3H);

    const corner = opts.corner || 'bottom-left';
    const bx = corner.includes('right') ? w - boxW - margin : margin;
    const by = corner.includes('top') ? margin : h - boxH - margin;

    // High-contrast dark card with gold accent border
    ctx.save();
    ctx.fillStyle = 'rgba(20, 17, 15, 0.88)';
    drawRoundedRect(ctx, bx, by, boxW, boxH, Math.round(baseUnit * 0.45));
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#d4af37';
    ctx.stroke();

    let curY = by + padY;
    ctx.textBaseline = 'top';

    // Line 1: Code
    ctx.font = codeFont;
    ctx.fillStyle = '#f5d77f';
    ctx.fillText(codeText, bx + padX, curY);
    curY += line1H;

    // Line 2: Sale Price + struck-through MRP
    if (priceText) {
      ctx.font = priceFont;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(priceText, bx + padX, curY);

      if (mrpText) {
        const mrpX = bx + padX + priceW + 10;
        const mrpY = curY + Math.round(baseUnit * 0.35);
        ctx.font = mrpFont;
        ctx.fillStyle = '#a8a29e';
        ctx.fillText(mrpText, mrpX, mrpY);
        const actualMrpW = ctx.measureText(mrpText).width;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mrpX - 2, mrpY + Math.round(baseUnit * 0.34));
        ctx.lineTo(mrpX + actualMrpW + 2, mrpY + Math.round(baseUnit * 0.34));
        ctx.stroke();
      }
      curY += line2H;
    }

    // Line 3: Shipping / Offer tag
    if (subTag) {
      ctx.font = subFont;
      ctx.fillStyle = opts.priceIncludesShipping ? '#6ee7b7' : '#e7e5e4';
      ctx.fillText(subTag, bx + padX, curY + 2);
    }
    ctx.restore();
  }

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
    width: w,
    height: h,
  };
}
