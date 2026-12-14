# 第六輪原型交付：PROTO-011

版本：v0.1  
完成日期：2026-09-16  
本地入口：`http://127.0.0.1:5186/#/hr/dashboard`

## 完成內容

- 員工主檔將緊急聯絡人姓名與電話分欄，任一欄有值時共同驗證，舊的混合欄位遷移後清空。
- 員工增加任職階段與試用轉正日。載入及重新整理會按台北日期解析到期員工，自動改為正式並建立唯一的「自動轉正」系統異動。
- 移除獨立帳號選單與員工主檔帳號分頁；登入識別、狀態、合法狀態操作、一次性密碼設定及稽核移到基本資料末段。密碼值不寫入 Pinia、localStorage、列表或稽核內容，成功或失敗後皆清空輸入。
- 員工主檔增加「出勤與請假紀錄」，可按月份及班表、打卡、請假、工作日誌篩選，內容唯讀。
- 側欄分為「出勤設定」及「出勤管理」，並移除重複入口。
- 值班版本只保留一組固定休息日；工作日由其補集推導。群組版本可保存週休二日、休息日排班、最低休息日、國定假日模式、彈性分鐘、補卡上限、打卡點及工作日誌需求。
- 建立 GPS、Wi-Fi IP、Wi-Fi SSID 三種打卡點範例，新增打卡點可執行成功／失敗比對；被已發布值班引用時阻擋停用。
- 預載 14 種台灣常見假別，可啟停；既有申請及修改紀錄不會因停用刪除。
- 建立 2026 台灣行事曆示範版本，保留來源網址、匯入日、適用公司及公司例外日，畫面明示非即時同步。
- 排班支援後台草稿發布、員工提出下月多日申請、管理端必填意見審核，核准後才寫入正式班表。
- 假別審核、人工打卡、工作日誌及修改紀錄都有可操作流程；人工打卡新增獨立事件，不覆寫原始打卡。
- 共用值班版本仍須逐位員工指派，組織只作篩選，不會自動套用。

## 路由

| 功能       | 新網址                                 |
| ---------- | -------------------------------------- |
| 值班管理   | `/hr/attendance-settings/shifts`       |
| 打卡點設定 | `/hr/attendance-settings/clock-points` |
| 假別管理   | `/hr/attendance-settings/leave-types`  |
| 排班管理   | `/hr/attendance-settings/schedule`     |
| 假別審核   | `/hr/attendance/leave-review`          |
| 排班審核   | `/hr/attendance/schedule-review`       |
| 打卡明細   | `/hr/attendance/clock`                 |
| 工作日誌   | `/hr/attendance/worklogs`              |
| 修改紀錄   | `/hr/attendance/changes`               |

| 舊網址                                        | 安全導向                           |
| --------------------------------------------- | ---------------------------------- |
| `/hr/people/accounts`                         | `/hr/people/employees`             |
| `/hr/leave`                                   | `/hr/attendance/leave-review`      |
| `/hr/schedule`                                | `/hr/attendance-settings/schedule` |
| `/hr/attendance/basics`、`calendar`、`groups` | `/hr/attendance-settings/shifts`   |
| `/hr/attendance/assignments`                  | `/hr/people/employees`             |
| `/hr/attendance/workdays`                     | `/hr/attendance-settings/schedule` |
| `/hr/attendance/closing`                      | `/hr/attendance/clock`             |

## 資料遷移

- `schemaVersion` 由 5 升為 6，新增打卡點、假別、請假申請、排班申請、工作日誌與集中修改紀錄。
- 舊緊急聯絡資料拆分後保留姓名與電話，清除混合欄位；不變更原始打卡、薪資快照與既有核定結果。
- 建立一位未到轉正日及一位已到轉正日員工，後者產生可重現且冪等的系統異動。
- 新增固定週休二日、可排休息日及停用歷史值班範例，並保留版本及逐人指派模型。
- 針對早期第六版曾產生的單一無效歷史區間提供限定修復；其他不合法資料仍拒絕載入，不以 seed 覆寫。
- 同版本補丁若補上行事曆資料或修復歷史區間，序列化器會標記並持久化；一般重載保持冪等。

## 驗收操作

1. EMP-05：進入人員列表 → 員工主檔 → 基本資料，分別編輯「緊急聯絡人」與「緊急聯絡人電話」。漏填其中一欄會阻擋保存。
2. EMP-06：測試日期達試用轉正日後重載；任職階段轉為正式，任職歷史只新增一筆系統自動轉正。
3. EMP-07：以系統管理員角色進入基本資料末段的登入帳號區塊，建立／啟用帳號後輸入一次性密碼。完成後欄位清空，資料與稽核中無密碼。
4. EMP-08：員工主檔 → 出勤與請假紀錄，切換月份與紀錄類型；此分頁沒有修改核定資料的入口。
5. SET-01：出勤設定 → 值班管理 → 新增時間版本／建立群組草稿。群組檢查會驗證固定休息日、週休二日、彈性分鐘、補卡上限及至少一個打卡點。
6. SET-02：出勤設定 → 打卡點設定 → 新增打卡點，輸入 GPS、IP 或 SSID 規則後在同一視窗執行測試。
7. SET-03：出勤設定 → 假別管理，切換啟用狀態；既有請假單仍可在假別審核看到。
8. SET-04：值班管理底部可辨識年度、來源摘要、匯入日、狀態及公司例外日說明。
9. ATT-03：排班管理底部送出下月多日申請 → 排班審核填意見並核准 → 正式班表及員工個人歷程出現資料。
10. ATT-04：出勤管理 → 打卡明細 → 新增人工打卡，必填原因；新事件及修改紀錄保留操作者與時間。
11. ATT-05：工作日誌會自動選到有需求的員工並開放提交；改選沒有需求者後按鈕停用且顯示原因。
12. ATT-06：修改紀錄可依類型、員工與月份篩選，顯示前後值、原因、操作者及時間。

## 瀏覽器核對

- 值班管理可載入，顯示新的出勤設定四個子選單、值班版本、逐人指派說明、停用歷史版本及 2026 行事曆來源。
- 舊值班摘要可讀為上下班時間、正常工時及固定休息日，並標示「由舊摘要補讀」；查看或複製新版時使用相同解析結果。
- 打卡點設定顯示 GPS、Wi-Fi IP、Wi-Fi SSID 三筆資料；假別管理顯示 14 種假別。
- 排班審核顯示下月兩日申請及固定休息日衝突提示；工作日誌同時驗證可提交與不可提交狀態。
- 員工主檔顯示緊急聯絡人電話、試用轉正日、基本資料內的登入帳號，以及出勤與請假紀錄分頁；沒有獨立帳號分頁。
- 四組舊網址實測均導向新頁，沒有 404；最後一次重載沒有新增 console error 或 warning。
- 舊打卡兩種缺卡情境在重載後仍顯示 `09:02／18:05` 與 `09:00／18:01`，來源、打卡點、方式、原異常及核定歷程皆可讀；缺少裝置驗證時明示「歷史資料未記錄驗證結果」。

## 品質結果

- TypeScript：`vue-tsc --noEmit` 通過。
- ESLint：全專案 0 errors、0 warnings。
- 領域測試：68/68 通過，包含既有 57 項與第六輪 11 項。
- Production build：Vite 7.1.7，3315 modules transformed，建置成功。

## 主要修改檔案

- `src/types/hr.ts`
- `src/mock/hr.ts`
- `src/api/hr/proto11.ts`
- `src/api/hr/migration.ts`
- `src/api/hr/persistence.ts`
- `src/api/hr/groups.ts`
- `src/api/hr/permissions.ts`
- `src/store/modules/hr.ts`
- `src/utils/storage/storage-key-manager.ts`
- `src/router/modules/hr.ts`
- `src/views/hr/attendance-settings/index.vue`
- `src/views/hr/attendance-management/index.vue`
- `src/views/hr/employee-profile/index.vue`
- `src/views/hr/employees/index.vue`
- `src/views/hr/modules/hr-person-account.vue`
- `src/views/hr/modules/hr-time-settings.vue`
- `src/views/hr/modules/hr-groups.vue`
- `src/views/hr/schedule/index.vue`
- `src/views/hr/legacy-redirect/index.vue`
- `scripts/hr-iteration6.test.ts`

## 法規假設

本原型只保存規則欄位與非薪資結算預覽。假別、休息日、國定假日及工資的正式適用性，需在正式開發前依當年度規範由人資／法務確認。台灣行事曆初始來源為行政院人事行政總處辦公日曆表，並不代表所有民營事業必然採用相同休假結果。
