/**
 * 上班備課 — Google Apps Script 獨立型後端 API (Standalone)
 *
 * 使用方式：
 * 1. 建立一份新的 Google 試算表，複製網址列中的試算表 ID（/d/ 與 /edit 之間那段字串）。
 * 2. 開啟 https://script.google.com 建立新專案，將本檔案完整貼上。
 * 3. 填入下方的 SPREADSHEET_ID，並到「專案設定 → 指令碼屬性」新增 ADMIN_EMAIL 與 ADMIN_PASSWORD（管理員帳密）。
 * 4. 在上方函式下拉選單選擇 `setupSpreadsheet` 並執行一次，自動建立工作表與表頭。
 * 5. 點選「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    - 執行身分：我 (Me)
 *    - 誰可以存取：所有人 (Anyone)
 * 6. 複製部署後的 `/exec` 網址，貼到網頁「設定 → 進階設定」即可使用。
 */

const SPREADSHEET_ID = '17aKZ6zl828jZCuKW45jr7QuWr46CjBTlOW6P_RhuUww';
// 管理員帳密不寫在程式碼裡（這份程式碼是公開的）：
// Apps Script 編輯器 → 左側齒輪「專案設定」→ 指令碼屬性 → 新增 ADMIN_EMAIL 與 ADMIN_PASSWORD
// 管理員使用原本的 Students／Classes／Config 工作表；其他使用者各自有一組 Students_u_xxx 等工作表。
const SHEET_USERS = 'Users';
const USER_HEADERS = ['id', 'email', 'name', 'salt', 'hash', 'status', 'role', 'createdAt', 'reviewedAt', 'lastLoginAt'];
const HASH_ROUNDS = 400;          // 密碼雜湊重複次數（拖慢暴力破解）
const MAX_USERS = 300;            // 帳號總數上限，避免被灌爆
const SHEET_SHARED = 'SharedConfig'; // 全體老師共用的設定（工作頁資料）
const SESSION_DAYS = 30;          // 登入後有效天數
const LOGIN_MAX_FAILS = 5;        // 連續輸錯幾次後暫時鎖定
const LOGIN_LOCK_SECONDS = 900;   // 鎖定 15 分鐘

const SHEET_STUDENTS = 'Students';
const SHEET_CLASSES = 'Classes';
const SHEET_CONFIG = 'Config';
const SHEET_RECORDS = 'Records';   // 每位學生的上課紀錄（上課／請假／改期／停課／繳費）
const RECORD_HEADERS = ['id', 'studentId', 'type', 'date', 'teacher', 'progress', 'note', 'updatedAt'];
const RECORD_TYPES = ['attend', 'leave', 'reschedule', 'pause', 'pay'];

const STUDENT_HEADERS = [
  'id',
  'classGroup',
  'name',
  'studentId',
  'progress',
  'prepProgress',
  'isPrepped',
  'attendance',
  'note',
  'acctTyping',
  'acctNitro',
  'acctCodeOrg',
  'acctScratch',
  'acctCodeMonkey',
  'acctSnakify',
  'accountInfo',
  'updatedAt',
  'updatedLabel',
  'sortOrder',
  'progressAt',     // 最近一次登記課後進度日期 yyyy-MM-dd（每週結算用）
  'attendanceFor',  // 請假／改期適用日期 yyyy-MM-dd（過了該週自動恢復正常出席）
  'payDate',        // 最近一次繳費日期 yyyy-MM-dd
  'payRegistered',  // 該筆繳費是否已登到教室系統
  'lastProgress',   // 上次（上一週）登記的進度，方便計算寫了幾關
  'lastProgressAt'  // 上次進度的登記日期 yyyy-MM-dd
];

const CLASS_HEADERS = ['id', 'name', 'sortOrder'];
const CONFIG_HEADERS = ['key', 'value'];

/**
 * 預設班級時段（聚焦週日上課時段，其餘歸入代課）
 */
const DEFAULT_CLASSES = [
  { id: 'cls_sun_1030', name: '週日 10:30-11:50', sortOrder: 1 },
  { id: 'cls_sun_1400', name: '週日 14:00-15:20', sortOrder: 2 },
  { id: 'cls_sun_1530', name: '週日 15:30-16:50', sortOrder: 3 },
  { id: 'cls_sub', name: '代課', sortOrder: 4 }
];

/**
 * 預設各平台進度基準
 */
const DEFAULT_BENCHMARKS = [
  { id: 'bm_codeorg', name: 'Code.org', value: '25' },
  { id: 'bm_scratch', name: 'Scratch', value: '1' },
  { id: 'bm_cm_ca', name: 'Codemonkey CA', value: '25' },
  { id: 'bm_cm_bt', name: 'Codemonkey BT', value: '15' },
  { id: 'bm_snakify', name: 'Snakify', value: '10' }
];

/**
 * 預設工作工具箱資料（不含敏感學生個資）
 */
const DEFAULT_WORK_SECTIONS = [
  {
    id: 'work_meeting',
    category: '上課會議',
    title: 'Google Meet、Zoom 與提醒文字',
    items: [
      { label: 'Zoom 會議 ID', value: '560 312 3794', type: 'copy' },
      { label: 'Zoom 密碼', value: '987699', type: 'copy' },
      { label: 'Google Meet 連結', value: '', type: 'link' },
      { label: '上課提醒通知文字', value: '各位家長與同學好，等等準備上課囉！請提前開啟電腦與鏡頭。', type: 'copy' }
    ]
  },
  {
    id: 'work_codes',
    category: '帳號代碼',
    title: '模擬考機與平台代碼',
    items: [
      { label: '模擬考機帳號', value: 'User1 / User', type: 'copy' },
      { label: '模擬考機密碼', value: 'Student101', type: 'copy' },
      { label: '號碼規則', value: '登記上課 3 開頭｜模擬考機 18 開頭', type: 'text' },
      { label: 'Code.org 小組代碼', value: 'QFMGNR', type: 'copy' },
      { label: 'Snakify 其他題目帳號', value: 'fonapple@gmail.com', type: 'copy' }
    ]
  },
  {
    id: 'work_schedule',
    category: '上課時段',
    title: '石牌教室固定時段',
    items: [
      { label: '星期五', value: '17:30–19:00', type: 'text' },
      { label: '星期六 / 星期日', value: '09:00–10:20｜10:30–11:50｜14:00–15:20｜15:30–16:50', type: 'text' }
    ]
  },
  {
    id: 'work_scratch',
    category: 'Scratch 流程',
    title: '課程作品順序',
    items: [
      {
        label: '常態班順序',
        value: '電流急急棒 → 加速迷宮 → 貓抓老鼠 → 螃蟹快跑 → 最強防守 → 閃避大師 → StarWars → Flappy',
        type: 'text'
      },
      { label: '營隊額外作品', value: '拉霸機', type: 'text' }
    ]
  },
  {
    id: 'work_forms',
    category: '表單資料',
    title: '常用表單與交接連結',
    items: [
      { label: '帳號申請表單', value: '', type: 'link' },
      { label: '帳號申請回覆表', value: '', type: 'link' },
      { label: '上課人數意願表', value: '', type: 'link' },
      { label: '模擬考成績登記表單', value: '', type: 'link' },
      { label: '交接表', value: '', type: 'link' }
    ]
  }
];

/**
 * 第一次使用「管理員帳密設定頁」前，在編輯器選這個函式按「執行」一次，
 * 讓 Google 授權本程式讀取「現在是誰在開設定頁」（用來確認是擁有者本人）。
 */
function authorizeSetupPage() {
  const me = Session.getEffectiveUser().getEmail();
  Logger.log('授權完成：' + me + '。現在可以打開設定頁 ?setup=1 了。');
}

/**
 * 首次初始化試算表：建立 Students、Classes、Config 工作表與預設資料
 */
function setupSpreadsheet() {
  const ss = getSpreadsheet_();

  const studentSheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  studentSheet.setFrozenRows(1);

  const classSheet = ensureSheet_(ss, SHEET_CLASSES, CLASS_HEADERS);
  classSheet.setFrozenRows(1);
  if (classSheet.getLastRow() <= 1) {
    const classRows = DEFAULT_CLASSES.map(c => [c.id, c.name, c.sortOrder]);
    classSheet.getRange(2, 1, classRows.length, CLASS_HEADERS.length).setValues(classRows);
  }

  const configSheet = ensureSheet_(ss, SHEET_CONFIG, CONFIG_HEADERS);
  configSheet.setFrozenRows(1);
  if (configSheet.getLastRow() <= 1) {
    configSheet.getRange(2, 1, 2, 2).setValues([
      ['benchmarks', JSON.stringify(DEFAULT_BENCHMARKS)],
      ['workSections', JSON.stringify(DEFAULT_WORK_SECTIONS)]
    ]);
  }

  SpreadsheetApp.flush();
  Logger.log('上班備課試算表初始化完成！');
}

/**
 * HTTP GET 入口
 * 查詢範例：GET <exec_url>?api=1&token=xxx
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (params.setup === '1') {
      return adminSetupPage_();
    }
    if (params.api !== '1') {
      return jsonResponse_({
        ok: true,
        message: '捲耳貓教室課堂登記系統 API 運作正常，請帶上 ?api=1 存取資料。'
      });
    }

    const me = verifySession_(params.session);
    if (!me) {
      return authRequired_();
    }
    DATA_SUFFIX_ = me.suffix;

    const lock = LockService.getScriptLock();
    if (lock.tryLock(10000)) {
      try {
        if (applyWeeklyAttendanceReset_()) SpreadsheetApp.flush();
      } finally {
        lock.releaseLock();
      }
    }

    return jsonResponse_({
      ok: true,
      data: getAllData_()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/**
 * HTTP POST 入口（前端以 text/plain 送出 JSON 字串，避免 CORS preflight）
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = body.action || '';
    const payload = body.payload || {};

    if (action === 'login') return handleLogin_(body.email, body.password);
    if (action === 'register') return handleRegister_(body);
    if (action === 'logout') {
      deleteSession_(body.session);
      return jsonResponse_({ ok: true });
    }

    const me = verifySession_(body.session);
    if (!me) {
      return authRequired_();
    }
    DATA_SUFFIX_ = me.suffix;

    lock.waitLock(15000);

    if (action === 'getData') {
      applyWeeklyAttendanceReset_();
      SpreadsheetApp.flush();
      return jsonResponse_({ ok: true, data: getAllData_(), me: publicMe_(me) });
    }

    if (action === 'updateProfile') {
      return handleUpdateProfile_(me, body.name);
    }

    if (action === 'changePassword') {
      return handleChangePassword_(me, body.oldPassword, body.newPassword, body.session);
    }

    if (action.indexOf('admin') === 0) {
      if (me.role !== 'admin') return jsonResponse_({ ok: false, error: '只有管理員可以使用後台' });
      return handleAdmin_(action, payload, me);
    }

    switch (action) {
      case 'upsertStudent':
        upsertStudent_(payload);
        break;
      case 'togglePrep':
        togglePrep_(payload);
        break;
      case 'deleteStudent':
        deleteStudent_(payload);
        break;
      case 'resetClassPrep':
        resetClassPrep_(payload);
        break;
      case 'saveClasses':
        saveClasses_(payload);
        break;
      case 'saveConfig':
        saveConfig_(payload);
        break;
      case 'batchImport':
        batchImport_(payload);
        break;
      case 'editWorkItem':
        editWorkItem_(payload);
        break;
      case 'saveRecords':
        saveRecords_(payload, me);
        break;
      default:
        return jsonResponse_({ ok: false, error: '未知的操作類型：' + action });
    }

    applyWeeklyAttendanceReset_();
    SpreadsheetApp.flush();

    // 新版前端送 lite:true（v1.11.0 送 light:true）→ 寫完只回 {saved:true}，不重讀整個資料庫；
    // 一併帶 ok:true 讓 v1.11.0 前端也能判斷成功。舊版前端沒帶參數 → 照舊回傳完整資料。
    if (body.lite || body.light) {
      return jsonResponse_({ ok: true, saved: true });
    }
    return jsonResponse_({
      ok: true,
      data: getAllData_()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

/* ==================== 資料讀取 ==================== */

function getAllData_() {
  const ss = getSpreadsheet_();
  const studentSheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const classSheet = ensureSheet_(ss, SHEET_CLASSES, CLASS_HEADERS);
  const configSheet = ensureSheet_(ss, SHEET_CONFIG, CONFIG_HEADERS);

  // 讀取學生
  const students = [];
  const sLastRow = studentSheet.getLastRow();
  if (sLastRow > 1) {
    const rows = studentSheet.getRange(2, 1, sLastRow - 1, STUDENT_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r[0] && !r[2]) continue;
      students.push({
        id: String(r[0] || ''),
        classGroup: String(r[1] || ''),
        name: String(r[2] || ''),
        studentId: String(r[3] || ''),
        progress: String(r[4] || ''),
        prepProgress: String(r[5] || ''),
        isPrepped: r[6] === true || String(r[6]).toUpperCase() === 'TRUE',
        attendance: String(r[7] || 'normal'),
        note: String(r[8] || ''),
        acctTyping: String(r[9] || ''),
        acctNitro: String(r[10] || ''),
        acctCodeOrg: String(r[11] || ''),
        acctScratch: String(r[12] || ''),
        acctCodeMonkey: String(r[13] || ''),
        acctSnakify: String(r[14] || ''),
        accountInfo: String(r[15] || ''),
        updatedAt: String(r[16] || ''),
        updatedLabel: r[17] instanceof Date ? Utilities.formatDate(r[17], 'Asia/Taipei', 'MM/dd') : String(r[17] || ''),
        sortOrder: Number(r[18] || i + 1),
        progressAt: toIsoDateCell_(r[19]),
        attendanceFor: toIsoDateCell_(r[20]),
        payDate: toIsoDateCell_(r[21]),
        payRegistered: r[22] === true || String(r[22]).toUpperCase() === 'TRUE',
        lastProgress: String(r[23] || ''),
        lastProgressAt: toIsoDateCell_(r[24])
      });
    }
  }

  // 讀取班級時段
  let classes = [];
  const cLastRow = classSheet.getLastRow();
  if (cLastRow > 1) {
    const rows = classSheet.getRange(2, 1, cLastRow - 1, CLASS_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r[0] && !r[1]) continue;
      classes.push({
        id: String(r[0] || ('cls_' + (i + 1))),
        name: String(r[1] || ''),
        sortOrder: Number(r[2] || i + 1)
      });
    }
  }
  // 一般使用者還沒選過上課時段 → 前端跳出時段選擇
  const needsSetup = classes.length === 0 && Boolean(DATA_SUFFIX_);
  if (classes.length === 0) {
    classes = DEFAULT_CLASSES;
  } else {
    classes.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  // 讀取 Config
  let benchmarks = DEFAULT_BENCHMARKS;
  let workSections = DEFAULT_WORK_SECTIONS;
  const cfgLastRow = configSheet.getLastRow();
  if (cfgLastRow > 1) {
    const rows = configSheet.getRange(2, 1, cfgLastRow - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      const key = String(rows[i][0] || '');
      const val = String(rows[i][1] || '');
      if (!val) continue;
      try {
        if (key === 'benchmarks') benchmarks = JSON.parse(val);
      } catch (_) {}
    }
  }
  workSections = readSharedWork_() || workSections;

  // 讀取上課紀錄
  const records = [];
  const recSheet = ensureSheet_(ss, SHEET_RECORDS, RECORD_HEADERS);
  const rLast = recSheet.getLastRow();
  if (rLast > 1) {
    const rows = recSheet.getRange(2, 1, rLast - 1, RECORD_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r[0]) continue;
      records.push({
        id: String(r[0]), studentId: String(r[1] || ''), type: String(r[2] || ''),
        date: toIsoDateCell_(r[3]), teacher: String(r[4] || ''),
        progress: String(r[5] || '').replace(/^'/, ''), note: String(r[6] || ''), updatedAt: String(r[7] || '').replace(/^'/, '')
      });
    }
  }

  return {
    students: students,
    classes: classes,
    benchmarks: benchmarks,
    workSections: workSections,
    records: records,
    needsSetup: needsSetup,
    syncedAt: new Date().toISOString()
  };
}

/* ==================== 資料寫入 ==================== */

function upsertStudent_(payload) {
  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const now = new Date();
  const updatedAt = Utilities.formatDate(now, 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  const updatedLabel = Utilities.formatDate(now, 'Asia/Taipei', 'MM/dd');

  const id = payload.id ? String(payload.id) : ('stu_' + now.getTime() + '_' + Math.floor(Math.random() * 1000));
  const rowData = [
    id,
    String(payload.classGroup || ''),
    String(payload.name || '').trim(),
    String(payload.studentId || '').trim(),
    String(payload.progress || ''),
    String(payload.prepProgress || ''),
    Boolean(payload.isPrepped),
    String(payload.attendance || 'normal'),
    String(payload.note || ''),
    String(payload.acctTyping || '').trim(),
    String(payload.acctNitro || '').trim(),
    String(payload.acctCodeOrg || '').trim(),
    String(payload.acctScratch || '').trim(),
    String(payload.acctCodeMonkey || '').trim(),
    String(payload.acctSnakify || '').trim(),
    String(payload.accountInfo || ''),
    updatedAt,
    updatedLabel,
    Number(payload.sortOrder || 0),
    String(payload.progressAt || ''),
    String(payload.attendanceFor || ''),
    String(payload.payDate || ''),
    Boolean(payload.payRegistered),
    String(payload.lastProgress || ''),
    String(payload.lastProgressAt || '')
  ];

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        if (!rowData[18]) rowData[18] = i + 1;
        // 舊版前端沒有帶的新欄位（進度日、請假適用日、繳費）→ 保留試算表原值，避免被洗掉
        const keepIfMissing = { progressAt: 19, attendanceFor: 20, payDate: 21, payRegistered: 22, lastProgress: 23, lastProgressAt: 24 };
        const missing = Object.keys(keepIfMissing).filter(function (k) { return payload[k] === undefined; });
        if (missing.length) {
          const existing = sheet.getRange(i + 2, 1, 1, STUDENT_HEADERS.length).getValues()[0];
          missing.forEach(function (k) { rowData[keepIfMissing[k]] = existing[keepIfMissing[k]]; });
        }
        sheet.getRange(i + 2, 1, 1, STUDENT_HEADERS.length).setValues([rowData]);
        return;
      }
    }
  }

  if (!rowData[18]) rowData[18] = lastRow;
  sheet.appendRow(rowData);
}

function togglePrep_(payload) {
  const id = String(payload.id || '');
  if (!id) throw new Error('缺少學生 id');

  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const now = new Date();
  const updatedAt = Utilities.formatDate(now, 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  const updatedLabel = Utilities.formatDate(now, 'Asia/Taipei', 'MM/dd');

  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) {
      const rowNum = i + 2;
      sheet.getRange(rowNum, 7).setValue(Boolean(payload.isPrepped));
      sheet.getRange(rowNum, 17, 1, 2).setValues([[updatedAt, updatedLabel]]);
      return;
    }
  }
}

function deleteStudent_(payload) {
  const id = String(payload.id || '');
  if (!id) throw new Error('缺少學生 id');

  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return deleteStudentRecords_(id);

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === id) {
      sheet.deleteRow(i + 2);
      break;
    }
  }
  deleteStudentRecords_(id);
}

function resetClassPrep_(payload) {
  const classGroup = String(payload.classGroup || 'ALL');
  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;

  const range = sheet.getRange(2, 1, lastRow - 1, STUDENT_HEADERS.length);
  const values = range.getValues();
  let changed = false;

  for (let i = 0; i < values.length; i++) {
    if (classGroup === 'ALL' || String(values[i][1]) === classGroup) {
      if (values[i][6] !== false) {
        values[i][6] = false;
        changed = true;
      }
    }
  }
  if (changed) {
    range.setValues(values);
  }
}

function saveClasses_(payload) {
  const list = Array.isArray(payload.classes) ? payload.classes : [];
  const renameMap = payload.renameMap || {};
  const ss = getSpreadsheet_();
  const classSheet = ensureSheet_(ss, SHEET_CLASSES, CLASS_HEADERS);

  if (classSheet.getLastRow() > 1) {
    classSheet.getRange(2, 1, classSheet.getLastRow() - 1, CLASS_HEADERS.length).clearContent();
  }
  if (list.length > 0) {
    const rows = list.map((c, idx) => [
      String(c.id || ('cls_' + Date.now() + '_' + idx)),
      String(c.name || '').trim(),
      idx + 1
    ]);
    classSheet.getRange(2, 1, rows.length, CLASS_HEADERS.length).setValues(rows);
  }

  // 若有班級更名，同步更新學生所屬班級名稱
  const oldNames = Object.keys(renameMap);
  if (oldNames.length > 0) {
    const studentSheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
    const sLastRow = studentSheet.getLastRow();
    if (sLastRow > 1) {
      const range = studentSheet.getRange(2, 2, sLastRow - 1, 1);
      const vals = range.getValues();
      let changed = false;
      for (let i = 0; i < vals.length; i++) {
        const cur = String(vals[i][0] || '');
        if (renameMap[cur]) {
          vals[i][0] = renameMap[cur];
          changed = true;
        }
      }
      if (changed) range.setValues(vals);
    }
  }
}

function saveConfig_(payload) {
  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_CONFIG, CONFIG_HEADERS);
  const lastRow = sheet.getLastRow();
  const map = {};

  if (lastRow > 1) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (rows[i][0]) map[String(rows[i][0])] = String(rows[i][1] || '');
    }
  }

  if (payload.benchmarks !== undefined) {
    map['benchmarks'] = JSON.stringify(payload.benchmarks);
  }
  if (payload.workSections !== undefined && Array.isArray(payload.workSections)) {
    writeSharedWork_(payload.workSections);
  }

  const out = Object.keys(map).map(k => [k, map[k]]);
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 2).clearContent();
  }
  if (out.length > 0) {
    sheet.getRange(2, 1, out.length, 2).setValues(out);
  }
}

/* ==================== 上課紀錄 ==================== */

/**
 * payload: { upserts: [{id, studentId, type, date, progress, note}], deletes: [id] }
 * 老師名字一律用登入者的名字（上課紀錄才記老師；請假／改期／停課／繳費不記）。
 */
function saveRecords_(payload, me) {
  const ups = Array.isArray(payload.upserts) ? payload.upserts : [];
  const dels = (Array.isArray(payload.deletes) ? payload.deletes : []).map(String);
  if (!ups.length && !dels.length) return;
  const sheet = ensureSheet_(getSpreadsheet_(), SHEET_RECORDS, RECORD_HEADERS);
  const now = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm');
  const last = sheet.getLastRow();
  const ids = last > 1 ? sheet.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];

  ups.forEach(function (u) {
    const id = String(u.id || '');
    const type = String(u.type || '');
    if (!id || RECORD_TYPES.indexOf(type) === -1) return;
    const row = [
      id, String(u.studentId || ''), type, String(u.date || ''),
      type === 'attend' ? String((me && me.name) || '') : '',
      u.progress ? "'" + String(u.progress).replace(/^'/, '') : '',
      String(u.note || '').slice(0, 200), "'" + now
    ];
    const idx = ids.indexOf(id);
    if (idx === -1) {
      sheet.appendRow(row);
      ids.push(id);
    } else {
      sheet.getRange(idx + 2, 1, 1, RECORD_HEADERS.length).setValues([row]);
    }
  });

  // 由下往上刪，列號才不會跑掉
  const rows = [];
  dels.forEach(function (id) { const i = ids.indexOf(id); if (i !== -1) rows.push(i + 2); });
  rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sheet.deleteRow(r); });
}

function deleteStudentRecords_(studentId) {
  const sheet = ensureSheet_(getSpreadsheet_(), SHEET_RECORDS, RECORD_HEADERS);
  const last = sheet.getLastRow();
  if (last < 2) return;
  const vals = sheet.getRange(2, 2, last - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]) === studentId) sheet.deleteRow(i + 2);
  }
}

/** 改自己的老師名字（上課紀錄顯示用） */
function handleUpdateProfile_(me, name) {
  name = String(name || '').trim().slice(0, 40);
  if (!name) return jsonResponse_({ ok: false, error: '請輸入老師名字' });
  if (me.uid === 'admin') {
    PropertiesService.getScriptProperties().setProperty('ADMIN_NAME', name);
  } else {
    const user = readUsers_().filter(function (u) { return u.id === me.uid; })[0];
    if (!user) return authRequired_();
    getUsersSheet_().getRange(user.row, 3).setValue(name);
  }
  me.name = name;
  return jsonResponse_({ ok: true, me: publicMe_(me) });
}

/* ==================== 工作頁：全體老師共用 ==================== */

function getSharedSheet_() {
  const saved = DATA_SUFFIX_;
  DATA_SUFFIX_ = '';
  const sheet = ensureSheet_(getSpreadsheet_(), SHEET_SHARED, CONFIG_HEADERS);
  DATA_SUFFIX_ = saved;
  return sheet;
}

/** 讀共用工作資料；第一次用時以最大管理員原本 Config 裡的工作資料為起點 */
function readSharedWork_() {
  const sheet = getSharedSheet_();
  const last = sheet.getLastRow();
  if (last > 1) {
    const rows = sheet.getRange(2, 1, last - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === 'workSections' && rows[i][1]) {
        try { return JSON.parse(String(rows[i][1])); } catch (_) {}
      }
    }
  }
  const adminCfg = getSpreadsheet_().getSheetByName(SHEET_CONFIG);
  if (adminCfg && adminCfg.getLastRow() > 1) {
    const rows = adminCfg.getRange(2, 1, adminCfg.getLastRow() - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === 'workSections' && rows[i][1]) {
        try { return JSON.parse(String(rows[i][1])); } catch (_) {}
      }
    }
  }
  return null;
}

function writeSharedWork_(sections) {
  const sheet = getSharedSheet_();
  const last = sheet.getLastRow();
  if (last > 1) {
    const rows = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === 'workSections') {
        sheet.getRange(i + 2, 2).setValue(JSON.stringify(sections));
        return;
      }
    }
  }
  sheet.appendRow(['workSections', JSON.stringify(sections)]);
}

/**
 * 單一項目新增／修改／刪除：以最新的共用資料為準再改，
 * 不會把別的老師剛加的項目蓋掉。
 * payload: { op: 'save'|'delete', secId, oldLabel, item: {label, type, value} }
 */
function editWorkItem_(payload) {
  const sections = readSharedWork_() || JSON.parse(JSON.stringify(DEFAULT_WORK_SECTIONS));
  const sec = sections.filter(function (x) { return x.id === String(payload.secId || ''); })[0];
  if (!sec) throw new Error('找不到這個工作分類，請重新整理後再試');
  if (!Array.isArray(sec.items)) sec.items = [];
  const oldLabel = payload.oldLabel === undefined || payload.oldLabel === null ? null : String(payload.oldLabel);
  const idx = oldLabel === null ? -1 : sec.items.map(function (it) { return String(it.label); }).indexOf(oldLabel);
  if (payload.op === 'delete') {
    if (idx !== -1) sec.items.splice(idx, 1);
  } else {
    const it = payload.item || {};
    const item = {
      label: String(it.label || '').trim().slice(0, 80),
      type: ['copy', 'link', 'text'].indexOf(it.type) === -1 ? 'text' : it.type,
      value: String(it.value || '').slice(0, 2000)
    };
    if (!item.label) throw new Error('請輸入項目名稱');
    if (idx !== -1) sec.items[idx] = item; else sec.items.push(item);
  }
  writeSharedWork_(sections);
}

function batchImport_(payload) {
  const items = Array.isArray(payload.students) ? payload.students : [];
  if (items.length === 0) return;

  // 逐筆以前端給的 id upsert：有就覆寫、沒有才新增，逾時重送也不會多一筆
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    if (!item.id) item.id = 'stu_' + new Date().getTime() + '_' + i;
    upsertStudent_(item);
  }
}

/* ==================== 每週出缺勤自動恢復 ==================== */

/**
 * 新的一週（週一起）：適用日期早於本週一的「本週請假／本週改期」自動恢復為正常出席，
 * 並清空請假備註與已備課勾選；「暫時停課」維持不變。
 * 回傳是否有資料被修改。
 */
function applyWeeklyAttendanceReset_() {
  const ss = getSpreadsheet_();
  const sheet = ensureSheet_(ss, SHEET_STUDENTS, STUDENT_HEADERS);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;

  const tz = 'Asia/Taipei';
  const now = new Date();
  const dow = Number(Utilities.formatDate(now, tz, 'u')); // 1 = 週一 ... 7 = 週日
  const mondayIso = Utilities.formatDate(new Date(now.getTime() - (dow - 1) * 86400000), tz, 'yyyy-MM-dd');
  const todayIso = Utilities.formatDate(now, tz, 'yyyy-MM-dd');

  const range = sheet.getRange(2, 1, lastRow - 1, STUDENT_HEADERS.length);
  const values = range.getValues();
  let changed = false;

  for (let i = 0; i < values.length; i++) {
    const r = values[i];
    const att = String(r[7] || '');
    // 正常上課不應留有請假／改期備註（修正舊版殘留的「12/06 請假」）
    if ((att === 'normal' || att === '') && String(r[8] || '') !== '') {
      r[8] = '';
      changed = true;
      continue;
    }
    if (att !== 'leave' && att !== 'reschedule') continue;

    const ref = toIsoDateCell_(r[20]) || noteDateIso_(r[8], todayIso) || toIsoDateCell_(r[16]);
    if (!ref || ref >= mondayIso) continue;

    r[6] = false;      // isPrepped
    r[7] = 'normal';   // attendance
    r[8] = '';         // note
    r[20] = '';        // attendanceFor
    changed = true;
  }

  if (changed) range.setValues(values);
  return changed;
}

/** 將儲存格值（Date 或字串）轉為 yyyy-MM-dd，無法辨識則回傳空字串 */
function toIsoDateCell_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
  }
  const s = String(v || '').trim();
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

/** 從「11/29 請假」取出日期，年份取最接近今天的一年 */
function noteDateIso_(note, todayIso) {
  const m = String(note || '').match(/(\d{1,2})\/(\d{1,2})/);
  if (!m) return '';
  const mm = Number(m[1]);
  const dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
  const y = Number(todayIso.slice(0, 4));
  const today = new Date(y, Number(todayIso.slice(5, 7)) - 1, Number(todayIso.slice(8, 10)));
  let best = null;
  [y - 1, y, y + 1].forEach(function (yy) {
    const cand = new Date(yy, mm - 1, dd);
    if (!best || Math.abs(cand - today) < Math.abs(best - today)) best = cand;
  });
  return best.getFullYear() + '-' + ('0' + (best.getMonth() + 1)).slice(-2) + '-' + ('0' + best.getDate()).slice(-2);
}

/* ==================== 工具函式 ==================== */

function getSpreadsheet_() {
  if (!SPREADSHEET_ID || SPREADSHEET_ID.indexOf('在這裡貼上') !== -1) {
    throw new Error('請先在 Code.gs 頂部設定正確的 SPREADSHEET_ID');
  }
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

// 目前請求是哪位使用者的資料（管理員為空字串＝原本的工作表）
let DATA_SUFFIX_ = '';

function ensureSheet_(ss, name, headers) {
  if (DATA_SUFFIX_ && (name === SHEET_STUDENTS || name === SHEET_CLASSES || name === SHEET_CONFIG || name === SHEET_RECORDS)) {
    name = name + DATA_SUFFIX_;
  }
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastColumn() < headers.length) {
    // 舊版試算表自動補上新欄位表頭
    if (sheet.getMaxColumns() < headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

/* ==================== 帳號、登入與 Session ==================== */

function sha256Hex_(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function hashPassword_(password, salt) {
  let h = sha256Hex_(salt + ':' + password);
  for (let i = 0; i < HASH_ROUNDS; i++) h = sha256Hex_(h + salt);
  return h;
}

/** 逐字比對，不因前面字元不同就提早結束 */
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function normEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function getAdminCreds_() {
  const props = PropertiesService.getScriptProperties();
  return {
    email: normEmail_(props.getProperty('ADMIN_EMAIL')),
    password: props.getProperty('ADMIN_PASSWORD') || '',
    name: props.getProperty('ADMIN_NAME') || '管理員'
  };
}

function authRequired_(msg) {
  return jsonResponse_({ ok: false, authRequired: true, error: msg || '請重新登入' });
}

function getUsersSheet_() {
  const saved = DATA_SUFFIX_;
  DATA_SUFFIX_ = '';
  const sheet = ensureSheet_(getSpreadsheet_(), SHEET_USERS, USER_HEADERS);
  DATA_SUFFIX_ = saved;
  return sheet;
}

function readUsers_() {
  const sheet = getUsersSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, USER_HEADERS.length).getValues().map(function (r, i) {
    return {
      row: i + 2,
      id: String(r[0]), email: normEmail_(r[1]), name: String(r[2] || ''),
      salt: String(r[3] || ''), hash: String(r[4] || ''),
      status: String(r[5] || 'pending'), role: String(r[6] || 'user'),
      createdAt: String(r[7] || ''), reviewedAt: String(r[8] || ''), lastLoginAt: String(r[9] || '')
    };
  }).filter(function (u) { return u.id; });
}

function nowText_() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm');
}

/** 失敗次數：每個 Email 各自計算，另有全站上限，避免有人亂試把大家都鎖住 */
function loginLocked_(email) {
  const cache = CacheService.getScriptCache();
  return Number(cache.get('fail_' + sha256Hex_(email)) || 0) >= LOGIN_MAX_FAILS
    || Number(cache.get('fail_all') || 0) >= LOGIN_MAX_FAILS * 6;
}

function recordLoginFail_(email) {
  const cache = CacheService.getScriptCache();
  const key = 'fail_' + sha256Hex_(email);
  const n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), LOGIN_LOCK_SECONDS);
  cache.put('fail_all', String(Number(cache.get('fail_all') || 0) + 1), LOGIN_LOCK_SECONDS);
  return LOGIN_MAX_FAILS - n;
}

function handleLogin_(email, password) {
  email = normEmail_(email);
  password = String(password || '');
  if (!email || !password) return jsonResponse_({ ok: false, error: '請輸入 Email 和密碼' });
  if (loginLocked_(email)) return jsonResponse_({ ok: false, error: '密碼錯太多次，請 15 分鐘後再試' });
  Utilities.sleep(300);

  const admin = getAdminCreds_();
  let me = null;
  if (admin.email && admin.password && email === admin.email) {
    if (safeEqual_(password, admin.password)) {
      me = { uid: 'admin', email: admin.email, name: admin.name, role: 'admin', isSuper: true, pwv: sha256Hex_('admin:' + admin.password).slice(0, 16) };
    }
  } else {
    const user = readUsers_().filter(function (u) { return u.email === email; })[0];
    if (user && safeEqual_(hashPassword_(password, user.salt), user.hash)) {
      if (user.status === 'pending') return jsonResponse_({ ok: false, error: '帳號還在等待管理員審核' });
      if (user.status === 'rejected') return jsonResponse_({ ok: false, error: '註冊申請未通過，請聯絡管理員' });
      if (user.status !== 'approved') return jsonResponse_({ ok: false, error: '帳號已停用，請聯絡管理員' });
      me = { uid: user.id, email: user.email, name: user.name, role: user.role === 'admin' ? 'admin' : 'user', pwv: user.hash.slice(0, 16) };
      getUsersSheet_().getRange(user.row, 10).setValue(nowText_());
    }
  }

  if (!me) {
    const left = recordLoginFail_(email);
    return jsonResponse_({ ok: false, error: left > 0 ? `Email 或密碼錯誤（還可以再試 ${left} 次）` : '密碼錯太多次，請 15 分鐘後再試' });
  }
  CacheService.getScriptCache().remove('fail_' + sha256Hex_(email));

  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const expiresAt = Date.now() + SESSION_DAYS * 864e5;
  const props = PropertiesService.getScriptProperties();
  cleanupSessions_(props);
  props.setProperty('sess_' + sha256Hex_(token), JSON.stringify({ exp: expiresAt, uid: me.uid, pwv: me.pwv }));
  return jsonResponse_({ ok: true, session: token, expiresAt: expiresAt, me: publicMe_(me) });
}

function handleRegister_(body) {
  const email = normEmail_(body.email);
  const name = String(body.name || '').trim().slice(0, 40);
  const password = String(body.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse_({ ok: false, error: '請輸入正確的 Email' });
  if (!name) return jsonResponse_({ ok: false, error: '請輸入姓名' });
  if (password.length < 8) return jsonResponse_({ ok: false, error: '密碼至少要 8 個字' });

  const cache = CacheService.getScriptCache();
  const recent = Number(cache.get('signup_count') || 0);
  if (recent >= 10) return jsonResponse_({ ok: false, error: '註冊太頻繁，請稍後再試' });

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const admin = getAdminCreds_();
    const users = readUsers_();
    if (email === admin.email || users.some(function (u) { return u.email === email; })) {
      return jsonResponse_({ ok: false, error: '這個 Email 已經註冊過了' });
    }
    if (users.length >= MAX_USERS) {
      return jsonResponse_({ ok: false, error: '帳號數量已達上限，請聯絡管理員' });
    }
    const salt = Utilities.getUuid().replace(/-/g, '');
    const hash = hashPassword_(password, salt);
    const id = 'u' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    const now = nowText_();
    // 註冊完直接開通並登入（管理員可在後台停用）
    getUsersSheet_().appendRow([id, email, name, salt, hash, 'approved', 'user', now, now, now]);
    cache.put('signup_count', String(recent + 1), 3600);
    const me = { uid: id, email: email, name: name, role: 'user', pwv: hash.slice(0, 16) };
    const sess = issueSession_(me);
    return jsonResponse_({ ok: true, session: sess.session, expiresAt: sess.expiresAt, me: publicMe_(me), isNew: true });
  } finally {
    lock.releaseLock();
  }
}

/** 驗證登入：回傳 { uid, email, name, role, suffix }，失效回 null */
function verifySession_(token) {
  token = String(token || '');
  if (!token || token.length < 32) return null;
  const raw = PropertiesService.getScriptProperties().getProperty('sess_' + sha256Hex_(token));
  if (!raw) return null;
  let info;
  try { info = JSON.parse(raw); } catch (_) { return null; }
  if (!info || info.exp < Date.now()) return null;

  if (info.uid === 'admin') {
    const admin = getAdminCreds_();
    if (!admin.password || info.pwv !== sha256Hex_('admin:' + admin.password).slice(0, 16)) return null;
    return { uid: 'admin', email: admin.email, name: admin.name, role: 'admin', isSuper: true, suffix: '' };
  }
  const user = readUsers_().filter(function (u) { return u.id === info.uid; })[0];
  // 停用、刪除或改過密碼 → 舊的登入立刻失效
  if (!user || user.status !== 'approved' || info.pwv !== user.hash.slice(0, 16)) return null;
  return { uid: user.id, email: user.email, name: user.name, role: user.role === 'admin' ? 'admin' : 'user', suffix: '_' + user.id };
}

function publicMe_(me) {
  return { uid: me.uid, email: me.email, name: me.name, role: me.role, isSuper: Boolean(me.isSuper || me.uid === 'admin') };
}

function issueSession_(me) {
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const expiresAt = Date.now() + SESSION_DAYS * 864e5;
  const props = PropertiesService.getScriptProperties();
  cleanupSessions_(props);
  props.setProperty('sess_' + sha256Hex_(token), JSON.stringify({ exp: expiresAt, uid: me.uid, pwv: me.pwv }));
  return { session: token, expiresAt: expiresAt };
}

/** 自己改密碼：舊密碼對了才改；其他裝置的登入會失效，這台換發新的登入憑證 */
function handleChangePassword_(me, oldPassword, newPassword, currentToken) {
  oldPassword = String(oldPassword || '');
  newPassword = String(newPassword || '');
  if (newPassword.length < 8) return jsonResponse_({ ok: false, error: '新密碼至少要 8 個字' });
  if (loginLocked_(me.email)) return jsonResponse_({ ok: false, error: '密碼錯太多次，請 15 分鐘後再試' });

  let pwv;
  if (me.uid === 'admin') {
    const admin = getAdminCreds_();
    if (!safeEqual_(oldPassword, admin.password)) {
      recordLoginFail_(me.email);
      return jsonResponse_({ ok: false, error: '目前的密碼不對' });
    }
    PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD', newPassword);
    pwv = sha256Hex_('admin:' + newPassword).slice(0, 16);
  } else {
    const user = readUsers_().filter(function (u) { return u.id === me.uid; })[0];
    if (!user || !safeEqual_(hashPassword_(oldPassword, user.salt), user.hash)) {
      recordLoginFail_(me.email);
      return jsonResponse_({ ok: false, error: '目前的密碼不對' });
    }
    const salt = Utilities.getUuid().replace(/-/g, '');
    const hash = hashPassword_(newPassword, salt);
    getUsersSheet_().getRange(user.row, 4, 1, 2).setValues([[salt, hash]]);
    pwv = hash.slice(0, 16);
  }
  deleteSession_(currentToken);
  const sess = issueSession_({ uid: me.uid, pwv: pwv });
  return jsonResponse_({ ok: true, session: sess.session, expiresAt: sess.expiresAt });
}

function deleteSession_(token) {
  if (!token) return;
  PropertiesService.getScriptProperties().deleteProperty('sess_' + sha256Hex_(token));
}

function cleanupSessions_(props) {
  const all = props.getProperties();
  const now = Date.now();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('sess_') !== 0) return;
    try {
      if (JSON.parse(all[k]).exp < now) props.deleteProperty(k);
    } catch (_) {
      props.deleteProperty(k);
    }
  });
}

/* ==================== 管理員帳密設定頁（只有專案擁有者能開） ==================== */

/** 開網頁的人＝這個 Apps Script 的擁有者（匿名或其他人一律為空字串，不會相等） */
function isScriptOwner_() {
  const active = Session.getActiveUser().getEmail();
  const owner = Session.getEffectiveUser().getEmail();
  return Boolean(active && owner && active === owner);
}

function adminSetupPage_() {
  if (!isScriptOwner_()) {
    return HtmlService.createHtmlOutput('<p style="font-family:-apple-system,sans-serif;padding:24px">只有這個專案的擁有者可以開啟設定頁。</p>');
  }
  const current = getAdminCreds_();
  const prefill = current.email || Session.getActiveUser().getEmail();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{font-family:-apple-system,"PingFang TC",sans-serif;background:#F2F2F7;margin:0;padding:24px;display:flex;justify-content:center}
.card{background:#fff;border-radius:22px;padding:24px;max-width:380px;width:100%;box-shadow:0 8px 24px rgba(0,0,0,.08)}
h1{font-size:22px;margin:0 0 6px}p{color:#666;font-size:14px;margin:0 0 16px;line-height:1.5}
label{display:block;font-size:13px;font-weight:700;margin:12px 0 6px}
input{width:100%;box-sizing:border-box;font-size:17px;padding:12px;border:1px solid #ddd;border-radius:12px}
button{width:100%;margin-top:18px;min-height:50px;border:0;border-radius:14px;background:#1F2937;color:#fff;font-size:16px;font-weight:700}
#msg{margin-top:12px;font-weight:700;font-size:14px}
</style></head><body><div class="card">
<h1>捲耳貓教室・管理員帳密</h1>
<p>${current.password ? '已經設定過，送出會改成新的帳密（所有裝置的管理員登入會被登出）。' : '還沒設定管理員帳密，設定後就能在 App 登入。'}這一頁只有你看得到。</p>
<label for="em">管理員 Email</label><input id="em" type="email" value="${prefill.replace(/"/g, '&quot;')}" autocomplete="username">
<label for="pw">管理員密碼（至少 8 個字）</label><input id="pw" type="password" autocomplete="new-password">
<label for="pw2">再輸入一次密碼</label><input id="pw2" type="password" autocomplete="new-password">
<button id="go">儲存</button><div id="msg"></div>
</div><script>
document.getElementById('go').onclick = function () {
  var em = document.getElementById('em').value.trim(), pw = document.getElementById('pw').value, pw2 = document.getElementById('pw2').value, msg = document.getElementById('msg');
  if (pw.length < 8) { msg.style.color = '#c00'; msg.textContent = '密碼至少要 8 個字'; return; }
  if (pw !== pw2) { msg.style.color = '#c00'; msg.textContent = '兩次輸入的密碼不一樣'; return; }
  this.disabled = true; msg.style.color = '#666'; msg.textContent = '儲存中…';
  var btn = this;
  google.script.run
    .withSuccessHandler(function () { msg.style.color = '#15803D'; msg.textContent = '已儲存！現在可以到 App 用這組 Email 和密碼登入了。'; document.getElementById('pw').value = ''; document.getElementById('pw2').value = ''; btn.disabled = false; })
    .withFailureHandler(function (err) { msg.style.color = '#c00'; msg.textContent = '儲存失敗：' + (err && err.message ? err.message : err); btn.disabled = false; })
    .saveAdminSetup({ email: em, password: pw });
};
</script></body></html>`;
  return HtmlService.createHtmlOutput(html).setTitle('捲耳貓教室・管理員設定');
}

/** 設定頁按「儲存」時呼叫（再檢查一次是不是擁有者） */
function saveAdminSetup(form) {
  if (!isScriptOwner_()) throw new Error('只有專案擁有者可以設定');
  const email = normEmail_(form && form.email);
  const password = String((form && form.password) || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('請輸入正確的 Email');
  if (password.length < 8) throw new Error('密碼至少要 8 個字');
  PropertiesService.getScriptProperties().setProperties({ ADMIN_EMAIL: email, ADMIN_PASSWORD: password });
  return true;
}

/* ==================== 管理後台 ==================== */

function handleAdmin_(action, payload, me) {
  const sheet = getUsersSheet_();
  const users = readUsers_();
  const target = payload && payload.id ? users.filter(function (u) { return u.id === String(payload.id); })[0] : null;
  const isSuper = Boolean(me && me.isSuper);

  // 一般管理員不能動其他管理員；只有最大管理員可以
  if (target && target.role === 'admin' && !isSuper && action !== 'adminListUsers') {
    return jsonResponse_({ ok: false, error: '只有最大管理員可以變更其他管理員' });
  }

  if (action === 'adminSetStatus') {
    const status = String(payload.status || '');
    if (['approved', 'rejected', 'disabled', 'pending'].indexOf(status) === -1) {
      return jsonResponse_({ ok: false, error: '不支援的狀態' });
    }
    if (!target) return jsonResponse_({ ok: false, error: '找不到這個使用者' });
    sheet.getRange(target.row, 6).setValue(status);
    sheet.getRange(target.row, 9).setValue(nowText_());
  } else if (action === 'adminSetRole') {
    if (!isSuper) return jsonResponse_({ ok: false, error: '只有最大管理員可以新增或取消管理員' });
    if (!target) return jsonResponse_({ ok: false, error: '找不到這個使用者' });
    const role = payload.role === 'admin' ? 'admin' : 'user';
    if (role === 'admin' && target.status !== 'approved') return jsonResponse_({ ok: false, error: '請先通過註冊，再設為管理員' });
    sheet.getRange(target.row, 7).setValue(role);
  } else if (action === 'adminDeleteUser') {
    if (!target) return jsonResponse_({ ok: false, error: '找不到這個使用者' });
    sheet.deleteRow(target.row);
    if (payload.deleteData) {
      const ss = getSpreadsheet_();
      [SHEET_STUDENTS, SHEET_CLASSES, SHEET_CONFIG, SHEET_RECORDS].forEach(function (n) {
        const sh = ss.getSheetByName(n + '_' + target.id);
        if (sh) ss.deleteSheet(sh);
      });
    }
  } else if (action === 'adminCreateUser' || action === 'adminUpdateUser') {
    const email = normEmail_(payload.email);
    const name = String(payload.name || '').trim().slice(0, 40);
    const password = String(payload.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse_({ ok: false, error: '請輸入正確的 Email' });
    if (!name) return jsonResponse_({ ok: false, error: '請輸入姓名' });
    if (password && password.length < 8) return jsonResponse_({ ok: false, error: '密碼至少要 8 個字' });
    const admin = getAdminCreds_();
    const clash = email === admin.email || users.some(function (u) { return u.email === email && (!target || u.id !== target.id); });
    if (clash) return jsonResponse_({ ok: false, error: '這個 Email 已經有人用了' });
    if (action === 'adminCreateUser') {
      if (!password) return jsonResponse_({ ok: false, error: '請設定密碼' });
      if (users.length >= MAX_USERS) return jsonResponse_({ ok: false, error: '帳號數量已達上限' });
      const salt = Utilities.getUuid().replace(/-/g, '');
      const id = 'u' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
      sheet.appendRow([id, email, name, salt, hashPassword_(password, salt), 'approved', 'user', nowText_(), nowText_(), '']);
    } else {
      if (!target) return jsonResponse_({ ok: false, error: '找不到這個使用者' });
      sheet.getRange(target.row, 2, 1, 2).setValues([[email, name]]);
      if (password) {
        // 重設密碼：換新鹽與雜湊，他所有裝置的登入立刻失效
        const salt = Utilities.getUuid().replace(/-/g, '');
        sheet.getRange(target.row, 4, 1, 2).setValues([[salt, hashPassword_(password, salt)]]);
      }
    }
  } else if (action !== 'adminListUsers') {
    return jsonResponse_({ ok: false, error: '未知的後台操作：' + action });
  }

  SpreadsheetApp.flush();
  const ss = getSpreadsheet_();
  const list = readUsers_().map(function (u) {
    const stuSheet = ss.getSheetByName(SHEET_STUDENTS + '_' + u.id);
    const studentCount = stuSheet ? Math.max(0, stuSheet.getLastRow() - 1) : 0;
    return { id: u.id, email: u.email, name: u.name, status: u.status, role: u.role, createdAt: u.createdAt, reviewedAt: u.reviewedAt, lastLoginAt: u.lastLoginAt, studentCount: studentCount };
  });
  return jsonResponse_({ ok: true, users: list });
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
