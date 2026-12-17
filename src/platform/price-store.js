// Paket cena na telefonu: izbor prodavnica, preuzimanje samo promenjenog, čuvanje za rad bez interneta.
import { PRICE_BASE, prepareStore, filesToFetch } from '../prices.js';

const CACHE = 'kt-cene-v1';
const SEL = 'kt-prodavnice';
const META = 'kt-cene-meta';
const STALE_MS = 6 * 3600 * 1000;

export function createPriceStore({ fetch = globalThis.fetch.bind(globalThis), caches = globalThis.caches, storage = globalThis.localStorage, now = () => Date.now(), base = PRICE_BASE } = {}) {
  const listeners = new Set();
  const prepared = new Map(); // id → prodavnica spremna za pretragu
  let index = null;
  let running = null;
  let offline = false;
  let again = false; // izbor promenjen dok traje preuzimanje
  const status = { state: 'idle', message: '', checkedAt: null, progress: '' };

  const read = (k, d) => { try { return JSON.parse(storage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); } catch {} };
  const notify = () => listeners.forEach((fn) => fn());
  status.checkedAt = read(META, {}).checkedAt ?? null;

  async function cached(url) {
    if (!caches) return null;
    const c = await caches.open(CACHE);
    const hit = await c.match(url);
    return hit ? hit.json() : null;
  }
  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (caches) await (await caches.open(CACHE)).put(url, res.clone());
    return res.json();
  }

  async function loadIndex() {
    try { index = await getJson(`${base}index.json`); offline = false; } catch (e) {
      index = index ?? (await cached(`${base}index.json`));
      if (!index) throw e;
      offline = true;
    }
    return index;
  }

  /** Učitava izabrane prodavnice iz keša u memoriju. */
  async function loadSelected() {
    const sel = selected();
    for (const id of [...prepared.keys()]) if (!sel.includes(id)) prepared.delete(id);
    index = index ?? (await cached(`${base}index.json`));
    for (const id of sel) {
      if (prepared.has(id)) continue;
      const format = index?.formats.find((f) => f.id === id);
      if (!format) continue;
      const file = await cached(`${base}${format.file}`);
      if (!file) continue;
      const store = prepareStore(format, file);
      store.byKey = new Map(store.items.map((i) => [i.key, i]));
      prepared.set(id, store);
    }
  }

  function selected() { return read(SEL, []); }

  async function refresh(force = false) {
    if (running) {
      if (force) again = true;
      return running.then(() => { if (again) { again = false; return refresh(true); } });
    }
    running = (async () => {
      try {
        const meta = read(META, {});
        const fresh = meta.checkedAt && now() - meta.checkedAt < STALE_MS;
        if (!selected().length) { await loadIndex().catch(() => null); return; }
        if (fresh && !force) { await loadSelected(); return; }
        status.state = 'loading'; status.message = ''; notify();
        await loadIndex();
        const have = meta.have ?? {};
        const todo = filesToFetch(index, selected(), have);
        let n = 0;
        for (const f of todo) {
          status.progress = `${++n}/${todo.length}`; notify();
          await getJson(`${base}${f.file}`);
          have[f.id] = `${f.lastRead}|${f.count}`;
          prepared.delete(f.id);
        }
        // Prodavnice koje više nisu izabrane brišu se iz keša.
        if (caches) {
          const c = await caches.open(CACHE);
          for (const f of index.formats) {
            if (!selected().includes(f.id) && have[f.id]) { await c.delete(`${base}${f.file}`); delete have[f.id]; }
          }
        }
        await loadSelected();
        status.progress = '';
        if (offline) {
          status.state = 'error'; status.message = 'Nema veze; koriste se poslednje preuzete cene.';
        } else {
          status.checkedAt = now();
          write(META, { have, checkedAt: status.checkedAt });
          status.state = 'idle'; status.message = '';
        }
      } catch (e) {
        console.error(e);
        await loadSelected().catch(() => {});
        status.state = 'error'; status.progress = '';
        status.message = prepared.size ? 'Nema veze; koriste se poslednje preuzete cene.' : 'Cene nisu preuzete. Proveri internet.';
      } finally {
        running = null;
        notify();
      }
    })();
    return running;
  }

  return {
    status,
    index: () => index,
    loadIndex: () => loadIndex().then((i) => { notify(); return i; }),
    selected,
    setSelected(ids) { write(SEL, [...new Set(ids)]); return refresh(true); },
    stores: () => selected().map((id) => prepared.get(id)).filter(Boolean),
    refresh,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
