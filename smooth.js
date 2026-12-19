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

/** Pilih backend terbaik yang ada. */
async function pickBackend() {
  if (backend) return backend;
  backend = 'wasm';
  try {
    if (navigator.gpu) {
      const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const fallback = ad && (ad.isFallbackAdapter || (ad.info && ad.info.isFallbackAdapter));
      if (ad && !fallback) backend = 'webgpu';
    }
  } catch { /* kekal wasm */ }
  return backend;
}

/** Muat turun dengan kemajuan + simpan dalam Cache Storage. */
async function fetchCached(url, onBytes) {
  let cache = null;
  try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) return await hit.arrayBuffer(); } catch { cache = null; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Gagal muat turun model AI (${res.status}).`);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader();
  const parts = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onBytes && onBytes(got, total);
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  try { if (cache) await cache.put(url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* storan penuh: abaikan */ }
  return buf.buffer;
}

/**
 * Sediakan enjin. modelUrl: fail .onnx. onStatus(text) untuk paparan.
 * Pulangkan { backend }.
 */
export async function prepare(modelUrl, onStatus = () => {}) {
  const be = await pickBackend();
  if (!ort) {
    onStatus('Memuatkan enjin AI…');
    ort = await import(ORT_BASE + 'ort.webgpu.min.mjs');
    ort.env.wasm.wasmPaths = ORT_BASE;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
    ort.env.logLevel = 'error';
  }
  if (!sessions[modelUrl]) {
    const buf = await fetchCached(modelUrl, (g, t) => onStatus(`Memuat turun model AI… ${t ? Math.round(g / t * 100) + '%' : (g / 1e6).toFixed(0) + 'MB'}`));
    onStatus(be === 'webgpu' ? 'Menyediakan GPU…' : 'Menyediakan enjin CPU…');
    try {
      sessions[modelUrl] = await ort.InferenceSession.create(buf, { executionProviders: [be], graphOptimizationLevel: 'all' });
    } catch (e) {
      if (be !== 'webgpu') throw e;
      backend = 'wasm';
      sessions[modelUrl] = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    }
  }
  return { backend };
}

/**
 * Cipta pemproses untuk Conversion.video.process.
 * opts: { MB, modelUrl, factor (2|4), width, height, pad (32|64), onFrame(stats) }
 * Untuk setiap bingkai sumber, ia keluarkan (factor-1) bingkai AI + bingkai asal.
 */
export function createInterpolator({ MB, modelUrl, factor, width: W, height: H, pad = 32, onFrame }) {
  const session = sessions[modelUrl];
  if (!session) throw new Error('Enjin AI belum disediakan.');
  const Wp = Math.ceil(W / pad) * pad, Hp = Math.ceil(H / pad) * pad;
  const plane = Wp * Hp;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let prev = null;            // { tensor, small, t, d }
  const stats = { ai: 0, cut: 0, ms: 0 };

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
      for (let k = 1; k < factor; k++) {
        const ts = prev.t + k * step;
        if (cut) {                     // ulang bingkai lama, elak bayang dua babak
          outFrames.push(new MB.VideoSample(prev.rgba, { format: 'RGBA', codedWidth: W, codedHeight: H, timestamp: ts, duration: step }));
          continue;
        }
        const t0 = performance.now();
        const r = await session.run({ img0: prev.tensor, img1: cur.tensor, timestep: new ort.Tensor('float32', new Float32Array([k / factor]), [1]) });
        const px = toRGBA(r.out.data);
        r.out.dispose && r.out.dispose();
        stats.ms += performance.now() - t0; stats.ai++;
        outFrames.push(new MB.VideoSample(px, { format: 'RGBA', codedWidth: W, codedHeight: H, timestamp: ts, duration: step }));
      }
    }
    const real = sample.clone();
    real.setDuration(cur.d / factor);
    outFrames.push(real);

    cur.rgba = rgba;
    prev = cur;
    onFrame && onFrame(stats);
    return outFrames;
  };
}

export function info() { return { backend, ortVersion: ORT_VER }; }
