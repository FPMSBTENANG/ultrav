# Ultrav

Sediakan video HD untuk TikTok terus dalam browser. Resolusi 720p hingga 4K, frame rate sampai 120fps, codec H.264 atau HEVC. Semua proses berlaku dalam peranti pengguna (WebCodecs + Mediabunny), tiada server dan tiada had.

## Deploy ke GitHub Pages
1. Buat repo baru, contohnya `ultrav`.
2. Upload semua fail dalam folder ini ke root repo.
3. Pergi ke Settings → Pages → Source: `Deploy from a branch`, branch `main`, folder `/ (root)`.
4. Tunggu 1–2 minit. App akan hidup di `https://<username>.github.io/ultrav/`.

## PRO (log masuk Google + bayaran QR/bank)
Ikut **SETUP.md** untuk hidupkan sistem akaun dan lesen PRO. Tanpa setup itu, app berjalan sebagai versi percuma tanpa had.

## Fail
- `index.html` — keseluruhan app (UI + enjin + akaun)
- `config.js` — tetapan (URL API, Client ID, harga, bank, had percuma)
- `gas/Code.gs` — backend Google Apps Script (lesen, bayaran, menu admin)
- `smooth.js` + `models/` — enjin Smooth Motion AI (RIFE v4.6 dalam format ONNX)
- `THIRD_PARTY.md` — lesen komponen pihak ketiga
- `manifest.webmanifest`, `sw.js`, `icon-*.png`, `icon.svg` — PWA (boleh install ke home screen, jalan offline selepas lawatan pertama)

## Nota teknikal
- Enjin: [Mediabunny](https://mediabunny.dev) 1.66.4 dari jsDelivr (lesen MPL-2.0).
- Browser yang disokong: Chrome/Edge 94+, Safari 17+ (termasuk iPhone). Firefox mungkin tiada encoder AAC/H.264.
- Untuk tukar versi cache selepas update, naikkan `VERSION` dalam `sw.js`.

## Smooth Motion AI (PRO)
- Menjana bingkai baru di antara bingkai asal (30→60fps untuk 2×, 30→120fps untuk 4×) menggunakan model RIFE v4.6.
- Berjalan dalam browser melalui onnxruntime-web: **WebGPU** (laju, perlukan GPU) atau WASM (perlahan, sebagai sandaran).
- Model: `models/rife46.onnx` (21MB). Upload satu fail sahaja dalam satu commit di web GitHub. Versi yang dipecahkan (`.json` dan `.part1`–`.part3`) turut disertakan sebagai sandaran kalau upload ditolak.
- AI dikira pada 720p (mod Pantas) atau 1080p (mod Terbaik), kemudian bingkai AI dibesarkan ke saiz output. Bingkai asal kekal resolusi penuh. Output dihadkan pada 120fps.
- Kali pertama, pengguna akan muat turun lebih kurang 50MB (model + enjin). Selepas itu, fail disimpan dalam cache browser.
- Tukar babak dikesan secara automatik. Pada babak yang bertukar, bingkai diulang supaya tiada bayang dua babak bercampur.

## Mod Salin (tanpa encode)
- Video H.264/HEVC disalin terus ke fail MP4 baru tanpa decode atau encode. Bitstream video kekal sama 100%, termasuk HDR (HLG/HDR10) dan 120fps asli. Prosesnya siap dalam sesaat.
- Dolby Vision (iPhone) kekal sebagai HDR dalam format HLG/HDR10, kerana metadata khas Dolby Vision tidak disalin.
- Mod Encode untuk video HDR menukar warna ke SDR melalui canvas supaya warna tak pudar.

## Enjin AI
- GPU dengan `shader-f16` → `models/rife46-fp16.onnx` (10.7MB, lebih laju). Kalau tak disokong, atau ujian pemanasan gagal → `rife46.onnx` (FP32). Tiada WebGPU → CPU (WASM).
- Mod AI: Kilat (960p), Pantas (1280p, default), Terbaik (1920p).
