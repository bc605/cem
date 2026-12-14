# 和光工作台｜現有程式盤點及切換順序 v0.4

2026-12-14 · 靜態核對 · [正式規格](../spec/INTERNAL_CRM_ADMIN_SPEC_v0.4.md) · [架構](INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.4.md) · [關聯](INTERNAL_CRM_DATABASE_RELATIONS_v0.4.md) · [API](INTERNAL_CRM_ADMIN_API_SPEC_v0.4.md)

**結論**　優先處理員工識別、權限範圍與資料歸屬，再調整畫面和流程。人事已有月表、主檔、試算及銀行產檔基礎，保留並重驗。財務的舊請款以員工和過帳為前提，建議新單另走簡化流程，舊單只查閱。下列為後續工作清單，本次未移除任何功能或資料。

**讀表方式**　前端檔案以 hr-art-prototype/src/ 為根，W 代表 views/workbench/，F 代表 views/finance/。後端檔案以 backend/src/ 為根，數字對應 backend/migrations/ 的 SQL 檔前綴。判斷基於路由、元件、服務與資料定義，未連線檢查正式資料。「保留」仍需重驗，「移除」指從第一期在用路徑退役。檔案同時含新舊邏輯時按責任拆分。

## 1. 保留並重驗

| 範圍 | 現有檔案 | 保留責任及驗收焦點 |
|---|---|---|
| 全站 | W/admin-layout.vue、workspace-menu.vue、admin-login.vue、admin-query.vue、admin-table-panel.vue | Art Design Pro 殼層、共用查詢、分頁、表格與登入。比對明暗主題、窄版、固定操作、頁籤及重新整理 |
| 管理員 | admin-workspace.ts、admin-scope.ts、admin-groups.ts、admin-assignments.ts | 獨立會話、權限群組及指派基礎。沿用登入與停用、重設能力，補細分動作 |
| H01–H07 | views/hr/dashboard/live-dashboard.vue、W/admin-organization.vue、admin-people.vue、organization.ts、probation.ts、employee-profile.ts | 組織樹、主檔、職務、試用轉正及附件。重驗九個主檔內頁均可到達 |
| H08–H17 | W/admin-people-records.vue、admin-record-month.vue、admin-record-month.ts、admin-employee-attendance.vue、admin-attendance.vue、official-holidays.ts、annual-entitlement.ts | 打卡和請假月表、點日查明細、制度版本、假日與額度計算。保留獨立頁與主檔兩個入口 |
| H18–H19 | views/hr/payroll/monthly.vue、payroll-calc.ts、payroll-sheet.ts、insurance-estimate.ts、yuanta.ts | 可沿用的欄位、試算邏輯、個人投保與元大格式。重新核對計算來源、版本、分帳及銀行回執 |
| 財務與業務 | F/claims.vue、claim-detail.vue、cash-management.vue、reports.vue、W/master-records.vue、finance-scope.ts | 保留表單查詢、主從明細、金額展示、分頁及已有檔案能力。更換不符新制的授權、狀態與資料來源 |
| 系統與共用 | W/office-content.vue、office-operations.vue、system-content.ts、office-operations.ts、audit.ts、db.ts | 內容、行事曆、通知交付、稽核和交易基礎。保留資料，重驗受眾、匿名及失敗重試 |

## 2. 修改既有程式

| 優先／頁面 | 程式及現況依據 | 必要修改與通過條件 |
|---|---|---|
| P0 全站、D01 | router/routes/admin-session.ts、W/admin-home.vue、workspace-menu.vue、api/admin.ts、app.ts、errors.ts | 舊版選單及授權呈現與新頁不一，/workspace 需獨立摘要。整理 36 頁、直連與預設可用頁。統一管理端回應、分頁、錯誤及任務。舊會話、員工端及相容路由不可繞過權限 |
| P0 A01–A03 | W/admin-accounts.vue、admin-groups.vue、account-assignments.vue、admin-workspace.ts、admin-groups.ts、admin-scope.ts、admin-assignments.ts、0029–0031 | 拆 attendance.review、master.view、payroll.export 等合併動作。權限和範圍須來自同一指派。重驗含下層、共用群組影響預覽、撤權、常備帳號及遮蔽日誌。舊權限不自動放大 |
| P0 H02–H07、H11 | api/admin-hr.ts、admin-hr.ts、employees.ts、employee-session.ts、0001、0020、0026、0029 | 現有 employees.id 承擔工號用途。拆內碼及公司工號，建檔同步開通。增加任職區間、跨公司轉任及同公司移交。連動憑證、管理權、公告及待審，禁止只改當前部門 |
| P1 H01、H07–H12 | dashboard.ts、admin-people-records.ts、attendance-work.ts、punch-overview.ts、work-logs.ts、leave-proof.ts、0033 | 區分審核人及原歸屬。原卡非補卡的打卡點限制要支援遠端。日結果重算、超限例外、定位保存和假班衝突依出勤決議。日誌未交不阻擋打卡 |
| P1 H13–H17 | api/admin-attendance.ts、admin-attendance.ts、attendance-settings.ts、attendance-rules.ts、employee-duty.ts、annual-policies.ts、schedules.ts、0007、0013、0019 | 原多處指派及個別假別改為同生效日群組版本，區分排休核准及發布。驗彈性上限、Wi-Fi 限制、月應休、核假時段、到期去向及同步重送 |
| P1 H18–H19 | api/hr/payroll.ts、payroll.ts、payslips.ts、employee-insurance.ts、main.ts、0021–0025 | payroll_lines 的 (month, employee_id) 無法同月兩公司。重整單鍵及批次外鍵、跨部門整張授權、快照及更正。拆匯表、匯銀行、原檔、給付及發布。排程增資料庫去重 |
| P1 B01–B02 | api/crm.ts、finance.ts、0027 | crm_customers 只有公司歸屬，補部門並重驗專案同部門客戶，分開主檔權。既有 finance.ts 仍承接業務和路由註冊，不能整檔移除 |
| P1 F02–F03 | F/cash-management.vue、accounting.vue、finance-books.ts、0036、0039 | 拆出戶頭與三級科目。舊 char(3)、numeric(18,2) 及代碼鍵限制須同步調整資料庫、查詢、驗證與 Excel。驗 USDT、同公司共享戶及跨幣兩腿 |
| P1 F04–F05 | F/claims.vue、claim-detail.vue、claim-settlement.vue、api/settlement.ts、expense-claims.ts、settlement.ts、0027、0035、0036 | expense_claims.employee_id 必填，舊送件依賴員工與憑證，另有 post、pay。分流新非員工單及歷史單。主辦審核、參與整單、核准即應付、一次實付、退款及人工更正 |
| P2 F01、F06 | F/dashboard.vue、reports.vue、finance-overview.ts、finance-reports.ts、finance-books.ts、0043 | 改用實收付、應付及分攤。移出舊對客帳單統計，補四表期初、對照、人工調整、在途及原版重現。試算標記同步畫面與檔案 |
| P2 S01–S05 | system-content.ts、office-operations.ts、main.ts、0028、0041–0042 | 已讀與每版回覆分離。舊 employee_feedback 直接含員工識別，拆本人對照。補守則唯一性、調動後受眾、通知重驗與重試。現有通知和續約共用計時任務，先拆開 |

## 3. 移除或限縮第一期入口

| 退役範圍 | 需檢查的位置 | 保留與防誤刪 |
|---|---|---|
| 對客請款單、發票與應收操作 | F/billing-forms.vue、invoice-preview.ts、api/invoices.ts、invoices.ts、/billing-forms、0037 | 從選單、頁籤搜尋、直連、API、權限目錄及首頁統計撤下。保留原資料與財報期初未清項能力 |
| 網域、服務帳號、訂閱及續約提醒 | W/service-assets.vue、service-assets.ts、/service-assets、main.ts 的 scheduleRenewals、0040 | 不啟動續約排程，不中斷 deliverOfficeNotices。保留原歷史 |
| 請款人工過帳、分次付款、銀行對帳匯入及配對 | F/claim-settlement.vue、settlement.ts 的 /post、舊 /pay、preview、import、match、unmatch | 舊過帳、付款及對帳依權唯讀。新付款和薪轉回執另有入口。不可把僅隱藏按鈕當成退役 |
| 獨立傳票、總帳、關帳／反關帳操作 | F/accounting.vue、finance-books.ts 的 book-journals、book-periods | 先抽出戶頭互轉、三級科目、期初、對照及報表運算。舊帳保留核對 |
| 代員工報銷、員工前台正式入口及不相容舊 API | app.ts、employee-portal.ts、expense-claims.ts、舊路由註冊與功能開關 | 延後員工本人送件。保留員工憑證、既有人事資料及隔離測試。後台直付不得代替員工報銷 |
| 重複或過時的人事設定 | W/admin-employee-attendance.vue、薪資欄位與選單、0021 insurance_groups | 不恢復獨立費額表、拆分單位、分開的值班指派頁或當月國定休假區。保留投保依據、指派和日曆假日 |

## 4. 新增能力

| 交付項 | UI／服務 | 資料與驗收依據 |
|---|---|---|
| D01、A01–A03 | 分權首頁、群組／指派模擬、交接及日誌查詢匯出 | 有效權限、版本失效、命令與任務去重。X01、E08、E12 |
| H07–H17 | 生效任職與交接預覽、遠端期間、定位核對、日衝突、假期到期清單 | 公司工號與任職、受限定位、統一指派／日結果、額度處置。出勤 A01–A09、X02–X03、X09–X10、E01–E02、E05–E07 |
| H18–H19 | 分公司核定、逐項銀行鎖定、差額及未付重算預覽 | 薪資分段、確認版、給付項及來源鏈。X08、X11、X13–X14、E03–E04 |
| B01–B02、F02–F03 | 部門選用、共享戶頭、匯率三分頁、跨幣互轉及科目單頁 | 部門客戶、參考匯率及成交快照、兩側日期、費用腿。X06、財務 B01–B06 |
| F04–F05 | 新單審核及實付、付款待核對、獨立收支管理、關聯退款與沖正 | 新單及應付事件、支出分攤、唯一付款和流水。X04–X05、X12、X15、財務 B07–B13、E10 |
| F01、F06 | 財務摘要、四表設定內頁、試算缺項、期末換算及版本回查 | 起始資料、對照及報表版本。財務 B14–B15、E11，財務全流程另跑 F01–F18 |
| S01–S05 | 回覆簽收、守則受眾預覽、通知重試、匿名受理 | 簽收版、有效受眾、匿名對照隔離。X07、E09 |

## 5. 建議落地順序及退回條件

1. **鎖定基線**　備份與隔離副本，盤點管理員授權、公司部門、工號、原幣餘額、期初、歷史與銀行批次。先補契約、越權及歷史查閱測試，無法對照的資料列清單。既有 38 頁驗收不能算新版覆蓋。
2. **先建共用基礎**　增加識別與任職關聯、權限及會話控制、動作日誌與共用 API 契約。以常備帳號、限定部門、含下層、跨公司、無權五種範圍驗證。未核對前不切換寫入。
3. **人事鏈**　依組織及建檔、任職異動、制度指派、月表及審核、薪資試算、快照、回執到發布的順序重驗。以同一人不同公司及同月調部門做交叉核對。
4. **財務鏈**　先完成客戶、專案、戶頭、幣別、科目，再由新請款走到付款、退款、收支、四表。新舊分流，逐筆核對原幣、台幣、部門分攤及戶頭流水。舊寫入停用後才能開新寫入。
5. **整合及退役**　補系統、首頁各卡，確認舊路由無相依後停用。逐頁測直連、重整、撤權、分頁、空值、錯誤及窄版。核對 36 頁、主檔九分頁、財務內頁及三個匯率分頁。若有重複給付、越權、歷史遺失或差額未解，暫停該路徑切換，依[資料轉換](INTERNAL_CRM_DATABASE_RELATIONS_v0.4.md)復原。

**後續驗證位置**　沿用 backend/tests/ 的 admin-workspace、admin-assignments、admin-hr、attendance-work、payroll、expense-claims 測試並分開舊單唯讀測試。補 PostgreSQL 兩人同時核准、付款、退款、重算與撤權案例。調整 scripts/verify-admin-pages.mjs、verify-admin-ui.mjs、verify-attendance-settings.mjs、verify-personnel-records.mjs、verify-finance-ui.mjs 及 verify.mjs，避免只按舊路由數量判定。

**正式驗收仍需**　公司授權及組織對照、正式打卡環境及假期政策、薪資試算樣本與費率、元大受理及退件回執、公司科目與期初、未清項、現金流分類及實際換匯樣本。這些資料用於實機及金額核對，不影響文件交付。未驗證前 Wi-Fi 僅供設定測試，資料不全的財報保持試算。
