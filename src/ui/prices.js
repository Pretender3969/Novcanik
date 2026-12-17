// Strana Cene: pretraga proizvoda u izabranim prodavnicama (paket iz Dobre Cene).
import { searchPrices, unitPrice, packLabel } from '../prices.js';
import { h } from './dom.js';

const money = new Intl.NumberFormat('sr-Latn-RS', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtPara = (p) => money.format(p / 100);
const day = (iso) => (iso ? `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.` : '?');
const time = (ms) => { const d = new Date(ms); return `${d.getDate()}.${d.getMonth() + 1}. u ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

const ui = { q: '' };
let root = null;
let input = null;
let results = null;
let head = null;

function product(p) {
  const pack = packLabel(p);
  const up = unitPrice({ ...p, price: p.best.price });
  return h('details', { class: 'price-item' },
    h('summary', {},
      h('span', { class: 'pname' }, p.name, pack && h('small', {}, ` · ${pack}`)),
      h('span', { class: 'pbest' },
        h('strong', {}, `${fmtPara(p.best.price)}`), ` ${p.best.store}`,
        p.best.regular && h('small', { class: 'sale' }, ` sniženo, redovno ${fmtPara(p.best.regular)}`),
        p.best.older && h('small', { class: 'warn-text' }, ' starija cena'),
        up && h('small', {}, ` · ${fmtPara(up.price)}/${up.per}`),
        p.offers.length > 1 && h('small', {}, ` · u ${p.offers.length} prodavnice`))),
    h('ul', { class: 'offers' }, p.offers.map((o) => h('li', {},
      h('span', {}, o.store, o.older && h('small', { class: 'warn-text' }, ' starija')),
      h('span', {}, o.regular && h('small', { class: 'sale' }, `${fmtPara(o.regular)} → `), fmtPara(o.price))))),
    p.ean && h('p', { class: 'hint' }, `Barkod ${p.ean}`));
}

function drawResults(ctx) {
  const stores = ctx.prices.stores();
  if (!ui.q.trim()) { results.replaceChildren(h('p', { class: 'hint' }, 'Upiši naziv (npr. „mleko imlek“) ili barkod.')); return; }
  if (!stores.length) { results.replaceChildren(h('p', { class: 'hint' }, ctx.prices.status.state === 'loading' ? 'Preuzimam cene…' : 'Cene još nisu preuzete.')); return; }
  const found = searchPrices(ui.q, stores);
  results.replaceChildren(
    ...(found.length ? found.map(product) : [h('p', { class: 'hint' }, 'Nema takvog proizvoda u izabranim prodavnicama.')]),
    found.length === 40 ? h('p', { class: 'hint' }, 'Prikazano prvih 40. Dodaj još jednu reč da suziš pretragu.') : null,
  );
}

export function renderPrices(ctx) {
  const ps = ctx.prices;
  if (!ps) return h('section', { class: 'panel' }, h('p', { class: 'hint' }, 'Cene rade u aplikaciji instaliranoj sa GitHub-a.'));
  if (!ps.selected().length) {
    return h('section', { class: 'panel' },
      h('h2', {}, 'Cene u prodavnicama'),
      h('p', { class: 'hint' }, 'Izaberi prodavnice u koje ideš. Cene stižu iz Dobre Cene dva puta dnevno i rade i bez interneta.'),
      h('div', { class: 'entry-actions' }, h('button', { type: 'button', class: 'primary', onclick: () => ctx.setTab('podesavanja') }, 'Izaberi prodavnice')));
  }
  const focused = input && document.activeElement === input;
  if (!root) {
    input = h('input', { id: 'price-q', type: 'search', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', placeholder: 'Traži proizvod ili barkod', 'aria-label': 'Traži proizvod', oninput: (e) => { ui.q = e.target.value; drawResults(ctx); } });
    head = h('p', { class: 'hint' });
    results = h('div', { class: 'price-results', 'aria-live': 'polite' });
    root = h('div', { class: 'stack' }, h('section', { class: 'panel' }, h('h2', {}, 'Cene u prodavnicama'), input, head), results);
  }
  input.value = ui.q;
  const st = ps.status;
  const stores = ps.stores();
  const dates = [...new Set(stores.map((s) => day(s.listDate)))].join(', ');
  head.replaceChildren(
    st.state === 'loading' ? `Preuzimam cene ${st.progress}…` : `${stores.map((s) => s.name).join(', ') || 'Nema preuzetih cena'}`,
    stores.length ? ` · cenovnici od ${dates}` : '',
    st.checkedAt ? ` · provereno ${time(st.checkedAt)}` : '',
    st.message ? h('span', { class: 'warn-text' }, ` · ${st.message}`) : '',
    ' ',
    h('button', { type: 'button', class: 'link', disabled: st.state === 'loading', onclick: () => ps.refresh(true) }, 'Osveži'));
  drawResults(ctx);
  if (focused) queueMicrotask(() => input.focus());
  return root;
}

export function storePicker(ctx) {
  const ps = ctx.prices;
  const index = ps.index();
  if (!index) {
    ps.loadIndex().catch(() => {});
    return h('section', { class: 'panel' }, h('h2', {}, 'Prodavnice za cene'), h('p', { class: 'hint' }, 'Učitavam spisak prodavnica…'));
  }
  const sel = new Set(ps.selected());
  const groups = new Map();
  for (const f of index.formats) groups.set(f.retailer, [...(groups.get(f.retailer) ?? []), f]);
  const toggle = (id, on) => { if (on) sel.add(id); else sel.delete(id); ps.setSelected([...sel]); };
  return h('section', { class: 'panel' },
    h('h2', {}, 'Prodavnice za cene'),
    h('p', { class: 'hint' }, `Označi gde kupuješ. Telefon preuzima samo njih (oko 0,5 MB po prodavnici). Izabrano: ${sel.size}.`),
    h('div', { class: 'store-list' }, [...groups].sort(([a], [b]) => a.localeCompare(b, 'sr')).map(([retailer, formats]) =>
      h('fieldset', { class: 'store-group' },
        h('legend', {}, retailer),
        formats.map((f) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', id: `st-${f.id}`, checked: sel.has(f.id), onchange: (e) => toggle(f.id, e.target.checked) }),
          h('span', {}, f.name, h('small', {}, ` ${f.count.toLocaleString('sr-RS')} artikala · ${day(f.listDate)}`))))))));
}
