import * as THREE from 'three';
import { LID_END, deviceAt, sampleMorph } from './devices.js';
import { font } from './placeholder.js';
import { drawPhoneBottom, drawPhoneTop, luminance, sampleTopColor } from './web.js';

// Page content for the responsive animation. The page is rendered at a dense
// row of widths between the iPhone and the MacBook ("layers"); while the
// display morphs, the two layers around the current width are cross-faded,
// so the layout reflows smoothly as the device grows. Each layer has its own
// browser chrome: iOS Safari, iPadOS Safari or Safari on macOS.

// Browser chrome per device class and interface style, in CSS px:
//   top: bars above the page, layout: height taken off the bottom of the
//   viewport, bottom: bottom overlay (bar or home indicator) over the page.
const INSETS = {
  phone: {
    safari: { top: 62, layout: 86, bottom: 86 },
    status: { top: 62, layout: 0, bottom: 34 },
    none: { top: 0, layout: 0, bottom: 0 },
  },
  tablet: {
    safari: { top: 74, layout: 0, bottom: 20 },
    status: { top: 24, layout: 0, bottom: 20 },
    none: { top: 0, layout: 0, bottom: 0 },
  },
  desktop: {
    safari: { top: 89, layout: 0, bottom: 0 },
    status: { top: 37, layout: 0, bottom: 0 },
    none: { top: 0, layout: 0, bottom: 0 },
  },
};

// The three devices are held still and need to be sharp; in-between layers
// are only seen in motion (and there are many of them).
const SHARP_DPR = { phone: 3, tablet: 2, desktop: 2 };
const MOTION_DPR = 1;

// Layers to render: { m, cls, cssW, vh (page viewport height), top, layout,
// bottom, dpr, sharp }. A layer is shown blended with its neighbours, so its
// viewport covers the tallest display among them.
export function responsivePlan(orientation, mode) {
  const samples = sampleMorph(orientation);
  const aspect = (m) => deviceAt(m, orientation).screen.aspect;
  return samples.map((s, i) => {
    const cssW = Math.round(deviceAt(s.m, orientation).screen.css);
    const ins = INSETS[s.cls][mode];
    let cssH = 0;
    for (const n of [samples[i - 1], s, samples[i + 1]]) {
      if (n) cssH = Math.max(cssH, cssW / aspect(n.m));
    }
    const vh = Math.ceil(cssH) - ins.top - ins.layout;
    const sharp = [0, 1, LID_END].some((k) => Math.abs(k - s.m) < 1e-6);
    const dpr = Math.min(sharp ? SHARP_DPR[s.cls] : MOTION_DPR, 3200 / cssW, 4000 / vh);
    return { m: s.m, cls: s.cls, cssW, vh, ...ins, dpr: Math.round(dpr * 100) / 100, sharp };
  });
}

// The two layers to show at morph position m and how far to blend into the
// second. The blend runs across the whole gap: each layer is scaled to the
// display while shown, and a gradual hand-over hides the small change in
// scale between neighbours (a quick one would make the page pulse).
export function layerPair(layers, m) {
  const n = layers.length;
  if (m <= layers[0].m) return { a: layers[0], b: layers[0], mix: 0 };
  if (m >= layers[n - 1].m) return { a: layers[n - 1], b: layers[n - 1], mix: 0 };
  let i = 0;
  while (layers[i + 1].m < m) i++;
  return { a: layers[i], b: layers[i + 1], mix: (m - layers[i].m) / (layers[i + 1].m - layers[i].m) };
}

// ---------------------------------------------------------------------------
// Browser chrome. Drawn in CSS px on a canvas scaled to the layer's density.

function dateLabel() {
  const d = new Date();
  const wd = d.toLocaleDateString('pl-PL', { weekday: 'short' });
  const mo = d.toLocaleDateString('pl-PL', { month: 'short' });
  return `${wd} ${d.getDate()} ${mo}`;
}

function stroke(g, color, width = 1.6) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
}

function chevron(g, x, y, dir, color) {
  stroke(g, color, 2);
  g.beginPath();
  g.moveTo(x + dir * 4, y - 8);
  g.lineTo(x - dir * 4, y);
  g.lineTo(x + dir * 4, y + 8);
  g.stroke();
}

function sidebarIcon(g, x, y, color) {
  stroke(g, color);
  g.beginPath();
  g.roundRect(x - 11, y - 8.5, 22, 17, 3.5);
  g.stroke();
  g.beginPath();
  g.moveTo(x - 3.5, y - 8.5);
  g.lineTo(x - 3.5, y + 8.5);
  g.stroke();
}

function shareIcon(g, x, y, color) {
  stroke(g, color);
  g.beginPath();
  g.moveTo(x - 3.5, y - 3);
  g.lineTo(x - 7.5, y - 3);
  g.lineTo(x - 7.5, y + 9);
  g.lineTo(x + 7.5, y + 9);
  g.lineTo(x + 7.5, y - 3);
  g.lineTo(x + 3.5, y - 3);
  g.moveTo(x, y + 3);
  g.lineTo(x, y - 10);
  g.moveTo(x - 4, y - 6.5);
  g.lineTo(x, y - 10.5);
  g.lineTo(x + 4, y - 6.5);
  g.stroke();
}

function plusIcon(g, x, y, color) {
  stroke(g, color, 1.8);
  g.beginPath();
  g.moveTo(x - 8, y);
  g.lineTo(x + 8, y);
  g.moveTo(x, y - 8);
  g.lineTo(x, y + 8);
  g.stroke();
}

function tabsIcon(g, x, y, color) {
  stroke(g, color);
  g.beginPath();
  g.roundRect(x - 8, y - 5, 13, 13, 3);
  g.moveTo(x - 4, y - 9);
  g.lineTo(x + 6, y - 9);
  g.quadraticCurveTo(x + 9, y - 9, x + 9, y - 6);
  g.lineTo(x + 9, y + 4);
  g.stroke();
}

function lockIcon(g, x, y, color) {
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x - 4, y - 1.5, 8, 7, 1.5);
  g.fill();
  stroke(g, color, 1.4);
  g.beginPath();
  g.arc(x, y - 1.5, 2.6, Math.PI, 0);
  g.stroke();
}

// Wi-Fi fan with its tip at (x, y)
function wifiIcon(g, x, y, size, color) {
  g.fillStyle = color;
  stroke(g, color, size * 0.14);
  for (const k of [0.3, 0.62, 0.95]) {
    g.beginPath();
    if (k === 0.3) {
      g.moveTo(x, y);
      g.arc(x, y, size * k, -Math.PI * 0.75, -Math.PI * 0.25);
      g.fill();
    } else {
      g.arc(x, y, size * k, -Math.PI * 0.75, -Math.PI * 0.25);
      g.stroke();
    }
  }
}

function batteryIcon(g, x, y, w, h, color) {
  g.save();
  g.globalAlpha = 0.45;
  stroke(g, color, 1.1);
  g.beginPath();
  g.roundRect(x, y, w, h, h * 0.3);
  g.stroke();
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x + w + 1.2, y + h * 0.33, 1.6, h * 0.34, 0.8);
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.roundRect(x + 2, y + 2, w - 4, h - 4, h * 0.2);
  g.fill();
  g.restore();
}

// Address field text: padlock + domain, centred at (cx, cy)
function addressText(g, label, cx, cy, size, maxW, color) {
  g.font = font(500, size);
  let text = label;
  while (text.length > 4 && g.measureText(text).width > maxW - 30) text = `${text.slice(0, -2)}…`;
  const tw = g.measureText(text).width;
  const x0 = cx - (tw + 14) / 2;
  lockIcon(g, x0 + 4, cy - 1, 'rgba(0,0,0,0.5)');
  g.fillStyle = color;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(text, x0 + 14, cy + 0.5);
}

function homeIndicator(g, w, h, width, background) {
  g.fillStyle = luminance(background) > 0.6 ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.85)';
  g.beginPath();
  g.roundRect(w / 2 - width / 2, h - 10, width, 5, 2.5);
  g.fill();
}

// iPadOS: status bar, then Safari's toolbar with a centred address field
function drawTabletTop(g, w, top, mode, { topColor, label }) {
  const safari = mode === 'safari';
  const bg = safari ? '#f7f7f8' : topColor;
  g.fillStyle = bg;
  g.fillRect(0, 0, w, top);

  const ink = luminance(bg) > 0.6 ? '#000' : '#fff';
  const cy = 13;
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = font(600, 14);
  g.fillText('9:41', 20, cy);
  const tw = g.measureText('9:41').width;
  g.font = font(500, 14);
  g.fillText(dateLabel(), 26 + tw, cy);
  batteryIcon(g, w - 47, cy - 6, 25, 12, ink);
  g.fillStyle = ink;
  g.textAlign = 'right';
  g.fillText('100%', w - 52, cy);
  wifiIcon(g, w - 60 - g.measureText('100%').width - 9, cy + 6, 14, ink);
  if (!safari) return;

  const ty = 24 + 25;
  const blue = '#007aff';
  sidebarIcon(g, 32, ty, blue);
  chevron(g, 76, ty, 1, blue);
  chevron(g, 108, ty, -1, 'rgba(60,60,67,0.3)');
  const fw = Math.min(Math.max(w * 0.42, 260), 560);
  const fx = (w - fw) / 2;
  g.fillStyle = 'rgba(118,118,128,0.12)';
  g.beginPath();
  g.roundRect(fx, ty - 18, fw, 36, 10);
  g.fill();
  g.fillStyle = '#000';
  g.textAlign = 'left';
  g.font = font(600, 11);
  g.fillText('A', fx + 13, ty + 1.5);
  g.font = font(600, 15);
  g.fillText('A', fx + 20, ty + 0.5);
  addressText(g, label, w / 2, ty, 15, fw - 60, '#000');
  shareIcon(g, w - 116, ty, blue);
  plusIcon(g, w - 76, ty, blue);
  tabsIcon(g, w - 36, ty, blue);
  g.fillStyle = 'rgba(0,0,0,0.12)';
  g.fillRect(0, top - 0.5, w, 0.5);
}

// macOS: menu bar (tall on notched MacBooks), then a maximised Safari window
function drawMacTop(g, w, mode, { label }) {
  const menu = 37;
  const ink = '#1d1d1f';
  const cy = menu / 2 + 0.5;
  g.fillStyle = '#ececee';
  g.fillRect(0, 0, w, menu);
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  let x = 22;
  g.font = font(700, 13.5);
  g.fillText('Safari', x, cy);
  x += g.measureText('Safari').width + 22;
  g.font = font(500, 13.5);
  for (const item of ['Plik', 'Edycja', 'Widok', 'Historia', 'Zakładki', 'Okno', 'Pomoc']) {
    g.fillText(item, x, cy);
    x += g.measureText(item).width + 20;
  }
  g.textAlign = 'right';
  const clock = `${dateLabel()}  9:41`;
  g.fillText(clock, w - 18, cy);
  const cw = g.measureText(clock).width;
  wifiIcon(g, w - 34 - cw, cy + 6, 15, ink);
  batteryIcon(g, w - 84 - cw, cy - 6, 24, 12, ink);
  if (mode !== 'safari') return;

  const th = 52;
  const ty = menu + th / 2;
  g.fillStyle = '#f6f6f6';
  g.fillRect(0, menu, w, th);
  g.fillStyle = 'rgba(0,0,0,0.1)';
  g.fillRect(0, menu, w, 0.5);
  ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(22 + i * 20, ty, 6, 0, Math.PI * 2);
    g.fill();
  });
  const grey = '#6e6e73';
  sidebarIcon(g, 102, ty, grey);
  chevron(g, 142, ty, 1, grey);
  chevron(g, 170, ty, -1, 'rgba(0,0,0,0.22)');
  const fw = Math.min(Math.max(w * 0.36, 320), 620);
  g.fillStyle = 'rgba(0,0,0,0.06)';
  g.beginPath();
  g.roundRect((w - fw) / 2, ty - 15, fw, 30, 8);
  g.fill();
  addressText(g, label, w / 2, ty, 13.5, fw, ink);
  shareIcon(g, w - 112, ty, grey);
  plusIcon(g, w - 74, ty, grey);
  tabsIcon(g, w - 36, ty, grey);
  g.fillStyle = 'rgba(0,0,0,0.12)';
  g.fillRect(0, menu + th - 0.5, w, 0.5);
}

const GAP = 4; // between the top and bottom strips of a chrome texture

function drawLayerChrome(layer, mode, info) {
  if (!layer.top && !layer.bottom) return null;
  const w = layer.cssW;
  const h = layer.top + GAP + layer.bottom;
  const dpr = Math.max(layer.dpr, 1);
  const c = document.createElement('canvas');
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext('2d');
  g.scale(c.width / w, c.height / h);

  if (layer.cls === 'phone') {
    if (layer.top) drawPhoneTop(g, w, 1, mode, info.topColor);
  } else if (layer.cls === 'tablet') {
    drawTabletTop(g, w, layer.top, mode, info);
  } else {
    drawMacTop(g, w, mode, info);
  }
  if (layer.bottom) {
    g.save();
    g.translate(0, h - layer.bottom);
    if (layer.cls === 'phone') drawPhoneBottom(g, w, layer.bottom, 1, mode, info);
    else homeIndicator(g, w, layer.bottom, 300, info.background);
    g.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = true;
  tex.anisotropy = 8;
  return { tex, h };
}

// (Re)draws every layer's browser chrome, e.g. after the address label changed
export function redrawChrome(layers, mode, label, renderer) {
  for (const L of layers || []) {
    L.chrome?.dispose();
    const c = drawLayerChrome(L, mode, { topColor: L.topColor, background: L.bg, label });
    L.chrome = c?.tex || null;
    L.chromeH = c?.h || 1;
    if (L.chrome && renderer) renderer.initTexture(L.chrome);
  }
}

export function disposeLayers(layers) {
  for (const L of layers || []) {
    L.page.dispose();
    L.chrome?.dispose();
  }
}

// ---------------------------------------------------------------------------
// Capture: the local server renders every layer and streams them back one by
// one (newline-delimited JSON), so progress can be shown.

const loader = new THREE.TextureLoader();

export async function captureResponsive(source, plan, { hideCookies, onProgress, signal }) {
  const r = await fetch('/api/capture/responsive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...source,
      hideCookies,
      shots: plan.map((p) => ({ cls: p.cls, w: p.cssW, h: p.vh, dpr: p.dpr, sharp: p.sharp })),
    }),
    signal,
  });
  if (!r.ok || !r.body) {
    let msg;
    try {
      msg = (await r.json()).error;
    } catch {
      // not JSON
    }
    throw new Error(msg || 'Serwer renderujący nie odpowiada — uruchom aplikację przez „npm run dev”.');
  }

  const shots = new Array(plan.length);
  let count = 0;
  const handle = (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.error) throw new Error(msg.error);
    shots[msg.shot] = msg;
    onProgress?.(++count, plan.length);
  };
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      handle(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  handle(buf);
  if (shots.some((s) => !s)) throw new Error('Nie udało się wyrenderować wszystkich układów strony.');
  return shots;
}

export async function buildLayers(plan, shots, { mode, label, renderer }) {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const layers = await Promise.all(
    plan.map(async (p, i) => {
      const shot = shots[i];
      const page = await loader.loadAsync(shot.image);
      page.colorSpace = THREE.SRGBColorSpace;
      page.anisotropy = aniso;
      return { ...p, cssW: shot.w, vh: shot.h, page, bg: shot.background, topColor: sampleTopColor(page.image) };
    }),
  );
  redrawChrome(layers, mode, label, renderer);
  for (const L of layers) renderer.initTexture(L.page);
  return layers;
}

// ---------------------------------------------------------------------------
// Built-in sample site, shown when no page is loaded: a small studio landing
// page with real breakpoints (menu → links at 760 px, 1 → 2 → 3 columns).

const DEMO_LABEL = 'twojastrona.pl';
const INK = '#16161d';
const MUTED = '#6a6a78';

function wrap(g, text, maxW) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const t = line ? `${line} ${word}` : word;
    if (line && g.measureText(t).width > maxW) {
      lines.push(line);
      line = word;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

function paragraph(g, text, x, y, maxW, size, color, lineH = 1.5) {
  g.font = font(400, size);
  g.fillStyle = color;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  const lines = wrap(g, text, maxW);
  lines.forEach((l, i) => g.fillText(l, x, y + i * size * lineH));
  return y + lines.length * size * lineH;
}

function heroArt(g, x, y, w, h) {
  const grad = g.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#6f5cff');
  grad.addColorStop(0.55, '#ff6fae');
  grad.addColorStop(1, '#ffb35c');
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(x, y, w, h, 24);
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = 'rgba(255,255,255,0.18)';
  g.beginPath();
  g.arc(x + w * 0.85, y + h * 0.15, h * 0.45, 0, Math.PI * 2);
  g.fill();
  // Floating "UI" cards
  const card = (cx, cy, cw, ch) => {
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.beginPath();
    g.roundRect(cx, cy, cw, ch, 14);
    g.fill();
    g.fillStyle = '#ece9ff';
    g.beginPath();
    g.roundRect(cx + 14, cy + 14, ch - 28, ch - 28, 10);
    g.fill();
    g.fillStyle = '#d9d6ea';
    g.beginPath();
    g.roundRect(cx + ch, cy + ch * 0.3, cw - ch - 16, 9, 4.5);
    g.roundRect(cx + ch, cy + ch * 0.58, (cw - ch - 16) * 0.6, 9, 4.5);
    g.fill();
  };
  card(x + w * 0.1, y + h * 0.22, w * 0.6, Math.min(78, h * 0.24));
  card(x + w * 0.3, y + h * 0.56, w * 0.6, Math.min(78, h * 0.24));
  g.restore();
}

const SERVICES = [
  ['Projekt graficzny', 'Spójny wygląd marki, od logo po każdy ekran strony.'],
  ['Strony WWW', 'Szybkie, czytelne i wygodne na każdym urządzeniu.'],
  ['Sklepy internetowe', 'Sprzedaż online z płatnościami i wysyłką.'],
  ['Pozycjonowanie SEO', 'Więcej odwiedzin z wyszukiwarki, bez reklam.'],
  ['Hosting i domeny', 'Wszystko w jednym miejscu, z kopią zapasową.'],
  ['Opieka techniczna', 'Aktualizacje i poprawki, kiedy ich potrzebujesz.'],
];
const ACCENTS = ['#6f5cff', '#ff6fae', '#ff9f43'];

function drawDemoPage(w, h, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext('2d');
  g.scale(c.width / w, c.height / h);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);

  const wide = w >= 760;
  const pad = w < 600 ? 20 : w < 1000 ? 36 : Math.max(56, (w - 1180) / 2);
  const inner = w - pad * 2;

  // Navigation: hamburger on small screens, links + button on wide ones
  const navH = wide ? 76 : 60;
  const ny = navH / 2;
  const logo = g.createLinearGradient(pad, ny - 15, pad + 30, ny + 15);
  logo.addColorStop(0, '#6f5cff');
  logo.addColorStop(1, '#ff6fae');
  g.fillStyle = logo;
  g.beginPath();
  g.roundRect(pad, ny - 15, 30, 30, 9);
  g.fill();
  g.fillStyle = INK;
  g.font = font(700, 18);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('Pracownia', pad + 40, ny);
  if (wide) {
    g.font = font(600, 14.5);
    const cta = 'Napisz do nas';
    const cw = g.measureText(cta).width + 36;
    g.fillStyle = INK;
    g.beginPath();
    g.roundRect(w - pad - cw, ny - 20, cw, 40, 20);
    g.fill();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.fillText(cta, w - pad - cw / 2, ny);
    g.font = font(500, 15);
    g.fillStyle = MUTED;
    g.textAlign = 'right';
    let x = w - pad - cw - 32;
    for (const link of ['Kontakt', 'Cennik', 'Realizacje', 'Oferta']) {
      g.fillText(link, x, ny);
      x -= g.measureText(link).width + 30;
    }
  } else {
    g.fillStyle = INK;
    for (let i = -1; i <= 1; i++) {
      g.beginPath();
      g.roundRect(w - pad - 22, ny + i * 7 - 1, 22, 2.2, 1.1);
      g.fill();
    }
  }
  g.fillStyle = 'rgba(0,0,0,0.06)';
  g.fillRect(0, navH - 1, w, 1);

  // Hero: text beside the artwork on wide screens, stacked on small ones
  let y = navH + (wide ? 60 : 30);
  const colW = wide ? inner * 0.5 : inner;
  g.font = font(600, 13);
  const pill = 'Strony, które pasują do ekranu';
  const pw = g.measureText(pill).width + 26;
  g.fillStyle = '#f0edff';
  g.beginPath();
  g.roundRect(pad, y, pw, 30, 15);
  g.fill();
  g.fillStyle = '#5b48f0';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(pill, pad + 13, y + 15);
  y += 48;

  const size = wide ? Math.min(Math.max(w * 0.04, 40), 58) : w < 480 ? 34 : 42;
  g.font = font(700, size);
  g.fillStyle = INK;
  g.textBaseline = 'top';
  const lines = wrap(g, 'Wygląda świetnie na każdym ekranie', colW);
  lines.forEach((l, i) => g.fillText(l, pad, y + i * size * 1.08));
  y += lines.length * size * 1.08 + 18;
  y = paragraph(g, 'Projektujemy strony, które same dopasowują się do telefonu, tabletu i laptopa.', pad, y, colW * 0.92, wide ? 18 : 16, MUTED);
  y += 26;

  g.font = font(600, 15);
  g.textBaseline = 'middle';
  const b1 = 'Zobacz realizacje';
  const b1w = w < 480 ? inner : g.measureText(b1).width + 44;
  const btn = g.createLinearGradient(pad, 0, pad + b1w, 0);
  btn.addColorStop(0, '#6f5cff');
  btn.addColorStop(1, '#ff6fae');
  g.fillStyle = btn;
  g.beginPath();
  g.roundRect(pad, y, b1w, 50, 25);
  g.fill();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.fillText(b1, pad + b1w / 2, y + 25);
  if (w >= 480) {
    const b2 = 'Cennik';
    const b2w = g.measureText(b2).width + 44;
    g.strokeStyle = 'rgba(0,0,0,0.14)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(pad + b1w + 12, y + 0.75, b2w, 48.5, 24.25);
    g.stroke();
    g.fillStyle = INK;
    g.fillText(b2, pad + b1w + 12 + b2w / 2, y + 25);
  }
  y += 50;

  if (wide) {
    const artW = inner * 0.44;
    const artY = navH + 50;
    heroArt(g, w - pad - artW, artY, artW, artW * 0.86);
    y = Math.max(y, artY + artW * 0.86) + 80;
  } else {
    y += 34;
    heroArt(g, pad, y, inner, inner * 0.66);
    y += inner * 0.66 + 56;
  }

  // Services: 1, 2 or 3 columns
  g.font = font(700, wide ? 30 : 24);
  g.fillStyle = INK;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillText('Co dla Ciebie zrobimy', pad, y);
  y += wide ? 58 : 46;
  const cols = w < 600 ? 1 : w < 1000 ? 2 : 3;
  const gap = wide ? 24 : 16;
  const cw = (inner - gap * (cols - 1)) / cols;
  const ch = 178;
  for (let i = 0; y < h; i++) {
    const [title, text] = SERVICES[i % SERVICES.length];
    const col = i % cols;
    const x = pad + col * (cw + gap);
    g.fillStyle = '#f5f5fa';
    g.beginPath();
    g.roundRect(x, y, cw, ch, 20);
    g.fill();
    const accent = ACCENTS[i % ACCENTS.length];
    g.fillStyle = accent;
    g.globalAlpha = 0.16;
    g.beginPath();
    g.roundRect(x + 22, y + 22, 44, 44, 13);
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(x + 44, y + 44, 9, 0, Math.PI * 2);
    g.fill();
    g.font = font(700, 17);
    g.fillStyle = INK;
    g.textBaseline = 'top';
    g.fillText(title, x + 22, y + 84);
    paragraph(g, text, x + 22, y + 112, cw - 44, 14.5, MUTED, 1.45);
    if (col === cols - 1) y += ch + gap;
  }

  return c;
}

export function demoLayers(plan, mode, renderer) {
  const layers = plan.map((p) => {
    const dpr = Math.min(p.dpr, 2);
    const page = new THREE.CanvasTexture(drawDemoPage(p.cssW, p.vh, dpr));
    page.colorSpace = THREE.SRGBColorSpace;
    page.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return { ...p, dpr, page, bg: '#ffffff', topColor: '#ffffff' };
  });
  redrawChrome(layers, mode, DEMO_LABEL, renderer);
  for (const L of layers) renderer.initTexture(L.page);
  return layers;
}
