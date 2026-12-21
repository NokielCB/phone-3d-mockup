import * as THREE from 'three';

// Rounded-rectangle based geometry shared by the devices, plus a cheap way to
// re-shape it on the fly for the device morph.

export function roundedRect(w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  const x = -w / 2;
  const y = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h);
  s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

// Rounded slab whose outer footprint is exactly w × h with radius r, rounded
// edges of size `bevel`, and total thickness `depth`, spanning z ∈ [0, depth].
export function roundedSlab(w, h, r, depth, bevel, { segments = 24, bevelSegments = 8 } = {}) {
  const shape = roundedRect(w - bevel * 2, h - bevel * 2, Math.max(r - bevel, 0.01));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - bevel * 2, 0.001),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: segments,
  });
  geo.translate(0, 0, bevel);
  return geo;
}

// Flat rounded-rect plate in the XY plane with UVs normalised to its bounds.
export function roundedPlane(w, h, r, segments = 32) {
  const geo = new THREE.ShapeGeometry(roundedRect(w, h, r), segments);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  }
  return geo;
}

// Makes a geometry built from a roundedRect() outline (slab or plate) re-
// shapeable without rebuilding it. Every vertex lies on one of the four corner
// arcs or on a bevel offset of it, so it can be re-anchored to the new corner
// centre while keeping its direction and its inset from the outer edge. The
// topology never changes, normals stay valid, and plates get their UVs
// re-normalised. `w, h, r` describe the geometry as built.
//
// The returned function takes the new size, the top / bottom corner radii,
// `dz` (moves the front half +dz and the back half −dz, i.e. changes the
// thickness), `cy` (vertical offset) and `uvs` (re-normalise UVs).
export function morphable(geo, { w, h, r }) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const n = pos.count;
  const sx = new Int8Array(n);
  const sy = new Int8Array(n);
  const dirX = new Float32Array(n);
  const dirY = new Float32Array(n);
  const inset = new Float32Array(n);
  const z0 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    sx[i] = x < 0 ? -1 : 1;
    sy[i] = y < 0 ? -1 : 1;
    const ox = x - sx[i] * (w / 2 - r);
    const oy = y - sy[i] * (h / 2 - r);
    const len = Math.hypot(ox, oy);
    if (len > 1e-9) {
      dirX[i] = ox / len;
      dirY[i] = oy / len;
    }
    inset[i] = r - len;
    z0[i] = pos.getZ(i);
  }

  return ({ w, h, rt, rb = rt, dz = 0, cy = 0, uvs = false }) => {
    for (let i = 0; i < n; i++) {
      const r = sy[i] > 0 ? rt : rb;
      const k = Math.max(r - inset[i], 0);
      const x = sx[i] * (w / 2 - r) + dirX[i] * k;
      const y = sy[i] * (h / 2 - r) + dirY[i] * k + cy;
      pos.setXYZ(i, x, y, z0[i] + Math.sign(z0[i]) * dz);
      if (uvs) uv.setXY(i, x / w + 0.5, (y - cy) / h + 0.5);
    }
    pos.needsUpdate = true;
    if (uvs) uv.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  };
}
