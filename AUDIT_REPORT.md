# 金拉米 (`gin-rummy`) 6 道品質驗收報告（v001）

驗收日期：2026-12-25
專案版本：`v001`（預定公開網址：`https://peterkuo.github.io/gin-rummy/`，目前處於 GitHub 建倉冷卻期，已完成本機提交）
執行環境：Windows / Node.js `v24.20.0` / Microsoft Edge Headless CDP

## 一、撲克家族憲法 10 項核對清單

| # | 憲法項目 | 狀態 | 證據與說明 |
| --- | --- | --- | --- |
| 1 | 2 人單挑牌桌（1 真人+1 AI / 2 真人同機 / 2 真人 P2P，Lv.1–6） | PASS | `solo` / `local` / `p2p` 全支援逐座切換真人或 AI 與 Lv.1–6 難度。 |
| 2 | 悔棋鐵律＋統一用語（禁用「重做」） | PASS | 單人打電腦隨時無條件悔棋退回玩家決策點；真人之間（同機／P2P）採 `#undoReqDialog` 請求→接受／拒絕；按鈕統一「↶ 悔棋 │ ↷ 前進」，`verify.mjs` 靜態禁用「重做」。 |
| 3 | Mental Poker 可交換加密（SRA Mode A+B）＋斷線處理 | PASS | 純 JS 257-bit 安全質數 $p=2q+1$、$Q_p$ 二次剩餘編碼；Mode A 發 10×2 手牌 ＋ Mode B `flipNextPublicCard` 逐張翻開初始明牌與每次抽牌庫（含 Guest `request_stock_draw` 協作）；局後公開金鑰驗牌；90s 重連視窗、主動離開交金鑰由 AI 接手、徹底失聯安全結算、房主代跑 AI 徽章透明標示；獨立前綴 `taione-gin-`。 |
| 4 | 人類天花板 AI＋嚴禁偷窺暗牌＋`calibrate-levels.mjs` | PASS | AI 只接收 `visibleState`（不含 `hands`/`stock`），交換對手暗牌與牌庫 L3–L6 輸出 100% 不變；含對手撿牌避餵模型、outs 計算、進度校準 CRN 模擬 Knock/Hold＋精確 1-ply 前瞻；通過 150-deal Duplicate 單調校準。 |
| 5 | 即時輔助評估（「◎ 評估」，禁用「讓子」） | PASS | 顯示最優 Meld 與死木、抽牌庫 vs 撿明牌建議、棄牌安全度與餵牌風險、Knock EV vs Hold EV、依 `opponentLevel` 換算勝率；多人支援關閉／全員／僅座位 1，靜態禁用「讓子」。 |
| 6 | 變體規則選項化＋全鏈路同步 | PASS | 標準金拉米（Knock ≤10，100 分，預設）／奧克拉荷馬（首牌定上限、黑桃 ×2）／直拉米（僅限 Gin）、Big Gin 開關、Undercut（25/10）、A 高低雙用（禁環繞 `K-A-2`）、目標分數（單手/50/100），編入 `encodeRules` 同步至牌譜、分享連結、題目連結、P2P 與 AI。 |
| 7 | 完整牌譜、局後攤牌復盤與 10 題經典題庫 | PASS | 可捲動紀錄、局後攤牌含連鎖貼牌明細、`#ioDialog` 匯出／下載 `.txt`／手動貼上還原 `GIN-RUMMY-RECORD v1`、10 題策略／殘局題庫（直達連結 `#puzzle=...` 與 QR）。 |
| 8 | 桌機單頁雙欄＋手機 4 輕分頁＋同機防偷窺 | PASS | 桌機 `1280×800` 單頁雙欄（0px 溢出）；手機 `390×844` 滿版搭 `牌桌 / 記牌 / 紀錄 / 評估`（切頁保留選牌、0px 溢出）；手牌自動 Meld/Deadwood 分組高亮＋拖放手動理牌；同機換手全螢幕 `#passCurtain` 遮罩。 |
| 9 | 純 SVG 牌面＋四色花色＋護眼桌布＋多局計分板 | PASS | 零外部圖片/CDN、大角標＋幾何 J/Q/K、經典紅黑／四色切換、四款護眼桌布、`localStorage` 單多人分離累計戰績與目標分數進度條、隨時歸零。 |
| 10 | 純休閒虛擬計分（零賭博）＋ R042 / R053 / 18 語系 / `offline.html` | PASS | 零真錢／儲值；右上角獨立分享鍵＋QR `<svg>`；18 語系完整檢測通過；`v001 by TaiOne` 純文字；說明底部連公開清單；`offline.html` 排除 `p2p-net.js` 並支援 `Ctrl+S`/`⌘S`。 |

## 二、6 道品質驗收實測結果

### 第 1 道：獨立 Reference Model 差分測試（`tools/test-differential.mjs`）
- 結果：**PASS**
- `hands=1200, layoffs=176, wraps=OK, crossTraps=3, variants=OK`
- 獨立暴力枚舉器比對 1,200 手（含 `aceHighLow=false/true`）最小 Deadwood 100% 一致；176 組隨機＋3 組交叉連鎖貼牌陷阱 100% 一致；`K-A-2`/`Q-K-A-2` 環繞於兩種模式皆攔截。

### 第 2 道：Property-Based 不變量與視野隔離測試（`tools/test-properties.mjs`）
- 結果：**PASS**
- `games=150, moves=5965, puzzles=10, zero-sum=OK, sight-isolation=OK, record-roundtrip=OK`
- 5 種終局全覆蓋：`{"knock":91,"gin":43,"wall":3,"big_gin":4,"undercut":9}`。
- 驗證 52 張守恆、禁丟剛撿明牌、零和總分 = 0（無 `-0`）、終局鎖定、交換對手暗牌與牌庫 L3–L6 輸出 100% 不變、牌譜 roundtrip 與壞標頭拒絕。

### 第 3 道：AI 強度與 Duplicate 分級校準（`tools/calibrate-levels.mjs --deals 150`）
- 結果：**PASS**（每對 300 場 Duplicate 複式交換座位消除運氣雜訊，共 1,500 場）
  - `L2 vs L1`: win=`81.7%`, avgEV=`+15.25`
  - `L3 vs L2`: win=`66.7%`, avgEV=`+10.82`
  - `L4 vs L3`: win=`50.3%`, avgEV=`+0.05`
  - `L5 vs L4`: win=`58.0%`, avgEV=`+0.70`
  - `L6 vs L5`: win=`50.0%`, avgEV=`+0.85`
- 延遲 P95：L1=`0.1ms`, L2=`0.1ms`, L3=`0.2ms`, L4=`0.9ms`, L5=`3.1ms`（上限 400ms）, L6=`17.9ms`（上限 1000ms）
- `illegal=0, missedGin=0`
- **校準過程抓出並修復的真實數學 Bug**：初版 L6 的 1-ply 誤用 `(dw - ply.avgNextDW)` 導致等價加上 `+0.50*dw` 而偏好高死木（曾 `-5.50` 輸給 L5），且 `scoreTakeDiscard` 混用不同尺度評估分數；統一改為直接最小化 `-ply.avgNextDW` 並對齊同尺度比較基準後，L1–L6 全線單調正值通過。
- *誠實備註*：`L4 vs L3`（`+0.05`）與 `L6 vs L5`（`+0.85`）均為正 EV 且勝率 ≥50%，但高階差距相對保守；未來若需鎮壓職業級金拉米玩家，可獨立推出 `gin-rummy-master` 版導入 CFR 對手範圍藍圖與 2-ply 搜尋。

### 第 4 道：隔離環境定向 Mutation Testing（`tools/test-mutation.mjs`）
- 結果：**PASS — 12/12 KILLED (100%)**（`PASS mutation: 12/12 KILLED (100%)`）
- 涵蓋：M01 環繞順子、M02 立即丟回剛撿牌、M03 Big Gin 獎勵、M04 Undercut 等點判定、M05 Oklahoma 黑桃加倍、M06 Wall Game 觸發、M07 最小死木誤差、M08 貼牌四條上限、M09 視野洩漏牌庫、M10 偽造牌譜標頭、M11 SRA 二次剩餘編碼洩漏、M12 觀戰金鑰洩漏。

### 第 5 道：Mental Poker 加密與 P2P 對抗測試（`tools/test-crypto-p2p.mjs`）
- 結果：**PASS**
- `safe-prime-257=OK, Qp-privacy=OK, modeA+B(10x2+32)=88ms, handover=OK, tamper-reject=5/5, prefix=taione-gin-, spectator-filter=OK`

### 第 6 道：`webapp-kit` 驗證 ＋ Edge 無頭雙視窗 E2E（`tools/verify.mjs` & `tools/test-e2e-edge.mjs`）
- `tools/verify.mjs`：**PASS（16/16，0 fail）**
- `tools/test-e2e-edge.mjs`：**PASS**
  - `desktop(1280x800)=0px` 溢出、雙欄顯示、手機分頁隱藏、初始 10 張純 SVG 牌面、`記牌` 4×13 矩陣 52 格＋對手撿走 `♥7` 醒目標記
  - `mobile(390x844)=0px` 溢出、底部 4 分頁（`牌桌 → 記牌 → 紀錄 → 評估 → 牌桌`）切換保留選牌
  - `qr-svg=184x184`（實際渲染可見含 `<path>`）
  - `big-gin/undo/fwd/io=OK`、`p2p-dual-tab=OK`（Guest 收到 10 張手牌、剩餘牌庫 31 張）、`offline-file=OK`、`errors=0`

## 三、待實機人工驗證項目（Simulator 不可代替）
- GitHub 建倉與 GitHub Pages 部署（待冷卻期結束後執行一鍵補發布，並驗收正式 HTTPS 入口與 GoatCounter）。
- iPhone Safari / 主畫面安裝實機頂部安全區與模糊區域確認。
- 跨裝置公網 WebRTC（PeerJS Cloud）實機 NAT 穿透連線與斷線重連測試。
- Android Chrome 安裝與四色花色實機色覺檢視。
