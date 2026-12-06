// Čitanje QR koda: ugrađeni čitač telefona (BarcodeDetector) ako postoji, inače jsQR (src/vendor).
// Fiskalni QR je gust, pa se čita isečak sredine slike u punoj rezoluciji.

let jsqr = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  jsqr ??= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/jsQR.js', import.meta.url).href;
    s.onload = () => ok(window.jsQR);
    s.onerror = () => { jsqr = null; fail(new Error('jsqr')); };
    document.head.append(s);
  });
  return jsqr;
}

let native;
async function nativeDetector() {
  if (native !== undefined) return native;
  try {
    const D = window.BarcodeDetector;
    const formats = D ? await D.getSupportedFormats() : [];
    native = formats.includes('qr_code') ? new D({ formats: ['qr_code'] }) : null;
  } catch { native = null; }
  return native;
}

/** Iscrta deo izvora (video, slika) u platno, najviše max piksela po strani. */
export function toCanvas(src, sx, sy, sw, sh, max, canvas = document.createElement('canvas')) {
  const k = Math.min(1, max / Math.max(sw, sh));
  canvas.width = Math.round(sw * k);
  canvas.height = Math.round(sh * k);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Svi pročitani QR tekstovi sa platna (prazno ako ništa). */
export async function decodeCanvas(canvas, { slow = true } = {}) {
  const d = await nativeDetector();
  if (d) {
    try {
      const codes = await d.detect(canvas);
      if (codes.length) return codes.map((c) => c.rawValue);
    } catch {}
  }
  if (!slow && d) return [];
  const read = await loadJsQR();
  const img = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  const r = read(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  return r?.data ? [r.data] : [];
}

/** Fotografija računa → QR tekstovi. Proba celu sliku i sredinu, u više veličina. */
export async function decodeImage(file) {
  const bmp = await createImageBitmap(file);
  const { width: w, height: h } = bmp;
  const d = await nativeDetector();
  if (d) {
    try { const codes = await d.detect(bmp); if (codes.length) { bmp.close?.(); return codes.map((c) => c.rawValue); } } catch {}
  }
  const tries = [
    [0, 0, w, h, 1600],
    [w * 0.1, h * 0.1, w * 0.8, h * 0.8, 1600],
    [0, 0, w, h, 2400],
    [w * 0.2, h * 0.2, w * 0.6, h * 0.6, 1400],
    [0, 0, w, h, 1000],
  ];
  try {
    for (const [x, y, cw, ch, max] of tries) {
      const found = await decodeCanvas(toCanvas(bmp, x, y, cw, ch, max));
      if (found.length) return found;
    }
    return [];
  } finally { bmp.close?.(); }
}

export const hasNativeQR = async () => Boolean(await nativeDetector());

/** Fotografija → JPEG data URL, najviše max piksela po dužoj strani (za čitanje teksta). */
export async function photoToDataUrl(file, max = 2048, quality = 0.88) {
  const bmp = await createImageBitmap(file);
  try {
    const c = toCanvas(bmp, 0, 0, bmp.width, bmp.height, max);
    return c.toDataURL('image/jpeg', quality);
  } finally { bmp.close?.(); }
}
