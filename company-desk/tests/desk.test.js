'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, catalog, employee } = require('./fixtures');

const DAY = 86400000;

function candle() {
  const t = load();
  t.loadCatalog(catalog, 8);
  return t;
}
function scored(t, e) {
  e.effectiveness.working_stats = t.roleStatScore(e, e.position);
  return e;
}

test('director tier comes from the company director field, not profile job text', () => {
  const t = load();
  const ident = t.identity({ player_id: 7, name: 'K', faction: { faction_id: 14821 }, job: { position: 'Director', company_id: 5, company_type: 8 } });
  assert.equal(t.selectTier(ident, { director: 7 }), 'director');
  assert.equal(t.selectTier(ident, { director: 8 }), 'member');
  const employeeIdent = t.identity({ player_id: 9, name: 'E', faction: { faction_id: 14821 }, job: { job: 'Director', position: 'Director', company_id: 5, company_type: 8 } });
  assert.equal(t.selectTier(employeeIdent, { director: 7 }), 'member', 'job text alone never grants director');
});

test('non-GK players are refused', () => {
  const t = load();
  assert.throws(() => t.identity({ player_id: 7, faction: { faction_id: 1 }, job: {} }), /Grassy Knoll/);
});

test('any closed price trial blocks both of its prices for 90 days, whatever the outcome', () => {
  const t = candle();
  const now = Date.UTC(2026, 11, 6, 12);
  const log = [
    { kind: 'Price', product: 'Tea Light', from: 60, to: 63, closedAt: now - 20 * DAY, result: { phase: 'inconclusive' } },
    { kind: 'Price', product: 'Tea Light', from: 60, to: 57, closedAt: now - 5 * DAY, result: { phase: 'measuring' } },
    { kind: 'Price', product: 'Tea Light', from: 60, to: 66, closedAt: now - 120 * DAY, result: { phase: 'complete' } },
    { kind: 'Price', product: 'Scented Candle', from: 300, to: 315, closedAt: now - 2 * DAY, result: { phase: 'complete' } },
  ];
  const tried = t.triedValues(log, 'Price', 'Tea Light', now);
  assert.ok(tried.has(63) && tried.has(57));
  assert.ok(!tried.has(66), 'older than 90 days');
  assert.ok(!tried.has(315), 'other product');
  const ads = t.triedValues([{ kind: 'Advertising', product: null, from: 1000, to: 1100, closedAt: now - DAY, result: { phase: 'interrupted' } }], 'Advertising', null, now);
  assert.ok(ads.has(1100));
});

test('per-train gain is the labelled +50 primary / +25 secondary assumption', () => {
  const t = candle();
  const e = employee(1, 'A', 'Quality Controller', [0, 1500, 1000]);
  const after = t.trainedStats(e, 'Quality Controller', 2);
  assert.equal(after.intelligence, 1600, 'primary = highest requirement');
  assert.equal(after.endurance, 1050);
  assert.equal(after.manual_labor, 0);
});

test('catalogue loads from the v2 shape as well as v1', () => {
  const t = load();
  const v2 = { companies: { 8: { name: 'Candle Shop', stock: { 'Tea Light': { cost: 20, rrp: 60 } }, specials: {}, positions: {
    'Quality Controller': { ability: 'None', working_stats: { required: { manual_labor: 0, intelligence: 1500, endurance: 1000 }, daily_gains: { manual_labor: 0, intelligence: 4, endurance: 2 } } } } } } };
  const cat = t.loadCatalog(v2, 8);
  assert.deepEqual(cat.roles['Quality Controller'], [1500, 1000, 'intelligence', 'endurance']);
  assert.equal(cat.abilities['Quality Controller'], 'none');
});

test('training plan only spends uncommitted trains and reports exclusions with reasons', () => {
  const t = candle();
  const a = scored(t, employee(1, 'A', 'Quality Controller', [0, 1200, 900]));
  const b = scored(t, employee(2, 'B', 'Sales Assistant', [900, 0, 1200], { days_in_company: 1 }));
  const m = { employees: [a, b], trains: 3, c: { employees_hired: 2 } };
  const staff = t.staffing(m);
  assert.ok(staff.check.ok, staff.reason);
  const plan = t.trainingPlan(m, staff);
  assert.ok(plan.used <= 3);
  assert.ok(plan.allocations.every(x => x.name === 'A'));
  assert.match(plan.excluded.find(x => x.name === 'B').reason, /house rule/i);
});

test('service industry with no stock says there is nothing to order', () => {
  const t = load();
  t.loadCatalog(catalog, 2);
  const m = { stock: [], ledgerStatus: 'Not applicable', funds: 1e6, payroll: 1000, ad: 0 };
  const plan = t.planOrder(m, { reserve: 7, days: 3 });
  assert.equal(plan.none, true);
  assert.match(plan.error, /no purchasable stock/i);
});

test('staffing explains exactly which employee blocks suggestions', () => {
  const t = candle();
  const a = scored(t, employee(1, 'Alice', 'Quality Controller', [0, 1500, 1000]));
  const b = employee(2, 'Bob', 'Unassigned', [100, 100, 100]);
  const c = scored(t, employee(3, 'Cara', 'Sales Assistant', [1000, 0, 1500]));
  c.effectiveness.working_stats += 5;
  const r = t.staffing({ employees: [a, b, c], c: { employees_hired: 3 } });
  assert.equal(r.moves.length, 0);
  assert.match(r.reason, /Bob/);
  assert.match(r.reason, /unassigned/i);
  assert.match(r.reason, /Cara/);
  assert.deepEqual(r.issues.map(x => x.name).sort(), ['Bob', 'Cara']);
});

test('Quality Control and Quality Controller are the same Candle Shop job', () => {
  const t = candle();
  const e = scored(t, employee(1, 'A', 'Quality Controller', [0, 1500, 1000]));
  const alias = Object.assign({}, e, { position: 'Quality Control' });
  assert.equal(t.roleStatScore(alias, alias.position), e.effectiveness.working_stats);
});

test('no move ever lowers an employee score', () => {
  const t = candle();
  const es = [
    scored(t, employee(1, 'A', 'Sales Assistant', [0, 3000, 2000])),
    scored(t, employee(2, 'B', 'Quality Controller', [2000, 0, 3000])),
  ];
  const r = t.staffing({ employees: es, c: { employees_hired: 2 } });
  assert.equal(r.moves.length, 2);
  for (const mv of r.moves) assert.ok(mv.after > mv.before);
});

test('train bank: full bank and package obligations are reported', () => {
  const t = candle();
  const book = t.tlEmpty(5);
  book.sales.push({ id: 'sale-0001', buyer: 'X', player: '', qty: 30, unit: 1000, term: 'month', start: '2026-12-01', day: '2026-12-01', at: 1, void: false, events: [] });
  const cap = t.tlCapacity(book, 20, Date.now());
  assert.equal(cap.full, true);
  assert.equal(cap.owed, 30);
  assert.equal(cap.free, 0);
  assert.equal(cap.deliverNow, 20);
});

test('legacy (schema 1) ledgers keep every sale and event on load', () => {
  const t = load();
  const v1 = { schema: 1, company: 5, rev: 3, days: {}, sales: [{ id: 'legacy-sale-1', day: '2025-01-02', buyer: 'Old Buyer', player: '123', qty: 10, unit: 500, at: 1, void: false,
    events: [{ id: 'legacy-evt-1', kind: 'payment', n: 2000, day: '2025-01-03', at: 2, void: false }, { id: 'legacy-evt-2', kind: 'delivery', n: 4, day: '2025-01-03', at: 3, void: false }] }] };
  const b = t.tlValidate(JSON.parse(JSON.stringify(v1)), 5);
  assert.equal(b.sales.length, 1);
  const tot = t.tlTotals(b.sales[0]);
  assert.deepEqual(tot, { given: 4, paid: 2000, owed: 6, due: 3000 });
});

test('prices hold by default with fewer than three closed reports', () => {
  const t = candle();
  const m = { ledgerStatus: 'Reported totals reconciled', stock: [
    { name: 'Scented Candle', price: 320, cost: 100, rrp: 300, cover: 5 },
    { name: 'Tea Light', price: 60, cost: 20, rrp: 60, cover: 5 }], ad: 0, employees: [] };
  const rows = t.pricingAdvice(m, [], { mode: 'Growth' });
  assert.ok(rows.every(r => r.kind === 'Hold' && r.target === r.current));
});

test('orders respect cash reserve and reported storage capacity', () => {
  const t = candle();
  const row = (name, cost, stock, demand, order) => ({ name, cost, stock, ordered: 0, demand, order });
  const m = { ledgerStatus: 'Reported totals reconciled', funds: 1e7, payroll: 1000, ad: 1000,
    stock: [row('Scented Candle', 100, 50, 100, 250), row('Tea Light', 20, 50, 100, 250)] };
  const free = t.planOrder(m, { reserve: 7, days: 3 });
  assert.equal(free.limited, false);
  assert.equal(free.units, 500);
  const tight = t.planOrder({ ...m, storage: 400 }, { reserve: 7, days: 3 });
  assert.equal(tight.limitedBy, 'storage');
  assert.ok(tight.units <= 300, 'never exceeds capacity minus stock on hand');
  const poor = t.planOrder({ ...m, funds: 14000 + 5000 }, { reserve: 7, days: 3 });
  assert.equal(poor.reserve, 14000);
  assert.ok(poor.total <= 5000, 'never spends the wage/ad reserve');
});

test('Today says keep your current setup when nothing clears the evidence bar', () => {
  const t = candle();
  const m = { funds: 1e6, payroll: 1000, ad: 100, stock: [{ name: 'Tea Light', stock: 50 }] };
  const plan = t.todayPlan(m, { trains: { full: false, deliverNow: 0, short: 0 }, staff: { moves: [], issues: [], reason: 'ok' },
    order: { rows: [], total: 0 }, prices: [{ kind: 'Hold' }], ads: { kind: 'Hold', current: 100, reason: '' }, recorded: 7 });
  assert.equal(plan.headline, 'Keep your current setup today');
  assert.ok(plan.items.every(i => ['keep', 'info'].includes(i.level)));
});

test('Today ranks urgent items first and names buyers oldest-first for deliveries', () => {
  const t = candle();
  const book = t.tlEmpty(5);
  book.sales.push({ id: 'sale-new-01', buyer: 'Newer', player: '', qty: 5, unit: 1, day: '2026-12-05', at: 2, void: false, events: [] });
  book.sales.push({ id: 'sale-old-01', buyer: 'Older', player: '', qty: 3, unit: 1, day: '2026-12-01', at: 1, void: false, events: [] });
  const m = { funds: 10, payroll: 1000, ad: 0, stock: [{ name: 'Tea Light', stock: 0 }],
    employees: [{ name: 'Zed', effectiveness: { addiction: -6 } }] };
  const cap = t.tlCapacity(book, 20, Date.now());
  const plan = t.todayPlan(m, { trains: cap, owedList: t.tlOwedList(book), staff: { moves: [], issues: [] }, alerts: t.employeeAlerts(m.employees) });
  assert.equal(plan.items[0].level, 'urgent');
  const deliver = plan.items.find(i => /Deliver 8/.test(i.title));
  assert.match(deliver.detail, /^Older: 3 · Newer: 5/);
  assert.ok(plan.items.some(i => /Zed: -6 effectiveness from addiction/.test(i.title)));
});

test('diagnostics never include names, IDs or money', () => {
  const t = candle();
  const m = { c: { name: 'Secret Shop', rating: 5, director: 777, employees_hired: 1, daily_income: 123456, weekly_income: 999999 },
    d: { company_funds: 5555555, trains_available: 7 }, employees: [{ id: 4242, name: 'Hidden Person', position: 'Trainer', wage: 31337 }],
    rawStock: { price: 271828 }, ledgerStatus: 'Unverified', trains: 7 };
  const text = t.diagnosticLines(m, { staff: { check: { ok: false }, issues: [] }, recorded: 3 }).join('\n');
  for (const secret of ['Secret Shop', 'Hidden Person', '4242', '777', '123456', '5555555', '31337', '271828', '999999'])
    assert.ok(!text.includes(secret), 'leaked ' + secret);
  assert.match(text, /missing .*advertising_budget/);
});

test('train sale value uses recent unit and flat-package sales', () => {
  const t = candle();
  const now = Date.UTC(2026, 11, 6);
  const b = t.tlEmpty(5);
  b.sales.push({ day: '2026-12-01', qty: 10, unit: 1000, pricing: 'unit', void: false });
  b.sales.push({ day: '2026-12-02', qty: 4, flat: 6000, pricing: 'flat', void: false });
  b.sales.push({ day: '2026-01-01', qty: 1, unit: 99999, void: false });
  assert.equal(t.tlUnitValue(b, now), 1250);
});

test('positions with two equal stat requirements are scored but not trained', () => {
  const t = candle();
  const e = scored(t, employee(9, 'Tie', 'Trainer', [1300, 1100, 100]));
  assert.ok(Number.isFinite(e.effectiveness.working_stats));
  const m = { employees: [e], trains: 5, c: { employees_hired: 1 } };
  const staff = t.staffing(m);
  assert.ok(staff.check.ok, staff.reason);
  const plan = t.trainingPlan(m, staff);
  assert.equal(plan.used, 0);
  assert.match(plan.excluded[0].reason, /split per train is unknown/);
});

test('peer position is a benchmark sentence, never a promotion threshold', () => {
  const t = candle();
  const b = Array.from({ length: 11 }, () => ({ n: 0 }));
  b[6] = { n: 6, p25: 70000, median: 85000, p75: 100000 };
  b[7] = { n: 5, p25: 120000, median: 150000, p75: 190000 };
  const line = t.peerPosition(b, 6, 88000);
  assert.match(line, /between the median and the 75th percentile of 6 other 6-star/);
  assert.match(line, /not the sales needed for a star/);
  assert.match(t.peerPosition(b, 7, 1), /below the 25th/);
  assert.match(t.peerPosition(b, 5, 1), /fewer than five/);
});

test('Torn API errors read as plain language and never imply an action happened', () => {
  const t = load();
  assert.match(t.apiErrorText(16), /Limited key/);
  assert.match(t.apiErrorText(2), /incorrect/);
  assert.match(t.apiErrorText(999), /Torn API error 999/);
  for (const c of [1, 2, 5, 16, 999]) assert.match(t.apiErrorText(c), /No company action was taken/);
});

test('API terms disclosure covers the five topics Torn asks tools to state', () => {
  const t = load();
  assert.deepEqual(t.TERMS.map(r => r[0]), ['Data storage', 'Data sharing', 'Purpose', 'Key storage', 'Key access level']);
  assert.match(t.TERMS[1][1], /api\.torn\.com/);
});

// Live report (Candle Shop, 4.1.1): Torn scored all 9 staff 1-4 points above the formula.
test('a hidden company-wide stat boost is fitted only when it reproduces Torn for everyone', () => {
  const t = candle();
  const staff = [
    employee(1, 'A', 'Quality Controller', [0, 2600, 1900]),
    employee(2, 'B', 'Sales Assistant', [1700, 0, 3100]),
    employee(3, 'C', 'Sales Assistant', [2300, 0, 2600]),
    employee(4, 'D', 'Trainer', [2500, 2900, 0]),
    employee(5, 'E', 'Quality Controller', [0, 4100, 1300]),
  ];
  for (const e of staff) e.effectiveness.working_stats = t.roleStatScore(e, e.position, 1.3, 'floor-total');
  const r = t.staffing({ employees: staff, c: { employees_hired: 5 } });
  assert.equal(r.check.ok, true);
  assert.equal(r.check.basis, 'fitted');
  for (const a of r.audit) assert.ok(Math.abs(a.torn - a.score) <= 1, 'fitted model within 1 of Torn');
  assert.match(t.scoreBasisText(r), /fitted to Torn/);
  assert.match(t.workGapLine(r), /^Working-stat gap \(Torn − formula\) by position: /);
  assert.doesNotMatch(t.workGapLine(r) + t.workBasisLine(r), /\bA\b|\bB\b/, 'no employee names');
});

test('when no fit exists but Torn is never below the formula, the formula is used as a minimum', () => {
  const t = candle();
  const staff = [
    scored(t, employee(1, 'A', 'Quality Controller', [0, 2600, 1900])),
    scored(t, employee(2, 'B', 'Sales Assistant', [1700, 0, 3100])),
    scored(t, employee(3, 'C', 'Sales Assistant', [2300, 0, 2600])),
  ];
  // Inconsistent boosts: +6, +2, +4 cannot come from one multiplier on these stats.
  staff[0].effectiveness.working_stats += 6; staff[1].effectiveness.working_stats += 2; staff[2].effectiveness.working_stats += 4;
  const fit = t.fitScores(staff.map(e => ({ e, role: e.position, torn: e.effectiveness.working_stats })));
  const r = t.staffing({ employees: staff, c: { employees_hired: 3 } });
  assert.equal(fit, null);
  assert.equal(r.check.ok, true);
  assert.equal(r.check.basis, 'minimum');
  for (const m of r.moves) assert.ok(m.after > m.before + 2, 'a move must beat the Torn score by more than 2');
  assert.match(t.scoreBasisText(r), /minimum/);
});

test('Torn below the formula, or a large gap, still pauses with names', () => {
  const t = candle();
  const staff = [
    scored(t, employee(1, 'A', 'Quality Controller', [0, 2600, 1900])),
    scored(t, employee(2, 'B', 'Sales Assistant', [1700, 0, 3100])),
    scored(t, employee(3, 'C', 'Sales Assistant', [2300, 0, 2600])),
  ];
  staff[0].effectiveness.working_stats -= 9; staff[1].effectiveness.working_stats += 9;
  const r = t.staffing({ employees: staff, c: { employees_hired: 3 } });
  assert.equal(r.check.ok, false);
  assert.deepEqual(r.issues.map(x => x.name).sort(), ['A', 'B']);
});

test('sales check detail explains an unverified day with counts and a ratio only', () => {
  const t = candle();
  const list = [{ name: 'Scented Candle', sold_amount: 10, price: 300, sold_worth: 3000 }, { name: 'Tea Light', sold_amount: 5, price: 60, sold_worth: 290 }];
  const d = t.salesCheckDetail(list, 3300, Date.UTC(2026, 11, 6, 12));
  assert.equal(d.settled, true);
  assert.equal(d.consistent, 1);
  assert.equal(d.inCatalogue, 2);
  const line = t.salesCheckLine(d);
  assert.match(line, /1\/2/);
  assert.match(line, /99\.7% of daily income/);
  assert.doesNotMatch(line, /\$|3,?300/);
  assert.match(t.salesCheckLine(t.salesCheckDetail(list, 3300, Date.UTC(2026, 11, 6, 17, 50))), /INSIDE/);
});
