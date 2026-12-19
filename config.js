// ============================================================
//  ULTRAV — Tetapan app. Ubah fail ini sahaja, tak perlu sentuh index.html.
// ============================================================
window.ULTRAV_CONFIG = {
  // URL Web App GAS (berakhir dengan /exec). Kosongkan untuk matikan sistem akaun/PRO.
  API_URL: '',

  // OAuth Client ID dari Google Cloud Console (jenis "Web application").
  GOOGLE_CLIENT_ID: '',

  // Harga yang dipaparkan kepada pengguna
  PRICE: 'RM19.90',
  PRICE_NOTE: 'Bayaran sekali · guna selamanya',

  // Maklumat bayaran
  BANK: {
    name: 'Maybank',
    holder: 'NAMA PEMILIK AKAUN',
    account: '0000 0000 0000'
  },
  QR_IMAGE: 'qr.png',          // Ganti qr.png dengan QR DuitNow anda

  // Had pelan percuma
  FREE: {
    perDay: 2,                 // video sehari
    maxMB: 200,                // saiz fail maksimum (MB)
    maxRes: 1080,              // resolusi maksimum (720 / 1080 / 1440 / 2160)
    maxFps: 60,                // fps maksimum
    hevc: false                // benarkan HEVC untuk pengguna percuma?
  },

  // Folder model AI Smooth Motion (rife46.onnx & rife46-s05.onnx)
  MODEL_BASE: 'models/',

  // Bilangan peranti PRO (mesti sama dengan MAX_DEVICES dalam Code.gs)
  MAX_DEVICES: 2,

  // Hubungi (pilihan, dipaparkan dalam modal bayaran)
  SUPPORT: {
    whatsapp: '',              // contoh: '60123456789'
    email: ''
  }
};
