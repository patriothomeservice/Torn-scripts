# Orca Plan 1: Foundation and Recruitment — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Orca site's base (sign-in, key storage, payments) and the full company recruitment board: seeker listings, job posts, director search with effectiveness, and contact through Torn.

**Architecture:** One Cloudflare Worker (`src/worker.js`) serves a JSON API under `/api/*` and static files from `public/`; data lives in one D1 database. Torn is reached only through `src/torn.js`, with the key in the `Authorization` header. Cron triggers refresh listings, expire posts, and read incoming Xanax payments from the owner's Torn events. Patterns (sessions, AES-GCM key storage, Torn helper, D1 test shim) are copied from `patriothomeservice/grassy-knoll-hq` and made faction-neutral.

**Tech Stack:** Cloudflare Workers + D1, Wrangler 4, plain ES modules (no runtime dependencies), vanilla JS front-end, `node --test` with `node:sqlite` as the D1 test shim, Playwright (pre-installed) for one UI smoke test. Node 22.13+.

**Spec:** `docs/superpowers/specs/2026-12-08-public-torn-site-design.md` (copy it into the orca repo in Task 1). This plan covers spec sections 3, 5, 6, 7, 11, 12 and the recruitment half of 13. Later plans: **Plan 2** estimates and own stats (spec 8, 9), **Plan 3** faction plan (spec 10), **Plan 4** userscript (spec 9.3 and recruitment badges).

## Global Constraints

- Repository: `patriothomeservice/orca` (private). Worker name `orca`. D1 database name `orca`, binding `DB`.
- `ADMIN_ID = "2133812"` (OGChigs) as a Wrangler var; admin is matched by numeric ID only.
- Torn keys travel only in the header `Authorization: ApiKey <key>`; never in a URL, a log line, an error message or a response body.
- Stop using a stored key at once on Torn error codes **1, 2, 10, 13, 18**: delete it and close what depends on it.
- Server calls per stored key stay **under 20 per minute**.
- Orca never performs a Torn action. Contact = copy text + open `https://www.torn.com/messages.php#/p=compose&XID=<id>`; Apply = open `https://www.torn.com/joblist.php#/p=corpinfo&ID=<companyId>`.
- A key is stored only with an active consent for a named purpose: `listing`, `director`, `payments`. Stored keys are AES-GCM encrypted with additional data = the player ID, secret from Wrangler secret `KEY_SECRET`.
- Sessions: random token, stored as SHA-256 hash, cookie `orca_session`, `Secure; HttpOnly; SameSite=Strict; Path=/`, 30-day life. Every non-GET `/api` request must carry an `Origin` equal to the request's own origin.
- Security headers on every response: copy HQ's `security` object (`src/worker.js` line 14 in grassy-knoll-hq), including its CSP.
- User text (notes): plain text, trimmed, max **500** characters, rejected if it contains `http://`, `https://` or `www.`; rendered with `textContent` only.
- Listings and job posts expire **30 days** after their last refresh.
- Contact limit: **50** contacts per director per TCT day.
- Payments: Xanax to OGChigs [2133812]. Message codes `ORCA C-<companyId>` (company plan) and `ORCA F-<factionId>` (faction plan); no code = individual premium for the sender.
- Prices (stored in `src/billing.js` `PRICES`, admin-overridable later): individual **1 Xanax per 15 days**; company **2 Xanax per 15 days**; faction per 15 days by member count: **1–25: 8, 26–50: 16, 51–75: 24, 76+: 32**. One **14-day** free trial per company and per faction.
- Directors without a company plan: may post **one** job and see the **count** of matching seekers only.
- Every key field shows the Torn API ToS table built from spec section 12.
- Layout works at **390px** width with no horizontal scroll.

## Review Focus

1. A key whose access level is too low for the feature (Minimal key used to turn on battle stats on a listing, or for director applicant reads) → a clear "needs a Limited key" message, the rest keeps working. Test in Task 5 and Task 8.
2. Working stat or position requirement of 0, missing, or non-numeric → effectiveness `null`, shown as "—", never `NaN`/`Infinity`. Test in Task 4.
3. The payment poll running twice over the same Torn events (cron overlap, retry) → each event credited exactly once. Test in Task 7.
4. A director who loses the company (sold, replaced) → their posts close and company-plan search stops at the next check, even mid-plan. Test in Task 6 and Task 9.
5. A player revokes or pauses their key in Torn, or presses Delete my data, while a listing is open → key removed, listing closed, nothing else of theirs remains. Test in Task 3 and Task 9.

Notes containing HTML must render as text: covered by the UI smoke test in Task 10.

---

## File Structure

```
orca/
  package.json  wrangler.toml  .gitignore  README.md  LAUNCH.md
  .github/workflows/test.yml
  docs/superpowers/specs/2026-12-08-public-torn-site-design.md   (copied)
  migrations/0001_core.sql          users, sessions, keys, consents, audit, login_limits, cache
  migrations/0002_recruitment.sql   listings, job_posts, contacts
  migrations/0003_billing.sql       plans, payments, trials
  src/worker.js     router: fetch() and scheduled()
  src/http.js       json/err/security headers, cookies, origin check, readJson
  src/torn.js       Torn API client (v1 + v2), key access, dead-key codes
  src/crypto.js     seal/openKey, token, hashToken
  src/auth.js       login, sessions, consents, stored keys, delete my data
  src/catalog.js    company catalogue cache, position requirements, effectiveness
  src/listings.js   seeker listings
  src/jobs.js       director check, job posts
  src/billing.js    prices, payment parsing and crediting, plan status, trials
  src/search.js     seeker search, jobs for a seeker, applicant scoring
  src/contact.js    contact records and compose links
  src/cron.js       scheduled jobs
  src/text.js       note validation
  public/index.html  public/app.js  public/style.css  public/tos.js
  tests/helpers/db.js     D1 shim over node:sqlite running all migrations
  tests/helpers/torn.js   fetch mock keyed by Torn path
  tests/*.test.js         one file per src module
  tests/ui/smoke.mjs      Playwright at 390px against `wrangler dev`
```

---

### Task 1: Repository scaffold, test harness, HTTP helpers

**Files:**
- Create: `package.json`, `wrangler.toml`, `.gitignore`, `README.md`, `.github/workflows/test.yml`, `docs/superpowers/specs/2026-12-08-public-torn-site-design.md`, `src/http.js`, `src/worker.js`, `migrations/0001_core.sql` (empty placeholder table `meta(k TEXT PRIMARY KEY, v TEXT)`), `tests/helpers/db.js`, `tests/helpers/torn.js`, `tests/http.test.js`

**Interfaces:**
- Produces:
  - `json(body: object, status=200, headers={}) -> Response`, `err(message: string, status=400, headers?) -> Response` (body `{error}`), `SECURITY_HEADERS`
  - `readJson(req: Request, maxBytes=16384) -> Promise<object>` (throws `HttpError(400)` on bad/oversized JSON)
  - `class HttpError extends Error { status: number }`
  - `sameOrigin(req: Request) -> boolean`
  - `getCookie(req, name) -> string|null`, `sessionCookie(token: string, maxAge: number) -> string`
  - `worker.default = { fetch(req, env, ctx), scheduled(event, env, ctx) }`; routing table `ROUTES: Array<[method, path, handler(req, env, ctx, user|null)]>`
  - `makeEnv(overrides?) -> {DB, ADMIN_ID:'2133812', KEY_SECRET:'test-secret-…'}` and `sql(env)` raw `DatabaseSync` in `tests/helpers/db.js`
  - `mockTorn(routes: {[pathPrefix: string]: object|((url)=>object)}) -> {restore(), calls: Array<{url, auth}>}` in `tests/helpers/torn.js` (replaces `globalThis.fetch`; records the Authorization header)

- [ ] **Step 1:** Create the GitHub `main` branch with this scaffold. `package.json`: `"type":"module"`, `engines.node ">=22.13.0"`, scripts `dev`, `deploy`, `db:local`, `db:remote`, `test` (`node --test tests/`), `ui` (`node tests/ui/smoke.mjs`); devDependency `wrangler ^4`. `wrangler.toml`: name `orca`, `main = "src/worker.js"`, `[assets] directory="./public" binding="ASSETS" run_worker_first=true`, D1 binding `DB`, `[vars] ADMIN_ID="2133812"`, crons `["* * * * *", "17 * * * *", "41 3 * * *"]`. CI runs `npm ci && npm test` on pull requests. Copy the spec file in.
- [ ] **Step 2: Write failing tests** in `tests/http.test.js`:
  - `unknown api path returns 404 json`: `GET /api/nope` → status 404, body `{error:'Not found'}`, header `X-Frame-Options: DENY`.
  - `non-GET without same origin is 403`: `POST /api/logout` with `Origin: https://evil.example` → 403.
  - `readJson rejects oversized body`: 20 000-byte body → `HttpError` status 400.
  - `non-api path is served from ASSETS`: env with `ASSETS.fetch` stub → stub called.
- [ ] **Step 3:** Run `npm test` → FAIL (modules missing).
- [ ] **Step 4:** Implement `src/http.js` and the `src/worker.js` router (try/catch maps `HttpError` to its status, anything else to 500 `{error:'Something went wrong'}` with no detail). Implement the D1 shim exactly as HQ's `tests/routes.test.js` lines 2–3 (prepare/bind/first/all/run/batch), loading every file in `migrations/` in order.
- [ ] **Step 5:** Run `npm test` → PASS.
- [ ] **Step 6: Commit** `chore: scaffold orca worker, D1 shim and http helpers`.

---

### Task 2: Torn API client

**Files:**
- Create: `src/torn.js`, `tests/torn.test.js`

**Interfaces:**
- Produces:
  - `tornV2(key: string, path: string, params?: object) -> Promise<object>` → `https://api.torn.com/v2/<path>`
  - `tornV1(key: string, path: string, params?: object) -> Promise<object>` → `https://api.torn.com/<path>` (e.g. `user/`, `{selections:'profile'}`)
  - Both: header auth, 12 s timeout, follow at most 3 redirects only within `https://api.torn.com`, strip any `key` param, throw `TornError {code: number|null, transport?: 'network'|'redirect'|'non-json'}` when `body.error` exists or HTTP not ok.
  - `DEAD_KEY_CODES = new Set([1,2,10,13,18])`, `isDeadKey(err) -> boolean`
  - `keyAccess(keyInfo: object) -> {level: 'public'|'minimal'|'limited'|'full'|'custom', limitedOrBetter: boolean}` (parse like HQ `keyAccess`, `src/worker.js` in grassy-knoll-hq, without rejecting)
  - `friendlyTornError(err) -> string` (HQ `loginVerificationError` hint table)

- [ ] **Step 1: Write failing tests:**
  - `sends key only in Authorization header`: `mockTorn` records one call; `calls[0].auth === 'ApiKey ABCDEFGHIJKLMNOP'` and `!calls[0].url.includes('ABCDEFGHIJKLMNOP')`.
  - `params named key are dropped`: `tornV1(k,'user/',{selections:'profile',key:'x'})` → URL has no `key=`.
  - `torn error body throws TornError with code`: mock `{error:{code:2,error:'Incorrect key'}}` → rejects with `code === 2`, `isDeadKey(err) === true`.
  - `code 5 is not dead`: `isDeadKey({code:5}) === false`.
  - `redirect off api.torn.com is rejected`: mock 302 to `https://evil.example/` → `transport === 'redirect'`.
  - `keyAccess reads limited`: `{info:{access:{level:3,type:'Limited Access'}}}` → `{level:'limited', limitedOrBetter:true}`; level 1 → `{level:'minimal', limitedOrBetter:false}`.
- [ ] **Step 2:** Run `node --test tests/torn.test.js` → FAIL.
- [ ] **Step 3:** Implement `src/torn.js` from HQ's `torn()` and `tornV1()` (grassy-knoll-hq `src/worker.js` line 26, `src/telemetry.js` line 65), unified on `TornError`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: Torn API client with header auth and dead-key handling`.

---

### Task 3: Sign-in, sessions, consents, stored keys, delete my data

**Files:**
- Create: `src/crypto.js`, `src/auth.js`, `tests/auth.test.js`
- Modify: `migrations/0001_core.sql`, `src/worker.js` (routes)

**Interfaces:**
- Consumes: `tornV1`, `tornV2`, `keyAccess`, `isDeadKey`, `friendlyTornError` (Task 2); `json`, `err`, `readJson`, `sessionCookie`, `getCookie` (Task 1).
- Produces:
  - Schema `0001_core.sql`: `users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, faction_id INTEGER, company_id INTEGER, company_type INTEGER, created INTEGER, last_seen INTEGER)`; `sessions(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL)`; `stored_keys(user_id INTEGER PRIMARY KEY, iv TEXT, ciphertext TEXT, access TEXT, saved INTEGER)`; `consents(user_id INTEGER, purpose TEXT CHECK(purpose IN ('listing','director','payments')), consented_at INTEGER, withdrawn_at INTEGER, PRIMARY KEY(user_id,purpose))`; `audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor INTEGER, action TEXT, time INTEGER)`; `login_limits(ip TEXT PRIMARY KEY, bucket INTEGER, count INTEGER)`; `cache(name TEXT PRIMARY KEY, data TEXT, updated INTEGER)`.
  - `seal(plain, secret, userId) -> {iv, ciphertext}`, `openKey({iv, ciphertext, user_id}, secret) -> string`, `newToken() -> string`, `hashToken(t) -> Promise<string>` in `src/crypto.js` (from HQ `src/analytics.js` lines 6–7).
  - `currentUser(req, env) -> Promise<{id, name, faction_id, company_id, company_type, isAdmin}|null>`
  - `storedKey(env, userId, purpose) -> Promise<string|null>` (null unless that purpose's consent is active)
  - `dropKey(env, userId, reason: string) -> Promise<void>` (deletes key, withdraws all consents, closes the user's open listing and posts once those tables exist — use `DELETE`/`UPDATE ... WHERE` statements that are no-ops if no rows)
  - `withStoredKey(env, userId, purpose, fn: (key)=>Promise<T>) -> Promise<T|null>`: runs `fn`, and on `isDeadKey(err)` calls `dropKey` and returns null
  - Routes: `POST /api/login {key, remember?: {purpose}}`, `GET /api/me`, `POST /api/logout`, `POST /api/consent {key, purpose}`, `POST /api/consent/withdraw {purpose}`, `POST /api/delete-my-data`

- [ ] **Step 1: Write failing tests** (`mockTorn` serving `key/info` and `user/?selections=profile`):
  - `login creates user and session`: `key/info` minimal + profile `{player_id:42,name:'Ann',faction:{faction_id:7},job:{company_id:900,company_type:5}}` → 200, `Set-Cookie` contains `orca_session=` and `HttpOnly`, `users` row `(42,'Ann',7,900,5)`, `stored_keys` empty.
  - `login with remember stores encrypted key`: `remember:{purpose:'listing'}` → `stored_keys` row exists, `ciphertext` does not contain the key text, `storedKey(env,42,'listing')` returns the key.
  - `login throttles`: 11th attempt from the same `CF-Connecting-IP` within a minute → 429.
  - `bad key gives friendly message`: Torn code 2 → 400 and body error contains `invalid`.
  - `withdraw consent hides key`: after `POST /api/consent/withdraw {purpose:'listing'}`, `storedKey(...)` → null.
  - `dead key is dropped`: `withStoredKey(env,42,'listing', ()=>{throw new TornError(18)})` → null, `stored_keys` has no row 42, `consents.withdrawn_at` set.
  - `delete my data removes everything`: after login + remember, `POST /api/delete-my-data` → no rows for 42 in `users`, `sessions`, `stored_keys`, `consents`; audit row `delete-my-data`.
  - `admin flag only for 2133812`: user 2133812 → `GET /api/me` has `isAdmin:true`; user 42 → false.
- [ ] **Step 2:** Run `node --test tests/auth.test.js` → FAIL.
- [ ] **Step 3:** Implement. Login: `tornV2(key,'key/info')` for access, `tornV1(key,'user/',{selections:'profile'})` for identity; per-IP limit **10 per minute** in `login_limits`; key discarded unless `remember` given. Every consent write and key deletion adds an `audit` row.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: sign-in, sessions, consented key storage, delete my data`.

---

### Task 4: Company catalogue and effectiveness

**Files:**
- Create: `src/catalog.js`, `tests/catalog.test.js`, `tests/fixtures/companies.json` (trimmed real `torn/?selections=companies` with 2 types)

**Interfaces:**
- Consumes: `tornV1` (Task 2); `cache` table (Task 3).
- Produces:
  - `parseCatalog(raw) -> {[typeId: number]: {name: string, positions: {[name: string]: {req: {manual_labor: number, intelligence: number, endurance: number}}}}}` — read `positions[name].man_required|int_required|end_required` (fallback `working_stats.required.<stat>`), as Company Desk `loadCatalog` does; skip positions with a missing requirement.
  - `getCatalog(env, key) -> Promise<catalog>`: cached in `cache` row `catalog` for 24 h; refreshed with the given key when stale.
  - `statPart(stat: number, required: number) -> number|null` = `Math.floor(Math.min(45, 45*stat/required) + Math.max(0, 5*Math.log2(stat/required)))`; `0` when `stat === 0`; `null` when `required` is not > 0 or `stat` is not a finite number ≥ 0.
  - `workingStatPart(stats: {manual_labor, intelligence, endurance}, req) -> number|null`: sum of `statPart` over the stats whose requirement is > 0; `null` if any of those parts is `null` or no requirement is > 0.
  - `fitAllPositions(stats, typeId, catalog) -> Array<{position: string, points: number|null}>`, sorted by points descending, nulls last.

- [ ] **Step 1: Write failing tests:**
  - `wiki worked example`: `statPart(4000, 1000) === 55`.
  - `exact requirement gives 45`: `statPart(1000, 1000) === 45`.
  - `below requirement scales`: `statPart(500, 1000) === 22`.
  - `zero stat is zero`: `statPart(0, 1000) === 0`.
  - `bad inputs are null`: `statPart(100, 0)`, `statPart(NaN, 10)`, `statPart(-1, 10)`, `statPart('x', 10)` all `null`.
  - `two-stat position sums parts`: req `{manual_labor:0,intelligence:1000,endurance:500}`, stats `{manual_labor:1,intelligence:4000,endurance:500}` → `55 + 45 = 100`.
  - `missing stat gives null not NaN`: stats `{intelligence:4000}` on the same req → `null`.
  - `parseCatalog reads fixture`: every position in the fixture has three numeric requirements; known position from the fixture has its fixture values.
  - `getCatalog uses cache within 24h`: second call makes 0 Torn calls.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `src/catalog.js`. Label for users (used in Task 8/10): "Working-stat part of effectiveness (stats only; settled-in, merits, addiction and education not included)".
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: company catalogue and working-stat effectiveness`.

---

### Task 5: Seeker listings

**Files:**
- Create: `migrations/0002_recruitment.sql` (listings part), `src/text.js`, `src/listings.js`, `tests/listings.test.js`
- Modify: `src/worker.js` (routes)

**Interfaces:**
- Consumes: `currentUser`, `withStoredKey`, `storedKey` (Task 3); `tornV1`, `keyAccess` (Task 2); `getCatalog` (Task 4).
- Produces:
  - Table `listings(user_id INTEGER PRIMARY KEY, manual_labor INTEGER, intelligence INTEGER, endurance INTEGER, stats_at INTEGER, company_types TEXT NOT NULL, positions TEXT NOT NULL DEFAULT '[]', min_pay INTEGER, trains_per_week INTEGER, job_points TEXT, last_action INTEGER, show_battle INTEGER NOT NULL DEFAULT 0, battle TEXT, note TEXT, visibility TEXT NOT NULL DEFAULT 'all' CHECK(visibility IN ('all','types')), company_at_open INTEGER, opened INTEGER, refreshed INTEGER, closed INTEGER, close_reason TEXT, hired_via_orca INTEGER)`
  - `cleanNote(s) -> string` / throws `HttpError(400,'Notes are plain text up to 500 characters, without links.')` in `src/text.js`
  - `validateListingInput(body, catalog) -> {company_types:number[], positions:string[], min_pay:number|null, trains_per_week:number|null, show_battle:boolean, note:string, visibility:'all'|'types'}`: at least one known type id, at most 10; positions must exist in one chosen type; `min_pay` integer 0–100 000 000 or null; `trains_per_week` integer 0–100 or null; at least one of `min_pay`/`trains_per_week` set.
  - `readSeekerStats(key, {battle: boolean}) -> {manual_labor, intelligence, endurance, job_points, last_action, company_id, battle|null}` via `tornV1(key,'user/',{selections:'profile,workstats,jobpoints'})` (`last_action.timestamp`, `job.company_id`) and, when `battle`, `selections:'battlestats'` (Limited; throws `HttpError(400,'Showing battle stats needs a Limited key.')` when access is below Limited).
  - `upsertListing(env, user, body, key) -> listing`, `refreshListing(env, userId, key) -> listing`, `closeListing(env, userId, reason: 'seeker'|'expired'|'hired'|'key-dropped'|'deleted', hiredViaOrca?: boolean)`, `getListing(env, userId)`
  - Routes: `GET /api/listing`, `POST /api/listing {…fields, key?}` (key optional when a `listing` consent key is stored), `POST /api/listing/refresh`, `POST /api/listing/close {hiredViaOrca?}`

- [ ] **Step 1: Write failing tests:**
  - `create listing stores verified stats`: workstats mock `{manual_labor:1200,intelligence:3000,endurance:800}` → row has those values and `stats_at` ≈ now.
  - `client-sent stats are ignored`: body includes `intelligence: 999999` → stored intelligence is 3000.
  - `one open listing per player`: second POST updates the same row (`count(*) = 1`).
  - `needs pay or trains`: both null → 400.
  - `unknown company type rejected`: type 9999 → 400.
  - `note with link rejected`: `'see www.x.com'` → 400; `'<b>hi</b>'` accepted and stored verbatim.
  - `battle stats need limited key`: `show_battle:true` with a Minimal key → 400 with text `Limited key`; listing not created.
  - `battle stats off by default`: no `show_battle` → `battle` column null and no `battlestats` call made.
  - `close records hired answer`: `POST /api/listing/close {hiredViaOrca:true}` → `closed` set, `close_reason 'seeker'`, `hired_via_orca 1`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: seeker listings with verified working stats`.

---

### Task 6: Director check and job posts

**Files:**
- Create: `src/jobs.js`, `tests/jobs.test.js`
- Modify: `migrations/0002_recruitment.sql` (job_posts), `src/worker.js`

**Interfaces:**
- Consumes: Task 2, 3, 4, `cleanNote` (Task 5).
- Produces:
  - Table `job_posts(id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, director_id INTEGER NOT NULL, type_id INTEGER NOT NULL, stars INTEGER, open_slots INTEGER, positions TEXT NOT NULL, min_points INTEGER, activity TEXT, note TEXT, opened INTEGER, refreshed INTEGER, closed INTEGER, close_reason TEXT)`; index on `(company_id, closed)`.
  - `verifyDirector(key) -> {userId, companyId, typeId, stars, hired, capacity}`: `tornV1(key,'user/',{selections:'profile'})` → `job.company_id`; then `tornV1(key,'company/'+id,{selections:'profile'})` → `company.director`, `company_type`, `rating`, `employees_hired`, `employees_capacity`. Throws `HttpError(403,'Torn does not list you as this company's director.')` unless `company.director === player_id`.
  - `validatePostInput(body, catalog, typeId) -> {positions: Array<{name, pay: number|null, trains: number|null}>, min_points: number|null, activity: string, note: string}` (positions must belong to `typeId`; 1–20 entries; `activity` ≤ 100 chars plain text).
  - `createPost(env, user, body, key) -> post`, `refreshPost(env, user, id, key)`, `closePost(env, id, reason: 'director'|'expired'|'full'|'not-director')`, `openPostsForCompany(env, companyId)`.
  - Free-tier rule: without an active company plan (Task 7 `planActive`), `createPost` refuses a second open post for that company with `HttpError(402,'One open job post is free. A company plan allows more.')`.
  - Routes: `GET /api/posts/mine`, `POST /api/posts`, `POST /api/posts/:id/refresh`, `POST /api/posts/:id/close`.

- [ ] **Step 1: Write failing tests:**
  - `non-director cannot post`: profile director 77, player 42 → 403.
  - `director post stores Torn facts`: stars 7, hired 8, capacity 10 → `stars 7`, `open_slots 2`, `type_id` from Torn not body.
  - `full company cannot post`: hired = capacity → 400 `No open slots`.
  - `position from another type rejected` → 400.
  - `second free post refused` → 402; with a company plan row active → allowed.
  - `refresh closes post when director changed`: on refresh the profile now lists director 77 → post `closed`, `close_reason 'not-director'`, response 403.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Until Task 7 lands, `planActive` is imported from `src/billing.js`; create that file in this task with only `planActive(env, kind, subjectId) -> Promise<boolean>` reading `plans` (add `plans(kind TEXT, subject_id INTEGER, expires INTEGER, PRIMARY KEY(kind, subject_id))` to `0003_billing.sql` now).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: director verification and job posts`.

---

### Task 7: Billing: payments, plans, trials

**Files:**
- Modify: `src/billing.js`, `migrations/0003_billing.sql`, `src/worker.js`
- Create: `tests/billing.test.js`, `tests/fixtures/events.json`

**Interfaces:**
- Consumes: `withStoredKey` (Task 3), `tornV1`/`tornV2` (Task 2).
- Produces:
  - Tables `payments(event_id TEXT PRIMARY KEY, sender_id INTEGER, quantity INTEGER, message TEXT, kind TEXT, subject_id INTEGER, seconds INTEGER, time INTEGER)`, `trials(kind TEXT, subject_id INTEGER, started INTEGER, PRIMARY KEY(kind, subject_id))`.
  - `PRICES = {user:{xanax:1,days:15}, company:{xanax:2,days:15}, faction:[[25,8],[50,16],[75,24],[Infinity,32]]}`
  - `parseXanaxEvent(text: string) -> {quantity, senderId, message}|null`. Regex: `/You were sent (\d+)x Xanax from .*?XID=(\d+)/i` and message after `with the message: ` (strip tags, trim). Returns null for anything else.
  - `paymentTarget(message: string, senderId) -> {kind:'user'|'company'|'faction', subjectId}` using `/\bORCA\s+([CF])-(\d+)\b/i`; no match → `{kind:'user', subjectId: senderId}`.
  - `creditSeconds(kind, quantity, factionMembers?) -> number`: `quantity / price * days * 86400`, faction price from the band containing `factionMembers`.
  - `applyPayment(env, eventId, parsed, now) -> {applied: boolean}`: `INSERT OR IGNORE` into `payments` first; only if a row was inserted, extend `plans.expires = max(expires, now) + seconds`. For `faction`, member count from `tornV2(ownerKey,'faction/'+id+'/basic')` `members` count.
  - `pollPayments(env, now) -> {seen, applied}`: owner key via `withStoredKey(env, ADMIN_ID, 'payments', …)`; reads `user/events` (v2; fallback v1 `user/?selections=events`), parses each event, applies.
  - `planActive(env, kind, subjectId, now?) -> boolean` (true if `expires > now` or an unexpired trial: `started + 14 days > now`).
  - `startTrial(env, kind, subjectId, actor) -> {expires}` once per subject (`HttpError(409,'Trial already used.')`).
  - `GET /api/payments/mine` → the caller's `payments` rows (as sender) with what each bought.
  - Routes: `GET /api/plan?kind=&id=` (status + payment instructions text with `OGChigs [2133812]` and the exact code), `POST /api/trial {kind:'company'|'faction'}` (handler in `src/worker.js`: company → `verifyDirector` from Task 6, then `startTrial`; faction → 400 until Plan 3). `billing.js` must not import `jobs.js` (avoids an import cycle), admin `POST /api/admin/credit {kind, subjectId, days, note}` (audit row; negative days allowed), admin `POST /api/consent` with purpose `payments` (only ADMIN_ID may use this purpose).

- [ ] **Step 1: Write failing tests** (fixture events written from the regex; Task 11 replaces them with a live capture):
  - `parses plain send`: `'You were sent 3x Xanax from <a href = "http://www.torn.com/profiles.php?XID=42">Ann</a> with the message: ORCA C-900'` → `{quantity:3, senderId:42, message:'ORCA C-900'}`.
  - `non-xanax event ignored`: `'You were sent 3x Beer from …'` → null.
  - `no code means personal premium`: `paymentTarget('thanks', 42)` → `{kind:'user', subjectId:42}`.
  - `company credit maths`: `creditSeconds('company', 2)` → `15*86400`; `creditSeconds('user', 1)` → `15*86400`.
  - `faction band`: `creditSeconds('faction', 16, 40)` → `15*86400`; `creditSeconds('faction', 8, 90)` → `3.75*86400`.
  - `same event twice credits once`: `applyPayment` called twice with event id `e1` → second returns `{applied:false}`; `plans.expires` grew once.
  - `poll is idempotent`: run `pollPayments` twice over the same fixture → `applied` total equals number of Xanax events.
  - `extends from expiry not from now`: active plan expiring in 5 days + 15-day payment → expires in 20 days.
  - `trial once`: second `POST /api/trial` → 409; `planActive` true during trial, false after 14 days.
  - `payments consent is admin only`: user 42 posting purpose `payments` → 403.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: Xanax payments, plans and trials`.

---

### Task 8: Search, jobs for seekers, applicant scoring, contact

**Files:**
- Create: `src/search.js`, `src/contact.js`, `tests/search.test.js`, `tests/contact.test.js`
- Modify: `migrations/0002_recruitment.sql` (contacts), `src/worker.js`

**Interfaces:**
- Consumes: `fitAllPositions`, `workingStatPart`, `getCatalog` (Task 4); `listings` (Task 5); `job_posts`, `verifyDirector` (Task 6); `planActive` (Task 7); `withStoredKey` (Task 3).
- Produces:
  - Table `contacts(id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER, to_id INTEGER, post_id INTEGER, time INTEGER)`; index `(from_id, time)`.
  - `searchSeekers(env, director, filters) -> {count: number, rows?: Array<{userId, name, stats, stats_at, fits: Array<{position, points}>, min_pay, trains_per_week, last_action, note, battle|null}>, weakest?: {[position: string]: number}|null}`. `weakest` = lowest current employee working-stat part per position, read with the stored `director` key (employees call cached 1 h in `cache`), null without that key. Filters: `type` (default the director's company type), `position`, `maxPay`, `wantsTrains: boolean`, `activeDays` (listing `last_action` from Torn within N days), `freshDays` (stats age). Only open listings whose `visibility='all'` or whose `company_types` include `type`. `rows` only when `planActive(env,'company',companyId)`; otherwise only `count`. Sort by best fit for the filtered position (or the best position) descending.
  - `jobsForSeeker(env, userId) -> Array<{post, yourFits: Array<{position, points}>}>` (open posts of the seeker's wanted types; free for everyone).
  - `scoreApplicants(env, director) -> Array<{userId, name, best: {position, points}, vsWeakest: {position, points, weakestPoints}|null}>`: needs a stored `director` key (Limited) → `tornV2(key,'company/applications')`, keep `status === 'active'`, stats from `player.stats.{manual_labor,intelligence,endurance}`; weakest current employee per position from `tornV1(key,'company/'+id,{selections:'employees'})` working stats. Plan required (402 otherwise); Minimal key → 400 `Reading applications needs a Limited key.`
  - `startContact(env, fromUser, {toId, postId?}) -> {composeUrl, subject, body}`: refuses after **50** per TCT day (`HttpError(429,…)`); `toId` must have an open listing (director contacting) or an open post's director (seeker contacting); records a row; `composeUrl = 'https://www.torn.com/messages.php#/p=compose&XID=' + toId`. Directors need an active plan to contact; seekers may always contact.
  - Routes: `GET /api/seekers?…`, `GET /api/jobs`, `GET /api/applicants`, `POST /api/contact`.

- [ ] **Step 1: Write failing tests:**
  - `unpaid director sees count only`: 3 matching listings, no plan → `{count:3}` and no `rows` key.
  - `weakest is null without a director key`, and `weakest.X === 60` with employees at 60 and 80.
  - `paid director sees rows sorted by fit`: plan active → `rows.length === 3`, `rows[0].fits[0].points >= rows[1].fits[0].points`.
  - `visibility types hides seeker from other types`: listing `visibility:'types'`, `company_types:[5]`, director type 8 → not counted.
  - `closed and expired listings excluded`.
  - `maxPay filter`: seeker `min_pay 600000`, `maxPay 500000` → excluded; seeker with `trains_per_week` and no pay is kept when `wantsTrains`.
  - `jobsForSeeker shows own fit`: post for type 5 position "X" → `yourFits` contains `X` with the number `workingStatPart` gives.
  - `applicants need limited key`: Minimal director key → 400 text `Limited key`.
  - `applicants compare with weakest`: two employees in position X with working-stat parts 60 and 80, applicant 70 → `vsWeakest.weakestPoints === 60`.
  - `contact limit`: 51st contact in a TCT day → 429; next day allowed.
  - `contact needs a reason`: director contacting a player with no open listing → 404.
  - `compose url has no message text`: `composeUrl` ends with `XID=<id>`, contains no subject/body.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Subject/body templates: director → `Job at <company name>: <position>` / short text with pay or trains offered and the computed points; seeker → `About your <position> opening`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: seeker search, job matches, applicant scoring and contact`.

---

### Task 9: Scheduled jobs

**Files:**
- Create: `src/cron.js`, `tests/cron.test.js`
- Modify: `src/worker.js` (`scheduled`)

**Interfaces:**
- Consumes: Tasks 3, 5, 6, 7.
- Produces:
  - `scheduled(event, env)` dispatch by `event.cron`: `"* * * * *"` → `pollPayments`; `"17 * * * *"` → `refreshListings(env, now, limit=20)` and `checkPosts(env, now, limit=20)`; `"41 3 * * *"` → `expire(env, now)` and `pruneSessions(env, now)`.
  - `refreshListings`: open listings with a stored `listing` key, oldest `refreshed` first, at most `limit` per run; re-reads workstats; if `user/?selections=profile` shows `job.company_id` different from `company_at_open` and not 0 → `closeListing(...,'hired')` and set a `users` flag the front-end uses to ask "Were you hired through Orca?"; dead key → `dropKey` (closes listing as `key-dropped`).
  - `checkPosts`: open posts with a stored `director` key, oldest first; `verifyDirector` failure with 403 → close `not-director`; hired = capacity → close `full`.
  - `expire`: close listings and posts with `refreshed < now - 30 days` (`expired`); delete expired sessions; delete `contacts` older than 90 days; close listings older than 30 days past closing (delete row) to honour the spec's "open + 30 days" retention.
- [ ] **Step 1: Write failing tests:**
  - `expired listing closes at 30 days`: `refreshed = now - 31 days` → closed `expired`; `now - 29 days` → open.
  - `job change closes listing as hired`: `company_at_open 0`, profile now `company_id 900` → closed `hired`.
  - `dead key during refresh closes listing`: Torn code 2 → listing `key-dropped`, no `stored_keys` row.
  - `lost directorship closes post`: director now 77 → post `not-director`.
  - `refresh respects limit`: 30 open listings, `limit 20` → exactly 20 Torn workstats calls.
  - `closed listings deleted 30 days after closing` and `contacts older than 90 days deleted`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: scheduled refresh, expiry and payment polling`.

---

### Task 10: Front-end

**Files:**
- Create: `public/index.html`, `public/app.js`, `public/style.css`, `public/tos.js`, `tests/ui/smoke.mjs`

**Interfaces:**
- Consumes: every `/api` route above.
- Produces: hash-routed views `#/` (landing + pricing), `#/signin`, `#/seek` (my listing, jobs that fit me), `#/hire` (my posts, search, applicants, plan status), `#/account` (consents, delete my data, payments), `#/admin` (credit time, payments key). `tos.js` exports `TOS_ROWS` (the five Torn ToS rows written from spec section 12) and `renderTos(container)`, shown above every key field.

- [ ] **Step 1: Write the failing smoke test** `tests/ui/smoke.mjs` (Playwright, viewport 390×844, `page.route('**/api/**')` stubs; serves `public/` with a tiny static server):
  - sign-in screen shows the ToS table with 5 rows and a key field of `type=password`.
  - after stub login, `#/seek` creates a listing; a note `<img src=x onerror=alert(1)>` appears as literal text (no `img` element inside the listing card).
  - `#/hire` unpaid shows "3 players match" and payment instructions containing `OGChigs [2133812]` and `ORCA C-900`.
  - `document.documentElement.scrollWidth <= 390` on every view.
  - Contact button: `navigator.clipboard.writeText` called with the body, then navigation to a URL starting `https://www.torn.com/messages.php#/p=compose&XID=`.
- [ ] **Step 2:** Run `npm run ui` → FAIL.
- [ ] **Step 3:** Implement. All user content via `textContent`. No external scripts, fonts or images (CSP is `default-src 'self'`). Show the effectiveness label from Task 4 next to every points number, and "—" for `null`.
- [ ] **Step 4:** Run `npm run ui` → PASS; `npm test` still PASS.
- [ ] **Step 5: Commit** `feat: Orca web front-end for seekers, directors and admin`.

---

### Task 11: Deploy docs and launch checklist

**Files:**
- Create: `LAUNCH.md`
- Modify: `README.md`, `tests/fixtures/events.json`

- [ ] **Step 1:** `README.md`: what Orca is; local dev (`npm install`, `npm run db:local`, `npm run dev`); deploy (`npx wrangler d1 create orca`, put the id in `wrangler.toml`, `npm run db:remote`, `npx wrangler secret put KEY_SECRET` with a 48-byte random base64 value, `npm run deploy`); the Workers paid plan note; how to store the payments key (sign in as OGChigs, `#/admin`).
- [ ] **Step 2:** `LAUNCH.md` checklist, each line with how to verify:
  - Send 1 Xanax with message `ORCA C-<test company>` to OGChigs from a second account; capture the raw `user/events` item; replace `tests/fixtures/events.json` with it; adjust `parseXanaxEvent` if the text differs; `npm test` passes.
  - Confirm v1 field names `job.company_id`, `company.director`, `employees_hired`, `employees_capacity`, workstats and jobpoints against live responses on a real company.
  - Confirm `company/applications` item shape (`status`, `player.stats.*`) live.
  - Sign in with Minimal, Limited and a paused key; check the messages.
  - Run `npm run ui` against `wrangler dev`.
  - Invite Grassy Knoll members to create listings (spec 9.6).
- [ ] **Step 3:** Run `npm test` → PASS.
- [ ] **Step 4: Commit** `docs: deploy guide and launch checklist`, push, open a draft pull request.
