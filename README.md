# 捲耳貓教室課堂登記系統（Class Prep PWA）

給程式教學老師用的手機／平板／電腦課堂登記 Web App：課前備課、出缺與繳費、課後進度、每位學生的上課紀錄，多位老師各自註冊使用。採用 **Supabase（資料庫＋登入＋Edge Functions）＋純靜態前端（GitHub Pages／Vercel）** 零月費架構。

- **線上網址**：https://mckkkjese.github.io/class-prep/
- **Vercel**：https://class-prep-psi.vercel.app/ （連結 GitHub，每次 push 自動部署）
- **目前版本**：`v1.24.2`（更新日期：`2026-12-08`）
- **介面風格**：工作用商務風格：iOS 中性灰白（`#F2F2F7` + 白色卡片 + 深炭黑強調色，純黑深色模式）；Apple 液態玻璃只用在元件（導覽列／側欄、按鈕、分頁膠囊、彈出視窗、頂部列、提示卡片），支援「降低透明度」。

---

## 核心功能

### 1. 帳號與多位老師
- **Email ＋密碼登入**（Supabase Auth），登入後這台裝置不用再輸入密碼，按登出才需要重新登入。
- **註冊即可使用**：註冊時填「老師名字」，送出後直接登入；老師名字之後可在「設定 → 登入狀態」修改，上課紀錄會顯示這個名字。
- **第一次登入選上課時段**：週六／週日的 `09:00-10:20`、`10:30-11:50`、`14:00-15:20`、`15:30-16:50` 可多選，也能自己輸入；之後到「設定 → 時段與班級管理」修改。
- **資料各自分開**：每位老師的學生、時段、上課紀錄以資料列權限（RLS）隔離，彼此看不到；只有「工作」頁是所有老師共用。
- **管理後台**（管理員）：帳號統計、搜尋、新增帳號、改名字／Email、重設密碼、停用、刪除（可選擇連同學生資料）、設定管理員。
- **先進系統看範本**：不用登入，用假資料看看怎麼操作；第一次使用有步驟教學，設定頁可重看。

### 2. 所有學生（導覽列第 1 個）
- 獨立頁面，依時段分組列出每位學生的編號、進度、請假／改期、六大平台帳號（一鍵複製）與學生備註，可即時搜尋。
- 每位學生都有 **「上課紀錄」** 獨立頁面。

### 3. 學生上課紀錄
- 每週一筆：**上課**（顯示登記的老師名字與進度）、**請假**、**改期**、**停課**；另有每次 **繳費** 日期與是否已登到系統。
- 上方統計上課／請假／改期／停課次數與最近繳費，可篩選分類，依月份列出；登記錯了可刪除單筆。
- 登記進度、出缺或繳費時自動寫入，不用另外操作。請假、改期、停課不記老師名字。

### 4. 課堂管理（預設頁）
- 依時段分組，每位學生並排「進度」與「出缺」按鈕；本週還沒登記進度的會變紅色並在名字前標「未登」。
- 出缺：本週請假（自動帶日期）、本週改期（選日期與時段，自動寫備註）、暫時停課；新的一週自動恢復正常出席。
- 繳費：挑日期記錄繳費，匯出名單時列出要登到系統的學生。
- **逐一登記進度**（全螢幕）：並排顯示上次與這次進度，同一章自動算出寫了幾關。
- **匯出本週名單**：依時段列出上課／請假／改期／停課／要登記繳費，可一鍵複製。

### 5. 工作（所有老師共用）
- 上課會議、平台代碼、表單連結、Scratch 流程等常用資料；任何老師新增或修改，大家都看得到。

### 6. 設定與 PWA 體驗
- 主題切換、時段與班級管理、老師名字、修改密碼、登出、重看教學、JSON 備份。
- **離線秒開**：`sw.js` cache-first 快取網頁本身；資料先存本機，背景同步。
- **待上傳佇列**：寫入先更新畫面再背景上傳，斷網也能操作，恢復網路自動補送。
- **新版提示卡片**：偵測到新版時顯示這次更新內容，按「更新到新版」才重新整理。

---

## 專案檔案結構

```text
class-prep/
├── index.html              # 純靜態單頁前端（HTML + CSS + JS）
├── version.json            # 版本檢查檔（供 iOS Safari 自動繞過快取）
├── sw.js                   # Service Worker（離線快取網頁本身）
├── manifest.json           # PWA 設定檔
├── apple-touch-icon.png    # 180×180 iOS 主畫面圖示（深炭灰漸層底）
├── icon-192.png / icon-512.png  # PWA 圖示
├── vendor/supabase.js      # supabase-js UMD（本機快取，離線也能開）
├── supabase/functions/     # Edge Functions：register（註冊）、admin（管理後台）
├── apps-script/
│   └── Code.gs             # 舊版 Google Apps Script 後端（v1.22.0 以前，已停用）
├── README.md               # 專案功能與部署說明
└── CLAUDE.md               # 開發維護規範與版本紀錄
```

---

## 部署步驟

### 1. Supabase 後端
1. 建立 Supabase 專案，資料表：`profiles`、`students`、`records`、`user_config`、`shared_config`，全部開啟 RLS（只能讀寫自己的資料、停用帳號一律擋下；`shared_config` 所有啟用中的老師共用）。
2. RPC：`patch_student`、`reset_class_prep`、`save_classes`、`edit_work_item`（只開放給登入者）；`admin_student_counts`、`admin_sign_out_user`（只給 service role）。
3. `auth.users` 觸發器 `handle_new_user` 自動建立 `profiles`；最大管理員由 `app_private.settings` 裡的 Email 雜湊判定（不寫進倉庫）。
4. 部署 Edge Functions：`supabase/functions/register`（不驗 JWT）與 `supabase/functions/admin`（驗 JWT，只限管理員）。
5. 把專案網址與 publishable key 填進 `index.html` 的 `SUPABASE_URL`／`SUPABASE_KEY`（這兩個本來就是公開給瀏覽器用的）。

### 2. 前端
- **GitHub Pages**：Settings → Pages 選 `main` 分支根目錄。
- **Vercel**：在 Vercel 匯入 GitHub 倉庫 `class-prep`（Framework 選 Other、不需要 build 指令），之後每次 push 自動部署。
- 用 iPhone / iPad Safari 開啟網頁，點選「分享 → 加入主畫面」即可作為全螢幕 PWA 使用。
