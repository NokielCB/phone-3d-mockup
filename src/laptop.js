import * as THREE from 'three';
import { morphable, roundedSlab } from './geometry.js';
import { MAC } from './devices.js';

// MacBook Air keyboard deck: the half of the laptop that swings out from under
// the lid at the end of the responsive morph. Built in "hinge space": the
// hinge runs along X through the origin, the deck top is the y = 0 plane and
// the deck extends towards +Z.

// US layout, key widths in units of one key pitch
const ROWS = [
  [['esc', 1.5], ...'F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12'.split(' ').map((k) => [k, 1]), ['', 1]],
  [...'` 1 2 3 4 5 6 7 8 9 0 - ='.split(' ').map((k) => [k, 1]), ['delete', 1.5]],
  [['tab', 1.5], ...'Q W E R T Y U I O P [ ] \\'.split(' ').map((k) => [k, 1])],
  [['caps lock', 1.75], ...'A S D F G H J K L ; \''.split(' ').map((k) => [k, 1]), ['return', 1.75]],
  [['shift', 2.25], ...'Z X C V B N M , . /'.split(' ').map((k) => [k, 1]), ['shift', 2.25]],
  [['fn', 1], ['control', 1], ['option', 1], ['command', 1.25], ['', 5], ['command', 1.25], ['option', 1], ['◀', 1], ['arrows', 1], ['▶', 1]],
];

function keyboardTexture() {
  const pxmm = 2048 / MAC.w;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = Math.round(MAC.baseDepth * pxmm);
  const g = c.getContext('2d');
  g.scale(pxmm, pxmm); // draw in millimetres

  const pitch = 18.9;
  const gap = 2.2;
  const rowW = 14.5 * pitch - gap;
  const x0 = (MAC.w - rowW) / 2;
  const y0 = 11;
  const font = (size, weight = 500) => `${weight} ${size}px Inter, system-ui, sans-serif`;

  const key = (x, y, w, h, label) => {
    // Dark gap around the cap, then the cap itself
    g.fillStyle = 'rgba(0,0,0,0.38)';
    g.beginPath();
    g.roundRect(x - 0.45, y - 0.45, w + 0.9, h + 0.9, 1.8);
    g.fill();
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, '#202124');
    grad.addColorStop(1, '#151517');
    g.fillStyle = grad;
    g.beginPath();
    g.roundRect(x, y, w, h, 1.4);
    g.fill();
    if (!label) return;
    g.fillStyle = 'rgba(255,255,255,0.8)';
    if (label.length === 1 || /^F\d/.test(label)) {
      g.font = font(label.length === 1 ? 4.2 : 2.6);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, x + w / 2, y + h / 2 + (label.length === 1 ? 0 : 3.4));
    } else {
      g.font = font(2.6);
      g.textAlign = label === 'delete' || label === 'return' || (label === 'shift' && x > MAC.w / 2) ? 'right' : 'left';
      g.textBaseline = 'alphabetic';
      g.fillText(label, g.textAlign === 'right' ? x + w - 1.8 : x + 1.8, y + h - 2);
    }
  };

  ROWS.forEach((row, ri) => {
    let x = x0;
    const y = y0 + ri * pitch;
    const h = pitch - gap;
    for (const [label, units] of row) {
      const w = units * pitch - gap;
      if (label === 'arrows') {
        // Half-height up / down pair
        const hh = (h - 0.8) / 2;
        key(x, y, w, hh, '▲');
        key(x, y + hh + 0.8, w, hh, '▼');
      } else if (label === '◀' || label === '▶') {
        key(x, y + h / 2 + 0.4, w, h / 2 - 0.4, label);
      } else {
        key(x, y, w, h, label);
      }
      x += units * pitch;
    }
  });

  // Force Touch trackpad
  const tw = 134;
  const th = 81;
  const ty = MAC.baseDepth - 7 - th;
  g.fillStyle = 'rgba(0,0,0,0.035)';
  g.strokeStyle = 'rgba(0,0,0,0.13)';
  g.lineWidth = 0.35;
  g.beginPath();
  g.roundRect((MAC.w - tw) / 2, ty, tw, th, 3.5);
  g.fill();
  g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createLaptopBase(mats) {
  const T = MAC.baseT;
  const group = new THREE.Group();
  group.visible = false;

  // Aluminium deck, built in XY (Y = front-to-back) and laid flat
  const slab = roundedSlab(MAC.w, MAC.baseDepth, MAC.rb, T, 1.6, { segments: 24, bevelSegments: 8 });
  const morphSlab = morphable(slab, { w: MAC.w, h: MAC.baseDepth, r: MAC.rb });
  const deck = new THREE.Mesh(slab, mats.frame);
  deck.rotation.x = Math.PI / 2; // slab Y → +Z, thickness → below y = 0
  group.add(deck);

  // Keyboard + trackpad decal, revealed from the hinge as the deck extends
  const decalGeo = new THREE.BufferGeometry();
  decalGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  decalGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  decalGeo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(8), 2));
  decalGeo.setIndex([0, 2, 1, 2, 3, 1]);
  const decal = new THREE.Mesh(
    decalGeo,
    new THREE.MeshStandardMaterial({
      map: keyboardTexture(),
      transparent: true,
      roughness: 0.62,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  group.add(decal);

  // Black hinge barrel along the back edge
  const hingeGeo = new THREE.CylinderGeometry(T / 2, T / 2, MAC.w - 2 * MAC.rb - 6, 24);
  hingeGeo.rotateZ(Math.PI / 2);
  const hinge = new THREE.Mesh(hingeGeo, mats.black);
  hinge.position.set(0, -T / 2, 0);
  group.add(hinge);

  // w: deck width, len: how far it has come out, angle: rotation about the
  // hinge (π/2 hangs straight down below the lid, 0 lies flat)
  function update({ w, len, angle, hingeY, hingeZ }) {
    group.visible = len > 0.3;
    if (!group.visible) return;
    group.position.set(0, hingeY, hingeZ);
    group.rotation.x = angle;
    morphSlab({ w, h: len, rt: Math.min(MAC.rb, len / 2) });
    deck.position.z = len / 2;
    hinge.scale.x = w / MAC.w;

    const p = decalGeo.attributes.position;
    const y = 0.05;
    p.setXYZ(0, -w / 2, y, 0);
    p.setXYZ(1, w / 2, y, 0);
    p.setXYZ(2, -w / 2, y, len);
    p.setXYZ(3, w / 2, y, len);
    p.needsUpdate = true;
    const v = 1 - len / MAC.baseDepth;
    const uv = decalGeo.attributes.uv;
    uv.setXY(0, 0, 1);
    uv.setXY(1, 1, 1);
    uv.setXY(2, 0, v);
    uv.setXY(3, 1, v);
    uv.needsUpdate = true;
    decalGeo.computeBoundingSphere();
  }

  return { group, update, thickness: T };
}
