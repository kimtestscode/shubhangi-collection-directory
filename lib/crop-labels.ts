import { PDFDocument, StandardFonts, rgb, PDFArray, PDFStream, PDFRef } from 'pdf-lib';
import zlib from 'zlib';

export interface CropBox {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/**
 * Decompresses all content streams of a PDF page into a single UTF-8 string.
 */
function getPageContentText(page: any, doc: PDFDocument): string {
  try {
    const contents = page.node.Contents();
    if (!contents) return '';

    const streams: any[] = [];
    if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = contents.get(i);
        const resolved = item instanceof PDFRef ? doc.context.lookup(item) : item;
        if (resolved instanceof PDFStream) streams.push(resolved);
      }
    } else if (contents instanceof PDFStream) {
      streams.push(contents);
    } else if (typeof contents.asUint8Array === 'function') {
      streams.push(contents);
    }

    return streams
      .map((s) => {
        const bytes = s.asUint8Array();
        try {
          return zlib.inflateSync(Buffer.from(bytes)).toString('utf8');
        } catch {
          return Buffer.from(bytes).toString('utf8');
        }
      })
      .join('\n');
  } catch {
    return '';
  }
}

/**
 * Detects whether a page has a second label on the right side (Shiprocket A4 landscape dual-label format).
 */
function getLandscapeLabelBoxes(contentText: string): CropBox[] {
  const leftBox: CropBox = { left: 14.17, bottom: 297.64, right: 420.94, top: 581.11 };
  const rightBox: CropBox = { left: 420.94, bottom: 297.64, right: 827.71, top: 581.11 };

  if (!contentText) return [leftBox];

  // Check if right side has label content (coordinates > 420)
  const hasRightLabel =
    contentText.includes('422.36') ||
    contentText.includes('425.2') ||
    contentText.includes('430.87') ||
    contentText.includes('626.46');

  return hasRightLabel ? [leftBox, rightBox] : [leftBox];
}

interface LabelMeta {
  orderNumber?: string;
  prepaidRelX: number;
  prepaidRelY: number;
}

/**
 * Extracts the Order # and PREPAID/COD anchor position for a specific label CropBox
 * from the decompressed PDF content stream.
 */
function extractLabelMetadata(contentText: string, box: CropBox): LabelMeta {
  const meta: LabelMeta = {
    prepaidRelX: 0.035,
    prepaidRelY: 0.18,
  };
  if (!contentText) return meta;

  const boxW = box.right - box.left;
  const boxH = box.top - box.bottom;

  const lines = contentText.split('\n');
  let fallbackOrderNo: string | undefined;

  for (const line of lines) {
    // Parse text positioning coordinates (Td or Tm)
    const tdMatch = line.match(/([0-9.-]+)\s+([0-9.-]+)\s+Td/);
    const tmMatch = !tdMatch
      ? line.match(/[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+[0-9.-]+\s+([0-9.-]+)\s+([0-9.-]+)\s+Tm/)
      : null;
    const coordMatch = tdMatch || tmMatch;
    if (!coordMatch) continue;

    const tx = parseFloat(coordMatch[1]);
    const ty = parseFloat(coordMatch[2]);
    if (
      tx < box.left - 5 ||
      tx > box.right + 5 ||
      ty < box.bottom - 5 ||
      ty > box.top + 5
    ) {
      continue;
    }

    // Extract ORDER # : 14871
    if (!meta.orderNumber) {
      const ordMatch = line.match(/\(ORDER\s*#\s*:\s*([^)]+)\)/i);
      if (ordMatch && ordMatch[1]) {
        meta.orderNumber = ordMatch[1].trim();
      }
    }

    // Fallback from SKU like (IJ-14871)
    if (!fallbackOrderNo) {
      const skuMatch = line.match(/\(IJ-([A-Za-z0-9]+)\)/i);
      if (skuMatch && skuMatch[1]) {
        fallbackOrderNo = skuMatch[1].trim();
      }
    }

    // Locate PREPAID / COD anchor on the left side of the label
    if (/\((?:PREPAID|COD)\)/i.test(line)) {
      meta.prepaidRelX = (tx - box.left) / boxW;
      meta.prepaidRelY = (ty - box.bottom) / boxH;
    }
  }

  if (!meta.orderNumber && fallbackOrderNo) {
    meta.orderNumber = fallbackOrderNo;
  }

  return meta;
}

/**
 * Extracts the usable content bottom of a specific Shiprocket manifest page
 * to strip out the large empty white space below the signatures and footer.
 */
function getManifestContentBottom(page: any): number {
  let bottom = 380;
  try {
    const stream = page.node.Contents();
    if (!stream) return bottom;
    const bytes = stream.asUint8Array();
    let txt = '';
    try {
      txt = zlib.inflateSync(Buffer.from(bytes)).toString('utf8');
    } catch {
      txt = Buffer.from(bytes).toString('utf8');
    }
    const lines = txt.split('\n');
    for (const l of lines) {
      if (l.includes('This is a system generated document')) {
        const m = l.match(/([0-9.-]+)\s+([0-9.-]+)\s+Td/);
        if (m) {
          return Math.max(250, parseFloat(m[2]) - 16);
        }
      }
    }
    // Fallback: FE Phone or FE Signature
    for (const l of lines) {
      if (l.includes('FE Phone:')) {
        const m = l.match(/([0-9.-]+)\s+([0-9.-]+)\s+Td/);
        if (m) {
          return Math.max(250, parseFloat(m[2]) - 75);
        }
      }
    }
  } catch {
    // ignore
  }
  return bottom;
}

/**
 * Tiles Shiprocket pickup manifests efficiently on A4 pages.
 * Trims excessive blank bottom space, packing 2 to 3 manifests per A4 page without waste.
 * Supports multiple single-page buffers OR a single multi-page combined manifest PDF.
 */
export async function tileManifestPdfs(buffers: (Uint8Array | Buffer)[]): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();

  const A4_W = 595.28;
  const A4_H = 841.89;
  const MARGIN_TOP = 15;
  const MARGIN_BOTTOM = 15;
  const GAP = 12;

  let curPage: any = null;
  let currentY = 0;

  for (const buf of buffers) {
    const srcDoc = await PDFDocument.load(buf);
    const count = srcDoc.getPageCount();

    for (let p = 0; p < count; p++) {
      const srcPage = srcDoc.getPage(p);
      const bottom = getManifestContentBottom(srcPage);
      const top = 810;
      const cropH = top - bottom;
      const cropW = A4_W;

      const targetW = A4_W - 20; // 10pt margin on left and right
      const scale = targetW / cropW;
      const drawW = targetW;
      const drawH = cropH * scale;

      // Check if it fits on curPage
      if (!curPage || currentY - drawH < MARGIN_BOTTOM) {
        curPage = outDoc.addPage([A4_W, A4_H]);
        currentY = A4_H - MARGIN_TOP;
      }

      const embedded = await outDoc.embedPage(srcPage, {
        left: 0,
        bottom,
        right: cropW,
        top,
      });

      const drawY = currentY - drawH;
      curPage.drawPage(embedded, {
        x: 10,
        y: drawY,
        width: drawW,
        height: drawH,
      });

      currentY = drawY - GAP;
    }
  }

  return await outDoc.save();
}

/**
 * Crops and tiles Shiprocket shipping labels to A4 paper.
 * Supports:
 * - '8_on_1': 8 labels per A4 page (2 columns × 4 rows)
 * - '4_on_1': 4 labels per A4 page (2 columns × 2 rows)
 * - '2_on_1': 2 labels per A4 page (stacked vertically)
 */
export async function cropShiprocketPdfToA4(
  fileBuffer: Uint8Array | Buffer,
  layout: '4_on_1' | '2_on_1' | '8_on_1' = '8_on_1'
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(fileBuffer);
  const outDoc = await PDFDocument.create();
  const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const A4_W = 595.28;
  const A4_H = 841.89;
  const pageCount = srcDoc.getPageCount();

  // Collect all individual label cuts along with their parsed Order # metadata
  const labels: Array<{ page: any; box: CropBox; meta: LabelMeta }> = [];

  for (let i = 0; i < pageCount; i++) {
    const page = srcDoc.getPage(i);
    const { width, height } = page.getSize();
    const contentText = getPageContentText(page, srcDoc);

    if (width > height) {
      // Landscape Shiprocket page (can contain 1 or 2 labels side by side)
      const boxes = getLandscapeLabelBoxes(contentText);
      for (const box of boxes) {
        labels.push({ page, box, meta: extractLabelMetadata(contentText, box) });
      }
    } else {
      // Standard portrait or legacy page
      const box: CropBox = { left: 14.17, bottom: 297.64, right: 420.94, top: 581.11 };
      labels.push({ page, box, meta: extractLabelMetadata(contentText, box) });
    }
  }

  if (labels.length === 0) {
    throw new Error('No shipping labels found in the PDF.');
  }

  const NATIVE_W = 406.77;
  const NATIVE_H = 283.47;
  const ASPECT = NATIVE_W / NATIVE_H; // ~1.435

  const gridConfig =
    layout === '2_on_1'
      ? {
          cols: 1,
          rows: 2,
          marginX: (A4_W - NATIVE_W) / 2,
          marginY: 50,
          gapX: 0,
          gapY: A4_H - 2 * 50 - 2 * NATIVE_H,
          targetW: NATIVE_W,
          targetH: NATIVE_H,
        }
      : layout === '8_on_1'
      ? {
          cols: 2,
          rows: 4,
          marginX: 15,
          marginY: 12,
          gapX: 10,
          gapY: 10,
          targetW: (A4_W - 2 * 15 - 10) / 2,
          targetH: (A4_W - 2 * 15 - 10) / 2 / ASPECT,
        }
      : {
          cols: 2,
          rows: 2,
          marginX: 20,
          marginY: 35,
          gapX: 15,
          gapY: 30,
          targetW: (A4_W - 2 * 20 - 15) / 2,
          targetH: (A4_W - 2 * 20 - 15) / 2 / ASPECT,
        };

  const perPage = gridConfig.cols * gridConfig.rows;
  let curPage: any = null;
  let slot = 0;

  for (let i = 0; i < labels.length; i++) {
    if (slot % perPage === 0) {
      curPage = outDoc.addPage([A4_W, A4_H]);
      slot = 0;
    }

    const col = slot % gridConfig.cols;
    const row = Math.floor(slot / gridConfig.cols);

    const x = gridConfig.marginX + col * (gridConfig.targetW + gridConfig.gapX);
    const y =
      A4_H -
      gridConfig.marginY -
      (row + 1) * gridConfig.targetH -
      row * gridConfig.gapY;

    const { page, box, meta } = labels[i];
    const embedded = await outDoc.embedPage(page, box);
    curPage.drawPage(embedded, {
      x,
      y,
      width: gridConfig.targetW,
      height: gridConfig.targetH,
    });

    // Stamp large bold Order # in the empty space directly below PREPAID/COD
    if (meta.orderNumber) {
      const scale = gridConfig.targetW / NATIVE_W;
      let fontSize = 26 * scale;
      const maxWidth = gridConfig.targetW * 0.43;
      const textWidth = boldFont.widthOfTextAtSize(meta.orderNumber, fontSize);
      if (textWidth > maxWidth) {
        fontSize = fontSize * (maxWidth / textWidth);
      }

      const stampX = x + meta.prepaidRelX * gridConfig.targetW;
      const stampY = y + Math.max(0.035, meta.prepaidRelY - 0.115) * gridConfig.targetH;

      curPage.drawText(meta.orderNumber, {
        x: stampX,
        y: stampY,
        size: fontSize,
        font: boldFont,
        color: rgb(0, 0, 0),
      });
    }

    slot++;
  }

  return await outDoc.save();
}
