# PROTO-009 第四輪原型交付

2026-09-07；依 PROTO_ITERATION_04 v0.1.1。實作與自驗完成，待主控獨立驗收；未更改追蹤表完成狀態。

## 1. 欄位與模型

沿用 Art Design Pro Vue、Element Plus、Pinia 與原有群組原子版本，新增「值班管理」路由 `/hr/workdays`。未建立平行設定系統。

- 班別原子 `Setting.time`：分鐘精度起訖、0/1 結束日偏移、上下班卡窗口與偏移、休息時段或扣除分鐘、休息是否計工時、計算後正常分鐘、工作／休息星期、依行事曆休假旗標。
- 行事曆原子 `Setting.calendar`：公司、Asia/Taipei、日期例外類型與說明；名稱、版本、有效期間沿用 Setting。群組以 `calendarId` 引用不可變版本。
- `ExpectedWorkday`：穩定 ID、員工、工作日期、目前修訂指標。同人同日只建一個實體。
- `WorkdayRevision`：不可變 UUID、連續修訂號、前修訂、work/rest 結果、工作日期、開始／結束 ISO 瞬間、分鐘、群組／時間／行事曆／指派 ID、來源指紋、產生時間與角色。取消工作日新增 rest 修訂，保留歷史。
- 查詢日期包含迄日；版本有效期間仍為起日包含、迄日不包含。運算明確採台北 UTC+08，預期起訖畫面以 Asia/Taipei 顯示。

主要檔案：`src/types/hr.ts`、`src/api/hr/time-settings.ts`、`src/api/hr/workdays.ts`、`src/store/modules/hr.ts`。

## 2. 遷移與資料保護

schema v4 新增 expectedWorkdays、workdayRevisions、workdayClosedPeriods。既有 v1/v2/v3 載入成功才保存遷移結果；不從文字摘要猜時間，不改既有群組、指派、原始／核定出勤、正式班表及薪資快照。既有 2026 年 9 月已月結狀態映射為該月鎖定期間。

載入檢查涵蓋重複實體／員工日期、遺失 currentRevision、跨員工引用、修訂順序／前後链、孤兒修訂、來源版本、鎖定期間與未知 schema。失敗顯示資料載入受阻，禁止重新序列化覆寫原始字串；不以 reset 隱藏問題。合法資料恢復後可正常載入。

修改檔案：`src/api/hr/migration.ts`、`persistence.ts`、`effective-period.ts`、`domain.ts`、`repository.ts`、`groups.ts`、`src/mock/hr.ts`。舊 groups/account 流程保留；行事曆已被群組引用時不可停用。

## 3. 值班時間與公司行事曆操作

入口：本機 `http://127.0.0.1:5186/#/hr/workdays`，prototype 登入 Super / 123456。

1. 值班時間 → 新增時間版本 → 使用示範日班，得到 09:00–18:00、12:00–13:00 不計工時休息、480 分鐘；切換固定工作日頁籤設定週一至週五及依行事曆休假。
2. 公司行事曆 → 新增版本，填公司／名稱／摘要／期間，加入 2026-10-07 放假與 2026-10-10 指定工作日，檢查並確認發布。
3. 共用設定 → 建立群組草稿，選上述時間、行事曆與既有地點／方式／規則，檢查後發布。
4. 人員管理 → 陳品妤 → 個別指派群組並填生效日期與原因，再確認保存。

時間／行事曆皆能查看既有版本及複製新版本。錯誤時間、休息超界／重疊、重複例外與期間錯誤會阻擋發布，保留輸入並指出欄位。未勾選星期視為休息；指定工作日優先，放假只在旗標開啟時覆蓋。行事曆明示自行建立的示範資料，未載入官方假日。

UI 檔案：`src/views/hr/workdays/index.vue`、`src/views/hr/modules/hr-time-settings.vue`、`hr-calendar.vue`、`hr-groups.vue`、`hr-person-assignment.vue`；路由 `src/router/modules/hr.ts`。

## 4. 工作日預覽、保存及追溯

人員詳情有此員工預覽入口；值班管理的應出勤日頁也可個別選人，輸入整段日期自動推導。以陳品妤查 2026-10-05～11：5 個工作日各 480 分鐘，週三放假、週六指定工作、週日休息。排班制混入名單會列不適用並提供排班入口。

預覽分新增、不變、待更新、休息／放假、不適用、錯誤、已鎖定。取消與儲存確認取消皆不異動資料。同來源重跑不新增實體、修訂或稽核。已有工作改休假須明確確認「待取消應出勤」，改回工作仍沿用原實體並追加修訂；缺來源或改排班保留既有應出勤待處理，不偷偷取消。

儲存時重算來源、查詢與月結狀態，比對預覽簽章；過期或任何錯誤／锁定阻擋整批。日期／人員變更立即使舊預覽失效；重查失敗清除舊預覽。保存以新陣列完成一次提交。結果可按員工、日期、來源原因篩選，來源抽屜顯示版本、台北時間、修訂鏈與指紋。

UI 檔案：`src/views/hr/modules/hr-expected-workdays.vue`。跨日僅可預覽跨度，標示 TBD-008，不儲存為應出勤或月結來源。

## 5. 權限與未涵蓋範圍

一般人資／系統管理員可處理出勤工作日；薪資角色無此頁與寫入權限，直接路由也拒絕。原帳號管理仍僅管理員可操作，薪資授權仍獨立。以上為本機模擬，localStorage 不是正式安全或不可變儲存。

本輪尚未串接工作日到正式打卡／核定出勤／薪資計算，沒有新增後端、員工前台或正式部署。跨日歸屬、解除月結更正、法規與薪資政策仍待決策。原排班六階段、假勤流水、組織匯入、通知報表及薪資單等後續需求未縮減。本機單批最多 366 日、50 人為預覽效能限制，非業務政策。

## 6. 工程與驗收證據

最終 `pnpm run typecheck`、`pnpm run lint`、`pnpm run build` 均 exit 0；build 日誌 Vite 1m 3s。`pnpm run test:hr` 共 41/41 通過（既有 27 + 本輪 14）。第四輪隔離 Edge 8 組及第三輪回歸 6 組均通過，無 pageErrors。瀏覽器設 America/Los_Angeles 驗證台北顯示不受本機時區影響。

| 案例 | 領域與 UI 證據 |
|---|---|
| WD-01 | 週一至週五 480 分鐘、週末休息；UI 整段自動推導 |
| WD-02 | 領域測試旗標開／關；UI 週三放假 |
| WD-03 | 領域與 UI 週六指定工作日及來源 |
| WD-04 | 領域與 UI 重跑實體、修訂、稽核皆不增加 |
| WD-05 | 領域舊／新工時與群組；UI 9/14 WDWEB1、9/15 WDWEB2 |
| WD-06 | 領域缺群組、時間、行事曆／失效与混批拒絕；UI 舊摘要缺時間錯誤 |
| WD-07 | 領域鎖定／未鎖定混批原子拒絕後縮小可存；UI 9/30～10/1 全拒絕、舊快照與原始事件相等 |
| WD-08 | 領域與 UI 排班員工跳過，既有發布班表保留 |
| WD-09 | 領域時間／休息邊界、重疊、星期／行事曆驗證；UI 結束早於開始保留輸入且不保存 |
| WD-10 | 領域無異動與越權；UI 取消預覽／確認取消、薪資直連拒絕 |
| WD-11 | 領域及 UI 工作→休假→工作；UI 實體仍5筆，修訂5→6→7，重跑不變 |
| WD-12 | 領域來源／查詢／月結變更過期全拒絕；UI 日期改動清預覽、重查失敗無舊結果 |

測試程式：`scripts/hr-iteration4.test.ts`、`scripts/hr-workday-fixture.ts`、`scripts/hr-browser-iteration4.mjs`；原第一至三輪測試保留，僅調整最新 schema 斷言。package.json 的 test:hr 已納入本輪。

證據：`outputs/tests-iteration4.log`、`typecheck-iteration4.log`、`lint-iteration4.log`、`build-iteration4.log`、`browser-iteration4.log`、`browser-iteration4.json`、`browser-iteration3-regression4.log`。已目視檢查 `iteration4-trace.png`、`iteration4-locked.png`，來源抽屜與查詢表可讀。

瀏覽器測試只在隔離 context 注入遷移與損壞資料前置條件；時間、行事曆、群組、指派及工作日操作均走真實表單和確認。未重設使用者瀏覽器資料。重現先執行 dev:prototype，再設定 HR_PLAYWRIGHT_PATH 指向可用 playwright 套件，執行 `pnpm exec tsx scripts/hr-browser-iteration4.mjs`。
