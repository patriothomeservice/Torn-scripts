'use strict';
// Pure logic. All players and amounts are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../mug-desk.user.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);
const profile = (over, status) => ({ profile: Object.assign({
  id: 7, name: 'Avery', level: 30, last_action: { status: 'Offline', timestamp: 900, relative: '' },
  status: Object.assign({ state: 'Okay', description: 'Okay', details: null, until: null, color: 'green' }, status),
}, over) });
const hospital = (until, fetchedAt) => C.toSnapshot(profile({}, { state: 'Hospital', description: 'In hospital for 5 mins', until }), 7, fetchedAt || 1000);

test('parseMoney reads game shorthand and refuses anything ambiguous', () => {
  const ok = { '50m': 5e7, '$1.2b': 1.2e9, '750K': 750000, '1,250,000': 1250000, '$ 12': 12, '.5m': 500000, '0': 0, '1 m': 1e6, '2t': 2e12 };
  for (const [text, value] of Object.entries(ok)) assert.equal(C.parseMoney(text), value, text);
  for (const bad of ['', '  ', null, undefined, 'abc', '1,5m', '12,34', '-5', '1.2.3', '5mm', '$', '9999999t', '1e9']) assert.equal(C.parseMoney(bad), null, String(bad));
});

test('money formatting', () => {
  assert.equal(C.formatMoney(1234567), '$1,234,567');
  assert.equal(C.formatShort(999), '$999');
  assert.equal(C.formatShort(50000000), '$50m');
  assert.equal(C.formatShort(1250000000), '$1.25b');
  assert.equal(C.formatShort(100000), '$100k');
  assert.equal(C.formatShort(999960), '$1m');
  assert.equal(C.formatShort(0), '$0');
  assert.equal(C.formatShort(null), '-');
});

test('parseTargetId accepts IDs, names with IDs and Torn links only', () => {
  const ok = {
    '123': '123', ' 123 ': '123', 'Avery [123]': '123', 'https://www.torn.com/profiles.php?XID=123': '123',
    'https://www.torn.com/loader.php?sid=attack&user2ID=123': '123', 'https://www.torn.com/profiles.php?XID=123#/': '123', '0123': '123',
  };
  for (const [text, id] of Object.entries(ok)) assert.equal(C.parseTargetId(text), id, text);
  for (const bad of ['', 'Avery', '0', '-4', '12a', '99999999999', '1.5', 'https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=206', null]) assert.equal(C.parseTargetId(bad), null, String(bad));
});

test('links are Torn\'s own attack and profile pages', () => {
  assert.equal(C.attackUrl('123'), 'https://www.torn.com/loader.php?sid=attack&user2ID=123');
  assert.equal(C.profileUrl('123'), 'https://www.torn.com/profiles.php?XID=123');
});

test('toSnapshot keeps only needed fields and rejects unusable replies', () => {
  const s = C.toSnapshot(profile({ name: '<b>Avery</b>' }, { state: 'Hospital', until: 2000, description: 'In hospital <a href="x">by B</a>' }), 7, 1000);
  assert.deepEqual(s, { id: '7', name: 'Avery', level: 30, state: 'Hospital', description: 'In hospital by B', until: 2000, activity: 'Offline', lastActionAt: 900, fetchedAt: 1000 });
  assert.equal(C.toSnapshot(profile({ id: 8 }), 7, 1000), null, 'someone else\'s profile');
  for (const bad of [null, {}, { profile: {} }, { profile: { id: 7, status: {} } }]) assert.equal(C.toSnapshot(bad, 7, 1000), null);
});

test('status label shows activity when free, otherwise the state', () => {
  assert.equal(C.statusLabel(C.toSnapshot(profile({ last_action: { status: 'Online' } }), 7, 1)), 'Online');
  assert.equal(C.statusLabel(hospital(2000)), 'Hospital');
  assert.equal(C.statusLabel(C.toSnapshot(profile({}, { state: 'Traveling' }), 7, 1)), 'Traveling');
  assert.equal(C.statusLabel(null), 'Not checked yet');
});

test('status line does not repeat itself', () => {
  const line = (state, description, until) => C.statusLine(C.toSnapshot(profile({}, { state, description, until }), 7, 1));
  assert.deepEqual(line('Traveling', 'Traveling to Mexico'), { label: 'Traveling to Mexico', about: '' });
  assert.deepEqual(line('Abroad', 'In Mexico'), { label: 'Abroad', about: 'In Mexico' });
  assert.deepEqual(line('Hospital', 'In hospital for 3 mins', 500), { label: 'Hospital', about: '' }, 'the countdown says it better');
  assert.deepEqual(line('Okay', 'Okay'), { label: 'Offline', about: '' });
});

test('hospital countdown', () => {
  assert.equal(C.secondsLeft(hospital(2000), 1000), 1000);
  assert.equal(C.secondsLeft(hospital(2000), 1999.2), 1);
  assert.equal(C.secondsLeft(hospital(2000), 2500), 0);
  assert.equal(C.secondsLeft(C.toSnapshot(profile({}, { state: 'Traveling', until: 2000 }), 7, 1), 1000), null);
  assert.equal(C.formatCountdown(59), '00:59');
  assert.equal(C.formatCountdown(3661), '1:01:01');
});

test('exit alert fires at 15 seconds, once per stay', () => {
  const s = hospital(2000);
  const tab = (over) => Object.assign({ visible: true, canSound: true, lead: C.LIMITS.exitWarnSec }, over);
  const at = (now, record, over) => C.exitAlert(s, now, record, tab(over));
  const hidden = { visible: false }, silent = { visible: false, canSound: false };
  assert.equal(at(1984.9), null);
  assert.equal(at(1985), 'soon');
  assert.equal(at(1999.9), 'soon');
  assert.equal(at(2000), 'out');
  assert.equal(at(2061), 'out', 'you were away: shown when you come back');
  assert.equal(at(2061, null, hidden), null, 'but a background tab does not ring that late');
  assert.equal(at(5601), null, 'long gone');
  assert.equal(at(1990, { until: 2000, seen: true }), null, 'already announced');
  assert.equal(at(1990, { until: 1500, seen: true }), 'soon', 'an earlier stay does not silence this one');
  assert.equal(at(1990, { until: 2000, seen: false, heard: true }, hidden), null, 'background tabs ring once');
  assert.equal(at(1990, { until: 2000, seen: false, heard: false }, hidden), 'soon', 'a tab with sound rings if a silent one got there first');
  assert.equal(at(1990, { until: 2000, seen: false, heard: false }, silent), null, 'silent tabs do not repeat themselves');
  assert.equal(at(1990, { until: 2000, seen: false, heard: true }), 'soon', 'and it is shown when you look');
  assert.equal(at(1930, null, { visible: false, lead: C.LIMITS.exitEarlySec }), 'soon', 'a slowed background tab warns early');
  assert.equal(C.exitAlert(C.toSnapshot(profile({}, { state: 'Jail', until: 2000 }), 7, 1), 1990, null, tab()), null);
  assert.equal(C.releaseText(s, 1985), 'Avery leaves hospital in 15 seconds');
  assert.equal(C.releaseText(s, 1999), 'Avery leaves hospital in 1 second');
  assert.equal(C.releaseText(s, 2001), 'Avery should be out of hospital now');
  assert.equal(C.releaseText(s, 2540), 'Avery should have left hospital 9m ago');
});

test('what matters most comes first', () => {
  assert.deepEqual([400, 1010, 900, 1005, 1000].sort((a, b) => C.byMoment(a, b, 1000)), [1005, 1010, 1000, 900, 400]);
});

test('status changes', () => {
  const at = (t, status, activity) => C.toSnapshot(profile({ last_action: { status: activity || 'Offline' } }, status), 7, t);
  const okay = { state: 'Okay' }, hosp = { state: 'Hospital', until: 90000 };
  assert.deepEqual(C.statusChange(at(1000, hosp), at(1060, okay), false), { kind: 'state', text: 'Avery changed from Hospital to Offline' });
  assert.equal(C.statusChange(at(1000, okay), at(1060, okay), true), null);
  assert.deepEqual(C.statusChange(at(1000, okay, 'Offline'), at(1060, okay, 'Online'), true), { kind: 'activity', text: 'Avery changed from Offline to Online' });
  assert.equal(C.statusChange(at(1000, okay, 'Offline'), at(1060, okay, 'Online'), false), null, 'activity alerts off');
  assert.deepEqual(C.statusChange(at(1000, hosp, 'Offline'), at(1060, hosp, 'Online'), true), { kind: 'activity', text: 'Avery changed from Offline to Online, still in hospital' });
  assert.equal(C.statusChange(at(1000, hosp, 'Online'), at(1060, hosp, 'Online'), true), null, 'nothing changed');
  assert.equal(C.statusChange(at(1000, okay, 'Offline'), at(2000, okay, 'Online'), true), null, 'activity between distant checks is not news');
  assert.equal(C.statusChange(undefined, at(1060, okay), true), null, 'first check');
  assert.equal(C.statusChange(at(1000, hosp), at(3400, okay), true).text, 'Avery changed from Hospital to Offline, last checked 40m ago');
  assert.equal(C.statusChange(at(1000, hosp), at(1000 + 13 * 3600, okay), true), null, 'too long ago');
});

test('automatic checks: off by default, stalest first, extra check when a timer ends', () => {
  const t = [{ id: '7' }, { id: '8' }, { id: '9', invalid: true }];
  assert.deepEqual(C.dueTargets(t, {}, 1000, 0), []);
  assert.deepEqual(C.dueTargets(t, {}, 1000, 60), ['7', '8']);
  const s = { 7: hospital(1100, 1000), 8: Object.assign(hospital(9999, 990), { id: '8' }) };
  assert.deepEqual(C.dueTargets(t, s, 1040, 60), []);
  assert.deepEqual(C.dueTargets(t, s, 1062, 60), ['8', '7']);
  assert.deepEqual(C.dueTargets(t, { 7: hospital(1010, 1000), 8: s[8] }, 1012, 60), ['7']);
  assert.deepEqual(C.dueTargets(t, { 7: hospital(1010, 1011), 8: s[8] }, 1025, 60), [], 'checked after the timer ended: back to the normal interval');
  assert.deepEqual(C.dueTargets(t, {}, 1010, 60, { 7: 1005, 8: 1005 }), [], 'a check that failed is not repeated at once');
  assert.deepEqual(C.dueTargets(t, {}, 1070, 60, { 7: 1005, 8: 1005 }), ['7', '8']);
});

test('rate window: 40 calls in any 60 seconds, never more', () => {
  let stamps = [], made = [];
  for (let now = 1e6; now < 1e6 + 180000; now += 100) {
    const w = C.rollingWindow(stamps, now, C.LIMITS.callsPerMinute);
    if (w.allowed) { stamps = w.live.concat(now); made.push(now); } else assert.ok(w.waitMs > 0 && w.waitMs <= 60000);
  }
  for (const t of made) assert.ok(made.filter((x) => x >= t && x < t + 60000).length <= 40);
  assert.equal(made.length, 120);
  assert.equal(C.rollingWindow('junk', 5, 40).allowed, true);
  assert.equal(C.rollingWindow([99999999], 5, 1).allowed, true, 'a clock that moved back does not jam the queue');
});

test('API errors: bad keys stop, limits wait, unknown players are marked', () => {
  for (const c of [1, 2, 10, 13, 16, 18]) assert.equal(C.describeApiError(c).action, 'stop', c);
  for (const c of [5, 8, 9, 14, 17, 99]) { const e = C.describeApiError(c); assert.equal(e.action, 'wait', c); assert.ok(e.waitSec >= 30); }
  assert.equal(C.describeApiError(6).action, 'badId');
});

test('mug estimate matches the published formula', () => {
  const base = C.mugEstimate({ cash: 1e7 });
  assert.equal(base.low, 500000); assert.equal(base.high, 1000000);
  assert.equal(base.lowPerEnergy, 20000);
  const merits = C.mugEstimate({ cash: 1e7, merits: 10 });
  near(merits.lowRate, 0.075); near(merits.highRate, 0.15); assert.equal(merits.high, 1500000);
  const both = C.mugEstimate({ cash: 1e7, merits: 10, plunder: 50 });
  near(both.lowRate, 0.1); near(both.highRate, 0.2);
  const store = C.mugEstimate({ cash: 100000, merits: 0, clothing: true });
  assert.equal(store.high, 2500);
  assert.equal(C.mugEstimate({ cash: 1e7, energy: 0 }).lowPerEnergy, null);
  assert.equal(C.mugEstimate({ cash: 1e7, merits: 99 }).high, 1500000, 'merits stop at 10');
  assert.equal(C.mugEstimate({ cash: 'x', merits: 'x' }).high, 0);
});

test('totals use Torn days and Monday weeks, whatever the device time zone', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  const now = at('2026-12-24T00:30:00Z'); // Thursday
  assert.equal(C.weekStart(now), at('2026-12-21T00:00:00Z'));
  assert.equal(C.weekStart(at('2026-12-27T23:59:59Z')), at('2026-12-21T00:00:00Z'), 'Sunday belongs to the week before');
  const e = (iso, amount, source, energy) => ({ uid: iso, at: at(iso), amount, energy: energy === undefined ? 25 : energy, source });
  const log = [e('2026-12-24T00:10:00Z', 1000, 'RR'), e('2026-12-23T23:59:00Z', 3000, 'Poker'), e('2026-12-22T12:00:00Z', 0, 'RR'), e('2026-12-20T23:59:59Z', 9000, 'RR')];
  const s = C.summarize(log, now);
  assert.deepEqual(s.today, { amount: 1000, energy: 25, count: 1, perEnergy: 40 });
  assert.equal(s.week.amount, 4000); assert.equal(s.week.count, 3);
  assert.deepEqual(s.bySource.map((x) => [x.source, x.count, x.perEnergy]), [['RR', 2, 20], ['Poker', 1, 120]]);
  assert.deepEqual(C.groupByDay(log).map((d) => d.total.amount), [1000, 3000, 0, 9000]);
  assert.equal(C.summarize([], now).today.perEnergy, null);
});

test('log entries', () => {
  assert.deepEqual(C.makeLogEntry({ target: 'Avery [7]', amount: '1.5m', energy: '25', source: 'RR' }, 100, 'u'),
    { entry: { uid: 'u', at: 100, amount: 1500000, energy: 25, targetId: '7', name: 'Avery', source: 'RR' } });
  assert.equal(C.makeLogEntry({ target: '7', amount: '0', energy: 0, source: 'x' }, 1, 'u').entry.name, 'Player 7');
  assert.equal(C.makeLogEntry({ target: '', amount: '5', energy: 25 }, 1, 'u').entry.name, 'Unknown');
  assert.ok(C.makeLogEntry({ target: 'A', amount: 'lots', energy: 25 }, 1, 'u').error);
  assert.ok(C.makeLogEntry({ target: 'A', amount: '5', energy: '' }, 1, 'u').error);
  assert.ok(C.makeLogEntry({ target: 'A', amount: '5', energy: '2.5' }, 1, 'u').error);
});

test('Item Market text', () => {
  assert.equal(C.firstPrice('$850,000,000'), 850000000);
  assert.equal(C.firstPrice('$1,234Buy'), 1234);
  assert.equal(C.firstPrice('$12m'), null, 'shortened prices are not guessed at');
  assert.equal(C.firstPrice('none'), null);
  assert.equal(C.firstCount('1,204 available'), 1204);
  assert.equal(C.itemNameFromHash('#/market/view=search&itemID=206&itemName=Xanax&itemType=Drug'), 'Xanax');
  assert.equal(C.itemNameFromHash('#/market/view=search&itemName=Feathery%20Hotel%20Coupon'), 'Feathery Hotel Coupon');
  assert.equal(C.itemNameFromHash('#/x&itemName=%E0%A4%A'), '');
});

test('the bazaar directory: who counts as a top trader', () => {
  const p = (id, x) => Object.assign({ id, name: 'N' + id, is_open: true }, x);
  const page = C.readDirectory({ bazaar: { top_grossing: [p(1, { weekly_income: 5 }), p(2, { weekly_income: 9 })], busiest: [p(3, { weekly_customers: 7 }), p(1, { weekly_customers: 8 })], most_popular: [p(4, { total_favorites: 99 })] } });
  assert.deepEqual(C.rankTraders(page, new Set()).map((t) => t.id), ['2', '1', '3'], 'earners first, then the busiest; favourites do not count');
  assert.deepEqual(C.readDirectory({ bazaar: { specialized: [p(5, { weekly_customers: 1 })] } }).map((t) => t.id), ['5']);
  for (const junk of [null, 1, 'x', {}, { bazaar: null }, { bazaar: 'moved' }, { bazaar: [] }]) assert.equal(C.readDirectory(junk), null, JSON.stringify(junk));
  assert.deepEqual(C.readDirectory({ bazaar: { busiest: [null, 3, { id: 'x' }, { id: -4, weekly_customers: 5 }] } }), [], 'broken rows are left out');
  const many = Array.from({ length: 130 }, (_, i) => p(i + 1, { weekly_income: i + 1 }));
  const best = (out) => C.rankTraders(C.readDirectory({ bazaar: { top_grossing: many } }), new Set(out)).map((t) => t.id);
  assert.equal(best([]).length, 100);
  // The ones left out stay in until the list is finished, so that you can still take one back, but they take nobody's place.
  assert.equal(best(['129', '40', '3']).length, 102); assert.deepEqual([best(['129']).slice(0, 3), best(['129']).slice(-1)], [['130', '129', '128'], ['30']]);
});

test('top traders: only going into or out of hospital is news', () => {
  const s = (state, at) => ({ id: '1', name: 'A', state, activity: 'Online', until: 0, fetchedAt: at });
  assert.equal(C.isTraderNews(s('Hospital', 0), s('Okay', 300)), true);
  assert.equal(C.isTraderNews(s('Okay', 0), s('Hospital', 300)), true);
  assert.equal(C.isTraderNews(s('Hospital', 0), s('Hospital', 300)), false);
  assert.equal(C.isTraderNews(s('Okay', 0), s('Traveling', 300)), false);
  assert.equal(C.isTraderNews(s('Hospital', 0), s('Okay', 1000)), false, 'old news');
  assert.equal(C.isTraderNews(null, s('Okay', 1000)), false);
});

test('daily trade counts', () => {
  const D = 86400, day = 20000 * D;
  const reply = (trades, at, sold) => ({ personalstats: [{ name: 'trades', value: trades, timestamp: at }, { name: 'bazaarprofit', value: sold, timestamp: at }] });
  const first = C.readCounts(reply(100, day, 5e6), null, day);
  assert.deepEqual(first, { asked: day, day, trades: 100, tradedAt: day, sold: 5e6 });
  assert.equal(C.countsText(first, day + 3600), 'Traded in the last day or two');
  const second = C.readCounts(reply(114, day + D, 8e6), first, day + D);
  assert.deepEqual(second.more, { since: day, trades: 14, sold: 3e6 });
  assert.match(C.countsText(second, day + D + 3700), /^14 trades and \$3m in bazaar sales since \d+ \w+$/);
  assert.equal(C.readCounts(reply(114, day, 1), second, day + D).more, undefined, 'the same day is not compared with itself');
  assert.equal(C.countsText(C.readCounts(reply(40, day - 9 * D, 0), null, day), day + 60), 'Last traded about 10 days ago');
  assert.equal(C.countsText(C.readCounts(reply(0, 0, 0), null, day), day), 'Has never traded');
  for (const junk of [null, {}, { personalstats: 'x' }, { personalstats: [] }, { personalstats: [null, { name: 'trades', value: 'x' }] }, { personalstats: { trading: {} } }]) assert.equal(C.readCounts(junk, null, day), null);
  assert.equal(C.countsText(undefined, day), ''); assert.equal(C.countsText({ day }, day), '');
  assert.equal(C.tradedLately(second, day + D), true); assert.equal(C.tradedLately({ day }, day), false);
  // Torn describes a second reply format for the same call: plain totals without dates.
  const totals = (trades, profit) => ({ personalstats: { trading: { trades, bazaar: { profit } } } });
  const plain = C.readCounts(totals(120, 9e6), first, day + D);
  assert.deepEqual([plain.trades, plain.tradedAt, plain.more], [120, 0, { since: day, trades: 20, sold: 4e6 }]);
  assert.equal(C.countsText(C.readCounts(totals(120, 9e6), null, day), day + 3700), '', 'without a date there is nothing to say until the next count');
  assert.equal(C.tradedLately(plain, day + D), true);
  assert.equal(C.readCounts({ personalstats: [{ name: 'trades', value: 130, timestamp: day }] }, first, day + D).more.sold, 0, 'a missing sales figure is not a sale');
});
test('trade counts that are not from today say so', () => {
  const D = 86400, day = 20000 * D, text = (c, now) => C.countsText(c, now);
  const c = { day, trades: 114, tradedAt: day, sold: 0, more: { since: day - D, trades: 0, sold: 0 } };
  assert.equal(text(c, day + 3700), 'No trades on 3 Oct', 'the count ran up to midnight, so it says nothing about today');
  assert.equal(text(c, day + D + 3500), 'No trades on 3 Oct', 'the next count is not out until an hour after midnight');
  assert.equal(text(c, day + 5 * D), 'No trades on 3 Oct');
  assert.equal(text(Object.assign({}, c, { more: { since: day - 4 * D, trades: 0, sold: 2e6 } }), day + 3700), 'No trades and $2m in bazaar sales from 30 Sept to 3 Oct');
  assert.match(text(Object.assign({}, c, { more: { since: day - D, trades: 2, sold: 0 } }), day + D + 3700), /^2 trades from 3 Oct to 4 Oct$/);
  assert.equal(text({ day, trades: 114, tradedAt: day - 5 * D, sold: 0 }, day + 8 * D), '', 'an old date says nothing about the days since');
  assert.equal(C.countsDay(day + 3500), day - D); assert.equal(C.countsDay(day + 3600), day);
  const month = { day, trades: 5, tradedAt: day - 28 * D, more: { since: day - 30 * D, trades: 1, sold: 0 } };
  assert.equal(C.tradedLately(month, day + 4000), false, 'one trade four weeks ago is not lately');
  assert.equal(C.tradedLately(Object.assign({}, month, { tradedAt: day }), day + 4000), true);
  const undated = Object.assign({}, month, { tradedAt: 0 });
  assert.equal(C.canTellTrades(undated, day + 4000), false, 'a month between two counts says nothing about the last days');
  assert.equal(C.canTellTrades({ day, trades: 5, tradedAt: 0 }, day + 4000), false, 'nor does a first count without a date');
  assert.equal(C.canTellTrades({ asked: day, none: 'private' }, day + 4000), false);
  assert.deepEqual([month, c, { day, trades: 0, tradedAt: 0 }].map((x) => C.canTellTrades(x, day + 4000)), [true, true, true]);
  assert.equal(C.tradedLately(Object.assign({}, c, { more: { since: day - D, trades: 3, sold: 0 } }), day + 9 * D), false, 'nor is an old count');
});
test('your own targets come before the top traders', () => {
  const own = Array.from({ length: 20 }, (_, i) => ({ id: String(i + 1) })), traders = Array.from({ length: 5 }, (_, i) => ({ id: String(i + 101), trader: true }));
  const seen = (ids, at) => Object.fromEntries(ids.map((id) => [id, { id, state: 'Okay', until: 0, fetchedAt: at }]));
  const snaps = Object.assign(seen(own.map((t) => t.id), 1000), seen(traders.map((t) => t.id), 1));
  assert.deepEqual(C.dueTargets(own.concat(traders), snaps, 1031, 30).slice(0, 20).sort(), own.map((t) => t.id).sort(), 'even when the traders are far more overdue');
  assert.deepEqual(C.dueTargets(own.concat(traders), Object.assign({}, snaps, { 103: { id: '103', state: 'Hospital', until: 1020, fetchedAt: 900 } }), 1031, 30)[0], '103', 'except one whose hospital timer has just ended');
  assert.equal(C.traderShare(20, 30, 40), 4); assert.equal(C.traderShare(5, 30, 40), 30); assert.equal(C.traderShare(0, 300, 36), 36);
});

test('Torn Exchange: last trades', () => {
  const reply = (verbose) => ({ status: 'success', data: { ids: [], verbose } });
  assert.deepEqual(C.readTradeTimes(reply({ 7: { last_trade: 1000 }, 8: { last_trade: null }, 9: { last_trade: 5 }, 10: null, 11: { last_trade: 'soon' } }), ['7', '8', '10', '11', '12', 'constructor']), { 7: 1000, 8: 0, 11: 0 });
  for (const junk of [null, {}, { status: 'error', message: 'x' }, { status: 'success' }, { status: 'success', data: [] }, reply([]), reply('x')]) assert.equal(C.readTradeTimes(junk, ['7']), null);
  const now = 100000;
  assert.deepEqual(C.newTrades({ 1: now - 5000, 2: now - 100, 3: 0 }, { 1: now - 60, 2: now - 100, 3: now - 30, 4: now - 10 }, now), ['1', '3'], 'new since the last look; unknown before is not news');
  assert.deepEqual(C.newTrades({ 1: 10 }, { 1: now - 1000 }, now), [], 'too long ago');
});
