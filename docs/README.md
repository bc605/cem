# 內務系統規格中心

## 第一個可使用版本 v0.5.2

[可使用版規格](spec/INTERNAL_CRM_USABLE_RELEASE_v0.5.md) 定義第一個試行版本：打卡、人事、簡易記帳、內部員工前台。以下 v0.4 保留作歷史與後續完整範圍；首版發布與驗收以可使用版的範圍及門檻為準。

## 管理員後台 v0.4 定稿

2026-12-14 已核定第一期功能規格。[第一階段開發與驗證](tasks/INTERNAL_CRM_PHASE1_v0.4.md)涵蓋共用基礎、管理員與新版選單。第一期涵蓋管理員後台，員工前台設計與員工 API 留第二期。

| 閱讀順序 | 文件 | 內容 |
|---|---|---|
| 1 | [總後台規格](spec/INTERNAL_CRM_ADMIN_SPEC_v0.4.md) | 選單、出勤 A01–A09、薪資、權限、驗收資料 |
| 2 | [逐頁欄位及流程](spec/INTERNAL_CRM_PAGE_MATRIX_v0.4.md) | 36 頁及主要內頁、登入、拒絕情境 |
| 3 | [財務詳規](spec/INTERNAL_CRM_FINANCE_SPEC_v0.4.md) | 財務 B01–B15、請款收支、戶頭互轉、四表與算例 |
| 4 | [例外情境及權限](spec/INTERNAL_CRM_BOUNDARY_REVIEW_v0.4.md) | 資料關聯、調動、定位、跨部門正反案例 |
| 5 | [定稿核對報告](spec/INTERNAL_CRM_SPEC_REVIEW_v0.4.md) | 24 項決議對照、心智圖覆蓋範圍、已解衝突及程式差距 |

## 後台技術設計 v0.4

依上列正式功能規格編製。技術文件描述完整目標，實作進度請見第一階段紀錄。

| 文件 | 內容 |
|---|---|
| [技術架構](backend/INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.4.md) | 模組責任、授權、交易、排程與失敗處理 |
| [資料庫關聯](backend/INTERNAL_CRM_DATABASE_RELATIONS_v0.4.md) | 關聯圖、鍵值、版本、歷史保留及切換 |
| [管理員 API](backend/INTERNAL_CRM_ADMIN_API_SPEC_v0.4.md) | 36 頁對照、輸入輸出、狀態、重送及拒絕條件 |
| [現有程式盤點](backend/INTERNAL_CRM_CODE_INVENTORY_v0.4.md) | 保留、修改、移除、新增與驗收順序 |

## 補充與歷史文件

同版定稿優先。HR 舊稿僅補充未衝突的細則。保留 v0.3、v0.2 技術文件及開發手冊供對照，原型及舊驗收紀錄不能替代新版驗收。[前次基線校訂](spec/INTERNAL_CRM_BASELINE_ALIGNMENT_v0.2.md)及檔名含 DRAFT 的討論版本均為歷史資料。

| 文件 | 用途 | 現行版本 |
|---|---|---|
| `spec/PROJECT_SPEC_v0.4.md` | 仍有效的 HR 業務細則；範圍及規則依總後台 v0.4 | v0.4 HR 補充規格 |
| `spec/EMPLOYEE_PORTAL_SPEC_v1.1.md` | 員工前台畫面與狀態補充；業務規則以主規格為準 | v1.1 草案 |
| `spec/INTERNAL_CRM_ADMIN_SPEC_v0.3.md` | 和光工作台總後台逐頁規格、現況差異及自主驗收 | v0.3 歷史基準 |
| [總後台 UI 固定規範](design/ADMIN_UI_STANDARD.md) | 側欄尺寸、共用元件、查詢表格排列與本機預填限制 | 共用 UI 基準 |
| `spec/INTERNAL_CRM_ADMIN_FUNCTIONAL_SPEC_v0.2.md` | 前版後台功能規格與歷史對照 | v0.2 前版 |
| `backend/INTERNAL_CRM_ADMIN_TECHNICAL_SPEC_v0.2.md` | 和光工作台後台技術規格，含路由、API、權限與資料模型 | v0.2 開發草案 |
| `backend/INTERNAL_CRM_SYSTEM_ARCHITECTURE_v0.2.md` | 和光工作台整體架構、資料流、部署及實作依賴 | v0.2 架構草案 |
| `spec/CROSS_SURFACE_MATRIX_v0.4.md` | 前版 E2E-01～08 的後台、前台與證據核對表 | 待逐項實測 |
| `WORK_TRACKER.md` | 需求、角色、里程碑、依賴、成果與驗收狀態 | 持續更新 |
| `tasks/INTERNAL_CRM_DEVELOPMENT_AND_ACCEPTANCE.md` | 舊技術導正、模組自驗、通過後續做與整合驗收 | 舊版執行手冊，不能啟動新版開發 |
| `CHANGELOG.md` | 規格與範圍變更記錄 | 持續更新 |
| `DECISIONS.md` | 已確認決策與待確認問題 | 持續更新 |
| `spec/PHASE1_REQUIREMENTS_TRACEABILITY_v0.1.md` | 原始需求及情境覆蓋；含舊選班詞，待依 v0.4 重建 | 歷史對照，非現行基線 |
| `spec/SPEC_QUALITY_REVIEW_v0.1.md` | 合理性、遺漏、操作預設 | v0.2 |
| `tasks/PROTO_ITERATION_03.md` | 群組、指派、帳號與驗收案例 | v0.3.1 |
| `tasks/PROTO_ITERATION_04.md` | 值班時間、行事曆與非排班工作日；第三輪驗收後啟動 | v0.1 |

`spec/PROJECT_SPEC_v0.2.md`、`spec/SMALL_HRM_SPEC_v0.1.md` 及 `spec/EMPLOYEE_PORTAL_SPEC_v1.0.md` 保留為歷史版本，不與 v0.4 並行。第六輪任務文件與歷次驗收紀錄提供需求來源與證據，但其舊「選班／申請班別」敘述不覆蓋 v0.4 的逐日排休定義。v0.4 整合不代表原型或設計已通過驗收，也不啟動正式開發。

## 狀態定義

- 未開始：尚未投入工作。
- 進行中：已有可驗證的執行活動。
- 待確認：已產出方案或成果，等待使用者決策。
- 受阻：依賴或必要輸入缺失，無法繼續。
- 待驗收：角色已交付，主對話尚未逐項核對。
- 已完成：主對話已依驗收條件查驗，不能只憑口頭回報。

## 變更流程

1. 依 DEC-016／017 分級：一般產品細節由主對話採合理預設；核心業務、敏感權限、費用及明顯擴大範圍才標記待使用者確認。
2. 說明建議、原因、影響範圍與受影響角色。
3. 一般預設直接更新對應規格與 `CHANGELOG.md`；重大決策待使用者確認後生效。
4. 同步通知所有受影響角色，更新 `WORK_TRACKER.md`。
5. 角色調整成果後，由主對話重新驗收。
