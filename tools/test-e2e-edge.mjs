// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new globalThis.WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'gin-edge-'));
const debugPort = 9322 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];

  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') {
        errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
      }
    });
  }

  // ---- 1. Desktop 1280x800 single-page dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(800);

  const dInfo = await desk.client.eval(`(() => {
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const pt = document.querySelector('.pane-table').getBoundingClientRect();
    const hand = document.getElementById('playerHand');
    const card = hand.querySelector('.card-btn')?.getBoundingClientRect();
    const sp = document.getElementById('stockPileBtn').getBoundingClientRect();
    const dp = document.getElementById('discardPileBtn').getBoundingClientRect();
    const pileWrap = document.querySelector('#stockPileBtn .pile-card-wrap').getBoundingClientRect();
    const spHit = document.elementFromPoint(sp.left + sp.width / 2, sp.top + sp.height / 2);
    const dpHit = document.elementFromPoint(dp.left + dp.width / 2, dp.top + dp.height / 2);
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      handOverflow: hand.scrollWidth > hand.clientWidth + 2,
      topbarInSide: tb.left >= pt.right - 2,
      tableTopAligned: Math.abs(pt.top - tb.top) <= 2,
      tableFullHeight: pt.height >= window.innerHeight - 40,
      cardW: card ? Math.round(card.width) : 0,
      pileW: Math.round(pileWrap.width),
      stockHitOk: !!spHit && spHit.closest('#stockPileBtn') !== null,
      discardHitOk: !!dpHit && dpHit.closest('#discardPileBtn') !== null,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      handSvgCount: document.querySelectorAll('#playerHand svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.href,
      evalTagName: document.getElementById('evalStatusTag')?.tagName
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.handOverflow, false, 'Desktop hand horizontal overflow!');
  assert.equal(dInfo.topbarInSide, true, 'Desktop .topbar must sit inside right sidebar column!');
  assert.equal(dInfo.tableTopAligned, true, 'Desktop .pane-table top must align with .topbar!');
  assert.equal(dInfo.tableFullHeight, true, 'Desktop .pane-table must span full viewport height!');
  assert.equal(dInfo.stockHitOk, true, 'Stock pile hit-test blocked!');
  assert.equal(dInfo.discardHitOk, true, 'Discard pile hit-test blocked!');
  assert.ok(dInfo.cardW >= 70 && dInfo.pileW >= 95, `Desktop cards should scale responsively (got cardW=${dInfo.cardW}, pileW=${dInfo.pileW})`);
  assert.equal(dInfo.evalTagName, 'BUTTON', '#evalStatusTag must be a real <button>!');
  assert.equal(dInfo.hasSide, true, 'Desktop dual-pane side column missing!');
  assert.equal(dInfo.mobileTabsHidden, true, 'Mobile tabs must hide on desktop!');
  assert.equal(dInfo.handSvgCount, 10, 'Initial hand must show 10 pure SVG cards');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Verify R163 shell swatches + dark-mode tracker separation + #language in Help + Online Lobby in Mode menu + resizer
  await desk.client.eval(`document.getElementById('help').click()`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#deckMatrix .dm-cell.unseen')).backgroundColor;
    const cardBg = document.querySelector('#playerHand svg.pcard-svg rect')?.getAttribute('fill');
    return {
      shell: document.documentElement.dataset.shell,
      tone: document.documentElement.dataset.themeTone,
      bg: cs.getPropertyValue('--bg').trim(),
      suitRed: cs.getPropertyValue('--suit-red').trim(),
      cellBg,
      cardBg,
      langInHelp: !!document.querySelector('#helpDialog #language'),
      resizerOk: getComputedStyle(document.getElementById('sideResizer')).display !== 'none'
    };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.equal(darkCheck.suitRed, '#ff8c82');
  assert.notEqual(darkCheck.cellBg, 'rgb(255, 255, 255)');
  assert.equal(darkCheck.cardBg, '#fbfaf6');
  assert.equal(darkCheck.langInHelp, true);
  assert.equal(darkCheck.resizerOk, true);
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false);
  assert.ok(lobbyCheck.title.includes('連線大廳'));
  assert.equal(lobbyCheck.vis, true);

  // Check Tracker 52-card matrix & Opponent pickup highlight on pz1-safe-discard
  await desk.client.eval(`window.GinRummyApp.loadPuzzle('pz1-safe-discard')`);
  await wait(250);
  await desk.client.eval(`document.getElementById('sideTabTracker').click()`);
  await wait(150);
  const trackerInfo = await desk.client.eval(`({
    cells: document.querySelectorAll('#deckMatrix .dm-cell').length,
    oppPickedCells: document.querySelectorAll('#deckMatrix .dm-cell.opp-picked').length
  })`);
  assert.equal(trackerInfo.cells, 52, 'Tracker matrix must have 52 cells');
  assert.equal(trackerInfo.oppPickedCells, 1, 'Opponent picked ♥7 must highlight in matrix!');

  // Toggle Evaluation panel ("◎ 評估") + verify #evalStatusTag pill is a real toggle button
  await desk.client.eval(`document.getElementById('sideTabEval').click(); document.getElementById('evalToggleBtn').click()`);
  await wait(300);
  const evalCheck = await desk.client.eval(`(() => {
    const tag = document.getElementById('evalStatusTag');
    const bodyOn = document.getElementById('evalBody').textContent;
    const pressedOn = tag.getAttribute('aria-pressed');
    const labelOn = tag.textContent;
    tag.click();
    const pressedOff = tag.getAttribute('aria-pressed');
    const labelOff = tag.textContent;
    tag.click();
    return { len: bodyOn.length, pressedOn, labelOn, pressedOff, labelOff, pressedBack: tag.getAttribute('aria-pressed') };
  })()`);
  assert.ok(evalCheck.len > 15, 'Eval panel should populate');
  assert.equal(evalCheck.pressedOn, 'true');
  assert.equal(evalCheck.pressedOff, 'false', 'Clicking #evalStatusTag pill must turn eval OFF!');
  assert.notEqual(evalCheck.labelOn, evalCheck.labelOff, 'Clicking #evalStatusTag must update label!');
  assert.equal(evalCheck.pressedBack, 'true', 'Clicking #evalStatusTag pill again must turn eval ON!');

  // Share QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(250);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Play Big Gin puzzle -> Undo -> Forward -> Record I/O roundtrip
  await desk.client.eval(`window.GinRummyApp.loadPuzzle('pz6-big-gin')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('bigGinBtn').click()`);
  await wait(250);
  const endRes = await desk.client.eval(`({
    phase: window.GinRummyApp.getState().phase,
    resVisible: !document.getElementById('roundResult').hidden,
    fatal: !document.getElementById('fatalOverlay').hidden
  })`);
  assert.equal(endRes.fatal, false, 'Fatal overlay must stay hidden');
  assert.equal(endRes.phase, 'ended');
  assert.equal(endRes.resVisible, true);

  // Verify round-result overlay × close button dismisses overlay cleanly
  const closeCheck = await desk.client.eval(`(() => {
    const btn = document.getElementById('resultCloseBtn');
    const r = btn ? btn.getBoundingClientRect() : { width: 0, height: 0 };
    btn?.click();
    return { vis: r.width >= 30 && r.height >= 30, hiddenAfter: document.getElementById('roundResult').hidden };
  })()`);
  assert.equal(closeCheck.vis, true, '#resultCloseBtn must be visible!');
  assert.equal(closeCheck.hiddenAfter, true, 'Clicking #resultCloseBtn must dismiss #roundResult!');

  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.GinRummyApp.getState().phase`), 'discard');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.GinRummyApp.getState().phase`), 'ended');

  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^GIN-RUMMY-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`window.GinRummyApp.getState().phase`), 'ended');

  // ---- 2. Mobile 390x844 full-viewport + 4 tabs preserve selected card + 0px overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(700);
  await mob.client.eval(`window.GinRummyApp.loadPuzzle('pz1-safe-discard')`);
  await wait(250);
  const mOverflow0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOverflow0 <= 0, `Mobile table overflow: ${mOverflow0}px`);
  const mobTopStack = await mob.client.eval(`(() => {
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const pt = document.querySelector('.pane-table').getBoundingClientRect();
    return tb.bottom <= pt.top + 10;
  })()`);
  assert.equal(mobTopStack, true, 'Mobile .topbar must remain stacked above .pane-table!');

  // Verify mobile table tab always exposes core toolbar (Undo / Eval / New / Mode) with >= 44px touch target
  const mobBar = await mob.client.eval(`(() => {
    const ids = ['undoBtn', 'evalToggleBtn', 'newRoundBtn', 'modeBtn'];
    return ids.map(id => {
      const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      return { id, vis: r.width > 20 && r.height >= 44, h: Math.round(r.height) };
    });
  })()`);
  for (const b of mobBar) {
    assert.equal(b.vis, true, `Mobile table toolbar button ${b.id} must be visible and >=44px tall (got ${b.h}px)`);
  }

  // Verify Knock button is visible without pre-selecting a card, and auto-selects best knock discard on first tap
  await mob.client.eval(`window.GinRummyApp.loadPuzzle('pz3-early-knock')`);
  await wait(200);
  const knockVis = await mob.client.eval(`!document.getElementById('knockBtn').hidden`);
  assert.equal(knockVis, true, 'Knock button must be visible on knockable 11-card hand without pre-selection');
  await mob.client.eval(`document.getElementById('knockBtn').click()`);
  await wait(120);
  assert.ok((await mob.client.eval(`window.GinRummyApp.getState().selected`)) !== null, 'First Knock click should auto-select optimal discard');
  await mob.client.eval(`window.GinRummyApp.loadPuzzle('pz1-safe-discard')`);
  await wait(200);

  // Select 1 card, switch Tracker -> Record -> Eval -> Table, assert preserved & 0px overflow
  await mob.client.eval(`document.querySelector('#playerHand .card-btn').click()`);
  await wait(120);
  const selBefore = await mob.client.eval(`window.GinRummyApp.getState().selected`);
  assert.ok(selBefore !== null && selBefore >= 0);

  for (const tid of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tid}').click()`);
    await wait(150);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile overflow on ${tid}: ${ov}px`);
  }
  const selAfter = await mob.client.eval(`window.GinRummyApp.getState().selected`);
  assert.equal(selAfter, selBefore, 'Switching mobile 4 tabs must preserve selected card!');

  // ---- 3. Dual-window same-browser P2P (SRA Mode A 10x2 + Mode B upcard + Read-only Spectator Sync!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  const spec = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  watchErrors(spec.client, 'p2p-spec');
  await wait(500);
  await host.client.eval(`window.GinRummyApp.startLocalP2P({ isHost: true, roomCode: 'GN99', role: 'player' })`);
  await wait(450);
  await spec.client.eval(`window.GinRummyApp.startLocalP2P({ isHost: false, roomCode: 'GN99', role: 'spectator' })`);
  await wait(450);
  await guest.client.eval(`window.GinRummyApp.startLocalP2P({ isHost: false, roomCode: 'GN99', role: 'player' })`);
  await wait(700);
  const p2pHost = await host.client.eval(`window.GinRummyApp.getState()`);
  const p2pGuest = await guest.client.eval(`window.GinRummyApp.getState()`);
  const p2pSpec = await spec.client.eval(`window.GinRummyApp.getState()`);
  const hostDiscard = await host.client.eval(`document.getElementById('recentDiscards')?.textContent`);
  const specDiscard = await spec.client.eval(`document.getElementById('recentDiscards')?.textContent`);
  const hostSelfLabel = await host.client.eval(`document.querySelector('#seatSelf .self-chip strong')?.textContent`);
  const guestSelfLabel = await guest.client.eval(`document.querySelector('#seatSelf .self-chip strong')?.textContent`);
  assert.equal(p2pHost.room, 'GN99');
  assert.equal(p2pGuest.room, 'GN99');
  assert.equal(p2pSpec.room, 'GN99');
  assert.equal(p2pGuest.handCount, 10, 'P2P guest must receive 10 private cards');
  assert.equal(p2pHost.stockCount, 31, 'Remaining stock must be 31 cards after opening upcard');
  assert.equal(p2pSpec.stockCount, 31, 'Spectator must sync live stockCount from host');
  assert.equal(p2pSpec.handCount, 0, 'Spectator must never see private hands');
  assert.equal(specDiscard, hostDiscard, 'Spectator must render identical public discard pile');
  assert.match(hostSelfLabel, /Seat 1.*You/, 'P2P host must show seat number + You');
  assert.match(guestSelfLabel, /Seat 2.*You/, 'P2P guest must show seat number + You');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offUrl);
  watchErrors(off.client, 'offline');
  await wait(500);
  const offCards = await off.client.eval(`document.querySelectorAll('#playerHand svg.pcard-svg').length`);
  assert.equal(offCards, 10, 'offline.html must render 10 playable cards via file://');

  assert.equal(errors.length, 0, 'Browser errors detected:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px/full-height/cardW=${dInfo.cardW}px/pileW=${dInfo.pileW}px, mobile(390x844)=${mOverflow0}px, mob-toolbar>=44px=OK, eval-pill-toggle=OK, result-close-x=OK, seat-label-you=OK, hit-test=OK, knock-auto-sel=OK, 4-tabs-keep-sel=OK, opp-pick-matrix=1, qr-svg=${qrCheck.w}x${qrCheck.h}, big-gin/undo/fwd/io=OK, p2p-dual-tab+spectator=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); spec.client.close(); off.client.close();
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
