# CLAUDE.md — 上班備課專案維護規範

## 專案概述
- **專案名稱**：上班備課（Class Prep PWA）
- **目前版本**：`v1.5.5`（`2026-11-29`）
- **架構**：Google Sheets + Standalone Google Apps Script (`apps-script/Code.gs`) + 純靜態單頁 `index.html`（部署於 GitHub Pages）

---

## 核心技術規範（每次修改務必遵守）

1. **Apps Script API 通訊規範**
   - `doGet(e)`：透過 `?api=1&token=...` 回傳 JSON。
   - `doPost(e)`：前端一律使用 `Content-Type: text/plain;charset=utf-8` 避開 CORS preflight `OPTIONS`。
   - 所有寫入操作必須使用 `LockService.getScriptLock()` + `SpreadsheetApp.flush()`，完成後直接回傳最新完整資料讓前端重繪。
   - **安全原則**：公開倉庫的 `index.html` 絕不可寫死真實學生姓名、電話或帳密；所有真實資料僅存於使用者的私人 Google Sheets。

2. **前端體驗與 iOS Safari PWA 規範**
   - 資料快取於 `localStorage`（鍵值 `class_prep_cache_v1`），開啟秒顯示、背景同步。
   - 主題（`prep_theme`）、API 網址（`prep_api_url`）、Token（`prep_api_token`）儲存於 Cookie（365 天）。
   - 鎖定縮放：`user-scalable=no`、`touch-action: manipulation`、`-webkit-text-size-adjust: 100%`、攔截 `gesturestart`、表單欄位字體 `>= 16px`。
   - iPhone `390px` 優先，禁止水平溢出（`overflow-x: hidden`），所有可點擊元件 `>= 44×44px`，底部預留 `>= 120px` padding 避開 Liquid Glass 導覽列。
   - 圖示一律使用線條 SVG，不用 emoji 作為功能按鈕。

3. **無感版本更新與同步規則**
   - 每次修改程式碼並準備 push 時，必須同步更新以下 4 處：
     1. `version.json` 中的 `"v"`
     2. `index.html` 中的 `APP_VERSION` 與 `APP_UPDATED`
     3. `README.md` 的目前版本號與更新日期
     4. `CLAUDE.md` 的版本紀錄

---

## 版本紀錄
- **v1.5.5**（2026-11-29）：大幅精簡頁首高度：移除重複的獨立統計卡片與橫向時段膠囊列，將備課與異動摘要併入標題副標，只保留單行快篩列，讓學生名單緊貼頂部呈現。
- **v1.5.4**（2026-11-29）：課前備課頁對「本週請假」整列加上柔和淡紅底與左紅線、對「暫時停課」整列反灰白淡化並自動勾選已備課；保留右側「出缺」按鈕清晰可點以便隨時修正誤按。
- **v1.5.3**（2026-11-29）：修正 Google Sheets 將純 `數字-數字` 進度（如 `3-24`）誤轉成日期的問題；前端新增 `formatSafeProgress` 自動還原與 `protectSheetText` 寫入保護。
- **v1.5.2**（2026-11-29）：修正 Google Sheets 自動將 `MM/DD` 轉為完整 `Date` 字串導致主頁學生列被擠壓的問題，前端強制格式化為 `MM/DD` 並加強防溢出，同時去除與出席徽章重複的備註文字。
- **v1.5.1**（2026-11-29）：設定預設 Google Apps Script API 網址，跨裝置開啟 GitHub Pages 即可直接自動連線同步（仍可於進階設定覆蓋）。
- **v1.5.0**（2026-11-29）：頁首「課前備課」標題旁新增自動計算之本週日上課日期徽章；點擊學生旁「出缺」按鈕對正常出席學生預設選取「本週請假」並帶入本週日請假日期；課前備課頁尾新增「一鍵匯出本週上課名單」預覽與複製抽屜（排除請假與停課，精簡無廢話，方便登記教室系統）。
- **v1.4.0**（2026-11-29）：將底部導覽列拆分「備課（課前：登記請假、改期與備課勾選）」與「進度（課後：篩選今日有來學生並登記最新進度、對照平台基準）」兩大獨立流程分頁；「備課」頂部加入極簡摘要條，學生旁快捷鈕依分頁分別直達「出缺」與「登進度」。
- **v1.3.0**（2026-11-29）：聚焦週日授課時段（`週日 10:30-11:50`、`週日 14:00-15:20`、`週日 15:30-16:50`），其餘歸入預設收合的「`代課`」；新增結構化 `attendance` 欄位（正常／本週請假／本週改期／暫時停課）於主頁醒目顯示；每位學生右側新增專屬「登記」快捷按鈕，開啟三合一抽屜（登記進度／請假改期／唯讀與可解鎖帳密）。
- **v1.2.0**（2026-11-29）：將底部中央凸起 `＋` 按鈕改為「快速登記（學生進度／備課進度／請假調課）」抽屜，支援自動帶入原進度、一鍵快捷請假標籤（今日請假、下週請假、調課、暫時停課）與「儲存並下一位」連續登記；新增學生由各時段卡片右上角 `＋` 處理。
- **v1.1.0**（2026-11-29）：主頁改版為 Notion 風格「分時段緊湊群組列表」（支援收合時段、時段內快速新增與重置、單列高密度顯示）；新增結構化 `studentId` 與六大平台帳號欄位（`typing.com`、`nitro type`、`code.org`、`scratch`、`codemonkey`、`snakify`），並改為獨立唯讀速查抽屜與編輯頁預設隱藏唯讀鎖定。
- **v1.0.0**（2026-11-29）：初版完成。建立 `apps-script/Code.gs`（`Students` / `Classes` / `Config` 三表）、單頁奶茶色／深焙深色 PWA `index.html`、Liquid Glass 膠囊導覽列、班級與備課管理、工作工具箱、iOS 圖示與自動清快取機制。
