// Gate 3: Duplicate Seat-Swapped AI Calibration (L1 -> L6 Monotonicity & Latency P95)
// Usage: node tools/calibrate-levels.mjs [--deals 80]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const G = require('../gin-core.js');
const A = require('../gin-ai.js');

const dealsArgIdx = process.argv.indexOf('--deals');
const NUM_DEALS = dealsArgIdx !== -1 && process.argv[dealsArgIdx + 1]
  ? Math.max(20, Number(process.argv[dealsArgIdx + 1]))
  : 80;

const latencies = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
let illegalCount = 0;
let missedGin = 0;

function p95(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

function playSingle(seed, lv0, lv1, dealer) {
  let st = G.createGame({ rules: G.DEFAULT_RULES, seed, dealer });
  let steps = 0;
  while (st.phase !== 'ended' && steps < 180) {
    const seat = st.turn;
    const lv = seat === 0 ? lv0 : lv1;
    const vis = G.getVisibleState(st, seat);
    const legal = G.getLegalActions(st, seat);
    const t0 = performance.now();
    const act = A.chooseAction(vis, lv, { seed: seed * 17 + steps * 3 });
    const dt = performance.now() - t0;
    latencies[lv].push(dt);

    const ok = legal.some(a => a.type === act?.type && (a.card == null || a.card === act.card));
    if (!ok) {
      illegalCount++;
      throw new Error(`Illegal move by L${lv}: ${JSON.stringify(act)}`);
    }
    if (lv >= 3 && legal.some(a => a.type === 'big_gin') && act.type !== 'big_gin') missedGin++;
    if (lv >= 3 && legal.some(a => a.type === 'gin') && act.type !== 'gin' && act.type !== 'big_gin') missedGin++;

    st = G.applyAction(st, seat, act);
    steps++;
  }
  return st.result.scores;
}

// Duplicate match: Play same deck twice with seats swapped (eliminates luck variance!)
function runDuplicatePair(highLv, lowLv, deals) {
  let highPts = 0;
  let wins = 0;
  let games = 0;
  for (let i = 0; i < deals; i++) {
    const seed = 10000 + highLv * 1000 + i * 7;
    const scA = playSingle(seed, highLv, lowLv, i % 2);
    highPts += scA[0];
    if (scA[0] > 0) wins++;
    games++;

    const scB = playSingle(seed, lowLv, highLv, i % 2);
    highPts += scB[1];
    if (scB[1] > 0) wins++;
    games++;
  }
  return { avgEV: highPts / games, winRate: wins / games, games };
}

console.log(`Calibrating Gin Rummy AI L1-L6 (${NUM_DEALS} duplicate deals = ${NUM_DEALS * 2} games/pair)...`);
const rows = [];
for (let lv = 2; lv <= 6; lv++) {
  const r = runDuplicatePair(lv, lv - 1, NUM_DEALS);
  rows.push({ high: lv, low: lv - 1, ...r });
  console.log(`  L${lv} vs L${lv - 1}: win=${(r.winRate * 100).toFixed(1)}%, avgEV=${r.avgEV >= 0 ? '+' : ''}${r.avgEV.toFixed(2)} (${r.games} games)`);
}

const p95s = {};
for (let lv = 1; lv <= 6; lv++) {
  p95s[lv] = p95(latencies[lv]);
}
console.log('  Latency P95 (ms): ' + [1, 2, 3, 4, 5, 6].map(l => `L${l}=${p95s[l].toFixed(1)}`).join(', '));
console.log(`  illegal=${illegalCount}, missedGin=${missedGin}`);

// Assertions
assert.equal(illegalCount, 0, 'Zero illegal moves required');
assert.equal(missedGin, 0, 'Zero missed Gin/Big Gin for L3-L6 required');
for (let lv = 1; lv <= 5; lv++) assert.ok(p95s[lv] <= 400, `L${lv} P95 exceeded 400ms: ${p95s[lv]}`);
assert.ok(p95s[6] <= 1000, `L6 P95 exceeded 1000ms: ${p95s[6]}`);

// Check every adjacent tier shows positive EV or >=50% win rate!
const nonMonotonic = rows.filter(r => r.avgEV < 0);
if (nonMonotonic.length) {
  console.error('FAIL calibrate-levels: non-monotonic pair(s): ' + nonMonotonic.map(r => `L${r.high}vL${r.low}=${r.avgEV.toFixed(2)}`).join(', '));
  process.exit(1);
}
console.log('PASS calibrate-levels: L1->L6 monotonic EV, 0 illegal, 0 missed Gin, P95 within limits');
