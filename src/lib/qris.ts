import jsQR from 'jsqr';
import QRCode from 'qrcode';

export interface EmvTlvEntry {
  tag: string;
  value: string;
}

/**
 * Computes CRC-16/CCITT-FALSE (polynomial 0x1021, initial 0xFFFF) as required by EMVCo/QRIS.
 */
export function computeCrc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Parses top-level EMVCo TLV tags from a QRIS string.
 */
export function parseEmvTlv(payload: string): EmvTlvEntry[] | null {
  const clean = payload.trim();
  if (clean.length < 12 || !clean.startsWith('000201')) {
    return null;
  }
  const entries: EmvTlvEntry[] = [];
  let index = 0;
  while (index < clean.length) {
    if (index + 4 > clean.length) return null;
    const tag = clean.slice(index, index + 2);
    const lenStr = clean.slice(index + 2, index + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const length = Number(lenStr);
    const valueStart = index + 4;
    const valueEnd = valueStart + length;
    if (valueEnd > clean.length) return null;
    entries.push({ tag, value: clean.slice(valueStart, valueEnd) });
    index = valueEnd;
    if (tag === '63') break;
  }
  return entries.length > 0 ? entries : null;
}

export function isValidQrisPayload(payload: string | undefined | null): payload is string {
  if (!payload || typeof payload !== 'string') return false;
  const clean = payload.trim();
  if (!clean.startsWith('000201') || clean.length < 24 || clean.length > 1000) {
    return false;
  }
  const entries = parseEmvTlv(clean);
  if (!entries) return false;
  const hasCrc = entries.some((e) => e.tag === '63' && /^[0-9A-Fa-f]{4}$/.test(e.value));
  const hasMerchantOrCountry = entries.some((e) => e.tag === '58' || e.tag === '53' || e.tag === '59');
  return hasCrc && hasMerchantOrCountry;
}

export function getQrisMerchantName(payload: string | undefined | null): string {
  if (!payload) return '';
  const entries = parseEmvTlv(payload);
  if (!entries) return '';
  return entries.find((e) => e.tag === '59')?.value.trim() || '';
}

/**
 * Extracts a positive integer Rupiah amount from display strings such as:
 * "12.500", "Rp 12.500", "12500", "Rp 25.000 / bulan", "12,500".
 */
export function parsePriceAmount(priceText: string | undefined | null): number | null {
  if (!priceText) return null;
  const match = priceText.match(/\d[\d.,]*/);
  if (!match) return null;
  let numStr = match[0];

  // Drop trailing decimal cents like .00 or ,00
  if (/[.,]\d{2}$/.test(numStr) && numStr.length > 3) {
    numStr = numStr.slice(0, -3);
  }
  const digits = numStr.replace(/[^\d]/g, '');
  if (!digits) return null;
  const amount = Number(digits);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return null;
  }
  return Math.round(amount);
}

export function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

/**
 * Converts a static or dynamic EMVCo QRIS payload into a dynamic QRIS payload
 * with the specified IDR transaction amount (Tag 54) and recalculated CRC-16 (Tag 63).
 */
export function convertStaticToDynamicQris(rawPayload: string, amount: number): string | null {
  const cleanAmount = Math.round(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 100_000_000) {
    return null;
  }
  const entries = parseEmvTlv(rawPayload);
  if (!entries) return null;

  const amountStr = String(cleanAmount);
  if (amountStr.length > 13) return null;

  const filtered = entries.filter((e) => e.tag !== '54' && e.tag !== '63');
  const next: EmvTlvEntry[] = [];
  let hasPointOfInitiation = false;
  let hasCurrency = false;
  let insertedAmount = false;

  for (const entry of filtered) {
    if (entry.tag === '01') {
      hasPointOfInitiation = true;
      next.push({ tag: '01', value: '12' }); // Dynamic QR
      continue;
    }
    if (entry.tag === '53') {
      hasCurrency = true;
    }
    if (!insertedAmount && Number(entry.tag) >= 58) {
      if (!hasCurrency) {
        next.push({ tag: '53', value: '360' }); // IDR
        hasCurrency = true;
      }
      next.push({ tag: '54', value: amountStr });
      insertedAmount = true;
    }
    next.push(entry);
  }

  if (!hasPointOfInitiation) {
    next.splice(1, 0, { tag: '01', value: '12' });
  }
  if (!insertedAmount) {
    if (!hasCurrency) {
      next.push({ tag: '53', value: '360' });
    }
    next.push({ tag: '54', value: amountStr });
  }

  const body =
    next.map((e) => `${e.tag}${String(e.value.length).padStart(2, '0')}${e.value}`).join('') +
    '6304';
  const crc = computeCrc16Ccitt(body);
  return body + crc;
}

function tryJsQrFromCanvas(canvas: HTMLCanvasElement, enhanceContrast = false): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  if (enhanceContrast) {
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const bw = gray < 150 ? 0 : 255;
      data[i] = bw;
      data[i + 1] = bw;
      data[i + 2] = bw;
      data[i + 3] = 255;
    }
  }

  const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data?.trim() || null;
}

/**
 * Decodes a QRIS payload string directly from an uploaded image File or Blob.
 * Tries full frame, scaled frame, central crop, and thresholded grayscale passes
 * so poster-style QRIS templates decode reliably.
 */
export async function decodeQrisFromImage(blob: Blob): Promise<string | null> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca gambar QR.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    // Pass 1: full image (capped to keep fast on mobile)
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    canvas.width = Math.max(1, Math.round(natW * scale));
    canvas.height = Math.max(1, Math.round(natH * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let result = tryJsQrFromCanvas(canvas, false);
    if (result) return result;

    result = tryJsQrFromCanvas(canvas, true);
    if (result) return result;

    // Pass 2: center region crop (common on official QRIS posters)
    const cropX = Math.round(natW * 0.1);
    const cropY = Math.round(natH * 0.22);
    const cropW = Math.max(1, Math.round(natW * 0.8));
    const cropH = Math.max(1, Math.round(natH * 0.62));
    const cropScale = Math.min(1, 1000 / Math.max(cropW, cropH));
    canvas.width = Math.max(1, Math.round(cropW * cropScale));
    canvas.height = Math.max(1, Math.round(cropH * cropScale));
    ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);

    result = tryJsQrFromCanvas(canvas, false);
    if (result) return result;

    return tryJsQrFromCanvas(canvas, true);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function renderQrDataUrl(payload: string, width = 360): Promise<string> {
  return QRCode.toDataURL(payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}
