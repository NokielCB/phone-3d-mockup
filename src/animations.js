// Animation presets. Each key sets any of:
//   phone:  px py pz (scene units), rx ry rz (degrees, Euler order YXZ)
//   camera: az el (degrees around the phone), dist (multiplier), ty (look-at height)
//   device: m (responsive morph: 0 = iPhone, 1 = iPad, 2 = MacBook)
// Keys inherit values from the previous key; `ease` applies to the segment
// leading into that key. `responsive` presets morph the device and frame the
// camera around it automatically.

const DEFAULTS = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, az: 0, el: 0, dist: 1, ty: 0, m: 0 };

const EASE = {
  linear: (t) => t,
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  inOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  outCubic: (t) => 1 - (1 - t) ** 3,
  outQuint: (t) => 1 - (1 - t) ** 5,
};

const RAW = [
  {
    id: 'hero',
    name: 'Hero',
    duration: 8,
    keys: [
      { t: 0, ry: -28, rx: 8, rz: -2 },
      { t: 0.5, ry: 28, rx: -3, rz: 2, py: 0.03, ease: 'inOutSine' },
      { t: 1, ry: -28, rx: 8, rz: -2, py: 0, ease: 'inOutSine' },
    ],
  },
  {
    id: 'front',
    name: 'Na wprost',
    duration: 6,
    keys: [{ t: 0 }],
  },
  {
    id: 'spin',
    name: 'Obrót 360°',
    duration: 8,
    keys: [
      { t: 0, ry: 0, rx: 6 },
      { t: 1, ry: 360, ease: 'inOutQuad' },
    ],
  },
  {
    id: 'float',
    name: 'Lewitacja',
    duration: 6,
    keys: [
      { t: 0, py: -0.04, ry: -16, rx: 7, rz: -3 },
      { t: 0.5, py: 0.05, ry: -6, rx: 2, rz: 2, ease: 'inOutSine' },
      { t: 1, py: -0.04, ry: -16, rx: 7, rz: -3, ease: 'inOutSine' },
    ],
  },
  {
    id: 'rise',
    name: 'Wejście z dołu',
    duration: 6,
    keys: [
      { t: 0, py: -2.4, rx: 55, ry: -25, rz: 8 },
      { t: 0.55, py: 0, rx: 4, ry: -12, rz: 0, ease: 'outCubic' },
      { t: 1, py: 0.02, rx: 2, ry: -5, ease: 'inOutSine' },
    ],
  },
  {
    id: 'flip',
    name: 'Odwrócenie',
    duration: 7,
    keys: [
      { t: 0, ry: 205, rx: 6, rz: 2 },
      { t: 0.25, ry: 195, ease: 'inOutSine' },
      { t: 0.7, ry: -8, rx: 3, rz: 0, ease: 'inOutCubic' },
      { t: 1, ry: -3, ease: 'inOutSine' },
    ],
  },
  {
    id: 'zoom',
    name: 'Najazd na ekran',
    duration: 7,
    keys: [
      { t: 0, ry: -38, rx: 12, rz: -3, dist: 1.15 },
      { t: 1, ry: 0, rx: 0, rz: 0, dist: 0.62, ty: 0.22, ease: 'inOutCubic' },
    ],
  },
  {
    id: 'tilt',
    name: 'Perspektywa',
    duration: 8,
    keys: [
      { t: 0, ry: -36, rx: -12, rz: -13, el: -8, dist: 0.9 },
      { t: 0.5, ry: -24, rx: -6, rz: -9, el: -4, dist: 0.84, ease: 'inOutSine' },
      { t: 1, ry: -36, rx: -12, rz: -13, el: -8, dist: 0.9, ease: 'inOutSine' },
    ],
  },
  {
    id: 'slide',
    name: 'Wjazd z boku',
    duration: 6,
    keys: [
      { t: 0, px: 2.6, ry: -85, rz: 6 },
      { t: 0.6, px: 0, ry: -12, rz: 0, ease: 'outCubic' },
      { t: 1, ry: -4, ease: 'inOutSine' },
    ],
  },
  {
    id: 'orbit',
    name: 'Orbita kamery',
    duration: 10,
    keys: [
      { t: 0, az: -42, el: 12 },
      { t: 0.5, az: 42, el: -4, ease: 'inOutSine' },
      { t: 1, az: -42, el: 12, ease: 'inOutSine' },
    ],
  },
  {
    id: 'responsive',
    name: 'Responsywność',
    duration: 12,
    responsive: true,
    keys: [
      { t: 0, ry: -18, rx: 4, el: 3 },
      { t: 0.12, ry: -14, ease: 'inOutSine' },
      { t: 0.38, m: 1, ry: -16, rx: 2, el: 4 },
      { t: 0.5, ry: -12, ease: 'inOutSine' },
      { t: 0.82, m: 2, ry: -24, rx: 0, el: 13 },
      { t: 1, ry: -19, el: 11, ease: 'inOutSine' },
    ],
  },
  {
    id: 'free',
    name: 'Swobodna kamera',
    duration: 5,
    free: true,
    keys: [{ t: 0, ry: -18, rx: 4 }],
  },
];

export const ANIMATIONS = RAW.map((a) => {
  let prev = { ...DEFAULTS };
  const keys = a.keys.map((k) => {
    const full = { ...prev, ...k, ease: k.ease || 'inOutCubic' };
    prev = full;
    return full;
  });
  return { ...a, keys };
});

export function sampleAnimation(anim, p) {
  const keys = anim.keys;
  if (keys.length === 1 || p <= keys[0].t) return keys[0];
  const last = keys[keys.length - 1];
  if (p >= last.t) return last;
  let i = 1;
  while (keys[i].t < p) i++;
  const a = keys[i - 1];
  const b = keys[i];
  const e = EASE[b.ease]((p - a.t) / (b.t - a.t));
  const out = {};
  for (const k in DEFAULTS) out[k] = a[k] + (b[k] - a[k]) * e;
  return out;
}
