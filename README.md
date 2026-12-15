# 小型 HR／ERP 專案

## 開發環境與驗證

前後端共用 Node 24.22.3、pnpm 11.25.0。首次安裝請分別執行
`pnpm --dir backend install --frozen-lockfile` 與
`pnpm --dir hr-art-prototype install --frozen-lockfile`，並依下方說明建立前端 `.env`。
在專案根目錄執行 `pnpm verify` 即可跑兩端型別檢查、測試、API 契約測試與建置。GitLab CI 使用相同入口。
前端在乾淨副本應先執行 `pnpm --dir hr-art-prototype build`，由 Vite 產生型別宣告後自動跑 Vue 型別檢查；不必先手動執行 `vite build`。

前端正式建置預設從同一來源的 `/api` 取得資料。若使用獨立 API 主機，請將
`VITE_API_URL` 設為該 HTTPS 服務的基底網址，應用程式會自行附加 `/api/...`。
總後台 v0.3 第一期的本機入口在 `hr-art-prototype` 執行 `pnpm dev:admin`，網址為 `http://127.0.0.1:5189/#/auth/login`。本機後端使用 5187，後台登入使用獨立帳號。正式環境初始管理者的建立流程仍待定案。既有 5186 原型供歷史功能回歸。

執行 `pnpm verify` 後，可用 `node scripts/verify-admin-ui.mjs` 對正式建置啟動 Chrome 驗收。此測試使用記憶體資料庫及隨機密碼，需要可載入的 Playwright 和 Chromium；可用 `CRM_PLAYWRIGHT_MODULE` 與 `CRM_CHROME_PATH` 指定本機安裝位置。

本目錄整合目前可交付的 TypeScript 後端、Art Design Pro HR 原型、共用規格及本機員工前台設計稿。

| 目錄 | 內容 |
|---|---|
| `backend/` | TypeScript API、資料庫 migration、測試資料命令與測試 |
| `hr-art-prototype/` | 後台及員工前台可執行原型；以 Art Design Pro 模板為基礎 |
| `docs/` | 現行與歷史規格、決策、開發追蹤及設計稽核 |
| `outputs/employee-portal-batch-01/` | 員工前台設計核對稿 `review.html`、可編輯 SVG、PNG、畫板與說明 |
| `design-source/` | 設計畫板建置程式及核對頁模板 |

本機設計檔已納入。指定的[雲端 Figma 設計檔](https://www.figma.com/design/MqojcT7acA7jVHmN2BH0Nt/Untitled)原始檔不在此目錄中，需由其檔案擁有者另行匯出；本 Git 專案不宣稱包含 Figma 的雲端版本歷史。

本倉庫不包含本機資料庫、登入權杖、`.env.local`、依賴安裝目錄或編譯產物。設定方式與目前尚未完成的正式驗證／出勤範圍，見 `backend/README.md`、`hr-art-prototype/README-HR.md` 及 `docs/WORK_TRACKER.md`。

前端首次啟動前，請將 `hr-art-prototype/.env.example` 複製為同目錄的 `.env`；正式密鑰或登入憑證不可寫入此檔或提交到 Git。
