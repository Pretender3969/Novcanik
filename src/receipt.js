// Fiskalni račun (QR kod) → stavke za brzi unos.
import { normalize } from './normalize.js';
import { matchItem, suggestUnit } from './parser.js';

/** Link sa QR koda fiskalnog računa (suf.purs.gov.rs/v/?vl=…), ili null. */
export function receiptLink(text) {
  const m = String(text ?? '').match(/https:\/\/suf\.purs\.gov\.rs\/v\/?\?\S*vl=\S+/i);
  return m ? m[0] : null;
}

/** Naziv sa računa bez poreske oznake i oznake jedinice: "BANANA KG (Е)" → "banana". */
export function cleanName(name) {
  return String(name ?? '')
    .replace(/\s*\(\s*\p{L}{1,2}(\s*,\s*\p{L}{1,2})*\s*\)\s*$/u, '')
    .replace(/\s*\/\s*(kom|kg|lit|l|kut|pak)\.?\s*$/i, '')
    .replace(/[\/*_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Ključ za poređenje: bez brojeva i jedinica ("mleko 2,8% 1l imlek" → "mleko imlek"). */
export function matchName(name) {
  return normalize(name).split(' ')
    .filter((t) => t && !/\d/.test(t) && !['kg', 'g', 'gr', 'l', 'ml', 'kom', 'kut', 'pak', '%'].includes(t))
    .join(' ');
}

/** Lokalni datum (YYYY-MM-DD) iz vremena na računu. */
export function receiptDate(time, fallback) {
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return fallback;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Stavke računa → kartice brzog unosa (iste kao iz parseEntry, plus receiptName). */
export function receiptLines(receipt, catalog) {
  return (receipt?.items ?? [])
    .filter((i) => cleanName(i.name) && Number(i.total) !== 0 && (i.qty == null || Number(i.qty) !== 0))
    .map((i) => {
      const name = cleanName(i.name);
      const item = matchItem(matchName(name), catalog);
      const rawQty = Number(i.qty) || 1;
      const qty = Math.round(Math.abs(rawQty) * 1000) / 1000;
      const total = Number(i.total) ? round2(Math.abs(Number(i.total))) : null;
      const price = Number(i.unitPrice) || null;
      // Sa slike: cena × količina mora da da ukupno, inače neka korisnik proveri.
      const suspect = total === null || i.qty == null || (price !== null && Math.abs(price * qty - total) > Math.max(1, total * 0.02));
      const weighed = !Number.isInteger(qty) || /(^|\s)kg(\s|$)|\/\s*kg/i.test(i.name);
      const unit = item?.unit ?? (weighed ? 'kg' : suggestUnit(name) === 'kg' && !Number.isInteger(qty) ? 'kg' : 'kom');
      const unitClash = weighed && item?.unit === 'kom'; // na računu u kg, a artikal se vodi na komad
      return {
        raw: i.name,
        gtin: i.gtin ? String(i.gtin) : null,
        name,
        receiptName: name,
        itemId: item?.id ?? null,
        qty,
        unit,
        total,
        suspect: suspect || unitClash,
        confident: item !== null && !suspect && !unitClash,
      };
    });
}
