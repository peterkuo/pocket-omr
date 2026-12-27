# 專案交接（pocket-omr）

## 目標與使用情境
- **口袋閱卷雷達（PocketOMR）**：S 級行政／教學閱卷記錄工具。免買萬元閱卷機、免付費雲端 AI，老師印出「A4 一張 8 條」自帶四角定位靶心與微型座號 QR 的迷你答題條，考後手機鏡頭掃過即時 AR 紅綠批改出總分、統計全班錯題熱區，匯出 UTF-8 BOM CSV 或分享去個資單生批改圖卡給家長。
- **目標裝置**：偏行動裝置（手機單手掃描批改優先），同時完整支援平板與桌機滑鼠／鍵盤操作、無鏡頭 Demo 示範與靜態照片匯入備援。
- **授權與來源**：依據使用者於相機類 Web App 30 人腦暴定案後之批次啟動指令一次授權建立、`v001 · Beta` 發布與登記。

## 使用者已確認的偏好、專案例外及原因
- **R053 分享動機歸類**：本專案屬「成果／生成器／互動型 App」，於頂列提供分享工具按鈕，並於單生批改明細提供原生圖卡分享與 PNG 下載。
- **Beta 階段多語策略**：18 語系外框／說明／安裝／更新／歷史版本完整翻譯；領域文案完整支援英文、繁中、簡中，其餘 15 語系乾淨 fallback 英文（待轉正前視需求擴充）。
- **微型座號 QR 設計**：採純 JS 自研標準 QR Code Version 1-M（21×21，GF(256) RS 容錯 5 bytes），座號格式 `S01`–`S99`（空白 `S00`、解答卷 `KEY`），兼顧一般手機相機可讀性與零依賴極速解碼。
- **A4 PDF 生成策略**：採離線 Canvas 光柵化（`1470 × 2079 px`）嵌入純 JS PDF 1.4（`/Filter /DCTDecode`），免嵌數 MB 中文字型即完美渲染繁中／日／韓／阿文抬頭。

## 檔案分工、資料保存、版本與快取機制
- `index.html` / `style.css` / `app.js`：無印紙感 UI、4 分頁（掃描／解答／成績／印製）、即時相機＋2 幀共識、Demo 模式、Quick Review 單點複核列、明細圖卡視窗、UTF-8 BOM CSV 與 JSON 備份。
- `qr-code.js`：純 JS QR v1-M 編解碼（含 BCH 格式糾錯與 Berlekamp-Massey / Chien / Forney RS 解碼）。
- `omr-engine.js`：單一座標來源（`196×34mm` / `980×170px`）、積分圖自適應二值化、四角靶心偵測、DLT Homography 透視校正、180° 自動轉正、相對灰階濃度判定、AR 疊圖繪製。
- `sheet-gen.js`：答題條繪製、頁首 PNG、A4 8 條多頁 PDF 1.4 生成器、合成相機示範影像生成器、家長批改圖卡 PNG 生成器。
- `locales.js`：18 語系外框＋完整英／繁中／簡中領域字串。
- `version.js`：`const RELEASE = 'v002';`（頁首顯示 `v002 · Beta`）。
- 資料保存：`localStorage`（`pocket-omr.data.v1`、`pocket-omr.language`），`schemaVersion: 1`，含 `try/catch` 與縮圖上限保護，零雲端上傳。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生完全離線單檔 `offline.html`（無外鏈、無統計、含完整 MIT LICENSE）。
- 所有程式碼、圖示（`tools/icons.mjs`）與演算法皆為原創零第三方套件，採 MIT License（TaiOne）。詳見 `docs/RIGHTS.md`。

## 本次更新的通用偏好與範本同步狀態
- 已完整讀取 `webapp-kit` 的 `AGENTS.md`、`START.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md` 與 `template/`（2026-12-25）。
- **已遵循**：`--top-gap` 安全區、R042 頂列純文字 `v001 · Beta by TaiOne` 與問號底部公開清單連結、R034 分段加粗說明、R053 分享歸類、GoatCounter 固定路徑 `/pocket-omr/`、歷史版本按需讀取、離線單檔隔離、零死按鈕、零 CDN。

## 本機預覽、測試、建置及發布指令
```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 擁有者：`peterkuo`（公開儲存庫 `peterkuo/pocket-omr`，分支 `main`，Pages 來源 `main /`）
- 正式網址：`https://peterkuo.github.io/pocket-omr/`
- **目前狀態（2026-12-25 15:12 +08:00）**：
  - 本機 Git 已提交於乾淨 `main`（初版 commit `26b5522`，含 `offline.html`）。
  - Local 測試清單已執行 `catalog.mjs --add pocket-omr PocketOMR` 登記（`4417` 服務目前未啟動，啟動後執行 `catalog.mjs --refresh` 即可看到）。
  - **外部暫時阻礙**：執行 `gh repo create peterkuo/pocket-omr` 遭 GitHub 次級頻率限制（`You have created too many repositories, too quickly. Please try again later.`），原因為同波兄弟專案於 `07:00:49Z`–`07:03:47Z` 連續建立 10 個新 repo（第 1 個為 `booth-caliper`）。
  - **待解除後一鍵續完步驟**：
    1. 取得 `pocket-omr` 鎖：`node C:\projects\webApp\webapp-kit\tools\lock.mjs acquire pocket-omr <id> "Publish pocket-omr" 30`
    2. 建庫推送並啟用 Pages：`gh repo create peterkuo/pocket-omr --public --source=. --remote=origin --description "100% local offline AR answer-strip grader for teachers (8-up A4 PDF, QR seat tags, error heatmap, CSV & grading cards)." --homepage "https://peterkuo.github.io/pocket-omr/" --push` 及 `gh api -X POST repos/peterkuo/pocket-omr/pages -f "source[branch]=main" -f "source[path]=/"`
    3. 等 Pages 上線核對 `https://peterkuo.github.io/pocket-omr/`、`version.js`、`offline.html`，釋放 `pocket-omr` 鎖。
    4. 取得 `webApps` 鎖（`lock.mjs acquire webApps <id> "Register pocket-omr v001 Beta" 120`），`git pull --rebase`，依 `data-version-file data-beta` 格式新增 `pocket-omr` 一筆（18 語系 `appN` / `summaryN`、README、verify.mjs），驗證並發布，完成後立即釋放鎖。

## 已測項目與結果、實機待測項目
- **已完成自動化驗收（2026-12-25）**：
  - `node --check` 全數 JS 檔案語法通過（0 錯）。
  - `node --test tools/verify.mjs`：**18/18 PASS**（18 語系外框完整、單檔 `offline.html` 同步與 MIT 授權、`sw.js` 快取隔離、GoatCounter 路徑隔離、無孤兒互動控件、R042 底部連結、`history.mjs` 封存隔離檢查）。
  - `qr-code.js` + `omr-engine.js` Node 單元測試：**PASS**（`S00`–`S99`＋`KEY` 共 101 組 QR 編解碼＋4 模組損毀 RS 糾錯＋BCH 格式糾錯＋5/10/15/20 題版面邊界＋Homography 往返＋批改分數）。
  - Edge 無頭 Playwright E2E（桌面 `1280×800`＋手機 `390×844`＋`offline.html` `file://`）：**30/30 PASS**（0 `console.error`、0 `pageerror`、0 HTTP≥400、全分頁 0 水平溢位、`zh-TW`→`ar` RTL→`zh-TW`、Demo 1 張疑慮單點複核 90→100、Demo 連掃 5 張含 180° 倒放自動轉正與錯題熱區置頂、5/10/15/20 題全數實跑 CV 精準還原、家長圖卡 `1080×640`、A4 8 條多頁 PDF 1.4 與頁首 PNG、`localStorage` 重整保留、清空與 Undo 復原、KEY 解答條自動套用與重複座號覆蓋）。
- **實機待測項目（請留意）**：iOS Safari 與 Android Chrome HTTPS 真實鏡頭對焦與反光表現、實際噴墨／雷射印表機 100% 比例 A4 裁切後之 2B 鉛筆／原子筆掃描穩定度、主畫面安裝與螢幕鍵盤遮擋實機確認。

## 已知限制與下一步
- 區網 HTTP 預覽無法開啟即時鏡頭（瀏覽器安全限制），手機實機掃描請直接開正式 HTTPS Pages 網址或改用「匯入照片」。
- 若未來轉正（移除 Beta）：視回饋補齊其餘 15 語系專業文案、增加自訂題組保存與班級座號姓名本地對照（去識別化匯出選擇）、強化低光源/極端斜角偵測。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/pocket-omr](https://github.com/peterkuo/pocket-omr)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/pocket-omr/](https://peterkuo.github.io/pocket-omr/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `9a963913a181a20fcc40a73203f06e39989ac3f2`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## v002 修繕紀錄（2026-12-26，依 `docs/REVIEW.md` Top 3 與關鍵 Bug）
- **版本**：`v001` → `v002`（已執行 `node tools/offline.mjs` 重建離線單檔 `offline.html`）。
- **Bug 修復與狀態同步**：
  1. 抽出純 AR 視口渲染函式 `renderScanViewport`，修正 `#btnDemoBatch` 迴圈尾端重呼 `processCanvasFrame` 導致必跳座號 `#05` 假重複警告之 Bug。
  2. 強化示範資料保護：每筆紀錄標註 `isDemo`，若偵測到已有真實學生紀錄，點擊示範改用虛擬高座號 `#91–#95`（並 Toast 提示），絕不覆蓋真實 `01–05` 號成績。
  3. `currentWarpCache` 改保存乾淨底片 `warpedRGBA` 與 `layout`，並於 Quick Review、明細調整與解答 Key 變更／掃描後即時重繪批改圖卡與縮圖（`rebuildGradedAssets`），同步刷新 `#lastScanCard`。
  4. 明細彈窗 `#detailGrid` 每題補上「留白 (`—`)」按鈕；`#lastSeatInput` 改為純數字格式化並檢查防撞號；`sheet-gen.js` 家長圖卡右下角改動態讀取 `RELEASE`。
- **首屏 80/20 重整與體驗**：
  1. 將 `#btnSound` 移出 `.primary-row`，與新增的單行可點擊考卷規格膠囊 `#examSpecBar`（點擊直達解答頁）並置於掃描區頂列；主列對齊「開啟鏡頭＋匯入照片」，次列收斂為 2 顆示範鈕。
  2. 顯示 Demo 或靜態照片批改結果時自動隱藏 `#guideOverlay` 暗角虛線框。
- **備份閉環、防誤觸與基準合規**：
  1. `#panelClass` 補上「還原 JSON (`#restoreJsonInput`)」，含 `schemaVersion` 與欄位驗證且支援 1 鍵 Undo。
  2. 將 `#btnClearAll` 隔離移至頁面最底部的 `.danger-zone`；單筆刪除 `#btnDeleteRecord` 補齊 Undo 復原（R099）。
  3. `#toast` 補齊 `popover="manual"` Top Layer 支援（R098）；`locales.js` 同步補齊 18 語系（英／繁中／簡中完整翻譯＋其餘語系乾淨 fallback）。
- **自動化驗收結果**：
  - `node --check`（`app.js`、`sheet-gen.js`、`locales.js`）：PASS
  - `node --test tools/verify.mjs`：**18/18 PASS**
  - `stability-lint pocket-omr`：**PASS（0 error, 0 warn）**
  - `stability-smoke pocket-omr`：**PASS（5/5 gates）**

## Wave 3 回補（v003）
- 2026-12-27：補齊全域 `[hidden] { display: none !important; }`（R105/R143）；移除 `#btnUpdateDup` 之靜態 `data-text="updateExisting"` 並於 `applyLanguage()` 動態帶入座號或去除 `{seat}`，消除 `unreplaced-placeholders`；同步 `index.html` 頁首版號至 `v003 · Beta`、重建 `offline.html` 並封存 `history/v002.html`。
- 驗收：`tools/verify.mjs` 18/18 PASS、`stability-lint` 0 error、`stability-smoke` 8/8 PASS。
