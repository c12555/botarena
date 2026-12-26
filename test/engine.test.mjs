// Determinism and rules tests: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateOrders, validateBid, playDuel, playHalf, duelLogHash,
  exportDuelLog, importDuelLog, canonicalJson,
  ORDERS_PER_DUEL, START_CAPACITY,
} from '../game/src/duel-engine.js';
import { BOTS, botById } from '../game/src/bots.js';

test('orders: 30 per duel, size 1-5, ceiling 8-28, cost 3/unit', () => {
  for (const seed of ['42', '7', 'hello', 2026]) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const order of orders) {
      assert.ok(order.size >= 1 && order.size <= 5, `size ${order.size}`);
      assert.ok(order.ceiling >= 8 && order.ceiling <= 28, `ceiling ${order.ceiling}`);
      assert.equal(order.cost, 3 * order.size);
    }
  }
});

test('determinism: same seed + same bots => identical log and hash', () => {
  for (const [a, b] of [['taktik-v2', 'sprint'], ['zufall-fix', 'wall'], ['marge', 'sniper']]) {
    const first = playDuel('42', botById(a), botById(b));
    const second = playDuel('42', botById(a), botById(b));
    assert.equal(canonicalJson(first), canonicalJson(second));
    assert.equal(first.hash, second.hash);
    assert.equal(first.hash, duelLogHash(first));
    assert.match(first.hash, /^[0-9a-f]{12}$/);
  }
  const other = playDuel('43', botById('taktik-v2'), botById('sprint'));
  assert.notEqual(other.hash, playDuel('42', botById('taktik-v2'), botById('sprint')).hash);
});

test('bid validity boundaries', () => {
  const order = { index: 0, size: 2, ceiling: 20, cost: 6 };
  assert.deepEqual(validateBid(null, order, 24), { valid: false, reason: 'pass' });
  assert.equal(validateBid(6, order, 24).reason, 'at-or-below-cost'); // == cost invalid
  assert.equal(validateBid(5, order, 24).reason, 'at-or-below-cost');
  assert.equal(validateBid(7, order, 24).valid, true); // cost+1 valid
  assert.equal(validateBid(20, order, 24).valid, true); // == ceiling valid
  assert.equal(validateBid(21, order, 24).reason, 'above-ceiling');
  assert.equal(validateBid(7.5, order, 24).reason, 'not-integer');
  assert.equal(validateBid(7, order, 1).reason, 'no-capacity'); // needs 2
  assert.equal(validateBid(7, order, 2).valid, true); // exactly enough
});

test('tie goes to seat 1; no valid bid goes to nobody; capacity resets', () => {
  const orders = generateOrders('42');
  const alwaysCostPlus1 = { id: 'x', name: 'X', bid: (s) => (s.capacityLeft >= s.order.size ? s.order.cost + 1 : null) };
  const half = playHalf(orders, [alwaysCostPlus1, alwaysCostPlus1], '42');
  for (const event of half.events) {
    if (event.bidValid[0] && event.bidValid[1]) {
      assert.equal(event.winnerSeat, 0);
      assert.equal(event.decidedBy, 'tie-seat-priority');
    }
  }
  const passer = { id: 'p', name: 'P', bid: () => null };
  const nobody = playHalf(orders, [passer, passer], '42');
  assert.ok(nobody.events.every((e) => e.winnerSeat === null && e.profit === 0));
  assert.deepEqual(nobody.score, [0, 0]);
  assert.deepEqual(nobody.capacityLeft, [START_CAPACITY, START_CAPACITY]);

  const log = playDuel('42', botById('sprint'), botById('wall'));
  // Second playing starts from 24 again: first event capacityAfter is 24 or 24-size.
  const firstOfHalf2 = log.halves[1].events[0];
  for (const seat of [0, 1]) {
    const expected = firstOfHalf2.winnerSeat === seat ? START_CAPACITY - firstOfHalf2.size : START_CAPACITY;
    assert.equal(firstOfHalf2.capacityAfter[seat], expected);
  }
  // Seats are swapped between playings.
  assert.deepEqual(log.halves[0].seats, ['sprint', 'wall']);
  assert.deepEqual(log.halves[1].seats, ['wall', 'sprint']);
});

test('winner earns bid - cost and spends size capacity; totals add up', () => {
  for (const a of BOTS) {
    for (const b of BOTS) {
      if (a.id === b.id) continue;
      const log = playDuel('137', a, b);
      let sumA = 0;
      let sumB = 0;
      log.halves.forEach((half) => {
        for (const event of half.events) {
          if (event.winnerSeat === null) {
            assert.equal(event.profit, 0);
            continue;
          }
          assert.equal(event.profit, event.bids[event.winnerSeat] - event.cost);
          assert.ok(event.profit > 0);
          if (half.seats[event.winnerSeat] === a.id) sumA += event.profit;
          else sumB += event.profit;
        }
      });
      assert.equal(log.totals[a.id], sumA);
      assert.equal(log.totals[b.id], sumB);
      const expectedWinner = sumA === sumB ? null : sumA > sumB ? a.id : b.id;
      assert.equal(log.winner, expectedWinner);
    }
  }
});

test('export/import round-trip verifies; tampering is rejected', () => {
  const log = playDuel('2026', botById('taktik-v1'), botById('taktik-v2'));
  const imported = importDuelLog(exportDuelLog(log));
  assert.equal(imported.hash, log.hash);
  const tampered = JSON.parse(exportDuelLog(log));
  tampered.halves[0].events[3].profit += 5;
  assert.throws(() => importDuelLog(JSON.stringify(tampered)), /Hash mismatch/);
  assert.throws(() => importDuelLog('{"nope":true}'), /Not a botarena/);
  assert.throws(() => importDuelLog('not json'), /Not JSON/);
});

test('bots never see the opponent: visible state has no opponent fields', () => {
  const seen = [];
  const spy = { id: 'spy', name: 'Spy', bid: (state) => { seen.push(Object.keys(state).sort()); return null; } };
  playDuel('42', spy, botById('sprint'));
  assert.ok(seen.length > 0);
  for (const keys of seen) {
    assert.deepEqual(keys, ['capacityLeft', 'order', 'ordersLeft', 'score', 'seat', 'seed']);
  }
});
