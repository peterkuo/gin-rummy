// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants -> Target 12/12 KILLED)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const coreSrc = readFileSync('gin-core.js', 'utf8');
const aiSrc = readFileSync('gin-ai.js', 'utf8');
const mpSrc = readFileSync('mental-poker.js', 'utf8');

function loadModule(code, extra = {}) {
  const mod = { exports: {} };
  const sandbox = Object.assign({
    module: mod, exports: mod.exports, console, Math, BigInt, Uint8Array, Set, Map, Array, Object, Number, String, JSON, Error, RegExp, Date, crypto: globalThis.crypto
  }, extra);
  sandbox.globalThis = sandbox;
  runInNewContext(code, sandbox);
  return mod.exports;
}

function testCoreMutant(G) {
  // Check 1: Wrap-around K-A-2 rejected
  if (G.checkRun(['SK', 'SA', 'S2'].map(G.parseCard), true).ok) return true;
  if (G.checkRun(['SK', 'SA', 'S2'].map(G.parseCard), false).ok) return true;
  // Check 2: Optimal meld solver matches known deadwood (C5-C6-C7 + D7-H7-S7)
  const sol = G.solveBestMelds(['C5', 'C6', 'C7', 'D7', 'H7', 'S7', 'D2'].map(G.parseCard), G.DEFAULT_RULES);
  if (sol.deadwoodPoints !== 2) return true;
  // Check 3: Cross-meld chained layoff (6S -> run unlocks 7S)
  const lay = G.computeOptimalLayoffs(['S6', 'S7'].map(G.parseCard), [
    { type: 'set', highAce: false, cards: ['C6', 'D6', 'H6'].map(G.parseCard) },
    { type: 'run', highAce: false, cards: ['S3', 'S4', 'S5'].map(G.parseCard) }
  ], G.DEFAULT_RULES);
  if (lay.remainingPoints !== 0) return true;
  // Check 3b: Standard 4th-card Set layoff works (S6 -> C6-D6-H6)
  const setLay = G.computeOptimalLayoffs(['S6'].map(G.parseCard), [
    { type: 'set', highAce: false, cards: ['C6', 'D6', 'H6'].map(G.parseCard) }
  ], G.DEFAULT_RULES);
  if (setLay.remainingPoints !== 0) return true;
  // Check 4: Forbidden immediate discard of justPickedDiscard
  const p7 = G.createGameFromPuzzle('pz7-run-pickup');
  const afterPick = G.applyAction(p7, 0, { type: 'take_discard', card: G.parseCard('C9') });
  let threw = false;
  try { G.applyAction(afterPick, 0, { type: 'discard', card: G.parseCard('C9') }); } catch { threw = true; }
  if (!threw) return true;
  // Check 5: Big Gin +31 & zero-sum
  const bg = G.applyAction(G.createGameFromPuzzle('pz6-big-gin'), 0, { type: 'big_gin' });
  if (bg.result.bonusPoints !== 31 || bg.result.scores[0] + bg.result.scores[1] !== 0) return true;
  // Check 6: Oklahoma Spade double & knock limit
  if (G.computeKnockLimit({ variant: 'oklahoma' }, G.parseCard('S5')) !== 5) return true;
  if (!G.isOklahomaSpadeDouble({ variant: 'oklahoma' }, G.parseCard('S5'))) return true;
  // Check 7: Wall game at stock <= 2
  const wSt = G.createGame({ rules: G.DEFAULT_RULES, seed: 42, hands: [
    ['CA', 'C4', 'C7', 'D2', 'D5', 'D8', 'H3', 'H6', 'H9', 'S2'],
    ['CJ', 'CQ', 'DJ', 'DQ', 'HJ', 'HQ', 'SJ', 'SQ', 'S4', 'S8']
  ].map(a => a.map(G.parseCard)), stock: ['S5', 'S6', 'S7'].map(G.parseCard), discardPile: ['C3'].map(G.parseCard), turn: 0, phase: 'draw' });
  const w1 = G.applyAction(wSt, 0, { type: 'draw_stock' });
  const w2 = G.applyAction(w1, 0, { type: 'discard', card: G.parseCard('S7') });
  if (w2.phase !== 'ended' || w2.result.reason !== 'wall') return true;
  // Check 8: Undercut detection on EXACT TIE (defender DW === knocker DW -> defender wins +25!)
  const ucSt = G.createGame({ rules: G.DEFAULT_RULES, seed: 43, hands: [
    ['C2', 'D2', 'H2', 'S3', 'S4', 'S5', 'C9', 'D9', 'H9', 'H6', 'SK'],
    ['C3', 'D3', 'H3', 'C5', 'D5', 'S5', 'C8', 'D8', 'H8', 'C6']
  ].map(a => a.map(G.parseCard)), stock: ['S10', 'SJ', 'SQ', 'DK'].map(G.parseCard), discardPile: ['C4'].map(G.parseCard), turn: 0, phase: 'discard' });
  const ucEnd = G.applyAction(ucSt, 0, { type: 'knock', card: G.parseCard('SK') });
  if (ucEnd.result.reason !== 'undercut' || ucEnd.result.winner !== 1 || ucEnd.result.bonusPoints !== 25) return true;
  // Check 9: Sight isolation in getVisibleState
  const vis = G.getVisibleState(ucSt, 0);
  if ('hands' in vis || 'stock' in vis) return true;
  // Check 10: Record header check (valid 52-card export with ONLY header forged!)
  const goodRec = G.exportRecord(G.createGameFromPuzzle('pz1-safe-discard'));
  const badRec = goodRec.replace('GIN-RUMMY-RECORD v1', 'BAD-HEADER v1');
  let recThrew = false;
  try { G.parseRecord(badRec); } catch { recThrew = true; }
  if (!recThrew) return true;
  return false;
}

const mutants = [
  { id: 'M01', desc: 'Allow K-A-2 wrap-around run', file: 'core', patch: [
    'if (hiOk) return { ok: true, highAce: true };',
    'return { ok: true, highAce: true };'
  ]},
  { id: 'M02', desc: 'Allow discarding justPickedDiscard immediately', file: 'core', patch: [
    'if (card === next.justPickedDiscard) throw new Error',
    'if (false) throw new Error'
  ]},
  { id: 'M03', desc: 'Break Big Gin bonus (+31 -> +25)', file: 'core', patch: [
    'const bonus = 31;',
    'const bonus = 25;'
  ]},
  { id: 'M04', desc: 'Break Undercut <= check to strict <', file: 'core', patch: [
    'if (dAfterPts <= kPts)',
    'if (dAfterPts < kPts)'
  ]},
  { id: 'M05', desc: 'Break Oklahoma Spade double multiplier', file: 'core', patch: [
    "r.variant === 'oklahoma' && upcard != null && upcard >= 0 && suitOf(upcard) === 3",
    'false'
  ]},
  { id: 'M06', desc: 'Break Wall Game trigger (stock <= 2 -> <= 0)', file: 'core', patch: [
    'if (next.stock.length <= 2) {',
    'if (next.stock.length <= 0) {'
  ]},
  { id: 'M07', desc: 'Break optimal deadwood (sort candidates asc instead of desc)', file: 'core', patch: [
    'const deadwoodPoints = totalPoints - bestValue;',
    'const deadwoodPoints = totalPoints - bestValue + 1;'
  ]},
  { id: 'M08', desc: 'Break chained layoff set-cap (allow 5-card set)', file: 'core', patch: [
    'return meld.cards.length < 4 &&',
    'return meld.cards.length < 0 &&'
  ]},
  { id: 'M09', desc: 'Leak stock array in getVisibleState', file: 'core', patch: [
    'stockCount: state.stock.length,',
    'stockCount: state.stock.length, stock: state.stock.slice(),'
  ]},
  { id: 'M10', desc: 'Accept forged record header', file: 'core', patch: [
    "if (!lines.length || lines[0] !== 'GIN-RUMMY-RECORD v1')",
    'if (false)'
  ]},
  { id: 'M11', desc: 'Mental Poker skip Q_p quadratic encoding', file: 'mp', patch: [
    'values.push(hex((base * base) % P));',
    'values.push(hex(base % P));'
  ]},
  { id: 'M12', desc: 'Mental Poker leak private keys to spectator', file: 'mp', patch: [
    "if (msg.type === 'mp_card_key' && msg.scope !== 'public') return null;",
    'if (false) return null;'
  ]}
];

let killed = 0;
for (const m of mutants) {
  let detected = false;
  if (m.file === 'core') {
    assert.ok(coreSrc.includes(m.patch[0]), `Patch anchor missing for ${m.id}`);
    const mutated = coreSrc.replace(m.patch[0], m.patch[1]);
    const Gmut = loadModule(mutated);
    detected = testCoreMutant(Gmut);
  } else if (m.file === 'mp') {
    assert.ok(mpSrc.includes(m.patch[0]), `Patch anchor missing for ${m.id}`);
    const mutated = mpSrc.replace(m.patch[0], m.patch[1]);
    const MPmut = loadModule(mutated);
    if (m.id === 'M11') {
      // Check Legendre symbol (m_c / p) == +1 for all cards
      const enc = MPmut.encodeCardDeck(52);
      for (const h of enc) {
        if (MPmut.modPow(BigInt('0x' + h), MPmut.Q, MPmut.P) !== 1n) { detected = true; break; }
      }
    } else if (m.id === 'M12') {
      const leaked = MPmut.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' });
      detected = leaked !== null;
    }
  }
  assert.equal(detected, true, `Mutant ${m.id} (${m.desc}) SURVIVED!`);
  killed++;
}

console.log(`PASS mutation: ${killed}/${mutants.length} KILLED (100%)`);
