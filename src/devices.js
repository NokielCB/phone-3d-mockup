// Physical specs of the devices and the in-between shape for any point of the
// responsive morph: 0 = iPhone 16 Pro, 1 = iPad Pro 11", 2 = MacBook Air 13".
// All sizes are in millimetres; `css` is the display width in CSS pixels.

// iPhone 16 Pro, per Apple's published spec (149.6 × 71.5 × 8.25 mm, 6.3"
// 1206×2622 display).
export const SPEC = {
  W: 71.5,
  H: 149.6,
  D: 8.25,
  R: 12.2, // body corner radius
  bezel: 2.45, // body edge → active display area
  displayR: 9.9,
  island: { w: 20.9, h: 6.1, top: 1.8 }, // 126 × 37 pt, 11 pt from top
  displayPx: [1206, 2622],
};

const PHONE = {
  w: SPEC.W,
  h: SPEC.H,
  d: SPEC.D,
  rt: SPEC.R,
  rb: SPEC.R,
  bx: SPEC.bezel,
  bt: SPEC.bezel,
  bb: SPEC.bezel,
  drt: SPEC.displayR,
  drb: SPEC.displayR,
  css: 402,
};

// iPad Pro 11" (M4): 249.7 × 177.5 × 5.3 mm, 2420 × 1668 px at 264 ppi,
// i.e. 1210 × 834 pt.
function ipad(orientation) {
  const land = orientation !== 'portrait';
  const [w, h] = land ? [249.7, 177.5] : [177.5, 249.7];
  const [sw, sh] = land ? [232.8, 160.5] : [160.5, 232.8];
  const bx = (w - sw) / 2;
  const by = (h - sh) / 2;
  return { w, h, d: 5.3, rt: 16, rb: 16, bx, bt: by, bb: by, drt: 8, drb: 8, css: land ? 1210 : 834 };
}

// MacBook Air 13" (M3): 304.1 × 215 × 11.3 mm, 2560 × 1664 px at 224 ppi,
// shown at the default 1470 × 956 pt. `h` / `d` are the lid's.
export const MAC = {
  w: 304.1,
  h: 212,
  d: 4.6,
  rt: 11,
  rb: 11,
  bx: 6.9,
  bt: 7,
  bb: 16.3,
  drt: 3.5,
  drb: 0.6,
  css: 1470,
  baseDepth: 215,
  baseT: 6.8,
  tilt: 16, // lid leaning back from vertical, degrees
  notch: { w: 36.5, h: 6.3 },
};

const BODY_KEYS = ['w', 'h', 'd', 'rt', 'rb', 'bx', 'bt', 'bb', 'drt', 'drb'];

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
const smooth = (t) => t * t * (3 - 2 * t);
const span = (x, a, b) => smooth(clamp01((x - a) / (b - a)));

// Between 1 and 2 the iPad first reshapes into the lid (done at LID_END)
// while the keyboard deck swings out from under it (from FOLD_START).
export const LID_END = 1.6;
export const FOLD_START = 1.3;

// Which browser the page is shown in at a point of the morph
export const deviceClass = (m) => (m < 0.5 ? 'phone' : m < FOLD_START ? 'tablet' : 'desktop');

export function deviceAt(m, orientation = 'landscape') {
  const I = ipad(orientation);
  const [a, b, t] = m <= 1 ? [PHONE, I, clamp01(m)] : [I, MAC, span(m, 1, LID_END)];
  const s = {};
  for (const k of BODY_KEYS) s[k] = lerp(a[k], b[k], t);
  const sw = s.w - 2 * s.bx;
  const sh = s.h - s.bt - s.bb;
  // CSS px per mm of display, so the page scale changes smoothly too
  const ppm = lerp(a.css / (a.w - 2 * a.bx), b.css / (b.w - 2 * b.bx), t);
  const fold = span(m, FOLD_START, 2);
  return {
    ...s,
    screen: { w: sw, h: sh, aspect: sw / sh, css: sw * ppm },
    island: 1 - span(m, 0, 0.35),
    buttons: 1 - span(m, 0, 0.25),
    details: m < 1e-4, // camera plateau, ports, antenna bands
    tint: span(m, 0, 1), // titanium → aluminium
    frontCam: m <= 1 ? span(m, 0.6, 1) : 1 - span(m, 1, 1.25),
    notch: span(m, FOLD_START, LID_END),
    base: {
      len: MAC.baseDepth * fold,
      angle: (Math.PI / 2) * (1 - fold), // π/2: hanging below the lid, 0: flat
      tilt: ((MAC.tilt * Math.PI) / 180) * fold,
    },
  };
}

// Points of the morph at which the page is rendered. Each render is scaled to
// the display's width while shown, so neighbours are at most `rel` apart in
// CSS width (a constant ratio: ~10 px on a phone, ~37 px on a laptop) to keep
// that scaling invisible. A short gap where the browser changes lets the two
// cross-fade.
const SEGMENTS = [
  ['phone', 0, 0.475],
  ['tablet', 0.525, 1],
  ['tablet', 1, FOLD_START - 0.025],
  ['desktop', FOLD_START + 0.025, LID_END],
];

export function sampleMorph(orientation, rel = 0.025) {
  const css = (m) => deviceAt(m, orientation).screen.css;
  const out = [];
  for (const [cls, from, to] of SEGMENTS) {
    const wa = css(from);
    const wb = css(to);
    const n = Math.max(1, Math.ceil(Math.abs(Math.log(wb / wa)) / Math.log(1 + rel)));
    for (let k = 0; k <= n; k++) {
      if (k === 0 && out.at(-1)?.m === from) continue;
      let m = k === 0 ? from : to;
      if (k > 0 && k < n) {
        // css(m) is monotonic within a segment: invert it by bisection
        const target = wa * (wb / wa) ** (k / n);
        let lo = from;
        let hi = to;
        for (let i = 0; i < 32; i++) {
          const mid = (lo + hi) / 2;
          if ((css(mid) - target) * Math.sign(wb - wa) < 0) lo = mid;
          else hi = mid;
        }
        m = (lo + hi) / 2;
      }
      out.push({ m, cls });
    }
  }
  return out;
}
