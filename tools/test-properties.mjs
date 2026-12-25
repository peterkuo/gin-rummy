// Gate 2: Property-Based Invariants & Strict AI Sight-Isolation Verification
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const G = require('../gin-core.js');
const A = require('../gin-ai.js');

// 1. Validate all 10 puzzles (52 conservation, legal solution action, playable)
for (const p of G.PUZZLES) {
  const st = G.createGameFromPuzzle(p.id);
  const cons = G.checkDeckConservation(st);
  assert.equal(cons.ok, true, `Puzzle ${p.id} conservation failed: ${cons.reason}`);
  const legal = G.getLegalActions(st, st.turn);
  const hasBest = legal.some(a => a.type === p.bestActionType && (!p.bestCards.length || p.bestCards.includes(a.card)));
  assert.equal(hasBest, true, `Puzzle ${p.id} best action illegal`);
}
assert.equal(G.PUZZLES.length, 10);

// 2. Run 150 complete games across all rule variants & AI levels
const variants = [
  G.RULE_PRESETS.standard,
  G.RULE_PRESETS.oklahoma,
  G.RULE_PRESETS.straight,
  G.RULE_PRESETS.casual50
];
let totalMoves = 0;
let endReasons = {};

for (let i = 0; i < 150; i++) {
  const rules = variants[i % variants.length];
  let st = G.createGame({ rules, seed: 3000 + i, dealer: i % 2 });
  let steps = 0;
  while (st.phase !== 'ended') {
    assert.ok(steps < 200, `Infinite loop on game ${i}`);
    const cons = G.checkDeckConservation(st);
    assert.equal(cons.ok, true, `Conservation broken game ${i} step ${steps}: ${cons.reason}`);
    const seat = st.turn;
    const vis = G.getVisibleState(st, seat);
    // Strict sight-isolation field check: NO hidden opponent hand or stock array!
    assert.equal('hands' in vis, false);
    assert.equal('stock' in vis, false);
    assert.equal('opponentHand' in vis, false);

    // Verify immediate discard of justPickedDiscard is strictly forbidden!
    if (st.phase === 'discard' && st.justPickedDiscard != null) {
      const legal = G.getLegalActions(st, seat);
      assert.equal(legal.some(a => a.card === st.justPickedDiscard), false, 'Forbidden immediate discard leaked!');
      assert.throws(() => G.applyAction(st, seat, { type: 'discard', card: st.justPickedDiscard }));
    }

    const lv = ((i + steps) % 6) + 1;
    const act = A.chooseAction(vis, lv, { seed: 9000 + i * 31 + steps });
    assert.ok(act, 'AI must return a legal action');
    st = G.applyAction(st, seat, act);
    steps++;
    totalMoves++;
  }
  endReasons[st.result.reason] = (endReasons[st.result.reason] || 0) + 1;

  // Zero-sum invariant + no -0
  const s0 = st.result.scores[0], s1 = st.result.scores[1];
  assert.equal(s0 + s1, 0, `Zero-sum violated: ${s0}, ${s1}`);
  assert.ok(!Object.is(s0, -0) && !Object.is(s1, -0), 'Negative zero detected!');

  // End-of-game lock
  assert.throws(() => G.applyAction(st, st.turn, { type: 'draw_stock' }));

  // Full record export -> parse roundtrip invariant (every 5th game)
  if (i % 5 === 0) {
    const rec = G.exportRecord(st);
    const replayed = G.parseRecord(rec);
    assert.equal(replayed.phase, 'ended');
    assert.deepEqual(replayed.result.scores, st.result.scores);
    assert.equal(replayed.result.reason, st.result.reason);
  }
}

// Bad record headers safely rejected
assert.throws(() => G.parseRecord('WRONG-HEADER v1\nactions:'));
assert.throws(() => G.parseRecord(''));

// 3. Cryptographic-style Sight-Isolation Test:
// Swap ALL unseen cards between opponent's hidden hand and stock; AI L3-L6 MUST return 100% identical action!
for (let i = 0; i < 40; i++) {
  const st1 = G.createGame({ rules: G.DEFAULT_RULES, seed: 5500 + i });
  const st2 = G.cloneState(st1);
  // Swap opponent hand (st2.hands[1]) with first 10 cards of stock (st2.stock)
  const tmpOpp = st2.hands[1].slice();
  st2.hands[1] = st2.stock.slice(0, 10);
  st2.stock = tmpOpp.concat(st2.stock.slice(10));
  assert.equal(G.checkDeckConservation(st2).ok, true);

  const vis1 = G.getVisibleState(st1, 0);
  const vis2 = G.getVisibleState(st2, 0);
  assert.deepEqual(vis1, vis2, 'Visible state leaked opponent hand or stock!');

  for (const lv of [3, 4, 5, 6]) {
    const a1 = A.chooseAction(vis1, lv, { seed: 4242 + i });
    const a2 = A.chooseAction(vis2, lv, { seed: 4242 + i });
    assert.deepEqual(a1, a2, `AI L${lv} leaked hidden info!`);
  }
}

console.log(`PASS properties: games=150, moves=${totalMoves}, puzzles=10, zero-sum=OK, sight-isolation=OK, record-roundtrip=OK, ends=${JSON.stringify(endReasons)}`);
