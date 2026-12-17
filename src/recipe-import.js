// Uvoz recepta sa sajta: „200 g brašna“, „1 žlica šećera“ → sastojak sa količinom, jedinicom i tvojim artiklom.
import { normalize } from './normalize.js';

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };
const WORD_NUM = { pola: 0.5, jedan: 1, jedna: 1, jedno: 1, dva: 2, dve: 2, dvije: 2, tri: 3, cetiri: 4, pet: 5, sest: 6 };

// Jedinica → [naša jedinica, množilac, približno?]
const UNITS = [
  [/^(g|gr|grama?|gram)$/, 'g', 1],
  [/^(dag|dkg|deka)$/, 'g', 10],
  [/^(kg|kila|kile|kilograma?)$/, 'kg', 1],
  [/^(ml|mililitara?)$/, 'ml', 1],
  [/^(cl)$/, 'ml', 10],
  [/^(dl|dcl|decilitara?)$/, 'ml', 100],
  [/^(l|lit(a)?ra?|litre|litara)$/, 'l', 1],
  [/^(zlicic|kasicic)/, 'g', 5, true],
  [/^(zlic|kasik|kasic)/, 'g', 15, true],
  [/^(salic|solj|cas[ae]?$|case|casu)/, 'ml', 250, true],
  [/^(kom|komad|komada|kos|glavic|cesanj|cesnj|rezanj|reznj|list|listic|vezic|snop|struk|stabljik|kockic|kriska|kriski|krisk|plod)/, 'kom', 1],
  [/^(paket|paketic|kesic|vrecic|konzerv|limenk|pakovanj|bocic|teglic|tegl)/, 'kom', 1],
];
const NO_QTY = /^(prstohvat|malo|po ukusu|po potrebi|po zelji|za posip|za prz|za podmaz)/;

// Hrvatski (ijekavica) → naši nazivi, da se prepoznaju artikli. Ključevi su početci reči bez kvačica.
const WORDS = [
  ['crveni luk', 'crni luk'], ['crvenog luka', 'crnog luka'], ['kiselo vrhnje', 'kisela pavlaka'], ['kiselog vrhnja', 'kisele pavlake'],
  ['vrhnje za kuhanje', 'pavlaka za kuvanje'], ['vrhnja za kuhanje', 'pavlake za kuvanje'], ['mljeveno meso', 'mleveno meso'], ['mljevenog mesa', 'mlevenog mesa'],
  ['cesnjak', 'beli luk'], ['cesnjaka', 'belog luka'], ['cesnja', 'beli luk'], ['cesanj', 'beli luk'],
];
const STEMS = [
  ['mlijek', 'mlek'], ['vrhnj', 'pavlak'], ['bijel', 'bel'], ['tijest', 'test'], ['tjestenin', 'testenin'], ['svjez', 'svez'],
  ['rajcic', 'paradajz'], ['rajcica', 'paradajz'], ['mrkv', 'sargarep'], ['krumpir', 'krompir'], ['kruh', 'hleb'], ['maslac', 'puter'],
  ['ocat', 'sirce'], ['octa', 'sirceta'], ['ljesnjak', 'lesnik'], ['naranc', 'pomorandz'], ['gljiv', 'pecurk'], ['spinat', 'spanac'],
  ['juh', 'sup'], ['kuhan', 'kuvan'], ['mljeven', 'leven'], ['mozzarell', 'mocarel'], ['papar', 'biber'], ['papra', 'bibera'],
  ['grah', 'pasulj'], ['riz', 'pirinac'], ['riza', 'pirinca'], ['sol', 'so'], ['soli', 'soli'], ['tikvic', 'tikvic'], ['cokolad', 'cokolad'],
];

export function translate(text) {
  let n = ` ${normalize(text).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  for (const [a, b] of WORDS) n = n.replaceAll(` ${a} `, ` ${b} `);
  n = n.trim().split(' ').map((w) => {
    for (const [a, b] of STEMS) {
      if (a.length <= 4 ? w === a || (w.startsWith(a) && w.length <= a.length + 1) : w.startsWith(a)) return b + w.slice(a.length);
    }
    return w;
  }).join(' ');
  return n;
}

function readQty(tokens) {
  let t = tokens[0] ?? '';
  // „1 1/2“, „1½“
  const mixed = t.match(/^(\d+)([½⅓⅔¼¾⅛])$/);
  if (mixed) return { qty: Number(mixed[1]) + FRACTIONS[mixed[2]], used: 1 };
  if (FRACTIONS[t]) return { qty: FRACTIONS[t], used: 1 };
  const frac = (s) => { const m = s?.match(/^(\d+)\/(\d+)$/); return m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : null; };
  if (frac(t) !== null) return { qty: frac(t), used: 1 };
  const range = t.match(/^(\d+(?:[.,]\d+)?)[-–](\d+(?:[.,]\d+)?)$/);
  if (range) return { qty: Number(range[2].replace(',', '.')), used: 1, approx: true };
  const num = t.match(/^(\d+(?:[.,]\d+)?)$/);
  if (num) {
    const q = Number(num[1].replace(',', '.'));
    const f = frac(tokens[1]);
    if (f !== null) return { qty: q + f, used: 2 };
    if (tokens[1] === '-' && /^\d/.test(tokens[2] ?? '')) return { qty: Number(tokens[2].replace(',', '.')), used: 3, approx: true };
    return { qty: q, used: 1 };
  }
  // „200g“, „1kg“
  const glued = t.match(/^(\d+(?:[.,]\d+)?)([a-z]+)$/);
  if (glued) return { qty: Number(glued[1].replace(',', '.')), used: 1, unitToken: glued[2] };
  const word = WORD_NUM[normalize(t)];
  if (word) return { qty: word, used: 1 };
  return { qty: null, used: 0 };
}

/** „200 g brašna (glatkog)“ → { qty: 200, unit: 'g', name: 'brašna', approx: false }. */
export function parseIngredient(text) {
  const raw = String(text ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = raw.split(' ');
  const q = readQty(tokens);
  let rest = tokens.slice(q.used);
  let unit = null, factor = 1, approx = Boolean(q.approx);
  const unitTok = q.unitToken ?? normalize(rest[0] ?? '').replace(/[.,]$/, '');
  const u = UNITS.find(([re]) => re.test(unitTok));
  if (u && (q.unitToken || rest.length > 1)) {
    [, unit, factor] = u;
    approx ||= Boolean(u[3]);
    if (!q.unitToken) rest = rest.slice(1);
  }
  const name = rest.join(' ').replace(/^(od|of)\s+/i, '').replace(/[,;:.]+$/, '').trim() || raw;
  if (NO_QTY.test(normalize(raw)) || q.qty === null) return { text: raw, qty: null, unit: unit ?? null, name, approx: false };
  return { text: raw, qty: Math.round(q.qty * factor * 1000) / 1000, unit: unit ?? 'kom', name, approx };
}

const words = (s) => s.split(' ').filter((w) => w && !/\d/.test(w));
// Ista reč u drugom padežu: brašno/brašna, crni/crnog, luk/luka; ali ne riba/ribiz ni so/soja.
const ENDINGS = new Set(['', 'a', 'e', 'i', 'u', 'o', 'og', 'om', 'em', 'eg', 'ih', 'im', 'oj', 'ama', 'ima']);
const stem = (w) => (w.length > 3 ? w.replace(/[aeiou]$/, '') : w);
const sameWord = (a, b) => {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  const [x, y] = [stem(a), stem(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return long.startsWith(short) && ENDINGS.has(long.slice(short.length));
};

/** Tvoj artikal za sastojak: sve reči naziva artikla moraju se naći u sastojku; duži naziv pobeđuje. */
export function matchIngredient(name, items) {
  const ing = words(translate(name));
  if (!ing.length) return null;
  let best = null, bestLen = 0;
  for (const item of items) {
    for (const key of [item.name, ...(item.synonyms ?? [])]) {
      const k = words(translate(key)).filter((w) => !['kom', 'kg', 'g', 'l', 'ml', 'x'].includes(w));
      if (!k.length || !k.every((w) => ing.some((x) => sameWord(w, x)))) continue;
      const len = k.join(' ').length;
      if (len > bestLen) { best = item; bestLen = len; }
    }
  }
  return best;
}

const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());

/** Sastojak za uređivač recepta: artikal, količina u jedinici koja mu odgovara. */
export function importIngredient(text, items) {
  const p = parseIngredient(text);
  const item = matchIngredient(p.name, items);
  let { qty, unit } = p;
  if (item && qty !== null) {
    // Kašika, šolja: približno, pa se prilagodi artiklu (tečno u ml, ostalo u g).
    if (p.approx && item.unit === 'l' && unit === 'g') unit = 'ml';
    if (p.approx && item.unit === 'kg' && unit === 'ml') unit = 'g';
    if (unit === 'kg' && item.unit === 'kg') { qty *= 1000; unit = 'g'; }
    if (unit === 'l' && item.unit === 'l') { qty *= 1000; unit = 'ml'; }
  }
  return { name: item?.name ?? cap(p.name), itemId: item?.id ?? '', qty, unit: unit ?? item?.unit ?? 'kom', source: p.text, approx: p.approx };
}

/** Ceo recept sa sajta → nacrt za uređivač. */
export function importRecipe(r, items) {
  return {
    id: null,
    name: r.name,
    meal: 'rucak',
    servings: r.servings || 4,
    prep: (r.steps ?? []).map((s, i) => `${i + 1}. ${s}`).join('\n'),
    source: r.source,
    ingredients: (r.ingredients ?? []).map((t) => importIngredient(t, items)),
  };
}
