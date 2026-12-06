/**
 * 上班備課 — Google Apps Script 獨立型後端 API (Standalone)
 *
 * 使用方式：
 * 1. 建立一份新的 Google 試算表，複製網址列中的試算表 ID（/d/ 與 /edit 之間那段字串）。
 * 2. 開啟 https://script.google.com 建立新專案，將本檔案完整貼上。
 * 3. 填入下方的 SPREADSHEET_ID，並到「專案設定 → 指令碼屬性」新增 APP_PASSWORD（登入密碼）。
 * 4. 在上方函式下拉選單選擇 `setupSpreadsheet` 並執行一次，自動建立工作表與表頭。
 * 5. 點選「部署」→「新增部署作業」→ 類型選「網頁應用程式」：
 *    - 執行身分：我 (Me)
 *    - 誰可以存取：所有人 (Anyone)
 * 6. 複製部署後的 `/exec` 網址，貼到網頁「設定 → 進階設定」即可使用。
 */

const SPREADSHEET_ID = '17aKZ6zl828jZCuKW45jr7QuWr46CjBTlOW6P_RhuUww';
// 登入密碼不寫在程式碼裡（這份程式碼是公開的）：
// Apps Script 編輯器 → 左側齒輪「專案設定」→ 指令碼屬性 → 新增屬性 APP_PASSWORD
const SESSION_DAYS = 30;          // 登入後有效天數
const LOGIN_MAX_FAILS = 5;        // 連續輸錯幾次後暫時鎖定
const LOGIN_LOCK_SECONDS = 900;   // 鎖定 15 分鐘

const SHEET_STUDENTS = 'Students';
const SHEET_CLASSES = 'Classes';
const SHEET_CONFIG = 'Config';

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
    if (params.api !== '1') {
      return jsonResponse_({
        ok: true,
        message: '上班備課 API 運作正常，請帶上 ?api=1 存取資料。'
      });
    }

    if (!verifySession_(params.session)) {
      return authRequired_();
    }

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

    if (action === 'login') return handleLogin_(body.password);
    if (action === 'logout') {
      deleteSession_(body.session);
      return jsonResponse_({ ok: true });
    }

    if (!verifySession_(body.session)) {
      return authRequired_();
    }

    lock.waitLock(15000);

    if (action === 'getData') {
      applyWeeklyAttendanceReset_();
      SpreadsheetApp.flush();
      return jsonResponse_({ ok: true, data: getAllData_() });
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
        if (key === 'workSections') workSections = JSON.parse(val);
      } catch (_) {}
    }
  }

  return {
    students: students,
    classes: classes,
    benchmarks: benchmarks,
    workSections: workSections,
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
  if (lastRow <= 1) return;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === id) {
      sheet.deleteRow(i + 2);
      return;
    }
  }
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
  if (payload.workSections !== undefined) {
    map['workSections'] = JSON.stringify(payload.workSections);
  }

  const out = Object.keys(map).map(k => [k, map[k]]);
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 2).clearContent();
  }
  if (out.length > 0) {
    sheet.getRange(2, 1, out.length, 2).setValues(out);
  }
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

function ensureSheet_(ss, name, headers) {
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

/* ==================== 登入與 Session ==================== */

function sha256Hex_(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function getAppPassword_() {
  return PropertiesService.getScriptProperties().getProperty('APP_PASSWORD') || '';
}

/** 逐字比對，不因前面字元不同就提早結束 */
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function authRequired_(msg) {
  return jsonResponse_({ ok: false, authRequired: true, error: msg || '請重新登入' });
}

function handleLogin_(password) {
  const appPassword = getAppPassword_();
  if (!appPassword) {
    return jsonResponse_({ ok: false, error: '後端尚未設定登入密碼（指令碼屬性 APP_PASSWORD）' });
  }
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('login_fails') || 0);
  if (fails >= LOGIN_MAX_FAILS) {
    return jsonResponse_({ ok: false, error: '密碼錯太多次，請 15 分鐘後再試' });
  }
  Utilities.sleep(400); // 拖慢暴力猜測
  if (!safeEqual_(password || '', appPassword)) {
    cache.put('login_fails', String(fails + 1), LOGIN_LOCK_SECONDS);
    const left = LOGIN_MAX_FAILS - fails - 1;
    return jsonResponse_({ ok: false, error: left > 0 ? `密碼錯誤（還可以再試 ${left} 次）` : '密碼錯太多次，請 15 分鐘後再試' });
  }
  cache.remove('login_fails');

  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  const expiresAt = Date.now() + SESSION_DAYS * 864e5;
  const props = PropertiesService.getScriptProperties();
  cleanupSessions_(props);
  // 只存 token 的雜湊；改密碼後舊的登入全部失效（pw 指紋不符）
  props.setProperty('sess_' + sha256Hex_(token), JSON.stringify({
    exp: expiresAt,
    pw: sha256Hex_(appPassword).slice(0, 16)
  }));
  return jsonResponse_({ ok: true, session: token, expiresAt: expiresAt });
}

function verifySession_(token) {
  token = String(token || '');
  if (!token || token.length < 32) return false;
  const appPassword = getAppPassword_();
  if (!appPassword) return false;
  const raw = PropertiesService.getScriptProperties().getProperty('sess_' + sha256Hex_(token));
  if (!raw) return false;
  try {
    const info = JSON.parse(raw);
    return info.exp > Date.now() && info.pw === sha256Hex_(appPassword).slice(0, 16);
  } catch (_) {
    return false;
  }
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

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
