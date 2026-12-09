# Orca Plan 7: Travel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Travel tools as a premium benefit (spec 10b). Everyone gets current abroad stock and flight times. Premium players and faction-plan members also get stock projected to their landing time, restock windows, a "Best run now" trip planner, landing alerts, trip history and buy-box filling.

**Architecture:**
- **Pure maths.** `src/travelmath.js` holds projection, windows, verdicts and trip profit. It reuses `FLIGHT_MINUTES` from Plan 5's `src/flights.js`.
- **Readings.** `src/travel.js` stores shop readings and per-item learned stats, and serves the site and script routes.
- **Sources.** The main source is readings from the Plan 4 userscript (opt-in). YATA and Prometheus feeds are an optional fallback, read only when the admin turns them on after their owners agree. Item prices come from Torn every 3 hours.
- **Front ends.** There is a new site page `#/travel` and a travel-page panel in the userscript.

**Tech Stack:** as Plans 1 to 5: Cloudflare Worker + D1, plain ES modules, vanilla JS, `node --test` with the node:sqlite shim, Playwright smoke test.

**Spec:** `docs/superpowers/specs/2026-12-08-public-torn-site-design.md`, sections 10b, 3, 3a, 12 and 13. It builds on branch `claude/orca-plan-5` as `claude/orca-plan-7`.

## Global Constraints

Earlier plans' constraints still hold:
- Keys only in the `Authorization: ApiKey` header.
- Dead-key codes 1, 2, 10, 13 and 18.
- Fewer than 20 calls per stored key per minute.
- `textContent` only; no `innerHTML`; no `style=` attributes.
- A ToS table at every key field.
- A 390px layout.
- The userscript reads only the visible, focused tab and sends no requests to www.torn.com.

New for travel:
- **Countries** use the codes `mex, cay, can, haw, uni, arg, swi, jap, chi, uae, sou`, mapped to `flights.js` names: Mexico, Cayman Islands, Canada, Hawaii, United Kingdom, Argentina, Switzerland, Japan, China, UAE, South Africa.
- **Free for every signed-in player:** current stock, price and age per item, and flight times. **Premium** (`isPremium`, which covers individual and faction plans): projections, verdicts, restock windows, the planner, alerts and trip history.
- **Labels:**
  - `live`: the reading is 20 minutes old or less.
  - `projected`: sold down at the learned rate.
  - `restock`: sold out, with a refill window.
  - `old`: the reading is older than 3 hours.
  - `unknown`: no reading in 12 hours, or fewer than 3 readings for this item.
- **Landing time** = now + flight minutes × (0.75 if the book is on) + 2 minutes.
- **Stock at landing** = `last_qty − rate × minutesUntilLanding`. If that runs out before landing, the refill gap is added. The window is the 25th to 75th percentile of the gaps seen, or ±10% of the median gap when fewer than 5 gaps have been seen.
- **Verdicts** use `rate × 1.15`:
  - **Safe** when the stock should last 8 or more minutes past landing.
  - **Risky** when it lasts at least until landing.
  - **Gone** otherwise.
- **Trip profit** = units × (sell price − buy price) − fare (Standard only) − selling costs:
  - item market: 5% tax on the sell price;
  - selling back abroad: the Black Market pays its current price, other shops 75%, capped at 100 units per item per trip;
  - capacity defaults to 29, with +5 for flowers or plushies when the 7-star company perk is ticked;
  - a cash cap limits the units.
- **Per hour** = trip profit ÷ (2 × one-way minutes ÷ 60).
- **Minimum confidence** defaults to 75%. A trip whose verdict is below it is hidden.
- **Sharing readings** is off by default (`users.share_stock`). A reading has at most 60 items, each with an integer `qty ≥ 0` and an integer `price > 0`.
  - A **useful** reading is the first one for that country in a 5-minute bucket. Each 10 useful readings earn 1 premium day, up to 15 days per calendar month.
  - The sender ID is set to null after **14 days**, and readings are deleted after **1 year**.
- **Feeds:** `env.TRAVEL_FEEDS` is a comma list of `yata` and `prometheus`, empty by default. A feed is read every 5 minutes only when its name is listed. Feed rows have no sender.
- **Orca never presses Buy or Fly.** One tap fills only the buy box quantity, read back from Torn's own field (spec 3a). It is behind the area switch `travel`, off by default.
- **Landing alerts** use the browser Notification API, only while an Orca site page or Torn's travel page is visible. The default is 5 minutes before landing. There are no background or closed-tab alerts.

## Review Focus

1. **Bad readings:** a forged or garbled reading (negative qty, price 0, an unknown country, more than 60 items, or a non-integer) → 400, nothing stored, and the learned stats unchanged. Test in Task 2.
2. **Restocks:** a restock between readings (qty goes up) → recorded as a refill gap, never as a negative sell rate. Test in Task 2.
3. **Free users and premium data:** a free user calling the premium routes (site or script) gets stock only, with no projections, verdicts or windows. Test in Task 3.
4. **Too few readings:** an item with under 3 readings or no rate → `unknown`, never `NaN`, and never a confident Safe. Test in Task 1.
5. **Gaming the reward:** someone farming the sharing reward with repeated identical readings gets 1 useful reading per country per 5 minutes and at most 15 days a month. Test in Task 2.

---

## File Structure

```
migrations/0009_travel.sql   shop_readings, item_stats, item_prices, trips, users.share_stock, users.share_month, users.share_useful
src/travelmath.js            pure: COUNTRIES, FARES, landingAt, projectStock, restockWindow, verdict, tripOptions
src/travel.js                readings intake, learned stats, feeds, prices, site + script routes, trips
src/cron.js                  readFeeds every 5 min, refreshPrices every 3 h, travel retention in expire
src/scriptlib.js             pageKind 'travel', parseShop (pure DOM-free parser input), buy-fill decision
src/scriptrun.js             travel panel, shop reading, buy fill, landing alert
src/worker.js                routes
public/views/travel.js       stock board, planner, history, alerts, sharing switch
public/tos.js                no new key purpose (sharing uses the device token; prices use the admin key)
tests/travelmath.test.js travel.test.js; scriptlib/scriptrun/ui smoke additions
```

---

### Task 1: Travel maths

**Files:**
- Create: `src/travelmath.js`
- Test: `tests/travelmath.test.js`

**Interfaces:**
- Consumes: `FLIGHT_MINUTES` and `TRAVEL_TYPES` from `src/flights.js`.
- Produces:
  - `COUNTRIES`: `{mex: 'Mexico', …}` (all 11).
  - `FARES` (Standard, $): `{mex: 6500, cay: 10000, can: 9000, haw: 11000, uni: 18000, arg: 21000, swi: 27000, jap: 32000, chi: 35000, uae: 32000, sou: 40000}`. LAUNCH verifies these against Torn.
  - `landingAt(code, type, book, now) → ms|null`.
  - `projectStock(stat, landAt, now) → {qty|null, label, window: {from, to}|null}`, where `stat = {last_qty, last_at, rate, gaps: [ms…], readings, sold_out_at}`.
  - `restockWindow(stat) → {from, to}|null`.
  - `verdict(stat, landAt, now) → 'safe'|'risky'|'gone'|'unknown'`.
  - `confidence(verdict, label) → 0..100`:
    - safe + live = 95, safe + projected = 80;
    - risky + live = 60, risky + projected = 50;
    - restock = 40, gone = 0;
    - unknown or old = 0.
  - `tripOptions({items, prices, from, settings, now}) → [{code, itemId, name, units, buy, sell, sellTo, profit, perHour, verdict, confidence}]`. Sorted by perHour, descending. `settings = {type, book, capacity, perk, cash, sellTo: 'market'|'abroad'|'best', minConfidence}`.

- [ ] **Step 1: Write failing tests:**
  - `landingAt mex standard = now + 24 min + 2 min`.
  - `landingAt with book cuts flight by 25%`.
  - `projectStock live reading 10 min old, rate 2/min, landing in 20 min → qty = last − 60, label projected`.
  - `projectStock reading 15 min old and landing now → label live`.
  - `qty runs out before landing → label restock with window from gap percentiles`.
  - `fewer than 5 gaps → window = median ±10%`.
  - `under 3 readings → unknown` (Review Focus 4).
  - `rate null → unknown, no NaN` (Review Focus 4).
  - `verdict safe when stock lasts ≥ 8 min past landing using rate × 1.15`.
  - `verdict risky / gone boundaries`.
  - `tripOptions applies 5% market tax, fare, capacity 29 (+5 perk for flowers/plushies only), cash cap`.
  - `abroad sell-back: black market full price, others 75%, max 100 units`.
  - `minConfidence 75 hides risky trips`.
  - `perHour = profit / (2 × one-way min / 60)`.
- [ ] **Step 2: Run** `node --test tests/travelmath.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** to match the Global Constraints formulas. Percentiles use nearest-rank on the sorted gaps.
- [ ] **Step 4: Run** `node --test tests/travelmath.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: travel projection, verdict and trip maths`

### Task 2: Readings intake and learned stats

**Files:**
- Create: `migrations/0009_travel.sql`, `src/travel.js`
- Modify: `src/worker.js`, `src/auth.js` (delete-my-data: trips; null `sender_id` on the user's readings)
- Test: `tests/travel.test.js`

**Interfaces:**
- Consumes:
  - `scriptUser` (Plan 4)
  - `extendPlan` and `audit` (Plan 1)
  - `COUNTRIES` (Task 1)
- Produces:
  - Schema:
    ```sql
    CREATE TABLE IF NOT EXISTS shop_readings(country TEXT, item_id INTEGER, name TEXT, qty INTEGER, price INTEGER, at INTEGER, sender_id INTEGER, source TEXT);
    CREATE INDEX IF NOT EXISTS shop_readings_item ON shop_readings(country, item_id, at);
    CREATE TABLE IF NOT EXISTS item_stats(country TEXT, item_id INTEGER, name TEXT, last_qty INTEGER, last_price INTEGER, last_at INTEGER, rate REAL, gaps TEXT, readings INTEGER, sold_out_at INTEGER, PRIMARY KEY(country, item_id));
    CREATE TABLE IF NOT EXISTS item_prices(item_id INTEGER PRIMARY KEY, market INTEGER, updated INTEGER);
    CREATE TABLE IF NOT EXISTS trips(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, country TEXT, landed_at INTEGER, items TEXT, cost INTEGER, sold INTEGER);
    ALTER TABLE users ADD COLUMN share_stock INTEGER DEFAULT 0;
    ALTER TABLE users ADD COLUMN share_month TEXT;
    ALTER TABLE users ADD COLUMN share_useful INTEGER DEFAULT 0;
    ```
  - `validateReading(body) → {country, items: [{id, name, qty, price}]}`. Throws `HttpError(400)` otherwise.
  - `recordReading(env, reading, {senderId, source, now}) → {useful}`. It inserts the rows and updates `item_stats`:
    - **rate:** an exponential moving average (α = 0.3) of qty drops per minute between consecutive readings less than 3 hours apart, counting drops only;
    - **qty reaching 0:** sets `sold_out_at`;
    - **qty going from 0 to more than 0:** appends the gap `at − sold_out_at` to `gaps` (keeping the last 20) and clears `sold_out_at`.
  - Reward: when `useful` is true and the sender is set, increment `share_useful` for the current month (resetting it when `share_month` changes). Every 10th useful reading calls `extendPlan(env, 'user', id, DAY, now)` while that month's granted days are under 15, and audits `reward:stock-sharing`.
  - `POST /api/script/travel/reading` (device token) → 403 unless `users.share_stock = 1`.
  - `POST /api/travel/sharing {on}` (session) sets `share_stock`.

- [ ] **Step 1: Write failing tests:**
  - `bad readings are rejected and nothing changes` (Review Focus 1, five cases).
  - `a drop between readings sets rate`.
  - `qty going up records a gap, not a negative rate` (Review Focus 2).
  - `sold out then restock records the gap`.
  - `same country within 5 minutes is not useful` (Review Focus 5).
  - `10 useful readings give 1 premium day; month cap 15 days` (Review Focus 5).
  - `sharing off → 403`.
  - `delete-my-data deletes trips and nulls sender_id`.
- [ ] **Step 2: Run** `node --test tests/travel.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces. Learned-stat updates for one reading run as one `env.DB.batch`.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: abroad shop readings, learned sell rate and restock gaps, sharing reward`

### Task 3: Stock and planner routes

**Files:**
- Modify: `src/travel.js`, `src/worker.js`
- Test: `tests/travel.test.js`

**Interfaces:**
- Consumes: Task 1 maths, `isPremium` (Plan 2), and the viewer's own flight from the query (`type`, `book`, `from`), sent by the page or the script.
- Produces:
  - `GET /api/travel/stock`: free, signed in. Returns `{countries: {code: {name, flights: {type: min}, items: [{id, name, qty, price, at}]}}}`.
  - `GET /api/travel/plan?type&book&capacity&perk&cash&sellTo&minConfidence&from&landAt`: premium (otherwise the free stock shape plus `premium: false`). Returns per-item `{projection, verdict, confidence, window}` and `best: tripOptions(...).slice(0, 5)`.
  - Script mirrors `GET /api/script/travel/stock` and `/plan` on the device token, with the same premium gate.
  - `GET /api/travel/trips` and `POST /api/travel/trips {country, landedAt, items:[{id, qty, buy}], sold}`: premium. Each trip is stored with its profit, and the response includes totals per trip, day and hour.
  - Accuracy (spec 10b, "published"):
    - each Safe verdict served with a `landAt` is logged once per (country, item, landAt rounded to 5 minutes) in table `safe_checks(country, item_id, land_at, result)`, added to `0009`;
    - `recordReading` marks a pending check `hit` when the first reading in the 30 minutes after `land_at` shows qty > 0, and `miss` when it shows 0;
    - `GET /api/travel/accuracy` (public) returns `{checked, hitRate}` for the last 30 days.

- [ ] **Step 1: Write failing tests:**
  - `free user /plan returns stock only` (Review Focus 3, on both the site and the script).
  - `premium /plan returns verdicts and best five`.
  - `query values out of range → 400`: capacity 0 or over 1000, unknown type, minConfidence over 100.
  - `trips are premium and only the owner's`.
  - `stock route needs sign-in or a device token`.
  - `a safe verdict is logged once and marked hit by the next reading with stock`.
  - `accuracy is public`.
- [ ] **Step 2: Run** `node --test tests/travel.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: travel stock, planner and trip routes`

### Task 4: Feeds and prices

**Files:**
- Modify: `src/travel.js`, `src/cron.js`, `wrangler.toml` (`TRAVEL_FEEDS = ""` var)
- Test: `tests/travel.test.js`, `tests/cron.test.js`

**Interfaces:**
- Consumes: `anyKey` (Plan 2 cron), `tornV2`, `recordReading` (Task 2).
- Produces:
  - `readFeeds(env, now)`, run from the minute cron when `new Date(now).getUTCMinutes() % 5 === 0`:
    - only for the feeds named in `TRAVEL_FEEDS`;
    - YATA from `https://yata.yt/api/v1/travel/export/` and Prometheus from `https://api.prombot.co.uk/api/travel`;
    - no key is sent;
    - the shape is `stocks[code].update` and `stocks[code].stocks[] {id, name, quantity, cost}`;
    - each country goes through `recordReading` with `source` = the feed name and no sender, skipped when its `update` is not newer than the country's last reading.
  - `refreshPrices(env, now)`, every 3 hours from the hourly cron when the stored prices are older than 3 hours: `tornV2(key, 'torn/items')`, writing `market_price` into `item_prices`.
  - `expire` nulls `sender_id` older than 14 days and deletes readings older than 1 year.

- [ ] **Step 1: Write failing tests:**
  - `no feeds read when TRAVEL_FEEDS is empty`.
  - `yata feed rows recorded once per update`.
  - `feed request carries no Authorization header`.
  - `prices refresh at most every 3 hours`.
  - `expire nulls senders after 14 days and deletes after 1 year`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** `src/torn.js` stays Torn-only. Feeds use a small `fetchJson(url)` in `travel.js`, with a 10-second timeout, `redirect: 'manual'` and a JSON check.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: optional stock feeds and item price refresh`

### Task 5: Userscript travel panel

**Files:**
- Modify: `src/scriptlib.js`, `src/scriptrun.js`, `scripts/build-userscript.mjs` (regenerates `public/orca.user.js`)
- Test: `tests/scriptlib.test.js`, `tests/scriptrun.test.js`

**Interfaces:**
- Consumes: the Plan 4 runner (`paint`, `tapDecision`, `setNativeValue`, settings, controls), and the Task 3 script routes.
- Produces:
  - `pageKind` returns `'travel'` for `page.php?sid=travel`.
  - `parseShop(rows) → {items: [{id, name, qty, price}]}`, from plain row objects the runner reads from Torn's shop table.
  - `buyFillDecision({planned, available, cash, price}) → units`: the minimum of planned, available and floor(cash ÷ price).
  - Panel:
    - free users see stock for their location or destination;
    - premium users see projections, verdicts and Best run now;
    - a "Share this shop's stock" switch mirrors `share_stock`;
    - when on and abroad, one reading is sent per page view, and none while the tab is hidden;
    - "Fill N" sets the buy box via `setNativeValue`, reads it back, and stops on a mismatch, under area `travel` with the 3a tap rules;
    - it never clicks Buy or Fly;
    - landing alert: if the page shows a flight with a landing time, a Notification fires 5 minutes before landing, only while the tab is visible.

- [ ] **Step 1: Write failing tests:**
  - `pageKind travel`.
  - `parseShop skips rows without numbers`.
  - `buyFillDecision caps by cash and stock`.
  - In scriptrun:
    - `hidden tab sends no reading`;
    - `Fill sets the value and does not click any button`;
    - `fill stops on read-back mismatch`;
    - `travel area off by default`;
    - `no request goes to torn.com`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement**, then rebuild the userscript (`node scripts/build-userscript.mjs`). The generated-file test must pass.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: userscript travel panel, stock sharing and buy-box fill`

### Task 6: Site travel page

**Files:**
- Create: `public/views/travel.js`
- Modify: `public/app.js` (route `#/travel`, nav "Travel"), `public/views/home.js` and `public/views/account.js` (premium now lists travel), `public/style.css`
- Test: `tests/ui/smoke.mjs`

**Interfaces:**
- Consumes: the Task 3 routes and `POST /api/travel/sharing`.
- Produces:
  - stock board by country, showing each item's age and `?` when old;
  - planner form with the 10b inputs (saved in localStorage inside try/catch);
  - Best run now cards with labels and verdict words, not colours alone;
  - restock windows;
  - trip history form and totals;
  - sharing switch with the explanation from spec 12;
  - landing alert while visible;
  - credit line for the feeds, shown only when `TRAVEL_FEEDS` is on, served by `/api/travel/stock` as `credits`.

- [ ] **Step 1: Write failing smoke checks** (stubbed `/api`):
  - `free travel page shows stock and a premium prompt, no verdicts`.
  - `premium page shows Best run now with Safe/Risky words`.
  - `planner settings persist across reload`.
  - `item name with HTML renders as text`.
  - `390px no horizontal scroll`.
  - `home lists travel under premium`.
- [ ] **Step 2: Run** `npm run ui`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run ui` and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: travel page on the site`

### Task 7: Docs and launch checks

**Files:** `README.md`, `LAUNCH.md`

- [ ] **Step 1: LAUNCH.md items, each with a Verify step:**
  - Torn's flight times and fares per country (`FLIGHT_MINUTES`, `FARES`).
  - The abroad shop page DOM that `parseShop` reads, captured from a real shop.
  - The Torn scripting rules on reading and sharing shop pages, with the date checked.
  - Written agreement from the YATA and Prometheus owners before setting `TRAVEL_FEEDS`.
  - The `torn/items` `market_price` field.
  - The 75% sell-back rule, shown as community-observed.
  - The first month: published Safe accuracy.
- [ ] **Step 2: README:** the travel page, sharing, and the feeds switch.
- [ ] **Step 3: Run** `npm test` and `npm run ui`. Expected: PASS.
- [ ] **Step 4: Commit** `docs: travel launch checks`
