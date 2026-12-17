// Cene iz Dobre Cene (dnevni paket): pretraga i najjeftinije u izabranim prodavnicama.
// Stavka paketa: [ključ, naziv, barkod, pakovanje, jedinica (g|ml|kom), cena danas u parama, redovna ako je sniženo, 1 = starije]
import { normalize } from './normalize.js';

export const PRICE_BASE = 'https://pretender3969.github.io/novcanik-cene/';

const words = (text) => normalize(text).replace(/[^a-z0-9]+/g, ' ').trim();

/** Prodavnica spremna za pretragu: stavke sa normalizovanim nazivom. */
export function prepareStore(format, file) {
  return {
    id: format.id, name: format.name, retailer: format.retailer, listDate: file.listDate ?? format.listDate,
    items: file.items.map((i) => ({ key: i[0], name: i[1], ean: i[2], packQty: i[3], packUnit: i[4], price: i[5], regular: i[6] || null, older: i[7] === 1, text: ` ${words(i[1])} ` })),
  };
}

/** Cena po kg, l ili komadu, u parama. */
export function unitPrice(item) {
  if (!item.packQty || !item.packUnit) return null;
  if (item.packUnit === 'kom') return item.packQty > 1 ? { price: Math.round(item.price / item.packQty), per: 'kom' } : null;
  return { price: Math.round((item.price * 1000) / item.packQty), per: item.packUnit === 'g' ? 'kg' : 'l' };
}

export const packLabel = (item) => (item.packQty && item.packUnit
  ? item.packUnit === 'g' && item.packQty >= 1000 ? `${item.packQty / 1000} kg`
    : item.packUnit === 'ml' && item.packQty >= 1000 ? `${item.packQty / 1000} l`
      : `${item.packQty} ${item.packUnit}`
  : '');

/**
 * Pretraga po rečima (svaka reč mora da postoji kao početak reči u nazivu) ili po barkodu.
 * Rezultat: proizvodi sa ponudama po prodavnicama, od najjeftinije; proizvodi u više prodavnica i jeftiniji idu prvi.
 */
export function searchPrices(query, stores, { limit = 40 } = {}) {
  const q = words(query);
  if (!q) return [];
  const barcode = /^\d{8,16}$/.test(q) ? q.replace(/^0+/, '') : null;
  const terms = q.split(' ');
  const found = new Map();
  for (const store of stores) {
    for (const item of store.items) {
      const hit = barcode ? (item.ean ?? '').replace(/^0+/, '') === barcode : terms.every((t) => item.text.includes(` ${t}`));
      if (!hit) continue;
      let p = found.get(item.key);
      if (!p) {
        p = { key: item.key, name: item.name, ean: item.ean, packQty: item.packQty, packUnit: item.packUnit, offers: [], score: 0 };
        found.set(item.key, p);
        // Naziv koji počinje traženom reči je bolji pogodak.
        p.score = item.text.startsWith(` ${terms[0]}`) ? 1 : 0;
      }
      p.offers.push({ storeId: store.id, store: store.name, price: item.price, regular: item.regular, older: item.older });
    }
  }
  const out = [...found.values()];
  for (const p of out) {
    p.offers.sort((a, b) => Number(a.older) - Number(b.older) || a.price - b.price);
    p.best = p.offers.find((o) => !o.older) ?? p.offers[0];
  }
  out.sort((a, b) => b.score - a.score || b.offers.length - a.offers.length || a.best.price - b.best.price);
  return out.slice(0, limit);
}

/** Cena proizvoda u svakoj prodavnici (za povezane artikle i korpu). */
export function offersFor(key, stores) {
  const offers = [];
  for (const store of stores) {
    const item = store.byKey?.get(key) ?? store.items.find((i) => i.key === key);
    if (item) offers.push({ storeId: store.id, store: store.name, price: item.price, regular: item.regular, older: item.older, item });
  }
  return offers.sort((a, b) => Number(a.older) - Number(b.older) || a.price - b.price);
}

/** Koje fajlove treba preuzeti: novi ili promenjeni (po vremenu čitanja i broju stavki). */
export function filesToFetch(index, selected, have) {
  return (index?.formats ?? [])
    .filter((f) => selected.includes(f.id))
    .filter((f) => have[f.id] !== `${f.lastRead}|${f.count}`);
}

export const para = (n) => n / 100;
