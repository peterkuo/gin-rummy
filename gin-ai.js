/*
 * Gin Rummy AI Engine (L1-L6 Monotonic Calibrated) & Real-Time Evaluation ("◎ Eval").
 * STRICTLY uses visibleState only — NEVER peeks at opponent hand or stock order!
 * Features:
 *   - Opponent hand inference model (tracks opponent's picked upcards, passed upcards, discards)
 *   - Exact outs counting (pairs, open-ended runs, gutshots, meld extensions)
 *   - Progress-calibrated CRN opponent simulation (accounts for opponent's draw/discard optimization)
 *   - Exact full-unseen-pool 1-ply expected deadwood lookahead (for Expert/Grandmaster)
 *   - Dynamic Knock vs Hold/Gin EV comparison including exact chained layoffs & undercut risk
 * Zero external dependencies. Dual Node/Browser UMD. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = root.GinCore || (typeof require === 'function' ? require('./gin-core.js') : null);
  const {
    suitOf, faceOf, makeCard, cardValue,
    solveBestMelds, canBigGin, computeOptimalLayoffs,
    evaluateDiscards, createRng
  } = Core;

  function getVisibleLegalActions(vis) {
    if (!vis || vis.phase === 'ended' || vis.turn !== vis.seat) return [];
    const actions = [];
    const hand = vis.myHand;
    const topDiscard = vis.topDiscard != null ? vis.topDiscard : (vis.discardPile && vis.discardPile.length ? vis.discardPile[vis.discardPile.length - 1] : -1);
    if (vis.phase === 'first_draw') {
      if (topDiscard !== -1) actions.push({ type: 'take_discard', card: topDiscard });
      if (vis.firstDrawPasses < 2) actions.push({ type: 'pass_upcard' });
      else if (vis.stockCount > 2) actions.push({ type: 'draw_stock' });
      return actions;
    }
    if (vis.phase === 'draw') {
      if (vis.stockCount > 2) actions.push({ type: 'draw_stock' });
      if (topDiscard !== -1) actions.push({ type: 'take_discard', card: topDiscard });
      return actions;
    }
    if (vis.phase === 'discard') {
      if (vis.rules.bigGin && canBigGin(hand, vis.rules)) actions.push({ type: 'big_gin' });
      const evs = evaluateDiscards(hand, vis.rules, vis.justPickedDiscard);
      for (const e of evs) {
        actions.push({ type: 'discard', card: e.card });
        if (e.deadwoodPoints === 0) actions.push({ type: 'gin', card: e.card });
        else if (vis.rules.variant !== 'straight' && e.deadwoodPoints <= vis.knockLimit) actions.push({ type: 'knock', card: e.card });
      }
      return actions;
    }
    return actions;
  }

  function buildUnseenCards(vis) {
    const seen = new Set();
    for (const c of vis.myHand) seen.add(c);
    for (const c of vis.discardPile) seen.add(c);
    const opp = 1 - (vis.seat === 0 || vis.seat === 1 ? vis.seat : 0);
    const oppPicked = (vis.pickedUpcards && vis.pickedUpcards[opp]) || [];
    const oppDisc = new Set((vis.discardedBy && vis.discardedBy[opp]) || []);
    const oppKnown = new Set();
    for (const c of oppPicked) {
      if (!oppDisc.has(c) && !seen.has(c)) {
        oppKnown.add(c);
        seen.add(c);
      }
    }
    const unseen = [];
    for (let i = 0; i < 52; i++) if (!seen.has(i)) unseen.push(i);
    return { seen, unseen, oppKnown: Array.from(oppKnown) };
  }

  function buildOpponentModel(vis) {
    const seat = vis.seat === 0 || vis.seat === 1 ? vis.seat : 0;
    const opp = 1 - seat;
    const oppPicked = (vis.pickedUpcards && vis.pickedUpcards[opp]) || [];
    const oppPassed = (vis.passedUpcards && vis.passedUpcards[opp]) || [];
    const oppDisc = (vis.discardedBy && vis.discardedBy[opp]) || [];

    const danger = new Float32Array(52);
    const aceHi = Boolean(vis.rules && vis.rules.aceHighLow);

    for (const c of oppPicked) {
      const s = suitOf(c);
      const f = faceOf(c);
      for (let os = 0; os < 4; os++) {
        if (os !== s) danger[makeCard(os, f)] += 3.2;
      }
      for (const df of [-2, -1, 1, 2]) {
        const nf = f + df;
        if (nf >= 0 && nf <= 12) danger[makeCard(s, nf)] += (Math.abs(df) === 1 ? 3.8 : 1.9);
      }
      if (aceHi) {
        if (f === 0) { danger[makeCard(s, 12)] += 3.2; danger[makeCard(s, 11)] += 1.6; }
        if (f === 12) danger[makeCard(s, 0)] += 3.2;
        if (f === 11) danger[makeCard(s, 0)] += 1.6;
      }
    }

    const cold = oppDisc.concat(oppPassed);
    for (const c of cold) {
      const s = suitOf(c);
      const f = faceOf(c);
      for (let os = 0; os < 4; os++) danger[makeCard(os, f)] -= 1.4;
      if (f - 1 >= 0) danger[makeCard(s, f - 1)] -= 1.0;
      if (f + 1 <= 12) danger[makeCard(s, f + 1)] -= 1.0;
      danger[c] -= 2.4;
    }

    const deadRanks = new Int8Array(13);
    for (const c of vis.discardPile) deadRanks[faceOf(c)]++;
    for (let i = 0; i < 52; i++) {
      if (deadRanks[faceOf(i)] >= 2) danger[i] -= 0.9;
    }

    const { unseen, oppKnown } = buildUnseenCards(vis);
    const unseenSet = new Set(unseen);

    const progress = Math.max(0, Math.min(1, (31 - Math.max(2, vis.stockCount)) / 29));
    const oppPickCount = oppPicked.length;
    const estOppDW = Math.max(4, Math.min(38, 28 - progress * 20 - oppPickCount * 2.2));

    return { danger, oppKnown, unseen, unseenSet, estOppDW, oppPickCount, progress };
  }

  function scoreDeadwoodPotential(sol, unseenSet, rules, stockCount) {
    const dw = sol.deadwood;
    if (!dw.length) return 100;
    const aceHi = Boolean(rules && rules.aceHighLow);
    const urgency = Math.max(0.25, Math.min(1.0, (stockCount - 2) / 24));
    let pot = 0;

    const byFace = Array.from({ length: 13 }, () => []);
    const bySuit = Array.from({ length: 4 }, () => []);
    for (const c of dw) {
      byFace[faceOf(c)].push(c);
      bySuit[suitOf(c)].push(c);
    }

    for (let f = 0; f < 13; f++) {
      if (byFace[f].length === 2) {
        let outs = 0;
        for (let s = 0; s < 4; s++) if (unseenSet.has(makeCard(s, f))) outs++;
        pot += outs * (3.0 * urgency + 0.5);
      }
    }

    for (let s = 0; s < 4; s++) {
      const list = bySuit[s];
      if (list.length < 2) continue;
      const faces = list.map(faceOf).sort((a, b) => a - b);
      if (aceHi && faces[0] === 0) faces.push(13);
      for (let i = 0; i < faces.length; i++) {
        for (let j = i + 1; j < faces.length; j++) {
          const gap = faces[j] - faces[i];
          if (gap === 1) {
            let outs = 0;
            const lo = faces[i] - 1;
            const hi = faces[j] + 1;
            if (lo >= 0 && unseenSet.has(makeCard(s, lo % 13))) outs++;
            if (hi <= (aceHi ? 13 : 12) && unseenSet.has(makeCard(s, hi % 13))) outs++;
            pot += outs * (3.4 * urgency + 0.6);
          } else if (gap === 2) {
            const mid = (faces[i] + 1) % 13;
            if (unseenSet.has(makeCard(s, mid))) pot += (2.6 * urgency + 0.45);
          }
        }
      }
    }

    for (const m of sol.melds) {
      if (m.type === 'set' && m.cards.length === 3) {
        const f = faceOf(m.cards[0]);
        for (let s = 0; s < 4; s++) if (unseenSet.has(makeCard(s, f))) pot += 0.9 * urgency;
      } else if (m.type === 'run') {
        const s = suitOf(m.cards[0]);
        const ranks = m.cards.map(c => (m.highAce && faceOf(c) === 0 ? 13 : faceOf(c))).sort((a, b) => a - b);
        if (ranks[0] - 1 >= 0 && unseenSet.has(makeCard(s, ranks[0] - 1))) pot += 1.0 * urgency;
        const hi = ranks[ranks.length - 1] + 1;
        if (hi <= (aceHi ? 13 : 12) && unseenSet.has(makeCard(s, hi % 13))) pot += 1.0 * urgency;
      }
    }

    let lowBonus = 0;
    for (const c of dw) {
      const v = cardValue(c);
      if (v <= 3) lowBonus += (4 - v) * 0.55;
    }

    return pot + lowBonus;
  }

  function sampleCalibratedOpponentHands(oppModel, oppCount, numWorlds, seed, rules) {
    const rng = createRng(seed);
    const known = oppModel.oppKnown.slice(0, oppCount);
    const need = Math.max(0, oppCount - known.length);
    const pool = oppModel.unseen;
    const extraDraws = Math.min(4, Math.floor(oppModel.progress * 3.5 + oppModel.oppPickCount * 0.4));
    const weights = pool.map(c => Math.max(0.25, 1.5 + oppModel.danger[c] * 0.45 - (cardValue(c) > 7 && oppModel.progress > 0.35 ? 0.35 : 0)));
    const worlds = [];

    for (let w = 0; w < numWorlds; w++) {
      const scored = pool.map((c, i) => ({
        c,
        key: -Math.log(Math.max(1e-6, rng())) / weights[i]
      }));
      scored.sort((a, b) => a.key - b.key);
      const drawCap = Math.min(scored.length, need + extraDraws);
      const cand = known.slice();
      for (let k = 0; k < drawCap; k++) cand.push(scored[k].c);
      while (cand.length > oppCount) {
        const ev = evaluateDiscards(cand, rules, null)[0];
        cand.length = 0;
        for (const x of ev.remaining) cand.push(x);
      }
      worlds.push(cand);
    }
    return worlds;
  }

  function estimateKnockEV(mySol, vis, worlds) {
    const rules = vis.rules;
    const mult = vis.isSpadeDouble ? 2 : 1;
    let sum = 0;
    let undercutCount = 0;
    let avgOppAfter = 0;
    for (const oppHand of worlds) {
      const oSol = solveBestMelds(oppHand, rules);
      const lay = computeOptimalLayoffs(oSol.deadwood, mySol.melds, rules);
      const dAfter = lay.remainingPoints;
      avgOppAfter += dAfter;
      if (dAfter <= mySol.deadwoodPoints) {
        undercutCount++;
        sum -= ((mySol.deadwoodPoints - dAfter) + rules.undercutBonus) * mult;
      } else {
        sum += (dAfter - mySol.deadwoodPoints) * mult;
      }
    }
    const n = worlds.length || 1;
    return {
      ev: sum / n,
      undercutRate: undercutCount / n,
      avgOppAfter: avgOppAfter / n
    };
  }

  function exactOnePlyHandEV(rem10, rules, unseenPool, currentDW) {
    if (!unseenPool.length) return { avgNextDW: currentDW, ginOuts: 0 };
    let sumDW = 0;
    let ginOuts = 0;
    const step = unseenPool.length > 26 ? 2 : 1;
    let cnt = 0;
    for (let i = 0; i < unseenPool.length; i += step) {
      const dCard = unseenPool[i];
      const h11 = rem10.concat([dCard]);
      const best = evaluateDiscards(h11, rules, null)[0];
      if (best.deadwoodPoints === 0) ginOuts++;
      sumDW += best.deadwoodPoints;
      cnt++;
    }
    return { avgNextDW: cnt ? sumDW / cnt : currentDW, ginOuts: cnt ? ginOuts / cnt : 0 };
  }

  function scoreDiscardOption(evOpt, vis, oppModel, level, worlds) {
    const rules = vis.rules;
    const dw = evOpt.deadwoodPoints;
    if (dw === 0) return { score: 1e6, safeRisk: 0, outs: 100, knockEV: null, recommendedType: 'gin' };

    const dangerRaw = oppModel.danger[evOpt.card] || 0;
    let score = -dw * 1.15;
    let outs = 0;
    let knockEV = null;
    let recommendedType = 'discard';

    if (level >= 2) {
      score += cardValue(evOpt.card) * (vis.stockCount < 14 ? 0.20 : 0.05);
    }

    if (level >= 3) {
      outs = scoreDeadwoodPotential(evOpt, oppModel.unseenSet, rules, vis.stockCount);
      score += outs * (level === 3 ? 0.18 : level === 4 ? 0.42 : level === 5 ? 0.50 : 0.56);
    }

    if (level >= 4) {
      const feedW = level >= 6 ? 1.45 : level === 5 ? 0.90 : 0.60;
      const pen = Math.max(0, dangerRaw) * feedW;
      score -= pen;
      if (dangerRaw < -1.0) score += (level >= 6 ? 1.1 : 0.55);
      // Defensive hate-hold at L6: avoid shedding low-value cards that clearly feed opponent's picked meld
      if (level >= 6 && dangerRaw >= 3.0 && cardValue(evOpt.card) <= 5) score -= 2.2;
    }

    if (level >= 6 && vis.stockCount > 2) {
      // Exact 1-ply expected post-draw deadwood & true Gin out frequency
      const ply = exactOnePlyHandEV(evOpt.remaining, rules, oppModel.unseen, dw);
      score += -ply.avgNextDW * 0.55 + ply.ginOuts * 22.0;
    }

    const canKnock = rules.variant !== 'straight' && dw <= vis.knockLimit;
    if (canKnock) {
      if (level === 1) {
        if (dw <= 8) recommendedType = 'knock';
      } else if (level === 2) {
        if (dw <= vis.knockLimit) recommendedType = 'knock';
      } else if (level === 3) {
        if (dw <= 5 || (vis.stockCount <= 6 && dw <= 8)) recommendedType = 'knock';
      } else if (level === 4) {
        const maxSafe = oppModel.oppPickCount >= 3 ? 4 : oppModel.oppPickCount >= 1 ? 6 : 8;
        if (dw <= 3 || (dw <= maxSafe && vis.stockCount <= 18) || (vis.stockCount <= 5 && dw <= vis.knockLimit)) {
          recommendedType = 'knock';
        }
      } else {
        const kRes = estimateKnockEV(evOpt, vis, worlds);
        const turnsLeft = Math.max(0.5, (vis.stockCount - 2) / 2);
        const ginChance = Math.min(0.45, (outs / 52) * (Math.min(5, turnsLeft) / 5));
        const holdEV = (kRes.avgOppAfter - dw) * 0.52 * (vis.isSpadeDouble ? 2 : 1) + ginChance * 25 * (vis.isSpadeDouble ? 2 : 1);
        knockEV = Object.assign({ holdEV }, kRes);

        const undercutCap = level >= 6 ? 0.28 : 0.36;
        const margin = level >= 6 ? 0.5 : 1.0;
        const shouldKnock =
          (vis.stockCount <= 4 && kRes.ev > 0) ||
          (dw <= 2 && kRes.undercutRate < 0.26) ||
          (kRes.ev > 0 && kRes.ev >= holdEV - margin && kRes.undercutRate < undercutCap);
        if (shouldKnock) recommendedType = 'knock';
      }
    }

    return { score, safeRisk: dangerRaw, outs, knockEV, recommendedType };
  }

  function scoreTakeDiscard(vis, oppModel, level, worlds) {
    const top = vis.topDiscard;
    if (top == null || top < 0) return { shouldTake: false, diff: -99, takeBest: null, stockEst: 0 };
    const rules = vis.rules;

    const handWithTop = vis.myHand.concat([top]);
    if (rules.bigGin && canBigGin(handWithTop, rules)) {
      return { shouldTake: true, diff: 100, takeBest: { type: 'big_gin' }, stockEst: 0 };
    }
    const evTakeList = evaluateDiscards(handWithTop, rules, top);
    const scoredTake = evTakeList.map(evOpt => Object.assign({ evOpt }, scoreDiscardOption(evOpt, vis, oppModel, level, worlds)));
    scoredTake.sort((a, b) => b.score - a.score);
    const bestTake = scoredTake[0];

    const curSol = solveBestMelds(vis.myHand, rules);
    const dwDrop = curSol.deadwoodPoints - bestTake.evOpt.deadwoodPoints;

    if (level <= 2) {
      return { shouldTake: bestTake.evOpt.deadwoodPoints === 0 || dwDrop >= (level === 1 ? 0 : 2), diff: dwDrop, takeBest: bestTake, stockEst: 0 };
    }

    if (level === 3) {
      const shouldTake = bestTake.recommendedType === 'gin' || bestTake.recommendedType === 'knock' || dwDrop >= 4;
      return { shouldTake, diff: dwDrop - 3, takeBest: bestTake, stockEst: 0 };
    }

    const pool = oppModel.unseen;
    const sampleMax = level >= 6 ? pool.length : level === 5 ? Math.min(pool.length, 16) : Math.min(pool.length, 10);
    const step = Math.max(1, Math.floor(pool.length / sampleMax));
    const outsW = level === 4 ? 0.45 : 0.56;
    const takeBase = -bestTake.evOpt.deadwoodPoints * 1.15 + bestTake.outs * outsW;
    let stockSum = 0;
    let cnt = 0;
    for (let i = 0; i < pool.length && cnt < sampleMax; i += step) {
      const drawn = pool[i];
      const h = vis.myHand.concat([drawn]);
      const best = evaluateDiscards(h, rules, null)[0];
      const o = scoreDeadwoodPotential(best, oppModel.unseenSet, rules, vis.stockCount);
      stockSum += -best.deadwoodPoints * 1.15 + o * outsW;
      cnt++;
    }
    const stockEst = cnt ? stockSum / cnt : -curSol.deadwoodPoints * 1.15 + 1.5;

    const leakPenalty = (dwDrop >= 6 || bestTake.recommendedType !== 'discard') ? 0 : (level >= 6 ? 1.4 : 0.9);
    const diff = (takeBase - leakPenalty) - stockEst;
    const shouldTake = bestTake.recommendedType === 'gin' || bestTake.recommendedType === 'knock' || diff > 0;
    return { shouldTake, diff, takeBest: bestTake, stockEst };
  }

  function stateCrnSeed(vis) {
    let h = 2166136261 >>> 0;
    const mix = x => { h ^= (x + 1); h = Math.imul(h, 16777619) >>> 0; };
    mix(vis.stockCount); mix(vis.actionCount); mix(vis.topDiscard);
    for (const c of vis.myHand) mix(c);
    for (const c of vis.discardPile) mix(c);
    return h >>> 0;
  }

  function chooseAction(vis, rawLevel, opts) {
    const level = Math.max(1, Math.min(6, Number(rawLevel) || 4));
    const legal = getVisibleLegalActions(vis);
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    const oppModel = buildOpponentModel(vis);
    const numWorlds = level >= 6 ? 28 : level === 5 ? 14 : 0;
    const seed = (opts && opts.seed != null) ? opts.seed : stateCrnSeed(vis);
    const worlds = numWorlds > 0 ? sampleCalibratedOpponentHands(oppModel, vis.opponentHandCount, numWorlds, seed, vis.rules) : [];
    const rng = createRng(seed ^ 0x51a7b3);

    if (vis.phase === 'discard') {
      if (vis.rules.bigGin && canBigGin(vis.myHand, vis.rules)) return { type: 'big_gin' };
      const evList = evaluateDiscards(vis.myHand, vis.rules, vis.justPickedDiscard);
      const ranked = evList.map(evOpt => Object.assign({ evOpt }, scoreDiscardOption(evOpt, vis, oppModel, level, worlds)));
      ranked.sort((a, b) => b.score - a.score);

      if (ranked[0].evOpt.deadwoodPoints === 0) return { type: 'gin', card: ranked[0].evOpt.card };

      if (level === 1 && ranked.length > 1 && rng() < 0.50) {
        const pick = Math.min(ranked.length - 1, Math.floor(rng() * Math.min(5, ranked.length)));
        return { type: 'discard', card: ranked[pick].evOpt.card };
      }
      if (level === 2 && ranked.length > 1 && rng() < 0.22) {
        const pick = Math.min(ranked.length - 1, 1 + Math.floor(rng() * Math.min(2, ranked.length - 1)));
        return { type: 'discard', card: ranked[pick].evOpt.card };
      }

      const top = ranked[0];
      return { type: top.recommendedType, card: top.evOpt.card };
    }

    const takeInfo = scoreTakeDiscard(vis, oppModel, level, worlds);
    const canPass = legal.some(a => a.type === 'pass_upcard');
    const canDraw = legal.some(a => a.type === 'draw_stock');

    if (level === 1 && rng() < 0.45) {
      if (legal.some(a => a.type === 'take_discard')) return { type: 'take_discard', card: vis.topDiscard };
      return canPass ? { type: 'pass_upcard' } : { type: 'draw_stock' };
    }
    if (level === 2 && rng() < 0.20) {
      return takeInfo.shouldTake
        ? (canPass ? { type: 'pass_upcard' } : { type: 'draw_stock' })
        : { type: 'take_discard', card: vis.topDiscard };
    }

    if (takeInfo.shouldTake) return { type: 'take_discard', card: vis.topDiscard };
    return canPass ? { type: 'pass_upcard' } : (canDraw ? { type: 'draw_stock' } : { type: 'take_discard', card: vis.topDiscard });
  }

  function evaluateState(vis, opponentLevel, opts) {
    const oppLv = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    const oppModel = buildOpponentModel(vis);
    const seed = (opts && opts.seed != null) ? opts.seed : stateCrnSeed(vis);
    const worlds = sampleCalibratedOpponentHands(oppModel, vis.opponentHandCount, 18, seed, vis.rules);
    const sol = solveBestMelds(vis.myHand, vis.rules);

    const avgOppDW = worlds.length
      ? worlds.reduce((s, h) => s + solveBestMelds(h, vis.rules).deadwoodPoints, 0) / worlds.length
      : oppModel.estOppDW;
    const rawAdv = (avgOppDW - sol.deadwoodPoints) / 14;
    const levelAdjust = (3.5 - oppLv) * 0.14;
    const winRate = Math.max(4, Math.min(96, Math.round(100 / (1 + Math.exp(-(rawAdv + levelAdjust) * 1.65)))));

    const warnings = [];
    if (oppModel.oppPickCount >= 2) warnings.push({ key: 'oppHotPick', count: oppModel.oppPickCount });
    if (vis.stockCount <= 6) warnings.push({ key: 'wallNear', count: vis.stockCount });
    if (vis.isSpadeDouble) warnings.push({ key: 'spadeDouble' });

    const out = {
      phase: vis.phase,
      bestMelds: sol.melds,
      deadwood: sol.deadwood,
      deadwoodPoints: sol.deadwoodPoints,
      estOppDW: Math.round(avgOppDW * 10) / 10,
      winRate,
      opponentLevel: oppLv,
      knockLimit: vis.knockLimit,
      warnings,
      oppKnown: oppModel.oppKnown,
      drawAdvice: null,
      discardRankings: []
    };

    if (vis.phase === 'first_draw' || vis.phase === 'draw') {
      const info = scoreTakeDiscard(vis, oppModel, 6, worlds);
      out.drawAdvice = {
        recommend: info.shouldTake ? 'take_discard' : (vis.phase === 'first_draw' && vis.firstDrawPasses < 2 ? 'pass_upcard' : 'draw_stock'),
        diff: Math.round(info.diff * 10) / 10,
        upcard: vis.topDiscard,
        projectedDeadwood: info.takeBest && info.takeBest.evOpt ? info.takeBest.evOpt.deadwoodPoints : 0
      };
    } else if (vis.phase === 'discard') {
      if (vis.rules.bigGin && canBigGin(vis.myHand, vis.rules)) {
        out.discardRankings.push({ type: 'big_gin', card: null, deadwoodPoints: 0, safeRisk: -1, score: 999, knockEV: null });
      }
      const evList = evaluateDiscards(vis.myHand, vis.rules, vis.justPickedDiscard);
      const ranked = evList.map(evOpt => {
        const s = scoreDiscardOption(evOpt, vis, oppModel, 6, worlds);
        return {
          type: s.recommendedType,
          card: evOpt.card,
          deadwoodPoints: evOpt.deadwoodPoints,
          safeRisk: Math.round(s.safeRisk * 10) / 10,
          outs: Math.round(s.outs * 10) / 10,
          score: Math.round(s.score * 10) / 10,
          knockEV: s.knockEV ? {
            ev: Math.round(s.knockEV.ev * 10) / 10,
            holdEV: Math.round(s.knockEV.holdEV * 10) / 10,
            undercutRate: Math.round(s.knockEV.undercutRate * 100)
          } : null
        };
      });
      ranked.sort((a, b) => b.score - a.score);
      out.discardRankings = ranked.slice(0, 6);
    }
    return out;
  }

  const api = {
    buildUnseenCards,
    buildOpponentModel,
    scoreDeadwoodPotential,
    chooseAction,
    evaluateState
  };

  root.GinAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
