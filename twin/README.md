# TWIN — Torn Warrant Information Network

TWIN is a userscript for Torn that estimates a player's **Detective Agency wanted reward** (the warrant paid when a Deputized Detective Agency employee chooses **Arrest**). It shows the estimate on three pages:

- **Advanced Search / User List** (`page.php?sid=UserList`, `loader.php?sid=UserList`): scan the visible players, then filter and sort them by estimated warrant.
- **Player profiles** (`profiles.php?XID=...`): a card with the full estimate, crime-skill clues, and any regular player bounties (listed separately from the arrest warrant).
- **Attack page** (`loader.php?sid=attack&user2ID=...`): a small banner with the estimated warrant range, so you can decide between Arrest and Leave / Hospitalize / Mug.

TWIN only displays information. It never clicks, attacks, or submits anything on Torn.

## Install

- **Tampermonkey / Violentmonkey (desktop):** open the [raw script](https://raw.githubusercontent.com/patriothomeservice/Torn-scripts/main/twin.user.js) and accept the install. Updates arrive automatically from this repository. Then open Advanced Search, any player profile, or an attack page. Click **⚙ Settings** and paste your own **Public** Torn API key.
- **Torn PDA (phone):** go to **Settings → Advanced Browser Settings → Manage Scripts → +**, paste `twin.user.js` (or the raw script text) and save. Leave the key field in TWIN's Settings blank. If Torn PDA fills in its API key placeholder, TWIN uses that key. Otherwise, paste a key in Settings.

Your key is stored only in your browser or Torn PDA (userscript storage, or localStorage as a fallback). It is sent only to `api.torn.com`. The script has no external dependencies and loads nothing from a CDN.

If you tried an earlier build under its previous name, TWIN copies your saved settings, cache, and key over the first time it runs.

## User List features

- **Scan Visible / Pause / Stop**, with progress such as `Scanned 6/6 · Skipped 2 non-Okay · Skipped 2 Jail/Fed · 18/90 req/min · Cache hits: 0 · Deep-checked 3`.
- **Fast Scan** (default) uses 2 API calls per player. Uncheck it for a Full Scan, which uses 4 calls per player. **Skip <1d Jail** uses only 1 call for players jailed within the last day.
- **Warrant range slider** with two handles and stepped stops: $0, $50k, $100k, $150k, $200k, $250k, $350k, $500k, $750k, $1M, $1.5M, $2M, $3M, $5M, $7.5M, $10M, Any. For example, you can set **$500k – $1M** or **$750k – $2M**. A live readout shows the current range, and **Reset** returns it to Any. Players you haven't scanned yet stay visible while a range is set. Scanned Crimes 1.0 players and players in Jail or Federal are hidden while a range is set.
- **Sort**: Original order, Est. Warrant (high to low or low to high), Days Since Jail, Offenses Since Jail.
- **Filters**: Hide Not Worth It, Hide Crimes 1.0, and Okay Only.
- **Pre-filter before API calls**: players shown as Jail or Federal are never called (their warrant has reset). When **Okay Only** is checked, Hospital, Abroad/Traveling, and other non-Okay rows are also skipped before any API call, and the skipped counts appear in the progress line. Click a skipped row's badge to scan it anyway.
- **Auto-Deep-Check hits** (on by default): during Fast Scan, when a Crimes 2.0 player's first estimate falls inside the slider range (or is at least $100k when the slider is Any), TWIN automatically makes the 2 extra calls. These load the reset-day crimes and all 13 Crimes 2.0 skill levels. The estimate is then recomputed with the skill tiebreakers, and the list is filtered and sorted again. For example, a player whose Vandalism is really Graffiti can drop out of the range.
- **Saved Targets**: each scanned row, and the profile card, has a ☆/★ button. The **★ Saved Targets (N)** drawer in the toolbar lists saved players across search pages and reloads. Each entry shows the tier, name (linked to the profile), an **Attack** link, the estimated range, days since jail, offenses since jail, and when it was saved. Each entry has a × to remove it, and **Clear All** empties the list. Entries are sorted by estimated warrant, highest first.
- Each row's badge shows the tier, the range and mid estimate, days since jail, and offenses since jail. Click it to open the category breakdown, compare the category and flat models, and use **Deep Check** or **Rescan**.

## How the estimate works

The model was calibrated on 39 real warrants from saved 10★ Most Wanted reports.

1. The `jailed` personal stat carries the date of the daily snapshot (00:00 UTC) when it last changed. That gives the last-jail snapshot **J**, accurate to about ±1 day.
2. Offenses since jail, per category: `n_c = max(0, now_c − J_c) + 0.5 × max(0, J_c − (J−1 day)_c)`. Fast Scan leaves out the reset-day half.
3. Mid estimate: `0.20 × Σ n_c × P_c`, with profit per offense of Vandalism $15,875, Theft $10,215, Counterfeiting $10,325, Fraud $47,365, Illicit Services $6,666, and Cybercrime $23,310. The flat fallback is `0.20 × $17,761 × total offenses`.
4. Range: **low = 0.5 × mid**, **high = 1.7 × mid**. In calibration, the typical estimate was within about 26–29% of the real warrant.
5. Skill tiebreakers, once skills are loaded:
   - Vandalism with Arson skill ≤ 5 is treated as Graffiti ($1,500 per offense).
   - Counterfeiting with Forgery ≥ 20 and Bootlegging ≤ 10 uses Forgery ($20,000). Forgery ≤ 5 and Bootlegging ≥ 20 uses Bootlegging ($800).
   - Fraud with Scamming ≤ 5 is lowered to $6,000.

**Tiers:** RESET (in Jail or Federal), NOT WORTH IT (mid under $100k, or jailed less than 2 days ago), MAYBE ($100k–$500k), WORTH IT ($500k–$2M), HIGH VALUE (over $2M). A warning appears when a player hasn't been jailed for more than 90 days.

## API usage and limits

- Fast Scan: 2 calls per player. Crimes 1.0 players and Jail/Federal rows use 1 or 0 calls. Auto-Deep-Check adds 2 calls, only for hits that are still visible under the current filters.
- Full Scan, Deep Check, profiles, and the attack page: up to 4 calls per player. Profiles add 1 call for bounties.
- Requests use a rolling 60-second window shared across tabs, with 2–3 calls in flight, capped by the configured rate (45 requests/min by default, adjustable from 10 to 90). If Torn returns error code 5, TWIN retries inside the same task with bounded backoff. Fatal API codes stop the scan.
- The API key is sent in the `Authorization: ApiKey` header. A query-string fallback is used only if the transport rejects the header. The key is never logged.
- Results are cached locally for 6 hours by default. Cache writes are batched. **Clear Cache** is in Settings.
- Moving the warrant slider only filters and sorts rows already on the page. It never starts Auto-Deep-Check or clears Stop.

## Torn API Terms of Service

| Topic | TWIN |
| --- | --- |
| Data Storage | Local only (browser/Torn PDA storage for cache & saved targets) |
| Data Sharing | Nobody |
| Purpose | Personal use — estimating Detective Agency warrant rewards |
| Key Storage | Stored locally only; sent only to `api.torn.com` |
| Key Access Level | Public |

The same table is shown in TWIN Settings, where the API key is entered.

## Caveats

- These are **estimates**. The Arrest option also depends on a hidden eligibility check, so a high estimate doesn't guarantee that Arrest will appear.
- Crimes 1.0 players are not modeled.
- A long stretch without jail can hide warrant resets from critical failures (claimed but unconfirmed), which would make the estimate too high.
- "Latest" stats come from the last daily snapshot, so crimes from roughly the last day may be missing.
- Calibration used high-value listed targets ($1.5M–$10.7M). Accuracy for small warrants is unknown.
- Status detection on the User List relies on Torn's status icons. Check it on live Torn, including touch-dragging the slider in Torn PDA.

## 1.3.0 changes

- Code 5 retries stay on the same request task, with timeouts on every transport.
- Cached rows re-check live Jail/Federal status before reuse, and days-since-jail uses the current clock.
- Stop and Pause stay available during Auto-Deep-Check and abort in-flight calls.
- The User List re-attaches if Torn replaces the list, including after `popstate`.
- Status detection ignores TWIN's own badges. Fast Scan cannot overwrite a Deep Check cache entry.
- Slider drags are animation-frame batched and never trigger API calls.

## Files

- `../twin.user.js`: the userscript (source of truth; the update URL points here).
- `twin/README.md`: this documentation.
- `twin/test-model.mjs`: Node tests for the model, filters, range slider, pre-filter, Auto-Deep-Check, Saved Targets, and v1.3.0 scan/cache/rate-limit rules (`node twin/test-model.mjs` from the repository root). Calibration checks that need local research files skip cleanly when those files are absent.
