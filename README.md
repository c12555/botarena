# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/c12555/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/c12555/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Built for the [make.fun bounty](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b).

Two bot strategies bid sealed on delivery orders. Watch the duel live, replay
a loss order by order from its seed, rank every bot in a round-robin, and
compare two versions of your bot on identical tasks. Same seed + same bots
always produce the identical duel log — the replay screen shows the seed and
the log hash in large type so anyone can verify it.

## Open the app

No build step, no network requests. Serve `game/` with any static server:

```sh
node serve.ts          # then open http://localhost:8080
```

(`game/index.html` is the root page; ES modules need HTTP, so double-clicking
the file will not load them in Chrome.)

## The duel rules

- A duel has exactly **30 delivery orders**. Each order needs **1–5 capacity
  units** and pays at most **8–28 points** (its price ceiling).
- Each bot starts each playing with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity. Each submits one hidden integer bid, or passes.
- A bid is valid only if it is **above the bot's cost (3 points per capacity
  unit)**, **not above the ceiling**, and the bot has enough capacity left.
- The **lowest valid bid wins** the order. On equal bids the fixed seat
  priority decides: **seat 1 wins ties** (shown in the UI).
- The winner spends the capacity and earns **its own bid minus its cost**.
- An order with no valid bid goes to nobody.
- Every order sequence is played **twice with the seats swapped** (capacity
  resets to 24). The higher total score wins the duel; equal totals draw.

## Screens

- **Arena** — pick bot A, bot B and a seed; play, pause, step forward and
  back through both playings with both bids, the winner, remaining capacity
  and the running score visible, plus the full 60-order table.
- **Replay** — load any duel by seed and step through it; every order carries
  a one-line explanation of why it was won or lost, with the seed and the
  duel-log hash at the top.
- **Leaderboard** — round-robin of all built-in bots: every ordered pair
  duels on five fixed seeds (both seat orders covered), wins/draws/losses,
  league points (3/1/0), average score, and a head-to-head matrix.
- **Version comparison** — version X vs version Y against the same three
  opponents on the same seeds: totals, the delta, and the orders whose
  outcome changed between versions.
- **Developer** — the bot interface, a paste-your-own-bot box that adds your
  bot to every selector, and duel-log JSON export/import (import re-verifies
  the hash and replays every event against the rules; edited logs are
  rejected).

## Built-in bots

All deterministic pure functions of their visible state:

| Bot | Strategy |
| --- | --- |
| Sprint | Bids cost+1, wins volume |
| Marge | Bids ceiling−1, fat margins only |
| Taktik v1 | Margin adapts to capacity pressure |
| Taktik v2 | Profit-per-unit pricing, endgame spend-down |
| Zufall-fix | Seeded pseudo-random margin |
| Sniper | Steals small orders at cost+1 |
| Wall | Hoards capacity, floods the endgame |

## The bot interface

A bot is a JavaScript function (or module) that receives the visible state
and returns a bid or pass:

```js
function myBot(state) {
  // state.order        { index, size, ceiling, cost }
  // state.ordersLeft   orders remaining, including this one
  // state.capacityLeft your remaining capacity units
  // state.score        your score in this playing
  // state.seed         duel seed (stay deterministic!)
  // state.seat         0 = seat 1 (wins ties), 1 = seat 2
  const { order, capacityLeft } = state;
  if (capacityLeft < order.size) return null; // pass
  const bid = order.cost + 2;                 // cost = 3 × size
  return bid <= order.ceiling ? bid : null;
}
```

Bids are sealed: the state never contains the other bot's bid, capacity or
score. To add a bot permanently, append it to `BOTS` in `game/src/bots.js`
with `{ id, name, tagline, color, bid }`; to try one quickly, paste it into
the Developer page.

## Duel log format

Export produces JSON: `format`, `version`, `seed`, `botA`, `botB`,
`tiePrioritySeat`, the 30 `orders`, both `halves` (seats + per-order events
with bids, validity, winner, profit, capacity/score after), `totals`,
`winner`, and `hash` — a 12-hex-char digest of the canonical log. Import
(`importDuelLog` in `game/src/duel-engine.js`) recomputes the hash and
replay-verifies every event before accepting.

## Layout

```
game/index.html          the page (no network requests)
game/src/duel-engine.js  rules, seeded orders, log hash, export/import
game/src/bots.js         the built-in deterministic bots
game/src/app.js          Arena / Replay / Leaderboard / Compare / Developer
game/src/styles.css      styling
main.ts                  copies game/ + screenshots/ to /output,
                         writes dossier.json via vendor/makefun-game.ts
serve.ts                 local static server for game/
test/engine.test.mjs     determinism + rules tests: node --test test/engine.test.mjs
screenshots/             1-arena, 2-replay, 3-leaderboard, 4-compare
```

## Handing in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

writes `out/game/`, `out/screenshots/` and `out/dossier.json`. In the grader,
`node /bot/main.ts` writes the same to `/output`.
