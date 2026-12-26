/*
 * Gin Rummy Core Rules Engine, Exact Meld/Deadwood Solver, Chained Layoff Engine,
 * Game Record Codec (GIN-RUMMY-RECORD v1), and 10 Classic Strategy Puzzles.
 * Card ID: 0..51 where suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A..12=K).
 * Zero external dependencies. Dual Node/Browser UMD. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const SUIT_CODES = ['C', 'D', 'H', 'S'];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

  const suitOf = id => (id / 13) | 0;
  const faceOf = id => id % 13;
  const makeCard = (suit, face) => suit * 13 + face;
  const cardValue = id => Math.min(10, faceOf(id) + 1); // A=1, 2-10=face, J/Q/K=10

  function cardCode(id) {
    if (id < 0 || id > 51) return '??';
    return SUIT_CODES[suitOf(id)] + FACE_LABELS[faceOf(id)];
  }
  function cardLabel(id) {
    if (id < 0 || id > 51) return '?';
    return SUIT_SYMBOLS[suitOf(id)] + FACE_LABELS[faceOf(id)];
  }
  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    const s = str.trim().toUpperCase().replace('♣', 'C').replace('♦', 'D').replace('♥', 'H').replace('♠', 'S');
    if (s.length < 2) return -1;
    const sc = SUIT_CODES.indexOf(s[0]);
    if (sc !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(1));
      if (f !== -1) return makeCard(sc, f);
    }
    const scEnd = SUIT_CODES.indexOf(s[s.length - 1]);
    if (scEnd !== -1) {
      const f = FACE_LABELS.indexOf(s.slice(0, -1));
      if (f !== -1) return makeCard(scEnd, f);
    }
    return -1;
  }

  function negZero(v) { return v === 0 ? 0 : -v; }

  // ---------- Variants & Rules Codec ----------
  const DEFAULT_RULES = {
    variant: 'standard',  // 'standard' | 'oklahoma' | 'straight'
    aceHighLow: false,    // false: A=1 only; true: A-2-3 and Q-K-A allowed (no wrap K-A-2)
    bigGin: true,         // 11-card all-melded Big Gin (+31 bonus)
    undercutBonus: 25,    // 25 | 10
    targetScore: 100      // 0 (single hand) | 50 | 100
  };

  const RULE_PRESETS = {
    standard: { variant: 'standard', aceHighLow: false, bigGin: true, undercutBonus: 25, targetScore: 100 },
    oklahoma: { variant: 'oklahoma', aceHighLow: false, bigGin: true, undercutBonus: 25, targetScore: 100 },
    straight: { variant: 'straight', aceHighLow: false, bigGin: true, undercutBonus: 25, targetScore: 100 },
    casual50: { variant: 'standard', aceHighLow: true, bigGin: true, undercutBonus: 10, targetScore: 50 }
  };

  function normalizeRules(input) {
    const r = input || {};
    const variant = ['standard', 'oklahoma', 'straight'].includes(r.variant) ? r.variant : 'standard';
    const aceHighLow = Boolean(r.aceHighLow);
    const bigGin = r.bigGin === undefined ? true : Boolean(r.bigGin);
    const undercutBonus = Number(r.undercutBonus) === 10 ? 10 : 25;
    const rawT = r.targetScore;
    const targetRaw = (typeof rawT === 'number' || (typeof rawT === 'string' && rawT.trim() !== '')) ? Number(rawT) : NaN;
    const targetScore = (Number.isInteger(targetRaw) && (targetRaw === 0 || targetRaw === 50 || targetRaw === 100)) ? targetRaw : 100;
    return { variant, aceHighLow, bigGin, undercutBonus, targetScore };
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    const v = r.variant === 'oklahoma' ? 'ok' : r.variant === 'straight' ? 'st' : 'std';
    return `${v}-b${r.bigGin ? 1 : 0}-u${r.undercutBonus}-t${r.targetScore}-ah${r.aceHighLow ? 1 : 0}`;
  }

  function decodeRules(code) {
    if (!code || typeof code !== 'string') return normalizeRules(DEFAULT_RULES);
    const m = /^(std|ok|st)-b([01])-u(10|25)-t(0|50|100)-ah([01])$/.exec(code.trim());
    if (!m) return normalizeRules(DEFAULT_RULES);
    return {
      variant: m[1] === 'ok' ? 'oklahoma' : m[1] === 'st' ? 'straight' : 'standard',
      bigGin: m[2] === '1',
      undercutBonus: Number(m[3]),
      targetScore: Number(m[4]),
      aceHighLow: m[5] === '1'
    };
  }

  function computeKnockLimit(rules, upcard) {
    const r = normalizeRules(rules);
    if (r.variant === 'straight') return 0;
    if (r.variant === 'oklahoma' && Number.isInteger(upcard) && upcard >= 0 && upcard <= 51) {
      return Math.min(10, faceOf(upcard) + 1); // A=1, 2-9=face, 10/J/Q/K=10
    }
    return 10;
  }

  function isOklahomaSpadeDouble(rules, upcard) {
    const r = normalizeRules(rules);
    return r.variant === 'oklahoma' && Number.isInteger(upcard) && upcard >= 0 && upcard <= 51 && suitOf(upcard) === 3;
  }

  // ---------- Deterministic Seeded PRNG (Mulberry32) ----------
  function createRng(seed) {
    let s = (Number(seed) >>> 0) || 0x9e3779b9;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(seed) {
    const rng = createRng(seed);
    const deck = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
    }
    return deck;
  }

  // ---------- Sorting Helpers ----------
  function sortByRank(cards) {
    return cards.slice().sort((a, b) => (faceOf(a) - faceOf(b)) || (suitOf(a) - suitOf(b)));
  }
  function sortBySuit(cards) {
    return cards.slice().sort((a, b) => (suitOf(a) - suitOf(b)) || (faceOf(a) - faceOf(b)));
  }

  // ---------- Exact Meld Validation & Optimal Deadwood Solver ----------
  function isValidSet(cards) {
    if (!Array.isArray(cards) || cards.length < 3 || cards.length > 4) return false;
    const f = faceOf(cards[0]);
    const seen = new Set();
    for (const c of cards) {
      if (faceOf(c) !== f || seen.has(c)) return false;
      seen.add(c);
    }
    return true;
  }

  // Returns { ok, highAce } — never allows wrap-around K-A-2!
  function checkRun(cards, aceHighLow) {
    if (!Array.isArray(cards) || cards.length < 3) return { ok: false, highAce: false };
    const s = suitOf(cards[0]);
    const faces = [];
    const seen = new Set();
    for (const c of cards) {
      if (suitOf(c) !== s || seen.has(c)) return { ok: false, highAce: false };
      seen.add(c);
      faces.push(faceOf(c));
    }
    // Check A-low (0..12)
    faces.sort((a, b) => a - b);
    let lowOk = true;
    for (let i = 1; i < faces.length; i++) {
      if (faces[i] !== faces[i - 1] + 1) { lowOk = false; break; }
    }
    if (lowOk) return { ok: true, highAce: false };

    // Check A-high (Q-K-A, J-Q-K-A, ..., 2..A no wrap!) if enabled and Ace present
    if (aceHighLow && faces[0] === 0 && faces.length <= 13) {
      const highFaces = faces.map(f => (f === 0 ? 13 : f)).sort((a, b) => a - b);
      let hiOk = true;
      for (let i = 1; i < highFaces.length; i++) {
        if (highFaces[i] !== highFaces[i - 1] + 1) { hiOk = false; break; }
      }
      if (hiOk) return { ok: true, highAce: true };
    }
    return { ok: false, highAce: false };
  }

  function enumerateCandidateMelds(cards, aceHighLow) {
    const n = cards.length;
    const melds = [];

    // 1. Sets (3 or 4 cards of same face)
    const byFace = Array.from({ length: 13 }, () => []);
    for (let i = 0; i < n; i++) byFace[faceOf(cards[i])].push(i);
    for (let f = 0; f < 13; f++) {
      const idx = byFace[f];
      if (idx.length === 3) {
        const mask = (1 << idx[0]) | (1 << idx[1]) | (1 << idx[2]);
        const pts = Math.min(10, f + 1) * 3;
        melds.push({ type: 'set', highAce: false, mask, indices: idx.slice(), value: pts });
      } else if (idx.length === 4) {
        const v = Math.min(10, f + 1);
        const allMask = (1 << idx[0]) | (1 << idx[1]) | (1 << idx[2]) | (1 << idx[3]);
        melds.push({ type: 'set', highAce: false, mask: allMask, indices: idx.slice(), value: v * 4 });
        for (let skip = 0; skip < 4; skip++) {
          const sub = idx.filter((_, k) => k !== skip);
          melds.push({
            type: 'set',
            highAce: false,
            mask: (1 << sub[0]) | (1 << sub[1]) | (1 << sub[2]),
            indices: sub,
            value: v * 3
          });
        }
      }
    }

    // 2. Runs (contiguous suited length >= 3)
    const bySuit = Array.from({ length: 4 }, () => []);
    for (let i = 0; i < n; i++) bySuit[suitOf(cards[i])].push(i);
    for (let s = 0; s < 4; s++) {
      const list = bySuit[s];
      if (list.length < 3) continue;
      // Map face -> index in cards
      const facePos = new Int8Array(14).fill(-1);
      for (const i of list) facePos[faceOf(cards[i])] = i;

      // Low-Ace runs (ranks 0..12)
      let r = 0;
      while (r < 13) {
        if (facePos[r] === -1) { r++; continue; }
        let end = r;
        while (end + 1 < 13 && facePos[end + 1] !== -1) end++;
        const len = end - r + 1;
        if (len >= 3) {
          for (let start = r; start <= end - 2; start++) {
            for (let stop = start + 2; stop <= end; stop++) {
              let mask = 0, val = 0;
              const indices = [];
              for (let k = start; k <= stop; k++) {
                const pos = facePos[k];
                mask |= (1 << pos);
                indices.push(pos);
                val += Math.min(10, k + 1);
              }
              melds.push({ type: 'run', highAce: false, mask, indices, value: val });
            }
          }
        }
        r = end + 1;
      }

      // High-Ace runs ending at A=13 (strictly containing rank 13, so no dup with low runs)
      if (aceHighLow && facePos[0] !== -1) {
        facePos[13] = facePos[0];
        let startMin = 13;
        while (startMin > 1 && facePos[startMin - 1] !== -1) startMin--;
        // Only runs of length >= 3 ending at 13 (so start <= 11; skip A-2-.. wrap — startMin >= 1 guaranteed!)
        for (let start = startMin; start <= 11; start++) {
          if (13 - start + 1 < 3) continue;
          // Exclude full 13-card all-suit duplicate? That's impossible in 11-card hand anyway.
          let mask = 0, val = 0;
          const indices = [];
          for (let k = start; k <= 13; k++) {
            const pos = facePos[k];
            mask |= (1 << pos);
            indices.push(pos);
            val += k === 13 ? 1 : Math.min(10, k + 1);
          }
          melds.push({ type: 'run', highAce: true, mask, indices, value: val });
        }
      }
    }

    // Deduplicate identical masks (preferring non-highAce if equal)
    const seenMask = new Map();
    for (const m of melds) {
      if (!seenMask.has(m.mask)) seenMask.set(m.mask, m);
    }
    const unique = Array.from(seenMask.values());
    unique.sort((a, b) => b.value - a.value || b.indices.length - a.indices.length);
    return unique;
  }

  function solveBestMelds(cards, rules) {
    const r = normalizeRules(rules);
    const n = cards.length;
    if (n === 0) return { melds: [], deadwood: [], deadwoodPoints: 0 };
    const values = cards.map(cardValue);
    let totalPoints = 0;
    for (let i = 0; i < n; i++) totalPoints += values[i];

    const candidates = enumerateCandidateMelds(cards, r.aceHighLow);
    if (!candidates.length) {
      return { melds: [], deadwood: sortByRank(cards), deadwoodPoints: totalPoints };
    }

    // Suffix max sum of remaining melds (loose upper bound for pruning)
    const mCount = candidates.length;
    const allMask = (1 << n) - 1;
    let bestValue = 0;
    let bestMeldCount = 0;
    let bestCardCount = 0;
    let bestChoice = [];
    const current = [];

    // Also compute remaining mask coverage bound per card? Simple fast branch-and-bound:
    const suffixMaxCardValue = new Int16Array(mCount + 1);
    const suffixMasks = new Int32Array(mCount + 1);
    for (let i = mCount - 1; i >= 0; i--) {
      suffixMasks[i] = suffixMasks[i + 1] | candidates[i].mask;
      let sum = 0;
      let mk = suffixMasks[i];
      for (let b = 0; b < n; b++) if (mk & (1 << b)) sum += values[b];
      suffixMaxCardValue[i] = sum;
    }

    // Precompute card-level available value helper using suffixMasks
    function dfs(idx, usedMask, accVal, accCards) {
      if (accVal > bestValue ||
          (accVal === bestValue && (accCards > bestCardCount || (accCards === bestCardCount && current.length < bestMeldCount)))) {
        bestValue = accVal;
        bestCardCount = accCards;
        bestMeldCount = current.length;
        bestChoice = current.slice();
        if (bestValue === totalPoints) return; // optimal possible reached!
      }
      if (idx >= mCount) return;
      // Tight upper bound: sum of values of unused bits present in suffixMasks[idx]
      const avail = (suffixMasks[idx] & (~usedMask)) & allMask;
      if (avail === 0) return;
      let maxAdd = 0;
      for (let b = 0; b < n; b++) if (avail & (1 << b)) maxAdd += values[b];
      if (accVal + maxAdd < bestValue) return;
      if (accVal + maxAdd === bestValue && accCards + popcount(avail) < bestCardCount) return;

      for (let i = idx; i < mCount; i++) {
        const m = candidates[i];
        if (m.mask & usedMask) continue;
        // Pruning: recompute remaining upper bound quickly
        const rem = (suffixMasks[i] & (~usedMask)) & allMask;
        if (rem === 0) break;
        current.push(m);
        dfs(i + 1, usedMask | m.mask, accVal + m.value, accCards + m.indices.length);
        current.pop();
        if (bestValue === totalPoints) return;
      }
    }

    dfs(0, 0, 0, 0);

    let usedMask = 0;
    const melds = bestChoice.map(m => {
      usedMask |= m.mask;
      const mCards = m.indices.map(i => cards[i]);
      if (m.type === 'run') {
        mCards.sort((a, b) => {
          const fa = m.highAce && faceOf(a) === 0 ? 13 : faceOf(a);
          const fb = m.highAce && faceOf(b) === 0 ? 13 : faceOf(b);
          return fa - fb;
        });
      } else {
        mCards.sort((a, b) => suitOf(a) - suitOf(b));
      }
      return { type: m.type, highAce: m.highAce, cards: mCards };
    });
    const deadwood = [];
    for (let i = 0; i < n; i++) if (!(usedMask & (1 << i))) deadwood.push(cards[i]);
    const deadwoodPoints = totalPoints - bestValue;
    return { melds, deadwood: sortByRank(deadwood), deadwoodPoints };
  }

  function popcount(x) {
    let c = 0;
    while (x) { x &= (x - 1); c++; }
    return c;
  }

  function canBigGin(hand11, rules) {
    const r = normalizeRules(rules);
    if (!r.bigGin || hand11.length !== 11) return false;
    const sol = solveBestMelds(hand11, r);
    return sol.deadwoodPoints === 0 && sol.deadwood.length === 0;
  }

  // ---------- Exact Chained Layoff Engine ----------
  // Supports:
  //   1. Single-run extensions in both directions (e.g., laying off 6♠ then 5♠ onto 7♠-8♠-9♠)
  //   2. Cross-meld chained layoffs (e.g., laying 6♠ onto 3♠-4♠-5♠ instead of set 6♣-6♦-6♥ to unlock 7♠!)
  // Uses exact DFS with state-signature memoization to minimize remaining defender deadwood points.
  function canLayoffOntoMeld(card, meld, aceHighLow) {
    if (meld.type === 'set') {
      return meld.cards.length < 4 && faceOf(card) === faceOf(meld.cards[0]) && !meld.cards.includes(card);
    }
    // Run
    if (suitOf(card) !== suitOf(meld.cards[0]) || meld.cards.includes(card)) return false;
    const f = faceOf(card);
    const ranks = meld.cards.map(c => (meld.highAce && faceOf(c) === 0 ? 13 : faceOf(c))).sort((a, b) => a - b);
    const lo = ranks[0];
    const hi = ranks[ranks.length - 1];
    if (meld.highAce) {
      // High-ace run: ends at 13 (Ace). Can only extend downwards (lo - 1 >= 1).
      return f === lo - 1 && lo - 1 >= 1;
    }
    // Low-ace run (0..12)
    if (f === lo - 1 && lo - 1 >= 0) return true;
    if (f === hi + 1 && hi + 1 <= 12) return true;
    if (aceHighLow && hi === 12 && f === 0 && lo >= 1) return true; // extending Q-K -> Q-K-A
    return false;
  }

  function applyCardToMeld(card, meld, aceHighLow) {
    const nextCards = meld.cards.slice();
    nextCards.push(card);
    let nextHigh = meld.highAce;
    if (meld.type === 'run') {
      if (aceHighLow && !nextHigh && faceOf(card) === 0) {
        const hasKing = meld.cards.some(c => faceOf(c) === 12);
        const hasTwo = meld.cards.some(c => faceOf(c) === 1);
        if (hasKing && !hasTwo) nextHigh = true;
      }
      nextCards.sort((a, b) => {
        const fa = nextHigh && faceOf(a) === 0 ? 13 : faceOf(a);
        const fb = nextHigh && faceOf(b) === 0 ? 13 : faceOf(b);
        return fa - fb;
      });
    } else {
      nextCards.sort((a, b) => suitOf(a) - suitOf(b));
    }
    return { type: meld.type, highAce: nextHigh, cards: nextCards };
  }

  function computeOptimalLayoffs(defenderDeadwood, knockerMelds, rules) {
    const r = normalizeRules(rules);
    const dw = defenderDeadwood.slice();
    const baseMelds = knockerMelds.map(m => ({ type: m.type, highAce: Boolean(m.highAce), cards: m.cards.slice() }));
    if (!dw.length || !baseMelds.length) {
      const remPts = dw.reduce((s, c) => s + cardValue(c), 0);
      return { layoffs: [], remainingDeadwood: sortByRank(dw), remainingPoints: remPts, extendedMelds: baseMelds };
    }

    const totalDw = dw.reduce((s, c) => s + cardValue(c), 0);
    let bestSaved = -1;
    let bestSteps = [];
    let bestMelds = baseMelds;
    let bestRemMask = 0;
    const memo = new Set();

    function stateKey(usedMask, melds) {
      let s = usedMask + '|';
      for (let i = 0; i < melds.length; i++) {
        const m = melds[i];
        s += m.type[0] + (m.highAce ? 'H' : 'L') + ':' + m.cards.join(',') + ';';
      }
      return s;
    }

    const n = dw.length;
    const allMask = (1 << n) - 1;

    function dfs(usedMask, melds, savedPts, steps) {
      const key = stateKey(usedMask, melds);
      if (memo.has(key)) return;
      memo.add(key);

      if (savedPts > bestSaved || (savedPts === bestSaved && steps.length > bestSteps.length)) {
        bestSaved = savedPts;
        bestSteps = steps.slice();
        bestMelds = melds.map(m => ({ type: m.type, highAce: m.highAce, cards: m.cards.slice() }));
        bestRemMask = allMask ^ usedMask;
        if (bestSaved === totalDw) return;
      }

      // Compute potential remaining card matches
      let foundMove = false;
      for (let i = 0; i < n; i++) {
        if (usedMask & (1 << i)) continue;
        const c = dw[i];
        for (let mi = 0; mi < melds.length; mi++) {
          if (!canLayoffOntoMeld(c, melds[mi], r.aceHighLow)) continue;
          foundMove = true;
          const nextMelds = melds.slice();
          nextMelds[mi] = applyCardToMeld(c, melds[mi], r.aceHighLow);
          steps.push({ card: c, meldIndex: mi, targetType: melds[mi].type, before: melds[mi].cards.slice(), after: nextMelds[mi].cards.slice() });
          dfs(usedMask | (1 << i), nextMelds, savedPts + cardValue(c), steps);
          steps.pop();
          if (bestSaved === totalDw) return;
        }
      }
      if (!foundMove) return;
    }

    dfs(0, baseMelds, 0, []);

    const remainingDeadwood = [];
    for (let i = 0; i < n; i++) if (bestRemMask & (1 << i)) remainingDeadwood.push(dw[i]);
    const remainingPoints = totalDw - Math.max(0, bestSaved);
    return {
      layoffs: bestSteps,
      remainingDeadwood: sortByRank(remainingDeadwood),
      remainingPoints,
      extendedMelds: bestMelds
    };
  }

  // Evaluate discarding each card in hand11 (respecting forbiddenDiscard)
  function evaluateDiscards(hand11, rules, forbiddenDiscard) {
    const r = normalizeRules(rules);
    const out = [];
    for (let i = 0; i < hand11.length; i++) {
      const card = hand11[i];
      if (card === forbiddenDiscard) continue;
      const rem = hand11.slice(0, i).concat(hand11.slice(i + 1));
      const sol = solveBestMelds(rem, r);
      out.push({ card, remaining: rem, melds: sol.melds, deadwood: sol.deadwood, deadwoodPoints: sol.deadwoodPoints });
    }
    out.sort((a, b) => a.deadwoodPoints - b.deadwoodPoints || cardValue(b.card) - cardValue(a.card));
    return out;
  }

  function bestKnockDiscard(hand11, rules, threshold, forbiddenDiscard) {
    const list = evaluateDiscards(hand11, rules, forbiddenDiscard);
    if (!list.length) return null;
    const top = list[0];
    if (top.deadwoodPoints <= threshold) return top;
    return null;
  }

  // ---------- Game State Machine ----------
  function createGame(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const seed = o.seed != null ? (Number(o.seed) >>> 0) : ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    const dealer = o.dealer === 1 ? 1 : 0;
    const nonDealer = 1 - dealer;

    let hands, stock, discardPile, initialUpcard;
    if (Array.isArray(o.hands) && o.hands.length === 2 && Array.isArray(o.stock) && Array.isArray(o.discardPile)) {
      hands = [sortByRank(o.hands[0]), sortByRank(o.hands[1])];
      stock = o.stock.slice();
      discardPile = o.discardPile.slice();
      initialUpcard = discardPile[0] != null ? discardPile[0] : -1;
    } else {
      const deck = Array.isArray(o.deck) ? o.deck.slice() : shuffleDeck(seed);
      hands = [sortByRank(deck.slice(0, 10)), sortByRank(deck.slice(10, 20))];
      initialUpcard = deck[20];
      discardPile = [initialUpcard];
      stock = deck.slice(21); // 31 cards remaining; top is stock[stock.length - 1]
    }

    const knockLimit = computeKnockLimit(rules, initialUpcard);
    const isSpadeDouble = isOklahomaSpadeDouble(rules, initialUpcard);

    return {
      rules,
      seed,
      seq: Number.isInteger(o.seq) && o.seq >= 0 ? o.seq : 0,
      controllerEpoch: Number.isInteger(o.controllerEpoch) && o.controllerEpoch >= 0 ? o.controllerEpoch : 0,
      processedReqIds: Array.isArray(o.processedReqIds) ? o.processedReqIds.slice(-200) : [],
      dealer,
      turn: o.turn != null ? o.turn : nonDealer,
      phase: o.phase || 'first_draw', // 'first_draw' | 'draw' | 'discard' | 'ended'
      hands,
      stock,
      discardPile,
      initialUpcard,
      knockLimit,
      isSpadeDouble,
      firstDrawPasses: o.firstDrawPasses || 0,
      justPickedDiscard: o.justPickedDiscard != null ? o.justPickedDiscard : null,
      pickedUpcards: o.pickedUpcards ? [o.pickedUpcards[0].slice(), o.pickedUpcards[1].slice()] : [[], []],
      passedUpcards: o.passedUpcards ? [o.passedUpcards[0].slice(), o.passedUpcards[1].slice()] : [[], []],
      discardedBy: o.discardedBy ? [o.discardedBy[0].slice(), o.discardedBy[1].slice()] : [[], []],
      actions: [],
      result: null,
      initialSnapshot: {
        dealer,
        hands: [hands[0].slice(), hands[1].slice()],
        stock: stock.slice(),
        discardPile: discardPile.slice(),
        initialUpcard,
        turn: o.turn != null ? o.turn : nonDealer,
        phase: o.phase || 'first_draw',
        firstDrawPasses: o.firstDrawPasses || 0,
        justPickedDiscard: o.justPickedDiscard != null ? o.justPickedDiscard : null,
        pickedUpcards: o.pickedUpcards ? [o.pickedUpcards[0].slice(), o.pickedUpcards[1].slice()] : [[], []],
        passedUpcards: o.passedUpcards ? [o.passedUpcards[0].slice(), o.passedUpcards[1].slice()] : [[], []],
        discardedBy: o.discardedBy ? [o.discardedBy[0].slice(), o.discardedBy[1].slice()] : [[], []]
      }
    };
  }

  function cloneState(s) {
    const out = {
      rules: Object.assign({}, s.rules),
      seed: s.seed,
      seq: Number.isInteger(s.seq) && s.seq >= 0 ? s.seq : 0,
      controllerEpoch: Number.isInteger(s.controllerEpoch) && s.controllerEpoch >= 0 ? s.controllerEpoch : 0,
      processedReqIds: Array.isArray(s.processedReqIds) ? s.processedReqIds.slice(-200) : [],
      dealer: s.dealer,
      turn: s.turn,
      phase: s.phase,
      hands: [s.hands[0].slice(), s.hands[1].slice()],
      stock: s.stock.slice(),
      discardPile: s.discardPile.slice(),
      initialUpcard: s.initialUpcard,
      knockLimit: s.knockLimit,
      isSpadeDouble: s.isSpadeDouble,
      firstDrawPasses: s.firstDrawPasses,
      justPickedDiscard: s.justPickedDiscard,
      pickedUpcards: [s.pickedUpcards[0].slice(), s.pickedUpcards[1].slice()],
      passedUpcards: [s.passedUpcards[0].slice(), s.passedUpcards[1].slice()],
      discardedBy: [s.discardedBy[0].slice(), s.discardedBy[1].slice()],
      actions: s.actions.map(a => Object.assign({}, a)),
      result: s.result ? JSON.parse(JSON.stringify(s.result)) : null,
      initialSnapshot: s.initialSnapshot ? JSON.parse(JSON.stringify(s.initialSnapshot)) : null
    };
    if (s.puzzleId !== undefined) out.puzzleId = s.puzzleId;
    return out;
  }

  function getLegalActions(state, seat) {
    if (state.phase === 'ended' || state.turn !== seat) return [];
    const actions = [];
    const hand = state.hands[seat];
    const topDiscard = state.discardPile.length ? state.discardPile[state.discardPile.length - 1] : -1;

    if (state.phase === 'first_draw') {
      if (topDiscard !== -1) actions.push({ type: 'take_discard', card: topDiscard });
      if (state.firstDrawPasses < 2) {
        actions.push({ type: 'pass_upcard' });
      } else if (state.stock.length > 2) {
        actions.push({ type: 'draw_stock' });
      }
      return actions;
    }

    if (state.phase === 'draw') {
      if (state.stock.length > 2) actions.push({ type: 'draw_stock' });
      if (topDiscard !== -1) actions.push({ type: 'take_discard', card: topDiscard });
      return actions;
    }

    if (state.phase === 'discard') {
      if (state.rules.bigGin && canBigGin(hand, state.rules)) {
        actions.push({ type: 'big_gin' });
      }
      const evs = evaluateDiscards(hand, state.rules, state.justPickedDiscard);
      for (const e of evs) {
        actions.push({ type: 'discard', card: e.card });
        if (e.deadwoodPoints === 0) {
          actions.push({ type: 'gin', card: e.card });
        } else if (state.rules.variant !== 'straight' && e.deadwoodPoints <= state.knockLimit) {
          actions.push({ type: 'knock', card: e.card });
        }
      }
      return actions;
    }
    return actions;
  }

  function finalizeRound(state, payload) {
    const mult = state.isSpadeDouble ? 2 : 1;

    if (payload.reason === 'wall') {
      const s0 = solveBestMelds(state.hands[0], state.rules);
      const s1 = solveBestMelds(state.hands[1], state.rules);
      state.phase = 'ended';
      state.result = {
        reason: 'wall',
        winner: null,
        knocker: null,
        multiplier: mult,
        scores: [0, 0],
        basePoints: 0,
        bonusPoints: 0,
        melds: [s0.melds, s1.melds],
        deadwood: [s0.deadwood, s1.deadwood],
        deadwoodPoints: [s0.deadwoodPoints, s1.deadwoodPoints],
        layoffs: [],
        finalHands: [state.hands[0].slice(), state.hands[1].slice()],
        discardCard: payload.discardCard != null ? payload.discardCard : null
      };
      return state;
    }

    const knocker = payload.knocker;
    const defender = 1 - knocker;
    const kSol = payload.kSol;
    const dSol = solveBestMelds(state.hands[defender], state.rules);

    if (payload.reason === 'big_gin') {
      const base = dSol.deadwoodPoints;
      const bonus = 31;
      const total = (base + bonus) * mult;
      const scores = [0, 0];
      scores[knocker] = total;
      scores[defender] = negZero(total);
      const melds = [[], []];
      melds[knocker] = kSol.melds; melds[defender] = dSol.melds;
      const dw = [[], []];
      dw[knocker] = []; dw[defender] = dSol.deadwood;
      const dwPts = [0, 0];
      dwPts[knocker] = 0; dwPts[defender] = dSol.deadwoodPoints;
      state.phase = 'ended';
      state.result = {
        reason: 'big_gin',
        winner: knocker,
        knocker,
        multiplier: mult,
        scores,
        basePoints: base * mult,
        bonusPoints: bonus * mult,
        melds,
        deadwood: dw,
        deadwoodPoints: dwPts,
        layoffs: [],
        finalHands: [state.hands[0].slice(), state.hands[1].slice()],
        discardCard: null
      };
      return state;
    }

    if (payload.reason === 'gin') {
      const base = dSol.deadwoodPoints;
      const bonus = 25;
      const total = (base + bonus) * mult;
      const scores = [0, 0];
      scores[knocker] = total;
      scores[defender] = negZero(total);
      const melds = [[], []];
      melds[knocker] = kSol.melds; melds[defender] = dSol.melds;
      const dw = [[], []];
      dw[knocker] = []; dw[defender] = dSol.deadwood;
      const dwPts = [0, 0];
      dwPts[knocker] = 0; dwPts[defender] = dSol.deadwoodPoints;
      state.phase = 'ended';
      state.result = {
        reason: 'gin',
        winner: knocker,
        knocker,
        multiplier: mult,
        scores,
        basePoints: base * mult,
        bonusPoints: bonus * mult,
        melds,
        deadwood: dw,
        deadwoodPoints: dwPts,
        layoffs: [],
        finalHands: [state.hands[0].slice(), state.hands[1].slice()],
        discardCard: payload.discardCard
      };
      return state;
    }

    // Standard Knock -> Defender optimal chained layoffs -> Undercut check!
    const lay = computeOptimalLayoffs(dSol.deadwood, kSol.melds, state.rules);
    const kPts = kSol.deadwoodPoints;
    const dAfterPts = lay.remainingPoints;
    const melds = [[], []];
    melds[knocker] = lay.extendedMelds;
    melds[defender] = dSol.melds;
    const dw = [[], []];
    dw[knocker] = kSol.deadwood;
    dw[defender] = lay.remainingDeadwood;
    const dwPts = [0, 0];
    dwPts[knocker] = kPts;
    dwPts[defender] = dAfterPts;

    const scores = [0, 0];
    let reason, winner, basePts, bonusPts;
    if (dAfterPts <= kPts) {
      reason = 'undercut';
      winner = defender;
      basePts = (kPts - dAfterPts) * mult;
      bonusPts = state.rules.undercutBonus * mult;
      const total = basePts + bonusPts;
      scores[defender] = total;
      scores[knocker] = negZero(total);
    } else {
      reason = 'knock';
      winner = knocker;
      basePts = (dAfterPts - kPts) * mult;
      bonusPts = 0;
      scores[knocker] = basePts;
      scores[defender] = negZero(basePts);
    }
    state.phase = 'ended';
    state.result = {
      reason,
      winner,
      knocker,
      multiplier: mult,
      scores,
      basePoints: basePts,
      bonusPoints: bonusPts,
      melds,
      deadwood: dw,
      deadwoodPoints: dwPts,
      defenderInitialDeadwoodPoints: dSol.deadwoodPoints,
      layoffs: lay.layoffs,
      finalHands: [state.hands[0].slice(), state.hands[1].slice()],
      discardCard: payload.discardCard
    };
    return state;
  }

  function markTransition(next, action) {
    next.seq = (Number.isInteger(next.seq) && next.seq >= 0 ? next.seq : 0) + 1;
    if (action && typeof action.reqId === 'string' && action.reqId.length > 0) {
      if (!Array.isArray(next.processedReqIds)) next.processedReqIds = [];
      next.processedReqIds.push(action.reqId);
      if (next.processedReqIds.length > 200) next.processedReqIds.splice(0, next.processedReqIds.length - 200);
    }
    return next;
  }

  function applyAction(state, seat, action, opts) {
    // Idempotency, stale seq, and stale controllerEpoch guards MUST run before ended/turn checks.
    const curSeq = Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0;
    const curEpoch = Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0;
    if (action && typeof action === 'object') {
      if (typeof action.reqId === 'string' && action.reqId.length > 0 &&
          Array.isArray(state.processedReqIds) && state.processedReqIds.includes(action.reqId)) {
        return state;
      }
      if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < curSeq) {
        return state;
      }
      if (typeof action.controllerEpoch === 'number' && Number.isFinite(action.controllerEpoch) && action.controllerEpoch < curEpoch) {
        return state;
      }
    }

    if (state.phase === 'ended') throw new Error('Game already ended');
    if (state.turn !== seat) throw new Error('Not seat ' + seat + ' turn');
    if (!action || !action.type) throw new Error('Invalid action');

    const next = opts && opts.mutate ? state : cloneState(state);
    const hand = next.hands[seat];

    if (action.type === 'pass_upcard') {
      if (next.phase !== 'first_draw' || next.firstDrawPasses >= 2) throw new Error('Cannot pass upcard now');
      const top = next.discardPile[next.discardPile.length - 1];
      if (top != null) next.passedUpcards[seat].push(top);
      next.firstDrawPasses++;
      next.turn = 1 - seat;
      if (next.firstDrawPasses >= 2) {
        // Both passed opening upcard; non-dealer (now next.turn) must draw from stock!
        next.phase = 'first_draw';
      }
      next.actions.push({ seat, type: 'pass_upcard', card: top != null ? top : -1 });
      return markTransition(next, action);
    }

    if (action.type === 'draw_stock') {
      if (next.phase === 'first_draw') {
        if (next.firstDrawPasses < 2) throw new Error('Opening player must take or pass upcard first');
      } else if (next.phase !== 'draw') {
        throw new Error('Not in draw phase');
      }
      if (next.stock.length <= 2) throw new Error('Stock exhausted (wall limit reached)');
      let drawn;
      if (opts && opts.forcedCard != null) {
        drawn = opts.forcedCard;
        const idx = next.stock.indexOf(drawn);
        if (idx === -1) throw new Error('Forced stock card not available: ' + drawn);
        next.stock.splice(idx, 1);
      } else {
        drawn = next.stock.pop();
      }
      hand.push(drawn);
      next.justPickedDiscard = null;
      next.phase = 'discard';
      next.actions.push({ seat, type: 'draw_stock', card: drawn });
      return markTransition(next, action);
    }

    if (action.type === 'take_discard') {
      if (next.phase !== 'first_draw' && next.phase !== 'draw') throw new Error('Not in draw phase');
      if (!next.discardPile.length) throw new Error('Discard pile empty');
      const top = next.discardPile[next.discardPile.length - 1];
      if (typeof action.card === 'number' && action.card !== top) throw new Error('Discard card mismatch');
      const picked = next.discardPile.pop();
      hand.push(picked);
      next.justPickedDiscard = picked;
      next.pickedUpcards[seat].push(picked);
      next.phase = 'discard';
      next.actions.push({ seat, type: 'take_discard', card: picked });
      return markTransition(next, action);
    }

    if (action.type === 'big_gin') {
      if (next.phase !== 'discard') throw new Error('Not in discard phase');
      if (!canBigGin(hand, next.rules)) throw new Error('Cannot declare Big Gin');
      const kSol = solveBestMelds(hand, next.rules);
      next.actions.push({ seat, type: 'big_gin' });
      return markTransition(finalizeRound(next, { reason: 'big_gin', knocker: seat, kSol }), action);
    }

    if (action.type === 'discard' || action.type === 'knock' || action.type === 'gin') {
      if (next.phase !== 'discard') throw new Error('Not in discard phase');
      const card = action.card;
      const idx = hand.indexOf(card);
      if (idx === -1) throw new Error('Card not in hand: ' + card);
      if (card === next.justPickedDiscard) throw new Error('Cannot immediately discard the card just picked from discard pile');

      hand.splice(idx, 1);
      const kSol = solveBestMelds(hand, next.rules);

      if (action.type === 'gin') {
        if (kSol.deadwoodPoints !== 0) {
          hand.splice(idx, 0, card);
          throw new Error('Cannot declare Gin with deadwood > 0');
        }
        next.discardPile.push(card);
        next.discardedBy[seat].push(card);
        next.justPickedDiscard = null;
        next.actions.push({ seat, type: 'gin', card });
        return markTransition(finalizeRound(next, { reason: 'gin', knocker: seat, kSol, discardCard: card }), action);
      }

      if (action.type === 'knock') {
        if (next.rules.variant === 'straight') {
          hand.splice(idx, 0, card);
          throw new Error('Knocking is disabled in Straight Gin');
        }
        if (kSol.deadwoodPoints > next.knockLimit) {
          hand.splice(idx, 0, card);
          throw new Error('Deadwood exceeds knock limit ' + next.knockLimit);
        }
        next.discardPile.push(card);
        next.discardedBy[seat].push(card);
        next.justPickedDiscard = null;
        if (kSol.deadwoodPoints === 0) {
          next.actions.push({ seat, type: 'gin', card });
          return markTransition(finalizeRound(next, { reason: 'gin', knocker: seat, kSol, discardCard: card }), action);
        }
        next.actions.push({ seat, type: 'knock', card });
        return markTransition(finalizeRound(next, { reason: 'knock', knocker: seat, kSol, discardCard: card }), action);
      }

      // Regular discard
      next.discardPile.push(card);
      next.discardedBy[seat].push(card);
      next.justPickedDiscard = null;
      next.actions.push({ seat, type: 'discard', card });

      // Wall game check: when stock has <= 2 cards and player discards without knocking -> draw game!
      if (next.stock.length <= 2) {
        return markTransition(finalizeRound(next, { reason: 'wall', knocker: null, kSol: null, discardCard: card }), action);
      }
      next.turn = 1 - seat;
      next.phase = 'draw';
      return markTransition(next, action);
    }

    throw new Error('Unknown action type: ' + action.type);
  }

  // Strictly filtered public view for seat (AI & remote players & spectators pass seat = -1)
  function getVisibleState(state, seat) {
    const isSpec = seat !== 0 && seat !== 1;
    const isEnded = state.phase === 'ended';
    const opp = isSpec ? 1 : (1 - seat);
    const lastRaw = state.actions.length ? Object.assign({}, state.actions[state.actions.length - 1]) : null;
    if (lastRaw && lastRaw.type === 'draw_stock' && !isEnded && lastRaw.seat !== seat) {
      lastRaw.card = -1;
    }
    return {
      rules: Object.assign({}, state.rules),
      seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0,
      dealer: state.dealer,
      turn: state.turn,
      phase: state.phase,
      seat,
      myHand: isSpec ? [] : state.hands[seat].slice(),
      opponentHandCount: isSpec ? state.hands[1].length : state.hands[opp].length,
      handCounts: [state.hands[0].length, state.hands[1].length],
      stockCount: state.stock.length,
      discardPile: state.discardPile.slice(),
      topDiscard: state.discardPile.length ? state.discardPile[state.discardPile.length - 1] : -1,
      initialUpcard: state.initialUpcard,
      knockLimit: state.knockLimit,
      isSpadeDouble: state.isSpadeDouble,
      firstDrawPasses: state.firstDrawPasses,
      justPickedDiscard: state.turn === seat ? state.justPickedDiscard : null,
      pickedUpcards: [state.pickedUpcards[0].slice(), state.pickedUpcards[1].slice()],
      passedUpcards: [state.passedUpcards[0].slice(), state.passedUpcards[1].slice()],
      discardedBy: [state.discardedBy[0].slice(), state.discardedBy[1].slice()],
      actionCount: state.actions.length,
      lastAction: lastRaw,
      result: isEnded && state.result ? JSON.parse(JSON.stringify(state.result)) : null
    };
  }

  function sanitizeStateForPlayer(state, playerId) {
    return getVisibleState(state, playerId === 0 || playerId === 1 ? playerId : -1);
  }

  // Verify 52-card conservation invariant (used in tests & record loader)
  function checkDeckConservation(state) {
    const all = [
      ...state.hands[0],
      ...state.hands[1],
      ...state.stock,
      ...state.discardPile
    ];
    if (all.length !== 52) return { ok: false, reason: 'count=' + all.length };
    const seen = new Set(all);
    if (seen.size !== 52) return { ok: false, reason: 'duplicates' };
    for (const c of all) {
      if (!Number.isInteger(c) || c < 0 || c > 51) return { ok: false, reason: 'invalid_card=' + c };
    }
    return { ok: true };
  }

  // ---------- Game Record Serialization (GIN-RUMMY-RECORD v1) ----------
  function exportRecord(state) {
    const snap = state.initialSnapshot;
    const lines = [
      'GIN-RUMMY-RECORD v1',
      'rules: ' + encodeRules(state.rules),
      'seed: ' + (state.seed >>> 0),
      'dealer: ' + snap.dealer,
      'turn: ' + snap.turn,
      'phase: ' + snap.phase,
      'passes: ' + (snap.firstDrawPasses || 0),
      'h0: ' + snap.hands[0].map(cardCode).join(' '),
      'h1: ' + snap.hands[1].map(cardCode).join(' '),
      'stock: ' + snap.stock.map(cardCode).join(' '),
      'discard: ' + snap.discardPile.map(cardCode).join(' '),
      'actions:'
    ];
    for (const a of state.actions) {
      if (a.type === 'pass_upcard' || a.type === 'big_gin') {
        lines.push(`${a.seat} ${a.type}`);
      } else {
        lines.push(`${a.seat} ${a.type} ${cardCode(a.card)}`);
      }
    }
    return lines.join('\n');
  }

  function parseCardList(str) {
    const trimmed = (str || '').trim();
    if (!trimmed) return [];
    const tokens = trimmed.split(/\s+/);
    const out = [];
    for (const tok of tokens) {
      const c = parseCard(tok);
      if (c === -1) throw new Error('Invalid card code: ' + tok);
      out.push(c);
    }
    return out;
  }

  function parseRecord(text) {
    if (typeof text !== 'string') throw new Error('Empty record');
    const lines = text.replaceAll('\r\n', '\n').trim().split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length || lines[0] !== 'GIN-RUMMY-RECORD v1') {
      throw new Error('Invalid header: expected GIN-RUMMY-RECORD v1');
    }
    const meta = {};
    const actionLines = [];
    let inActions = false;
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (l === 'actions:') { inActions = true; continue; }
      if (inActions) { actionLines.push(l); continue; }
      const colon = l.indexOf(':');
      if (colon === -1) throw new Error('Malformed line: ' + l);
      meta[l.slice(0, colon).trim()] = l.slice(colon + 1).trim();
    }
    const rules = decodeRules(meta.rules);
    const seed = Number(meta.seed || 0) >>> 0;
    const dealer = meta.dealer === '1' ? 1 : 0;
    const turn = meta.turn === '1' ? 1 : 0;
    const phase = ['first_draw', 'draw', 'discard'].includes(meta.phase) ? meta.phase : 'first_draw';
    const passesRaw = Number(meta.passes || 0);
    const firstDrawPasses = Number.isInteger(passesRaw) && passesRaw >= 0 && passesRaw <= 2 ? passesRaw : 0;
    const h0 = parseCardList(meta.h0);
    const h1 = parseCardList(meta.h1);
    const stock = parseCardList(meta.stock);
    const discardPile = parseCardList(meta.discard);

    let state = createGame({ rules, seed, dealer, turn, phase, firstDrawPasses, hands: [h0, h1], stock, discardPile });
    const cons = checkDeckConservation(state);
    if (!cons.ok) throw new Error('Deck conservation failed: ' + cons.reason);

    for (const al of actionLines) {
      const parts = al.split(/\s+/);
      const seat = parts[0] === '0' ? 0 : parts[0] === '1' ? 1 : -1;
      const type = parts[1];
      if (seat === -1 || !type) throw new Error('Invalid action line: ' + al);
      if (type === 'pass_upcard' || type === 'big_gin') {
        state = applyAction(state, seat, { type });
      } else {
        const card = parseCard(parts[2]);
        if (card === -1) throw new Error('Invalid action card: ' + al);
        state = applyAction(state, seat, { type, card });
      }
    }
    return state;
  }

  // ---------- 10 Classic Gin Rummy Strategy / Endgame Puzzles ----------
  // Helper builds a guaranteed 52-card-conserved deal from explicit cards.
  function c(code) {
    const id = parseCard(code);
    if (id === -1) throw new Error('Bad puzzle card: ' + code);
    return id;
  }
  function fillRemainingStock(used, preferredTopCodes) {
    const usedSet = new Set(used);
    const topCards = (preferredTopCodes || []).map(c);
    for (const tc of topCards) usedSet.add(tc);
    const rest = [];
    for (let i = 0; i < 52; i++) if (!usedSet.has(i)) rest.push(i);
    // Stock top is end of array, so preferredTopCodes[0] is next card drawn!
    return rest.concat(topCards.slice().reverse());
  }

  function makePuzzle(def) {
    const h0 = def.h0.map(c);
    const h1 = def.h1.map(c);
    const discard = def.discard.map(c);
    const picked0 = (def.picked0 || []).map(c);
    const picked1 = (def.picked1 || []).map(c);
    const passed1 = (def.passed1 || []).map(c);
    const used = h0.concat(h1, discard);
    let stock;
    if (def.stockSize != null) {
      // Pad leftover unseen into opponent? No, strict 52 conservation!
      // All remaining cards belong in stock (if we need low stock, put rest in discard history!)
      const usedSet = new Set(used);
      const topCards = (def.stockTop || []).map(c);
      topCards.forEach(x => usedSet.add(x));
      const pool = [];
      for (let i = 0; i < 52; i++) if (!usedSet.has(i)) pool.push(i);
      const needStock = Math.max(topCards.length, def.stockSize);
      const extraToDiscard = Math.max(0, pool.length - (needStock - topCards.length));
      const burried = pool.slice(0, extraToDiscard);
      const stockMid = pool.slice(extraToDiscard);
      const fullDiscard = burried.concat(discard);
      stock = stockMid.concat(topCards.slice().reverse());
      return {
        id: def.id,
        idx: def.idx,
        rules: normalizeRules(def.rules),
        dealer: def.dealer != null ? def.dealer : 1,
        turn: def.turn != null ? def.turn : 0,
        phase: def.phase,
        firstDrawPasses: def.firstDrawPasses || 0,
        hands: [h0, h1],
        stock,
        discardPile: fullDiscard,
        pickedUpcards: [picked0, picked1],
        passedUpcards: [[], passed1],
        bestActionType: def.bestActionType,
        bestCards: (def.bestCards || []).map(c)
      };
    }
    stock = fillRemainingStock(used, def.stockTop);
    return {
      id: def.id,
      idx: def.idx,
      rules: normalizeRules(def.rules),
      dealer: def.dealer != null ? def.dealer : 1,
      turn: def.turn != null ? def.turn : 0,
      phase: def.phase,
      firstDrawPasses: def.firstDrawPasses || 0,
      hands: [h0, h1],
      stock,
      discardPile: discard,
      pickedUpcards: [picked0, picked1],
      passedUpcards: [[], passed1],
      bestActionType: def.bestActionType,
      bestCards: (def.bestCards || []).map(c)
    };
  }

  const PUZZLES = [
    // 1. Safe discard vs feeding opponent's picked 7H
    makePuzzle({
      id: 'pz1-safe-discard',
      idx: 1,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['C2', 'D2', 'H2', 'S5', 'S6', 'S7', 'D10', 'DJ', 'DQ', 'H8', 'CA'],
      h1: ['H5', 'H6', 'H7', 'C8', 'D8', 'S8', 'CK', 'DK', 'HK', 'C4'],
      discard: ['C3', 'D4'],
      picked1: ['H7'],
      bestActionType: 'discard',
      bestCards: ['CA']
    }),
    // 2. Cross-meld chained layoff undercut!
    // Knock with 2 points (DA + CA? wait: h0 has 2 points; if h0 knocks with 6?
    // Wait: let's make player 0 face a knock-or-beat puzzle where laying off triggers Gin/Knock!
    // Actually player 0 knocks safely OR player 0 plays knock with best discard (low deadwood=2 instead of high).
    // Even better: h0 has 11 cards, can knock with 2 pts (S2) or greedily keep for Gin — knocking with D2 leaves 2pts vs h1!
    makePuzzle({
      id: 'pz2-undercut-trap',
      idx: 2,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['C3', 'D3', 'H3', 'S4', 'S5', 'S6', 'H9', 'H10', 'HJ', 'C2', 'DK'],
      h1: ['S3', 'S7', 'S8', 'D9', 'D10', 'DJ', 'CA', 'DA', 'C4', 'D4'],
      discard: ['C9', 'D8'],
      stockSize: 4,
      bestActionType: 'knock',
      bestCards: ['DK']
    }),
    // 3. Early knock vs greedy wait (low deadwood 1, stock high)
    makePuzzle({
      id: 'pz3-early-knock',
      idx: 3,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['CA', 'DA', 'HA', 'C5', 'C6', 'C7', 'S9', 'S10', 'SJ', 'D2', 'SK'],
      h1: ['HK', 'DK', 'CK', 'D9', 'D10', 'DQ', 'H4', 'H5', 'S2', 'C9'],
      discard: ['C3'],
      bestActionType: 'knock',
      bestCards: ['SK']
    }),
    // 4. Straight Gin precision draw (take upcard to complete Gin!)
    makePuzzle({
      id: 'pz4-straight-gin',
      idx: 4,
      rules: { variant: 'straight', aceHighLow: false, bigGin: true, undercutBonus: 25, targetScore: 100 },
      phase: 'draw',
      h0: ['CA', 'DA', 'HA', 'S2', 'S3', 'S4', 'H8', 'H9', 'H10', 'D7'],
      h1: ['CK', 'DK', 'HK', 'C9', 'C10', 'CJ', 'S6', 'S7', 'D3', 'D4'],
      discard: ['C2', 'HJ'],
      bestActionType: 'take_discard',
      bestCards: ['HJ']
    }),
    // 5. Oklahoma Spade x2 Knock (upcard S5 -> knock limit 5, x2 score!)
    makePuzzle({
      id: 'pz5-oklahoma-spade',
      idx: 5,
      rules: { variant: 'oklahoma', aceHighLow: false, bigGin: true, undercutBonus: 25, targetScore: 100 },
      phase: 'discard',
      h0: ['C4', 'D4', 'H4', 'S7', 'S8', 'S9', 'D10', 'DJ', 'DQ', 'H3', 'CK'],
      h1: ['C9', 'D9', 'H9', 'C2', 'D2', 'S2', 'H6', 'H7', 'S10', 'SK'],
      discard: ['S5', 'C3'],
      bestActionType: 'knock',
      bestCards: ['CK']
    }),
    // 6. Big Gin (11 cards all melded -> +31 bonus!)
    makePuzzle({
      id: 'pz6-big-gin',
      idx: 6,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['C2', 'D2', 'H2', 'S2', 'H5', 'H6', 'H7', 'C9', 'C10', 'CJ', 'CQ'],
      h1: ['CA', 'DA', 'HA', 'DK', 'HK', 'SK', 'D3', 'D4', 'S7', 'S8'],
      discard: ['S4'],
      bestActionType: 'big_gin',
      bestCards: []
    }),
    // 7. Take upcard to form open-ended run + instant Gin
    makePuzzle({
      id: 'pz7-run-pickup',
      idx: 7,
      rules: DEFAULT_RULES,
      phase: 'draw',
      h0: ['C6', 'C7', 'C8', 'D5', 'H5', 'S5', 'D9', 'D10', 'DJ', 'S8'],
      h1: ['CA', 'SA', 'HA', 'HK', 'DK', 'CK', 'H2', 'H3', 'S9', 'S10'],
      discard: ['D3', 'C9'],
      bestActionType: 'take_discard',
      bestCards: ['C9']
    }),
    // 8. Optimal deadwood split (Set vs Run overlap: 7C can pair with run or set!)
    makePuzzle({
      id: 'pz8-optimal-split',
      idx: 8,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['C5', 'C6', 'C7', 'D7', 'H7', 'S7', 'C8', 'C9', 'D2', 'S3', 'HK'],
      h1: ['CA', 'DA', 'HA', 'S9', 'S10', 'SJ', 'D9', 'D10', 'DQ', 'H2'],
      discard: ['S2'],
      bestActionType: 'knock',
      bestCards: ['HK']
    }),
    // 9. Opening upcard take vs pass (completes a 3-card run!)
    makePuzzle({
      id: 'pz9-opening-take',
      idx: 9,
      rules: DEFAULT_RULES,
      phase: 'first_draw',
      firstDrawPasses: 0,
      h0: ['S8', 'S9', 'C2', 'D2', 'H2', 'HK', 'HQ', 'HJ', 'D4', 'C5'],
      h1: ['CA', 'DA', 'HA', 'C9', 'C10', 'CJ', 'D6', 'D7', 'S3', 'S4'],
      discard: ['S10'],
      bestActionType: 'take_discard',
      bestCards: ['S10']
    }),
    // 10. Endgame wall avoidance knock (stock = 3 cards left, knock before wall!)
    makePuzzle({
      id: 'pz10-wall-knock',
      idx: 10,
      rules: DEFAULT_RULES,
      phase: 'discard',
      h0: ['C3', 'D3', 'H3', 'S6', 'S7', 'S8', 'H10', 'HJ', 'HQ', 'DA', 'SK'],
      h1: ['CA', 'C2', 'C4', 'D9', 'D10', 'DQ', 'S9', 'S10', 'C8', 'H7'],
      discard: ['D5', 'H4'],
      stockSize: 3,
      bestActionType: 'knock',
      bestCards: ['SK']
    })
  ];

  function createGameFromPuzzle(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) throw new Error('Unknown puzzle: ' + puzzleId);
    const st = createGame({
      rules: pz.rules,
      seed: 1000 + pz.idx,
      dealer: pz.dealer,
      turn: pz.turn,
      phase: pz.phase,
      firstDrawPasses: pz.firstDrawPasses,
      hands: pz.hands,
      stock: pz.stock,
      discardPile: pz.discardPile,
      pickedUpcards: pz.pickedUpcards,
      passedUpcards: pz.passedUpcards
    });
    st.puzzleId = pz.id;
    return st;
  }

  const api = {
    SUIT_CODES, SUIT_SYMBOLS, FACE_LABELS,
    DEFAULT_RULES, RULE_PRESETS, PUZZLES,
    suitOf, faceOf, makeCard, cardValue, cardCode, cardLabel, parseCard,
    negZero,
    normalizeRules, encodeRules, decodeRules,
    computeKnockLimit, isOklahomaSpadeDouble,
    createRng, shuffleDeck, sortByRank, sortBySuit,
    isValidSet, checkRun, solveBestMelds, canBigGin,
    canLayoffOntoMeld, applyCardToMeld, computeOptimalLayoffs,
    evaluateDiscards, bestKnockDiscard,
    createGame, cloneState, getLegalActions, applyAction, getVisibleState, sanitizeStateForPlayer,
    checkDeckConservation, exportRecord, parseRecord, createGameFromPuzzle
  };

  root.GinCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
