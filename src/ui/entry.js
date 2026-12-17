// Brzi unos: tekst ili glas → kartice za potvrdu → kupovine.
import { parseEntry, toBaseQty, suggestUnit, matchBill, looksLikeBill, matchItem, suggestCategory } from '../parser.js';
import { productByEan, linkProduct, listPrices, pickListPrice } from '../prices.js';

const LAST_STORE = 'kt-poslednja-prodavnica';
const lastStore = () => { try { return localStorage.getItem(LAST_STORE); } catch { return null; } };
const moneyFmt = new Intl.NumberFormat('sr-Latn-RS', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import { receiptLink, receiptLines, receiptDate, matchName } from '../receipt.js';
import { decodeCanvas, decodeImage, toCanvas, photoToDataUrl } from '../qr.js';
import { monthKey } from '../totals.js';
import { normalize } from '../normalize.js';
import { formatRSD } from '../format.js';
import { h, today, monthLabel } from './dom.js';

const UNITS = ['kom', 'kg', 'g', 'l', 'ml'];

function slugId(name, taken) {
  const base = normalize(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'artikal';
  let id = base, i = 2;
  while (taken.has(id)) id = `${base}-${i++}`;
  taken.add(id);
  return id;
}

export function createEntry(ctx, slot) {
  const { state } = ctx;
  let lines = [];
  let confident = true;
  let usedVoice = false;
  let micOff = false;
  let busy = false;
  let date = today();
  let receipt = null; // { number, shop, total } kad stavke dolaze sa fiskalnog računa

  const text = h('textarea', {
    id: 'quick', rows: 2, autocomplete: 'off', spellcheck: 'false',
    placeholder: 'npr. jaja 30 komada 600 dinara, hleb 80, netflix 1200',
    'aria-label': 'Šta si kupio ili platio',
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); interpret(); } },
    oninput: () => syncClear(),
  });
  const partial = h('p', { class: 'partial', hidden: true });
  const voiceHint = h('p', { class: 'hint', hidden: true },
    'Za unos glasom dodirni mikrofon na tastaturi telefona i izgovori npr. „jaja 30 komada 600 dinara“, pa dodirni Protumači.');
  const mic = h('button', { type: 'button', class: 'mic', hidden: true, 'aria-label': 'Diktiraj kupovinu', onclick: toggleMic }, 'Diktiraj');
  const go = h('button', { type: 'button', class: 'primary', onclick: interpret }, 'Protumači');
  const clear = h('button', { type: 'button', class: 'ghost', disabled: true, 'aria-label': 'Obriši uneti tekst', onclick: clearInput }, 'Obriši');
  const scanBtn = h('button', { type: 'button', class: 'ghost scan', 'aria-label': 'Skeniraj QR kod sa računa', onclick: scan }, 'Skeniraj račun');
  function syncClear() { clear.disabled = !text.value; }
  function clearInput() {
    const d = state.caps.dictation;
    if (d?.active()) d.stop();
    text.value = '';
    partial.hidden = true;
    usedVoice = false;
    syncClear();
    text.focus();
  }
  const cards = h('div', { class: 'cards', 'aria-live': 'polite' });

  slot.replaceChildren(
    h('div', { class: 'entry' },
      h('label', { for: 'quick', class: 'eyebrow' }, 'Brzi unos: kupovina, računi, pretplate'),
      text, partial, voiceHint,
      h('div', { class: 'entry-actions' }, h('div', { class: 'left' }, mic, clear, scanBtn), go)),
    cards,
  );

  let dictationBound = false;
  function bindDictation(d) {
    if (dictationBound || !d) return;
    dictationBound = true;
    d.onPartial(({ text: t }) => { partial.textContent = t; partial.hidden = !t; });
    d.onFinal(({ text: t }) => {
      text.value = text.value ? text.value + t : t.trimStart();
      usedVoice = true;
      syncClear();
    });
    d.onState(({ state: s, reason }) => {
      const on = s !== 'idle';
      mic.classList.toggle('live', on);
      mic.textContent = on ? 'Zaustavi' : 'Diktiraj';
      if (!on) partial.hidden = true;
      if (!on && (reason === 'stopped' || reason === 'viewer_stopped') && text.value.trim()) interpret();
      if (reason === 'unavailable' || reason === 'not_granted') { micOff = true; mic.hidden = true; voiceHint.hidden = false; }
    });
  }

  function toggleMic() {
    const d = state.caps.dictation;
    if (!d) return;
    if (d.active()) { d.stop(); return; }
    d.start().catch((e) => {
      if (e?.code === 'not_granted' || e?.code === 'unavailable') {
        micOff = true; mic.hidden = true; voiceHint.hidden = false;
        ctx.toast('Diktiranje nije dostupno ovde. Koristi mikrofon na tastaturi telefona.');
      } else if (e?.code === 'rate_limited') ctx.toast('Diktiranje je trenutno zauzeto. Probaj za minut.');
    });
  }

  function interpret() {
    const link = receiptLink(text.value);
    if (link) { loadReceipt(link); return; }
    receipt = null;
    const r = parseEntry(text.value, state.rows.items);
    lines = r.lines.map((l) => withKind({ ...l, newCategory: guessCategory(l) }));
    confident = r.confident;
    if (!lines.length) ctx.toast('Upiši bar jednu stavku, npr. „hleb 80“.');
    drawCards();
  }

  // ---- Fiskalni račun: QR kod → posrednik → stavke sa cenama ----
  async function loadReceipt(link) {
    const proxy = ctx.platform?.receiptProxy?.();
    if (!proxy) { ctx.toast('Prvo podesi čitač računa: ⚙ Podešavanja → Čitanje računa.'); return; }
    if (busy) return;
    busy = true;
    go.disabled = true; go.textContent = 'Čitam račun…';
    try {
      const res = await fetch(`${proxy.replace(/\/$/, '')}/?url=${encodeURIComponent(link)}`);
      const r = await res.json().catch(() => null);
      if (!res.ok || !r) throw new Error(r?.error || String(res.status));
      applyReceipt(r);
    } catch (e) {
      console.error(e);
      ctx.toast(e?.message === 'url' ? 'Ovo nije link sa fiskalnog računa.' : 'Račun nije pročitan. Proveri internet i adresu čitača u Podešavanjima.');
    } finally {
      busy = false;
      go.disabled = false; go.textContent = 'Protumači';
      drawCards();
    }
  }

  // Skener: kamera uživo (isečak sredine u punoj rezoluciji), ili fotografija računa.
  const photoInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: readPhoto });
  slot.append(photoInput);
  let closeScanner = null;

  function found(texts) {
    const link = texts.map(receiptLink).find(Boolean);
    if (link) { closeScanner?.(); navigator.vibrate?.(60); loadReceipt(link); return true; }
    if (texts.length) ctx.toast('To nije QR kod fiskalnog računa.');
    return false;
  }

  async function readPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    closeScanner?.();
    go.disabled = true; go.textContent = 'Tražim QR…';
    let texts = [];
    try { texts = await decodeImage(file); } catch (err) { console.error(err); }
    go.disabled = false; go.textContent = 'Protumači';
    if (found(texts)) return;
    readReceiptText(file); // QR nije čitljiv: čita se tekst računa
  }

  const guessCategory = (l) => (l.itemId ? '' : suggestCategory(l.name, state.rows.items, state.rows.categories));

  function applyReceipt(r) {
    if (!r.valid) { ctx.toast('Poreska kaže da ovaj račun nije ispravan.'); return; }
    if (r.refund) { ctx.toast('Ovo je račun za povraćaj novca; ne upisujem ga kao kupovinu.'); return; }
    if (r.type !== 0) { ctx.toast('Ovo nije račun o prometu (kopija, predračun ili obuka); ne upisujem ga.'); return; }
    if (r.number && state.rows.purchases.some((p) => p.receipt === r.number)) { ctx.toast('Ovaj račun je već upisan.'); return; }
    lines = receiptLines(r, state.rows.items).map((l) => ({ ...l, newCategory: guessCategory(l), kind: 'kupovina', billId: '', recurring: true }));
    if (!lines.length) { ctx.toast(r.ocr ? 'Na slici nisu pronađene stavke. Slikaj ceo račun, ravno i oštro.' : 'Na računu nema stavki sa cenom.'); return; }
    receipt = { number: r.number, shop: r.shop, total: Number(r.total) || 0, ocr: Boolean(r.ocr) };
    date = receiptDate(r.time, today());
    confident = lines.every((l) => l.itemId && !l.suspect);
    text.value = ''; syncClear();
  }

  // Slika računa bez čitljivog QR koda: besplatni AI na Cloudflare-u pročita tekst.
  async function readReceiptText(file) {
    const proxy = ctx.platform?.receiptProxy?.();
    if (!proxy) { ctx.toast('Prvo podesi čitač računa: ⚙ Podešavanja → Čitanje računa.'); return; }
    if (busy) return;
    busy = true;
    go.disabled = true; go.textContent = 'Čitam tekst računa…';
    try {
      const image = await photoToDataUrl(file);
      const res = await fetch(`${proxy.replace(/\/$/, '')}/ocr`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image }) });
      const r = await res.json().catch(() => null);
      if (r?.error === 'ai') { ctx.toast('U Cloudflare-u dodaj vezu „Workers AI“ sa imenom AI (vidi uputstvo).'); return; }
      if (!res.ok || !r || r.error) { console.error('ocr', r); ctx.toast('AI nije uspeo da pročita račun. Slikaj ga ponovo, ravno i oštro.'); return; }
      applyReceipt(r);
    } catch (e) {
      console.error(e);
      ctx.toast('Slika nije poslata. Proveri internet i adresu čitača u Podešavanjima.');
    } finally {
      busy = false;
      go.disabled = false; go.textContent = 'Protumači';
      drawCards();
    }
  }

  async function scan() {
    if (!navigator.mediaDevices?.getUserMedia) { photoInput.click(); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    } catch {
      ctx.toast('Nema dozvole za kameru, pa otvaram slikanje.');
      photoInput.click();
      return;
    }
    const track = stream.getVideoTracks()[0];
    try {
      const cap = track.getCapabilities?.() ?? {};
      const adv = {};
      if (cap.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
      if (cap.zoom && cap.zoom.max >= 1.5) adv.zoom = Math.min(2, cap.zoom.max);
      if (Object.keys(adv).length) await track.applyConstraints({ advanced: [adv] });
    } catch {}
    const video = h('video', { autoplay: true, muted: true, playsinline: true });
    video.srcObject = stream;
    const status = h('p', { class: 'scan-hint' }, 'Stavi QR kod sa dna računa u okvir');
    let open = true;
    const close = () => { if (!open) return; open = false; closeScanner = null; stream.getTracks().forEach((t) => t.stop()); overlay.remove(); };
    closeScanner = close;
    const overlay = h('div', { class: 'scanner', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Skeniranje računa' },
      video,
      h('div', { class: 'scan-frame', 'aria-hidden': 'true' }),
      status,
      h('div', { class: 'scan-actions' },
        h('button', { type: 'button', class: 'ghost', onclick: close }, 'Zatvori'),
        h('button', { type: 'button', class: 'primary', onclick: () => photoInput.click() }, 'Slikaj ceo račun')));
    document.body.append(overlay);
    await video.play().catch(() => {});
    const canvas = document.createElement('canvas');
    const started = Date.now();
    let n = 0;
    while (open) {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (vw && vh) {
        const side = Math.min(vw, vh) * 0.85;
        // naizmenično: brzo (ugrađeni čitač) i temeljno (jsQR) na isečku sredine
        const slow = n++ % 3 === 2;
        const texts = await decodeCanvas(toCanvas(video, (vw - side) / 2, (vh - side) / 2, side, side, slow ? 900 : 1400, canvas), { slow }).catch(() => []);
        if (!open || found(texts)) return;
        if (Date.now() - started > 8000) status.textContent = 'Ne uspeva? Dodirni „Slikaj ceo račun“ i AI će pročitati stavke sa slike.';
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  // Račun ili pretplata: poklapa se sa postojećim mesečnim računom, ili liči na pretplatu, a nije artikal iz kataloga.
  function withKind(l) {
    const bill = l.itemId ? null : matchBill(l.name, state.rows.bills);
    const isBill = !l.itemId && (bill || looksLikeBill(l.name));
    return { ...l, kind: isBill ? 'racun' : 'kupovina', billId: bill?.id ?? '', recurring: true };
  }

  async function askClaude() {
    const s = state.caps.sample;
    if (!s || busy) return;
    busy = true; drawCards();
    const catalog = state.rows.items.map((i) => `${i.id} | ${i.name} | ${i.unit}`).join('\n');
    const prompt = `Tumačiš unos kupovine na srpskom (latinica ili ćirilica, možda iz diktiranja).
Katalog artikala (id | naziv | jedinica):
${catalog}

Unos: """${text.value}"""

Vrati JSON: {"lines":[{"itemId": id iz kataloga ili null ako artikla nema, "name": naziv kako ga je korisnik rekao, "qty": broj, "unit": "kom"|"kg"|"g"|"l"|"ml", "total": ukupno plaćeno u dinarima ili null}]}.
Cena je UKUPNO plaćeno za stavku. Brojeve rečima pretvori u cifre ("hiljadu dvesta" = 1200). Bez ikakvog drugog teksta.`;
    try {
      const out = await s.json(prompt, { modelTier: 'quick' });
      const known = new Set(state.rows.items.map((i) => i.id));
      lines = (out?.lines ?? []).map((l) => ({
        raw: '', name: String(l.name ?? ''), itemId: known.has(l.itemId) ? l.itemId : null,
        qty: Number(l.qty) > 0 ? Number(l.qty) : 1, unit: UNITS.includes(l.unit) ? l.unit : 'kom',
        total: Number(l.total) > 0 ? Number(l.total) : null, newCategory: '', confident: true,
      })).map(withKind);
      confident = true;
    } catch (e) {
      ctx.toast(e?.code === 'rate_limited' ? 'Claude je zauzet. Probaj za minut.' : 'Claude nije uspeo da protumači. Ispravi kartice ručno.');
    }
    busy = false; drawCards();
  }

  function lineValid(l) {
    if (l.kind === 'racun') return Number(l.total) > 0 && Boolean(l.billId || l.name.trim());
    return Number(l.total) > 0 && Number(l.qty) > 0 && (l.itemId || (l.name.trim() && l.newCategory));
  }

  async function saveAll() {
    if (!lines.length || !lines.every(lineValid) || busy) return;
    busy = true; drawCards();
    const taken = new Set(state.rows.items.map((i) => i.id));
    const takenBills = new Set(state.rows.bills.map((b) => b.id));
    const cap = (t) => t.trim().replace(/^./, (c) => c.toUpperCase());
    let sum = 0;
    await ctx.run(async () => {
      for (const l of lines) {
        if (l.kind === 'racun') {
          const month = monthKey(date);
          let billId = l.billId;
          if (!billId) {
            billId = slugId(l.name, takenBills);
            await state.store.put('bills', billId, {
              name: cap(l.name), amount: Number(l.total), dueDay: Number(date.slice(8, 10)) || 1, active: Boolean(l.recurring),
            });
          }
          const name = state.rows.bills.find((b) => b.id === billId)?.name ?? cap(l.name);
          await state.store.put('payments', `${month}_${billId}`, {
            month, billId, name, amount: Number(l.total), paid: true, paidDate: date,
          });
          sum += Number(l.total);
          continue;
        }
        let itemId = l.itemId;
        let unit = state.rows.items.find((i) => i.id === itemId)?.unit;
        if (!itemId) {
          itemId = slugId(l.name, taken);
          unit = ['kg', 'g'].includes(l.unit) ? 'kg' : ['l', 'ml'].includes(l.unit) ? 'l' : 'kom';
          const name = l.name.trim().replace(/^./, (c) => c.toUpperCase());
          await state.store.put('items', itemId, {
            name, synonyms: [], categoryId: l.newCategory, unit, status: 'normalno', statusSince: null,
          });
        }
        const known = state.rows.items.find((i) => i.id === itemId);
        // Zapamti naziv sa računa uz izabrani artikal, da ga sledeći put sam prepozna.
        const key = l.receiptName && matchName(l.receiptName);
        if (known && key && matchItem(key, [known])?.id !== known.id) {
          const { id: _id, ...doc } = known;
          await state.store.put('items', itemId, { ...doc, synonyms: [...(known.synonyms ?? []), key] });
        }
        // Barkod sa računa: poveži artikal sa proizvodom iz prodavnica.
        const product = l.gtin && ctx.prices ? productByEan(l.gtin, ctx.prices.stores()) : null;
        const fresh = state.rows.items.find((i) => i.id === itemId);
        if (fresh && product && !(fresh.products ?? []).some((p) => p.key === product.key)) {
          const { id: _id, ...doc } = fresh;
          await state.store.put('items', itemId, { ...doc, products: linkProduct(fresh, product) });
        }
        const name = known?.name ?? l.name.trim();
        await state.store.add('purchases', {
          date, itemId, name, qty: toBaseQty(Number(l.qty), l.unit, unit), unit,
          total: Number(l.total), source: receipt ? 'racun' : usedVoice ? 'glas' : 'tekst',
          ...(receipt ? { receipt: receipt.number, shop: receipt.shop } : {}),
          ...(!receipt && l.fromList ? { priceFrom: 'cenovnik', shop: l.fromList.store } : {}),
        });
        if (!receipt && l.fromList) { try { localStorage.setItem(LAST_STORE, l.fromList.storeId); } catch {} }
        sum += Number(l.total);
      }
      const n = lines.length;
      lines = []; text.value = ''; usedVoice = false; receipt = null; syncClear();
      ctx.toast(`Sačuvano: ${n} ${n === 1 ? 'stavka' : n < 5 ? 'stavke' : 'stavki'}, ${formatRSD(sum)} RSD`);
    });
    busy = false; drawCards();
  }

  function kindSwitch(l, idx) {
    return h('div', { class: 'row' },
      h('select', { id: `c${idx}-kind`, class: 'kind', 'aria-label': 'Vrsta', onchange: (e) => {
        l.kind = e.target.value;
        if (l.kind === 'racun' && !l.billId) l.billId = matchBill(l.name, state.rows.bills)?.id ?? '';
        drawCards();
      } },
      h('option', { value: 'kupovina', selected: l.kind !== 'racun' }, 'Kupovina'),
      h('option', { value: 'racun', selected: l.kind === 'racun' }, 'Račun / pretplata')),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Ukloni stavku', onclick: () => { lines.splice(idx, 1); drawCards(); } }, '×'));
  }

  function billCard(l, idx) {
    const bills = [...state.rows.bills].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'sr'));
    const label = l.name ? `Novi račun: ${l.name}` : 'Novi račun';
    return h('div', { class: `card bill${l.billId ? '' : ' unknown'}` },
      kindSwitch(l, idx),
      h('select', { id: `c${idx}-bill`, 'aria-label': 'Račun', onchange: (e) => { l.billId = e.target.value === '__new' ? '' : e.target.value; drawCards(); } },
        h('option', { value: '__new', selected: !l.billId }, label),
        bills.map((b) => h('option', { value: b.id, selected: b.id === l.billId }, b.active ? b.name : `${b.name} (neaktivan)`))),
      !l.billId && h('input', { id: `c${idx}-bname`, value: l.name, placeholder: 'Naziv, npr. Netflix', 'aria-label': 'Naziv računa', oninput: (e) => { l.name = e.target.value; updateSave(); } }),
      !l.billId && h('label', { class: 'check' },
        h('input', { id: `c${idx}-rec`, type: 'checkbox', checked: l.recurring, onchange: (e) => { l.recurring = e.target.checked; } }),
        h('span', {}, 'Ponavlja se svakog meseca', h('small', {}, 'dodaje se na listu Računi svakog meseca'))),
      h('div', { class: 'row nums' },
        h('label', { class: 'money' },
          h('input', { id: `c${idx}-total`, type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: l.total ?? '', placeholder: 'iznos', 'aria-label': 'Plaćeno', oninput: (e) => { l.total = e.target.value; updateSave(); } }),
          h('span', {}, 'RSD'))),
      h('p', { class: 'hint' }, `Upisuje se kao plaćeno za ${monthLabel(monthKey(date))}`));
  }

  function card(l, idx) {
    if (l.kind === 'racun') return billCard(l, idx);
    const items = [...state.rows.items].sort((a, b) => a.name.localeCompare(b.name, 'sr'));
    const pick = h('select', {
      id: `c${idx}-item`, 'aria-label': 'Artikal',
      onchange: (e) => {
        l.itemId = e.target.value === '__new' ? null : e.target.value;
        if (l.itemId) l.unit = state.rows.items.find((i) => i.id === l.itemId)?.unit ?? l.unit;
        drawCards();
      },
    },
    h('option', { value: '__new', selected: !l.itemId }, l.name ? `Novi artikal: ${l.name}` : 'Novi artikal'),
    items.map((i) => h('option', { value: i.id, selected: i.id === l.itemId }, i.name)));
    const cats = state.rows.categories;
    const newRow = !l.itemId && h('div', { class: 'row' },
      h('input', { id: `c${idx}-name`, value: l.name, 'aria-label': 'Naziv novog artikla', oninput: (e) => { l.name = e.target.value; updateSave(); } }),
      h('select', { id: `c${idx}-cat`, 'aria-label': 'Kategorija', onchange: (e) => {
        l.newCategory = e.target.value;
        if (l.unit === 'kom' && suggestUnit(l.name, l.newCategory) === 'kg') { l.unit = 'kg'; drawCards(); } else updateSave();
      } },
        h('option', { value: '' }, 'Kategorija…'),
        cats.map((c) => h('option', { value: c.id, selected: c.id === l.newCategory }, c.name))));
    const fromList = listRow(l, idx);
    return h('div', { class: `card${l.itemId ? '' : ' unknown'}${l.suspect ? ' suspect' : ''}` },
      kindSwitch(l, idx),
      l.receiptName && h('p', { class: 'hint' }, `Sa računa: ${l.raw}`),
      pick,
      newRow,
      l.suspect && h('p', { class: 'hint warn-text' }, 'Proveri količinu i cenu: ne slažu se ili nisu pročitane.'),
      h('div', { class: 'row nums' },
        h('input', { id: `c${idx}-qty`, type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: l.qty, 'aria-label': 'Količina', oninput: (e) => { l.qty = e.target.value; if (l.fromList) drawCards(e.target); else updateSave(); } }),
        h('select', { id: `c${idx}-unit`, 'aria-label': 'Jedinica', onchange: (e) => { l.unit = e.target.value; if (l.fromList) drawCards(); } },
          UNITS.map((u) => h('option', { value: u, selected: u === l.unit }, u))),
        h('label', { class: 'money' },
          h('input', { id: `c${idx}-total`, type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: l.total ?? '', placeholder: 'cena', 'aria-label': 'Ukupno plaćeno', oninput: (e) => { const was = l.fromList; l.total = e.target.value; l.fromList = null; l.listOff = true; if (was) drawCards(e.target); else updateSave(); } }),
          h('span', {}, 'RSD'))),
      fromList);
  }

  // Bez računa: cena iz cenovnika izabrane prodavnice (artikal mora biti povezan sa proizvodom).
  function listRow(l, idx) {
    if (receipt || !l.itemId || !ctx.prices) return null;
    const item = state.rows.items.find((i) => i.id === l.itemId);
    const options = listPrices(item, l.qty, l.unit, ctx.prices.stores());
    if (!options.length) { if (l.fromList) { l.fromList = null; l.total = null; } return null; }
    // Prazna cena se sama popuni; ručno upisana cena se ne dira.
    if (!l.listOff && (l.fromList || l.total == null || l.total === '')) {
      const chosen = options.find((o) => o.storeId === l.fromList?.storeId) ?? pickListPrice(options, lastStore());
      l.fromList = chosen;
      l.total = chosen.total;
    }
    const current = l.fromList;
    return h('div', { class: 'list-price' },
      h('span', { class: 'hint' }, current ? 'Cena iz cenovnika:' : 'U cenovniku:'),
      h('select', { id: `c${idx}-shop`, 'aria-label': 'Prodavnica za cenu', onchange: (e) => {
        const o = options.find((x) => x.storeId === e.target.value);
        if (o) { l.fromList = o; l.total = o.total; l.listOff = false; }
        drawCards();
      } },
      !current && h('option', { value: '' }, 'izaberi prodavnicu'),
      options.map((o) => h('option', { value: o.storeId, selected: o.storeId === current?.storeId },
        `${o.store} · ${moneyFmt.format(o.total)}${o.onSale ? ' (akcija)' : ''}${o.older ? ' (starija)' : ''}`))));
  }

  let saveBtn = null;
  function updateSave() {
    if (saveBtn) saveBtn.disabled = busy || !lines.every(lineValid);
  }

  function drawCards(focusEl) {
    if (!lines.length) { cards.replaceChildren(); return; }
    const focusId = focusEl?.id;
    const caret = focusEl?.selectionStart;
    const total = lines.reduce((s, l) => s + (Number(l.total) || 0), 0);
    saveBtn = h('button', { type: 'button', class: 'primary', onclick: saveAll }, busy ? 'Čuvam…' : `Sačuvaj sve · ${formatRSD(total)} RSD`);
    const showAsk = !confident && state.caps.sample;
    cards.replaceChildren(...[
      receipt && h('p', { class: 'hint receipt-info' },
        `${receipt.ocr ? 'Pročitano sa slike' : 'Račun'}: ${receipt.shop || 'prodavnica'} · ${formatRSD(receipt.total)} RSD`,
        Math.abs(receipt.total - total) >= 1 && h('span', { class: 'warn-text' }, ` · stavke ukupno ${formatRSD(total)} RSD`)),
      h('div', { class: 'cards-head' },
        h('span', { class: 'eyebrow' }, `Proveri pre čuvanja (${lines.length})`),
        h('input', { id: 'entry-date', type: 'date', value: date, 'aria-label': 'Datum', onchange: (e) => { date = e.target.value || today(); drawCards(); } })),
      lines.map(card),
      showAsk && h('button', { type: 'button', class: 'ghost', disabled: busy, onclick: askClaude }, busy ? 'Claude tumači…' : 'Pitaj Claude da protumači'),
      h('div', { class: 'entry-actions' },
        h('button', { type: 'button', class: 'ghost', onclick: () => { lines = []; receipt = null; drawCards(); } }, 'Odustani'),
        saveBtn),
    ].flat().filter(Boolean));
    updateSave();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus(); try { if (caret != null) el.setSelectionRange(caret, caret); } catch {} }
    }
  }

  return {
    refresh() {
      bindDictation(state.caps.dictation);
      mic.hidden = !state.caps.dictation || micOff;
      voiceHint.hidden = !(state.caps.dictationChecked && mic.hidden);
    },
  };
}
