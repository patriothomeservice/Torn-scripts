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
    api.calls.push({ host: u.host, path: u.pathname, at: Date.now(), key: u.searchParams.get('key'), auth: (headers || {}).Authorization || '', url });
    if (api.error) return { error: { code: api.error, error: 'mock' } };
    if (api.badKey && api.calls[api.calls.length - 1].auth === 'ApiKey ' + api.badKey) return { error: { code: 2, error: 'Incorrect key' } };
    if (u.pathname === '/v2/user/timestamp') return { timestamp: now() + api.skew };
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
  const install = async () => {
    await page.evaluate((mode) => {
      if (mode === 'gm') {
        window.GM_getValue = (k, d) => { const v = localStorage.getItem('GM:' + k); return v === null ? d : v; };
        window.GM_setValue = (k, v) => localStorage.setItem('GM:' + k, v);
        window.GM_deleteValue = (k) => localStorage.removeItem('GM:' + k);
        window.GM_xmlhttpRequest = (q) => { window.__api(q.url, q.headers).then((t) => q.onload({ status: 200, responseText: t })); };
      }
      if (mode === 'gm-own') { // userscript storage that is separate from the site's, as in Tampermonkey
        const kept = {};
        window.GM_getValue = (k, d) => (k in kept ? kept[k] : d);
        window.GM_setValue = (k, v) => { kept[k] = v; };
        window.GM_deleteValue = (k) => { delete kept[k]; };
        window.GM_xmlhttpRequest = (q) => { window.__api(q.url, q.headers).then((t) => q.onload({ status: 200, responseText: t })); };
      }
      if (mode === 'pda') window.PDA_httpGet = (url, headers) => window.__api(url, headers).then((t) => ({ status: 200, responseText: t }));
    }, mode);
    const text = mode === 'pda'
      ? '(function() {const PDA_storage = null;' + script.replaceAll('###PDA-APIKEY###', KEY).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'") + '}());' : script;
    await page.addScriptTag({ content: text });
  };
  await page.goto(o.url);
  await install();
  return { page, context, api, errors, outside, install };
}
const shot = async (page, name) => { if (out) await page.screenshot({ path: path.join(out, name + '.png') }); };
const openDrawer = (page) => page.click('.pill');
const tab = (page, name) => page.click(`.tabs button:has-text("${name}")`);
const saveKey = async (page) => { await tab(page, 'Settings'); await page.fill('input[type=password]', KEY); await page.click('text=Save key'); await page.waitForSelector('.message:has-text("Key saved and working")'); };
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
      for (let i = 0; i < 4; i++) { await page.click('button:has-text("Check all now")'); await page.waitForTimeout(300); }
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
    check(await page.locator('.quiet:has-text("holds 20 targets")').isVisible(), 'a full list is explained, and stays on screen');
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
  await Promise.all(Object.entries(tests).filter(([n]) => !only || n.includes(only)).map(async ([name, run]) => {
    try { await run(browser); } catch (e) { check(false, name + ' stopped early', e.message.split('\n').slice(0, 6).join(' | ')); }
  }));
  await browser.close();
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
