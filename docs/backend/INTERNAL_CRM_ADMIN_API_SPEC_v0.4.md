# 和光工作台｜管理員 API 規格 v0.4

2026-12-14 · 目標契約，未部署 · [架構](INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.4.md) · [資料關聯](INTERNAL_CRM_DATABASE_RELATIONS_v0.4.md) · [現況差異](INTERNAL_CRM_CODE_INVENTORY_v0.4.md)

## 1. 路徑與共用契約

- 建議新契約基底 `/api/v2/admin`，下表均省略基底。v0.4 是產品版號。現有 `/api/v1/admin` 的請款狀態、員工鍵、金額型別及回應不相容，因此另定路徑，內部服務共用。切換後舊入口不得繞過新授權或繼續寫同一資料。第二期員工 API 不在本文件。
- `POST /session/login` 收 login、password，成功設定既有 `__Host-crm_admin` 會話 Cookie（Secure、HttpOnly、SameSite=Strict、Path=/），不回密碼或會話值。`GET /session` 回管理員識別、有效動作和範圍摘要、權限版本、可用頁面。`POST /session/logout` 註銷並清 Cookie。異動沿用 `X-HR-Request: 1`。登入失敗使用一致訊息。
- JSON 鍵用 camelCase。ID、工號、幣碼及十進位金額／匯率以字串傳輸，筆數和分鐘用整數，日期 YYYY-MM-DD，月份 YYYY-MM，時間含時區。空值 null，PATCH 省略欄位表示不變。拒收未定義寫入欄位及伺服器專屬欄位。狀態、公司歸屬、操作者、總額與可執行動作由後端核對。
- 清單通用 page=1、pageSize=25，1–100，另依頁面接受 companyId、departmentId、teamId、employeeId、keyword、status、from、to、month 和白名單排序，最後以 id 穩定排序。欄位、查詢條件和操作以[逐頁表](../spec/INTERNAL_CRM_PAGE_MATRIX_v0.4.md)為契約的一部分。範圍過濾先於 total、totals 及分頁。跨公司選人顯示公司和工號，送 employeeId。
- 回應 200，新增 201，背景工作 202 帶 jobId。一般成功為 `{data, requestId}`，清單 data 為 `{items, page, pageSize, total, totals?}`。單筆含 id、version、allowedActions。無權欄位省略，缺值與 0 分開。檔案回二進位、檔名、媒體類型及請求識別，敏感資料禁止快取。
- 異動帶 expectedVersion（新增除外），批次逐項帶 id 和版本。會改變金額、額度、流程、憑證、發布狀態或產檔的命令帶 `Idempotency-Key`。同帳號同動作同鍵同內容重送，重驗權後回原結果引用。不同內容回 409。不同鍵仍受業務唯一鍵及狀態鎖限制。純預覽不寫入，提交重驗版本、授權、戶頭與匯率。批次先驗整份範圍，禁止靜默跳過越權項。銀行回執按明細分別回結果。
- `GET /jobs/:id` 讀任務狀態、進度、失敗摘要及結果引用。`GET /files/:id` 重新驗來源單、檔案用途與下載權。`POST /files` 以 multipart 傳 file、purpose、parentId 或草稿識別，先驗父資源或建單權，回 fileId。提交時再驗歸屬及用途，孤立檔到期清理。網址附件只接收 http/https，檔案校驗類型與大小。銀行原檔及定位匯出只走專用授權。
- `GET /options/:kind` 僅回該操作可選的 id 與標籤及必要欄位，傳 purpose 和父層識別。支援組織、員工、專案、客戶、戶頭、科目、幣別、群組與已發布制度。只具戶頭使用權者看不到餘額。選項可見仍需在送出時再次驗證。

| HTTP | code 範例 | 用戶端處理 |
|---|---|---|
| 400／422 | INVALID_INPUT、INVALID_SCALE、ALLOCATION_MISMATCH、RATE_REQUIRED、BLOCKING_ISSUES | 依 fields 標示錯誤，補齊再送 |
| 401／403／404 | SESSION_EXPIRED、ACTION_DENIED、NOT_FOUND | 失效回登入，無動作拒絕，無可見範圍的單一資源與不存在同樣回 404 |
| 409 | VERSION_CONFLICT、DUPLICATE_NUMBER、STATE_CONFLICT、IDEMPOTENCY_CONFLICT、PAYMENT_UNCERTAIN、BANK_LOCKED | 重讀、核對，禁止自動換鍵重付 |
| 500／503 | INTERNAL_ERROR、TEMPORARILY_UNAVAILABLE | 顯示 requestId，交易結果不明先查原命令，避免重複操作 |

錯誤格式範例（不回 SQL、堆疊、他部門名稱或帳號細節）

```json
{"code":"RATE_REQUIRED","message":"請先填寫此單的應付匯率","fields":[{"path":"payableRate","code":"REQUIRED"}],"requestId":"req-001"}
```

## 2. 36 頁對照

以下用簡寫節省重複路徑。R(x) 代表 GET /x、GET /x/:id，M(x) 代表 R(x) 加上 POST /x、PATCH /x/:id。狀態動作 `x → a,b` 表示各自 POST /x/:id/a、POST /x/:id/b，無通用任意改狀態入口。大括號逐一展開。權限按[總規格 `3.3](../spec/INTERNAL_CRM_ADMIN_SPEC_v0.4.md)分開，表內並列的各動作仍需逐項授予。表中 A、B 為頁碼，決議另標「出勤」「財務」。

| 頁碼與名稱 | 目標方法及相對路徑 | 主要資料、判權或限制 |
|---|---|---|
| D01 儀表板 | GET /workspace | 人數、異常、待審、已收付、待付，各卡用來源權限並帶下鑽條件 |
| H01 人事首頁 | GET /dashboard/{summary,payroll,todos,calendar,options} | 人事、薪資摘要、待辦、日曆各自查詢 |
| H02 公司管理 | M(hr/companies)，hr/companies → enable,disable | 公司建立另授，停用查有效下層及任職 |
| H03 部門管理 | M(hr/departments)，hr/departments → move/preview,move,enable,disable | parentId 可空。先以 expectedVersion 與 parentId 預覽下層部門、授權範圍內的主辦請款筆數與權限增減帳號數。確認時帶 previewToken、異動原因與相同版本，重新驗證新舊範圍和循環，影響變動回 409 |
| H04 組別管理 | M(hr/teams)，hr/teams → enable,disable | departmentId 必填，組長取有效任職 |
| H05 職務管理 | M(hr/positions)，hr/positions → enable,disable | 共用職務維護獨立，引用數依權限 |
| H06 組織架構圖 | GET /hr/organization | asOf、部門樹及人數，名單另驗 H07 |
| H07 人員列表 | M(hr/employees)，主檔子資源見 `3 | 建檔、基本資料、員工登入、敏感欄位、附件、投保和出勤指派分權 |
| H08 打卡紀錄 | GET /hr/records/clock，POST /hr/clock/{sync,manual,export,location-export}，hr/corrections → approve,reject，GET /hr/corrections | 月表、日詳情、同步、補登、補卡審核及例外、定位各驗權 |
| H09 請假紀錄 | GET /hr/records/leave-records，POST /hr/leaves，hr/leaves → submit,approve,reject,revoke，POST /hr/leaves/export | 月曆、明細、時數，代建、審核、撤銷、匯出分開 |
| H10 工作日誌 | R(hr/records/worklogs)，POST /hr/worklogs，hr/worklogs → return，POST /hr/worklogs/export | 日誌代填須原因，附件沿用父單範圍 |
| H11 任職異動 | R(hr/employment-changes)，POST /hr/employment-changes/preview，POST /hr/employment-changes | 預覽任職、待審、帳號及公告影響，核對新舊雙方權限 |
| H12 排班審核 | R(hr/rest-requests)，hr/rest-requests → approve,reject | 辦理部門審核，核准待發布 |
| H13 打卡點設定 | M(hr/attendance/points)，hr/attendance/points → test,publish,revise,disable | 經緯度、半徑、IP、Wi-Fi，測試不生成卡 |
| H14 值班管理 | M(hr/attendance/duties)，hr/attendance/duties → publish,revise,disable | 班段、彈性、應休、假日另計、補卡上限、日誌 |
| H15 假別管理 | M(hr/attendance/{leaves,leave-groups})，hr/attendance/{leaves,leave-groups} → publish,revise,disable | 假別版與群組版分開，員工僅選群組 |
| H16 特休管理 | M(hr/attendance/annual-policies)，hr/attendance/annual-policies → preview,publish,revise,disable，GET /hr/leave-expiries，hr/leave-expiries → decide | 含假別與特休到期清單，核定折薪需另權 |
| H17 排班管理 | GET /hr/schedule-days，POST /hr/schedule-days/{draft,remove-draft,preview,publish} | 草稿不影響正式班表，發布另授 |
| H18 薪資作業 | GET /payroll/{month,layout,publication}，POST /payroll/{run,preview,recalculate,confirm,publication} | 全篩選總額、例外、差異、試算、確認、公開日分權 |
| H19 薪資紀錄 | R(payroll/records)，POST /payroll/{reopen,corrections,spreadsheet-export,bank-export,receipt,cash-receipt,publish}，GET /payroll/batches，GET /payroll/batches/:id/file | 只列確認快照，重開、跨期、匯表、銀行匯出、取原檔、給付及發布分離 |
| F01 財務首頁 | GET /finance/summary | 按公司期間部門幣別回已收付、淨額、待審、待付及授權餘額 |
| F02 戶頭管理 | M(finance/accounts)，finance/accounts → enable,disable,adjust，GET /finance/accounts/:id/movements，R(finance/transfers)，POST /finance/transfers/{preview,register} | 戶頭使用、完整流水、完整餘額、管理、互轉及匯率內頁分開 |
| F03 科目管理 | M(finance/subjects)，finance/subjects → enable,disable | 上層、方向、分類、末級。報表對照另授 |
| F04 請款管理 | M(finance/claims)，finance/claims → submit,withdraw,return,void,approve,revoke-approval,payable-rate,change-account,pay,verify-payment，R(finance/legacy-claims) | 非員工單。歷史只讀，參與部門整單查看，主辦部門審核 |
| F05 收支管理 | R(finance/cash-records)，POST /finance/cash-records/{direct,petty-cash,refund-preview,refund}，finance/cash-records → amend,reclassify,reverse，GET /finance/payables | 實收付、零用金、退款、摘要、分類與分攤更正、沖正及截止日應付 |
| F06 財報管理 | GET /finance/reports/{cashbook,balance-sheet,profit-loss,cash-flow}，POST /finance/reports/{cashbook,balance-sheet,profit-loss,cash-flow}/export | 每表查看、匯出各驗權。資產負債、現金流量另須完整帳本 |
| B01 專案管理 | M(projects)，projects → disable，GET /projects/:id/relations | 限部門，關聯單逐筆再驗 |
| B02 客戶管理 | M(customers)，customers → disable，GET /customers/:id/projects | 客戶所屬部門查閱及選用，不能由跨部門單展開 |
| S01 公告管理 | M(office/announcements)，office/announcements → publish,revise,withdraw，GET /office/announcements/:id/replies | 版本受眾、簽收名單和計數分權 |
| S02 員工守則 | M(office/handbooks)，office/handbooks → preview,publish,revise,disable | 查重疊及漏配，版本及有效受眾 |
| S03 行事曆管理 | M(office/calendar)，office/calendar → cancel，GET /hr/attendance/holidays/:year | 活動受眾及共用假日來源 |
| S04 通知設定 | M(office/notice-rules)，office/notice-rules → enable,disable，GET /office/deliveries，office/deliveries → retry | 僅重試失敗交付，不重跑來源 |
| S05 意見箱管理 | R(office/feedback)，office/feedback → accept,reply,close | 受理、回覆及結案。匿名時不回身分或可還原的檔案資訊 |
| A01 角色管理 | GET /permissions/catalog，M(permission-groups)，permission-groups → copy,preview,enable,disable | 動作清單、指派及影響預覽，禁止擴權 |
| A02 帳號管理 | M(users)，users → enable,disable,reset-password,preview，M(users/:userId/group-assignments)，users/:userId/group-assignments → revoke | 管理員與員工帳號分離，可空連結，一對一。指派獨立授權 |
| A03 操作日誌 | R(audit-events)，POST /audit-events/export | 期間、來源、操作者、結果、單號與遮蔽摘要，只讀及另授匯出 |

## 3. 主檔與工作日契約

| 請求 | 輸入及輸出規則 |
|---|---|
| POST /hr/employees | employeeNo、name、loginEmail、initialPassword、companyId、departmentId、hireDate、任職欄位及選填 teamId、positionId、managerId、nickname、試用與聯絡資料。驗建檔與開通資格、同公司工號、信箱、隸屬、主管及緊急聯絡欄位成對。回 employeeId、employeeNo、credentialStatus。失敗全部回滾 |
| POST /hr/employees/:id/credentials/{enable,disable,reset-password} | 帳號管理動作分權，重設傳 initialPassword，舊會話失效。任職欄位改動由 H11 建生效版本，禁止直接改歷史 |
| GET /hr/employees/:id/{compensation,compensation/history,slips,attachments} | asOf 或 month。薪資投保、發布單與附件各驗權。薪資單 view=current 或 history，未發布不得從此入口繞過 |
| POST /hr/employees/:id/{compensation/estimate,compensation/versions,attachments} | 投保試算只回明細及來源，儲存需 effectiveFrom、薪資、保險、費率、給付方式、必要銀行資料及原因。混合必填固定額。附件提交 fileId、用途，讀取走受控下載 |
| GET /hr/employees/:id/{attendance,attendance/history}，POST /hr/employees/:id/attendance/versions | asOf 讀取，保存 effectiveFrom、pointVersionIds、leaveGroupVersionIds、annualRuleVersionId、dutyVersionId、dutyEnd、isRemote、remoteTo、reason。遠端沿用共同生效日 effectiveFrom，迄日含當日，空白至下個適用版本，與值班迄日獨立。有效遠端可不選打卡點。檢查群組與制度有效性，不接受個別假別代替群組 |
| GET /hr/records/{clock,leave-records} | view=month 或 detail，請假另支援 hours。月表回員工、工作日、假日、核准假別、待審標記、異常狀態及統計。點日另傳 employeeId、workDate 取當日所有時段、實際打卡及判斷依據。主檔與獨立頁共用 |
| GET /hr/punches/:id/location，POST /hr/punches/:id/review，POST /hr/attendance-days/:id/review | 定位需出勤範圍及定位查看權，查閱只留事件識別、操作者及時間，滿一年不可讀。定位匯出再驗專權，下載用 GET /hr/clock/location-exports/:id/file 再驗到期時間。核對傳 resolution、reason、來源版，日衝突與定位異常各驗對應權限 |
| POST /hr/employment-changes | employeeId、kind、effectiveFrom、target、reason、expectedVersion。跨公司傳目標公司、部門及工號。回 changeId、effectiveFrom、status、impact。相同人同日同欄衝突拒絕，交接規則見[架構 `4](INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.4.md) |

**出勤 A01–A09 的服務判定**

- A01、A02　順延為晚到分鐘與已啟用彈性上限的較小值，遲到只算超額。sync 收員工範圍及月份，回新增、變更、未變與待核對數，不接打卡機檔案。重算不覆蓋人工核定及已確認薪資。
- A03、A04　有效 GPS、IP 任一通過。Wi-Fi 僅設定及測試。非遠端不符拒絕並提示補卡。依上班日判定整班遠端，免比對點，定位失敗保留原時間，不阻擋下班。到期無點提醒人事。
- A05–A07　補卡按上班月核准次數計，超額送件可受理，核准需例外權與理由。排班預覽回 requiredDays、scheduledDays、remainingDays、holidays、conflicts，國定假日依制度另計或已含。核假只扣重疊應出勤分鐘，扣除休息。改班影響已核假時保留原決定，交人事核對。
- A08、A09　到期核定回 disposition、balance、targetPeriod，折薪須確認。日誌回 workDate、submittedAt、dueAt、late、editable、returned、attachments。可補交，逾次一工作日標記逾期，已交跨工作日須退回才可改。

## 4. 薪資命令與給付狀態

- month 收 companyId、month 和頁面篩選，回整份授權篩選結果的 companyCost、netPay，明細提供各欄來源、版本及 issues。preview、recalculate 收 lineId、overrides、reason、expectedVersion，預覽回差額，保存回 revision。confirm 收同公司同月的 lines，每行含 id、expectedVersion、必要的核定 transferAmount 和 cashAmount，回 snapshotIds。跨公司轉任當月兩家公司逐張核定，兩額皆非負，合計等於該張正實發額。其餘混合薪資轉帳取固定額與正實發較小值，餘額現金。負額待核。
- bank-export 收 companyId、month、snapshotIds，只接收同公司當期已確認、未鎖定的可轉帳項。回 batchId、行數、總額及產檔狀態。原檔下載只讀同批次。receipt 收 batchId、逐筆 transferId、result、occurredAt、reference。確認入帳 paid 鎖定，銀行確認退件 returned 才能解鎖，unknown 留待人工核對。cash-receipt 以 cashItemId、paidAt、amount、reference 登記，成功才列給付。
- reopen 收 snapshotId、reason，逐筆先驗回執，再回可重算項目及鎖定金額。僅下載未送、結果未知或口頭退件都不解除銀行限制。同批其他明細不連動。舊確認版停用，已付不可逆寫。corrections 收來源版、來源事件、目標薪期、帶符號金額及理由，回未處理差額。已付 42,000、更正應領 40,000 時，當期餘款 0、跨期扣回 2,000。已匯出未決項禁止重開重匯。
- publication 設公司公開日，publish 驗已足額給付、已達公開日、版號及發布權。薪資與收支不自動連寫。

## 5. 財務命令及狀態

### 5.1 戶頭、匯率、互轉（財務 B01–B06）

- M(finance/currencies)，POST /finance/currencies/:id/{enable,disable}，GET /finance/rates，POST /finance/rates，GET /finance/rates/history。各分頁獨立授權。傳 companyId、code、name、scale 或 currency、twdPerUnit、effectiveFrom、reason、expectedVersion。TWD 基準 1 不可停用。幣別可含 USDT。依[財務詳規](../spec/INTERNAL_CRM_FINANCE_SPEC_v0.4.md)精度驗證，參考換台缺值回 null 和未換算戶數，交易付款另驗。
- 建戶傳 companyId、name、type、currency、departmentIds、custodian、activeFrom、openingBalance、note。停用重查正負非零餘額、待付及未結交易。額度無自動上限或負餘額阻擋。
- transfers/preview 與 register 傳 fromAccountId、toAccountId、debitDate、creditDate、fromAmount、toAmount、兩側換台依據、憑證及選填 fee（accountId、amount、date、subjectId、departmentId、換台依據）。預覽回兩腿、成交比、在途期間、費用及版本。同幣等額，含台幣時成交比為台幣本金除外幣本金，雙外幣為轉入除轉出。不得用顯示匯率反推實際本金。轉入戶已扣費時先還原本金。入帳日不得早於扣款日，缺參考價可手填兩側本金，確認前補齊換台依據。兩側完成才一次登錄，回 transferId、movementIds、feeRecordId。任一戶頭未授權或跨公司整筆拒絕。
- 一般換台先取全單四捨五入至元，各行取整後依未取整餘數由大至小補差，同餘數依行序。退款的原幣分攤另依 `5.3。

### 5.2 非員工請款（財務 B07–B10）

新增單範例。公司由主辦部門解析，經辦人由會話取得，受款人限非員工。不同收款人、幣別或付款戶分單。

```json
{
  "sponsorDepartmentId":"dept-a","applicant":"經辦甲","payee":{"type":"external","name":"範例供應商"},
  "expenseDate":"2026-11-30","attributionMonth":"2026-11","currency":"USD",
  "lines":[{"subjectId":"expense-001","summary":"辦公用品","amount":"100.00",
    "allocations":[{"departmentId":"dept-a","amount":"60.00"},{"departmentId":"dept-b","amount":"40.00"}]}],
  "evidenceIds":[]
}
```

| 當前 | 命令及必要內容 | 成功結果與限制 |
|---|---|---|
| draft 或 returned | PATCH 明細、submit 或 void | 送 pending 或作廢 voided。可無憑證，行額及分攤須平，跨部門須逐部有分攤權。修改歸屬月記原因 |
| pending | withdraw、return(reason)、approve(plannedAccountId 可空) | 撤回 draft、退補 returned 或核准 approved 並建立 unpaid 應付。只驗主辦審核權，允許自審。零用金由審核人指定 |
| approved 且 unpaid | payable-rate(rate, reason)、change-account(accountId, reason)、revoke-approval(reason) | 外幣逐單手填應付價。改同公司同幣一般銀行戶留痕。改用零用金或改金額、受款人、幣別、分攤先撤准取消應付，回草稿重審 |
| approved 且 unpaid | pay(paymentRef, accountId, paidOn, result, rateVersion 或 actualRate 及手填原因) | 實付權及戶頭使用權。幣別一致、核准原幣全額一次。成功 paid 回 paymentId、cashRecordId、movementId、payableTwd、paidTwd、fxDifference。失敗仍 unpaid，未明 checking |
| checking | verify-payment(paymentRef, result, evidence, reason) | 禁止新付、改戶或撤准。核對已付沿用原識別及實付資料補登一次，確定未付回 unpaid |
| paid | 只可關聯退款、錯帳更正或另建請款 | 不重付。退後再付須另建 relatedClaimId 指向原單並重新送審 |

外幣可先核准，未填逐單應付價僅原幣列應付，登記實付前必須補齊。實付用收付日有效價或附理由手填成交價。例如 USD 100 應付 32、實付 33，回應付 3,200、實付 3,300、差額 100 待人工核對。逾時先查原單及 paymentRef，未明結果禁用新付款識別重試。

### 5.3 收支、退款與財報（財務 B11–B15）

- direct、petty-cash 傳方向、實際日期、歸屬月、戶頭、金額、匯率依據、摘要、科目、分攤、憑證及來源。零用金限有權者自行判斷非員工日常費用，禁止繞道員工報銷或重登已付請款。amend 僅摘要，reclassify 驗原及新範圍，reverse 留原單和原因，再關聯正確登錄。歷史補登依交易日重算。
- refund-preview、refund 傳 originalRecordId、originalCurrencyAmount、receivedAmount、receivedCurrency、accountId、receivedOn、匯率依據。預覽回原分攤、累計、上限及本次按原比例逐行獨立四捨五入結果。送出帶 allocations、版本及必要尾差理由。每行可為零，合計須平，不超原行或原單。實收只動一次，異幣另列匯差。
- 財報內頁 GET、POST /finance/reports/{openings,mappings,adjustments,closing-rates}，GET /finance/reports/runs/:id。設定依公司、月份、幣別與來源版本分權留版。期末價及帳面差額須由財務決定是否另作調整，保存選擇、原因及科目，不自動入損益。
- 四表查詢傳 companyId、period 或 asOf、適用 departmentIds 及幣別，回 scope、asOf、isTrial、issues、totals、rows、sourceVersions。匯出依同條件及來源版本重驗，保存結果可按 runId 查閱。收支表及 Excel 收左支右各列日期、科目、摘要、部門、專案、帳戶、金額、月份、憑證、匯率、換台，收入正、支出負只套一次。核准未付另列，互轉本金排除外部收支。期初不重計，缺項或不平衡畫面及匯出同標試算。

## 6. 業務、系統與帳號補充契約

- 專案傳識別碼、名稱、部門、選填 customerId、備註，客戶傳名稱、類型、所屬部門、聯絡人及方式。更改部門驗目的範圍，停用後不供新選，歷史保留。
- 公告和守則傳標題、內容或檔案、受眾及起迄。公告另傳 requiresReply，每版回覆一句或「收到」計一次，已讀不算回覆。只提供管理端查詢。守則同日重疊阻擋發布，漏配不阻擋到職。意見箱回覆傳 message，匿名案件只回案號、時間、內容、狀態與去識別歷程。
- 權限群組傳 name、description、actionCodes、reason。指派傳 groupId、companyId、scopeType、departments（departmentId、includeDescendants）。preview 回變動前後有效動作及受影響帳號，提交再驗每筆委派上限。帳號傳 login、displayName、initialPassword、employeeId 可空。停用或撤權後舊表單重新驗權。日誌匯出與查看使用相同遮蔽規則。

## 7. 現行路由與目標切換對照

下表左欄省略 /api/v1/admin，右欄省略 /api/v2/admin。只列有代表性的整合點。完成新版驗收後才停舊入口，禁止新舊各寫一次。狀態變更不得以 HTTP 轉址重播。

| 現行入口 | 目標入口 | 轉換重點 |
|---|---|---|
| /session、/users/:id/access、/permission-groups | /session、/users/:id/{enable,disable,reset-password}、/permission-groups | 保留會話機制，重算細分動作，不能沿用已撤權的舊快取 |
| /dashboard/:part | /workspace、/dashboard/{summary,payroll,todos,calendar} | 首頁與人事首頁分離，移除未授權卡片資料 |
| /hr/organization/:kind、/hr/employees/:id | /hr/{companies,departments,teams}、/hr/employees/:id | 拆資源與動作，主檔用穩定內碼，顯示另取公司、工號 |
| /hr/attendance/employee-access、/hr/attendance/settings | /hr/employees/:id/attendance/versions、/hr/attendance/{points,duties,leaves,leave-groups} | 指派共同生效，舊版個別假別不得直接當群組 |
| /hr/records/:kind/:id/decision | /hr/{corrections,leaves,rest-requests}/:id/動作、/hr/schedule-days/publish | 拆審核、例外、撤銷與發布權。移交後重新判斷辦理部門 |
| /payroll/settle、/payroll/export、/payroll/file/:id | /payroll/confirm、/payroll/{spreadsheet-export,bank-export}、/payroll/batches/:id/file | 快照、試算表、銀行檔及下載原檔分開，轉換批次明細鍵 |
| /expense-claims、/expense-claims/:id/post、/expense-claims/:id/pay | /finance/legacy-claims、/finance/claims | 舊識別限歷史查閱。新單核准寫應付，不呼叫舊過帳，登記實付一次 |
| /bank-accounts、/account-transfers、/book-subjects、/finance-reports | /finance/{accounts,transfers,subjects,reports} | 幣別及金額精度調整，雙日期互轉，按表授權。舊對帳不接入新付款 |
| /projects、/customers、/crm-options | /projects、/customers、/options/:kind | 主檔與選項均補所屬部門限制 |
| /office-documents、/office-calendar、/office-notices、/office-feedback、/office-activity | /office/{announcements,handbooks,calendar,notice-rules,deliveries,feedback}、/audit-events | 每版回覆、受眾、匿名、日誌及匯出各自檢查 |
