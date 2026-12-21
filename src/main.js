import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createPhone, COLORS } from './phone.js';
import { createPlaceholderTexture } from './placeholder.js';
import { ANIMATIONS, sampleAnimation } from './animations.js';
import { encodeMp4, recordWebm, findMp4Config, downloadBlob } from './exporter.js';
import {
  captureAvailable,
  capturePage,
  disposeWeb,
  drawChrome,
  filesFromEntries,
  loginApi,
  normalizeUrl,
  scrollAt,
  uploadSite,
  webContent,
  webDuration,
} from './web.js';
import {
  buildLayers,
  captureResponsive,
  demoLayers,
  disposeLayers,
  layerPair,
  redrawChrome,
  responsivePlan,
} from './responsive.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;
const BASE_DIST = 3.6;

const BACKGROUNDS = [
  { id: 'studio', a: '#ececef', b: '#c4c4cb' },
  { id: 'graphite', a: '#3b3b41', b: '#111113' },
  { id: 'white', a: '#f7f7f8', b: '#f7f7f8' },
  { id: 'black', a: '#000000', b: '#000000' },
  { id: 'sand', a: '#f1e6d8', b: '#cdb497' },
  { id: 'sunset', a: '#ffbd7a', b: '#ff5d82' },
  { id: 'ocean', a: '#67d0ff', b: '#3446ff' },
  { id: 'mint', a: '#d4fbe9', b: '#76d3ae' },
  { id: 'violet', a: '#c0a1ff', b: '#4b1fc4' },
  { id: 'transparent' },
];

const ASPECTS = { '9:16': [9, 16], '4:5': [4, 5], '1:1': [1, 1], '16:9': [16, 9] };

const state = {
  anim: ANIMATIONS[0],
  duration: ANIMATIONS[0].duration,
  speed: 1,
  time: 0,
  playing: true,
  aspect: '9:16',
  zoom: 1,
  fit: 'cover',
  bg: 'studio',
  media: null,
  web: null,
  webSource: null,
  webBusy: false,
  webUi: 'safari',
  hideCookies: true,
  webOpts: {
    style: 'smooth',
    to: 1,
    speed: 600,
    stepSize: 0.8,
    stepPause: 0.6,
    startPause: 1,
    endPause: 1,
    returnTop: false,
    autoDur: true,
  },
  webGen: 0, // bumped on every page load
  // Responsive animation: page renders at many widths, or the sample site
  resp: {
    orientation: 'landscape', // of the iPad
    layers: null,
    key: null,
    busy: false,
    run: 0,
    abort: null,
    demo: null,
    demoKey: null,
  },
  exporting: false,
};

// ---------------------------------------------------------------------------
// Renderer & scene

const canvas = $('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 9 / 16, 0.05, 50);
camera.position.set(0, 0, BASE_DIST);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 1;

const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0xffffff, 1.3);
rimLight.position.set(-2.5, 1.5, -3);
scene.add(rimLight);

// Soft contact shadow: a blurred blob that follows the phone's footprint and
// fades / spreads as the phone lifts off the ground.
const GROUND_Y = -0.95;
const ground = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  rg.addColorStop(0, 'rgba(0,0,0,1)');
  rg.addColorStop(0.35, 'rgba(0,0,0,0.6)');
  rg.addColorStop(0.7, 'rgba(0,0,0,0.15)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 256, 256);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = GROUND_Y;
  mesh.renderOrder = -1;
  scene.add(mesh);
  return mesh;
})();

const phoneBox = new THREE.Box3();

// Corners of the device in world space
function deviceCorners() {
  pivot.updateMatrixWorld(true);
  const pts = phone.bounds();
  for (const p of pts) p.applyMatrix4(phone.group.matrixWorld);
  return pts;
}

function updateShadow() {
  if (!ground.visible) return;
  phoneBox.setFromPoints(deviceCorners());
  // A laptop stands on the ground: the floor comes down to meet the device
  // when it grows below it
  ground.position.y = state.anim.responsive ? Math.min(GROUND_Y, phoneBox.min.y - 0.002) : GROUND_Y;
  const lift = phoneBox.min.y - ground.position.y;
  const spread = 1 + Math.max(lift, 0) * 0.8;
  const fadeIn = THREE.MathUtils.smoothstep(lift, -0.25, 0);
  const fadeOut = 1 - THREE.MathUtils.clamp(lift / 1.6, 0, 1);
  ground.material.opacity = 0.42 * fadeIn * fadeOut;
  ground.scale.set(
    (phoneBox.max.x - phoneBox.min.x + 0.3) * spread,
    (phoneBox.max.z - phoneBox.min.z + 0.22) * spread,
    1,
  );
  ground.position.x = (phoneBox.min.x + phoneBox.max.x) / 2;
  ground.position.z = (phoneBox.min.z + phoneBox.max.z) / 2;
}

function setLightAngle(deg) {
  const a = deg * DEG;
  keyLight.position.set(Math.sin(a) * 3.5, 4.5, Math.cos(a) * 3.5);
}
setLightAngle(30);

const pivot = new THREE.Group();
pivot.rotation.order = 'YXZ';
scene.add(pivot);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 1.2;
controls.maxDistance = 8;
controls.enabled = false;

// ---------------------------------------------------------------------------
// Background

const bgCanvas = document.createElement('canvas');
bgCanvas.width = bgCanvas.height = 512;
const bgTexture = new THREE.CanvasTexture(bgCanvas);
bgTexture.colorSpace = THREE.SRGBColorSpace;

function paintBackground(a, b) {
  const g = bgCanvas.getContext('2d');
  const lin = g.createLinearGradient(0, 0, 0, 512);
  lin.addColorStop(0, a);
  lin.addColorStop(1, b);
  g.fillStyle = lin;
  g.fillRect(0, 0, 512, 512);
  if (a !== b) {
    const rad = g.createRadialGradient(256, 210, 0, 256, 210, 360);
    rad.addColorStop(0, 'rgba(255,255,255,0.16)');
    rad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rad;
    g.fillRect(0, 0, 512, 512);
  }
  bgTexture.needsUpdate = true;
}

function setBackground(id, colors) {
  state.bg = id;
  const transparent = id === 'transparent';
  $('stage').classList.toggle('transparent', transparent);
  if (transparent) {
    scene.background = null;
  } else {
    const bg = colors || BACKGROUNDS.find((b) => b.id === id);
    paintBackground(bg.a, bg.b);
    scene.background = bgTexture;
    $('bgA').value = bg.a;
    $('bgB').value = bg.b;
  }
  for (const el of document.querySelectorAll('.bg')) el.classList.toggle('active', el.dataset.id === id);
}

// ---------------------------------------------------------------------------
// Phone

let phone;
let placeholder;

function applyFrame(t) {
  const s = sampleAnimation(state.anim, state.duration > 0 ? t / state.duration : 0);
  const resp = !!state.anim.responsive;
  phone.setMorph(resp ? s.m : 0, state.resp.orientation);
  pivot.position.set(s.px, s.py, s.pz);
  pivot.rotation.set(s.rx * DEG, s.ry * DEG, s.rz * DEG);
  if (resp) {
    frameDevice(s);
  } else if (!state.anim.free) {
    const d = BASE_DIST * s.dist / state.zoom;
    const az = s.az * DEG;
    const el = s.el * DEG;
    camera.position.set(Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d + s.ty, Math.cos(az) * Math.cos(el) * d);
    camera.lookAt(0, s.ty, 0);
  }
  const layers = resp ? respLayers() : null;
  phone.setResponsive(layers ? layerPair(layers, s.m) : null);
  if (state.web) phone.setWebScroll(resp ? 0 : scrollAt(t, state.duration, state.web, state.webOpts));
  updateShadow();
}

// Camera for the morphing device: looks at it from the preset's angle,
// keeping the phone's usual distance while the device fits in frame and
// pulling back smoothly once it doesn't. The look-at point is nudged until
// the device sits centred in perspective (a laptop's near edge looms larger).
const FRAME_FILL = 0.84;
const UP = new THREE.Vector3(0, 1, 0);
const _center = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _rel = new THREE.Vector3();

function frameDevice(s) {
  const pts = deviceCorners();
  phoneBox.setFromPoints(pts).getCenter(_center);
  const az = s.az * DEG;
  const el = s.el * DEG;
  _dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  _right.crossVectors(UP, _dir).normalize();
  _up.crossVectors(_dir, _right);
  const tanV = Math.tan((camera.fov * DEG) / 2) * FRAME_FILL;
  const tanH = tanV * camera.aspect;
  const k = BASE_DIST * 0.12;
  let d = BASE_DIST;
  for (let pass = 0; pass < 3; pass++) {
    let fit = 0;
    for (const p of pts) {
      _rel.subVectors(p, _center);
      const z = _rel.dot(_dir);
      fit = Math.max(fit, z + Math.abs(_rel.dot(_right)) / tanH, z + Math.abs(_rel.dot(_up)) / tanV);
    }
    // Smooth max of the fitting distance and the phone's usual one
    d = (fit + BASE_DIST + Math.sqrt((fit - BASE_DIST) ** 2 + k * k)) / 2;
    if (pass === 2) break;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      _rel.subVectors(p, _center);
      const depth = d - _rel.dot(_dir);
      const x = _rel.dot(_right) / depth;
      const y = _rel.dot(_up) / depth;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    _center.addScaledVector(_right, ((x0 + x1) / 2) * d).addScaledVector(_up, ((y0 + y1) / 2) * d);
  }
  d *= s.dist / state.zoom;
  _center.y += s.ty;
  camera.position.copy(_center).addScaledVector(_dir, d);
  camera.lookAt(_center);
}

// ---------------------------------------------------------------------------
// Media on screen

// ---------------------------------------------------------------------------
// Responsive animation content

// Layers to show on the morphing display: the page's own renders, the sample
// site when there's nothing on screen, or none (media is shown as is).
function respLayers() {
  if (state.web) return state.resp.layers;
  if (state.media) return null;
  const key = `${state.resp.orientation}|${state.webUi}`;
  if (state.resp.demoKey !== key) {
    disposeLayers(state.resp.demo);
    state.resp.demo = demoLayers(responsivePlan(state.resp.orientation, state.webUi), state.webUi, renderer);
    state.resp.demoKey = key;
    updateRespPanel();
  }
  return state.resp.demo;
}

// The sample site is cheap to redraw, so it's only kept while it's on screen
function dropDemo() {
  disposeLayers(state.resp.demo);
  state.resp.demo = null;
  state.resp.demoKey = null;
}

function setRespBusy(done, total) {
  const busy = done != null;
  $('stageBusy').hidden = !busy;
  if (busy) $('stageBusyText').textContent = `Renderowanie układów strony… ${done}/${total}`;
  updateRespPanel(busy ? `Renderowanie układów strony: ${done} z ${total}.` : null);
}

function updateRespPanel(busyText) {
  const r = state.resp;
  let text;
  if (busyText) text = busyText;
  else if (state.web && r.layers) {
    text = `Strona wyrenderowana w ${r.layers.length} szerokościach: od ${r.layers[0].cssW} do ${r.layers.at(-1).cssW} px.`;
  } else if (state.web) text = 'Układy strony nie są jeszcze gotowe.';
  else if (state.media) text = 'Na ekranie są media — zmieniają tylko kadr. Wczytaj stronę w panelu WWW, aby pokazać jej responsywność.';
  else text = 'Pokazuję przykładową stronę. Wczytaj własną w panelu WWW — zostanie wyrenderowana w szerokościach od telefonu do laptopa.';
  $('respStatus').textContent = text;
  $('respRefresh').hidden = !state.web;
  $('respRefresh').disabled = r.busy;
}

function cancelResponsive() {
  const r = state.resp;
  r.run++;
  r.abort?.abort();
  r.abort = null;
  r.busy = false;
  r.key = null;
  disposeLayers(r.layers);
  r.layers = null;
  setRespBusy(null);
}

// Renders the loaded page at every width the animation needs (once per page,
// interface style and iPad orientation).
async function ensureResponsive() {
  const r = state.resp;
  if (!state.anim.responsive || !state.web || !state.webSource) return updateRespPanel();
  const key = `${state.webGen}|${r.orientation}`;
  if (r.key === key && (r.layers || r.busy)) return;
  cancelResponsive();
  const run = r.run;
  r.key = key;
  r.busy = true;
  r.abort = new AbortController();
  const plan = responsivePlan(r.orientation, state.webUi);
  const current = () => run === r.run;
  setRespBusy(0, plan.length);
  try {
    const shots = await captureResponsive(state.webSource, plan, {
      hideCookies: state.hideCookies,
      signal: r.abort.signal,
      onProgress: (n, total) => current() && setRespBusy(n, total),
    });
    if (!current()) return;
    const layers = await buildLayers(plan, shots, { mode: state.webUi, label: state.web.label, renderer });
    if (!current()) return disposeLayers(layers);
    r.layers = layers;
    toast('Układy strony gotowe');
  } catch (e) {
    if (!current() || e.name === 'AbortError') return;
    r.key = null;
    toast(e.message || 'Nie udało się wyrenderować układów strony.', true);
  } finally {
    if (current()) {
      r.busy = false;
      r.abort = null;
      setRespBusy(null);
    }
  }
}

function updateScreen() {
  if (state.web) {
    phone.setWebContent(webContent(state.web));
    return;
  }
  const m = state.media || placeholder;
  phone.setScreenTexture(m.texture, m.aspect, state.media ? state.fit : 'cover');
}

async function loadMedia(file) {
  if (!file) return;
  const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
  const isImage = file.type.startsWith('image/');
  if (!isVideo && !isImage) {
    toast('Nieobsługiwany plik — wybierz obraz lub wideo.', true);
    return;
  }
  const url = URL.createObjectURL(file);
  try {
    let media;
    if (isVideo) {
      const video = document.createElement('video');
      Object.assign(video, { src: url, muted: true, loop: true, playsInline: true, preload: 'auto' });
      await new Promise((res, rej) => {
        video.onloadeddata = res;
        video.onerror = () => rej(new Error('video'));
      });
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      media = { kind: 'video', video, texture, url, aspect: video.videoWidth / video.videoHeight, name: file.name };
      media.thumb = videoThumb(video);
      media.meta = `Wideo · ${video.videoWidth}×${video.videoHeight} · ${fmt(video.duration)} s`;
      setDuration(Math.min(Math.max(video.duration, 2), 30));
      if (state.playing) video.play().catch(() => {});
    } else {
      const texture = await new THREE.TextureLoader().loadAsync(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const { width, height } = texture.image;
      media = { kind: 'image', texture, url, aspect: width / height, name: file.name, thumb: url };
      media.meta = `Obraz · ${width}×${height}`;
    }
    clearMedia();
    clearWeb();
    state.media = media;
    updateScreen();
    $('mediaInfo').hidden = false;
    $('mediaName').textContent = media.name;
    $('mediaMeta').textContent = media.meta;
    $('mediaThumb').style.backgroundImage = `url("${media.thumb}")`;
    updateRespPanel();
    toast('Ustawiono na ekranie telefonu');
  } catch {
    URL.revokeObjectURL(url);
    toast('Nie udało się wczytać pliku.', true);
  }
}

function videoThumb(video) {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = Math.round(96 / (video.videoWidth / video.videoHeight)) || 96;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

function clearMedia() {
  const m = state.media;
  if (!m) return;
  if (m.video) {
    m.video.pause();
    m.video.removeAttribute('src');
    m.video.load();
  }
  m.texture.dispose();
  URL.revokeObjectURL(m.url);
  state.media = null;
}

function removeMedia() {
  const hadVideo = !!state.media?.video;
  clearMedia();
  updateScreen();
  if (hadVideo) setDuration(state.anim.duration);
  $('mediaInfo').hidden = true;
  updateRespPanel();
}

// Keeps an on-screen video in step with the animation timeline.
function syncVideo(t) {
  const v = state.media?.video;
  if (!v || !(v.duration > 0)) return;
  const target = t % v.duration;
  if (state.playing) {
    v.playbackRate = Math.min(Math.max(state.speed, 0.25), 4);
    if (v.paused) v.play().catch(() => {});
    if (!v.seeking && Math.abs(v.currentTime - target) > 0.3) v.currentTime = target;
  } else {
    if (!v.paused) v.pause();
    if (!v.seeking && Math.abs(v.currentTime - target) > 0.04) v.currentTime = target;
  }
}

// Exact seek for offline rendering: wait until the frame is actually decoded.
async function seekVideo(t) {
  const v = state.media?.video;
  if (!v || !(v.duration > 0)) return;
  v.pause();
  const target = t % v.duration;
  await new Promise((res) => {
    const done = () => {
      clearTimeout(timer);
      v.removeEventListener('seeked', done);
      res();
    };
    const timer = setTimeout(done, 1000);
    v.addEventListener('seeked', done);
    v.currentTime = target;
  });
  if (v.requestVideoFrameCallback) {
    await Promise.race([
      new Promise((r) => v.requestVideoFrameCallback(r)),
      new Promise((r) => setTimeout(r, 60)),
    ]);
  }
  state.media.texture.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Web pages on screen

function webLabel(source) {
  return source.url ? new URL(source.url).hostname.replace(/^www\./, '') : source.label;
}

// Custom address-bar labels, remembered per site (origin or file name)
const labelKey = (source) => `mk-label:${source.url ? new URL(source.url).origin : source.label}`;

function storedLabel(source) {
  try {
    return localStorage.getItem(labelKey(source)) || '';
  } catch {
    return '';
  }
}

function applyAddressLabel() {
  const web = state.web;
  if (!web) return;
  const custom = $('addrInput').value.trim();
  web.label = custom || web.autoLabel;
  try {
    if (custom) localStorage.setItem(labelKey(state.webSource), custom);
    else localStorage.removeItem(labelKey(state.webSource));
  } catch {
    // storage unavailable — the label still applies for this session
  }
  web.chrome?.dispose();
  web.chrome = drawChrome(web.mode, web);
  redrawChrome(state.resp.layers, state.webUi, web.label, renderer);
  updateScreen();
}

// Fits the timeline to the configured scroll; returns false if it didn't.
function applyWebDuration() {
  if (!state.web || !state.webOpts.autoDur || state.anim.responsive) return false;
  const d = webDuration(state.web, state.webOpts);
  if (d == null) return false;
  setDuration(d);
  return true;
}

function setWebBusy(text) {
  state.webBusy = !!text;
  $('webLoading').hidden = !text;
  if (text) $('webLoadingText').textContent = text;
  for (const id of ['urlGo', 'htmlFileBtn', 'htmlDirBtn', 'webRefresh', 'windowCapture']) $(id).disabled = !!text;
}

async function loadWeb(source) {
  if (state.webBusy) return;
  setWebBusy('Renderowanie strony…');
  try {
    const web = await capturePage(source, { mode: state.webUi, hideCookies: state.hideCookies, renderer });
    // A window capture only learns its address once it's taken
    if (source.window) source = { window: true, url: web.url };
    web.autoLabel = webLabel(source);
    if (state.webSource?.siteId !== source.siteId || state.webSource?.url !== source.url) {
      $('addrInput').value = storedLabel(source);
    }
    $('addrInput').placeholder = web.autoLabel;
    web.label = $('addrInput').value.trim() || web.autoLabel;
    web.chrome = drawChrome(web.mode, web);
    clearMedia();
    $('mediaInfo').hidden = true;
    disposeWeb(state.web);
    state.web = web;
    state.webSource = source;
    state.webGen++;
    dropDemo(); // not shown while a page is loaded
    updateScreen();
    $('webInfo').hidden = false;
    $('webTitle').textContent = web.title || web.label;
    $('webMeta').textContent = `${web.label} · ${web.height} px`;
    $('webThumb').style.backgroundImage = `url("${web.thumb}")`;
    if (!applyWebDuration()) setDuration(state.duration);
    state.time = 0;
    toast('Strona ustawiona na ekranie');
    ensureResponsive();
  } catch (e) {
    toast(e.message || 'Nie udało się wczytać strony.', true);
  } finally {
    setWebBusy(null);
  }
}

async function loadLocalSite(files) {
  if (state.webBusy) return;
  setWebBusy('Wysyłanie plików…');
  let source;
  try {
    source = await uploadSite(files);
  } catch (e) {
    toast(e.message || 'Nie udało się wysłać plików.', true);
    return;
  } finally {
    setWebBusy(null);
  }
  await loadWeb(source);
}

function clearWeb() {
  cancelResponsive();
  disposeWeb(state.web);
  state.web = null;
  state.webSource = null;
  $('webInfo').hidden = true;
  updateRespPanel();
}

function removeWeb() {
  clearWeb();
  updateScreen();
  setDuration(state.anim.duration);
}

// ---------------------------------------------------------------------------
// Viewport sizing

function aspectRatio() {
  const [w, h] = ASPECTS[state.aspect];
  return w / h;
}

function layoutStage() {
  const wrap = $('stageWrap');
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  const a = aspectRatio();
  let w = W;
  let h = W / a;
  if (h > H) {
    h = H;
    w = H * a;
  }
  w = Math.max(1, Math.floor(w));
  h = Math.max(1, Math.floor(h));
  $('stage').style.width = `${w}px`;
  $('stage').style.height = `${h}px`;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  camera.aspect = a;
  camera.updateProjectionMatrix();
}

new ResizeObserver(() => !state.exporting && layoutStage()).observe($('stageWrap'));

function outputSize(shortSide) {
  const [aw, ah] = ASPECTS[state.aspect];
  const even = (v) => Math.round(v / 2) * 2;
  return aw <= ah
    ? [shortSide, even((shortSide * ah) / aw)]
    : [even((shortSide * aw) / ah), shortSide];
}

// Renders a single frame at an exact pixel size into the main canvas.
function renderAtSize(w, h) {
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------------------
// Main loop

let last = performance.now();

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (state.exporting || !phone) return;
  if (state.playing) state.time = (state.time + dt * state.speed) % state.duration;
  applyFrame(state.time);
  syncVideo(state.time);
  if (controls.enabled) controls.update();
  renderer.render(scene, camera);
  updateTimeline();
}

function updateTimeline() {
  const scrub = $('scrub');
  if (!scrub.matches(':active')) {
    scrub.value = Math.round((state.time / state.duration) * 1000);
    paintRange(scrub);
  }
  $('timeLabel').textContent = `${fmt(state.time)} / ${fmt(state.duration)} s`;
}

// ---------------------------------------------------------------------------
// UI helpers

const fmt = (v) => v.toFixed(1).replace('.', ',');

function paintRange(input) {
  const p = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--p', `${p}%`);
}

let toastTimer;
function toast(msg, error = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function segment(id, onChange) {
  const seg = $(id);
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    for (const b of seg.children) b.classList.toggle('active', b === btn);
    onChange(btn.dataset);
  });
}

function slider(id, onInput) {
  const el = $(id);
  const handler = () => {
    paintRange(el);
    onInput(Number(el.value));
  };
  el.addEventListener('input', handler);
  paintRange(el);
  return el;
}

function setPlaying(p) {
  state.playing = p;
  $('playBtn').classList.toggle('paused', !p);
  $('playBtn').setAttribute('aria-label', p ? 'Pauza' : 'Odtwórz');
}

function setDuration(d) {
  state.duration = d;
  state.time = Math.min(state.time, d) % d;
  $('duration').value = d;
  paintRange($('duration'));
  $('durVal').textContent = `${fmt(d)} s`;
}

function setAnimation(anim) {
  state.anim = anim;
  state.time = 0;
  if (!state.media?.video && !applyWebDuration()) setDuration(anim.duration);
  controls.enabled = !!anim.free;
  canvas.classList.toggle('free', !!anim.free);
  if (anim.free) {
    camera.position.set(0, 0, BASE_DIST / state.zoom);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  for (const el of document.querySelectorAll('.anim')) el.classList.toggle('active', el.dataset.id === anim.id);
  $('respOpts').hidden = !anim.responsive;
  if (!anim.responsive) dropDemo();
  if (anim.responsive) {
    ensureResponsive();
    if (aspectRatio() < 1) toast('Wskazówka: ta animacja najlepiej wygląda w kadrze 16:9');
  }
}

// ---------------------------------------------------------------------------
// Build panels

function buildColorSwatches() {
  const wrap = $('colorSwatches');
  for (const [key, c] of Object.entries(COLORS)) {
    const b = document.createElement('button');
    b.className = `color${key === 'desert' ? ' active' : ''}`;
    b.innerHTML = `<i style="background:#${c.swatch.toString(16).padStart(6, '0')}"></i>${c.name.replace(' Titanium', '')}`;
    b.title = c.name;
    b.addEventListener('click', () => {
      phone.setColor(key);
      for (const el of wrap.children) el.classList.toggle('active', el === b);
    });
    wrap.appendChild(b);
  }
}

function buildBackgrounds() {
  const wrap = $('bgSwatches');
  for (const bg of BACKGROUNDS) {
    const b = document.createElement('button');
    b.className = 'bg';
    b.dataset.id = bg.id;
    if (bg.id === 'transparent') {
      b.classList.add('transparent');
      b.title = 'Przezroczyste (PNG)';
    } else {
      b.style.background = `linear-gradient(${bg.a}, ${bg.b})`;
    }
    b.addEventListener('click', () => setBackground(bg.id));
    wrap.appendChild(b);
  }
  const custom = () => setBackground('custom', { a: $('bgA').value, b: $('bgB').value });
  $('bgA').addEventListener('input', custom);
  $('bgB').addEventListener('input', custom);
}

// Renders a still of every preset as its card thumbnail.
function buildAnimations() {
  const wrap = $('animGrid');
  const saved = { anim: state.anim, duration: state.duration };
  const camSaved = camera.position.clone();
  const thumbAt = { flip: 0.5, rise: 0.6, responsive: 0.95 };
  camera.aspect = 216 / 312;
  for (const anim of ANIMATIONS) {
    state.anim = anim;
    state.duration = anim.duration;
    applyFrame(anim.duration * (thumbAt[anim.id] ?? 0.3));
    if (anim.free) {
      camera.position.set(0, 0, BASE_DIST);
      camera.lookAt(0, 0, 0);
    }
    renderAtSize(216, 312);
    const b = document.createElement('button');
    b.className = 'anim';
    b.dataset.id = anim.id;
    b.style.backgroundImage = `url(${canvas.toDataURL('image/jpeg', 0.85)})`;
    b.innerHTML = `<span>${anim.name}<small>${anim.free ? 'Obracaj myszką' : `${fmt(anim.duration)} s`}</small></span>`;
    b.addEventListener('click', () => setAnimation(anim));
    wrap.appendChild(b);
  }
  // Device thumbnail: three-quarter back view
  state.anim = ANIMATIONS.find((a) => a.id === 'free');
  pivot.rotation.set(8 * DEG, 150 * DEG, 0);
  camera.position.set(0, 0, BASE_DIST * 0.95);
  camera.lookAt(0, 0, 0);
  renderAtSize(128, 160);
  $('deviceThumb').style.backgroundImage = `url(${canvas.toDataURL('image/jpeg', 0.9)})`;

  Object.assign(state, saved);
  camera.position.copy(camSaved);
  layoutStage();
}

// ---------------------------------------------------------------------------
// Interaction: panels, drag & drop, clicking the screen

for (const tool of document.querySelectorAll('.tool')) {
  tool.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tool')) t.classList.toggle('active', t === tool);
    for (const s of document.querySelectorAll('.panel section')) {
      s.classList.toggle('active', s.dataset.panel === tool.dataset.panel);
    }
  });
}

const fileInput = $('fileInput');
fileInput.addEventListener('change', () => {
  loadMedia(fileInput.files[0]);
  fileInput.value = '';
});
$('dropzone').addEventListener('click', () => fileInput.click());
$('mediaRemove').addEventListener('click', removeMedia);

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  const types = e.dataTransfer?.types || [];
  if (!types.includes('Files') && !types.includes('text/uri-list')) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const dt = e.dataTransfer;
  if (!dt) return;
  // Directory entries must be grabbed synchronously, before any await
  const entries = [...dt.items]
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  const files = [...dt.files];
  if (entries.some((en) => en.isDirectory)) {
    filesFromEntries(entries)
      .then(loadLocalSite)
      .catch(() => toast('Nie udało się odczytać folderu.', true));
  } else if (files.some((f) => /\.html?$/i.test(f.name))) {
    loadLocalSite(files.map((f) => ({ path: f.name, file: f })));
  } else if (files.length) {
    loadMedia(files[0]);
  } else {
    const uri = dt.getData('text/uri-list')?.split('\n').map((l) => l.trim()).find((l) => /^https?:/i.test(l));
    if (uri) {
      $('urlInput').value = uri;
      loadWeb({ url: uri });
    }
  }
});

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function hitsScreen(e) {
  if (!phone) return false;
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const shown = (o) => {
    for (; o; o = o.parent) if (!o.visible) return false;
    return true;
  };
  const hit = raycaster.intersectObject(phone.group, true).find((h) => shown(h.object));
  return hit?.object === phone.screen;
}
let downAt = null;
canvas.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
canvas.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved < 5 && hitsScreen(e)) fileInput.click();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons) return;
  canvas.classList.toggle('hover-screen', hitsScreen(e));
});

// ---------------------------------------------------------------------------
// Controls

$('playBtn').addEventListener('click', () => setPlaying(!state.playing));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest('input, button, dialog')) {
    e.preventDefault();
    setPlaying(!state.playing);
  }
});
$('scrub').addEventListener('input', (e) => {
  setPlaying(false);
  state.time = (e.target.value / 1000) * state.duration;
  paintRange(e.target);
});

segment('aspectSeg', ({ aspect }) => {
  state.aspect = aspect;
  layoutStage();
});
segment('fitSeg', ({ fit }) => {
  state.fit = fit;
  updateScreen();
});

slider('brightness', (v) => {
  phone.setBrightness(v / 100);
  $('brightVal').textContent = `${v}%`;
});
slider('envIntensity', (v) => {
  scene.environmentIntensity = v / 100;
  keyLight.intensity = 2.2 * (v / 100);
  rimLight.intensity = 1.3 * (v / 100);
  $('envVal').textContent = `${v}%`;
});
slider('lightAngle', (v) => {
  setLightAngle(v);
  $('lightVal').textContent = `${v}°`;
});
slider('zoom', (v) => {
  state.zoom = v / 100;
  $('zoomVal').textContent = `${v}%`;
});
slider('speed', (v) => {
  state.speed = v / 100;
  $('speedVal').textContent = `${v}%`;
});
slider('duration', (v) => {
  setDuration(v);
  // A hand-picked length overrides the scroll-speed based one
  if (state.web && state.webOpts.autoDur) {
    state.webOpts.autoDur = false;
    $('autoDur').checked = false;
  }
});

// Web panel
$('urlForm').addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    loadWeb({ url: normalizeUrl($('urlInput').value) });
  } catch (err) {
    toast(err.message, true);
  }
});
$('htmlFileBtn').addEventListener('click', () => $('htmlInput').click());
$('htmlDirBtn').addEventListener('click', () => $('dirInput').click());
$('htmlInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) loadLocalSite([{ path: f.name, file: f }]);
});
$('dirInput').addEventListener('change', (e) => {
  const files = [...e.target.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
  e.target.value = '';
  if (files.length) loadLocalSite(files);
});
$('webRefresh').addEventListener('click', () => state.webSource && loadWeb(state.webSource));
$('webRemove').addEventListener('click', removeWeb);
segment('uiSeg', ({ v }) => {
  state.webUi = v;
  if (state.webSource) loadWeb(state.webSource);
});
$('cookieToggle').addEventListener('change', (e) => {
  state.hideCookies = e.target.checked;
  if (state.webSource) loadWeb(state.webSource);
});
segment('scrollSeg', ({ v }) => {
  state.webOpts.style = v;
  $('stepOpts').hidden = v !== 'steps';
  $('scrollOpts').classList.toggle('disabled', v === 'none');
  applyWebDuration();
});
const webSlider = (id, key, label, scale = 1) =>
  slider(id, (v) => {
    state.webOpts[key] = v * scale;
    $(`${id}Val`).textContent = label(v);
    applyWebDuration();
  });
webSlider('scrollTo', 'to', (v) => `${v}% strony`, 0.01);
webSlider('scrollSpeed', 'speed', (v) => `${v} px/s`);
webSlider('stepSize', 'stepSize', (v) => `${v}% ekranu`, 0.01);
webSlider('stepPause', 'stepPause', (v) => `${fmt(v)} s`);
webSlider('startPause', 'startPause', (v) => `${fmt(v)} s`);
webSlider('endPause', 'endPause', (v) => `${fmt(v)} s`);
$('returnTop').addEventListener('change', (e) => {
  state.webOpts.returnTop = e.target.checked;
  applyWebDuration();
});
$('autoDur').addEventListener('change', (e) => {
  state.webOpts.autoDur = e.target.checked;
  applyWebDuration();
});
$('addrInput').addEventListener('input', applyAddressLabel);

// Login window: the user signs in themselves in a real Chrome window; once
// it's closed the session is saved and the page is re-rendered logged in.
let loginPoll = null;

function setLoginActive(active) {
  $('loginActive').hidden = !active;
  $('loginBtn').disabled = active;
  $('loginClear').disabled = active;
}

function loginEnded() {
  clearInterval(loginPoll);
  loginPoll = null;
  setLoginActive(false);
  if (state.webSource?.window) {
    // Keep the window capture on screen; later refreshes load the page fresh
    state.webSource = { url: state.webSource.url };
    toast('Okno zamknięte — zrzut z okna zostaje na ekranie');
    return;
  }
  let source = state.webSource;
  try {
    if ($('urlInput').value.trim()) source = { url: normalizeUrl($('urlInput').value) };
  } catch {
    // keep the current page
  }
  if (source) {
    toast('Sesja zapisana — renderuję stronę po zalogowaniu');
    loadWeb(source);
  } else {
    toast('Sesja zapisana');
  }
}

$('loginBtn').addEventListener('click', async () => {
  let url;
  try {
    url = normalizeUrl($('urlInput').value || state.webSource?.url || '');
  } catch (e) {
    toast('Wpisz najpierw adres strony, na której chcesz się zalogować.', true);
    return;
  }
  try {
    await loginApi('start', { url });
  } catch (e) {
    toast(e.message, true);
    return;
  }
  setLoginActive(true);
  loginPoll = setInterval(async () => {
    try {
      if (!(await loginApi('status')).active) loginEnded();
    } catch {
      // server restarting — try again on the next tick
    }
  }, 1000);
});

$('windowCapture').addEventListener('click', () => loadWeb({ window: true }));

$('loginDone').addEventListener('click', async () => {
  $('loginDone').disabled = true;
  try {
    await loginApi('finish');
  } catch (e) {
    toast(e.message, true);
  } finally {
    $('loginDone').disabled = false;
  }
});

$('loginClear').addEventListener('click', async () => {
  try {
    await loginApi('clear');
    toast('Zapisane sesje usunięte');
    if (state.webSource?.url) loadWeb(state.webSource);
  } catch (e) {
    toast(e.message, true);
  }
});

segment('ipadSeg', ({ v }) => {
  state.resp.orientation = v;
  ensureResponsive();
});
$('respRefresh').addEventListener('click', () => {
  state.resp.key = null;
  ensureResponsive();
});

$('islandToggle').addEventListener('change', (e) => phone.setIsland(e.target.checked));
$('glareToggle').addEventListener('change', (e) => phone.setGlare(e.target.checked));
$('shadowToggle').addEventListener('change', (e) => (ground.visible = e.target.checked));

// ---------------------------------------------------------------------------
// Export

const exportName = () => (state.anim.responsive ? 'responsywnosc-mockup' : 'iphone-16-pro-mockup');

// The responsive animation would export the plain phone render while the
// page's layouts are still on their way
function exportBlocked() {
  if (!(state.anim.responsive && state.resp.busy)) return false;
  toast('Poczekaj, aż układy strony się wyrenderują.', true);
  return true;
}

$('pngBtn').addEventListener('click', () => {
  if (exportBlocked()) return;
  const [w, h] = outputSize(2160);
  state.exporting = true;
  applyFrame(state.time);
  renderAtSize(w, h);
  canvas.toBlob((blob) => {
    downloadBlob(blob, `${exportName()}-${w}x${h}.png`);
    state.exporting = false;
    layoutStage();
    toast(`Zapisano PNG ${w}×${h}`);
  }, 'image/png');
});

const exportOpts = { fmt: 'mp4', res: 1080, fps: 60 };
let exportAbort = null;
let mp4Supported = true;

async function updateExportSummary() {
  const [w, h] = outputSize(exportOpts.res);
  const seconds = state.duration / state.speed;
  const frames = Math.round(seconds * exportOpts.fps);
  let html = `<b>${w} × ${h}</b> · ${fmt(seconds)} s · ${frames} klatek`;
  if (exportOpts.fmt === 'mp4') {
    mp4Supported = !!(await findMp4Config(w, h, exportOpts.fps));
    if (!mp4Supported) html += '<br>MP4 w tej rozdzielczości nie jest obsługiwane — zostanie użyty WebM.';
  }
  if (state.bg === 'transparent') html += '<br>Wideo nie obsługuje przezroczystości — tło będzie czarne.';
  $('exportSummary').innerHTML = html;
}

segment('fmtSeg', ({ v }) => {
  exportOpts.fmt = v;
  updateExportSummary();
});
segment('resSeg', ({ v }) => {
  exportOpts.res = Number(v);
  updateExportSummary();
});
segment('fpsSeg', ({ v }) => {
  exportOpts.fps = Number(v);
  updateExportSummary();
});

$('exportBtn').addEventListener('click', () => {
  if (exportBlocked()) return;
  $('exportProgress').hidden = true;
  $('exportStart').disabled = false;
  updateExportSummary();
  $('exportDialog').showModal();
});

$('exportCancel').addEventListener('click', () => {
  if (exportAbort) exportAbort.abort();
  else $('exportDialog').close();
});
$('exportDialog').addEventListener('cancel', (e) => {
  if (exportAbort) {
    e.preventDefault();
    exportAbort.abort();
  }
});

$('exportStart').addEventListener('click', async () => {
  const [w, h] = outputSize(exportOpts.res);
  const fps = exportOpts.fps;
  const frames = Math.max(1, Math.round((state.duration / state.speed) * fps));
  const useMp4 = exportOpts.fmt === 'mp4' && mp4Supported;

  exportAbort = new AbortController();
  state.exporting = true;
  const wasPlaying = state.playing;
  setPlaying(false);
  if (state.bg === 'transparent') scene.background = new THREE.Color(0x000000);
  $('exportStart').disabled = true;
  $('exportProgress').hidden = false;
  const onProgress = (p) => {
    $('exportBar').style.width = `${p * 100}%`;
    $('exportPct').textContent = `${Math.round(p * 100)}%`;
  };
  onProgress(0);

  const renderFrame = async (i) => {
    const t = ((i / fps) * state.speed) % state.duration;
    await seekVideo(t);
    applyFrame(t);
    renderAtSize(w, h);
    return canvas;
  };

  try {
    const args = { canvas, width: w, height: h, fps, frames, renderFrame, onProgress, signal: exportAbort.signal };
    const blob = useMp4 ? await encodeMp4(args) : await recordWebm(args);
    downloadBlob(blob, `${exportName()}-${w}x${h}.${useMp4 ? 'mp4' : 'webm'}`);
    $('exportDialog').close();
    toast(`Wyeksportowano wideo ${w}×${h}`);
  } catch (err) {
    if (err.name === 'AbortError') toast('Eksport przerwany');
    else {
      console.error(err);
      toast(err.message || 'Eksport nie powiódł się.', true);
    }
  } finally {
    exportAbort = null;
    state.exporting = false;
    $('exportStart').disabled = false;
    if (state.bg === 'transparent') scene.background = null;
    layoutStage();
    setPlaying(wasPlaying);
  }
});

// ---------------------------------------------------------------------------
// Boot

async function init() {
  placeholder = await createPlaceholderTexture();
  phone = createPhone({ placeholder: placeholder.texture });
  pivot.add(phone.group);
  updateScreen();

  buildColorSwatches();
  buildBackgrounds();
  setBackground('studio');
  layoutStage();
  buildAnimations();
  setAnimation(state.anim);
  updateTimeline();
  updateRespPanel();

  captureAvailable().then((ok) => ($('webUnavailable').hidden = ok));
  $('loading').classList.add('done');
  requestAnimationFrame(loop);
  if (import.meta.env.DEV) window.__app = { state, camera, pivot, controls, phone, renderer, scene, setAnimation, applyFrame, ANIMATIONS };
}

init();
