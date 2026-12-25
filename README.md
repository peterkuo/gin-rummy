# Gin Rummy Classic

Play online: https://peterkuo.github.io/gin-rummy/
Explore more apps: https://peterkuo.github.io/webApps/

A minimalist, zero-dependency 2-player **Gin Rummy** web app featuring an exact optimal Meld & Deadwood solver, cross-meld chained layoff engine, calibrated Lv.1–Lv.6 AI, live 52-card tracker, real-time evaluation (`◎ Eval`), classic variants (Standard, Oklahoma, Straight Gin), 10 strategy puzzles, zero-trust Mental Poker (SRA) P2P multiplayer, 18 languages, and a portable offline HTML file.

## Features

- **Flexible 2-Player Modes**: Solo vs AI (Lv.1–Lv.6), Pass & Play (with fullscreen anti-peek curtain), and Online P2P (4-char room code, QR join link, up to 8 read-only spectators).
- **Exact Rules & Solvers**:
  - Exact branch-and-bound optimal Meld (Sets & Runs) & minimal Deadwood solver (`A=1`, `2–10=face`, `J/Q/K=10`).
  - Optional Ace High & Low (`Q-K-A` allowed, wrap-around `K-A-2` forbidden).
  - Opening upcard take/pass sequence, forbidden immediate discard of the just-picked card, Knock, Gin (+25), Big Gin (+31, toggleable), Undercut (+25/+10), and Wall Game at 2 stock cards left.
  - Exact DFS **chained cross-meld layoff engine** (e.g., laying off `♠6` onto `♠3-♠4-♠5` instead of a `6` set to unlock `♠7`).
- **Rule Variants (synced across records, share links, puzzles, P2P & AI)**:
  - Standard Gin (`Knock ≤ 10`, target 100 pts)
  - Oklahoma Gin (opening upcard sets Knock limit; Spade upcard doubles hand score)
  - Straight Gin (Gin only, no knocking)
  - Big Gin toggle, Undercut bonus (`+25`/`+10`), Match target (`100` / `50` / single hand)
- **AI & Live Assistants**:
  - Strictly isolated `visibleState` AI (never peeks at opponent cards or stock order).
  - Opponent pickup/pass/discard model, outs counting, progress-calibrated CRN simulation, and exact 1-ply post-draw lookahead.
  - **52-Card Tracker** (`4×13` matrix highlighting **opponent-picked public cards**).
  - **◎ Evaluation** showing optimal melds, draw vs pickup EV, discard safety risk, Knock vs Hold EV, and win rate calibrated to opponent level.
- **Undo / Forward**: Always granted freely vs AI; human-to-human consent request in Pass & Play / P2P (`↶ Undo │ ↷ Forward`).
- **Game Records & Puzzles**: `GIN-RUMMY-RECORD v1` export, `.txt` download, manual paste restore, and 10 strategy/endgame puzzles with direct share links & QR.
- **Zero-Trust P2P Fairness**: Pure JS 257-bit **Mental Poker (SRA)** commutative encryption (`Mode A` 10×2 private hands + `Mode B` progressive stock flips) with post-round proof verification, 90s reconnect window, key handover to AI on voluntary leave, and safe settlement on timeout. AI seats in P2P run transparently on the host device.
- **Pure SVG Cards & Ergonomics**: Crisp corner indices, classic red/black & 4-color suit toggle, 4 felt themes, desktop dual-pane single-page layout (`1280×800`), mobile full-viewport layout with 4 bottom tabs (`390×844`, 0px horizontal overflow), automatic meld grouping + manual drag-to-reorder.
- **Casual Entertainment Only**: Virtual scores only; zero real-money wagering, deposits, or prizes.

## Add to Home Screen & Offline Use

- **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome)**: Open the **⋮** menu → **Install** or **Add to Home screen**.
- **Offline HTML**: Use **Download offline HTML** in Help (`?`) or press `Ctrl+S` / `⌘S`. The standalone file excludes P2P/analytics and never auto-updates.

## Languages (18)

English, 繁體中文, 简体中文, 日本語, 한국어, Español, Português, Français, Deutsch, Italiano, Русский, Türkçe, العربية (RTL), हिन्दी, বাংলা, Bahasa Indonesia, Tiếng Việt, ไทย.

## Privacy & Analytics

- Scores and preferences stay locally in your browser (separate solo & multiplayer tallies).
- Public GitHub Pages visits count anonymous page views only via GoatCounter (`https://taione.goatcounter.com/count`) without URL parameters, fragments, room codes, or game data. Offline HTML and local previews never send analytics.

## Development & Verification

```bash
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 150
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

Preview locally:

```bash
node tools/preview.mjs
```

## Author & License

I write under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](LICENSE).
