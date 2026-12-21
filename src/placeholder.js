import * as THREE from 'three';
import { SPEC } from './phone.js';

export const font = (weight, size) => `${weight} ${size}px Inter, system-ui, -apple-system, sans-serif`;

// iOS status bar (time, signal, Wi-Fi, battery), vertically aligned with the
// Dynamic Island. `pt` is the canvas scale (3 = the display's native pixels).
export function drawStatusBar(g, w, color, pt = 3) {
  const sbY = (11 + 37 / 2) * pt;
  g.save();
  g.fillStyle = color;
  g.strokeStyle = color;
  g.textBaseline = 'middle';
  g.font = font(600, 17 * pt);
  g.textAlign = 'center';
  g.fillText('9:41', 64 * pt, sbY);
  // Signal bars
  const sx = w - 108 * pt;
  for (let i = 0; i < 4; i++) {
    const bh = (4 + i * 2.4) * pt;
    g.beginPath();
    g.roundRect(sx + i * 5.2 * pt, sbY + 5.5 * pt - bh, 3.4 * pt, bh, 1 * pt);
    g.fill();
  }
  // Wi-Fi
  g.lineCap = 'round';
  g.lineWidth = 2.2 * pt;
  const wx = w - 74 * pt;
  const wy = sbY + 5 * pt;
  for (const r of [3, 7, 11]) {
    g.beginPath();
    g.arc(wx, wy, r * pt, -Math.PI * 0.75, -Math.PI * 0.25);
    r === 3 ? g.fill() : g.stroke();
  }
  // Battery
  const bx = w - 52 * pt;
  g.lineWidth = 1.1 * pt;
  g.globalAlpha = 0.45;
  g.beginPath();
  g.roundRect(bx, sbY - 6.5 * pt, 25 * pt, 13 * pt, 4 * pt);
  g.stroke();
  g.beginPath();
  g.roundRect(bx + 26.5 * pt, sbY - 2 * pt, 1.6 * pt, 4 * pt, 1 * pt);
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.roundRect(bx + 2 * pt, sbY - 4.5 * pt, 19 * pt, 9 * pt, 2.5 * pt);
  g.fill();
  g.restore();
}

// Default screen: an iOS-style lock screen inviting the user to drop media.
// Drawn at the iPhone 16 Pro's native 1206 × 2622 resolution (3× scale).
export async function createPlaceholderTexture() {
  try {
    await Promise.all([
      document.fonts.load('600 60px Inter'),
      document.fonts.load('700 300px Inter'),
    ]);
  } catch {
    // Fall back to system fonts
  }

  const [w, h] = SPEC.displayPx;
  const pt = 3;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');

  // Wallpaper: dark base with soft colour fields
  g.fillStyle = '#0a0b14';
  g.fillRect(0, 0, w, h);
  const blob = (x, y, r, col) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
  };
  blob(w * 0.15, h * 0.18, w * 1.0, 'rgba(255,128,64,0.55)');
  blob(w * 0.95, h * 0.45, w * 1.0, 'rgba(120,70,255,0.55)');
  blob(w * 0.2, h * 0.85, w * 1.1, 'rgba(30,140,255,0.5)');
  blob(w * 0.8, h * 1.0, w * 0.8, 'rgba(255,60,140,0.35)');

  drawStatusBar(g, w, '#fff');

  // Lock-screen date & clock
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.textAlign = 'center';
  g.font = font(600, 21 * pt);
  const date = new Date().toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
  g.fillText(date.charAt(0).toUpperCase() + date.slice(1), w / 2, 118 * pt);
  g.font = font(700, 100 * pt);
  g.fillText('9:41', w / 2, 190 * pt);

  // Drop invitation card
  const cy = h * 0.6;
  const cw = 300 * pt;
  const ch = 190 * pt;
  g.fillStyle = 'rgba(255,255,255,0.14)';
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 1.2 * pt;
  g.setLineDash([7 * pt, 6 * pt]);
  g.beginPath();
  g.roundRect(w / 2 - cw / 2, cy - ch / 2, cw, ch, 28 * pt);
  g.fill();
  g.stroke();
  g.setLineDash([]);

  g.strokeStyle = '#fff';
  g.lineWidth = 3 * pt;
  g.beginPath();
  g.arc(w / 2, cy - 38 * pt, 24 * pt, 0, Math.PI * 2);
  g.moveTo(w / 2 - 11 * pt, cy - 38 * pt);
  g.lineTo(w / 2 + 11 * pt, cy - 38 * pt);
  g.moveTo(w / 2, cy - 49 * pt);
  g.lineTo(w / 2, cy - 27 * pt);
  g.stroke();

  g.fillStyle = '#fff';
  g.font = font(700, 22 * pt);
  g.fillText('Przeciągnij i upuść', w / 2, cy + 18 * pt);
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.font = font(500, 16 * pt);
  g.fillText('obraz lub wideo', w / 2, cy + 46 * pt);

  // Home indicator
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.beginPath();
  g.roundRect(w / 2 - 70 * pt, h - 13 * pt, 140 * pt, 5 * pt, 2.5 * pt);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { texture: tex, aspect: w / h };
}
