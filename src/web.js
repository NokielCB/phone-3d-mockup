import * as THREE from 'three';
import { SPEC } from './phone.js';
import { drawStatusBar, font } from './placeholder.js';

// Web pages on the phone screen. Pages are rendered by the local capture
// server (server/capture.js) at the iPhone 16 Pro's 402 × 874 pt viewport;
// this module turns the result into textures, draws the iOS chrome on top and
// computes the scroll position for any point on the timeline.

const SCREEN_PT_H = 874;

// Insets in points for each interface style
export const UI_MODES = {
  safari: { top: 62, bottom: 86 },
  status: { top: 62, bottom: 0 },
  none: { top: 0, bottom: 0 },
};

export const viewportHeight = (mode) => SCREEN_PT_H - UI_MODES[mode].top - UI_MODES[mode].bottom;

export async function captureAvailable() {
  try {
    const r = await fetch('/api/capture/status');
    return r.ok && (await r.json()).available;
  } catch {
    return false;
  }
}

// Dev servers and LAN addresses are plain http
const LOCAL_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[\w-]+\.(local|test|localhost))(:\d+)?(\/|$)/i;

export function normalizeUrl(input) {
  let s = input.trim();
  if (!s) throw new Error('Wpisz adres strony.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `${LOCAL_HOST.test(s) ? 'http' : 'https'}://${s}`;
  const u = new URL(s);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Obsługiwane są tylko adresy http i https.');
  return u.href;
}

// Login window on the capture server's persistent browser profile
export async function loginApi(action, body) {
  const r = await fetch(`/api/login/${action}`, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Serwer nie odpowiada.');
  return data;
}

// ---------------------------------------------------------------------------
// Local sites: a single .html file or a whole folder with its assets

const SKIP_DIR = /(^|\/)(node_modules|\.git)(\/|$)/;

export async function uploadSite(files) {
  files = files.filter((f) => !SKIP_DIR.test(f.path));
  // Drop a shared root folder so paths are relative to the site itself
  const firsts = new Set(files.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')));
  if (firsts.size === 1 && !firsts.has('')) {
    const cut = [...firsts][0].length + 1;
    files = files.map((f) => ({ ...f, path: f.path.slice(cut) }));
  }
  const htmls = files.filter((f) => /\.html?$/i.test(f.path));
  if (!htmls.length) throw new Error('Nie znaleziono pliku .html.');
  const depth = (p) => p.split('/').length;
  htmls.sort((a, b) => depth(a.path) - depth(b.path) || (/(^|\/)index\.html?$/i.test(b.path) ? 1 : 0) - (/(^|\/)index\.html?$/i.test(a.path) ? 1 : 0));
  const entry = htmls[0].path;

  const total = files.reduce((s, f) => s + f.file.size, 0);
  if (files.length > 3000 || total > 300 * 1024 * 1024) throw new Error('Folder jest za duży (maks. 3000 plików / 300 MB).');

  const { id } = await (await fetch('/api/site', { method: 'POST' })).json();
  const queue = [...files];
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const r = await fetch(`/api/site/${id}/${f.path.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'PUT',
        body: f.file,
      });
      if (!r.ok) throw new Error((await r.json()).error || 'Nie udało się wysłać plików.');
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { siteId: id, entry, label: entry.split('/').pop() };
}

// Collects files from dropped directory entries (must be grabbed synchronously
// inside the drop event, then walked asynchronously).
export async function filesFromEntries(entries) {
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ path: prefix + entry.name, file });
    } else if (entry.isDirectory && !/^(node_modules|\.git)$/.test(entry.name)) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

// ---------------------------------------------------------------------------
// Capture

const loader = new THREE.TextureLoader();

async function loadTexture(src, anisotropy) {
  const tex = await loader.loadAsync(src);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

// Colour of the very top of the page as shown (page + pinned header), which
// Safari uses to tint the status bar.
export function sampleTopColor(pageImg, fixedImg) {
  const c = document.createElement('canvas');
  c.width = 40;
  c.height = 1;
  const g = c.getContext('2d', { willReadFrequently: true });
  for (const img of [pageImg, fixedImg]) {
    if (img) g.drawImage(img, 0, 0, img.width, Math.max(2, img.width / 200), 0, 0, 40, 1);
  }
  const d = g.getImageData(0, 0, 40, 1).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    gg += d[i + 1];
    b += d[i + 2];
  }
  const n = d.length / 4;
  return `rgb(${Math.round(r / n)}, ${Math.round(gg / n)}, ${Math.round(b / n)})`;
}

function thumbnail(img) {
  const c = document.createElement('canvas');
  c.width = 88;
  c.height = 88;
  // Top square of the page
  c.getContext('2d').drawImage(img, 0, 0, img.width, img.width, 0, 0, 88, 88);
  return c.toDataURL('image/jpeg', 0.8);
}

export async function capturePage(source, { mode, hideCookies, renderer }) {
  // `window` sources capture the live tab of the open browser window
  const r = await fetch(source.window ? '/api/window/capture' : '/api/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...source,
      viewportHeight: viewportHeight(mode),
      maxTexture: renderer.capabilities.maxTextureSize,
      hideCookies,
    }),
  });
  let data;
  try {
    data = await r.json();
  } catch {
    throw new Error('Serwer renderujący nie odpowiada — uruchom aplikację przez „npm run dev”.');
  }
  if (!r.ok) throw new Error(data.error || 'Nie udało się wyrenderować strony.');

  const aniso = renderer.capabilities.getMaxAnisotropy();
  const [page, fixed] = await Promise.all([
    loadTexture(data.page, aniso),
    data.fixed ? loadTexture(data.fixed, aniso) : null,
  ]);
  return {
    page,
    fixed,
    height: data.height,
    viewportHeight: data.viewportHeight,
    title: data.title,
    url: data.url,
    background: data.background,
    topColor: sampleTopColor(page.image, fixed?.image),
    thumb: thumbnail(page.image),
    mode,
  };
}

export function disposeWeb(web) {
  if (!web) return;
  web.page?.dispose();
  web.fixed?.dispose();
  web.chrome?.dispose();
}

// ---------------------------------------------------------------------------
// iOS chrome overlay (status bar, Safari bottom bar, home indicator)

export function luminance(css) {
  const m = css.match(/\d+(\.\d+)?/g)?.map(Number) || [255, 255, 255];
  return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
}

// Status bar area, tinted with the colour of the top of the page like Safari
// does. `pt` is the canvas scale in pixels per point.
export function drawPhoneTop(g, w, pt, mode, topColor) {
  g.fillStyle = topColor;
  g.fillRect(0, 0, w, UI_MODES[mode].top * pt);
  drawStatusBar(g, w, luminance(topColor) > 0.6 ? '#000' : '#fff', pt);
}

// Safari's bottom bar (address pill) and the home indicator, drawn at the
// bottom of an area `h` tall.
export function drawPhoneBottom(g, w, h, pt, mode, { background, label }) {
  let homeColor = luminance(background) > 0.6 ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.85)';

  if (mode === 'safari') {
    const top = h - UI_MODES.safari.bottom * pt;
    g.fillStyle = 'rgba(247,247,249,0.97)';
    g.fillRect(0, top, w, h - top);
    g.fillStyle = 'rgba(0,0,0,0.14)';
    g.fillRect(0, top, w, 0.5 * pt);

    // Address pill
    const px = 12 * pt;
    const py = top + 7 * pt;
    const pw = w - 24 * pt;
    const ph = 44 * pt;
    g.fillStyle = 'rgba(118,118,128,0.12)';
    g.beginPath();
    g.roundRect(px, py, pw, ph, 13 * pt);
    g.fill();

    const cy = py + ph / 2;
    g.fillStyle = '#000';
    g.textBaseline = 'middle';
    // "aA" page-settings button
    g.textAlign = 'left';
    g.font = font(600, 13 * pt);
    g.fillText('A', px + 16 * pt, cy + 1.5 * pt);
    g.font = font(600, 18 * pt);
    g.fillText('A', px + 25 * pt, cy + 0.5 * pt);

    // Domain with padlock
    g.font = font(500, 17 * pt);
    const text = label.length > 28 ? `${label.slice(0, 27)}…` : label;
    const tw = g.measureText(text).width;
    const lockW = 9 * pt;
    const x0 = w / 2 - (tw + lockW + 5 * pt) / 2;
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.beginPath();
    g.roundRect(x0, cy - 3 * pt, lockW, 8 * pt, 1.5 * pt);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 1.6 * pt;
    g.beginPath();
    g.arc(x0 + lockW / 2, cy - 3 * pt, 3 * pt, Math.PI, 0);
    g.stroke();
    g.fillStyle = '#000';
    g.fillText(text, x0 + lockW + 5 * pt, cy + 0.5 * pt);

    // Reload
    const rx = px + pw - 24 * pt;
    g.strokeStyle = '#000';
    g.lineWidth = 2 * pt;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(rx, cy, 7.5 * pt, -Math.PI * 0.35, Math.PI * 1.45);
    g.stroke();
    g.beginPath();
    g.moveTo(rx + 2 * pt, cy - 10.5 * pt);
    g.lineTo(rx + 6.5 * pt, cy - 7 * pt);
    g.lineTo(rx + 1.5 * pt, cy - 4 * pt);
    g.stroke();

    homeColor = 'rgba(0,0,0,0.85)';
  }

  g.fillStyle = homeColor;
  g.beginPath();
  g.roundRect(w / 2 - 70 * pt, h - 13 * pt, 140 * pt, 5 * pt, 2.5 * pt);
  g.fill();
}

export function drawChrome(mode, info) {
  if (mode === 'none') return null;
  const [w, h] = SPEC.displayPx;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  drawPhoneTop(g, w, 3, mode, info.topColor);
  drawPhoneBottom(g, w, h, 3, mode, info);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Shader inputs for the phone screen
export function webContent(web) {
  const m = UI_MODES[web.mode];
  return {
    page: web.page,
    fixed: web.fixed,
    chrome: web.chrome,
    topInset: m.top / SCREEN_PT_H,
    bottomInset: m.bottom / SCREEN_PT_H,
    viewportFrac: web.viewportHeight / web.height,
    background: web.background,
  };
}

// ---------------------------------------------------------------------------
// Scroll animation

const inOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

// Smooth scroll with a trapezoidal velocity profile: accelerate, glide at a
// constant speed, decelerate.
function trapezoid(p, r = 0.12) {
  const v = 1 / (1 - r);
  if (p < r) return (0.5 * v * p * p) / r;
  if (p > 1 - r) return 1 - (0.5 * v * (1 - p) ** 2) / r;
  return 0.5 * v * r + v * (p - r);
}

const RETURN_SHARE = 0.2;

function scrollDistance(web, o) {
  return Math.max(0, web.height - web.viewportHeight) * o.to;
}

function stepPlan(web, o) {
  const D = scrollDistance(web, o);
  const n = Math.max(1, Math.ceil(D / (o.stepSize * web.viewportHeight) - 0.01));
  const move = ((D / n) / o.speed) * 1.5;
  return { D, n, move, slot: move + o.stepPause };
}

// Timeline length that plays the configured scroll at the chosen speed.
export function webDuration(web, o) {
  const D = scrollDistance(web, o);
  if (o.style === 'none' || D < 1) return null;
  const move = o.style === 'steps' ? stepPlan(web, o).n * stepPlan(web, o).slot : D / o.speed;
  const total = o.startPause + o.endPause + move / (o.returnTop ? 1 - RETURN_SHARE : 1);
  return Math.min(Math.max(Math.round(total * 2) / 2, 2), 60);
}

// Scroll offset at time t, as a fraction of the page height.
export function scrollAt(t, duration, web, o) {
  const D = scrollDistance(web, o);
  if (o.style === 'none' || D < 1) return 0;
  let sp = o.startPause;
  let ep = o.endPause;
  if (sp + ep > duration * 0.8) {
    const k = (duration * 0.8) / (sp + ep);
    sp *= k;
    ep *= k;
  }
  const p = THREE.MathUtils.clamp((t - sp) / (duration - sp - ep), 0, 1);

  const down = (q) => {
    if (o.style === 'smooth') return D * trapezoid(q);
    const { n, move, slot } = stepPlan(web, o);
    const k = Math.min(Math.floor(q * n), n - 1);
    const local = q * n - k;
    const m = move / slot;
    const e = local < m ? inOutCubic(local / m) : 1;
    return (D * (k + e)) / n;
  };

  let d;
  if (!o.returnTop) d = down(p);
  else if (p < 1 - RETURN_SHARE) d = down(p / (1 - RETURN_SHARE));
  else d = D * (1 - inOutCubic((p - (1 - RETURN_SHARE)) / RETURN_SHARE));
  return d / web.height;
}
