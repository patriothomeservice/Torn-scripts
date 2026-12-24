# Mug Desk

A personal mugging helper for Torn. One file, `mug-desk.user.js`, for Torn PDA and for Tampermonkey on a computer.

- **Top traders.** This week's top 100 bazaar sellers, from Torn's own bazaar directory, are added by themselves and renewed once a day. Filter them by who is free, in hospital, or traded lately. You get an alert when one goes into hospital, is about to leave, or leaves early.
- **Your own targets.** Add up to 20 more players with a note. See whether they are online, idle, offline, in hospital or travelling, with a live hospital countdown and Attack and Profile links. You get an alert 15 seconds before a target leaves hospital, and when a target's status changes.
- **Trades.** Each player's trade and bazaar sales count from Torn, which is a day behind. With a free Torn Exchange key, also how long ago they last traded there, with an alert.
- **Item Market.** On the Item Market page, listings worth more than your limit ($50,000,000 to start) are highlighted, and each named seller gets a **Watch seller** button.
- **Calculator.** Estimates what a mug would pay from the target's cash, your Masterful Looting merits, your Plunder weapon and any other bonus.
- **Mug log.** Records target, amount, energy and where you found them, with totals for today and this week.

It never attacks, clicks, buys or loads a page for you.

## Install

**Tampermonkey:** open <https://raw.githubusercontent.com/patriothomeservice/Torn-scripts/main/mug-desk.user.js> and press Install. This link works once the script is on the `main` branch.

**Torn PDA:** open Settings, then Advanced browser settings, then Manage scripts. Add a script from the same address, or paste the file in. Menu names can differ between app versions.

Then open Torn and tap the **Mugs** button on the left edge. You can drag it to either side.

## Your API key

A **Public** key is enough. In Torn PDA the script uses the key already in the app unless you save another one.

| | |
|---|---|
| Data storage | Only on this device, until you delete it |
| Data sharing | Nobody |
| Purpose of use | Competitive advantage: status, hospital timers and daily trade counts of players you add and of the week's top bazaar sellers |
| Key storage and sharing | Your Torn key is stored on this device and sent only to api.torn.com. A Torn Exchange key goes only to tornexchange.com |
| Key access level | Public: `user/{id}/profile`, `user/{id}/personalstats`, `user/timestamp`, `market/bazaar` (directory) |

The script makes at most 40 calls in any 60 seconds on each device, shared between your open tabs. Torn allows 100 per player in total, so a phone and a computer running it together, plus any other scripts you use, all count toward the same 100.

## Top traders

- **How they are picked.** Torn has no official ranking of traders. The list takes the week's highest-earning bazaars first, then the busiest by customers. If Torn lists fewer than 100, the script says how many it found.
- **Your own targets are separate** and are never changed by the daily renewal. Adding a trader yourself, with a note, moves them to your own targets. Anyone you remove, from either list, is not added again as a top trader.
- **The list renews once a day**, but never while you are looking at it. If Torn does not give a new list, the old one stays, the script says so, and it tries again within the hour. If only one of Torn's categories is missing, it uses the rest and tries again the next day.
- **Checking all of them takes about 3 minutes**, because of the call limit. Your own targets always go first. With many of your own on a short Auto setting, top traders are checked less often, and the script says how often. Past 15 minutes apart, it can miss one going into hospital or leaving early.
- Settings can switch off the list, or only the alerts about hospital. Alerts about trades have their own switch.

## Knowing when they trade

**Torn does not say when another player trades.** It made those counts private in 2019, "to prevent scripted mug stalking", and has shared them since late 2024 only as daily counts. So "14 trades since 23 Dec" is the best Torn itself gives, and no script can get more from it. The script reads each count once a day, from 01:00 Torn time. That takes a few minutes, or up to half an hour on a short Auto setting.

**Torn Exchange does**, for traders who use it, through its [public API](https://tornexchange.com/api/). To switch it on, sign in at tornexchange.com, copy the **TE API key** from your profile page, and save it under Settings, Torn Exchange. It is not your Torn key.

- The script makes one call every 5 minutes there (their limit is 10 a minute), so a trade shows up to 10 minutes late.
- It covers only players who make receipts on Torn Exchange. Settings says how many on your list do.
- Torn Exchange traders buy items. Right after a trade, the seller has the cash and the trader has just spent some.

**TornW3B is not used.** Its [terms](https://weav3r.dev/terms-of-service) say it "is not to be used by mugbots". That would need its owner's permission.

## Good to know

- **Automatic checks** run every 5 minutes unless you change Auto, and only while the Torn tab is showing. If you changed any setting in version 1.0.0, Auto stays as it was there, which was off unless you turned it on. Top traders are checked at most every 5 minutes, and once more when their hospital timer ends. The 15-second warning needs no check, but if a target uses medical items or is revived, only a new check will show it.
- **Status changes** are noticed by comparing two checks. Going online, idle or offline is announced, also for targets in hospital or travelling, but only if the checks were less than 15 minutes apart, and other changes only if they were less than 12 hours apart.
- **Background tabs on a computer** still warn 15 seconds ahead. If the browser or Torn blocks the small timer this needs, the warning comes up to 75 seconds ahead instead and says how long is left. **On a phone** nothing runs while Torn is in the background, so an alert about one of your own targets waits until you return, for up to an hour after the release. For a top trader it is dropped after a minute, because there can be so many.
- **Sound needs one tap.** Browsers block sound until you touch the page, and Torn loads a new page often. Settings has a Test sound button. On-screen alerts work without it.
- **Alerts sit at the bottom of the screen**, away from Torn's menu. Taps pass through them, except on their own buttons. Up to three show at once, or one or two on a short screen. Any others wait their turn in the line above.
- **On the attack page** the Mugs button sits at the bottom of the page instead of floating, so it cannot cover the attack buttons. Alerts there appear at the top of the screen, have no buttons and let every tap through.
- **Anonymous sellers** cannot be watched, because Torn does not show who they are.
- **If Torn's storage on your device is full**, the script says so and stops automatic checks rather than losing track of its limits. Make room by deleting data kept by other Torn scripts. In Torn PDA, deleting old mugs helps too, but clearing all of Torn's browser data would also erase your targets, mug log and settings.
- **Days and weeks** follow Torn time (TCT). Weeks start on Monday.
- **Log failed attempts as 0** so that dollars per energy stays accurate.

## How the estimate works

`cash x (5% to 10%) x (1 + 5% per Masterful Looting merit + Plunder % + other %)`, then 75% less if the target works at a 7-star Clothing Store. With 10 merits that is 7.5% to 15%. With 10 merits and 50% Plunder it is 10% to 20%.

These figures come from the [Torn wiki on mugging](https://wiki.torn.com/wiki/Mug) and [merits](https://wiki.torn.com/wiki/Merit), read through search results because the wiki blocks automated visits. Adding other bonuses the same way is an assumption. Compare a few logged mugs with the estimate before relying on it.

## Rules

The script uses Torn's official API with your own key, the page you already have open and, only if you add a key for it, Torn Exchange's public API. It does not read Torn's live market feed, does not contact any other site, and does not alert you about listings. (In January 2026 players were reported to have been jailed for mug bots that read the live Item Market feed.) It has not been reviewed or approved by Torn staff, so check the [API terms](https://www.torn.com/api.html) and the current scripting rules yourself.

## Tests

```
cd mug-desk
npm test        # logic, safety and Torn PDA checks
npm run ui      # the real script in a browser, on pretend Torn pages (needs Playwright)
```

The browser check uses pretend pages. The pretend Item Market copies the structure of a captured page, but **the script has not been run on Torn itself, with a real Torn or Torn Exchange key, or on a real reply from Torn's bazaar directory.** If nothing is highlighted there, open Settings in the script: it says how many listings it could read on the page. If it says none while listings are showing, Torn's page layout is different from what the script expects.
