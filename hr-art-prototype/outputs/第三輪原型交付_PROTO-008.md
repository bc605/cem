# PROTO-008 第三輪交付報告

日期：2026-09-07。依據：PROTO_ITERATION_03.md v0.3.1、PROJECT_SPEC_v0.2.md、DECISIONS.md、CROSS_SURFACE_MATRIX_v0.1.md、SPEC_QUALITY_REVIEW_v0.1.md。

狀態：提交主控驗收；未自行標記追蹤表完成。僅可操作本機原型，未啟動正式後端、正式認證或第四輪。

預覽：http://127.0.0.1:5186/。模板模擬登入 Super / 123456；人事頁預設一般人資，頁首可切換三種模擬角色及展示日期。

## 1. 資料模型

**修改檔案**：`src/types/hr.ts`、`src/api/hr/groups.ts`、`src/api/hr/effective-period.ts`、`src/api/hr/repository.ts`、`src/store/modules/hr.ts`。

**入口與步驟**：共用設定建立原子版本，再組成出勤設定群組；人員管理只建立群組指派。

**預期與實際**：新增 AttendanceGroup（代碼、名稱、系列／版本、期間、工作制度、主要值班、地點／方式／規則版本、可選值班、草稿／發布、啟用狀態）、GroupAssignment、不可變原指派搭配 assignmentEnds 結束異動。工作制度由被指派群組解析。普通 PersonInput 僅接受基本人事與版本期間，零散原子欄位與薪資欄位的新寫入會拒絕。排班／展示日期改由群組解析，無指派不回退舊原子綁定。

**限制**：舊 Employee 原子欄位仍保留供遷移及唯讀歷史相容，不供新操作綁定。完整打卡時間、行事曆、GPS 或假勤規則仍未實作，原子規則以版本化摘要表達。沒有員工群組實體，也未加入批次入口。

## 2. 遷移與保存

**修改檔案**：`src/api/hr/migration.ts`、`src/api/hr/persistence.ts`、`src/api/hr/clone.ts`、`src/mock/hr.ts`、`src/views/hr/modules/hr-access-boundary.vue`。

**入口與步驟**：既存 v1/v2 本機資料正常重載；serializer 先在副本遷移，成功 hydrate 後一次 `$persist()` 保存 v3。沿用模板儲存鍵 `sys-v3.0.2-hrStore`。

**預期與實際**：相同內容且相同期間可共用群組；不同期間分開。歷史同日起修訂按 v2 原有最後版本語意解析，再切成不重疊區間。舊操作紀錄、原始及核定出勤、發布班表、通知及薪資快照不重算。領域測試逐人逐歷史日期比較；瀏覽器實際注入隔離 v2 fixture、重載並確認 storage.schemaVersion=3，再次重載群組與指派不增加。

**失敗驗證**：缺 assignmentEnds 等 v3 陣列會拒絕載入。serializer 設定明確錯誤狀態、禁止後續 serialize，頁面顯示「資料載入受阻」並卸載操作內容。隔離瀏覽器證實改角色、改日期、再次重載後原始壞字串完全不變；修復合法 fixture 再載入可恢復。沒有用 seed 覆寫失敗資料。

**限制與理由**：v2 沒有打卡規則原子，遷移建立明示「舊資料打卡規則（待補齊）」的佔位版本，不猜測政策。既有過期原子保留，查詢時標記失效，避免為遷移而竄改歷史。錯誤來源需修復後重載，未新增一般使用者資料修復工具。

## 3. 群組流程

**修改檔案**：`src/views/hr/modules/hr-groups.vue`、`src/views/hr/settings/index.vue`、`src/api/hr/groups.ts`、`src/api/hr/repository.ts`。

**入口與步驟**：一般人資／管理員 → 共用設定 → 下方建立原子 → 建立群組草稿 → 選制度、主要值班、允許地點／方式／打卡規則 → 即時檢查 → 保存 → 檢查並發布確認。

**預期與實際**：必填、代碼格式及跨系列代碼重複會阻擋；群組全期間必須被每個原子版本涵蓋。固定班不顯示可選值班控制。群組內容唯讀，複製產生新系列版本号。同系列版本可並存，建立及發布不會自動套用員工。停用前顯示總引用、有效引用及未來筆數；有效或未來引用會拒絕停用。原子只要被群組草稿或發布版本引用，同樣阻擋停用且原子不变更。

**證據**：隔離瀏覽器從全新打卡規則建立 BROWSER03 群組並發布，引用原子停用得到正確引用阻擋；資料層另測未引用原子可由一般人資停用，避免誤套薪資權限。

**限制與理由**：本輪草稿也以複製修正，不直接覆寫，以保持單一版本保存方式；草稿、發布及歷史群組引用都保守阻擋原子停用，防止既存內容失效。沒有刪除群組或原子歷史入口。

## 4. 員工個別指派

**修改檔案**：`src/views/hr/employees/index.vue`、`src/views/hr/modules/hr-person-assignment.vue`、`src/views/hr/composables/useHrWorkspace.ts`、`src/views/hr/schedule/index.vue`、`src/api/hr/groups.ts`、`src/api/hr/domain.ts`。

**入口與步驟**：人員管理 → 檢視與套用 → 個別出勤群組指派 → 選明確群組版本與期間。普通新增遇重疊時改用接續換版，填原因，預覽舊指派截止 D／新指派自 D 開始，再確認保存。亦可明確結束指派，輸入日期後再次填原因確認。

**預期與實際**：表單只有群組參照，不提供零散原子綁定；預览列出制度、主要值班、地點、方式、規則及群組期間。普通新增重疊拒絕；換版在副本完整檢查後一次保存新指派及舊指派結束事件，原始指派內容保留。取消不變更；失敗不留半筆；成功保持成功回饋並禁重複送出。可預約未來日期，依指派日期而非操作當日驗證。群組／任一原子未涵蓋指派全期間時拒絕。

**證據**：9/7 預約9/15換版，9/14仍舊群組、9/15新群組、10/1指派到期顯示此日無群組指派，既有薪資快照不變。排班候選要求當日群組有效、排班制且具可選資格；下拉值班只顯示該人的有效授權版本，資料層也再次驗證。

**限制與理由**：只處理一個主要群組，無臨時例外或同日多群組。已建立結束事件的指派不再次改寫，可新增不衝突指派；更完整的撤銷／更正事件仍不在本輪。人員基本版本期間與群組指派期間分開展示。

## 5. 帳號流程

**修改檔案**：`src/api/hr/accounts.ts`、`src/types/hr.ts`、`src/views/hr/modules/hr-person-account.vue`、`src/views/hr/employees/index.vue`、`src/store/modules/hr.ts`。

**入口與步驟**：管理員 → 人員管理 → 帳號狀態篩選／檢視與套用 → 獨立「帳號與權限」。主要區只提供當前合法操作；「模擬鎖定／模擬登入檢查」集中在本機測試區。

**預期與實際**：未建立→建立→待啟用→啟用；啟用可測試鎖定；鎖定經確認與原因解鎖；待啟用／啟用／鎖定可確認停用；停用重新啟用只回待啟用。重設只允許啟用且必須確認／填原因，不改狀態、不產生憑證。其他狀態登入檢查給出原因與下一步。資料層拒絕重複建立、非法轉換及越權。取消確認不保存帳號或成功稽核。

**證據**：27項領域測試包含完整轉換表、重複建立只一筆關聯、鎖定／停用不可藉重設繞過；瀏覽器逐步驗證五狀態、空原因阻擋、取消整份狀態不變、拒絕登入、重新啟用及後續啟用。

**稽核**：AccountAudit 保存 ISO 時間、模擬角色、員工ID、動作、前後狀態、原因及成功／拒絕。帳號有獨立 UUID，與穩定 employeeId 一對一；目前員編不可改。最後模擬登入與最近重設時間可見，不保存可還原密碼，不寄信、不建立真實會話、無自助註冊。

## 6. 權限與模板延續

**修改檔案**：`src/api/hr/permissions.ts`、`src/store/modules/hr.ts`、`src/views/hr/modules/hr-access-boundary.vue`及上列人員／群組元件。

| 模擬角色 | 群組／人員 | 帳號 | 薪資 |
| --- | --- | --- | --- |
| 一般人資 | 可維護與逐人指派 | 只看狀態，無寫入 | 無 |
| 系統管理員 | 可維護與逐人指派 | 可執行合法流程 | 無 |
| 薪資人員 | 不取得人員頁或群組功能 | 無 | 獨立授權的本薪／快照／匯出 |

**預期與實際**：保留第二輪路由拒絕、角色切換卸載敏感子樹、store 命令檢查及匯出白名單。管理員直入薪資被拒，DOM 無170,000或42,000；薪資人員可見既有170,000快照，但人員／帳號頁被拒；人資抽屜無帳號寫入控制與零散原子控制。

沿用 Art Design Pro 既有 Vue、Element Plus、Pinia、路由守衛、scoped樣式與色彩 tokens；未改成平行架構，未新增產品依賴。瀏覽器測試使用工作區既有 bundled Playwright / Edge 隔離設定檔，未改使用者原有 localStorage。

**限制**：本機 Pinia/localStorage 不是服務端安全或不可竄改保證，正式授權、敏感資料儲存與交易仍須未來後端。TBD-013 等未決政策未擴權。

## 7. 測試與交付證據

- `pnpm run typecheck`：通過；`outputs/typecheck-iteration3.log`。
- `pnpm run lint`：全專案通過；`outputs/lint-iteration3.log`。
- `pnpm run test:hr`：27/27通過；`outputs/tests-iteration3.log`。原先第一、二輪使用 v2 fixture 保留相容回歸，第三輪另測 v3 真實新操作，沒有用舊模式替代新操作驗證。
- `pnpm run build`：production build 通過；`outputs/build-iteration3.log`。既有模板較大 bundle 保留，未拆除模板功能。
- `scripts/hr-browser-iteration3.mjs`：六組完整隔離瀏覽器案例通過；`outputs/browser-iteration3.json`及 `.log`，pageErrors為空。
- 截圖：`iteration3-groups.png`、`iteration3-assignment.png`、`iteration3-account.png`、`iteration3-denied.png`。

瀏覽器重跑方式：設定 `HR_PLAYWRIGHT_PATH` 為 bundled node_modules/playwright 的絕對路徑後，執行 `pnpm exec tsx scripts/hr-browser-iteration3.mjs`。測試開啟並關閉全新隔離 Edge；fixture只寫測試設定檔。Element Plus 自訂控制以鍵盤／可見操作及具名對話框互動，不用 force 或直接改資料跳過表單。localStorage注入僅用於遷移及損壞資料測試前置。

**尚未涵蓋**：正式後端／認證、員工前台、完整假勤與法規計算、完整排班六階段、ExpectedWorkdays、Excel多表匯入、真實薪資規則與薪資單。保留TBD-002～013及TBD-PROTO-001，未以示範規則當正式政策。
