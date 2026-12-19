# Ultrav PRO — Panduan Setup

Masa diperlukan: lebih kurang 20 minit. Ikut turutan A → E.

---

## A. Google Cloud: dapatkan OAuth Client ID (untuk butang "Log masuk dengan Google")

1. Buka https://console.cloud.google.com, kemudian cipta projek baru, contohnya **Ultrav**.
2. Pergi ke **APIs & Services → OAuth consent screen**:
   - User type: **External**
   - App name: `Ultrav`, support email: emel kau
   - Scopes: tak perlu tambah apa-apa (email dan profil asas sudah memadai)
   - Tekan **Publish app** supaya semua orang boleh log masuk, bukan pengguna ujian sahaja
3. Pergi ke **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - `https://USERNAME.github.io` (tukar kepada username GitHub kau)
     - `http://localhost:8000` (pilihan, untuk uji di komputer)
   - Authorized redirect URIs: biarkan kosong
4. Salin **Client ID** (berakhir dengan `.apps.googleusercontent.com`).

---

## B. Google Sheet + Apps Script (backend)

1. Cipta Google Sheet baru, contohnya **Ultrav Admin**.
2. Pergi ke **Extensions → Apps Script**, padam kod sedia ada, kemudian tampal isi `gas/Code.gs`.
3. Isi bahagian `CONFIG` di atas fail:
   - `GOOGLE_CLIENT_ID`: Client ID dari langkah A
   - `ADMIN_EMAIL`: emel yang akan terima notifikasi bayaran baru
   - `PRICE`, `MAX_DEVICES`: ikut suka (`MAX_DEVICES` mesti sama dengan nilai dalam `config.js`)
4. Pilih fungsi **setup** dalam dropdown, tekan **Run**, kemudian benarkan akses (Sheets, Drive, Gmail, URL Fetch).
   Fungsi ini akan cipta sheet *Pengguna*, *Pembayaran* dan *Sesi*, serta folder Drive **Ultrav - Resit Bayaran**.
5. Pergi ke **Deploy → New deployment → jenis Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
6. Salin **Web app URL** (berakhir dengan `/exec`).

> Bila kau ubah Code.gs selepas ini, pergi ke **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. Cara ini mengekalkan URL yang sama.

---

## C. Frontend: isi `config.js`

```js
API_URL: 'https://script.google.com/macros/s/XXXX/exec',
GOOGLE_CLIENT_ID: 'XXXX.apps.googleusercontent.com',
PRICE: 'RM19.90',
BANK: { name: 'Maybank', holder: 'NAMA KAU', account: '1234 5678 9012' },
QR_IMAGE: 'qr.png',
```

- Simpan **QR DuitNow** kau sebagai `qr.png` dalam folder yang sama. Kalau tiada fail ni, modal bayaran akan papar tab pindahan bank sahaja.
- Had pelan percuma boleh diubah dalam `FREE` (video sehari, resolusi maksimum, fps maksimum, HEVC).
- Kalau `API_URL` atau `GOOGLE_CLIENT_ID` dibiarkan kosong, sistem akaun dimatikan dan app jadi percuma tanpa had.

---

## D. Deploy ke GitHub Pages

1. Upload semua fail ke root repo (`index.html`, `config.js`, `smooth.js`, `sw.js`, `manifest.webmanifest`, ikon, `qr.png` dan **folder `models/`** dengan `rife46.onnx` (upload satu fail dalam satu commit)). Folder `gas/` tak perlu diupload, tapi tak salah kalau ada.
2. Pergi ke **Settings → Pages → Deploy from a branch → `main` / root**.
3. Buka `https://USERNAME.github.io/REPO/` dan uji log masuk.

> Selepas setiap kemas kini fail, naikkan `VERSION` dalam `sw.js` (contohnya `ultrav-v3`) supaya pengguna terima versi baru.

---

## E. Cara urus bayaran (harian)

1. Pengguna bayar melalui QR atau bank, kemudian upload resit dalam app.
2. Kau terima emel **"[Ultrav] Bayaran baru PAY-…"** yang mengandungi pautan resit.
3. Buka Sheet, pergi ke tab **Pembayaran**, dan klik mana-mana sel pada baris bayaran tersebut.
4. Pergi ke menu **Ultrav Admin → ✅ Luluskan bayaran**.
   Akaun pengguna terus jadi PRO, kod lesen dijana, dan pengguna terima emel.
5. Kalau resit palsu atau tak sepadan, guna **❌ Tolak bayaran** dan tulis sebabnya. Pengguna akan nampak sebab tu dan boleh hantar resit baru.

Menu lain:
- **Jadikan PRO secara manual**: untuk beri PRO percuma, contohnya kepada kawan atau influencer.
- **Tarik balik PRO**: untuk kes refund atau penyalahgunaan.
- **Reset peranti pengguna**: bila pengguna tukar telefon dan dah capai had peranti.

Pilihan tambahan: dalam Apps Script, pergi ke **Triggers → Add trigger → `cleanupSessions` → Time-driven → Day timer** untuk buang sesi lama secara automatik.

---

## Perlu tahu

- **Status PRO disahkan oleh server.** Setiap sesi disemak dengan GAS, jadi status PRO tak boleh dipalsukan dengan ubah localStorage sahaja.
- **Had percuma (2 video sehari, 200MB) dikira dalam browser.** Pengguna yang mahir boleh reset kiraan itu. Untuk tool begini, kesannya kecil, sebab ciri yang betul-betul bernilai (4K, 120fps, HEVC) memerlukan pengesahan PRO.
- **Had peranti:** hanya `MAX_DEVICES` peranti pertama yang log masuk boleh guna PRO. Peranti lain masih boleh log masuk, tapi kekal pada pelan percuma sehingga admin reset.
- **Resit disimpan dalam Drive kau** (folder *Ultrav - Resit Bayaran*) dan hanya kau yang boleh membukanya.
- Sebelum mula menjual, sediakan terma penggunaan, polisi refund dan dasar privasi. App ini menyimpan nama, emel Google dan resit pengguna.
- **Smooth Motion** paling laju pada Chrome atau Edge di komputer yang ada GPU (WebGPU). Pada telefon, atau browser tanpa WebGPU, ia guna CPU dan boleh jadi sangat perlahan (beberapa saat setiap bingkai). App akan papar sama ada AI sedang guna GPU atau CPU.
