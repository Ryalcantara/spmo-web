/* global Framework7, jsQR */
// SPMO registry for phones. Framework7 gives the iOS look on iPhone and Material 3 elsewhere.
// The whole registry is saved on the phone (Cache API) so everything works offline.
import { history as custody, splitList, excelDate, longDate, monthYear, duration } from './history.js';
import { search, index, hl, terms } from './search.js';

const DB_URL = 'https://spmo-roy02.aws-ap-northeast-1.turso.io';
const KEY = 'spmo.token';
const theme = document.documentElement.classList.contains('ios') ? 'ios' : 'md';

// ---------- access: the SPMO QR code is this page's address + "#c=<read-only token>" ----------
const fromHash = location.hash.match(/^#c=([\w.-]+)$/)?.[1];
if (fromHash) localStorage.setItem(KEY, fromHash);
// iPhone Safari: keep the code in the address so "Add to Home Screen" carries it over (the Home Screen app gets fresh storage)
if (fromHash && !(theme === 'ios' && !navigator.standalone)) history.replaceState(null, '', location.pathname);
const token = localStorage.getItem(KEY);

// ---------- data ----------
const COLS = {
  desc: 'Property Description (10)', loc: 'Locator (11)', pn: 'Current Property Number (12)', old: 'Old Property Number (13)',
  unit: 'Unit of Measure (14)', value: 'Unit Value (15)', status: 'Current Status', qty: 'Qty (16)', date: 'Date Acquired (18)',
  cls: 'Asset Class (PPE/SEP/INV) (19)', account: 'Account Title (21)', to: 'Issued to (22)', par: 'PAR/ICS Number (24)',
  cancelled: 'Cancelled ARE/PAR/ICS Number (25)', returns: 'PRS/RRSP Number (26)', office: 'Fund Admin Title (30)',
};
const KEYS = Object.keys(COLS);
const V_SQL = 'select v from sync_version where id = 1'; // bumped by triggers on every change
const ROWS_SQL = `select json_group_array(json_array(${Object.values(COLS).map(c => `"${c}"`).join(', ')})) from main`;
const EMP_SQL = "select json_group_array(name) from employees where name is not null and name != ''";

const S = { rows: [], byPn: new Map(), employees: [], v: null, size: 0, at: +localStorage.getItem('spmo.at') || 0, busy: false, offline: false, denied: false, error: null, install: null };
const changed = () => app?.emit('data');

async function run(...sqls) {
  let res;
  try {
    res = await fetch(`${DB_URL}/v2/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [...sqls.map(sql => ({ type: 'execute', stmt: { sql } })), { type: 'close' }] }),
      signal: AbortSignal.timeout(120_000), // slow links
    });
  } catch {
    throw Object.assign(new Error("Can't reach the database."), { offline: true });
  }
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('This code no longer works. Get the new SPMO code from the Supply office.'), { denied: true });
  if (!res.ok) throw new Error(`The database answered ${res.status}.`);
  return (await res.json()).results.slice(0, sqls.length).map(r => {
    if (r.type !== 'ok') throw new Error(r.error?.message || 'The database refused the request.');
    return r.response.result.rows.map(row => row.map(v => (v.type === 'null' ? null : v.value)));
  });
}

function apply(text) {
  const d = JSON.parse(text);
  S.v = d.v; S.size = text.length; S.employees = d.employees;
  S.rows = d.rows.map((a, i) => {
    const r = { i };
    KEYS.forEach((k, j) => { r[k] = a[j] == null ? null : String(a[j]).trim() || null; });
    return index(r);
  });
  S.byPn = new Map(S.rows.filter(r => r.pn).map(r => [r.pn, r]));
}

// Some in-app browsers (QR scanner apps, chat apps) have no Cache API: SPMO still works there, just not offline.
const dataCache = () => (globalThis.caches ? caches.open('spmo-data') : Promise.reject(new Error('no Cache API')));

async function sync() {
  if (S.busy || !token) return;
  S.busy = true; S.error = null; changed();
  try {
    const [[[v]]] = await run(V_SQL);
    if (String(v) !== String(S.v)) {
      const [[[v2]], [[rows]], [[emps]]] = await run(V_SQL, ROWS_SQL, EMP_SQL);
      const text = `{"v":${JSON.stringify(v2)},"rows":${rows},"employees":${emps}}`;
      await dataCache().then(c => c.put('data', new Response(text))).catch(() => {});
      apply(text);
    }
    S.at = Date.now();
    localStorage.setItem('spmo.at', S.at);
    S.offline = S.denied = false;
  } catch (e) {
    S.offline = !!e.offline; S.denied = !!e.denied; S.error = e.offline ? null : e.message;
  }
  S.busy = false; changed();
}

async function removeFromPhone() {
  await globalThis.caches?.delete('spmo-data');
  localStorage.clear();
  location.replace(location.pathname);
}

// ---------- small helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** "RUBEN D. FERRER" -> "Ruben D. Ferrer"; mixed-case text is left alone. */
const name = s => (s && s === s.toUpperCase()
  ? s.toLowerCase().replace(/(^|[\s.(/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(Ii|Iii|Iv|Vi|Vii)\b/g, x => x.toUpperCase())
  : s);
const statusOf = r => r.status ?? 'No status';
const stClass = s => ({ Active: 'active', Expired: 'expired', 'Expiring Soon': 'soon', Dropped: 'dropped' })[s] ?? 'none';
const peso = v => (v == null || isNaN(v) ? null : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(v));
const who = r => [r.office, name(r.to)].filter(Boolean).join(', ');
const n = x => x.toLocaleString('en-US');

function pill() {
  const days = Math.floor((Date.now() - S.at) / 864e5);
  if (S.busy) return ['busy', 'Syncing'];
  if (S.denied) return ['old', 'Code expired'];
  if (S.at && days >= 3) return ['old', `${days} days old`];
  if (S.offline || S.error) {
    const d = new Date(S.at), today = new Date().toDateString() === d.toDateString();
    return ['', `Offline, ${today ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`];
  }
  return ['ok', 'Up to date'];
}


// Slices of the registry a details row can open
const FILTERS = {
  to: ['Issued to', v => r => r.to === v],
  office: ['Office', v => r => r.office === v],
  loc: ['Location', v => r => r.loc === v],
  cls: ['Asset class', v => r => r.cls === v],
  account: ['Account title', v => r => r.account === v],
  slip: ['Slip', v => r => r.par === v || splitList(r.cancelled).includes(v) || splitList(r.returns).includes(v)],
};
const listUrl = (kind, v) => `/list/${kind}/${encodeURIComponent(v)}/`;

function rowHtml(r, q) {
  const ts = terms(q), has = s => ts.some(([t]) => s.toLowerCase().includes(t));
  const oldHit = ts.length && !has(r.pn ?? '') && splitList(r.old).find(has);
  return `<li><a href="/item/${r.i}/" class="item-link item-content"><div class="item-inner">
    <div class="item-title-row"><div class="item-title">${hl(r.desc ?? 'No description', q)}</div></div>
    <div class="item-subtitle"><span class="pn">${hl(r.pn ?? 'No property number', q)}</span><span class="st ${stClass(r.status)}">${esc(statusOf(r))}</span></div>
    <div class="item-text">${oldHit ? 'Old no. ' + hl(oldHit, q) : esc(who(r))}</div>
  </div></a></li>`;
}

/** Height of one registry row at the phone's current text size (bigger text = taller rows, nothing cut off). */
function rowHeight(list) {
  const ul = Object.assign(document.createElement('ul'), { innerHTML: rowHtml({ desc: 'Ag', pn: '0', status: 'Active', office: 'Ag' }, '') });
  ul.style.cssText = 'position:absolute;left:0;right:0;visibility:hidden';
  ul.firstElementChild.style.height = 'auto';
  list.append(ul);
  const h = Math.ceil(ul.firstElementChild.getBoundingClientRect().height);
  ul.remove();
  return Math.max(h, 76);
}

const searchbarMarkup = $h => $h`
  <form class="searchbar">
    <div class="searchbar-inner">
      <div class="searchbar-input-wrap">
        <input type="search" placeholder="Item or property no." aria-label="Search the registry" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" />
        <i class="searchbar-icon"></i>
        <span class="input-clear-button"></span>
      </div>
    </div>
  </form>`;

// ---------- pages ----------
function ListPage(props, { $h, $f7, $f7route, $el, $update, $tick, $onMounted, $onBeforeUnmount }) {
  const { kind } = $f7route.params;
  const value = kind ? decodeURIComponent($f7route.params.value) : null;
  const [label, test] = FILTERS[kind] ?? [];
  const home = !kind;
  let q = '', status = null, vl = null, sb = null, rows = [], tipClosed = !!localStorage.getItem('spmo.tip');

  const scope = () => (test ? S.rows.filter(test(value)) : S.rows);
  const results = () => search(status ? rows.filter(r => statusOf(r) === status) : rows, q);
  const counts = () => {
    const m = new Map();
    for (const r of rows) m.set(statusOf(r), (m.get(statusOf(r)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };

  function mount() {
    const el = $el.value.find('.virtual-list')[0];
    if (!el || vl) return;
    const h = rowHeight(el);
    el.style.setProperty('--row-h', `${h}px`);
    vl = $f7.virtualList.create({
      el, items: results(), height: h, cache: false,
      renderItem: r => rowHtml(r, q),
      emptyTemplate: '<li class="empty"><b>Nothing found</b>Try fewer letters, or part of an old property number.</li>',
    });
    sb = $f7.searchbar.create({
      el: $el.value.find('.searchbar')[0], customSearch: true, disableButton: false, // the ✕ clears; Cancel would squeeze out Scan
      on: { search(_, query) { q = query.trim().toLowerCase(); refresh(); } },
    });
    // Search key on the keyboard: put the keyboard away so the results are visible
    sb.$el.on('submit', e => { e.preventDefault(); sb.$inputEl.blur(); });
  }
  const ptr = () => sync().then(() => $f7.ptr.done($el.value.find('.ptr-content')));
  function refresh() { vl?.replaceAllItems(results()); vl?.scrollToItem(0); $update(); }
  function onData() { rows = scope(); vl?.replaceAllItems(results()); $update().then(() => $tick(mount)); }
  const pick = s => () => { status = status === s ? null : s; refresh(); };

  rows = scope();
  $f7.on('data', onData);
  $onMounted(mount);
  $onBeforeUnmount(() => { $f7.off('data', onData); vl?.destroy(); sb?.destroy(); });

  return () => {
    const [cls, text] = pill();
    const ready = S.rows.length > 0;
    const title = home ? 'Registry' : name(value);
    const total = results().length;
    return $h`
<div class="page">
  <div class="navbar ${home ? 'navbar-large' : ''}">
    <div class="navbar-bg"></div>
    <div class="navbar-inner">
      ${home ? '' : $h`<div class="left"><a class="link back"><i class="icon icon-back"></i><span class="if-not-md">Back</span></a></div>`}
      <div class="title">${title}${home ? '' : $h`<span class="subtitle">${label}</span>`}</div>
      ${home && token ? $h`<div class="right"><a href="/sync/" class="link sync ${cls}" aria-label="Saved copy: ${text}. Sync options">${text}</a></div>` : ''}
      ${home ? $h`<div class="title-large"><div class="title-large-text">${title}</div></div>` : ''}
    </div>
  </div>
  ${ready ? $h`<div class="toolbar toolbar-bottom search-dock"><div class="toolbar-inner">${searchbarMarkup($h)}<a href="/scan/" class="link scan" aria-label="Scan a QR label"><i class="qr-icon"></i></a></div></div>` : ''}
  <div class="page-content ${home && ready ? 'ptr-content' : ''}" @ptr:refresh=${ptr}>
    ${home && ready ? $h`<div class="ptr-preloader"><div class="preloader"></div><div class="ptr-arrow"></div></div>` : ''}
    ${!token ? connectScreen($h) : !ready ? firstRun($h) : $h`
      <div>
        ${home && theme === 'md' && S.install ? $h`
          <div class="card tip"><div class="card-content card-content-padding">
            <b>Install SPMO</b><p>It opens like an app and works without internet.</p>
            <a class="button button-tonal button-small" @click=${() => S.install.prompt()}>Install</a>
          </div></div>` : ''}
        ${home && theme === 'ios' && !navigator.standalone && !tipClosed ? $h`
          <div class="card tip"><div class="card-content card-content-padding">
            <p>Tap <b>Share</b>, then <b>Add to Home Screen</b>. In a normal Safari tab, iPhone may delete the saved copy.</p>
            <a class="link tip-close" aria-label="Hide tip" @click=${() => { localStorage.setItem('spmo.tip', 1); tipClosed = true; $update(); }}>✕</a>
          </div></div>` : ''}
        ${counts().length > 1 ? $h`
          <div class="chips" role="group" aria-label="Show by status">
            <button type="button" class="chip ${status ? '' : 'chip-on'}" aria-pressed="${String(!status)}" @click=${pick(null)}><span class="chip-label">All <small>${n(rows.length)}</small></span></button>
            ${counts().map(([s, c]) => $h`<button type="button" class="chip ${status === s ? 'chip-on' : ''}" aria-pressed="${String(status === s)}" @click=${pick(s)}><span class="chip-label">${s} <small>${n(c)}</small></span></button>`)}
          </div>` : ''}
        <p class="meta" role="status">${q || status || !home ? `${n(total)} ${total === 1 ? 'item' : 'items'}${q ? ', old numbers included' : ''}` : ''}</p>
        <div class="list media-list virtual-list inset list-strong-ios list-dividers-ios"></div>
      </div>`}
  </div>
</div>`;
  };
}

function connectScreen($h) {
  return $h`
  <div class="center">
    <div class="glyph"><i class="qr-icon"></i></div>
    <h1>Scan the SPMO code</h1>
    <p>Get the SPMO QR code from the Supply office and point your camera at it. After that, the registry stays on this phone.</p>
    <a href="/scan/" class="button button-fill button-large">Scan code</a>
  </div>`;
}

function firstRun($h) {
  const failed = !S.busy && (S.error || S.offline);
  return $h`
  <div class="center">
    <h1>Saving the registry to this phone</h1>
    <p>About 3 MB, once. After this, SPMO opens without internet and only downloads what changed.</p>
    ${failed ? $h`
      <div>
        <p class="error">${S.error ?? "You're offline. Connect to Wi-Fi or mobile data to download the registry."}</p>
        <a class="button button-fill button-large" @click=${sync}>Try again</a>
      </div>` : $h`<span class="progressbar-infinite"></span>`}
  </div>`;
}

function ItemPage(props, { $h, $f7, $f7route }) {
  const r = S.rows[+$f7route.params.i];
  if (!r) return () => $h`<div class="page"><div class="navbar"><div class="navbar-bg"></div><div class="navbar-inner"><div class="left"><a class="link back"><i class="icon icon-back"></i></a></div></div></div><div class="page-content"><p class="empty"><b>Item not found</b>It may have been removed in the last sync.</p></div></div>`;

  const h = custody(r, S.rows, S.employees);
  const acquired = excelDate(r.date);
  const qty = r.qty ? [String(+r.qty || r.qty), r.unit].filter(Boolean).join(' ') : null;
  const facts = [
    ['Issued to', name(r.to), r.to && listUrl('to', r.to)],
    ['Office', r.office, r.office && listUrl('office', r.office)],
    ['Location', r.loc, r.loc && listUrl('loc', r.loc)],
    ['PAR / ICS', r.par, r.par && listUrl('slip', r.par)],
    ['Old property numbers', splitList(r.old).join('\n') || null],
    ['Unit value', peso(r.value)],
    ['Quantity', qty],
    ['Date acquired', acquired && longDate(acquired, 'd')],
    ['Asset class', r.cls, r.cls && listUrl('cls', r.cls)],
    ['Account title', r.account, r.account && listUrl('account', r.account)],
  ].filter(f => f[1]);
  const tenures = [...h.tenures].reverse();
  const copy = () => navigator.clipboard?.writeText(r.pn).then(
    () => $f7.toast.show({ text: `Copied ${r.pn}`, closeTimeout: 1800 }),
    () => $f7.toast.show({ text: "Couldn't copy. Press and hold the number instead.", closeTimeout: 2500 }));

  const fact = ([k, v, url]) => {
    const body = $h`<div class="item-inner"><div class="item-title"><div class="item-header">${k}</div>${v}</div></div>`;
    return url ? $h`<li><a href="${url}" class="item-link item-content">${body}</a></li>` : $h`<li><div class="item-content">${body}</div></li>`;
  };

  return () => $h`
<div class="page item-page">
  <div class="navbar">
    <div class="navbar-bg"></div>
    <div class="navbar-inner">
      <div class="left"><a class="link back"><i class="icon icon-back"></i><span class="if-not-md">Back</span></a></div>
      <div class="title">${r.pn ?? ''}</div>
    </div>
  </div>
  <div class="page-content">
    <div class="hero">
      <span class="st ${stClass(r.status)}">${statusOf(r)}</span>
      <h2>${r.desc ?? 'No description'}</h2>
      ${r.pn ? $h`<button type="button" class="pn" aria-label="Copy property number ${r.pn}" @click=${copy}>${r.pn}<i class="copy-icon" aria-hidden="true"></i></button>` : $h`<div class="pn">No property number</div>`}
    </div>
    <div class="list inset list-strong-ios list-dividers-ios facts"><ul>${facts.map(fact)}</ul></div>
    ${tenures.length ? $h`
      <div class="block-title block-title-medium">Who had it</div>
      <div class="block timeline-ish">
        ${tenures.map(t => $h`
          <div class="t ${t.current ? 'now' : ''}">
            <div class="rail"><i></i><s></s></div>
            <div class="c">
              <div class="name">${name(h.holder(t.initials))}</div>
              <div class="when">${monthYear(t.start)} to ${t.current ? 'now' : monthYear(t.end)}, ${duration(t.start, t.end)}</div>
              <div class="slips">${t.slips.map(s => $h`<a href="${listUrl('slip', s.code)}" class="slip">${s.code}</a>`)}</div>
            </div>
          </div>`)}
        ${acquired ? $h`<div class="t"><div class="rail"><i></i><s></s></div><div class="c"><div class="name">Acquired</div><div class="when">${longDate(acquired, 'd')}</div></div></div>` : ''}
      </div>` : ''}
  </div>
</div>`;
}

function SyncSheet(props, { $h, $f7, $update, $onBeforeUnmount }) {
  let sure = false;
  const on = () => $update();
  $f7.on('data', on);
  $onBeforeUnmount(() => $f7.off('data', on));
  const last = () => (S.at ? new Date(S.at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');
  const remove = () => { if (sure) removeFromPhone(); else { sure = true; $update(); } };
  return () => $h`
<div class="sheet-modal sync-sheet" style="height:auto">
  <div class="swipe-handler"></div>
  <div class="sheet-modal-inner">
    <div class="block">
      <h2>Saved copy</h2>
      <div class="list inset list-strong-ios list-dividers-ios"><ul>
        <li><div class="item-content"><div class="item-inner"><div class="item-title"><div class="item-header">Last synced</div>${last()}</div></div></div></li>
        <li><div class="item-content"><div class="item-inner"><div class="item-title"><div class="item-header">On this phone</div>${n(S.rows.length)} items, ${(S.size / 1e6).toFixed(1)} MB</div></div></div></li>
      </ul></div>
      <a class="button button-fill button-large ${S.busy ? 'disabled' : ''}" @click=${sync}>${S.busy ? 'Syncing…' : 'Sync now'}</a>
      <p class="note">${S.error ?? (S.offline ? "You're offline. SPMO syncs by itself when you open it with internet." : 'SPMO also syncs by itself whenever you open it with internet.')}</p>
      <a class="button color-red" @click=${remove}>${sure ? 'Tap again to remove' : 'Remove from this phone'}</a>
    </div>
  </div>
</div>`;
}

async function detector() {
  if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
    const bd = new BarcodeDetector({ formats: ['qr_code'] });
    return async v => (await bd.detect(v))[0]?.rawValue;
  }
  // iPhone Safari has no BarcodeDetector
  if (!window.jsQR) await new Promise((ok, fail) => document.head.append(Object.assign(document.createElement('script'), { src: 'vendor/jsQR.js', onload: ok, onerror: fail })));
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
  return async v => {
    if (!v.videoWidth) return null;
    const s = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
    c.width = v.videoWidth * s; c.height = v.videoHeight * s;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    return jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' })?.data;
  };
}

function ScanPopup(props, { $h, $f7, $el, $update, $onMounted, $onBeforeUnmount }) {
  let stream, timer, done = false, torch = null; // torch: null = this camera has no light
  let msg = token ? 'Point the camera at a property label.' : 'Point the camera at the SPMO code.';
  function found(text) {
    done = true;
    navigator.vibrate?.(40);
    const code = text.match(/#c=([\w.-]+)/)?.[1];
    if (code) { localStorage.setItem(KEY, code); location.replace(location.pathname); return; }
    const r = S.byPn.get(text.trim());
    const router = $f7.views.main.router;
    $f7.popup.close();
    if (r) setTimeout(() => router.navigate(`/item/${r.i}/`), 350);
    else $f7.toast.show({ text: `No item numbered ${text.trim().slice(0, 40)} on this phone.`, closeTimeout: 3000 });
  }
  $onMounted(async () => {
    const video = $el.value.find('video')[0];
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      Object.assign(video, { srcObject: stream, muted: true, playsInline: true });
      await video.play();
      if (stream.getVideoTracks()[0].getCapabilities?.().torch) { torch = false; $update(); }
      const detect = await detector();
      const tick = async () => {
        if (done) return;
        const text = await detect(video).catch(() => null);
        if (text) found(text); else timer = setTimeout(tick, 160);
      };
      tick();
    } catch {
      msg = "SPMO can't use the camera. Allow camera access for this site in Settings, then try again.";
      $update();
    }
  });
  const light = () => stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: !torch }] }).then(() => { torch = !torch; $update(); }, () => {});
  $onBeforeUnmount(() => { done = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); });
  return () => $h`
<div class="popup scan-popup">
  <div class="scanner">
    <video aria-hidden="true"></video>
    <div class="frame"></div>
    <p role="status">${msg}</p>
    <a class="link popup-close close" aria-label="Close scanner">✕</a>
    ${torch === null ? '' : $h`<button type="button" class="torch ${torch ? 'on' : ''}" aria-pressed="${String(torch)}" @click=${light}><i class="torch-icon" aria-hidden="true"></i>${torch ? 'Light on' : 'Light'}</button>`}
  </div>
</div>`;
}

// ---------- start ----------
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.install = e; changed(); });
window.addEventListener('appinstalled', () => { S.install = null; changed(); });

const app = new Framework7({
  el: '#app', name: 'SPMO', theme, darkMode: 'auto', colors: { primary: '#4c7570' },
  routes: [
    { path: '/', component: ListPage },
    { path: '/list/:kind/:value/', component: ListPage },
    { path: '/item/:i/', component: ItemPage },
    { path: '/sync/', sheet: { component: SyncSheet } },
    { path: '/scan/', popup: { component: ScanPopup } },
  ],
  sheet: { swipeToClose: true, backdrop: true },
  // Android's back gesture walks the app's history; iPhone uses Framework7's own swipe-back
  view: { animate: !matchMedia('(prefers-reduced-motion: reduce)').matches, browserHistory: theme === 'md', browserHistoryRoot: location.pathname, browserHistorySeparator: '#!', iosSwipeBack: true }, // root = the site's folder (/spmo-web on GitHub Pages)
});

if (token) {
  try {
    const saved = await (await dataCache()).match('data');
    if (saved) apply(await saved.text());
  } catch { /* nothing saved yet, or no Cache API */ }
}
app.views.create('.view-main', { url: '/' });
if (token) sync();
window.addEventListener('online', sync);
const vv = window.visualViewport;
const kb = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, innerHeight - vv.height - vv.offsetTop)}px`);
vv?.addEventListener('resize', kb);
vv?.addEventListener('scroll', kb);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.at > 10 * 6e4) sync(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
