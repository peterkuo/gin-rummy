# 專案交接（`gin-rummy`）

## 目標與使用情境
撲克牌類家族第 10 款壓軸作品「金拉米（Gin Rummy Classic）」，提供全球最經典 2 人單挑撲克牌對決（單人對電腦 Lv.1–6 / 2 人同機傳玩防偷窺 / 2 人線上 P2P 加密對戰＋最多 8 人唯讀觀戰）。

## 當前進度與 Git 狀態
- 版本：`v002`（本機獨立 Git 儲存庫，分支 `main`，已推至 `origin/main`；尚未登錄 `webApps` 公開清單）
- 工作區狀態：完成 `docs/REVIEW.md` Top 3 與關鍵 Bug 修繕、重建 `offline.html` 並通過全套自動化測試與無頭瀏覽器 E2E。
- **暫緩事項（冷卻策略）**：依總控指示**暫未執行 `gh repo create`**、未推送遠端、未登錄 `webApps`。

## 一鍵補發布指令（待冷卻期結束由總控或專屬窗口執行）
確認已完成 GitHub 建倉授權後，於 `C:\projects\webApp\gin-rummy` 依序執行：

```powershell
Set-Location C:\projects\webApp\gin-rummy
git rev-parse --show-toplevel
git status --short --branch
gh repo create peterkuo/gin-rummy --public --source=. --remote=origin --description "Minimalist 2-player Gin Rummy with exact meld/deadwood solver, chained layoffs, Lv.1-6 AI, card tracker, Oklahoma & Straight Gin, 10 puzzles, and zero-trust Mental Poker P2P."
git push -u origin main
gh api -X POST repos/peterkuo/gin-rummy/pages -f "source[branch]=main" -f "source[path]=/"
# 等待 Pages 部署完成後驗收並同步清單：
node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add gin-rummy "Gin Rummy Classic"
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs gin-rummy --sync
```

> 註：首次新收錄 `webApps` 時，請依 `publishing.md` 與總控流程補齊公開目錄欄位並驗證 `https://peterkuo.github.io/gin-rummy/`、GoatCounter 與 Sitemap。

## 檔案分工、資料保存、版本與快取機制
- 核心與 AI：`gin-core.js`（規則引擎／精確 Meld & Deadwood 求解器／交叉連鎖貼牌引擎／`GIN-RUMMY-RECORD v1`／10 題題庫）、`gin-ai.js`（嚴格視野隔離 Lv.1–6 AI ＋即時評估）。
- 家族共用四件套：`poker-cards.js`、`mental-poker.js`（257-bit SRA Mode A+B）、`p2p-net.js`（前綴 `taione-gin-`）、`qr.js`。
- 前端介面：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系）、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`、`offline.html`。
- 資料保存：偏好鍵 `gin-rummy:v1:prefs`、單多人分離戰績鍵 `gin-rummy:v1:scores`（全數包在 `try/catch` 並帶 `schemaVersion: 1`）。
- 離線單檔：`node tools/offline.mjs` 排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`，保留 R042 `moreAppsLink`。

## 本次更新與專案例外
- 2026-12-25 首版建立：完整落實 `POKER-GAME-SPEC.md` 10 項憲法核對清單與前 9 款全部靜態避坑（見 [AGENTS.md](../AGENTS.md)）。
- 2 人單挑牌桌特化：桌機雙欄（右欄 3 頁籤：`記牌 / 紀錄 / 評估`），手機底部 4 輕分頁（`牌桌 / 記牌 / 紀錄 / 評估`）。
- 尚待同步：`catalog.local` 與 GitHub `webApps`（冷卻期結束補發布時統一登錄）。

## 已測項目與結果（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）
- 第 1 道 `node tools/test-differential.mjs`：PASS（`hands=1200, layoffs=176, wraps=OK, crossTraps=3`）
- 第 2 道 `node tools/test-properties.mjs`：PASS（`games=150, moves=5965, puzzles=10, zero-sum=OK, sight-isolation=OK, record-roundtrip=OK`）
- 第 3 道 `node tools/calibrate-levels.mjs --deals 150`：PASS（L1–L6 單調正 EV，L6 P95=`17.9ms`，0 非法、0 漏 Gin）
- 第 4 道 `node tools/test-mutation.mjs`：PASS（12/12 KILLED, 100%）
- 第 5 道 `node tools/test-crypto-p2p.mjs`：PASS（`modeA+B(10x2+32)=88ms, tamper-reject=5/5, prefix=taione-gin-`）
- 第 6 道 `node --test tools/verify.mjs`：PASS（16/16）；`node tools/test-e2e-edge.mjs`：PASS（雙視窗 0px 溢出、4 分頁保留選牌、QR `<svg>`、P2P 雙視窗、`file:// offline.html`、0 error）

## 待實機項目與下一步
1. 冷卻期結束後執行上方一鍵補發布指令，並驗收正式站 HTTPS、兩份清單、Sitemap、手機 QR Code 與 GoatCounter。
2. 實機確認 iPhone Safari 主畫面安全區／頂部模糊、Android Chrome 四色花色、跨網路 WebRTC P2P 連線與斷線重連視窗。
3. 未來視玩家回饋評估是否推出 `gin-rummy-master` 特級大師版（強化 L6 與職業級差距）。

## 2026-12-26 七點式穩定性 QA 審查與 1,000 局壓測驗收
- **狀態機與不變量壓測**：新增 [tools/state-test.mjs](../tools/state-test.mjs) 串接 `webapp-kit/tools/shared-invariants.mjs`，涵蓋 4 組規則變體、10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步序列化往返與資訊隔離（含 `lastAction.card` 暗抽牌遮罩與 `seed`/`hands`/`stock`/`initialSnapshot`/`actions`/`processedReqIds` 嚴格移除）、52 張牌守恆、零和整數無 `-0`、終局冪等不拋錯、以及記憶體穩定性檢查 -> `PASS: [gin-rummy] 1000 games, 0 errors`。
- **最小局部 Diff 修復（8 組／13 項缺陷）**：
  1. `gin-core.js`：`normalizeRules` / `computeKnockLimit` / `isOklahomaSpadeDouble` / `parseRecord` 擋除 `null`/`''`/`false`/`NaN` falsy 數值穿透。
  2. `gin-core.js`：`createGame` / `cloneState` / `applyAction` 補齊 `seq`、`controllerEpoch`、`processedReqIds`（上限 200），將冪等／亂序／過期控制權檢查置於 `ended`／`turn` 之前，並補回 `cloneState` 遺失的 `puzzleId` 與深拷貝 `initialSnapshot`。
  3. `gin-core.js`：`take_discard` 驗牌面一致性；`draw_stock` 的 `forcedCard` 若不在牌堆立即拋錯防重複發牌。
  4. `gin-core.js`：`finalizeRound` 將 `wall` 流局分支移至 `knocker`/`defender` 計算前，消除 `1 - null` 隱性依賴與重複求解。
  5. `gin-core.js`：`getVisibleState` 新增 `lastAction.card = -1` 遮罩（阻斷對手與觀戰者窺探 `draw_stock` 暗抽牌），並匯出 `sanitizeStateForPlayer`。
  6. `p2p-net.js`：`broadcast` 內建觀戰機密黑名單 fallback，避免獨立匯入缺少 `MentalPoker` 全域時跳過過濾。
  7. `app.js`：P2P 改為房主權威下發脫敏 `sync_state`／`spectator_sync`，客端嚴禁本地修改佔位牌堆快照；房主校驗 `fromPeer === mpSeatPeers[seat]`、擋第二位玩家覆寫席位 1、並阻擋觀戰者處理 `undo_request`/`undo_response`。
  8. `app.js`：補齊 `stockCount ?? stock.length` 讀取、Undo/Forward 單調遞增 `seq`/`controllerEpoch`、`aiTimer` 綁定 `roundId`/`seq`/`controllerEpoch`、集中式 `cleanup()` + `resetRemoteSeatsToAi()`、`sanitizeScoreBucket` + `roundScoreRecorded` 防重複計分，以及脫敏視角停用 `exportRecord`。
- **驗證全過**：`offline.mjs`、`state-test.mjs`（1000 games, 0 errors）、`verify.mjs`（16/16）、`stability-lint.mjs`（0 error / 0 warn）、`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs` 全數通過。
- `[KNOWN_BUGS_CANDIDATE]` 客端或回放使用 `forcedCard`／指定抽牌覆寫牌堆時若僅寫 `if (idx !== -1) stock.splice(idx, 1)`，會在佔位牌池碰撞時靜默重複發牌破壞守恆 -> 必於 `idx === -1` 直接拋錯，P2P 客端改為唯讀同步房主脫敏快照，並同步遮罩 `lastAction.card` 等最後動作中的暗抽牌欄位。

## 2026-12-26 `docs/REVIEW.md` Top 3 與關鍵 Bug 修繕（`v002`）
- **手機端核心工具列常駐（R100 44px 熱區）**：將 `.side-toolbar`（`↶ 悔棋 │ ↷ 前進`、`◎ 評估`、`↺ 新一局`、`☰ 模式`）抽離 `#paneSide`，桌機透過 CSS Grid 維持右欄頂部配置，手機 `≤ 959px` 在「牌桌」等全部分頁常駐頂部且按鈕高度 ≥ 44px、0px 水平溢出。
- **P2P 觀戰同步與交接修補**：Host 開新局時同步廣播 `spectator_sync`（附 `fresh: true`）給在線觀戰者，觀戰端新增 `awaitingRemoteSync` 避免被本地舊局 `seq` 擋掉；補齊 `#applyModeBtn` 切至 P2P 分頁自動建房／加入與 Guest 端 `#leaveToAiBtn` 交接給 AI 流程；移除死碼（`mpDeck`、`applyHelpSectionsHtml`）並將 P2P 說明與徽章改為誠實白話（「房主協作發牌＋局後 SRA 公開驗牌」）。
- **出牌流暢度與防呆（R099）**：11 張牌可 Knock／Gin 時常駐顯示 `#knockBtn`／`#ginBtn`（未選對牌時首點自動預選最佳牌並 Toast 提示確認）；新增桌機雙擊手牌直接棄牌；修正 `#sortBtn` 支援 `custom` 標籤並保存偏好；為 `#resetScoreBtn` 與局中 `#newRoundBtn` 加上兩段式防誤觸確認。
- **80/20 減法與賣點曝光**：移除 `#modeDialog` 重複的外觀設定（統一收在 `?` `#helpDialog`），將 10 題策略殘局 `#puzzleBtn` 移至牌桌頂部 `.table-meta-bar` 顯眼位置。
- **驗證全過**：`offline.mjs`、`verify.mjs`（16/16）、`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`state-test.mjs`（1000 games, 0 errors）、`stability-lint.mjs`（0 error / 0 warn）、`stability-smoke.mjs`（5/5 gates）、`test-e2e-edge.mjs`（含手機工具列 ≥44px、Knock 自動預選與三視窗 P2P 觀戰同步實測，0 errors）。

## 2026-12-27 `v004` Wave 2 撲克家族對齊
- **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票＋自訂 `<input type="color">`（自動亮度對比 ≥ 7:1），持久化至 `gin-rummy:v1:prefs`、18 語系完整；深色模式全面 token 化（52 張記牌矩陣、`opp-picked`、`layoff-box`、紅心／方塊 `--suit-red` 與黑桃／梅花 `--ink` 皆自動適配，牌桌撲克牌面維持獨立高對比白卡面）。
- **`P2P 連線` 入口收斂至 `☰ 模式`「連線大廳」**：單機首屏維持純淨無連線按鈕，`#p2pLobbyBox` 補上「連線大廳」標題並保留完整 SRA 加密發牌與觀戰同步。
- **桌機可拖拉側欄 ＋ 語言下拉移入「？」（R100）＋ 修復 R151 剪貼簿假成功**：`>= 960px` 新增 `#sideResizer`（`col-resize`、雙擊還原、記憶、夾限 `300px`～`min(50vw, 640px)`）與 `#paneSide` `container-type: inline-size` 縮放；`#language` 移入 `#helpDialog`；`copyText` 改以真實 `execCommand('copy')` 降級與失敗提示；補上 R105 `@media screen { [hidden] }`、R115 `.room-input`、R154 `#appToast` 預設隱藏＋頂部安全區、R161 `t()` 空字串 fallback。
- **驗收全過**：`offline.mjs` 重建、`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`differential` / `properties` / `crypto-p2p` / `state-test`（1000 games）、`test-e2e-edge.mjs`（errors=0）。

## 2026-12-27 `POKER-GAME-SPEC.md` 版面與互動規範對齊
- **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：參照 `tripeaks-solitaire` 以 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方（`side-toolbar`、`pane-side` 依序往下排列），零重複 DOM id，手機 `<= 959px` 維持精簡頂列＋滿版牌桌＋底部 4 分頁；`.table-felt` 改採 `container-type: inline-size` 自適應放大牌面（`1280×800` 實測手牌寬 `71px`、中央牌堆 `101px`、0px 溢出）。
- **多人座位標籤一致化**：2 人 P2P 模式玩家端改標示「座位 1（你）」／「Seat 1 (You)」與對手「座位 2」／「Seat 2」對齊（表頭／計分板／紀錄／結算共用 `seatName()`）。
- **指標事件隔離（Pointer-Events Isolation）**：純裝飾牌面層（`.stock-back`、`.stock-count`、`.pile-card-wrap`、`.discard-empty`、`.pile-label`、`.pile-sub`、`.pcard-svg`、`.seat-backs`）補齊 `pointer-events: none`，並於 E2E 納入 `elementFromPoint` 驗證。
- **消滅偽按鈕與結算 `×` 關閉鍵**：將 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button aria-pressed>`（同步切換評估開關與文字，鎖定時顯示 Toast）；於 `#roundResult .result-card` 右上角新增 `#resultCloseBtn`（`×`，支援 RTL `inset-inline-end` 與多語系 `t('close')`）讓玩家可關閉彈窗檢視殘局。
- **驗證全過**：`offline.mjs`、`verify.mjs`（16/16）、`stability-lint.mjs`（0 error / 0 warn）、`test-e2e-edge.mjs`（`desktop(1280x800)=0px/full-height/cardW=71px/pileW=101px`, `mobile(390x844)=0px`, `eval-pill-toggle=OK`, `result-close-x=OK`, `seat-label-you=OK`, `hit-test=OK`, `errors=0`）。

## 2026-12-29 · wave1 GIN-RUMMY-P1-001

單人前進至歷史末端才交回既有 maybeTriggerAI 判斷下一手。保留中途回看，不改叫牌、出牌、棋力、同機或連線規則。 Chrome 桌機及手機尺寸離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v005 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v005

已處理 moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
