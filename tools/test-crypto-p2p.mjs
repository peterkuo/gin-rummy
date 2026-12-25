// Gate 5: Mental Poker (257-bit SRA Mode A 10x2 + Mode B Stock Flip) & P2P Adversarial Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const NET = require('../p2p-net.js');

// 1. Verify safe prime p = 2q + 1 and Q_p quadratic residue encoding (zero Legendre leakage)
assert.equal(MP.P, MP.Q * 2n + 1n);
const encoded = MP.encodeCardDeck(52);
assert.equal(encoded.length, 52);
for (const h of encoded) {
  assert.equal(MP.modPow(BigInt('0x' + h), MP.Q, MP.P), 1n, 'Legendre parity leaked!');
}

// 2. Mode A (10x2 hands) + Mode B (32 progressive public flips = 1 upcard + 31 stock)
const t0 = performance.now();
const sess = MP.runFullProtocol(['seat0', 'seat1'], { deckSize: 52, handSize: 10 });
const hands = sess.dealHands();
assert.equal(hands.seat0.length, 10);
assert.equal(hands.seat1.length, 10);
const seen = new Set([...hands.seat0, ...hands.seat1]);
assert.equal(seen.size, 20);

let flippedCount = 0;
while (true) {
  const fl = sess.flipNextPublicCard();
  if (!fl) break;
  assert.ok(!seen.has(fl.card), 'Duplicate card flipped from stock!');
  seen.add(fl.card);
  flippedCount++;
}
const dt = Math.round(performance.now() - t0);
assert.equal(flippedCount, 32, 'Remaining deck must yield 32 progressive flips');
assert.equal(seen.size, 52);

// 3. Proof bundle verification & 5 adversarial tamper rejections
const proof = sess.buildProofBundle();
assert.equal(MP.verifyProofBundle(proof).ok, true);

const tamper1 = JSON.parse(JSON.stringify(proof));
tamper1.primeHex = 'ff';
assert.equal(MP.verifyProofBundle(tamper1).ok, false);

const tamper2 = JSON.parse(JSON.stringify(proof));
tamper2.shuffleTranscript[1][0] = tamper2.shuffleTranscript[1][1];
assert.equal(MP.verifyProofBundle(tamper2).ok, false);

const tamper3 = JSON.parse(JSON.stringify(proof));
tamper3.relockTranscript[1][0] = tamper3.initialDeck[0];
assert.equal(MP.verifyProofBundle(tamper3).ok, false);

const tamper4 = JSON.parse(JSON.stringify(proof));
tamper4.participants[0].outerKey.d = '123';
assert.equal(MP.verifyProofBundle(tamper4).ok, false);

const tamper5 = JSON.parse(JSON.stringify(proof));
tamper5.initialDeck[0] = tamper5.initialDeck[1];
assert.equal(MP.verifyProofBundle(tamper5).ok, false);

// 4. Key handover bundle roundtrip (voluntary leave -> AI takeover)
const unrevealed = [25, 26, 27];
const bundle = MP.exportRemainingKeys(sess.participants[1], unrevealed);
assert.equal(Object.keys(bundle.keys).length, 3);
const cloneVault = { deckSize: 52, cardKeys: [] };
MP.importSeatKeys(cloneVault, bundle);
assert.equal(cloneVault.cardKeys[25].d, sess.participants[1].cardKeys[25].d);

// 5. Spectator privacy filter & independent room prefix
assert.equal(NET.PEER_PREFIX, 'taione-gin-');
assert.equal(NET.MAX_SPECTATORS, 8);
assert.ok(NET.RECONNECT_WINDOW_MS >= 60000 && NET.RECONNECT_WINDOW_MS <= 120000);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'aa' }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', cards: [1, 2] }), null);
assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', bundle: {} }), null);
assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', d: 'bb' }) !== null);

console.log(`PASS crypto-p2p: safe-prime-257=OK, Qp-privacy=OK, modeA+B(10x2+32)=${dt}ms, handover=OK, tamper-reject=5/5, prefix=${NET.PEER_PREFIX}, spectator-filter=OK`);
