// 1,000-game Headless State Machine & Invariant Stress Test for Gin Rummy
// Usage: node tools/state-test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const G = require('../gin-core.js');
const NET = require('../p2p-net.js');

const RULE_LIST = [
  G.RULE_PRESETS.standard,
  G.RULE_PRESETS.oklahoma,
  G.RULE_PRESETS.straight,
  G.RULE_PRESETS.casual50
];

const SECRET_KEYS = [
  'holeCards', 'hand', 'hands', 'seed', 'deck', 'wall', 'stock',
  'initialSnapshot', 'actions', 'processedReqIds', 'proof', 'uraInd', 'rinshan', 'swapSelected'
];

const ALLOWED_STATES = ['first_draw', 'draw', 'discard', 'ended'];
const serialize = st => JSON.stringify(st);
const deserialize = raw => JSON.parse(raw);

function assertSanitizedSafe(state, viewerId) {
  const payload = G.sanitizeStateForPlayer(state, viewerId);
  Invariants.checkInfoIsolation(payload, viewerId, SECRET_KEYS);
  for (const forbidden of ['hands', 'stock', 'seed', 'initialSnapshot', 'actions', 'processedReqIds', 'proof']) {
    assert.equal(forbidden in payload, false, `[#8/#13] viewer ${viewerId} leaked key: ${forbidden}`);
  }
  assert.equal(payload.stockCount, state.stock.length, '[#14] stockCount mismatch');
  if (payload.lastAction && payload.lastAction.type === 'draw_stock' &&
      state.phase !== 'ended' && payload.lastAction.seat !== viewerId) {
    assert.equal(payload.lastAction.card, -1, `[#13] draw_stock card leaked to viewer ${viewerId}`);
  }
  return payload;
}

const adapter = {
  createGame(seed) {
    const rules = RULE_LIST[seed % RULE_LIST.length];
    const dealer = seed % 2;
    return G.createGame({ rules, seed, dealer });
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    return state.hands[0].length + state.hands[1].length + state.stock.length + state.discardPile.length;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const legal = G.getLegalActions(state, actorId);
    assert.ok(legal.length > 0, `[#1] No legal actions in phase=${state.phase} stock=${state.stock.length}`);
    const rng = G.createRng(rngSeed);

    // Prefer terminating / stock-advancing actions so games realistically cover gin/big_gin/knock/undercut/wall
    const bigGin = legal.find(a => a.type === 'big_gin');
    if (bigGin) return { ...bigGin, seat: actorId };
    const gins = legal.filter(a => a.type === 'gin');
    if (gins.length) return { ...gins[0], seat: actorId };
    const knocks = legal.filter(a => a.type === 'knock');
    if (knocks.length && rng() < 0.75) {
      return { ...knocks[Math.floor(rng() * knocks.length)], seat: actorId };
    }

    if (state.phase === 'draw' || state.phase === 'first_draw') {
      const drawStock = legal.find(a => a.type === 'draw_stock');
      const passUp = legal.find(a => a.type === 'pass_upcard');
      const takeDisc = legal.find(a => a.type === 'take_discard');
      if (drawStock && (!takeDisc || rng() < 0.80)) return { ...drawStock, seat: actorId };
      if (passUp && rng() < 0.65) return { ...passUp, seat: actorId };
      if (takeDisc) return { ...takeDisc, seat: actorId };
      return { ...legal[0], seat: actorId };
    }

    // Discard phase: bias toward shedding highest deadwood-reduction card while retaining variety
    const discards = legal.filter(a => a.type === 'discard');
    if (discards.length) {
      if (rng() < 0.60) {
        const best = G.evaluateDiscards(state.hands[actorId], state.rules, state.justPickedDiscard)[0];
        if (best) return { type: 'discard', card: best.card, seat: actorId };
      }
      const chosen = discards[Math.floor(rng() * discards.length)];
      return { ...chosen, seat: actorId };
    }
    return { ...legal[0], seat: actorId };
  },

  applyAction(state, action) {
    const seat = action.seat === 0 || action.seat === 1 ? action.seat : state.turn;
    return G.applyAction(state, seat, action);
  },

  simulateReconnectTakeover(state) {
    const next = G.cloneState(state);
    next.controllerEpoch = (next.controllerEpoch || 0) + 1;
    // Verify stale controllerEpoch actions are silently ignored
    const staleRes = G.applyAction(next, next.turn, {
      type: 'pass_upcard',
      controllerEpoch: next.controllerEpoch - 1
    });
    assert.equal(serialize(staleRes), serialize(next), '[#3] stale controllerEpoch action not rejected');
    return next;
  },

  checkCustomInvariants(state) {
    const cons = G.checkDeckConservation(state);
    assert.equal(cons.ok, true, `[#4] 52-card conservation failed: ${cons.reason}`);
    assert.equal(Number.isInteger(state.seq) && state.seq >= 0, true, '[#9] invalid seq');
    assert.equal(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, true, '[#3] invalid controllerEpoch');

    // Verify strict info isolation across both players and spectator (including mid-game draw_stock!)
    assertSanitizedSafe(state, 0);
    assertSanitizedSafe(state, 1);
    assertSanitizedSafe(state, -1);

    if (state.phase === 'ended') {
      assert.ok(state.result && typeof state.result === 'object', '[#5] ended state missing result');
      const [s0, s1] = state.result.scores;
      assert.equal(Number.isInteger(s0) && Number.isInteger(s1), true, '[#4] non-integer final scores');
      assert.equal(s0 + s1, 0, `[#4] zero-sum violated: ${s0} + ${s1}`);
      assert.equal(Object.is(s0, -0) || Object.is(s1, -0), false, '[#4] negative zero score detected');

      // [#15] End-of-game idempotent reqId / stale seq / stale epoch MUST NOT throw!
      const lastReq = state.processedReqIds[state.processedReqIds.length - 1];
      if (lastReq) {
        assert.equal(serialize(G.applyAction(state, state.turn, { type: 'draw_stock', reqId: lastReq })), serialize(state));
      }
      if (state.seq > 0) {
        assert.equal(serialize(G.applyAction(state, state.turn, { type: 'draw_stock', seq: state.seq - 1 })), serialize(state));
      }
      assert.equal(serialize(G.applyAction(state, state.turn, { type: 'draw_stock', controllerEpoch: -1 })), serialize(state));
    }
  },

  sanitizeStateForPlayer(state, playerId) {
    return assertSanitizedSafe(state, playerId);
  },

  deriveUIState(state, actorId) {
    const view = G.sanitizeStateForPlayer(state, actorId);
    const sLen = view.stockCount ?? (view.stock ? view.stock.length : 0);
    const hand = view.myHand || [];
    const sol = G.solveBestMelds(hand, view.rules);
    return { sLen, deadwoodPoints: sol.deadwoodPoints, phase: view.phase };
  },

  serialize,
  deserialize,
  cleanup() {
    // Pure functional state; release happens naturally via scope exit
  }
};

// Targeted regression checks for audit findings (#13, #17, #19, #20)
{
  // #20/#17 falsy numeric inputs in normalizeRules
  assert.equal(G.normalizeRules({ targetScore: null }).targetScore, 100);
  assert.equal(G.normalizeRules({ targetScore: '' }).targetScore, 100);
  assert.equal(G.normalizeRules({ targetScore: false }).targetScore, 100);
  assert.equal(G.normalizeRules({ targetScore: NaN }).targetScore, 100);
  assert.equal(G.normalizeRules({ targetScore: 0 }).targetScore, 0);
  assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, false), 10);
  assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, null), 10);
  assert.equal(G.computeKnockLimit({ variant: 'oklahoma' }, 0), 1);

  // #13 forcedCard mismatch throws instead of duplicating card
  const stForced = G.createGame({ rules: G.DEFAULT_RULES, seed: 77 });
  const t0 = stForced.turn;
  const afterPass = G.applyAction(G.applyAction(stForced, t0, { type: 'pass_upcard' }), 1 - t0, { type: 'pass_upcard' });
  assert.throws(() => G.applyAction(afterPass, afterPass.turn, { type: 'draw_stock' }, { forcedCard: afterPass.hands[1 - afterPass.turn][0] }));

  // #19 p2p-net broadcast filters spectator secrets even if MentalPoker global is absent
  const savedMP = globalThis.MentalPoker;
  delete globalThis.MentalPoker;
  try {
    const tr = new NET.PeerTransport({ mode: 'local', roomCode: 'TEST', isHost: true });
    const received = [];
    tr.conns.set('spec1', { role: 'spectator', open: true, send: m => received.push(m), close() {} });
    tr.broadcast({ type: 'mp_card_key', scope: 'private', d: 'secret' });
    tr.broadcast({ type: 'mp_hand_private', cards: [1, 2] });
    tr.broadcast({ type: 'mp_key_handover', bundle: {} });
    tr.broadcast({ type: 'mp_proof', ended: false, proof: {} });
    tr.broadcast({ type: 'mp_card_key', scope: 'public', d: 'pub' });
    assert.equal(received.length, 1);
    assert.equal(received[0].scope, 'public');
    tr.close();
  } finally {
    if (savedMP !== undefined) globalThis.MentalPoker = savedMP;
  }
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 300,
  baseSeed: 42,
  allowedStates: ALLOWED_STATES,
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'gin-rummy'
});
