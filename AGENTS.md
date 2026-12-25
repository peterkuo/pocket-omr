# pocket-omr 專案規則

此為獨立的 GitHub Pages Web App「口袋閱卷雷達（PocketOMR）」。先讀 `../webapp-kit/AGENTS.md` 及其共用章節，再讀本專案的 `README.md`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`（必先讀完第一層與第二層，絕不擅改真人原話與憲法）、`docs/RIGHTS.md` 與 Git 工作區狀態。使用繁體中文（台灣）溝通。

## 本專案特有規格與例外

- **產品定位**：S 級行政／教學閱卷記錄工具。100% 本機零上傳、免買閱卷機、免付費雲端 AI。
- **Beta 發表**：目前採 `v001 · Beta`（`version.js` 固定維持 `const RELEASE = 'v001';`，畫面 `#version` 顯示 `v001 · Beta`）。核心 UI 完整支援繁中、簡中、英文，其餘 15 語系於外框完整翻譯、領域詞採乾淨英文 fallback（待轉正前視需要補齊）。
- **核心技術不變量**：
  - `qr-code.js`：純 JS QR Code Version 1-M（21×21，GF(256) Reed-Solomon 糾錯 5 位元組），編解碼零外部依賴。
  - `omr-engine.js`：單一座標來源（`196 × 34 mm`、`980 × 170 px`）、積分圖自適應二值化、`1:1:3:1:1` 四角靶心偵測、DLT Homography 透視校正、自動 180° 轉正、同題列相對灰階濃度比較（空心泡泡內無文字）。
  - `sheet-gen.js`：純 JS A4 滿版 8 條書籤 PDF 1.4 產生器（200/178 DPI JPEG 嵌入，支援多頁連續座號與老師 `KEY` 條）、考卷頁首 PNG、合成相機示範影格（真實走過 OMR 管線）。
- **無聲音訊防休眠禁令**：僅在鎖定答題條成功／疑慮／重複時發出短促 Web Audio「叮」聲（預設開、可靜音），絕不播放持續無聲音訊。
- **離線相容限制**：`app.js` / `omr-engine.js` / `sheet-gen.js` / `qr-code.js` 內禁止出現 `href=`、`src=`、`fetch(`、裸 `localStorage`（僅使用 `getItem`/`setItem`/`removeItem`）及 `sessionStorage`/`indexedDB`/`document.cookie`，以確保 `offline.html` 與未來 `history.mjs` 封存通過 `verify.mjs`。
- **更新安全檢查**：`node tools/prepare-preview.mjs` 預先編版與打包 `offline.html`；發布前必跑 `node --test tools/verify.mjs` 與無頭瀏覽器煙霧驗收。
