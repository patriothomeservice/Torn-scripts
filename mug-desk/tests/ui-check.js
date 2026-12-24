'use strict';
// Runs the real userscript in Chromium against a pretend Torn site and API (invented players and data).
// Usage: node tests/ui-check.js [folder for screenshots]
// It proves the script behaves against these mock pages. It cannot prove Torn's live pages look the same.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const out = process.argv[2] || '';
if (out) fs.mkdirSync(out, { recursive: true });
const script = fs.readFileSync(process.env.SCRIPT || path.join(__dirname, '..', '..', 'mug-desk.user.js'), 'utf8');
const KEY = 'abcdefghABCDEFGH';
const now = () => Math.floor(Date.now() / 1000);

// Same structure and class names as a captured Item Market page (the build hashes are invented).
const listing = (id, price, qty) => `<li class="rowWrapper___Rt1"><div class="sellerRow___Pa2"><div class="thumbnail___h3"><img alt="Plushie Set" src="/images/items/9/medium.png" width="1" height="1"></div>`
  + `<div class="userInfoWrapper___D4"><div class="userInfoBox___S5">` + (id
    ? `<div class="honorWrap___H6"><a class="linkWrap___o7" href="https://www.torn.com/profiles.php?XID=${id}"><span class="honor-text">Seller${id}</span></a></div>`
    : '<div class="anonymous___P8">Anonymous</div>')
  + `</div></div><div class="price___cF9">$${price.toLocaleString('en-US')}</div><div class="available___X1">${qty} available</div><div class="buyControlsInRow___O2"><button class="buy" data-seller="${id}">Buy</button></div></div></li>`;
const MARKET_LOOKS = '<style>#list{list-style:none;margin:0;padding:0}.sellerRow___Pa2{display:grid;grid-template-columns:1fr 100px 80px 50px;height:44px;align-items:center}.thumbnail___h3{display:none}</style>';
const TILES = '<div class="itemTile___cbw7w" id="tile-high"><div class="priceAndTotal___eEVS7"><span>$95,000,000</span> <span>(3)</span></div></div>'
  + '<div class="itemTile___cbw7w" id="tile-low"><div class="priceAndTotal___eEVS7"><span>$840</span> <span>(9)</span></div></div>';
const shell = (inner) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#1c1c1c;color:#ddd;font:14px Arial"><div id="mainContainer"><h4>Torn</h4>${inner}</div></body></html>`;
const pageFor = (url) => {
  if (/sid=ItemMarket/i.test(url)) return shell(`<div id="item-market-root">${MARKET_LOOKS}${TILES}<ul id="list">${listing(501, 850000000, 1)}${listing(502, 1000, 5)}${listing(0, 700000000, 1)}${listing(503, 30000000, 2)}</ul></div>`);
  if (/sid=attack/i.test(url)) return shell('<div style="height:700px">weapons</div><button id="fight" style="width:100%;height:60px">Start fight</button>');
  return shell('<a href="/profiles.php?XID=601">Avery</a> <a href="/profiles.php?XID=602">Blake</a><p style="height:900px">page</p>');
};

let failures = 0, passes = 0;
const check = (ok, what, detail) => { if (ok) { passes++; console.log('ok   ' + what); } else { failures++; console.log('FAIL ' + what + (detail === undefined ? '' : '  ->  ' + JSON.stringify(detail))); } };

function makeApi() {
  const api = { calls: [], players: {}, error: null, skew: 0, delay: 0 };
  api.player = (id, state, extra) => { api.players[id] = Object.assign({ name: 'Player' + id, state, until: null, activity: 'Offline', description: state }, extra); };
  api.reply = (url, headers) => {
    const u = new URL(url);
    if (u.host === 'tornexchange.com') {
      api.te = (api.te || []).concat({ at: Date.now(), path: u.pathname, key: u.searchParams.get('key'), auth: (headers || {}).Authorization || '' });
      return api.exchange ? api.exchange(u) : { mockStatus: 401, status: 'error', message: 'Invalid API key' };
    }
    api.calls.push({ host: u.host, path: u.pathname, at: Date.now(), key: u.searchParams.get('key'), auth: (headers || {}).Authorization || '', url });
    if (api.error) return { error: { code: api.error, error: 'mock' } };
    const fault = api.fault && api.fault(u);
    if (fault) return fault;
    if (api.badKey && api.calls[api.calls.length - 1].auth === 'ApiKey ' + api.badKey) return { error: { code: 2, error: 'Incorrect key' } };
    if (u.pathname === '/v2/market/bazaar') return api.directory ? api.directory(u.searchParams.get('cat')) : { error: { code: 0, error: 'mock' } };
    if (u.pathname === '/v2/user/timestamp') return { timestamp: now() + api.skew };
    const st = /^\/v2\/user\/(\d+)\/personalstats$/.exec(u.pathname);
    if (st) { const c = (api.counts || {})[st[1]]; if (c && api.totals) return { personalstats: { trading: { trades: c[0], bazaar: { profit: c[2] } } } }; return { personalstats: c ? [{ name: 'trades', value: c[0], timestamp: c[1] }, { name: 'bazaarprofit', value: c[2], timestamp: c[1] }] : [] }; }
    const m = /^\/v2\/user\/(\d+)\/profile$/.exec(u.pathname), p = m && api.players[m[1]];
    if (!p) return { error: { code: 6, error: 'Incorrect ID' } };
    return { profile: { id: Number(m[1]), name: p.name, level: 42, last_action: { status: p.activity, timestamp: now() + api.skew - 600, relative: '' },
      status: { state: p.state, description: p.description, details: null, until: p.until, color: 'x' } } };
  };
  return api;
}

async function open(browser, mode, opts) {
  const o = Object.assign({ width: 390, height: 844, url: 'https://www.torn.com/index.php', scale: 2, touch: true }, opts);
  const context = o.context || await browser.newContext({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: o.scale, hasTouch: o.touch, reducedMotion: o.still ? 'reduce' : 'no-preference' });
  const api = o.api || makeApi(), errors = [], outside = [];
  if (!o.context) {
    await context.route('**/*', async (r) => {
      const url = r.request().url();
      if (url.startsWith('https://api.torn.com/')) return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(api.reply(url, r.request().headers())) });
      if (url.startsWith('https://www.torn.com/images/')) return r.fulfill({ status: 204 });
      if (url.startsWith('https://www.torn.com/') && r.request().isNavigationRequest()) return r.fulfill({ contentType: 'text/html', body: pageFor(url) });
      outside.push(url); return r.abort();
    });
    context.gm = {};
    await context.exposeFunction('__api', async (url, headers) => { if (api.delay) await new Promise((r) => setTimeout(r, api.delay)); return JSON.stringify(api.reply(url, headers)); });
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  // The top traders are on by default. Tests about other things run without them, so calls can be counted.
  const plain = script.replace('counts: true,', o.counts ? 'counts: true,' : 'counts: false,').replace('interval: 300,', o.auto ? 'interval: 300,' : 'interval: 0,');
  const source = o.traders ? plain : plain.replace('traders: true,', 'traders: false,');
  const install = async () => {
    await page.evaluate((mode) => {
      if (mode === 'gm') {
        window.GM_getValue = (k, d) => { const v = localStorage.getItem('GM:' + k); return v === null ? d : v; };
        window.GM_setValue = (k, v) => localStorage.setItem('GM:' + k, v);
        window.GM_deleteValue = (k) => localStorage.removeItem('GM:' + k);
        window.GM_xmlhttpRequest = (q) => { window.__api(q.url, q.headers).then((t) => t === '"down"' ? q.onerror() : q.onload({ status: Number((/"mockStatus":(\d+)/.exec(t) || [])[1]) || 200, responseText: t })); };
      }
      if (mode === 'gm-own') { // userscript storage that is separate from the site's, as in Tampermonkey
        const kept = {};
        window.GM_getValue = (k, d) => (k in kept ? kept[k] : d);
        window.GM_setValue = (k, v) => { kept[k] = v; };
        window.GM_deleteValue = (k) => { delete kept[k]; };
        window.GM_xmlhttpRequest = (q) => { window.__api(q.url, q.headers).then((t) => q.onload({ status: Number((/"mockStatus":(\d+)/.exec(t) || [])[1]) || 200, responseText: t })); };
      }
      if (mode === 'pda') window.PDA_httpGet = (url, headers) => window.__api(url, headers).then((t) => ({ status: 200, responseText: t }));
    }, mode);
    const text = mode === 'pda'
      ? '(function() {const PDA_storage = null;' + source.replaceAll('###PDA-APIKEY###', KEY).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'") + '}());' : source;
    await page.addScriptTag({ content: text });
  };
  await page.goto(o.url);
  await install();
  return { page, context, api, errors, outside, install };
}
const shot = async (page, name) => { if (out) await page.screenshot({ path: path.join(out, name + '.png') }); };
const openDrawer = (page) => page.click('.pill');
const tab = (page, name) => page.click(`.tabs button:has-text("${name}")`);
const saveKey = async (page) => { await tab(page, 'Settings'); await page.fill('input[type=password]', KEY); await page.click('text=Save key'); await page.waitForSelector('.message span:text-matches("Key saved and working|Added this week")'); }; // a short list can arrive at once
const openForm = async (page) => { const b = page.locator('button:has-text("New target")'); if (await b.isVisible()) await b.click(); };
const addTarget = async (page, id, note, source) => {
  await tab(page, 'Targets'); await openForm(page); await page.fill('input[placeholder="ID or profile link"]', String(id));
  if (note) await page.fill('input[placeholder^="RR winner"]', note);
  if (source) await page.selectOption('select[aria-label="Where you found them"]', source);
  await page.click('text=Add target');
};
const row = (page, id) => page.locator('.target', { hasText: '[' + id + ']' });
const toastCount = (page) => page.locator('.toast:not(.quiet):not(.gone)').count();
const setHidden = (page, hidden) => page.evaluate((v) => { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
const shiftClock = (page, sec) => page.evaluate((s) => { const real = Date.now.bind(Date); Date.now = () => real() + s * 1000; }, sec);
// Fills the site's storage to the last character, the way a careless script would.
const fillStorage = (page) => page.evaluate(() => {
  let size = 4e6, n = 0;
  while (size >= 1) { try { localStorage.setItem('other:' + String(n++).padStart(4, '0'), 'x'.repeat(size)); } catch (e) { size = size === 1 ? 0 : Math.ceil(size / 2); } }
});
const freeStorage = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('other:')).forEach((k) => localStorage.removeItem(k)));
const message = (page) => page.locator('.message span').textContent();
const liveAlerts = (page) => page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not(.quiet)')].map((n) => { const b = n.getBoundingClientRect(); return { text: n.firstChild.textContent, top: Math.round(b.top), bottom: Math.round(b.bottom) }; }));
// Puts targets in storage as if last seen in hospital. first: seconds until the first release, gap: between them.
const seed = (page, ids, first, age, gap = 0, t = now(), extra = []) => page.evaluate(([list, t, age]) => {
  localStorage.setItem('GM:mugdesk:targets', JSON.stringify(list.map(([id]) => ({ id: String(id), note: '', source: 'RR' }))));
  localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(Object.fromEntries(list.map(([id, left]) => [id, { id: String(id), name: 'Player' + id, state: 'Hospital', description: '', until: t + left, activity: 'Offline', fetchedAt: t - age }]))));
}, [ids.map((id, i) => [id, first + i * gap]).concat(extra), t, age]);
// A pretend bazaar directory: ten earners (1001 up), ten busiest (six of them new) and ten bazaars in each category.
const shop = (id, extra) => Object.assign({ id, name: 'Shop' + id, is_open: true }, extra);
const pretendDirectory = (cat) => {
  const ten = (f) => Array.from({ length: 10 }, (_, i) => f(i));
  if (cat) { const c = require('../../mug-desk.user.js').DIRECTORY.indexOf(cat); return c < 0 ? { error: { code: 21, error: 'Incorrect category' } } : { bazaar: { specialized: ten((i) => shop(2000 + c * 10 + i, { weekly_customers: 400 - c * 10 - i })) } }; }
  return { bazaar: { busiest: ten((i) => shop(1007 + i, { weekly_customers: 900 - i })), top_grossing: ten((i) => shop(1001 + i, { weekly_income: 5e9 - i * 3e8 })), most_popular: ten((i) => shop(9001 + i, { total_favorites: 50 })), dollar_sale: [], bulk: [], trending: [], advanced_item: [], bargain: [] } };
};
const directoryCalls = (api) => api.calls.filter((c) => /market\/bazaar/.test(c.path));
const saved = (page, name) => page.evaluate((n) => JSON.parse(localStorage.getItem('GM:mugdesk:' + n) || 'null'), name);
// A finished list of traders, as if fetched hoursAgo, with statuses for some of them.
const seedTraders = (page, ids, hoursAgo = 1, snaps = {}, more = {}) => page.evaluate(([ids, at, snaps, more, key]) => {
  const put = (k, v) => localStorage.setItem('GM:mugdesk:' + k, JSON.stringify(v));
  put('key', key); put('traders', Object.assign({ list: ids.map((id, i) => ({ id: String(id), name: 'Shop' + id, income: 1e9 - i, customers: 0 })), skip: [], at }, more));
  put('snaps', Object.assign(JSON.parse(localStorage.getItem('GM:mugdesk:snaps') || '{}'), snaps));
}, [ids, now() - hoursAgo * 3600, snaps, more, KEY]);
const snapOf = (id, state, left, age, activity = 'Offline') => ({ id: String(id), name: 'Shop' + id, state, description: '', until: left ? now() + left : 0, activity, fetchedAt: now() - age, lastActionAt: now() - 600 });
const traderIds = (page) => page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.trader .who a')].map((a) => a.href.split('=').pop()));
const until = async (what, ms = 45000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await what()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };
const hundred = Array.from({ length: 100 }, (_, i) => 3001 + i);
// Moves the clock that waits and pauses are timed with.
const skip = (page, sec) => page.evaluate((s) => { const real = performance.now.bind(performance); performance.now = () => real() + s * 1000; }, sec);
const traderBox = (page) => page.locator('section[aria-label="Top traders"]');
const focused = (page) => page.evaluate(() => { const n = document.querySelector('#mugdesk-host').shadowRoot.activeElement; return n ? n.textContent : ''; });
const fullMinute = (page, secondsAgo) => page.evaluate((t) => localStorage.setItem('mugdesk:calls', JSON.stringify(Array.from({ length: 40 }, (_, i) => t + i))), Date.now() - secondsAgo * 1000);
const profileCalls = (api) => api.calls.filter((c) => /profile/.test(c.path));

const tests = {
  async 'targets, countdown and alerts (Tampermonkey, phone)'(browser) {
    const { page, api, errors, outside } = await open(browser, 'gm');
    api.skew = 40; // Torn's clock is 40 seconds ahead of this device
    await page.waitForTimeout(1500);
    check(api.calls.length === 0, 'no API call before you do anything');
    await openDrawer(page);
    await shot(page, '01-empty');
    await saveKey(page);
    check(api.calls.length === 1 && api.calls[0].auth === 'ApiKey ' + KEY && !api.calls[0].key, 'key goes in the header, not the address', api.calls);
    api.player(700, 'Hospital', { until: now() + 40 + 19, description: 'In hospital for 19 secs', name: '<img src=x onerror=alert(1)>Rin' });
    api.player(701, 'Okay', { activity: 'Online' });
    api.player(702, 'Traveling', { description: 'Traveling to Mexico', activity: 'Idle' });
    await addTarget(page, 700, '<b onclick=x>RR</b> winner', 'RR');
    await addTarget(page, 'https://www.torn.com/profiles.php?XID=701', 'Poker table', 'Poker');
    await addTarget(page, 702, '', 'Other');
    await row(page, 702).locator('text=Traveling to Mexico').waitFor();
    await row(page, 701).locator('text=Online').waitFor();
    await page.waitForTimeout(400);
    const clock = await row(page, 700).locator('.clock').textContent();
    check(/^00:1[5-9]$/.test(clock), 'hospital countdown is right although the device clock is 40s off', clock);
    check(await row(page, 701).locator('.state b').textContent() === 'Online', 'a free target shows Online');
    check(await row(page, 702).locator('.state b').textContent() === 'Traveling to Mexico', 'a travelling target shows where');
    check(await page.evaluate(() => document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.target img, .target b[onclick]').length) === 0, 'names and notes never become HTML');
    check(await row(page, 700).locator('a:has-text("Attack")').getAttribute('href') === 'https://www.torn.com/loader.php?sid=attack&user2ID=700', 'Attack link');
    const seen = await row(page, 700).boundingBox();
    check(seen.y + 60 <= 844, 'three countdowns are in view on the phone without scrolling', seen);
    await shot(page, '02-targets');
    await page.waitForSelector('.toast:has-text("leaves hospital in")', { timeout: 8000 });
    const toast = await page.locator('.toast span').first().textContent();
    check(/leaves hospital in 1[45] seconds/.test(toast), 'alert appears 15 seconds before release', toast);
    await shot(page, '03-alert');
    const before = profileCalls(api).length;
    await page.waitForTimeout(3000);
    check(await toastCount(page) === 1, 'the alert appears once');
    check(profileCalls(api).length === before, 'automatic checks are off by default');
    // Status change on a later check
    await page.waitForTimeout(8000);
    api.player(701, 'Hospital', { until: now() + 40 + 3000 });
    await page.click('button:has-text("Check all now")');
    await page.waitForSelector('.toast:has-text("changed from Online to Hospital")');
    check(true, 'alert when a target changes status');
    // Remove and undo
    await row(page, 702).locator('text=Remove').click();
    check(await row(page, 702).count() === 0, 'remove');
    await page.click('text=Undo');
    check(await row(page, 702).count() === 1 && /\[702\]/.test(await page.locator('.target').first().textContent()), 'undo puts the target back in its place');
    await addTarget(page, 701);
    check(/already watching/.test(await page.locator('.message').textContent()), 'no duplicates');
    check(await page.evaluate(() => { const r = document.querySelector('#mugdesk-host').shadowRoot; return r.activeElement === null || r.activeElement.tagName !== 'BODY'; }), 'focus stays in the drawer');
    await page.fill('input[placeholder="ID or profile link"]', 'nonsense'); await page.click('text=Add target');
    check(/Enter a player ID/.test(await page.locator('.message').textContent()), 'bad ID is explained');
    await addTarget(page, 799);
    await row(page, 799).locator('text=No player has this ID').waitFor();
    check(true, 'unknown player is marked');
    await openForm(page); await page.click('text=Players on this page');
    check(await page.locator('.picks button').count() === 2, 'players on this page are offered');
    await addTarget(page, 601); await addTarget(page, 602); await openForm(page); await page.click('text=Players on this page');
    check(/already added every player/.test(await message(page)), 'and when they are all yours already, it says that', await message(page));
    check(errors.length === 0 && outside.length === 0, 'no errors, no request to any other site', { errors, outside });
  },

  async 'automatic checks'(browser) {
    const { page, api, errors } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 14 });
    await addTarget(page, 700);
    await row(page, 700).locator('text=Hospital').waitFor();
    await page.selectOption('select[aria-label="Check targets automatically"]', '30');
    api.player(700, 'Okay', { activity: 'Idle' });
    const t0 = Date.now(), n = profileCalls(api).length;
    await page.waitForFunction(() => /Idle/.test(document.querySelector('#mugdesk-host').shadowRoot.querySelector('.state').textContent), null, { timeout: 25000 });
    check(Date.now() - t0 < 19000 && profileCalls(api).length === n + 1, 'one extra check right after the timer ends', { ms: Date.now() - t0, calls: profileCalls(api).length - n });
    await setHidden(page, true);
    const hiddenAt = profileCalls(api).length;
    await page.waitForTimeout(33000);
    check(profileCalls(api).length === hiddenAt, 'no checks while the tab is hidden');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'API errors and the call limit'(browser) {
    const { page, api, errors } = await open(browser, 'gm');
    await openDrawer(page);
    api.error = 2;
    await tab(page, 'Settings'); await page.fill('input[type=password]', KEY); await page.click('text=Save key');
    await page.waitForSelector('.message:has-text("did not accept this API key")');
    const n = api.calls.length;
    await addTarget(page, 700);
    await page.selectOption('select[aria-label="Check targets automatically"]', '30');
    await page.waitForTimeout(3000);
    check(n === 1 && api.calls.length === 1, 'a rejected key is not tried again and again', api.calls.length);
    await shot(page, '04-bad-key');
    api.error = null; await saveKey(page);
    api.error = 5; await tab(page, 'Targets'); await page.waitForTimeout(2500);
    const m = api.calls.length; await page.waitForTimeout(3000);
    check(api.calls.length === m, 'pauses after a rate limit reply', [m, api.calls.length]);
    // 20 targets, pressed over and over
    api.error = null;
    for (let i = 0; i < 20; i++) api.player(800 + i, 'Okay');
    await page.evaluate(() => {
      const put = (k, v) => localStorage.setItem('GM:mugdesk:' + k, JSON.stringify(v));
      put('pause', {}); localStorage.removeItem('mugdesk:calls'); put('settings', { interval: 0 });
      put('targets', Array.from({ length: 20 }, (_, i) => ({ id: String(800 + i), note: '', source: 'Other' })));
    });
    await page.waitForTimeout(1200);
    const start = api.calls.length;
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => localStorage.setItem('GM:mugdesk:snaps', '{}'));
      await page.waitForFunction(() => { const b = [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('button')].find((x) => /Check all now/.test(x.textContent)); return b && !b.disabled; }, null, { timeout: 4000 }).catch(() => {});
      await page.click('button:has-text("Check all now")', { timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(600);
    }
    await page.waitForTimeout(4000);
    check(api.calls.length - start === 40, 'never more than 40 calls in a minute', api.calls.length - start);
    check(errors.length === 0, 'no errors', errors);
  },

  async 'two tabs announce a release once'(browser) {
    const a = await open(browser, 'gm');
    await openDrawer(a.page); await saveKey(a.page);
    a.api.player(700, 'Hospital', { until: now() + 18 });
    await addTarget(a.page, 700); await row(a.page, 700).locator('text=Hospital').waitFor();
    const b = await open(browser, 'gm', { context: a.context, api: a.api });
    await b.page.waitForTimeout(6000);
    const count = await toastCount(a.page) + await toastCount(b.page);
    check(count === 1, 'one alert across two tabs', count);
  },

  async 'background tab'(browser) {
    const { page, api, errors } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 22 });
    await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await setHidden(page, true);
    await page.waitForTimeout(3000);
    check(await toastCount(page) === 0, 'a background tab does not warn too early while its timers run normally');
    await page.waitForFunction(() => document.querySelector('#mugdesk-host').shadowRoot.querySelector('.toast:not(.quiet)'), null, { timeout: 7000 });
    const text = await page.locator('.toast:not(.quiet) span').textContent();
    check(/in 1[45] seconds/.test(text), 'and warns at 15 seconds', text);
    await page.waitForTimeout(23000); // longer than an alert stays up
    check(await toastCount(page) === 1, 'the alert waits for you to come back');
    await setHidden(page, false);
    await page.waitForTimeout(300);
    check(/should be out of hospital now/.test(await page.locator('.toast:not(.quiet) span').textContent()), 'and is up to date when you do');
    // A silent tab got there first: this one can play sound, so it still rings
    api.player(701, 'Hospital', { until: now() + 21 }); await addTarget(page, 701); await row(page, 701).locator('text=Hospital').waitFor();
    await page.evaluate((until) => localStorage.setItem('mugdesk:alerted', JSON.stringify({ 701: { until, seen: false, heard: false } })), api.players[701].until);
    await setHidden(page, true); await page.waitForTimeout(9000);
    check(await page.locator('.toast:has-text("Player701")').count() === 1, 'a tab with sound still rings when a silent one announced first');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'background tab with slowed timers'(browser) {
    const { page, api } = await open(browser, 'gm');
    await page.evaluate(() => { window.Worker = function () { setTimeout(() => this.onerror && this.onerror(new Event('error')), 20); this.terminate = () => {}; }; });
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 60 });
    await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await setHidden(page, true);
    await page.waitForTimeout(4500);
    const text = await page.locator('.toast:not(.quiet) span').textContent();
    check(/leaves hospital in (60|5\d) seconds/.test(text), 'warns early, with the true time left', text);
    // A tab you are looking at takes over
    await page.evaluate(() => {
      const show = () => localStorage.setItem('mugdesk:showing', String(Date.now()));
      show(); window.__other = setInterval(show, 200);
    });
    await page.click('text=Dismiss');
    await page.evaluate(() => { localStorage.removeItem('mugdesk:alerted'); });
    await page.waitForTimeout(3000);
    check(await toastCount(page) === 0, 'stays quiet while another tab is showing');
    await page.evaluate(() => clearInterval(window.__other));
    await page.waitForTimeout(4500);
    check(await toastCount(page) === 1, 'and takes over again once that tab is gone');
  },

  async 'alerts keep out of the way'(browser) {
    const { page, api, errors } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    for (const id of [701, 702, 703, 704]) { api.player(id, 'Okay', { activity: 'Online' }); await addTarget(page, id); await row(page, id).locator('text=Online').waitFor(); }
    api.player(700, 'Hospital', { until: now() + 23 });
    await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await tab(page, 'Targets'); await page.click('text=Close');
    await page.waitForSelector('.toast:has-text("leaves hospital in")', { timeout: 12000 });
    for (const id of [701, 702, 703, 704]) api.player(id, 'Okay', { activity: 'Idle' });
    await page.waitForTimeout(400); // let it finish sliding in
    const attack = page.locator('.toast:not(.quiet) a'), before = await attack.boundingBox();
    await openDrawer(page); await page.waitForTimeout(2500); await page.click('button:has-text("Check all now")').catch(() => {});
    await page.waitForSelector('.quiet:has-text("and 3 more")', { timeout: 6000 });
    await page.click('text=Close');
    const after = await attack.boundingBox();
    check(await page.locator('.toast:has-text("Player700")').count() === 1 && after && Math.abs(after.y - before.y) < 1, 'status changes do not push out or move the release alert', { before, after });
    await shot(page, '11-alerts');
    const spots = await page.evaluate(() => { const r = [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not(.gone):not([hidden])')].map((n) => n.getBoundingClientRect());
      return { top: Math.min(...r.map((b) => b.top)), through: r.every((b) => document.elementFromPoint(b.left + 20, b.top + b.height / 2).id !== 'mugdesk-host') }; });
    check(spots.top > 844 / 2 && spots.through, 'alerts stay in the lower half and taps pass through them', spots);
    await openDrawer(page);
    await row(page, 700).locator('text=Remove').click();
    check(await toastCount(page) === 0, 'removing a target removes its alert');
    await page.click('text=Undo'); await page.waitForTimeout(2200);
    check(await toastCount(page) === 0, 'undo does not repeat the alert');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'many alerts at once'(browser) {
    for (const [width, height, places] of [[390, 844, 3], [390, 664, 3], [320, 568, 2], [844, 390, 1]]) {
      const { page, api, errors } = await open(browser, 'gm', { width, height, scale: 1 });
      const ids = [700, 701, 702, 703, 704, 705, 706, 707];
      ids.forEach((id) => api.player(id, 'Okay', { activity: 'Online' }));
      await openDrawer(page); await saveKey(page);
      await page.evaluate(([ids, t]) => {
        localStorage.setItem('GM:mugdesk:targets', JSON.stringify(ids.map((id) => ({ id: String(id), note: '', source: 'RR' }))));
        localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(Object.fromEntries(ids.map((id) => [id, { id: String(id), name: 'Player' + id, state: 'Hospital', description: '', until: t - 9000, activity: 'Offline', fetchedAt: t - 10800 }]))));
      }, [ids, now()]);
      await tab(page, 'Targets'); await page.click('button:has-text("Check all now")');
      await page.waitForSelector(`.quiet:has-text("and ${7 - places} more")`); await page.waitForTimeout(300);
      const a = await liveAlerts(page), drawer = await page.locator('.drawer').boundingBox();
      check(a.length === places && a.every((x) => x.top >= 0 && x.bottom <= drawer.y + 1) && drawer.height > 200 && (await page.locator('.quiet').boundingBox()).y >= 0, `${width}x${height}: eight targets freed at once, ${places} alerts, the rest counted, all on screen`, { a, drawer });
      const cut = await page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not(.quiet) span')].filter((n) => n.scrollHeight > n.clientHeight + 1).map((n) => n.textContent));
      if (width >= 390) check(cut.length === 0, `${width}x${height}: no alert text is cut off`, cut);
      check(await page.locator('.announcer div').count() >= 3 && errors.length === 0, `${width}x${height}: each is announced to screen readers`);
      if (height === 844) await shot(page, '12-many-alerts');
    }
  },

  async 'alerts never move'(browser) {
    const buttons = (page) => page.evaluate(() => Object.fromEntries([...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not(.quiet) a')].map((n) => [n.href.split('=').pop(), Math.round(n.getBoundingClientRect().top)])));
    // Records where each Attack button is, several times a second. Returns the places each one was seen at.
    const follow = async (page, ms) => {
      const seen = {}, end = Date.now() + ms;
      while (Date.now() < end) { for (const [id, y] of Object.entries(await buttons(page))) (seen[id] = seen[id] || new Set()).add(y); await page.waitForTimeout(120); }
      return Object.fromEntries(Object.entries(seen).map(([id, set]) => [id, [...set]]));
    };
    await Promise.all([[375, 553], [360, 640], [740, 360], [640, 360]].map(async ([width, height]) => {
      const { page, api } = await open(browser, 'gm', { width, height, scale: 1, still: true });
      await openDrawer(page); await saveKey(page);
      [700, 701, 702].forEach((id) => api.player(id, 'Okay', { activity: 'Online' })); api.player(703, 'Traveling', { activity: 'Offline' });
      await seed(page, [700, 701, 702, 703], -9000, 10800);
      await tab(page, 'Targets'); await page.click('button:has-text("Check all now")');
      await page.waitForSelector('.quiet:not([hidden])');
      const seen = await follow(page, 9000);
      check(Object.keys(seen).length >= 1 && Object.values(seen).every((y) => y.length === 1), `${width}x${height}: when the line above comes and goes`, seen);
      // Three releases, four seconds apart
      await page.click('text=Close'); await page.waitForTimeout(12500);
      const t = now();
      [710, 711, 712].forEach((id, i) => api.player(id, 'Hospital', { until: t + 17 + i * 4 }));
      await seed(page, [710, 711, 712], 17, 0, 4, t);
      await openDrawer(page);
      const later = await follow(page, 14000);
      check(Object.keys(later).length >= 1 && Object.values(later).every((y) => y.length === 1), `${width}x${height}: when more releases follow`, later);
    }));
  },

  async 'which alerts get a place'(browser) {
    await Promise.all([
      (async () => { // away for half an hour
        const { page, errors } = await open(browser, 'gm');
        const t = now();
        await seed(page, [700, 701, 702, 703, 704], 18, 0, 2, t); await page.waitForTimeout(1200);
        await setHidden(page, true); await page.waitForTimeout(12000);
        await shiftClock(page, 1800); await setHidden(page, false); await page.waitForTimeout(300);
        const line = await page.locator('.quiet').textContent();
        check(/should have left hospital \d+m ago, and 1 more$/.test(line), 'back after half an hour: the line is up to date and counts right', line);
        check((await liveAlerts(page)).length === 3 && errors.length === 0, 'and three alerts show', errors);
      })(),
      (async () => { // opening Torn after several releases
        const { page } = await open(browser, 'gm');
        const t = now();
        await seed(page, [701, 702, 703, 704, 705], -3000, 4000, 600, t); await page.waitForTimeout(1300);
        const names = (await liveAlerts(page)).map((a) => a.text.slice(0, 9)).sort();
        check(names.join() === 'Player703,Player704,Player705', 'the latest releases come first', names);
        await page.locator('.toast:has-text("Player705") >> text=Dismiss').click(); await page.waitForTimeout(200);
        check(await page.locator('.slot .toast:has-text("Player702")').count() === 1, 'dismissing one lets the next take its place');
      })(),
      (async () => { // three about to leave, one long gone
        const { page } = await open(browser, 'gm');
        const t = now();
        await page.evaluate(() => localStorage.clear());
        await seed(page, [700, 701, 702], 13, 0, 1, t, [[703, -2400]]);
        await page.waitForTimeout(1300);
        const a = (await liveAlerts(page)).map((x) => x.text);
        check(a.length === 3 && a.every((x) => /leaves hospital in/.test(x)) && /^Player703 should have left/.test(await page.locator('.quiet').textContent()), 'an old release never replaces one about to happen', a);
      })(),
    ]);
  },

  async 'one place, two targets'(browser) {
    // A phone held sideways has one place. Records whose button is there, and what it says.
    const watch = async (page, ms) => {
      const seen = [], end = Date.now() + ms;
      while (Date.now() < end) {
        const a = (await liveAlerts(page))[0], text = a ? a.text.replace(/\d+ seconds?/, 'N') : 'none';
        if (seen[seen.length - 1] !== text) seen.push(text);
        await page.waitForTimeout(150);
      }
      return seen;
    };
    const free = 'Player700 changed from Hospital to Online';
    await Promise.all([[4, 'already waiting'], [20, 'arriving later']].map(async ([gap, name]) => {
      const { page, api, errors } = await open(browser, 'gm', { width: 844, height: 390, scale: 1 });
      await openDrawer(page); await saveKey(page); await page.click('text=Close');
      const t = now();
      api.player(700, 'Okay', { activity: 'Online' }); api.player(701, 'Hospital', { until: t + 17 + gap });
      await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:settings') || '{}'); s.interval = 120; localStorage.setItem('GM:mugdesk:settings', JSON.stringify(s)); });
      await seed(page, [700, 701], 17, 0, gap, t);
      const seen = await watch(page, 41000);
      const at = seen.indexOf(free), next = seen.findIndex((x) => x.startsWith('Player701'));
      check(at > 0 && next > at && !seen.slice(next).some((x) => x.startsWith('Player700')), `${name}: a target just freed keeps the button until its alert ends`, seen);
      check(errors.length === 0, `${name}: no errors`, errors);
    }));
    const { page } = await open(browser, 'gm', { width: 844, height: 390, scale: 1 });
    await seed(page, [700, 701], 16, 0, 1);
    await page.waitForSelector('.slot .toast:has-text("Player701")', { timeout: 30000 }); await page.waitForTimeout(10000);
    check(await page.locator('.slot .toast:has-text("Player701")').count() === 1, 'the one that waited then gets its full time');
  },

  async 'the line above after switching tabs'(browser) {
    const { page, api } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Okay', { activity: 'Online' }); await addTarget(page, 700); await row(page, 700).locator('text=Online').waitFor();
    await page.waitForTimeout(10500); api.player(700, 'Okay', { activity: 'Idle' });
    await page.click('button:has-text("Check all now")'); await page.waitForSelector('.quiet:has-text("Online to Idle")'); await page.click('text=Close');
    await setHidden(page, true); await page.waitForTimeout(2000); await setHidden(page, false); await page.waitForTimeout(200);
    check(await page.locator('.quiet').isVisible(), 'news from just before is still there when you return');
    await page.waitForTimeout(7500);
    check(!(await page.locator('.quiet').isVisible()), 'and clears by itself');
  },

  async 'coming online in hospital'(browser) {
    const { page, api } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 3000, activity: 'Offline' }); await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await page.waitForTimeout(10500); api.player(700, 'Hospital', { until: api.players[700].until, activity: 'Online' });
    await page.click('button:has-text("Check all now")');
    await page.waitForSelector('.quiet:has-text("Player700 changed from Offline to Online, still in hospital")', { timeout: 4000 });
    check(true, 'a hospital target coming online is announced');
  },

  async 'long name on a small phone'(browser) {
    const { page, api } = await open(browser, 'gm', { width: 320, height: 568, scale: 1 });
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 17, name: 'Wmabcdefghijklm' }); await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await page.waitForSelector('.toast:has-text("leaves hospital in")', { timeout: 8000 });
    const fits = () => page.locator('.toast:not(.quiet) span').evaluate((n) => n.scrollHeight <= n.clientHeight + 1 && n.textContent);
    check(/Wmabcdefghijklm leaves hospital in \d+ seconds/.test(await fits()), 'the seconds are readable with the longest name', await fits());
    await page.waitForSelector('.toast:has-text("should be out")', { timeout: 17000 });
    check(await fits() !== false, 'and so is the release');
  },

  async 'coming back'(browser) {
    const { page, api, errors } = await open(browser, 'pda');
    await openDrawer(page);
    api.player(700, 'Hospital', { until: now() + 100 });
    await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor(); await page.click('text=Close');
    await setHidden(page, true); await shiftClock(page, 640); await setHidden(page, false);
    await page.waitForTimeout(300);
    check(/should have left hospital 9m ago/.test(await page.locator('.toast:not(.quiet) span').textContent()), 'away for ten minutes: the release is still announced');
    await openDrawer(page);
    api.player(700, 'Okay', { activity: 'Online' }); await page.click('button:has-text("Check all now")');
    await page.waitForSelector('.toast:has-text("changed from Hospital to Online")');
    api.player(700, 'Hospital', { until: now() + 640 + 3000 }); await page.waitForTimeout(10500); await page.click('button:has-text("Check all now")');
    await page.waitForSelector('.quiet:has-text("to Hospital")');
    check(await toastCount(page) === 0, 'an alert with an Attack button goes once the target is back in hospital');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'release with the drawer open'(browser) {
    const { page, api } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 17 }); await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await page.waitForSelector('.toast:has-text("leaves hospital in")', { timeout: 8000 });
    const top = () => page.locator('.toast:not(.quiet) a').boundingBox().then((b) => b.y);
    await page.waitForTimeout(400); // let it finish sliding in
    const before = await top();
    await page.waitForSelector('.toast:has-text("should be out")', { timeout: 17000 }); await page.waitForTimeout(1200);
    check(await top() === before, 'the Attack button does not move at the moment of release', [before, await top()]);
  },

  async 'two windows share the work'(browser) {
    const a = await open(browser, 'gm');
    await openDrawer(a.page); await saveKey(a.page);
    const b = await open(browser, 'gm', { context: a.context, api: a.api });
    a.api.delay = 600;
    for (const id of [700, 701, 702, 703, 704, 705]) a.api.player(id, 'Okay');
    await a.page.evaluate(() => {
      localStorage.setItem('GM:mugdesk:targets', JSON.stringify([700, 701, 702, 703, 704, 705].map((id) => ({ id: String(id), note: '', source: 'RR' }))));
      localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ interval: 60 }));
    });
    await a.page.waitForTimeout(9000);
    const n = profileCalls(a.api).length;
    check(n === 6 && b.errors.length === 0, 'six targets take six calls, not twelve', n);
  },

  async 'storage really full'(browser) {
    await Promise.all(['gm-own', 'plain', 'pda'].map(async (mode) => {
      const { page, api, errors } = await open(browser, mode);
      await openDrawer(page); await saveKey(page);
      const ids = [700, 701, 702, 703, 704, 705, 706, 707];
      ids.forEach((id) => api.player(id, 'Okay', { activity: 'Online' }));
      for (const id of ids) await addTarget(page, id);
      await row(page, 707).locator('text=Online').waitFor(); await page.waitForTimeout(500);
      await page.evaluate(() => { ['calls', 'tried'].forEach((k) => localStorage.removeItem('mugdesk:' + k)); });
      await fillStorage(page);
      for (const id of ids) api.player(id, 'Hospital', { until: now() + 9000, description: 'In hospital for 2 hrs 30 mins, much longer than before' });
      await page.waitForTimeout(10500);
      const n = api.calls.length;
      await page.selectOption('select[aria-label="Check targets automatically"]', '30');
      await page.click('button:has-text("Check all now")'); await page.waitForTimeout(2500);
      check(/storage on this device is full/.test(await message(page)) && /Delete old mugs/.test(await message(page)) === (mode !== 'gm-own'), mode + ': says storage is full, with advice that fits', await message(page));
      await page.click('text=Close'); await openDrawer(page);
      check(/storage on this device is full/.test(await message(page)) && await page.locator('.message').isVisible(), mode + ': and says so again when reopened');
      const m = api.calls.length;
      await page.waitForTimeout(3500);
      check(m - n <= 9 && api.calls.length === m, mode + ': and automatic checks do stop', [n, m, api.calls.length]);
      if (mode !== 'gm-own') {
        await tab(page, 'Calculator');
        await page.fill('label:has-text("Masterful Looting") input', '10'); await page.fill('label:has-text("Plunder weapon") input', '50'); await page.fill('label:has-text("Cash they may") input', '10m');
        check(await page.locator('.yield strong').textContent() === '$1,000,000 to $2,000,000', mode + ': the calculator uses what is in the boxes', await page.locator('.yield strong').textContent());
        await tab(page, 'Targets'); await page.waitForTimeout(3000);
      }
      await freeStorage(page);
      await page.click('button:has-text("Check all now")'); await page.waitForTimeout(1500);
      check(!/storage on this device is full/.test(await message(page)) || !(await page.locator('.message').isVisible()), mode + ': the message goes once there is room', await message(page));
      check(errors.length === 0, mode + ': no errors', errors);
    }));
  },

  async 'call limit across page loads with full storage'(browser) {
    const { page, api, install } = await open(browser, 'plain');
    await openDrawer(page); await saveKey(page);
    const ids = Array.from({ length: 20 }, (_, i) => 800 + i); ids.forEach((id) => api.player(id, 'Okay'));
    await page.evaluate((ids) => { localStorage.setItem('mugdesk:targets', JSON.stringify(ids.map((id) => ({ id: String(id), note: '', source: 'RR' })))); ['calls', 'tried', 'snaps'].forEach((k) => localStorage.removeItem('mugdesk:' + k)); }, ids);
    await fillStorage(page);
    const n = api.calls.length;
    for (let i = 0; i < 4; i++) {
      await page.reload(); await page.evaluate(() => { const u = JSON.parse(sessionStorage.getItem('mugdesk:unsaved') || '{}'); delete u.snaps; delete u.tried; if (Object.keys(u).length) sessionStorage.setItem('mugdesk:unsaved', JSON.stringify(u)); });
      await install(); await openDrawer(page); await page.click('button:has-text("Check all now")'); await page.waitForTimeout(2000);
    }
    check(api.calls.length - n <= 40, 'still 40 calls a minute at most', api.calls.length - n);
  },

  async 'pause after a clock change'(browser) {
    const { page, api } = await open(browser, 'gm');
    await openDrawer(page); await saveKey(page); api.player(700, 'Okay', { activity: 'Online' });
    await shiftClock(page, 10800); api.error = 9; await addTarget(page, 700); await page.waitForSelector('.message:has-text("switched off")');
    api.error = null; await shiftClock(page, -10800); await page.waitForTimeout(1200);
    await page.click('button:has-text("Check all now")');
    await row(page, 700).locator('text=Online').waitFor({ timeout: 4000 });
    check(true, 'a pause does not outlive a clock that was put back');
  },

  async 'full storage'(browser) {
    await Promise.all(['pda', 'plain'].map(async (mode) => {
      const { page, api, errors, install } = await open(browser, mode);
      api.player(700, 'Okay', { activity: 'Online' }); api.player(701, 'Okay', { activity: 'Online' });
      await openDrawer(page); await saveKey(page); await addTarget(page, 700); await row(page, 700).locator('text=Online').waitFor();
      await page.selectOption('select[aria-label="Check targets automatically"]', '30');
      // Like Torn PDA: a save that does not fit fails without an error. Plain browsers throw.
      await page.reload();
      await page.evaluate((mode) => { Storage.prototype.setItem = () => { if (mode === 'plain') throw new DOMException('full', 'QuotaExceededError'); }; ['snaps', 'tried'].forEach((k) => localStorage.removeItem('mugdesk:' + k)); }, mode);
      const n = api.calls.length;
      await install(); await openDrawer(page);
      await page.waitForTimeout(5000);
      check(api.calls.length - n === 1, mode + ': automatic checks stop instead of repeating', api.calls.length - n);
      check(/storage on this device is full/.test(await page.locator('.message').textContent()), mode + ': and it says why');
      await openForm(page); await page.fill('input[placeholder="ID or profile link"]', '701'); await page.click('text=Add target');
      check(/would not save the target/.test(await page.locator('.message').textContent()), mode + ': a target that was not saved is not called added');
      await tab(page, 'Mug log'); await page.fill('input[placeholder="Name or ID"]', 'Avery'); await page.fill('input[placeholder="1,250,000"]', '5m'); await page.click('button.strong:has-text("Log mug") >> visible=true');
      check(/would not save the mug/.test(await page.locator('.message').textContent()) && await page.inputValue('input[placeholder="1,250,000"]') === '5m', mode + ': a mug that was not saved keeps what you typed');
      api.error = 5; await tab(page, 'Targets'); await page.waitForTimeout(6000); await page.click('button:has-text("Check all now")'); await page.waitForTimeout(800);
      const m = api.calls.length;
      for (let i = 0; i < 4; i++) { await page.locator('.bar button').nth(1).click(); await page.waitForTimeout(300); } // Stop, Check all now, Stop, ...
      check(api.calls.length === m, mode + ': still backs off after a rate limit reply', api.calls.length - m);
      check(errors.length === 0, mode + ': no errors', errors);
    }));
  },

  async 'clock and key details'(browser) {
    const { page, api, errors } = await open(browser, 'gm');
    await openDrawer(page);
    // Two keys saved in quick succession: the answer must be about the second
    api.delay = 1200; api.badKey = 'x'.repeat(16);
    await tab(page, 'Settings'); await page.fill('input[type=password]', KEY); await page.click('text=Save key'); await page.waitForTimeout(300);
    await page.fill('input[type=password]', api.badKey); await page.click('text=Save key');
    await page.waitForFunction(() => !/Testing/.test(document.querySelector('#mugdesk-host').shadowRoot.querySelector('.message').textContent)); await page.waitForTimeout(1500);
    check(/did not accept/.test(await page.locator('.message').textContent()), 'the result shown belongs to the key you saved last', await page.locator('.message').textContent());
    api.delay = 0; await saveKey(page);
    // The device clock is corrected by 40 seconds while the page is open
    api.player(700, 'Hospital', { until: now() + 600 }); await addTarget(page, 700); await row(page, 700).locator('text=Hospital').waitFor();
    await shiftClock(page, 40); await page.waitForTimeout(10500);
    await page.click('button:has-text("Check all now")'); await page.waitForTimeout(1500);
    const [m, s] = (await row(page, 700).locator('.clock').textContent()).split(':').map(Number);
    const real = api.players[700].until - now();
    check(Math.abs(m * 60 + s - real) <= 2, 'the countdown recovers when the device clock jumps', { shown: m * 60 + s, real });
    // Midnight in Torn
    await tab(page, 'Mug log'); await page.fill('input[placeholder="Name or ID"]', 'Avery'); await page.fill('input[placeholder="1,250,000"]', '5m'); await page.click('button.strong:has-text("Log mug") >> visible=true');
    const today = () => page.locator('table >> visible=true').innerText().then((t) => /Today\s+(\d+)/.exec(t)[1]);
    check(await today() === '1', 'today counts the mug');
    await shiftClock(page, 86400); await page.waitForTimeout(1500);
    check(await today() === '0', 'today starts again at midnight with the log open');
    // Sound switched off
    await tab(page, 'Settings'); await page.click('label:has-text("Sound and vibration")'); await page.click('text=Test sound');
    check(/Sound is off/.test(await page.locator('.message').textContent()), 'Test sound says when sound is off');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'Item Market, harder pages'(browser) {
    const market = 'https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=1';
    const { page, errors } = await open(browser, 'gm', { url: market });
    const rows = [1, 2, 3, 4, 5].map((i) => listing(510 + i, 1000 * i, 1)).join('');
    // Another script changes text on the page all the time
    await page.evaluate(() => { const t = document.createElement('i'); document.body.append(t); setInterval(() => { t.textContent = String(performance.now()); }, 40); });
    const moved = await page.evaluate((html) => new Promise((done) => {
      const list = document.querySelector('#list'); list.innerHTML = html;
      const at = () => [...list.querySelectorAll('.buy')].map((b) => Math.round(b.getBoundingClientRect().top)).join();
      requestAnimationFrame(() => { const first = at(); setTimeout(() => done({ first, later: at(), strips: list.querySelectorAll('.mugdesk-strip').length }), 600); });
    }), rows);
    check(moved.first === moved.later && moved.strips === 5, 'Buy buttons do not move after the listings appear', moved);
    await page.evaluate(() => { document.querySelector('.price___cF9').firstChild.data = '$900,000,000'; }); await page.waitForTimeout(500);
    check(await page.evaluate(() => document.querySelector('#list > li').hasAttribute('data-mugdesk-high')), 'keeps up on a busy page');
    // Full watchlist
    await page.evaluate(() => localStorage.setItem('GM:mugdesk:targets', JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ id: String(800 + i), note: '', source: 'Other' })))));
    await page.locator('#list > li').nth(1).locator('text=Watch seller').click(); await page.waitForTimeout(1200);
    check(await page.locator('.quiet:has-text("up to 20 targets")').isVisible(), 'a full list is explained, and stays on screen');
    // Rows that cannot grow
    const tight = await page.evaluate((html) => new Promise((done) => {
      const list = document.querySelector('#list'); list.innerHTML = html; list.querySelectorAll('li').forEach((li) => { li.style.height = '44px'; });
      setTimeout(() => done([...list.querySelectorAll('.buy')].every((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; })), 500);
    }), rows);
    check(tight, 'never covers a Buy button when a row has no room');
    // Price and quantity inside one box
    const text = await page.evaluate(() => new Promise((done) => {
      const list = document.querySelector('#list');
      list.innerHTML = '<li class="rowWrapper___Rt1"><div class="sellerRow___Pa2" style="display:block;height:auto"><a href="/profiles.php?XID=900">S</a><div class="priceWrap___x"><div class="price___x">$950</div><div class="available___x">120 available</div></div></div></li>';
      setTimeout(() => done(list.firstChild.hasAttribute('data-mugdesk-high')), 500);
    }));
    check(text === false, 'does not run a price and a quantity together');
    // Other scripts put their own figures inside Torn's price cell
    const labels = await page.evaluate((html) => new Promise((done) => {
      const list = document.querySelector('#list'); list.innerHTML = html;
      [...list.querySelectorAll('.price___cF9')].forEach((c, i) => { const b = document.createElement('div'); b.className = i ? 'price-indicators-row' : 'tms-underprice'; b.textContent = i ? '120%' : '($778,600,000)'; c.append(b); });
      setTimeout(() => done([...list.querySelectorAll('.mugdesk-strip span')].map((n) => n.textContent)), 700);
    }), listing(910, 850000000, 1) + listing(911, 52000000, 1));
    check(labels.join('|') === '$850m|$52m', 'reads Torn\'s price, not another script\'s badge', labels);
    check(errors.length === 0, 'no errors', errors);
  },

  async 'Item Market'(browser) {
    const { page, api, errors, outside } = await open(browser, 'gm', { url: 'https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=1' });
    await page.waitForTimeout(500);
    const state = () => page.evaluate(() => [...document.querySelectorAll('#list > li')].map((li) => {
      const s = li.querySelector('.mugdesk-strip'); const b = s && s.querySelector('button');
      return { high: li.hasAttribute('data-mugdesk-high'), strips: li.querySelectorAll('.mugdesk-strip').length, text: s ? s.firstElementChild.textContent : null, button: b && b.style.display !== 'none' ? b.textContent : null };
    }));
    let s = await state();
    check(s[0].high && !s[1].high && s[2].high && s[3].high, 'highlights $50m and up, counting the whole stack', s);
    check(s[0].button === 'Watch seller' && s[1].button === 'Watch seller' && s[2].button === null, 'Watch seller on named sellers only', s);
    check(/anonymous/.test(s[2].text) && /\$60m for 2/.test(s[3].text), 'says anonymous, and shows the stack total', [s[2].text, s[3].text]);
    check(await page.evaluate(() => document.querySelector('#tile-high').hasAttribute('data-mugdesk-high') && !document.querySelector('#tile-low').hasAttribute('data-mugdesk-high')), 'outlines expensive item tiles');
    await shot(page, '05-market');
    await page.locator('#list > li').nth(0).locator('text=Watch seller').click();
    await page.waitForTimeout(300);
    let saved = await page.evaluate(() => JSON.parse(localStorage.getItem('GM:mugdesk:targets')));
    check(saved.length === 1 && saved[0].id === '501' && saved[0].source === 'Item Market' && saved[0].note === 'Selling Plushie Set, $850m', 'one tap adds the seller with a note', saved);
    check((await state())[0].button === 'Watching', 'the button then says Watching');
    // Torn reuses the same row for another seller
    await page.evaluate(() => {
      const li = document.querySelectorAll('#list > li')[0];
      li.querySelector('a').setAttribute('href', '/profiles.php?XID=777'); li.querySelector('.price___cF9').firstChild.data = '$1,500';
    });
    await page.waitForTimeout(500);
    s = await state();
    check(!s[0].high && s[0].button === 'Watch seller' && s[0].strips === 1, 'a reused row is read again', s[0]);
    await page.locator('#list > li').nth(0).locator('text=Watch seller').click();
    await page.waitForTimeout(300);
    saved = await page.evaluate(() => JSON.parse(localStorage.getItem('GM:mugdesk:targets')).map((t) => t.id));
    check(saved.join() === '777,501', 'and adds the new seller, not the old one', saved);
    // Quiet when nothing changes
    const writes = await page.evaluate(() => new Promise((done) => { let n = 0; const o = new MutationObserver((l) => { n += l.length; }); o.observe(document.querySelector('#item-market-root'), { childList: true, subtree: true, attributes: true, characterData: true }); setTimeout(() => done(n), 1500); }));
    check(writes === 0, 'no repeated page changes when the listings are still', writes);
    await openDrawer(page); await tab(page, 'Settings');
    check(/4 listings read, 2 highlighted, 1 from anonymous/.test(await page.locator('text=On this page:').textContent()), 'settings report what was read', await page.locator('text=On this page:').textContent());
    await page.fill('label:has-text("Highlight listings worth at least") input', '1b'); await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    check((await state()).every((x) => !x.high), 'the threshold can be changed');
    await page.click('label:has-text("Mark up Item Market")'); await page.waitForTimeout(400);
    check((await state()).every((x) => x.strips === 0), 'markup can be turned off');
    await page.click('label:has-text("Mark up Item Market")'); await page.evaluate(() => { location.hash = '#/addListing'; }); await page.waitForTimeout(400);
    check((await state()).every((x) => x.strips === 0), 'your own listing pages are left alone');
    check(api.calls.length === 0 && outside.length === 0 && errors.length === 0, 'the market helper makes no requests', { calls: api.calls.length, outside, errors });
  },

  async 'attack page stays clear'(browser) {
    const { page, errors } = await open(browser, 'gm', { url: 'https://www.torn.com/loader.php?sid=attack&user2ID=700' });
    const pill = await page.locator('.pill').evaluate((n) => ({ position: getComputedStyle(n).position, top: n.getBoundingClientRect().top + scrollY }));
    const fight = await page.locator('#fight').evaluate((n) => n.getBoundingClientRect().bottom + scrollY);
    check(pill.position === 'static' && pill.top >= fight, 'the button sits below the page, not over the fight', { pill, fight });
    await page.click('.pill');
    check(await page.inputValue('input[placeholder="ID or profile link"]') === '700', 'offers the player you are attacking');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'calculator and log'(browser) {
    const { page, errors } = await open(browser, 'gm');
    await openDrawer(page); await tab(page, 'Calculator');
    await page.fill('label:has-text("Cash they may") input', '10m');
    await page.fill('label:has-text("Masterful Looting") input', '10');
    await page.fill('label:has-text("Plunder weapon") input', '50');
    check(await page.locator('.yield strong').textContent() === '$1,000,000 to $2,000,000', '10m with full merits and 50% Plunder pays 1m to 2m', await page.locator('.yield').textContent());
    await shot(page, '06-calculator');
    await page.click('label:has-text("Clothing Store")');
    check(await page.locator('.yield strong').textContent() === '$250,000 to $500,000', 'Clothing Store cuts it by 75%');
    await tab(page, 'Mug log');
    const add = async (who, amount, source) => { await page.fill('input[placeholder="Name or ID"]', who); await page.fill('input[placeholder="1,250,000"]', amount); await page.selectOption('label:has-text("Found through") >> visible=true >> select', source); await page.click('button.strong:has-text("Log mug") >> visible=true'); };
    await add('Avery [601]', '5m', 'RR'); await add('Blake', '0', 'Poker');
    const totals = await page.locator('table >> visible=true').innerText();
    check(/Today\s+2\s+\$5m\s+\$100k/.test(totals) && /This week\s+2\s+\$5m/.test(totals) && /RR\s+1\s+\$5m\s+\$200k/.test(totals), 'daily, weekly and per-source totals', totals);
    await shot(page, '07-log');
    await page.locator('.mug', { hasText: 'Avery' }).locator('text=Delete').click();
    check(await page.locator('.mug').count() === 1, 'delete');
    await page.click('text=Undo');
    check(await page.locator('.mug').count() === 2, 'undo delete');
    await tab(page, 'Settings'); await shot(page, '08-settings');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'fits the phone, and survives a page load'(browser) {
    for (const width of [320, 390]) {
      const { page, api, install } = await open(browser, 'gm', { width, height: 700 });
      await openDrawer(page); await saveKey(page);
      api.player(700, 'Hospital', { until: now() + 5400, name: 'AVeryLongPlayerNam', description: 'In hospital for 1 hr 30 mins' });
      await addTarget(page, 700, 'Sold a plushie set at the market for a lot of money, came back twice', 'Item Market');
      await row(page, 700).locator('text=Hospital').waitFor();
      for (const t of ['Targets', 'Calculator', 'Mug log', 'Settings']) {
        await tab(page, t);
        const m = await page.evaluate(() => {
          const r = document.querySelector('#mugdesk-host').shadowRoot, b = r.querySelector('.body'), d = r.querySelector('.drawer').getBoundingClientRect();
          const small = [...r.querySelectorAll('.drawer button, .drawer a.btn, .drawer input:not([type=checkbox]), .drawer select')].filter((n) => n.offsetParent && n.getBoundingClientRect().height < 36).map((n) => n.textContent);
          const off = [...r.querySelectorAll('.drawer *')].filter((n) => n.offsetParent && n.getBoundingClientRect().right > innerWidth + 1).map((n) => n.className || n.tagName);
          return { sideways: b.scrollWidth > b.clientWidth, page: document.documentElement.scrollWidth > innerWidth, share: d.height / innerHeight, small, off };
        });
        check(!m.sideways && !m.page && m.share <= 0.65 && !m.small.length && !m.off.length, width + 'px ' + t + ' fits, leaves a third of the page free', m);
      }
      if (width === 390) {
        await page.reload(); await install();
        check(/^1:(30:00|29:\d\d)$/.test(await page.locator('.pill').textContent()), 'the pill shows the next release after a page load', await page.locator('.pill').textContent());
        const box = await page.locator('.pill').boundingBox();
        await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down(); await page.mouse.move(350, 200, { steps: 5 }); await page.mouse.up();
        const moved = await page.locator('.pill').boundingBox();
        check(moved.x + moved.width >= 389 && Math.abs(moved.y - 190) < 6 && await page.locator('.drawer').isHidden(), 'drag to the other edge, without opening', moved);
        await page.reload(); await install();
        check(Math.abs((await page.locator('.pill').boundingBox()).y - moved.y) < 2, 'position is remembered');
        await shot(page, '09-pill');
      }
    }
  },

  async 'Torn PDA'(browser) {
    const { page, api, errors } = await open(browser, 'pda');
    api.player(700, 'Okay', { activity: 'Online' });
    await openDrawer(page); await addTarget(page, 700);
    await row(page, 700).locator('text=Online').waitFor();
    check(api.calls.every((c) => c.auth === 'ApiKey ' + KEY && c.host === 'api.torn.com'), 'uses the PDA key with no setup');
    check(await page.evaluate((k) => !Object.keys(localStorage).some((n) => localStorage.getItem(n).includes(k)), KEY), 'the PDA key is not copied into storage');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'plain browser, no userscript functions'(browser) {
    const { page, api, errors, outside } = await open(browser, 'plain');
    api.player(700, 'Okay', { activity: 'Online' });
    await openDrawer(page); await saveKey(page); await addTarget(page, 700);
    await row(page, 700).locator('text=Online').waitFor();
    check(errors.length === 0 && outside.length === 0, 'works', { errors, outside });
  },

  async 'top traders: added by themselves'(browser) {
    const { page, api, errors, outside, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory;
    await page.waitForTimeout(1500);
    check(api.calls.length === 0, 'top traders: nothing is fetched without a key');
    await openDrawer(page);
    check(/Save an API key/.test(await page.locator('section[aria-label="Top traders"]').textContent()), 'top traders: says a key is needed');
    await saveKey(page);
    api.player(1003, 'Okay', { activity: 'Online', name: 'Shop1003' });
    await addTarget(page, 1003, 'mine', 'RR');
    await until(() => directoryCalls(api).length >= 6);
    await shot(page, '13-traders-loading');
    check(/step \d+ of 25/.test(await page.locator('section[aria-label="Top traders"]').textContent()), 'top traders: shows how far along it is');
    const before = directoryCalls(api).length;
    await page.reload(); await install(); // Torn opens a new page in the middle
    check(await until(async () => { const t = await saved(page, 'traders'); return t && t.list && t.list.length === 100; }), 'top traders: 100 players are added', (await saved(page, 'traders') || {}).list);
    const calls = directoryCalls(api), cats = calls.map((c) => new URL(c.url).searchParams.get('cat'));
    check(before >= 6 && calls.length >= 25 && calls.length <= 26 && new Set(cats).size === 25, 'top traders: opening another page carries on, in 25 calls', { before, total: calls.length, different: new Set(cats).size });
    check(cats.includes('Energy Drink') && cats.includes('Supply Pack'), 'category names with spaces arrive whole');
    await openDrawer(page);
    const ids = await traderIds(page);
    check(ids.length === 100 && new Set(ids).size === 100, 'top traders: 100 different players on the list', ids.length);
    check(ids.slice(0, 9).join() === '1001,1002,1004,1005,1006,1007,1008,1009,1010', 'top traders: the biggest earners come first', ids.slice(0, 12));
    check(ids.slice(9, 16).join() === '1011,1012,1013,1014,1015,1016,2000', 'top traders: then the busiest bazaars', ids.slice(9, 17));
    check(!ids.includes('1003') && await page.locator('.target:not(.trader)').count() === 1, 'a player you added yourself is not listed twice');
    check(!ids.includes('9001'), 'popularity alone does not get anyone on the list');
    check(/Earned \$5b this week/.test(await row(page, 1001).textContent()) && /898 customers this week|\d+ customers this week/.test(await row(page, 1011).textContent()), 'top traders: shows why they are listed', await row(page, 1001).textContent());
    check(/Added this week's top 100 traders/.test(await message(page)), 'top traders: says they were added', await message(page));
    check(profileCalls(api).every((c) => /\/1003\//.test(c.path)), 'top traders: their statuses are not fetched until you ask', profileCalls(api).length);
    await page.waitForTimeout(2500);
    check(directoryCalls(api).length === calls.length, 'top traders: the list is not fetched again the same day');
    check(errors.length === 0 && outside.length === 0, 'top traders: no errors, no other site', { errors, outside });
    await shot(page, '14-traders');
  },

  async 'top traders: one page is enough'(browser) {
    const { page, api } = await open(browser, 'gm', { traders: true });
    api.directory = () => ({ bazaar: { busiest: [], top_grossing: Array.from({ length: 130 }, (_, i) => shop(4001 + i, { weekly_income: 1e6 + i })) } });
    await openDrawer(page); await saveKey(page);
    check(await until(async () => ((await saved(page, 'traders') || {}).list || []).length === 100, 8000), 'a front page with enough players needs no more pages');
    await page.waitForTimeout(1500);
    check(directoryCalls(api).length === 1 && (await saved(page, 'traders')).list[0].id === '4130', 'one call, best earner first', directoryCalls(api).length);
  },

  async 'top traders: fewer than 100'(browser) {
    const { page, api } = await open(browser, 'gm', { traders: true });
    api.directory = (cat) => ({ bazaar: cat ? { specialized: [shop(4001, { weekly_customers: 5 })] } : { busiest: [], top_grossing: [shop(4002, { weekly_income: 9e6 })] } });
    await openDrawer(page); await saveKey(page);
    check(await until(async () => ((await saved(page, 'traders') || {}).at || 0) > 0), 'a short directory still finishes');
    await tab(page, 'Targets');
    check(/Torn listed only 2\./.test(await page.locator('section[aria-label="Top traders"]').textContent()), 'and says how many Torn listed');
  },

  async 'top traders: removing, renewing, switching off'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory; api.player(1001, 'Okay', { name: 'Shop1001' });
    await seed(page, [700], 4000, 60); await seedTraders(page, [1001, 1002, 1004, 5001], 1, { 1001: snapOf(1001, 'Okay', 0, 60) });
    await page.reload(); await install(); await openDrawer(page);
    await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').click();
    check(!(await traderIds(page)).includes('1002') && /Removed Shop1002/.test(await message(page)), 'a trader can be removed', await message(page));
    await page.click('text=Undo');
    check((await traderIds(page)).join() === '1001,1002,1004,5001', 'and put back in the same place', await traderIds(page));
    await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').click();
    check((await saved(page, 'targets')).length === 1, 'your own targets are not touched');
    await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); t.at -= 90000; localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); });
    await page.waitForTimeout(2500);
    check(await until(async () => { const b = (await saved(page, 'traders')).build; return b && !b.todo.length; }), 'a day later the list is fetched again');
    await page.waitForTimeout(1500);
    check((await traderIds(page)).join() === '1001,1004,5001', 'but it is not swapped while you are looking at it', await traderIds(page));
    await page.click('text=Close');
    check(await until(async () => ((await saved(page, 'traders')).list || []).length === 100, 5000), 'it is swapped once you close the drawer');
    await openDrawer(page);
    let ids = await traderIds(page);
    check(!ids.includes('1002') && !ids.includes('5001') && ids.includes('1003') && ids.length === 100, 'renewed: newcomers in, dropouts out, and the one you removed stays off', ids.slice(0, 5));
    check(Object.keys(await saved(page, 'snaps')).sort().join() === '1001,700', 'renewed: known statuses are kept', Object.keys(await saved(page, 'snaps')));
    await tab(page, 'Settings'); await page.locator('label:has-text("Keep this week")').click(); await tab(page, 'Targets');
    check(await page.locator('.trader').count() === 0 && await page.locator('section[aria-label="Top traders"]').isHidden() && await row(page, 700).isVisible(), 'switched off: the traders go, your own targets stay');
    const n = api.calls.length; await page.waitForTimeout(2000);
    check(api.calls.length === n, 'switched off: no calls');
    await tab(page, 'Settings'); await page.locator('label:has-text("Keep this week")').click(); await tab(page, 'Targets');
    check(await page.locator('.trader').count() === 100, 'switched on again: they are back');
    await page.evaluate(() => { const b = [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.trader')][0]; b.scrollIntoView(); });
    await openForm(page); await addTarget(page, 1001, 'watch closely', 'Item Market');
    check(await page.locator('.target:not(.trader)').count() === 2 && !(await traderIds(page)).includes('1001') && /watch closely/.test(await row(page, 1001).textContent()), 'adding a trader yourself moves them to your own targets');
    await row(page, 1001).locator('text=Remove').click();
    check(await row(page, 1001).count() === 0, 'and removing them takes them off both');
  },

  async 'top traders: filters hold still'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    await seedTraders(page, [1, 2, 3, 4, 5].map((n) => 5000 + n), 1, { 5001: snapOf(5001, 'Hospital', 3000, 60), 5002: snapOf(5002, 'Okay', 0, 60, 'Online'), 5003: snapOf(5003, 'Hospital', 400, 60), 5004: snapOf(5004, 'Traveling', 0, 60) });
    await page.reload(); await install(); await openDrawer(page);
    await page.click('.views button:has-text("In hospital")');
    check((await traderIds(page)).join() === '5003,5001', 'In hospital: soonest first', await traderIds(page));
    await shot(page, '15-traders-hospital');
    await page.click('.views button:has-text("Free now")');
    check((await traderIds(page)).join() === '5002', 'Free now: only those who are free');
    api.player(5001, 'Okay', { name: 'Shop5001' }); api.player(5002, 'Hospital', { until: now() + 900, name: 'Shop5002' });
    [5003, 5004, 5005].forEach((id) => api.player(id, 'Okay', { name: 'Shop' + id }));
    await page.click('button:has-text("Check all now")');
    await page.waitForSelector('button:has-text("Check all now")', { timeout: 9000 }); await page.waitForTimeout(300);
    check((await traderIds(page)).join() === '5002' && /Hospital/.test(await row(page, 5002).textContent()), 'rows stay put when statuses change', await traderIds(page));
    await page.click('.views button:has-text("Free now")');
    check((await traderIds(page)).join() === '5001,5003,5004,5005', 'tapping the filter again brings it up to date', await traderIds(page));
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:snaps')); delete s[5002]; localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(s)); });
    await page.click('.views button:has-text("In hospital")');
    check(/Nobody here was in hospital/.test(await page.locator('section[aria-label="Top traders"]').textContent()), 'an empty filter says why');
  },

  async 'top traders: checking all of them'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    hundred.concat(700, 701).forEach((id) => api.player(id, 'Okay', { activity: 'Offline', name: 'Shop' + id }));
    await seed(page, [700, 701], 4000, 60); await seedTraders(page, hundred, 1, { 3001: snapOf(3001, 'Okay', 0, 50) });
    api.delay = 150;
    await page.reload(); await install(); await openDrawer(page);
    await page.click('button:has-text("Check all now")');
    check(/102 players takes about 3 minutes/.test(await message(page)), 'a long check says how long it takes', await message(page));
    await until(() => profileCalls(api).length >= 8, 9000);
    const label = await page.locator('.bar button', { hasText: 'Stop' }).textContent();
    check(/^Stop \d+\/102$/.test(label), 'and shows progress', label);
    await page.click('.bar button:has-text("Stop")'); await page.waitForSelector('button:has-text("Check all now")');
    const stopped = profileCalls(api).length; await page.waitForTimeout(1200);
    const first = profileCalls(api).map((c) => c.path.split('/')[3]);
    check(profileCalls(api).length === stopped && stopped < 40, 'Stop stops it', stopped);
    check(first.slice(0, 2).sort().join() === '700,701' && first[2] === '3002', 'your own targets go first, then those never checked', first.slice(0, 4));
    await page.waitForTimeout(10500); await page.click('button:has-text("Check all now")');
    await until(() => profileCalls(api).length >= stopped + 6, 9000);
    const next = profileCalls(api).slice(stopped).map((c) => c.path.split('/')[3]);
    check(next.slice(0, 2).sort().join() === '700,701' && next[2] === String(3002 + stopped - 2), 'pressing it again carries on where it stopped', { next: next.slice(0, 4), stopped });
    await until(() => api.calls.length >= 40, 30000); await page.waitForTimeout(3000);
    const t0 = api.calls[0].at;
    check(api.calls.filter((c) => c.at < t0 + 60000).length <= 40, 'never more than 40 calls in a minute', api.calls.length);
    await setHidden(page, true); await page.waitForTimeout(2500); const n = api.calls.length; await page.waitForTimeout(2500);
    check(api.calls.length === n, 'it stops when you leave the tab');
  },

  async 'top traders: Stop while waiting for a turn'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    hundred.forEach((id) => api.player(id, 'Okay', { activity: 'Offline', name: 'Shop' + id }));
    await seedTraders(page, hundred); await page.reload(); await install(); await openDrawer(page);
    await page.click('button:has-text("Check all now")');
    check(await until(() => api.calls.length >= 40, 40000), 'Check all now runs up to the limit'); await page.waitForTimeout(1500);
    const t = Date.now(); await page.click('.bar button:has-text("Stop")'); await page.waitForSelector('button:has-text("Check all now")', { timeout: 9000 });
    check(Date.now() - t < 2500, 'Stop works at once while it waits for a free call', Date.now() - t);
    await page.waitForTimeout(1500);
    check(api.calls.length === 40 && !/wrong|undefined/.test(await message(page)), 'and leaves no call or error behind', { calls: api.calls.length, says: await message(page) });
  },

  async 'top traders: automatic checks'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    hundred.concat(700).forEach((id) => api.player(id, 'Okay', { activity: 'Offline', name: 'Shop' + id }));
    api.player(700, 'Hospital', { until: now() + 4000 });
    await seed(page, [700], 4000, 60); await seedTraders(page, hundred.slice(0, 30), 1, Object.fromEntries(hundred.slice(0, 5).map((id) => [id, snapOf(id, 'Okay', 0, 120)])));
    await page.evaluate(() => localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ interval: 30 })));
    await page.reload(); await install();
    await until(() => profileCalls(api).length >= 27, 40000); await page.waitForTimeout(36000 - (Date.now() - api.calls[0].at) > 0 ? 36000 - (Date.now() - api.calls[0].at) : 0);
    const seen = profileCalls(api).map((c) => c.path.split('/')[3]), mine = profileCalls(api).filter((c) => /\/700\//.test(c.path));
    check(!seen.some((id) => Number(id) >= 3001 && Number(id) <= 3005), 'a trader checked 2 minutes ago is not due yet');
    check(mine.length === 2 && mine[1].at - mine[0].at < 33500, 'your own target keeps its 30 seconds', mine.map((c) => c.at - mine[0].at));
    check(new Set(seen.filter((id) => id !== '700')).size === seen.filter((id) => id !== '700').length, 'each trader is checked once in that time', seen.length);
  },

  async 'top traders: which alerts'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    await seed(page, [700], 4000, 60);
    await seedTraders(page, [5001, 5002, 5003, 5004, 5005], 1, {
      5001: snapOf(5001, 'Hospital', 18, 60), 5002: snapOf(5002, 'Okay', 0, 60, 'Online'), 5003: snapOf(5003, 'Okay', 0, 60, 'Online'),
      5004: snapOf(5004, 'Hospital', 3000, 60), 5005: snapOf(5005, 'Hospital', -1200, 4000) });
    await page.reload(); await install();
    check(await page.locator('.pill').textContent() !== 'Mugs', 'the button counts down to a trader too');
    await page.waitForTimeout(1500);
    check(await toastCount(page) === 0, 'a trader who left long before you opened Torn is no news', await toastCount(page));
    await page.waitForSelector('.toast:has-text("Shop5001 leaves hospital in")', { timeout: 6000 });
    check(true, 'a trader leaving hospital is announced 15 seconds ahead');
    api.player(5002, 'Okay', { activity: 'Offline', name: 'Shop5002' }); api.player(5003, 'Traveling', { name: 'Shop5003' }); api.player(5004, 'Okay', { activity: 'Online', name: 'Shop5004' });
    api.player(5001, 'Hospital', { until: now() + 9, name: 'Shop5001' }); api.player(5005, 'Okay', { name: 'Shop5005' }); api.player(700, 'Okay', { activity: 'Online', name: 'Player700' });
    await openDrawer(page); await page.click('button:has-text("Check all now")');
    await page.waitForSelector('.toast:has-text("Shop5004 changed from Hospital")', { timeout: 9000 }); await page.waitForTimeout(2500);
    const said = await page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not([hidden])')].map((n) => n.textContent).join(' | '));
    check(/Player700 changed/.test(said) && !/Shop5002|Shop5003|Shop5005/.test(said), 'a trader freed early is announced; going offline, flying off and old news are not', said);
    api.player(5002, 'Hospital', { until: now() + 2000, name: 'Shop5002' }); await page.waitForTimeout(8000); await page.click('button:has-text("Check all now")');
    check(await page.waitForSelector('.quiet:has-text("Shop5002 changed from Offline to Hospital")', { timeout: 9000 }).then(() => true, () => false), 'a trader going into hospital is announced too');
    await tab(page, 'Settings'); await page.locator('label:has-text("Alert me when a top trader")').click();
    check(await page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast:not(.quiet)')].every((n) => !/Shop/.test(n.textContent))), 'switching trader alerts off clears them, not your own');
    await page.click('text=Close');
    await page.evaluate((t) => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:snaps')); s[5003] = Object.assign({}, s[5003], { state: 'Hospital', until: t }); localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(s)); }, now() + 8);
    await page.waitForTimeout(3000);
    check(await page.evaluate(() => !/Shop5003/.test(document.querySelector('#mugdesk-host').shadowRoot.textContent.split('Top traders')[0].slice(-400)) && ![...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.toast')].some((n) => /Shop5003/.test(n.textContent))) && await page.locator('.pill').textContent() === 'Mugs', 'with trader alerts off they stay quiet');
  },

  async 'trade counts'(browser) {
    const { page, api, errors, install } = await open(browser, 'gm', { traders: true, counts: true });
    const today = Math.floor((now() - 3600) / 86400) * 86400, day = 86400;
    api.counts = { 700: [900, today, 5e9], 5001: [1214, today, 8.2e9], 5002: [40, today - 9 * day, 1e6], 5003: [10, today, 0], 5004: null };
    await seed(page, [700], 4000, 60);
    await seedTraders(page, [5001, 5002, 5003, 5004], 1);
    await page.evaluate(([d]) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify({ 5001: { asked: d, day: d, trades: 1200, tradedAt: d, sold: 7e9 }, 5003: { asked: d, day: d, trades: 10, tradedAt: d, sold: 0 } })), [today - day]);
    await page.reload(); await install(); await openDrawer(page);
    const stats = () => api.calls.filter((c) => /personalstats/.test(c.path));
    await until(() => stats().length >= 5, 15000); await page.waitForTimeout(2500);
    check(stats().length === 5 && /\/700\//.test(stats()[0].path), 'trade counts: one call per player, yours first', stats().map((c) => c.path));
    check(stats().every((c) => /stat=trades,bazaarprofit&comment/.test(c.url) && !/timestamp/.test(c.url)), 'trade counts: asks for today\'s count, not an old one', stats()[0].url);
    check(/14 trades and \$1\.2b in bazaar sales since \d+ \w+/.test(await row(page, 5001).textContent()), 'trade counts: how many since the previous count', await row(page, 5001).textContent());
    check(/Last traded about 10 days ago/.test(await row(page, 5002).textContent()) && /No trades on \d+ \w+/.test(await row(page, 5003).textContent()) && /Traded in the last day or two/.test(await row(page, 700).textContent()), 'trade counts: when they last traded', await row(page, 5002).textContent());
    check(!/trade/i.test((await row(page, 5004).textContent())), 'trade counts: nothing is claimed about a player Torn does not share', await row(page, 5004).textContent());
    await page.click('.views button:has-text("Traded lately")');
    check((await traderIds(page)).join() === '5001', 'Traded lately: only those who traded', await traderIds(page));
    await shot(page, '17-trade-counts');
    await tab(page, 'Settings'); await page.locator('label:has-text("Show how much each player")').click(); await tab(page, 'Targets');
    await page.click('.views button:has-text("All")');
    check(!/14 trades/.test(await row(page, 5001).textContent()), 'trade counts can be switched off');
    check(errors.length === 0, 'trade counts: no errors', errors);
    await page.context().close();
    const no = await open(browser, 'gm', { traders: true, counts: true });
    no.api.counts = {}; await seedTraders(no.page, hundred); await no.page.reload(); await no.install(); await no.page.waitForTimeout(10000);
    check(no.api.calls.filter((c) => /personalstats/.test(c.path)).length === 5, 'if Torn shares no counts, it stops asking after five players', no.api.calls.length);
    await openDrawer(no.page); await no.page.click('.views button:has-text("Traded lately")');
    check(/not sharing trade counts today/.test(await no.page.locator('section[aria-label="Top traders"]').textContent()), 'and says so');
  },

  async 'Torn Exchange: when they traded'(browser) {
    const { page, api, errors, outside, install } = await open(browser, 'gm', { traders: true });
    const TE = 'TEkey1234567890X', times = { 700: now() - 7200, 5001: now() - 90000, 5002: null, 5003: now() - 200 };
    api.exchange = () => ({ status: 'success', data: { ids: [1], verbose: Object.fromEntries(Object.entries(times).concat([['99', now()]]).map(([id, t]) => [id, { name: 'x', torn_id: Number(id), last_trade: t }])) } });
    await seed(page, [700], 4000, 60); await seedTraders(page, [5001, 5002, 5003, 5004], 1);
    await page.reload(); await install(); await page.waitForTimeout(2500);
    check(!api.te, 'Torn Exchange is not contacted without a key for it');
    await openDrawer(page); await tab(page, 'Settings');
    const field = page.locator('input[placeholder="TE API key"]');
    await field.fill(KEY); await page.click('text=Save TE key');
    check(/That is your Torn key/.test(await message(page)) && !api.te, 'a Torn key pasted there by mistake is not sent', await message(page));
    await field.fill(TE); await page.click('text=Save TE key');
    check(await until(async () => /4 of the 5 players on your list trade there/.test(await page.locator('.body').textContent()), 5000), 'says how many of your players trade there');
    await shot(page, '18-exchange-settings');
    check(api.te.length === 1 && api.te[0].path === '/api/active_traders' && api.te[0].key === TE && !api.te[0].auth, 'one call, with that key only', api.te);
    check(api.calls.every((c) => !c.url.includes(TE)), 'and that key is never sent to Torn');
    await tab(page, 'Targets');
    check(/Traded 2h ago on Torn Exchange/.test(await row(page, 700).textContent()) && /Traded 1d ago/.test(await row(page, 5001).textContent()) && !/Traded/.test(await row(page, 5002).textContent() + await row(page, 5004).textContent()), 'shows when each last traded', await row(page, 5001).textContent());
    await page.click('.views button:has-text("Traded lately")');
    check((await traderIds(page)).join() === '5003', 'Traded lately uses it', await traderIds(page));
    check(await page.locator('.quiet').isHidden(), 'trades from before you added the key are not news');
    await page.waitForTimeout(2000); check(api.te.length === 1, 'not asked again within 5 minutes', api.te.length);
    times[700] = now() - 120; times[5001] = now() - 1200;
    await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('GM:mugdesk:trades')); x.at -= 301; localStorage.setItem('GM:mugdesk:trades', JSON.stringify(x)); });
    check(await page.waitForSelector('.quiet:has-text("Player700 traded on Torn Exchange 2m ago")', { timeout: 9000 }).then(() => true, () => false), 'a new trade is announced');
    check(!/more/.test(await page.locator('.quiet').textContent()) && api.te.length === 2, 'one 20 minutes ago is not', await page.locator('.quiet').textContent());
    await shot(page, '19-exchange-trade');
    await tab(page, 'Settings'); await page.click('text=Remove TE key'); await tab(page, 'Targets'); await page.waitForTimeout(1200);
    check(!/Torn Exchange/.test(await row(page, 700).textContent()) && api.te.length === 2 && await saved(page, 'teKey') === null, 'removing the key stops it');
    check(errors.length === 0 && outside.length === 0, 'Torn Exchange: no errors', { errors, outside });
  },

  async 'Torn Exchange: when it says no'(browser) {
    for (const [what, reply, wants, again] of [
      ['a wrong key', () => ({ mockStatus: 401, status: 'error', message: 'Invalid API key' }), /did not accept this key/, false],
      ['too many calls', () => ({ mockStatus: 429, status: 'error', rate_limited: true, retry_after: 7200 }), /asked for fewer calls/, false],
      ['a changed reply', () => ({ status: 'success', data: [] }), /could not read/, true]]) {
      const { page, api, errors } = await open(browser, 'gm');
      api.exchange = reply; api.player(700, 'Okay', { activity: 'Online' });
      await openDrawer(page); await saveKey(page); await page.fill('input[placeholder="TE API key"]', 'TEkey1234567890X'); await page.click('text=Save TE key');
      check(await until(async () => wants.test(await page.locator('.body').textContent()), 5000), 'Torn Exchange, ' + what + ': says so');
      await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('GM:mugdesk:trades')); x.at -= 1000; localStorage.setItem('GM:mugdesk:trades', JSON.stringify(x)); });
      await page.waitForTimeout(9000);
      check(api.te.length === (again ? 2 : 1), 'Torn Exchange, ' + what + (again ? ': tries again after 15 minutes' : ': is not asked again too soon'), api.te.length);
      await addTarget(page, 700);
      check(await row(page, 700).locator('text=Online').waitFor({ timeout: 8000 }).then(() => true, () => false) && !(await saved(page, 'pause')) && errors.length === 0, 'Torn Exchange, ' + what + ': your targets still work', errors);
      await page.context().close();
    }
  },

  async 'top traders: straight out of the box'(browser) {
    const { page, api, errors } = await open(browser, 'gm', { traders: true, counts: true, auto: true });
    api.directory = () => ({ bazaar: { busiest: [], top_grossing: Array.from({ length: 100 }, (_, i) => shop(4001 + i, { weekly_income: 1e6 + i })) } });
    api.counts = {}; hundred.map((id) => id + 1000).forEach((id) => { api.player(id, 'Okay', { activity: 'Online', name: 'Shop' + id }); api.counts[id] = [5, now(), 9]; });
    await openDrawer(page); await saveKey(page); await tab(page, 'Targets');
    await until(() => profileCalls(api).length >= 25, 45000);
    const c = api.calls.map((x) => x.at), most = Math.max(...c.map((t) => c.filter((x) => x >= t && x < t + 60000).length));
    check(profileCalls(api).length >= 25 && most <= 40, 'with nothing set up but a key, traders are added and checked, within the limit', { profiles: profileCalls(api).length, most });
    check(await page.locator('.trader .state.free').count() >= 20, 'and their status shows');
    check(errors.length === 0, 'out of the box: no errors', errors);
  },

  async 'top traders: when Torn says no'(browser) {
    for (const [what, reply, wants] of [['a key without access', () => ({ error: { code: 16, error: 'x' } }), /A Public key does/], ['an unknown error', () => ({ error: { code: 17, error: 'x' } }), /error 17/], ['a changed reply', () => ({ bazaar: 'moved' }), /could not read/]]) {
      const { page, api, errors } = await open(browser, 'gm', { traders: true });
      api.directory = reply; api.player(700, 'Okay', { activity: 'Online' });
      await openDrawer(page); await saveKey(page); await addTarget(page, 700);
      await row(page, 700).locator('text=Online').waitFor();
      await page.waitForTimeout(3000);
      const text = await page.locator('section[aria-label="Top traders"]').textContent();
      check(wants.test(text), what + ': says so', text);
      check(directoryCalls(api).length === 1 && !(await saved(page, 'pause')), what + ': not repeated, and your targets still work', { calls: directoryCalls(api).length, pause: await saved(page, 'pause') });
      check(errors.length === 0, what + ': no errors', errors);
      await page.context().close();
    }
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = (cat) => (cat === 'Drug' ? { error: { code: 17, error: 'x' } } : pretendDirectory(cat));
    await openDrawer(page); await saveKey(page); await until(() => directoryCalls(api).length >= 4);
    api.error = 5; await until(async () => (await saved(page, 'pause') || {}).until > 0); const n = api.calls.length; await page.waitForTimeout(2500);
    check(api.calls.length === n, 'too many calls: the list waits with everything else');
    api.error = null; await page.evaluate(() => localStorage.removeItem('GM:mugdesk:pause')); await page.reload(); await install();
    check(await until(async () => ((await saved(page, 'traders')).list || []).length === 100), 'then it carries on, and one failing category does not matter');
  },

  async 'top traders: no room to save them'(browser) {
    const { page, api, errors, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory; api.player(700, 'Okay', { activity: 'Online' });
    await page.evaluate((k) => localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)), KEY);
    await page.addInitScript(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'GM:mugdesk:traders' && v.length > 300) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
    await page.reload(); await install(); await page.waitForTimeout(4000); await page.reload(); await install(); await page.waitForTimeout(3000);
    check(directoryCalls(api).length <= 1, 'a list that cannot be saved is not fetched over and over', directoryCalls(api).length);
    await openDrawer(page); await addTarget(page, 700); await row(page, 700).locator('text=Online').waitFor();
    check(/no room to save/.test(await page.locator('section[aria-label="Top traders"]').textContent()) && errors.length === 0, 'it says so, and your own targets still work', errors);
  },

  async 'top traders: a renewal that fails'(browser) {
    const { page, api, install, errors } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory; api.fault = (u) => (u.searchParams.get('cat') ? { error: { code: 17, error: 'x' } } : undefined);
    await seedTraders(page, hundred, 25, { 3001: snapOf(3001, 'Okay', 0, 60) }); await page.reload(); await install();
    check(await until(async () => { await skip(page, 40); await page.waitForTimeout(400); return (await saved(page, 'traders')).failedAt > 0; }), 'a renewal Torn does not answer is given up');
    const d = await saved(page, 'traders'), n = directoryCalls(api).length;
    check(d.list.length === 100 && d.list[0].id === '3001' && !d.build && now() - d.at > 86400 && (await saved(page, 'snaps'))[3001] && n < 12, 'the list you had stays, with its statuses', { n, listed: d.list.length });
    await openDrawer(page);
    check(/Updated 1d ago\. Could not renew the list\. Torn answered with error 17\. It tries again every hour/.test(await traderBox(page).textContent()), 'and it says so, with its real age', await traderBox(page).locator('p').first().textContent());
    await page.click('text=Close'); await skip(page, 100); await page.waitForTimeout(1500);
    check(directoryCalls(api).length === n, 'no new try at once');
    api.fault = null; await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); t.failedAt -= 3700; localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); });
    check(await until(async () => { const x = await saved(page, 'traders'); return x.list[0].id === '1001' && !x.problem && !x.failedAt; }) && errors.length === 0, 'an hour later it works again', errors);
  },

  async 'top traders: a renewal left halfway'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory;
    await seedTraders(page, [5001], 150, {}, { build: { started: now() - 6 * 86400, todo: ['Drug'], total: 25, list: [{ id: '5002', name: 'Old', income: 9e9, customers: 0 }], seen: ['5002'], misses: 0, tries: {} } });
    await page.reload(); await install(); await until(() => directoryCalls(api).length > 0);
    check(!/cat=/.test(directoryCalls(api)[0].url), 'a renewal left unfinished days ago starts over', directoryCalls(api)[0].url);
  },

  async 'top traders: Remove and Undo'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true, counts: true });
    api.directory = pretendDirectory; [1001, 1002, 1004].forEach((id) => api.player(id, 'Okay', { name: 'Shop' + id }));
    const day = Math.floor((now() - 3600) / 86400) * 86400, count = { asked: day, day, trades: 114, tradedAt: day, sold: 5e9, more: { since: day - 86400, trades: 14, sold: 1.2e9 } };
    await seedTraders(page, [1001, 1002, 1004], 1, { 1002: snapOf(1002, 'Hospital', 3000, 60) });
    await page.evaluate((c) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify({ 1001: c, 1002: c, 1004: c })), count);
    await page.reload(); await install(); await openDrawer(page);
    const has = async (id) => /14 trades and \$1\.2b/.test(await row(page, id).textContent());
    check(await has(1002), 'the trade count shows');
    await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').focus(); await page.keyboard.press('Enter');
    check(await focused(page) === 'Undo', 'after Remove the keyboard is on Undo', await focused(page));
    await page.click('text=Undo');
    check(await has(1002) && /Hospital/.test(await row(page, 1002).textContent()), 'Undo brings back the trade count and the status', await row(page, 1002).textContent());
    // A renewal between Remove and Undo
    await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').click(); await tab(page, 'Mug log');
    const renew = async () => { await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); t.at -= 90000; localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); }); return until(async () => { const t = await saved(page, 'traders'); return t.list.length === 100 && now() - t.at < 3600; }); };
    check(await renew() && !(await saved(page, 'traders')).list.some((x) => x.id === '1002'), 'the renewed list leaves out who you removed');
    await page.click('text=Undo'); await tab(page, 'Targets');
    check((await traderIds(page)).includes('1002'), 'Undo still brings them back after a renewal');
    // One of your own who is also a top trader
    await openForm(page); await addTarget(page, 1004, 'mine', 'RR'); await tab(page, 'Mug log'); await renew(); await tab(page, 'Targets');
    await row(page, 1004).locator('text=Remove').click(); await tab(page, 'Mug log'); await renew(); await tab(page, 'Targets');
    check(!(await traderIds(page)).includes('1004') && await row(page, 1004).count() === 0, 'your own target, once removed, does not come back as a top trader');
  },

  async 'top traders: nothing moves by itself'(browser) {
    await Promise.all([360, 375, 390].map(async (width) => {
      const { page, api, install } = await open(browser, 'gm', { traders: true, width });
      hundred.concat(700).forEach((id) => api.player(id, 'Okay', { activity: id % 2 ? 'Offline' : 'Online', name: 'Shop' + id }));
      await seed(page, [700], 4000, 60); await seedTraders(page, hundred, 1, { 3003: snapOf(3003, 'Traveling', 0, 60) });
      await page.reload(); await install(); await openDrawer(page);
      const top = (id) => row(page, id).evaluate((n) => Math.round(n.querySelector('.btn').getBoundingClientRect().top)), bar = () => page.locator('.bar').evaluate((n) => n.offsetHeight);
      const views = page.locator('.views button:has-text("In hospital")'), at = async () => Math.round((await views.boundingBox()).y);
      await traderBox(page).scrollIntoViewIfNeeded(); const y = await at();
      for (const name of ['Traded lately', 'In hospital', 'Free now', 'All']) { await page.click(`.views button:has-text("${name}")`); check(await at() === y, width + ': the filters stay under your finger, ' + name, [y, await at()]); }
      await page.locator('.body').evaluate((n) => { n.scrollTop = 0; });
      const high = await bar(), mine = await top(700);
      await page.click('button:has-text("Check all now")'); await until(() => profileCalls(api).length >= 3);
      check(await bar() === high && await top(700) === mine && /takes about 3 minutes/.test(await message(page)), width + ': starting a check, and a target leaving hospital, move no button', { bar: [high, await bar()], row: [mine, await top(700)] });
      await row(page, 3050).evaluate((n) => { const b = n.closest('.body'); b.scrollTop += n.getBoundingClientRect().top - b.getBoundingClientRect().top - 20; });
      const before = await top(3051), done = profileCalls(api).length;
      await until(() => profileCalls(api).length >= done + 12, 15000); await page.waitForTimeout(400);
      check(await top(3051) === before, width + ': rows stay in place while others above them are checked', [before, await top(3051)]);
      await page.context().close();
    }));
  },

  async 'top traders: the form stays open'(browser) {
    const { page, api } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory;
    await openDrawer(page); await saveKey(page); await tab(page, 'Targets'); await openForm(page);
    await page.fill('input[placeholder="ID or profile link"]', '2133812'); await page.locator('input[placeholder^="RR winner"]').click(); await page.keyboard.type('half a no');
    check(await until(async () => await page.locator('.trader').count() === 100), 'the first list arrives while you type');
    await page.keyboard.type('te');
    check(await page.inputValue('input[placeholder^="RR winner"]') === 'half a note' && await page.inputValue('input[placeholder="ID or profile link"]') === '2133812', 'and what you were typing is still there', await page.inputValue('input[placeholder^="RR winner"]'));
  },

  async 'top traders: Check all now, to the end'(browser) {
    const { page, api, install, errors } = await open(browser, 'gm', { traders: true });
    const ids = hundred.slice(0, 12); ids.forEach((id) => api.player(id, 'Okay', { activity: 'Offline', name: 'Shop' + id }));
    await seedTraders(page, ids); await page.reload(); await install(); await openDrawer(page);
    let failed = 0; api.fault = (u) => (/3005/.test(u.pathname) && !failed++ ? { error: { code: 17, error: 'x' } } : undefined);
    await page.click('button:has-text("Check all now")'); await until(() => failed > 0); await page.waitForTimeout(700); await skip(page, 40); await shiftClock(page, 40);
    check(await until(async () => await page.locator('.bar button').nth(1).textContent() === 'Check all now', 20000) && Object.keys(await saved(page, 'snaps')).length === 12 && await message(page) === '', 'one passing error does not end the check', await message(page));
    await page.waitForTimeout(10500); api.delay = 300; await page.click('button:has-text("Check all now")'); await until(async () => /^Stop [1-9]/.test(await page.locator('.bar button').nth(1).textContent()), 5000);
    await page.locator('.bar button').nth(1).focus(); await page.keyboard.press('Enter');
    check(await until(async () => /Stopped after \d+ of 12 players/.test(await message(page)), 5000) && await focused(page) === 'Check all now', 'Stop says how far it got and keeps the keyboard where it was', [await message(page), await focused(page)]);
    check(errors.length === 0, 'no errors', errors);
  },

  async 'top traders: no call goes out late'(browser) {
    for (const [how, act] of [['you leave the page', (page) => setHidden(page, true)], ['you press Stop', (page) => page.click('.bar button:has-text("Stop")')], ['Torn asks to slow down', (page) => page.evaluate((t) => localStorage.setItem('GM:mugdesk:pause', JSON.stringify({ at: t, until: t + 60, message: 'Slow down.' })), now())]]) {
      const { page, api, install } = await open(browser, 'gm', { traders: true });
      const ids = hundred.slice(0, 6); ids.forEach((id) => api.player(id, 'Okay', { name: 'Shop' + id }));
      await seedTraders(page, ids); await fullMinute(page, 56); await page.reload(); await install(); await openDrawer(page);
      await page.click('button:has-text("Check all now")'); await page.waitForTimeout(700); await act(page); await page.waitForTimeout(6000);
      check(api.calls.length === 0, 'a call waiting for its turn is dropped when ' + how, api.calls.length);
      await page.context().close();
    }
  },

  async 'trade counts: replies that differ'(browser) {
    const { page, api, install, errors } = await open(browser, 'gm', { traders: true, counts: true });
    const day = Math.floor((now() - 3600) / 86400) * 86400; api.totals = true; api.counts = { 5001: [1214, 0, 8.2e9], 5002: [40, 0, 1e6] };
    await seedTraders(page, [5001, 5002]);
    await page.evaluate(([d]) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify({ 5001: { asked: d, day: d, trades: 1200, tradedAt: d, sold: 7e9 }, 5002: { asked: d, day: d, trades: 40, tradedAt: d, sold: 1e6 } })), [day - 86400]);
    let failed = 0; api.fault = (u) => (/personalstats/.test(u.pathname) && failed++ < 1 ? { error: { code: 17, error: 'x' } } : undefined);
    await page.reload(); await install(); await until(() => failed > 0); await page.waitForTimeout(500); await openDrawer(page);
    check(/14|trades|traded/i.test(await row(page, 5001).textContent()) === false || (await saved(page, 'counts'))[5001].trades === 1200, 'an error on Torn\'s side keeps the number you had', (await saved(page, 'counts'))[5001]);
    check(await until(async () => { await skip(page, 30); await page.waitForTimeout(300); return /14 trades and \$1\.2b in bazaar sales since/.test(await row(page, 5001).textContent()); }, 15000), 'the count is asked for again, and plain totals are read too', await row(page, 5001).textContent());
    await until(async () => (await saved(page, 'counts'))[5002].asked === day, 8000); await page.click('.views button:has-text("Traded lately")');
    check((await traderIds(page)).join() === '5001' && errors.length === 0, 'and who traded is worked out from them', await traderIds(page));
  },

  async 'Torn Exchange: keys and old answers'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    const TE = 'TEkey1234567890X', field = page.locator('input[placeholder="TE API key"]'), torn = page.locator('input[type=password]').first();
    await openDrawer(page); await tab(page, 'Settings'); await field.fill(TE); await page.click('text=Save TE key');
    check(/Save your Torn key first/.test(await message(page)) && !api.te && api.calls.length === 0, 'the Torn key comes first', await message(page));
    await seedTraders(page, [5001, 5002]); await page.reload(); await install(); await openDrawer(page); await tab(page, 'Settings');
    api.exchange = () => ({ status: 'success', data: { ids: [], verbose: { 5001: { name: 'x', torn_id: 5001, last_trade: now() - 900 } } } });
    await field.fill(TE); await page.click('text=Save TE key'); await until(() => (api.te || []).length === 1);
    const calls = api.calls.length; await torn.fill(TE); await page.click('text="Save key"');
    check(/That is your Torn Exchange key/.test(await message(page)) && api.calls.length === calls && await saved(page, 'key') === KEY, 'a Torn Exchange key is never sent to Torn', await message(page));
    for (let i = 0; i < 3; i++) { await field.fill(TE); await page.click('text=Save TE key'); await page.waitForTimeout(200); }
    check(api.te.length === 1, 'saving the same key again makes no new call', api.te.length);
    await tab(page, 'Targets'); check(/Traded 15m ago on Torn Exchange/.test(await row(page, 5001).textContent()), 'a fresh answer shows', await row(page, 5001).textContent());
    api.exchange = () => ({ mockStatus: 401, status: 'error', message: 'Invalid API key' });
    await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('GM:mugdesk:trades')); x.at -= 4000; localStorage.setItem('GM:mugdesk:trades', JSON.stringify(x)); }); await skip(page, 10);
    await until(() => api.te.length === 2, 8000); await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('GM:mugdesk:trades')); x.seen -= 4000; localStorage.setItem('GM:mugdesk:trades', JSON.stringify(x)); }); await page.waitForTimeout(1300);
    check(!/Torn Exchange/.test(await row(page, 5001).textContent()), 'an answer more than an hour old is not shown as news', await row(page, 5001).textContent());
  },

  async 'Check all now: why it could not'(browser) {
    const { page, api, install, errors } = await open(browser, 'gm', { traders: true });
    api.player(700, 'Okay', { activity: 'Online' }); api.directory = pretendDirectory;
    const button = page.locator('.bar button').nth(1), done = () => until(async () => await button.textContent() === 'Check all now', 25000);
    await openDrawer(page); await addTarget(page, 700); await button.click(); await done();
    check(await message(page) === 'Add your API key in Settings to check targets.' && api.calls.length === 0, 'without a key it asks for one', await message(page));
    api.fault = () => 'down'; await seedTraders(page, []); await page.evaluate(() => localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ traders: false })));
    await page.reload(); await install(); await openDrawer(page); await button.click(); await until(async () => (await saved(page, 'pause') || {}).until > 0); await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) { await shiftClock(page, 20); await page.waitForTimeout(700); }
    await done(); check(/^Could not reach the Torn API\..*Check all now has stopped\. Press it again later\.$/.test(await message(page)), 'with the connection down it says so, and that it stopped', await message(page));
    api.fault = null; api.error = 2; await page.waitForTimeout(500); await page.evaluate(() => localStorage.removeItem('GM:mugdesk:pause')); await button.click(); await done();
    check(/^Torn did not accept this API key\. Enter it again in Settings\.$/.test(await message(page)), 'with a refused key it says that, and not how far it got', await message(page));
    check(errors.length === 0, 'no errors', errors);
  },

  async 'top traders: Check all now with full storage'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    const ids = hundred.slice(0, 45); ids.forEach((id) => api.player(id, 'Okay', { name: 'Shop' + id }));
    await seedTraders(page, ids, 1, Object.fromEntries(ids.slice(0, 42).map((id) => [id, snapOf(id, 'Okay', 0, 60)])));
    await page.reload(); await install(); await fillStorage(page); await openDrawer(page);
    await page.click('button:has-text("Check all now")'); await until(() => profileCalls(api).length >= 2); await page.waitForTimeout(300);
    check(/storage on this device is full/.test(await message(page)), 'the storage warning stays while 45 players are checked', await message(page));
    await page.click('.bar button:has-text("Stop")'); await page.waitForTimeout(1500);
    check(/storage on this device is full/.test(await message(page)), 'and afterwards', await message(page));
  },

  async 'a key removed or replaced while a check waits'(browser) {
    for (const replace of [false, true]) {
      const { page, api, install } = await open(browser, 'gm', { traders: true }), NEW = 'ZZZZefghABCDEFGH';
      const ids = hundred.slice(0, 6); ids.forEach((id) => api.player(id, 'Okay', { name: 'Shop' + id }));
      await seedTraders(page, ids); await fullMinute(page, 54); await page.reload(); await install(); await openDrawer(page);
      await page.click('button:has-text("Check all now")'); await page.waitForTimeout(500);
      await page.evaluate((k) => (k ? localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)) : localStorage.removeItem('GM:mugdesk:key')), replace ? NEW : ''); await page.waitForTimeout(8500);
      if (replace) check(api.calls.length > 0 && api.calls.every((c) => c.auth === 'ApiKey ' + NEW), 'a waiting check goes out with the new key', api.calls.map((c) => c.auth));
      else check(api.calls.length === 0 && /^Add your API key in Settings/.test(await message(page)) && await page.locator('.bar button').nth(1).textContent() === 'Check all now', 'a waiting check is not sent with a key you removed', { calls: api.calls.length, says: await message(page) });
      await page.context().close();
    }
  },

  async 'top traders: a better key'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true, counts: true });
    const day = Math.floor((now() - 3600) / 86400) * 86400; api.directory = pretendDirectory;
    api.counts = { 700: [500, day, 7e9] }; api.fault = (u) => (/personalstats|market/.test(u.pathname) ? { error: { code: 16, error: 'x' } } : undefined); api.player(700, 'Okay', {});
    await seed(page, [700], 4000, 60); await seedTraders(page, [], 30);
    await page.evaluate((d) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify({ 700: { asked: d, day: d, trades: 486, tradedAt: d, sold: 6e9 } })), day - 86400);
    await page.reload(); await install(); await openDrawer(page);
    check(await until(async () => /This key has no access to it/.test(await traderBox(page).textContent())) && await until(async () => ((await saved(page, 'counts'))[700] || {}).none === 'key'), 'a key that may not read the list or the counts', await saved(page, 'counts'));
    api.fault = null; await saveKey(page); await tab(page, 'Targets');
    check(await until(async () => await page.locator('.trader').count() > 0, 45000) || directoryCalls(api).length > 5, 'after you save another key the list is asked for at once', directoryCalls(api).length);
    check(await until(async () => /14 trades and \$1b in bazaar sales since/.test(await row(page, 700).textContent()), 45000), 'and the earlier count is still there to compare with', await row(page, 700).textContent());
  },

  async 'top traders: Undo during a renewal'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory; await seedTraders(page, [1001, 1002, 1003], 30); await page.reload(); await install(); await openDrawer(page);
    await until(() => directoryCalls(api).length >= 3);
    await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').click(); const n = directoryCalls(api).length; await until(() => directoryCalls(api).length >= n + 2);
    await page.click('text=Undo'); await row(page, 1003).locator('text=More').click(); await row(page, 1003).locator('text=Remove').click(); await page.click('text=Close');
    check(await until(async () => { const t = await saved(page, 'traders'); return !t.build && t.list.length === 100; }), 'the renewal finishes with 100');
    const ids = (await saved(page, 'traders')).list.map((t) => t.id);
    check(ids.slice(0, 3).join() === '1001,1002,1004', 'who you took back is in the new list, who you removed is not', ids.slice(0, 5));
    // The same, with Undo after the last page is in, and a retry after one that failed
    await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); Object.assign(t, { at: t.at - 90000, failedAt: 1, problem: 'Could not renew the list. Torn answered with error 17.' }); localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); });
    await openDrawer(page); await until(async () => (await saved(page, 'traders')).build); await row(page, 1002).locator('text=More').click(); await row(page, 1002).locator('text=Remove').click();
    check(await until(async () => { const b = (await saved(page, 'traders')).build; return b && !b.todo.length; }), 'a retry finishes while you look'); await page.waitForTimeout(1200);
    check(/It tries again every hour\./.test(await traderBox(page).textContent()), 'and the line under Top traders keeps its words, and so its height', await traderBox(page).locator('p').first().textContent());
    await page.click('text=Undo'); await page.click('text=Close'); await until(async () => !(await saved(page, 'traders')).build); await openDrawer(page);
    check((await traderIds(page)).length === 100 && (await traderIds(page))[1] === '1002' && !/tries again|Could not/.test(await traderBox(page).locator('p').first().textContent()), 'a hundred, never 101', (await traderIds(page)).length);
  },

  async 'top traders: the lines above the rows keep their height'(browser) {
    await Promise.all([[360, 740], [320, 568], [390, 844]].map(async ([width, height]) => {
      const { page, api, install } = await open(browser, 'gm', { traders: true, counts: true, width, height }), at = width + 'x' + height + ': ';
      const day = Math.floor((now() - 3600) / 86400) * 86400, ids = hundred, last = String(hundred[99]), own = [701, 702, 703, 704, 705, 706], c = { asked: day, day, trades: 120, tradedAt: day - 9 * 86400, sold: 5e9, more: { since: day - 86400, trades: 20, sold: 0 } };
      own.concat(ids).forEach((id) => api.player(id, 'Okay', { name: 'P' + id })); api.counts = { [last]: [120, day, 5e9] };
      await seed(page, own, 4000, 5); await seedTraders(page, ids);
      await page.evaluate(([ids, c, last]) => { localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ interval: 30 })); localStorage.setItem('GM:mugdesk:counts', JSON.stringify(Object.fromEntries(ids.filter((id) => String(id) !== last).map((id) => [id, c])))); }, [own.concat(ids), c, last]);
      api.delay = 2500; await page.reload(); await install(); await openDrawer(page);
      const filter = page.locator('.views button:has-text("Traded lately")'), note = page.locator('p.note[role=status]').first();
      await filter.evaluate((n) => { const b = n.closest('.body'); b.scrollTop += n.getBoundingClientRect().top - b.getBoundingClientRect().top - 10; }); await filter.click();
      const place = async () => [filter, page.locator('.trader').first()].reduce(async (p, l) => (await p).concat(Math.round((await l.boundingBox()).y)), []), text = await note.textContent(), before = await place();
      check(/105 of 106 so far\. This can take half an hour/.test(text), at + 'one count is still to come', text);
      // Another window reads the last one
      await page.evaluate(([last, c]) => { const all = JSON.parse(localStorage.getItem('GM:mugdesk:counts')); all[last] = c; localStorage.setItem('GM:mugdesk:counts', JSON.stringify(all)); }, [last, c]);
      check(await until(async () => /all in\. Tap/.test(await note.textContent()), 20000), at + 'the line changes by itself when it is in', await note.textContent());
      check((await place()).join() === before.join(), at + 'the filters and rows stay put when it does', [before, await place()]);
      await page.context().close();
    }));
  },

  async 'top traders: another key while the list is short'(browser) {
    const other = 'ZYXWVUTSRQPONMLK', line = (page) => traderBox(page).locator('p').first().textContent();
    const start = async (list) => { const o = await open(browser, 'gm', { traders: true }); await o.page.evaluate((k) => localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)), KEY); await seedTraders(o.page, list);
      await o.page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')), s = Math.floor(Date.now() / 1000); Object.assign(t, { at: s - 1800, failedAt: s - 600, listed: 16, problem: 'Torn did not give the whole list. Torn answered with error 17.' }); localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); }); await o.page.reload(); await o.install(); return o; };
    const directory = (api) => directoryCalls(api).length, use = async (page, key) => { await tab(page, 'Settings'); await page.fill('input[type=password]', key); await page.click('button:has-text("Save key")'); };
    await Promise.all([(async () => {
      const { page, api } = await start(hundred.slice(0, 16)); api.directory = pretendDirectory; await openDrawer(page); await use(page, other); await tab(page, 'Targets');
      check(/did not give the whole list\. Torn answered with error 17/.test(await line(page)) && !/listed only/.test(await line(page)), 'it still says why the list is short', await line(page));
      check(await until(async () => { const b = (await saved(page, 'traders')).build; return b && !b.todo.length; }, 45000), 'the new key asks for the list at once'); await page.click('text=Close'); await until(async () => !(await saved(page, 'traders')).build); const n = directory(api);
      await page.waitForTimeout(4000); check(n === directory(api) && n > 0 && n <= 25 && (await saved(page, 'traders')).list.length === 100, 'once, not twice in a row', [n, directory(api)]); await page.context().close();
    })(), (async () => {
      // The key is saved while a retry is already on its way
      const { page, api, install } = await start(hundred.slice(0, 16)); api.directory = pretendDirectory; api.delay = 150; await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); t.failedAt -= 7200; localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); }); await page.reload(); await install();
      await until(async () => directory(api) >= 4); await openDrawer(page); await use(page, other);
      await page.click('text=Close'); await until(async () => { const d = await saved(page, 'traders'); return d.list.length === 100 && !d.build; }, 30000); await page.waitForTimeout(4000); check(directory(api) <= 26 && (await saved(page, 'traders')).list.length === 100, 'a key saved during a retry does not start another one after it', directory(api)); await page.context().close();
    })()]);
  },

  async 'messages without top traders'(browser) {
    await Promise.all([[390, 844, 1], [390, 844, 2], [412, 915, 2], [412, 915, 3], [320, 568, 1], [393, 852, 3], [1280, 800, 2], [390, 844, 12]].map(async ([width, height, n]) => {
      const { page, install, api } = await open(browser, 'gm', { width, height }), at = width + 'x' + height + ', ' + n + ' targets: ';
      const ids = Array.from({ length: n }, (_, i) => 701 + i); ids.forEach((id) => api.player(id, 'Hospital', { until: now() + 5000, name: 'Player' + id }));
      await page.evaluate((k) => localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)), KEY); await seed(page, ids, 16, 5, 4000);
      await page.reload(); await install(); await openDrawer(page);
      const place = () => page.evaluate(() => { const s = document.querySelector('#mugdesk-host').shadowRoot; return [...s.querySelectorAll('.bar button, .target .acts a')].map((n) => Math.round(n.getBoundingClientRect().top)).join(); });
      const start = await place(), moved = [];
      const look = async (what) => { const p = await place(); if (p !== start) moved.push([what, start.slice(0, 60), p.slice(0, 60)]); };
      const says = page.locator('.message'), auto = (v) => page.selectOption('select[aria-label="Check targets automatically"]', v);
      await page.waitForSelector('.toast:not(.quiet)', { timeout: 9000 }); await look('an alert comes');
      await auto('300'); await says.waitFor(); await look('a message comes'); await page.click('.toast button:has-text("Dismiss")'); await page.waitForTimeout(300); await look('the alert goes');
      await page.waitForTimeout(1200); await look('a second later');
      await tab(page, 'Calculator'); await tab(page, 'Targets'); await look('another tab and back');
      check(moved.length === 0, at + 'no button moves when messages and alerts come and go', moved);
      if (n === 12) { await page.locator('.body').evaluate((b) => { b.scrollTop = b.scrollHeight; }); check(await row(page, 712).locator('text=Remove').evaluate((b) => { const r = b.getBoundingClientRect(); return b.getRootNode().elementFromPoint(r.left + 5, r.top + r.height / 2) === b; }), at + 'the last target can be scrolled clear of the message'); }
      await page.context().close();
    }));
    // A failed automatic check says so by itself, with nothing pressed and no alert on show
    await Promise.all([[412, 915, 3], [320, 568, 1], [393, 852, 3], [390, 844, 2]].map(async ([width, height, n]) => {
      const { page, install, api } = await open(browser, 'gm', { width, height }), ids = Array.from({ length: n }, (_, i) => 701 + i);
      ids.forEach((id) => api.player(id, 'Hospital', { until: now() + 9000, name: 'Player' + id })); await seedTraders(page, []); await seed(page, ids, 9000, 27);
      await page.evaluate(() => localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ interval: 30 }))); api.fault = (u) => (/profile/.test(u.pathname) ? { error: { code: 17, error: 'x' } } : undefined);
      await page.reload(); await install(); await openDrawer(page);
      const place = () => page.evaluate(() => [...document.querySelector('#mugdesk-host').shadowRoot.querySelectorAll('.bar button, .target .acts a')].map((b) => Math.round(b.getBoundingClientRect().top)).join()), start = await place();
      await page.locator('.message').waitFor({ timeout: 15000 }); check(await place() === start, width + 'x' + height + ': an error that comes by itself moves no button', [start, await place()]);
      await page.context().close();
    }));
  },

  async 'the panel keeps its place when things go by themselves'(browser) {
    const place = (page) => page.evaluate(() => { const s = document.querySelector('#mugdesk-host').shadowRoot, d = s.querySelector('.drawer').getBoundingClientRect(); return [d.top, ...[...s.querySelectorAll('.bar button, .target .acts a')].map((b) => b.getBoundingClientRect().top)].map(Math.round).join(); });
    const start = async (width, height, n, settings) => {
      const { page, install, api } = await open(browser, 'gm', { width, height }), ids = Array.from({ length: n }, (_, i) => 701 + i); ids.concat(799).forEach((id) => api.player(id, 'Hospital', { until: now() + 9000, name: 'Player' + id }));
      await page.evaluate(([k, s]) => { localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)); localStorage.setItem('GM:mugdesk:settings', JSON.stringify(s)); }, [KEY, settings || { interval: 0 }]); await seed(page, ids, 9000, 5, 4000); await page.reload(); await install(); await openDrawer(page); return { page, api };
    };
    // An alert comes and is over by itself. Handing over the snapshot of a later release ends it.
    const alertGoes = async (page, id) => { const until = async (left) => page.evaluate(([id, at]) => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:snaps')); Object.assign(s[id], { state: 'Hospital', until: at }); localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(s)); }, [id, now() + left]);
      await until(14); await page.waitForSelector('.toast:not(.quiet)', { timeout: 9000 }); const seen = await place(page); await until(9000); await page.waitForSelector('.toast:not(.quiet)', { state: 'detached', timeout: 9000 }); await page.waitForTimeout(200); return seen; };
    await Promise.all([[412, 732, 0], [390, 740, 0], [1920, 880, 1], [390, 844, 1]].map(async ([w, h, n]) => { const at = w + 'x' + h + ', ' + n + ' targets: ';
      const { page } = await start(w, h, n); await addTarget(page, 799); await page.waitForTimeout(400); const y = await place(page), seen = await alertGoes(page, 799); check(y === seen && y === await place(page), at + 'after adding a target, an alert that ends moves nothing', [y, seen, await place(page)]);
      await page.click('.bar button:has-text("New target")'); await page.selectOption('select[aria-label="Check targets automatically"]', '300'); await page.selectOption('select[aria-label="Check targets automatically"]', '0'); const form = await place(page), during = await alertGoes(page, 799); check(form === during && form === await place(page), at + 'nor with the form open', [form, during, await place(page)]);
      await page.click('.bar button:has-text("Hide form")'); await page.waitForTimeout(200); check(await place(page) === y, at + 'and hiding the form puts all back', [y, await place(page)]);
      // The phone turns, or the window gets another size, while an alert shows
      await page.evaluate(([at]) => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:snaps')); s[799].until = at; localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(s)); }, [now() + 14]); await page.waitForSelector('.toast:not(.quiet)', { timeout: 9000 });
      await page.setViewportSize({ width: w, height: h + 90 }); await page.waitForTimeout(400); const turned = await place(page); await page.click('.toast button:has-text("Dismiss")'); await page.waitForTimeout(400); check(await place(page) === turned, at + 'an alert that ends after the window changed size moves nothing', [turned, await place(page)]);
      await page.context().close(); }));
    await Promise.all([[390, 844, 3], [412, 915, 3], [320, 568, 2]].map(async ([w, h, n]) => { const { page, api } = await start(w, h, n, { interval: 30 });
      api.fault = (u) => (/profile/.test(u.pathname) ? { error: { code: 17, error: 'x' } } : undefined); await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('GM:mugdesk:snaps')); Object.values(s).forEach((x) => { x.fetchedAt -= 40; }); localStorage.setItem('GM:mugdesk:snaps', JSON.stringify(s)); });
      await page.locator('.message').waitFor({ timeout: 15000 }); await page.locator('.body').evaluate((b) => { b.scrollTop = b.scrollHeight; }); const y = await place(page); api.fault = null; await page.evaluate(() => { ['GM:mugdesk:pause', 'GM:mugdesk:tried'].forEach((k) => localStorage.removeItem(k)); });
      await page.locator('.message').waitFor({ state: 'hidden', timeout: 40000 }); check(await place(page) === y, w + 'x' + h + ': scrolled to the end, an error that is over moves nothing', [y, await place(page)]); await page.context().close(); }));
  },

  async 'leaving in the moment before a call goes out'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = pretendDirectory; await page.evaluate((k) => localStorage.setItem('GM:mugdesk:key', JSON.stringify(k)), KEY);
    await page.addInitScript(() => { const real = navigator.locks.request.bind(navigator.locks); navigator.locks.request = (n, ...a) => real(n, ...a).then((v) => { if (n === 'mugdesk-calls') { window.left = true; Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); } return v; }); });
    await page.reload(); await install(); check(await until(() => page.evaluate(() => window.left === true), 8000), 'you leave just as a call gets its turn'); await page.waitForTimeout(1500);
    check(api.calls.length === 0, 'and it is not sent', api.calls.length);
  },

  async 'top traders: a category that never answers'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    api.directory = (cat) => (cat === 'Drug' ? { error: { code: 17, error: 'x' } } : { bazaar: cat ? { specialized: [shop(2000 + cat.length, { weekly_customers: 5 })] } : { busiest: [], top_grossing: Array.from({ length: 10 }, (_, i) => shop(1001 + i, { weekly_income: 1e6 - i })) } });
    await seedTraders(page, hundred.slice(0, 22), 26); await page.reload(); await install();
    check(await until(async () => { await skip(page, 20); await page.waitForTimeout(300); const t = await saved(page, 'traders'); return !t.build && t.list[0].id === '1001'; }, 60000), 'a new list without one category replaces one nearly as long');
    await openDrawer(page); check(/did not give the whole list\. Torn answered with error 17\. It tries again every day/.test(await traderBox(page).textContent()), 'it says so', await traderBox(page).locator('p').first().textContent());
    const n = directoryCalls(api).length; await page.click('text=Close');
    const later = (sec) => page.evaluate((s) => { const t = JSON.parse(localStorage.getItem('GM:mugdesk:traders')); t.failedAt -= s; t.at -= s; localStorage.setItem('GM:mugdesk:traders', JSON.stringify(t)); }, sec);
    await later(7200); await page.waitForTimeout(3000); check(directoryCalls(api).length === n, 'and does not fetch it all again every hour', directoryCalls(api).length - n);
    await later(86400); check(await until(() => directoryCalls(api).length > n, 8000), 'but does the next day');
  },

  async 'trade counts: Traded lately while they come in'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true, counts: true });
    const day = Math.floor((now() - 3600) / 86400) * 86400, ids = hundred.slice(0, 6), note = () => page.locator('p[role=status]').first().textContent();
    api.counts = Object.fromEntries(ids.map((id) => [id, [120, day, 5e9]])); api.delay = 1200; await seedTraders(page, ids);
    await page.evaluate(([ids, d]) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify(Object.fromEntries(ids.map((id) => [id, { asked: d, day: d, trades: 100, tradedAt: d - 9 * 86400, sold: 5e9 }])))), [ids, day - 86400]);
    await page.reload(); await install(); await openDrawer(page); await page.click('.views button:has-text("Traded lately")');
    check((await traderIds(page)).length === 0 && /Reading today's trade counts/.test(await note()), 'it says the counts are still coming in', await note());
    check(await until(async () => (await traderIds(page)).length === 6, 20000), 'an empty list fills in when they are all there', { rows: await traderIds(page), note: await note() });
    // The same with some of them in already
    await page.evaluate(([ids, d]) => { const c = JSON.parse(localStorage.getItem('GM:mugdesk:counts')); ids.forEach((id) => { c[id] = { asked: d, day: d, trades: 100, tradedAt: d - 9 * 86400, sold: 5e9 }; }); localStorage.setItem('GM:mugdesk:counts', JSON.stringify(c)); }, [ids.slice(3), day - 86400]);
    await page.click('.views button:has-text("Traded lately")'); const some = await traderIds(page);
    check(some.length >= 3 && some.length < 6 && await page.locator('p[role=status]').first().isVisible() && /Reading today's trade counts/.test(await note()), 'a list with some of them says so too', [some, await note()]);
    check(await until(async () => /all in\. Tap Traded lately again/.test(await note()), 15000) && (await traderIds(page)).join() === some.join(), 'then it asks you to tap again, and moves nothing', [await traderIds(page), await note()]);
    await page.click('.views button:has-text("Traded lately")'); check((await traderIds(page)).length === 6 && !(await page.locator('p[role=status]').first().isVisible()), 'and that shows them all');
    // Nothing to compare with yet
    await page.evaluate(([ids, d]) => localStorage.setItem('GM:mugdesk:counts', JSON.stringify(Object.fromEntries(ids.map((id) => [id, { asked: d, day: d, trades: 100, tradedAt: 0, sold: 5e9 }])))), [ids, day]);
    await page.click('.views button:has-text("Traded lately")'); check(/works from tomorrow/.test(await note()), 'a first count without dates says nothing about who traded', await note());
    await page.evaluate(([t]) => localStorage.setItem('GM:mugdesk:pause', JSON.stringify(t)), [{ stopped: true, message: 'Torn did not accept this API key.' }]); await page.evaluate(() => localStorage.removeItem('GM:mugdesk:counts'));
    await page.click('.views button:has-text("Traded lately")'); check(/did not accept this API key/.test(await note()), 'no counts are promised while the key is refused', await note());
  },

  async 'top traders: a full list of your own'(browser) {
    const { page, api, install } = await open(browser, 'gm', { traders: true });
    const own = Array.from({ length: 20 }, (_, i) => 701 + i); own.concat(hundred).forEach((id) => api.player(id, 'Okay', { name: 'P' + id }));
    await seed(page, own, 4000, 60); await seedTraders(page, hundred);
    await page.evaluate((t) => { localStorage.setItem('GM:mugdesk:settings', JSON.stringify({ interval: 30 })); localStorage.setItem('mugdesk:calls', JSON.stringify(Array.from({ length: 40 }, (_, i) => t - 60000 + i * 1500))); }, Date.now());
    await page.reload(); await install(); await openDrawer(page);
    check(/each of these is checked about every 25 minutes\. That is too seldom to alert you/.test(await traderBox(page).textContent()), 'it says how seldom the traders are checked', await traderBox(page).locator('p').first().textContent());
    await page.waitForTimeout(36000);
    const all = profileCalls(api).map((c) => Number(c.path.split('/')[3])), traders = all.filter((id) => id > 3000);
    check(traders.length >= 2 && traders.length <= 4 && all.length > 15, 'with 20 targets of your own on a 30 second Auto, traders still get a call now and then', { traders: traders.length, all: all.length });
  },

  async 'top traders: messages, Undo and turning the phone'(browser) {
    await Promise.all([[390, 844], [320, 568], [844, 390], [1280, 800]].map(async ([width, height]) => {
      const { page, api, install } = await open(browser, 'gm', { traders: true, width, height }), at = width + 'x' + height + ': ';
      hundred.concat(700, 701).forEach((id) => api.player(id, 'Okay', { activity: 'Offline', name: 'Shop' + id }));
      await seed(page, [700, 701], 4000, 60); await seedTraders(page, hundred); await page.reload(); await install(); await openDrawer(page);
      const button = page.locator('.bar button').nth(1), place = async (l) => { const b = await l.boundingBox(); return b && Math.round(b.y); };
      const onTop = (l) => l.evaluate((n) => { const b = n.getBoundingClientRect(); return n.getRootNode().elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === n; });
      const before = [await place(button), await place(row(page, 700))]; await button.click(); await until(async () => /takes about/.test(await message(page))); await page.waitForTimeout(300);
      check([await place(button), await place(row(page, 700))].join() === before.join() && await onTop(button), at + 'a message moves nothing and leaves Stop in reach', [before, await place(button)]);
      if (width === 390) await shot(page, '20-message');
      await button.click(); await until(async () => /Stopped after/.test(await message(page)));
      const body = page.locator('.body'); await body.evaluate((n) => { n.scrollTop = n.scrollHeight; }); await page.waitForTimeout(200);
      check(await onTop(row(page, 3100).locator('a.btn')), at + 'the last player can be scrolled clear of the message');
      await body.evaluate((n) => { n.scrollTop = 0; }); const first = await place(row(page, 701));
      await row(page, 700).locator('text=Remove').click(); await page.click('text=Undo'); await page.waitForTimeout(150);
      check(await place(row(page, 700)) === before[1] && await place(row(page, 701)) === first, at + 'Undo puts your target back in view', [before[1], await place(row(page, 700))]);
      await row(page, 3021).evaluate((n) => { const b = n.closest('.body'); b.scrollTop += n.getBoundingClientRect().top - b.getBoundingClientRect().top; }); const was = await place(row(page, 3021));
      await row(page, 3021).locator('text=More').click(); await row(page, 3021).locator('text=Remove').click(); await page.click('text=Undo'); await page.waitForTimeout(150);
      check(Math.abs(await place(row(page, 3021)) - was) <= 1, at + 'and a trader from further down', [was, await place(row(page, 3021))]);
      await page.context().close();
    }));
    const { page, install } = await open(browser, 'gm', { traders: true, width: 844, height: 390 });
    await seed(page, [700, 701], 4000, 60); await seedTraders(page, hundred); await page.reload(); await install(); await openDrawer(page);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(1300);
    const filter = page.locator('.views button:has-text("In hospital")'), top = async () => Math.round((await filter.boundingBox()).y);
    await filter.evaluate((n) => { const b = n.closest('.body'); b.scrollTop += n.getBoundingClientRect().top - b.getBoundingClientRect().top - 10; });
    const y = await top(); await filter.click(); await page.waitForTimeout(150);
    check(await top() === y, 'after turning the phone upright the filters still stay under your finger', [y, await top()]);
  },

  async 'top traders: the drawer has its size from the start'(browser) {
    const { page, api } = await open(browser, 'gm', { traders: true }); api.directory = pretendDirectory; api.player(700, 'Okay', { activity: 'Online' });
    await openDrawer(page); await saveKey(page); await addTarget(page, 700); await row(page, 700).locator('text=Online').waitFor();
    const place = () => row(page, 700).locator('text=Attack').boundingBox().then((b) => Math.round(b.y)), y = await place(); check(await page.locator('.trader').count() === 0, 'the list is still on its way');
    await until(async () => await page.locator('.trader').count() === 100); check(await place() === y, 'the first list does not move your own Attack button', [y, await place()]);
  },

  async 'the keyboard stays in the panel'(browser) {
    const { page, errors } = await open(browser, 'gm', { width: 1280, height: 800, touch: false });
    await page.evaluate((t) => localStorage.setItem('GM:mugdesk:log', JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ uid: 'u' + i, at: t - i * 60, targetId: '700', name: 'Rin', amount: 1000 + i, energy: 25, source: 'RR' })))), now());
    await page.evaluate(() => { window.typed = 0; document.addEventListener('keydown', () => { window.typed++; }); });
    await openDrawer(page); await saveKey(page); await tab(page, 'Mug log');
    const press = async (l) => { await l.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(150); return focused(page); };
    check(await press(page.locator('.mug button').first()) === 'Undo', 'Delete: focus goes to Undo', await focused(page));
    const entries = async () => (await saved(page, 'log')).length, left = await entries(), older = page.locator('text=Show older mugs');
    check(await press(older) === 'Show older mugs', 'Show older mugs: focus stays on it while there are more', await focused(page));
    await page.keyboard.press('Enter'); await page.waitForTimeout(150); check(await focused(page) === 'Mug log' && await older.count() === 0, 'and then goes to the tab', await focused(page));
    for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
    check(await entries() === left, 'pressing on deletes nothing', [left, await entries()]);
    await tab(page, 'Settings'); check(await press(page.locator('button:has-text("Remove key")')) === 'Settings', 'Remove key: focus stays in the panel', await focused(page));
    await page.evaluate(() => { window.typed = 0; }); await page.keyboard.press('a'); check(await page.evaluate(() => window.typed) === 0, 'and the next key does not reach Torn');
    await seed(page, [700], 9, 60); await page.waitForSelector('.toast:has-text("leaves hospital in")', { timeout: 6000 });
    check(await press(page.locator('.toast button:has-text("Dismiss")')) === 'Settings' && errors.length === 0, 'Dismiss: focus stays in the panel', await focused(page));
    // With the mouse, the next key is for Torn's page
    await page.click('text=Close'); await seed(page, [702], 9, 60); await page.waitForSelector('.toast:has-text("Player702 leaves hospital in")', { timeout: 6000 }); await page.click('.toast button:has-text("Dismiss")');
    await page.keyboard.press('Space'); await page.waitForTimeout(300); check(await page.locator('.drawer').isHidden(), 'after a mouse click on Dismiss, Space does not open the panel');
  },

  async 'top traders: two windows'(browser) {
    const one = await open(browser, 'gm', { traders: true, counts: true }); one.api.directory = pretendDirectory; one.api.delay = 300;
    const two = await open(browser, 'gm', { traders: true, counts: true, context: one.context, api: one.api });
    one.api.counts = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [i + 2000, [5, now(), 9]]).concat(Array.from({ length: 20 }, (_, i) => [i + 1000, [5, now(), 9]])));
    await openDrawer(one.page); await saveKey(one.page);
    check(await until(async () => ((await saved(one.page, 'traders') || {}).list || []).length === 100), 'two windows build one list');
    check(directoryCalls(one.api).length <= 26 && (await saved(two.page, 'traders')).list[0].id === '1001', 'in the right order, without asking for the same page twice', directoryCalls(one.api).length);
    const stats = () => one.api.calls.filter((c) => /personalstats/.test(c.path)).map((c) => c.path);
    await until(() => stats().length >= 4, 20000);
    check(stats().length >= 4 && new Set(stats()).size === stats().length, 'and read each trade count once', stats().length);
  },

  async 'top traders: Torn PDA and small screens'(browser) {
    const { page, api, errors, install } = await open(browser, 'pda', { traders: true, width: 320, height: 568 });
    api.directory = pretendDirectory;
    check(await until(async () => page.evaluate(() => ((JSON.parse(localStorage.getItem('mugdesk:traders') || '{}')).list || []).length === 100)), 'in Torn PDA the list appears with no setup');
    await openDrawer(page);
    await page.evaluate((s) => localStorage.setItem('mugdesk:snaps', JSON.stringify(s)), { 1001: Object.assign(snapOf(1001, 'Hospital', 5000, 60), { name: 'AVeryLongPlayerName99' }), 1002: Object.assign(snapOf(1002, 'Traveling', 0, 60), { description: 'Returning to Torn from South Africa' }) });
    await page.waitForTimeout(1300);
    const fit = await page.evaluate(() => {
      const s = document.querySelector('#mugdesk-host').shadowRoot, b = s.querySelector('.body');
      const cut = [...s.querySelectorAll('.trader button, .trader a.btn, .views button')].filter((n) => n.offsetParent).map((n) => n.getBoundingClientRect()).filter((x) => x.right > innerWidth + 0.5 || x.left < 0 || x.height < 36);
      return { sideways: b.scrollWidth - b.clientWidth, cut: cut.length, page: document.documentElement.scrollWidth - innerWidth, tall: Math.max(...[...s.querySelectorAll('.trader')].map((n) => n.offsetHeight)) };
    });
    check(fit.sideways <= 0 && fit.cut === 0 && fit.page <= 0, 'the list fits a 320px screen', fit);
    await page.locator('section[aria-label="Top traders"]').scrollIntoViewIfNeeded(); await shot(page, '16-traders-small');
    const ms = await page.evaluate(async () => { const n = 20; const t = performance.now(); for (let i = 0; i < n; i++) document.dispatchEvent(new Event('visibilitychange')); return (performance.now() - t) / n; });
    check(ms < 40, 'one second of work with 100 traders open takes ' + ms.toFixed(1) + ' ms');
    check(errors.length === 0, 'no errors', errors);
  },

  async 'desktop'(browser) {
    const { page, api } = await open(browser, 'gm', { width: 1280, height: 800, scale: 1, touch: false });
    await openDrawer(page); await saveKey(page);
    api.player(700, 'Hospital', { until: now() + 1300 }); api.player(701, 'Okay', { activity: 'Online' });
    await addTarget(page, 700, 'Poker table', 'Poker'); await addTarget(page, 701, 'Big seller', 'Item Market');
    await row(page, 701).locator('text=Online').waitFor();
    const d = await page.locator('.drawer').boundingBox();
    check(d.width === 390 && d.height < 800, 'a side panel on desktop', d);
    await page.keyboard.press('Escape');
    check(await page.locator('.drawer').isHidden() && await page.evaluate(() => document.querySelector('#mugdesk-host').shadowRoot.activeElement.className.includes('pill')), 'Escape closes it and returns focus');
    await openDrawer(page); await shot(page, '10-desktop');
  },
};

(async () => {
  const only = process.env.ONLY;
  const browser = await chromium.launch();
  // Sixteen pages at a time: more would slow each other down and upset the timing. The long tests start first.
  const queue = Object.entries(tests).filter(([n]) => !only || n.includes(only)).sort(([a], [b]) => /top traders/.test(b) - /top traders/.test(a));
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (queue.length) {
      const [name, run] = queue.shift(), t0 = Date.now();
      try { await run(browser); if (process.env.TIMES) console.log('time ' + ((Date.now() - t0) / 1000).toFixed(0).padStart(3) + 's ' + name); } catch (e) { check(false, name + ' stopped early', e.message.split('\n').slice(0, 6).join(' | ')); }
    }
  }));
  await browser.close();
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
