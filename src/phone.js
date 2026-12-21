import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { morphable, roundedPlane, roundedRect, roundedSlab } from './geometry.js';
import { SPEC, MAC, deviceAt } from './devices.js';
import { createLaptopBase } from './laptop.js';

// Procedural iPhone 16 Pro. All dimensions are in millimetres and follow
// Apple's published spec (see devices.js). The root group is scaled by 0.01,
// so 1 scene unit = 100 mm. For the responsive animation the same body morphs
// into an iPad Pro and then into a MacBook Air lid with its keyboard deck.
export { SPEC };

export const DISPLAY = {
  w: SPEC.W - SPEC.bezel * 2,
  h: SPEC.H - SPEC.bezel * 2,
};

export const COLORS = {
  desert: { name: 'Desert Titanium', frame: 0xb39c86, back: 0xb9a690, band: 0xa18c78, swatch: 0xc9b29b },
  natural: { name: 'Natural Titanium', frame: 0xa9a49b, back: 0xaeaaa2, band: 0x99948b, swatch: 0xbeb9b0 },
  white: { name: 'White Titanium', frame: 0xcfccc6, back: 0xd6d4cf, band: 0xbebbb5, swatch: 0xe6e4df },
  black: { name: 'Black Titanium', frame: 0x3c3b39, back: 0x272726, band: 0x33322f, swatch: 0x3f3e3c },
};

// Aluminium the iPad / MacBook take on in the responsive morph, matched to
// the phone colour (Starlight, Silver, Midnight)
const ALUMINIUM = {
  desert: { frame: 0xd9d1c4, back: 0xddd5c8 },
  natural: { frame: 0xc6c8cb, back: 0xcbcdd0 },
  white: { frame: 0xd2d4d6, back: 0xd7d9db },
  black: { frame: 0x2e333b, back: 0x32373f },
};

// ---------------------------------------------------------------------------
// Geometry helpers

// Lathe around the Z axis from [radius, z] pairs.
function lathe(points, segments = 64) {
  const geo = new THREE.LatheGeometry(
    points.map(([r, z]) => new THREE.Vector2(r, z)),
    segments,
  );
  geo.rotateX(Math.PI / 2);
  return geo;
}

function disc(r, z, segments = 64) {
  const geo = new THREE.CircleGeometry(r, segments);
  geo.translate(0, 0, z);
  return geo;
}

// Maps an extrusion built in (length, thickness, outward) space onto a phone
// side: shape X → phone Y, shape Y → phone Z, extrusion Z → phone X.
const SIDE_BASIS = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(1, 0, 0),
);

function sideButton(length, thickness, protrude, bevel = 0.3) {
  const geo = roundedSlab(length, thickness, thickness / 2, protrude, bevel, {
    segments: 16,
    bevelSegments: 5,
  });
  geo.applyMatrix4(SIDE_BASIS);
  return geo;
}

// ---------------------------------------------------------------------------
// Canvas textures for small details

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function flashTexture() {
  return canvasTexture(256, (g, s) => {
    const c = s / 2;
    const bg = g.createRadialGradient(c, c, 0, c, c, c);
    bg.addColorStop(0, '#f4efe2');
    bg.addColorStop(0.7, '#d9cfb8');
    bg.addColorStop(1, '#9d927d');
    g.fillStyle = bg;
    g.fillRect(0, 0, s, s);
    // Fresnel rings
    for (let r = 10; r < c; r += 7) {
      g.strokeStyle = `rgba(255,255,255,${0.35 - (r / c) * 0.25})`;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(90,80,60,0.18)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(c, c, r + 3, 0, Math.PI * 2);
      g.stroke();
    }
    // Warm / cool LED pair
    const led = (x, col) => {
      const lg = g.createRadialGradient(x, c, 0, x, c, 26);
      lg.addColorStop(0, col);
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = lg;
      g.fillRect(x - 30, c - 30, 60, 60);
    };
    led(c - 22, 'rgba(255,196,90,0.9)');
    led(c + 22, 'rgba(255,250,235,0.9)');
  });
}

function lidarTexture() {
  return canvasTexture(256, (g, s) => {
    const c = s / 2;
    g.fillStyle = '#050506';
    g.fillRect(0, 0, s, s);
    const rg = g.createRadialGradient(c, c, 0, c, c, c);
    rg.addColorStop(0, '#16161a');
    rg.addColorStop(0.55, '#0c0c0f');
    rg.addColorStop(0.6, '#1c1c20');
    rg.addColorStop(0.64, '#08080a');
    rg.addColorStop(1, '#030303');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(c, c, c, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1f1d24';
    g.beginPath();
    g.arc(c - 34, c, 22, 0, Math.PI * 2);
    g.arc(c + 34, c, 22, 0, Math.PI * 2);
    g.fill();
  });
}

// ---------------------------------------------------------------------------
// Screen material, three modes:
//  - media: fit/fill an image or video without stretching, letterboxing with
//    black when it doesn't cover the display;
//  - web: a full-page capture scrolled inside the browser viewport, with the
//    page's fixed elements and the Safari / status-bar chrome layered on top;
//  - responsive: two renders of the page at neighbouring widths cross-faded
//    while the display changes shape. Each is scaled to the display's width,
//    with its browser chrome pinned to the top and bottom edges.

// Transparent stand-in for layers without browser chrome
const BLANK = new THREE.DataTexture(new Uint8Array(4), 1, 1);
BLANK.needsUpdate = true;

function createScreenMaterial(placeholder) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: placeholder },
      uvXform: { value: new THREE.Vector4(1, 1, 0, 0) },
      brightness: { value: 1 },
      webMode: { value: 0 },
      pageMap: { value: placeholder },
      fixedMap: { value: placeholder },
      chromeMap: { value: placeholder },
      hasFixed: { value: 0 },
      hasChrome: { value: 0 },
      // x: top inset, y: bottom inset (fractions of screen height),
      // z: viewport height / page height, w: scroll offset / page height
      webLayout: { value: new THREE.Vector4(0, 0, 1, 0) },
      pageBg: { value: new THREE.Color(1, 1, 1) },
      screenAspect: { value: DISPLAY.w / DISPLAY.h },
      respMode: { value: 0 },
      respMix: { value: 0 },
      // Per layer x: CSS width, y: top chrome, z: page height, w: bottom chrome
      // (CSS px); chrome texture height; page background
      respPageA: { value: BLANK },
      respChromeA: { value: BLANK },
      respLayoutA: { value: new THREE.Vector4(1, 0, 1, 0) },
      respChromeHA: { value: 1 },
      respBgA: { value: new THREE.Color(1, 1, 1) },
      respPageB: { value: BLANK },
      respChromeB: { value: BLANK },
      respLayoutB: { value: new THREE.Vector4(1, 0, 1, 0) },
      respChromeHB: { value: 1 },
      respBgB: { value: new THREE.Color(1, 1, 1) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec4 uvXform;
      uniform float brightness;
      uniform float webMode;
      uniform sampler2D pageMap;
      uniform sampler2D fixedMap;
      uniform sampler2D chromeMap;
      uniform float hasFixed;
      uniform float hasChrome;
      uniform vec4 webLayout;
      uniform vec3 pageBg;
      uniform float screenAspect;
      uniform float respMode;
      uniform float respMix;
      uniform sampler2D respPageA;
      uniform sampler2D respChromeA;
      uniform vec4 respLayoutA;
      uniform float respChromeHA;
      uniform vec3 respBgA;
      uniform sampler2D respPageB;
      uniform sampler2D respChromeB;
      uniform vec4 respLayoutB;
      uniform float respChromeHB;
      uniform vec3 respBgB;
      varying vec2 vUv;

      vec3 mediaColor() {
        vec2 uv = vUv * uvXform.xy + uvXform.zw;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
        return texture2D(map, uv).rgb;
      }

      vec3 webColor() {
        float top = 1.0 - webLayout.x;
        float bottom = webLayout.y;
        vec3 col = pageBg;
        if (vUv.y <= top && vUv.y >= bottom) {
          float local = (top - vUv.y) / (top - bottom);   // 0 = top of viewport
          float pageY = webLayout.w + local * webLayout.z; // 0 = top of page
          if (pageY <= 1.0) col = texture2D(pageMap, vec2(vUv.x, 1.0 - pageY)).rgb;
          if (hasFixed > 0.5) {
            vec4 f = texture2D(fixedMap, vec2(vUv.x, 1.0 - local));
            col = mix(col, f.rgb, f.a);
          }
        }
        if (hasChrome > 0.5) {
          vec4 c = texture2D(chromeMap, vUv);
          col = mix(col, c.rgb, c.a);
        }
        return col;
      }

      // Chrome textures are premultiplied: top bars at the top, the bottom
      // bar (or home indicator) at the bottom. Sampled unconditionally so the
      // mip level stays well defined across the edges.
      vec3 respLayer(sampler2D page, sampler2D chrome, vec4 L, float chromeH, vec3 bg) {
        float cssH = L.x / screenAspect;
        float yTop = (1.0 - vUv.y) * cssH;
        float yBot = vUv.y * cssH;
        float py = yTop - L.y;
        vec3 p = texture2D(page, vec2(vUv.x, 1.0 - clamp(py / L.z, 0.0, 1.0))).rgb;
        vec4 top = texture2D(chrome, vec2(vUv.x, 1.0 - clamp(yTop / chromeH, 0.0, 1.0)));
        vec4 bot = texture2D(chrome, vec2(vUv.x, clamp(yBot / chromeH, 0.0, 1.0)));
        vec3 col = py >= 0.0 && py < L.z ? p : bg;
        if (yTop < L.y) col = col * (1.0 - top.a) + top.rgb;
        if (yBot < L.w) col = col * (1.0 - bot.a) + bot.rgb;
        return col;
      }

      vec3 respColor() {
        vec3 a = respLayer(respPageA, respChromeA, respLayoutA, respChromeHA, respBgA);
        vec3 b = respLayer(respPageB, respChromeB, respLayoutB, respChromeHB, respBgB);
        return mix(a, b, respMix);
      }

      void main() {
        vec3 col = respMode > 0.5 ? respColor() : webMode > 0.5 ? webColor() : mediaColor();
        gl_FragColor = vec4(col * brightness, 1.0);
        #include <colorspace_fragment>
      }
    `,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

// Screen glass sheen: a soft, art-directed reflection (fresnel + two broad
// highlights) added on top of the display. Unlike a true environment
// reflection it never washes the screen out when viewed head-on.
function screenSheenMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { intensity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float intensity;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 R = reflect(-V, N);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 5.0);
        float key = pow(max(dot(R, normalize(vec3(0.55, 0.65, 0.5))), 0.0), 18.0);
        float fill = pow(max(dot(R, normalize(vec3(-0.7, 0.35, 0.6))), 0.0), 6.0);
        float s = intensity * (0.5 * fresnel + 0.28 * key + 0.07 * fill);
        gl_FragColor = vec4(vec3(s), 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

// Black, additively blended glass: contributes only its environment
// reflections, so the screen underneath stays perfectly readable.
function glareMaterial(intensity = 1) {
  return new THREE.MeshPhysicalMaterial({
    color: 0x000000,
    roughness: 0.04,
    metalness: 0,
    ior: 1.52,
    specularIntensity: 1,
    envMapIntensity: intensity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

// ---------------------------------------------------------------------------

export function createPhone({ placeholder }) {
  const { W, H, D, R, bezel, displayR, island } = SPEC;
  const root = new THREE.Group();
  root.name = 'iPhone16Pro';
  root.scale.setScalar(0.01);
  // The phone itself, which also becomes the iPad and the laptop lid
  const body = new THREE.Group();
  root.add(body);
  // Phone-only parts that disappear as soon as the morph starts
  const details = new THREE.Group();
  body.add(details);

  const mats = {
    frame: new THREE.MeshPhysicalMaterial({
      color: COLORS.desert.frame,
      metalness: 1,
      roughness: 0.32,
      clearcoat: 0.25,
      clearcoatRoughness: 0.35,
    }),
    // Polished chamfers on lens rings / camera control surround
    polished: new THREE.MeshPhysicalMaterial({
      color: COLORS.desert.frame,
      metalness: 1,
      roughness: 0.14,
      side: THREE.DoubleSide,
    }),
    backGlass: new THREE.MeshPhysicalMaterial({
      color: COLORS.desert.back,
      metalness: 0,
      roughness: 0.55,
      clearcoat: 0.35,
      clearcoatRoughness: 0.55,
      sheen: 0.25,
      sheenRoughness: 0.8,
      sheenColor: new THREE.Color(0xffffff),
    }),
    plateau: new THREE.MeshPhysicalMaterial({
      color: COLORS.desert.back,
      metalness: 0,
      roughness: 0.18,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    }),
    frontGlass: new THREE.MeshPhysicalMaterial({
      color: 0x030303,
      metalness: 0,
      roughness: 0.06,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
    }),
    band: new THREE.MeshStandardMaterial({ color: COLORS.desert.band, roughness: 0.6, metalness: 0.35 }),
    black: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.65, metalness: 0 }),
    hole: new THREE.MeshBasicMaterial({ color: 0x020202 }),
    portInner: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.6 }),
    island: new THREE.MeshPhysicalMaterial({
      color: 0x000000,
      roughness: 0.25,
      metalness: 0,
      clearcoat: 1,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    lensHousingInner: new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }),
    lensBarrel: new THREE.MeshStandardMaterial({ color: 0x1a1a1d, roughness: 0.28, metalness: 0.8, side: THREE.DoubleSide }),
    lensElement: new THREE.MeshPhysicalMaterial({
      color: 0x07070c,
      metalness: 0,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: 1,
      iridescenceIOR: 1.35,
      iridescenceThicknessRange: [180, 420],
    }),
    cameraControl: new THREE.MeshPhysicalMaterial({
      color: 0x55524d,
      metalness: 0.7,
      roughness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
    }),
    screenGlare: screenSheenMaterial(),
    lensGlare: glareMaterial(1.6),
    flash: new THREE.MeshStandardMaterial({ map: flashTexture(), roughness: 0.35, metalness: 0 }),
    lidar: new THREE.MeshPhysicalMaterial({ map: lidarTexture(), roughness: 0.1, clearcoat: 1 }),
    screen: createScreenMaterial(placeholder),
  };

  const add = (geo, mat, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    parent.add(m);
    return m;
  };

  // --- Titanium frame ------------------------------------------------------
  // Flat sides with softly rounded edges; the glass panels sit 0.25 mm proud.
  const frameDepth = D - 0.5;
  const frameGeo = roundedSlab(W, H, R, frameDepth, 0.9, { segments: 32, bevelSegments: 10 });
  frameGeo.translate(0, 0, -frameDepth / 2);
  add(frameGeo, mats.frame);
  const morphFrame = morphable(frameGeo, { w: W, h: H, r: R });

  // --- Front & back glass ----------------------------------------------------
  const glassInset = 0.7;
  const gW = W - glassInset * 2;
  const gH = H - glassInset * 2;
  const gR = R - glassInset;
  const glassT = 0.75;

  const frontGlassGeo = roundedSlab(gW, gH, gR, glassT, 0.32, { segments: 32, bevelSegments: 6 });
  frontGlassGeo.translate(0, 0, D / 2 - glassT);
  add(frontGlassGeo, mats.frontGlass);

  const backGlassGeo = frontGlassGeo.clone();
  backGlassGeo.rotateY(Math.PI);
  add(backGlassGeo, mats.backGlass);
  const morphFront = morphable(frontGlassGeo, { w: gW, h: gH, r: gR });
  const morphBack = morphable(backGlassGeo, { w: gW, h: gH, r: gR });

  // --- Display -------------------------------------------------------------
  const zFront = D / 2;
  const screenGeo = roundedPlane(W - bezel * 2, H - bezel * 2, displayR, 40);
  const screen = add(screenGeo, mats.screen);
  screen.position.z = zFront + 0.01;
  screen.name = 'screen';
  const morphScreen = morphable(screenGeo, { w: W - bezel * 2, h: H - bezel * 2, r: displayR });

  // Island parts sit around the group's origin so it can shrink in place
  const islandGroup = new THREE.Group();
  body.add(islandGroup);
  const islandY = H / 2 - bezel - island.top - island.h / 2;
  islandGroup.position.set(0, islandY, zFront + 0.02);
  add(roundedPlane(island.w, island.h, island.h / 2, 24), mats.island, islandGroup);
  // Front camera lens sitting in the right half of the island
  const fcam = add(disc(1.25, 0, 32), mats.lensElement, islandGroup);
  fcam.position.set(island.w / 2 - island.h / 2, 0, 0.01);
  fcam.scale.setScalar(0.9);

  // Earpiece slit along the top edge of the glass
  const ear = add(roundedPlane(11, 0.45, 0.22, 8), mats.hole, details);
  ear.position.set(0, H / 2 - 1.45, zFront + 0.02);

  // Reflection layer covering the whole flat area of the front glass
  const glareGeo = roundedPlane(gW - 0.64, gH - 0.64, gR - 0.32, 40);
  const glare = add(glareGeo, mats.screenGlare);
  glare.position.z = zFront + 0.04;
  glare.renderOrder = 2;
  const morphGlare = morphable(glareGeo, { w: gW - 0.64, h: gH - 0.64, r: gR - 0.32 });

  // iPad front camera, centred in the top bezel
  const padCam = add(disc(1.15, 0, 32), mats.lensElement);
  padCam.visible = false;

  // MacBook notch: hangs from the top edge of the display, with the camera
  const notch = new THREE.Group();
  notch.visible = false;
  body.add(notch);
  {
    const { w: nw, h: nh } = MAC.notch;
    const r = 2.2;
    const s = new THREE.Shape();
    s.moveTo(-nw / 2, 0.6);
    s.lineTo(-nw / 2, -nh + r);
    s.absarc(-nw / 2 + r, -nh + r, r, Math.PI, Math.PI * 1.5, false);
    s.lineTo(nw / 2 - r, -nh);
    s.absarc(nw / 2 - r, -nh + r, r, -Math.PI / 2, 0, false);
    s.lineTo(nw / 2, 0.6);
    add(new THREE.ShapeGeometry(s, 12), mats.island, notch);
    const lens = add(disc(0.85, 0.01, 24), mats.lensElement, notch);
    lens.position.y = -nh / 2;
  }

  // --- Camera plateau --------------------------------------------------------
  // Built in "back view" coordinates: the group is turned around so +X is the
  // viewer's right and +Z points out of the back glass.
  const S = 37;
  const margin = 3.0;
  const cam = new THREE.Group();
  cam.rotation.y = Math.PI;
  cam.position.set(W / 2 - margin - S / 2, H / 2 - margin - S / 2, -D / 2);
  details.add(cam);

  const plateauH = 1.15;
  const plateauGeo = roundedSlab(S, S, R - margin, plateauH + 0.1, 0.5, { segments: 24, bevelSegments: 6 });
  plateauGeo.translate(0, 0, -0.1);
  add(plateauGeo, mats.plateau, cam);

  const lens = (x, y, elementR) => {
    const g = new THREE.Group();
    g.position.set(x, y, plateauH);
    cam.add(g);
    const rO = 7.6;
    const rI = 6.3;
    // Outer housing with polished chamfer
    add(lathe([
      [rI, 0.5], [rI, 1.25], [rI + 0.16, 1.42], [rO - 0.38, 1.42],
      [rO - 0.1, 1.28], [rO, 1.05], [rO, 0],
    ]), mats.polished, g);
    add(disc(rI, 0.5), mats.lensHousingInner, g);
    // Stepped barrel leading into the glass element
    add(lathe([[rI - 0.05, 0.52], [rI - 0.6, 0.62], [elementR + 0.9, 0.78], [elementR + 0.25, 0.86]]), mats.lensBarrel, g);
    add(lathe([[elementR + 0.25, 0.86], [elementR + 0.25, 0.7], [elementR, 0.7]]), mats.lensHousingInner, g);
    // Domed, coated glass element
    const theta = 0.28;
    const sr = elementR / Math.sin(theta);
    const dome = new THREE.SphereGeometry(sr, 48, 16, 0, Math.PI * 2, 0, theta);
    dome.rotateX(Math.PI / 2);
    dome.translate(0, 0, 0.66 - sr * Math.cos(theta));
    add(dome, mats.lensElement, g);
    // Sapphire cover
    const cover = add(disc(rI, 1.3), mats.lensGlare, g);
    cover.renderOrder = 2;
    return g;
  };

  // Main (top) and Ultra Wide (bottom) on the outer column, 5× Telephoto in the middle
  lens(-S / 2 + 9.3, 9.0, 3.7);
  lens(-S / 2 + 9.3, -9.0, 3.2);
  lens(7.4, 0, 2.9);

  const smallRound = (x, y, r, mat) => {
    const g = new THREE.Group();
    g.position.set(x, y, plateauH);
    cam.add(g);
    add(lathe([[r - 0.25, 0.25], [r, 0.3], [r + 0.35, 0.18], [r + 0.4, 0]], 48), mats.polished, g);
    add(disc(r, 0.25, 48), mat, g);
    const cover = add(disc(r, 0.3, 48), mats.lensGlare, g);
    cover.renderOrder = 2;
  };
  smallRound(11.2, 12.4, 2.6, mats.flash);
  smallRound(11.2, -12.4, 2.4, mats.lidar);
  // Rear microphone
  add(disc(0.45, plateauH + 0.01, 16), mats.hole, cam).position.set(2.2, 15.2, 0);

  // --- Side buttons ----------------------------------------------------------
  // They follow the edges and sink into the frame when the morph starts.
  const fromTop = (d) => H / 2 - d;
  const btnT = 2.7;
  const btnP = 0.6;
  const buttons = [];
  const button = (geo, mat, d, parent = body) => {
    const b = add(geo, mat, parent);
    b.position.set(W / 2 - 0.3, fromTop(d), 0);
    buttons.push({ mesh: b, d });
  };

  // Right side: Side button + Camera Control
  button(sideButton(17.5, btnT, btnP + 0.3), mats.frame, 49);
  button(sideButton(15.6, 3.6, 0.45, 0.2), mats.polished, 105.5);
  button(sideButton(14.4, 2.5, 0.55, 0.22), mats.cameraControl, 105.5);

  // Left side: Action button + volume rocker pair (mirrored around Y)
  const left = new THREE.Group();
  left.rotation.y = Math.PI;
  body.add(left);
  button(sideButton(7.4, btnT, btnP + 0.3), mats.frame, 29.5, left);
  button(sideButton(11.8, btnT, btnP + 0.3), mats.frame, 44.2, left);
  button(sideButton(11.8, btnT, btnP + 0.3), mats.frame, 58.2, left);

  // --- Antenna bands ---------------------------------------------------------
  const bandDepth = frameDepth - 0.3;
  const bandGeoSide = new THREE.BoxGeometry(0.12, 0.85, bandDepth);
  const bandGeoEdge = new THREE.BoxGeometry(0.85, 0.12, bandDepth);
  const bands = [];
  for (const sx of [-1, 1]) {
    for (const d of [15.5, H - 15.5]) {
      const g = bandGeoSide.clone();
      g.translate(sx * (W / 2 - 0.03), fromTop(d), 0);
      bands.push(g);
    }
  }
  for (const [x, sy] of [[18, 1], [-21.5, -1], [21.5, -1]]) {
    const g = bandGeoEdge.clone();
    g.translate(x, sy * (H / 2 - 0.03), 0);
    bands.push(g);
  }
  add(mergeGeometries(bands), mats.band, details);

  // --- Bottom edge: USB-C, speaker / mic grilles, pentalobe screws -----------
  const bottom = new THREE.Group();
  bottom.position.y = -H / 2;
  details.add(bottom);
  // Plates are built facing +Z, then turned to face -Y.
  const bottomPlate = (geo, mat, x, lift = 0) => {
    geo.rotateX(Math.PI / 2);
    const m = add(geo, mat, bottom);
    m.position.set(x, -0.02 - lift, 0);
    return m;
  };
  bottomPlate(roundedPlane(8.9, 3.2, 1.6, 16), mats.black, 0);
  bottomPlate(roundedPlane(6.6, 0.7, 0.3, 8), mats.portInner, 0, 0.005);
  // Thin polished ring around the port
  const ringShape = roundedRect(9.5, 3.8, 1.9);
  ringShape.holes.push(roundedRect(8.9, 3.2, 1.6));
  bottomPlate(new THREE.ShapeGeometry(ringShape, 16), mats.polished, 0, 0.003);

  const holes = [];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const g = new THREE.CircleGeometry(0.55, 16);
      g.translate(sx * (9.6 + i * 1.75), 0, 0);
      holes.push(g);
    }
  }
  bottomPlate(mergeGeometries(holes), mats.hole, 0);
  for (const sx of [-1, 1]) {
    bottomPlate(new THREE.CircleGeometry(0.75, 24), mats.polished, sx * 6.6, 0.002);
    bottomPlate(new THREE.CircleGeometry(0.4, 5), mats.black, sx * 6.6, 0.006);
  }

  // --- MacBook keyboard deck ---------------------------------------------------
  const laptop = createLaptopBase(mats);
  root.add(laptop.group);

  // ---------------------------------------------------------------------------

  let colorKey = 'desert';
  let tint = 0;
  const tmp = new THREE.Color();
  const mixHex = (target, a, b) => target.setHex(a).lerp(tmp.setHex(b), tint);

  function applyColors() {
    const c = COLORS[colorKey];
    const alu = ALUMINIUM[colorKey];
    mixHex(mats.frame.color, c.frame, alu.frame);
    mats.polished.color.setHex(c.frame).offsetHSL(0, 0.02, 0.04);
    mixHex(mats.backGlass.color, c.back, alu.back);
    mats.plateau.color.setHex(c.back);
    mats.band.color.setHex(c.band).multiplyScalar(0.62);
    mats.cameraControl.color.setHex(c.frame).multiplyScalar(0.55);
  }

  function setColor(key) {
    if (!COLORS[key]) return;
    colorKey = key;
    applyColors();
  }
  setColor('desert');

  const su = mats.screen.uniforms;
  let screenAspect = DISPLAY.w / DISPLAY.h;
  const media = { aspect: 1, fit: 'cover' };

  function updateMediaXform() {
    const x = su.uvXform.value;
    let rx = 1;
    let ry = 1;
    const wider = media.aspect > screenAspect;
    if ((media.fit === 'cover') === wider) rx = screenAspect / media.aspect;
    else ry = media.aspect / screenAspect;
    x.set(rx, ry, (1 - rx) / 2, (1 - ry) / 2);
  }

  // web: { page, fixed, chrome (textures), topInset, bottomInset, viewportFrac, background }
  function setWebContent(web) {
    su.webMode.value = web ? 1 : 0;
    if (!web) return;
    su.pageMap.value = web.page;
    su.fixedMap.value = web.fixed || web.page;
    su.hasFixed.value = web.fixed ? 1 : 0;
    su.chromeMap.value = web.chrome || web.page;
    su.hasChrome.value = web.chrome ? 1 : 0;
    su.webLayout.value.set(web.topInset, web.bottomInset, web.viewportFrac, su.webLayout.value.w);
    su.pageBg.value.set(web.background);
  }

  function setWebScroll(frac) {
    su.webLayout.value.w = frac;
  }

  function setScreenTexture(tex, mediaAspect, fit = 'cover') {
    su.webMode.value = 0;
    su.map.value = tex;
    media.aspect = mediaAspect;
    media.fit = fit;
    updateMediaXform();
  }

  // pair: { a, b, mix } of responsive layers (see responsive.js), or null
  function setResponsive(pair) {
    su.respMode.value = pair ? 1 : 0;
    if (!pair) return;
    for (const [L, k] of [[pair.a, 'A'], [pair.b, 'B']]) {
      su[`respPage${k}`].value = L.page;
      su[`respChrome${k}`].value = L.chrome || BLANK;
      su[`respChromeH${k}`].value = L.chromeH || 1;
      su[`respLayout${k}`].value.set(L.cssW, L.top, L.vh, L.bottom);
      su[`respBg${k}`].value.set(L.bg);
    }
    su.respMix.value = pair.mix;
  }

  // --- Morph -------------------------------------------------------------------

  let userIsland = true;
  let morphKey = '';
  let shape = deviceAt(0);

  // m: 0 = iPhone, 1 = iPad, 2 = MacBook (see devices.js)
  function setMorph(m, orientation = 'landscape') {
    const key = `${m.toFixed(5)}|${orientation}`;
    if (key === morphKey) return;
    morphKey = key;
    const s = deviceAt(m, orientation);
    shape = s;
    const dz = (s.d - D) / 2;
    const zf = s.d / 2;

    morphFrame({ w: s.w, h: s.h, rt: s.rt, rb: s.rb, dz });
    const glass = { w: s.w - glassInset * 2, h: s.h - glassInset * 2, rt: s.rt - glassInset, rb: s.rb - glassInset, dz };
    morphFront(glass);
    morphBack(glass);
    morphGlare({ w: glass.w - 0.64, h: glass.h - 0.64, rt: glass.rt - 0.32, rb: glass.rb - 0.32 });
    glare.position.z = zf + 0.04;
    morphScreen({ w: s.screen.w, h: s.screen.h, rt: s.drt, rb: s.drb, cy: (s.bb - s.bt) / 2, uvs: true });
    screen.position.z = zf + 0.01;

    screenAspect = s.screen.aspect;
    su.screenAspect.value = screenAspect;
    updateMediaXform();

    islandGroup.position.set(0, s.h / 2 - s.bt - island.top - island.h / 2, zf + 0.02);
    islandGroup.scale.setScalar(Math.max(s.island, 1e-3));
    islandGroup.visible = userIsland && s.island > 0.01;

    for (const { mesh, d } of buttons) {
      mesh.position.set(s.w / 2 - 0.3, s.h / 2 - d, 0);
      mesh.scale.x = Math.max(s.buttons, 1e-3);
      mesh.visible = s.buttons > 0.01;
    }
    details.visible = s.details;

    padCam.position.set(0, s.h / 2 - s.bt / 2, zf + 0.02);
    padCam.scale.setScalar(Math.max(s.frontCam, 1e-3));
    padCam.visible = s.frontCam > 0.01;

    notch.position.set(0, s.h / 2 - s.bt, zf + 0.02);
    notch.scale.set(1, Math.max(s.notch, 1e-3), 1);
    notch.visible = s.notch > 0.01;

    if (tint !== s.tint) {
      tint = s.tint;
      applyColors();
    }

    // The lid leans back about its back-bottom edge, where the deck is hinged
    const hy = -s.h / 2;
    const hz = -s.d / 2;
    const a = -s.base.tilt;
    body.rotation.x = a;
    body.position.set(0, hy - (hy * Math.cos(a) - hz * Math.sin(a)), hz - (hy * Math.sin(a) + hz * Math.cos(a)));
    laptop.update({ w: s.w, len: s.base.len, angle: s.base.angle, hingeY: hy, hingeZ: hz });
  }

  // Corners of the device's parts in the root's local space (mm), for
  // framing the camera and placing the shadow.
  const corners = Array.from({ length: 16 }, () => new THREE.Vector3());
  function bounds() {
    const s = shape;
    body.updateMatrix();
    let n = 0;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      corners[n++].set((x * s.w) / 2, (y * s.h) / 2, (z * s.d) / 2).applyMatrix4(body.matrix);
    }
    if (laptop.group.visible) {
      laptop.group.updateMatrix();
      for (const x of [-1, 1]) for (const y of [-laptop.thickness, 0]) for (const z of [0, s.base.len]) {
        corners[n++].set((x * s.w) / 2, y, z).applyMatrix4(laptop.group.matrix);
      }
    }
    return corners.slice(0, n);
  }

  return {
    group: root,
    screen,
    materials: mats,
    setColor,
    setScreenTexture,
    setWebContent,
    setWebScroll,
    setResponsive,
    setMorph,
    bounds,
    setBrightness: (v) => (su.brightness.value = v),
    setIsland: (v) => {
      userIsland = v;
      islandGroup.visible = v && shape.island > 0.01;
    },
    setGlare: (v) => (glare.visible = v),
  };
}
