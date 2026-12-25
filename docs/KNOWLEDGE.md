# 金拉米 (`gin-rummy`) 專案知識庫

> 最後更新日期：2026-12-25（首版 v001 完工）
> 本檔記錄金拉米專屬的規則、技術真相、AI 調校經驗與踩坑；跨撲克家族共通原則見 [KNOWLEDGE-POKER.md](../../webapp-kit/docs/KNOWLEDGE-POKER.md)。

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）
- 撲克牌類家族第 10 款壓軸作品：「金拉米 (`gin-rummy`)」（全球最經典 2 人單挑撲克）。
- 嚴格遵守 `POKER-GAME-SPEC.md` 10 項憲法核對清單：靈活補位、悔棋鐵律（電腦隨時同意／真人請求→同意或拒絕，禁用「重做」）、Mental Poker SRA 加密（Mode A 發 10×2＋Mode B `flipNextPublicCard`）、人類天花板 AI＋`calibrate-levels.mjs`、「◎ 評估」（禁用「讓子」）、變體規則選項化全鏈路同步、完整牌譜＋10 題題庫、桌機雙欄＋手機 4 輕分頁＋同機防偷窺、純 SVG＋四色＋桌布＋計分板、純休閒零賭博。
- GitHub 建倉冷卻策略：「暫勿執行 `gh repo create`（冷卻期避免延長限流），在 `docs/HANDOFF.md` 留下一鍵補發布指令，總控窗口將於全部 10 款完成後統一補建倉推送並同步 webApps。」

## 💡 第二層：給人看的技術真相與決策依據
1. **交叉連鎖貼牌（Cross-meld Chained Layoffs）不能靠貪心演算法**：若 Knocker 有 `6♣-6♦-6♥` Set 和 `3♠-4♠-5♠` Run，Defender 死木有 `6♠` 與 `7♠`，貪心把 `6♠` 貼到 Set 會卡死 `7♠`（殘留 7 點）；本專案採用精確狀態簽章記憶化 DFS（`computeOptimalLayoffs`），保證找出全域最小死木貼法（把 `6♠` 貼到 Run 解鎖 `7♠` 降到 0 點）。
2. **「記牌矩陣」對金拉米尤其致命關鍵**：金拉米每回合只有一張棄牌頂牌暴露公開資訊，對手撿走的每張明牌（琥珀色高亮）直接暴露其正在湊的順子或三條；對手跳過或丟棄的牌則是安全棄牌線索。
3. **進度感知對手模擬 vs 均勻隨機抽樣**：金拉米玩家每回合都在汰換高死木牌；AI 模擬 Knock 反殺風險時，若直接隨機抽 10 張牌會嚴重高估對手死木（導致亂敲高分被反殺）。改用「依牌局進度多抽 0～4 張並淘汰最高死木保留 10 張」的進度校準抽樣，大幅貼近真實對局分布。
4. **L6 1-ply 符號陷阱與尺度對齊**：曾誤寫 `(dw - ply.avgNextDW)` 導致符號等效於偏好高 deadwood（`L6 vs L5` `-5.50`），且在 `scoreTakeDiscard` 混用不同尺度分數；修復為直接最小化 `-ply.avgNextDW` 並統一兩邊基準尺後，1,500 場 Duplicate 全線單調正 EV 且 L6 P95 僅 `17.9ms`。
5. **P2P 抽牌庫的密碼學邊界**：Mode A 發 10×2 私人手牌＋Mode B 逐張翻開牌庫（含 Guest 發 `request_stock_draw` 由 Host 協作翻牌）。純靜態無後端環境下，AI 座位由房主端代跑並在介面透明標示；若對手無預警失聯逾 90s，系統安全結算本局防止卡死。

## ⭐ 第三層：核心決策與踩坑解法
- **AI 嚴禁讀取 `state.hands` / `state.stock`**：`gin-ai.js` 自備 `getVisibleLegalActions(vis)` 只看 `vis.myHand` / `vis.stockCount` / `vis.topDiscard` 等公開欄位，從 API 介面層杜絕作弊。
- **Wall Game 簡明規則**：牌庫剩最後 2 張且剛抽牌者選擇一般棄牌（未 Knock/Gin/Big Gin）立即流局 0 分，避免殘牌無限循環或曖昧規則。
- **A 高低雙用邊界**：預設關閉（A=1）；開啟時支援 `Q-K-A`（死木 A 仍計 1 點），但 `K-A-2`／`Q-K-A-2` 環繞順子在兩種模式下皆嚴格禁止。
- **Mutation Testing 有效錨點心得**：測 `checkRun` 環繞突變、測 `set` 貼牌 4 張上限與偽造牌譜標頭時，測試資料必須精準隔離到「只剩該項守護在擋錯」（例如測標頭必用滿 52 張合法匯出紀錄、測 Undercut 必用等點 `DW === kDW`）。
- **前 9 款靜態檢查避坑全部固化進 `tools/verify.mjs`**：禁用 `location.reload`、`WebSocket`、`data-text="browserUpdates"`、`重做`、`讓子`；`directory-names.json` 避開專案代號；`locales.js` 先判 `hant`/`hans` 再判地區；`test-e2e-edge.mjs` `finally` 前必配 `catch` 設 `process.exitCode = 1`。

## 📥 第四層：近期收件區
- **2026-12-25**：完成 `gin-rummy` v001 完整實作、6 道品質驗收與本機 Git 初始提交；待冷卻期結束後統一建倉推送與同步 `webApps`。
