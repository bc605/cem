# 員工 UI 交付首輪複驗（2026-09-17）

## r3 UI-R04 定點複驗：通過

主對話以新版 `review.html?v=20260917r3#R06` 實點送出至 R07，逐項目視比對。

1. R06 送出前：已完成工作、遇到問題、下一步、附件名稱與大小皆清楚呈現。
2. R07 失敗後：三欄文字逐字相同；附件仍為「盤點照片.jpg」、1.8 MB，只有狀態改為已保留，符合設計要求。

UI-R04 關閉。此結論僅限圖像設計與熱點跳轉，不等同真實儲存驗證或整體出勤驗收；其餘待驗項目維持不變。

![r3 送出前](../../outputs/attendance-audit-2026-09-17/ui-recheck/r3-01-before.png)

![r3 失敗後](../../outputs/attendance-audit-2026-09-17/ui-recheck/r3-02-after.png)

## r2 複驗追加

以 `review.html?v=20260917r2#H01` 全新分頁實查；以下為局部通過，未覆蓋其餘頁面或正式持久化。

1. H01：已顯示「工作日誌」，原舊詞問題在此頁修正。
2. H06：已恢復下班打卡及三項狀態，排休為獨立入口。
3. H06→S01：已選 5／尚缺 3 一致。
4. S01 清除→S06：選取歸零、顯示尚缺 8 天，沒有送出熱點；局部通過。
5. H06→C04→H07：下班確認可到已保存 16:31、日誌待補。
6. H07→R06→R07→R08：日誌編輯、失敗、重試成功可走通，下班保存與排休草稿 5 天獨立呈現。

新問題 UI-R04：R06 的「完成辦公用品盤點，送出採購申請。」在 R07 失敗後變成「完成辦公用品盤點與採購申請。」；展示保留輸入時應逐字一致。已退回 UI 角色修正，不需重做版面。排班未上班入口、排休足額與審核分支、其他 B/L/W 頁仍待續驗。

本輪證據位於同截圖目錄的 `r2-01-fixed.png` 至 `r2-09-log-success.png`。

![r2 首頁文案](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-01-fixed.png)

![r2 排班打卡入口](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-02-scheduled.png)

![r2 五天草稿](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-03-partial.png)

![r2 清除後](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-04-cleared.png)

![r2 下班確認](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-05-confirm.png)

![r2 下班已保存](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-06-clocked-out.png)

![r2 日誌輸入](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-07-log.png)

![r2 失敗後文字改變](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-08-log-failed.png)

![r2 重試成功](../../outputs/attendance-audit-2026-09-17/ui-recheck/r2-09-log-success.png)

## 首輪紀錄（保留追溯）

範圍：8765/review.html 的 H01、H06、S01；全新 IAB 分頁實際操作。結論：局部符合，整批未通過，已退回 UI/UX 選手修正。這是設計流程驗收，不要求真實後端資料服務，也不代表後台「是否為排班」已完成。

## 走查與結果

1. H01 非排班首頁：未顯示排休入口，符合；打卡狀態列仍使用「日報」，不符合統一為「工作日誌」的要求。
2. H06 排班制首頁：有排班制標示、下月應休 8／已選 5／尚缺 3，方向符合；手機畫面與全部熱點沒有當日上／下班打卡入口。排休安排不得取代排班員工日常打卡及日誌流程。
3. H06 → S01：點「查看並完成 10 月排休」直接由已選 5 變成已選 8，缺部分選取到足額的設計狀態。S01 本身選取 8 天與統計一致，並有國定假日草案提示。
4. S01 → 清除選取：實點後仍維持 8 個已選日期、可送出 8 天，缺清除後的空白狀態。即使採靜態設計跳轉，也須呈現正確結果，不能指回原畫面代表操作完成。

## 退回修改

- UI-R01：清除所有實際畫面圖片上的舊詞，不只修改預覽器文字。
- UI-R02：排班制首頁保留當日打卡及工作日誌狀態／入口，排休為另一個工作項目。
- UI-R03：補排休空白、部分、足額與清除後狀態及正確跳轉；各相連畫面的示例日期、選取日數一致。無須實作正式資料服務。

以上已回傳既有 UI 任務。B/L/R/W 等其他新頁尚待後續複驗，不能因本次未檢查而視為通過。頁面為圖像＋熱點，未驗證正式表單、持久化、讀屏與完整無障礙。

## 本次現場證據

以下截圖均在本輪實際走查捕捉；全圖另存同目錄 01-fixed-full.png。

![步驟1 固定班首頁仍有日報](../../outputs/attendance-audit-2026-09-17/ui-recheck/01-fixed.png)

![步驟2 排班首頁](../../outputs/attendance-audit-2026-09-17/ui-recheck/02-scheduled.png)

![步驟3 排休足額狀態](../../outputs/attendance-audit-2026-09-17/ui-recheck/03-rest-request.png)

![步驟4 清除後仍為8天](../../outputs/attendance-audit-2026-09-17/ui-recheck/05-clear-result.png)
