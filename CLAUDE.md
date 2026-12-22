# CLAUDE.md — 捲耳貓教室課堂登記系統（原「上班備課」）專案維護規範

## 專案概述
- **專案名稱**：捲耳貓教室課堂登記系統（Class Prep PWA，資料夾與倉庫名稱仍為「上班備課」／`class-prep`）
- **目前版本**：`v1.26.0`（`2026-12-22`）
- **架構**：Firebase（專案 `juanermao-class`，免費 Spark 方案：Firestore `asia-east1`、Authentication、Hosting）+ 純靜態單頁 `index.html`。網址：`https://juanermao-class.web.app`（`firebase deploy --only hosting`，要手動部署），另有 Vercel `https://class-prep-psi.vercel.app/` 與 GitHub Pages（push 自動部署），三者共用同一個資料庫。`supabase/`、`apps-script/` 是停用的舊後端。

---

## 核心技術規範（每次修改務必遵守）

1. **後端通訊規範（Firebase）**
   - **連線層**：前端所有讀寫都經過 `cloudApi(body)`，接受 `{action, payload}`、回傳 `{ok, data, me, users, authRequired, error}`；網路錯誤直接丟出（佇列重試），後端拒絕回 `{ok:false}`，登入失效回 `authRequired`。新增動作要在 `cloudWrite` 加對應。SDK 是自行打包的 `vendor/firebase.js`（esbuild，全域 `fb`，含 `firebase/auth` 與 `firebase/firestore/lite`）；要用新的 SDK 函式必須重新打包。
   - **登入**：Email＋密碼，session 存 localStorage（`FB_AUTH_KEY`）；`state.session` 只是 `'cloud'` 標記。註冊由前端 `createUserWithEmailAndPassword` 後以 `createProfile` 寫入 `users`＋`teachers`。設定頁 `handleGoogleLink`（`linkWithPopup`）連接 Google；登入頁 `cloudGoogleLogin` 只接受已連接的帳號。Popup 必須在點擊當下直接開，前面不能 `await`；新網址要加到 Firebase Auth 的允許網域。
   - **資料（Firestore）**：`users/{uid}`（name、email、role、status、studentCount）與子集合 `students`、`records`、`config/main`（classes、benchmarks）、`grants/{代課老師uid}`；`teachers/{uid}`（名字、遮罩 Email、active）；`substitutions/{owner_id}`；`shared/workSections`。代課權限看 `grants` 內每位學生的到期時間，改代課一律走 `writeSubstitution`（同一批次重算 grants）。
   - **權限**：全部在 `firestore.rules`，改完 `firebase deploy --only firestore`。`emailHint()` 前端與規則算法必須一致。管理員看不到別人的學生（人數用 `studentCount`）；刪除帳號＝`status:'deleted'`（不可復原、Email 不能再註冊），`purge:true` 才能清資料。
   - **免費方案限制**：沒有 Cloud Functions，不能直接改別人的密碼或 Email，改用 `sendPasswordResetEmail`。`firebase.json` 不要放 `auth` 區塊（會寫入擁有者 Email，倉庫是公開的）。
   - `vendor/supabase.js` 暫時保留：v1.25.0 以前的 App 更新時會下載它，刪掉會讓舊版更新失敗。
   - 以下為舊 Apps Script 規範（保留參考）：
   - **帳號與登入**：管理員帳密存 Apps Script「指令碼屬性」`ADMIN_EMAIL`／`ADMIN_PASSWORD`（絕不寫進程式碼或 index.html）。一般使用者存在 `Users` 工作表（密碼加鹽重複 SHA-256），`register` 直接建立 `approved` 帳號並回傳 session（自動登入，每小時 10 筆、總數上限 `MAX_USERS`）；管理員用 `admin*` 動作管理（`adminCreateUser`／`adminUpdateUser` 可改姓名、Email、重設密碼／`adminSetStatus`／`adminSetRole`／`adminDeleteUser` 可帶 `deleteData`）。`login` 回 session（後端只存雜湊、30 天、改密碼或停用即失效、每個 Email 連錯 5 次鎖 15 分鐘），其餘讀寫都要帶 `session`，否則回 `{ok:false, authRequired:true}`。讀資料走 `doPost` 的 `getData`。
   - **資料隔離**：管理員使用 `Students`／`Classes`／`Config`；其他使用者由 `ensureSheet_` 依 `DATA_SUFFIX_` 自動對應到 `Students_<uid>` 等工作表。前端換帳號登入時清空快取、待上傳與草稿。一般使用者 `Classes_<uid>` 為空時 `getData` 回 `needsSetup:true`，前端跳出 `slotSetupModal` 選時段。**工作頁資料全體共用**：存在不加後綴的 `SharedConfig` 表（第一次讀取以管理員 `Config` 為起點），前端改單一項目用 `editWorkItem`（以分類 id＋舊名稱比對，不覆蓋別人的修改）。**上課紀錄**存在各自的 `Records`（`Records_<uid>`）表：前端 `postRemoteAction` 在 `upsertStudent`／`batchImport` 時以 `computeRecordOps` 算出本週（含之後）應有的紀錄，另送 `saveRecords {upserts, deletes}`；每週一筆上課狀態（id `<stuId>_w<週一>`），繳費每日期一筆（`<stuId>_pay_<日期>`），本週以前的紀錄不動；`attend` 的老師名字由後端用登入者名字寫入。老師名字以 `updateProfile` 修改（最大管理員存指令碼屬性 `ADMIN_NAME`）。
   - `doPost(e)`：前端一律使用 `Content-Type: text/plain;charset=utf-8` 避開 CORS preflight `OPTIONS`。
   - 所有寫入操作必須使用 `LockService.getScriptLock()` + `SpreadsheetApp.flush()`，完成後直接回傳最新完整資料讓前端重繪。
   - **安全原則**：公開倉庫的 `index.html` 絕不可寫死真實學生姓名、電話或帳密；所有真實資料僅存於使用者的私人 Google Sheets。

2. **前端體驗與 iOS Safari PWA 規範**
   - 資料快取於 `localStorage`（鍵值 `class_prep_cache_v3`），開啟秒顯示、背景同步。
   - 寫入一律走 `postRemoteAction`：呼叫端先樂觀更新 `state.data`，再推進待上傳佇列 `class_prep_outbox`（背景依序送出、送完移除）；從後端抓回的資料須經 `reapplyOutbox` 再套用未送出的變更。新增資料的 ID 由前端 `genId()` 產生，後端一律以 ID upsert。前端寫入帶 `light:true`，後端只回 `{ok:true}`。
   - 表單草稿（新增學生、逐一登記進度）共用 `class_prep_draft` 一格。
   - `sw.js` 為 cache-first：`SHELL_CACHE` 與 `SHELL_FILES` 必須和 `index.html` 的同名常數一致；新增需快取的檔案要兩邊一起改。手機舊快取有問題時把 `SHELL_CACHE` 版本號 +1。
   - App 不會自動重新整理：新版由 `checkForUpdate` 偵測後顯示卡片，使用者按「更新到新版」才下載、驗證 `APP_VERSION` 並重整。
   - 後端寫入回應：前端送 `lite:true` 時回 `{ok:true, saved:true}`，未帶參數的舊版前端仍回完整資料；前端兩種都要能接。
   - 更換桌面圖示時，`index.html` 與 `manifest.json` 的圖示網址 `?v=` 要 +1。
   - 主題（`prep_theme`）儲存於 Cookie（365 天）；登入狀態由 Firebase 存 localStorage（舊的 `class_prep_sb_auth`、 `prep_session`／`prep_api_url` Cookie 會自動清掉）。未登入時不顯示本機快取；登出清除快取、待上傳佇列與草稿。
   - 鎖定縮放：`user-scalable=no`、`touch-action: manipulation`、`-webkit-text-size-adjust: 100%`、攔截 `gesturestart`、表單欄位字體 `>= 16px`。
   - iPhone `390px` 優先，禁止水平溢出（`overflow-x: hidden`），所有可點擊元件 `>= 44×44px`，底部預留 `>= 120px` padding 避開 Liquid Glass 導覽列。
   - 圖示一律使用線條 SVG，不用 emoji 作為功能按鈕。
   - **Liquid Glass（只用在元件）**：這是工作用的專業風格，**背景與內容卡片維持原本灰白／純黑、不加彩色背景、不改 `--bg`／`--card`**。玻璃樣式集中在 `<style>` 最後的「Liquid Glass 元件」區塊（`--lg-*` 變數），只套在導覽列／側欄、按鈕、選取中的分頁膠囊、彈出視窗、頂部列、提示卡片；`backdrop-filter` 只給浮動元件。深色底上的字用 `var(--on-accent)`。

3. **版本更新與同步規則**
   - 每次修改程式碼並準備 push 時，必須同步更新以下 4 處：
     1. `version.json`：改 `"v"`，**並在 `log` 陣列最前面加一筆 `{v, d, notes}`**，`notes` 用使用者看得懂的白話、每條一句（App 的新版提示卡片會直接顯示這些文字）
     2. `index.html` 中的 `APP_VERSION` 與 `APP_UPDATED`
     3. `README.md` 的目前版本號與更新日期
     4. `CLAUDE.md` 的版本紀錄
   - push 後另外執行 `npx firebase-tools deploy --only hosting`，`juanermao-class.web.app` 才會更新。

---

## 版本紀錄
- **v1.26.0**（2026-12-22）：後端由 Supabase 搬到 Firebase 免費方案（Supabase 免費版一週沒用會暫停）：`cloudApi` 連線層、`firestore.rules`、`vendor/firebase.js`，`SHELL_CACHE` 升 v5；帳號（含 bcrypt 密碼雜湊、uid 不變）與全部資料已搬移。新增 Firebase Hosting 網址、設定頁連接／取消連接 Google 帳號、登入頁「用 Google 登入」；管理後台改為寄重設密碼信，Email 不能改。
- **v1.25.0**（2026-12-12）：新增代課分頁 `tab-sub`（導覽列改 5 欄）：`substitutions(owner,id,assignee,student_ids,date,note)` 表，擁有者可增改刪、被指派者唯讀；`students_substitute_read` 政策讓被指派者讀到代課日 7 天內的那幾位學生；`list_teachers()` 只回名字與遮罩 Email、`is_approved_teacher()` 擋派給停用帳號。前端 `sbGetData` 多抓 `substitutions`／`teachers`／`subStudents`，寫入動作 `saveSubstitution`／`deleteSubstitution`；`sbCheck` 遇 RLS 拒絕改回 `{ok:false}` 而非登出；範本模式有假代課資料；教學新增代課一步。
- **v1.24.2**（2026-12-08）：依使用者要求撤回彩色背景與半透明內容卡片，背景與卡片恢復原本商務灰白／純黑；液態玻璃改為只用在元件（導覽列、按鈕、分頁膠囊、視窗、頂部列、提示卡片）。
- **v1.24.1**（2026-12-08）：修正使用教學遇到比半個螢幕高的目標（工作清單）時卡片被算到螢幕外而卡住：`showTourStep` 改為高目標對齊上方、只框可見範圍，卡片位置一律夾在螢幕內，`scrollIntoView` 不再用 `behavior:'instant'`。
- **v1.24.0**（2026-12-08）：全面 Liquid Glass：固定彩色光斑背景（`body::before`）、卡片半透明＋斜向光澤＋亮邊、浮動元件霧面模糊、按鈕與選取中膠囊玻璃化、輸入框聚焦光圈、`prefers-reduced-transparency` 改回不透明；新增 `--on-accent` 取代 `color: var(--bg)`；修正電腦版紀錄頁 `.fs-body` 內距把內容擠窄。
- **v1.23.1**（2026-12-08）：登入帳密錯誤時提示「系統已換新，第一次請先註冊」（舊 Apps Script 帳號不會搬到 Supabase）。
- **v1.23.0**（2026-12-08）：後端改為 Supabase（`sbApi` 連線層、Auth、RLS、Edge Functions `register`／`admin`、`vendor/supabase.js` 加入 `SHELL_FILES`、`SHELL_CACHE` 升 v4），移除 API 網址設定；Google 試算表資料已匯入並在最大管理員註冊時自動歸戶（Email 雜湊存 `app_private.settings`）。新增 Vercel 部署。
- **v1.22.0**（2026-12-06）：App 改名「捲耳貓教室課堂登記系統」（title、manifest、登入畫面、側欄、頁尾；主畫面短名「捲耳貓教室」）；新增學生上課紀錄獨立頁 `recordPage`（學生出缺視窗與所有學生卡片進入，統計、篩選、依月份、可刪單筆）與 `Records` 表、`saveRecords`、`updateProfile`；註冊欄位改為「老師名字」，設定頁可改；README 全面改寫為現況。Apps Script 已用 clasp 重新部署。
- **v1.21.0**（2026-12-06）：註冊後直接開通並自動登入；新使用者第一次進入選上課時段（六日 09:00-10:20／10:30-11:50／14:00-15:20／15:30-16:50，可自訂，自動加「代課」）；工作頁改為全體共用（`SharedConfig` 表、`editWorkItem`）；管理後台新增統計、搜尋、新增帳號、編輯姓名／Email／重設密碼、學生數、刪除時可連同資料；教學新增「工作頁共用」與「時段在設定改」兩步。Apps Script 已用 clasp 重新部署。
- **v1.20.0**（2026-12-06）：「所有學生」由上滑抽屜 `allStudentsModal` 改為獨立分頁 `tab-students`（`#openAllStudentsBtn` 帶 `data-tab="students"`，`renderAllStudentsPage` 於切到該頁與 `renderAll` 時重繪）；搜尋列 sticky、`min-width: 1100px` 時各時段內卡片以 `.all-stu-grid` 多欄排列。
- **v1.19.1**（2026-12-06）：導覽列順序改為 所有學生／管理／工作／設定；`min-width: 768px` 時 `#openAllStudentsBtn` 為側欄最上方深色大按鈕；預設分頁維持課堂管理。
- **v1.19.0**（2026-12-06）：課前備課與課後進度合併為「課堂管理」（`tab-prep`）：學生列並排「進度」（`data-open-progress`，未登時變紅）與「出缺」按鈕、名字前「未登」膠囊、篩選新增「本週未登」，未登提醒條、逐一登記、匯出名單與進度基準移到同一頁；`tab-progress` 保留隱藏容器，`switchTab('progress')` 導向管理頁。導覽列改為 4 個一般按鈕（管理／所有學生／工作／設定），移除中央大圓鈕。
- **v1.18.0**（2026-12-06）：最大管理員（指令碼屬性帳號，`me.isSuper`）可在後台 `adminSetRole` 把已通過使用者設為／取消管理員；一般管理員可審核但不能動其他管理員。新增 `changePassword`（驗證舊密碼、最大管理員直接更新 `ADMIN_PASSWORD`、一般使用者換新鹽與雜湊，其他裝置登入失效、本機換發新 session）與設定頁「修改密碼」。
- **v1.17.3**（2026-12-06）：`SHELL_CACHE` 升為 `class-prep-shell-v3`（sw.js 與 index.html 同步），讓卡在 v1.16.0 舊登入畫面的裝置自動換新快取；新版提示卡片 `z-index` 提高到 600，蓋過登入畫面與教學。
- **v1.17.2**（2026-12-06）：`Code.gs` 最上方新增 `authorizeSetupPage()`，擁有者在編輯器執行一次以授權 `userinfo.email`（網頁應用程式不會自動跳授權視窗）。
- **v1.17.1**（2026-12-06）：新增管理員帳密設定頁 `<部署網址>?setup=1`（`adminSetupPage_`／`saveAdminSetup`），以 `Session.getActiveUser() === getEffectiveUser()` 限定專案擁有者，匿名一律拒絕；需擁有者授權 `userinfo.email` 權限一次。
- **v1.17.0**（2026-12-06）：多使用者帳號（Email＋密碼登入、註冊待審核、管理後台通過／拒絕／停用／刪除、每人資料各自工作表）；登入畫面新增註冊分頁與「先進系統看範本」（假資料、不存快取、不送雲端）；第一次登入（每個帳號、範本各一次）顯示 7 步使用教學，設定可重看。管理員帳密改用指令碼屬性 `ADMIN_EMAIL`／`ADMIN_PASSWORD`（取代 `APP_PASSWORD`）。Apps Script 已用 clasp 重新部署。
- **v1.16.0**（2026-12-06）：新增登入（密碼存指令碼屬性 `APP_PASSWORD`、session 雜湊存指令碼屬性、30 天、連錯鎖定、改密碼全部登出）；前端登入畫面、`prep_session` Cookie、設定頁登出並清除本機資料、登入過期時保留待上傳變更並蓋上登入畫面；讀資料改走 `POST getData`；移除舊的 `API_TOKEN`／`prep_api_token`。電腦版時段卡片改為 CSS 多欄瀑布流（`column-width: 420px`，內容最寬 1680px）。Apps Script 已用 clasp 重新部署。
- **v1.15.1**（2026-12-06）：電腦瀏覽器排版（`min-width: 1100px`：側欄 248px、內容最寬 1240px、課前備課與課後進度的時段卡片以 `auto-fill minmax(400px)` 多欄並排、抽屜 620px）；滑鼠裝置（`hover: hover`）加上游標手指、滑過回饋與細捲軸；按 Esc 關閉最上層視窗（觸發原本的關閉按鈕）。僅前端變更。
- **v1.15.0**（2026-12-06）：`Students` 表新增 `lastProgress`／`lastProgressAt`（本週第一次登記進度時把原進度存為上次進度，同週再改保留）；逐一登記與學生抽屜進度分頁顯示「上次 → 這次」與同章關卡差（`progressDelta`），課後進度列表附「上次 X · +N 關」；新增 iPad（`min-width: 768px`）左側導覽列排版、抽屜置中卡片、全螢幕頁內容置中。Apps Script 已用 clasp 重新部署（同一個部署 ID）。
- **v1.14.0**（2026-12-06）：匯出名單改為依時段分列「上課／請假（附日期）／改期／停課／登記繳費」（`buildSlotRosters`，繳費併入各時段並保留「已登記」鈕）；本週改期新增日期＋時段選擇器（`refreshReschedBox`／`applyReschedNote`），自動寫入備註「MM/DD 改到 MM/DD 時段」、重開可讀回，未選時段不可儲存，移除舊的「改到 14:00」快捷標籤；課後進度以 `isAbsentForProgress`（請假／改期／停課）反灰並不計未登、逐一登記也略過，「登進度」鈕保持可按，未登改為名字前紅色膠囊、上方提醒條加大改紅。僅前端變更。
- **v1.13.2**（2026-12-06）：「本週請假」徽章加上請假日期（`attendanceBadgeLabel`：取 `attendanceFor` → 備註日期 → 本週日），套用於課前備課、課後進度、全體學生名冊與匯出名單；備註只是「MM/DD 請假」時不再重複顯示。僅前端變更。
- **v1.13.1**（2026-12-06）：一鍵匯出本週上課名單改為各時段先列上課學生，再於下方列出「未到」學生並標註請假／改期（附改期備註）／停課，純文字複製同步列出；統計改為「上課 N 人 · 未到 M」。僅前端變更，不需重新部署 Apps Script。
- **v1.13.0**（2026-12-06）：一鍵匯出本週上課名單改為只列「正常上課」（排除請假、改期、停課）；學生列「出缺」按鈕改為筆記本圖示大按鈕，抽屜「出缺繳費」分頁新增可選日期的「記錄繳費」，匯出頁頂部列出待登記繳費（`Students` 表新增 `payDate`、`payRegistered` 欄位）；修正切回「正常上課」仍殘留自動帶入的請假備註，請假／改期快捷標籤改以本週日日期為準，並自動清除舊資料中正常上課的殘留備註。後端 upsert 遇舊版前端未帶的新欄位會保留原值。**需重新部署 Apps Script**。
- **v1.12.0**（2026-12-01）：`sw.js` 改為 cache-first（`class-prep-shell-v2`，含 192／512 圖示）；新版提示卡片（`version.json` 新增白話 `log`，不自動重整，按「更新到新版」才下載驗證）；課後進度新增全螢幕「逐一登記本週進度」頁（右側滑入、蓋住導覽列、鎖背景捲動）；草稿擴充為兩種表單共用並在導覽列上方顯示每秒更新的「進行中」計時；寫入改送 `lite:true`、後端回 `{saved:true}`；桌面圖示改為深炭灰漸層底。**需重新部署 Apps Script**（舊版也相容）。
- **v1.11.0**（2026-11-30）：效能與可靠度優化：新增 `sw.js` 離線開啟網頁；所有寫入改為樂觀更新＋`localStorage` 待上傳佇列（斷網顯示「有 N 筆還沒上傳」與重試、每 20 秒／恢復網路／回到前景自動重試、後端拒絕則丟棄並跳紅色卡片）；新增學生表單草稿與首頁「進行中」續填卡片；置中成功／失敗大卡片提示。後端寫入改為只回 `{ok:true}`（`light` 模式）且 `batchImport` 改為以 ID upsert，**需重新部署 Apps Script**。
- **v1.10.0**（2026-11-30）：出缺勤每週自動恢復（新的一週起，過期的請假／改期恢復正常出席並清除備註與備課勾選，暫時停課不變）；課後進度改為每週結算，僅於週日上課日提醒未請假、未停課且本週尚未登記進度的學生，快篩改為「本週未登」。`Students` 表新增 `progressAt`（進度登記日）與 `attendanceFor`（請假／改期適用日）欄位，**需重新部署 Apps Script**。
- **v1.9.0**（2026-11-29）：每位學生抽屜新增專屬「備註」分頁（升級為 `進度｜出缺｜備註｜帳密` 四分頁），提供寬敞多行長期筆記區、一鍵「＋ 插入日期」與「複製」功能，並與全體學生名冊「備註頁」捷徑連動。
- **v1.8.0**（2026-11-29）：美化「一鍵匯出本週上課名單」抽屜為時段分組卡片＋學生姓名膠囊（並保留一鍵複製純文字）；「課後進度」頁新增極簡 1 行「今日未登進度」提醒條與「今日未登」快篩（僅統計未請假與未停課的出席學生），並於日期旁標示當日已登（綠勾）／未登（琥珀點）。
- **v1.7.4**（2026-11-29）：放大底部 Liquid Glass 導覽列至 `390×72px`（分頁鈕 `58px`、圖示 `23px`、字體 `12px`、中央圓形大鈕 `62×62px`），單手操作更飽滿好按。
- **v1.7.3**（2026-11-29）：修正 iPad / iOS Safari 下 `overflow-x: hidden` 造成底部 `position: fixed` 導覽列跑位的問題（改用 `overflow-x: clip` 與 `translate3d(-50%, 0, 0)` 鎖定居中）；並依 iPhone 16 Pro（`402×874 pt`）比例微調導覽列為 `370×62px` 與 `52px` 中央凸起鈕。
- **v1.7.2**（2026-11-29）：強化底部 Liquid Glass 導覽列當前分頁指示：新增明顯膠囊底色高亮、粗體文字與加粗圖示線條，非當前分頁柔和淡灰。
- **v1.7.1**（2026-11-29）：改為純中性 iOS 商務灰白（`#F2F2F7` / 純白卡片 / 深炭黑強調色）與純黑深色模式（`#000000` / `#1C1C1E`），移除外部宋體改用 iOS 原生系統字體（SF Pro / 蘋方繁體）以粗體與一般體區分層級。
- **v1.7.0**（2026-11-29）：全面換裝為專業嚴肅「商務岩灰藍（Slate + 深海軍藍）」淺色主題與「極夜深墨黑」深色模式，並同步重繪深海軍藍商務漸層 iOS 主畫面圖示。
- **v1.6.0**（2026-11-29）：將底部中央凸起按鈕改為「一鍵查看所有學生完整資訊」抽屜（名冊圖示），可一次瀏覽全部學生的時段、學員編號、進度、備註、六大平台帳號（逐項一鍵複製）與聯絡／健康提醒，內建即時搜尋。
- **v1.5.6**（2026-11-29）：強化 iOS Safari 防快取與強制更新機制：新增背景切回（`visibilitychange`）、下拉重整與手動同步時自動檢查 `version.json` 並帶時間戳重整，並於設定頁提供一鍵「強制更新至最新版」按鈕。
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
