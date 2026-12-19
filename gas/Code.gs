/**
 * ULTRAV — Backend lesen PRO (Google Apps Script + Google Sheets)
 *
 * Cara pasang: lihat SETUP.md. Ringkasnya:
 *   1. Buat Google Sheet baru → Extensions → Apps Script → tampal fail ini.
 *   2. Isi CONFIG di bawah (GOOGLE_CLIENT_ID dan ADMIN_EMAIL wajib).
 *   3. Jalankan fungsi setup() sekali dan benarkan akses.
 *   4. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 *   5. Salin URL /exec ke config.js di frontend.
 *
 * Aliran bayaran:
 *   Pengguna log masuk Google → bayar melalui QR/bank → upload resit
 *   → baris baru "MENUNGGU" dalam sheet Pembayaran + emel kepada admin
 *   → admin pilih baris → menu Ultrav Admin → Luluskan → pengguna jadi PRO + terima emel.
 */

const CONFIG = {
  GOOGLE_CLIENT_ID: 'ISI_CLIENT_ID_ANDA.apps.googleusercontent.com',
  ADMIN_EMAIL: 'emel.anda@gmail.com',
  PRICE: 'RM19.90',            // Untuk rekod & emel. Harga paparan diset dalam config.js frontend.
  MAX_DEVICES: 2,              // Bilangan peranti serentak bagi setiap akaun PRO
  SESSION_DAYS: 30,            // Tempoh sesi log masuk
  MAX_RECEIPT_MB: 8,
  RECEIPT_FOLDER_NAME: 'Ultrav - Resit Bayaran',
  APP_NAME: 'Ultrav'
};

const SH = {
  USERS: 'Pengguna',
  PAYMENTS: 'Pembayaran',
  SESSIONS: 'Sesi'
};

const HEADERS = {
  [SH.USERS]: ['Email', 'Nama', 'Gambar', 'Plan', 'Kod Lesen', 'Tarikh PRO', 'Peranti (JSON)', 'Tarikh Daftar', 'Log Masuk Terakhir'],
  [SH.PAYMENTS]: ['ID', 'Tarikh', 'Email', 'Nama', 'Rujukan', 'Jumlah', 'Kaedah', 'Resit', 'Catatan Pengguna', 'Status', 'Catatan Admin', 'Diproses Oleh', 'Tarikh Proses'],
  [SH.SESSIONS]: ['Token', 'Email', 'Peranti', 'Tamat']
};

// Indeks lajur (0-based)
const U = { EMAIL: 0, NAME: 1, PIC: 2, PLAN: 3, LICENSE: 4, PRO_SINCE: 5, DEVICES: 6, CREATED: 7, LAST: 8 };
const P = { ID: 0, DATE: 1, EMAIL: 2, NAME: 3, REF: 4, AMOUNT: 5, METHOD: 6, RECEIPT: 7, NOTE: 8, STATUS: 9, ADMIN_NOTE: 10, BY: 11, DONE: 12 };
const S = { TOKEN: 0, EMAIL: 1, DEVICE: 2, EXPIRES: 3 };

const STATUS = { PENDING: 'MENUNGGU', APPROVED: 'LULUS', REJECTED: 'DITOLAK' };

/* ============================== WEB API ============================== */

function doGet() {
  return json({ ok: true, app: CONFIG.APP_NAME + ' API', time: new Date().toISOString() });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (req.action) {
      case 'login': return json(apiLogin(req));
      case 'me': return json(apiMe(req));
      case 'pay': return json(apiPay(req));
      case 'logout': return json(apiLogout(req));
      default: return json({ ok: false, error: 'Tindakan tidak dikenali.' });
    }
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Log masuk: sahkan ID token Google, daftar/kemas kini pengguna, cipta sesi. */
function apiLogin(req) {
  const g = verifyGoogleToken_(req.idToken);
  const deviceId = cleanId_(req.deviceId);
  const deviceName = String(req.deviceName || '').slice(0, 80);
  if (!deviceId) throw new Error('ID peranti tidak sah.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(SH.USERS);
    let rowNo = findRow_(sh, U.EMAIL, g.email);
    const now = new Date();
    if (!rowNo) {
      sh.appendRow([g.email, g.name, g.picture, 'FREE', '', '', '[]', now, now]);
      rowNo = sh.getLastRow();
    } else {
      sh.getRange(rowNo, U.NAME + 1, 1, 2).setValues([[g.name, g.picture]]);
      sh.getRange(rowNo, U.LAST + 1).setValue(now);
    }
    touchDevice_(sh, rowNo, deviceId, deviceName);

    const token = Utilities.getUuid() + Utilities.getUuid().slice(0, 8);
    const exp = new Date(now.getTime() + CONFIG.SESSION_DAYS * 86400000);
    sheet_(SH.SESSIONS).appendRow([token, g.email, deviceId, exp]);
    return { ok: true, session: token, user: userView_(g.email, deviceId) };
  } finally {
    lock.releaseLock();
  }
}

/** Status akaun semasa. */
function apiMe(req) {
  const s = requireSession_(req);
  return { ok: true, user: userView_(s.email, s.device) };
}

/** Hantar resit bayaran. */
function apiPay(req) {
  const s = requireSession_(req);
  const f = req.file || {};
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (allowed.indexOf(f.mime) < 0) throw new Error('Resit mesti gambar (JPG/PNG/WebP) atau PDF.');
  const bytes = Utilities.base64Decode(String(f.data || ''));
  if (!bytes.length) throw new Error('Fail resit kosong.');
  if (bytes.length > CONFIG.MAX_RECEIPT_MB * 1024 * 1024) throw new Error('Fail resit melebihi ' + CONFIG.MAX_RECEIPT_MB + 'MB.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const users = sheet_(SH.USERS);
    const uRow = findRow_(users, U.EMAIL, s.email);
    const u = users.getRange(uRow, 1, 1, HEADERS[SH.USERS].length).getValues()[0];
    if (String(u[U.PLAN]).toUpperCase() === 'PRO') throw new Error('Akaun ini sudah PRO.');

    const pay = sheet_(SH.PAYMENTS);
    if (latestPayment_(s.email, STATUS.PENDING)) throw new Error('Bayaran anda sebelum ini masih dalam semakan.');

    const ref = refFor_(s.email);
    const id = 'PAY-' + Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 5).toUpperCase();
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[f.mime];
    const blob = Utilities.newBlob(bytes, f.mime, id + '_' + s.email.replace(/[^a-z0-9]/gi, '_') + '.' + ext);
    const file = receiptFolder_().createFile(blob);

    const method = ['QR', 'BANK'].indexOf(req.method) >= 0 ? req.method : 'QR';
    const note = String(req.note || '').slice(0, 300);
    pay.appendRow([id, new Date(), s.email, u[U.NAME], ref, CONFIG.PRICE, method, file.getUrl(), note, STATUS.PENDING, '', '', '']);

    notifyAdmin_(id, s.email, u[U.NAME], ref, method, file.getUrl(), note);
    return { ok: true, payment: { id: id, status: STATUS.PENDING }, user: userView_(s.email, s.device) };
  } finally {
    lock.releaseLock();
  }
}

function apiLogout(req) {
  const sh = sheet_(SH.SESSIONS);
  const row = findRow_(sh, S.TOKEN, String(req.session || ''));
  if (row) sh.deleteRow(row);
  return { ok: true };
}

/* ============================== HELPERS ============================== */

function verifyGoogleToken_(idToken) {
  if (!idToken) throw new Error('Token Google tiada.');
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Log masuk Google tidak sah. Cuba lagi.');
  const t = JSON.parse(res.getContentText());
  if (t.aud !== CONFIG.GOOGLE_CLIENT_ID) throw new Error('Client ID tidak sepadan. Semak CONFIG.');
  if (String(t.email_verified) !== 'true') throw new Error('Emel Google belum disahkan.');
  if (Number(t.exp) * 1000 < Date.now()) throw new Error('Sesi Google tamat. Log masuk semula.');
  return { email: String(t.email).toLowerCase(), name: t.name || t.email, picture: t.picture || '' };
}

function requireSession_(req) {
  const token = String(req.session || '');
  if (!token) throw new Error('SESSION');
  const sh = sheet_(SH.SESSIONS);
  const row = findRow_(sh, S.TOKEN, token);
  if (!row) throw new Error('SESSION');
  const v = sh.getRange(row, 1, 1, 4).getValues()[0];
  if (new Date(v[S.EXPIRES]).getTime() < Date.now()) { sh.deleteRow(row); throw new Error('SESSION'); }
  const deviceId = cleanId_(req.deviceId) || v[S.DEVICE];
  const users = sheet_(SH.USERS);
  const uRow = findRow_(users, U.EMAIL, v[S.EMAIL]);
  if (uRow) {
    users.getRange(uRow, U.LAST + 1).setValue(new Date());
    touchDevice_(users, uRow, deviceId, req.deviceName);
  }
  return { email: v[S.EMAIL], device: deviceId };
}

/** Rekod peranti pengguna (paling baru di depan). */
function touchDevice_(sh, rowNo, deviceId, deviceName) {
  if (!deviceId) return;
  const cell = sh.getRange(rowNo, U.DEVICES + 1);
  let list = [];
  try { list = JSON.parse(cell.getValue() || '[]'); } catch (e) { list = []; }
  const now = new Date().toISOString();
  const i = list.findIndex(function (d) { return d.id === deviceId; });
  if (i >= 0) { list[i].last = now; if (deviceName) list[i].name = String(deviceName).slice(0, 80); }
  else list.push({ id: deviceId, name: String(deviceName || 'Peranti').slice(0, 80), first: now, last: now });
  cell.setValue(JSON.stringify(list));
}

/** Data akaun yang dihantar ke frontend. */
function userView_(email, deviceId) {
  const sh = sheet_(SH.USERS);
  const row = findRow_(sh, U.EMAIL, email);
  const u = sh.getRange(row, 1, 1, HEADERS[SH.USERS].length).getValues()[0];
  let devices = [];
  try { devices = JSON.parse(u[U.DEVICES] || '[]'); } catch (e) { devices = []; }
  const isPro = String(u[U.PLAN]).toUpperCase() === 'PRO';

  // Had peranti: hanya MAX_DEVICES peranti pertama yang didaftarkan boleh guna PRO.
  const slot = devices.findIndex(function (d) { return d.id === deviceId; });
  const deviceAllowed = slot >= 0 && slot < CONFIG.MAX_DEVICES;

  const last = latestPayment_(email);
  return {
    email: u[U.EMAIL],
    name: u[U.NAME],
    picture: u[U.PIC],
    plan: isPro && deviceAllowed ? 'PRO' : 'FREE',
    isProAccount: isPro,
    deviceBlocked: isPro && !deviceAllowed,
    maxDevices: CONFIG.MAX_DEVICES,
    deviceCount: devices.length,
    license: isPro ? u[U.LICENSE] : '',
    proSince: u[U.PRO_SINCE] ? new Date(u[U.PRO_SINCE]).toISOString() : '',
    ref: refFor_(email),
    payment: last ? { id: last[P.ID], status: last[P.STATUS], adminNote: last[P.ADMIN_NOTE], date: new Date(last[P.DATE]).toISOString() } : null
  };
}

function latestPayment_(email, status) {
  const sh = sheet_(SH.PAYMENTS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return null;
  const rows = sh.getRange(2, 1, n, HEADERS[SH.PAYMENTS].length).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][P.EMAIL]).toLowerCase() === email && (!status || rows[i][P.STATUS] === status)) return rows[i];
  }
  return null;
}

function refFor_(email) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, email);
  return 'UV' + d.slice(0, 3).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').toUpperCase();
}

function newLicense_() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'UV';
  for (let g = 0; g < 3; g++) {
    out += '-';
    for (let i = 0; i < 4; i++) out += abc.charAt(Math.floor(Math.random() * abc.length));
  }
  return out;
}

function cleanId_(v) { return String(v || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64); }

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold').setBackground('#1b1c24').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function findRow_(sh, colIdx, value) {
  if (!value || sh.getLastRow() < 2) return 0;
  const hit = sh.getRange(2, colIdx + 1, sh.getLastRow() - 1, 1)
    .createTextFinder(String(value)).matchEntireCell(true).matchCase(false).findNext();
  return hit ? hit.getRow() : 0;
}

function receiptFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('RECEIPT_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* folder dibuang, cipta semula */ } }
  const f = DriveApp.createFolder(CONFIG.RECEIPT_FOLDER_NAME);
  props.setProperty('RECEIPT_FOLDER_ID', f.getId());
  return f;
}

function notifyAdmin_(id, email, name, ref, method, url, note) {
  if (!CONFIG.ADMIN_EMAIL || CONFIG.ADMIN_EMAIL.indexOf('@') < 0) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  MailApp.sendEmail({
    to: CONFIG.ADMIN_EMAIL,
    subject: '[' + CONFIG.APP_NAME + '] Bayaran baru ' + id + ' — ' + email,
    body: 'Bayaran PRO baru menunggu semakan.\n\n' +
      'ID: ' + id + '\nNama: ' + name + '\nEmel: ' + email + '\nRujukan: ' + ref + '\nKaedah: ' + method +
      '\nJumlah: ' + CONFIG.PRICE + '\nCatatan: ' + (note || '-') + '\nResit: ' + url +
      '\n\nSemak & luluskan: ' + ss.getUrl() + '\n(Pilih baris dalam sheet Pembayaran → menu Ultrav Admin → Luluskan bayaran)'
  });
}

/* ============================== ADMIN (menu dalam Sheet) ============================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Ultrav Admin')
    .addItem('✅ Luluskan bayaran (baris dipilih)', 'adminApprove')
    .addItem('❌ Tolak bayaran (baris dipilih)', 'adminReject')
    .addSeparator()
    .addItem('Jadikan PRO secara manual…', 'adminGrantManual')
    .addItem('Tarik balik PRO…', 'adminRevoke')
    .addItem('Reset peranti pengguna…', 'adminResetDevices')
    .addSeparator()
    .addItem('Setup / betulkan sheet', 'setup')
    .addToUi();
}

function setup() {
  [SH.USERS, SH.PAYMENTS, SH.SESSIONS].forEach(sheet_);
  const pay = sheet_(SH.PAYMENTS);
  const rule = SpreadsheetApp.newDataValidation().requireValueInList([STATUS.PENDING, STATUS.APPROVED, STATUS.REJECTED], true).build();
  pay.getRange('J2:J').setDataValidation(rule);
  const users = sheet_(SH.USERS);
  users.getRange('D2:D').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['FREE', 'PRO'], true).build());
  receiptFolder_();
  try { SpreadsheetApp.getUi().alert('Setup siap. Sheet Pengguna, Pembayaran dan Sesi sedia, folder resit dicipta dalam Drive.'); } catch (e) { /* dijalankan dari editor */ }
}

function adminApprove() {
  const ui = SpreadsheetApp.getUi();
  const row = selectedPaymentRow_();
  if (!row) return;
  const sh = sheet_(SH.PAYMENTS);
  const v = sh.getRange(row, 1, 1, HEADERS[SH.PAYMENTS].length).getValues()[0];
  if (v[P.STATUS] !== STATUS.PENDING) { ui.alert('Baris ini berstatus ' + v[P.STATUS] + ', bukan ' + STATUS.PENDING + '.'); return; }
  if (ui.alert('Luluskan ' + v[P.ID] + ' untuk ' + v[P.EMAIL] + '?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;

  const license = grantPro_(v[P.EMAIL]);
  sh.getRange(row, P.STATUS + 1).setValue(STATUS.APPROVED);
  sh.getRange(row, P.BY + 1, 1, 2).setValues([[Session.getActiveUser().getEmail() || 'admin', new Date()]]);

  MailApp.sendEmail({
    to: v[P.EMAIL],
    subject: CONFIG.APP_NAME + ' PRO anda sudah aktif 🎉',
    body: 'Hai ' + v[P.NAME] + ',\n\nBayaran anda (' + v[P.ID] + ') telah disahkan. Akaun ' + v[P.EMAIL] + ' kini PRO.\n\n' +
      'Kod lesen: ' + license + '\n\nBuka semula ' + CONFIG.APP_NAME + ' dan tekan "Semak status" (atau muat semula halaman). ' +
      'PRO boleh digunakan pada ' + CONFIG.MAX_DEVICES + ' peranti.\n\nTerima kasih!'
  });
  ui.alert('Siap. ' + v[P.EMAIL] + ' kini PRO (lesen ' + license + '). Emel pengesahan dihantar.');
}

function adminReject() {
  const ui = SpreadsheetApp.getUi();
  const row = selectedPaymentRow_();
  if (!row) return;
  const sh = sheet_(SH.PAYMENTS);
  const v = sh.getRange(row, 1, 1, HEADERS[SH.PAYMENTS].length).getValues()[0];
  if (v[P.STATUS] !== STATUS.PENDING) { ui.alert('Baris ini berstatus ' + v[P.STATUS] + '.'); return; }
  const r = ui.prompt('Tolak ' + v[P.ID], 'Sebab (akan dipaparkan kepada pengguna):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const reason = r.getResponseText() || 'Resit tidak dapat disahkan.';
  sh.getRange(row, P.STATUS + 1, 1, 2).setValues([[STATUS.REJECTED, reason]]);
  sh.getRange(row, P.BY + 1, 1, 2).setValues([[Session.getActiveUser().getEmail() || 'admin', new Date()]]);
  MailApp.sendEmail({
    to: v[P.EMAIL],
    subject: CONFIG.APP_NAME + ': bayaran ' + v[P.ID] + ' tidak dapat disahkan',
    body: 'Hai ' + v[P.NAME] + ',\n\nMaaf, bayaran anda tidak dapat disahkan.\nSebab: ' + reason +
      '\n\nAnda boleh hantar resit baru melalui ' + CONFIG.APP_NAME + '.'
  });
  ui.alert('Bayaran ditolak dan pengguna dimaklumkan.');
}

function adminGrantManual() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Jadikan PRO', 'Emel Google pengguna (dia mesti pernah log masuk sekali):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const email = r.getResponseText().trim().toLowerCase();
  if (!findRow_(sheet_(SH.USERS), U.EMAIL, email)) { ui.alert('Emel tidak dijumpai dalam sheet Pengguna.'); return; }
  const license = grantPro_(email);
  ui.alert(email + ' kini PRO. Lesen: ' + license);
}

function adminRevoke() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Tarik balik PRO', 'Emel pengguna:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const email = r.getResponseText().trim().toLowerCase();
  const sh = sheet_(SH.USERS);
  const row = findRow_(sh, U.EMAIL, email);
  if (!row) { ui.alert('Emel tidak dijumpai.'); return; }
  if (ui.alert('Tarik balik PRO untuk ' + email + '?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  sh.getRange(row, U.PLAN + 1).setValue('FREE');
  ui.alert(email + ' kini FREE.');
}

function adminResetDevices() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Reset peranti', 'Emel pengguna (semua peranti akan dilepaskan):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const email = r.getResponseText().trim().toLowerCase();
  const sh = sheet_(SH.USERS);
  const row = findRow_(sh, U.EMAIL, email);
  if (!row) { ui.alert('Emel tidak dijumpai.'); return; }
  sh.getRange(row, U.DEVICES + 1).setValue('[]');
  ui.alert('Peranti ' + email + ' direset. Peranti seterusnya yang log masuk akan didaftarkan semula.');
}

function grantPro_(email) {
  const sh = sheet_(SH.USERS);
  const row = findRow_(sh, U.EMAIL, email);
  const cur = sh.getRange(row, 1, 1, HEADERS[SH.USERS].length).getValues()[0];
  const license = cur[U.LICENSE] || newLicense_();
  sh.getRange(row, U.PLAN + 1, 1, 3).setValues([['PRO', license, cur[U.PRO_SINCE] || new Date()]]);
  return license;
}

function selectedPaymentRow_() {
  const ui = SpreadsheetApp.getUi();
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== SH.PAYMENTS) { ui.alert('Buka sheet "' + SH.PAYMENTS + '" dan pilih baris bayaran dahulu.'); return 0; }
  const row = sh.getActiveRange().getRow();
  if (row < 2) { ui.alert('Pilih baris bayaran (bukan tajuk).'); return 0; }
  return row;
}

/** Pilihan: cuci sesi tamat tempoh. Boleh set trigger harian pada fungsi ini. */
function cleanupSessions() {
  const sh = sheet_(SH.SESSIONS);
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const rows = sh.getRange(2, 1, n, 4).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (new Date(rows[i][S.EXPIRES]).getTime() < Date.now()) sh.deleteRow(i + 2);
  }
}
