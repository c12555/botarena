// BotArena UI: Arena (live duel), Replay (seed + log hash, step by step),
// Leaderboard (round-robin), Version comparison, Developer (bot interface,
// duel-log export/import, custom bots). Everything renders from the pure
// engine in duel-engine.js — no network, no build step.

import {
  playDuel, explainEvent, exportDuelLog, importDuelLog, START_CAPACITY,
} from './duel-engine.js';
import { BOTS, botById } from './bots.js';

const $ = (sel, root = document) => root.querySelector(sel);
const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
if (shotMode) document.body.classList.add('shot');

const customBots = []; // developer-page bots, added to every selector
const allBots = () => [...BOTS, ...customBots];
const findBot = (id) => allBots().find((b) => b.id === id) ?? botById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function botOptions(selectedId) {
  return allBots().map((b) =>
    `<option value="${esc(b.id)}" ${b.id === selectedId ? 'selected' : ''}>${esc(b.name)} — ${esc(b.tagline)}</option>`,
  ).join('');
}

function botField(label, id, selectedId) {
  return `<div class="field"><label for="${id}">${label}</label>
    <select id="${id}">${botOptions(selectedId)}</select></div>`;
}

function seedField(id, value) {
  return `<div class="field"><label for="${id}">Seed</label>
    <input type="text" id="${id}" value="${esc(value)}" size="12" autocomplete="off"></div>`;
}

// Flatten a duel log into 60 display steps (30 orders x 2 playings), each
// carrying running totals from botA/botB point of view.
function duelSteps(log) {
  const steps = [];
  let totalA = 0;
  let totalB = 0;
  log.halves.forEach((half, halfIndex) => {
    const seatIsA = half.seats[0] === log.botA;
    for (const event of half.events) {
      const scoreA = seatIsA ? event.scoreAfter[0] : event.scoreAfter[1];
      const scoreB = seatIsA ? event.scoreAfter[1] : event.scoreAfter[0];
      const prevA = halfIndex === 0 ? 0 : log.halves[0].score[0];
      const prevB = halfIndex === 0 ? 0 : log.halves[0].score[1];
      totalA = prevA + scoreA - (halfIndex === 0 ? 0 : 0);
      totalB = prevB + scoreB;
      if (halfIndex === 1) { totalA = log.halves[0].score[0] + scoreA; totalB = log.halves[0].score[1] + scoreB; }
      steps.push({ halfIndex, half, event, totalA, totalB });
    }
  });
  return steps;
}

function eventTable(log, uptoStep) {
  const steps = duelSteps(log);
  const rows = steps.map((step, i) => {
    const { event, half } = step;
    const names = half.seats.map((id) => findBot(id).name);
    const bidCell = (seat) => {
      if (event.bids[seat] === null) return '<span class="muted">pass</span>';
      if (!event.bidValid[seat]) return `<span class="invalid-cell">${event.bids[seat]} ✗</span>`;
      return event.winnerSeat === seat ? `<span class="win-cell">${event.bids[seat]} ★</span>` : String(event.bids[seat]);
    };
    const cls = i === uptoStep ? 'current' : i > uptoStep ? 'future' : '';
    return `<tr class="${cls}">
      <td>${step.halfIndex + 1}.${event.orderIndex + 1}</td>
      <td>${'📦'.repeat(event.size)} ${event.size}</td>
      <td>${event.ceiling}</td><td>${event.cost}</td>
      <td>${esc(names[0])}: ${bidCell(0)}</td>
      <td>${esc(names[1])}: ${bidCell(1)}</td>
      <td>${event.winnerSeat === null ? '<span class="muted">nobody</span>' : esc(names[event.winnerSeat])}</td>
      <td>${event.profit || '—'}</td>
      <td>${step.totalA} : ${step.totalB}</td></tr>`;
  }).join('');
  return `<div class="scroll-x"><table>
    <thead><tr><th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>
    <th>Seat 1 bid ★=wins</th><th>Seat 2 bid</th><th>Winner</th><th>Profit</th>
    <th>Total ${esc(findBot(log.botA).name)} : ${esc(findBot(log.botB).name)}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function botCard(bot, seatLabel, score, capacity, bidHtml, isWinner) {
  return `<div class="bot-card ${isWinner ? 'winner' : ''}" style="--bot:${bot.color}">
    <span class="seat-badge">${esc(seatLabel)}</span>
    <h3><span class="dot" style="background:${bot.color}"></span>${esc(bot.name)}</h3>
    <p class="tagline">${esc(bot.tagline)}</p>
    <div class="big-score">${score} <small>points</small></div>
    <div class="meter"><div style="width:${(capacity / START_CAPACITY) * 100}%"></div></div>
    <div class="meter-label">capacity ${capacity} / ${START_CAPACITY} units</div>
    <div class="bid-chip">${bidHtml}</div>
  </div>`;
}

function bidChip(event, seat) {
  if (!event) return '<span class="muted">waiting for the first order…</span>';
  if (event.bids[seat] === null) return '🤐 passed';
  if (!event.bidValid[seat]) {
    return `bid ${event.bids[seat]} <span class="invalid">invalid — ${esc(event.bidReasons[seat].replaceAll('-', ' '))}</span>`;
  }
  return event.winnerSeat === seat
    ? `<span class="won">bid ${event.bids[seat]} ★ wins (+${event.profit})</span>`
    : `bid ${event.bids[seat]}`;
}

/* ---------------- Arena ---------------- */

const arena = { log: null, step: -1, timer: null };

function renderArena() {
  const panel = $('#panel-arena');
  const seed = params.get('seed') ?? '42';
  panel.innerHTML = `
    <div class="controls">
      ${botField('Bot A', 'arena-a', 'taktik-v2')}
      ${botField('Bot B', 'arena-b', 'sprint')}
      ${seedField('arena-seed', seed)}
      <button class="btn secondary" id="arena-random">🎲 Random seed</button>
      <button class="btn" id="arena-new">⚔ New duel</button>
    </div>
    <div id="arena-stage"></div>`;
  $('#arena-new').addEventListener('click', () => startArenaDuel());
  $('#arena-random').addEventListener('click', () => {
    $('#arena-seed').value = String(Math.floor(Math.random() * 100000));
    startArenaDuel();
  });
  for (const id of ['arena-a', 'arena-b', 'arena-seed']) {
    $('#' + id).addEventListener('change', () => startArenaDuel());
  }
  startArenaDuel(shotMode === 'arena' ? 16 : -1);
}

function startArenaDuel(atStep = -1) {
  stopArenaTimer();
  const botA = findBot($('#arena-a').value);
  const botB = findBot($('#arena-b').value);
  const seed = $('#arena-seed').value.trim() || '42';
  arena.log = playDuel(seed, botA, botB);
  arena.step = atStep;
  drawArena();
}

function stopArenaTimer() {
  if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
}

function drawArena() {
  const log = arena.log;
  const steps = duelSteps(log);
  const botA = findBot(log.botA);
  const botB = findBot(log.botB);
  const step = arena.step >= 0 ? steps[arena.step] : null;
  const finished = arena.step >= steps.length - 1;
  // Seat assignment for the current half (half 1 before the first order).
  const halfIndex = step ? step.halfIndex : 0;
  const seats = log.halves[halfIndex].seats.map(findBot);
  const event = step?.event ?? null;
  const capacityOf = (bot) => {
    if (!event) return START_CAPACITY;
    const seat = log.halves[halfIndex].seats.indexOf(bot.id);
    return event.capacityAfter[seat];
  };
  const bidOf = (bot) => {
    if (!event) return bidChip(null, 0);
    return bidChip(event, log.halves[halfIndex].seats.indexOf(bot.id));
  };
  const totalA = step ? step.totalA : 0;
  const totalB = step ? step.totalB : 0;
  const order = event ?? log.orders[0];
  const winnerBot = finished && log.winner ? findBot(log.winner) : null;

  $('#arena-stage').innerHTML = `
    <div class="half-pills">
      <span class="${halfIndex === 0 ? 'on' : ''}">Playing 1 · ${esc(botA.name)} in seat 1</span>
      <span class="${halfIndex === 1 ? 'on' : ''}">Playing 2 · seats swapped</span>
      <span>seed <b>${esc(log.seed)}</b> · log hash <b>${log.hash}</b></span>
    </div>
    <div class="order-stage">
      <div>
        <div class="order-title">${event ? `Order ${event.orderIndex + 1} of 30` : 'Ready — press play or step'}</div>
        <div class="boxes">${'📦'.repeat(order.size)}</div>
      </div>
      <div class="order-facts">
        <div><b>${order.size}</b><span>capacity units</span></div>
        <div><b>${order.ceiling}</b><span>price ceiling</span></div>
        <div><b>${order.cost}</b><span>cost (3/unit)</span></div>
        <div><b>${event ? (event.winnerSeat === null ? 'nobody' : esc(seats[event.winnerSeat].name)) : '—'}</b><span>order winner</span></div>
      </div>
    </div>
    <div class="versus">
      ${botCard(botA, halfIndex === 0 ? 'Seat 1 · wins ties' : 'Seat 2', totalA, capacityOf(botA), bidOf(botA), winnerBot?.id === botA.id)}
      <div class="vs-badge">VS</div>
      ${botCard(botB, halfIndex === 0 ? 'Seat 2' : 'Seat 1 · wins ties', totalB, capacityOf(botB), bidOf(botB), winnerBot?.id === botB.id)}
    </div>
    <div class="result-banner ${finished ? 'show' : ''} ${finished && !log.winner ? 'draw' : ''}">
      ${finished
        ? (log.winner
          ? `🏆 ${esc(winnerBot.name)} wins the duel ${log.totals[log.botA]} : ${log.totals[log.botB]} — seed ${esc(log.seed)}, log hash ${log.hash}. Replay it any time: same seed, same log.`
          : `🤝 Draw ${log.totals[log.botA]} : ${log.totals[log.botB]} — seed ${esc(log.seed)}, log hash ${log.hash}.`)
        : ''}
    </div>
    <div class="progress"><div style="width:${((arena.step + 1) / steps.length) * 100}%"></div></div>
    <div class="transport">
      <button class="btn secondary" id="arena-back" ${arena.step < 0 ? 'disabled' : ''}>⏮ Back</button>
      <button class="btn" id="arena-play">${arena.timer ? '⏸ Pause' : '▶ Play'}</button>
      <button class="btn secondary" id="arena-step" ${finished ? 'disabled' : ''}>Step ⏭</button>
      <button class="btn secondary" id="arena-finish">⏩ To the end</button>
      <span class="muted">order ${Math.max(0, arena.step + 1)} / ${steps.length} (both playings)</span>
      <span class="spacer"></span>
      <button class="btn secondary" id="arena-to-replay">⏪ Open in Replay</button>
      <button class="btn secondary" id="arena-export">⬇ Export duel log JSON</button>
    </div>
    ${eventTable(log, arena.step)}`;

  $('#arena-back').addEventListener('click', () => { stopArenaTimer(); arena.step = Math.max(-1, arena.step - 1); drawArena(); });
  $('#arena-step').addEventListener('click', () => { stopArenaTimer(); arena.step = Math.min(steps.length - 1, arena.step + 1); drawArena(); });
  $('#arena-finish').addEventListener('click', () => { stopArenaTimer(); arena.step = steps.length - 1; drawArena(); });
  $('#arena-play').addEventListener('click', () => {
    if (arena.timer) { stopArenaTimer(); drawArena(); return; }
    if (arena.step >= steps.length - 1) arena.step = -1;
    arena.timer = setInterval(() => {
      arena.step += 1;
      if (arena.step >= steps.length - 1) stopArenaTimer();
      drawArena();
    }, 650);
    drawArena();
  });
  $('#arena-to-replay').addEventListener('click', () => {
    switchTab('replay');
    $('#replay-a').value = log.botA;
    $('#replay-b').value = log.botB;
    $('#replay-seed').value = log.seed;
    loadReplay(Math.max(0, arena.step));
  });
  $('#arena-export').addEventListener('click', () => downloadLog(log));
}

function downloadLog(log) {
  const blob = new Blob([exportDuelLog(log)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-duel-${log.seed}-${log.hash}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------------- Replay ---------------- */

const replay = { log: null, step: 0 };

function renderReplay() {
  const panel = $('#panel-replay');
  panel.innerHTML = `
    <div class="controls">
      ${botField('Bot A', 'replay-a', 'taktik-v2')}
      ${botField('Bot B', 'replay-b', 'marge')}
      ${seedField('replay-seed', params.get('seed') ?? '42')}
      <button class="btn" id="replay-load">⏪ Load replay</button>
    </div>
    <div id="replay-stage"></div>`;
  $('#replay-load').addEventListener('click', () => loadReplay(0));
  loadReplay(shotMode === 'replay' ? 11 : 0);
}

function loadReplay(atStep) {
  const botA = findBot($('#replay-a').value);
  const botB = findBot($('#replay-b').value);
  const seed = $('#replay-seed').value.trim() || '42';
  replay.log = playDuel(seed, botA, botB);
  replay.step = Math.min(atStep, 59);
  drawReplay();
}

function drawReplay() {
  const log = replay.log;
  const steps = duelSteps(log);
  const step = steps[replay.step];
  const { event, half } = step;
  const seats = half.seats.map(findBot);
  const seatNames = seats.map((b) => b.name);
  $('#replay-stage').innerHTML = `
    <div class="seed-hash-banner">
      <div><span class="sh-label">Seed</span><span class="sh-value">${esc(log.seed)}</span></div>
      <div><span class="sh-label">Duel log hash</span><span class="sh-value">${log.hash}</span></div>
      <div><span class="sh-label">Final score</span>
        <span class="sh-value">${log.totals[log.botA]} : ${log.totals[log.botB]}</span></div>
    </div>
    <p class="muted">Same seed + same bots always rebuild this exact log — the hash above is
    computed from the canonical log, so an edited log fails verification on import
    (Developer page). Showing playing ${step.halfIndex + 1} of 2
    (${esc(seatNames[0])} in seat 1, wins ties), order ${event.orderIndex + 1} of 30.</p>
    <div class="order-stage">
      <div>
        <div class="order-title">Order ${event.orderIndex + 1} · ${'📦'.repeat(event.size)}</div>
        <div class="muted">size ${event.size} · ceiling ${event.ceiling} · cost ${event.cost}</div>
      </div>
      <div class="order-facts">
        <div><b>${event.bids[0] ?? 'pass'}</b><span>${esc(seatNames[0])} bid</span></div>
        <div><b>${event.bids[1] ?? 'pass'}</b><span>${esc(seatNames[1])} bid</span></div>
        <div><b>${event.winnerSeat === null ? 'nobody' : esc(seatNames[event.winnerSeat])}</b><span>winner</span></div>
        <div><b>${step.totalA} : ${step.totalB}</b><span>running total</span></div>
      </div>
    </div>
    <div class="explain">💡 ${esc(explainEvent(event, seatNames))}</div>
    <input type="range" id="replay-slider" min="0" max="59" value="${replay.step}"
      aria-label="Step through the duel">
    <div class="transport">
      <button class="btn secondary" id="replay-prev" ${replay.step === 0 ? 'disabled' : ''}>⏮ Previous order</button>
      <button class="btn secondary" id="replay-next" ${replay.step === 59 ? 'disabled' : ''}>Next order ⏭</button>
      <span class="muted">step ${replay.step + 1} / 60</span>
      <span class="spacer"></span>
      <button class="btn secondary" id="replay-export">⬇ Export this log JSON</button>
    </div>
    ${eventTable(log, replay.step)}`;
  $('#replay-slider').addEventListener('input', (e) => { replay.step = Number(e.target.value); drawReplay(); });
  $('#replay-prev').addEventListener('click', () => { replay.step = Math.max(0, replay.step - 1); drawReplay(); });
  $('#replay-next').addEventListener('click', () => { replay.step = Math.min(59, replay.step + 1); drawReplay(); });
  $('#replay-export').addEventListener('click', () => downloadLog(log));
}

/* ---------------- Leaderboard ---------------- */

const LEAGUE_SEEDS = ['11', '42', '137', '2026', '7'];

function runRoundRobin(bots, seeds) {
  const table = new Map(bots.map((b) => [b.id, {
    bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0,
  }]));
  const matrix = new Map(); // "a>b" -> {w,d,l} from a's view
  for (const a of bots) {
    for (const b of bots) {
      if (a.id === b.id) continue;
      // Both seat orders: a duel already swaps seats between playings, and
      // the ordered pair (a,b) plus (b,a) covers who starts in seat 1.
      for (const seed of seeds) {
        const log = playDuel(seed, a, b);
        const rowA = table.get(a.id);
        const rowB = table.get(b.id);
        rowA.played++; rowB.played++;
        rowA.scoreFor += log.totals[a.id];
        rowA.scoreAgainst += log.totals[b.id];
        rowB.scoreFor += log.totals[b.id];
        rowB.scoreAgainst += log.totals[a.id];
        const key = `${a.id}>${b.id}`;
        const cell = matrix.get(key) ?? { w: 0, d: 0, l: 0 };
        if (log.winner === a.id) { rowA.wins++; rowA.points += 3; rowB.losses++; cell.w++; }
        else if (log.winner === b.id) { rowB.wins++; rowB.points += 3; rowA.losses++; cell.l++; }
        else { rowA.draws++; rowB.draws++; rowA.points += 1; rowB.points += 1; cell.d++; }
        matrix.set(key, cell);
      }
    }
  }
  const rows = [...table.values()].sort((x, y) =>
    y.points - x.points || (y.scoreFor - y.scoreAgainst) - (x.scoreFor - x.scoreAgainst));
  return { rows, matrix };
}

function renderLeaderboard() {
  const panel = $('#panel-leaderboard');
  const bots = allBots();
  const { rows, matrix } = runRoundRobin(bots, LEAGUE_SEEDS);
  const body = rows.map((row, i) => `<tr>
    <td>${i === 0 ? '👑 ' : ''}<span class="dot" style="background:${row.bot.color}"></span><b>${esc(row.bot.name)}</b>
      <span class="muted">${esc(row.bot.tagline)}</span></td>
    <td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td>
    <td><b>${row.points}</b></td>
    <td>${(row.scoreFor / row.played).toFixed(1)}</td>
    <td>${row.scoreFor - row.scoreAgainst >= 0 ? '+' : ''}${row.scoreFor - row.scoreAgainst}</td>
  </tr>`).join('');
  const matrixHead = bots.map((b) => `<th>${esc(b.name)}</th>`).join('');
  const matrixBody = bots.map((a) => `<tr><td><span class="dot" style="background:${a.color}"></span>${esc(a.name)}</td>${
    bots.map((b) => {
      if (a.id === b.id) return '<td class="muted">—</td>';
      const cell = matrix.get(`${a.id}>${b.id}`);
      return `<td>${cell.w}W ${cell.d}D ${cell.l}L</td>`;
    }).join('')
  }</tr>`).join('');
  panel.innerHTML = `
    <p class="muted">Round-robin of all ${bots.length} bots: every ordered pair duels on seeds
    ${LEAGUE_SEEDS.join(', ')} (each duel plays the 30 orders twice with seats swapped, so both
    seat orders are covered). League points: win 3, draw 1, loss 0. Fully deterministic —
    reload and the table is identical.</p>
    <div class="scroll-x"><table>
      <thead><tr><th>Bot</th><th>Duels</th><th>W</th><th>D</th><th>L</th>
      <th>League points</th><th>Avg score</th><th>Score diff</th></tr></thead>
      <tbody>${body}</tbody></table></div>
    <h3>Head-to-head (row bot as challenger, ${LEAGUE_SEEDS.length} seeds)</h3>
    <div class="scroll-x"><table>
      <thead><tr><th></th>${matrixHead}</tr></thead><tbody>${matrixBody}</tbody></table></div>`;
}

/* ---------------- Version comparison ---------------- */

const COMPARE_SEEDS = ['11', '42', '137', '2026', '7'];

function renderCompare() {
  const panel = $('#panel-compare');
  panel.innerHTML = `
    <div class="controls">
      ${botField('Version X', 'compare-x', 'taktik-v1')}
      ${botField('Version Y', 'compare-y', 'taktik-v2')}
      <button class="btn" id="compare-run">🧬 Compare versions</button>
    </div>
    <div id="compare-stage"></div>`;
  $('#compare-run').addEventListener('click', drawCompare);
  drawCompare();
}

function drawCompare() {
  const botX = findBot($('#compare-x').value);
  const botY = findBot($('#compare-y').value);
  // Same three opponents for both versions: the first three registry bots
  // that are neither X nor Y (stable, so comparisons are reproducible).
  const opponents = BOTS.filter((b) => b.id !== botX.id && b.id !== botY.id).slice(0, 3);
  let totalX = 0;
  let totalY = 0;
  let winsX = 0;
  let winsY = 0;
  const changedOrders = [];
  const rows = opponents.map((opponent) => {
    let scoreX = 0;
    let scoreY = 0;
    let oppVsX = 0;
    let oppVsY = 0;
    for (const seed of COMPARE_SEEDS) {
      const logX = playDuel(seed, botX, opponent);
      const logY = playDuel(seed, botY, opponent);
      scoreX += logX.totals[botX.id];
      scoreY += logY.totals[botY.id];
      oppVsX += logX.totals[opponent.id];
      oppVsY += logY.totals[opponent.id];
      if (logX.winner === botX.id) winsX++;
      if (logY.winner === botY.id) winsY++;
      // Orders whose outcome changed between the two versions, same seed:
      // compare the version bot's profit order by order in both playings.
      for (let half = 0; half < 2; half++) {
        for (let i = 0; i < 30; i++) {
          const ex = logX.halves[half].events[i];
          const ey = logY.halves[half].events[i];
          const seatX = logX.halves[half].seats.indexOf(botX.id);
          const seatY = logY.halves[half].seats.indexOf(botY.id);
          const profitX = ex.winnerSeat === seatX ? ex.profit : 0;
          const profitY = ey.winnerSeat === seatY ? ey.profit : 0;
          if (profitX !== profitY && changedOrders.length < 14) {
            changedOrders.push({
              opponent: opponent.name, seed, half: half + 1, order: i + 1,
              size: ex.size, ceiling: ex.ceiling,
              bidX: ex.bids[seatX], bidY: ey.bids[seatY], profitX, profitY,
            });
          }
        }
      }
    }
    totalX += scoreX;
    totalY += scoreY;
    const delta = scoreY - scoreX;
    return `<tr>
      <td><span class="dot" style="background:${opponent.color}"></span>${esc(opponent.name)}</td>
      <td>${scoreX} <span class="muted">(opp ${oppVsX})</span></td>
      <td>${scoreY} <span class="muted">(opp ${oppVsY})</span></td>
      <td class="${delta > 0 ? 'delta-pos' : delta < 0 ? 'delta-neg' : ''}">${delta > 0 ? '+' : ''}${delta}</td>
    </tr>`;
  }).join('');
  const totalDelta = totalY - totalX;
  const changedRows = changedOrders.map((c) => `<tr>
    <td>${esc(c.opponent)}</td><td>${esc(c.seed)}</td><td>${c.half}.${c.order}</td>
    <td>${c.size} / ${c.ceiling}</td>
    <td>${c.bidX ?? 'pass'} → +${c.profitX}</td>
    <td>${c.bidY ?? 'pass'} → +${c.profitY}</td>
    <td class="${c.profitY > c.profitX ? 'delta-pos' : 'delta-neg'}">${c.profitY - c.profitX > 0 ? '+' : ''}${c.profitY - c.profitX}</td>
  </tr>`).join('');
  $('#compare-stage').innerHTML = `
    <p class="muted">${esc(botX.name)} vs ${esc(botY.name)} against the same three opponents
    (${opponents.map((o) => esc(o.name)).join(', ')}) on the same seeds
    (${COMPARE_SEEDS.join(', ')}). Identical order sequences — every point of difference
    comes from the version change, nothing else.</p>
    <div class="kpi-row">
      <div class="kpi"><b>${totalX}</b><span>${esc(botX.name)} total · ${winsX} duel wins</span></div>
      <div class="kpi"><b>${totalY}</b><span>${esc(botY.name)} total · ${winsY} duel wins</span></div>
      <div class="kpi"><b class="${totalDelta > 0 ? 'delta-pos' : totalDelta < 0 ? 'delta-neg' : ''}">${totalDelta > 0 ? '+' : ''}${totalDelta}</b>
        <span>version delta (Y − X)</span></div>
    </div>
    <div class="scroll-x"><table>
      <thead><tr><th>Opponent</th><th>${esc(botX.name)} score</th><th>${esc(botY.name)} score</th><th>Delta</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <h3>Orders where the result changed (first ${changedOrders.length})</h3>
    <div class="scroll-x"><table>
      <thead><tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size / ceiling</th>
      <th>${esc(botX.name)} bid → profit</th><th>${esc(botY.name)} bid → profit</th><th>Δ profit</th></tr></thead>
      <tbody>${changedRows || '<tr><td colspan="7" class="muted">No order changed — the versions bid identically on these seeds.</td></tr>'}</tbody>
    </table></div>`;
}

/* ---------------- Developer ---------------- */

function renderDeveloper() {
  const panel = $('#panel-developer');
  panel.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h3>🤖 The bot interface</h3>
        <p>A bot is a JavaScript function. It receives the visible state and returns
        an integer bid, or <code>null</code> to pass. Bids are sealed: the state never
        contains the other bot's bid, capacity or score.</p>
        <pre class="code">function myBot(state) {
  // state.order        { index, size, ceiling, cost }
  // state.ordersLeft   orders remaining, incl. this one
  // state.capacityLeft your remaining capacity units
  // state.score        your score in this playing
  // state.seed         duel seed (stay deterministic!)
  // state.seat         0 = seat 1 (wins ties), 1 = seat 2
  const { order, capacityLeft } = state;
  if (capacityLeft &lt; order.size) return null;
  const bid = order.cost + 2;      // cost = 3 × size
  return bid &lt;= order.ceiling ? bid : null;
}</pre>
        <p class="muted">Validity: integer, above cost, at or below the ceiling, and
        enough capacity left. Lowest valid bid wins; equal bids go to seat 1;
        no valid bid, nobody gets the order. The winner earns bid − cost and
        spends <code>size</code> capacity. 30 orders, played twice with seats
        swapped, capacity reset to 24.</p>
        <h3>✍️ Try your own bot</h3>
        <div class="field"><label for="dev-bot-name">Bot name</label>
          <input type="text" id="dev-bot-name" value="MyBot"></div>
        <textarea class="code" id="dev-bot-code" rows="9">function bid(state) {
  const { order, capacityLeft, ordersLeft } = state;
  if (capacityLeft &lt; order.size) return null;
  const urgency = ordersLeft &lt;= 5 ? 1 : 3;
  const offer = order.cost + urgency;
  return offer &lt;= order.ceiling ? offer : null;
}</textarea>
        <p><button class="btn" id="dev-add-bot">Add bot to every selector</button>
        <span id="dev-bot-status" class="muted"></span></p>
      </div>
      <div class="card">
        <h3>🧾 Duel log export / import</h3>
        <p>Every duel produces a JSON log: seed, bots, the 30 orders, both playings
        event by event, totals, and a short hash of the canonical log. Export it,
        share it, re-import it anywhere — import re-verifies the hash and replays
        every event against the rules, so an edited log is rejected.</p>
        <div class="controls">
          ${botField('Bot A', 'dev-a', 'taktik-v2')}
          ${botField('Bot B', 'dev-b', 'wall')}
          ${seedField('dev-seed', '42')}
          <button class="btn" id="dev-export">⬇ Export log</button>
        </div>
        <div class="field"><label for="dev-import-text">Import a duel log (paste JSON)</label>
          <textarea class="code" id="dev-import-text" rows="8"
            placeholder='{"format":"botarena-duel-log", …}'></textarea></div>
        <p><button class="btn secondary" id="dev-import">Verify &amp; load in Replay</button>
        <span id="dev-import-status" class="muted"></span></p>
        <h3>📁 Source layout</h3>
        <pre class="code">game/index.html        this page, no network requests
game/src/duel-engine.js  rules, seeded orders, log hash,
                         exportDuelLog / importDuelLog
game/src/bots.js         the built-in deterministic bots
game/src/app.js          Arena / Replay / Leaderboard /
                         Compare / Developer screens
main.ts                  copies game/ + screenshots/ to
                         /output and writes dossier.json</pre>
      </div>
    </div>`;
  $('#dev-export').addEventListener('click', () => {
    const log = playDuel($('#dev-seed').value.trim() || '42', findBot($('#dev-a').value), findBot($('#dev-b').value));
    downloadLog(log);
  });
  $('#dev-import').addEventListener('click', () => {
    const status = $('#dev-import-status');
    try {
      const log = importDuelLog($('#dev-import-text').value);
      status.textContent = `✅ Verified: seed ${log.seed}, hash ${log.hash}, ` +
        `${log.totals[log.botA]} : ${log.totals[log.botB]}. Opening in Replay…`;
      switchTab('replay');
      if (allBots().some((b) => b.id === log.botA)) $('#replay-a').value = log.botA;
      if (allBots().some((b) => b.id === log.botB)) $('#replay-b').value = log.botB;
      $('#replay-seed').value = log.seed;
      replay.log = log;
      replay.step = 0;
      drawReplay();
    } catch (err) {
      status.textContent = `❌ ${err.message}`;
    }
  });
  $('#dev-add-bot').addEventListener('click', () => {
    const status = $('#dev-bot-status');
    const name = $('#dev-bot-name').value.trim() || 'MyBot';
    try {
      // Developer-supplied bot code, run locally in this page only.
      const factory = new Function(`${$('#dev-bot-code').value}\nreturn bid;`);
      const bid = factory();
      if (typeof bid !== 'function') throw new Error('Define function bid(state) { … }');
      const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${customBots.length + 1}`;
      customBots.push({ id, name, tagline: 'your custom bot', color: '#e879f9', bid });
      status.textContent = `✅ ${name} added — pick it in Arena, Replay, Compare or the leaderboard (reload that tab).`;
      renderArena(); renderReplay(); renderLeaderboard(); renderCompare();
    } catch (err) {
      status.textContent = `❌ ${err.message}`;
    }
  });
}

/* ---------------- Tabs & boot ---------------- */

function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

renderArena();
renderReplay();
renderLeaderboard();
renderCompare();
renderDeveloper();
if (shotMode && ['arena', 'replay', 'leaderboard', 'compare', 'developer'].includes(shotMode)) {
  switchTab(shotMode);
}
