// ==UserScript==
// @name         Mug Desk
// @namespace    mug-desk
// @version      1.1.0
// @description  Personal mugging helper for Torn: a target watchlist with hospital countdowns that can include the week's top 100 bazaar sellers, an Item Market highlighter, a mug yield calculator and a profit log. Uses only your own API key. Never attacks or clicks for you.
// @author       OGChigs
// @updateURL    https://raw.githubusercontent.com/patriothomeservice/Torn-scripts/main/mug-desk.user.js
// @downloadURL  https://raw.githubusercontent.com/patriothomeservice/Torn-scripts/main/mug-desk.user.js
// @match        https://www.torn.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// @connect      tornexchange.com
// ==/UserScript==

// Compliance notes
//   * Talks to api.torn.com, read-only, with your own key. No request is ever made to a Torn game page,
//     and nothing is read from Torn's live data feeds.
//   * Only if you add a Torn Exchange key of your own, it also reads Torn Exchange's public API: one call every
//     5 minutes to /api/active_traders, for when players on your list last traded (their limit is 10 a minute).
//     No other site is contacted. TornW3B is left alone because its terms do not allow mugging tools.
//   * Endpoints, all needing only a Public key: /v2/user/{id}/profile for players on your list,
//     /v2/user/{id}/personalstats for their trade and sales counts, /v2/user/timestamp for the clock, and
//     /v2/market/bazaar, Torn's weekly bazaar directory, for the top traders.
//   * Torn shares other players' trade counts once a day, not live, so that scripts cannot follow trades as
//     they happen. This script shows those daily counts and does not try to work around that.
//   * At most 40 calls in any 60 seconds per device (Torn allows 100), shared between open tabs.
//     Each player on your list is checked every 5 minutes unless you change or switch off Auto. The list of
//     top traders renews itself once a day (1 to 25 calls), and trade counts are read once a day (1 call per
//     player); Settings can switch off both. Everything pauses while the tab is hidden.
//   * The Item Market helper only marks up listings on the page you are looking at. It stops when
//     the tab is hidden and never raises an alert about a listing.
//   * Attack and Profile are ordinary links that you tap. Nothing is clicked or submitted for you.
//   * Everything is stored on this device. Each key is sent only to the site it belongs to.
//   * It has not been reviewed or approved by Torn staff.

(function () {
  'use strict';

  // =====================================================================
  // CORE: pure logic, no browser access (tested in Node)
  // =====================================================================
  const Core = (function () {
    const VERSION = '1.1.0';
    const LIMITS = {
      callsPerMinute: 40,
      windowMs: 61000,     // a second more than the minute, because a call goes out a moment after it is counted
      maxTargets: 20,      // players you add yourself
      maxTraders: 100,     // and the top traders, from Torn's bazaar directory
      maxSkipped: 5000,
      traderCheckSec: 300, // top traders are checked automatically no more often than this
      directorySec: 86400, // how often the list of top traders is renewed
      directoryRetrySec: 3600,
      directoryStaleSec: 172800, // a list older than this gives way to a new one that is not quite complete
      statsCallsPerMinute: 30, // daily trade counts are fetched freely while fewer calls than this were made
      leastCalls: 4,       // a minute, kept for trade counts and for top traders however short Auto is
      tradeTimesSec: 300,  // Torn Exchange renews its trade times this often, so asking more is no use
      tradeRetrySec: 900,
      tradeNewsSec: 900,   // a trade longer ago than this is not announced
      freshSec: 10,        // a target checked this recently is not fetched again
      exitWarnSec: 15,
      exitEarlySec: 75,    // used in a background tab whose timers the browser runs only once a minute
      exitGraceSec: 60,    // a background tab still announces an exit this long after the timer ended
      exitReturnSec: 3600, // and a tab you come back to, this long
      activityMaxAge: 900, // online/idle/offline changes are announced only between checks this close together
      stateMaxAge: 43200,  // other changes (such as out of hospital) are announced within 12 hours
      clockMaxAge: 1800,
      maxLog: 5000,
      maxNote: 80,
    };
    const SOURCES = ['RR', 'Poker', 'Item Market', 'Bazaar', 'Other'];
    // The directory's own categories. '' is its front page, with the week's top earners and busiest bazaars.
    const DIRECTORY = ['Alcohol', 'Artifact', 'Booster', 'Candy', 'Car', 'Clothing', 'Collectible', 'Defensive', 'Drug',
      'Energy Drink', 'Enhancer', 'Flower', 'Jewelry', 'Material', 'Medical', 'Melee', 'Other', 'Plushie', 'Primary',
      'Secondary', 'Special', 'Supply Pack', 'Temporary', 'Tool'];
    const INTERVALS = [0, 30, 60, 120, 300];
    const MUG = { baseLow: 0.05, baseHigh: 0.10, perMerit: 0.05, maxMerit: 10, clothingCut: 0.75, energy: 25 };
    const DAY = 86400;

    const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

    function clamp(v, min, max, fallback) {
      const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    }

    // "50m", "$1.2b", "750k", "1,250,000" -> dollars. Anything ambiguous ("1,5m") -> null.
    function parseMoney(text) {
      const s = String(text == null ? '' : text).trim().replace(/^\$\s*/, '');
      const m = /^(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*([kmbt])?$/i.exec(s);
      if (!m || (m[1] === undefined && m[2] === undefined)) return null;
      const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[3] || '').toLowerCase()] || 1;
      const value = Math.round(Number((m[1] || '0').replace(/,/g, '') + (m[2] || '')) * mult);
      return Number.isSafeInteger(value) ? value : null;
    }

    function formatMoney(n) {
      if (!isNum(n)) return '-';
      return (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
    }

    function formatShort(n) {
      if (!isNum(n)) return '-';
      const a = Math.abs(n);
      const units = [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']];
      for (const [size, unit] of units) {
        // 999,950 and up would print as "1000k", so it belongs to the next unit.
        if (a >= size * 0.99995 && a >= 1000) {
          const v = a / size;
          return (n < 0 ? '-$' : '$') + v.toFixed(v >= 99.95 ? 0 : v >= 9.995 ? 1 : 2).replace(/\.0+$|(\.\d*?)0+$/, '$1') + unit;
        }
      }
      return formatMoney(n);
    }

    // Accepts an ID, "Name [123]", or a profile/attack link. Returns the ID as a string, or null.
    function parseTargetId(text) {
      const s = String(text == null ? '' : text).trim();
      const m = /^(\d{1,10})$/.exec(s)
        || /[?&#/](?:XID|user2ID|userId)=(\d{1,10})(?!\d)/i.exec(s)
        || /\[(\d{1,10})\]\s*$/.exec(s);
      if (!m) return null;
      const n = Number(m[1]);
      return n > 0 && n <= 2147483647 ? String(n) : null;
    }

    function attackUrl(id) { return 'https://www.torn.com/loader.php?sid=attack&user2ID=' + encodeURIComponent(id); }
    function profileUrl(id) { return 'https://www.torn.com/profiles.php?XID=' + encodeURIComponent(id); }

    function cleanText(v, max) {
      return String(v == null ? '' : v).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max || 120);
    }

    // Torn v2 user profile -> the few fields kept on this device. Null when the reply is not usable.
    function toSnapshot(data, id, fetchedAt) {
      const p = data && data.profile;
      const st = p && p.status;
      if (!st || typeof st.state !== 'string' || String(p.id) !== String(id)) return null;
      const la = p.last_action || {};
      return {
        id: String(id),
        name: cleanText(p.name, 40) || ('Player ' + id),
        level: isNum(p.level) ? p.level : null,
        state: cleanText(st.state, 20),
        description: cleanText(st.description, 120),
        until: isNum(st.until) && st.until > 0 ? st.until : 0,
        activity: ['Online', 'Idle', 'Offline'].includes(la.status) ? la.status : '',
        lastActionAt: isNum(la.timestamp) ? la.timestamp : 0,
        fetchedAt,
      };
    }

    const isTimed = (snap) => !!snap && snap.until > 0 && ['Hospital', 'Jail', 'Federal'].includes(snap.state);

    // "Traveling to Mexico" already says "Traveling", so it replaces the label instead of repeating it.
    function statusLine(snap) {
      const label = statusLabel(snap);
      const about = snap && snap.state !== 'Okay' && !isTimed(snap) ? snap.description : '';
      if (!about || about === label) return { label, about: '' };
      return about.toLowerCase().startsWith(label.toLowerCase()) ? { label: about, about: '' } : { label, about };
    }

    function secondsLeft(snap, now) {
      return isTimed(snap) ? Math.max(0, Math.ceil(snap.until - now)) : null;
    }

    function formatCountdown(sec) {
      if (!isNum(sec)) return '';
      const s = Math.max(0, Math.floor(sec));
      const two = (n) => String(n).padStart(2, '0');
      const h = Math.floor(s / 3600);
      return (h ? h + ':' : '') + two(Math.floor((s % 3600) / 60)) + ':' + two(s % 60);
    }

    function formatAgo(sec) {
      const s = Math.max(0, Math.floor(sec));
      if (s < 60) return s + 's ago';
      if (s < 3600) return Math.floor(s / 60) + 'm ago';
      if (s < DAY) return Math.floor(s / 3600) + 'h ago';
      return Math.floor(s / DAY) + 'd ago';
    }

    // The one-word status: Online / Idle / Offline when they are in Torn and free, otherwise the state.
    function statusLabel(snap) {
      if (!snap) return 'Not checked yet';
      if (snap.state === 'Okay') return snap.activity || 'Okay';
      return snap.state;
    }

    // 'soon' shortly before release, 'out' after it. Once per hospital stay, except that an alert nobody
    // saw is shown when you look at Torn, and one nobody heard is repeated by a tab that can play sound.
    // record: { until, seen, heard } from the last alert for this player. tab: { visible, canSound, lead, brief },
    // where lead is how many seconds ahead to warn, and brief leaves out releases you were not there for.
    function exitAlert(snap, now, record, tab) {
      if (!snap || snap.state !== 'Hospital' || !snap.until) return null;
      if (record && record.until === snap.until
        && (record.seen || (!tab.visible && (record.heard || !tab.canSound)))) return null;
      const left = snap.until - now;
      if (left > tab.lead || left < -(tab.visible && !tab.brief ? LIMITS.exitReturnSec : LIMITS.exitGraceSec)) return null;
      return left > 0 ? 'soon' : 'out';
    }

    function releaseText(snap, now) {
      const left = secondsLeft(snap, now);
      const over = now - snap.until;
      return snap.name + (left > 0 ? ' leaves hospital in ' + left + (left === 1 ? ' second' : ' seconds')
        : over < 60 ? ' should be out of hospital now' : ' should have left hospital ' + formatAgo(over));
    }

    // Sorts moments by how much they matter now: what is coming, soonest first, then what is past, latest first.
    function byMoment(a, b, now) {
      const rank = (t) => (t > now ? t - now : 1e9 + now - t);
      return rank(a) - rank(b);
    }

    // What changed between two checks of a target: { kind, text }, or null.
    function statusChange(prev, next, includeActivity) {
      if (!prev || !next) return null;
      const age = next.fetchedAt - prev.fetchedAt;
      const stateChanged = prev.state !== next.state;
      if (stateChanged ? age > LIMITS.stateMaxAge
        : !includeActivity || !prev.activity || !next.activity || prev.activity === next.activity || age > LIMITS.activityMaxAge) return null;
      const still = { Hospital: ', still in hospital', Jail: ', still in jail', Traveling: ', still traveling', Abroad: ', still abroad' };
      return stateChanged ? {
        kind: 'state',
        text: next.name + ' changed from ' + statusLabel(prev) + ' to ' + statusLabel(next)
          + (age > LIMITS.activityMaxAge ? ', last checked ' + formatAgo(age) : ''),
      } : {
        kind: 'activity',
        text: next.name + ' changed from ' + prev.activity + ' to ' + next.activity + (still[next.state] || ''),
      };
    }

    // With 100 top traders, most changes are noise. Going into or out of hospital, just now, is worth an alert.
    function isTraderNews(prev, next) {
      return !!prev && !!next && prev.state !== next.state && [prev.state, next.state].includes('Hospital')
        && next.fetchedAt - prev.fetchedAt <= LIMITS.activityMaxAge;
    }

    // The day whose counts Torn is showing. It makes new ones just after midnight Torn time; an hour is allowed for that.
    const countsDay = (now) => dayStart(now - 3600);

    // Torn's daily counts for a player. tradedAt is the daily count in which the number of trades last changed,
    // so it is right to within about a day. before is what was kept from an earlier day: more is the
    // difference since then. Null when Torn does not share the number. Torn describes two reply formats for
    // this call, a dated list and plain totals, so both are read.
    function readCounts(data, before, day) {
      const p = data && data.personalstats;
      const list = Array.isArray(p) ? p : [];
      const totals = (p && p.trading) || {};
      const stat = (name, total) => list.find((x) => x && x.name === name && isNum(x.value)) || (isNum(total) ? { value: total } : null);
      const trades = stat('trades', totals.trades);
      const sold = stat('bazaarprofit', (totals.bazaar || {}).profit);
      if (!trades) return null;
      const next = { asked: day, day, trades: trades.value, tradedAt: isNum(trades.timestamp) ? trades.timestamp : 0, sold: sold ? sold.value : null };
      if (before && isNum(before.trades) && before.day < day) {
        next.more = {
          since: before.day,
          trades: Math.max(0, next.trades - before.trades),
          sold: isNum(next.sold) && isNum(before.sold) ? Math.max(0, next.sold - before.sold) : 0,
        };
      }
      return next;
    }

    // A count from an earlier day says which days it covers, so it never reads as if it ran up to today.
    function countsText(c, now) {
      if (!c || !isNum(c.trades)) return '';
      const date = (day) => new Date(day * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
      const old = c.day < countsDay(now);
      // "No trades since" would sound as if it ran up to now, so this names the days it covers.
      if (c.more && !c.more.trades) {
        return 'No trades' + (c.more.sold ? ' and ' + formatShort(c.more.sold) + ' in bazaar sales' : '')
          + (c.day - c.more.since > DAY ? ' from ' + date(c.more.since) + ' to ' + date(c.day - DAY) : ' on ' + date(c.more.since));
      }
      if (c.more) {
        return c.more.trades.toLocaleString('en-US') + (c.more.trades === 1 ? ' trade' : ' trades')
          + (c.more.sold ? ' and ' + formatShort(c.more.sold) + ' in bazaar sales' : '')
          + (old ? ' from ' + date(c.more.since) + ' to ' + date(c.day) : ' since ' + date(c.more.since));
      }
      if (old) return '';
      if (!c.trades) return 'Has never traded';
      if (!c.tradedAt) return '';
      const days = Math.floor((now - c.tradedAt) / DAY);
      return days < 1 ? 'Traded in the last day or two' : 'Last traded about ' + (days + 1) + ' days ago';
    }

    // When each of these players last traded on Torn Exchange, out of its list of active traders. 0 means it
    // lists them without a trade; players it does not list are left out. Null when this is not that list.
    function readTradeTimes(data, ids) {
      const all = data && data.status === 'success' && data.data && data.data.verbose;
      if (!all || typeof all !== 'object' || Array.isArray(all)) return null;
      const out = {};
      ids.forEach((id) => {
        if (!Object.prototype.hasOwnProperty.call(all, id) || !all[id]) return;
        const at = Number(all[id].last_trade);
        out[id] = at > 0 && Number.isFinite(at) ? Math.floor(at) : 0;
      });
      return out;
    }

    // Players whose last trade moved on since the previous look, just now.
    const newTrades = (prev, next, now) => Object.keys(next)
      .filter((id) => isNum(prev[id]) && next[id] > prev[id] && now - next[id] <= LIMITS.tradeNewsSec);

    // Within the last two or three days, as far as daily counts can tell: by comparing two recent ones if there are
    // two, otherwise by the date Torn gives.
    const comparable = (c, now) => !!c.more && (!c.more.trades || c.more.since > now - 3 * DAY);
    const tradedLately = (c, now) => !!c && isNum(c.trades) && (comparable(c, now) ? c.more.trades > 0 : c.tradedAt > now - 2 * DAY);
    // Whether there is anything to tell it by yet.
    const canTellTrades = (c, now) => !!c && isNum(c.trades) && (comparable(c, now) || !!c.tradedAt || !c.trades);

    // One reply from Torn's bazaar directory -> players with what they earned or how many customers they had
    // this week. Null when the reply is not a directory page.
    function readDirectory(data) {
      const b = data && data.bazaar;
      if (!b || ![b.top_grossing, b.busiest, b.specialized].some(Array.isArray)) return null;
      const out = [];
      const take = (list, field, key) => (Array.isArray(list) ? list : []).forEach((x) => {
        const id = x && parseTargetId(x.id);
        if (id) out.push({ id, name: cleanText(x.name, 40), income: 0, customers: 0, [key]: Math.max(0, Number(x[field]) || 0) });
      });
      take(b.top_grossing, 'weekly_income', 'income');
      take(b.busiest, 'weekly_customers', 'customers');
      take(b.specialized, 'weekly_customers', 'customers');
      return out;
    }

    // Top earners first, by income, then everyone else by customers. Keeping only the best 100 after each
    // reply loses nothing, because a player's figures can only go up as more replies come in. The ones left out
    // do not count toward the 100, but they are kept until the list is finished, because you may take one back.
    function rankTraders(players, leftOut) {
      const byId = new Map();
      players.forEach((p) => {
        const known = byId.get(p.id);
        if (!known) byId.set(p.id, Object.assign({}, p));
        else Object.assign(known, { name: known.name || p.name, income: Math.max(known.income, p.income), customers: Math.max(known.customers, p.customers) });
      });
      let room = LIMITS.maxTraders;
      return [...byId.values()].sort((a, b) => b.income - a.income || b.customers - a.customers)
        .filter((p) => room > 0 && (leftOut.has(p.id) || room--));
    }

    function traderText(t) {
      return t.income ? 'Earned ' + formatShort(t.income) + ' this week'
        : t.customers ? t.customers.toLocaleString('en-US') + (t.customers === 1 ? ' customer' : ' customers') + ' this week' : '';
    }

    // Which targets an automatic check should fetch now, most urgent first: a hospital timer that has ended,
    // then whoever is most overdue. tried holds the time of the last attempt, so a check that keeps failing
    // is not repeated any faster than one that works.
    function dueTargets(targets, snaps, now, intervalSec, tried) {
      if (!intervalSec) return [];
      const last = (id) => Math.max((snaps[id] || {}).fetchedAt || 0, (tried && tried[id]) || 0);
      return targets
        .filter((t) => !t.invalid)
        .map((t) => {
          const s = snaps[t.id];
          const age = now - last(t.id);
          const overdue = age / (t.trader ? Math.max(intervalSec, LIMITS.traderCheckSec) : intervalSec);
          const timerEnded = isTimed(s) && s.until + 1 <= now && s.fetchedAt <= s.until;
          const due = age < 0 || overdue >= 1 || (timerEnded && age >= LIMITS.freshSec);
          // The players you added yourself go first. Only a trader whose timer has just ended may come between.
          const urgency = timerEnded ? (t.trader ? 2 : Math.max(3, overdue)) : t.trader ? Math.min(0.99, overdue) : overdue;
          return { id: t.id, due, urgency, last: last(t.id) };
        })
        .filter((x) => x.due)
        .sort((a, b) => b.urgency - a.urgency || a.last - b.last)
        .map((x) => x.id);
    }

    // How many of the calls in a minute automatic checks may spend on top traders: what your own targets leave.
    const traderShare = (ownCount, intervalSec, calls) => Math.max(LIMITS.leastCalls, Math.floor(calls - ownCount * 60 / intervalSec));

    function rollingWindow(stamps, nowMs, cap) {
      const live = (Array.isArray(stamps) ? stamps : [])
        .filter((t) => isNum(t) && t <= nowMs && nowMs - t < LIMITS.windowMs)
        .sort((a, b) => a - b);
      const allowed = live.length < cap;
      return { live, allowed, waitMs: allowed ? 0 : live[live.length - cap] + LIMITS.windowMs - nowMs };
    }

    // What to do about a Torn API error code.
    function describeApiError(code) {
      const stop = (message) => ({ action: 'stop', waitSec: 0, message });
      const wait = (waitSec, message) => ({ action: 'wait', waitSec, message });
      switch (Number(code)) {
        case 1: case 2: return stop('Torn did not accept this API key. Enter it again in Settings.');
        case 10: return stop('Torn is refusing this key because its owner is in federal jail.');
        case 13: return stop('Torn turned this key off because its owner has been inactive. Open Torn, then save the key again.');
        case 16: return stop('This key cannot read player profiles. Create a Public key and save it in Settings.');
        case 18: return stop('This API key is paused. Unpause it in Torn, then save it again in Settings.');
        case 5: return wait(60, 'Torn says too many API calls were made with your key. Checks resume in a minute.');
        case 8: return wait(300, 'Torn is temporarily blocking API calls from this connection. Checks resume in 5 minutes.');
        case 9: return wait(300, 'The Torn API is switched off right now. Checks resume in 5 minutes.');
        case 14: return wait(3600, 'Your key has reached its daily read limit. Checks resume in an hour.');
        case 6: return { action: 'badId', waitSec: 0, message: 'No player has this ID.' };
        default: return Object.assign(wait(30, 'The Torn API returned error ' + cleanText(code, 6) + '. Checks resume in 30 seconds.'), { vague: true });
      }
    }

    // payout = cash x base (5-10%) x (1 + merits + plunder + other), x 0.25 against a 7* Clothing Store worker
    function mugEstimate(input) {
      const cash = clamp(input.cash, 0, Number.MAX_SAFE_INTEGER, 0);
      const bonus = clamp(input.merits, 0, MUG.maxMerit, 0) * MUG.perMerit
        + clamp(input.plunder, 0, 100, 0) / 100
        + clamp(input.other, 0, 100, 0) / 100;
      const cut = input.clothing ? 1 - MUG.clothingCut : 1;
      const energy = clamp(input.energy, 0, 1000, MUG.energy);
      const lowRate = MUG.baseLow * (1 + bonus) * cut;
      const highRate = MUG.baseHigh * (1 + bonus) * cut;
      const low = Math.floor(cash * lowRate + 1e-6);
      const high = Math.floor(cash * highRate + 1e-6);
      return {
        lowRate, highRate, low, high,
        lowPerEnergy: energy ? low / energy : null,
        highPerEnergy: energy ? high / energy : null,
      };
    }

    // Torn's day starts at 00:00 TCT, which is UTC. Weeks here start on Monday.
    const dayStart = (sec) => Math.floor(sec / DAY) * DAY;
    function weekStart(sec) {
      const d = dayStart(sec);
      return d - ((new Date(d * 1000).getUTCDay() + 6) % 7) * DAY;
    }

    function sum(entries) {
      const t = entries.reduce((a, e) => { a.amount += e.amount; a.energy += e.energy; a.count++; return a; },
        { amount: 0, energy: 0, count: 0 });
      t.perEnergy = t.energy ? t.amount / t.energy : null;
      return t;
    }

    function summarize(entries, now) {
      const week = entries.filter((e) => e.at >= weekStart(now) && e.at < weekStart(now) + 7 * DAY);
      return {
        today: sum(week.filter((e) => dayStart(e.at) === dayStart(now))),
        week: sum(week),
        bySource: SOURCES
          .map((source) => Object.assign({ source }, sum(week.filter((e) => e.source === source))))
          .filter((s) => s.count),
      };
    }

    function groupByDay(entries) {
      const days = new Map();
      entries.slice().sort((a, b) => b.at - a.at).forEach((e) => {
        const d = dayStart(e.at);
        if (!days.has(d)) days.set(d, []);
        days.get(d).push(e);
      });
      return [...days].map(([day, list]) => ({ day, entries: list, total: sum(list) }));
    }

    function makeLogEntry(input, at, uid) {
      const amount = parseMoney(input.amount);
      if (amount === null) return { error: 'Enter the amount as a number, such as 1,250,000 or 1.25m.' };
      const energy = clamp(input.energy, 0, 1000, null);
      if (energy === null || !Number.isInteger(energy)) return { error: 'Enter the energy spent as a whole number.' };
      const id = parseTargetId(input.target);
      const name = cleanText(String(input.target || '').replace(/\s*\[\d+\]\s*$/, ''), 40);
      return {
        entry: {
          uid, at, amount, energy,
          targetId: id || '',
          name: id && (/^\d+$/.test(name) || /:\/\//.test(name)) ? 'Player ' + id : name || 'Unknown',
          source: SOURCES.includes(input.source) ? input.source : 'Other',
        },
      };
    }

    // Item Market text helpers
    function firstPrice(text) {
      const m = /\$\s*(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,]*\s*[kmbt]\b)/i.exec(String(text || ''));
      return m ? Number(m[1].replace(/,/g, '')) : null;
    }
    function firstCount(text) {
      const m = /(\d{1,3}(?:,\d{3})+|\d+)/.exec(String(text || ''));
      return m ? Number(m[1].replace(/,/g, '')) : null;
    }
    function itemNameFromHash(hash) {
      const m = /[?&/]itemName=([^&]+)/i.exec(String(hash || ''));
      if (!m) return '';
      try { return cleanText(decodeURIComponent(m[1].replace(/\+/g, ' ')), 40); } catch (e) { return ''; }
    }

    return {
      VERSION, LIMITS, SOURCES, DIRECTORY, INTERVALS, MUG, clamp, parseMoney, formatMoney, formatShort, parseTargetId,
      attackUrl, profileUrl, cleanText, toSnapshot, isTimed, secondsLeft, formatCountdown, formatAgo, statusLabel,
      statusLine, exitAlert, releaseText, byMoment, statusChange, isTraderNews, countsDay, readCounts, countsText, readTradeTimes, newTrades, tradedLately, canTellTrades, readDirectory, rankTraders, traderText, dueTargets, traderShare, rollingWindow, describeApiError, mugEstimate, dayStart, weekStart,
      summarize, groupByDay, makeLogEntry, firstPrice, firstCount, itemNameFromHash,
    };
  })();

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Core;
    return;
  }

  if (document.getElementById('mugdesk-host')) return;

  // =====================================================================
  // STORAGE: userscript storage when present, otherwise this site's localStorage
  // =====================================================================
  const PREFIX = 'mugdesk:';
  const useGM = (function () {
    try {
      if (typeof GM_getValue !== 'function' || typeof GM_setValue !== 'function') return false;
      const probe = GM_getValue(PREFIX + 'settings');
      return !(probe && typeof probe.then === 'function');
    } catch (e) { return false; }
  })();

  // What tabs use to coordinate goes in localStorage, which every open tab sees at once.
  const SHARED = ['calls', 'alerted', 'showing', 'tried'];

  const store = {
    // Internal values that did not fit, by name. They still count, here and on this tab's next pages.
    // While there are any, automatic checks wait.
    unsaved: (() => {
      try { return JSON.parse(window.sessionStorage.getItem(PREFIX + 'unsaved')) || {}; } catch (e) { return {}; }
    })(),
    get full() { return Object.keys(this.unsaved).length > 0; },
    read(name) {
      return useGM && !SHARED.includes(name) ? GM_getValue(PREFIX + name) : window.localStorage.getItem(PREFIX + name);
    },
    get(name, fallback) {
      if (name in this.unsaved) return this.unsaved[name];
      try {
        const raw = this.read(name);
        if (raw === undefined || raw === null || raw === '') return fallback;
        const value = JSON.parse(raw);
        return value === null ? fallback : value;
      } catch (e) { return fallback; }
    },
    // Returns false when the value was not saved. Torn PDA reports no error when storage is full, so
    // the value is read back to be sure.
    set(name, value) {
      try {
        const raw = JSON.stringify(value);
        if (useGM && !SHARED.includes(name)) GM_setValue(PREFIX + name, raw);
        else window.localStorage.setItem(PREFIX + name, raw);
        if (this.read(name) !== raw) return false;
        delete this.unsaved[name];
        return true;
      } catch (e) { return false; }
    },
    // For values the script needs to behave (call times, pauses, statuses, alerts already given).
    keep(name, value) {
      const wasFull = this.full;
      this.unsaved[name] = value;
      Object.keys(this.unsaved).forEach((n) => this.set(n, this.unsaved[n]));
      if (!this.full && !wasFull) return;
      try {
        if (this.full) window.sessionStorage.setItem(PREFIX + 'unsaved', JSON.stringify(this.unsaved));
        else window.sessionStorage.removeItem(PREFIX + 'unsaved');
      } catch (e) { /* they still count on this page */ }
      if (this.full && !wasFull) say(FULL_MESSAGE, true);
      if (!this.full && messageText.textContent === FULL_MESSAGE) say('');
    },
    del(name) {
      delete this.unsaved[name];
      try {
        if (!useGM || SHARED.includes(name)) window.localStorage.removeItem(PREFIX + name);
        else if (typeof GM_deleteValue === 'function') GM_deleteValue(PREFIX + name);
        else GM_setValue(PREFIX + name, '');
      } catch (e) { /* nothing saved, nothing to remove */ }
    },
  };
  // Torn PDA, and browsers without userscript storage, keep the targets and log in that same full storage.
  const FULL_MESSAGE = 'Torn\'s storage on this device is full, so automatic checks are off. '
    + (!useGM || typeof PDA_httpGet === 'function'
      ? 'Delete old mugs, or data kept by other Torn scripts, then press Check all now. Clearing all of Torn\'s browser data would erase your targets and mug log.'
      : 'Delete data kept by other Torn scripts, then press Check all now. Your targets and mug log are stored separately.');

  const DEFAULTS = {
    interval: 300, sound: true, activityAlerts: true,
    market: true, threshold: 50000000, watchAll: true, usePdaKey: true, traders: true, traderAlerts: true, counts: true, tradeAlerts: true,
    plunder: 0, merits: 0, other: 0,
  };
  const asList = (v) => (Array.isArray(v) ? v : []);
  const asMap = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const getSettings = () => Object.assign({}, DEFAULTS, asMap(store.get('settings', {})));
  function setSetting(name, value, message) {
    const saved = store.set('settings', Object.assign(getSettings(), { [name]: value }));
    say(saved ? message || '' : 'This device would not save that setting. Its storage may be full.', !saved);
    return saved;
  }
  const isPlayer = (t) => !!t && /^\d+$/.test(t.id);
  // Players you added yourself. Nothing but you changes this list.
  const getOwn = () => asList(store.get('targets', [])).filter(isPlayer);
  // Top traders: { list, at (how old it is), listed (how many players Torn listed, up to 100), skip (players you
  // removed), build (a renewal in progress), problem and failedAt (of the last renewal, if it did not work out),
  // partly (all but a category or so came in), again (ask at once, because you saved another key) }
  function getDirectory() {
    const d = asMap(store.get('traders', {}));
    return Object.assign({}, d, { list: asList(d.list).filter(isPlayer), skip: asList(d.skip), at: Number(d.at) || 0 });
  }
  function getTraders(own) {
    if (!getSettings().traders) return [];
    const d = getDirectory();
    const leaveOut = new Set(d.skip.concat(own.map((t) => t.id)));
    return d.list.filter((t) => !leaveOut.has(t.id)).map((t) => Object.assign({}, t, { trader: true, note: '', source: 'Bazaar' }));
  }
  const getTargets = () => { const own = getOwn(); return own.concat(getTraders(own)); };
  // The ones whose hospital release you want to hear about.
  const getAlertable = () => (getSettings().traderAlerts ? getTargets() : getOwn());
  const getSnaps = () => asMap(store.get('snaps', {}));
  const getLog = () => asList(store.get('log', [])).filter((e) => e && Number.isFinite(e.amount) && Number.isFinite(e.at));

  // =====================================================================
  // TORN API: one queue, 40 calls per rolling minute across tabs, backs off on errors
  // =====================================================================
  const PDA_KEY = '###PDA-APIKEY###';
  const pdaKeyReady = /^[A-Za-z0-9]{16}$/.test(PDA_KEY);
  const gmRequest = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
  const pdaGet = typeof PDA_httpGet === 'function' ? PDA_httpGet : null;
  let keyInUrl = !gmRequest && !pdaGet; // a plain fetch sends the key the simple way, without a CORS preflight

  function apiKey() {
    const own = store.get('key', '');
    if (typeof own === 'string' && own) return own;
    return pdaKeyReady && getSettings().usePdaKey ? PDA_KEY : '';
  }

  const NO_KEY = 'Add your API key in Settings to check targets.';

  const localSec = () => Date.now() / 1000;
  function clockOffset() {
    const c = asMap(store.get('clock', {}));
    return Number.isFinite(c.offset) ? c.offset : 0;
  }
  const tornNow = () => localSec() + clockOffset();

  function httpGet(url, headers) {
    const timeout = 15000;
    let job;
    if (gmRequest) {
      job = new Promise((resolve, reject) => {
        gmRequest({
          method: 'GET', url, headers, timeout, anonymous: true,
          onload: (r) => resolve({ status: Number(r.status) || 0, text: r.responseText }),
          onerror: () => reject(new Error('network')),
          ontimeout: () => reject(new Error('timeout')),
          onabort: () => reject(new Error('network')),
        });
      });
    } else if (pdaGet) {
      job = Promise.resolve().then(() => pdaGet(url, headers))
        .then((r) => ({ status: Number(r && r.status) || 200, text: r && (r.responseText != null ? r.responseText : r.body) }));
    } else {
      job = window.fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then((r) => r.text().then((text) => ({ status: r.status, text })));
    }
    let timer;
    const limit = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeout + 1000); });
    return Promise.race([job, limit]).finally(() => clearTimeout(timer));
  }

  class ApiProblem extends Error {
    constructor(info) { super(info.message); this.action = info.action; this.waitSec = info.waitSec; }
  }

  // Shared between tabs so one tab's error also pauses the others.
  const getPause = () => asMap(store.get('pause', {}));
  function pauseLeft() {
    const p = getPause();
    if (p.stopped) return Infinity;
    if (!(p.at <= localSec() + 5)) return 0; // set by a clock that has since been put back
    return Math.min(3600, Math.max(0, (Number(p.until) || 0) - localSec()));
  }

  function countCall() {
    const w = Core.rollingWindow(store.get('calls', []), Date.now(), Core.LIMITS.callsPerMinute);
    if (!w.allowed) return Math.max(50, w.waitMs);
    store.keep('calls', w.live.concat(Date.now()));
    return 0;
  }
  // One tab at a time, so two tabs cannot both take the last free slot.
  function takeCallSlot() {
    return navigator.locks ? navigator.locks.request('mugdesk-calls', countCall).catch(countCall) : countCall();
  }
  // For the daily jobs: while one open Torn window is at it, the others leave it alone, so nothing is asked twice.
  function oneWindow(name, work) {
    if (!navigator.locks) return work();
    let asked = false;
    return navigator.locks.request('mugdesk-' + name, { ifAvailable: true }, (lock) => { asked = true; return lock ? work() : undefined; })
      .catch((e) => { if (asked) throw e; return work(); }); // this page may not use locks
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const callsMade = () => Core.rollingWindow(store.get('calls', []), Date.now(), Core.LIMITS.callsPerMinute).live.length;

  // optional: for a call the targets do not depend on. A problem with that call alone does not pause the rest.
  // run: the Check all now that wants this call, so that Stop also works while it waits for its turn.
  // wanted: asked after every wait; when it says no, the call is not made. sent: told just before the call goes out.
  async function callTorn(path, { optional, run, wanted, sent } = {}) {
    let key = '';
    const mayCall = () => {
      key = apiKey(); // you may have removed or replaced it while this waited
      if (!key) throw new ApiProblem({ action: 'stop', waitSec: 0, message: NO_KEY });
      if (pauseLeft() > 0) throw new ApiProblem({ action: 'paused', waitSec: 0, message: getPause().message || 'Checks are paused.' });
      if ((run && run.stop) || document.hidden || (wanted && !wanted())) {
        throw new ApiProblem({ action: 'stopped', waitSec: 0, message: 'You left this page before Torn could be asked. Try again.' });
      }
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      mayCall();
      for (let wait = await takeCallSlot(); wait; wait = await takeCallSlot()) {
        for (const end = Date.now() + Math.min(wait, 2000); Date.now() < end && !(run && run.stop);) await sleep(Math.min(200, Math.max(1, end - Date.now())));
        mayCall();
      }
      mayCall(); // getting a turn takes a moment, and you may have left in it
      if (sent) sent();
      const url = 'https://api.torn.com/v2' + path + (path.includes('?') ? '&' : '?') + 'comment=MugDesk'
        // Skips Torn's 30-second cache. For player stats a timestamp would mean a date in the past instead.
        + (path.includes('/personalstats') ? '' : '&timestamp=' + Math.floor(Date.now() / 1000))
        + (keyInUrl ? '&key=' + encodeURIComponent(key) : '');
      let info = null;
      try {
        const res = await httpGet(url, keyInUrl ? {} : { Authorization: 'ApiKey ' + key });
        let data = null;
        try { data = JSON.parse(res.text); } catch (e) { /* handled below */ }
        if (data && data.error) {
          const code = Number(data.error.code);
          if (code === 1 && !keyInUrl) { keyInUrl = true; continue; } // the header was dropped on the way
          info = Core.describeApiError(code);
          if (optional && (info.vague || code === 6 || code === 16)) {
            info = code === 16 ? { action: 'noAccess', waitSec: 0, message: 'This key has no access to it. A Public key does.' }
              : { action: code === 6 ? 'refused' : 'skip', waitSec: 0, message: 'Torn answered with error ' + Core.cleanText(code, 6) + '.' };
          }
        } else if (data && res.status < 400) {
          return data;
        } else {
          info = optional && res.status !== 429 ? { action: 'skip', waitSec: 0, message: 'Torn sent a reply this script could not read.' }
            : { action: 'wait', waitSec: res.status === 429 ? 60 : 30, message: 'Torn sent a reply this script could not read. Checks resume shortly.' };
        }
      } catch (e) {
        info = { action: 'wait', waitSec: 15, message: 'Could not reach the Torn API. Check your connection; checks resume in 15 seconds.' };
      }
      // A key that was replaced while this call was running must not be marked bad.
      if (info.action === 'stop' && apiKey() === key) store.keep('pause', { stopped: true, message: info.message });
      if (info.action === 'wait') store.keep('pause', { at: localSec(), until: localSec() + info.waitSec, message: info.message });
      throw new ApiProblem(info);
    }
    throw new ApiProblem({ action: 'stop', waitSec: 0, message: 'Torn did not receive your API key. Enter it again in Settings.' });
  }

  // Hospital timers are in Torn's time, so measure how far this device's clock is off. Kept for 30 minutes,
  // or until the device's clock is seen to jump.
  let clockJob = null;
  function syncClock(force) {
    const c = asMap(store.get('clock', {}));
    if (!force && Number.isFinite(c.at) && Math.abs(localSec() - c.at) < Core.LIMITS.clockMaxAge) return Promise.resolve();
    if (clockJob && !force) return clockJob;
    const job = (async () => {
      const t0 = localSec();
      const data = await callTorn('/user/timestamp', force ? {} : { wanted: () => checking.size > 0 }); // nobody waits for it after Stop
      const t1 = localSec();
      if (!Number.isFinite(data.timestamp)) return;
      // Waiting for a free call slot can stretch t0..t1; the reply itself is what matters.
      const offset = data.timestamp + 0.5 - (t1 - t0 < 3 ? (t0 + t1) / 2 : t1);
      store.keep('clock', { offset: Math.abs(offset) < 1.5 ? 0 : offset, at: t1 });
    })().finally(() => { if (clockJob === job) clockJob = null; });
    clockJob = job;
    return job;
  }
  let clockDrift = Date.now() - performance.now();
  function noticeClockJump() {
    const drift = Date.now() - performance.now();
    if (Math.abs(drift - clockDrift) > 1500) store.keep('clock', { offset: clockOffset(), at: 0 });
    clockDrift = drift;
  }

  // =====================================================================
  // TARGET CHECKS
  // =====================================================================
  const checking = new Set();
  let refreshing = null; // { done, total, stop } while Check all now is running
  let apiMessage = false; // the message on show is about a failed check, so a later good check clears it

  // When each target was last asked about, whether or not it worked. Shared, so two open windows take turns.
  const triedAt = (id) => asMap(store.get('tried', {}))[id] || 0;
  function markTried(id) {
    const before = asMap(store.get('tried', {}));
    const now = { [id]: tornNow() };
    getTargets().forEach((t) => { if (t.id !== id && before[t.id]) now[t.id] = before[t.id]; });
    store.keep('tried', now);
  }

  async function checkTarget(id, run) {
    if (checking.has(id)) return;
    checking.add(id);
    renderTargets();
    let tried = triedAt(id);
    try {
      const clock = syncClock(false);
      await (run ? Promise.race([clock, run.halt]) : clock);
      const data = await callTorn('/user/' + encodeURIComponent(id) + '/profile?striptags=true', {
        run,
        // Not if you removed them while this waited for its turn, or another window has just asked.
        wanted: () => triedAt(id) === tried && getTargets().some((t) => t.id === id),
        sent: () => { markTried(id); tried = triedAt(id); },
      });
      const next = Core.toSnapshot(data, id, tornNow());
      if (!next) throw new ApiProblem({ action: 'retry', waitSec: 0, message: 'Torn sent a profile without a status. Try again.' });
      if (!getTargets().some((t) => t.id === id)) return; // removed while the call was running
      const snaps = getSnaps();
      const prev = snaps[id];
      snaps[id] = next;
      store.keep('snaps', snaps);
      if (apiMessage) say('');
      const change = Core.statusChange(prev, next, getSettings().activityAlerts);
      const wanted = getOwn().some((t) => t.id === id) || (getSettings().traderAlerts && Core.isTraderNews(prev, next));
      if (change && wanted) announceChange(id, change, next.state === 'Okay');
    } catch (e) {
      if (e.action === 'badId') {
        const own = getOwn();
        if (own.some((t) => t.id === id)) store.set('targets', own.map((t) => (t.id === id ? Object.assign({}, t, { invalid: true }) : t)));
        else leaveOut(id);
      } else if (e.action !== 'stopped') {
        say(e instanceof ApiProblem ? e.message : 'Something went wrong while checking. Try again.', true);
        apiMessage = true;
      }
      throw e;
    } finally {
      checking.delete(id);
      renderTargets();
    }
  }

  async function refreshAll() {
    if (store.full) {
      store.keep('tried', store.get('tried', {})); // there may be room again
      if (store.full) say(FULL_MESSAGE, true);
    }
    const now = tornNow();
    const snaps = getSnaps();
    const checkedAt = (t) => (snaps[t.id] || {}).fetchedAt || 0;
    // Yours first, then the traders checked longest ago, so pressing it again carries on where it stopped.
    const todo = getTargets().filter((t) => !t.invalid && !(Math.abs(now - checkedAt(t)) < Core.LIMITS.freshSec))
      .sort((a, b) => !!a.trader - !!b.trader || (a.trader ? checkedAt(a) - checkedAt(b) : 0));
    if (!getTargets().length) return say('Add a target first.');
    if (!apiKey()) return say(NO_KEY, true);
    if (!todo.length) return store.full ? undefined : say('Everyone was checked in the last ' + Core.LIMITS.freshSec + ' seconds.');
    const run = refreshing = { done: 0, total: todo.length, stop: false };
    run.halt = new Promise((resolve, reject) => {
      run.cancel = () => { run.stop = true; reject(new ApiProblem({ action: 'stopped', waitSec: 0, message: '' })); };
    });
    run.halt.catch(() => {}); // nothing may be waiting for it
    const perMinute = Core.LIMITS.callsPerMinute;
    const about = todo.length > perMinute ? 'Checking ' + todo.length + ' players takes about ' + Math.ceil(todo.length / perMinute) + ' minutes, to stay well under Torn\'s limit. Keep this page open.' : '';
    if (about && !store.full) say(about);
    const over = () => run.stop || document.hidden;
    let problem = ''; // why it could not go on
    let hopeless = false; // until you do something about your key
    let last = ''; // why the last one that failed did
    const STOPPED = ' Check all now has stopped. Press it again later.';
    let misses = 0; // in a row
    let failed = 0;
    try {
      while (todo.length && !over()) {
        const t = todo[0];
        if (!getTargets().some((x) => x.id === t.id)) { todo.shift(); run.total--; continue; } // removed meanwhile
        try {
          await checkTarget(t.id, run);
          misses = 0;
        } catch (e) {
          if (over()) break;
          if (e.action === 'stop') { problem = e.message; hopeless = true; break; }
          last = e instanceof ApiProblem ? e.message : 'Something went wrong while checking. Try again.';
          if (['wait', 'paused'].includes(e.action)) {
            last += STOPPED;
            // Sits out a short pause, then asks once more about the same player. A long pause ends the run.
            if (++misses > 4 || pauseLeft() > 60) { problem = e.message; break; }
            while (pauseLeft() > 0 && !over()) await sleep(200);
            if (!t.again) { t.again = true; continue; }
          }
          if (e.action !== 'badId' && e.action !== 'stopped') failed++;
        }
        todo.shift();
        run.done++;
      }
    } finally {
      refreshing = null;
      const count = run.done + ' of ' + run.total;
      const reached = run.done - failed;
      if (problem) { say(problem + (reached ? ' Check all now stopped after ' + reached + ' of ' + run.total + '. Press it again later to carry on.' : hopeless ? '' : STOPPED), true); apiMessage = true; }
      else if (undoAction) { /* leave that message and its button alone */ }
      else if (store.full) say(FULL_MESSAGE, true);
      else if (run.stop) say('Stopped after ' + count + ' players.');
      else if (todo.length) say('Check all now stopped after ' + count + ' players, because you left this page. Press it again to carry on.');
      else if (failed && !reached) { say(last, true); apiMessage = true; }
      else if (about || failed) say(failed ? 'Checked ' + reached + ' of ' + run.total + ' players. Torn did not answer for the others.' : 'Checked all ' + run.total + ' players.');
      renderTargets();
    }
  }

  function autoCheck() {
    const interval = getSettings().interval;
    if (!interval || document.hidden || checking.size >= 2 || store.full || !apiKey() || pauseLeft() > 0) return;
    // Until today's trade counts are in, a few calls a minute are left for them.
    const room = Core.LIMITS.callsPerMinute - (nextCount() ? Core.LIMITS.leastCalls : 0);
    if (!refreshing && callsMade() >= room) return;
    const targets = getTargets();
    const now = tornNow();
    const tried = asMap(store.get('tried', {}));
    // Top traders use only what your own targets leave. During Check all now, that run checks them.
    const own = targets.filter((t) => !t.trader && !t.invalid).length;
    const justAsked = (sec) => targets.filter((t) => t.trader && Math.abs(now - tried[t.id]) < sec).length;
    const traders = !refreshing && justAsked(60) < Core.traderShare(own, interval, room);
    const due = Core.dueTargets(traders ? targets : targets.filter((t) => !t.trader), getSnaps(), now, interval, tried).filter((id) => !checking.has(id));
    // When your own targets could use every call, a trader still gets one now and then.
    const turn = traders && own * 60 / interval >= room - Core.LIMITS.leastCalls && !justAsked(60 / Core.LIMITS.leastCalls);
    const next = (turn && due.find((id) => targets.some((t) => t.trader && t.id === id))) || due[0];
    if (next) checkTarget(next).catch(() => {});
  }

  // =====================================================================
  // TOP TRADERS: the week's top 100 sellers in Torn's own bazaar directory, renewed once a day
  // =====================================================================
  let directoryJob = false;
  let directoryNoRoom = false; // this device would not save the list, so do not fetch it again on this page
  let directoryRest = 0; // after a reply that did not come, wait a little before asking again

  function saveTraders(d) {
    if (store.set('traders', d)) return true;
    directoryNoRoom = true;
    const old = getDirectory(); // what is saved now, with whatever list you had
    delete old.build;
    delete old.again;
    store.set('traders', Object.assign(old, { failedAt: localSec(), problem: 'This device has no room to save the top traders.' }));
    return false;
  }

  // One call at a time, saved after each, so opening another Torn page carries on instead of starting over.
  async function renewTraders() {
    if (directoryJob || directoryNoRoom || !getSettings().traders || document.hidden || store.full || !apiKey() || pauseLeft() > 0 || performance.now() < directoryRest) return;
    let d = getDirectory();
    const within = (time, span) => { const age = localSec() - (Number(time) || 0); return age > -60 && age < span; };
    const pagesLeft = (x) => asList((x.build || {}).todo);
    if (d.build && !within(d.build.started, pagesLeft(d).length ? Core.LIMITS.directoryRetrySec : Core.LIMITS.directorySec)) delete d.build; // too old to go on with
    if (!d.build) {
      if (!d.again && (within(d.failedAt, d.partly ? Core.LIMITS.directorySec : Core.LIMITS.directoryRetrySec) || (!d.problem && within(d.at, Core.LIMITS.directorySec)))) return;
      delete d.again;
      d.build = { started: localSec(), todo: [''], total: 1, list: [], seen: [], misses: 0, tries: {} };
      if (!saveTraders(d)) return;
    }
    if (!pagesLeft(d).length) { finishTraders(d); return; }
    const page = pagesLeft(d)[0];
    directoryJob = true;
    try { await oneWindow('traders', () => readDirectoryPage(page)); }
    finally {
      directoryJob = false;
      renderTargets();
      renderSettings();
    }
  }
  const isNext = (d, page) => asList((d.build || {}).todo)[0] === page;
  async function readDirectoryPage(page) {
    if (!isNext(getDirectory(), page)) return; // another window has just done this one
    let found = null;
    let problem = 'Torn sent a list this script could not read.';
    let hopeless = false;
    try {
      found = Core.readDirectory(await callTorn('/market/bazaar' + (page ? '?cat=' + encodeURIComponent(page) : ''), { optional: true }));
    } catch (e) {
      if (['wait', 'stop', 'paused', 'stopped'].includes(e.action)) return; // this page is asked for again later
      if (e instanceof ApiProblem) problem = e.message;
      hopeless = e.action === 'noAccess';
    }
    const d = getDirectory(); // you may have removed someone meanwhile
    if (!isNext(d, page) || !getSettings().traders) return;
    const build = d.build;
    build.todo.shift();
    if (found) {
      build.misses = 0;
      delete build.problem;
      const leftOut = leftOutOf(d);
      build.list = Core.rankTraders(asList(build.list).concat(found), leftOut);
      build.seen = [...new Set(asList(build.seen).concat(found.map((p) => p.id)))].slice(0, Core.LIMITS.maxTraders);
      if (!page && build.list.filter((t) => !leftOut.has(t.id)).length < Core.LIMITS.maxTraders) {
        build.todo = Core.DIRECTORY.slice();
        build.total = 1 + build.todo.length;
      }
    } else {
      // Asked for again after the others. One list Torn never gives is left out in the end, and when it gives
      // nothing for a minute or two, the rest is left for another time.
      build.problem = problem;
      build.misses++;
      build.tries[page] = (build.tries[page] || 0) + 1;
      build.gaveUp = hopeless || build.misses > 6;
      const drop = build.gaveUp || (page && build.tries[page] >= 3);
      if (build.gaveUp) build.todo = [];
      else if (!drop) build.todo.push(page);
      if (drop) build.lost = problem;
      directoryRest = performance.now() + 5000 * build.misses;
    }
    if (saveTraders(d) && !build.todo.length) finishTraders(d);
  }
  // Players the list of top traders leaves out: your own targets, and the ones you removed.
  const leftOutOf = (d) => new Set(d.skip.concat(getOwn().map((t) => t.id)));

  // Puts a finished list in place, though never while you are looking at the old one.
  function finishTraders(d) {
    const build = d.build;
    const isFirst = !d.list.length;
    if (!isFirst && !drawer.hidden && currentTab === 'targets') return;
    delete d.build;
    const leftOut = leftOutOf(d);
    const list = build.list.filter((t) => !leftOut.has(t.id)).slice(0, Core.LIMITS.maxTraders);
    // A hundred without one of the categories is still a whole list. Less than a whole list does not push out a
    // longer one, unless it is nearly as long, or the old one is out of date.
    const whole = !build.lost || (list.length >= Core.LIMITS.maxTraders && !build.gaveUp);
    const nearly = !build.gaveUp && (list.length >= d.list.length * 0.8 || Math.abs(localSec() - d.at) > Core.LIMITS.directoryStaleSec);
    const better = list.length > 0 && (whole || nearly || list.length > d.list.length);
    d.partly = better && !whole && !build.gaveUp && !isFirst; // a category Torn never gives is not worth asking for every hour
    if (better) Object.assign(d, { list, at: build.started, listed: asList(build.seen).length });
    if (better && whole) { delete d.problem; delete d.failedAt; }
    else {
      d.failedAt = localSec();
      d.problem = (better ? 'Torn did not give the whole list. ' : isFirst ? 'Could not get this week\'s top traders. ' : 'Could not renew the list. ') + (build.lost || 'Torn listed nobody.');
    }
    if (!saveTraders(d)) return;
    forgetOthers();
    if (isFirst && d.list.length) {
      say('Added this week\'s top ' + d.list.length + ' traders to your targets. '
        + (getSettings().interval ? 'Their status fills in over the next few minutes.' : 'Press Check all now to see who is free.'));
    }
  }

  // Statuses and alert records of players no longer on either list.
  function forgetOthers() {
    const ids = new Set(getTargets().map((t) => t.id));
    ['snaps', 'alerted', 'counts'].forEach((name) => {
      const all = asMap(store.get(name, {}));
      const kept = Object.fromEntries(Object.entries(all).filter(([id]) => ids.has(id)));
      if (Object.keys(kept).length !== Object.keys(all).length) store.set(name, kept);
    });
  }

  // Torn counts everyone's trades once a day, just after midnight Torn time. One call per player per day, yours
  // first, one at a time. Freely while few other calls are made, otherwise a few a minute, whatever Auto is set to.
  // Stored per player: what Core.readCounts gave, asked (the day Torn was last asked) and none (why it gave nothing then).
  let countsJob = false;
  let countsRest = 0;
  let lastCount = -Infinity;
  const countMisses = new Map();
  const getCounts = () => asMap(store.get('counts', {}));
  function countsSoFar() {
    const counts = getCounts();
    const today = Core.countsDay(tornNow());
    const all = getTargets().filter((t) => !t.invalid);
    const asked = all.filter((t) => (counts[t.id] || {}).asked === today);
    const shared = asked.some((t) => !counts[t.id].none);
    return {
      all: all.length, asked: asked.length,
      left: all.filter((t) => (counts[t.id] || {}).asked !== today),
      // Torn shares them with nobody today, so it is not worth asking on until tomorrow.
      refused: !shared && asked.length > 0 && asked.length >= Math.min(5, all.length),
      noAccess: asked.some((t) => counts[t.id].none === 'key'),
    };
  }
  const countsPaused = () => tornNow() % 86400 < 3600; // a new count could still be taken for yesterday's
  function nextCount() {
    if (!getSettings().counts || countsPaused()) return null;
    const c = countsSoFar();
    const misses = (t) => countMisses.get(t.id) || 0;
    return c.refused ? null : c.left.sort((a, b) => misses(a) - misses(b))[0] || null;
  }
  async function readTradeCounts() {
    if (countsJob || directoryJob || refreshing || document.hidden || store.full || !apiKey() || pauseLeft() > 0 || performance.now() < countsRest) return;
    const calls = callsMade();
    if (calls >= Core.LIMITS.callsPerMinute) return;
    if ((checking.size || calls >= Core.LIMITS.statsCallsPerMinute) && performance.now() - lastCount < 60000 / Core.LIMITS.leastCalls) return;
    if (!nextCount()) return;
    countsJob = true;
    try { await oneWindow('counts', readNextCount); }
    finally { countsJob = false; }
  }
  async function readNextCount() {
    const next = nextCount();
    if (!next) return;
    lastCount = performance.now();
    const day = Core.countsDay(tornNow());
    let found;
    try {
      const data = await callTorn('/user/' + encodeURIComponent(next.id) + '/personalstats?stat=trades,bazaarprofit', { optional: true });
      if (!data.personalstats || typeof data.personalstats !== 'object') throw new ApiProblem({ action: 'skip', waitSec: 0, message: '' });
      found = Core.readCounts(data, getCounts()[next.id], day) || { none: 'private' };
    } catch (e) {
      if (['wait', 'stop', 'paused', 'stopped'].includes(e.action)) return;
      if (e.action === 'noAccess' || e.action === 'refused') found = { none: e.action === 'noAccess' ? 'key' : 'private' };
      else { // an error on Torn's side: leave it a minute, then go on with the others first
        countsRest = performance.now() + 60000;
        countMisses.set(next.id, (countMisses.get(next.id) || 0) + 1);
        if (countMisses.get(next.id) < 3) return;
        found = { none: 'private' };
      }
    }
    const counts = getCounts();
    counts[next.id] = Object.assign(found.none ? Object.assign({}, counts[next.id]) : {}, found, { asked: day }); // no answer keeps the earlier number
    store.keep('counts', counts);
  }

  // Torn Exchange, only with a key of your own from that site. A trader there buys items, so a trade means
  // they just paid cash out.
  // Stored: at (when it was last asked), pending (no answer yet), seen (when it last answered), times, wait
  // (seconds until it may be asked again), limited (it asked for that wait), problem, stopped (the key was refused).
  let tradesJob = false;
  let lastTradesCall = -Infinity;
  const getTrades = () => {
    const x = asMap(store.get('trades', {}));
    return {
      at: Number(x.at) || 0, seen: Number(x.seen) || 0, wait: Number(x.wait) || 0, times: asMap(x.times), problem: x.problem || '',
      pending: !!x.pending, limited: !!x.limited, stopped: !!x.stopped,
    };
  };
  // More than an hour after the last answer, the times say too little about now to show them.
  function tradeTimes() {
    const x = getTrades();
    return store.get('teKey', '') && Math.abs(localSec() - x.seen) < 3600 ? x.times : {};
  }
  // For another key, or none. A wait Torn Exchange asked for still holds.
  function forgetTrades() {
    const x = getTrades();
    if (x.limited) store.keep('trades', Object.assign(x, { stopped: false, times: {}, seen: 0 }));
    else store.del('trades');
  }
  async function readTradeTimes() {
    const key = store.get('teKey', '');
    if (!key || tradesJob || document.hidden || store.full || performance.now() - lastTradesCall < 7000) return; // their limit is 10 a minute
    const before = getTrades();
    const age = localSec() - before.at;
    // If you opened another page before the answer came, it is asked again after half a minute.
    const gap = before.pending ? 30 : Math.max(Core.LIMITS.tradeTimesSec, before.wait);
    if (before.stopped || (age > -60 && age < gap)) return;
    lastTradesCall = performance.now();
    tradesJob = true;
    store.keep('trades', Object.assign({}, before, { at: localSec(), wait: 0, limited: false, pending: true })); // other tabs now wait their turn
    const failed = (problem, more) => Object.assign({}, before, { at: localSec(), wait: Core.LIMITS.tradeRetrySec, limited: false, pending: false, problem }, more);
    try {
      let next;
      try {
        const res = await httpGet('https://tornexchange.com/api/active_traders?key=' + encodeURIComponent(key), {});
        let data = null;
        try { data = JSON.parse(res.text); } catch (e) { /* handled below */ }
        const times = Core.readTradeTimes(data, getTargets().map((t) => t.id));
        if (res.status === 429 || (data && data.rate_limited)) next = failed('Torn Exchange asked for fewer calls.', { limited: true, wait: Core.clamp(data && data.retry_after, Core.LIMITS.tradeRetrySec, 172800, Core.LIMITS.tradeRetrySec) });
        else if (res.status === 401 || (data && /api key/i.test(data.message))) next = failed('Torn Exchange did not accept this key. Copy the TE API key from your profile page there and save it again.', { stopped: true });
        else if (!times) next = failed('Torn Exchange sent a reply this script could not read.');
        else next = { at: localSec(), seen: localSec(), times };
      } catch (e) { next = failed('Could not reach Torn Exchange.'); }
      if (store.get('teKey', '') !== key) return; // replaced or removed while this was running
      store.keep('trades', next);
      if (next.problem || !getSettings().tradeAlerts) return;
      const now = tornNow();
      const snaps = getSnaps();
      const targets = getTargets();
      Core.newTrades(before.times, next.times, now).forEach((id) => {
        const name = (snaps[id] || targets.find((t) => t.id === id) || {}).name || 'Player ' + id;
        const text = name + ' traded on Torn Exchange ' + Core.formatAgo(now - next.times[id]);
        showNote(id, text);
        showAlerts();
        announce(text);
      });
    } finally { tradesJob = false; renderTargets(); if (currentTab === 'settings') renderSettings(); }
  }
  function tradesState() {
    if (!store.get('teKey', '')) return 'Off. It needs your own free Torn Exchange key: sign in at tornexchange.com and copy the TE API key from your profile page.';
    const x = getTrades();
    if (x.problem) return x.problem + (x.stopped ? '' : ' It tries again by itself.');
    if (!x.seen) return 'Asking Torn Exchange.';
    const all = getTargets();
    const on = all.filter((t) => x.times[t.id] !== undefined).length;
    return on + ' of the ' + all.length + ' players on your list ' + (on === 1 ? 'trades' : 'trade') + ' there. Looked ' + Core.formatAgo(localSec() - x.seen) + '.';
  }

  // Players you remove stay off, also when the list is renewed. They leave the list itself too, which makes
  // room, so this works even when storage is full.
  function leaveOut(id) {
    const d = getDirectory();
    d.list = d.list.filter((t) => t.id !== id);
    d.skip = d.skip.filter((x) => x !== id).concat(id).slice(-Core.LIMITS.maxSkipped);
    return store.set('traders', d);
  }
  function takeBack(id, trader, index) {
    const d = getDirectory();
    d.skip = d.skip.filter((x) => x !== id);
    if (trader && !d.list.some((t) => t.id === id)) d.list.splice(Math.min(index, d.list.length), 0, trader);
    return store.set('traders', d);
  }

  // How many calls a minute it would take to check everyone as often as Auto says.
  function callsWanted() {
    const s = getSettings();
    const own = getOwn().filter((t) => !t.invalid);
    const traders = getTraders(own).length;
    return s.interval ? { own: own.length * 60 / s.interval, traders: traders * 60 / Math.max(s.interval, Core.LIMITS.traderCheckSec) } : { own: 0, traders: 0 };
  }

  function countsState() {
    if (!getSettings().counts) return 'Trade counts are switched off in Settings.';
    const c = countsSoFar();
    if (c.refused) return c.noAccess ? 'This API key cannot read trade counts. A Public key can.' : 'Torn is not sharing trade counts today. This tries again tomorrow.';
    if (!c.left.length) {
      const counts = getCounts();
      const now = tornNow();
      return getTargets().some((t) => Core.canTellTrades(counts[t.id], now)) ? 'Nobody here is known to have traded in the last two or three days.'
        : 'This works from tomorrow, when there are two daily counts to compare.';
    }
    if (!apiKey()) return 'Save an API key in Settings to see who has traded.';
    if (pauseLeft() > 0) return getPause().message || 'Checks are paused.';
    if (store.full) return FULL_MESSAGE;
    if (countsPaused()) return 'Torn is making new trade counts now. They are read from 01:00 Torn time.';
    const w = callsWanted();
    return 'Reading today\'s trade counts, ' + c.asked + ' of ' + c.all + ' so far. '
      + (w.own + w.traders < Core.LIMITS.statsCallsPerMinute ? 'Tap Traded lately again in a few minutes.' : 'This can take half an hour, because Auto is set to check often.');
  }

  function traderState() {
    const d = getDirectory();
    const problem = d.problem ? ' ' + d.problem + (d.build && !d.build.todo.length ? ' It tried again: reopen this tab.' : d.partly ? ' It tries again tomorrow.' : ' It tries again within the hour.') : '';
    if (!apiKey()) return 'Save an API key in Settings, and this week\'s top 100 traders are added here by themselves.';
    if (!d.list.length) {
      if (pauseLeft() > 0) return getPause().message || 'Checks are paused.';
      if (d.build) {
        return 'Getting this week\'s top traders from Torn, step ' + Math.min(d.build.total, d.build.total - d.build.todo.length + 1) + ' of ' + d.build.total + '.'
          + (d.build.problem ? ' ' + d.build.problem + ' Trying again.' : '');
      }
      return problem.trim() || 'Getting this week\'s top traders from Torn.';
    }
    return 'The bazaars that earned most this week, then the busiest, from Torn\'s own directory. '
      + (!problem && d.listed < Core.LIMITS.maxTraders ? 'Torn listed only ' + d.listed + '. ' : '') + 'Updated ' + Core.formatAgo(localSec() - d.at) + '.' + problem;
  }

  // Browsers slow a background tab's timers to about once a minute. A small worker keeps the one-second
  // tick going there. It only counts time; background tabs never call the API.
  let ticker = null;
  let tickerBlocked = false; // by the browser or the site. Trying again would look like a working tick.
  let lastBeat = -Infinity;
  function startTicker() {
    if (ticker || tickerBlocked || !getTargets().length) return;
    try {
      const url = URL.createObjectURL(new Blob(['setInterval(function () { postMessage(0); }, 1000);'], { type: 'text/javascript' }));
      ticker = new Worker(url);
      lastBeat = performance.now();
      ticker.onmessage = () => { lastBeat = performance.now(); checkTimers(); };
      ticker.onerror = () => { tickerBlocked = true; stopTicker(); };
    } catch (e) { tickerBlocked = true; stopTicker(); }
  }
  function stopTicker() {
    if (ticker) ticker.terminate();
    ticker = null;
    lastBeat = -Infinity;
  }

  // The release warning runs from the stored release time, so it needs no API call.
  function checkTimers() {
    const now = tornNow();
    const snaps = getSnaps();
    const targets = getAlertable();
    const visible = !document.hidden;
    // The tab you are looking at does the announcing. It says so here while a release is near.
    if (visible) {
      const near = targets.some((t) => { const left = Core.secondsLeft(snaps[t.id], now); return left > 0 && left < 90; });
      if (near) store.keep('showing', Date.now());
    } else if (Math.abs(Date.now() - (Number(store.get('showing', 0)) || 0)) < 3000) return;
    // Without the steady tick, warn early and say how long is left, because the next tick may come too late.
    const lead = visible || performance.now() - lastBeat < 5000 ? Core.LIMITS.exitWarnSec : Core.LIMITS.exitEarlySec;
    const tab = { visible, lead, canSound: canSound() };
    const alerted = asMap(store.get('alerted', {}));
    targets.filter((t) => Core.exitAlert(snaps[t.id], now, alerted[t.id], Object.assign({ brief: t.trader }, tab)))
      .map((t) => snaps[t.id])
      .sort((a, b) => Core.byMoment(a.until, b.until, now))
      .forEach((snap) => {
        alerted[snap.id] = { until: snap.until, seen: visible, heard: tab.canSound };
        store.keep('alerted', alerted);
        announceRelease(snap);
      });
  }

  function addTarget(id, note, source) {
    const targets = getOwn();
    if (targets.some((t) => t.id === id)) return { ok: false, message: 'You are already watching this player.' };
    if (targets.length >= Core.LIMITS.maxTargets) {
      return { ok: false, message: 'You can add up to ' + Core.LIMITS.maxTargets + ' targets yourself. Remove one first.' };
    }
    const target = { id, note: Core.cleanText(note, Core.LIMITS.maxNote), source: Core.SOURCES.includes(source) ? source : 'Other', addedAt: Math.floor(localSec()) };
    if (!store.set('targets', [target].concat(targets))) return { ok: false, message: 'This device would not save the target. Its storage may be full.' };
    if (apiKey()) checkTarget(id).catch(() => {});
    return { ok: true, message: apiKey() ? 'Added.' : 'Added. Save an API key in Settings to see their status.' };
  }

  function removeTarget(id) {
    const targets = getOwn();
    const index = targets.findIndex((t) => t.id === id);
    const removed = targets[index];
    const d = getDirectory();
    const place = d.list.findIndex((t) => t.id === id);
    const listed = d.list[place];
    if (!removed && !listed) return;
    if ((removed && !store.set('targets', targets.filter((t) => t.id !== id))) || (!leaveOut(id) && listed)) {
      renderTargets();
      say('This device would not save that. Its storage may be full.', true);
      return;
    }
    const snaps = getSnaps();
    const snap = snaps[id];
    delete snaps[id];
    store.keep('snaps', snaps);
    const counts = getCounts();
    const count = counts[id];
    if (count) { delete counts[id]; store.set('counts', counts); }
    const alerted = asMap(store.get('alerted', {}));
    const record = alerted[id];
    delete alerted[id];
    store.keep('alerted', alerted);
    dropAlerts((x) => x.id === id);
    notes = notes.filter((n) => n.id !== id);
    const hadFocus = rows.has(id) && hasFocus(rows.get(id).node);
    showAlerts();
    renderTargets();
    refreshMarket();
    say('Removed ' + (snap ? snap.name : (listed && listed.name) || 'player ' + id) + '.', false, () => {
      const now = getOwn();
      if (now.some((t) => t.id === id) || (removed && now.length >= Core.LIMITS.maxTargets)) return;
      if (removed) now.splice(Math.min(index, now.length), 0, removed);
      const back = store.set('targets', now) && (d.skip.includes(id) || takeBack(id, listed, place));
      if (record) store.keep('alerted', Object.assign(asMap(store.get('alerted', {})), { [id]: record }));
      if (snap) store.keep('snaps', Object.assign(getSnaps(), { [id]: snap }));
      if (count) store.set('counts', Object.assign(getCounts(), { [id]: count }));
      if (!back) say('This device would not save the target. Its storage may be full.', true);
      drawTargets(); // straight back to where it was, without holding the others still
      if (rows.has(id)) bringIntoView(rows.get(id).node);
      refreshMarket();
    });
    if (hadFocus) undoButton.focus({ preventScroll: true });
  }

  // =====================================================================
  // SOUND: short tones made in the browser. Browsers allow it only after you touch the page.
  // =====================================================================
  let audio = null;
  function unlockAudio() {
    if (!getSettings().sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audio = audio || new Ctx();
      if (audio.state !== 'running') audio.resume().catch(() => {});
    } catch (e) { audio = null; }
  }
  function chime() {
    if (!audio || audio.state !== 'running') return false;
    [660, 880, 660].forEach((freq, i) => {
      const t = audio.currentTime + i * 0.16;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain); gain.connect(audio.destination);
      osc.start(t); osc.stop(t + 0.15);
    });
    return true;
  }

  // With sound switched off there is nothing to hear, so no other tab needs to try.
  const canSound = () => !getSettings().sound || !!(audio && audio.state === 'running');
  let lastNoise = -Infinity;
  function makeNoise() {
    if (!getSettings().sound || performance.now() - lastNoise < 2000) return;
    lastNoise = performance.now();
    chime();
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* not supported */ }
  }

  // =====================================================================
  // INTERFACE: built with createElement and text nodes only, inside a shadow root
  // =====================================================================
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'htmlFor') node[k] = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    });
    children.flat().forEach((c) => { if (c !== null && c !== undefined && c !== false) node.append(c); });
    return node;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .root {
    --ground: #22303b; --raised: #2d3e4b; --line: #4a5f6e; --text: #f0f4f5; --quiet: #b3c2cb;
    --brass: #e9b949; --brass-ink: #2b2005; --rose: #f08d94; --mint: #8fd3b4;
    font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: var(--text);
    text-align: left; -webkit-text-size-adjust: 100%;
  }
  button, input, select { font: inherit; color: inherit; margin: 0; }
  button, a.btn {
    min-height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; background: transparent;
    color: var(--text); cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; justify-content: center;
    white-space: nowrap; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
  }
  .strong, a.btn.strong { background: var(--brass); border-color: var(--brass); color: var(--brass-ink); font-weight: 650; }
  button.plain { border-color: transparent; color: var(--quiet); padding: 0 8px; }
  button:disabled, button[aria-disabled=true] { opacity: .55; cursor: default; }
  :focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
  input, select {
    min-height: 40px; width: 100%; min-width: 0; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px;
    background: #1a262f; font-size: 16px;
  }
  select { appearance: auto; }
  input[type=checkbox] { min-height: 0; width: 20px; height: 20px; flex: none; accent-color: var(--brass); }
  input::placeholder { color: #8ea1ad; }
  a { color: var(--text); }

  .pill {
    position: fixed; z-index: 99990; min-height: 40px; min-width: 56px; padding: 0 10px; background: var(--ground);
    border: 1px solid var(--line); font-weight: 650; font-variant-numeric: tabular-nums; touch-action: none; user-select: none;
    -webkit-user-select: none; box-shadow: 0 2px 6px rgba(0,0,0,.45);
  }
  .pill.left { left: 0; border-left: 0; border-radius: 0 8px 8px 0; }
  .pill.right { right: 0; border-right: 0; border-radius: 8px 0 0 8px; }
  .pill.docked { position: static; margin: 12px auto; display: flex; border: 1px solid var(--line); border-radius: 8px; box-shadow: none; }
  .pill.alerting, .pill.closing { background: var(--brass); color: var(--brass-ink); }

  .dock { position: fixed; z-index: 99991; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; pointer-events: none; }
  .drawer {
    position: relative; pointer-events: auto; flex: none; max-height: min(64vh, 580px, var(--room)); display: flex; flex-direction: column;
    background: var(--ground); border-top: 2px solid var(--brass); box-shadow: 0 -4px 18px rgba(0,0,0,.5);
  }
  .tabs { display: flex; align-items: stretch; border-bottom: 1px solid var(--line); flex: none; }
  .tabs button { flex: 1 1 auto; min-height: 44px; padding: 0 6px; border: 0; border-radius: 0; color: var(--quiet); }
  .tabs button[aria-selected=true] { color: var(--text); font-weight: 650; box-shadow: inset 0 -3px 0 var(--brass); }
  .tabs .close { flex: 0 0 auto; padding: 0 12px; border-left: 1px solid var(--line); color: var(--text); }
  /* With top traders showing, the drawer keeps one height, so the filters stay put however few players match. */
  .drawer.tall { height: 100vh; }
  .body { overflow-y: auto; overflow-anchor: none; overscroll-behavior: contain; padding: 12px; flex: 1 1 auto; padding-bottom: max(12px, env(safe-area-inset-bottom)); }
  .message { flex: none; display: flex; gap: 8px; align-items: center; justify-content: space-between; padding: 6px 12px; background: var(--raised); }
  .message.problem { color: var(--rose); }
  .message.below { position: absolute; z-index: 1; left: 0; right: 0; bottom: 0; border-top: 1px solid var(--line); padding-bottom: max(6px, env(safe-area-inset-bottom)); }
  .message button { min-height: 32px; flex: none; }

  form { margin: 0; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: end; }
  .wide { grid-column: 1 / -1; }
  label.field { display: grid; gap: 3px; color: var(--quiet); font-size: 13px; }
  label.check { display: flex; gap: 10px; align-items: center; min-height: 40px; }
  .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
  /* As wide as its longest label at all times, so the bar never wraps differently halfway through a check. */
  .steady { display: inline-grid; justify-items: center; align-content: center; }
  .steady::after { content: 'Check all now'; height: 0; overflow: hidden; visibility: hidden; }
  .bar label { display: flex; align-items: center; gap: 6px; color: var(--quiet); font-size: 13px; margin-left: auto; }
  .bar select { width: auto; }
  .note { color: var(--quiet); font-size: 13px; margin: 8px 0; max-width: 60ch; }
  .note.roomy { min-height: 4.2em; } /* three lines, because this one changes while there are rows under it */
  .picks { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .adding { padding-bottom: 12px; }
  .picks button { min-height: 36px; }

  ul { list-style: none; margin: 0; padding: 0; }
  .target { padding: 12px 0; border-top: 1px solid var(--line); }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; min-height: 27px; } /* room for a timer, so its coming and going moves nothing */
  .who { font-weight: 650; overflow-wrap: anywhere; min-width: 0; }
  .who span { font-weight: 400; color: var(--quiet); }
  .clock { font-size: 26px; line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--rose); flex: none; }
  .clock.closing { background: var(--brass); color: var(--brass-ink); padding: 3px 6px; margin: -3px 0; border-radius: 4px; }
  .state { margin-top: 2px; }
  .state b { font-weight: 650; }
  .state.free b { color: var(--mint); }
  .state.held b { color: var(--rose); }
  .state small, .memo { color: var(--quiet); font-size: 13px; }
  .memo { overflow-wrap: anywhere; }
  .memo.new { color: #e9b949; }
  .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .acts .btn:first-child { flex: 1 1 auto; }

  .trader { padding: 8px 0; }
  .line { display: flex; align-items: center; gap: 6px; }
  .line > div { flex: 1 1 auto; min-width: 0; min-height: 60px; }
  .line .btn, .line button { flex: none; }
  .line button { padding: 0 10px; }
  .views { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
  .views button { min-height: 36px; }
  .views button[aria-pressed=true] { border-color: var(--brass); box-shadow: inset 0 0 0 1px var(--brass); font-weight: 650; }

  .yield { margin: 14px 0 6px; padding-top: 12px; border-top: 1px solid var(--line); }
  .yield strong { display: block; font-size: 24px; line-height: 1.2; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin: 8px 0; }
  th, td { text-align: right; padding: 6px 4px; border-bottom: 1px solid var(--line); font-weight: 400; vertical-align: top; }
  th:first-child, td:first-child { text-align: left; }
  thead th { color: var(--quiet); font-size: 13px; }
  .terms td, .terms th { text-align: left; font-size: 13px; }
  h3 { font-size: 15px; font-weight: 650; margin: 18px 0 4px; }
  h3 span { float: right; font-weight: 400; color: var(--quiet); font-variant-numeric: tabular-nums; }
  .mug { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--line); padding: 6px 0; }
  .mug div { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  .mug small { color: var(--quiet); display: block; }

  /* Alerts sit at the bottom, away from Torn's header and menu. Taps pass through all but their buttons. */
  .notices { flex: none; display: grid; gap: 6px; padding: 8px; justify-items: center; }
  .notices.passive { position: fixed; z-index: 99992; top: 0; left: 0; right: 0; pointer-events: none; }
  .slot { width: 100%; max-width: 420px; height: 56px; }
  .toast {
    height: 100%; display: flex; align-items: center; gap: 8px; padding: 0 6px 0 12px;
    background: var(--ground); border: 2px solid var(--brass); border-radius: 8px; box-shadow: 0 3px 12px rgba(0,0,0,.5);
  }
  .toast span { flex: 1 1 auto; min-width: 0; max-height: 3.75em; font-size: 13px; line-height: 1.25; overflow: hidden; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  .toast:not(.settling) a, .toast:not(.settling) button { pointer-events: auto; }
  .toast.settling a, .toast.settling button { pointer-events: none; }
  .notices.passive .toast a, .notices.passive .toast button { display: none; }
  .quiet { display: block; height: auto; max-width: 100%; max-height: 59px; overflow: hidden; padding: 4px 12px; border: 1px solid var(--line); font-size: 13px; line-height: 1.25; }
  .announcer { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  @media (max-width: 370px) {
    .tabs button { padding: 0 4px; font-size: 13px; }
    .tabs .close { padding: 0 8px; }
  }
  @media (min-width: 700px) {
    .dock { left: auto; right: 16px; bottom: 16px; width: 390px; }
    .dock.on-left { right: auto; left: 16px; }
    .drawer { max-height: min(76vh, 680px, var(--room)); border: 1px solid var(--line); border-top: 2px solid var(--brass); border-radius: 8px; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .toast { animation: drop .18s ease-out; }
    @keyframes drop { from { transform: translateY(-10px); opacity: 0; } }
  }`;

  // On the attack page the button sits at the end of the page instead of floating, so it can never
  // cover a weapon or an attack button, and alerts there let taps pass through.
  const onAttackPage = /[?&]sid=attack(&|$)/i.test(window.location.search);
  const onMarketPage = /[?&]sid=ItemMarket(&|$)/i.test(window.location.search);

  const host = h('div', { id: 'mugdesk-host' });
  const shadow = host.attachShadow({ mode: 'open' });
  const root = h('div', { class: 'root' });
  shadow.append(h('style', null, CSS), root);

  // ---- floating button ------------------------------------------------
  const pill = h('button', { class: 'pill', type: 'button', 'aria-expanded': 'false', 'aria-label': 'Open Mug Desk' }, 'Mugs');
  const defaultPlace = { side: 'left', top: 0.62 };
  function placePill(place) {
    if (onAttackPage) { pill.className = 'pill docked'; return; }
    const p = Object.assign({}, defaultPlace, asMap(place || store.get('pill', {})));
    pill.classList.toggle('right', p.side === 'right');
    pill.classList.toggle('left', p.side !== 'right');
    dock.classList.toggle('on-left', p.side !== 'right');
    const room = Math.max(0, window.innerHeight - 48);
    pill.style.top = Math.round(Core.clamp(p.top, 0, 1, defaultPlace.top) * room) + 'px';
    pill.style.left = pill.style.right = '';
  }
  let drag = null;
  let dragged = false;
  pill.addEventListener('pointerdown', (e) => {
    if (onAttackPage || e.button > 0) return;
    const box = pill.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, dx: e.clientX - box.left, dy: e.clientY - box.top };
    dragged = false;
    try { pill.setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ }
  });
  pill.addEventListener('pointermove', (e) => {
    if (!drag || (!dragged && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8)) return;
    dragged = true;
    pill.style.right = 'auto';
    pill.style.left = Core.clamp(e.clientX - drag.dx, 0, Math.max(0, window.innerWidth - pill.offsetWidth), 0) + 'px';
    pill.style.top = Core.clamp(e.clientY - drag.dy, 0, Math.max(0, window.innerHeight - 48), 0) + 'px';
  });
  const endDrag = (e) => {
    if (drag && dragged) {
      const place = {
        side: e.clientX > window.innerWidth / 2 ? 'right' : 'left',
        top: Core.clamp((parseFloat(pill.style.top) || 0) / Math.max(1, window.innerHeight - 48), 0, 1, defaultPlace.top),
      };
      store.set('pill', place);
      placePill(place);
    }
    drag = null;
  };
  pill.addEventListener('pointerup', endDrag);
  pill.addEventListener('pointercancel', endDrag);
  pill.addEventListener('click', () => {
    if (dragged) { dragged = false; return; }
    toggleDrawer(drawer.hidden);
  });

  // ---- drawer ---------------------------------------------------------
  const TABS = [['targets', 'Targets'], ['calc', 'Calculator'], ['log', 'Mug log'], ['settings', 'Settings']];
  const messageText = h('span', { role: 'status' });
  const undoButton = h('button', { type: 'button', hidden: true }, 'Undo');
  const message = h('div', { class: 'message', hidden: true }, messageText, undoButton);
  const panes = {};
  const tabButtons = {};
  const tabBar = h('div', { class: 'tabs' },
    TABS.map(([id, label]) => (tabButtons[id] = h('button', {
      type: 'button', 'aria-selected': 'false', onclick: () => showTab(id),
    }, label))),
    h('button', { type: 'button', class: 'close', onclick: () => toggleDrawer(false) }, 'Close'));
  const body = h('div', { class: 'body' });
  const drawer = h('section', { class: 'drawer', 'aria-label': 'Mug Desk', hidden: true }, tabBar, message, body);
  const quiet = h('div', { class: 'toast quiet', hidden: true });
  const slots = [0, 1, 2].map(() => h('div', { class: 'slot', hidden: true })); // slots[0] is the lowest
  const notices = h('div', { class: 'notices' + (onAttackPage ? ' passive' : '') }, quiet, slots.slice().reverse());
  const announcer = h('div', { class: 'announcer', role: 'alert' });
  const dock = h('div', { class: 'dock' }, onAttackPage ? null : notices, drawer);
  root.append(pill, dock, announcer, onAttackPage ? notices : '');

  let currentTab = 'targets';
  function showTab(id) {
    currentTab = id;
    TABS.forEach(([t]) => {
      panes[t].hidden = t !== id;
      tabButtons[t].setAttribute('aria-selected', String(t === id));
    });
    body.scrollTop = 0;
    body.style.paddingBottom = '';
    drawer.style.height = '';
    if (id !== 'targets') drawer.classList.remove('tall');
    if (id === 'log') renderLog();
    if (id === 'targets') { suggestTarget(); traderNote.style.minHeight = ''; pickView(view); }
    if (id === 'settings') renderSettings();
    seatMessage();
    showAlerts();
  }
  function toggleDrawer(open) {
    drawer.hidden = !open;
    pill.setAttribute('aria-expanded', String(open));
    pill.hidden = open && !onAttackPage;
    if (open) { alertCount = 0; showTab(currentTab); tabButtons[currentTab].focus({ preventScroll: true }); if (store.full) say(FULL_MESSAGE, true); }
    else { say(''); showAlerts(); pill.focus({ preventScroll: true }); }
    renderPill();
  }
  drawer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleDrawer(false);
    e.stopPropagation(); // keep typing here away from Torn's keyboard shortcuts
  });

  let undoAction = null;
  undoButton.addEventListener('click', () => { const run = undoAction; say(''); if (run) run(); });
  function say(text, problem, undo) {
    const hadFocus = hasFocus(undoButton);
    holdStill(() => {
      setText(messageText, text || '');
      message.hidden = !text;
      message.classList.toggle('problem', !!problem);
      apiMessage = false;
      undoAction = undo || null;
      undoButton.hidden = !undo;
      seatMessage();
    });
    if (hadFocus && !undo && !drawer.hidden) tabButtons[currentTab].focus({ preventScroll: true });
  }

  // A message moves nothing. In the targets list it goes above while the drawer can still grow upward for it, and
  // otherwise over the end of the list, which gets that much more room to scroll but never a taller drawer.
  function seatMessage() {
    const at = body.scrollTop;
    const had = parseFloat(body.style.paddingBottom) || 0;
    const overflows = () => body.scrollHeight > body.clientHeight + 1;
    message.classList.add('below'); // out of the way, to measure the list by itself
    body.style.paddingBottom = '';
    if (!alerts.some((a) => a.place >= 0)) drawer.style.height = '';
    const scrolls = drawer.classList.contains('tall') || overflows();
    const high = drawer.getBoundingClientRect().height; // not rounded, or the rows shift by part of a pixel
    let below = scrolls;
    if (message.hidden || currentTab !== 'targets') below = false;
    else if (!scrolls) { message.classList.remove('below'); below = overflows(); }
    message.classList.toggle('below', below);
    if (below && !scrolls && !drawer.style.height) drawer.style.height = high + 'px';
    const room = currentTab === 'targets' ? Math.max(scrolls ? had : 0, below ? message.offsetHeight + 12 : 0) : 0;
    body.style.paddingBottom = room ? room + 'px' : '';
    body.scrollTop = at; // measuring may have cut it short
  }

  // Keeps the players you are looking at in place while lines above them come and go. Not every browser does
  // this by itself, so it is done here, and the browser's own way is switched off (overflow-anchor).
  let offBy = 0; // browsers scroll by whole pixels, so what is left over counts for the next time
  function holdStill(change) {
    if (drawer.hidden || currentTab !== 'targets' || !panes.targets) { change(); return; }
    const edge = body.getBoundingClientRect().top;
    const players = [...panes.targets.querySelectorAll('.target')];
    const seen = players.find((n) => n.getBoundingClientRect().top >= edge) || players[players.length - 1];
    const place = seen ? seen.getBoundingClientRect().top - offBy : 0;
    change();
    const moved = () => (seen && seen.isConnected ? seen.getBoundingClientRect().top - place : 0);
    if (Math.abs(moved()) >= 1) body.scrollTop += Math.round(moved());
    offBy = Math.abs(moved()) < 1 ? moved() : 0;
  }

  function bringIntoView(node) {
    const n = node.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    if (n.top < b.top) body.scrollTop -= Math.ceil(b.top - n.top);
    else if (n.top > b.bottom - 40) body.scrollTop += Math.ceil(n.bottom - b.bottom);
  }

  // Focus that falls out of the panel goes to Torn's page, and your next key press with it. This is for when you use
  // the keyboard: after a click or tap, a key press is meant for the page.
  function hasFocus(node) {
    const at = shadow.activeElement;
    try { return !!at && node.contains(at) && at.matches(':focus-visible'); } catch (e) { return false; } // an older browser
  }
  const focusPanel = () => (drawer.hidden ? pill : tabButtons[currentTab]).focus({ preventScroll: true });

  // ---- alerts ---------------------------------------------------------
  // Alerts you may act on (a release, a target now free) hold a fixed place and have buttons. They never
  // move once shown, so one cannot slide under your finger. Everything else, and alerts waiting for a
  // place, share one line above them.
  let alertCount = 0;
  let alerts = []; // { id, until, at, text, ttl, near, late, place (0 is the lowest, -1 is waiting), node, span }
  let notes = []; // { id, text, ttl }
  let places = slots.length;

  // Short screens get fewer places. The drawer always leaves room for them and the line, so that nothing
  // has to shift when an alert comes or goes. Heights: a place is 56 + 6, the line up to 59, padding 16.
  function fitScreen() {
    const high = window.innerHeight - (window.innerWidth >= 700 ? 16 : 0);
    places = Core.clamp(Math.floor((high * 0.42 - 75) / 62), 1, slots.length, 1);
    dock.style.setProperty('--room', (onAttackPage ? high : Math.max(120, high - 75 - 62 * places)) + 'px');
    if (alerts.some((a) => a.place >= places)) placeAgain();
    showAlerts();
    if (!drawer.hidden && currentTab === 'targets') { traderNote.style.minHeight = ''; drawTargets(); keepRoom(); }
  }

  function dropAlerts(test) {
    const gone = alerts.filter(test);
    const hadFocus = gone.some((a) => hasFocus(a.node));
    gone.forEach((a) => a.node.remove());
    alerts = alerts.filter((a) => !gone.includes(a));
    if (hadFocus) focusPanel();
  }
  function unplace(a) {
    a.place = -1;
    a.node.remove();
  }
  function placeAgain() { alerts.forEach(unplace); }

  function showAlerts() {
    const now = tornNow();
    const waiting = alerts.filter((a) => a.place < 0).sort((a, b) => Core.byMoment(a.until || a.at, b.until || b.at, now));
    for (let i = 0; i < places && waiting.length; i++) {
      if (alerts.some((a) => a.place === i)) continue;
      const a = waiting.shift();
      a.place = i;
      a.ttl = Math.max(a.ttl, 10); // long enough to use, however long it waited
      // A tap already on its way to something else must not land on a button that has just appeared.
      a.node.classList.add('settling');
      setTimeout(() => a.node.classList.remove('settling'), 500);
      slots[i].append(a.node);
    }
    slots.forEach((slot, i) => { slot.hidden = !alerts.some((a) => a.place >= i); });
    const lines = waiting.concat(notes.slice().reverse()).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
    quiet.hidden = !lines.length;
    if (lines.length) setText(quiet, lines[0].text + (lines.length > 1 ? ', and ' + (lines.length - 1) + ' more' : ''));
    // The alerts rest on the drawer, so it keeps its height while any are showing.
    if (drawer.hidden) drawer.style.height = '';
    else if (!alerts.some((a) => a.place >= 0)) { if (drawer.style.height) seatMessage(); } // lets go of it, unless a message needs it
    else if (!drawer.style.height) drawer.style.height = drawer.getBoundingClientRect().height + 'px';
  }

  function announce(text) {
    const line = h('div', null, text);
    announcer.append(line);
    setTimeout(() => line.remove(), 5000);
    if (drawer.hidden || document.hidden) alertCount++;
    makeNoise();
    renderPill();
  }

  const isFresh = (moment, now) => moment > now - 60; // still to come, or no more than a minute ago

  function addAlert(id, text, until) {
    const now = tornNow();
    // News about the same player stays where it is, under the same button.
    let a = alerts.find((x) => x.id === id);
    if (!a) {
      a = { id, place: -1, span: h('span') };
      a.node = h('div', { class: 'toast' }, a.span,
        h('a', { class: 'btn strong', href: Core.attackUrl(id) }, 'Attack'),
        h('button', { type: 'button', class: 'plain', onclick: () => { dropAlerts((x) => x === a); showAlerts(); } }, 'Dismiss'));
      alerts.push(a);
    }
    // late: a release that was already long past when it came up, as when you open Torn after a while.
    // Only such an alert ever gives up its place, and only to one that is not.
    Object.assign(a, { until, at: now, text, ttl: 20, near: false, late: !isFresh(until || now, now) });
    setText(a.span, text);
    const shown = alerts.filter((x) => x.place >= 0);
    if (a.place < 0 && !a.late && shown.length >= places) {
      const old = shown.filter((x) => x.late).sort((x, y) => x.until - y.until)[0];
      if (old) unplace(old);
    }
    showAlerts();
    announce(text);
    return a;
  }

  function announceRelease(snap) {
    const now = tornNow();
    const near = snap.until - now <= Core.LIMITS.exitWarnSec;
    let a = alerts.find((x) => x.id === snap.id && x.until === snap.until);
    if (a) {
      a.ttl = 20;
      if (near && !a.near) announce(Core.releaseText(snap, now)); // the early warning, now at 15 seconds
    } else {
      a = addAlert(snap.id, Core.releaseText(snap, now), snap.until);
    }
    a.near = near;
  }

  function announceChange(id, change, isFree) {
    if (change.kind === 'state' && isFree) { addAlert(id, change.text, 0); return; }
    if (change.kind === 'state') dropAlerts((a) => a.id === id); // no longer true
    showNote(id, change.text);
    showAlerts();
    announce(change.text);
  }
  function showNote(id, text) { notes = notes.filter((n) => n.id !== id).concat({ id, text, ttl: 6 }); }

  // Alerts age only while you can see them, and one that waits for a place starts a minute later.
  function tickAlerts() {
    if (!alerts.length && !notes.length) return;
    const now = tornNow();
    const snaps = getSnaps();
    notes = notes.filter((n) => --n.ttl > 0);
    alerts.forEach((a) => {
      const snap = snaps[a.id];
      const current = snap && (a.until
        ? snap.state === 'Hospital' && snap.until === a.until && now - a.until <= Core.LIMITS.exitReturnSec
        : snap.state === 'Okay');
      if (!current) { a.ttl = 0; return; }
      if (a.place >= 0 || !isFresh(a.until || a.at, now)) a.ttl--;
      if (a.until) { a.text = Core.releaseText(snap, now); setText(a.span, a.text); }
    });
    dropAlerts((a) => a.ttl <= 0);
    showAlerts();
  }

  // ---- targets tab ----------------------------------------------------
  const sourceSelect = (attrs) => h('select', attrs, Core.SOURCES.map((s) => h('option', { value: s }, s)));
  const addId = h('input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'ID or profile link' });
  const addNote = h('input', { type: 'text', maxlength: Core.LIMITS.maxNote, autocomplete: 'off', placeholder: 'RR winner, big seller' });
  const addSource = sourceSelect({ 'aria-label': 'Where you found them' });
  const picks = h('div', { class: 'picks', hidden: true });
  const addForm = h('form', {
    class: 'grid',
    onsubmit: (e) => {
      e.preventDefault();
      const id = Core.parseTargetId(addId.value);
      if (!id) { say('Enter a player ID, such as 2133812, or paste a profile link.', true); addId.focus(); return; }
      const result = addTarget(id, addNote.value, addSource.value);
      say(result.message, !result.ok);
      if (result.ok) { addId.value = ''; addNote.value = ''; picks.hidden = true; formOpen = false; }
      renderTargets();
      if (result.ok) newButton.focus({ preventScroll: true }); // the form just closed, so do not leave focus inside it
      refreshMarket();
    },
  },
  h('label', { class: 'field' }, 'Player', addId),
  h('label', { class: 'field' }, 'Found through', addSource),
  h('label', { class: 'field wide' }, 'Note', addNote),
  h('button', { type: 'submit', class: 'strong' }, 'Add target'),
  h('button', { type: 'button', onclick: () => showPagePlayers() }, 'Players on this page'));
  const adding = h('div', { class: 'adding' }, addForm, picks);
  let formOpen = false;
  addForm.addEventListener('focusin', () => { formOpen = true; }); // stays open while you use it, also when the top traders arrive
  const newButton = h('button', {
    type: 'button', 'aria-expanded': 'false',
    onclick: () => { formOpen = !formOpen; renderTargets(); if (formOpen) addId.focus(); },
  }, 'New target');

  // Viewing a profile or an attack page? Offer that player.
  function suggestTarget() {
    if (addId.value) return;
    const id = Core.parseTargetId(window.location.href);
    if (id && !getTargets().some((t) => t.id === id)) { addId.value = id; formOpen = true; }
    if (/sid=(russianRoulette)/i.test(window.location.search)) addSource.value = 'RR';
    else if (/sid=(holdem|poker)/i.test(window.location.search)) addSource.value = 'Poker';
    else if (onMarketPage) addSource.value = 'Item Market';
  }

  // Lists profile links that are already on the page you are viewing. Nothing is fetched.
  function showPagePlayers() {
    const found = new Map();
    document.querySelectorAll('a[href*="XID="]').forEach((a) => {
      const id = Core.parseTargetId(a.href);
      if (!id) return;
      const name = Core.cleanText(a.textContent, 24);
      if (!found.has(id) || (!found.get(id) && name)) found.set(id, name);
    });
    const any = found.size > 0;
    getOwn().forEach((t) => found.delete(t.id));
    picks.replaceChildren(...[...found].slice(0, 30).map(([id, name]) => h('button', {
      type: 'button', onclick: () => { addId.value = id; picks.hidden = true; addNote.focus(); },
    }, name && name !== id ? name + ' [' + id + ']' : id)));
    picks.hidden = !found.size;
    say(found.size ? 'Tap a player to fill in their ID.' : any ? 'You already added every player on this page.' : 'No player links on this page. Enter the ID instead.');
  }

  const refreshButton = h('button', {
    type: 'button',
    class: 'steady',
    onclick: () => {
      if (refreshing) { refreshing.cancel(); renderTargets(); return; }
      retryNow();
      refreshAll();
      renderTargets();
    },
  }, 'Check all now');
  const intervalSelect = h('select', {
    'aria-label': 'Check targets automatically',
    onchange: () => {
      const seconds = Number(intervalSelect.value);
      setSetting('interval', seconds, seconds ? 'Automatic checks run while this tab is showing.' : 'Automatic checks are off.');
      renderTargets();
    },
  }, Core.INTERVALS.map((s) => h('option', { value: s }, s === 0 ? 'Off' : s < 60 ? s + ' sec' : s / 60 + ' min')));
  const emptyTargets = h('p', { class: 'note' }, 'No targets yet. Add someone you spotted at Russian Roulette, a poker table or the Item Market, and their status and hospital timer show here.');
  const targetList = h('ul');

  // Top traders. A filter is worked out when you tap it and then holds still, so rows do not move under
  // your finger as statuses change. Tap it again to bring it up to date.
  const VIEWS = [['all', 'All'], ['free', 'Free now'], ['hospital', 'In hospital'], ['traded', 'Traded lately']];
  let view = 'all';
  let viewIds = [];
  let viewEarly = false; // Traded lately was worked out before all of today's counts were in
  const traderList = h('ul');
  const traderCount = h('span');
  const traderNote = h('p', { class: 'note' });
  const viewNote = h('p', { class: 'note', role: 'status' });
  const viewButtons = VIEWS.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(id === view), onclick: () => pickView(id) }, label));
  const viewBar = h('div', { class: 'views', role: 'group', 'aria-label': 'Which top traders to show' }, viewButtons);
  const traderPart = h('section', { 'aria-label': 'Top traders', hidden: true }, h('h3', null, 'Top traders', traderCount), traderNote, viewBar, viewNote, traderList);
  function pickView(id) {
    findView(id);
    keepRoom();
    drawTargets();
    keepRoom();
  }
  function findView(id) {
    view = id;
    viewEarly = id === 'traded' && getSettings().counts && countsSoFar().left.length > 0;
    const now = tornNow();
    const snaps = getSnaps();
    const traders = getTraders(getOwn());
    const counts = getSettings().counts ? getCounts() : {};
    const left = (t) => (snaps[t.id] && snaps[t.id].state === 'Hospital' ? Core.secondsLeft(snaps[t.id], now) : null);
    const made = (t) => ((counts[t.id] || {}).more || {}).trades || 0;
    const times = tradeTimes();
    viewIds = (id === 'free' ? traders.filter((t) => snaps[t.id] && snaps[t.id].state === 'Okay')
      : id === 'hospital' ? traders.filter((t) => left(t) > 0).sort((a, b) => left(a) - left(b))
        : id === 'traded' ? traders.filter((t) => times[t.id] > now - 86400 || Core.tradedLately(counts[t.id], now)).sort((a, b) => (times[b.id] || 0) - (times[a.id] || 0) || made(b) - made(a)) : traders).map((t) => t.id);
    VIEWS.forEach(([v], i) => viewButtons[i].setAttribute('aria-pressed', String(v === id)));
  }
  // Room below the filters for a full screen of rows, so that they do not slide down when only a few match.
  function keepRoom() { traderPart.style.minHeight = (viewBar.hidden ? 0 : body.clientHeight + viewBar.offsetTop - traderPart.offsetTop) + 'px'; }

  panes.targets = h('div', null,
    h('div', { class: 'bar' }, newButton, refreshButton, h('label', null, 'Auto', intervalSelect)),
    adding, emptyTargets, targetList, traderPart);

  // Rows are kept and updated in place, in a fixed order, so a tap never lands on a different player.
  const rows = new Map();
  function buildRow(t) {
    const r = {
      trader: !!t.trader,
      name: h('a', { href: Core.profileUrl(t.id) }), sub: h('span'), clock: h('div', { class: 'clock' }),
      state: h('div', { class: 'state' }), label: h('b'), detail: h('small'), memo: h('div', { class: 'memo' }), trade: h('div', { class: 'memo' }),
      attack: h('a', { class: 'btn', href: Core.attackUrl(t.id) }, 'Attack'),
    };
    r.state.append(r.label, ' ', r.detail);
    const head = h('div', { class: 'head' }, h('div', { class: 'who' }, r.name, ' ', r.sub), r.clock);
    const log = h('button', { type: 'button', onclick: () => startLog(t.id) }, 'Log mug');
    const remove = h('button', { type: 'button', class: 'plain', onclick: () => removeTarget(t.id) }, 'Remove');
    if (t.trader) {
      const acts = h('div', { class: 'acts', hidden: true }, log, remove);
      const more = h('button', {
        type: 'button', class: 'plain', 'aria-expanded': 'false',
        onclick: () => { acts.hidden = !acts.hidden; more.setAttribute('aria-expanded', String(!acts.hidden)); setText(more, acts.hidden ? 'More' : 'Less'); },
      }, 'More');
      r.node = h('li', { class: 'target trader' }, head, h('div', { class: 'line' }, h('div', null, r.state, r.memo, r.trade), r.attack, more), acts);
    } else {
      r.node = h('li', { class: 'target' }, head, r.state, r.memo, r.trade,
        h('div', { class: 'acts' }, r.attack, h('a', { class: 'btn', href: Core.profileUrl(t.id) }, 'Profile'), log, remove));
    }
    return r;
  }

  function fillList(list, targets, snaps, counts, times) {
    targets.forEach((t, i) => {
      if (!rows.has(t.id)) rows.set(t.id, buildRow(t));
      if (list.children[i] !== rows.get(t.id).node) list.insertBefore(rows.get(t.id).node, list.children[i] || null);
      updateRow(rows.get(t.id), t, snaps[t.id], counts[t.id], times[t.id]);
    });
  }

  function renderTargets() { holdStill(drawTargets); }
  function drawTargets() {
    if (!panes.targets || drawer.hidden || currentTab !== 'targets') return;
    const own = getOwn();
    const traders = getTraders(own);
    const snaps = getSnaps();
    if (view === 'all') viewIds = traders.map((t) => t.id);
    const byId = new Map(traders.map((t) => [t.id, t]));
    const allIn = viewEarly && !countsSoFar().left.length;
    if (allIn && !viewIds.some((id) => byId.has(id))) findView(view); // no row is there to move, so look again
    const listed = viewIds.map((id) => byId.get(id)).filter(Boolean);
    const wanted = new Map(own.concat(listed).map((t) => [t.id, !!t.trader]));
    [...rows].filter(([id, r]) => wanted.get(id) !== r.trader).forEach(([id, r]) => { r.node.remove(); rows.delete(id); });
    const counts = getSettings().counts ? getCounts() : {};
    const times = tradeTimes();
    fillList(targetList, own, snaps, counts, times);
    fillList(traderList, listed, snaps, counts, times);
    traderPart.hidden = !getSettings().traders;
    const tall = !traderPart.hidden && (traders.length > 0 || !!apiKey()); // also while the first list is on its way
    if (drawer.classList.contains('tall') !== tall) { drawer.classList.toggle('tall', tall); seatMessage(); }
    if (!traderPart.hidden) {
      const wanted = callsWanted();
      const share = Math.max(Core.LIMITS.leastCalls, Core.LIMITS.callsPerMinute - wanted.own);
      const every = Math.ceil(traders.length / share); // minutes between two checks of the same trader
      const slowed = wanted.traders > share;
      setText(traderCount, traders.length ? String(traders.length) : '');
      setText(traderNote, traderState() + (!getSettings().interval ? ' Auto is off, so their status changes only when you press Check all now.'
        : slowed ? ' Auto keeps most calls for your own targets, so each of these is checked about every ' + every + ' minutes.'
          + (every * 60 > Core.LIMITS.activityMaxAge ? ' That is too seldom to alert you whenever one goes into hospital or leaves early.' : '') : ''));
      // It changes by itself, so it keeps the most lines it has had and what is under it stays put.
      const high = traderNote.getBoundingClientRect().height;
      if (high > (parseFloat(traderNote.style.minHeight) || 0)) traderNote.style.minHeight = high + 'px';
      viewBar.hidden = !traders.length;
      viewNote.hidden = !traders.length || (listed.length > 0 && !viewEarly);
      viewNote.classList.toggle('roomy', viewEarly);
      setText(viewNote, view === 'free' ? 'Nobody here was free at the last check. Press Check all now, then tap Free now again.'
        : view === 'traded' ? (viewEarly && allIn ? 'Today\'s trade counts are all in. Tap Traded lately again to see everyone who traded.' : countsState())
          : 'Nobody here was in hospital at the last check. Press Check all now, then tap In hospital again.');
    }
    const some = own.length + traders.length > 0;
    emptyTargets.hidden = some;
    adding.hidden = !(formOpen || !some);
    newButton.hidden = !some;
    newButton.setAttribute('aria-expanded', String(!adding.hidden));
    setText(newButton, adding.hidden ? 'New target' : 'Hide form');
    refreshButton.setAttribute('aria-disabled', String(!!refreshing && refreshing.stop));
    // Short, so that the buttons fit on one line on a phone, and stay there while the count goes up.
    setText(refreshButton, !refreshing ? 'Check all now' : refreshing.stop ? 'Stopping...' : 'Stop ' + refreshing.done + '/' + refreshing.total);
    const interval = String(getSettings().interval);
    if (intervalSelect.value !== interval && shadow.activeElement !== intervalSelect) intervalSelect.value = interval;
  }

  const timeOfDay = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function updateRow(r, t, snap, counts, tradedAt) {
    const now = tornNow();
    const left = Core.secondsLeft(snap, now);
    const free = !!snap && snap.state === 'Okay';
    setText(r.name, snap ? snap.name : t.name || 'Player ' + t.id);
    setText(r.sub, '[' + t.id + ']' + (snap && snap.level ? ' level ' + snap.level : ''));
    setText(r.clock, left === null ? '' : Core.formatCountdown(left));
    r.clock.classList.toggle('closing', left !== null && left <= Core.LIMITS.exitWarnSec);
    r.state.className = 'state ' + (free ? 'free' : snap ? 'held' : '');
    if (t.invalid) {
      setText(r.label, 'No player has this ID.');
      setText(r.detail, 'Remove it and check the number.');
    } else if (!snap) {
      setText(r.label, checking.has(t.id) ? 'Checking...' : 'Not checked yet');
      setText(r.detail, '');
    } else {
      const line = Core.statusLine(snap);
      setText(r.label, left === 0 ? 'Timer ended' : line.label);
      const parts = [];
      if (left > 0) parts.push('until ' + timeOfDay.format((snap.until - clockOffset()) * 1000));
      else if (left === 0) parts.push('check again to confirm');
      else if (line.about) parts.push(line.about);
      // "In a Swiss hospital" is out of reach, so say so even while the timer runs.
      if (left > 0 && snap.state === 'Hospital' && /^in an? /i.test(snap.description)) parts.push('abroad');
      const seen = snap.lastActionAt && snap.activity !== 'Online' ? Core.formatAgo(now - snap.lastActionAt) : '';
      if (free) parts.push(seen && 'active ' + seen);
      else parts.push(snap.activity && snap.activity.toLowerCase() + (seen && ' ' + seen.replace(' ago', '')));
      parts.push('checked ' + Core.formatAgo(now - snap.fetchedAt));
      setText(r.detail, parts.filter(Boolean).join(', '));
    }
    setText(r.memo, t.trader ? Core.traderText(t) : t.note ? t.source + ': ' + t.note : t.source === 'Other' ? '' : t.source);
    setText(r.trade, [tradedAt ? 'Traded ' + Core.formatAgo(now - tradedAt) + ' on Torn Exchange' : '', Core.countsText(counts, now)].filter(Boolean).join('. '));
    r.trade.classList.toggle('new', tradedAt > now - Core.LIMITS.tradeNewsSec);
    r.attack.classList.toggle('strong', free || (left !== null && left <= Core.LIMITS.exitWarnSec && snap.state === 'Hospital'));
  }

  function renderPill() {
    const now = tornNow();
    const snaps = getSnaps();
    const next = getAlertable()
      .map((t) => (snaps[t.id] && snaps[t.id].state === 'Hospital' ? Core.secondsLeft(snaps[t.id], now) : null))
      .filter((s) => s > 0).sort((a, b) => a - b)[0];
    setText(pill, next === undefined ? 'Mugs' : Core.formatCountdown(next));
    pill.setAttribute('aria-label', next === undefined ? 'Open Mug Desk' : 'Open Mug Desk. Next hospital release in ' + Core.formatCountdown(next));
    pill.classList.toggle('alerting', alertCount > 0);
    pill.classList.toggle('closing', next !== undefined && next <= Core.LIMITS.exitWarnSec);
  }

  // ---- calculator tab -------------------------------------------------
  const numberInput = (attrs) => h('input', Object.assign({ type: 'number', inputmode: 'decimal', min: 0, oninput: () => renderCalc(true) }, attrs));
  const calc = {
    cash: h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', placeholder: '50m', oninput: () => renderCalc(false) }),
    plunder: numberInput({ max: 100, step: 'any' }), merits: numberInput({ max: 10, step: 1, inputmode: 'numeric' }),
    other: numberInput({ max: 100, step: 'any' }), energy: numberInput({ max: 1000, step: 1, value: Core.MUG.energy }),
    clothing: h('input', { type: 'checkbox', onchange: () => renderCalc(false) }),
    result: h('strong'), detail: h('div'),
  };
  panes.calc = h('div', null,
    h('div', { class: 'grid' },
      h('label', { class: 'field wide' }, 'Cash they may be holding', calc.cash),
      h('label', { class: 'field' }, 'Masterful Looting (0-10)', calc.merits),
      h('label', { class: 'field' }, 'Plunder weapon %', calc.plunder),
      h('label', { class: 'field' }, 'Faction or job bonus %', calc.other),
      h('label', { class: 'field' }, 'Energy per mug', calc.energy),
      h('label', { class: 'check wide' }, calc.clothing, 'Target works at a 7-star Clothing Store (75% less)')),
    h('div', { class: 'yield', role: 'status' }, calc.result, calc.detail),
    h('p', { class: 'note' }, 'Base take is 5% to 10% of cash on hand, and low rolls are more common. Merits and Plunder add together; other bonuses are added the same way, which is an assumption. Plunder counts only if that weapon lands the final hit. If the target was mugged in the last 12 hours, expect less.'));

  function renderCalc(save) {
    const bonus = {
      plunder: Core.clamp(calc.plunder.value, 0, 100, 0),
      merits: Math.round(Core.clamp(calc.merits.value, 0, 10, 0)),
      other: Core.clamp(calc.other.value, 0, 100, 0),
    };
    if (save && !store.set('settings', Object.assign(getSettings(), bonus))) {
      say('This device would not save your bonuses. Its storage may be full.', true);
    }
    const cash = Core.parseMoney(calc.cash.value);
    const est = Core.mugEstimate({
      cash: cash || 0, plunder: bonus.plunder, merits: bonus.merits, other: bonus.other,
      clothing: calc.clothing.checked, energy: calc.energy.value,
    });
    const pct = (r) => (r * 100).toFixed(2).replace(/\.?0+$/, '') + '%';
    if (calc.cash.value.trim() && cash === null) {
      setText(calc.result, 'Enter cash like 50m or 1,250,000');
    } else {
      setText(calc.result, cash ? Core.formatMoney(est.low) + ' to ' + Core.formatMoney(est.high) : pct(est.lowRate) + ' to ' + pct(est.highRate) + ' of their cash');
    }
    setText(calc.detail, cash
      ? pct(est.lowRate) + ' to ' + pct(est.highRate) + ' of their cash'
        + (est.lowPerEnergy === null ? '' : ', or ' + Core.formatShort(est.lowPerEnergy) + ' to ' + Core.formatShort(est.highPerEnergy) + ' per energy')
      : 'Enter an amount to see dollars.');
  }

  // ---- log tab --------------------------------------------------------
  const logTarget = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Name or ID' });
  const logAmount = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', placeholder: '1,250,000' });
  const logEnergy = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 1000, step: 1, value: Core.MUG.energy });
  const logSource = sourceSelect();
  const totals = h('div');
  const logDays = h('div');
  let logShown = 40;
  let logDay = 0;
  panes.log = h('div', null,
    h('form', {
      class: 'grid',
      onsubmit: (e) => {
        e.preventDefault();
        const made = Core.makeLogEntry({ target: logTarget.value, amount: logAmount.value, energy: logEnergy.value, source: logSource.value },
          Math.floor(tornNow()), Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
        if (made.error) { say(made.error, true); return; }
        const log = getLog();
        if (log.length >= Core.LIMITS.maxLog) { say('The log is full at ' + Core.LIMITS.maxLog + ' mugs. Delete some old ones first.', true); return; }
        if (!store.set('log', [made.entry].concat(log))) { say('This device would not save the mug. Its storage may be full.', true); return; }
        logTarget.value = ''; logAmount.value = '';
        say('Logged ' + Core.formatMoney(made.entry.amount) + '.');
        renderLog();
      },
    },
    h('label', { class: 'field' }, 'Target', logTarget),
    h('label', { class: 'field' }, 'Amount mugged', logAmount),
    h('label', { class: 'field' }, 'Energy spent', logEnergy),
    h('label', { class: 'field' }, 'Found through', logSource),
    h('button', { type: 'submit', class: 'strong wide' }, 'Log mug')),
    totals, logDays);

  function startLog(id) {
    const t = getTargets().find((x) => x.id === id);
    const snap = getSnaps()[id];
    logTarget.value = (snap ? snap.name : (t && t.name) || 'Player ' + id) + ' [' + id + ']';
    if (t) logSource.value = t.source;
    showTab('log');
    logAmount.focus();
  }

  function renderLog() {
    const log = getLog();
    const now = tornNow();
    const s = Core.summarize(log, now);
    logDay = Core.dayStart(now);
    const line = (label, t) => h('tr', null, h('td', null, label), h('td', null, String(t.count)),
      h('td', null, Core.formatShort(t.amount)), h('td', null, t.perEnergy === null ? '-' : Core.formatShort(t.perEnergy)));
    totals.replaceChildren(h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Torn time'), h('th', null, 'Mugs'), h('th', null, 'Total'), h('th', null, '$ per energy'))),
      h('tbody', null, line('Today', s.today), line('This week', s.week), s.bySource.map((x) => line('Week, ' + x.source, x)))));
    let budget = logShown;
    const parts = [];
    for (const d of Core.groupByDay(log)) {
      if (budget <= 0) break;
      const name = new Date(d.day * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
      parts.push(h('h3', null, name, h('span', null, Core.formatMoney(d.total.amount))));
      d.entries.slice(0, budget).forEach((e) => parts.push(h('div', { class: 'mug' },
        h('div', null, Core.formatMoney(e.amount) + ' from ',
          e.targetId ? h('a', { href: Core.profileUrl(e.targetId) }, String(e.name)) : String(e.name),
          h('small', null, e.source + ', ' + e.energy + ' energy' + (e.energy ? ', ' + Core.formatShort(e.amount / e.energy) + ' each' : ''))),
        h('button', { type: 'button', class: 'plain', onclick: () => deleteLog(e) }, 'Delete'))));
      budget -= d.entries.length;
    }
    if (!log.length) parts.push(h('p', { class: 'note' }, 'No mugs logged yet. After a mug, enter what you took. Log a failed attempt as 0 to keep $ per energy honest.'));
    if (log.length > logShown) parts.push(h('button', { type: 'button', onclick: () => {
      const hadFocus = hasFocus(logDays);
      logShown += 40;
      renderLog();
      const more = logDays.querySelector(':scope > button');
      if (hadFocus && more) more.focus({ preventScroll: true });
      else if (hadFocus) focusPanel(); // never a Delete button, because a second key press would press it
    } }, 'Show older mugs'));
    logDays.replaceChildren(...parts);
  }

  function deleteLog(entry) {
    const hadFocus = hasFocus(logDays);
    store.set('log', getLog().filter((e) => e.uid !== entry.uid));
    renderLog();
    say('Deleted the ' + Core.formatMoney(entry.amount) + ' mug.', false, () => {
      if (!getLog().some((e) => e.uid === entry.uid)) store.set('log', getLog().concat(entry).sort((a, b) => b.at - a.at));
      renderLog();
    });
    if (hadFocus) undoButton.focus({ preventScroll: true });
  }

  // ---- settings tab ---------------------------------------------------
  const keyInput = h('input', { type: 'password', autocomplete: 'off', placeholder: '16-character key', maxlength: 32 });
  const keyState = h('p', { class: 'note', role: 'status' });
  const forgetKey = h('button', { type: 'button', onclick: () => { store.del('key'); store.del('pause'); say('Key removed from this device.'); if (hasFocus(forgetKey)) focusPanel(); renderSettings(); } }, 'Remove key');
  const checkSetting = (name, label, after) => {
    const box = h('input', { type: 'checkbox', onchange: () => { setSetting(name, box.checked); renderSettings(); if (after) after(); } });
    return { box, node: h('label', { class: 'check' }, box, label), name };
  };
  const checks = [
    checkSetting('sound', 'Sound and vibration', () => unlockAudio()),
    checkSetting('activityAlerts', 'Also alert when a target you added goes online, idle or offline'),
    checkSetting('market', 'Mark up Item Market listings', () => refreshMarket()),
    checkSetting('watchAll', 'Show Watch seller on every listing, not only highlighted ones', () => refreshMarket()),
    checkSetting('usePdaKey', 'Use the key already in Torn PDA when none is saved here', () => renderSettings()),
    checkSetting('traders', 'Keep this week\'s top 100 traders on my target list', () => tradersChanged()),
    checkSetting('traderAlerts', 'Alert me when a top trader goes into or leaves hospital', () => tradersChanged()),
    checkSetting('counts', 'Show how much each player on my list trades'),
    checkSetting('tradeAlerts', 'Alert me when someone on my list trades there'),
  ];
  const [soundCheck, activityCheck, marketCheck, watchAllCheck, pdaCheck, tradersCheck, traderAlertsCheck, countsCheck, tradeAlertsCheck] = checks;
  // Alerts about players you no longer want to hear about go at once.
  function tradersChanged() {
    const ids = new Set(getAlertable().map((t) => t.id));
    dropAlerts((a) => !ids.has(a.id));
    showAlerts();
    renderPill();
  }
  const traderStatus = h('p', { class: 'note' });
  const tradesStatus = h('p', { class: 'note' });
  const teInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'TE API key', maxlength: 64 });
  const teForget = h('button', { type: 'button', onclick: () => { store.del('teKey'); forgetTrades(); say('Torn Exchange key removed from this device.'); if (hasFocus(teForget)) focusPanel(); renderSettings(); } }, 'Remove TE key');
  const teForm = h('form', {
    class: 'grid',
    onsubmit: (e) => {
      e.preventDefault();
      const key = teInput.value.trim();
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) { say('That does not look like a TE API key. Copy it from your profile page on tornexchange.com.', true); return; }
      const tornKeys = [store.get('key', ''), pdaKeyReady ? PDA_KEY : ''].filter(Boolean);
      if (!tornKeys.length) { say('Save your Torn key first, at the top. Then the two keys cannot be mixed up.', true); return; }
      if (tornKeys.includes(key)) { say('That is your Torn key. Torn Exchange has its own TE API key, on your profile page there.', true); return; }
      teInput.value = '';
      const x = getTrades();
      if (key === store.get('teKey', '') && !x.stopped) { say('That key is already saved.'); return; }
      if (!store.set('teKey', key)) { say('This device would not save the key. Its storage may be full.', true); return; }
      forgetTrades();
      say('Torn Exchange key saved on this device.');
      readTradeTimes();
      renderSettings();
    },
  },
  h('label', { class: 'field wide' }, 'Your Torn Exchange key (not your Torn key)', teInput),
  h('button', { type: 'submit' }, 'Save TE key'), teForget);
  const thresholdInput = h('input', {
    type: 'text', autocomplete: 'off', autocapitalize: 'off',
    onchange: () => {
      const v = Core.parseMoney(thresholdInput.value);
      if (!v) { say('Enter the highlight amount like 50m or 50,000,000.', true); return; }
      setSetting('threshold', v, 'Highlighting listings worth ' + Core.formatMoney(v) + ' or more.');
      thresholdInput.value = Core.formatMoney(getSettings().threshold);
      refreshMarket();
    },
  });
  const marketState = h('p', { class: 'note' });
  const term = (a, b) => h('tr', null, h('th', null, a), h('td', null, b));
  panes.settings = h('div', null,
    h('form', {
      class: 'grid',
      onsubmit: (e) => {
        e.preventDefault();
        const key = keyInput.value.trim();
        if (!/^[A-Za-z0-9]{16}$/.test(key)) { say('A Torn API key is 16 letters and numbers.', true); return; }
        if (key === store.get('teKey', '')) { say('That is your Torn Exchange key. Your Torn key is in Torn, under Settings, then API Keys.', true); return; }
        keyInput.value = '';
        store.del('pause');
        if (!store.set('key', key)) { say('This device would not save the key. Its storage may be full.', true); return; }
        // The new key may be allowed to read what the last one was not, so ask again. Earlier counts stay, to compare with.
        const counts = getCounts();
        Object.values(counts).filter((c) => c.none === 'key').forEach((c) => { delete c.none; delete c.asked; });
        store.keep('counts', counts);
        const d = getDirectory();
        if (d.failedAt) { delete d.failedAt; delete d.problem; d.again = true; store.set('traders', d); }
        say('Testing the key...');
        const result = (text, problem) => { if (apiKey() === key) { say(text, problem); renderSettings(); } };
        syncClock(true).then(() => result('Key saved and working.'), (err) => result(err.message, true));
        renderSettings();
      },
    },
    h('label', { class: 'field wide' }, 'Your Torn API key (Public is enough)', keyInput),
    h('button', { type: 'submit', class: 'strong' }, 'Save key'), forgetKey),
    keyState, pdaKeyReady ? pdaCheck.node : null,
    h('table', { class: 'terms' }, h('tbody', null,
      term('Data storage', 'Only on this device, until you delete it'),
      term('Data sharing', 'Nobody'),
      term('Purpose of use', 'Competitive advantage: status, hospital timers and daily trade counts of players you add and of the week\'s top bazaar sellers'),
      term('Key storage and sharing', 'Your Torn key is stored on this device and sent only to api.torn.com. A Torn Exchange key goes only to tornexchange.com'),
      term('Key access level', 'Public: user profile, user personalstats, user timestamp, market bazaar (directory)'))),
    h('h3', null, 'Top traders'), tradersCheck.node, traderAlertsCheck.node, traderStatus,
    h('h3', null, 'Trades'), countsCheck.node,
    h('p', { class: 'note' }, 'Torn counts other players\' trades and bazaar sales once a day and does not share them live, to stop scripts following trades. So this shows how many since the previous count, never the moment of a trade.'),
    h('h3', null, 'Torn Exchange'), teForm, tradesStatus, tradeAlertsCheck.node,
    h('p', { class: 'note' }, 'Shows when players last traded there, up to 10 minutes late. Torn Exchange traders buy items, so right after a trade the seller holds the cash and the trader has just spent some.'),
    h('h3', null, 'Alerts'), soundCheck.node, activityCheck.node,
    h('button', {
      type: 'button',
      onclick: () => {
        if (!getSettings().sound) { say('Sound is off. Tick Sound and vibration first.'); return; }
        unlockAudio();
        setTimeout(() => say(chime() ? 'Playing the alert sound.' : 'This browser is blocking sound. On-screen alerts still work.'), 150);
      },
    }, 'Test sound'),
    h('p', { class: 'note' }, 'Your browser allows sound only after you tap or click the page once. After opening a new Torn page, tap anywhere to turn sound back on. In a background tab the warning can come up to a minute early, and it says how long is left. On a phone, alerts wait until you return to Torn, except that a top trader who left hospital more than a minute ago is not announced.'),
    h('h3', null, 'Item Market'), marketCheck.node, watchAllCheck.node,
    h('label', { class: 'field' }, 'Highlight listings worth at least', thresholdInput),
    marketState,
    h('p', { class: 'note' }, 'Mug Desk ' + Core.VERSION + '. Uses up to ' + Core.LIMITS.callsPerMinute + ' of your 100 API calls per minute on each device. Other scripts on your account count toward the same 100.'));

  function renderSettings() {
    const s = getSettings();
    checks.forEach((c) => { c.box.checked = !!s[c.name]; });
    if (shadow.activeElement !== thresholdInput) thresholdInput.value = Core.formatMoney(s.threshold);
    const own = !!store.get('key', '');
    forgetKey.disabled = !own;
    const pause = getPause();
    setText(keyState, !apiKey() ? 'No key saved yet. In Torn, open Settings, then API Keys, and create a Public key.'
      : pause.stopped ? pause.message
        : own ? 'A key is saved on this device.' : 'Using the key from Torn PDA.');
    setText(marketState, marketReport());
    teForget.disabled = !store.get('teKey', '');
    renderStates();
  }
  // The lines that say how long ago something was, kept up to date while you look at them.
  function renderStates() {
    setText(tradesStatus, tradesState());
    traderStatus.hidden = !getSettings().traders;
    setText(traderStatus, traderState() + ' With Auto on, each is checked at most every 5 minutes, and once more when their hospital timer ends. Those you remove stay off.');
  }

  // A key problem stays until you save a key or ask for a check yourself; other pauses run out alone.
  function retryNow() { if (getPause().stopped) store.del('pause'); }

  // =====================================================================
  // ITEM MARKET: marks up listings on the page you are viewing. No requests, no alerts.
  // =====================================================================
  // Torn's class names end in a build hash (sellerRow___AI0m6), so only the readable part is matched.
  const ROWS = 'li[class*="rowWrapper"], [class*="sellerRow"]';
  const SELLER_LINK = 'a[href*="profiles.php?XID="]';
  const market = { rows: 0, high: 0, hidden: 0, tight: 0 };
  const noRoom = new WeakSet(); // rows too tight to hold the button
  let observer = null;
  let marketTimer = 0;

  const MARKET_CSS = `
  .mugdesk-strip { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; flex: 0 0 100%; grid-column: 1 / -1; box-sizing: border-box;
    padding: 2px 8px; font: 13px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #b3c2cb; background: #22303b; }
  .mugdesk-strip.mugdesk-high { color: #2b2005; background: #e9b949; font-weight: 650; }
  .mugdesk-strip button { font: inherit; min-height: 36px; padding: 0 10px; margin: 0 0 0 auto; border: 1px solid currentColor; border-radius: 6px;
    background: transparent; color: inherit; cursor: pointer; touch-action: manipulation; white-space: nowrap; }
  .mugdesk-strip button:disabled { opacity: .7; cursor: default; }
  .mugdesk-strip button:focus-visible { outline: 2px solid #f0f4f5; outline-offset: 1px; }
  [data-mugdesk-high] { outline: 2px solid #e9b949 !important; outline-offset: -2px; }`;

  // Text with a space between separate pieces, so "$950" beside "120" is never read as 950120.
  function spacedText(node) {
    const parts = [];
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) parts.push(walker.currentNode.data);
    return parts.join(' ');
  }

  function readListing(row) {
    const outside = (node) => !node.closest('.mugdesk-strip');
    // Torn's own price comes first in its cell. Other scripts may add their figures after it.
    const priceNode = [...row.querySelectorAll('[class*="price"]')]
      .find((n) => outside(n) && !n.querySelector('[class*="available"]') && Core.firstPrice(spacedText(n)) !== null);
    let unit = priceNode ? Core.firstPrice(spacedText(priceNode)) : null;
    if (unit === null) {
      const leaf = [...row.querySelectorAll('*')].find((n) => !n.children.length && outside(n) && Core.firstPrice(n.textContent) !== null);
      unit = leaf ? Core.firstPrice(leaf.textContent) : null;
    }
    if (unit === null) return null;
    const amountNode = [...row.querySelectorAll('[class*="available"]')].find((n) => outside(n) && Core.firstCount(n.textContent) !== null);
    const qty = amountNode ? Math.max(1, Core.firstCount(amountNode.textContent)) : 1;
    const link = row.querySelector(SELLER_LINK);
    return { unit, qty, total: unit * qty, sellerId: link ? Core.parseTargetId(link.href) : null };
  }

  function findRows() {
    const out = new Set();
    document.querySelectorAll(ROWS).forEach((n) => out.add(n.closest('li[class*="rowWrapper"]') || n));
    // If Torn renames those classes, fall back to any list row that has both a seller link and a price.
    if (!out.size) {
      document.querySelectorAll('#item-market-root ' + SELLER_LINK + ', #mainContainer li ' + SELLER_LINK).forEach((a) => {
        const li = a.closest('li');
        if (li && Core.firstPrice(li.textContent) !== null) out.add(li);
      });
    }
    return [...out].filter((n) => { // the outermost match only, so a listing never gets two buttons
      for (let up = n.parentElement; up; up = up.parentElement) if (out.has(up)) return false;
      return true;
    });
  }

  function clearMarket() {
    document.querySelectorAll('.mugdesk-strip').forEach((n) => n.remove());
    document.querySelectorAll('[data-mugdesk-high]').forEach((n) => n.removeAttribute('data-mugdesk-high'));
    Object.assign(market, { rows: 0, high: 0, hidden: 0, tight: 0 });
  }

  function markUpMarket() {
    const s = getSettings();
    const ownListings = /(addListing|viewListing)/i.test(window.location.hash);
    if (!s.market || ownListings) { clearMarket(); return; }
    const watched = new Set(getOwn().map((t) => t.id));
    Object.assign(market, { rows: 0, high: 0, hidden: 0, tight: 0 });
    const added = [];
    findRows().forEach((row) => {
      const listing = readListing(row);
      let strip = [...row.children].find((n) => n.classList.contains('mugdesk-strip'));
      const high = !!listing && listing.total >= s.threshold;
      if (listing) {
        market.rows++;
        if (high) market.high++;
        if (!listing.sellerId) market.hidden++;
        if (noRoom.has(row)) market.tight++;
      }
      if (row.hasAttribute('data-mugdesk-high') !== high) row.toggleAttribute('data-mugdesk-high', high);
      if (!listing || noRoom.has(row) || !(high || (s.watchAll && listing.sellerId))) { if (strip) strip.remove(); return; }
      if (!strip) {
        strip = h('div', { class: 'mugdesk-strip' }, h('span'),
          h('button', { type: 'button', onclick: (e) => { e.preventDefault(); e.stopPropagation(); watchSeller(row); } }));
        row.append(strip);
        added.push([row, strip]);
      }
      strip.classList.toggle('mugdesk-high', high);
      const text = high
        ? Core.formatShort(listing.total) + (listing.qty > 1 ? ' for ' + listing.qty.toLocaleString('en-US') : '') + (listing.sellerId ? '' : ', anonymous seller')
        : '';
      setText(strip.firstElementChild, text);
      const button = strip.lastElementChild;
      const isWatched = watched.has(listing.sellerId);
      button.style.display = listing.sellerId ? '' : 'none';
      button.disabled = isWatched;
      setText(button, isWatched ? 'Watching' : 'Watch seller');
    });
    // A strip that sticks out of its row could sit on the next listing's Buy button. Keep the outline only.
    added.filter(([row, strip]) => {
      const a = row.getBoundingClientRect(), b = strip.getBoundingClientRect();
      return b.bottom > a.bottom + 2 || b.right > a.right + 2;
    }).forEach(([row, strip]) => { noRoom.add(row); market.tight++; strip.remove(); });
    // Item tiles show one price and no seller, so they only get an outline.
    document.querySelectorAll('[class*="itemTile"]').forEach((tile) => {
      const node = [...tile.querySelectorAll('[class*="price"]')].find((n) => Core.firstPrice(spacedText(n)) !== null);
      const high = !!node && Core.firstPrice(spacedText(node)) >= s.threshold;
      if (tile.hasAttribute('data-mugdesk-high') !== high) tile.toggleAttribute('data-mugdesk-high', high);
    });
  }

  // Torn reuses rows as listings change, so the seller is read again at the moment you tap.
  function watchSeller(row) {
    const listing = readListing(row);
    if (!listing || !listing.sellerId) return;
    const image = row.querySelector('img[src*="/images/items/"][alt]');
    const item = Core.cleanText(image ? image.alt : '', 40) || Core.itemNameFromHash(window.location.hash);
    const note = 'Selling ' + (listing.qty > 1 ? listing.qty.toLocaleString('en-US') + ' ' : '') + (item || 'items') + ', ' + Core.formatShort(listing.total);
    const result = addTarget(listing.sellerId, note, 'Item Market');
    if (!result.ok) { showNote('market', result.message); showAlerts(); }
    refreshMarket();
    renderPill();
  }

  function marketReport() {
    if (!onMarketPage) return 'Open the Item Market to see listings marked up.';
    if (!getSettings().market) return 'Item Market markup is off.';
    if (!market.rows) return 'No listings found on this page yet. Open an item to see its sellers.';
    return 'On this page: ' + market.rows + ' listings read, ' + market.high + ' highlighted, ' + market.hidden + ' from anonymous sellers.'
      + (market.tight ? ' ' + market.tight + ' had no room for a Watch seller button.' : '');
  }

  function refreshMarket() {
    clearTimeout(marketTimer);
    marketTimer = 0;
    if (!onMarketPage || document.hidden) return;
    if (observer) observer.disconnect();
    markUpMarket();
    if (getSettings().market) {
      observer = observer || new MutationObserver((changes) => {
        // New listings are marked before they are drawn, so the Buy buttons do not move after you see them.
        const fresh = changes.some((c) => [...c.addedNodes].some((n) => n.nodeType === 1 && (n.matches(ROWS) || n.querySelector(ROWS))));
        if (fresh) refreshMarket();
        else if (!marketTimer) marketTimer = setTimeout(refreshMarket, 200);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href'] });
    }
    if (!drawer.hidden && currentTab === 'settings') setText(marketState, marketReport());
  }

  // =====================================================================
  // START
  // =====================================================================
  body.append(...TABS.map(([id]) => panes[id]));
  document.body.append(host);
  if (onMarketPage) document.head.append(h('style', null, MARKET_CSS));
  placePill();
  const saved = getSettings();
  calc.plunder.value = saved.plunder; calc.merits.value = saved.merits; calc.other.value = saved.other;
  renderCalc(false);
  renderPill();
  refreshMarket();

  fitScreen();
  window.addEventListener('resize', () => { placePill(); fitScreen(); });
  window.addEventListener('hashchange', () => refreshMarket());
  // Touch browsers count the end of a tap, not its start, as permission to play sound.
  ['pointerup', 'touchend', 'keydown'].forEach((type) => document.addEventListener(type, unlockAudio, { capture: true, passive: true }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !drawer.hidden) toggleDrawer(false); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (observer) observer.disconnect(); refreshMarket(); startTicker(); return; }
    stopTicker();
    placeAgain(); // what matters most may have changed while you were away
    tick();
    refreshMarket();
    if (!drawer.hidden && currentTab === 'log') renderLog();
  });
  function tick() {
    noticeClockJump();
    if (document.hidden) startTicker();
    checkTimers();
    if (document.hidden) return;
    autoCheck();
    renewTraders();
    readTradeCounts();
    readTradeTimes();
    tickAlerts();
    renderPill();
    renderTargets();
    if (!drawer.hidden && currentTab === 'settings') renderStates();
    if (!drawer.hidden && currentTab === 'log' && logDay !== Core.dayStart(tornNow())) renderLog();
  }
  if (store.full) say(FULL_MESSAGE, true);
  setInterval(tick, 1000);
  if (document.hidden) startTicker();
})();
