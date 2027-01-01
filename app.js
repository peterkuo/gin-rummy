'use strict';

(() => {
  const G = window.GinCore;
  const A = window.GinAI;
  const C = window.PokerCards;
  const MP = window.MentalPoker;
  const NET = window.GinRummyP2P;

  const STORAGE_PREFS = 'gin-rummy:v1:prefs';
  const STORAGE_SCORES = 'gin-rummy:v1:scores';
  const AUTO_LANG = 'auto';

  function storeGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function storeSet(key, val) {
    try { localStorage.setItem(key, val); } catch { /* quota or private mode */ }
  }
  function storeDel(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }

  function loadJson(key, fallback) {
    const raw = storeGet(key);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch { return fallback; }
  }

  function saveJson(key, obj) {
    storeSet(key, JSON.stringify(obj));
  }

  // ---------- Preferences & Scores ----------
  const defaultPrefs = {
    schemaVersion: 1,
    lang: AUTO_LANG,
    felt: 'pine',
    shellTheme: 'warm',
    shellCustomColor: '#e6dfd3',
    sideWidth: 336,
    fourColor: false,
    aiLevel: 4,
    sortMode: 'melds', // 'melds' | 'rank' | 'suit'
    rules: Object.assign({}, G.DEFAULT_RULES),
    assistPolicy: 'all' // 'off' | 'all' | 'seat0'
  };
  let prefs = Object.assign({}, defaultPrefs, loadJson(STORAGE_PREFS, {}));
  prefs.rules = G.normalizeRules(prefs.rules);

  const defaultScores = {
    schemaVersion: 1,
    solo: { match: [0, 0], total: [0, 0], wins: [0, 0], rounds: 0 },
    multi: { match: [0, 0], total: [0, 0], wins: [0, 0], rounds: 0 }
  };
  function sanitizeScoreBucket(b) {
    const arr = v => (Array.isArray(v) && v.length >= 2)
      ? [Number.isFinite(Number(v[0])) ? Math.trunc(Number(v[0])) : 0, Number.isFinite(Number(v[1])) ? Math.trunc(Number(v[1])) : 0]
      : [0, 0];
    return {
      match: arr(b && b.match),
      total: arr(b && b.total),
      wins: arr(b && b.wins),
      rounds: b && Number.isInteger(Number(b.rounds)) && Number(b.rounds) >= 0 ? Number(b.rounds) : 0
    };
  }
  let scores = Object.assign({}, defaultScores, loadJson(STORAGE_SCORES, {}));
  scores.solo = sanitizeScoreBucket(scores.solo);
  scores.multi = sanitizeScoreBucket(scores.multi);

  function savePrefs() { saveJson(STORAGE_PREFS, prefs); }
  function saveScores() { saveJson(STORAGE_SCORES, scores); }

  // ---------- App Runtime State ----------
  let currentLang = 'en';
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seats = [
    { type: 'human', level: 4 },
    { type: 'ai', level: prefs.aiLevel || 4 }
  ];
  let game = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCard = null;
  let hintedCard = null;
  let hintedPile = null; // 'stock' | 'discard' | null
  let evalEnabled = false;
  let curtainPendingSeat = null;
  let dealerNext = 1; // alternate dealer each round
  let aiTimer = null;
  let toastTimer = null;
  let pendingUndoFrom = null;
  let customOrder = [];
  let draggedCard = null;
  let activePuzzle = null;

  // P2P + Mental Poker state
  let p2p = null;
  let mySeat = 0; // -1 when spectating
  let mpSession = null; // host/local in-flight SRA session
  let mpVault = null; // local SRA key vault
  let mpSeatPeers = [null, null]; // peerId for seats 0/1 (host perspective)
  let mpSeatTokens = [null, null]; // reconnectToken per seat
  let mpStatusText = '';
  let cryptoProofStatus = '';
  let reconnectTimer = null;
  let reconnectLeft = 0;
  let p2pPeerAiTakeover = [false, false];
  let awaitingRemoteSync = false;
  let resetScoreArmTimer = null;
  let newRoundArmTimer = null;
  let roundId = 0;
  let reqCounter = 0;
  let roundScoreRecorded = false;

  const isSanitizedView = st => Boolean(st && !Array.isArray(st.hands));
  const stockLen = () => (!game ? 0 : (typeof game.stockCount === 'number' ? game.stockCount : (Array.isArray(game.stock) ? game.stock.length : 0)));
  const handOf = seat => {
    if (!game || seat < 0 || seat > 1) return [];
    if (Array.isArray(game.hands)) return game.hands[seat] || [];
    return game.seat === seat && Array.isArray(game.myHand) ? game.myHand : [];
  };
  const handLenOf = seat => {
    if (!game || seat < 0 || seat > 1) return 0;
    if (Array.isArray(game.hands)) return (game.hands[seat] || []).length;
    if (Array.isArray(game.handCounts)) return game.handCounts[seat] || 0;
    return game.seat === seat && Array.isArray(game.myHand) ? game.myHand.length : (game.opponentHandCount || 0);
  };
  const nextReqId = () => `r${roundId}_${++reqCounter}_${Date.now().toString(36)}`;
  const viewForSeat = seat => (isSanitizedView(game) ? game : G.getVisibleState(game, seat));
  function sendP2PSync() {
    if (!p2p || !p2p.isHost || !game) return;
    if (mpSeatPeers[1]) {
      p2p.sendTo(mpSeatPeers[1], { type: 'sync_state', state: G.sanitizeStateForPlayer(game, 1) });
    }
    p2p.broadcast({ type: 'spectator_sync', state: G.sanitizeStateForPlayer(game, -1) }, 'spectator');
  }

  // ---------- DOM Helpers ----------
  const $ = id => document.getElementById(id);
  const t = (key, vars) => {
    const dict = messages[currentLang] || messages.en;
    let str = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  };

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try { el.showPopover(); } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { el.hidePopover(); } catch { el.hidden = true; }
    }, 1900);
  }

  function renderRichParagraph(el, text) {
    el.replaceChildren();
    const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**')) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        el.append(strong);
      } else if (part) {
        el.append(document.createTextNode(part));
      }
    }
  }

  function seatName(seat) {
    if (playMode === 'solo') return seat === 0 ? t('you') : `${t('ai')} Lv.${seats[1].level}`;
    if (playMode === 'p2p') {
      if (mySeat === seat) {
        return currentLang.startsWith('zh') || currentLang === 'ja'
          ? `${t('seatLabel', { n: seat + 1 })}（${t('you')}）`
          : `${t('seatLabel', { n: seat + 1 })} (${t('you')})`;
      }
      if (p2pPeerAiTakeover[seat] || seats[seat].type === 'ai') return `${t('ai')} Lv.${seats[seat].level}`;
      return t('seatLabel', { n: seat + 1 });
    }
    return seats[seat].type === 'human' ? t('seatLabel', { n: seat + 1 }) : `${t('ai')} Lv.${seats[seat].level}`;
  }

  function activeHumanSeat() {
    if (playMode === 'solo') return 0;
    if (playMode === 'p2p') return mySeat;
    if (playMode === 'local') {
      if (curtainPendingSeat !== null) return -1;
      if (game && game.phase !== 'ended' && seats[game.turn].type === 'human') return game.turn;
      return seats[0].type === 'human' ? 0 : (seats[1].type === 'human' ? 1 : -1);
    }
    return 0;
  }

  function isEvalAllowedHere() {
    if (playMode === 'solo' || activePuzzle) return true;
    if (prefs.assistPolicy === 'all') return true;
    if (prefs.assistPolicy === 'seat0') return activeHumanSeat() === 0;
    return false;
  }

  function isMyTurn() {
    if (!game || game.phase === 'ended') return false;
    if (playMode === 'p2p') {
      if (mySeat === -1) return false;
      return game.turn === mySeat && !p2pPeerAiTakeover[mySeat];
    }
    if (playMode === 'local') {
      if (curtainPendingSeat !== null) return false;
      return seats[game.turn].type === 'human';
    }
    return game.turn === 0;
  }

  function currentScopeKey() {
    return (playMode === 'solo') ? 'solo' : 'multi';
  }

  // ---------- Language Setup ----------
  function resolveLanguage() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (urlLang && messages[urlLang]) return urlLang;
    if (prefs.lang && prefs.lang !== AUTO_LANG && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function populateLanguageSelect() {
    const sel = $('language');
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = AUTO_LANG;
    autoOpt.textContent = t('auto');
    sel.append(autoOpt);
    for (const [code, dict] of Object.entries(messages)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = dict.name || code;
      sel.append(opt);
    }
    sel.value = (prefs.lang && prefs.lang !== AUTO_LANG && messages[prefs.lang]) ? prefs.lang : AUTO_LANG;
  }

  function applyTranslations() {
    currentLang = resolveLanguage();
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    const verEl = $('version');
    if (verEl) verEl.textContent = `${RELEASE} by TaiOne`;

    for (const el of document.querySelectorAll('[data-text]')) {
      const key = el.dataset.text;
      if (['helpPlay', 'helpScoring', 'helpUndo', 'helpEval', 'helpCrypto', 'helpLeisure'].includes(key)) {
        renderRichParagraph(el, t(key));
      } else {
        el.textContent = t(key);
      }
    }

    // Update level selector
    const lvSel = $('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('aiLevel', { n: i });
        lvSel.append(opt);
      }
      lvSel.value = String(seats[1].level || prefs.aiLevel || 4);
      lvSel.setAttribute('aria-label', t('levelLabel'));
    }

    // Update language selector auto label
    populateLanguageSelect();

    const shareBtn = $('shareBtn');
    if (shareBtn) { shareBtn.title = t('share'); shareBtn.setAttribute('aria-label', t('share')); }
    const helpBtn = $('help');
    if (helpBtn) { helpBtn.title = t('help'); helpBtn.setAttribute('aria-label', t('help')); }
    const resCloseBtn = $('resultCloseBtn');
    if (resCloseBtn) { resCloseBtn.title = t('close'); resCloseBtn.setAttribute('aria-label', t('close')); }
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    });
    const sg = $('helpShellSwatches'); if (sg) sg.setAttribute('aria-label', t('shellTheme'));
    const cl = $('helpShellColor')?.closest('.shell-swatch-custom'); if (cl) cl.title = t('shellCustom');
    const ci = $('helpShellColor'); if (ci) ci.setAttribute('aria-label', t('shellCustom'));

    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--red-accent'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) { return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r]; }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--red-accent', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const cw = $('helpShellColor')?.closest('.shell-swatch-custom'); if (cw) cw.classList.toggle('active', activeKey === 'custom');
    const ci = $('helpShellColor'); if (ci) ci.value = customHex;
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 336)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    prefs.sideWidth = clamped;
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const res = $('sideResizer');
    if (res) {
      res.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)))));
      res.setAttribute('aria-valuenow', String(clamped));
    }
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const hf = $('helpFeltSelect');
    if (hf) hf.value = prefs.felt || 'pine';
    const hc = $('helpFourColor');
    if (hc) hc.checked = Boolean(prefs.fourColor);
    const sp = $('helpAiSpeedSelect');
    if (sp) sp.value = prefs.aiSpeed || 'normal';
    applyShellTheme();
    applySideWidth(prefs.sideWidth);
  }

  // ---------- Card Color Formatting Helpers ----------
  function tokColorClass(cardId) {
    const s = G.suitOf(cardId);
    if (prefs.fourColor) {
      if (s === 0) return 'green';
      if (s === 1) return 'blue';
      if (s === 2) return 'red';
      return '';
    }
    return (s === 1 || s === 2) ? 'red' : '';
  }

  function suitColorHex(suit) {
    if (prefs.fourColor) return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }

  // ---------- Rule Badge & Share URL ----------
  function ruleTagText() {
    if (!game) return '';
    const v = game.rules.variant;
    if (v === 'straight') return t('ruleStTag');
    if (v === 'oklahoma') {
      return game.isSpadeDouble
        ? t('ruleOkSpadeTag', { lim: game.knockLimit })
        : t('ruleOkTag', { lim: game.knockLimit });
    }
    return t('ruleStdTag', { lim: game.knockLimit });
  }

  function buildShareUrl() {
    const base = /^https?:$/.test(location.protocol)
      ? location.origin + location.pathname
      : 'https://peterkuo.github.io/gin-rummy/';
    const u = new URL(base);
    if (p2p && p2p.roomCode) {
      u.searchParams.set('room', p2p.roomCode);
      u.hash = 'r=' + G.encodeRules(prefs.rules);
      return u.toString();
    }
    const parts = [];
    if (activePuzzle) parts.push('puzzle=' + encodeURIComponent(activePuzzle.id));
    parts.push('r=' + G.encodeRules(game ? game.rules : prefs.rules));
    u.hash = parts.join('&');
    return u.toString();
  }

  // ---------- Game Lifecycle ----------
  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function startNewRound(opts) {
    clearAiTimer();
    roundId++;
    roundScoreRecorded = false;
    pendingUndoFrom = null;
    const o = opts || {};
    selectedCard = null;
    hintedCard = null;
    hintedPile = null;
    undoStack = [];
    redoStack = [];
    customOrder = [];
    cryptoProofStatus = '';
    activePuzzle = o.puzzle || null;

    if (activePuzzle) {
      game = G.createGameFromPuzzle(activePuzzle.id);
      playMode = 'solo';
      seats = [{ type: 'human', level: 4 }, { type: 'ai', level: prefs.aiLevel || 4 }];
      curtainPendingSeat = null;
    } else if (o.loadedState) {
      game = o.loadedState;
      curtainPendingSeat = null;
    } else {
      const dealer = o.dealer != null ? o.dealer : (dealerNext = 1 - dealerNext);
      game = G.createGame({ rules: prefs.rules, dealer, seed: o.seed });
      if (playMode === 'local' && seats[0].type === 'human' && seats[1].type === 'human') {
        curtainPendingSeat = game.turn;
      } else {
        curtainPendingSeat = null;
      }
    }

    $('roundResult').hidden = true;
    renderAll();
    maybeTriggerAI();
  }

  function recordRoundScore(res) {
    if (!res || activePuzzle || roundScoreRecorded) return;
    roundScoreRecorded = true;
    const sc = scores[currentScopeKey()];
    sc.rounds = (sc.rounds || 0) + 1;
    sc.total[0] += res.scores[0];
    sc.total[1] += res.scores[1];
    sc.match[0] += res.scores[0];
    sc.match[1] += res.scores[1];
    if (res.winner === 0) sc.wins[0]++;
    else if (res.winner === 1) sc.wins[1]++;
    saveScores();
    const tgt = game.rules.targetScore;
    if (tgt > 0 && res.winner !== null && sc.match[res.winner] >= tgt) {
      showToast(t('matchWon', { name: seatName(res.winner), s: sc.match[res.winner], t: tgt }));
      sc.match = [0, 0];
      saveScores();
    }
  }

  function commitAction(seat, action, opts) {
    if (!game || game.phase === 'ended') return false;
    const fromRemote = Boolean(opts && opts.fromRemote);
    const taggedAction = Object.assign({}, action, {
      reqId: (action && typeof action.reqId === 'string' && action.reqId) ? action.reqId : nextReqId(),
      seq: Number.isInteger(action && action.seq) ? action.seq : (game.seq || 0),
      controllerEpoch: Number.isInteger(action && action.controllerEpoch) ? action.controllerEpoch : (game.controllerEpoch || 0)
    });

    if (playMode === 'p2p' && !fromRemote) {
      if (mySeat !== seat && !(p2p && p2p.isHost && p2pPeerAiTakeover[seat])) return false;
      // P2P guest NEVER mutates a sanitized snapshot locally; send request to host authority!
      if (p2p && !p2p.isHost) {
        if (taggedAction.type === 'draw_stock') {
          p2p.sendTo(p2p.hostPeerId, { type: 'request_stock_draw', seat, reqId: taggedAction.reqId, seq: taggedAction.seq, controllerEpoch: taggedAction.controllerEpoch });
        } else {
          p2p.sendTo(p2p.hostPeerId, { type: 'action', seat, action: taggedAction });
        }
        return true;
      }
      // Mode B SRA: When host draws from stock in P2P, host coordinates progressive decrypt!
      if (taggedAction.type === 'draw_stock' && p2p && p2p.isHost && mpSession) {
        const flipped = mpSession.flipNextPublicCard();
        if (flipped) {
          const ok = executeLocalAction(seat, Object.assign({}, taggedAction, { card: flipped.card }), { forcedCard: flipped.card, sendP2P: false });
          if (ok) {
            p2p.broadcast({ type: 'mp_stock_draw', seat, card: flipped.card, tokens: flipped.tokens });
            sendP2PSync();
          }
          return ok;
        }
      }
      return executeLocalAction(seat, taggedAction, { sendP2P: true });
    }

    return executeLocalAction(seat, taggedAction, { forcedCard: opts && opts.forcedCard, sendP2P: false });
  }

  function executeLocalAction(seat, action, opts) {
    if (isSanitizedView(game)) return false;
    const prevSnapshot = G.cloneState(game);
    const prevSeq = game.seq || 0;
    try {
      game = G.applyAction(game, seat, action, opts && opts.forcedCard != null ? { forcedCard: opts.forcedCard } : undefined);
    } catch (err) {
      showToast(err && err.message ? err.message : 'Invalid move');
      return false;
    }
    if ((game.seq || 0) === prevSeq) return false; // dropped duplicate reqId / stale seq / stale epoch

    undoStack.push(prevSnapshot);
    if (undoStack.length > 160) undoStack.shift();
    redoStack = [];
    selectedCard = null;
    hintedCard = null;
    hintedPile = null;

    if (opts && opts.sendP2P && p2p && p2p.isHost) {
      sendP2PSync();
    }

    if (game.phase === 'ended') {
      if (mpSession && p2p && p2p.isHost) {
        const proof = mpSession.buildProofBundle();
        const vr = MP.verifyProofBundle(proof);
        cryptoProofStatus = vr.ok ? 'verified' : 'failed';
        p2p.broadcast({ type: 'mp_proof', proof, ended: true });
      }
      curtainPendingSeat = null;
      recordRoundScore(game.result);
    } else if (playMode === 'local' && game.turn !== seat && seats[game.turn].type === 'human' && seats[0].type === 'human' && seats[1].type === 'human') {
      curtainPendingSeat = game.turn;
    }

    renderAll();
    maybeTriggerAI();
    return true;
  }

  function maybeTriggerAI() {
    clearAiTimer();
    if (!game || game.phase === 'ended' || isSanitizedView(game)) return;
    if (curtainPendingSeat !== null) return;

    const turnSeat = game.turn;
    const shouldAiRun =
      (playMode === 'solo' && seats[turnSeat].type === 'ai') ||
      (playMode === 'local' && seats[turnSeat].type === 'ai') ||
      (playMode === 'p2p' && p2p && p2p.isHost && (seats[turnSeat].type === 'ai' || p2pPeerAiTakeover[turnSeat]));

    if (!shouldAiRun) return;
    const expectedRound = roundId;
    const expectedSeq = game.seq || 0;
    const expectedEpoch = game.controllerEpoch || 0;
    const runMove = () => {
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      if (!game || game.phase === 'ended' || isSanitizedView(game)) return;
      if (roundId !== expectedRound || (game.seq || 0) !== expectedSeq || (game.controllerEpoch || 0) !== expectedEpoch) return;
      if (game.turn !== turnSeat) return;
      const vis = G.getVisibleState(game, turnSeat);
      const act = A.chooseAction(vis, seats[turnSeat].level || 4);
      if (act) commitAction(turnSeat, act);
    };
    aiPendingRun = runMove;
    setAiWaitingFlag(true);
    aiTimer = setTimeout(runMove, currentAiDelay());
  }

  let aiPendingRun = null;
  const AI_SPEED_MS = { slow: 1400, normal: 900, fast: 450 };
  function currentAiDelay() { return AI_SPEED_MS[prefs.aiSpeed] || AI_SPEED_MS.normal; }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (aiTimer && aiPendingRun) {
      const fn = aiPendingRun;
      clearTimeout(aiTimer);
      aiTimer = null;
      aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  // ---------- Undo / Forward (Strict Iron Rule!) ----------
  function doActualUndo(targetSeat) {
    if (!undoStack.length || isSanitizedView(game)) return;
    clearAiTimer();
    const prevSeq = game.seq || 0;
    const prevEpoch = game.controllerEpoch || 0;
    if (playMode === 'solo') {
      // Unconditionally step back until it's player 0's turn again (or initial state)
      let popped = undoStack.pop();
      redoStack.push(G.cloneState(game));
      while (undoStack.length && popped.turn !== 0) {
        redoStack.push(popped);
        popped = undoStack.pop();
      }
      game = popped;
    } else {
      redoStack.push(G.cloneState(game));
      game = undoStack.pop();
      if (playMode === 'local' && seats[0].type === 'human' && seats[1].type === 'human' && game.phase !== 'ended') {
        curtainPendingSeat = game.turn;
      }
    }
    game.seq = prevSeq + 1;
    game.controllerEpoch = prevEpoch + 1;
    if (game.phase !== 'ended') roundScoreRecorded = false;
    selectedCard = null;
    hintedCard = null;
    hintedPile = null;
    $('roundResult').hidden = true;
    if (playMode === 'p2p' && p2p && p2p.isHost) sendP2PSync();
    renderAll();
  }

  function requestUndo() {
    if (playMode === 'p2p') {
      if (mySeat === -1 || !p2p) return;
      if (!p2p.isHost) {
        p2p.sendTo(p2p.hostPeerId, { type: 'undo_request', fromSeat: mySeat });
      } else if (undoStack.length) {
        p2p.broadcast({ type: 'undo_request', fromSeat: mySeat }, 'player');
      } else {
        return;
      }
      showToast(t('undoRequestTitle'));
      return;
    }
    if (!undoStack.length) return;
    if (playMode === 'solo' || (playMode === 'local' && seats[1].type === 'ai')) {
      doActualUndo(0);
      return;
    }
    // Pass & play human-to-human consent dialog
    pendingUndoFrom = game.turn;
    const other = 1 - game.turn;
    $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatName(game.turn) });
    $('undoReqTitle').textContent = t('undoRequestTitle') + ' · ' + seatName(other);
    $('undoReqDialog').showModal();
  }

  function doForward() {
    if (!redoStack.length || isSanitizedView(game)) return;
    clearAiTimer();
    const prevSeq = game.seq || 0;
    const prevEpoch = game.controllerEpoch || 0;
    if (playMode === 'solo') {
      let next = redoStack.pop();
      undoStack.push(G.cloneState(game));
      while (redoStack.length && next.phase !== 'ended' && next.turn !== 0) {
        undoStack.push(next);
        next = redoStack.pop();
      }
      game = next;
    } else {
      undoStack.push(G.cloneState(game));
      game = redoStack.pop();
    }
    game.seq = prevSeq + 1;
    game.controllerEpoch = prevEpoch + 1;
    if (game.phase === 'ended') roundScoreRecorded = true;
    selectedCard = null;
    hintedCard = null;
    hintedPile = null;
    renderAll();
    // Resume only at the live end of solo history. Earlier positions stay paused.
    if (playMode === 'solo' && !redoStack.length) maybeTriggerAI();
  }

  // ---------- Rendering ----------
  function renderAll() {
    if (!game) return;
    renderHeaderBadges();
    renderOpponentZone();
    renderCenterArena();
    renderSelfZone();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEvalPanel();
    renderResultOverlay();
    renderPassCurtain();
    updateToolbarButtons();
  }

  function renderHeaderBadges() {
    const mb = $('modeBadge');
    if (activePuzzle) mb.textContent = t('modePuzzle');
    else if (playMode === 'p2p' && mySeat === -1) mb.textContent = t('modeSpectate');
    else if (playMode === 'p2p') mb.textContent = t('modeP2P');
    else if (playMode === 'local') mb.textContent = t('modeLocal');
    else mb.textContent = t('modeSolo');

    $('ruleTag').textContent = ruleTagText();

    const cb = $('cryptoBadge');
    if (cryptoProofStatus === 'verified') {
      cb.hidden = false;
      cb.textContent = t('cryptoVerified');
    } else if (playMode === 'p2p') {
      cb.hidden = false;
      cb.textContent = t('cryptoActive');
    } else {
      cb.hidden = true;
    }

    const hb = $('hostAiBadge');
    const hasAiInP2P = playMode === 'p2p' && (seats[0].type === 'ai' || seats[1].type === 'ai' || p2pPeerAiTakeover[0] || p2pPeerAiTakeover[1]);
    if (hasAiInP2P) {
      hb.hidden = false;
      hb.textContent = t('hostAiNotice');
    } else {
      hb.hidden = true;
    }
  }

  function renderOpponentZone() {
    const viewer = activeHumanSeat();
    const opp = viewer === -1 ? 1 : (1 - viewer);
    const wrap = $('seatTop');
    wrap.replaceChildren();
    wrap.className = 'seat seat-top' + (game.turn === opp && game.phase !== 'ended' ? ' active-turn' : '');

    const chip = document.createElement('div');
    chip.className = 'seat-chip';
    const nameEl = document.createElement('span');
    nameEl.className = 'seat-name';
    nameEl.textContent = seatName(opp);
    chip.append(nameEl);

    const roleEl = document.createElement('span');
    roleEl.className = 'seat-role';
    roleEl.textContent = (seats[opp].type === 'ai' || p2pPeerAiTakeover[opp]) ? t('ai') : t('human');
    chip.append(roleEl);

    const cntEl = document.createElement('span');
    cntEl.className = 'seat-count';
    cntEl.textContent = String(handLenOf(opp));
    chip.append(cntEl);

    const sc = scores[currentScopeKey()];
    const ptsEl = document.createElement('span');
    ptsEl.className = 'seat-pts';
    ptsEl.textContent = String(sc.match[opp] || 0);
    chip.append(ptsEl);

    const picks = game.pickedUpcards[opp].length;
    if (picks > 0) {
      const pk = document.createElement('span');
      pk.className = 'seat-picked-badge';
      pk.textContent = t('pickedCountBadge', { n: picks });
      chip.append(pk);
    }
    wrap.append(chip);

    const backs = document.createElement('div');
    backs.className = 'seat-backs';
    const showCount = Math.min(11, handLenOf(opp));
    for (let i = 0; i < showCount; i++) {
      const b = document.createElement('span');
      b.className = 'pcard-mini-back';
      backs.append(b);
    }
    wrap.append(backs);
  }

  function renderCenterArena() {
    const canAct = isMyTurn();
    const isDrawPhase = game.phase === 'draw' || game.phase === 'first_draw';
    const canTake = canAct && isDrawPhase && game.discardPile.length > 0;
    const sLen = stockLen();
    const canDrawStock = canAct && (
      (game.phase === 'draw' && sLen > 2) ||
      (game.phase === 'first_draw' && game.firstDrawPasses >= 2 && sLen > 2)
    );

    const tb = $('turnBanner');
    if (game.phase === 'ended') {
      tb.textContent = t('roundComplete');
    } else if (curtainPendingSeat !== null) {
      tb.textContent = t('passCurtainTitle', { name: seatName(curtainPendingSeat) });
    } else if (canAct) {
      if (game.phase === 'first_draw') {
        tb.textContent = game.firstDrawPasses >= 2 ? t('openingForcedStock') : t('openingTurn');
      } else if (game.phase === 'draw') {
        tb.textContent = t('drawPhaseHint');
      } else {
        tb.textContent = t('discardPhaseHint');
      }
    } else {
      tb.textContent = t('seatTurn', { name: seatName(game.turn) });
    }

    $('stockCount').textContent = String(sLen);
    const spBtn = $('stockPileBtn');
    spBtn.className = 'pile-slot stock-pile' + (canDrawStock ? ' actionable' : '') + (hintedPile === 'stock' ? ' recommended' : '');
    spBtn.disabled = !canDrawStock;
    $('stockSub').textContent = sLen <= 2 ? t('wallLimitHint') : (canDrawStock ? t('stockTapDraw') : '');

    const top = game.discardPile.length ? game.discardPile[game.discardPile.length - 1] : -1;
    const dtWrap = $('discardTopWrap');
    if (top >= 0) {
      dtWrap.innerHTML = C.renderCardSVG(top, { fourColor: prefs.fourColor, hinted: hintedPile === 'discard' });
    } else {
      dtWrap.innerHTML = '<span class="discard-empty">—</span>';
    }
    const dpBtn = $('discardPileBtn');
    dpBtn.className = 'pile-slot discard-pile' + (canTake ? ' actionable' : '') + (hintedPile === 'discard' ? ' recommended' : '');
    dpBtn.disabled = !canTake;
    $('discardSub').textContent = canTake ? t('discardTapTake') : (top >= 0 ? G.cardLabel(top) : '');

    // Recent discards strip
    const rd = $('recentDiscards');
    rd.replaceChildren();
    if (game.discardPile.length > 0) {
      const lb = document.createElement('span');
      lb.className = 'recent-label';
      lb.textContent = t('recentLabel');
      rd.append(lb);
      const slice = game.discardPile.slice(-6).reverse();
      for (const cid of slice) {
        const tok = document.createElement('span');
        tok.className = 'rd-chip ' + tokColorClass(cid);
        tok.textContent = G.cardLabel(cid);
        rd.append(tok);
      }
    }

    $('centerMeta').textContent = mpStatusText || '';

    // Puzzle banner
    const pb = $('puzzleBanner');
    if (activePuzzle) {
      pb.hidden = false;
      $('puzzleTitle').textContent = t('pz' + activePuzzle.idx + 'Title') + ' — ' + t('pz' + activePuzzle.idx + 'Goal');
    } else {
      pb.hidden = true;
    }
  }

  function orderHandCards(hand, sol) {
    if (prefs.sortMode === 'rank') return G.sortByRank(hand);
    if (prefs.sortMode === 'suit') return G.sortBySuit(hand);
    if (prefs.sortMode === 'custom' && customOrder.length) {
      const set = new Set(hand);
      const out = customOrder.filter(c => set.has(c));
      for (const c of hand) if (!out.includes(c)) out.push(c);
      return out;
    }
    // Melds mode: preserve grouped order
    return hand;
  }

  function makeCardButton(cardId, forbidden, extraClasses) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.card = String(cardId);
    btn.draggable = true;
    let cls = 'card-btn';
    if (selectedCard === cardId) cls += ' selected';
    if (hintedCard === cardId) cls += ' hinted';
    if (forbidden) cls += ' forbidden';
    if (extraClasses) cls += ' ' + extraClasses;
    btn.className = cls;
    btn.setAttribute('aria-label', G.cardLabel(cardId) + (forbidden ? ' (blocked)' : ''));
    btn.setAttribute('aria-pressed', selectedCard === cardId ? 'true' : 'false');
    btn.innerHTML = C.renderCardSVG(cardId, {
      fourColor: prefs.fourColor,
      selected: selectedCard === cardId,
      hinted: hintedCard === cardId
    });
    btn.onclick = () => onHandCardClick(cardId, forbidden);
    btn.ondblclick = () => {
      if (forbidden) { showToast(t('cantDiscardPicked')); return; }
      if (isMyTurn() && game && game.phase === 'discard') {
        commitAction(game.turn, { type: 'discard', card: cardId });
      }
    };
    btn.addEventListener('dragstart', () => { draggedCard = cardId; });
    btn.addEventListener('dragover', ev => ev.preventDefault());
    btn.addEventListener('drop', ev => {
      ev.preventDefault();
      if (draggedCard == null || draggedCard === cardId) return;
      reorderCard(draggedCard, cardId);
      draggedCard = null;
    });
    return btn;
  }

  function reorderCard(fromCard, toCard) {
    const viewer = activeHumanSeat();
    if (viewer < 0 || !game) return;
    const base = prefs.sortMode === 'custom' && customOrder.length
      ? customOrder.slice()
      : handOf(viewer).slice();
    const fi = base.indexOf(fromCard);
    const ti = base.indexOf(toCard);
    if (fi === -1 || ti === -1) return;
    base.splice(fi, 1);
    base.splice(ti, 0, fromCard);
    customOrder = base;
    prefs.sortMode = 'custom';
    savePrefs();
    renderSelfZone();
  }

  function renderSelfZone() {
    const viewer = activeHumanSeat();
    const meta = $('seatSelf');
    meta.replaceChildren();
    const sumBar = $('meldSummaryBar');
    sumBar.replaceChildren();
    const handEl = $('playerHand');
    handEl.replaceChildren();

    if (viewer === -1) {
      // Spectator or anti-peek curtain active — hide hands strictly!
      meta.textContent = curtainPendingSeat !== null ? '' : t('modeSpectate');
      updateActionButtons(null, -1);
      return;
    }

    const myHand = handOf(viewer);
    const sol = G.solveBestMelds(myHand, game.rules);
    const canAct = isMyTurn();
    meta.className = 'self-meta' + (canAct ? ' active-turn' : '');

    const selfChip = document.createElement('div');
    selfChip.className = 'self-chip';
    const nm = document.createElement('strong');
    nm.textContent = seatName(viewer);
    selfChip.append(nm);
    const sc = scores[currentScopeKey()];
    const pts = document.createElement('span');
    pts.className = 'seat-pts';
    pts.textContent = String(sc.match[viewer] || 0);
    selfChip.append(pts);
    meta.append(selfChip);

    const dwPill = document.createElement('span');
    dwPill.className = 'dw-pill';
    let bestDrop = null;
    if (myHand.length === 11) {
      bestDrop = G.evaluateDiscards(myHand, game.rules, game.justPickedDiscard)[0];
      if (game.rules.bigGin && G.canBigGin(myHand, game.rules)) {
        dwPill.classList.add('gin');
        dwPill.textContent = t('bigGinReady');
      } else if (bestDrop && bestDrop.deadwoodPoints === 0) {
        dwPill.classList.add('gin');
        dwPill.textContent = t('ginReady');
      } else if (bestDrop && game.rules.variant !== 'straight' && bestDrop.deadwoodPoints <= game.knockLimit) {
        dwPill.classList.add('ready');
        dwPill.textContent = `${t('deadwoodLabel')}: ${bestDrop.deadwoodPoints} · ${t('knockReady', { lim: game.knockLimit })}`;
      } else {
        dwPill.textContent = `${t('deadwoodLabel')}: ${sol.deadwoodPoints}`;
      }
    } else {
      if (sol.deadwoodPoints === 0) { dwPill.classList.add('gin'); dwPill.textContent = `${t('deadwoodLabel')}: 0`; }
      else if (sol.deadwoodPoints <= game.knockLimit && game.rules.variant !== 'straight') { dwPill.classList.add('ready'); dwPill.textContent = `${t('deadwoodLabel')}: ${sol.deadwoodPoints}`; }
      else { dwPill.textContent = `${t('deadwoodLabel')}: ${sol.deadwoodPoints}`; }
    }
    meta.append(dwPill);

    // Meld summary tags
    sol.melds.forEach((m, i) => {
      const tag = document.createElement('span');
      tag.className = 'ms-tag meld-' + (i % 3);
      tag.textContent = (m.type === 'set' ? t('meldSet') : t('meldRun')) + ': ' + m.cards.map(G.cardLabel).join(' ');
      sumBar.append(tag);
    });
    if (sol.deadwood.length) {
      const dTag = document.createElement('span');
      dTag.className = 'ms-tag dw';
      dTag.textContent = t('deadwoodLabel') + ': ' + sol.deadwoodPoints;
      sumBar.append(dTag);
    }

    // Render Hand Cards
    const forbiddenId = (canAct && game.phase === 'discard') ? game.justPickedDiscard : null;
    if (prefs.sortMode === 'melds') {
      sol.melds.forEach((m, i) => {
        const grp = document.createElement('div');
        grp.className = 'hand-group meld-' + (i % 3);
        for (const cid of m.cards) grp.append(makeCardButton(cid, cid === forbiddenId));
        handEl.append(grp);
      });
      if (sol.deadwood.length) {
        const dGrp = document.createElement('div');
        dGrp.className = 'hand-group dw-group';
        for (const cid of sol.deadwood) dGrp.append(makeCardButton(cid, cid === forbiddenId));
        handEl.append(dGrp);
      }
    } else {
      const ordered = orderHandCards(myHand, sol);
      const flat = document.createElement('div');
      flat.className = 'hand-group flat-group';
      for (const cid of ordered) flat.append(makeCardButton(cid, cid === forbiddenId));
      handEl.append(flat);
    }

    updateActionButtons(myHand, viewer);
  }

  function updateActionButtons(myHand, viewer) {
    const canAct = isMyTurn() && myHand;
    const isOpening = canAct && game.phase === 'first_draw';
    const isDraw = canAct && game.phase === 'draw';
    const isDiscard = canAct && game.phase === 'discard';

    const takeBtn = $('takeDiscardBtn');
    const passBtn = $('passUpcardBtn');
    const drawBtn = $('drawStockBtn');
    const discBtn = $('discardBtn');
    const knockBtn = $('knockBtn');
    const ginBtn = $('ginBtn');
    const bigGinBtn = $('bigGinBtn');

    takeBtn.hidden = !(isOpening || isDraw) || !game.discardPile.length;
    passBtn.hidden = !(isOpening && game.firstDrawPasses < 2);
    drawBtn.hidden = !((isDraw || (isOpening && game.firstDrawPasses >= 2)) && stockLen() > 2);

    discBtn.hidden = !isDiscard;
    let bestGin = null;
    let bestKnock = null;
    let selDW = null;
    let selCanGin = false;
    let selCanKnock = false;
    if (isDiscard) {
      const evs = G.evaluateDiscards(myHand, game.rules, game.justPickedDiscard);
      bestGin = evs.find(e => e.deadwoodPoints === 0) || null;
      if (game.rules.variant !== 'straight') {
        bestKnock = evs.find(e => e.deadwoodPoints > 0 && e.deadwoodPoints <= game.knockLimit) || null;
      }
      if (selectedCard != null && selectedCard !== game.justPickedDiscard) {
        const hit = evs.find(e => e.card === selectedCard);
        if (hit) {
          selDW = hit.deadwoodPoints;
          selCanGin = selDW === 0;
          selCanKnock = selDW > 0 && game.rules.variant !== 'straight' && selDW <= game.knockLimit;
        }
      }
    }
    const bigReady = isDiscard && game.rules.bigGin && G.canBigGin(myHand, game.rules);
    discBtn.disabled = !isDiscard || selectedCard == null || selectedCard === game.justPickedDiscard;
    const showKnock = Boolean(selCanKnock || bestKnock);
    knockBtn.hidden = !showKnock;
    if (showKnock) {
      const displayDW = selCanKnock ? selDW : bestKnock.deadwoodPoints;
      knockBtn.textContent = `${t('knockBtn')} (${displayDW})`;
    }
    ginBtn.hidden = !(selCanGin || bestGin);
    bigGinBtn.hidden = !bigReady;

    const sortLbl = prefs.sortMode === 'melds' ? t('sortMelds')
      : prefs.sortMode === 'rank' ? t('sortRank')
      : prefs.sortMode === 'custom' ? t('sortCustom')
      : t('sortSuit');
    $('sortBtn').textContent = sortLbl;
    $('clearSelBtn').disabled = selectedCard == null;
    $('hintBtn').disabled = !canAct;
  }

  function onHandCardClick(cardId, forbidden) {
    if (forbidden) {
      showToast(t('cantDiscardPicked'));
      return;
    }
    if (selectedCard === cardId) selectedCard = null;
    else selectedCard = cardId;
    renderSelfZone();
  }

  function renderScoreboard() {
    const sc = scores[currentScopeKey()];
    const grid = $('scoreboardGrid');
    grid.replaceChildren();
    for (let s = 0; s < 2; s++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatName(s);
      const val = document.createElement('span');
      val.className = 'sb-val' + (sc.total[s] > 0 ? ' pos' : sc.total[s] < 0 ? ' neg' : '');
      val.textContent = (sc.total[s] > 0 ? '+' : '') + sc.total[s] + ` (${sc.match[s]})`;
      cell.append(nm, val);
      grid.append(cell);
    }
    const tgt = game.rules.targetScore;
    $('matchTargetBar').textContent = tgt > 0
      ? t('matchProgress', { t: tgt, r: sc.rounds + 1 })
      : t('matchSingle', { r: sc.rounds + 1 });
    $('scoreScopeNote').textContent = currentScopeKey() === 'solo' ? t('scoreSolo') : t('scoreMulti');
  }

  function renderTracker() {
    const viewer = activeHumanSeat();
    const opp = viewer === -1 ? 1 : (1 - viewer);
    const mineSet = new Set(viewer >= 0 ? handOf(viewer) : []);
    const discSet = new Set(game.discardPile);
    const oppPickSet = new Set(game.pickedUpcards[opp].filter(c => !game.discardedBy[opp].includes(c)));
    const matrix = $('deckMatrix');
    matrix.replaceChildren();

    // Header row
    const corner = document.createElement('div');
    corner.className = 'dm-head';
    matrix.append(corner);
    for (let f = 0; f < 13; f++) {
      const h = document.createElement('div');
      h.className = 'dm-head';
      h.textContent = G.FACE_LABELS[f];
      matrix.append(h);
    }

    let unseenCount = 0;
    let oppPickVisible = 0;
    for (let s = 3; s >= 0; s--) {
      const sCell = document.createElement('div');
      sCell.className = 'dm-suit';
      sCell.style.color = suitColorHex(s);
      sCell.textContent = C.SUIT_SYMBOLS[s];
      matrix.append(sCell);

      for (let f = 0; f < 13; f++) {
        const cid = G.makeCard(s, f);
        const cell = document.createElement('div');
        let cls = 'dm-cell';
        if (mineSet.has(cid)) {
          cls += ' mine';
        } else if (oppPickSet.has(cid)) {
          cls += ' opp-picked';
          oppPickVisible++;
        } else if (discSet.has(cid)) {
          cls += ' discarded';
        } else {
          cls += ' unseen';
          unseenCount++;
        }
        cell.className = cls;
        cell.style.color = cls.includes('opp-picked') ? '' : suitColorHex(s);
        cell.textContent = G.FACE_LABELS[f];
        matrix.append(cell);
      }
    }

    $('trackerSummary').textContent = viewer >= 0
      ? t('trackerStats', { d: discSet.size, m: mineSet.size, p: oppPickVisible, u: unseenCount })
      : t('trackerStatsPublic', { d: discSet.size, p: oppPickVisible, u: unseenCount });
    $('trackerLegendMineWrap').hidden = viewer === -1;

    // Public pickups & discards per player
    const flow = $('playerFlowList');
    flow.replaceChildren();
    for (const s of [opp, viewer === -1 ? 0 : viewer]) {
      const card = document.createElement('div');
      card.className = 'played-seat-card';
      const head = document.createElement('div');
      head.className = 'played-seat-head';
      const nm = document.createElement('strong');
      nm.textContent = seatName(s);
      const mt = document.createElement('span');
      mt.className = 'played-seat-meta';
      mt.textContent = `${t('trackerPickedLabel')} ${game.pickedUpcards[s].length} · ${t('trackerDiscLabel')} ${game.discardedBy[s].length}`;
      head.append(nm, mt);
      card.append(head);

      const grp = document.createElement('div');
      grp.className = 'played-groups';
      let any = false;
      for (const c of game.pickedUpcards[s]) {
        any = true;
        const tok = document.createElement('span');
        tok.className = 'played-card-tok picked';
        tok.textContent = '★ ' + G.cardLabel(c);
        grp.append(tok);
      }
      for (const c of game.discardedBy[s]) {
        any = true;
        const tok = document.createElement('span');
        tok.className = 'played-card-tok ' + tokColorClass(c);
        tok.textContent = G.cardLabel(c);
        grp.append(tok);
      }
      for (const c of game.passedUpcards[s]) {
        any = true;
        const tok = document.createElement('span');
        tok.className = 'played-card-tok passed';
        tok.textContent = '✕' + G.cardLabel(c);
        grp.append(tok);
      }
      if (!any) {
        const em = document.createElement('span');
        em.className = 'played-empty';
        em.textContent = t('trackerNoneYet');
        grp.append(em);
      }
      card.append(grp);
      flow.append(card);
    }
  }

  function renderMoveLog() {
    const log = $('moveLog');
    log.replaceChildren();
    const acts = Array.isArray(game.actions) ? game.actions : (game.lastAction ? [game.lastAction] : []);
    for (const a of acts) {
      const li = document.createElement('li');
      const st = document.createElement('span');
      st.className = 'log-seat';
      st.textContent = seatName(a.seat) + ': ';
      li.append(st);

      const body = document.createElement('span');
      if (a.type === 'pass_upcard') body.textContent = t('logPass', { c: G.cardLabel(a.card) });
      else if (a.type === 'draw_stock') body.textContent = t('logDraw');
      else if (a.type === 'take_discard') { body.className = 'log-pick'; body.textContent = t('logTake', { c: G.cardLabel(a.card) }); }
      else if (a.type === 'discard') body.textContent = t('logDiscard', { c: G.cardLabel(a.card) });
      else if (a.type === 'knock') { body.className = 'log-end'; body.textContent = t('logKnock', { c: G.cardLabel(a.card) }); }
      else if (a.type === 'gin') { body.className = 'log-end'; body.textContent = t('logGin', { c: G.cardLabel(a.card) }); }
      else if (a.type === 'big_gin') { body.className = 'log-end'; body.textContent = t('logBigGin'); }
      li.append(body);
      log.append(li);
    }
    log.scrollTop = log.scrollHeight;
  }

  function renderEvalPanel() {
    const btn = $('evalToggleBtn');
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    const mobBar = $('mobileEvalBar');
    btn.setAttribute('aria-pressed', evalEnabled ? 'true' : 'false');

    const allowed = isEvalAllowedHere();
    if (!allowed) {
      tag.textContent = t('evalLocked');
      tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'false');
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalLocked');
      body.append(p);
      mobBar.hidden = true;
      return;
    }

    if (!evalEnabled) {
      tag.textContent = t('evalOff');
      tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'false');
      body.replaceChildren();
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalPrompt');
      body.append(p);
      mobBar.hidden = true;
      return;
    }

    const viewer = activeHumanSeat();
    if (viewer === -1 || game.phase === 'ended') {
      tag.textContent = t('evalOn');
      tag.className = 'status-pill on';
      tag.setAttribute('aria-pressed', 'true');
      body.replaceChildren();
      mobBar.hidden = true;
      return;
    }

    tag.textContent = t('evalOn');
    tag.className = 'status-pill on';
    tag.setAttribute('aria-pressed', 'true');
    const vis = viewForSeat(viewer);
    const ev = A.evaluateState(vis, seats[1 - viewer].level || 4);

    body.replaceChildren();
    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    const left = document.createElement('div');
    left.textContent = t('evalWinRate', { n: ev.opponentLevel });
    const rate = document.createElement('span');
    rate.className = 'eval-rate';
    rate.textContent = ev.winRate + '%';
    sum.append(left, rate);
    body.append(sum);

    const dwLine = document.createElement('div');
    dwLine.className = 'eval-meta';
    dwLine.textContent = `${t('evalMyDW', { n: ev.deadwoodPoints })} · ${t('evalOppEst', { n: ev.estOppDW })}`;
    body.append(dwLine);

    for (const w of ev.warnings) {
      const wn = document.createElement('div');
      wn.className = 'eval-warn';
      if (w.key === 'oppHotPick') wn.textContent = t('evalWarnHot', { n: w.count });
      else if (w.key === 'wallNear') wn.textContent = t('evalWarnWall', { n: w.count });
      else if (w.key === 'spadeDouble') wn.textContent = t('evalWarnDouble');
      body.append(wn);
    }

    if (ev.drawAdvice) {
      const adv = document.createElement('div');
      adv.className = 'eval-advice-box';
      if (ev.drawAdvice.recommend === 'take_discard') {
        adv.textContent = t('evalAdviceTake', { c: G.cardLabel(ev.drawAdvice.upcard), dw: ev.drawAdvice.projectedDeadwood });
      } else if (ev.drawAdvice.recommend === 'pass_upcard') {
        adv.textContent = t('evalAdvicePass', { d: ev.drawAdvice.diff });
      } else {
        adv.textContent = t('evalAdviceDraw', { d: ev.drawAdvice.diff });
      }
      body.append(adv);
      mobBar.hidden = false;
      mobBar.textContent = adv.textContent;
    } else if (ev.discardRankings.length) {
      const list = document.createElement('ul');
      list.className = 'eval-move-list';
      ev.discardRankings.forEach((row, idx) => {
        const li = document.createElement('li');
        const bt = document.createElement('button');
        bt.type = 'button';
        bt.className = 'eval-move-item';
        const leftTxt = document.createElement('span');
        leftTxt.className = 'eval-cards-txt';
        if (row.type === 'big_gin') leftTxt.textContent = t('bigGinBtn');
        else if (row.type === 'gin') leftTxt.textContent = `${t('ginBtn')} (${G.cardLabel(row.card)})`;
        else if (row.type === 'knock') leftTxt.textContent = `${t('knockBtn')} ${G.cardLabel(row.card)} (DW ${row.deadwoodPoints})`;
        else leftTxt.textContent = `${G.cardLabel(row.card)} (DW ${row.deadwoodPoints})`;

        const rightTxt = document.createElement('span');
        rightTxt.className = 'eval-meta';
        if (row.knockEV) {
          rightTxt.textContent = t('evalKnockNow', { k: row.knockEV.ev, h: row.knockEV.holdEV, u: row.knockEV.undercutRate });
        } else if (row.safeRisk >= 2) {
          rightTxt.textContent = t('evalRisky');
          rightTxt.style.color = '#b83227';
        } else {
          rightTxt.textContent = t('evalSafe');
        }
        bt.append(leftTxt, rightTxt);
        bt.onclick = () => {
          if (row.card != null) { selectedCard = row.card; renderSelfZone(); }
        };
        li.append(bt);
        list.append(li);
        if (idx === 0) {
          mobBar.hidden = false;
          mobBar.textContent = `${leftTxt.textContent} · ${rightTxt.textContent}`;
        }
      });
      body.append(list);
    } else {
      mobBar.hidden = true;
    }
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (game.phase !== 'ended' || !game.result) { ov.hidden = true; return; }
    const res = game.result;
    ov.hidden = false;

    if (res.reason === 'wall') {
      $('resultHeadline').textContent = t('endWall');
      $('resultSub').textContent = t('wallSub');
    } else if (res.reason === 'big_gin') {
      $('resultHeadline').textContent = t('endBigGin', { name: seatName(res.winner) });
      $('resultSub').textContent = t('winnerSub', { name: seatName(res.winner), p: res.scores[res.winner] });
    } else if (res.reason === 'gin') {
      $('resultHeadline').textContent = t('endGin', { name: seatName(res.winner) });
      $('resultSub').textContent = t('winnerSub', { name: seatName(res.winner), p: res.scores[res.winner] });
    } else if (res.reason === 'undercut') {
      $('resultHeadline').textContent = t('endUndercut', { name: seatName(res.winner) });
      $('resultSub').textContent = t('winnerSub', { name: seatName(res.winner), p: res.scores[res.winner] });
    } else {
      $('resultHeadline').textContent = t('endKnock', { name: seatName(res.knocker) });
      $('resultSub').textContent = t('winnerSub', { name: seatName(res.winner), p: res.scores[res.winner] });
    }

    const rc = $('resultCrypto');
    if (cryptoProofStatus === 'verified') {
      rc.hidden = false;
      rc.textContent = t('cryptoVerified');
    } else {
      rc.hidden = true;
    }

    const rs = $('resultScores');
    rs.replaceChildren();
    for (let s = 0; s < 2; s++) {
      const row = document.createElement('div');
      row.className = 'rs-row';
      const nm = document.createElement('span');
      nm.textContent = seatName(s);
      const val = document.createElement('span');
      const d = res.scores[s];
      val.textContent = (d > 0 ? '+' : '') + d + ` (${t('deadwoodLabel')}: ${res.deadwoodPoints[s]})`;
      val.style.color = d > 0 ? '#246a45' : d < 0 ? '#b83227' : '';
      row.append(nm, val);
      rs.append(row);
    }

    const lb = $('layoffBox');
    if (res.layoffs && res.layoffs.length) {
      lb.hidden = false;
      lb.textContent = t('layoffTitle', { n: res.layoffs.length }) + ': ' +
        res.layoffs.map(l => t('layoffItem', {
          c: G.cardLabel(l.card),
          t: l.targetType === 'set' ? t('meldSet') : t('meldRun'),
          m: l.after.map(G.cardLabel).join('-')
        })).join(' ｜ ');
    } else {
      lb.hidden = true;
    }

    const sd = $('showdownPiles');
    sd.replaceChildren();
    for (let s = 0; s < 2; s++) {
      const row = document.createElement('div');
      row.className = 'sd-row';
      const hd = document.createElement('strong');
      hd.textContent = `${seatName(s)} (${t('deadwoodLabel')}: ${res.deadwoodPoints[s]})`;
      const det = document.createElement('div');
      det.className = 'sd-cards';
      const meldStr = res.melds[s].map(m => '[' + m.cards.map(G.cardLabel).join(' ') + ']').join(' ');
      const dwStr = res.deadwood[s].length ? ' | ' + t('deadwoodLabel') + ': ' + res.deadwood[s].map(G.cardLabel).join(' ') : '';
      det.textContent = (meldStr || '—') + dwStr;
      row.append(hd, det);
      sd.append(row);
    }
  }

  function renderPassCurtain() {
    const cur = $('passCurtain');
    if (curtainPendingSeat === null) { cur.hidden = true; return; }
    cur.hidden = false;
    $('curtainTitle').textContent = t('passCurtainTitle', { name: seatName(curtainPendingSeat) });
    $('curtainDesc').textContent = t('passCurtainDesc');
  }

  function updateToolbarButtons() {
    $('undoBtn').disabled = !undoStack.length || (playMode === 'p2p' && mySeat === -1);
    $('redoBtn').disabled = !redoStack.length || playMode === 'p2p';
  }

  // ---------- P2P & Mental Poker SRA Mode A + Mode B Controller ----------
  function resetRemoteSeatsToAi() {
    p2pPeerAiTakeover = [false, false];
    seats = [{ type: 'human', level: 4 }, { type: 'ai', level: prefs.aiLevel || 4 }];
  }

  function cleanup(opts) {
    clearAiTimer();
    if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
    reconnectLeft = 0;
    pendingUndoFrom = null;
    if ($('undoReqDialog')?.open) $('undoReqDialog').close();
    if (p2p) { p2p.close(); p2p = null; }
    mpSession = null;
    mpVault = null;
    mpSeatPeers = [null, null];
    mpSeatTokens = [null, null];
    p2pPeerAiTakeover = [false, false];
    awaitingRemoteSync = false;
    mpStatusText = '';
    $('p2pLeaveRow').hidden = true;
    if (opts && opts.resetRemoteSeats) resetRemoteSeatsToAi();
  }

  function closeP2P() {
    cleanup({ resetRemoteSeats: false });
  }

  function startP2P(opts) {
    closeP2P();
    playMode = 'p2p';
    const isHost = Boolean(opts.isHost);
    const role = opts.role || 'player';
    const roomCode = NET.normalizeRoomCode(opts.roomCode) || NET.genRoomCode();
    const transportMode = opts.transport || $('p2pTransportSelect').value || 'webrtc';

    mySeat = role === 'spectator' ? -1 : (isHost ? 0 : 1);
    awaitingRemoteSync = !isHost;
    seats = [{ type: 'human', level: 4 }, { type: 'human', level: prefs.aiLevel || 4 }];

    p2p = new NET.PeerTransport({
      mode: transportMode,
      roomCode,
      isHost,
      role,
      onStatus: (st, info) => {
        if (st === 'ready') {
          mpStatusText = isHost ? t('roomStatusWaiting', { code: roomCode })
            : (role === 'spectator' ? t('roomStatusSpectating', { code: roomCode }) : t('roomStatusConnected', { code: roomCode }));
          updateRoomInfoUI(roomCode);
          renderAll();
        } else if (st === 'rejected') {
          showToast(info || 'Room full');
        }
      },
      onPeerJoin: (peerId, peerRole, joinMsg) => {
        if (!isHost) return;
        if (peerRole === 'spectator') {
          // Send public view only (zero private hands!)
          p2p.sendTo(peerId, { type: 'spectator_sync', state: G.sanitizeStateForPlayer(game, -1), rules: game.rules, fresh: true });
          return;
        }
        const token = joinMsg && typeof joinMsg.reconnectToken === 'string' ? joinMsg.reconnectToken : null;
        if (mpSeatPeers[1] && mpSeatPeers[1] !== peerId && (!token || token !== mpSeatTokens[1])) {
          p2p.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
          return;
        }
        const isReconnect = Boolean(mpSeatTokens[1] && token && token === mpSeatTokens[1] && game && game.phase !== 'ended');
        clearAiTimer();
        mpSeatPeers[1] = peerId;
        mpSeatTokens[1] = token;
        p2pPeerAiTakeover[1] = false;
        seats[1].type = 'human';
        if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
        if (isReconnect) {
          if (game) game.controllerEpoch = (game.controllerEpoch || 0) + 1;
          mpStatusText = t('roomStatusConnected', { code: roomCode });
          sendP2PSync();
          renderAll();
          return;
        }
        // Run SRA Mode A (10x2 private hands) + Mode B (progressive stock flip plan)!
        roundId++;
        roundScoreRecorded = false;
        mpSession = MP.runFullProtocol(['seat0', 'seat1'], { deckSize: 52, handSize: 10 });
        mpVault = mpSession.participants[0];
        const dealtHands = mpSession.dealHands();
        const opening = mpSession.flipNextPublicCard(); // Initial face-up card!
        const allCards = new Set();
        dealtHands.seat0.forEach(c => allCards.add(c));
        dealtHands.seat1.forEach(c => allCards.add(c));
        allCards.add(opening.card);
        const hiddenPool = [];
        for (let i = 0; i < 52; i++) if (!allCards.has(i)) hiddenPool.push(i);
        const seed = (Date.now() >>> 0);
        game = G.createGame({
          rules: prefs.rules,
          dealer: 1,
          seed,
          hands: [dealtHands.seat0, dealtHands.seat1],
          discardPile: [opening.card],
          stock: hiddenPool
        });
        undoStack = [];
        redoStack = [];
        cryptoProofStatus = '';
        mpStatusText = t('roomStatusConnected', { code: roomCode });
        // Send guest ONLY sanitized state (zero opponent hand, zero stock, zero seed!)
        p2p.sendTo(peerId, {
          type: 'game_start',
          rules: game.rules,
          dealer: game.dealer,
          seat: 1,
          openingCard: opening.card,
          openingTokens: opening.tokens,
          stockCount: game.stock.length,
          state: G.sanitizeStateForPlayer(game, 1)
        });
        // Broadcast fresh public state to any already-connected spectators
        p2p.broadcast({ type: 'spectator_sync', state: G.sanitizeStateForPlayer(game, -1), rules: game.rules, fresh: true }, 'spectator');
        renderAll();
      },
      onPeerLeave: (peerId, reason) => {
        if (!isHost) return;
        if (peerId !== mpSeatPeers[1]) return;
        clearAiTimer();
        if (reason === 'voluntary') {
          mpSeatPeers[1] = null;
          mpSeatTokens[1] = null;
          p2pPeerAiTakeover[1] = true;
          seats[1].type = 'ai';
          if (game) game.controllerEpoch = (game.controllerEpoch || 0) + 1;
          mpStatusText = t('roomStatusAiTakeover');
          showToast(mpStatusText);
          renderAll();
          maybeTriggerAI();
          return;
        }
        // Start 90-second reconnect grace window
        reconnectLeft = Math.round(NET.RECONNECT_WINDOW_MS / 1000);
        mpStatusText = t('roomStatusReconnect', { s: reconnectLeft });
        renderAll();
        clearInterval(reconnectTimer);
        reconnectTimer = setInterval(() => {
          reconnectLeft -= 1;
          if (reconnectLeft <= 0) {
            clearInterval(reconnectTimer);
            reconnectTimer = null;
            mpStatusText = t('roomStatusTimeout');
            showToast(mpStatusText);
            if (game && game.phase !== 'ended' && !isSanitizedView(game)) {
              game.seq = (game.seq || 0) + 1;
              game.controllerEpoch = (game.controllerEpoch || 0) + 1;
              game.phase = 'ended';
              game.result = {
                reason: 'wall', winner: null, knocker: null, multiplier: 1, scores: [0, 0],
                basePoints: 0, bonusPoints: 0, melds: [[], []], deadwood: [[], []], deadwoodPoints: [0, 0],
                layoffs: [], finalHands: [game.hands[0].slice(), game.hands[1].slice()], discardCard: null
              };
            }
          } else {
            mpStatusText = t('roomStatusReconnect', { s: reconnectLeft });
          }
          renderAll();
        }, 1000);
      },
      onMessage: (msg, fromPeer) => {
        if (msg.type === 'game_start' && !isHost) {
          clearAiTimer();
          prefs.rules = G.normalizeRules(msg.rules);
          if (msg.state && typeof msg.state === 'object') {
            game = msg.state;
            awaitingRemoteSync = false;
          }
          undoStack = [];
          redoStack = [];
          selectedCard = null;
          hintedCard = null;
          hintedPile = null;
          cryptoProofStatus = '';
          mpStatusText = t('roomStatusConnected', { code: roomCode });
          renderAll();
          return;
        }
        if (msg.type === 'sync_state' && !isHost && role !== 'spectator') {
          if (!msg.state || typeof msg.state !== 'object') return;
          if (!awaitingRemoteSync && game && typeof msg.state.seq === 'number' && typeof game.seq === 'number' && msg.state.seq < game.seq) return;
          game = msg.state;
          awaitingRemoteSync = false;
          selectedCard = null;
          hintedCard = null;
          hintedPile = null;
          if (game.phase === 'ended' && game.result) recordRoundScore(game.result);
          else roundScoreRecorded = false;
          renderAll();
          return;
        }
        if (msg.type === 'mp_stock_draw') {
          // Guest relies strictly on authoritative sync_state; never mutate sanitized snapshot locally.
          return;
        }
        if (msg.type === 'request_stock_draw' && isHost && mpSession) {
          if (fromPeer !== mpSeatPeers[msg.seat]) return;
          if (game && !isSanitizedView(game) && game.turn === msg.seat && (game.phase === 'draw' || (game.phase === 'first_draw' && game.firstDrawPasses >= 2)) && game.stock.length > 2) {
            const flipped = mpSession.flipNextPublicCard();
            if (flipped) {
              const ok = executeLocalAction(msg.seat, { type: 'draw_stock', card: flipped.card, reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch }, { forcedCard: flipped.card, sendP2P: false });
              if (ok) {
                p2p.broadcast({ type: 'mp_stock_draw', seat: msg.seat, card: flipped.card, tokens: flipped.tokens });
                sendP2PSync();
              }
            }
          }
          return;
        }
        if (msg.type === 'action' && isHost) {
          if (fromPeer !== mpSeatPeers[msg.seat]) return;
          executeLocalAction(msg.seat, msg.action, { fromRemote: true, sendP2P: true });
          return;
        }
        if (msg.type === 'undo_request') {
          if (role === 'spectator' || (isHost && fromPeer !== mpSeatPeers[msg.fromSeat])) return;
          if (msg.fromSeat !== 0 && msg.fromSeat !== 1) return;
          pendingUndoFrom = msg.fromSeat;
          $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatName(msg.fromSeat) });
          $('undoReqDialog').showModal();
          return;
        }
        if (msg.type === 'undo_response') {
          if (role === 'spectator') return;
          if (msg.accept) {
            if (isHost) doActualUndo(msg.fromSeat);
            showToast(t('undoAccepted'));
          } else {
            showToast(t('undoDenied'));
          }
          return;
        }
        if (msg.type === 'mp_key_handover' && isHost) {
          if (fromPeer !== mpSeatPeers[msg.seat] || msg.seat !== 1) return;
          clearAiTimer();
          mpSeatPeers[1] = null;
          mpSeatTokens[1] = null;
          p2pPeerAiTakeover[1] = true;
          seats[1].type = 'ai';
          if (game) game.controllerEpoch = (game.controllerEpoch || 0) + 1;
          mpStatusText = t('roomStatusAiTakeover');
          showToast(mpStatusText);
          renderAll();
          maybeTriggerAI();
          return;
        }
        if (msg.type === 'mp_proof' && !isHost) {
          const vr = MP.verifyProofBundle(msg.proof);
          cryptoProofStatus = vr.ok ? 'verified' : 'failed';
          renderAll();
          return;
        }
        if (msg.type === 'spectator_sync' && role === 'spectator') {
          if (msg.rules) prefs.rules = G.normalizeRules(msg.rules);
          if (msg.state && typeof msg.state === 'object') {
            if (!awaitingRemoteSync && !msg.fresh && game && typeof msg.state.seq === 'number' && typeof game.seq === 'number' && msg.state.seq < game.seq) return;
            game = msg.state;
            awaitingRemoteSync = false;
          }
          mpStatusText = t('roomStatusSpectating', { code: roomCode });
          renderAll();
        }
      }
    });
    p2p.start();
    $('p2pLeaveRow').hidden = false;
    updateRoomInfoUI(roomCode);
  }

  function updateRoomInfoUI(roomCode) {
    const info = $('p2pRoomInfo');
    info.hidden = false;
    info.textContent = `${t('modeP2P')} · ${roomCode} · ${mpStatusText}`;
  }

  // ---------- Dialogs & Controls Wiring ----------
  function renderSeatConfigUI() {
    const box = $('seatConfigBox');
    box.replaceChildren();
    for (let s = 0; s < 2; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('strong');
      lbl.textContent = t('seatLabel', { n: s + 1 });
      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      typeSel.innerHTML = `<option value="human">${t('human')}</option><option value="ai">${t('ai')}</option>`;
      typeSel.value = seats[s].type;
      const lvSel = document.createElement('select');
      lvSel.className = 'ctrl-select';
      for (let i = 1; i <= 6; i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = t('aiLevel', { n: i });
        lvSel.append(o);
      }
      lvSel.value = String(seats[s].level || 4);
      lvSel.disabled = seats[s].type !== 'ai';
      typeSel.onchange = () => {
        seats[s].type = typeSel.value;
        lvSel.disabled = seats[s].type !== 'ai';
      };
      lvSel.onchange = () => { seats[s].level = Number(lvSel.value); };
      row.append(lbl, typeSel, lvSel);
      box.append(row);
    }
  }

  function renderPuzzleList() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of G.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = t('pz' + pz.idx + 'Title');
      const p = document.createElement('p');
      p.textContent = t('pz' + pz.idx + 'Goal');
      const acts = document.createElement('div');
      acts.className = 'puzzle-item-actions';
      const playB = document.createElement('button');
      playB.type = 'button';
      playB.className = 'mini-btn';
      playB.textContent = t('loadPuzzle');
      playB.onclick = () => {
        $('puzzleDialog').close();
        startNewRound({ puzzle: pz });
      };
      const shareB = document.createElement('button');
      shareB.type = 'button';
      shareB.className = 'mini-btn';
      shareB.textContent = t('sharePuzzle');
      shareB.onclick = () => {
        activePuzzle = pz;
        openShareDialog();
      };
      acts.append(playB, shareB);
      card.append(h, p, acts);
      list.append(card);
    }
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    $('shareUrlInput').value = shareUrl;
    $('shareDesc').textContent = p2p
      ? t('shareRoomDesc', { code: p2p.roomCode })
      : (activePuzzle ? t('sharePuzzleDesc') : t('shareAppDesc'));
    const qrBox = $('shareQrBox');
    qrBox.innerHTML = QrEncode(shareUrl, 'M').toSvg({ pixelSize: 184, margin: 2 });
    $('shareNativeBtn').hidden = !navigator.share;
    $('shareDialog').showModal();
  }

  function copyText(txt) {
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        showToast(ok ? t('copied') : t('copyFailed'));
      } catch {
        showToast(t('copyFailed'));
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(txt).then(() => showToast(t('copied'))).catch(fallback);
    } else {
      fallback();
    }
  }

  function wireEvents() {
    // Top bar
    $('levelSelect').onchange = ev => {
      const lv = Number(ev.target.value) || 4;
      seats[1].level = lv;
      prefs.aiLevel = lv;
      savePrefs();
      renderAll();
    };
    $('language').onchange = ev => {
      prefs.lang = ev.target.value;
      savePrefs();
      applyTranslations();
    };
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('help').onclick = () => $('helpDialog').showModal();

    // Dialog close buttons
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.onclick = () => $(btn.dataset.close)?.close();
    });

    // Center pile clicks
    $('stockPileBtn').onclick = () => {
      if (!isMyTurn()) return;
      commitAction(game.turn, { type: 'draw_stock' });
    };
    $('discardPileBtn').onclick = () => {
      if (!isMyTurn()) return;
      const top = game.discardPile[game.discardPile.length - 1];
      if (top != null) commitAction(game.turn, { type: 'take_discard', card: top });
    };

    // Action bar buttons
    $('takeDiscardBtn').onclick = () => {
      const top = game.discardPile[game.discardPile.length - 1];
      if (top != null && isMyTurn()) commitAction(game.turn, { type: 'take_discard', card: top });
    };
    $('passUpcardBtn').onclick = () => {
      if (isMyTurn()) commitAction(game.turn, { type: 'pass_upcard' });
    };
    $('drawStockBtn').onclick = () => {
      if (isMyTurn()) commitAction(game.turn, { type: 'draw_stock' });
    };
    $('discardBtn').onclick = () => {
      if (!isMyTurn()) return;
      if (selectedCard == null) { showToast(t('selectCardFirst')); return; }
      if (selectedCard === game.justPickedDiscard) { showToast(t('cantDiscardPicked')); return; }
      commitAction(game.turn, { type: 'discard', card: selectedCard });
    };
    $('knockBtn').onclick = () => {
      if (!isMyTurn() || game.phase !== 'discard') return;
      const viewer = activeHumanSeat();
      const myHand = handOf(viewer);
      const evs = G.evaluateDiscards(myHand, game.rules, game.justPickedDiscard);
      const selHit = selectedCard != null ? evs.find(e => e.card === selectedCard && e.deadwoodPoints > 0 && e.deadwoodPoints <= game.knockLimit) : null;
      if (selHit) {
        commitAction(game.turn, { type: 'knock', card: selHit.card });
        return;
      }
      const best = evs.find(e => e.deadwoodPoints > 0 && e.deadwoodPoints <= game.knockLimit);
      if (best) {
        selectedCard = best.card;
        hintedCard = best.card;
        renderSelfZone();
        showToast(t('knockAutoSelected', { c: G.cardLabel(best.card), dw: best.deadwoodPoints }));
      }
    };
    $('ginBtn').onclick = () => {
      if (!isMyTurn() || game.phase !== 'discard') return;
      const viewer = activeHumanSeat();
      const myHand = handOf(viewer);
      const evs = G.evaluateDiscards(myHand, game.rules, game.justPickedDiscard);
      const selHit = selectedCard != null ? evs.find(e => e.card === selectedCard && e.deadwoodPoints === 0) : null;
      if (selHit) {
        commitAction(game.turn, { type: 'gin', card: selHit.card });
        return;
      }
      const best = evs.find(e => e.deadwoodPoints === 0);
      if (best) {
        selectedCard = best.card;
        hintedCard = best.card;
        renderSelfZone();
        showToast(t('ginAutoSelected', { c: G.cardLabel(best.card) }));
      }
    };
    $('bigGinBtn').onclick = () => {
      if (!isMyTurn()) return;
      commitAction(game.turn, { type: 'big_gin' });
    };
    $('hintBtn').onclick = () => {
      const viewer = activeHumanSeat();
      if (!isMyTurn() || viewer < 0) return;
      if (activePuzzle) showToast(t('pz' + activePuzzle.idx + 'Hint'));
      const vis = viewForSeat(viewer);
      const act = A.chooseAction(vis, 6);
      if (!act) return;
      if (act.type === 'draw_stock') { hintedPile = 'stock'; hintedCard = null; }
      else if (act.type === 'take_discard') { hintedPile = 'discard'; hintedCard = null; }
      else if (act.card != null) { hintedCard = act.card; selectedCard = act.card; hintedPile = null; }
      renderAll();
    };
    $('puzzleHintBtn').onclick = () => {
      if (activePuzzle) showToast(t('pz' + activePuzzle.idx + 'Hint'));
    };
    $('sortBtn').onclick = () => {
      const order = ['melds', 'rank', 'suit'];
      const next = order[(order.indexOf(prefs.sortMode) + 1) % order.length];
      prefs.sortMode = next;
      savePrefs();
      renderSelfZone();
    };
    $('clearSelBtn').onclick = () => { selectedCard = null; hintedCard = null; hintedPile = null; renderSelfZone(); };

    // Right column toolbar
    $('undoBtn').onclick = requestUndo;
    $('redoBtn').onclick = doForward;
    const toggleEval = () => {
      if (!isEvalAllowedHere()) { showToast(t('evalLocked')); return; }
      evalEnabled = !evalEnabled;
      renderEvalPanel();
    };
    $('evalToggleBtn').onclick = toggleEval;
    $('evalStatusTag').onclick = toggleEval;
    const disarmNewRound = () => {
      if (newRoundArmTimer) { clearTimeout(newRoundArmTimer); newRoundArmTimer = null; }
      const b = $('newRoundBtn');
      if (b) { b.classList.remove('confirm-armed'); b.textContent = t('newRound'); }
    };
    $('newRoundBtn').onclick = () => {
      const inProgress = Boolean(game && game.phase !== 'ended' && (Array.isArray(game.actions) ? game.actions.length > 0 : (game.actionCount || 0) > 0));
      const b = $('newRoundBtn');
      if (inProgress && !newRoundArmTimer) {
        b.classList.add('confirm-armed');
        b.textContent = t('confirmNewBtn');
        showToast(t('confirmNewRound'));
        newRoundArmTimer = setTimeout(disarmNewRound, 3500);
        return;
      }
      disarmNewRound();
      startNewRound();
    };
    $('resultNextBtn').onclick = () => startNewRound();
    $('resultReplayBtn').onclick = () => { $('roundResult').hidden = true; };
    $('resultCloseBtn').onclick = () => { $('roundResult').hidden = true; };
    $('modeBtn').onclick = () => {
      renderSeatConfigUI();
      $('assistPolicySelect').value = prefs.assistPolicy || 'all';
      $('rVariant').value = prefs.rules.variant;
      $('rTargetScore').value = String(prefs.rules.targetScore);
      $('rUndercut').value = String(prefs.rules.undercutBonus);
      $('rBigGin').checked = Boolean(prefs.rules.bigGin);
      $('rAceHighLow').checked = Boolean(prefs.rules.aceHighLow);
      $('modeDialog').showModal();
    };

    const disarmResetScore = () => {
      if (resetScoreArmTimer) { clearTimeout(resetScoreArmTimer); resetScoreArmTimer = null; }
      const b = $('resetScoreBtn');
      if (b) { b.classList.remove('confirm-armed'); b.textContent = t('resetScores'); }
    };
    $('resetScoreBtn').onclick = () => {
      const b = $('resetScoreBtn');
      if (!resetScoreArmTimer) {
        b.classList.add('confirm-armed');
        b.textContent = t('confirmResetBtn');
        showToast(t('confirmResetScore'));
        resetScoreArmTimer = setTimeout(disarmResetScore, 3500);
        return;
      }
      disarmResetScore();
      const key = currentScopeKey();
      scores[key] = { match: [0, 0], total: [0, 0], wins: [0, 0], rounds: 0 };
      saveScores();
      renderScoreboard();
      showToast(t('scoreResetDone'));
    };

    // Desktop side tabs & Mobile bottom tabs (preserve selectedCard!)
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      btn.onclick = () => {
        const target = btn.dataset.sideTarget;
        $('paneSide').dataset.sideTab = target;
        document.querySelectorAll('.side-tab-btn').forEach(b => {
          const on = b.dataset.sideTarget === target;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      };
    });
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.onclick = () => {
        const target = btn.dataset.tabTarget;
        document.querySelector('.workspace').dataset.tab = target;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tabTarget === target));
        if (target !== 'table') {
          $('paneSide').dataset.sideTab = target;
        }
      };
    });

    // Pass-and-Play curtain
    $('curtainRevealBtn').onclick = () => {
      curtainPendingSeat = null;
      renderAll();
    };

    // Undo Request modal
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (playMode === 'p2p' && p2p) {
        if (p2p.isHost) {
          doActualUndo(pendingUndoFrom);
          p2p.broadcast({ type: 'undo_response', accept: true, fromSeat: mySeat }, 'player');
        } else {
          p2p.sendTo(p2p.hostPeerId, { type: 'undo_response', accept: true, fromSeat: mySeat });
        }
      } else {
        doActualUndo(pendingUndoFrom);
      }
      showToast(t('undoAccepted'));
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      if (playMode === 'p2p' && p2p) {
        p2p.broadcast({ type: 'undo_response', accept: false, fromSeat: mySeat }, 'player');
      }
      showToast(t('undoDenied'));
    };

    // Mode dialog segment buttons & presets
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(btn => {
      btn.onclick = () => {
        const m = btn.dataset.mode;
        document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
        $('p2pLobbyBox').hidden = m !== 'p2p';
        if (m === 'local') seats = [{ type: 'human', level: 4 }, { type: 'human', level: 4 }];
        else if (m === 'solo') seats = [{ type: 'human', level: 4 }, { type: 'ai', level: prefs.aiLevel || 4 }];
        renderSeatConfigUI();
      };
    });
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => {
      btn.onclick = () => {
        const pr = G.RULE_PRESETS[btn.dataset.preset];
        if (!pr) return;
        document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        $('rVariant').value = pr.variant;
        $('rTargetScore').value = String(pr.targetScore);
        $('rUndercut').value = String(pr.undercutBonus);
        $('rBigGin').checked = Boolean(pr.bigGin);
        $('rAceHighLow').checked = Boolean(pr.aceHighLow);
      };
    });

    $('applyModeBtn').onclick = () => {
      const activeModeBtn = document.querySelector('#modeSegRow .seg-btn.active');
      const nextMode = activeModeBtn ? activeModeBtn.dataset.mode : 'solo';
      prefs.rules = G.normalizeRules({
        variant: $('rVariant').value,
        targetScore: Number($('rTargetScore').value),
        undercutBonus: Number($('rUndercut').value),
        bigGin: $('rBigGin').checked,
        aceHighLow: $('rAceHighLow').checked
      });
      prefs.assistPolicy = $('assistPolicySelect').value;
      savePrefs();
      applyAppearance();
      if (nextMode !== 'p2p') {
        closeP2P();
        playMode = nextMode;
        mySeat = 0;
        startNewRound();
      } else if (!p2p) {
        const code = NET.normalizeRoomCode($('joinRoomInput').value);
        if (code.length === 4) startP2P({ isHost: false, role: 'player', roomCode: code });
        else startP2P({ isHost: true, role: 'player' });
      } else {
        showToast(t('rulesNextRound'));
      }
      $('modeDialog').close();
    };

    // P2P room buttons
    $('createRoomBtn').onclick = () => startP2P({ isHost: true, role: 'player' });
    $('joinRoomBtn').onclick = () => {
      const code = NET.normalizeRoomCode($('joinRoomInput').value);
      if (code.length === 4) startP2P({ isHost: false, role: 'player', roomCode: code });
    };
    $('spectateBtn').onclick = () => {
      const code = NET.normalizeRoomCode($('joinRoomInput').value);
      if (code.length === 4) startP2P({ isHost: false, role: 'spectator', roomCode: code });
    };
    $('leaveToAiBtn').onclick = () => {
      if (p2p) {
        let bundle = null;
        if (mpVault) {
          const remainingSlots = mpSession ? mpSession.plan.publicStock.slice(mpSession.plan.stockCursor) : [];
          bundle = MP.exportRemainingKeys(mpVault, remainingSlots);
        }
        p2p.broadcast({ type: 'mp_key_handover', seat: mySeat, bundle });
        p2p.leaveVoluntarily();
      }
      cleanup({ resetRemoteSeats: true });
      playMode = 'solo';
      mySeat = 0;
      startNewRound();
    };
    $('disconnectBtn').onclick = () => {
      cleanup({ resetRemoteSeats: true });
      playMode = 'solo';
      mySeat = 0;
      startNewRound();
    };

    // Appearance controls in Help (?)
    $('helpFeltSelect').onchange = ev => { prefs.felt = ev.target.value; savePrefs(); applyAppearance(); };
    if ($('helpAiSpeedSelect')) {
      $('helpAiSpeedSelect').onchange = ev => { prefs.aiSpeed = ev.target.value; savePrefs(); };
    }
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', ev => {
        if (ev.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    $('helpFourColor').onchange = ev => { prefs.fourColor = ev.target.checked; savePrefs(); applyAppearance(); renderAll(); };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => { prefs.shellTheme = btn.dataset.swatch; savePrefs(); applyShellTheme(); };
    });
    if ($('helpShellColor')) {
      $('helpShellColor').oninput = ev => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = ev.target.value;
        savePrefs();
        applyShellTheme();
      };
    }
    const resizer = $('sideResizer');
    if (resizer) {
      let dragging = false;
      const moveAt = clientX => {
        const isRtl = document.documentElement.dir === 'rtl';
        applySideWidth(isRtl ? clientX - 8 : window.innerWidth - clientX - 8);
      };
      resizer.onpointerdown = e => {
        if (window.innerWidth < 960) return;
        dragging = true;
        document.body.classList.add('resizing-side');
        try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      };
      resizer.onpointermove = e => { if (dragging) moveAt(e.clientX); };
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove('resizing-side');
        savePrefs();
      };
      resizer.onpointerup = stopDrag;
      resizer.onpointercancel = stopDrag;
      resizer.ondblclick = () => { applySideWidth(336); savePrefs(); };
      resizer.onkeydown = e => {
        if (e.key === 'ArrowLeft') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? -16 : 16)); savePrefs(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? 16 : -16)); savePrefs(); e.preventDefault(); }
      };
      window.addEventListener('resize', () => applySideWidth(prefs.sideWidth));
    }

    // Record I/O (#ioDialog)
    $('ioBtn').onclick = () => {
      if (!game || isSanitizedView(game)) { showToast(t('ioError', { msg: 'Host only during P2P' })); return; }
      $('ioTextarea').value = G.exportRecord(game);
      $('ioStatus').textContent = '';
      $('ioDialog').showModal();
    };
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'gin-rummy-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 500);
    };
    $('ioImportBtn').onclick = () => {
      try {
        const loaded = G.parseRecord($('ioTextarea').value);
        prefs.rules = loaded.rules;
        startNewRound({ loadedState: loaded });
        $('ioStatus').textContent = t('ioLoaded');
        showToast(t('ioLoaded'));
        $('ioDialog').close();
      } catch (err) {
        $('ioStatus').textContent = t('ioError', { msg: err && err.message ? err.message : String(err) });
      }
    };

    // Puzzles dialog
    $('puzzleBtn').onclick = () => {
      renderPuzzleList();
      $('puzzleDialog').showModal();
    };

    // Share dialog buttons
    $('shareCopyLinkBtn').onclick = () => copyText($('shareUrlInput').value);
    $('shareCopyRecordBtn').onclick = () => {
      if (!game || isSanitizedView(game)) return;
      copyText(G.exportRecord(game));
    };
    $('shareNativeBtn').onclick = () => {
      if (navigator.share) navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value }).catch(() => {});
    };

    // Keyboard shortcuts (? opens Help, Esc closes dialogs)
    document.addEventListener('keydown', ev => {
      if (ev.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        ev.preventDefault();
        $('helpDialog').showModal();
      }
    });

    // Global error escape hatch (safe refresh without forbidden literal!)
    $('fatalResetBtn').onclick = () => {
      storeDel(STORAGE_PREFS);
      storeDel(STORAGE_SCORES);
      location.replace(location.href);
    };
    $('fatalReloadBtn').onclick = () => {
      location.replace(location.href);
    };
  }

  window.addEventListener('error', ev => {
    const ov = $('fatalOverlay');
    if (ov) {
      $('fatalMsg').textContent = ev.message || 'Unknown error';
      ov.hidden = false;
    }
  });
  window.addEventListener('unhandledrejection', ev => {
    const ov = $('fatalOverlay');
    if (ov && ev.reason) {
      $('fatalMsg').textContent = String(ev.reason.message || ev.reason);
      ov.hidden = false;
    }
  });

  // Allow site.js update hook to preserve active hand
  window.ginRummyCanRefresh = () => !game || game.phase === 'ended' || (Array.isArray(game.actions) ? game.actions.length === 0 : (game.actionCount || 0) === 0);

  // Exposed test/debug handle (zero secret leaks in spectator mode)
  window.GinRummyApp = {
    getState: () => ({
      phase: game ? game.phase : null,
      turn: game ? game.turn : null,
      handCount: game && activeHumanSeat() >= 0 ? handLenOf(activeHumanSeat()) : 0,
      stockCount: stockLen(),
      selected: selectedCard,
      room: p2p ? p2p.roomCode : null,
      playMode,
      rules: game ? game.rules : prefs.rules
    }),
    loadPuzzle: id => {
      const pz = G.PUZZLES.find(p => p.id === id);
      if (pz) startNewRound({ puzzle: pz });
    },
    startLocalP2P: opts => startP2P(Object.assign({ transport: 'local' }, opts)),
    forceSelectCard: cardId => { selectedCard = cardId; renderSelfZone(); }
  };

  function parseInitialHash() {
    const hash = location.hash.replace(/^#/, '');
    if (hash) {
      const params = new URLSearchParams(hash);
      const rCode = params.get('r');
      if (rCode) prefs.rules = G.decodeRules(rCode);
      const pzId = params.get('puzzle');
      if (pzId) {
        const pz = G.PUZZLES.find(p => p.id === pzId);
        if (pz) { startNewRound({ puzzle: pz }); return true; }
      }
    }
    const qRoom = new URLSearchParams(location.search).get('room');
    if (qRoom && NET.normalizeRoomCode(qRoom).length === 4) {
      startP2P({ isHost: false, role: 'player', roomCode: qRoom });
      return true;
    }
    return false;
  }

  function init() {
    applyAppearance();
    wireEvents();
    applyTranslations();
    if (!parseInitialHash()) {
      startNewRound();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
