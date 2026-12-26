// BotArena duel engine: deterministic sealed-bid delivery-order duels.
// Rules (the sponsor's brief, exactly): a duel is 30 delivery orders; each order
// needs 1-5 capacity units and pays at most 8-28 points (its price ceiling).
// Each bot starts each playing with 24 capacity units. On every order both bots
// see the order size, the price ceiling and their own remaining capacity, and
// each submits one hidden integer bid, or passes. A bid is valid only if it is
// above the bot's cost (3 points per capacity unit), not above the ceiling,
// and the bot has enough capacity left. The lowest valid bid wins the order;
// on equal bids the fixed seat priority decides (seat 1, shown in the UI).
// The winner spends the capacity and earns its own bid minus its cost. An
// order with no valid bid goes to nobody. Every order sequence is played twice
// with the seats swapped (capacity resets to 24 for the second playing); the
// higher total score wins the duel, equal totals are a draw.
// Same seed + same two bots => byte-identical duel log (see duelLogHash).

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_ORDER_SIZE = 1;
export const MAX_ORDER_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;
export const TIE_PRIORITY_SEAT = 0; // seat 1 wins equal bids, in both playings

/** Hash any seed (number or string) to a uint32, deterministically. */
export function seedToUint32(seed) {
  const text = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Final avalanche so nearby seeds give unrelated streams.
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32: small fast seeded PRNG, identical in every JS engine. */
export function makeRng(seed) {
  let a = seedToUint32(seed);
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 orders of a duel, generated from the seed alone. */
export function generateOrders(seed) {
  const rng = makeRng(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = MIN_ORDER_SIZE + Math.floor(rng() * (MAX_ORDER_SIZE - MIN_ORDER_SIZE + 1));
    const ceiling = MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1));
    orders.push({ index: i, size, ceiling, cost: COST_PER_UNIT * size });
  }
  return orders;
}

/**
 * Why a bid does or does not count. Returns { valid, reason } where reason is
 * a stable machine-readable code the UI turns into an explanation.
 */
export function validateBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return { valid: false, reason: 'pass' };
  if (!Number.isInteger(bid)) return { valid: false, reason: 'not-integer' };
  if (capacityLeft < order.size) return { valid: false, reason: 'no-capacity' };
  if (bid <= order.cost) return { valid: false, reason: 'at-or-below-cost' };
  if (bid > order.ceiling) return { valid: false, reason: 'above-ceiling' };
  return { valid: true, reason: 'valid' };
}

/**
 * The visible state a bot receives (the developer interface):
 *   state.order          { index, size, ceiling, cost } of the current order
 *   state.ordersLeft     orders remaining including this one
 *   state.capacityLeft   the bot's own remaining capacity units
 *   state.score          the bot's own score so far in this playing
 *   state.seed           the duel seed (so seeded bots stay deterministic)
 *   state.seat           0 or 1, the seat the bot occupies in this playing
 * A bot returns an integer bid, or null to pass. It never sees the other
 * bot's bid, capacity or score: bids are sealed.
 */
export function botVisibleState(order, ordersLeft, capacityLeft, score, seed, seat) {
  return {
    order: { index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost },
    ordersLeft,
    capacityLeft,
    score,
    seed,
    seat,
  };
}

/**
 * One playing of the order sequence. seatBots[0] sits in seat 1 (tie
 * priority), seatBots[1] in seat 2. Returns every event plus final totals.
 */
export function playHalf(orders, seatBots, seed) {
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const events = [];
  for (const order of orders) {
    const ordersLeft = orders.length - order.index;
    const bids = seatBots.map((bot, seat) => {
      const state = botVisibleState(order, ordersLeft, capacity[seat], score[seat], seed, seat);
      let bid;
      try {
        bid = bot.bid(state);
      } catch {
        bid = null; // a crashing bot passes; the duel stays deterministic
      }
      return bid === undefined ? null : bid;
    });
    const verdicts = bids.map((bid, seat) => validateBid(bid, order, capacity[seat]));
    let winnerSeat = null;
    let decidedBy = 'no-valid-bid';
    const validSeats = [0, 1].filter((seat) => verdicts[seat].valid);
    if (validSeats.length === 1) {
      winnerSeat = validSeats[0];
      decidedBy = 'only-valid-bid';
    } else if (validSeats.length === 2) {
      if (bids[0] === bids[1]) {
        winnerSeat = TIE_PRIORITY_SEAT;
        decidedBy = 'tie-seat-priority';
      } else {
        winnerSeat = bids[0] < bids[1] ? 0 : 1;
        decidedBy = 'lowest-bid';
      }
    }
    let profit = 0;
    if (winnerSeat !== null) {
      profit = bids[winnerSeat] - order.cost;
      capacity[winnerSeat] -= order.size;
      score[winnerSeat] += profit;
    }
    events.push({
      orderIndex: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      bids,
      bidValid: verdicts.map((v) => v.valid),
      bidReasons: verdicts.map((v) => v.reason),
      winnerSeat,
      decidedBy,
      profit,
      capacityAfter: [...capacity],
      scoreAfter: [...score],
    });
  }
  return { events, score, capacityLeft: capacity };
}

/**
 * A full duel: the same 30 orders played twice, seats swapped, capacity
 * reset. botA and botB are bot objects { id, name, bid(state) }.
 * Totals are reported from botA's and botB's point of view.
 */
export function playDuel(seed, botA, botB) {
  const orders = generateOrders(seed);
  const half1 = playHalf(orders, [botA, botB], seed); // A in seat 1
  const half2 = playHalf(orders, [botB, botA], seed); // seats swapped
  const totalA = half1.score[0] + half2.score[1];
  const totalB = half1.score[1] + half2.score[0];
  const log = {
    format: 'botarena-duel-log',
    version: 1,
    seed: String(seed),
    botA: botA.id,
    botB: botB.id,
    tiePrioritySeat: TIE_PRIORITY_SEAT,
    orders,
    halves: [
      { seats: [botA.id, botB.id], events: half1.events, score: half1.score },
      { seats: [botB.id, botA.id], events: half2.events, score: half2.score },
    ],
    totals: { [botA.id]: totalA, [botB.id]: totalB },
    winner: totalA === totalB ? null : totalA > totalB ? botA.id : botB.id,
  };
  log.hash = duelLogHash(log);
  return log;
}

/** Canonical JSON: sorted keys, no whitespace. The hash input. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** Short hash of a duel log (its `hash` field excluded), 12 hex chars. */
export function duelLogHash(log) {
  const { hash, ...rest } = log;
  const text = canonicalJson(rest);
  // cyrb53, two lanes for a 12-hex-char digest.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hi = (h2 >>> 0).toString(16).padStart(8, '0');
  const lo = (h1 >>> 0).toString(16).padStart(4, '0');
  return (hi + lo).slice(0, 12);
}

/** Export a duel log as pretty JSON text (Developer page download). */
export function exportDuelLog(log) {
  return JSON.stringify(log, null, 2);
}

/**
 * Import and verify a duel log: shape checks, hash recomputation, and a full
 * replay check that the recorded events obey the rules. Throws on any
 * mismatch; returns the log when it is sound.
 */
export function importDuelLog(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('Not JSON.');
  }
  if (!log || log.format !== 'botarena-duel-log' || log.version !== 1) {
    throw new Error('Not a botarena-duel-log v1 file.');
  }
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) {
    throw new Error(`A duel log holds exactly ${ORDERS_PER_DUEL} orders.`);
  }
  if (!Array.isArray(log.halves) || log.halves.length !== 2) {
    throw new Error('A duel log holds exactly two playings.');
  }
  if (duelLogHash(log) !== log.hash) {
    throw new Error('Hash mismatch: the log was edited after the duel.');
  }
  // Replay-verify each half from its recorded bids.
  for (const half of log.halves) {
    const capacity = [START_CAPACITY, START_CAPACITY];
    const score = [0, 0];
    for (const event of half.events) {
      const order = log.orders[event.orderIndex];
      if (!order || order.size !== event.size || order.ceiling !== event.ceiling) {
        throw new Error(`Order ${event.orderIndex} does not match the order list.`);
      }
      const verdicts = event.bids.map((bid, seat) => validateBid(bid, order, capacity[seat]));
      if (verdicts.some((v, seat) => v.valid !== event.bidValid[seat])) {
        throw new Error(`Order ${event.orderIndex}: recorded bid validity is wrong.`);
      }
      let winnerSeat = null;
      const validSeats = [0, 1].filter((seat) => verdicts[seat].valid);
      if (validSeats.length === 1) winnerSeat = validSeats[0];
      else if (validSeats.length === 2) {
        winnerSeat = event.bids[0] === event.bids[1] ? TIE_PRIORITY_SEAT : event.bids[0] < event.bids[1] ? 0 : 1;
      }
      if (winnerSeat !== event.winnerSeat) {
        throw new Error(`Order ${event.orderIndex}: recorded winner is wrong.`);
      }
      if (winnerSeat !== null) {
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += event.bids[winnerSeat] - order.cost;
      }
      if (capacity[0] !== event.capacityAfter[0] || capacity[1] !== event.capacityAfter[1] ||
          score[0] !== event.scoreAfter[0] || score[1] !== event.scoreAfter[1]) {
        throw new Error(`Order ${event.orderIndex}: recorded capacity/score is wrong.`);
      }
    }
    if (score[0] !== half.score[0] || score[1] !== half.score[1]) {
      throw new Error('A playing total does not match its events.');
    }
  }
  return log;
}

/** One-line explanation of why an order was won or lost (Replay screen). */
export function explainEvent(event, seatNames) {
  const [name1, name2] = seatNames;
  const bidText = (seat) => {
    if (event.bids[seat] === null) return `${seatNames[seat]} passed`;
    if (!event.bidValid[seat]) return `${seatNames[seat]} bid ${event.bids[seat]} (invalid: ${reasonText(event.bidReasons[seat], event)})`;
    return `${seatNames[seat]} bid ${event.bids[seat]}`;
  };
  if (event.winnerSeat === null) {
    return `No valid bid — order goes to nobody. ${bidText(0)}; ${bidText(1)}. Cost is ${event.cost}, ceiling ${event.ceiling}.`;
  }
  const winner = seatNames[event.winnerSeat];
  const how = {
    'lowest-bid': `lowest valid bid wins`,
    'only-valid-bid': `the only valid bid`,
    'tie-seat-priority': `equal bids — seat 1 priority decides`,
  }[event.decidedBy];
  return `${winner} wins by ${how}: ${bidText(0)}; ${bidText(1)}. ` +
    `Profit ${event.bids[event.winnerSeat]} − cost ${event.cost} = ${event.profit}, capacity −${event.size}.`;
}

export function reasonText(reason, event) {
  return {
    pass: 'passed',
    'not-integer': 'bids must be integers',
    'no-capacity': `needs ${event.size} capacity`,
    'at-or-below-cost': `not above cost ${event.cost}`,
    'above-ceiling': `above ceiling ${event.ceiling}`,
    valid: 'valid',
  }[reason] ?? reason;
}
