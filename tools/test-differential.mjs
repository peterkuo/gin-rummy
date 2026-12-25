// Gate 1: Independent Reference Model Differential Testing
// Re-implements Gin Rummy meld optimization, run validation, chained layoffs, and scoring from scratch!
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const G = require('../gin-core.js');

const refSuit = id => Math.floor(id / 13);
const refFace = id => id % 13;
const refVal = id => Math.min(10, (id % 13) + 1);

function refIsSet(cards) {
  if (cards.length < 3 || cards.length > 4) return false;
  const f = refFace(cards[0]);
  return new Set(cards).size === cards.length && cards.every(c => refFace(c) === f);
}

function refIsRun(cards, aceHighLow) {
  if (cards.length < 3) return false;
  const s = refSuit(cards[0]);
  if (new Set(cards).size !== cards.length || !cards.every(c => refSuit(c) === s)) return false;
  const lo = cards.map(refFace).sort((a, b) => a - b);
  if (lo.every((f, i) => i === 0 || f === lo[i - 1] + 1)) return true;
  if (aceHighLow && lo[0] === 0) {
    const hi = lo.map(f => (f === 0 ? 13 : f)).sort((a, b) => a - b);
    return hi.every((f, i) => i === 0 || f === hi[i - 1] + 1);
  }
  return false;
}

// Completely independent brute-force enumerator for minimal deadwood on any hand <= 11 cards
function refMinDeadwood(cards, aceHighLow) {
  const n = cards.length;
  const sum = cards.reduce((a, c) => a + refVal(c), 0);
  const melds = [];
  // Generate all valid 3-4 sets
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        if (refIsSet([cards[i], cards[j], cards[k]])) {
          melds.push({ mask: (1 << i) | (1 << j) | (1 << k), val: refVal(cards[i]) * 3 });
        }
        for (let l = k + 1; l < n; l++) {
          if (refIsSet([cards[i], cards[j], cards[k], cards[l]])) {
            melds.push({ mask: (1 << i) | (1 << j) | (1 << k) | (1 << l), val: refVal(cards[i]) * 4 });
          }
        }
      }
    }
  }
  // Generate all valid runs length >= 3 per suit
  for (let s = 0; s < 4; s++) {
    const suited = [];
    for (let i = 0; i < n; i++) if (refSuit(cards[i]) === s) suited.push(i);
    const kLen = suited.length;
    for (let mask = 0; mask < (1 << kLen); mask++) {
      const sub = [];
      let bitMask = 0;
      let val = 0;
      for (let b = 0; b < kLen; b++) {
        if (mask & (1 << b)) { sub.push(cards[suited[b]]); bitMask |= (1 << suited[b]); val += refVal(cards[suited[b]]); }
      }
      if (sub.length >= 3 && refIsRun(sub, aceHighLow)) melds.push({ mask: bitMask, val });
    }
  }
  let bestVal = 0;
  function dfs(idx, used, acc) {
    if (acc > bestVal) bestVal = acc;
    for (let i = idx; i < melds.length; i++) {
      if (melds[i].mask & used) continue;
      dfs(i + 1, used | melds[i].mask, acc + melds[i].val);
    }
  }
  dfs(0, 0, 0);
  return sum - bestVal;
}

// Reference layoff solver (order-based greedy-free exhaustive search)
function refCanExtend(card, meld, aceHighLow) {
  if (meld.type === 'set') {
    return meld.cards.length < 4 && refFace(card) === refFace(meld.cards[0]) && !meld.cards.includes(card);
  }
  const cand = meld.cards.concat([card]);
  return refIsRun(cand, aceHighLow);
}

function refMinLayoffPoints(dw, kMelds, aceHighLow) {
  const total = dw.reduce((a, c) => a + refVal(c), 0);
  let best = total;
  const seen = new Set();
  function dfs(remMask, melds, remPts) {
    const key = remMask + '|' + melds.map(m => m.cards.slice().sort((a, b) => a - b).join(',')).join(';');
    if (seen.has(key)) return;
    seen.add(key);
    if (remPts < best) best = remPts;
    if (best === 0) return;
    for (let i = 0; i < dw.length; i++) {
      if (!(remMask & (1 << i))) continue;
      const c = dw[i];
      for (let m = 0; m < melds.length; m++) {
        if (refCanExtend(c, melds[m], aceHighLow)) {
          const next = melds.map((x, idx) => idx === m ? { type: x.type, cards: x.cards.concat([c]) } : x);
          dfs(remMask ^ (1 << i), next, remPts - refVal(c));
        }
      }
    }
  }
  dfs((1 << dw.length) - 1, kMelds.map(m => ({ type: m.type, cards: m.cards.slice() })), total);
  return best;
}

// 1. Differential test on optimal deadwood across 1,200 random hands (both aceLow & aceHighLow!)
const rng = G.createRng(20261225);
let handTests = 0;
for (let i = 0; i < 600; i++) {
  const deck = G.shuffleDeck(Math.floor(rng() * 1e9));
  const hand = deck.slice(0, i % 2 === 0 ? 10 : 11);
  for (const aceHighLow of [false, true]) {
    const actual = G.solveBestMelds(hand, { aceHighLow }).deadwoodPoints;
    const expected = refMinDeadwood(hand, aceHighLow);
    assert.equal(actual, expected, `Deadwood mismatch on hand ${hand.map(G.cardCode)} aceHL=${aceHighLow}: got ${actual}, exp ${expected}`);
    handTests++;
  }
}

// 2. Wrap-around K-A-2 MUST be rejected in BOTH modes
for (const aceHL of [false, true]) {
  assert.equal(G.checkRun(['SK', 'SA', 'S2'].map(G.parseCard), aceHL).ok, false, 'K-A-2 wrap forbidden!');
  assert.equal(G.checkRun(['SQ', 'SK', 'SA', 'S2'].map(G.parseCard), aceHL).ok, false, 'Q-K-A-2 wrap forbidden!');
  assert.equal(G.checkRun(['SQ', 'SK', 'SA'].map(G.parseCard), aceHL).ok, aceHL, 'Q-K-A depends on aceHighLow!');
  assert.equal(G.checkRun(['SA', 'S2', 'S3'].map(G.parseCard), aceHL).ok, true, 'A-2-3 always valid!');
}

// 3. Chained cross-meld layoff differential tests (150 synthetic + 3 explicit traps)
const crossTraps = [
  {
    name: 'cross-meld-6S-unlocks-7S',
    kMelds: [
      { type: 'set', highAce: false, cards: ['C6', 'D6', 'H6'].map(G.parseCard) },
      { type: 'run', highAce: false, cards: ['S3', 'S4', 'S5'].map(G.parseCard) }
    ],
    dw: ['S6', 'S7'].map(G.parseCard),
    expRem: 0
  },
  {
    name: 'double-chain-low-end',
    kMelds: [{ type: 'run', highAce: false, cards: ['H7', 'H8', 'H9'].map(G.parseCard) }],
    dw: ['H5', 'H6', 'H10'].map(G.parseCard),
    expRem: 0
  },
  {
    name: 'high-ace-layoff-no-wrap',
    kMelds: [{ type: 'run', highAce: false, cards: ['DQ', 'DK'].concat(['DJ']).map(G.parseCard) }],
    dw: ['DA', 'D2'].map(G.parseCard),
    aceHL: true,
    expRem: 2
  }
];
for (const tr of crossTraps) {
  const res = G.computeOptimalLayoffs(tr.dw, tr.kMelds, { aceHighLow: Boolean(tr.aceHL) });
  assert.equal(res.remainingPoints, tr.expRem, `Trap ${tr.name}: got ${res.remainingPoints}, exp ${tr.expRem}`);
}

let layoffTests = 0;
for (let i = 0; i < 200; i++) {
  const deck = G.shuffleDeck(7000 + i);
  const kHand = deck.slice(0, 10);
  const dHand = deck.slice(10, 20);
  for (const aceHL of [false, true]) {
    const kSol = G.solveBestMelds(kHand, { aceHighLow: aceHL });
    const dSol = G.solveBestMelds(dHand, { aceHighLow: aceHL });
    if (!kSol.melds.length) continue;
    const actual = G.computeOptimalLayoffs(dSol.deadwood, kSol.melds, { aceHighLow: aceHL }).remainingPoints;
    const expected = refMinLayoffPoints(dSol.deadwood, kSol.melds, aceHL);
    assert.equal(actual, expected, `Layoff mismatch deal ${i} aceHL=${aceHL}: got ${actual}, exp ${expected}`);
    layoffTests++;
  }
}

// 4. Oklahoma knock limit & Spade double + Undercut + Straight Gin + Big Gin scoring tests
assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, G.parseCard('SA')), 1);
assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, G.parseCard('S5')), 5);
assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, G.parseCard('SK')), 10);
assert.equal(G.isOklahomaSpadeDouble({ variant: 'oklahoma' }, G.parseCard('S5')), true);
assert.equal(G.isOklahomaSpadeDouble({ variant: 'oklahoma' }, G.parseCard('H5')), false);
assert.equal(G.computeKnockLimit({ variant: 'straight' }, G.parseCard('H9')), 0);

// Exact Big Gin (+31) & Undercut (+25 / +10) & Zero-sum (no -0)
const bgSt = G.createGameFromPuzzle('pz6-big-gin');
const bgEnd = G.applyAction(bgSt, 0, { type: 'big_gin' });
assert.equal(bgEnd.result.reason, 'big_gin');
assert.equal(bgEnd.result.bonusPoints, 31);
assert.equal(bgEnd.result.scores[0] + bgEnd.result.scores[1], 0);
assert.ok(!Object.is(bgEnd.result.scores[0], -0) && !Object.is(bgEnd.result.scores[1], -0));

const okSt = G.createGameFromPuzzle('pz5-oklahoma-spade');
const okEnd = G.applyAction(okSt, 0, { type: 'knock', card: G.parseCard('CK') });
assert.equal(okEnd.result.multiplier, 2);
assert.equal(okEnd.result.scores[0] + okEnd.result.scores[1], 0);

console.log(`PASS differential: hands=${handTests}, layoffs=${layoffTests}, wraps=OK, crossTraps=${crossTraps.length}, variants=OK`);
