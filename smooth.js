// ============================================================
//  ULTRAV Smooth Motion — AI frame interpolation (RIFE v4.6)
//  Berjalan dalam browser guna onnxruntime-web (WebGPU, fallback WASM).
//  Model: RIFE v4.6 (MIT) — https://github.com/hzwer/Practical-RIFE
// ============================================================

const ORT_VER = '1.31.1';
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VER}/dist/`;
const CACHE = 'ultrav-ai-v1';

let ort = null;
const sessions = {};      // model url -> InferenceSession
let backend = null;       // 'webgpu' | 'wasm'
let gpuF16 = false;       // GPU sokong shader-f16?

/** Pilih backend terbaik yang ada. */
async function pickBackend() {
  if (backend) return backend;
  backend = 'wasm';
  try {
    if (navigator.gpu) {
      const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const fallback = ad && (ad.isFallbackAdapter || (ad.info && ad.info.isFallbackAdapter));
      if (ad && !fallback) { backend = 'webgpu'; gpuF16 = ad.features.has('shader-f16'); }
    }
  } catch { /* kekal wasm */ }
  return backend;
}

/** Muat turun satu URL dengan kemajuan. */
async function download(url, onChunk) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Gagal muat turun model AI (${res.status}): ${url.split('/').pop()}`);
  const reader = res.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onChunk && onChunk(value.length);
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf;
}

/**
 * Muat model + simpan dalam Cache Storage.
 * Jika ada fail "<model>.json" (senarai bahagian), model dimuat turun sebagai
 * <model>.part1, .part2 ... dan dicantum. Ini kerana GitHub web hadkan saiz fail upload.
 */
async function fetchCached(url, onBytes) {
  let cache = null;
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) return await hit.arrayBuffer(); } catch { cache = null; }
  let buf;
  let man = null;
  try { const r = await fetch(url + '.json', { cache: 'no-cache' }); if (r.ok) man = await r.json(); } catch { man = null; }
  if (man && man.parts > 0) {
    const total = man.size || 0; let got = 0;
    const chunks = [];
    for (let i = 1; i <= man.parts; i++) {
      chunks.push(await download(`${url}.part${i}`, n => { got += n; onBytes && onBytes(got, total); }));
    }
    buf = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
    let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
    if (total && buf.length !== total) throw new Error('Model AI tidak lengkap. Semak semua fail .part dalam folder models/.');
  } else {
    let got = 0;
    buf = await download(url, n => { got += n; onBytes && onBytes(got, 0); });
  }
  try { if (cache) await cache.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* storan penuh: abaikan */ }
  return buf.buffer;
}

/** Ujian pemanasan: kompil shader GPU & pastikan output sah (tiada NaN). */
async function warmup(session) {
  const H = 64, W = 64, n = H * W, a = new Float32Array(3 * n), b = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { const x = i % W, y = (i / W) | 0; a[i] = x / W; a[n + i] = y / H; a[2 * n + i] = 0.5; b[i] = ((x + 3) % W) / W; b[n + i] = y / H; b[2 * n + i] = 0.5; }
  const r = await session.run({ img0: new ort.Tensor('float32', a, [1, 3, H, W]), img1: new ort.Tensor('float32', b, [1, 3, H, W]), timestep: new ort.Tensor('float32', new Float32Array([0.5]), [1]) });
  const o = r.out.data; let ok = true, sum = 0;
  for (let i = 0; i < o.length; i += 7) { if (!Number.isFinite(o[i])) { ok = false; break; } sum += o[i]; }
  if (ok && Math.abs(sum) < 1e-6) ok = false;          // output kosong = rosak
  return ok;
}

/**
 * Sediakan enjin. base: folder model (URL penuh berakhir '/'). onStatus(text) untuk paparan.
 * GPU dengan shader-f16 → model FP16 (separuh saiz, lebih laju). Gagal → FP32.
 * Pulangkan { backend, modelUrl, fp16 }.
 */
export async function prepare(base, onStatus = () => {}) {
  const be = await pickBackend();
  if (!ort) {
    onStatus('Memuatkan enjin AI…');
    ort = await import(ORT_BASE + 'ort.webgpu.min.mjs');
    ort.env.wasm.wasmPaths = ORT_BASE;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
    ort.env.logLevel = 'error';
  }
  const cands = [];
  if (be === 'webgpu' && gpuF16) cands.push({ file: 'rife46-fp16.onnx', ep: 'webgpu', fp16: true });
  if (be === 'webgpu') cands.push({ file: 'rife46.onnx', ep: 'webgpu', fp16: false });
  cands.push({ file: 'rife46.onnx', ep: 'wasm', fp16: false });
  let lastErr = null;
  for (const c of cands) {
    const url = base + c.file, key = url + '|' + c.ep;
    if (sessions[key]) { backend = c.ep; return { backend, modelUrl: key, fp16: c.fp16 }; }
    try {
      const buf = await fetchCached(url, (g, t) => onStatus(`Memuat turun model AI… ${t ? Math.round(g / t * 100) + '%' : (g / 1e6).toFixed(0) + 'MB'}`));
      onStatus(c.ep === 'webgpu' ? `Menyediakan GPU${c.fp16 ? ' (FP16)' : ''}…` : 'Menyediakan enjin CPU…');
      const s = await ort.InferenceSession.create(buf, { executionProviders: [c.ep], graphOptimizationLevel: 'all' });
      if (!(await warmup(s))) { try { s.release(); } catch {} throw new Error('Ujian model gagal'); }
      sessions[key] = s; backend = c.ep;
      return { backend, modelUrl: key, fp16: c.fp16 };
    } catch (e) { lastErr = e; console.warn('Model', c.file, c.ep, 'gagal:', e); }
  }
  throw lastErr || new Error('Enjin AI tak dapat dimulakan.');
}

/**
 * Cipta pemproses untuk Conversion.video.process.
 * opts: { MB, modelUrl, factor (2|4), width, height (saiz output), computeMax (sisi terpanjang untuk AI), onFrame(stats) }
 * Untuk setiap bingkai sumber, ia keluarkan (factor-1) bingkai AI + bingkai asal.
 * AI dikira pada resolusi kecil (computeMax) dan bingkai AI dibesarkan ke saiz output.
 * Bingkai asal kekal resolusi penuh.
 */
export function createInterpolator({ MB, modelUrl, factor, width: OW, height: OH, computeMax = 1280, pad = 32, sdrReal = false, onFrame }) {
  const session = sessions[modelUrl];
  if (!session) throw new Error('Enjin AI belum disediakan.');
  const k = Math.min(1, computeMax / Math.max(OW, OH));
  const W = Math.max(2, Math.round(OW * k / 2) * 2), H = Math.max(2, Math.round(OH * k / 2) * 2);
  const scaled = W !== OW || H !== OH;
  const Wp = Math.ceil(W / pad) * pad, Hp = Math.ceil(H / pad) * pad;
  const plane = Wp * Hp;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  const small = scaled ? new OffscreenCanvas(W, H) : null;
  const sctx = small && small.getContext('2d');
  const big = (scaled || sdrReal) ? new OffscreenCanvas(OW, OH) : null;
  const bctx = big && big.getContext('2d');
  if (bctx) bctx.imageSmoothingQuality = 'high';
  let prev = null;            // { tensor, small, t, d, sample }
  const stats = { ai: 0, cut: 0, ms: 0, computeW: W, computeH: H };

  function toTensor(rgba) {
    const a = new Float32Array(3 * plane);
    for (let y = 0; y < H; y++) {
      let si = y * W * 4, di = y * Wp;
      for (let x = 0; x < W; x++, si += 4, di++) {
        a[di] = rgba[si] / 255; a[plane + di] = rgba[si + 1] / 255; a[2 * plane + di] = rgba[si + 2] / 255;
      }
    }
    return new ort.Tensor('float32', a, [1, 3, Hp, Wp]);
  }
  function thumb(rgba) {             // ringkasan kecil untuk kesan tukar babak
    const out = []; const sx = Math.max(1, W >> 5), sy = Math.max(1, H >> 5);
    for (let y = 0; y < H; y += sy) for (let x = 0; x < W; x += sx) {
      const i = (y * W + x) * 4; out.push((rgba[i] * 0.3 + rgba[i + 1] * 0.59 + rgba[i + 2] * 0.11));
    }
    return out;
  }
  function isCut(a, b) {
    let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length > 38;        // purata beza > ~15% → tukar babak, jangan interpolasi
  }
  function toRGBA(data) {
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      let si = y * Wp, di = y * W * 4;
      for (let x = 0; x < W; x++, si++, di += 4) {
        out[di] = data[si] * 255; out[di + 1] = data[plane + si] * 255; out[di + 2] = data[2 * plane + si] * 255; out[di + 3] = 255;
      }
    }
    return out;
  }
  function makeSample(px, ts, dur) {
    if (!scaled) return new MB.VideoSample(px, { format: 'RGBA', codedWidth: W, codedHeight: H, timestamp: ts, duration: dur });
    sctx.putImageData(new ImageData(px, W, H), 0, 0);
    bctx.drawImage(small, 0, 0, OW, OH);
    return new MB.VideoSample(big, { timestamp: ts, duration: dur });
  }

  return async function process(sample) {
    ctx.drawImage(sample.toCanvasImageSource(), 0, 0, W, H);
    const rgba = ctx.getImageData(0, 0, W, H).data;
    const cur = { tensor: toTensor(rgba), small: thumb(rgba), t: sample.timestamp, d: sample.duration || 1 / 30 };
    const outFrames = [];

    if (prev) {
      const gap = cur.t - prev.t;
      const step = gap / factor;
      const cut = isCut(prev.small, cur.small);
      if (cut) stats.cut++;
      for (let j = 1; j < factor; j++) {
        const ts = prev.t + j * step;
        if (cut) {                     // ulang bingkai lama (resolusi penuh), elak bayang dua babak
          const c = prev.sample.clone(); c.setTimestamp(ts); c.setDuration(step);
          outFrames.push(c);
          continue;
        }
        const t0 = performance.now();
        const r = await session.run({ img0: prev.tensor, img1: cur.tensor, timestep: new ort.Tensor('float32', new Float32Array([j / factor]), [1]) });
        const px = toRGBA(r.out.data);
        r.out.dispose && r.out.dispose();
        outFrames.push(makeSample(px, ts, step));
        stats.ms += performance.now() - t0; stats.ai++;
      }
      prev.sample.close();
    }
    let real;
    if (sdrReal) {                     // HDR: tukar bingkai asal ke SDR melalui canvas
      bctx.drawImage(sample.toCanvasImageSource(), 0, 0, OW, OH);
      real = new MB.VideoSample(big, { timestamp: cur.t, duration: cur.d / factor });
    } else {
      real = sample.clone();
      real.setDuration(cur.d / factor);
    }
    outFrames.push(real);

    cur.sample = sample.clone();
    prev = cur;
    onFrame && onFrame(stats);
    return outFrames;
  };
}

export function info() { return { backend, ortVersion: ORT_VER }; }
