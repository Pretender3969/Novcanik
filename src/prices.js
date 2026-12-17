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

// ── Tvoji artikli povezani sa proizvodima iz prodavnica ──
// Artikal čuva `products: [{ key, name }]`; jedan artikal (npr. „mleko“) može biti više proizvoda.

const MAX_LINKS = 8;

export function linkProduct(item, product) {
  const list = (item.products ?? []).filter((p) => p.key !== product.key);
  return [{ key: product.key, name: product.name }, ...list].slice(0, MAX_LINKS);
}

export const unlinkProduct = (item, key) => (item.products ?? []).filter((p) => p.key !== key);

/** Artikli povezani sa proizvodom (za prikaz na strani Cene). */
export const itemsLinkedTo = (key, items) => items.filter((i) => (i.products ?? []).some((p) => p.key === key));

/** Proizvod po barkodu u izabranim prodavnicama. */
export function productByEan(ean, stores) {
  const want = String(ean ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (want.length < 7) return null;
  for (const store of stores) {
    const hit = store.items.find((i) => (i.ean ?? '').replace(/^0+/, '') === want);
    if (hit) return { key: hit.key, name: hit.name };
  }
  return null;
}

/** Cena u jedinici artikla (kg, l ili komad); null kad se ne može uporediti. */
export function perItemUnit(offer, unit) {
  const { packQty, packUnit } = offer.item ?? offer;
  if (unit === 'kg') return packUnit === 'g' && packQty ? (offer.price * 1000) / packQty : null;
  if (unit === 'l') return packUnit === 'ml' && packQty ? (offer.price * 1000) / packQty : null;
  // Na komad: pakovanje od više komada (jaja 10/1) deli se na komade; inače je komad jedno pakovanje.
  return packUnit === 'kom' && packQty > 1 ? offer.price / packQty : offer.price;
}

/**
 * Najbolja današnja ponuda za artikal: najniža cena u jedinici artikla, preko svih povezanih proizvoda.
 * Potvrđene cene imaju prednost nad starijim.
 */
export function bestForItem(item, stores) {
  let best = null;
  for (const link of item.products ?? []) {
    for (const offer of offersFor(link.key, stores)) {
      const unitPrice = perItemUnit(offer, item.unit);
      if (unitPrice === null) continue;
      const better = !best || (best.older && !offer.older) || (best.older === offer.older && unitPrice < best.unitPrice);
      if (better) best = { ...offer, unitPrice, product: link };
    }
  }
  return best;
}

/** Plaćeno naspram najjeftinijeg danas, po jedinici artikla (u parama). */
export function compareToBest(purchase, item, stores) {
  const best = bestForItem(item, stores);
  if (!best) return null;
  const qty = Number(purchase.qty);
  const paid = qty > 0 ? (Number(purchase.total) * 100) / qty : null;
  return { best, paidUnit: paid, diff: paid === null ? null : Math.round((paid - best.unitPrice) * qty) };
}

// ── Cena iz cenovnika pri unosu bez računa ──

/** Količina u jedinici artikla (g → kg, ml → l). */
const baseQty = (qty, unit, itemUnit) => ((unit === 'g' && itemUnit === 'kg') || (unit === 'ml' && itemUnit === 'l') ? qty / 1000 : qty);

/**
 * Koliko bi kupovina koštala u svakoj izabranoj prodavnici, po povezanim proizvodima artikla.
 * Po prodavnici se uzima najjeftiniji povezani proizvod (u jedinici artikla). Iznos je u dinarima, na 2 decimale.
 */
export function listPrices(item, qty, unit, stores) {
  const q = baseQty(Number(qty) || 0, unit, item?.unit);
  if (!item?.products?.length || !(q > 0)) return [];
  const byStore = new Map();
  for (const link of item.products) {
    for (const offer of offersFor(link.key, stores)) {
      const per = perItemUnit(offer, item.unit);
      if (per === null) continue;
      const prev = byStore.get(offer.storeId);
      if (!prev || per < prev.per) byStore.set(offer.storeId, { storeId: offer.storeId, store: offer.store, per, older: offer.older, onSale: Boolean(offer.regular), product: link });
    }
  }
  return [...byStore.values()]
    .map((o) => ({ ...o, total: Math.round(o.per * q) / 100 }))
    .sort((a, b) => a.total - b.total);
}

/** Prodavnica za predlog: poslednja korišćena ako ima artikal, inače najjeftinija. */
export const pickListPrice = (options, lastStoreId) => options.find((o) => o.storeId === lastStoreId) ?? options[0] ?? null;

// ── Korpa: spisak za kupovinu po prodavnicama ──

/**
 * Za stavke spiska ({itemId, name, buy, unit}) računa koliko bi sve koštalo u svakoj prodavnici.
 * Prodavnice su poređane po tome koliko stavki imaju, pa po ceni; `split` je zbir kad se svaka stavka kupi gde je najjeftinija.
 */
export function basket(lines, items, stores) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const unlinked = [];
  const priced = [];
  for (const l of lines) {
    const item = byId.get(l.itemId);
    if (!item?.products?.length) { unlinked.push(l.name); continue; }
    priced.push({ line: l, options: listPrices(item, l.buy, l.unit, stores) });
  }
  const perStore = stores.map((s) => {
    let total = 0;
    const missing = [];
    for (const { line, options } of priced) {
      const o = options.find((x) => x.storeId === s.id);
      if (o) total += o.total; else missing.push(line.name);
    }
    return { storeId: s.id, store: s.name, total: Math.round(total * 100) / 100, count: priced.length - missing.length, missing };
  }).sort((a, b) => b.count - a.count || a.total - b.total);

  let splitTotal = 0;
  const splitStores = new Set();
  const nowhere = [];
  for (const { line, options } of priced) {
    if (!options.length) { nowhere.push(line.name); continue; }
    splitTotal += options[0].total;
    splitStores.add(options[0].store);
  }
  return {
    stores: perStore,
    best: perStore.find((s) => s.count > 0) ?? null,
    split: { total: Math.round(splitTotal * 100) / 100, stores: [...splitStores], count: priced.length - nowhere.length },
    unlinked,
    nowhere,
    linked: priced.length,
  };
}
