import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

// Renders web pages the way an iPhone 16 Pro shows them (402 pt wide, Safari
// user agent, Retina) using the Chrome / Edge already installed on the
// machine. Runs as Vite middleware, so it's available under `npm run dev`
// and `npm run preview`.

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
// Safari on macOS — also what iPadOS Safari sends by default
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const VIEWPORT_W = 402;
const MAX_PAGE_CSS_H = 30000;
const COOKIE_RE = 'cookie|ciasteczk|consent|gdpr|\\brodo\\b|zgod[ayę]';

function findBrowser() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = {
    win32: [
      path.join(pf, 'Google/Chrome/Application/chrome.exe'),
      path.join(pf86, 'Google/Chrome/Application/chrome.exe'),
      path.join(local, 'Google/Chrome/Application/chrome.exe'),
      path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
      path.join(pf, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
      path.join(local, 'Chromium/Application/chrome.exe'),
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ],
    linux: [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/usr/bin/brave-browser',
    ],
  }[process.platform] || [];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function requireBrowser() {
  const exe = findBrowser();
  if (!exe) throw new Error('Nie znaleziono Chrome, Edge ani Brave. Zainstaluj Google Chrome albo ustaw zmienną CHROME_PATH.');
  return exe;
}

// One persistent profile shared by the capture browser and the login window,
// so sessions (cookies, localStorage, IndexedDB) survive between captures and
// app restarts. Kept outside the project so it never ends up in a repo.
const PROFILE_DIR = path.join(os.homedir(), '.phone-mockup', 'browser-profile');

let browserPromise = null;

function getBrowser() {
  if (loginProc) throw new Error('Zamknij najpierw okno logowania — wtedy strona się wyrenderuje.');
  if (!browserPromise) {
    // The login window (a regular Chrome) stores Chrome's field-trial seed in
    // the shared profile; with it, headless screenshots wait ~1 s for every
    // frame. Sessions and cookies live elsewhere and are kept.
    for (const dir of ['VariationsSeedV2', 'VariationsSafeSeedV2']) {
      fs.rmSync(path.join(PROFILE_DIR, dir), { recursive: true, force: true });
    }
    browserPromise = puppeteer
      .launch({
        executablePath: requireBrowser(),
        headless: true,
        userDataDir: PROFILE_DIR,
        args: ['--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--disable-variations-seed-fetch'],
      })
      .then((b) => {
        b.on('disconnected', () => (browserPromise = null));
        return b;
      })
      .catch((e) => {
        browserPromise = null;
        throw e;
      });
  }
  return browserPromise;
}

async function closeBrowser() {
  const p = browserPromise;
  if (!p) return;
  browserPromise = null;
  try {
    await (await p).close();
  } catch {
    // already gone
  }
}

// ---------------------------------------------------------------------------
// Browser window: a regular, visible Chrome window on the shared profile. The
// user signs in / clicks through the app themselves; closing the window saves
// the session. It's started as a plain process rather than by puppeteer, with
// the automation marker (navigator.webdriver) disabled, so sign-in flows that
// refuse automated browsers — e.g. "Sign in with Google" — still work. A
// debugging port lets us capture the live tab on request.

let loginProc = null;
const DEVTOOLS_FILE = path.join(PROFILE_DIR, 'DevToolsActivePort');

async function startLogin(url) {
  if (loginProc) return;
  const exe = requireBrowser();
  await closeBrowser(); // the profile can only be used by one browser at a time
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  fs.rmSync(DEVTOOLS_FILE, { force: true });
  const proc = spawn(
    exe,
    [
      `--user-data-dir=${PROFILE_DIR}`,
      '--remote-debugging-port=0',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=480,960',
      '--new-window',
      url,
    ],
    { stdio: 'ignore' },
  );
  loginProc = proc;
  proc.on('exit', () => {
    if (loginProc === proc) loginProc = null;
  });
  proc.on('error', () => {
    if (loginProc === proc) loginProc = null;
  });
}

async function connectWindow() {
  if (!loginProc) throw new Error('Okno przeglądarki jest zamknięte — otwórz je ponownie.');
  let file = null;
  for (let i = 0; i < 50 && !file; i++) {
    try {
      file = fs.readFileSync(DEVTOOLS_FILE, 'utf8');
    } catch {
      await sleep(100);
    }
  }
  if (!file) throw new Error('Nie udało się połączyć z oknem przeglądarki.');
  const [port, wsPath] = file.trim().split(/\r?\n/);
  return puppeteer.connect({ browserWSEndpoint: `ws://127.0.0.1:${port}${wsPath}`, defaultViewport: null });
}

// The tab the user is looking at: a visible http(s) page, preferring focus.
async function activeTab(browser) {
  const pages = (await browser.pages()).filter((p) => /^https?:/.test(p.url()));
  if (!pages.length) throw new Error('W oknie przeglądarki nie ma otwartej strony.');
  let best = pages[pages.length - 1];
  let bestScore = -1;
  for (const p of pages) {
    const s = await p
      .evaluate(() => (document.visibilityState === 'visible' ? 1 : 0) + (document.hasFocus() ? 2 : 0))
      .catch(() => 0);
    if (s > bestScore) {
      best = p;
      bestScore = s;
    }
  }
  return best;
}

// Closes the login window gracefully so Chrome flushes cookies to disk.
async function finishLogin() {
  const proc = loginProc;
  if (!proc) return;
  const exited = new Promise((r) => proc.once('exit', r));
  if (process.platform === 'win32') {
    // WM_CLOSE to each of its windows in turn — like clicking the X
    const script =
      `$p = Get-Process -Id ${proc.pid} -ErrorAction SilentlyContinue; $i = 0; ` +
      'while ($p -and -not $p.HasExited -and $i -lt 15) { $p.Refresh(); [void]$p.CloseMainWindow(); Start-Sleep -Milliseconds 400; $i++ }';
    spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore' });
  } else {
    proc.kill('SIGTERM');
  }
  const timeout = new Promise((r) => setTimeout(() => r('timeout'), 8000));
  if ((await Promise.race([exited, timeout])) === 'timeout') {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
    await exited;
  }
}

async function clearSessions() {
  if (loginProc) throw new Error('Zamknij najpierw okno logowania.');
  await closeBrowser();
  fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Uploaded local sites (single .html file or a whole folder) live in a temp
// directory and are served over http so relative assets and modules work.

const SITES_ROOT = path.join(os.tmpdir(), 'phone-mockup-sites');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function siteFile(id, rel) {
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  const root = path.join(SITES_ROOT, id);
  const file = path.resolve(root, rel);
  return file.startsWith(root + path.sep) ? file : null;
}

function cleanupSites() {
  fs.rmSync(SITES_ROOT, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------

const clampVh = (v) => Math.round(Math.min(Math.max(v || 874, 300), 1000));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fresh load in the background browser
async function capture({ url, viewportHeight, maxTexture, hideCookies }) {
  const vh = clampVh(viewportHeight);
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setUserAgent(IOS_UA);
    const setDpr = (dpr) =>
      page.setViewport({ width: VIEWPORT_W, height: vh, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
    await setDpr(3);
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
    } catch (e) {
      // Keep whatever loaded if the page just never goes network-idle
      if (!/timeout/i.test(e.message)) throw e;
    }
    return await snapshot(page, { vh, maxTexture, hideCookies, setDpr });
  } finally {
    await page.close().catch(() => {});
  }
}

// The page exactly as it is right now in the open browser window — keeps
// in-memory app state (guest mode, open dialogs, SPA navigation) that a fresh
// load would lose. The tab is temporarily emulated as an iPhone and every
// change made for the capture is undone afterwards.
async function captureWindow({ viewportHeight, maxTexture }) {
  const vh = clampVh(viewportHeight);
  const browser = await connectWindow();
  try {
    const page = await activeTab(browser);
    await page.bringToFront();
    const cdp = await page.createCDPSession();
    const setDpr = (dpr) =>
      cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT_W, height: vh, deviceScaleFactor: dpr, mobile: true });
    try {
      await setDpr(3);
      await sleep(500); // let responsive layouts settle
      const out = await snapshot(page, { vh, maxTexture, hideCookies: false, setDpr });
      return { ...out, url: page.url() };
    } finally {
      await page.evaluate(restorePage).catch(() => {});
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await cdp.detach().catch(() => {});
    }
  } finally {
    await browser.disconnect().catch(() => {});
  }
}

// Undoes everything snapshot() changes on a page
function restorePage() {
  const saved = window.__mkSaved;
  if (!saved) return;
  for (const [el, prop, value, prio] of saved.styles) {
    if (value) el.style.setProperty(prop, value, prio);
    else el.style.removeProperty(prop);
  }
  for (const el of document.querySelectorAll('[data-mk-fixed]')) el.removeAttribute('data-mk-fixed');
  document.getElementById('mk-style')?.remove();
  window.scrollTo({ top: saved.scrollY, behavior: 'instant' });
  delete window.__mkSaved;
}

// Remembers inline styles we're about to touch so restorePage() can undo them
function trackChanges(page) {
  return page.evaluate(() => {
    window.__mkSaved = { scrollY: window.scrollY, styles: [] };
    window.__mkSet = (el, prop, value) => {
      window.__mkSaved.styles.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
      el.style.setProperty(prop, value, 'important');
    };
  });
}

// Scrolls down to `maxH` and back so lazy-loaded images and on-scroll reveals
// fire, then gives the network up to `idleTimeout` ms to quieten down
async function scrollThrough(page, step, maxH, idleTimeout = 6000) {
  await page.evaluate(async (step, maxH) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const el of [document.documentElement, document.body]) window.__mkSet(el, 'scroll-behavior', 'auto');
    const go = (top) => window.scrollTo({ top, behavior: 'instant' });
    const height = () => Math.min(document.documentElement.scrollHeight, maxH);
    for (let y = 0; y < height(); y += step) {
      go(y);
      await sleep(110);
    }
    go(height());
    await sleep(300);
    go(0);
    await sleep(400);
  }, step, maxH);
  await page.waitForNetworkIdle({ idleTime: 400, timeout: idleTimeout }).catch(() => {});
}

function hideCookieBanners(page) {
  return page.evaluate((src) => {
    const re = new RegExp(src, 'i');
    for (const el of document.querySelectorAll('body *')) {
      if (!el.isConnected) continue;
      const cs = getComputedStyle(el);
      const floating = cs.position === 'fixed' || cs.position === 'sticky' || Number(cs.zIndex) > 999;
      if (!floating) continue;
      const sig = `${el.id} ${el.className?.toString?.() || ''} ${(el.innerText || '').slice(0, 500)}`;
      if (re.test(sig)) el.remove();
    }
    for (const el of [document.documentElement, document.body]) window.__mkSet(el, 'overflow', 'visible');
  }, COOKIE_RE);
}

async function snapshot(page, { vh, maxTexture, hideCookies, setDpr }) {
  await trackChanges(page);
  await scrollThrough(page, vh * 0.8, MAX_PAGE_CSS_H);
  if (hideCookies) await hideCookieBanners(page);

  // Tag fixed elements (and sticky ones pinned to the top) so they can be
  // rendered as a separate, non-scrolling layer.
  const info = await page.evaluate((vh) => {
    let fixedCount = 0;
    const vw = window.innerWidth;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const pinned = cs.position === 'fixed' || (cs.position === 'sticky' && r.top <= 2 && r.top >= -2);
      if (!pinned || r.width < 1 || r.height < 1) continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.zIndex) < 0) continue;
      // Full-screen fixed layers are usually backgrounds — leave them in the page
      if (r.width * r.height > vw * vh * 0.6) continue;
      if (el.parentElement?.closest('[data-mk-fixed]')) continue;
      el.setAttribute('data-mk-fixed', '');
      fixedCount++;
    }
    const doc = document.documentElement;
    return {
      fixedCount,
      height: Math.max(doc.scrollHeight, document.body?.scrollHeight || 0),
      title: document.title,
    };
  }, vh);

  // Pick the sharpest scale that still fits in one GPU texture
  const maxTex = Math.min(Math.max(maxTexture || 8192, 4096), 16384);
  let cssH = Math.max(Math.min(info.height, MAX_PAGE_CSS_H), vh);
  let dpr = Math.min(3, Math.floor((maxTex / cssH) * 100) / 100);
  if (dpr < 1) {
    dpr = 1;
    cssH = maxTex;
  }
  if (dpr !== 3) {
    await setDpr(dpr);
    await sleep(300);
  }

  const addStyle = (css) =>
    page.evaluate((css) => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      const s = document.createElement('style');
      s.id = 'mk-style';
      s.textContent = css;
      document.head.appendChild(s);
    }, css);
  const removeStyle = () => page.evaluate(() => document.getElementById('mk-style')?.remove());

  await addStyle('[data-mk-fixed]{visibility:hidden!important}');
  const pageShot = await page.screenshot({
    type: 'jpeg',
    quality: 90,
    clip: { x: 0, y: 0, width: VIEWPORT_W, height: cssH },
    captureBeyondViewport: true,
    encoding: 'base64',
  });
  await removeStyle();

  let fixedShot = null;
  if (info.fixedCount) {
    // The pinned layer is captured without the page behind it, so frosted
    // (backdrop-filter / translucent) bars would show sharp content through
    // them later. Make their backgrounds solid instead.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('[data-mk-fixed], [data-mk-fixed] *')) {
        const cs = getComputedStyle(el);
        const m = cs.backgroundColor.match(/rgba\(([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)/);
        if (!m) continue;
        const alpha = Number(m[4]);
        const frosted = cs.backdropFilter && cs.backdropFilter !== 'none';
        if (alpha > 0 && (frosted || alpha >= 0.5)) window.__mkSet(el, 'background-color', `rgb(${m[1]}, ${m[2]}, ${m[3]})`);
      }
    });
    await addStyle(
      'html,body{background:transparent!important}' +
        'body{visibility:hidden!important}' +
        '[data-mk-fixed]{visibility:visible!important}',
    );
    fixedShot = await page.screenshot({
      type: 'png',
      omitBackground: true,
      clip: { x: 0, y: 0, width: VIEWPORT_W, height: vh },
      encoding: 'base64',
    });
    await removeStyle();
  }

  const bg = await pageBackground(page);
  return {
    page: `data:image/jpeg;base64,${pageShot}`,
    fixed: fixedShot ? `data:image/png;base64,${fixedShot}` : null,
    width: VIEWPORT_W,
    height: cssH,
    viewportHeight: vh,
    dpr,
    title: info.title,
    background: bg,
  };
}

// Page background as rgb(): body, else html, else white. Colours are run
// through a canvas, which also converts oklch(), lab(), color() etc.
function pageBackground(page) {
  return page
    .evaluate(() => {
      const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (css) => {
        g.clearRect(0, 0, 1, 1);
        g.fillStyle = 'transparent'; // kept if `css` doesn't parse
        g.fillStyle = css;
        g.fillRect(0, 0, 1, 1);
        const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
        return a ? `rgb(${r}, ${gr}, ${b})` : null;
      };
      return [document.body, document.documentElement]
        .map((el) => el && rgb(getComputedStyle(el).backgroundColor))
        .find(Boolean);
    })
    .then(
      (c) => c || 'rgb(255, 255, 255)',
      () => 'rgb(255, 255, 255)',
    );
}

// ---------------------------------------------------------------------------
// Responsive captures: the top of the page at a row of viewport widths, as
// an iPhone, an iPad and a Mac would show it. One page load per device (the
// user agent and touch support differ), then the viewport is resized for
// each width. Shots are reported one by one through `send`.

const DEVICES = {
  phone: { ua: IOS_UA, mobile: true, touch: true },
  tablet: { ua: MAC_UA, mobile: true, touch: true },
  desktop: { ua: MAC_UA, mobile: false, touch: false },
};

const clampNum = (v, lo, hi, def) => Math.min(Math.max(Number(v) || def, lo), hi);
const cleanShots = (shots) =>
  (Array.isArray(shots) ? shots.slice(0, 150) : []).map((s) => ({
    cls: DEVICES[s?.cls] ? s.cls : 'phone',
    w: Math.round(clampNum(s?.w, 320, 2560, 402)),
    h: Math.round(clampNum(s?.h, 200, 2400, 874)),
    dpr: clampNum(s?.dpr, 0.5, 3, 1),
    sharp: !!s?.sharp,
  }));

// Waits (up to `timeout`) for images in the viewport that are still loading,
// e.g. a different srcset candidate after a resize
function visibleImages(page, timeout) {
  return page
    .evaluate(
      (timeout) =>
        new Promise((resolve) => {
          const pending = [...document.images].filter((img) => {
            if (img.complete) return false;
            const r = img.getBoundingClientRect();
            return r.bottom > 0 && r.top < innerHeight && r.width > 0;
          });
          let left = pending.length;
          if (!left) return resolve();
          const done = () => --left <= 0 && resolve();
          for (const img of pending) {
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          }
          setTimeout(resolve, timeout);
        }),
      timeout,
    )
    .catch(() => {});
}

// `sharp` shots are the ones the animation holds on: they wait for the
// network to quieten down. The many in-between ones only wait for the layout
// (and debounced resize handlers) and for images on screen — pages that keep
// polling (ads, analytics) would otherwise stall every shot.
async function shootTop(page, sharp) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
  await sleep(sharp ? 450 : 120);
  if (sharp) await page.waitForNetworkIdle({ idleTime: 300, timeout: 3000 }).catch(() => {});
  await visibleImages(page, sharp ? 2000 : 700);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await sleep(30);
  const data = await page.screenshot({ type: 'jpeg', quality: 88, encoding: 'base64', captureBeyondViewport: false });
  return `data:image/jpeg;base64,${data}`;
}

async function captureResponsive({ url, shots, hideCookies }, send, aborted) {
  shots = cleanShots(shots);
  if (!shots.length) throw new Error('Brak szerokości do wyrenderowania.');
  const browser = await getBrowser();
  // One page at a time: headless Chrome barely renders pages that aren't in
  // front, so screenshots stall while other pages are open
  for (const [cls, dev] of Object.entries(DEVICES)) {
    const idx = shots.flatMap((s, i) => (s.cls === cls ? [i] : []));
    if (!idx.length) continue;
    const page = await browser.newPage();
    try {
      await page.setUserAgent(dev.ua);
      const view = (s) =>
        page.setViewport({ width: s.w, height: s.h, deviceScaleFactor: s.dpr, isMobile: dev.mobile, hasTouch: dev.touch });
      const first = shots[idx[0]];
      await view(first);
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      } catch (e) {
        if (!/timeout/i.test(e.message)) throw e;
      }
      // Pages that keep polling (ads, analytics) never go fully idle, so the
      // waits are capped
      await page.waitForNetworkIdle({ idleTime: 500, timeout: 4000 }).catch(() => {});
      await trackChanges(page);
      // Only the top of the page is shown, but entrance animations and lazy
      // images there may wait for a scroll
      await scrollThrough(page, first.h * 0.8, first.h * 2, 1500);
      if (hideCookies) await hideCookieBanners(page);
      const background = await pageBackground(page);
      for (const i of idx) {
        if (aborted()) return;
        const s = shots[i];
        await view(s);
        const image = await shootTop(page, s.sharp);
        send({ shot: i, w: s.w, h: s.h, image, background });
      }
    } finally {
      await page.close().catch(() => {});
    }
  }
}

// The same from the open browser window, keeping its state (no reload, so the
// user agent stays as it is)
async function captureResponsiveWindow({ shots }, send, aborted) {
  shots = cleanShots(shots);
  const browser = await connectWindow();
  try {
    const page = await activeTab(browser);
    await page.bringToFront();
    const cdp = await page.createCDPSession();
    try {
      await trackChanges(page);
      const background = await pageBackground(page);
      for (let i = 0; i < shots.length; i++) {
        if (aborted()) return;
        const s = shots[i];
        const dev = DEVICES[s.cls];
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.dpr, mobile: dev.mobile });
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: dev.touch, maxTouchPoints: dev.touch ? 5 : 1 });
        const image = await shootTop(page, s.sharp);
        send({ shot: i, w: s.w, h: s.h, image, background });
      }
    } finally {
      await page.evaluate(restorePage).catch(() => {});
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
      await cdp.detach().catch(() => {});
    }
  } finally {
    await browser.disconnect().catch(() => {});
  }
}

// ---------------------------------------------------------------------------

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Plik jest za duży.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Page to load for a capture request: an uploaded site or a URL
function captureTarget(opts, req) {
  if (opts.siteId) {
    const entry = String(opts.entry || 'index.html').split('/').map(encodeURIComponent).join('/');
    return `http://localhost:${req.socket.localPort}/__mk-site/${opts.siteId}/${entry}`;
  }
  const target = new URL(String(opts.url)).href;
  if (!/^https?:$/.test(new URL(target).protocol)) throw new Error('Obsługiwane są tylko adresy http i https.');
  return target;
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export function webCapturePlugin() {
  const handler = async (req, res, next) => {
    const u = new URL(req.url, 'http://localhost');

    // Static serving of uploaded local sites
    if (u.pathname.startsWith('/__mk-site/')) {
      const [, , id, ...rest] = u.pathname.split('/');
      const file = siteFile(id, decodeURIComponent(rest.join('/')) || 'index.html');
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.statusCode = 404;
        return res.end('Not found');
      }
      res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
      return fs.createReadStream(file).pipe(res);
    }

    if (!u.pathname.startsWith('/api/')) return next();

    try {
      if (u.pathname === '/api/capture/status' && req.method === 'GET') {
        return sendJson(res, 200, { available: !!findBrowser() });
      }

      if (u.pathname === '/api/login/start' && req.method === 'POST') {
        const { url } = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
        const target = new URL(String(url));
        if (!/^https?:$/.test(target.protocol)) throw new Error('Obsługiwane są tylko adresy http i https.');
        await startLogin(target.href);
        return sendJson(res, 200, { active: true });
      }
      if (u.pathname === '/api/login/status' && req.method === 'GET') {
        return sendJson(res, 200, { active: !!loginProc });
      }
      if (u.pathname === '/api/login/finish' && req.method === 'POST') {
        await finishLogin();
        return sendJson(res, 200, { active: false });
      }
      if (u.pathname === '/api/window/capture' && req.method === 'POST') {
        const opts = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
        return sendJson(res, 200, await captureWindow(opts));
      }
      if (u.pathname === '/api/login/clear' && req.method === 'POST') {
        await clearSessions();
        return sendJson(res, 200, { ok: true });
      }

      if (u.pathname === '/api/site' && req.method === 'POST') {
        return sendJson(res, 200, { id: crypto.randomBytes(8).toString('hex') });
      }

      // PUT /api/site/<id>/<relative path>
      if (u.pathname.startsWith('/api/site/') && req.method === 'PUT') {
        const [, , , id, ...rest] = u.pathname.split('/');
        const file = siteFile(id, rest.map(decodeURIComponent).join('/'));
        if (!file) return sendJson(res, 400, { error: 'Nieprawidłowa ścieżka pliku.' });
        const body = await readBody(req, 50 * 1024 * 1024);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
        return sendJson(res, 200, { ok: true });
      }

      if (u.pathname === '/api/capture' && req.method === 'POST') {
        const opts = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8'));
        const out = await capture({ ...opts, url: captureTarget(opts, req) });
        return sendJson(res, 200, out);
      }

      // Streams one JSON line per shot: { shot, w, h, image, background }
      // or { error }
      if (u.pathname === '/api/capture/responsive' && req.method === 'POST') {
        const opts = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8'));
        const target = opts.window ? null : captureTarget(opts, req);
        let closed = false;
        res.on('close', () => (closed = true));
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        const send = (o) => !closed && res.write(`${JSON.stringify(o)}\n`);
        try {
          if (opts.window) await captureResponsiveWindow(opts, send, () => closed);
          else await captureResponsive({ ...opts, url: target }, send, () => closed);
        } catch (e) {
          send({ error: e.message || String(e) });
        }
        return res.end();
      }

      return next();
    } catch (e) {
      return sendJson(res, 500, { error: e.message || String(e) });
    }
  };

  const shutdown = () => {
    closeBrowser();
    cleanupSites();
  };

  return {
    name: 'web-capture',
    configureServer(server) {
      server.middlewares.use(handler);
      server.httpServer?.on('close', shutdown);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
      server.httpServer?.on('close', shutdown);
    },
  };
}
