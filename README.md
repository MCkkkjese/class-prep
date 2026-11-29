# 上班備課（Class Prep PWA）

專為程式教學老師設計的單頁式手機備課 Web App，沿用「Google Sheets + 獨立型 Google Apps Script + GitHub Pages」架構，資料完全掌握在個人 Google 帳號，不綁定任何第三方平台。

- **目前版本**：`v1.3.0`（更新日期：`2026-11-29`）
- **介面風格**：預設奶茶色質感風（支援深焙咖啡深色模式切換）與底部懸浮 Liquid Glass 膠囊導覽列

---

## 核心功能

1. **備課清單（首頁，週日聚焦 + 分時段緊湊列表）**
   - 預設聚焦週日三個時段（`週日 10:30-11:50`、`週日 14:00-15:20`、`週日 15:30-16:50`），其餘非週日班級統一歸入預設收合的「`代課`」分組。
   - 每列重點顯示 **學生姓名**、**目前進度**、以及醒目的 **「本週請假」（紅）／「本週改期」（琥珀）** 狀態徽章與改期時間說明。
   - 每位學生右側配置專屬 **「登記」快捷按鈕**，點一下即可在三合一抽屜內快速完成：**登記進度**、**本週請假 / 改期與調整時段**、以及**唯讀速查或解鎖紀錄帳號密碼**（含 `學員編號`、`typing.com`、`nitro type`、`code.org`、`scratch`、`codemonkey`、`snakify`）。
   - 底部中央凸起 `＋` 按鈕支援跨學生「快速登記」與「儲存並下一位」連續登記。
2. **備課總覽**
   - 本週整體備課完成百分比與各時段進度條（點擊直達該班級）。
   - 自動彙整所有請假／調課／停課備註提醒。
   - 各平台一堂課進度基準（Code.org、Scratch、Codemonkey CA/BT、Snakify）可自訂編輯。
3. **工作工具箱**
   - 收納上課會議（Zoom ID／密碼、Google Meet、提醒通知文字）、帳號代碼（模擬考機、Code.org 小組代碼、Snakify）、石牌教室固定時段、Scratch 作品流程順序、常用表單與交接表，皆支援一鍵複製、外開連結與自訂編輯。
4. **系統設定**
   - 奶茶色／深焙深色主題切換（Cookie 保存 365 天）。
   - 班級時段管理（新增、重新命名、上下排序、刪除）。
   - 摺疊式進階設定（Google Apps Script `/exec` 網址與選填 `API_TOKEN` 密碼，Cookie 保存 365 天）。
   - 內建 JSON 備份匯出與無感版本自動清快取更新。

---

## 專案檔案結構

```text
上班備課/
├── index.html              # 純靜態單頁前端（HTML + CSS + JS）
├── version.json            # 版本檢查檔（供 iOS Safari 無感繞過快取）
├── manifest.json           # PWA 設定檔
├── apple-touch-icon.png    # 180×180 iOS 主畫面圖示
├── apps-script/
│   └── Code.gs             # 獨立型 Google Apps Script 後端 API 備份
├── README.md               # 專案使用與部署說明
└── CLAUDE.md               # 開發維護規範與版本紀錄
```

---

## 部署步驟

### 1. 建立 Google 試算表與 Apps Script API
1. 在你的 Google Drive 建立一份新試算表，複製網址列中的 `SPREADSHEET_ID`（`/d/` 與 `/edit` 之間的字串）。
2. 前往 [Google Apps Script](https://script.google.com) 建立獨立新專案，貼上 [apps-script/Code.gs](apps-script/Code.gs) 全部程式碼。
3. 修改檔案最上方的 `SPREADSHEET_ID`，並**強烈建議設定 `API_TOKEN`**（因包含學生帳密與聯絡資訊）。
4. 在上方函式選單選擇 `setupSpreadsheet` 並執行一次，自動建立 `Students`、`Classes`、`Config` 三張工作表與表頭。
5. 點選「部署 → 新增部署作業 → 網頁應用程式」：
   - **執行身分**：我（Me）
   - **誰可以存取**：所有人（Anyone）
6. 複製產生的 `/exec` 網址。

### 2. 部署前端至 GitHub Pages
1. 將本資料夾推送至 GitHub 倉庫。
2. 至 GitHub 倉庫的 **Settings → Pages**，選擇 `main` 分支根目錄部署。
3. 用 iPhone Safari 開啟網頁後，點擊「分享 → 加入主畫面」即可作為全螢幕 App 使用。
4. 在 App 內的「設定 → 進階設定」貼上 `/exec` 網址與 `API_TOKEN` 並點擊「儲存並同步」即可開始使用。
