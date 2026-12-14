# 和光工作台｜資料庫關聯與轉換 v0.4

2026-12-14 · [架構](INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.4.md) · [API](INTERNAL_CRM_ADMIN_API_SPEC_v0.4.md) · [程式盤點](INTERNAL_CRM_CODE_INVENTORY_v0.4.md)

本文件為目標邏輯模型，沒有執行 SQL。沿用表由 backend/migrations 的既有定義辨識。新增名稱是建議，圖中為主要關聯，約束以各節表格為準。主鍵簡記 PK，外鍵 FK，唯一鍵 UQ。除列明複合鍵或沿用現有鍵者，新增實體以不可變 id 為 PK。對外識別一律字串。

## 1. 一致性規則

- 每個公司內的實體保留 company_id。父表建立 (company_id, id) 唯一鍵後，子表以相同組合連回，阻止跨公司掛接。組別再驗部門。共用職務、自然人、管理員登入及全域權限與公司歸屬分離。
- 有效期間內部統一為 [from_date, until_exclusive)，外部迄日存入時加一天，空值表示未定。相同對象及規則種類的有效區段不得重疊。以交易鎖定主體再檢查區間，正式庫可加排他約束。修訂同日起日須保留原版、記錄時間及取代關係。只對有效版本檢查重疊。
- 業務時刻用 timestamptz，工作日與生效日用 date，薪期及歸屬月用月首 date。業務版本及記錄時間分開。寫入保留 version、created_at、updated_at 和操作者。歷程、回執、快照和入帳事件只追加，引用中的主檔停用保留，限制串聯刪除。
- 金額建議 numeric(30,8)，匯率 numeric(30,10)，折台整數另存。輸入前檢查幣別精度，超位拒絕，避免寫入時靜默截斷。交易本金為正，無手續費及退款分攤行可為零，收付方向另存，餘額及差額可負。原幣、幣別、來源匯率與折台結果同存。明細行保留 line_no 供穩定排序。

## 2. 公司、任職、登入及授權

```mermaid
erDiagram
  companies ||--o{ departments : contains
  departments o|--o{ departments : parent
  departments ||--o{ teams : contains
  employees ||--|{ employment_terms : has
  departments ||--o{ employment_terms : belongs
  teams o|--o{ employment_terms : optional
  positions o|--o{ employment_terms : job
  employee_numbers ||--|{ employment_terms : identifies
  employees ||--o| employee_credentials : login
  employees o|--o| admin_accounts : optional
  admin_accounts ||--o{ admin_group_assignments : receives
  permission_groups ||--o{ admin_group_assignments : grants
  permission_groups ||--o{ group_permissions : actions
  admin_group_assignments ||--o{ admin_assignment_departments : scopes
  departments ||--o{ admin_assignment_departments : selected
```

| 現況／目標 | 關聯及檢查 |
|---|---|
| 沿用 companies、departments、teams、positions | 部門 parent_id 可空，移動時驗同公司、來源與目的權限及整個子樹無循環。人數按指定日的有效任職去重。主管、組長來自任職，無自動後台授權 |
| 改 employees，增 employee_numbers | employees.id 保留既有內碼，新建使用與工號無關的識別。employee_numbers 記 company_id、employee_no、employee_id，UQ(company_id, employee_no)，文字保留前導零。以號碼列回查本人，禁止僅依工號查薪資、打卡或回執。舊號保留對照，遇重號先人工核對 |
| 增 employment_terms，沿用 pending_employment_changes | FK 至本人、公司工號對照、部門、可空組別、職務及主管本人。保存類別、在職狀態、主管／組長旗標、到職、試用期滿及異動來源。UQ(來源異動, 生效起日)，同一人任一日最多一個有效任職。索引 (employee_id, from_date)、(company_id, department_id, from_date) |
| 改 employee_credentials、employee_sessions | employee_id 唯一，正規化登入信箱唯一，密碼只存雜湊。新建員工與開通同一交易，舊缺憑證列例外，避免代造登入資料。帳號手動停用和留停限制分因記錄 |
| 改 admin_accounts、admin_sessions | employee_id 可空，非空唯一。常備帳號不得連結員工，交接需保留至少一個有效常備管理入口。帳號狀態及會話失效版本控制舊登入 |
| 改 permission_groups、group_permissions、admin_group_assignments、admin_assignment_departments | UQ(群組, 動作)、UQ(指派, 部門)。指派連帳號、群組、公司及明確範圍，每個選定部門記 include_descendants。公司全域與部門清單分型，空清單不代表全公司。保留撤銷時間及原因，更新有效權限查詢 |
| 增 review_handoffs | 以來源類別及單號連回請假、補卡或排休，保存原任職、新辦理公司／部門、異動及移交時間。每單僅一個現任辦理範圍，歷次移交可追查。異動與審核並發時鎖同一待審單，完成者不再移交 |

## 3. 出勤與薪資

```mermaid
erDiagram
  employment_terms ||--o{ attendance_days : owns
  employees ||--o{ attendance_profiles : assigned
  attendance_profiles ||--o{ profile_points : permits
  attendance_settings ||--o{ profile_points : point
  attendance_days ||--o{ attendance_punches : events
  attendance_punches ||--o| punch_locations : expires
  attendance_days ||--o{ day_reviews : reviewed
  payroll_periods ||--o{ payroll_lines : contains
  employees ||--o{ payroll_lines : earned
  payroll_lines ||--|{ payroll_segments : includes
  employment_terms ||--o{ payroll_segments : assigned
  salary_versions ||--o{ payroll_segments : calculated
  payroll_lines ||--o{ payroll_snapshots : confirmed
  payroll_snapshots ||--o{ payroll_items : payable
  payroll_batches ||--o{ payroll_transfers : contains
  payroll_items ||--o{ payroll_transfers : attempts
```

| 資料族 | 目標關聯、約束與索引 |
|---|---|
| attendance_settings、annual_rules、department_annual_policies、attendance_holiday_calendars | 制度識別＋版號唯一，包含發布狀態、生效期間、GPS／IP／Wi-Fi 測試設定、彈性、補卡上限、日誌、應休及假日政策等各類專屬欄位。增 leave_group_members 關聯群組版及假別版。假日由日曆與出勤共用 |
| 增 attendance_profiles、profile_points | 以員工及生效日共同保存打卡點集合、假別群組版、特休版、值班版及迄日、遠端旗標與迄日（起日共用指派生效日）、操作者和修改時間。profile_points 的 (profile_id, point_version_id) 唯一。整合舊 employee_attendance_access、employee_annual_rules、attendance_assignments。個別假別無精確群組對照時保留舊版待核，不自動指派 |
| employee_schedule_days、增 schedule_releases | 排休申請／審核和發布版本分開。一人一工作日只有一個現行發布版。班段存起訖及休息，留來源申請、原因及取代版。核准排休不扣特休 |
| 增 attendance_days、day_reviews | UQ(employee_id, work_date)。連任職、指派、班表、假日、核准假別及核定版本。日結果存應出勤、順延、遲到、早退、缺卡及衝突原因。索引 (company_id, department_id, work_date)。同步重建時保留人工核定和版本引用 |
| attendance_punches、employee_punch_requests、增 punch_locations | 上下班事件各有獨立 ID，依工作日與動作識別有效卡。遠端可無 point_id，保留當時模式、定位狀態與打卡時刻。補卡連原申請與核定，不覆寫原卡。核准計次按申請 ID 去重並鎖員工月份。座標表 PK/FK punch_id，索引 expires_at，滿一年移除座標，不刪原卡 |
| attendance_leave_entries、leave_proofs、增 leave_balances、leave_movements | 假單分段關聯工作日，保存實際扣假分鐘及版本。餘額以員工、假別、授予批次、到期日管理。核准與撤銷按來源事件唯一，沖回另列。到期處理 UQ(額度, 到期日)，記失效、遞延、折薪或人工核定及關聯薪資項 |
| attendance_work_logs、work_log_files、employee_attachments | 工作日連原任職及內容版本，保留提交、退回、代填原因與時間，附件連父記錄。網址與檔案分型，檔案記大小、類型、雜湊與受控儲存鍵 |
| employee_compensation、salary_versions、salary_version_history | 個人版本記試用及正式薪、各加項、發放方式、固定轉帳額、銀行、投保公司／期間／級距、眷屬及費率。分段連實際版本，舊 insurance_groups 保留歷史依據，無獨立費額表入口 |
| 改 payroll_periods、payroll_lines，增 payroll_segments | 期別 UQ(company_id, month)，薪資單 UQ(company_id, month, employee_id)，增穩定 line_id。分段保存起迄、任職／部門、薪資投保版本及出勤核定版本清單。跨公司同月分單，同公司多部門一單。部門權按全部分段檢查 |
| payroll_revisions、增 payroll_snapshots、payroll_items | UQ(line_id, revision)。快照固化當時工號、姓名、公司、分段、計算輸入、例外、輸出及轉帳／現金分配。每單最多一個現行確認版。每項以快照及給付方式唯一。重開保留已付項來源，不複製成新應付 |
| payroll_batches、payroll_transfers、增 payroll_receipts | 批次限定公司與薪期，項目 FK 至確認版給付項。唯一批次行號，每給付項至多一個未退件的銀行明細。原檔記雜湊、產檔版本及儲存鍵。回執連明細或現金項，成功給付不可重複。維持元大外部格式 |
| payroll_corrections、payslip_settings | 差額連原快照、來源事件、目標公司薪期與薪資單，已排差額扣除後只帶入未處理部分。記公開日、實際發布時間及發布版。全額給付且到公開日才可發布 |

## 4. 業務與財務分帳

舊 expense_claims 及過帳鏈保留唯讀。建議新單獨立使用下列請款與收支表，避免舊分次付款約束混入新單。公司、部門、專案、戶頭和科目沿用核對過的識別。

```mermaid
erDiagram
  departments ||--o{ crm_customers : owns
  crm_customers o|--o{ crm_projects : customer
  departments ||--o{ claims : sponsor
  claims ||--|{ claim_lines : details
  claim_lines ||--|{ claim_allocations : shares
  departments ||--o{ claim_allocations : bears
  crm_projects o|--o{ claim_allocations : assigned
  claims ||--o{ payables : approvals
  payables ||--o{ payment_attempts : attempts
  payment_attempts ||--o| disbursements : success
  disbursements o|--|| cash_records : expense
  cash_records ||--|{ cash_allocations : reports
  cash_records ||--o{ refunds : original
  finance_accounts ||--o{ account_movements : balance
  cash_records o|--o{ account_movements : source
  transfers o|--o{ account_movements : legs
```

| 資料族 | 目標約束與主要欄位 |
|---|---|
| 改 crm_customers、crm_projects | 補客戶所屬部門，專案客戶可空，非空驗同部門。客戶與專案均索引 (company_id, department_id, status)。變更部門重新驗客戶與可用範圍，既有單保留快照 |
| 改 finance_accounts、finance_account_departments、finance_subjects | 戶頭 UQ(公司, 戶號識別)，多使用部門，記類型、保管人、幣別、啟用日、狀態。科目改公司內代碼唯一、同公司父子、三級末級可入單。舊引用鍵須同步調整 |
| 增 currencies、fx_rates、closing_rates | UQ(公司, 幣碼)，代碼可容 USDT，精度 0–8。參考價 UQ(公司, 幣碼, 生效日, 版號)，記原因及操作者。期末價另按公司、月份、幣別留版。交易保存實際採用值，不隨改價重算 |
| 增 claims、claim_lines、claim_allocations、claim_events | 公司內單號唯一。主辦部門、申請人、代登人、經辦人、單一非員工受款人、幣別、費用日、歸屬月、前單、狀態及版本。行有末級科目、摘要、正額。分攤連行、部門、選填專案。行分攤和＝行額，行額和＝單額。審核保存當版內容、憑證及預定戶頭。索引主辦部門與狀態、參與部門與單號 |
| 增 payables、payment_attempts、disbursements | 依核准事件唯一產生應付，記核准、撤銷、結清時刻及逐筆手填應付匯率歷程。同單最多一筆有效待付。付款識別唯一，結果不明期間僅一筆待核對。成功付款以 claim_id 唯一，連核准版、嘗試、戶頭、實付日、實付匯率及經辦人。撤銷後重審留舊版 |
| 增 cash_records、cash_allocations | 一筆實付只對應一筆支出，直接收支、零用金、手續費、退款、沖正各有來源。來源外鍵非空者設唯一及來源類型檢查，直接登錄不能冒用請款。保存交易日、歸屬月、原因及 11 欄所需資料。分攤連原行或直接科目、部門、專案、原額及折台額。分類更正保留各版，流水不動 |
| 增 refunds、refund_allocations | 每次退款連原支出及唯一實收紀錄。保存沖回原幣額、實收幣別／戶頭／金額、換台及匯差。逐行連原分攤並記尾差理由。鎖原支出與各行，累計不得超原單或原行，退款不重啟付款。沖正另以 reversal_of 關聯錯帳，正確補登指回沖正事件，不產生第二次對外實付 |
| 增 transfers、account_movements | 互轉兩戶同公司不同戶，保存兩側原額、成交比、折台、扣款日、入帳日、費用戶與扣費日。流水記戶頭、交易日、登錄時間、方向、原幣額及唯一來源腿。每戶最多一次期初，調整另列。每筆收支一腿，互轉本金兩腿，非零費用另連一筆支出。索引 (account_id, transaction_date, recorded_at, id) |
| 增 report_openings、report_mappings、report_adjustments、report_runs | 公司期初與未清項標明是否含戶頭期初。末級科目對照報表項及現金流分類。人工調整含原因、來源、期間及版本。每次保存報表存公司、部門範圍、截止日、類型、來源及設定版本、明細結果、試算標誌及缺項。後續補登另生版本 |

**查詢口徑**　戶頭餘額＝一次期初＋截至指定日的其餘有向流水。扣款日 ≤ 截止日 < 入帳日的互轉本金另列在途。應付按核准至撤銷或結清前還原。收支按實收付日，損益按歸屬月，同一請款以核准費用和結清關聯去重。未填應付匯率保留原幣並列缺項。各表金額取自分攤行，附件及歷程先各自彙整，避免一對多連接使金額倍增。

## 5. 系統及共用資料

| 既有與新增 | 關聯約束 |
|---|---|
| employee_publications、publication_targets、employee_publication_reads，增 publication_replies | 文件與版本一對多，版本與公司／部門／組別受眾多對多。已讀與回覆分離，UQ(版本, 員工) 計簽收。守則對每人逐日檢查有效版唯一，受眾變動後重驗，缺配提醒 |
| office_calendar、office_notice_rules、office_deliveries | 活動有起迄及受眾，假日連共用來源。投遞以事件、版本、收件人及通道去重，失敗留重試歷程 |
| employee_feedback、feedback_actions，增 feedback_owners | 受理資料與本人對照拆開，案件 ID 一對一連本人。匿名案件的管理查詢、附件、匯出、通知和日誌無法還原本人。員工端本人查詢留第二期 |
| audit_events、office_events，增 command_receipts、job_runs、outbox_events | 日誌依公司、時間、來源與單號索引。命令以操作者、動作、冪等鍵唯一，記請求指紋、狀態及結果引用。工作按業務範圍與事件唯一，待送事件與業務同交易。檔案及大量回應不進日誌 |

## 6. 資料轉換與復原驗收

1. 保存原表筆數、參照孤兒、公司及部門、原幣餘額與批次雜湊。既有遷移包括兩個 0002 前綴，按完整檔名追蹤，不改舊檔。先在隔離副本演練。
2. 擴充鍵及對照，從現有員工、異動、快照還原歷史任職。無證據的部門、公司、工號、假別群組、客戶或薪期不得猜填。缺資料列例外，阻擋受影響資料切換。薪期新鍵逐項傳遞至明細、給付、回執、差額及附件後才切查詢。
3. 舊請款無待移轉單，全部歷史唯讀，禁止把舊付款再生為新支出。切換日的核定期初與歷史截止點互斥。既有表權限拆分由管理者明確指派，禁止默認放大全公司。
4. 比對逐人逐期給付總額、部門分攤、戶頭原幣結餘、待付及檔案關聯，核對重號與跨公司同月。切換前可回舊讀取路徑。新寫入後遇差異先停受影響寫入，保全新增交易和檔案，重播核對或補正後恢復，禁止直接還原舊庫覆蓋新交易。
