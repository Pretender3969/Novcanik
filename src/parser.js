// Parser brzog unosa: "jaja 30 komada 600 dinara, hleb 80" → stavke.
import { normalize, nameKey } from './normalize.js';

const UNIT_WORDS = {
  kom: 'kom', komad: 'kom', komada: 'kom', komadi: 'kom', kmd: 'kom',
  kg: 'kg', kila: 'kg', kile: 'kg', kilo: 'kg', kilograma: 'kg',
  g: 'g', gr: 'g', grama: 'g',
  l: 'l', litar: 'l', litra: 'l', litre: 'l', litara: 'l',
  ml: 'ml',
};
const CURRENCY = new Set(['din', 'dinara', 'dinar', 'rsd']);
const SPLIT = /,(?!\d)|;|\n|\s+pa\s+/;
const NUM = /^(\d+(?:[.,]\d+)?)([a-z]+)?$/;

const toNum = (s) => Number(s.replace(',', '.'));

// Voće i povrće se meri (kg); sve ostalo bez jedinice je komad.
const PRODUCE = ['krompir', 'paradajz', 'paprik', 'krastav', 'luk', 'kupus', 'sargarep', 'tikvic', 'patlidzan',
  'karfiol', 'brokol', 'spanac', 'blitv', 'cvekl', 'celer', 'jabuk', 'krusk', 'banan', 'pomorandz', 'mandarin',
  'limun', 'praziluk', 'rotkv', 'pecurk', 'sampinjon', 'djumbir', 'grozdj', 'breskv', 'kajsij', 'sljiv', 'tresnj', 'visnj', 'jagod', 'lubenic', 'dinj', 'kivi'];

// Računi i pretplate: ono što se plaća, a nije kupovina robe.
const BILL_STEMS = ['netflix', 'spotify', 'hbo', 'youtube', 'disney', 'icloud', 'chatgpt', 'pretplat', 'internet',
  'telefon', 'struj', 'infostan', 'grejanj', 'kirij', 'stanarin', 'osiguranj', 'teretan', 'kredit', 'racun',
  'hosting', 'domen', 'kablovsk', 'tv paket', 'skarnet'];
const BILL_WORDS = new Set(['sbb', 'eon', 'mts', 'yettel', 'a1', 'rata', 'max', 'apple', 'claude', 'google']);

export function looksLikeBill(name) {
  const n = normalize(name);
  const words = n.split(' ');
  return BILL_STEMS.some((s) => (s.includes(' ') ? n.includes(s) : words.some((w) => w.startsWith(s))))
    || (words.some((w) => BILL_WORDS.has(w)) && !matchesFoodish(words));
}
const matchesFoodish = (words) => words.some((w) => ['mleko', 'jaja', 'hleb', 'sir'].includes(w));

export function matchBill(name, bills) {
  const key = nameKey(name);
  if (!key) return null;
  let best = null;
  let bestLen = 0;
  for (const b of bills ?? []) {
    const bk = nameKey(b.name);
    if (bk === key) return b;
    const inside = ` ${bk} `.includes(` ${key} `) || ` ${key} `.includes(` ${bk} `);
    if (inside && bk.length > bestLen) { best = b; bestLen = bk.length; }
  }
  return best;
}

export function suggestUnit(name, categoryId) {
  if (categoryId === 'pijaca-voce') return 'kg';
  const words = normalize(name).split(' ');
  return words.some((w) => PRODUCE.some((p) => w.startsWith(p))) ? 'kg' : 'kom';
}

/** Ključ naziva artikla bez brojeva i jedinica ("Sir 1 kg" → "sir"). */
function itemKeys(item) {
  return [item.name, ...(item.synonyms ?? [])]
    .map((n) => normalize(n).split(' ')
      .filter((t) => t && !/\d/.test(t) && !UNIT_WORDS[t])
      .join(' '))
    .filter(Boolean)
    .map(nameKey);
}

export function matchItem(name, catalog) {
  const key = nameKey(name);
  if (!key) return null;
  let best = null;
  let bestLen = 0;
  for (const item of catalog) {
    for (const k of itemKeys(item)) {
      if (k === key) return item;
      if (` ${key} `.includes(` ${k} `) && k.length > bestLen) { best = item; bestLen = k.length; }
    }
  }
  return best;
}

function parseLine(raw, catalog) {
  const tokens = normalize(raw).split(' ').filter(Boolean);
  const nameParts = [];
  const bare = [];
  let qty = null, unit = null, total = null;

  for (let i = 0; i < tokens.length; i++) {
    const m = tokens[i].match(NUM);
    if (!m) { if (!CURRENCY.has(tokens[i])) nameParts.push(tokens[i]); continue; }
    const value = toNum(m[1]);
    const suffix = m[2] ?? tokens[i + 1];
    const consumed = !m[2];
    if (suffix && CURRENCY.has(suffix)) { total = value; if (consumed) i++; }
    else if (suffix && UNIT_WORDS[suffix]) { qty = value; unit = UNIT_WORDS[suffix]; if (consumed) i++; }
    else bare.push(value);
  }

  if (bare.length >= 2 && qty === null && total === null) { qty = bare[0]; total = bare[1]; }
  else for (const v of bare) { if (total === null) total = v; else if (qty === null) qty = v; }

  const name = nameParts.join(' ');
  const item = matchItem(name, catalog);
  const baseUnit = item?.unit ?? suggestUnit(name);
  return {
    raw: raw.trim(),
    name,
    itemId: item?.id ?? null,
    qty: qty ?? 1,
    unit: unit ?? baseUnit,
    total,
    confident: item !== null && total !== null,
  };
}

export function parseEntry(text, catalog) {
  const lines = String(text ?? '').split(SPLIT)
    .filter((s) => s && s.trim())
    .map((s) => parseLine(s, catalog));
  return { lines, confident: lines.length > 0 && lines.every((l) => l.confident) };
}

export function toBaseQty(qty, unit, baseUnit) {
  if ((unit === 'g' && baseUnit === 'kg') || (unit === 'ml' && baseUnit === 'l')) return qty / 1000;
  return qty;
}

// Predlog kategorije za novi artikal: prvo po sličnom artiklu iz kataloga, pa po poznatim rečima.
const CATEGORY_HINTS = [
  ['cigarete', ['cigaret', 'pall mall', 'marlboro', 'lucky strike', 'winston', 'camel', 'chesterfield', 'rothmans', 'davidoff', 'ronhill', 'dunhill', 'kent', 'vogue', 'duvan', 'heets', 'terea', 'iqos', 'west', 'ld', 'monte carlo', 'classic']],
  ['sokovi', ['coca', 'cola', 'koka', 'fanta', 'sprite', 'pepsi', 'schweppes', 'sok', 'nektar', 'juice', 'ice tea', 'fuze', 'cockta', 'guarana', 'red bull', 'energetsk', 'next', 'cedevit']],
  ['pekara', ['kifl', 'pecivo', 'burek', 'pogac', 'lepinj', 'kroasan', 'djevrek', 'zemick']],
  ['sirni', ['sir', 'kackavalj', 'mocarel', 'gauda', 'edamer', 'feta', 'kajmak', 'pavlak', 'jogurt', 'kefir']],
  ['konditori-slatko', ['cokolad', 'keks', 'bombon', 'napolitank', 'milka', 'plazma', 'kinder', 'nutella', 'eurokrem']],
  ['konditori-slano', ['cips', 'smoki', 'grisin', 'kikiriki', 'stapic', 'krekeri', 'flips']],
  ['hemija', ['deterdzent', 'sampon', 'sapun', 'toalet', 'pasta za zube', 'omeksiv', 'persil', 'ariel', 'domestos', 'vileda', 'sundjer', 'salvet', 'ubrus', 'kesa', 'folija', 'baterij']],
];

export function suggestCategory(name, items, categories) {
  const has = new Set((categories ?? []).map((c) => c.id));
  const n = normalize(name).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return '';
  const words = n.split(' ').filter((w) => w.length >= 4 && !/\d/.test(w));
  for (const it of items ?? []) {
    const iw = normalize(it.name).split(' ');
    if (it.categoryId && has.has(it.categoryId) && words.some((w) => iw.some((x) => x.length >= 4 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5)))))) return it.categoryId;
  }
  if (has.has('pijaca-voce') && suggestUnit(n) === 'kg') return 'pijaca-voce';
  const padded = ` ${n} `;
  for (const [cat, hints] of CATEGORY_HINTS) {
    if (!has.has(cat)) continue;
    if (hints.some((w) => (w.length <= 3 ? padded.includes(` ${w} `) : padded.includes(` ${w}`)))) return cat;
  }
  return '';
}
