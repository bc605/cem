# 小型 HR TypeScript 後端（第一段）

後端以 Node.js、TypeScript、Fastify 與 Zod 提供組織、人員、出勤和薪資 API。開發與測試可使用 PGlite，部署使用 PostgreSQL，兩者共用 migration。

詳細邊界見 [後端架構](../docs/backend/BACKEND_ARCHITECTURE_v0.1.md)，業務基線見 [共用規格](../docs/spec/PROJECT_SPEC_v0.4.md)。

## 總後台 v0.3

第一期規格見[總後台規格書](../docs/spec/INTERNAL_CRM_ADMIN_SPEC_v0.3.md)。本機驗證獨立後台時設定 `APP_ENV=development`、`AUTH_MODE=admin`，執行 `pnpm dev`。後台 API 使用專屬 cookie，`GET /api/v1/admin/session` 查會話，`POST /api/v1/admin/session/login` 與 `logout` 負責登入登出。`/api/v1/admin/users` 提供公司範圍內的帳號清單、明細及建立。帳號明細可使用 `PATCH /api/v1/admin/users/:id/access` 停用、重新啟用或重設密碼，操作須提供版本與原因。停用與密碼變更會撤銷既有會話。初始管理者由具資料庫權限的維運者建立，操作方式見下方「v0.3 後台帳號與指派」。

## 本機執行

在本目錄安裝依賴：`pnpm install`。以 PowerShell 設定 `APP_ENV=development`、長度至少 24 字元的 `DEV_API_TOKEN`；可設定 `PGLITE_DIR=.data/hr`，然後執行 `pnpm dev`。預設只監聽 `127.0.0.1:5187`，`GET /health` 可檢查存活。本機管理路由使用 `Authorization: Bearer <DEV_API_TOKEN>`。權杖只用於本機開發，不得當作正式登入或對外服務。

要讓 5186 原型讀取 API：在後端使用被忽略版控的 `.env.local` 設定 `DEV_API_TOKEN`，執行 `pnpm dev:local`；在 `hr-art-prototype/.env.prototype.local` 設同一值的 `HR_DEV_API_TOKEN`，再執行原型的 `pnpm dev:prototype`。Vite 僅在 `prototype` mode 代理 `/hr-backend` 至本機 5187，於伺服器端附加權杖；權杖不使用 `VITE_` 前綴，不能打包到瀏覽器。這是本機開發接線，不是正式登入機制。後端資料庫起初為空，原型 localStorage 演示資料不會自動匯入或覆寫。

需要測試畫面時，先啟動後端，再在本目錄執行 `pnpm seed:core:local`。此命令只連到 `127.0.0.1` 且僅接受 `APP_ENV=development`；建立 1 間標示為測試的公司、2 部門、2 組別與 4 位測試員工。重複執行只補缺少的項目，不覆寫已編輯資料、不清除正式資料；測試員工編號與匯入識別值採 `DEMO_` 前綴，新增組織的顯示代碼由系統產生。若既有同編號員工被移至別的組織，命令會停止，避免誤認為可安全重用。測試資料也會記入稽核事件。這批資料與舊 localStorage 演示資料不同，不包含出勤、帳號或薪資。

品質檢查：`pnpm typecheck`、`pnpm test`、`pnpm build`。已編譯版本執行 `pnpm start`。每次啟動自動套用未執行的 migration，已套用 migration 若內容被改動會拒絕啟動；新增 schema 應另建 migration。

## 已提供 API

| 路由 | 用途 |
|---|---|
| `GET /health` | 存活檢查 |
| `GET/POST /api/v1/companies`、`PATCH /api/v1/companies/:id` | 公司查詢、建立、修改／停用 |
| `GET/POST /api/v1/departments`、`PATCH /api/v1/departments/:id` | 部門查詢、建立、修改／停用 |
| `GET/POST /api/v1/teams`、`PATCH /api/v1/teams/:id` | 組別查詢、建立、修改／停用 |
| `GET/POST /api/v1/positions`、`PATCH /api/v1/positions/:id` | 查詢、新增、編輯與停用獨立職務。回應含狀態 `status` 與人數 `employeeCount`；PATCH 傳入名稱或狀態及必填 `reason`。 |
| `GET /api/v1/organization/tree` | 公司→部門→組別樹 |
| `GET/POST /api/v1/employees`、`GET/PATCH /api/v1/employees/:id` | 人員查詢、建立、修改 |
| `GET /api/v1/audit-events` | 最近 100 筆稽核事件（僅開發權杖） |

員工必填公司與部門、組別可空；主管不能形成循環。停用仍有啟用子單位或在職人員的組織會被阻擋。試用轉正日到期後，服務啟動時及每小時檢查，符合條件者轉正式並留下唯一稽核紀錄；這是本機第一段實作，正式排程／監控仍待整合。

### 管理表單的新增請求

成功時回傳 HTTP 201，包含 `id`、`code` 與 `name`。呼叫端省略 `code`，由後端依[主規格第 3.1 節](../docs/spec/PROJECT_SPEC_v0.4.md)配發。

| POST 路徑 | JSON 請求範例 |
|---|---|
| `/api/v1/companies` | `{"name":"和光數位"}` |
| `/api/v1/departments` | `{"name":"營運部","companyId":1}` |
| `/api/v1/teams` | `{"name":"客服組","departmentId":2}` |
| `/api/v1/positions` | `{"name":"客服專員"}` |

## 員工登入與第一階段授權

登入帳號取自員工主檔的公司信箱。已到職且在職的員工開通帳號後，可使用公司信箱與系統密碼登入。伺服器保存密碼雜湊，以有效期限八小時的 Cookie 維持登入。員工離職、信箱變更、重設密碼或停用帳號會使既有登入失效。

正式模式請設定 `APP_ENV=production` 與 `DATABASE_URL`，在後端執行 `pnpm build`、`pnpm start`。前端與 API 須以同一 HTTPS 網站提供服務，依預設的 `VITE_API_URL=/`，將同站的 `/api/v1/…` 轉送到後端。如需在本機試用相同登入流程，後端設定 `AUTH_MODE=employee`，原型前端設定 `VITE_HR_AUTH_MODE=employee` 後重新啟動。

在已編譯的 backend 目錄，以具有該資料庫管理權的作業系統帳號執行以下操作。請在同一終端設定目標資料庫。以下以 PowerShell 及範例工號 E001 示意。

```powershell
$secret = Read-Host '輸入員工密碼（12 至 128 字元）' -AsSecureString
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[System.Net.NetworkCredential]::new('', $secret).Password | pnpm account password E001
pnpm account grants E001 grants.json
pnpm account disable E001
```

三個命令分別用於開通或重設密碼、更新授權、停用帳號。一般員工查閱自己的薪資單及辦理個人出勤時，只需要開通帳號。組長的組員查閱範圍取自主檔組別與組長身分。授權檔採完整替換，空陣列即撤回所有額外授權。以下範例授予公司 1、部門 2 的排休審核權。

```json
[{"companyId":1,"departmentId":2,"permissions":["attendance.view","attendance.review"]}]
```

`departmentId` 設為 `null` 表示全公司。薪資查閱、試算、確認、匯出、回執與公開日設定分別授權，操作與查閱必須涵蓋同一範圍。員工附件另檢查讀取權限。完整權限名稱見 [授權定義](src/access-policy.ts)。

本階段正式入口涵蓋個人出勤與薪資單、組員出勤查閱、假勤與排休審核、班表發布及薪資作業。其他原型管理功能仍使用本機開發入口。部署前應在目標 PostgreSQL 與 HTTPS 站台驗證反向代理、組織範圍及帳號開通流程。

## 第二階段的主檔與內部請款

本機 5186 是和光工作台總權限後台。從「財務管理 → 內部請款」審核報銷，由「基礎資料 → 專案建檔／客戶建檔」維護主檔。此本機開發入口沿用既有後台驗證，員工從獨立前台以公司信箱登入申請或補件。正式環境仍按帳號與公司、部門授權。

員工使用公司信箱登入後，從「我的報銷」建立草稿、上傳憑證與送審。財務從「內部請款」按費用日期、歸屬部門及狀態篩選。退回必填原因，員工補件後仍使用原單號。核准單可從「已核准待付」查詢，實際付款及會計過帳屬下一批次。

| 權限 | 可操作範圍 |
|---|---|
| `master.view`、`master.manage` | 客戶與專案按公司授權，兩者同時授予才可維護。 |
| `expense.allocate` | 員工可分攤到本人單據歸屬部門，另授此權限才可選同公司的其他指定部門。 |
| `expense.view` | 列表依單據歸屬部門，完整明細另檢查所有分攤部門。 |
| `expense.return`、`expense.approve` | 退回與核准分開授予。操作者須有涵蓋相關部門的查閱及操作權。目前由其他財務人員審核。 |
| `attachments.read` | 財務下載憑證需同時具備單據查閱與附件權限。每次下載重新檢查。 |

正式環境上傳憑證前，需要安裝並啟動 ClamAV daemon，使後端服務帳號可執行 `clamdscan`。若執行檔不在 PATH，設定 `CRM_SCAN_COMMAND` 為其絕對路徑。掃描失敗會拒絕儲存。開發環境設此變數亦會執行掃描。附件接受 PDF、PNG、JPEG，每份上限 5 MB。反向代理必須容許至少 7,100,000 bytes 的上傳請求。

## v0.3 HR 組織與人員

正式後台從「HR 人事」進入組織管理及人員列表。新增公司時，具建立公司與指派權的管理者須選擇來源公司，以及本人在該公司持有、含組織查看與維護權的全公司群組。新公司及這一筆初始指派共同儲存。職務為共用主檔，維護者需要所有公司的職務維護與組織查看權。

新增員工同時建立員工主檔及登入憑證。既有人員可從主檔補開通或重設員工密碼。測試以獨立資料庫驗證信箱衝突、跨部門範圍及員工端登入。

## v0.3 後台帳號與指派

從「系統管理 → 使用者帳號 → 帳號明細」新增、修改或撤銷群組指派。每筆選公司與群組，可指定全公司或個別部門。「包含下層」逐部門勾選，畫面預覽目前涵蓋的部門。帳號管理動作使用公司層級授權，修改者須在帳號歸屬公司與指派公司持有查看帳號及指派權。指派者還須涵蓋該群組各項動作的範圍。

下列維運指令在 `backend` 目錄使用已建置的程式，資料庫需先套用至 `0032_verified_legacy_grants.sql`。指定實際部署的資料庫連線。本機若使用 PGlite，先正常停止使用同一資料目錄的服務，操作完成再啟動。

- **首個後台帳號**僅能在後台帳號表為空時建立。PowerShell 7.1 以上可執行 `Read-Host -MaskInput '初始密碼' | node --env-file=.env.local dist/bootstrap-admin.js <公司ID> <後台帳號>`。以實際值替換角括號。預設授予該公司系統帳號及群組管理動作，如需一併委派本版已列入矩陣的人事動作，明確加上 `--with-hr`。密碼至少 12 字元。
- **既有授權核對**使用 `node --env-file=.env.local dist/compare-admin-grants.js <員工工號> <已連結的後台帳號ID>` 預覽。輸出依動作、公司、部門列出缺少、額外、無法直接移轉的授權與已變更的歷史移轉。員工端報銷分攤權保留於原帳號。人工核對後以 `--apply` 套用並檢查差異。遇到範圍不符、曾移轉權限已撤銷或有額外授權時，整批回復。
