# Orca: recruitment, stats and faction plan — design

Date: 2026-12-08. Status: draft for owner approval.
Product name: **Orca** (chosen by the owner). Called "the site" below.
Repository: new private `patriothomeservice/orca`. Domain: not bought yet; the site runs on
its `workers.dev` address until one is.

## 1. Intent and why

OGChigs [2133812] wants a public, paid Torn tools site that competes directly with
FFScouter (ffscouter.com), Battle Stats Predictor (BSP, lol-manager.com) and CAT Script
(cat-script.com / torn-intel.com). It is open to any Torn player and faction, not just
Grassy Knoll [14821].

Why this can win:

- **Company recruitment is an open gap.** None of the three competitors has a job board.
  FFScouter only has a "finding employees" guide. Grassy Knoll's Company Desk already
  does the hard part (working-stat and effectiveness maths, applicant scoring).
- **Verified, not claimed, stats.** Job seekers' working stats are read from their own
  Torn key, so directors can trust them.
- **Better estimates by combining sources.** FFScouter only estimates players someone
  recently attacked (fair-fight reverse). BSP predicts any player from public personal
  stats but needs a trained model. The site does both, plus the user's own spies.

The first release is **recruitment + stats**, with a **faction plan** that bundles
premium estimates and faction tools. A **war feature**, paid per war (section 10a),
competes with CAT Script and is built from Grassy Knoll's War Targets script and HQ's
War Room.

## 2. Goals, non-goals, anti-goals

**Goals (first release)**

1. Job seekers can post a listing with verified working stats, the company types and
   positions they want, and the pay or trains they expect. Free.
2. Directors can post jobs, search seekers, see each seeker's effectiveness in each
   position of their company, and contact them through Torn. Paid per company.
3. Any signed-in player sees basic battle stat estimates on Torn pages (userscript) and
   on the site. Free.
4. Premium estimates (more sources, stat-split guesses, history) for individuals and
   for every member of a paying faction.
5. Faction plan tools: OC help (pass rates vs minimums, best seats, leader view) and
   member stat growth for leaders, with member consent.
6. Payments in Xanax sent to OGChigs [2133812], detected and applied automatically.
7. War feature, paid per war: Orca spots who the faction is fighting, shows every
   enemy's estimated stats, status, and each member's fair fight and win chance, and
   gets members to the right attack page fast, with short shared target claims.
8. Travel tools (10b) as a benefit of individual premium and the faction plan: abroad
   stock predicted for your landing time, restock windows, a trip planner and your
   own trip history. Current stock stays free.

**Non-goals (first release)**

- Live push connections for war (statuses within a second), reading Torn's own war
  page traffic, leader-assigned target plans, chain-save pools, kill feed, Discord war
  bots. Possible later additions to the war feature.
- The personal War Command / Candle Director build (kept private by the owner).
- Bounty board, losses market, mortgages, insurance, activity trackers. (Travel moved
  into scope as 10b.)
- Real-money payments.
- Changing Grassy Knoll HQ or the three existing Grassy Knoll scripts. They stay as is.

**Anti-goals (failure even if it works)**

- Any Torn action the user did not tap for. Orca's userscript may press Torn's buttons
  and fill Torn's forms (owner's decision), but only under the one-tap rule in 3a: one
  tap by the user is at most one action in Torn, and nothing runs on a timer, in a
  loop, in the background or in a chain.
- Starting, joining or finishing a fight. The member always presses Attack on Torn's
  attack page.
- Storing a Torn key, or battle stats, without explicit consent, or putting a key in a
  URL or a log.
- Presenting an estimate as fact. Every number shows its source and age.
- Copying code from scripts without a licence (FF Scouter v2.2, BSP). CAT Script is MIT
  and may be reused with credit.
- Bulk-copying FFScouter's database. Their numbers appear only when a user's own browser
  fetches them with that user's own FFScouter key.
- Selling or sharing users' private data.

## 3. Constraints

- **Torn API Terms of Service.** Every key field shows Torn's disclosure table (data
  storage, data sharing, purpose, key storage, access level). The site follows the
  pattern already used by HQ and the Grassy Knoll scripts.
- **Torn scripting rules.** The userscript only reads the page the user is actively
  viewing (tab visible and focused), sends no requests to www.torn.com, and does nothing
  in background tabs.
- **Torn API limits.** About 100 requests per minute per player across all their keys.
  Server-side calls with a stored key stay well under that (target: under 20 per minute
  per key) and stop at once on key errors 1, 2, 10, 13, 18.
- **Keys go in the Authorization header** (`ApiKey <key>`), never in a URL.
- **Hosting.** Cloudflare Workers (paid plan, about $5/month) with D1, on its own domain
  (about $10/year). Model training runs off-Worker (section 9.5).
- **Phone use.** Site and userscript must work at phone width and in Torn PDA.

## 3a. Pressing buttons and filling forms (owner's decision)

The owner chose to let Orca press Torn's buttons and fill Torn's forms, as TCM does.
Only the userscript can do this (the site cannot touch Torn's pages). Rules, so it stays
within Torn's scripting rule that one click is one action:

- **One tap, one Torn action.** Each tap on an Orca button causes at most one request to
  Torn (one train, one Submit Changes, one Send, one Withdraw). Filling a form without
  submitting it is not an action, so a tap may fill and submit, but never submit twice.
- **No unattended actions.** Nothing is pressed on a timer, on page load, in a loop, after
  a delay, or by another tab. A sequence (move, train, move back) is one tap per step,
  and the button says which step comes next ("Move 1 of 2", "Train 3 of 13").
- **What you see is what is sent.** Values are set the way Torn's page notices (native
  value setter plus input and change events), then read back from Torn's own fields. If
  they differ, Orca stops and says so. (Company Desk 4.1.0 removed its autofill because
  Torn could submit something other than what the director saw; this is the fix.)
- **Double-tap guard.** A button is disabled for 0.3 seconds after each press and while
  its request is in flight.
- **Money and items show first.** Before a tap that sends Xanax or moves company money,
  the button shows the exact amount, receiver and message.
- **Off by default per area.** Each area (training, roster, wages, stock, funds,
  payments, messages) can be switched off in settings, and then Orca only fills.
- **Never:** attacking, travel, buying from players or the market, or anything Torn's
  rules ban outright. If Torn tells the owner a feature breaks its rules, that feature
  is switched off from the server for everyone.
- **Check before launch.** Read Torn's current scripting rules and record the date
  checked in LAUNCH.md; the rule above is from memory of the rules, not a fresh read.

Where it is used:

| Area | Tap does |
| --- | --- |
| Training (7.6) | *Train next*: one train for the planned employee, or one position move with Submit Changes when they must move first, and one to move them back |
| Roster (7.6) | Sets Torn's position dropdowns to the plan; one tap presses Submit Changes |
| Wages (7.6) | Sets suggested salaries; one tap presses Submit |
| Stock (7.6) | Fills order quantities to balance stock to capacity; one tap presses Order |
| Company funds | Preset amounts; one tap fills and presses Withdraw or Deposit |
| Hiring (7.3) | On Torn's applications page, one tap accepts or declines one applicant |
| Messages (7.4) | Fills compose with receiver, subject and text; one tap presses Send |
| Apply (7.4) | Fills the company application message; one tap presses Apply |
| Travel (10b) | Abroad, fills the planned quantity in the shop's buy box; the member presses Buy. Orca never presses Buy or Fly (Never list above) |
| Payments (11) | On Torn's items page, fills Xanax amount, receiver OGChigs [2133812] and the `ORCA` code; one tap presses Send |

## 4. Approaches

Considered (owner chose **A**):

- **A. New separate site (chosen).** New private repository, new Cloudflare Worker and
  D1 database, own domain. Copy and generalise HQ's sign-in, encrypted key storage and
  OC planner, and Company Desk's working-stat maths. One companion userscript. HQ and
  the existing scripts are untouched. Cost: two sites to run.
- **B. Grow Grassy Knoll HQ into the public site.** One codebase, but HQ assumes faction
  14821 in config, sign-in and sync; opening it risks Grassy Knoll's private data and
  breaks members' daily tools; its free-plan limits are already tight.
- **C. Rented server with a regular database.** More room for model training, but a
  server to patch, $10–40/month, and less existing code carries over. FFScouter-scale
  load (about 2 million requests a day) fits Cloudflare's paid plan, so C isn't needed.

## 5. Users and roles

- **Visitor**: not signed in. Sees the landing page, pricing, guides, terms.
- **Player**: signed in with a Torn key. Free features: own stats tracking, basic
  estimates, job seeker listing, browsing jobs.
- **Premium player**: individual premium, or member of a faction with an active plan.
- **Director**: a player Torn confirms is a company director. Can buy a company plan.
- **Faction leader / co-leader**: can buy and manage a faction plan.
- **Admin**: OGChigs [2133812], matched by numeric ID. Pricing, refunds/credits by hand,
  abuse handling, audit log.

## 6. Accounts and keys

- Sign in with a Torn API key. The site calls `key/info` and `user/basic` (or `user`
  profile) to get player ID, name, faction and key access level. Minimal is enough to
  sign in.
- Features ask for the level they need and say why:
  - Working stats for a seeker listing: `user/workstats` (Minimal).
  - Own battle stats, stat tracking, estimate training data: `user/battlestats`
    (Limited).
  - Attack-log sharing: `user/attacks` (Limited or custom).
  - Director tools: `company/applications`, `company/news` (Limited), plus public
    `company/profile`, `company/employees`.
  - Faction plan OC tools: `faction/crimes`, `faction/members`, `user/organizedcrimes`.
- A key is stored only when the user ticks a consent box for a named purpose. Stored keys
  are encrypted (AES-GCM, bound to the player ID, as in HQ). Without consent, the key is
  used for that request and discarded.
- Sessions: opaque random tokens, stored hashed, Secure/HttpOnly/SameSite cookies (as in
  HQ). The userscript uses a separate per-device site token, not the Torn key.
- **Whose key looks up other players (my call).** Lookups of other players' public data
  (personal stats for the model, profiles, last action, company profiles, faction
  rosters) use the **requesting user's own stored key**, the way BSP's server uses the
  requester's key. Turning on estimates asks for one consent: "use my key for the
  lookups I ask for". Results are cached and shared (an estimate fetched with Alice's
  key can be shown to Bob), so one key covers many viewers. Faction-plan background jobs
  (roster checks, enemy tables, OC) use the key of the leader who set up the plan, with
  its own consent. There is **no shared pool** of other users' keys in the first release.
  Users without a stored key still see cached estimates; a lookup that isn't cached waits
  until they enable their key. Server calls per key stay under 20 a minute.
- **Delete my data**: one button removes stored keys, listings, stats history and
  private data. Torn rejecting a stored key (paused, deleted, owner inactive) also
  removes it at the next use.

## 7. Recruitment

### 7.1 Seeker listing (free)

Fields:

- **Verified working stats**: manual labour, intelligence, endurance, read from
  `user/workstats` with the date read. Refreshed automatically each day while the
  listing is open (needs a stored key) or by the seeker pressing *Refresh*.
- **Wanted company types** (one or more, from `torn/companies`) and optional wanted
  positions.
- **Pay**: minimum daily pay wanted, and/or **trains**: trains per week wanted instead of,
  or on top of, pay.
- **Job points** in each company type (`user/jobpoints`), shown because they unlock
  company specials. Optional.
- **Activity**: last action (from Torn), plus the seeker's own note on hours/timezone.
- **Free-text note** (length-limited, plain text, no links).
- **Optional battle stats**: off by default. If on, total and split from
  `user/battlestats` (Limited), dated.

Rules:

- One open listing per player. It expires after 30 days without a refresh.
- When the seeker's job changes (`user/job` shows a new company), the listing closes and
  the site asks whether they were hired through the site. That answer is the main
  success measure.
- Seekers choose visibility: all paying directors (default), or only directors of the
  company types they picked.

### 7.2 Job posts (directors)

Fields: company (read from Torn; the poster must be its director), type, stars, open
slots (capacity minus hired), positions offered, pay per day per position, trains
offered, minimum effectiveness or working stats, activity expectation, note.
Posts close when the company is full or after 30 days without a refresh.

### 7.3 Search and match

- Directors filter seekers by wanted company type, position, pay asked at or below their
  offer, trains wanted, last active, and stat freshness.
- For each seeker the site shows the **working-stat part of effectiveness in each of the
  director's positions**, using the formula in Company Desk
  (`FLOOR(MIN(45, 45 / required × stat) + MAX(0, 5 × log2(stat / required)))`) and the
  position requirements from `torn/companies`. Labelled as the working-stat part only;
  settled-in, merits, addiction and education are not known for outsiders.
- Each result is compared with the director's weakest current employee in that position
  (as Company Desk's hiring help does), when the director's key allows reading staff.
- Seekers browsing jobs see the same effectiveness number for themselves in each posted
  job.

### 7.4 Contact

- **Message** opens Torn's compose page addressed to the other player with subject and
  text filled in, like Company Desk's *Message buyer*. With the userscript, one more tap
  presses Send (3a); without it, the user presses Send in Torn.
- **Apply** opens the company's Torn page with the application message filled in; one
  tap presses Apply (3a).
- The site records that contact was started (for limits and stats), not message content.
- Per-director daily contact limit to stop spam (builder picks the number; start at 50).

### 7.5 What's free and what's paid

- Seekers: everything free.
- Directors without a plan: can post one job and see how many seekers match, not who.
- Directors with a company plan: unlimited posts for that company, full search, seeker
  details, contact, applicant scoring for their own Torn applications, and the company
  tools in 7.6.

### 7.6 Company tools (company plan)

Ideas taken from Solenya's Company Manager (TCM/SCM 11.5.5; all rights reserved, so
ideas only, no code) where it does more than Company Desk. Everything is read through the
Torn API with the director's stored key (purpose `director`, Limited or custom key with
company access). Orca suggests, and with the userscript the director carries each
change out with one tap per Torn action under the rules in 3a (Train, Submit Changes,
stock order, withdraw/deposit, as TCM does).

- **Company day.** A day runs from Torn's daily company reset (about 18:00–18:15 TCT, read
  from the daily report in `company/news`), not midnight. Trains and income after the
  reset count for the next day. Wages and ad budget for a day are the ones set at its
  reset.
- **Training planner.** Plans who gets each day's company trains for the next 7 days.
  Modes:
  - *Priority*: whoever is closest to their next effectiveness tier.
  - *Rotation*: whoever is most behind their fair share ("debt") goes first.
  - *Weekly targets*: set trains per person per week; the rest rotate.
  Options: exclude chosen employees; leave out employees with the inactivity penalty;
  per-employee stat profile (primary and secondary stat) with the position that trains
  it. Trains done are read from `company/news` (as Company Desk 4.6 does), so the plan
  tracks what really happened and shows who got more or fewer than planned.
- **Trains-lost warning.** Torn keeps at most 20 stored trains at the reset. In the last
  6 hours before the reset Orca warns (site and userscript) when trains would be lost,
  and counts trains lost per day and week.
- **Train contracts.** Record a sale of trains to a buyer (count, price per train or per
  contract, start date, trains reserved per day). The planner gives reserved trains to
  buyers first and never before the start date. A calculator gives the trains needed to
  reach a target stat in a chosen position, or the stats after N trains. Builds on
  Company Desk's train ledger and buyer delivery from news.
- **Roster optimiser.** From each employee's working stats, finds the position assignment
  with the highest total effectiveness, keeps a move only if it gains at least a set
  amount (default 2 points), and can respect a role plan (how many people in each
  position). Shows each person's positions coloured best to worst and marks who moves.
  The director makes the moves in Torn.
- **Wage advisor.** Suggested pay per employee = highest working stat × multiplier +
  merit effectiveness × rate, with a per-employee multiplier, a company maximum, and
  "leave alone" for hand-set wages. Shows wages as a share of income and flags over- and
  under-paid staff. Builds on Company Desk's wage per effectiveness point.
- **Advertising check.** Groups past days by ad budget and marks the budget that made the
  most profit after ads, once each budget has 3 or more days. Warns when the ad budget is
  above daily income.
- **Same-type benchmark (Orca's edge).** TCM gets community numbers by asking users to
  share them. Orca already holds every paying company of a type, so with each company's
  opt-in it shows anonymous averages, only when 3 or more companies are in the group:
  average effectiveness per position, staffing per position at each star, and the price
  range (as % of retail price) that earned the most. Never a single company's figures.
- **Recommendations.** One list of changes, worth the most money first, each saying what
  to do and why. Dismiss, or snooze until the next reset.
- **Several companies.** One account can follow up to 3 companies (its own and those it
  helps), each with the director's own consented key and its own data. If a key suddenly
  returns a different company, Orca saves nothing and asks.
- **Director key link.** A *Make a key* button opens Torn's new-key page with the needed
  access pre-selected, and a link the helper can send to a director.
- **Watch list.** Inactive staff (thresholds set by the director), addiction lowering
  effectiveness, and low stock, shown at the top of the company page and in the
  userscript.

Not taken from TCM: tax collection from employees;
Google Sheets sync (Orca is the server); lifetime licences (Orca sells time only).

## 8. Own stats (free)

- Daily snapshots of the player's battle stats, working stats and selected personal
  stats (with consent and a stored Limited key), charts and tables, CSV export.
- Battle stat score, `√STR + √DEF + √SPD + √DEX`, and what fair fight others get on them.
- Gains per day/week and simple gym projections using the reference library's gym
  formulas (left to the builder to pick which).

## 9. Estimates

### 9.1 Sources, in priority order

1. **User's own spy** (TornStats or YATA, fetched by the user's browser with the user's
   own keys, kept in that browser only). Used if newer than the user's setting
   (default 30 days).
2. **Fair-fight reverse from shared attack logs.** For attacks with FF between 1.10 and
   2.99 where the attacker's stats are known: defender score =
   `(3/8) × (FF − 1) × attacker score`. Newest wins; older never overwrites newer.
3. **Personal-stats model**: predicts total battle stats from a player's public personal
   stats (`user/{id}/personalstats`, public key), trained on consenting users' real
   battle stats. Gives an estimate for any player.
4. **Hall of Fame**: top-ranked players by battle stats get a marker; FF 3 assumed.
5. **FFScouter**, only in the userscript, only with the user's own FFScouter key, only
   for the players on the page, never stored on our server.

An old spy that is higher than the current estimate is still shown, marked as old (as
BSP does).

### 9.2 What is shown

- Free: estimated total battle stats (rounded band), expected fair fight against you,
  source icon and age.
- Premium: exact estimate, stat-split guess (for example "likely DEF heavy") where the
  data supports it, history of estimates for that player, and faction-wide tables.
- Colours: bands as a percentage of the viewer's own stats, adjustable by the user.
- Every estimate shows source and age. Older than 14 days gets a "?".

### 9.3 Userscript placement

Profiles, attack page, mini-profiles, faction member lists (with sort), war page,
company and job list pages (with recruitment badges), hospital, bounties, search,
friends/enemies/targets lists, forums, Hall of Fame. Each page can be switched off.
Batch lookups (one request per page of players), cached in the browser (builder picks
lifetimes; start at 1 hour for estimates).

### 9.4 Data sharing incentive

Users who turn on attack-log sharing get free premium time once their first usable
attack is processed (FF under 3, under 48 hours old). Proposed: 1 month (BSP gives 3).
Attack logs are processed and deleted; only the derived estimate and its date are kept.

### 9.5 Model training

- Training data: consenting users' daily (battle stats, personal stats) pairs.
- Trained off-Worker on a schedule (GitHub Actions or a local script), output is a small
  set of model parameters uploaded to the site. The Worker only applies it.
- Accuracy is published on the site (error by stat bracket), refreshed with each model.
- Until enough training users exist (builder sets the threshold), source 3 is hidden.

### 9.6 Cold start (my call)

- Data Grassy Knoll HQ already holds is **not** copied in. Members agreed to a private
  faction tool, not a public paid one.
- Instead, Grassy Knoll members are invited to sign up at launch and opt in under the
  new site's terms. They are the first training users and attack-log sharers.
- Launch leads with recruitment, which works from day one. Estimates show Hall of Fame
  markers, the user's own spies and their own FFScouter numbers until sources 2 and 3
  fill in, and the site says so plainly.

## 10. Faction plan

Bought by a leader or co-leader. Covers every current member; members who leave lose it
at the next roster check.

- Premium estimates for every member.
- **OC tools** (from OC Assistant and HQ's OC planner, made multi-faction): open crimes
  and seats, each member's pass rate vs the faction's minimums, best-seat suggestions,
  expiring and stalled crimes, leader view. Needs a leader key with faction access, plus
  members' own keys for their pass rates (with consent).
- **Member growth for leaders**: battle stat growth for members who agree, shown to
  leaders only.
- **Faction stat tables**: estimates for an enemy faction's members, sortable, exportable.

## 10a. War feature (paid per war)

Built from Grassy Knoll's War Targets userscript (v2.0.3) and HQ's War Room, made
multi-faction, using Orca's estimates instead of stat guesses typed into a plan.

**Finding the war.** Orca reads the faction's wars from Torn (`faction/wars`) with the
key of the leader who set up the faction, and detects the opponent automatically. Nobody
types an enemy ID. **Only ranked wars** are covered (owner's decision): raids and
territory wars get no board and are never charged.

**Enemy board.** For every enemy member: Orca estimate (value, source, age), Torn status
(okay, hospital with time left, travelling, jail, federal), last action, level.
Travelling enemies show an **estimated landing time** (idea from CAT Script's Travel
ETA): the destination and direction come from Torn's status text, the flight time from
the table in 10b, and the board offers all four travel types (Standard, Airstrip, WLT,
Business), since Orca can't see which one the enemy used. For the
viewing member: expected fair fight and win chance against each enemy, worked out from
the member's own stats (read with their own key, or entered by hand) and the estimate.
Win chance uses War Targets' existing stat-ratio heuristic and is labelled an estimate.

**Ranking and Next Target (combination chosen by the owner).**
- Every member sees all enemies ranked for them: available now first, then best fair
  fight and win chance. Anyone may pick anyone.
- Opening an attack through Orca records a **claim**: that target shows "taken by
  <name>" for about **2 minutes** for the whole faction.
- **Next Target** opens Torn's attack page for the best enemy who is available and not
  claimed. Claimed targets stay visible in the list; a member can still choose one.
- **Hard limit:** Orca opens Torn's attack page. The member presses Attack. Orca never
  starts, joins or finishes a fight.

**How it stays current (approach A, chosen).** While a paid war is running, the server
reads the enemy faction's members and statuses from Torn about every **30 seconds**,
with the leader's key, and keeps them with the claims. Members' userscripts and the war
page on the site fetch the board from Orca about every **10 seconds**, only while the
war page is visible. Statuses can be up to about 30 seconds old, and the board says how
old. Considered and not chosen: live push connections (faster, costlier, later if
needed) and reading Torn's own war page traffic like CAT (freshest, but fragile and the
greyest area of the scripting rules).

**Where it shows.** A war page on the site and a panel in the userscript on Torn's war
and faction pages, plus colour badges on enemy names (War Targets' Best / Decent /
Risky / Avoid bands) and on profiles and the attack page.

**Paid per war.**
- A faction's **first ranked war is free**.
- After that, priced like CAT Script: **price per war = base price for the faction's
  ranked-war tier × size multiplier**, rounded to whole Xanax. Tier from Torn's faction
  rank; size from member count.
- Starting numbers (my call; the admin can change them): base price unranked 4, metal 5,
  bronze 6, silver 8, gold 10, platinum 12, diamond 15 Xanax; size multiplier small
  (1–30 members) ×0.8, medium (31–70) ×1.0, large (71+) ×1.2.
- Payment: Xanax to OGChigs [2133812] with message `ORCA W-<factionId>`. Each payment
  buys war credits at the current price. A credit is used when a new ranked war for
  that faction starts (Torn's start time, not the matchup). It covers that war until
  Torn shows it ended. Between matchup and start the board is shown free, so leaders
  can plan. A war already
  running when credit arrives is switched on at once.
- Leaders and co-leaders see the price, how it's worked out, and the faction's balance.
- War access is separate from the faction plan. A faction plan is not needed to buy wars.

**Balance, not credits (my call).** Payments add Xanax to the faction's **war balance**.
When a covered war starts, its current price is taken from the balance; leftover Xanax
stays for the next war. If the balance is short, the war isn't switched on, and leaders
see how much is missing; topping up switches it on at once. Anyone may pay for a faction.

**War key (my call).** Any leader or co-leader of the faction can sign in and store a
key for the purpose `war` (Limited, with faction access), with its own consent and ToS
table. Several leaders may store one; Orca uses whichever works, so the war keeps running
if one leader's key dies or they leave. These are the faction's own leaders' keys, not a
shared pool of strangers' keys. The free first war needs one such key stored before the
war is detected. If no war key works during a paid war, leaders are told, and the admin
can return that war's Xanax by hand.

**Enemy estimates (my call).** During a paid or free war, every member of the faction sees
**exact** estimates (not bands) for the enemy's members, for that war only. Missing
estimates are looked up with the war key within its 20-a-minute budget, spread over
the first minutes of the war, cached ones first. Fair fight, win chance, badges and
Next Target use exact values. A member's own spies and own FFScouter numbers (which
never leave their browser) override the server estimate in that member's own view, so
the final ranking is computed in the browser from the board the server sends.

## 10b. Travel (premium benefit)

Built from ideas in four travel scripts (credits in 13). It gives individual premium,
which until now only bought better estimates, a reason to exist from the first travel
release, and every member of a faction plan gets it too. Nothing here is paid
separately.

**Free for every signed-in player**
- Current stock and price for every item in all 11 countries, with its age, on the site
  and on Torn's travel page (userscript). Torn Intel and the free scripts already show
  this, so charging for it would not sell.
- Flight times for each country and travel type.

**Premium (individual premium or faction plan)**
- **Stock when you land.** For each item: the stock projected for your landing time,
  with a label saying how sure it is: *Live* (seen in the last 20 minutes), *Projected*
  (sold down at the learned rate), *Restock window* (sold out; refill expected between
  two times), *Old data* or *Unknown*. Items with few readings say so rather than guess.
  A verdict for your trip: **Safe** (stock should last 8+ minutes past landing),
  **Risky**, or **Gone**, with the next restock window.
- **Restock windows.** For a sold-out item, when it should refill: the earliest likely
  time and the time it is 50% likely, from that item's own history.
- **Trip planner ("Best run now").** The best trip from where you are, then the next
  four: country, item, how many, cash needed, profit per trip and per hour. Inputs:
  travel type, Mailing Yourself Abroad book, carry capacity (default 29, plus 5 flowers
  or plushies for a 7-star company perk), cash cap, sell to (item market with Torn's 5%
  tax, or selling back abroad), and a minimum confidence (default 75%). Profit takes off
  the plane fare (Standard) and the market tax.
- **Take-out-and-sell.** Shops abroad buy back items they stock: the Black Market at
  its current price, others at about 75% (community-observed; labelled as such). The
  planner includes these trips.
- **Landing alerts.** While Orca's site or Torn's travel page is open and visible: a
  browser notification a set time before landing (default 5 minutes) and when a watched
  item comes back in stock. No background tabs, no alerts with Torn closed (Discord
  alerts are a later option).
- **Trip history.** Trips Orca saw (country, items, cost, what they sold for when the
  member tells Orca) with profit per trip, per day and per hour.
- **Fill the buy box.** Abroad, Orca fills the planned quantity in the shop's buy box.
  The member presses Buy. Orca never presses Buy or Fly (3a).

**Where the data comes from**
1. **Orca's own readings (main source).** When a member is abroad and viewing a shop,
   the userscript reads the stock and prices on that page and sends them to Orca. This
   is **off until the member turns it on**. Readings are kept without the member's
   name; the sender's ID is kept 14 days only to block bad data. Members who share
   earn premium days (proposed: 1 day per 10 useful readings, up to 15 days a month).
2. **Public stock feeds (fallback): YATA and Prometheus.** The server reads each feed
   about every 5 minutes, only after their owners agree to use in a paid site, with a
   credit on the travel page. If an owner says no, Orca uses its own readings only.
3. **Torn API.** Item market prices from `torn/items` with the owner's stored key,
   every 3 hours. A member's own flight (destination, landing time) from their key's
   travel data, which needs a Limited key, or read from Torn's travel page by the
   userscript when no key is stored.

**How the prediction works (my call)**
- Torn restocks an item abroad a roughly fixed wait after it sells out, within about
  10% (community-observed, from Torn Foreign Stock). For each item Orca keeps, from its
  readings: the sell-down rate (units per minute) and the empty-to-refill gaps.
- Stock at landing = last reading − rate × minutes until landing. If that runs out
  before landing, add the refill gap: the window is the gap's 25th to 75th percentile,
  or ±10% of the usual wait with under 5 gaps seen.
- Safe / Risky uses the rate × 1.15 for safety. Landing time = now + flight time + 2
  minutes.
- Flight times: Torn wiki table after the 23 June 2026 travel patch, minutes for
  Standard / Airstrip / WLT / Business: Mexico 24/17/12/7, Cayman 33/23/17/10, Canada
  39/27/19/12, Hawaii 127/89/63/38, UK 151/106/75/45, Argentina 158/111/79/47,
  Switzerland 166/116/83/50, Japan 213/149/107/64, China 229/160/114/69, UAE
  257/180/128/77, South Africa 282/197/141/85. The book cuts these by 25%. Checked
  against Torn before launch.
- The model runs on the Worker on a schedule (small sums per item), not off-Worker like
  the estimate model.
- Accuracy is published: how often *Safe* items were still in stock on landing.

**Pricing (my call).** Part of individual premium (1 Xanax per 15 days) and the faction
plan; no separate travel price. The 14-day trial applies to factions; individuals
can earn premium days by sharing shop readings.

## 11. Payments

- Currency: **Xanax** sent to **OGChigs [2133812]** with the purpose code in the message
  (`ORCA F-<factionId>` faction plan, `ORCA C-<companyId>` company plan,
  `ORCA W-<factionId>` war credits; no code means individual premium for the sender).
- Detection: a scheduled job reads OGChigs' own events/log with OGChigs' key (stored
  encrypted with the same consent rules) about once a minute, matches incoming Xanax by
  sender ID and message, and credits time. Each Torn event is applied once (stored by
  its ID). The exact selection and event text must be checked against a live send before
  launch.
- Proposed prices (admin can change them; owner to confirm):
  - Individual premium: 1 Xanax per 15 days (matches FFScouter and BSP).
  - Company plan: 2 Xanax per company per 15 days.
  - Faction plan: by member count bands, priced at about 60% off the cost of every
    member buying individual premium (FFScouter's faction discount).
- **Gifts** (idea from TCM): `ORCA P-<playerId>` buys individual premium for another
  player; `ORCA C-` and `ORCA F-` already work for anyone paying for that company or
  faction. Adding the word `ANON` hides the payer's name from the receiver, who otherwise
  sees who paid.
- For comparison, TCM charges 10 Xanax per 30 days (100 for lifetime) per director;
  Orca's company plan at 2 Xanax per 15 days is well under that.
- One free 14-day trial per faction and per company.
- No automatic refunds. Admin can add or remove time by hand, with an audit entry.
- A payments page shows each user what was received and what it bought.

## 12. Data stored and who sees it

| Data | Kept | Who sees it |
| --- | --- | --- |
| Player ID, name, faction, company | While the account exists | The player; directors (for listings) |
| Stored Torn key (encrypted) | Until consent is withdrawn or Torn rejects it | Nobody; used by the server only |
| Working stats on a listing | While the listing is open, plus 30 days | Paying directors |
| Battle stats (own) | Until deleted by the player | The player; leaders only if the member agrees |
| Personal stats for training | Until deleted by the player | Service owner only (model training) |
| Attack logs | Deleted after processing | Nobody |
| Derived estimates | Kept, newest replaces older | Signed-in users (free band) and premium (exact) |
| Payments | Permanent | The payer and the admin |
| Contact records (who contacted whom, when) | 90 days | The two players and the admin |
| War board (enemy members, statuses, last action) | While the war runs, plus 7 days | Members of the paying faction |
| Target claims (who opened an attack on whom, when) | 2 minutes live; deleted 7 days after the war | Members of the paying faction |
| War credits and wars covered | Permanent | Faction leaders and the admin |
| Company days (income, wages, ads, trains, staff, prices) | While the company plan runs, plus 90 days | The director and helpers they added |
| Training plan, train contracts | Same as company days | The director and helpers they added |
| Abroad shop readings (country, item, stock, price, time) | 1 year, for the restock model | Everyone (current stock), premium (predictions) |
| Sender of a shop reading | 14 days | Admin only (to block bad data) |
| Trip history | While premium or faction plan runs, plus 90 days | The player |
| Same-type benchmark inputs | While the company opts in | Nobody directly; only averages of 3+ companies are shown |

The Torn ToS table at every key field is written from this table.

## 13. Reuse and credit

- **From Grassy Knoll HQ** (owner's code, private repository
  `patriothomeservice/grassy-knoll-hq`, Cloudflare Worker + D1; read-only for this
  project): sign-in, session handling, AES-GCM key storage
  bound to player ID, Torn request helper (header auth, redirect checks), OC planner,
  personal stats collection, ToS table.
- **From Company Desk** (owner's code): working-stat formula, `torn/companies`
  requirements handling, applicant scoring, compose-message helper.
- **From OC Assistant** (owner's code): CPR vs minimums, best seat, Join Guard idea.
- **From CAT Script** (MIT, credit JESUUS [2353554]): ideas and code may be reused with
  the licence notice; candidates are the stat-split hints and page-reading helpers.
- **FF Scouter v2.2 and BSP**: no licence; ideas only (batch lookups, gauge display,
  source icons, spy priority, data-sharing reward). No code copied.
- **Solenya's Company Manager (TCM 11.5.5)**: "All rights reserved"; ideas only
  (sections 3a, 7.6 and gifts in section 11). No code copied; the button and form
  helpers are written fresh under the rules in 3a.
- **Travel (10b)**:
  - Torn Foreign Stock (RussianRob, GPL-3.0): ideas only, no code copied. Ideas taken:
    the restock rule (fixed wait after sell-out, ±10%), Safe / Risky verdicts and the
    1.15 safety factor.
  - Torn Oracle: Travel (Ruinbringer, GPL-3.0): ideas only, no code copied. Ideas
    taken: the trip planner settings, the confidence target, the 2-minute landing
    buffer and warn-before-landing.
  - Torn Travel Run Planner (Microddot [4347781], MIT): ideas and code may be reused
    with the licence notice. Candidates: the stock projection, confidence labels,
    sell-back rule, fares and book handling.
  - CAT Script (MIT): the enemy Travel ETA idea, used on the war board (10a).
  - Torn Intel's free stock / paid prediction split shaped what is free in 10b.
  - The flight-time table is game data from the Torn wiki.
  - The YATA and Prometheus feeds are used only with their owners' agreement and are
    credited.

## 14. Success measures

- Hires that seekers confirm happened through the site.
- Paying companies and factions after the trial.
- Players with attack-log sharing on (feeds estimates).
- Published estimate error by bracket, falling over time.

## 15. Decided vs left to the builder

**Decided by the owner**: open to all players; paid; recruitment and stats first;
seekers free, directors pay per company, factions can buy a plan covering all members;
payments in Xanax to OGChigs [2133812]; separate new site (approach A); name Orca; war
feature paid per war, first war free, priced like CAT (tier × size); war targeting is
per-member ranking plus 2-minute shared claims; war data refreshed by server polling
(about 30 s) with members fetching about every 10 s; ranked wars only, charged at
war start; the userscript may press Torn's buttons and fill Torn's forms, one tap per
Torn action (3a); travel tools built from public travel scripts and CAT's travel ETA
are a benefit of paying (10b).

**My calls (owner can override)**: faction plan includes OC tools and member growth
(war is separate, per war); individual premium exists; war starting prices (10a); prices in section 11; free-tier
limits in 7.5; lookups use the requesting user's own key, no shared key pool (6);
no import of HQ data, Grassy Knoll members invited to opt in (9.6); travel (10b) is a
premium and faction-plan benefit, current stock stays free, shop-reading sharing is off
by default and earns premium days, Orca fills the abroad buy box but never presses Buy; 30-day listing expiry; data-sharing reward of 1 month; battle stats on
listings off by default; estimates shown as bands for free users; company tools in 7.6
(from the TCM review) belong to the company plan; benchmark groups need 3+ companies;
up to 3 companies per account; gift codes `ORCA P-` and `ANON`; board free between matchup and war start; the 3a
safeguards (read-back check, 0.3 s guard, per-area switch, server kill switch).

**Left to the builder**: model type and training threshold; cache lifetimes; database
schema; site page layout and visual design; contact limit number; exact userscript page
selectors; test strategy; how to split the work into releases.

## 15a. Build order

Plan 1 foundation and recruitment → Plan 2 stats and estimates → Plan 4 userscript →
Plan 5 war → Plan 7 travel (10b) → Plan 3 rest of the faction plan → Plan 6 company
tools (7.6). Plan 7 needs Plan 4's userscript for shop readings and the travel page
panel. Plan 1
already reads `company/applications` and the director's key, which Plan 6 builds on.

## 16. Open items for the owner

- Domain (the site uses its `workers.dev` address until one is bought).
- Ask the YATA and Prometheus owners whether Orca may read their stock feeds in a paid
  site (10b). Without it, travel starts on Orca's own readings only.
- Final prices.
