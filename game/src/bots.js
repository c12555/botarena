// Built-in deterministic bots. Every bot is a pure function of its visible
// state (see botVisibleState in duel-engine.js): same state, same bid, on
// every machine. A bot returns an integer bid or null to pass; the engine
// validates it, so a bot may bid boldly and simply lose the order if its
// bid is invalid — well-behaved bots below never bid invalidly on purpose.

import { makeRng } from './duel-engine.js';

/** Sprint: bids one point above cost. Wins volume, earns thin margins. */
export function sprintBot(state) {
  const { order, capacityLeft } = state;
  if (capacityLeft < order.size) return null;
  const bid = order.cost + 1;
  return bid <= order.ceiling ? bid : null;
}

/** Marge: bids just under the ceiling, only when the margin is fat. */
export function margeBot(state) {
  const { order, capacityLeft } = state;
  if (capacityLeft < order.size) return null;
  const bid = order.ceiling - 1;
  // Wants at least 4 points of profit, else keeps capacity for later.
  return bid - order.cost >= 4 ? bid : null;
}

/**
 * Taktik v1: adapts the margin it demands to remaining capacity and orders
 * left. Capacity-rich early: picky. Capacity-poor or late: takes anything
 * profitable before the capacity expires worthless.
 */
export function taktikV1Bot(state) {
  const { order, ordersLeft, capacityLeft } = state;
  if (capacityLeft < order.size) return null;
  const pressure = capacityLeft / Math.max(1, ordersLeft); // units per order left
  const minProfit = pressure > 1.2 ? 5 : pressure > 0.7 ? 3 : 1;
  const bid = Math.min(order.ceiling, order.cost + minProfit + 2);
  return bid - order.cost >= minProfit && bid > order.cost ? bid : null;
}

/**
 * Taktik v2: the lesson of v1 is that capacity is the scarce resource and
 * profit is bid minus cost, so v2 prices by profit per capacity unit. It
 * bids ceiling-2 only on orders paying at least 3 points of profit per unit,
 * passes everything else to keep capacity for richer orders, and spends
 * down in the last six orders before capacity expires worthless. The
 * Version comparison screen pits v1 against v2 on identical seeds.
 */
export function taktikV2Bot(state) {
  const { order, ordersLeft, capacityLeft } = state;
  if (capacityLeft < order.size) return null;
  const bid = order.ceiling - 2;
  if (bid <= order.cost) return null;
  if (ordersLeft <= 6) return bid;
  const profitPerUnit = (bid - order.cost) / order.size;
  return profitPerUnit >= 3 ? bid : null;
}

/** Zufall-fix: seeded pseudo-random margin. Deterministic per duel seed. */
export function zufallFixBot(state) {
  const { order, capacityLeft, seed, seat } = state;
  if (capacityLeft < order.size) return null;
  const rng = makeRng(`zufall:${seed}:${seat}:${order.index}`);
  if (rng() < 0.15) return null; // sometimes sits an order out
  const span = order.ceiling - order.cost;
  if (span < 1) return null;
  return order.cost + 1 + Math.floor(rng() * span);
}

/** Sniper: ignores big orders, steals small ones at cost+1. */
export function sniperBot(state) {
  const { order, capacityLeft, ordersLeft } = state;
  if (capacityLeft < order.size) return null;
  if (order.size > 2 && ordersLeft > 6) return null;
  const bid = order.cost + 1;
  return bid <= order.ceiling ? bid : null;
}

/** Wall: hoards capacity for the endgame, then bids to win everything left. */
export function wallBot(state) {
  const { order, capacityLeft, ordersLeft } = state;
  if (capacityLeft < order.size) return null;
  if (ordersLeft > 10) {
    // Early: only irresistible margins.
    const bid = order.ceiling - 1;
    return bid - order.cost >= 9 ? bid : null;
  }
  const bid = order.cost + 1;
  return bid <= order.ceiling ? bid : null;
}

/** The bot registry the UI offers. `bid` is the developer interface. */
export const BOTS = [
  { id: 'sprint', name: 'Sprint', tagline: 'Bids cost+1, wins volume', color: '#38bdf8', bid: sprintBot },
  { id: 'marge', name: 'Marge', tagline: 'Bids ceiling−1, fat margins only', color: '#f472b6', bid: margeBot },
  { id: 'taktik-v1', name: 'Taktik v1', tagline: 'Margin adapts to capacity pressure', color: '#a3e635', bid: taktikV1Bot },
  { id: 'taktik-v2', name: 'Taktik v2', tagline: 'Profit-per-unit pricing, endgame spend-down', color: '#4ade80', bid: taktikV2Bot },
  { id: 'zufall-fix', name: 'Zufall-fix', tagline: 'Seeded pseudo-random margin', color: '#fbbf24', bid: zufallFixBot },
  { id: 'sniper', name: 'Sniper', tagline: 'Steals small orders at cost+1', color: '#c084fc', bid: sniperBot },
  { id: 'wall', name: 'Wall', tagline: 'Hoards capacity, floods the endgame', color: '#fb7185', bid: wallBot },
];

export function botById(id) {
  return BOTS.find((bot) => bot.id === id) ?? BOTS[0];
}
