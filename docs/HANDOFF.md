# 專案交接（`gin-rummy`）

## 目標與使用情境
撲克牌類家族第 10 款壓軸作品「金拉米（Gin Rummy Classic）」，提供全球最經典 2 人單挑撲克牌對決（單人對電腦 Lv.1–6 / 2 人同機傳玩防偷窺 / 2 人線上 P2P 加密對戰＋最多 8 人唯讀觀戰）。

## 當前進度與 Git 狀態
- 版本：`v001`（本機獨立 Git 儲存庫，分支 `main`，待冷卻期結束後補建 GitHub 儲存庫並發布）
- 工作區狀態：完成全功能實作、`offline.html` 建置、6 道品質驗收與文件；即將完成本機初始提交。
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
