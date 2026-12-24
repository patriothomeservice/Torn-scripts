# Orca Plan 2: Own Stats and Estimates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players track their own battle, working and personal stats, and every signed-in player can look up battle stat estimates for other players. Estimates come from shared attack logs, a personal-stats model and the Hall of Fame. Exact numbers and history are sold as individual premium.

**Architecture:** This plan adds to Plan 1's Worker and D1, with no new runtime dependencies:
- New modules: `src/stats.js` (pure maths), `src/snapshots.js` (own stats), `src/estimates.js` (store, pick, view), `src/attacks.js` (fair-fight reverse) and `src/model.js` (apply the model, lookups).
- The hourly cron gains snapshot, attack-sharing and Hall of Fame jobs.
- The model is trained off-Worker by `scripts/train-model.mjs`, which the admin runs locally. The result is uploaded as JSON, and the Worker only applies it.

**Tech Stack:** Cloudflare Workers + D1, plain ES modules, vanilla JS front-end with inline SVG charts, `node --test` with the `node:sqlite` D1 shim, and Playwright smoke test. These are the same as Plan 1.

**Spec:** `docs/superpowers/specs/2026-12-08-public-torn-site-design.md`, sections 5, 6, 8, 9 (except 9.3 placement, and spy and FFScouter sources 1 and 5, which run in the browser in Plan 4) and 12. Builds on branch `claude/orca-plan-1`, as `claude/orca-plan-2`.

**Not in this plan:** stat-split guesses (spec 9.2) need spy data and come with Plan 4's browser sources. Faction-wide tables are part of Plan 3. Gym projections use the 30-day trend; projections from gym formulas need gym, energy and happy inputs, and come later.

## Global Constraints

Plan 1's constraints still hold: keys only in the `Authorization: ApiKey` header; dead-key codes **1, 2, 10, 13, 18**; under **20** server calls per stored key per minute; sessions and Origin check; security headers; `textContent` only; no `innerHTML` and no `style=` attributes; ToS table at every key field; **390px** layout. New in this plan:

- New consent purposes, each with its own stored key: `stats` (Limited, daily own snapshots), `lookups` ("use my key for the lookups I ask for", Public is enough) and `attacks` (Limited, attack-log sharing). None of them closes anything when its key drops.
- Training use is a separate yes/no on the stats page (`users.train_ok`), off by default. Only snapshots of users with `train_ok=1` are exported for training.
- Battle stat score = `√STR + √DEF + √SPD + √DEX`. Fair fight against a defender = `min(3, max(1, 1 + (8/3) × defenderScore / attackerScore))`. Reverse: `defenderScore = (3/8) × (FF − 1) × attackerScore`. Total from a score, assuming an even split, = `score² / 4`.
- Attack logs are used only when: the sharer was the attacker, the result was a win (`Attacked`, `Mugged`, `Hospitalized`), FF is between **1.10 and 2.99** inclusive, and the attack ended under **48 hours** ago. The raw logs are never stored. Only the attack code is kept, for de-duplication, for **7 days**.
- Data-sharing reward: **30 days** of individual premium, granted once per player, when their first usable attack is processed.
- Estimates show their source and age. Older than **14 days** shows `?`.
- Free view: the estimate's band only. Bands run on a 1 / 2.5 / 5 per decade ladder (…, 100k, 250k, 500k, 1m, 2.5m, …), and the shown band is `[lower step, next step)`. Premium view: the exact total plus history.
- Premium = an active individual plan (`plans` kind `user`) or an active faction plan for the user's `faction_id`.
- The model source is hidden until at least **50** users with `train_ok=1` were in the model's training set.
- Batch lookups take at most **100** player IDs per request. At most **5** uncached model lookups run per request, within a per-key budget of **18** calls a minute.
- Snapshot day = the UTC date (Torn City Time), `YYYY-MM-DD`.

## Review Focus

1. **Missing, zero or non-numeric battle stats** (on either the viewer or the target) → score `0`, and fair fight, band and total are all `null`, shown as "—", never `NaN` or `Infinity`. Test in Task 2.
2. **The same attack processed twice** (cron overlap, a retry, or the next hour's run) → one estimate update and one reward. Test in Task 5.
3. **A Minimal key used for `stats` or `attacks`** → a clear "needs a Limited key" message (Torn code 16), with nothing stored and other features still working. Test in Task 3 and Task 5.
4. **A free user trying to get an exact number** through any route (estimates, history, or an export) → bands only. Test in Task 4.
5. **A malformed or oversized ID list** (`ids=abc`, `ids=` or 101 IDs) → 400 with a plain message, and no Torn calls made. Test in Task 4.

---

## File Structure

```
migrations/0006_stats.sql      stat_snapshots, estimates, estimate_history, attack_seen, hof, key_calls; users.train_ok, users.reward_granted, users.attacks_checked
src/stats.js        pure maths: score, fairFight, defenderFromFF, totalFromScore, band, gains, projection
src/snapshots.js    PERSONAL_FIELDS, parseSnapshot, takeSnapshot, statsMine/statsSnapshot/statsCsv/statsTraining handlers
src/estimates.js    recordEstimate, pickEstimate, viewEstimate, estimatesGet, historyGet, isPremium
src/attacks.js      usableAttacks, processAttacks
src/model.js        applyModel, modelActive, spendBudget, lookupModel, admin training export/model upload, accuracyGet
src/cron.js         + snapshotStats, shareAttacks, refreshHof, anyKey helper (from warmCatalog)
src/auth.js         + purposes stats/lookups/attacks; delete-my-data covers new tables
scripts/train-model.mjs   ridge regression on log features, prints model JSON
public/views/stats.js     own stats page
public/views/lookup.js    estimate lookup page
public/tos.js       + STATS, LOOKUPS, ATTACKS rows
tests/stats.test.js snapshots.test.js estimates.test.js attacks.test.js model.test.js train.test.js
```

---

### Task 1: Schema, purposes and premium check

**Files:**
- Create: `migrations/0006_stats.sql`
- Modify: `src/auth.js` (PURPOSES, DEPENDENTS, deleteMyData), `public/tos.js` (three new purposes)
- Create: `src/estimates.js` (only `isPremium` in this task)
- Test: `tests/auth.test.js`, `tests/estimates.test.js`

**Interfaces:**
- Produces:
  - `PURPOSES = ['listing','director','payments','stats','lookups','attacks']`
  - `isPremium(env, user, now = Date.now()) → Promise<boolean>`
  - The tables below, used by every later task.

Schema (`0006_stats.sql`):
```sql
CREATE TABLE IF NOT EXISTS stat_snapshots(user_id INTEGER, day TEXT, strength REAL, defense REAL, speed REAL, dexterity REAL, manual_labor REAL, intelligence REAL, endurance REAL, personal TEXT, at INTEGER, PRIMARY KEY(user_id, day));
CREATE TABLE IF NOT EXISTS estimates(player_id INTEGER, source TEXT, total REAL, at INTEGER, PRIMARY KEY(player_id, source));
CREATE TABLE IF NOT EXISTS estimate_history(player_id INTEGER, source TEXT, total REAL, at INTEGER, PRIMARY KEY(player_id, source, at));
CREATE TABLE IF NOT EXISTS attack_seen(code TEXT PRIMARY KEY, sharer_id INTEGER, at INTEGER);
CREATE TABLE IF NOT EXISTS hof(player_id INTEGER PRIMARY KEY, rank INTEGER, updated INTEGER);
CREATE TABLE IF NOT EXISTS key_calls(user_id INTEGER, purpose TEXT, minute INTEGER, count INTEGER, PRIMARY KEY(user_id, purpose));
ALTER TABLE users ADD COLUMN train_ok INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN reward_granted INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN attacks_checked INTEGER DEFAULT 0;
```

- [ ] **Step 1: Write failing tests**
  - `auth.test.js`:
    - `consent accepts stats, lookups and attacks`: a POST to `/api/consent` with `purpose: 'stats'` stores a `stats` key row.
    - `dropping a stats key closes nothing`: an open listing stays open.
    - `delete-my-data removes snapshots and attack_seen rows`: insert one `stat_snapshots` row and one `attack_seen` row with `sharer_id` = the user. After delete-my-data, both counts are 0, and the `estimates` rows about other players are still there.
  - `estimates.test.js`:
    - `isPremium is true for an active user plan`.
    - `isPremium is true for an active faction plan on the user's faction`.
    - `isPremium is false when both have expired or are missing`.
    - `isPremium ignores a null faction_id`.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement:**
  - the migration;
  - add the three purposes to `PURPOSES`, each with `DEPENDENTS[purpose] = []`;
  - `deleteMyData` also deletes `stat_snapshots` and `key_calls` for the user, deletes `attack_seen WHERE sharer_id=?`, and resets the user's columns (the user row is deleted anyway);
  - `isPremium` uses `planActive` from `billing.js`;
  - add `STATS`, `LOOKUPS` and `ATTACKS` answers in `public/tos.js`, written from the spec 12 rows: "Battle stats (own) — until deleted by you; you only", "Personal stats for training — only if you turn on training; service owner only", "Attack logs — deleted after processing; only the derived estimate and date are kept", "lookups — your key reads other players' public data you ask for; results are cached and shown to others". The access levels are Limited, Public and Limited respectively.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: stats schema, new key purposes, premium check`

### Task 2: Stats maths

**Files:**
- Create: `src/stats.js`
- Test: `tests/stats.test.js`

**Interfaces:**
- Produces:
  - `score({strength, defense, speed, dexterity}) → number`: missing, negative or non-finite stats count as 0.
  - `totalFromScore(score) → number|null`: null when the score ≤ 0.
  - `fairFight(attackerScore, defenderScore) → number|null`: null when either is ≤ 0. Rounded to 2 decimals.
  - `defenderFromFF(ff, attackerScore) → number|null`: null unless 1.10 ≤ ff ≤ 2.99 and attackerScore > 0.
  - `band(total) → {low, high}|null`.
  - `gains(snapshots, days) → number|null`: change in total over the last `days`, from snapshots sorted by day.
  - `projection(snapshots, daysAhead) → number|null`: a linear trend over the last 30 days. Needs at least 7 snapshots.

- [ ] **Step 1: Write failing tests:**
  - `score of 4 stats of 1e6 is 4000`
  - `fairFight(4000, 2000) === 2.33`
  - `fairFight caps at 3 and floors at 1`
  - `fairFight with a 0 or NaN score is null`
  - `defenderFromFF(2, 4000) === 1500`
  - `defenderFromFF(3, 4000) is null` and `defenderFromFF(1.05, 4000) is null`
  - `totalFromScore(4000) === 4e6`
  - `band(3e5) → {low: 2.5e5, high: 5e5}`
  - `band(1e6) → {low: 1e6, high: 2.5e6}`
  - `band(0) and band(null) are null`
  - `gains over 7 days from 8 daily snapshots`
  - `projection is null with 6 snapshots`
  - `projection of a steady +1000/day for 30 days ahead adds 30000`
- [ ] **Step 2: Run** `node --test tests/stats.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** using the formulas in Global Constraints. `band` walks the 1/2.5/5 ladder from 1 upward. `projection` uses least squares of total against day index.
- [ ] **Step 4: Run** `node --test tests/stats.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: battle stat score, fair fight and band maths`

### Task 3: Own stat snapshots and routes

**Files:**
- Create: `src/snapshots.js`
- Create: `tests/fixtures/user-stats.json`, an invented v1 `user/?selections=battlestats,workstats,personalstats` response.
- Modify: `src/worker.js` (routes)
- Test: `tests/snapshots.test.js`

**Interfaces:**
- Consumes: `withStoredKey`, `tornV1`, and `friendlyTornError` from Plan 1. `score`, `gains` and `projection` from Task 2.
- Produces:
  - `PERSONAL_FIELDS = ['xantaken','refills','energydrinkused','statenhancersused','attackswon','attackslost','defendswon','useractivity','networth','boostersused','respectforfaction']`: also the model features in Task 7.
  - `parseSnapshot(raw) → {strength, defense, speed, dexterity, manual_labor, intelligence, endurance, personal}`. Non-numeric values become null, and a missing personal field becomes 0.
  - `takeSnapshot(env, userId, key, now) → snapshot row`: one Torn call, `tornV1(key, 'user/', {selections: 'battlestats,workstats,personalstats'})`, then an upsert of today's row.
  - Routes:
    - `GET /api/stats/mine` → `{snapshots: [...last 365], score, gains: {day, week}, projection30, trainOk}`
    - `POST /api/stats/snapshot` `{key?, remember?}` → the snapshot
    - `GET /api/stats/export.csv`
    - `POST /api/stats/training` `{on: boolean}`

- [ ] **Step 1: Write failing tests:**
  - `takeSnapshot stores today's row once`: two calls on the same day leave one row, and the second call updates it.
  - `snapshot uses the stored stats key` (checks the `mockTorn` Authorization header).
  - `a Minimal key gets "needs a Limited key"`: mock Torn `{error: {code: 16}}`. Expect 400, a message containing "Limited", and no row stored.
  - `a one-time key with remember stores a stats consent`.
  - `stats/mine returns the score from the latest snapshot and gains`.
  - `export.csv has a header row day,strength,defense,speed,dexterity,total,manual_labor,intelligence,endurance and one line per snapshot`, with `Content-Type: text/csv` and the security headers.
  - `training toggle sets users.train_ok`.
  - `stats routes need sign-in`.
- [ ] **Step 2: Run** `node --test tests/snapshots.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - Map Torn code 16 to `"This needs a Limited key."` in `friendlyTornError`. This wording must contain "Limited", and the existing test for 16 is updated with it.
  - The CSV response is built with `new Response(text, {headers: {...SECURITY_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="orca-stats.csv"'}})`.
  - The snapshot route reuses `withKeyFor(env, user, body, 'stats', missingMsg, fn)` from `listings.js`.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: daily own stat snapshots, CSV export, training opt-in`

### Task 4: Estimate store, choice and lookup API

**Files:**
- Modify: `src/estimates.js`, `src/worker.js`
- Test: `tests/estimates.test.js`

**Interfaces:**
- Consumes: `isPremium` (Task 1); `score`, `totalFromScore`, `fairFight` and `band` (Task 2); the viewer's latest `stat_snapshots` row.
- Produces:
  - `recordEstimate(env, playerId, total, source, at)`: inserts history (ignoring duplicates) and upserts `estimates` only when `at` is newer than the stored row for that source. `source` is one of `'ff'`, `'model'`.
  - `pickEstimate(rows, hofRow, now) → {total, source, at, old}|{source: 'hof', rank}|null`:
    - `ff` if it is at most 90 days old;
    - otherwise `model`;
    - otherwise a stale `ff`;
    - otherwise `hof`;
    - `old` = age > 14 days.
  - `viewEstimate(picked, viewerScore, premium) → object`:
    - Free: `{band, source, at, old, ff}`.
    - Premium: `{total, band, source, at, old, ff}`.
    - `ff` = `fairFight(viewerScore, score of total)` with an even split, so `defenderScore = 2√total`. It is null with no viewer snapshot.
    - For hof: `{source: 'hof', rank, ff: 3}`.
  - `GET /api/estimates?ids=1,2,3` → `{estimates: {id: view|null}, pending: [ids], premium}`. Task 7 fills `pending` with model lookups. In this task, missing IDs are listed in `pending` only when the viewer has a `lookups` key, and otherwise get `null`.
  - `GET /api/estimates/:id/history` → premium only (402 otherwise), newest first, at most 100 rows.

- [ ] **Step 1: Write failing tests:**
  - `older ff never overwrites newer ff` (Global Constraints).
  - `ff beats model; model beats ff older than 90 days; hof only when nothing else`.
  - `old flag after 14 days`.
  - `free view has band and no total` (Review Focus 4): assert `'total' in view === false`.
  - `premium view has the exact total`.
  - `history is 402 for free users`.
  - `ff vs viewer uses the viewer's latest snapshot; null without one`.
  - `ids=abc, ids= and 101 ids return 400 with no Torn calls` (Review Focus 5).
  - `estimates need sign-in`.
- [ ] **Step 2: Run** `node --test tests/estimates.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: estimate store, source choice and lookup API`

### Task 5: Attack-log sharing (fair-fight reverse)

**Files:**
- Create: `src/attacks.js`, `tests/fixtures/attacks.json`, an invented v1 `user/?selections=battlestats,attacks` response with: one usable win; FF 1.05; FF 3.00; a loss; a defend; one attack 49 hours old; one with a missing FF.
- Test: `tests/attacks.test.js`

**Interfaces:**
- Consumes: `score` and `defenderFromFF` (Task 2), `recordEstimate` (Task 4), `extendPlan` and `audit` (Plan 1).
- Produces:
  - `usableAttacks(raw, userId, now) → [{code, defenderId, ff, endedAt}]`, filtered by the Global Constraints rule.
  - `processAttacks(env, userId, key, now) → {usable, rewarded}`:
    - one Torn call, `tornV1(key, 'user/', {selections: 'battlestats,attacks'})`;
    - attackerScore comes from that call's battlestats;
    - for each usable attack, `INSERT OR IGNORE INTO attack_seen`, and only when that inserted a row, `recordEstimate(defenderId, totalFromScore(defenderFromFF(ff, attackerScore)), 'ff', endedAt*1000)`;
    - the reward is granted when `usable > 0` and `UPDATE users SET reward_granted=1 WHERE id=? AND reward_granted=0` changed 1 row, then `extendPlan(env, 'user', userId, 30 days, now)` and `audit(env, userId, 'reward:attack-sharing')`.

- [ ] **Step 1: Write failing tests:**
  - `only the usable win passes the filter`: exactly 1 of the 7 fixture attacks passes.
  - `processAttacks records a defender estimate with source ff`. Check the value with attackerScore from the fixture, for example FF 2.00 and attacker score 4000 give defenderScore 1500 and total 562500.
  - `processing the same attacks twice records one history row and rewards once` (Review Focus 2).
  - `the reward adds 30 days to the user plan`.
  - `attacker battle stats all zero → nothing recorded, no NaN` (Review Focus 1).
  - `a Minimal key (code 16) → the error is thrown as a non-dead Torn error and nothing is stored` (Review Focus 3).
  - `raw attack logs are not stored anywhere`: after processing, only the `attack_seen` code, sharer and time exist.
- [ ] **Step 2: Run** `node --test tests/attacks.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces. Attack fields (v1): `code`, `attacker_id`, `defender_id`, `result`, `timestamp_ended`, `modifiers.fair_fight`. LAUNCH.md checks these against a live response.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: fair-fight reverse from shared attack logs, sharing reward`

### Task 6: Snapshot, attack and Hall of Fame cron jobs

**Files:**
- Modify: `src/cron.js`
- Test: `tests/cron.test.js`

**Interfaces:**
- Consumes:
  - `takeSnapshot` (Task 3)
  - `processAttacks(env, userId, key, now) → {usable, rewarded}` (Task 5)
  - `recordEstimate` (Task 4)
- Produces:
  - `anyKey(env, fn) → result|null`: the key-choice loop pulled out of `warmCatalog` (admin's payments key first, then the newest keys). `warmCatalog` uses it.
  - `snapshotStats(env, now, limit = 40)`: users with an active `stats` key and no row for today.
  - `shareAttacks(env, now, limit = 40)`: users with an active `attacks` key, ordered by `attacks_checked` ascending, each stamped with `attacks_checked = now`.
  - `refreshHof(env, now)`: once a day, `tornV2(key, 'torn/hof', {cat: 'battlestats', limit: 100})` via `anyKey`. It replaces the `hof` rows.
  - `runCron`'s hourly branch calls all three, each through `safely`. `expire` deletes `attack_seen` rows older than 7 days.

> Order note: run this task after Tasks 5 and 6 (execution order 1, 2, 3, 5, 6, 4, 7, 8, 9). It is numbered here to keep cron work together.

- [ ] **Step 1: Write failing tests:**
  - `snapshotStats skips users who already have today's row`.
  - `snapshotStats drops a dead stats key and continues with the next user`.
  - `shareAttacks rotates by attacks_checked`: with limit 1 over two runs, both users are processed.
  - `refreshHof stores ranks and does not refetch within a day`.
  - `warmCatalog still prefers the admin payments key`: this existing test still passes.
  - `expire removes attack_seen older than 7 days`.
- [ ] **Step 2: Run** `node --test tests/cron.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** with the existing `activeKey(table, purpose)` join and `safely`. The cron schedule is unchanged (`17 * * * *` hourly).
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: hourly snapshot, attack sharing and Hall of Fame jobs`

### Task 7: Personal-stats model: apply, look up, train, upload

**Files:**
- Create: `src/model.js`, `scripts/train-model.mjs`
- Modify: `src/estimates.js` (pending lookups), `src/worker.js`, `package.json` (script `train`)
- Test: `tests/model.test.js`, `tests/train.test.js`

**Interfaces:**
- Consumes: `PERSONAL_FIELDS` (Task 3), `recordEstimate` (Task 4), `withStoredKey` and `tornV1`.
- Produces:
  - Model JSON (stored in `cache` name `model`): `{version, features: [...PERSONAL_FIELDS], mean: [...], scale: [...], coef: [...], intercept, trainedUsers, accuracy: [{bracket: '<1m'|'1m-10m'|'10m-100m'|'100m-1b'|'>1b', medianErrorPct, n}], trainedAt}`.
  - `applyModel(model, personal) → number|null`:
    - `x_i = (log1p(max(0, personal[f_i])) − mean_i) / scale_i`;
    - total = `expm1(intercept + Σ coef_i x_i)`;
    - null if any input is non-finite.
  - `modelActive(model) → boolean`: `trainedUsers ≥ 50`.
  - `spendBudget(env, userId, purpose, now) → boolean`: per-minute counter in `key_calls`, capped at 18.
  - `lookupModel(env, viewer, playerId, now) → view|null`, via `withStoredKey(viewer.id, 'lookups', key → tornV1(key, 'user/' + playerId, {selections: 'personalstats'}))`, then `recordEstimate(..., 'model', now)`.
  - In `GET /api/estimates`, up to 5 missing IDs are looked up when the model is active and the budget allows. The rest are listed in `pending`.
  - `GET /api/admin/training.csv`: admin only. One row per user with `train_ok=1` and a snapshot: their latest snapshot's total (STR+DEF+SPD+DEX) and the `PERSONAL_FIELDS` values. No player IDs or names.
  - `POST /api/admin/model`: admin only. It validates the shape above, requires equal array lengths and finite numbers, stores the model and audits it.
  - `GET /api/model/accuracy`: public. Returns `{active, trainedUsers, accuracy, trainedAt}`, or `{active: false}`.
  - `scripts/train-model.mjs <training.csv>`:
    - ridge regression (λ = 1) on standardised `log1p` features against `log(total)`;
    - 5-fold cross-validation for the per-bracket median absolute percentage error;
    - prints the model JSON to stdout;
    - no dependencies.

- [ ] **Step 1: Write failing tests:**
  - `model.test.js`:
    - `applyModel matches a hand-computed value for a 2-feature model`.
    - `applyModel with NaN input is null`.
    - `modelActive false below 50 users`.
    - `budget allows 18 calls a minute and refuses the 19th`.
    - `estimates looks up at most 5 missing ids and lists the rest as pending`.
    - `inactive model → no lookups, missing ids pending`.
    - `admin routes return 403 to non-admins`.
    - `upload rejects mismatched arrays`.
    - `training.csv contains no player ids`.
    - `accuracy route is public`.
  - `train.test.js`: on 200 synthetic rows where `log(total) = 2 + 0.5·x1 + 0.25·x2` plus small noise, the fitted model's `applyModel` is within 5% of the truth on held-out rows.
- [ ] **Step 2: Run** `node --test tests/model.test.js tests/train.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces. The training script reads the CSV with a plain split, since the values are numbers only.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: personal-stats model apply, lookups, training script, upload`

### Task 8: Stats and lookup pages

**Files:**
- Create: `public/views/stats.js`, `public/views/lookup.js`
- Modify: `public/app.js` (routes `#/stats` and `#/lookup`, nav links "My stats" and "Lookup"), `public/views/account.js` (consent boxes for `lookups` and `attacks` with ToS; restore individual premium pay instructions), `public/views/home.js` (premium on sale: exact estimates and history; faction plan still "coming later"), `public/style.css`
- Test: `tests/ui/smoke.mjs`

**Interfaces:**
- Consumes: the routes from Tasks 3, 5 and 7; `renderTos(container, purpose)`; `h()` and `api()` from `dom.js`.
- Produces, on the stats page:
  - a consent box (purpose `stats`) with a "Take snapshot" button;
  - score;
  - a table of the last 30 days;
  - gains per day and week;
  - a 30-day projection, labelled "trend, not a promise";
  - a "What fair fight others get on you" table for attackers at 0.5×, 1× and 2× your total;
  - an inline SVG line chart of the total (built with `createElementNS`, styled by class);
  - a CSV link;
  - a training toggle with the spec 12 wording.

  On the lookup page:
  - an ID input (comma or space separated);
  - one card per player: band or exact total, source label (`Attack log`, `Model`, `Hall of Fame`), age, `?` when old, and FF against you;
  - a colour class by the target's total as a percentage of yours. Defaults are easy < 50%, fair 50–100%, hard 100–200%, avoid > 200%, adjustable in a settings box saved in `localStorage` (wrapped in try/catch);
  - a premium "History" button;
  - pending IDs shown as "Looking up — check back shortly";
  - the model accuracy line from `/api/model/accuracy`.

- [ ] **Step 1: Write failing smoke checks** (stubbed `/api`), each at 390px with no horizontal scroll:
  - `stats page shows score and table`.
  - `chart is an svg with a path`.
  - `lookup free card shows a band and no exact number`.
  - `lookup premium card shows the exact total`.
  - `old estimate shows ?`.
  - `HTML in a stubbed player name renders as text`.
  - `colour thresholds can be changed and persist across reload`.
  - `account page shows lookups and attacks consent boxes with the ToS table`.
  - `home page lists individual premium as on sale and faction as coming later`.
- [ ] **Step 2: Run** `npm run ui`. Expected: the new checks FAIL.
- [ ] **Step 3: Implement** the views, using `textContent` only and no `style=` attributes.
- [ ] **Step 4: Run** `npm run ui` and `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: own stats and estimate lookup pages`

### Task 9: Docs and launch checks

**Files:**
- Modify: `README.md` (stats, estimates, the `npm run train` flow), `LAUNCH.md`

- [ ] **Step 1: Add LAUNCH.md items**, each with a Verify step:
  - live v1 `battlestats,workstats,personalstats` field names, including all `PERSONAL_FIELDS`;
  - live v1 `attacks` shape (`code`, `result` values, `modifiers.fair_fight`, `timestamp_ended`);
  - v2 `torn/hof` category and parameter names for battle stats;
  - Torn code 16 for a Minimal key on battlestats;
  - first model: invite Grassy Knoll members (spec 9.6), wait for 50 `train_ok` users, run `npm run train`, upload, and check the accuracy page;
  - review the ToS wording for `stats`, `lookups` and `attacks`.
- [ ] **Step 2: README:** what each new page does, the admin's training steps, and that the fixtures are invented.
- [ ] **Step 3: Run** `npm test` and `npm run ui`. Expected: all PASS.
- [ ] **Step 4: Commit** `docs: stats and estimates launch checks`
