'use strict';

/* ==========================================================================
   Randomness
   ----------------------------------------------------------------
   Reported from the Android app: every launch opened on the same colors
   and Randomize then walked through the same sequence — i.e. the WebView's
   Math.random was starting from the same state on each cold start. Rather
   than trust the engine's seeding, every Math.random call in the app is
   routed through a small fast generator (sfc32) seeded once per launch
   from the OS entropy pool (crypto.getRandomValues), mixed with the clock
   as a fallback. No call site changes; the ~60 existing Math.random calls
   all get a sequence that is different on every launch.
   ========================================================================== */
(function seedRandomness() {
  const seed = new Uint32Array(4);
  try { crypto.getRandomValues(seed); } catch (e) { /* very old WebView — clock-only fallback below */ }
  const now = Date.now();
  const perf = Math.floor((typeof performance !== 'undefined' ? performance.now() : 0) * 1000);
  let a = (seed[0] ^ now) >>> 0, b = (seed[1] ^ (now / 4294967296)) >>> 0, c = (seed[2] ^ perf) >>> 0, d = (seed[3] ^ 0x9e3779b9) >>> 0;
  function sfc32() {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  for (let i = 0; i < 16; i++) sfc32();
  Math.random = sfc32;
})();

/* ==========================================================================
   Color utilities
   ========================================================================== */

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

/* ---------------- OKLCH color space (Björn Ottosson's OKLab) ----------------
   Interpolating in OKLCH instead of RGB/HSL avoids the muddy, uneven-looking
   midpoints classic gradients get between saturated colors (e.g. red→green
   passing through a grey-brown instead of a clean, equally-bright orange). */
function srgbToLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function linearToSrgb(c) { c = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055; return clamp(Math.round(c * 255), 0, 255); }

function hexToOklab(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b);
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}
function oklabToHex(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return rgbToHex(linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb));
}
function hexToOklch(hex) {
  const { L, a, b } = hexToOklab(hex);
  const C = Math.sqrt(a * a + b * b);
  let H = Math.atan2(b, a) * 180 / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}
function oklchToHex(L, C, H) {
  const hr = H * Math.PI / 180;
  return oklabToHex(L, C * Math.cos(hr), C * Math.sin(hr));
}
function mixOklch(hexA, hexB, t) {
  const a = hexToOklch(hexA), b = hexToOklch(hexB);
  let dh = b.H - a.H;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const H = (a.H + dh * t + 360) % 360;
  const L = a.L + (b.L - a.L) * t;
  const C = a.C + (b.C - a.C) * t;
  return oklchToHex(L, C, H);
}

/* Exports sized to a generic preset rarely match the requesting device's
   actual screen exactly, so setting the result as a wallpaper leaves
   Android/iOS to stretch or crop it to fit. Exporting at the device's own
   native pixel resolution (CSS size × devicePixelRatio) instead means the
   image is already the right shape for that screen — no scaling needed. */
/* The screen size in CSS px, in the orientation the device is held *right
   now*. iOS/iPadOS Safari always reports screen.width/height in portrait
   (an iPad Pro 11" says 834×1194 even when turned sideways), so a
   landscape iPad used to download a portrait image while the preview
   showed landscape. On touch devices the app fills the screen, so the
   viewport's own orientation is the device's orientation — use it to
   decide which side is the long one. Desktop windows can be any shape
   and don't rotate, so there screen.width/height are trusted as-is. */
function getOrientedScreenSize() {
  let sw = window.screen.width || window.innerWidth;
  let sh = window.screen.height || window.innerHeight;
  const touch = (navigator.maxTouchPoints || 0) > 0 || window.matchMedia('(any-pointer: coarse)').matches;
  if (touch) {
    const landscape = window.matchMedia('(orientation: landscape)').matches;
    const long = Math.max(sw, sh), short = Math.min(sw, sh);
    if (landscape) { sw = long; sh = short; } else { sw = short; sh = long; }
  }
  return { sw, sh };
}

function getDeviceExportSize(maxDim) {
  const cap = maxDim || 4096;
  const dpr = window.devicePixelRatio || 1;
  const { sw, sh } = getOrientedScreenSize();
  let w = Math.round(sw * dpr);
  let h = Math.round(sh * dpr);
  const scale = Math.min(1, cap / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/* Shared by the Gradient/Mesh/Wallpaper resolution pickers: "My Screen"
   (free) resolves to the device's own size, any named preset (Pro-only)
   parses straight out of its option value. Returns null and shows the
   upsell if a non-Pro user picks a preset, so callers can bail out. */
function resolveExportSize(selectEl) {
  if (selectEl.value !== 'auto' && !isProUnlocked()) {
    showToast('That resolution is a Pro feature — unlock for ₹39');
    selectEl.value = 'auto';
    openProModal();
    return null;
  }
  if (selectEl.value === 'auto') return getDeviceExportSize();
  const [wStr, hStr] = selectEl.value.split('x');
  return { w: Number(wStr), h: Number(hStr) };
}

function hexToRgb(hex) {
  hex = hex.replace('#', '').trim();
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const num = parseInt(hex, 16) || 0;
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;
  if (max === min) {
    h = s = 0;
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  s = clamp(s, 0, 100) / 100;
  l = clamp(l, 0, 100) / 100;
  let r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return { r: r * 255, g: g * 255, b: b * 255 };
}

function hexToHsl(hex) { const { r, g, b } = hexToRgb(hex); return rgbToHsl(r, g, b); }
function hslToHex(h, s, l) { const { r, g, b } = hslToRgb(h, s, l); return rgbToHex(r, g, b); }

function isValidHex(hex) { return /^#?[0-9a-f]{6}$/i.test(hex); }
function normalizeHex(hex) { return isValidHex(hex) ? ('#' + hex.replace('#', '')).toLowerCase() : null; }

function randomHex() {
  const h = Math.random() * 360;
  const s = 55 + Math.random() * 35;
  const l = 40 + Math.random() * 35;
  return hslToHex(h, s, l);
}

function relLuminance(r, g, b) {
  const a = [r, g, b].map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;
}

function contrastRatio(hex1, hex2) {
  const c1 = hexToRgb(hex1), c2 = hexToRgb(hex2);
  const l1 = relLuminance(c1.r, c1.g, c1.b) + 0.05;
  const l2 = relLuminance(c2.r, c2.g, c2.b) + 0.05;
  return l1 > l2 ? l1 / l2 : l2 / l1;
}

function bestTextColor(hex) {
  return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#ffffff') ? '#000000' : '#ffffff';
}

function contrastLabel(ratio) {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'AA18';
  return 'Fail';
}

/* ==========================================================================
   Shared helpers: toast, clipboard, downloads
   ========================================================================== */

const toastEl = document.getElementById('toast');
let toastTimer = null;
function showToast(msg) {
  let text = msg;
  try { text = voiceToast(msg); } catch (e) { /* voice table not initialised yet during early boot */ }
  toastEl.textContent = text;
  toastEl.classList.add('show');
  toastPop(toastEl);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

async function copyText(text, label, sourceEl, burstColor) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
    document.body.removeChild(ta);
  }
  showToast(label || 'Copied to clipboard');
  if (sourceEl) {
    const rect = sourceEl.getBoundingClientRect();
    confettiBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, burstColor);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function isNativeApp() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

let gradiiAlbumIdPromise = null;
function getGradiiAlbumId() {
  if (!gradiiAlbumIdPromise) {
    gradiiAlbumIdPromise = (async () => {
      const Media = window.Capacitor.Plugins.Media;
      const { albums } = await Media.getAlbums();
      const existing = albums.find(a => a.name === 'Gradii');
      if (existing) return existing.identifier;
      await Media.createAlbum({ name: 'Gradii' });
      const { albums: after } = await Media.getAlbums();
      const created = after.find(a => a.name === 'Gradii');
      return created ? created.identifier : undefined;
    })();
  }
  return gradiiAlbumIdPromise;
}

/* Images/video saved through this go straight into the device's own
   Gallery app (a "Gradii" album), same as any camera shot — no share
   sheet in the way. Modern Android doesn't pop a storage permission
   dialog for this because none is needed: MediaStore write access is
   granted to every app by default under scoped storage. That's a
   deliberate platform change, not a missing prompt. */
async function saveMediaToGallery(blob, filename, isVideo) {
  const Media = window.Capacitor.Plugins.Media;
  const base64 = await blobToBase64(blob);
  const mime = blob.type || (isVideo ? 'video/webm' : 'image/png');
  const dataUri = `data:${mime};base64,${base64}`;
  const albumIdentifier = await getGradiiAlbumId().catch(() => undefined);
  const fileName = filename.replace(/\.[^/.]+$/, '');
  if (isVideo) {
    await Media.saveVideo({ path: dataUri, albumIdentifier, fileName });
  } else {
    await Media.savePhoto({ path: dataUri, albumIdentifier, fileName });
  }
}

/* Inside the packaged Android app, a plain <a download> click on a blob:
   URL is silently swallowed by the WebView — there's no browser download
   manager to hand it to, so nothing happens and nothing asks for
   permission. Everything first goes through the DeviceSaver plugin (real
   save to phone storage); if that's unavailable, photos/video go to the
   Gallery via saveMediaToGallery and everything else (palette files, CSS/SCSS text, the standalone wallpaper
   HTML) is staged via the Filesystem plugin and handed to the native Share
   sheet, so the user picks where it goes. */
/* iPhone / iPad: a downloaded image or video lands in Files, not Photos.
   The Share sheet's "Save Image" / "Save Video" puts it in Photos, where a
   wallpaper or Live Photo is set from — so images and videos go there. Safari
   only opens the sheet straight after a tap; a long video render outlives
   that, so it then offers a "Save to Photos" button to tap. */
function isAppleTouchDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
async function saveViaShareSheet(blob, filename, mimeType) {
  const type = mimeType || blob.type || '';
  if (!isAppleTouchDevice() || !/^(image|video)\//.test(type) || !navigator.canShare || typeof File === 'undefined') return false;
  let file;
  try { file = new File([blob], filename, { type }); } catch (e) { return false; }
  if (!navigator.canShare({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    if (e && e.name === 'AbortError') return true;
    if (e && e.name === 'NotAllowedError') { offerSaveButton(file); return true; }
    return false;
  }
}
function offerSaveButton(file) {
  let sheet = document.getElementById('saveSheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'saveSheet';
    sheet.className = 'save-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Your file is ready');
    sheet.innerHTML = '<span class="save-sheet-text"></span><button type="button" class="btn btn-primary save-sheet-go"></button><button type="button" class="save-sheet-x" aria-label="Dismiss">✕</button>';
    document.body.appendChild(sheet);
    sheet.querySelector('.save-sheet-x').addEventListener('click', () => sheet.classList.remove('show'));
  }
  const isVideo = /^video\//.test(file.type);
  sheet.querySelector('.save-sheet-text').textContent = isVideo ? 'Your video is ready' : 'Your image is ready';
  const go = sheet.querySelector('.save-sheet-go');
  go.textContent = 'Save to Photos';
  go.onclick = async () => {
    sheet.classList.remove('show');
    try { await navigator.share({ files: [file] }); } catch (e) {
      if (!e || e.name !== 'AbortError') {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url; a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
    }
  };
  requestAnimationFrame(() => sheet.classList.add('show'));
  haptic(12);
}

async function saveFile(blob, filename, mimeType) {
  if (isNativeApp()) {
    /* First choice: straight into phone storage (Pictures/Movies/Download
       › Gradii) via the app's own DeviceSaver plugin — a real "download",
       no Share sheet. The older paths below stay as fallbacks for builds
       without the plugin, or if saving fails. */
    const DeviceSaver = window.Capacitor.Plugins.DeviceSaver;
    if (DeviceSaver) {
      try {
        const res = await DeviceSaver.save({ data: await blobToBase64(blob), filename, mimeType: mimeType || blob.type || 'application/octet-stream' });
        setTimeout(() => showToast(`Saved to ${res && res.path ? res.path : 'your phone'}`), 50);
        haptic(12);
        return;
      } catch (e) { /* fall through */ }
    }
    const isImage = /^image\//.test(mimeType);
    const isVideo = /^video\//.test(mimeType);
    if ((isImage || isVideo) && window.Capacitor.Plugins.Media) {
      try {
        await saveMediaToGallery(blob, filename, isVideo);
        return;
      } catch (e) {
        /* fall through to the Share-sheet path below */
      }
    }
    try {
      const Filesystem = window.Capacitor.Plugins.Filesystem;
      const Share = window.Capacitor.Plugins.Share;
      const base64 = await blobToBase64(blob);
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64,
        directory: 'CACHE',
        recursive: true,
      });
      if (Share) {
        await Share.share({ title: filename, url: written.uri, dialogTitle: `Save ${filename}` });
      }
      return;
    } catch (e) {
      showToast('Could not save: ' + (e && e.message ? e.message : 'unknown error'));
      return;
    }
  }

  if (await saveViaShareSheet(blob, filename, mimeType)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function downloadBlob(content, filename, type) {
  saveFile(new Blob([content], { type }), filename, type);
}

function downloadCanvasPng(canvas, filename) {
  canvas.toBlob(blob => saveFile(blob, filename, 'image/png'), 'image/png');
}

/* Copies the canvas straight to the system clipboard as a PNG, for
   pasting directly into a chat app or doc instead of only ever being
   able to save a file and attach it separately. Needs the async
   Clipboard API + ClipboardItem, both broadly supported in
   Chrome/Edge/Safari but not universal, so this fails soft with a
   toast rather than throwing when unavailable (e.g. some in-app
   Android WebViews). */
async function copyCanvasToClipboard(canvas) {
  if (!navigator.clipboard || typeof window.ClipboardItem === 'undefined') {
    showToast('Copying images isn’t supported in this browser — try Download instead');
    return;
  }
  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    showToast('Image copied to clipboard');
  } catch (e) {
    showToast('Could not copy image — try Download instead');
  }
}

/* ==========================================================================
   Tabs
   ========================================================================== */

let activeTab = 'gradient';
const tabButtons = document.querySelectorAll('.tab-btn');
tabButtons.forEach(btn => {
  btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
});

const navButtons = document.querySelectorAll('.nav-btn');
navButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab === activeTab) { window.scrollTo({ top: 0, behavior: prefersReducedMotionSafe() ? 'auto' : 'smooth' }); return; }
    setActiveTab(btn.dataset.tab);
    window.scrollTo({ top: 0 });
    haptic(8);
  });
});
function prefersReducedMotionSafe() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function setActiveTab(tab) {
  activeTab = tab;
  tabButtons.forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  navButtons.forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  const fromPanel = document.querySelector('.panel.active');
  const toPanel = document.getElementById('panel-' + tab);
  animateTabSwitch(fromPanel === toPanel ? null : fromPanel, toPanel);
  if (tab === 'wallpaper') activateWallpaperTab();
  else { if (typeof exitObjectEdit === 'function' && wpEdit.on) exitObjectEdit(); stopWallpaperAnimation(); }
  if (typeof closeCompare === 'function') closeCompare();
  updateAuroraBackdrop();
}

/* ==========================================================================
   Copy voice
   ----------------------------------------------------------------
   Each of the four "studio look" themes speaks in its own voice —
   Darkroom is precise, Paint Chip friendly, Prism playful, Spec Sheet
   minimal. Every other theme keeps the app's original copy (voice null).
   Two layers: applyVoice() relabels the handful of always-visible strings
   (primary buttons, empty states), and voiceToast() rewrites toasts at
   the one choke point they all pass through (showToast), so no call site
   needs to know voices exist. Toasts carrying real information (sizes,
   errors, limits) pass through unchanged — only the generic confirmations
   get re-voiced, never the facts.
   ========================================================================== */
const THEME_VOICE = { darkroom: 'precise', paintchip: 'friendly', prism: 'playful', specsheet: 'minimal' };
const VOICE = {
  precise: {
    randomize: '↻ Randomize', generate: '↻ Generate', wallpaperRandomize: '↻ Randomize colors',
    savedEmpty: 'No saved palettes. ★ Save stores up to 5 (50 with Pro).',
    dropTitle: 'Drop an image — JPG, PNG or WebP', dropSub: 'Extracts 5–8 dominant colors on-device. Nothing is uploaded.',
    saved: 'Saved', copied: 'Copied to clipboard', downloaded: 'PNG exported', loaded: 'Loaded',
    undo: 'Undo', redo: 'Redo', upsell: (x) => `Pro: ${x}. ₹39, one-time.`,
    swipeHint: 'Flick ← new · → back', locked: 'Locked', unlocked: 'Unlocked',
  },
  friendly: {
    randomize: '↻ Shuffle colors', generate: '↻ Shuffle colors', wallpaperRandomize: '↻ Shuffle colors',
    savedEmpty: 'Nothing saved yet. Tap ★ Save and your palette will wait for you here.',
    dropTitle: "Drop in a photo and we'll pull out its colors", dropSub: 'It all happens on your device — your photo never leaves it.',
    saved: "Saved. You'll find it under Saved.", copied: 'Copied — paste it anywhere', downloaded: "Downloaded. It's in your Downloads.", loaded: 'Loaded it back up',
    undo: 'Went back one step', redo: 'Went forward one step', upsell: (x) => `${x} is part of Pro — one-time ₹39`,
    swipeHint: 'Flick ← new, → back', locked: 'Kept — shuffling won’t change it', unlocked: 'Free to change again',
  },
  playful: {
    randomize: '↻ Roll again', generate: '↻ Roll again', wallpaperRandomize: '↻ Roll again',
    savedEmpty: 'Nothing here yet. Save a palette and it moves in.',
    dropTitle: 'Feed me a photo', dropSub: "I'll pick out its best colors — right here, nothing gets uploaded.",
    saved: "Nice. That one's yours.", copied: 'Copied! Go paste it somewhere nice', downloaded: 'Fresh off the press ✦', loaded: 'Welcome back',
    undo: 'Rewind!', redo: 'And forward again', upsell: (x) => `${x} lives in the Pro paint box — ₹39, once`,
    swipeHint: '← fresh roll · → rewind', locked: 'Pinned it', unlocked: 'Unpinned',
  },
  minimal: {
    randomize: '↻ Shuffle', generate: '↻ Shuffle', wallpaperRandomize: '↻ Shuffle',
    savedEmpty: 'None saved',
    dropTitle: 'Add image', dropSub: 'Processed on-device',
    saved: 'Saved', copied: 'Copied', downloaded: 'Downloaded', loaded: 'Loaded',
    undo: 'Undo', redo: 'Redo', upsell: () => 'Pro · ₹39',
    swipeHint: '← new · → back', locked: 'Locked', unlocked: 'Unlocked',
  },
};
function currentVoice() {
  return VOICE[THEME_VOICE[document.documentElement.getAttribute('data-theme')]] || null;
}
/* Original copy, captured once from the markup so switching back to a
   voice-less theme restores it exactly rather than from a second copy of
   the same strings kept here that could drift out of sync. */
const VOICE_TARGETS = [
  ['btnRandomGradient', 'randomize', 'text'],
  ['btnRandomMesh', 'randomize', 'text'],
  ['btnRandomWallpaperColors', 'wallpaperRandomize', 'text'],
  ['btnGeneratePalette', 'generate', 'kbd'],
  ['savedEmptyHint', 'savedEmpty', 'text'],
];
const voiceOriginals = {};
function applyVoice() {
  const v = currentVoice();
  VOICE_TARGETS.forEach(([id, key, mode]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!(id in voiceOriginals)) voiceOriginals[id] = el.innerHTML;
    if (!v) { el.innerHTML = voiceOriginals[id]; return; }
    el.textContent = v[key];
    if (mode === 'kbd' && window.matchMedia('(hover: hover)').matches) el.insertAdjacentHTML('beforeend', ' <kbd>Space</kbd>');
  });
  const dz = document.getElementById('dropZone');
  if (dz) {
    const title = dz.querySelector('p:not(.drop-zone-sub)');
    const sub = dz.querySelector('.drop-zone-sub');
    if (!('dropTitle' in voiceOriginals)) { voiceOriginals.dropTitle = title.innerHTML; voiceOriginals.dropSub = sub.innerHTML; }
    title.innerHTML = v ? `<strong>${v.dropTitle}</strong>` : voiceOriginals.dropTitle;
    sub.innerHTML = v ? v.dropSub : voiceOriginals.dropSub;
  }
  const swipe = document.querySelectorAll('.swipe-hint');
  swipe.forEach(el => { el.textContent = (v || VOICE.friendly).swipeHint; });
}
function voiceToast(msg) {
  const v = currentVoice();
  if (!v || typeof msg !== 'string') return msg;
  const pro = msg.match(/^(.*) is a Pro (?:feature|theme) — unlock for ₹39$/);
  if (pro) return v.upsell(pro[1]);
  if (/ saved$/.test(msg) && msg.split(' ').length <= 2) return v.saved;
  if (/ loaded$/.test(msg) && msg.split(' ').length <= 2) return v.loaded;
  if (/ copied$/.test(msg) && !/^#/.test(msg)) return v.copied;
  if (/PNG downloaded$/.test(msg)) return v.downloaded;
  if (msg === 'Undo') return v.undo;
  if (msg === 'Redo') return v.redo;
  return msg;
}

/* ==========================================================================
   Theme toggle
   ========================================================================== */

const themeToggle = document.getElementById('themeToggle');
const themeMenu = document.getElementById('themeMenu');
const THEME_NAMES = ['glass', 'console', 'light', 'dark', 'aurora', 'bento', 'editorial', 'neon', 'outline', 'darkroom', 'paintchip', 'prism', 'specsheet'];
const THEME_ICON = { glass: '◍', console: '▣', light: '🌙', dark: '✦', aurora: '☀', bento: '◧', editorial: '—', neon: '⌁', outline: '◐', system: '🖥', darkroom: '◉', paintchip: '▤', prism: '◈', specsheet: '▦' };
const THEME_LABEL = {
  glass: 'Glass', console: 'Console',
  light: 'Light', dark: 'Dark', aurora: 'Aurora Bento',
  bento: 'Bento Studio', editorial: 'Soft Editorial', neon: 'Neon Console',
  outline: 'High Contrast', system: 'Match System',
  darkroom: 'Darkroom', paintchip: 'Paint Chip', prism: 'Prism', specsheet: 'Spec Sheet',
};
/* "system" isn't a real paintable theme like the six above — it's a mode
   that keeps resolving to whichever of light/dark the OS is currently
   set to, live, independent of the app's own picker. Kept separate from
   THEME_NAMES since it's never itself a value for data-theme. */
const SYSTEM_THEME_QUERY = window.matchMedia('(prefers-color-scheme: dark)');
function resolveSystemTheme() {
  return SYSTEM_THEME_QUERY.matches ? 'dark' : 'light';
}
let currentThemeMode = 'light';
/* Aurora Bento and the three newer looks are Pro-only. isProUnlocked()
   itself lives further down this file (with the rest of the license
   system), but this check is just a bare localStorage read, so it's safe
   to inline here regardless of definition order. */
const PRO_THEMES = new Set(['aurora', 'bento', 'editorial', 'neon']);
function isThemeUnlocked(theme) {
  if (!PRO_THEMES.has(theme)) return true;
  try { return localStorage.getItem('gradii_pro_unlocked') === '1'; } catch (e) { return false; }
}

const THEME_BAR_BG = {
  glass: '#07070b', console: '#111215',
  light: '#f2f3f8', dark: '#0e0f1e', aurora: '#08070f', bento: '#f4f3fb', editorial: '#fdfcfa', neon: '#08070c', outline: '#000000',
  darkroom: '#0c0c0e', paintchip: '#f2f2ef', prism: '#f7f5fc', specsheet: '#eeeeea',
};
const LIGHT_THEMES = new Set(['light', 'bento', 'editorial', 'paintchip', 'prism', 'specsheet']);

/* The four "studio look" themes each bring their own type pairing. Loaded
   on demand, once, the first time a theme is actually applied — every
   other theme runs on the Inter/JetBrains pair already in index.html. */
const THEME_FONTS = {
  glass: 'family=Figtree:wght@400;500;600;700;800',
  console: 'family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600',
  darkroom: 'family=Schibsted+Grotesk:wght@400;500;700;800&family=IBM+Plex+Mono:wght@400;500;600',
  paintchip: 'family=Archivo:wdth,wght@62..125,400..800&family=DM+Mono:wght@400;500',
  prism: 'family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Geist+Mono:wght@400;500',
  specsheet: 'family=Instrument+Sans:wght@400;500;600;700&family=Instrument+Serif:ital@0;1',
};
const loadedThemeFonts = new Set();
function ensureThemeFonts(theme) {
  const q = THEME_FONTS[theme];
  if (!q || loadedThemeFonts.has(theme)) return;
  loadedThemeFonts.add(theme);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?' + q + '&display=swap';
  document.head.appendChild(link);
}

function syncNativeStatusBar(theme) {
  const StatusBar = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StatusBar;
  if (!StatusBar) return;
  const bg = THEME_BAR_BG[theme] || '#0e0f1e';
  const style = LIGHT_THEMES.has(theme) ? 'LIGHT' : 'DARK';
  StatusBar.setBackgroundColor({ color: bg }).catch(() => {});
  StatusBar.setStyle({ style }).catch(() => {});
}

function refreshThemeMenuUI() {
  themeMenu.querySelectorAll('button[data-theme-choice]').forEach(btn => {
    const t = btn.dataset.themeChoice;
    btn.classList.toggle('active', t === currentThemeMode);
    const proTag = btn.querySelector('.theme-pro-tag');
    if (proTag) proTag.hidden = !PRO_THEMES.has(t) || isThemeUnlocked(t);
  });
}

function applyTheme(theme) {
  currentThemeMode = theme;
  const resolved = theme === 'system' ? resolveSystemTheme() : theme;
  document.documentElement.setAttribute('data-theme', resolved);
  themeToggle.textContent = THEME_ICON[theme] || '🌙';
  themeToggle.title = 'Choose theme (' + (THEME_LABEL[theme] || theme) + ')';
  localStorage.setItem('gradii_theme', theme);
  syncNativeStatusBar(resolved);
  ensureThemeFonts(resolved);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', THEME_BAR_BG[resolved] || '#6d5dfc');
  if (typeof applyVoice === 'function') applyVoice();
  refreshThemeMenuUI();
  /* Deferred: on first load this can fire before gradientState/meshState/
     etc. (declared later in this file) have been initialized. */
  if (resolved === 'aurora') setTimeout(updateAuroraBackdrop, 0);
}
/* Live-follows the OS setting while in "system" mode — without this,
   picking Match System would only ever apply once, at whatever the OS
   preference happened to be right then, instead of actually tracking it. */
SYSTEM_THEME_QUERY.addEventListener('change', () => {
  if (currentThemeMode === 'system') applyTheme('system');
});
(function initTheme() {
  let saved = localStorage.getItem('gradii_theme');
  /* Glass became the main look in v5: move everyone onto it once; after
     that, whatever they pick sticks. */
  try {
    if (localStorage.getItem('gradii_glass_v5') !== '1') { localStorage.setItem('gradii_glass_v5', '1'); saved = 'glass'; }
  } catch (e) { /* ignore */ }
  let preferred = (saved === 'system' || THEME_NAMES.includes(saved)) ? saved : 'glass';
  const resolvedCheck = preferred === 'system' ? resolveSystemTheme() : preferred;
  if (!isThemeUnlocked(resolvedCheck)) preferred = 'dark';
  applyTheme(preferred);
})();
themeToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  refreshThemeMenuUI();
  themeMenu.classList.toggle('open');
});
document.addEventListener('click', () => themeMenu.classList.remove('open'));
themeMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-theme-choice]');
  if (!btn) return;
  const choice = btn.dataset.themeChoice;
  if (!isThemeUnlocked(choice)) {
    showToast(THEME_LABEL[choice] + ' is a Pro theme — unlock for ₹39');
    if (typeof openProModal === 'function') openProModal();
    themeMenu.classList.remove('open');
    return;
  }
  applyTheme(choice);
  animateThemeIcon(themeToggle);
  themeMenu.classList.remove('open');
});

/* ==========================================================================
   Aurora Bento live backdrop
   ----------------------------------------------------------------
   The three .orb-calm blobs (brand colors) are on by default. The first
   real interaction with a control anywhere outside the topbar swaps in
   the .orb-live blobs, recolored to whatever the active studio is
   currently showing, and the two layers crossfade via CSS opacity. Tab
   switches keep the live colors in sync with whichever studio is active.
   ========================================================================== */

const bgOrbs = document.querySelector('.bg-orbs');
let auroraEngaged = false;

function getActiveStudioColors() {
  switch (activeTab) {
    case 'gradient':
      return gradientState.stops.map(s => s.color);
    case 'mesh':
      return meshState.points.length ? meshState.points.map(p => p.color) : [meshState.baseColor];
    case 'wallpaper':
      return wallpaperState.colors;
    case 'palette':
      return paletteState.colors;
    case 'image':
      return extractedColors.length ? extractedColors : paletteState.colors;
    default:
      return [];
  }
}

function updateAuroraBackdrop() {
  updatePrismWear();
  if (!bgOrbs || document.documentElement.getAttribute('data-theme') !== 'aurora') return;
  const colors = getActiveStudioColors();
  if (!colors.length) return;
  bgOrbs.style.setProperty('--live-1', colors[0]);
  bgOrbs.style.setProperty('--live-2', colors[Math.floor(colors.length / 2)] || colors[0]);
  bgOrbs.style.setProperty('--live-3', colors[colors.length - 1]);
}

/* Prism's primary button "wears" whatever the active studio is showing:
   first and last colors of the current design as its gradient, with
   whichever of white/near-black text has the better worst-case contrast
   across both ends. */
function updatePrismWear() {
  const root = document.documentElement;
  if (root.getAttribute('data-theme') !== 'prism') return;
  const colors = getActiveStudioColors().filter(c => /^#[0-9a-f]{6}$/i.test(c));
  if (colors.length < 2) return;
  const a = colors[0], b = colors[colors.length - 1];
  root.style.setProperty('--wear-1', a);
  root.style.setProperty('--wear-2', b);
  const onWhite = Math.min(contrastRatio(a, '#ffffff'), contrastRatio(b, '#ffffff'));
  const onDark = Math.min(contrastRatio(a, '#141220'), contrastRatio(b, '#141220'));
  root.style.setProperty('--wear-ink', onWhite >= onDark ? '#ffffff' : '#141220');
}

function engageAurora() {
  if (auroraEngaged || !bgOrbs) return;
  auroraEngaged = true;
  bgOrbs.classList.add('live-active');
  updateAuroraBackdrop();
}

document.addEventListener('input', (e) => {
  if (e.target.closest('.topbar')) return;
  engageAurora();
  updateAuroraBackdrop();
}, { passive: true });
document.addEventListener('click', (e) => {
  if (e.target.closest('.topbar')) return;
  engageAurora();
  requestAnimationFrame(updateAuroraBackdrop);
}, { passive: true });

/* ==========================================================================
   Color vision simulation
   ========================================================================== */

const visionToggle = document.getElementById('visionToggle');
const visionMenu = document.getElementById('visionMenu');
const VISION_LABEL = {
  normal: 'Normal vision', protanopia: 'Protanopia', deuteranopia: 'Deuteranopia',
  tritanopia: 'Tritanopia', achromatopsia: 'Achromatopsia',
};

function setVision(choice) {
  document.documentElement.setAttribute('data-vision', choice);
  try { localStorage.setItem('gradii_vision', choice); } catch (e) { /* ignore */ }
  visionToggle.title = choice === 'normal' ? 'Simulate color vision deficiency' : `Simulating: ${VISION_LABEL[choice]}`;
  visionToggle.classList.toggle('vision-active', choice !== 'normal');
  visionMenu.querySelectorAll('button[data-vision-choice]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.visionChoice === choice);
  });
}
(function initVision() {
  const saved = localStorage.getItem('gradii_vision') || 'normal';
  setVision(VISION_LABEL[saved] ? saved : 'normal');
})();
visionToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  visionMenu.classList.toggle('open');
});
document.addEventListener('click', () => visionMenu.classList.remove('open'));
visionMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-vision-choice]');
  if (!btn) return;
  setVision(btn.dataset.visionChoice);
  visionMenu.classList.remove('open');
});

/* ==========================================================================
   GRADIENT STUDIO
   ========================================================================== */

/* tag powers the mood/tag filter above the presets grid — purely a
   browsing aid, never part of gradientState, since it doesn't change
   the gradient itself, only which presets are currently shown. */
const GRADIENT_PRESETS = [
  { name: 'Sunset', stops: ['#ff512f', '#f09819'], angle: 120, tag: 'warm' },
  { name: 'Ocean', stops: ['#2193b0', '#6dd5ed'], angle: 135, tag: 'cool' },
  { name: 'Candy', stops: ['#ff9a9e', '#fecfef'], angle: 135, tag: 'pastel' },
  { name: 'Mojito', stops: ['#1d976c', '#93f9b9'], angle: 120, tag: 'vibrant' },
  { name: 'Instagram', stops: ['#833ab4', '#fd1d1d', '#fcb045'], angle: 135, tag: 'neon' },
  { name: 'Cosmic', stops: ['#ff00cc', '#333399'], angle: 110, tag: 'neon' },
  { name: 'Peach', stops: ['#ed4264', '#ffedbc'], angle: 135, tag: 'pastel' },
  { name: 'Midnight City', stops: ['#232526', '#414345'], angle: 135, tag: 'dark' },
  { name: 'Aqua Marine', stops: ['#1a2980', '#26d0ce'], angle: 135, tag: 'cool' },
  { name: 'Grape', stops: ['#8e2de2', '#4a00e0'], angle: 135, tag: 'vibrant' },
  { name: 'Lush', stops: ['#56ab2f', '#a8e063'], angle: 120, tag: 'vibrant' },
  { name: 'Fire', stops: ['#f12711', '#f5af19'], angle: 135, tag: 'warm' },
  { name: 'Royal', stops: ['#141e30', '#243b55'], angle: 135, tag: 'dark' },
  { name: 'Bloom', stops: ['#dd5e89', '#f7bb97'], angle: 120, tag: 'pastel' },
  { name: 'Emerald', stops: ['#43cea2', '#185a9d'], angle: 135, tag: 'cool' },
  { name: 'Cherry', stops: ['#eb3349', '#f45c43'], angle: 135, tag: 'warm' },
  { name: 'Sky', stops: ['#00c6ff', '#0072ff'], angle: 135, tag: 'cool' },
  { name: 'Flamingo', stops: ['#f78ca0', '#f9748f', '#fd868c', '#fe9a8b'], angle: 135, tag: 'pastel' },
  { name: 'Rose Gold', stops: ['#b76e79', '#f6d9d3'], angle: 135, tag: 'pastel' },
  { name: 'Cotton Candy', stops: ['#a18cd1', '#fbc2eb'], angle: 135, tag: 'pastel' },
  { name: 'Lime', stops: ['#a8ff78', '#78ffd6'], angle: 120, tag: 'vibrant' },
  { name: 'Blush', stops: ['#ff9a9e', '#fad0c4', '#fbc2eb'], angle: 135, tag: 'pastel' },
  { name: 'Nebula', stops: ['#654ea3', '#eaafc8'], angle: 130, tag: 'vibrant' },
  { name: 'Amber', stops: ['#f7971e', '#ffd200'], angle: 120, tag: 'warm' },
  { name: 'Deep Sea', type: 'radial', stops: ['#000428', '#004e92'], tag: 'dark' },
  { name: 'Solar Flare', type: 'conic', stops: ['#ff512f', '#f09819', '#ff512f'], angle: 0, tag: 'warm' },
];

const GRADIENT_PRESET_TAGS = ['all', 'warm', 'cool', 'pastel', 'neon', 'dark', 'vibrant'];
let gradientPresetFilter = 'all';

let gradientState = {
  type: 'linear',
  angle: 90,
  shape: 'ellipse',
  posX: 50,
  posY: 50,
  oklch: false,
  temperature: 0,
  repeat: 1,
  dither: false,
  fx: { glass: 'none', glassAmount: 0.7, grain: 0, vignette: 0, glow: 0 },
  stops: [
    { color: '#6d5dfc', pos: 0 },
    { color: '#ff6b9d', pos: 100 },
  ],
};

const gradientPreview = document.getElementById('gradientPreview');
const cssOutput = document.getElementById('cssOutput');
const angleControl = document.getElementById('angleControl');
const shapeControl = document.getElementById('shapeControl');
const positionControl = document.getElementById('positionControl');
const angleSlider = document.getElementById('angleSlider');
const angleValue = document.getElementById('angleValue');
const posXSlider = document.getElementById('posXSlider');
const posYSlider = document.getElementById('posYSlider');
const posXValue = document.getElementById('posXValue');
const posYValue = document.getElementById('posYValue');
const stopsList = document.getElementById('stopsList');
const presetsGrid = document.getElementById('presetsGrid');

/* When state.oklch is on, expand the user's stops into many intermediate
   OKLCH-mixed stops instead of relying on the browser/canvas's default RGB
   interpolation, which tends to muddy through grey-brown between saturated
   colors. The result is plain hex stops, so it stays portable in copied CSS
   even where "in oklch" gradient syntax isn't supported. */
function expandStopsOklch(stops, enabled) {
  if (!enabled || stops.length < 2) return stops;
  const STEPS = 10;
  const out = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    for (let j = (i === 0 ? 0 : 1); j <= STEPS; j++) {
      const t = j / STEPS;
      out.push({ color: mixOklch(a.color, b.color, t), pos: a.pos + (b.pos - a.pos) * t });
    }
  }
  return out;
}

/* A non-destructive tint layered on top of the stop colors at render
   time — the stored stop colors never change, so dragging the slider
   back to 0 always exactly restores what you picked. temp ranges -50
   (cool) to +50 (warm); each stop's hue is blended partway toward a
   warm orange or cool blue target hue, scaled by how far the slider is
   pushed. */
function applyTemperatureShift(stops, temp) {
  if (!temp) return stops;
  const targetHue = temp > 0 ? 40 : 220;
  const strength = Math.min(1, Math.abs(temp) / 50) * 0.5;
  return stops.map(s => {
    const { h, s: sat, l } = hexToHsl(s.color);
    let dh = targetHue - h;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    const newHue = (h + dh * strength + 360) % 360;
    return { ...s, color: hslToHex(newHue, sat, l) };
  });
}

function getRenderStops(state) {
  let stops = expandStopsOklch([...state.stops].sort((a, b) => a.pos - b.pos), state.oklch);
  stops = applyTemperatureShift(stops, state.temperature || 0);
  return stops;
}

function buildGradientCss(state) {
  const stops = getRenderStops(state);
  const repeat = clamp(state.repeat || 1, 1, 6);
  const renderStops = repeat > 1 ? stops.map(s => ({ ...s, pos: s.pos / repeat })) : stops;
  const stopsStr = renderStops.map(s => `${s.color} ${(Math.round(s.pos * 100) / 100)}%`).join(', ');
  const prefix = repeat > 1 ? 'repeating-' : '';
  if (state.type === 'linear') return `${prefix}linear-gradient(${state.angle}deg, ${stopsStr})`;
  if (state.type === 'radial') return `${prefix}radial-gradient(${state.shape} at ${state.posX}% ${state.posY}%, ${stopsStr})`;
  return `${prefix}conic-gradient(from ${state.angle}deg at ${state.posX}% ${state.posY}%, ${stopsStr})`;
}

function renderGradientPreview() {
  const css = buildGradientCss(gradientState);
  gradientPreview.style.background = css;
  cssOutput.textContent = `background: ${css};` + (studioFxActive(gradientState.fx) ? '\n/* Glass, grain & other effects are in the PNG, not in CSS */' : '');
  scheduleStudioFx('gradient');
}

function renderControlVisibility() {
  angleControl.hidden = gradientState.type === 'radial';
  shapeControl.hidden = gradientState.type !== 'radial';
  positionControl.hidden = gradientState.type === 'linear';
  angleControl.querySelector('.control-label').firstChild.textContent =
    gradientState.type === 'conic' ? 'Start Angle ' : 'Angle ';
}

function renderStopsList() {
  stopsList.innerHTML = '';
  gradientState.stops.forEach((stop, i) => {
    const row = document.createElement('div');
    row.className = 'stop-row';
    row.innerHTML = `
      <input type="color" class="stop-color" value="${stop.color}" aria-label="Stop color">
      <input type="text" class="stop-hex" value="${stop.color.toUpperCase()}" maxlength="7" aria-label="Stop hex">
      <input type="range" class="stop-pos" min="0" max="100" value="${stop.pos}" aria-label="Stop position">
      <span class="stop-pos-value">${Math.round(stop.pos)}%</span>
      <button class="stop-remove" title="Remove stop" ${gradientState.stops.length <= 2 ? 'disabled' : ''}>✕</button>
    `;
    const colorInput = row.querySelector('.stop-color');
    const hexInput = row.querySelector('.stop-hex');
    const posInput = row.querySelector('.stop-pos');
    const posValue = row.querySelector('.stop-pos-value');
    const removeBtn = row.querySelector('.stop-remove');

    colorInput.addEventListener('input', () => {
      stop.color = colorInput.value;
      hexInput.value = colorInput.value.toUpperCase();
      renderGradientPreview();
    });
    hexInput.addEventListener('change', () => {
      const norm = normalizeHex(hexInput.value);
      if (norm) {
        stop.color = norm;
        colorInput.value = norm;
        hexInput.value = norm.toUpperCase();
        renderGradientPreview();
      } else {
        hexInput.value = stop.color.toUpperCase();
      }
    });
    posInput.addEventListener('input', () => {
      stop.pos = Number(posInput.value);
      posValue.textContent = `${stop.pos}%`;
      renderGradientPreview();
    });
    removeBtn.addEventListener('click', () => {
      if (gradientState.stops.length <= 2) return;
      gradientState.stops.splice(i, 1);
      renderStopsList();
      renderGradientPreview();
    });

    stopsList.appendChild(row);
  });
}

function addGradientStop() {
  if (gradientState.stops.length >= 8) { showToast('Maximum 8 stops'); return; }
  const sorted = [...gradientState.stops].sort((a, b) => a.pos - b.pos);
  let bestGap = -1, gapPos = 50;
  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = sorted[i + 1].pos - sorted[i].pos;
    if (gap > bestGap) { bestGap = gap; gapPos = (sorted[i].pos + sorted[i + 1].pos) / 2; }
  }
  gradientState.stops.push({ color: randomHex(), pos: Math.round(gapPos) });
  renderStopsList();
  renderGradientPreview();
}

function randomizeGradient() {
  const count = clamp(gradientState.stops.length, 2, 5);
  const baseHue = Math.random() * 360;
  const spread = 40 + Math.random() * 60;
  gradientState.stops = Array.from({ length: count }, (_, i) => {
    const h = baseHue + (i - (count - 1) / 2) * (spread / Math.max(1, count - 1));
    const s = 55 + Math.random() * 35;
    const l = 40 + Math.random() * 30;
    return { color: hslToHex(h, s, l), pos: Math.round((i / (count - 1)) * 100) };
  });
  if (gradientState.type === 'linear') gradientState.angle = Math.round(Math.random() * 360);
  if (gradientState.type === 'radial' || gradientState.type === 'conic') {
    gradientState.posX = Math.round(20 + Math.random() * 60);
    gradientState.posY = Math.round(20 + Math.random() * 60);
  }
  applyBrandKitToGradient();
  syncGradientControlsFromState();
  renderStopsList();
  renderGradientPreview();
  quirkyBounce(document.querySelector('#panel-gradient .preview-frame'));
  pushRecentGenerated('gradient', buildGradientCss(gradientState), gradientState);
}

function syncGradientControlsFromState() {
  if (typeof syncFxCard === 'function') syncFxCard('gradient');
  angleSlider.value = gradientState.angle;
  angleValue.textContent = `${gradientState.angle}°`;
  posXSlider.value = gradientState.posX;
  posYSlider.value = gradientState.posY;
  posXValue.textContent = `${gradientState.posX}%`;
  posYValue.textContent = `${gradientState.posY}%`;
  document.querySelectorAll('#gradientTypeSeg .seg-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.type === gradientState.type));
  document.querySelectorAll('#shapeSeg .seg-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.shape === gradientState.shape));
  document.getElementById('gradientOklchToggle').checked = !!gradientState.oklch;
  const temp = gradientState.temperature || 0;
  document.getElementById('gradientTempSlider').value = temp;
  document.getElementById('gradientTempValue').textContent = temp > 0 ? `+${temp}` : `${temp}`;
  const repeat = gradientState.repeat || 1;
  document.getElementById('gradientRepeatSlider').value = repeat;
  document.getElementById('gradientRepeatValue').textContent = `${repeat}×`;
  renderControlVisibility();
}

document.getElementById('gradientTypeSeg').addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  gradientState.type = btn.dataset.type;
  syncGradientControlsFromState();
  renderGradientPreview();
});

document.getElementById('shapeSeg').addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  gradientState.shape = btn.dataset.shape;
  syncGradientControlsFromState();
  renderGradientPreview();
});

angleSlider.addEventListener('input', () => {
  gradientState.angle = Number(angleSlider.value);
  angleValue.textContent = `${gradientState.angle}°`;
  renderGradientPreview();
});
posXSlider.addEventListener('input', () => {
  gradientState.posX = Number(posXSlider.value);
  posXValue.textContent = `${gradientState.posX}%`;
  renderGradientPreview();
});
posYSlider.addEventListener('input', () => {
  gradientState.posY = Number(posYSlider.value);
  posYValue.textContent = `${gradientState.posY}%`;
  renderGradientPreview();
});

/* Drag directly on the preview to set angle (linear) or center position
   (radial/conic), instead of only via the sliders below. For linear,
   the angle is the compass bearing (clockwise from up, matching CSS's
   own linear-gradient(angle) convention) from the preview's center to
   the pointer — dragging up sets 0deg, right sets 90deg, and so on. */
gradientPreview.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const rect = gradientPreview.getBoundingClientRect();
  gradientPreview.setPointerCapture(e.pointerId);

  function update(ev) {
    if (gradientState.type === 'linear') {
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const dx = ev.clientX - cx, dy = ev.clientY - cy;
      if (Math.hypot(dx, dy) < 6) return;
      const angle = Math.round((Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360);
      gradientState.angle = angle;
      angleSlider.value = angle;
      angleValue.textContent = `${angle}°`;
    } else {
      const x = clamp(Math.round(((ev.clientX - rect.left) / rect.width) * 100), 0, 100);
      const y = clamp(Math.round(((ev.clientY - rect.top) / rect.height) * 100), 0, 100);
      gradientState.posX = x;
      gradientState.posY = y;
      posXSlider.value = x;
      posYSlider.value = y;
      posXValue.textContent = `${x}%`;
      posYValue.textContent = `${y}%`;
    }
    renderGradientPreview();
  }
  function onUp() {
    gradientPreview.removeEventListener('pointermove', update);
    gradientPreview.removeEventListener('pointerup', onUp);
    gradientPreview.removeEventListener('pointercancel', onUp);
  }
  update(e);
  gradientPreview.addEventListener('pointermove', update);
  gradientPreview.addEventListener('pointerup', onUp);
  gradientPreview.addEventListener('pointercancel', onUp);
});

document.getElementById('btnAddStop').addEventListener('click', addGradientStop);
document.getElementById('btnRandomGradient').addEventListener('click', randomizeGradient);
document.getElementById('btnCopyCss').addEventListener('click', () => copyText(cssOutput.textContent, 'CSS copied'));
cssOutput.addEventListener('click', () => copyText(cssOutput.textContent, 'CSS copied'));

function renderPresetTagFilter() {
  const container = document.getElementById('presetTagFilter');
  if (!container) return;
  container.innerHTML = '';
  GRADIENT_PRESET_TAGS.forEach(tag => {
    const btn = document.createElement('button');
    btn.className = 'tag-chip' + (tag === gradientPresetFilter ? ' active' : '');
    btn.textContent = tag === 'all' ? 'All' : tag[0].toUpperCase() + tag.slice(1);
    btn.addEventListener('click', () => {
      gradientPresetFilter = tag;
      renderPresetTagFilter();
      renderPresets();
    });
    container.appendChild(btn);
  });
}

function renderPresets() {
  presetsGrid.innerHTML = '';
  const visible = gradientPresetFilter === 'all'
    ? GRADIENT_PRESETS
    : GRADIENT_PRESETS.filter(p => p.tag === gradientPresetFilter);
  visible.forEach(preset => {
    const el = document.createElement('div');
    el.className = 'preset-swatch';
    el.title = preset.name;
    const type = preset.type || 'linear';
    const angle = preset.angle ?? 135;
    const stopsStr = preset.stops.map((c, i) => `${c} ${Math.round((i / (preset.stops.length - 1)) * 100)}%`).join(', ');
    el.style.background = type === 'radial'
      ? `radial-gradient(ellipse at 50% 50%, ${stopsStr})`
      : type === 'conic'
        ? `conic-gradient(from ${angle}deg at 50% 50%, ${stopsStr})`
        : `linear-gradient(${angle}deg, ${stopsStr})`;
    el.addEventListener('click', () => {
      gradientState = {
        type,
        angle,
        shape: 'ellipse',
        posX: 50,
        posY: 50,
        oklch: false,
        temperature: 0,
        repeat: 1,
        stops: preset.stops.map((c, i) => ({ color: c, pos: Math.round((i / (preset.stops.length - 1)) * 100) })),
      };
      syncGradientControlsFromState();
      renderStopsList();
      renderGradientPreview();
      showToast(`Loaded "${preset.name}"`);
    });
    presetsGrid.appendChild(el);
  });
  staggerIn(presetsGrid);
}

/* ---- canvas rendering for export ---- */

function linearGradientEndpoints(w, h, angleDeg) {
  const angle = ((angleDeg % 360) + 360) % 360;
  const rad = angle * Math.PI / 180;
  const length = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
  const half = length / 2;
  const cx = w / 2, cy = h / 2;
  const dx = Math.sin(rad) * half;
  const dy = -Math.cos(rad) * half;
  return { x1: cx - dx, y1: cy - dy, x2: cx + dx, y2: cy + dy };
}

function drawGradientToCanvas(ctx, w, h, state) {
  const baseStops = getRenderStops(state);
  const repeat = clamp(state.repeat || 1, 1, 6);
  const stops = repeat > 1
    ? Array.from({ length: repeat }, (_, cycle) => baseStops.map(s => ({ color: s.color, pos: (cycle * 100 + s.pos) / repeat }))).flat()
    : baseStops;
  let grad;
  if (state.type === 'linear') {
    const { x1, y1, x2, y2 } = linearGradientEndpoints(w, h, state.angle);
    grad = ctx.createLinearGradient(x1, y1, x2, y2);
  } else if (state.type === 'radial') {
    const cx = w * state.posX / 100, cy = h * state.posY / 100;
    const r = Math.max(
      Math.hypot(cx, cy), Math.hypot(w - cx, cy),
      Math.hypot(cx, h - cy), Math.hypot(w - cx, h - cy)
    );
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  } else if (typeof ctx.createConicGradient === 'function') {
    const cx = w * state.posX / 100, cy = h * state.posY / 100;
    const startRad = (state.angle - 90) * Math.PI / 180;
    grad = ctx.createConicGradient(startRad, cx, cy);
  } else {
    showToast('Conic export not supported in this browser — using a linear fallback');
    const { x1, y1, x2, y2 } = linearGradientEndpoints(w, h, 90);
    grad = ctx.createLinearGradient(x1, y1, x2, y2);
  }
  const uniquePositions = new Set();
  stops.forEach(s => {
    let pos = clamp(s.pos / 100, 0, 1);
    while (uniquePositions.has(pos)) pos = clamp(pos + 0.0001, 0, 1);
    uniquePositions.add(pos);
    grad.addColorStop(pos, s.color);
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

/* Ordered (Bayer 4x4) dithering: nudges each pixel up or down by a tiny,
   position-dependent amount before it gets rounded to an 8-bit channel
   value. A smooth gradient's color normally steps in hard, visible bands
   wherever two adjacent output values round to the same 8-bit level —
   this breaks that flat step up into a fine, essentially invisible
   speckle instead, the same trick classic image dithering uses. Export-
   only (like the AMOLED crush): a per-pixel pass is a one-time export
   cost, not something to repeat every animation frame. */
const DITHER_BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];
function ditherCanvas(ctx, w, h) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const offset = (DITHER_BAYER_4X4[y % 4][x % 4] / 16 - 0.5) * 1.4;
      d[idx] = clamp(Math.round(d[idx] + offset), 0, 255);
      d[idx + 1] = clamp(Math.round(d[idx + 1] + offset), 0, 255);
      d[idx + 2] = clamp(Math.round(d[idx + 2] + offset), 0, 255);
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

document.getElementById('btnDownloadPng').addEventListener('click', () => {
  const size = resolveExportSize(document.getElementById('gradientResolutionSelect'));
  if (!size) return;
  const canvas = document.getElementById('exportCanvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  drawGradientToCanvas(ctx, canvas.width, canvas.height, gradientState);
  wpApplyEffects(ctx, canvas.width, canvas.height, gradientState.fx, 0);
  if (gradientState.dither) ditherCanvas(ctx, canvas.width, canvas.height);
  drawWatermark(ctx, canvas.width, canvas.height);
  downloadCanvasPng(canvas, `gradient-${size.w}x${size.h}.png`);
  showToast('Gradient PNG downloaded');
});

document.getElementById('btnCopyGradientImage').addEventListener('click', () => {
  const size = resolveExportSize(document.getElementById('gradientResolutionSelect'));
  if (!size) return;
  const canvas = document.getElementById('exportCanvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  drawGradientToCanvas(ctx, canvas.width, canvas.height, gradientState);
  wpApplyEffects(ctx, canvas.width, canvas.height, gradientState.fx, 0);
  if (gradientState.dither) ditherCanvas(ctx, canvas.width, canvas.height);
  drawWatermark(ctx, canvas.width, canvas.height);
  copyCanvasToClipboard(canvas);
});

const gradientExportMenu = document.getElementById('gradientExportMenu');
document.getElementById('btnExportGradient').addEventListener('click', (e) => {
  e.stopPropagation();
  gradientExportMenu.classList.toggle('open');
});
document.addEventListener('click', () => gradientExportMenu.classList.remove('open'));

function tailwindArbitraryValue(css) {
  return css.replace(/\s+/g, '_').replace(/,/g, ',');
}

gradientExportMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-export]');
  if (!btn) return;
  const css = buildGradientCss(gradientState);
  if (btn.dataset.export === 'css') {
    downloadBlob(`.gradient {\n  width: 100%;\n  height: 100%;\n  background: ${css};\n}\n`, 'gradient.css', 'text/css');
    showToast('CSS file downloaded');
  } else if (btn.dataset.export === 'scss') {
    downloadBlob(`$gradient: ${css};\n`, 'gradient.scss', 'text/x-scss');
    showToast('SCSS file downloaded');
  } else if (btn.dataset.export === 'tailwind') {
    copyText(`bg-[${tailwindArbitraryValue(css)}]`, 'Tailwind class copied');
  } else if (btn.dataset.export === 'tokens') {
    exportGradientAsTokens();
    showToast('Design tokens downloaded');
  } else if (btn.dataset.export === 'figma') {
    exportGradientAsFigmaVariables();
    showToast('Figma variables downloaded');
  }
  gradientExportMenu.classList.remove('open');
});

document.getElementById('btnShareGradient').addEventListener('click', () => {
  copyShareLink('gradient', gradientState);
});

/* ==========================================================================
   Saved gradients + crossfade preview
   ----------------------------------------------------------------
   Crossfading isn't "layer gradient A over gradient B and let CSS
   figure it out" — that doesn't produce a real blend. It samples each
   saved gradient's own color at N even positions (walking its stops,
   interpolating between whichever two straddle that position), then
   mixes each pair of samples in OKLCH by the slider's t. That's what
   "the blend between two designs" actually means color-by-color.
   ========================================================================== */
function loadSavedGradients() {
  try { return JSON.parse(localStorage.getItem('gradii_saved_gradients') || '[]'); }
  catch (e) { return []; }
}
function saveSavedGradients(list) {
  try { localStorage.setItem('gradii_saved_gradients', JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function sampleGradientStopsAt(stops, pos) {
  if (pos <= stops[0].pos) return stops[0].color;
  if (pos >= stops[stops.length - 1].pos) return stops[stops.length - 1].color;
  for (let i = 0; i < stops.length - 1; i++) {
    if (pos >= stops[i].pos && pos <= stops[i + 1].pos) {
      const t = (pos - stops[i].pos) / ((stops[i + 1].pos - stops[i].pos) || 1);
      return mixOklch(stops[i].color, stops[i + 1].color, t);
    }
  }
  return stops[0].color;
}
function blendSavedGradients(a, b, t, n) {
  const stopsA = [...a.stops].sort((x, y) => x.pos - y.pos);
  const stopsB = [...b.stops].sort((x, y) => x.pos - y.pos);
  return Array.from({ length: n }, (_, i) => {
    const pos = Math.round((i / (n - 1)) * 100);
    const colorA = sampleGradientStopsAt(stopsA, pos);
    const colorB = sampleGradientStopsAt(stopsB, pos);
    return { color: mixOklch(colorA, colorB, t), pos };
  });
}

let crossfadeSelection = [];

function renderSavedGradients() {
  const grid = document.getElementById('savedGradientsGrid');
  const list = loadSavedGradients();
  document.getElementById('savedGradientsHint').hidden = list.length > 0;
  document.getElementById('savedGradientsCompareHint').hidden = list.length < 2;
  grid.innerHTML = '';
  list.forEach((g, i) => {
    const el = document.createElement('div');
    el.className = 'preset-swatch';
    el.title = 'Click to load this gradient — shift-click two to compare/crossfade';
    el.style.background = buildGradientCss(g);
    if (crossfadeSelection.includes(i)) el.style.outline = '3px solid var(--accent)';
    el.addEventListener('click', (e) => {
      if (e.shiftKey) {
        const pos = crossfadeSelection.indexOf(i);
        if (pos >= 0) crossfadeSelection.splice(pos, 1);
        else {
          if (crossfadeSelection.length >= 2) crossfadeSelection.shift();
          crossfadeSelection.push(i);
        }
        renderSavedGradients();
        updateCrossfadeCard();
        return;
      }
      gradientState = JSON.parse(JSON.stringify(g));
      syncGradientControlsFromState();
      renderStopsList();
      renderGradientPreview();
      showToast('Gradient loaded');
    });
    grid.appendChild(el);
  });
}

function renderCrossfadePreview() {
  const list = loadSavedGradients();
  const a = list[crossfadeSelection[0]], b = list[crossfadeSelection[1]];
  if (!a || !b) return;
  const t = Number(document.getElementById('gradientCrossfadeSlider').value) / 100;
  const blended = blendSavedGradients(a, b, t, 6);
  const css = `linear-gradient(90deg, ${blended.map(s => `${s.color} ${s.pos}%`).join(', ')})`;
  document.getElementById('gradientCrossfadePreview').style.background = css;
}

function updateCrossfadeCard() {
  const card = document.getElementById('gradientCrossfadeCard');
  card.hidden = crossfadeSelection.length < 2;
  if (!card.hidden) renderCrossfadePreview();
}

document.getElementById('btnSaveGradient').addEventListener('click', () => {
  const list = loadSavedGradients();
  list.unshift(JSON.parse(JSON.stringify(gradientState)));
  if (list.length > 12) list.length = 12;
  saveSavedGradients(list);
  renderSavedGradients();
  showToast('Gradient saved');
});

document.getElementById('gradientCrossfadeSlider').addEventListener('input', renderCrossfadePreview);

document.getElementById('btnClearCrossfade').addEventListener('click', () => {
  crossfadeSelection = [];
  renderSavedGradients();
  updateCrossfadeCard();
});

document.getElementById('btnUseCrossfadeBlend').addEventListener('click', () => {
  const list = loadSavedGradients();
  const a = list[crossfadeSelection[0]], b = list[crossfadeSelection[1]];
  if (!a || !b) return;
  const t = Number(document.getElementById('gradientCrossfadeSlider').value) / 100;
  gradientState.stops = blendSavedGradients(a, b, t, 6);
  renderStopsList();
  renderGradientPreview();
  showToast('Blend applied');
});

/* ==========================================================================
   PALETTE STUDIO
   ========================================================================== */

let paletteState = {
  count: 5,
  harmony: 'random',
  colors: [],
  locked: [],
};

const paletteSwatchesEl = document.getElementById('paletteSwatches');
const paletteCountSlider = document.getElementById('paletteCountSlider');
const paletteCountValue = document.getElementById('paletteCountValue');
const harmonySelect = document.getElementById('harmonySelect');
const savedPalettesEl = document.getElementById('savedPalettes');
const savedEmptyHint = document.getElementById('savedEmptyHint');

/* "Cohesive (OKLCH)" honors every locked swatch, not just one: unlocked
   slots interpolate between whichever locked anchors are nearest on
   either side (in OKLCH, so the blend stays perceptually smooth), and
   slots past the last/before the first locked anchor extend its hue
   with a gentle, consistent step instead of drifting randomly. With no
   locks at all, it falls back to an OKLCH-even spread around one random
   hue — still more cohesive than picking each hue independently. */
function generateCohesiveOklchPalette(count, existingColors, locked) {
  const lockedEntries = locked
    .map((l, i) => (l && existingColors[i] ? { i, color: existingColors[i] } : null))
    .filter(Boolean);
  if (!lockedEntries.length) {
    const baseHue = Math.random() * 360;
    return Array.from({ length: count }, (_, i) => oklchToHex(0.42 + (i / Math.max(1, count - 1)) * 0.4, 0.14, baseHue + i * (360 / count) * 0.35));
  }
  return Array.from({ length: count }, (_, i) => {
    const exact = lockedEntries.find(e => e.i === i);
    if (exact) return exact.color;
    const before = [...lockedEntries].reverse().find(e => e.i < i);
    const after = lockedEntries.find(e => e.i > i);
    if (before && after) {
      const t = (i - before.i) / (after.i - before.i);
      return mixOklch(before.color, after.color, t);
    }
    const anchor = before || after;
    const { L, C, H } = hexToOklch(anchor.color);
    const step = (i - anchor.i) * 18;
    return oklchToHex(clamp(L + (Math.random() - 0.5) * 0.08, 0.15, 0.92), C, H + step);
  });
}

function generatePaletteColors(harmony, count, existingColors, locked) {
  if (harmony === 'cohesiveOklch') return generateCohesiveOklchPalette(count, existingColors, locked);
  const lockedIndex = locked.findIndex(l => l);
  const baseHue = lockedIndex >= 0 ? hexToHsl(existingColors[lockedIndex]).h : Math.random() * 360;
  let hues;
  switch (harmony) {
    case 'monochromatic':
    case 'shades':
      hues = Array(count).fill(baseHue);
      break;
    case 'analogous':
      hues = Array.from({ length: count }, (_, i) => baseHue + (i - (count - 1) / 2) * 22);
      break;
    case 'complementary':
      hues = Array.from({ length: count }, (_, i) => (i % 2 === 0 ? baseHue : baseHue + 180));
      break;
    case 'splitComplementary':
      hues = Array.from({ length: count }, (_, i) => {
        const m = i % 3;
        return m === 0 ? baseHue : m === 1 ? baseHue + 150 : baseHue + 210;
      });
      break;
    case 'triadic':
      hues = Array.from({ length: count }, (_, i) => baseHue + (i % 3) * 120);
      break;
    case 'tetradic':
      hues = Array.from({ length: count }, (_, i) => baseHue + (i % 4) * 90);
      break;
    default:
      hues = Array.from({ length: count }, () => Math.random() * 360);
  }
  return hues.map((h, i) => {
    if (locked[i] && existingColors[i]) return existingColors[i];
    let s, l;
    if (harmony === 'shades') {
      s = 55 + Math.random() * 25;
      l = 12 + (i / Math.max(1, count - 1)) * 76;
    } else if (harmony === 'monochromatic') {
      s = 35 + Math.random() * 45;
      l = 18 + (i / Math.max(1, count - 1)) * 64;
    } else {
      s = 52 + Math.random() * 38;
      l = 32 + Math.random() * 38;
    }
    return hslToHex(h, s, l);
  });
}

function ensurePaletteArrays() {
  while (paletteState.colors.length < paletteState.count) {
    paletteState.colors.push(randomHex());
    paletteState.locked.push(false);
  }
  paletteState.colors = paletteState.colors.slice(0, paletteState.count);
  paletteState.locked = paletteState.locked.slice(0, paletteState.count);
}

let paletteHistory = [];
let paletteHistoryIndex = -1;
function pushPaletteHistory() {
  paletteHistory = paletteHistory.slice(0, paletteHistoryIndex + 1);
  paletteHistory.push({ colors: [...paletteState.colors], locked: [...paletteState.locked] });
  if (paletteHistory.length > 30) paletteHistory.shift();
  paletteHistoryIndex = paletteHistory.length - 1;
}
function loadPaletteHistory(index) {
  const entry = paletteHistory[index];
  if (!entry) return false;
  paletteHistoryIndex = index;
  paletteState.colors = [...entry.colors];
  paletteState.locked = [...entry.locked];
  renderPaletteSwatches();
  return true;
}

function generatePalette() {
  ensurePaletteArrays();
  paletteState.colors = generatePaletteColors(paletteState.harmony, paletteState.count, paletteState.colors, paletteState.locked);
  renderPaletteSwatches();
  pushPaletteHistory();
  quirkyBounce(paletteSwatchesEl);
  pushRecentGenerated('palette', `linear-gradient(90deg, ${paletteState.colors.join(', ')})`, paletteState);
}

function renderPaletteSwatches() {
  paletteSwatchesEl.innerHTML = '';
  paletteState.colors.forEach((color, i) => {
    const textColor = bestTextColor(color);
    const whiteRatio = contrastRatio(color, '#ffffff');
    const blackRatio = contrastRatio(color, '#000000');
    const locked = paletteState.locked[i];

    const el = document.createElement('div');
    el.className = 'swatch';
    el.style.background = color;
    el.style.color = textColor;
    el.innerHTML = `
      <div class="swatch-top">
        <button class="lock-btn" title="${locked ? 'Unlock' : 'Lock'}" aria-label="Toggle lock">${locked ? '🔒' : '🔓'}</button>
        <button class="eyedrop-btn" title="Pick color from screen" aria-label="Eyedropper">💧</button>
      </div>
      <div class="swatch-info">
        <input type="color" class="swatch-color-input" value="${color}" aria-label="Edit color">
        <span class="swatch-hex" title="Click to copy">${color.toUpperCase()}</span>
        <span class="color-name">${colorName(color)}</span>
        <div class="swatch-contrast">
          <span class="badge" style="background:#fff;color:#111">white ${contrastLabel(whiteRatio)}</span>
          <span class="badge" style="background:#111;color:#fff">black ${contrastLabel(blackRatio)}</span>
        </div>
      </div>
    `;

    el.querySelector('.lock-btn').addEventListener('click', () => {
      paletteState.locked[i] = !paletteState.locked[i];
      renderPaletteSwatches();
    });

    const swatchHexEl = el.querySelector('.swatch-hex');
    swatchHexEl.addEventListener('click', () => copyText(color.toUpperCase(), `${color.toUpperCase()} copied`, swatchHexEl, color));

    el.querySelector('.swatch-color-input').addEventListener('input', (e) => {
      paletteState.colors[i] = e.target.value;
      paletteState.locked[i] = true;
      renderPaletteSwatches();
    });

    const eyedropBtn = el.querySelector('.eyedrop-btn');
    if (!('EyeDropper' in window)) {
      eyedropBtn.style.display = 'none';
    } else {
      eyedropBtn.addEventListener('click', async () => {
        try {
          const result = await new window.EyeDropper().open();
          paletteState.colors[i] = result.sRGBHex;
          paletteState.locked[i] = true;
          renderPaletteSwatches();
        } catch (e) { /* user cancelled */ }
      });
    }

    paletteSwatchesEl.appendChild(el);
  });
  staggerIn(paletteSwatchesEl);
  renderPaletteCvdWarning();
}

/* Same simplified simulation matrices already used for the app-wide CVD
   preview filters (index.html's #filter-protanopia etc.) — reused here
   in JS so "does this look different under X" can be computed as a
   number instead of only judged by eye. */
const CVD_MATRICES = {
  protanopia: [0.567, 0.433, 0, 0.558, 0.442, 0, 0, 0.242, 0.758],
  deuteranopia: [0.625, 0.375, 0, 0.7, 0.3, 0, 0, 0.3, 0.7],
  tritanopia: [0.95, 0.05, 0, 0, 0.433, 0.567, 0, 0.475, 0.525],
};
function simulateCvdHex(hex, type) {
  const { r, g, b } = hexToRgb(hex);
  if (type === 'achromatopsia') {
    const gray = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    return rgbToHex(gray, gray, gray);
  }
  const m = CVD_MATRICES[type];
  if (!m) return hex;
  return rgbToHex(
    clamp(Math.round(m[0] * r + m[1] * g + m[2] * b), 0, 255),
    clamp(Math.round(m[3] * r + m[4] * g + m[5] * b), 0, 255),
    clamp(Math.round(m[6] * r + m[7] * g + m[8] * b), 0, 255)
  );
}
function oklabDistance(hexA, hexB) {
  const a = hexToOklab(hexA), b = hexToOklab(hexB);
  return Math.sqrt((a.L - b.L) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2);
}
const CVD_LABELS = { protanopia: 'protanopia', deuteranopia: 'deuteranopia', tritanopia: 'tritanopia', achromatopsia: 'achromatopsia' };
const CVD_COLLISION_THRESHOLD = 0.06;

/* Flags (never blocks) swatch pairs that land close enough together
   under a simulated color-vision deficiency that they'd be hard to
   tell apart — distance measured in OKLab on the *simulated* colors,
   not the originals, since two colors can look distinct normally but
   collapse toward each other once a CVD type removes part of their
   difference. */
function renderPaletteCvdWarning() {
  const box = document.getElementById('paletteCvdWarning');
  const colors = paletteState.colors;
  const messages = [];
  for (let i = 0; i < colors.length; i++) {
    for (let j = i + 1; j < colors.length; j++) {
      const hitTypes = Object.keys(CVD_MATRICES).concat('achromatopsia').filter(type => {
        const simA = simulateCvdHex(colors[i], type);
        const simB = simulateCvdHex(colors[j], type);
        return oklabDistance(simA, simB) < CVD_COLLISION_THRESHOLD;
      });
      if (hitTypes.length) {
        messages.push(`Colors ${i + 1} & ${j + 1} look very similar under ${hitTypes.map(t => CVD_LABELS[t]).join(', ')}`);
      }
    }
  }
  if (!messages.length) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false;
  box.innerHTML = `⚠ ${messages.join(' · ')}`;
}

paletteCountSlider.addEventListener('input', () => {
  paletteState.count = Number(paletteCountSlider.value);
  paletteCountValue.textContent = paletteState.count;
  ensurePaletteArrays();
  renderPaletteSwatches();
});

harmonySelect.addEventListener('change', () => {
  paletteState.harmony = harmonySelect.value;
  generatePalette();
});

document.getElementById('btnGeneratePalette').addEventListener('click', generatePalette);

document.getElementById('btnCopyAllHex').addEventListener('click', () => {
  copyText(paletteState.colors.map(c => c.toUpperCase()).join(', '), 'All hex codes copied');
});

/* ---- saved palettes ---- */

function getSavedPalettes() {
  try { return JSON.parse(localStorage.getItem('gradii_saved_palettes') || '[]'); }
  catch (e) { return []; }
}

function setSavedPalettes(list) {
  localStorage.setItem('gradii_saved_palettes', JSON.stringify(list));
}

function renderSavedPalettes() {
  const all = getSavedPalettes();
  const list = activeCollection === 'all' ? all : all.filter(p => p.collection === activeCollection);
  savedEmptyHint.style.display = list.length ? 'none' : 'block';
  if (!list.length && all.length) savedEmptyHint.textContent = 'Nothing in this collection yet. Save a palette while it’s open, or use ▤ on any saved palette to move it here.';
  else if (typeof applyVoice === 'function') applyVoice();
  renderCollectionBar();
  savedPalettesEl.querySelectorAll('.saved-item').forEach(n => n.remove());
  list.forEach(item => {
    const el = document.createElement('div');
    el.className = 'saved-item';
    el.title = 'Click to load, or click ✕ to remove';
    item.colors.forEach(c => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.style.background = c;
      el.appendChild(chip);
    });
    const move = document.createElement('button');
    move.className = 'saved-move';
    move.textContent = '▤';
    move.title = 'Move to a collection';
    move.setAttribute('aria-label', 'Move to a collection');
    move.addEventListener('click', (e) => {
      e.stopPropagation();
      openCollectionPop(item.id, move);
    });
    el.appendChild(move);
    const del = document.createElement('button');
    del.className = 'saved-delete';
    del.textContent = '✕';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      setSavedPalettes(getSavedPalettes().filter(p => p.id !== item.id));
      renderSavedPalettes();
    });
    el.appendChild(del);
    el.addEventListener('click', () => {
      paletteState.count = item.colors.length;
      paletteState.colors = [...item.colors];
      paletteState.locked = item.colors.map(() => false);
      paletteCountSlider.value = paletteState.count;
      paletteCountValue.textContent = paletteState.count;
      renderPaletteSwatches();
      showToast('Palette loaded');
    });
    savedPalettesEl.appendChild(el);
  });
}

document.getElementById('btnSavePalette').addEventListener('click', () => {
  const list = getSavedPalettes();
  const cap = isProUnlocked() ? 50 : 5;
  if (list.length >= cap) {
    showToast(`Free tier keeps your last ${cap} palettes — unlock Pro for up to 50`);
    openProModal();
    return;
  }
  const entry = { id: Date.now(), colors: [...paletteState.colors] };
  // Smart default: saving while a collection is open files it there.
  if (activeCollection !== 'all') entry.collection = activeCollection;
  list.unshift(entry);
  setSavedPalettes(list.slice(0, 50));
  renderSavedPalettes();
  showToast('Palette saved');
});

/* ---- export dropdown ---- */

const exportMenu = document.getElementById('exportMenu');
document.getElementById('btnExportPalette').addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.classList.toggle('open');
});
document.addEventListener('click', () => exportMenu.classList.remove('open'));

function exportPaletteAsPng(colors) {
  const canvas = document.getElementById('exportCanvas');
  const w = 1200, h = 360;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const swatchW = w / colors.length;
  colors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(i * swatchW, 0, swatchW, h);
    ctx.fillStyle = bestTextColor(color);
    ctx.font = '600 22px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(color.toUpperCase(), i * swatchW + swatchW / 2, h - 30);
  });
  drawWatermark(ctx, w, h);
  downloadCanvasPng(canvas, 'palette.png');
}

function copyPaletteImageToClipboard(colors) {
  const canvas = document.getElementById('exportCanvas');
  const w = 1200, h = 360;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const swatchW = w / colors.length;
  colors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(i * swatchW, 0, swatchW, h);
    ctx.fillStyle = bestTextColor(color);
    ctx.font = '600 22px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(color.toUpperCase(), i * swatchW + swatchW / 2, h - 30);
  });
  drawWatermark(ctx, w, h);
  copyCanvasToClipboard(canvas);
}

function exportPaletteAsCss(colors) {
  const vars = colors.map((c, i) => `  --color-${i + 1}: ${c};`).join('\n');
  downloadBlob(`:root {\n${vars}\n}\n`, 'palette.css', 'text/css');
}

function exportPaletteAsJson(colors) {
  downloadBlob(JSON.stringify({ colors }, null, 2), 'palette.json', 'application/json');
}

function exportPaletteAsText(colors) {
  downloadBlob(colors.join('\n') + '\n', 'palette.txt', 'text/plain');
}

function exportPaletteAsScss(colors) {
  const vars = colors.map((c, i) => `$color-${i + 1}: ${c};`).join('\n');
  downloadBlob(vars + '\n', 'palette.scss', 'text/x-scss');
}

function exportPaletteAsTailwind(colors) {
  const entries = colors.map((c, i) => `        'palette-${i + 1}': '${c}',`).join('\n');
  const content = `module.exports = {\n  theme: {\n    extend: {\n      colors: {\n${entries}\n      }\n    }\n  }\n}\n`;
  downloadBlob(content, 'tailwind.config.js', 'text/javascript');
}

/* ---- Adobe Swatch Exchange (.ase) binary encoder ---- */
function exportPaletteAsAse(colors) {
  const blocks = [];
  colors.forEach((hex, i) => {
    const { r, g, b } = hexToRgb(hex);
    const name = `Color ${i + 1}`;
    const nameBytes = [];
    for (const ch of name) nameBytes.push(ch.charCodeAt(0));
    const nameLen = nameBytes.length + 1;

    const dataParts = [];
    const nameLenBuf = new ArrayBuffer(2);
    new DataView(nameLenBuf).setUint16(0, nameLen, false);
    dataParts.push(new Uint8Array(nameLenBuf));

    const nameBuf = new ArrayBuffer(nameLen * 2);
    const nameView = new DataView(nameBuf);
    nameBytes.forEach((code, idx) => nameView.setUint16(idx * 2, code, false));
    nameView.setUint16((nameLen - 1) * 2, 0, false);
    dataParts.push(new Uint8Array(nameBuf));

    dataParts.push(new Uint8Array([0x52, 0x47, 0x42, 0x20])); // "RGB "

    const colorBuf = new ArrayBuffer(12);
    const colorView = new DataView(colorBuf);
    colorView.setFloat32(0, r / 255, false);
    colorView.setFloat32(4, g / 255, false);
    colorView.setFloat32(8, b / 255, false);
    dataParts.push(new Uint8Array(colorBuf));

    const typeBuf = new ArrayBuffer(2);
    new DataView(typeBuf).setUint16(0, 2, false); // color type: Normal
    dataParts.push(new Uint8Array(typeBuf));

    const totalLen = dataParts.reduce((sum, p) => sum + p.length, 0);
    const blockHeader = new ArrayBuffer(6);
    const headerView = new DataView(blockHeader);
    headerView.setUint16(0, 0x0001, false); // color entry block
    headerView.setUint32(2, totalLen, false);
    blocks.push(new Uint8Array(blockHeader));
    dataParts.forEach(p => blocks.push(p));
  });

  const fileHeader = new ArrayBuffer(12);
  const fh = new DataView(fileHeader);
  fh.setUint8(0, 0x41); fh.setUint8(1, 0x53); fh.setUint8(2, 0x45); fh.setUint8(3, 0x46); // "ASEF"
  fh.setUint16(4, 1, false);
  fh.setUint16(6, 0, false);
  fh.setUint32(8, colors.length, false);

  const totalSize = 12 + blocks.reduce((sum, b) => sum + b.length, 0);
  const out = new Uint8Array(totalSize);
  out.set(new Uint8Array(fileHeader), 0);
  let offset = 12;
  blocks.forEach(b => { out.set(b, offset); offset += b.length; });

  saveFile(new Blob([out], { type: 'application/octet-stream' }), 'palette.ase', 'application/octet-stream');
}

function exportPaletteAsGpl(colors) {
  const lines = ['GIMP Palette', 'Name: Gradii Palette', 'Columns: 0', '#'];
  colors.forEach((hex, i) => {
    const { r, g, b } = hexToRgb(hex);
    lines.push(`${String(Math.round(r)).padStart(3)} ${String(Math.round(g)).padStart(3)} ${String(Math.round(b)).padStart(3)}\tColor ${i + 1}`);
  });
  downloadBlob(lines.join('\n') + '\n', 'palette.gpl', 'text/plain');
}

/* A full 50–900 shade ramp generated from a single base color, in the
   naming convention Tailwind/Material use — different from the "Shades"
   harmony (which varies a user-chosen count of stops) in that this
   always produces the same 10 named steps, ready to paste into a design
   system's token file. Uses OKLCH so the ramp stays a consistent hue
   from the lightest to the darkest step, the same reasoning as the
   Cohesive palette harmony. */
const MATERIAL_SCALE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
const MATERIAL_SCALE_LIGHTNESS = [0.97, 0.93, 0.86, 0.78, 0.68, 0.58, 0.48, 0.38, 0.28, 0.18];
function generateMaterialScale(baseHex) {
  const { C, H } = hexToOklch(baseHex);
  const scale = {};
  MATERIAL_SCALE_STEPS.forEach((step, i) => {
    scale[step] = oklchToHex(MATERIAL_SCALE_LIGHTNESS[i], C, H);
  });
  return scale;
}
function exportPaletteAsMaterialScale(colors) {
  const base = colors[0];
  const scale = generateMaterialScale(base);
  const jsLines = MATERIAL_SCALE_STEPS.map(step => `  ${step}: '${scale[step]}',`).join('\n');
  const text = `// 50-900 shade scale generated from ${base.toUpperCase()}\nexport const colorScale = {\n${jsLines}\n};\n`;
  downloadBlob(text, 'color-scale.js', 'text/javascript');
}

exportMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-export]');
  if (!btn) return;
  const colors = paletteState.colors;
  if (btn.dataset.export === 'png') exportPaletteAsPng(colors);
  if (btn.dataset.export === 'copyImage') { copyPaletteImageToClipboard(colors); exportMenu.classList.remove('open'); return; }
  if (btn.dataset.export === 'css') exportPaletteAsCss(colors);
  if (btn.dataset.export === 'scss') exportPaletteAsScss(colors);
  if (btn.dataset.export === 'tailwind') exportPaletteAsTailwind(colors);
  if (btn.dataset.export === 'ase') exportPaletteAsAse(colors);
  if (btn.dataset.export === 'gpl') exportPaletteAsGpl(colors);
  if (btn.dataset.export === 'json') exportPaletteAsJson(colors);
  if (btn.dataset.export === 'text') exportPaletteAsText(colors);
  if (btn.dataset.export === 'tokens') exportPaletteAsTokens(colors);
  if (btn.dataset.export === 'figma') exportPaletteAsFigmaVariables(colors);
  if (btn.dataset.export === 'materialScale') exportPaletteAsMaterialScale(colors);
  exportMenu.classList.remove('open');
  showToast('Palette exported');
});

document.getElementById('btnSharePalette').addEventListener('click', () => {
  copyShareLink('palette', paletteState);
});

/* ==========================================================================
   MESH GRADIENT STUDIO
   ========================================================================== */

const MESH_PRESETS = [
  { name: 'Aurora', baseColor: '#0b1026', blendMode: 'screen', points: [
    { x: 15, y: 20, size: 65, color: '#00f2fe' }, { x: 80, y: 15, size: 60, color: '#7b2ff7' },
    { x: 50, y: 70, size: 70, color: '#22d3c5' }, { x: 85, y: 80, size: 55, color: '#4facfe' },
  ] },
  { name: 'Candy Cloud', baseColor: '#fff5f8', blendMode: 'normal', points: [
    { x: 20, y: 30, size: 65, color: '#ff9a9e' }, { x: 75, y: 20, size: 60, color: '#fbc2eb' },
    { x: 50, y: 75, size: 70, color: '#a18cd1' }, { x: 85, y: 70, size: 55, color: '#fecfef' },
  ] },
  { name: 'Sunset Blur', baseColor: '#1a0f2e', blendMode: 'screen', points: [
    { x: 20, y: 25, size: 60, color: '#ff512f' }, { x: 75, y: 20, size: 65, color: '#f09819' },
    { x: 50, y: 75, size: 70, color: '#ff4b8b' }, { x: 85, y: 75, size: 55, color: '#ffd200' },
  ] },
  { name: 'Deep Space', baseColor: '#000000', blendMode: 'screen', points: [
    { x: 15, y: 20, size: 55, color: '#3f2b96' }, { x: 80, y: 25, size: 60, color: '#a8c0ff' },
    { x: 50, y: 80, size: 65, color: '#654ea3' }, { x: 85, y: 80, size: 50, color: '#eaafc8' },
  ] },
  { name: 'Citrus', baseColor: '#fffdf5', blendMode: 'multiply', points: [
    { x: 20, y: 25, size: 60, color: '#f7971e' }, { x: 78, y: 20, size: 60, color: '#ffd200' },
    { x: 50, y: 78, size: 65, color: '#a8ff78' }, { x: 85, y: 75, size: 55, color: '#78ffd6' },
  ] },
  { name: 'Northern Lights', baseColor: '#04121a', blendMode: 'screen', points: [
    { x: 20, y: 15, size: 60, color: '#43cea2' }, { x: 75, y: 25, size: 65, color: '#185a9d' },
    { x: 45, y: 75, size: 70, color: '#00c9ff' }, { x: 85, y: 80, size: 50, color: '#92fe9d' },
  ] },
  { name: 'Bubblegum', baseColor: '#0f0f1a', blendMode: 'overlay', points: [
    { x: 25, y: 25, size: 65, color: '#ff6b9d' }, { x: 75, y: 20, size: 60, color: '#845ef7' },
    { x: 50, y: 75, size: 70, color: '#22d3c5' }, { x: 85, y: 75, size: 55, color: '#ffd43b' },
  ] },
  { name: 'Molten', baseColor: '#0a0505', blendMode: 'screen', points: [
    { x: 20, y: 25, size: 60, color: '#f12711' }, { x: 78, y: 20, size: 60, color: '#f5af19' },
    { x: 50, y: 78, size: 68, color: '#eb3349' }, { x: 85, y: 78, size: 52, color: '#f45c43' },
  ] },
];

let meshState = {
  fx: { glass: 'none', glassAmount: 0.7, grain: 0, vignette: 0, glow: 0 },
  baseColor: '#0f1020',
  blendMode: 'normal',
  family: 'scatter',
  points: [],
};

const meshPreview = document.getElementById('meshPreview');
const meshCssOutput = document.getElementById('meshCssOutput');
const meshBaseColorInput = document.getElementById('meshBaseColorInput');
const meshBaseColorHex = document.getElementById('meshBaseColorHex');
const meshBlendSelect = document.getElementById('meshBlendSelect');
const meshBlobsList = document.getElementById('meshBlobsList');
const meshPresetsGrid = document.getElementById('meshPresetsGrid');

const MESH_COMPOSITE_MAP = {
  normal: 'source-over',
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  difference: 'difference',
  'color-dodge': 'color-dodge',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
};

function meshColorAt(baseHue, i, count, spread) {
  const h = baseHue + (Math.random() - 0.5) * spread + (i / Math.max(1, count)) * 40;
  return hslToHex(h, 55 + Math.random() * 35, 45 + Math.random() * 25);
}

/* Mesh generator families: each takes (count, baseHue) and returns an
   array of {x,y,size,color} points in the same shape randomMeshPoints
   always produced, so nothing downstream (rendering, dragging, the
   blob list) needs to know which family built them — only how the
   points are laid out differs. */
const MESH_FAMILIES = {
  /* Original behavior: pure uniform-random scatter. */
  scatter(count, baseHue) {
    return Array.from({ length: count }, (_, i) => ({
      x: Math.round(Math.random() * 100),
      y: Math.round(Math.random() * 100),
      size: Math.round(45 + Math.random() * 35),
      color: meshColorAt(baseHue, i, count, 160),
    }));
  },
  /* Horizontal bands stacked top to bottom, each with a gentle sideways
     wave offset — Haikei's "layered waves" look. */
  layeredWaves(count, baseHue) {
    return Array.from({ length: count }, (_, i) => {
      const band = i / Math.max(1, count - 1);
      return {
        x: Math.round(50 + Math.sin(i * 2.4) * 30 + (Math.random() - 0.5) * 12),
        y: Math.round(10 + band * 80),
        size: Math.round(55 + Math.random() * 30),
        color: meshColorAt(baseHue, i, count, 110),
      };
    });
  },
  /* Evenly spaced around a circle, like rays bursting from the center. */
  radialBurst(count, baseHue) {
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2;
      const radius = 30 + Math.random() * 20;
      return {
        x: Math.round(50 + Math.cos(angle) * radius),
        y: Math.round(50 + Math.sin(angle) * radius),
        size: Math.round(35 + Math.random() * 25),
        color: meshColorAt(baseHue, i, count, 140),
      };
    });
  },
  /* A jittered grid — good even coverage, no empty corners or crowded
     centers the way pure random scatter can produce. */
  gridScatter(count, baseHue) {
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const cellW = 100 / cols, cellH = 100 / rows;
      return {
        x: Math.round(clamp(cellW * (col + 0.5) + (Math.random() - 0.5) * cellW * 0.7, 5, 95)),
        y: Math.round(clamp(cellH * (row + 0.5) + (Math.random() - 0.5) * cellH * 0.7, 5, 95)),
        size: Math.round(45 + Math.random() * 30),
        color: meshColorAt(baseHue, i, count, 130),
      };
    });
  },
  /* Golden-angle spiral (sunflower-seed packing) out from the center —
     naturally even spacing with no two points ever landing too close. */
  spiral(count, baseHue) {
    const goldenAngle = 137.508 * (Math.PI / 180);
    return Array.from({ length: count }, (_, i) => {
      const radius = 45 * Math.sqrt((i + 0.5) / count);
      const angle = i * goldenAngle;
      return {
        x: Math.round(clamp(50 + Math.cos(angle) * radius, 3, 97)),
        y: Math.round(clamp(50 + Math.sin(angle) * radius, 3, 97)),
        size: Math.round(40 + Math.random() * 30),
        color: meshColorAt(baseHue, i, count, 150),
      };
    });
  },
  /* Half the points placed randomly, the other half mirrored across the
     vertical center line — a symmetric, kaleidoscope-like composition. */
  symmetric(count, baseHue) {
    const half = Math.ceil(count / 2);
    const points = [];
    for (let i = 0; i < half; i++) {
      const x = Math.round(5 + Math.random() * 45);
      const y = Math.round(Math.random() * 100);
      const size = Math.round(45 + Math.random() * 35);
      const color = meshColorAt(baseHue, i, count, 130);
      points.push({ x, y, size, color });
      if (points.length < count) points.push({ x: 100 - x, y, size, color });
    }
    return points.slice(0, count);
  },
  /* Points biased toward the four corners/edges — leaves the center
     calmer, useful for a wallpaper that needs a clear middle for icons
     or a subject. */
  corners(count, baseHue) {
    const anchors = [[10, 10], [90, 10], [10, 90], [90, 90], [50, 5], [50, 95]];
    return Array.from({ length: count }, (_, i) => {
      const [ax, ay] = anchors[i % anchors.length];
      return {
        x: Math.round(clamp(ax + (Math.random() - 0.5) * 24, 2, 98)),
        y: Math.round(clamp(ay + (Math.random() - 0.5) * 24, 2, 98)),
        size: Math.round(50 + Math.random() * 35),
        color: meshColorAt(baseHue, i, count, 140),
      };
    });
  },
  /* A handful of concentric rings around the center, points spread
     evenly around each ring. */
  concentricRings(count, baseHue) {
    const rings = Math.min(3, Math.max(1, Math.ceil(count / 3)));
    return Array.from({ length: count }, (_, i) => {
      const ring = i % rings;
      const radius = 12 + ring * (35 / rings);
      const onRing = Math.floor(i / rings);
      const perRing = Math.ceil(count / rings);
      const angle = (onRing / perRing) * Math.PI * 2 + ring * 0.6;
      return {
        x: Math.round(clamp(50 + Math.cos(angle) * radius, 3, 97)),
        y: Math.round(clamp(50 + Math.sin(angle) * radius, 3, 97)),
        size: Math.round(40 + Math.random() * 30),
        color: meshColorAt(baseHue, i, count, 130),
      };
    });
  },
};

const MESH_FAMILY_NAMES = {
  scatter: 'Scatter',
  layeredWaves: 'Layered Waves',
  radialBurst: 'Radial Burst',
  gridScatter: 'Grid',
  spiral: 'Spiral',
  symmetric: 'Symmetric',
  corners: 'Corners',
  concentricRings: 'Rings',
};

function randomMeshPoints(count, family) {
  const baseHue = Math.random() * 360;
  const fn = MESH_FAMILIES[family] || MESH_FAMILIES.scatter;
  return fn(count, baseHue);
}

function buildMeshCssLayers(state) {
  return state.points
    .map(p => `radial-gradient(circle at ${p.x}% ${p.y}%, ${hexToRgba(p.color, p.opacity ?? 1)} 0%, transparent ${p.size}%)`);
}

function renderMeshPreview() {
  const layers = buildMeshCssLayers(meshState);
  meshPreview.style.backgroundColor = meshState.baseColor;
  meshPreview.style.backgroundImage = layers.join(', ');
  meshPreview.style.backgroundBlendMode = meshState.blendMode;
  meshBaseColorInput.value = meshState.baseColor;
  meshBaseColorHex.textContent = meshState.baseColor.toUpperCase();
  meshBlendSelect.value = meshState.blendMode;

  const cssLayers = layers.map(l => `    ${l}`).join(',\n');
  meshCssOutput.textContent =
    `background-color: ${meshState.baseColor};\n` +
    `background-image:\n${cssLayers};\n` +
    `background-blend-mode: ${meshState.blendMode};` +
    (studioFxActive(meshState.fx) ? '\n/* Glass, grain & other effects are in the PNG, not in CSS */' : '');

  syncMeshDragHandles();
  scheduleStudioFx('mesh');
}

/* Cheap position/color refresh for the existing drag handles — called on
   every preview render (including mid-drag) without touching the DOM
   nodes themselves, so it never interrupts an in-progress drag's pointer
   capture the way rebuilding the handles would. */
function syncMeshDragHandles() {
  const handles = meshPreview.querySelectorAll('.mesh-drag-handle');
  meshState.points.forEach((p, i) => {
    const h = handles[i];
    if (!h) return;
    h.style.left = `${p.x}%`;
    h.style.top = `${p.y}%`;
    h.style.background = p.color;
  });
}

/* Rebuilds the drag handles to match meshState.points 1:1 — only called
   on structural changes (add/remove/randomize/preset/init), never on
   every render, since recreating the nodes mid-drag would drop the
   active pointer capture and abort the drag. */
function renderMeshDragHandles() {
  meshPreview.querySelectorAll('.mesh-drag-handle').forEach(el => el.remove());
  meshState.points.forEach((p, i) => {
    const handle = document.createElement('div');
    handle.className = 'mesh-drag-handle';
    handle.style.left = `${p.x}%`;
    handle.style.top = `${p.y}%`;
    handle.style.background = p.color;
    handle.title = `Blob ${i + 1} — drag to move`;
    handle.addEventListener('pointerdown', (e) => startMeshBlobDrag(e, i, handle));
    meshPreview.appendChild(handle);
  });
}

/* Vertical/horizontal guide lines, created once and just toggled/moved
   during a drag — like Figma/Sketch's alignment guides. */
let meshGuideV = null, meshGuideH = null;
function ensureMeshGuides() {
  if (meshGuideV) return;
  meshGuideV = document.createElement('div');
  meshGuideV.className = 'mesh-guide mesh-guide-v';
  meshGuideH = document.createElement('div');
  meshGuideH.className = 'mesh-guide mesh-guide-h';
  meshPreview.appendChild(meshGuideV);
  meshPreview.appendChild(meshGuideH);
}

const MESH_SNAP_THRESHOLD = 2.2;

function startMeshBlobDrag(e, index, handle) {
  e.preventDefault();
  ensureMeshGuides();
  handle.setPointerCapture(e.pointerId);
  handle.classList.add('dragging');
  const rect = meshPreview.getBoundingClientRect();

  function onMove(ev) {
    let x = clamp(((ev.clientX - rect.left) / rect.width) * 100, 0, 100);
    let y = clamp(((ev.clientY - rect.top) / rect.height) * 100, 0, 100);

    /* Snap targets: every other blob's x/y, plus the center line —
       whichever is closest within MESH_SNAP_THRESHOLD wins, and its
       guide line lights up so the snap is visible, not just felt. */
    const otherXs = [50, ...meshState.points.filter((_, i) => i !== index).map(p => p.x)];
    const otherYs = [50, ...meshState.points.filter((_, i) => i !== index).map(p => p.y)];
    let snappedX = null, snappedY = null;
    for (const ox of otherXs) if (Math.abs(x - ox) < MESH_SNAP_THRESHOLD) { snappedX = ox; break; }
    for (const oy of otherYs) if (Math.abs(y - oy) < MESH_SNAP_THRESHOLD) { snappedY = oy; break; }
    if (snappedX !== null) x = snappedX;
    if (snappedY !== null) y = snappedY;

    meshGuideV.style.left = `${x}%`;
    meshGuideV.classList.toggle('visible', snappedX !== null);
    meshGuideH.style.top = `${y}%`;
    meshGuideH.classList.toggle('visible', snappedY !== null);

    meshState.points[index].x = Math.round(x);
    meshState.points[index].y = Math.round(y);
    renderMeshPreview();
    const row = meshBlobsList.children[index];
    if (row) {
      row.querySelector('.mesh-blob-x').value = meshState.points[index].x;
      row.querySelector('.mesh-blob-x-value').textContent = `${meshState.points[index].x}%`;
      row.querySelector('.mesh-blob-y').value = meshState.points[index].y;
      row.querySelector('.mesh-blob-y-value').textContent = `${meshState.points[index].y}%`;
    }
  }
  function onUp() {
    handle.classList.remove('dragging');
    meshGuideV.classList.remove('visible');
    meshGuideH.classList.remove('visible');
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onUp);
  }
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onUp);
}

function renderMeshBlobsList() {
  if (typeof syncFxCard === 'function') syncFxCard('mesh');
  meshBlobsList.innerHTML = '';
  meshState.points.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'mesh-blob-row';
    row.innerHTML = `
      <input type="color" class="mesh-blob-color" value="${p.color}" aria-label="Blob color">
      <div class="mesh-blob-fields">
        <div class="mesh-blob-field">
          <span>X</span>
          <input type="range" class="mesh-blob-x" min="0" max="100" value="${p.x}">
          <span class="mesh-blob-x-value">${p.x}%</span>
        </div>
        <div class="mesh-blob-field">
          <span>Y</span>
          <input type="range" class="mesh-blob-y" min="0" max="100" value="${p.y}">
          <span class="mesh-blob-y-value">${p.y}%</span>
        </div>
        <div class="mesh-blob-field">
          <span>Size</span>
          <input type="range" class="mesh-blob-size" min="20" max="90" value="${p.size}">
          <span class="mesh-blob-size-value">${p.size}%</span>
        </div>
        <div class="mesh-blob-field">
          <span>Soft</span>
          <input type="range" class="mesh-blob-opacity" min="15" max="100" value="${Math.round((p.opacity ?? 1) * 100)}">
          <span class="mesh-blob-opacity-value">${Math.round((p.opacity ?? 1) * 100)}%</span>
        </div>
      </div>
      <button class="mesh-blob-remove" title="Remove blob" ${meshState.points.length <= 3 ? 'disabled' : ''}>✕</button>
    `;
    row.querySelector('.mesh-blob-color').addEventListener('input', (e) => {
      p.color = e.target.value;
      renderMeshPreview();
    });
    row.querySelector('.mesh-blob-x').addEventListener('input', (e) => {
      p.x = Number(e.target.value);
      row.querySelector('.mesh-blob-x-value').textContent = `${p.x}%`;
      renderMeshPreview();
    });
    row.querySelector('.mesh-blob-y').addEventListener('input', (e) => {
      p.y = Number(e.target.value);
      row.querySelector('.mesh-blob-y-value').textContent = `${p.y}%`;
      renderMeshPreview();
    });
    row.querySelector('.mesh-blob-size').addEventListener('input', (e) => {
      p.size = Number(e.target.value);
      row.querySelector('.mesh-blob-size-value').textContent = `${p.size}%`;
      renderMeshPreview();
    });
    row.querySelector('.mesh-blob-opacity').addEventListener('input', (e) => {
      p.opacity = Number(e.target.value) / 100;
      row.querySelector('.mesh-blob-opacity-value').textContent = `${e.target.value}%`;
      renderMeshPreview();
    });
    row.querySelector('.mesh-blob-remove').addEventListener('click', () => {
      if (meshState.points.length <= 3) return;
      meshState.points.splice(i, 1);
      renderMeshBlobsList();
      renderMeshPreview();
    });
    meshBlobsList.appendChild(row);
  });
  renderMeshDragHandles();
}

function renderMeshPresets() {
  meshPresetsGrid.innerHTML = '';
  MESH_PRESETS.forEach(preset => {
    const el = document.createElement('div');
    el.className = 'preset-swatch';
    el.title = preset.name;
    const layers = preset.points.map(p => `radial-gradient(circle at ${p.x}% ${p.y}%, ${p.color} 0%, transparent ${p.size}%)`).join(', ');
    el.style.backgroundColor = preset.baseColor;
    el.style.backgroundImage = layers;
    el.style.backgroundBlendMode = preset.blendMode;
    el.addEventListener('click', () => {
      meshState = {
        baseColor: preset.baseColor,
        blendMode: preset.blendMode,
        points: preset.points.map(p => ({ ...p })),
      };
      renderMeshBlobsList();
      renderMeshPreview();
      showToast(`Loaded "${preset.name}"`);
    });
    meshPresetsGrid.appendChild(el);
  });
  staggerIn(meshPresetsGrid);
}

function randomizeMesh() {
  meshState.baseColor = randomHex();
  meshState.points = randomMeshPoints(meshState.points.length || 5, meshState.family);
  applyBrandKitToMesh();
  renderMeshBlobsList();
  renderMeshPreview();
  quirkyBounce(document.querySelector('#panel-mesh .preview-frame'));
  pushRecentGenerated('mesh', `linear-gradient(135deg, ${meshState.points.map(p => p.color).join(', ')})`, meshState);
}

document.getElementById('btnAddBlob').addEventListener('click', () => {
  if (meshState.points.length >= 10) { showToast('Maximum 10 blobs'); return; }
  const baseHue = meshState.points.length ? hexToHsl(meshState.points[0].color).h : Math.random() * 360;
  meshState.points.push({
    x: Math.round(Math.random() * 100),
    y: Math.round(Math.random() * 100),
    size: 55,
    color: hslToHex(baseHue + (Math.random() - 0.5) * 160, 60, 55),
  });
  renderMeshBlobsList();
  renderMeshPreview();
});

meshBaseColorInput.addEventListener('input', () => {
  meshState.baseColor = meshBaseColorInput.value;
  renderMeshPreview();
});

meshBlendSelect.addEventListener('change', () => {
  meshState.blendMode = meshBlendSelect.value;
  renderMeshPreview();
});

const meshFamilySelect = document.getElementById('meshFamilySelect');
meshFamilySelect.addEventListener('change', () => {
  meshState.family = meshFamilySelect.value;
  meshState.points = randomMeshPoints(meshState.points.length || 5, meshState.family);
  renderMeshBlobsList();
  renderMeshPreview();
});

document.getElementById('btnRandomMesh').addEventListener('click', randomizeMesh);
document.getElementById('btnCopyMeshCss').addEventListener('click', () => copyText(meshCssOutput.textContent, 'CSS copied'));
meshCssOutput.addEventListener('click', () => copyText(meshCssOutput.textContent, 'CSS copied'));
document.getElementById('btnShareMesh').addEventListener('click', () => copyShareLink('mesh', meshState));

function hexToRgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

function drawMeshToCanvas(ctx, w, h, state) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = state.baseColor;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = MESH_COMPOSITE_MAP[state.blendMode] || 'source-over';
  state.points.forEach(p => {
    const cx = w * p.x / 100, cy = h * p.y / 100;
    const r = (p.size / 100) * Math.max(w, h) * 0.8;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, hexToRgba(p.color, p.opacity ?? 1));
    grad.addColorStop(1, hexToRgba(p.color, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.globalCompositeOperation = 'source-over';
}

document.getElementById('btnDownloadMeshPng').addEventListener('click', () => {
  const size = resolveExportSize(document.getElementById('meshResolutionSelect'));
  if (!size) return;
  const { w, h } = size;
  const canvas = document.getElementById('exportCanvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawMeshToCanvas(ctx, w, h, meshState);
  wpApplyEffects(ctx, w, h, meshState.fx, 0);
  drawWatermark(ctx, w, h);
  downloadCanvasPng(canvas, `mesh-${w}x${h}.png`);
  showToast('Mesh gradient PNG downloaded');
});

document.getElementById('btnCopyMeshImage').addEventListener('click', () => {
  const size = resolveExportSize(document.getElementById('meshResolutionSelect'));
  if (!size) return;
  const { w, h } = size;
  const canvas = document.getElementById('exportCanvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  drawMeshToCanvas(ctx, w, h, meshState);
  wpApplyEffects(ctx, w, h, meshState.fx, 0);
  drawWatermark(ctx, w, h);
  copyCanvasToClipboard(canvas);
});

/* One-click "promote" this mesh into Wallpaper Studio as a Flowing Mesh
   pattern — the base color becomes the background, the blob colors
   become the moving color set, so a design you like here doesn't have
   to be manually rebuilt swatch-by-swatch over there. */
document.getElementById('btnPromoteMeshToWallpaper').addEventListener('click', () => {
  const colors = [meshState.baseColor, ...meshState.points.map(p => p.color)].slice(0, 6);
  wallpaperState = normalizeWallpaperState(Object.assign({}, wallpaperState, { pattern: 'flowingMesh', colors, locked: colors.map(() => false) }));
  applyWallpaperStateToUI();
  setActiveTab('wallpaper');
  showToast('Mesh sent to Wallpaper Studio');
});

/* ==========================================================================
   WALLPAPER STUDIO
   The original ("Classic" and "Motion") pattern renderers. They keep their
   (ctx, w, h, t, colors, speed) signature; the newer styles and the style
   registry are further down (WP_STYLES).
   ========================================================================== */

function wpHexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const num = parseInt(full, 16) || 0;
  const r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

function wpDrawAuroraFlow(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#04070f';
  const bands = colors.length > 1 ? colors.slice(1) : colors;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  bands.forEach((color, i) => {
    const freq = 1.4 + i * 0.35;
    const amp = h * (0.06 + 0.02 * i);
    const yBase = h * (0.28 + (i / Math.max(1, bands.length - 1)) * 0.44);
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 1; x += Math.max(2, w / 720)) {
      const y = yBase + Math.sin((x / w) * Math.PI * freq + t * speed * 1.2 + i) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, yBase - amp, 0, h);
    grad.addColorStop(0, color);
    grad.addColorStop(1, wpHexToRgba(color, 0));
    ctx.fillStyle = grad;
    ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over';
}

function wpDrawRadialPulse(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#050505';
  const pulses = colors.length > 1 ? colors.slice(1) : colors;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  pulses.forEach((color, i) => {
    const n = pulses.length;
    const angle = (i / n) * Math.PI * 2 + t * speed * 0.15;
    const dist = Math.min(w, h) * 0.22;
    const cx = w / 2 + Math.cos(angle) * dist;
    const cy = h / 2 + Math.sin(angle) * dist;
    const pulse = 0.75 + 0.25 * Math.sin(t * speed * 2 + i * 1.7);
    const r = Math.max(w, h) * 0.4 * pulse;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, wpHexToRgba(color, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.globalCompositeOperation = 'source-over';
}

function wpDrawConicSpin(ctx, w, h, t, colors, speed) {
  const cx = w / 2, cy = h / 2;
  const list = colors.length ? colors : ['#6d5dfc', '#ff6b9d'];
  if (typeof ctx.createConicGradient === 'function') {
    const grad = ctx.createConicGradient(t * speed * 0.6, cx, cy);
    const looped = list.concat([list[0]]);
    looped.forEach((c, i) => grad.addColorStop(i / Math.max(1, looped.length - 1), c));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = list[0];
    ctx.fillRect(0, 0, w, h);
  }
}

function wpDrawWaveBands(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#0f1020';
  const bands = colors.length > 1 ? colors.slice(1) : colors;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  bands.forEach((color, i) => {
    const n = bands.length;
    const freq = 1 + i * 0.4;
    const amp = h * (0.05 + i * 0.015);
    const baseline = h * (0.35 + (i / Math.max(1, n - 1)) * 0.45);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, baseline);
    for (let x = 0; x <= w + 1; x += Math.max(2, w / 720)) {
      const y = baseline + Math.sin((x / w) * Math.PI * 2 * freq + t * speed * (0.6 + i * 0.2)) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, baseline);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
  });
}

/* Linear-interpolate two hex colors at t in [0, 1]. */
function wpLerpColor(hexA, hexB, t) {
  const a = hexA.replace('#', ''); const b = hexB.replace('#', '');
  const af = a.length === 3 ? a.split('').map(c => c + c).join('') : a;
  const bf = b.length === 3 ? b.split('').map(c => c + c).join('') : b;
  const an = parseInt(af, 16) || 0, bn = parseInt(bf, 16) || 0;
  const ar = (an >> 16) & 255, ag = (an >> 8) & 255, ab = an & 255;
  const br = (bn >> 16) & 255, bg = (bn >> 8) & 255, bb = bn & 255;
  const r = Math.round(ar + (br - ar) * t), g = Math.round(ag + (bg - ag) * t), bl = Math.round(ab + (bb - ab) * t);
  return 'rgb(' + r + ',' + g + ',' + bl + ')';
}

/* Drifting particles at three depth bands (parallax: farther = slower
   and dimmer). Positions come from a cheap per-index hash rather than
   Math.random(), so every star sits in a fixed spot and just drifts —
   no per-frame randomness, no state to keep between calls. */
function wpDrawStarfield(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#020208';
  const starColors = colors.length > 1 ? colors.slice(1) : ['#ffffff'];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const count = 160;
  for (let i = 0; i < count; i++) {
    const s1 = Math.sin(i * 12.9898) * 43758.5453; const rx = s1 - Math.floor(s1);
    const s2 = Math.sin(i * 78.233) * 12345.678; const ry = s2 - Math.floor(s2);
    const depth = 0.3 + (i % 5) / 5 * 0.7;
    const x = ((rx * w + t * speed * 14 * depth) % w + w) % w;
    const y = ry * h;
    const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(t * speed * 2 + i));
    const size = 0.6 + depth * 1.8;
    ctx.globalAlpha = twinkle * depth;
    ctx.fillStyle = starColors[i % starColors.length];
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* Classic sine-interference plasma, sampled on a coarse grid (not per
   pixel — a full-resolution per-pixel loop is too slow for a 60fps
   canvas) and filled as small rects, colored by walking wallpaperState's
   own color stops instead of a fixed rainbow LUT. */
function wpDrawPlasma(ctx, w, h, t, colors, speed) {
  const list = colors.length ? colors : ['#6d5dfc', '#ff6b9d', '#22d3c5'];
  // /85 here benchmarked at ~22fps-equivalent on a 1080x2280 canvas on
  // *desktop* Chromium (four Math.sin calls per cell, ~15k cells) —
  // real Android hardware would likely do worse. /30 keeps the same
  // interference-pattern look at a much cheaper cell count.
  const cell = Math.max(10, Math.round(Math.min(w, h) / 30));
  for (let y = 0; y < h; y += cell) {
    const ny = y / h;
    for (let x = 0; x < w; x += cell) {
      const nx = x / w;
      const v = Math.sin(nx * 10 + t * speed) + Math.sin(ny * 10 + t * speed * 0.8) +
        Math.sin((nx + ny) * 10 + t * speed * 1.3) + Math.sin(Math.sqrt(nx * nx + ny * ny) * 14 - t * speed * 1.6);
      const p = Math.max(0, Math.min(1, (v + 4) / 8));
      const idx = p * (list.length - 1);
      const i0 = Math.floor(idx), i1 = Math.min(list.length - 1, i0 + 1);
      ctx.fillStyle = wpLerpColor(list[i0], list[i1], idx - i0);
      ctx.fillRect(x, y, cell, cell);
    }
  }
}

/* Concentric rings expanding outward from a handful of centers, each
   ring fading as it grows — the "handful of centers" positions come
   from the same cheap deterministic hash as the starfield above. */
function wpDrawRipple(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#04101a';
  const ringColors = colors.length > 1 ? colors.slice(1) : colors;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  const maxR = Math.max(w, h) * 0.7;
  const ringGap = maxR / 6;
  ringColors.forEach((color, ci) => {
    const s1 = Math.sin(ci * 43.11) * 10000; const rx = s1 - Math.floor(s1);
    const s2 = Math.sin(ci * 71.77) * 10000; const ry = s2 - Math.floor(s2);
    const cx = w * (0.25 + rx * 0.5), cy = h * (0.25 + ry * 0.5);
    for (let ring = 0; ring < 6; ring++) {
      const phase = (t * speed * 0.6 + ring / 6 + ci * 0.15) % 1;
      const r = phase * maxR;
      ctx.globalAlpha = Math.max(0, (1 - phase) * 0.5);
      ctx.strokeStyle = color;
      ctx.lineWidth = ringGap * 0.35;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/* Voronoi cells: nearest-seed color per coarse grid cell (again a
   coarse grid rather than per pixel, for the same performance reason
   as the plasma pattern above). Seeds drift in slow small orbits so
   the cell boundaries shift gently instead of jumping. */
function wpDrawVoronoi(ctx, w, h, t, colors, speed) {
  const list = colors.length ? colors : ['#6d5dfc', '#ff6b9d', '#22d3c5'];
  const n = Math.min(7, Math.max(3, list.length));
  const seeds = [];
  for (let i = 0; i < n; i++) {
    const s1 = Math.sin(i * 91.345) * 10000; const rx = s1 - Math.floor(s1);
    const s2 = Math.sin(i * 37.719) * 10000; const ry = s2 - Math.floor(s2);
    const ang = t * speed * 0.15 + i;
    seeds.push({
      x: w * (0.15 + rx * 0.7 + Math.sin(ang) * 0.04),
      y: h * (0.15 + ry * 0.7 + Math.cos(ang * 1.3) * 0.04),
      color: list[i % list.length],
    });
  }
  // Benchmarked at ~73fps-equivalent on desktop Chromium with /60 (n
  // seed-distance checks per cell) — /28 gives real hardware more margin.
  const cell = Math.max(10, Math.round(Math.min(w, h) / 28));
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      let best = 0, bestD = Infinity;
      for (let i = 0; i < seeds.length; i++) {
        const dx = x - seeds[i].x, dy = y - seeds[i].y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
      ctx.fillStyle = seeds[best].color;
      ctx.fillRect(x, y, cell, cell);
    }
  }
}

/* Mirrored radial symmetry: clip one wedge, fill it with the same
   drifting-blob content flowingMesh uses, mirror alternating wedges,
   then repeat around the circle via ctx.rotate — draws the "kaleidoscope
   tube" once per wedge rather than computing reflected geometry by hand. */
function wpDrawKaleidoscope(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#050110';
  const list = colors.length > 1 ? colors.slice(1) : colors;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  const segments = 8;
  const wedgeAngle = (Math.PI * 2) / segments;
  const reach = Math.max(w, h);
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  for (let s = 0; s < segments; s++) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(s * wedgeAngle);
    if (s % 2 === 1) ctx.scale(1, -1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, reach, 0, wedgeAngle);
    ctx.closePath();
    ctx.clip();
    list.forEach((color, i) => {
      const r = reach * (0.18 + 0.12 * i + 0.05 * Math.sin(t * speed + i));
      const ang = t * speed * 0.4 + i;
      const bx = Math.cos(ang) * r * 0.5, by = Math.sin(ang) * r * 0.5;
      const grad = ctx.createRadialGradient(bx, by, 0, bx, by, r);
      grad.addColorStop(0, color);
      grad.addColorStop(1, wpHexToRgba(color, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(-reach, -reach, reach * 2, reach * 2);
    });
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'source-over';
}

/* "Clouds" via layered sine waves rather than true Perlin noise — value
   noise built from a fixed hash grid would need to be regenerated and
   stored to look continuous, which this can't do (see the wpMakeNoiseCanvas
   comment on why every wp* function stays state-free); layered sines are
   smooth and fully continuous in t on their own, so they drift for free. */
function wpDrawPerlinClouds(ctx, w, h, t, colors, speed) {
  const sky = colors[0] || '#0a1930';
  const cloud = colors.length > 1 ? colors[1] : '#ffffff';
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Benchmarked at ~29fps-equivalent on desktop Chromium with /70 (three
  // Math.sin/cos calls per cell) — /28 gives real hardware more margin.
  const cell = Math.max(10, Math.round(Math.min(w, h) / 28));
  ctx.fillStyle = cloud;
  for (let y = 0; y < h; y += cell) {
    const ny = y / h;
    for (let x = 0; x < w; x += cell) {
      const nx = x / w;
      const n1 = Math.sin(nx * 6 + t * speed * 0.15) * Math.cos(ny * 5 - t * speed * 0.1);
      const n2 = Math.sin((nx + ny) * 9 + t * speed * 0.25) * 0.5;
      const n3 = Math.sin(nx * 17 - ny * 13 + t * speed * 0.35) * 0.25;
      const v = (n1 + n2 + n3 + 1.75) / 3.5;
      const alpha = (v - 0.42) * 1.3;
      if (alpha > 0.02) {
        ctx.globalAlpha = Math.min(0.85, alpha);
        ctx.fillRect(x, y, cell, cell);
      }
    }
  }
  ctx.globalAlpha = 1;
}

/* Blobs that rise from the bottom, drift sideways, and sink back near
   the top in a slow loop — a lava lamp's vertical cycle, distinct from
   flowingMesh's circular drift. The blur is applied to a box around
   each blob rather than the full canvas (ctx.filter cost scales with
   the filtered area, and only a small region actually needs it). */
function wpDrawLavaLamp(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#0a0505';
  const blobs = colors.length > 1 ? colors.slice(1) : colors;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  blobs.forEach((color, i) => {
    const n = blobs.length;
    const cycle = (t * speed * 0.08 + i / n) % 1;
    const y = h * (1.1 - cycle * 1.2);
    const x = w * (0.2 + 0.6 * ((i * 0.53) % 1) + 0.08 * Math.sin(t * speed * 0.5 + i * 2));
    const r = Math.min(w, h) * (0.16 + 0.05 * Math.sin(t * speed + i));
    ctx.save();
    ctx.filter = 'blur(' + Math.round(Math.min(w, h) * 0.025) + 'px)';
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, wpHexToRgba(color, 0));
    ctx.fillStyle = grad;
    const pad = r * 2;
    ctx.fillRect(x - pad, y - pad, pad * 2, pad * 2);
    ctx.restore();
  });
  ctx.globalCompositeOperation = 'source-over';
}

/* Moiré interference: two full-height line grids, rotating slowly at
   different rates around the same center, screen-blended so their
   overlap produces the classic shifting interference bands. */
function wpDrawMoire(ctx, w, h, t, colors, speed) {
  const bg = colors[0] || '#050505';
  const lineA = colors.length > 1 ? colors[1] : '#ffffff';
  const lineB = colors.length > 2 ? colors[2] : (colors[1] || '#ffffff');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  const diag = Math.sqrt(w * w + h * h);
  const spacing = Math.max(6, Math.round(Math.min(w, h) / 40));

  function drawGrid(angle, spacingMul, color, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.4;
    const sp = spacing * spacingMul;
    for (let x = -diag; x <= diag; x += sp) {
      ctx.beginPath();
      ctx.moveTo(x, -diag);
      ctx.lineTo(x, diag);
      ctx.stroke();
    }
    ctx.restore();
  }
  // A bigger angle delta (and a slightly different spacing) between the
  // two grids than a first pass used — near-identical grids barely beat
  // against each other at all; this is tuned to actually read as
  // interference bands rather than a single set of parallel lines.
  ctx.globalCompositeOperation = wpGlowOp(colors[0]);
  drawGrid(t * speed * 0.1, 1, lineA, 0.75);
  drawGrid(-t * speed * 0.13 + 0.5, 1.15, lineB, 0.75);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/* ==========================================================================
   Shared canvas effects — wallpaper, gradient and mesh
   ----------------------------------------------------------------
   Nothing here uses ctx.filter: Safari (so every iPad/iPhone) ignores it,
   which is why blurs and glows used to come out wrong or not at all on
   iPad. Blur is a downscale-then-upscale through a reusable offscreen
   buffer instead, which is also far cheaper per frame.
   ========================================================================== */

/* Reusable offscreen canvases, keyed by purpose, so a 60fps preview isn't
   allocating a fresh full-size canvas every frame. */
const WP_BUFS = {};
function wpBuf(name, w, h) {
  let c = WP_BUFS[name];
  if (!c) c = WP_BUFS[name] = document.createElement('canvas');
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
}
function wpCopyOf(name, src, w, h) {
  const c = wpBuf(name, w, h);
  const cx = c.getContext('2d');
  cx.globalCompositeOperation = 'copy';
  cx.drawImage(src, 0, 0, w, h);
  cx.globalCompositeOperation = 'source-over';
  return c;
}
/* Gaussian-ish blur: shrink by a factor tied to the radius, then scale
   back up with smoothing. radiusFrac is a fraction of the short side. */
function wpBlurred(name, src, w, h, radiusFrac) {
  const f = Math.max(2, Math.round(Math.min(w, h) * radiusFrac));
  const sw = Math.max(1, Math.round(w / f)), sh = Math.max(1, Math.round(h / f));
  const small = wpBuf(name + ':s', sw, sh);
  const sc = small.getContext('2d');
  sc.imageSmoothingEnabled = true;
  sc.imageSmoothingQuality = 'high';
  sc.globalCompositeOperation = 'copy';
  sc.drawImage(src, 0, 0, sw, sh);
  const out = wpBuf(name + ':o', w, h);
  const oc = out.getContext('2d');
  oc.imageSmoothingEnabled = true;
  oc.imageSmoothingQuality = 'high';
  oc.globalCompositeOperation = 'copy';
  oc.drawImage(small, 0, 0, w, h);
  return out;
}
/* drawImage with the source rectangle clamped to the image — older
   Safari draws nothing at all when any part of the source rect falls
   outside the image, instead of clipping like the spec says. */
function wpDrawSub(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh) {
  const iw = img.width, ih = img.height;
  const kx = dw / sw, ky = dh / sh;
  if (sx < 0) { dx -= sx * kx; dw += sx * kx; sw += sx; sx = 0; }
  if (sy < 0) { dy -= sy * ky; dh += sy * ky; sh += sy; sy = 0; }
  if (sx + sw > iw) { const o = sx + sw - iw; sw -= o; dw -= o * kx; }
  if (sy + sh > ih) { const o = sy + sh - ih; sh -= o; dh -= o * ky; }
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}
function wpRoundRect(ctx, x, y, w, h, r) {
  w = Math.max(0, w); h = Math.max(0, h);
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* Film grain from four pre-made noise tiles cycled over time (so grain
   shimmers like film in a live wallpaper), scaled up on large canvases
   so the grain stays visible instead of dissolving at 3× pixel ratio. */
let WP_NOISE_TILES = null;
function wpMakeNoiseCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const nctx = c.getContext('2d');
  const imgData = nctx.createImageData(size, size);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = Math.random() * 255;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
  }
  nctx.putImageData(imgData, 0, 0);
  return c;
}
function wpGrain(ctx, w, h, amount, t) {
  if (!(amount > 0)) return;
  if (!WP_NOISE_TILES) WP_NOISE_TILES = [0, 1, 2, 3].map(() => wpMakeNoiseCanvas(160));
  // t can be negative (the seamless-loop crossfade renders frames from
  // just before the start), so wrap the index into 0–3 either way.
  const frame = Number.isFinite(t) ? Math.floor(t * 12) : 0;
  const tile = WP_NOISE_TILES[((frame % 4) + 4) % 4];
  const pattern = ctx.createPattern(tile, 'repeat');
  const scale = Math.max(1, Math.min(w, h) / 700);
  if (scale > 1 && pattern.setTransform && typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix().scale(scale));
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(0.7, amount);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
function wpVignette(ctx, w, h, amount) {
  if (!(amount > 0)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const r = Math.max(w, h) * 0.75;
  const grad = ctx.createRadialGradient(w / 2, h / 2, r * (1 - amount * 0.55), w / 2, h / 2, r);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, amount)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
function wpGlow(ctx, w, h, amount) {
  if (!(amount > 0)) return;
  const b = wpBlurred('glow', ctx.canvas, w, h, 0.02 + 0.04 * amount);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = Math.min(1, amount);
  ctx.drawImage(b, 0, 0, w, h);
  ctx.restore();
}

/* ---- glass: frosted panes, fluted/reeded, liquid drops ----
   Each works on whatever is already on ctx (it copies it first), so the
   same functions serve as wallpaper styles (over a moving color field)
   and as effects over a gradient or mesh. p holds 0–1 knobs. */
/* ---- scene objects ----
   Panes, drops, orbs, color blobs, ink clouds, bokeh and sparkles are all
   "objects": {kind, x, y (0–1 of the canvas), s (size), ar (panes:
   height/width), r (rotation), c (palette index), ph/sp (drift phase and
   speed), pin}. By default a style generates them from its seed; once you
   move one in the editor, that kind's list is stored in the wallpaper
   state and drawn from there. Unpinned objects drift near their spot;
   pinned ones stay exactly where they were put. */
const WP_OBJ_KINDS = {
  pane:    { label: 'Glass pane',  amp: 0.03, fx: 0.21, fy: 0.17, base: 'min', shape: 'rect' },
  fxpane:  { label: 'Glass pane',  amp: 0.03, fx: 0.21, fy: 0.17, base: 'min', shape: 'rect' },
  drop:    { label: 'Bubble',      amp: 0.08, fx: 0.21, fy: 0.17, base: 'min', shape: 'circle' },
  fxdrop:  { label: 'Bubble',      amp: 0.08, fx: 0.21, fy: 0.17, base: 'min', shape: 'circle' },
  orb:     { label: 'Orb',         amp: 0.08, fx: 0.12, fy: 0.1,  base: 'min', shape: 'circle' },
  blob:    { label: 'Color blob',  amp: 0.3,  fx: 0.6,  fy: 0.5,  base: 'max', shape: 'circle' },
  cloud:   { label: 'Ink cloud',   amp: 0.14, fx: 0.07, fy: 0.06, base: 'min', shape: 'circle' },
  bokeh:   { label: 'Bokeh light', amp: 0.04, fx: 0.15, fy: 0.12, base: 'min', shape: 'circle' },
  sparkle: { label: 'Sparkle',     amp: 0.01, fx: 0.3,  fy: 0.25, base: 'min', shape: 'circle' },
};
let wpFreezeObjects = false; // the editor draws objects exactly on their anchors
function wpObjBase(o, w, h) { return (WP_OBJ_KINDS[o.kind] || {}).base === 'max' ? Math.max(w, h) : Math.min(w, h); }
function wpObjAt(o, T, w, h) {
  const k = WP_OBJ_KINDS[o.kind] || WP_OBJ_KINDS.drop;
  if (o.pin || wpFreezeObjects) return { x: o.x * w, y: o.y * h };
  const ph = o.ph || 0, sp = o.sp || 1;
  return {
    x: (o.x + k.amp * Math.sin(T * k.fx * sp + ph)) * w,
    y: (o.y + k.amp * Math.cos(T * k.fy * sp + ph * 1.3)) * h,
  };
}
/* Seeded generators — the same seed always gives the same layout, so the
   editor can take over exactly the objects already on screen. */
const WP_OBJ_GEN = {
  pane: (i, rnd, o) => ({ s: (0.32 + 0.4 * o.size) * (0.7 + 0.6 * rnd(i * 7 + 1)), ar: 0.6 + 0.9 * rnd(i * 7 + 2), x: 0.12 + 0.76 * rnd(i * 7 + 3), y: 0.1 + 0.8 * rnd(i * 7 + 4), r: (rnd(i * 7 + 5) - 0.5) * 0.7 }),
  drop: (i, rnd, o) => ({ s: (0.05 + 0.13 * o.size) * (0.55 + 0.9 * rnd(i * 5 + 1)), x: 0.08 + 0.84 * rnd(i * 5 + 2), y: 0.08 + 0.84 * rnd(i * 5 + 3) }),
  orb: (i, rnd, o) => ({ s: (0.04 + 0.14 * o.size) * (0.45 + rnd(i * 4 + 1)), x: 0.1 + 0.8 * rnd(i * 4 + 2), y: 0.1 + 0.8 * rnd(i * 4 + 3), c: i }),
  blob: (i, rnd, o) => ({ s: (0.28 + 0.2 * o.size) * (0.85 + 0.3 * rnd(i * 3 + 1)), x: 0.5 + (rnd(i * 3 + 2) - 0.5) * 0.25, y: 0.5 + (rnd(i * 3 + 3) - 0.5) * 0.25, c: i }),
  cloud: (i, rnd, o) => ({ s: (0.05 + 0.2 * o.size) * (0.5 + rnd(i * 6 + 3)), x: 0.5 + (rnd(i * 6 + 8) - 0.5) * 0.7, y: 0.5 + (rnd(i * 6 + 9) - 0.5) * 0.7, r: rnd(i * 6 + 1) * 6.283, c: i }),
  bokeh: (i, rnd, o) => ({ s: (0.025 + 0.1 * o.size) * (0.4 + rnd(i * 5 + 1)), x: rnd(i * 5 + 2), y: rnd(i * 5 + 3), c: i }),
  sparkle: (i, rnd, o) => ({ s: (0.02 + 0.06 * o.size) * (0.35 + rnd(i * 5 + 1)), x: 0.05 + 0.9 * rnd(i * 5 + 2), y: 0.05 + 0.9 * rnd(i * 5 + 3) }),
};
WP_OBJ_GEN.fxpane = WP_OBJ_GEN.pane;
WP_OBJ_GEN.fxdrop = WP_OBJ_GEN.drop;
function wpGenObjects(kind, n, size, seed) {
  const rnd = wpHashFn(String(seed || 'gradii') + ':' + kind);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(Object.assign({ kind, ph: rnd(i * 13 + 90) * 6.283, sp: 0.6 + 0.8 * rnd(i * 13 + 91), pin: false, r: 0, ar: 1, c: i }, WP_OBJ_GEN[kind](i, rnd, { size })));
  }
  return out;
}
/* The objects of one kind to draw: the stored (edited) list if there is
   one, otherwise the seeded default. */
function wpObjects(env, kind, n, size) {
  const stored = env && env.objects && env.objects[kind];
  return Array.isArray(stored) ? stored : wpGenObjects(kind, n, size, env && env.seed);
}

/* ---- glass ---- */
function wpIsLightHex(hex) {
  const { r, g, b } = hexToRgb(hex || '#000000');
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6;
}
/* Frosted panes: soft shadow, frosted (blurred + slightly refracted)
   inside, a diagonal sheen, fine frost grain, and a bevel that's bright
   on the lit top-left edge and darker on the bottom-right. */
function wpDrawPanes(ctx, w, h, T, objs, soft, amount) {
  if (!objs.length) return;
  const m = Math.min(w, h);
  const base = wpCopyOf('panes', ctx.canvas, w, h);
  const blurred = wpBlurred('panesBlur', base, w, h, 0.012 + 0.045 * soft);
  objs.forEach(o => {
    const { x: cx, y: cy } = wpObjAt(o, T, w, h);
    const pw = o.s * m, ph = pw * (o.ar || 1);
    const rot = (o.r || 0) + (o.pin || wpFreezeObjects ? 0 : Math.sin(T * 0.1 + (o.ph || 0)) * 0.04);
    const r = Math.min(pw, ph) * 0.14;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.shadowColor = `rgba(0,0,0,${0.14 + 0.14 * amount})`;
    ctx.shadowBlur = m * 0.06;
    ctx.shadowOffsetY = m * 0.022;
    wpRoundRect(ctx, -pw / 2, -ph / 2, pw, ph, r);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0, w, h);
    ctx.globalAlpha = 0.65 + 0.35 * amount;
    ctx.drawImage(blurred, -m * 0.012, -m * 0.008, w, h);
    ctx.globalAlpha = 1;
    wpGrain(ctx, w, h, 0.1 + 0.08 * amount, 0);
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    const sheen = ctx.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
    sheen.addColorStop(0, `rgba(255,255,255,${0.1 + 0.16 * amount})`);
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(0.55, 'rgba(255,255,255,0.07)');
    sheen.addColorStop(1, 'rgba(255,255,255,0.1)');
    ctx.fillStyle = sheen;
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.restore();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    wpRoundRect(ctx, -pw / 2, -ph / 2, pw, ph, r);
    const bevel = ctx.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
    bevel.addColorStop(0, 'rgba(255,255,255,0.85)');
    bevel.addColorStop(0.3, 'rgba(255,255,255,0.18)');
    bevel.addColorStop(0.7, 'rgba(255,255,255,0.06)');
    bevel.addColorStop(1, 'rgba(0,0,0,0.2)');
    ctx.strokeStyle = bevel;
    ctx.lineWidth = Math.max(1, m * 0.0035);
    ctx.stroke();
    const inset = Math.max(1.5, m * 0.004);
    if (pw > inset * 4 && ph > inset * 4) {
      wpRoundRect(ctx, -pw / 2 + inset, -ph / 2 + inset, pw - inset * 2, ph - inset * 2, Math.max(0, r - inset));
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = Math.max(1, m * 0.0015);
      ctx.stroke();
    }
    ctx.restore();
  });
}
function wpFlutedGlass(ctx, w, h, size, depth, amount) {
  const base = wpCopyOf('fluted', ctx.canvas, w, h);
  const rw = Math.max(4, w * (0.02 + 0.07 * size));
  const squeeze = 1.5 + 2.5 * depth;
  ctx.save();
  for (let x = 0; x < w; x += rw) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, rw + 0.5, h);
    ctx.clip();
    ctx.translate(x + rw, 0);
    ctx.scale(-1, 1);
    const sx = x + rw / 2 - (rw * squeeze) / 2;
    ctx.globalAlpha = 0.55 + 0.45 * amount;
    wpDrawSub(ctx, base, sx, 0, rw * squeeze, h, 0, 0, rw, h);
    ctx.restore();
    const g = ctx.createLinearGradient(x, 0, x + rw, 0);
    g.addColorStop(0, `rgba(0,0,0,${0.18 * amount})`);
    g.addColorStop(0.22, `rgba(255,255,255,${0.2 * amount})`);
    g.addColorStop(0.32, `rgba(255,255,255,${0.06 * amount})`);
    g.addColorStop(0.6, 'rgba(255,255,255,0)');
    g.addColorStop(1, `rgba(0,0,0,${0.14 * amount})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rw + 0.5, h);
  }
  ctx.restore();
}
/* Glass bubbles: magnified view through the bubble, a darker inner edge,
   a bright caustic where light focuses at the bottom, a crisp specular
   highlight top-left and a thin rim with a faint color fringe. */
function wpDrawDrops(ctx, w, h, T, objs, depth, amount) {
  if (!objs.length) return;
  const m = Math.min(w, h);
  const base = wpCopyOf('drops', ctx.canvas, w, h);
  const k = 1.3 + 0.6 * depth;
  objs.forEach(o => {
    const r = o.s * m;
    const { x: cx, y: cy } = wpObjAt(o, T, w, h);
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${0.12 + 0.16 * amount})`;
    ctx.shadowBlur = r * 0.45;
    ctx.shadowOffsetY = r * 0.16;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ctx.drawImage(base, 0, 0, w, h);
    wpDrawSub(ctx, base, cx - r / k, cy - r / k, (2 * r) / k, (2 * r) / k, cx - r, cy - r, 2 * r, 2 * r);
    const edge = ctx.createRadialGradient(cx, cy - r * 0.1, r * 0.5, cx, cy, r);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(0.85, `rgba(0,0,0,${0.12 * amount})`);
    edge.addColorStop(1, `rgba(0,0,0,${0.32 * amount})`);
    ctx.fillStyle = edge;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.globalCompositeOperation = 'screen';
    const caustic = ctx.createRadialGradient(cx, cy + r * 0.55, 0, cx, cy + r * 0.55, r * 0.5);
    caustic.addColorStop(0, `rgba(255,255,255,${0.35 * amount})`);
    caustic.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = caustic;
    ctx.fillRect(cx - r, cy, 2 * r, r);
    ctx.restore();
    // specular highlight: a soft glow plus a crisp crescent
    const hx = cx - r * 0.36, hy = cy - r * 0.42;
    const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 0.55);
    glow.addColorStop(0, `rgba(255,255,255,${0.35 + 0.3 * amount})`);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(-0.7);
    ctx.fillStyle = `rgba(255,255,255,${0.55 + 0.35 * amount})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.2, r * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = Math.max(1, m * 0.0025);
    ctx.strokeStyle = `rgba(255,255,255,${0.25 + 0.3 * amount})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r - ctx.lineWidth / 2, Math.PI * 0.9, Math.PI * 1.9);
    ctx.stroke();
    ctx.strokeStyle = `rgba(120,200,255,${0.12 * amount})`;
    ctx.beginPath();
    ctx.arc(cx + 1, cy + 1, r - ctx.lineWidth, Math.PI * 0.1, Math.PI * 0.9);
    ctx.stroke();
  });
}

/* ---- add-on effects ---- */
function wpRainOnGlass(ctx, w, h, t, amount, seed) {
  const m = Math.min(w, h);
  const rnd = wpHashFn(String(seed || 'rain') + ':rain');
  const base = wpCopyOf('rain', ctx.canvas, w, h);
  const fog = wpBlurred('rainFog', base, w, h, 0.015 + 0.03 * amount);
  ctx.save();
  ctx.globalAlpha = 0.45 + 0.5 * amount;
  ctx.drawImage(fog, 0, 0, w, h);
  ctx.restore();
  const n = Math.round(30 + amount * 170);
  for (let i = 0; i < n; i++) {
    const q = rnd(i * 5 + 1);
    const r = m * (0.004 + 0.03 * q * q * q) * (0.8 + 0.5 * amount);
    const x = rnd(i * 5 + 2) * w;
    const sliding = r > m * 0.01;
    const y = ((rnd(i * 5 + 3) * (h + 4 * r)) + (sliding ? t * m * 0.04 * (0.5 + rnd(i * 5 + 4)) : 0)) % (h + 4 * r) - 2 * r;
    if (sliding) {
      // the clear trail a sliding drop wipes through the fog
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - r * 0.45, y - r * 14, r * 0.9, r * 14);
      ctx.clip();
      ctx.globalAlpha = 0.7;
      ctx.drawImage(base, 0, 0, w, h);
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 1.15, 0, 0, Math.PI * 2);
    ctx.clip();
    // water drops act as tiny lenses and flip what's behind them
    ctx.translate(x, y);
    ctx.scale(-1, -1);
    wpDrawSub(ctx, base, x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4, -r, -r * 1.15, r * 2, r * 2.3);
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.32)';
    ctx.lineWidth = Math.max(0.8, r * 0.2);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 1.15, 0, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.arc(x - r * 0.35, y - r * 0.45, Math.max(0.6, r * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
}
function wpBokeh(ctx, w, h, t, objs, colors, intensity) {
  if (!objs.length) return;
  const m = Math.min(w, h);
  const fg = colors && colors.length > 1 ? colors.slice(1) : (colors || ['#ffffff']);
  const light = colors && wpIsLightHex(colors[0]);
  ctx.save();
  ctx.globalCompositeOperation = light ? 'soft-light' : 'screen';
  objs.forEach((o, i) => {
    const r = o.s * m;
    const { x, y } = wpObjAt(o, t, w, h);
    const c = wpShade(fg[(o.c ?? i) % fg.length], 0.28);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, wpHexToRgba(c, 0.3 * intensity));
    g.addColorStop(0.72, wpHexToRgba(c, 0.42 * intensity));
    g.addColorStop(0.9, wpHexToRgba(c, 0.7 * intensity));
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}
function wpSparkles(ctx, w, h, t, objs, intensity) {
  if (!objs.length) return;
  const m = Math.min(w, h);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  objs.forEach((o) => {
    const s = o.s * m;
    const { x, y } = wpObjAt(o, t, w, h);
    const tw = o.pin || wpFreezeObjects ? 1 : 0.35 + 0.65 * Math.abs(Math.sin(t * 1.6 * (o.sp || 1) + (o.ph || 0)));
    const a = intensity * tw;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, s * 0.7);
    glow.addColorStop(0, `rgba(255,255,255,${0.75 * a})`);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - s, y - s, s * 2, s * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.95 * a})`;
    [[s, s * 0.07], [s * 0.07, s]].forEach(([rx, ry]) => {
      ctx.beginPath();
      ctx.moveTo(x - rx, y); ctx.quadraticCurveTo(x, y, x, y - ry);
      ctx.quadraticCurveTo(x, y, x + rx, y); ctx.quadraticCurveTo(x, y, x, y + ry);
      ctx.quadraticCurveTo(x, y, x - rx, y);
      ctx.fill();
    });
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = `rgba(255,255,255,${0.5 * a})`;
    ctx.fillRect(-s * 0.45, -s * 0.02, s * 0.9, s * 0.04);
    ctx.fillRect(-s * 0.02, -s * 0.45, s * 0.04, s * 0.9);
    ctx.restore();
  });
  ctx.restore();
}
function wpLightLeak(ctx, w, h, t, amount) {
  const M = Math.max(w, h);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = Math.min(1, amount);
  [['#ff5a1f', 0, 0.12, 0.75], ['#ff2d6f', 1, 0.88, 0.6], ['#ffd166', 0.02, 0.92, 0.5], ['#ffb38a', 0.95, 0.1, 0.35]].forEach(([c, ex, ey, rad], i) => {
    const x = ex * w + Math.sin(t * 0.13 + i * 2) * w * 0.06;
    const y = ey * h + Math.cos(t * 0.11 + i) * h * 0.06;
    const g = ctx.createRadialGradient(x, y, 0, x, y, M * rad);
    g.addColorStop(0, wpHexToRgba(c, 1));
    g.addColorStop(0.35, wpHexToRgba(c, 0.55));
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.restore();
}
function wpLensFlare(ctx, w, h, t, amount) {
  const m = Math.min(w, h);
  const sx = w * (0.78 + 0.03 * Math.sin(t * 0.2)), sy = h * (0.18 + 0.02 * Math.cos(t * 0.17));
  const cx = w / 2, cy = h / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = Math.min(1, amount);
  const core = ctx.createRadialGradient(sx, sy, 0, sx, sy, m * 0.22);
  core.addColorStop(0, 'rgba(255,255,255,0.95)');
  core.addColorStop(0.12, 'rgba(255,240,210,0.6)');
  core.addColorStop(1, 'rgba(255,200,150,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, w, h);
  // anamorphic streak
  const streak = ctx.createLinearGradient(sx - w * 0.6, sy, sx + w * 0.6, sy);
  streak.addColorStop(0, 'rgba(140,190,255,0)');
  streak.addColorStop(0.5, 'rgba(200,225,255,0.55)');
  streak.addColorStop(1, 'rgba(140,190,255,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(0, sy - m * 0.004, w, m * 0.008);
  // starburst rays
  ctx.strokeStyle = 'rgba(255,245,230,0.35)';
  ctx.lineWidth = Math.max(1, m * 0.002);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + t * 0.05;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(a) * m * 0.16, sy + Math.sin(a) * m * 0.16);
    ctx.stroke();
  }
  // ghosts along the line through the center
  [[0.35, 0.05, 'rgba(120,255,200,0.16)'], [0.7, 0.025, 'rgba(255,160,90,0.22)'], [1.25, 0.09, 'rgba(120,150,255,0.12)'], [1.6, 0.035, 'rgba(255,110,190,0.18)'], [1.9, 0.14, 'rgba(255,230,140,0.07)']].forEach(([f, rad, col]) => {
    const gx = sx + (cx - sx) * f, gy = sy + (cy - sy) * f;
    const g = ctx.createRadialGradient(gx, gy, m * rad * 0.6, gx, gy, m * rad);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(gx, gy, m * rad, 0, Math.PI * 2);
    ctx.fill();
  });
  const halo = ctx.createRadialGradient(sx, sy, m * 0.3, sx, sy, m * 0.34);
  halo.addColorStop(0, 'rgba(255,255,255,0)');
  halo.addColorStop(0.5, 'rgba(200,220,255,0.12)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
/* Texture tiles, generated once. */
const WP_TEXTURE_TILES = {};
function wpTextureTile(kind) {
  if (WP_TEXTURE_TILES[kind]) return WP_TEXTURE_TILES[kind];
  const size = kind === 'scanlines' ? 4 : kind === 'halftone' ? 12 : 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const x = c.getContext('2d');
  if (kind === 'paper') {
    const img = x.createImageData(size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 190 + Math.random() * 65;
      img.data[i] = v; img.data[i + 1] = v - 2; img.data[i + 2] = v - 8; img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    x.globalAlpha = 0.25;
    x.strokeStyle = '#8a7f70';
    for (let f = 0; f < 60; f++) {
      x.lineWidth = 0.4 + Math.random() * 0.6;
      x.beginPath();
      const px = Math.random() * size, py = Math.random() * size, a = Math.random() * 6.28, L = 6 + Math.random() * 22;
      x.moveTo(px, py);
      x.quadraticCurveTo(px + Math.cos(a) * L * 0.5 + 3, py + Math.sin(a) * L * 0.5, px + Math.cos(a) * L, py + Math.sin(a) * L);
      x.stroke();
    }
  } else if (kind === 'halftone') {
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, size, size);
    x.fillStyle = '#000000';
    x.beginPath(); x.arc(size / 2, size / 2, size * 0.28, 0, 6.283); x.fill();
  } else if (kind === 'scanlines') {
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, size, size);
    x.fillStyle = '#000000';
    x.fillRect(0, 0, size, 1);
  }
  return (WP_TEXTURE_TILES[kind] = c);
}
function wpTexture(ctx, w, h, t, kind, amount) {
  if (!kind || kind === 'none' || !(amount > 0)) return;
  const m = Math.min(w, h);
  ctx.save();
  if (kind === 'holo') {
    const a = t * 0.15;
    const L = Math.hypot(w, h) / 2;
    const g = ctx.createLinearGradient(w / 2 - Math.cos(a) * L, h / 2 - Math.sin(a) * L, w / 2 + Math.cos(a) * L, h / 2 + Math.sin(a) * L);
    for (let s = 0; s <= 8; s++) g.addColorStop(s / 8, `hsl(${(s * 45 + t * 30) % 360}, 95%, 65%)`);
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = 0.85 * amount;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else {
    const tile = wpTextureTile(kind);
    const pattern = ctx.createPattern(tile, 'repeat');
    const scale = kind === 'paper' ? Math.max(1, m / 900) : kind === 'halftone' ? Math.max(0.5, m / 700) : Math.max(1, m / 500);
    if (pattern.setTransform && typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix().scale(scale));
    ctx.globalCompositeOperation = kind === 'halftone' ? 'soft-light' : 'multiply';
    ctx.globalAlpha = Math.min(1, (kind === 'scanlines' ? 0.6 : kind === 'halftone' ? 1 : 1.2) * amount);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

/* ---- Light: god rays from above, or a drifting spotlight ----
   Rays are drawn into a small buffer and scaled up, which softens them
   without ctx.filter (ignored by Safari). Light backgrounds use soft-light
   so the beams tint instead of washing the image out to white. */
function wpLightRays(ctx, w, h, t, kind, amount, angle, colors) {
  if (kind === 'spot') {
    const m = Math.max(w, h);
    const x = w * (0.5 + 0.28 * Math.sin(t * 0.21)), y = h * (0.42 + 0.2 * Math.cos(t * 0.17));
    const g = ctx.createRadialGradient(x, y, m * 0.04, x, y, m * (0.32 + 0.25 * (1 - amount)));
    g.addColorStop(0, 'rgba(0,0,0,0)');
    const lightBg = colors && wpIsLightHex(colors[0]);
    g.addColorStop(1, `rgba(0,0,0,${lightBg ? 0.12 + 0.25 * amount : 0.35 + 0.5 * amount})`);
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'soft-light';
    const hl = ctx.createRadialGradient(x, y, 0, x, y, m * 0.3);
    hl.addColorStop(0, `rgba(255,255,255,${0.55 * amount})`);
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    return;
  }
  const sw = Math.max(8, Math.round(w / 4)), sh = Math.max(8, Math.round(h / 4));
  const buf = wpBuf('fx:rays', sw, sh);
  const b = buf.getContext('2d');
  b.globalCompositeOperation = 'source-over';
  b.clearRect(0, 0, sw, sh);
  const sx = sw * (0.15 + 0.7 * angle), sy = -sh * 0.12;
  const len = Math.hypot(sw, sh) * 1.25;
  /* warm-white light, nudged a quarter of the way toward the palette */
  const fgc = colors && colors.length > 1 ? hexToRgb(wpFg(colors)[wpFg(colors).length - 1]) : { r: 255, g: 255, b: 255 };
  const tint = '#' + [fgc.r, fgc.g, fgc.b].map(v => Math.round(255 + (v - 255) * 0.25).toString(16).padStart(2, '0')).join('');
  const n = 9;
  for (let i = 0; i < n; i++) {
    const base = Math.PI / 2 + (i / (n - 1) - 0.5) * 1.25 + (0.5 - angle) * 0.5;
    const a = base + 0.05 * Math.sin(t * (0.18 + i * 0.03) + i * 1.7);
    const spread = 0.025 + 0.035 * Math.abs(Math.sin(i * 2.3 + 0.4));
    const strength = (0.35 + 0.65 * Math.abs(Math.sin(t * 0.25 + i * 1.3))) * (0.45 + 0.55 * amount);
    /* three nested wedges = a beam with a soft edge instead of a hard one */
    [[1, 0.4], [1.9, 0.22], [3, 0.12]].forEach(([wide, k]) => {
      const g = b.createRadialGradient(sx, sy, 0, sx, sy, len);
      g.addColorStop(0, wpHexToRgba(tint, k * strength));
      g.addColorStop(0.5, wpHexToRgba(tint, k * 0.35 * strength));
      g.addColorStop(1, wpHexToRgba(tint, 0));
      b.fillStyle = g;
      b.beginPath();
      b.moveTo(sx, sy);
      b.lineTo(sx + Math.cos(a - spread * wide) * len, sy + Math.sin(a - spread * wide) * len);
      b.lineTo(sx + Math.cos(a + spread * wide) * len, sy + Math.sin(a + spread * wide) * len);
      b.closePath();
      b.fill();
    });
  }
  ctx.save();
  const soft = wpBlurred('fx:raysblur', buf, sw, sh, 0.03);
  ctx.globalAlpha = Math.min(1, 0.35 + 0.65 * amount);
  if (colors && wpIsLightHex(colors[0])) {
    /* on light grounds additive light vanishes; overlay twice lifts the
       colored areas into visible beams instead */
    ctx.globalCompositeOperation = 'overlay';
    ctx.drawImage(soft, 0, 0, w, h);
    ctx.drawImage(soft, 0, 0, w, h);
  } else {
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(soft, 0, 0, w, h);
  }
  ctx.restore();
}

/* ---- Particles: snow, dust motes, confetti, embers ----
   Each particle is a pure function of (seed, index, t), so any frame of
   the live video can be redrawn exactly. */
function wpParticles(ctx, w, h, t, kind, amount, size, env) {
  const rnd = wpHashFn(((env && env.seed) || 'p') + ':' + kind);
  const n = Math.round(10 + amount * (kind === 'confetti' ? 90 : 160));
  const m = Math.min(w, h);
  const pal = wpFg((env && env.colors) || ['#000', '#ff6b9d', '#6d5dfc', '#ffd166']);
  ctx.save();
  for (let i = 0; i < n; i++) {
    const r1 = rnd(i * 7 + 1), r2 = rnd(i * 7 + 2), r3 = rnd(i * 7 + 3), r4 = rnd(i * 7 + 4);
    const depth = 0.35 + 0.65 * r3;
    const s = m * (0.003 + 0.012 * size) * (0.5 + depth);
    if (kind === 'snow') {
      const y = ((r2 + t * 0.045 * depth) % 1) * (h + 4 * s) - 2 * s;
      const x = r1 * w + Math.sin(t * 0.6 * depth + r4 * 6.28) * m * 0.03;
      ctx.globalAlpha = 0.45 + 0.5 * depth;
      const g = ctx.createRadialGradient(x, y, 0, x, y, s * 1.6);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - s * 2, y - s * 2, s * 4, s * 4);
    } else if (kind === 'dust') {
      const x = (r1 + 0.02 * Math.sin(t * 0.13 + r4 * 6.28)) * w;
      const y = ((r2 - t * 0.006 * depth) % 1 + 1) % 1 * h;
      const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * (0.5 + r4) + r1 * 9));
      const lightBg = env && env.colors && wpIsLightHex(env.colors[0]);
      ctx.globalCompositeOperation = lightBg ? 'multiply' : 'screen';
      ctx.globalAlpha = (lightBg ? 0.35 : 0.6) * tw * depth;
      ctx.fillStyle = lightBg ? '#8a7350' : '#fff6e0';
      ctx.beginPath();
      ctx.arc(x, y, s * 0.75, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'embers') {
      const y = h - ((r2 + t * 0.05 * depth) % 1) * (h + 4 * s) + 2 * s;
      const x = r1 * w + Math.sin(t * 0.9 * depth + r4 * 6.28) * m * 0.04;
      const life = ((r2 + t * 0.05 * depth) % 1);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.max(0, 1 - life) * (0.5 + 0.5 * depth);
      const g = ctx.createRadialGradient(x, y, 0, x, y, s * 2.2);
      g.addColorStop(0, 'rgba(255,230,160,1)');
      g.addColorStop(0.3, 'rgba(255,140,40,0.8)');
      g.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - s * 2.5, y - s * 2.5, s * 5, s * 5);
    } else {
      const y = ((r2 + t * 0.06 * depth) % 1) * (h + 8 * s) - 4 * s;
      const x = r1 * w + Math.sin(t * 0.8 + r4 * 6.28) * m * 0.025;
      const spin = t * (1.5 + 3 * r4) + r1 * 6.28;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = pal[i % pal.length];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(spin * 0.6);
      ctx.scale(1, Math.cos(spin));
      ctx.fillRect(-s * 1.3, -s * 0.7, s * 2.6, s * 1.4);
      ctx.restore();
    }
  }
  ctx.restore();
}

/* ---- Pattern overlays: grid, dots, plaid, diagonal lines, checker ---- */
function wpPatternOverlay(ctx, w, h, kind, amount, size, colors) {
  const m = Math.min(w, h);
  const cell = Math.max(6, Math.round(m * (0.025 + 0.09 * size)));
  const light = colors && wpIsLightHex(colors[0]);
  const ink = light ? '0,0,0' : '255,255,255';
  const tile = wpBuf('fx:pat:' + kind, cell * 2, cell * 2);
  const c = tile.getContext('2d');
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, cell * 2, cell * 2);
  const lw = Math.max(1, cell * 0.04);
  c.strokeStyle = c.fillStyle = `rgba(${ink},1)`;
  c.lineWidth = lw;
  if (kind === 'grid') {
    c.beginPath();
    [0, cell].forEach(p => { c.moveTo(p + lw / 2, 0); c.lineTo(p + lw / 2, cell * 2); c.moveTo(0, p + lw / 2); c.lineTo(cell * 2, p + lw / 2); });
    c.stroke();
  } else if (kind === 'dots') {
    [[0.5, 0.5], [1.5, 1.5], [1.5, 0.5], [0.5, 1.5]].forEach(([x, y]) => { c.beginPath(); c.arc(x * cell, y * cell, cell * 0.1, 0, Math.PI * 2); c.fill(); });
  } else if (kind === 'diagonal') {
    c.lineWidth = cell * 0.12;
    c.beginPath();
    for (let k = -2; k <= 2; k++) { c.moveTo(k * cell, cell * 2); c.lineTo(k * cell + cell * 2, 0); }
    c.stroke();
  } else if (kind === 'checker') {
    c.globalAlpha = 0.6;
    c.fillRect(0, 0, cell, cell);
    c.fillRect(cell, cell, cell, cell);
  } else if (kind === 'plaid') {
    const a = (colors && wpFg(colors)) || ['#ffffff'];
    c.globalAlpha = 0.55;
    c.fillStyle = wpHexToRgba(a[0], 1);
    c.fillRect(0, cell * 0.3, cell * 2, cell * 0.5);
    c.fillRect(cell * 0.3, 0, cell * 0.5, cell * 2);
    c.fillStyle = wpHexToRgba(a[1 % a.length], 1);
    c.globalAlpha = 0.45;
    c.fillRect(0, cell * 1.35, cell * 2, cell * 0.18);
    c.fillRect(cell * 1.35, 0, cell * 0.18, cell * 2);
    c.globalAlpha = 0.7;
    c.fillStyle = `rgba(${ink},1)`;
    c.fillRect(0, cell * 1.05, cell * 2, Math.max(1, cell * 0.04));
    c.fillRect(cell * 1.05, 0, Math.max(1, cell * 0.04), cell * 2);
  }
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.06 + amount * (kind === 'plaid' ? 0.75 : 0.4));
  ctx.globalCompositeOperation = kind === 'plaid' ? (light ? 'multiply' : 'overlay') : (light ? 'multiply' : 'soft-light');
  if (kind !== 'plaid' && !light) ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/* ---- Text overlay: a headline on the wallpaper (a quote, a name, a date).
   Color is picked for contrast against what's actually under the text. */
const WP_TEXT_FONTS = {
  sans: '700 {s}px "Inter", system-ui, -apple-system, sans-serif',
  serif: 'italic 400 {s}px "Instrument Serif", "Iowan Old Style", Georgia, serif',
  mono: '500 {s}px "IBM Plex Mono", ui-monospace, Menlo, monospace',
  display: '800 {s}px "Bricolage Grotesque", "Archivo", system-ui, sans-serif',
};
const WP_TEXT_FONT_THEMES = { serif: 'specsheet', mono: 'darkroom', display: 'prism' };
function wpTextOverlay(ctx, w, h, fx) {
  const text = String(fx.text || '').trim();
  if (!text) return;
  if (WP_TEXT_FONT_THEMES[fx.textFont]) ensureThemeFonts(WP_TEXT_FONT_THEMES[fx.textFont]);
  const m = Math.min(w, h);
  const size = Math.round(m * (0.04 + 0.14 * (fx.textSize ?? 0.4)));
  const font = (WP_TEXT_FONTS[fx.textFont] || WP_TEXT_FONTS.sans).replace('{s}', size);
  ctx.save();
  ctx.font = font;
  /* wrap to ~82% of the width */
  const maxW = w * 0.82;
  const lines = [];
  text.split(/\n/).forEach(par => {
    let line = '';
    par.split(/\s+/).forEach(word => {
      const tryLine = line ? line + ' ' + word : word;
      if (ctx.measureText(tryLine).width > maxW && line) { lines.push(line); line = word; } else line = tryLine;
    });
    lines.push(line);
  });
  const lh = size * 1.12;
  const blockH = lines.length * lh;
  const pos = fx.textPos || 'center';
  const cy = pos === 'top' ? h * 0.2 + blockH / 2 : pos === 'bottom' ? h * 0.8 - blockH / 2 : h / 2;
  /* sample the area behind the text (1 pixel average) for contrast */
  let light = false;
  try {
    const s1 = wpBuf('fx:textsample', 1, 1).getContext('2d', { willReadFrequently: true });
    s1.drawImage(ctx.canvas, w * 0.1, Math.max(0, cy - blockH / 2), w * 0.8, Math.max(1, Math.min(blockH, h)), 0, 0, 1, 1);
    const d = s1.getImageData(0, 0, 1, 1).data;
    light = relLuminance(d[0], d[1], d[2]) > 0.4;
  } catch (e) { /* keep white */ }
  const color = fx.textColor === 'light' ? '#ffffff' : fx.textColor === 'dark' ? '#111111' : (light ? '#111111' : '#ffffff');
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = color === '#ffffff' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.25)';
  ctx.shadowBlur = size * 0.25;
  lines.forEach((ln, i) => ctx.fillText(ln, w / 2, cy - blockH / 2 + lh * (i + 0.5)));
  ctx.restore();
}

/* Effect settings, shared by the Gradient, Mesh and Wallpaper studios.
   0–1 amounts; object counts for glass/bokeh/sparkles come from them. */
const WP_WARP_KINDS = ['pinch', 'bulge', 'twirl', 'polar', 'kaleido', 'ripple', 'fisheye', 'mirror'];
const WP_BLUR_KINDS = ['tiltshift', 'spin', 'zoom', 'motion', 'progressive', 'soft'];
const WP_STYLIZE_MODES = { pixel: 1, dither: 2, halftone: 3, ascii: 4, led: 5, lego: 6, mosaic: 7, hex: 8, engrave: 9, thermal: 10, neon: 11, crt: 12 };
const WP_SHEET_KINDS = ['reeded', 'ripple', 'frosted', 'blocks', 'lens', 'crystal'];
const WP_FX_DEFAULT = {
  glass: 'none', glassAmount: 0.75, glassCount: 0.4, glassSize: 0.5,
  grain: 0, vignette: 0, glow: 0,
  bokeh: 0, bokehSize: 0.5, sparkles: 0, sparkleSize: 0.5,
  leak: 0, flare: 0, rain: 0,
  texture: 'none', textureAmount: 0.5,
  duotone: null,
  tone: false, toneHue: 0.5, toneSat: 0.5, toneContrast: 0.5, toneBright: 0.5, posterize: 0, solarize: 0,
  chroma: 0, stylize: 'none', stylizeSize: 0.4, asciiInk: 'original', asciiSet: 'classic', asciiChars: '.:-=+*#%@', asciiInvert: 'off', asciiContrast: 0.27, asciiBg: 'auto', asciiMotion: 'still', asciiOpacity: 1,
  light: 'none', lightAmount: 0.6, lightAngle: 0.5,
  particles: 'none', particleAmount: 0.4, particleSize: 0.4,
  pattern: 'none', patternAmount: 0.4, patternSize: 0.3,
  waves: 0, wavesSize: 0.4,
  warp: 'none', warpAmount: 0.5, blur: 'none', blurAmount: 0.5, blurFocus: 0.5, bloom: 0, bloomThreshold: 0.6,
  film: 0, filmScratches: 0.4, filmFlicker: 0.3, filmWeave: 0.2,
  sheet: 'none', sheetSize: 0.5, sheetDepth: 0.5, sheetAngle: 0, sheetSpectrum: 0.3, sheetShine: 0.5, sheetShade: 0.4, sheetFrost: 0.15, sheetHaze: 0, sheetSpeed: 0,
  text: '', textFont: 'sans', textSize: 0.4, textPos: 'center', textColor: 'auto',
};
function wpFxCounts(fx) {
  return {
    fxpane: 1 + Math.round((fx.glassCount ?? 0.4) * 7),
    fxdrop: 2 + Math.round((fx.glassCount ?? 0.4) * 22),
    bokeh: Math.round((fx.bokeh || 0) * 40),
    sparkle: Math.round((fx.sparkles || 0) * 30),
  };
}
/* Post-processing on a finished frame, in the order light behaves:
   glass and rain reshape the image, glow and duotone change its tones,
   light (leak, bokeh, sparkles, flare) is added on top, then surface
   texture, vignette and grain last. env: { colors, objects, seed }. */
function wpApplyEffects(ctx, w, h, effects, t, env) {
  if (!effects) return;
  const fx = Object.assign({}, WP_FX_DEFAULT, effects);
  const counts = wpFxCounts(fx);
  const e = env || {};
  if (fx.glass === 'frosted') wpDrawPanes(ctx, w, h, t || 0, wpObjects(e, 'fxpane', counts.fxpane, fx.glassSize), 0.55, fx.glassAmount);
  else if (fx.glass === 'fluted') wpFlutedGlass(ctx, w, h, fx.glassSize, 0.5, fx.glassAmount);
  else if (fx.glass === 'liquid') wpDrawDrops(ctx, w, h, t || 0, wpObjects(e, 'fxdrop', counts.fxdrop, fx.glassSize), 0.5, fx.glassAmount);
  if (fx.rain > 0) wpRainOnGlass(ctx, w, h, t || 0, fx.rain, e.seed);
  wpGlow(ctx, w, h, fx.glow || 0);
  const duotone = fx.duotone;
  if (duotone && duotone.shadow && duotone.highlight) {
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'color';
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, duotone.shadow);
    grad.addColorStop(1, duotone.highlight);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  if (fx.light && fx.light !== 'none') wpLightRays(ctx, w, h, t || 0, fx.light, fx.lightAmount, fx.lightAngle, e.colors);
  if (fx.leak > 0) wpLightLeak(ctx, w, h, t || 0, fx.leak);
  if (fx.bokeh > 0) wpBokeh(ctx, w, h, t || 0, wpObjects(e, 'bokeh', counts.bokeh, fx.bokehSize), e.colors, 1);
  if (fx.sparkles > 0) wpSparkles(ctx, w, h, t || 0, wpObjects(e, 'sparkle', counts.sparkle, fx.sparkleSize), 1);
  if (fx.flare > 0) wpLensFlare(ctx, w, h, t || 0, fx.flare);
  if (fx.pattern && fx.pattern !== 'none') wpPatternOverlay(ctx, w, h, fx.pattern, fx.patternAmount, fx.patternSize, e.colors);
  if (fx.particles && fx.particles !== 'none') wpParticles(ctx, w, h, t || 0, fx.particles, fx.particleAmount, fx.particleSize, e);
  wpTexture(ctx, w, h, t || 0, fx.texture, fx.textureAmount);
  if (wpGLPostActive(fx)) wpGLPost(ctx, w, h, fx, t || 0);
  wpVignette(ctx, w, h, fx.vignette || 0);
  wpGrain(ctx, w, h, fx.grain || 0, t);
  wpTextOverlay(ctx, w, h, fx);
}

function wpHexToHsl(hex) { return hexToHsl(hex); }
function wpHslToHex(h, s, l) { return hslToHex(h, s, l); }
/* A day-cycle warmth curve: warm near dawn and dusk, cool at midday,
   coolest at night. Uses today's real sunrise/sunset once the location
   has been shared (window.wpSunTimes), otherwise a fixed hour curve. */
function wpGetTimeOfDayTemperature() {
  const now = new Date();
  const hour = now.getHours() + now.getMinutes() / 60;
  if (typeof window !== 'undefined' && window.wpSunTimes) {
    const { sunrise, sunset } = window.wpSunTimes;
    if (hour >= sunrise - 0.5 && hour < sunrise + 1) return 30 - ((hour - (sunrise - 0.5)) / 1.5) * 45;
    if (hour >= sunrise + 1 && hour < sunset - 1) return -15;
    if (hour >= sunset - 1 && hour < sunset + 0.5) return -15 + ((hour - (sunset - 1)) / 1.5) * 45;
    return 10;
  }
  if (hour >= 5 && hour < 8) return 30 + (hour - 5) * 3;
  if (hour >= 8 && hour < 11) return 20 - (hour - 8) * 10;
  if (hour >= 11 && hour < 15) return -15;
  if (hour >= 15 && hour < 18) return -15 + (hour - 15) * 15;
  if (hour >= 18 && hour < 21) return 30 + (hour - 18) * 3;
  if (hour >= 21 || hour < 2) return 10;
  return -25;
}
function wpApplyTimeOfDayTint(colors) {
  const temp = wpGetTimeOfDayTemperature();
  const targetHue = temp > 0 ? 35 : 215;
  const strength = Math.min(1, Math.abs(temp) / 40) * 0.45;
  return colors.map(c => {
    const { h, s, l } = wpHexToHsl(c);
    let dh = targetHue - h;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    const newHue = (h + dh * strength + 360) % 360;
    return wpHslToHex(newHue, s, l);
  });
}
/* Simplified NOAA solar-calculator equations — accurate to a few
   minutes, no network call. Only used for the time-of-day tint. */
function wpComputeSunTimes(lat, lon, date) {
  const rad = Math.PI / 180;
  const dayOfYear = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 86400000);
  const fy = (2 * Math.PI / 365) * (dayOfYear - 1);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(fy) - 0.032077 * Math.sin(fy)
    - 0.014615 * Math.cos(2 * fy) - 0.040849 * Math.sin(2 * fy));
  const decl = 0.006918 - 0.399912 * Math.cos(fy) + 0.070257 * Math.sin(fy)
    - 0.006758 * Math.cos(2 * fy) + 0.000907 * Math.sin(2 * fy)
    - 0.002697 * Math.cos(3 * fy) + 0.00148 * Math.sin(3 * fy);
  const latRad = lat * rad;
  const cosH = (Math.cos(90.833 * rad) - Math.sin(latRad) * Math.sin(decl)) / (Math.cos(latRad) * Math.cos(decl));
  const haDeg = Math.acos(Math.max(-1, Math.min(1, cosH))) / rad;
  const solarNoon = (720 - 4 * lon - eqTime) / 1440;
  const tzOffsetHours = -date.getTimezoneOffset() / 60;
  return {
    sunrise: (solarNoon - (haDeg * 4) / 1440) * 24 + tzOffsetHours,
    sunset: (solarNoon + (haDeg * 4) / 1440) * 24 + tzOffsetHours,
  };
}

/* True-black/AMOLED export: crushes near-black pixels to pure #000 so an
   OLED screen can switch them off. Image exports only — too expensive
   to run on every video frame. */
function wpApplyAmoledCrush(ctx, w, h, threshold) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] <= threshold && d[i + 1] <= threshold && d[i + 2] <= threshold) {
      d[i] = 0; d[i + 1] = 0; d[i + 2] = 0;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/* ==========================================================================
   Gradient & Mesh effects — glass, grain, vignette, glow
   ----------------------------------------------------------------
   Same effect code as the wallpaper studio. The live preview stays a CSS
   gradient (instant, and it's what "Copy CSS" gives you); only when an
   effect is on does a canvas layer paint the effected version on top,
   exactly what the PNG export will contain.
   ========================================================================== */
var studioFxFrame = {};
function studioFxActive(fx) { return wpFxActive(fx); }
function wpFxActive(fx) {
  if (!fx) return false;
  return (fx.glass && fx.glass !== 'none') || fx.grain > 0 || fx.vignette > 0 || fx.glow > 0 || fx.bokeh > 0 || fx.sparkles > 0
    || fx.leak > 0 || fx.flare > 0 || fx.rain > 0 || (fx.texture && fx.texture !== 'none') || !!fx.duotone || wpGLPostActive(fx)
    || (fx.light && fx.light !== 'none') || (fx.particles && fx.particles !== 'none') || (fx.pattern && fx.pattern !== 'none') || !!String(fx.text || '').trim();
}
function studioFxEnv(studio) {
  const cols = studio === 'gradient' ? gradientState.stops.map(s => s.color) : [meshState.baseColor, ...meshState.points.map(p => p.color)];
  return { colors: studio === 'gradient' ? [cols[0], ...cols] : cols, objects: null, seed: studio };
}
function paintStudioFx(studio, canvas, host) {
  const state = studio === 'gradient' ? gradientState : meshState;
  const r = host.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  if (studio === 'gradient') drawGradientToCanvas(ctx, w, h, state);
  else drawMeshToCanvas(ctx, w, h, state);
  wpApplyEffects(ctx, w, h, state.fx, 0, studioFxEnv(studio));
}
function scheduleStudioFx(studio) {
  if (studioFxFrame[studio]) return;
  studioFxFrame[studio] = requestAnimationFrame(() => {
    studioFxFrame[studio] = 0;
    const host = document.getElementById(studio === 'gradient' ? 'gradientPreview' : 'meshPreview');
    const state = studio === 'gradient' ? gradientState : meshState;
    let c = host.querySelector(':scope > canvas.fx-layer');
    if (!studioFxActive(state.fx)) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement('canvas'); c.className = 'fx-layer'; host.prepend(c); }
    paintStudioFx(studio, c, host);
  });
}

/* ---- the Effects panel (all three studios) ----
   A row of chips; tapping one turns that effect on with a sensible
   starting value and shows its few controls underneath. Only effects
   that are on take up space — the rest are one chip each. */
const FX_GROUPS = [['light', 'Light'], ['surface', 'Surface'], ['look', 'Look'], ['add', 'Add']];
const FX_CHIPS = [
  { key: 'glow', group: 'light', label: 'Glow', isOn: fx => fx.glow > 0, on: fx => { fx.glow = 0.35; }, off: fx => { fx.glow = 0; }, controls: [{ prop: 'glow', label: 'Amount', min: 1 }] },
  { key: 'light', group: 'light', label: 'Light rays', isOn: fx => fx.light && fx.light !== 'none', on: fx => { fx.light = 'rays'; }, off: fx => { fx.light = 'none'; },
    controls: [
      { type: 'select', prop: 'light', label: 'Kind', options: [['rays', 'God rays'], ['spot', 'Spotlight']] },
      { prop: 'lightAmount', label: 'Strength', min: 1 },
      { prop: 'lightAngle', label: 'Direction', when: fx => fx.light === 'rays' },
    ] },
  { key: 'bloom', group: 'light', label: 'Bloom', isOn: fx => fx.bloom > 0, on: fx => { fx.bloom = 0.5; }, off: fx => { fx.bloom = 0; },
    controls: [{ prop: 'bloom', label: 'Strength', min: 1 }, { prop: 'bloomThreshold', label: 'Only the brightest' }] },
  { key: 'leak', group: 'light', label: 'Light leak', isOn: fx => fx.leak > 0, on: fx => { fx.leak = 0.45; }, off: fx => { fx.leak = 0; },
    controls: [{ prop: 'leak', label: 'Strength', min: 1 }] },
  { key: 'flare', group: 'light', label: 'Lens flare', isOn: fx => fx.flare > 0, on: fx => { fx.flare = 0.6; }, off: fx => { fx.flare = 0; },
    controls: [{ prop: 'flare', label: 'Strength', min: 1 }] },
  { key: 'bokeh', group: 'light', label: 'Bokeh', isOn: fx => fx.bokeh > 0, on: fx => { fx.bokeh = 0.4; }, off: fx => { fx.bokeh = 0; },
    controls: [{ prop: 'bokeh', label: 'Quantity', min: 1 }, { prop: 'bokehSize', label: 'Size' }] },
  { key: 'sparkles', group: 'light', label: 'Sparkles', isOn: fx => fx.sparkles > 0, on: fx => { fx.sparkles = 0.35; }, off: fx => { fx.sparkles = 0; },
    controls: [{ prop: 'sparkles', label: 'Quantity', min: 1 }, { prop: 'sparkleSize', label: 'Size' }] },
  { key: 'glass', group: 'surface', label: 'Glass', isOn: fx => fx.glass !== 'none', on: fx => { fx.glass = 'frosted'; }, off: fx => { fx.glass = 'none'; },
    controls: [
      { type: 'select', prop: 'glass', label: 'Kind', options: [['frosted', 'Frosted panes'], ['liquid', 'Bubbles'], ['fluted', 'Fluted glass']] },
      { prop: 'glassCount', label: 'Quantity', when: fx => fx.glass !== 'fluted' },
      { prop: 'glassSize', label: 'Size' },
      { prop: 'glassAmount', label: 'Strength', min: 10 },
    ] },
  { key: 'sheet', group: 'surface', label: 'Glass sheet', isOn: fx => WP_SHEET_KINDS.includes(fx.sheet), on: fx => { fx.sheet = 'reeded'; }, off: fx => { fx.sheet = 'none'; },
    controls: [
      { type: 'select', prop: 'sheet', label: 'Glass', options: [['reeded', 'Reeded'], ['ripple', 'Ripple'], ['frosted', 'Hammered'], ['blocks', 'Glass blocks'], ['lens', 'Lens'], ['crystal', 'Crystal']] },
      { prop: 'sheetSize', label: 'Size' },
      { prop: 'sheetDepth', label: 'Depth', min: 1 },
      { prop: 'sheetAngle', label: 'Angle', when: fx => fx.sheet !== 'lens' },
      { prop: 'sheetSpectrum', label: 'Rainbow edge' },
      { prop: 'sheetShine', label: 'Shine' },
      { prop: 'sheetShade', label: 'Shade' },
      { prop: 'sheetFrost', label: 'Frost' },
      { prop: 'sheetHaze', label: 'Haze' },
      { prop: 'sheetSpeed', label: 'Drift' },
    ] },
  { key: 'warp', group: 'surface', label: 'Distort', isOn: fx => WP_WARP_KINDS.includes(fx.warp), on: fx => { fx.warp = 'twirl'; }, off: fx => { fx.warp = 'none'; },
    controls: [
      { type: 'select', prop: 'warp', label: 'Kind', options: [['twirl', 'Twirl'], ['pinch', 'Pinch'], ['bulge', 'Bulge'], ['ripple', 'Ripple rings'], ['kaleido', 'Kaleidoscope'], ['polar', 'Polar'], ['fisheye', 'Fisheye / CRT'], ['mirror', 'Mirror']] },
      { prop: 'warpAmount', label: 'Strength', when: fx => fx.warp !== 'mirror' },
    ] },
  { key: 'rain', group: 'surface', label: 'Rain on glass', isOn: fx => fx.rain > 0, on: fx => { fx.rain = 0.5; }, off: fx => { fx.rain = 0; },
    controls: [{ prop: 'rain', label: 'Amount', min: 1 }] },
  { key: 'waves', group: 'surface', label: 'Waves', isOn: fx => fx.waves > 0, on: fx => { fx.waves = 0.5; }, off: fx => { fx.waves = 0; },
    controls: [{ prop: 'waves', label: 'Strength', min: 1 }, { prop: 'wavesSize', label: 'Wavelength' }] },
  { key: 'pattern', group: 'surface', label: 'Pattern', isOn: fx => fx.pattern && fx.pattern !== 'none', on: fx => { fx.pattern = 'grid'; }, off: fx => { fx.pattern = 'none'; },
    controls: [
      { type: 'select', prop: 'pattern', label: 'Kind', options: [['grid', 'Grid'], ['dots', 'Dots'], ['diagonal', 'Diagonal lines'], ['checker', 'Checker'], ['plaid', 'Plaid']] },
      { prop: 'patternAmount', label: 'Strength', min: 1 },
      { prop: 'patternSize', label: 'Scale' },
    ] },
  { key: 'texture', group: 'surface', label: 'Texture', isOn: fx => fx.texture && fx.texture !== 'none', on: fx => { fx.texture = 'paper'; }, off: fx => { fx.texture = 'none'; },
    controls: [
      { type: 'select', prop: 'texture', label: 'Kind', options: [['paper', 'Paper'], ['halftone', 'Halftone'], ['scanlines', 'Scanlines'], ['holo', 'Holographic']] },
      { prop: 'textureAmount', label: 'Strength', min: 1 },
    ] },
  { key: 'stylize', group: 'look', label: 'ASCII & stylize', isOn: fx => fx.stylize && fx.stylize !== 'none', on: fx => { fx.stylize = 'ascii'; }, off: fx => { fx.stylize = 'none'; },
    controls: [
      { type: 'select', prop: 'stylize', label: 'Look', options: [['ascii', 'ASCII'], ['pixel', 'Pixels'], ['dither', 'Dither'], ['halftone', 'Halftone print'], ['led', 'LED matrix'], ['lego', 'Bricks'], ['mosaic', 'Mosaic'], ['hex', 'Hex tiles'], ['engrave', 'Engraving'], ['thermal', 'Thermal camera'], ['neon', 'Neon edges'], ['crt', 'CRT screen']] },
      { prop: 'stylizeSize', label: 'Cell size', when: fx => fx.stylize !== 'thermal' },
      { type: 'select', prop: 'asciiSet', label: 'Characters', when: fx => fx.stylize === 'ascii', options: [['classic', 'Classic'], ['dense', 'Detailed'], ['blocks', 'Blocks ░▒▓'], ['braille', 'Braille ⣿'], ['binary', 'Binary 01'], ['kana', 'Katakana'], ['symbols', 'Dots ●'], ['custom', 'My own…']] },
      { type: 'text', prop: 'asciiChars', label: 'Light → dark', when: fx => fx.stylize === 'ascii' && fx.asciiSet === 'custom' },
      { type: 'select', prop: 'asciiInk', label: 'Colors', when: fx => fx.stylize === 'ascii', options: [['original', 'Original'], ['terminal', 'Terminal green'], ['amber', 'Amber monitor'], ['mono', 'White on black'], ['paper', 'Ink on paper']] },
      { type: 'select', prop: 'asciiBg', label: 'Behind the text', when: fx => fx.stylize === 'ascii', options: [['auto', 'Matches colors'], ['black', 'Black'], ['dim', 'Dimmed picture'], ['image', 'Full picture']] },
      { type: 'select', prop: 'asciiMotion', label: 'Motion', when: fx => fx.stylize === 'ascii', options: [['still', 'Still'], ['shimmer', 'Shimmer'], ['rain', 'Digital rain']] },
      { type: 'select', prop: 'asciiInvert', label: 'Invert', when: fx => fx.stylize === 'ascii', options: [['off', 'Bright = dense'], ['on', 'Dark = dense']] },
      { prop: 'asciiContrast', label: 'Contrast', when: fx => fx.stylize === 'ascii' },
      { prop: 'asciiOpacity', label: 'Character strength', when: fx => fx.stylize === 'ascii' },
      { type: 'action', action: 'asciiCopy', label: '📋 Copy as text', when: fx => fx.stylize === 'ascii' },
      { type: 'action', action: 'asciiHtml', label: '</> Copy as HTML', when: fx => fx.stylize === 'ascii' },
      { type: 'action', action: 'asciiTxt', label: '⬇ Save .txt', when: fx => fx.stylize === 'ascii' },
    ] },
  { key: 'blur', group: 'look', label: 'Blur', isOn: fx => WP_BLUR_KINDS.includes(fx.blur), on: fx => { fx.blur = 'tiltshift'; }, off: fx => { fx.blur = 'none'; },
    controls: [
      { type: 'select', prop: 'blur', label: 'Kind', options: [['tiltshift', 'Tilt-shift'], ['soft', 'Soft focus'], ['zoom', 'Zoom'], ['spin', 'Spin'], ['motion', 'Motion streak'], ['progressive', 'Fade blur']] },
      { prop: 'blurAmount', label: 'Strength', min: 1 },
      { prop: 'blurFocus', label: 'Focus line', when: fx => fx.blur === 'tiltshift' },
      { prop: 'blurFocus', label: 'Direction', when: fx => fx.blur === 'motion' },
      { prop: 'blurFocus', label: 'Sharp at top ↔ bottom', when: fx => fx.blur === 'progressive' },
    ] },
  { key: 'tone', group: 'look', label: 'Tone', isOn: fx => !!fx.tone, on: fx => { fx.tone = true; }, off: fx => { fx.tone = false; fx.posterize = 0; fx.solarize = 0; },
    controls: [
      { prop: 'toneBright', label: 'Brightness' },
      { prop: 'toneContrast', label: 'Contrast' },
      { prop: 'toneSat', label: 'Saturation' },
      { prop: 'toneHue', label: 'Hue shift' },
      { prop: 'posterize', label: 'Posterize' },
      { prop: 'solarize', label: 'Solarize' },
    ] },
  { key: 'chroma', group: 'look', label: 'Chromatic', isOn: fx => fx.chroma > 0, on: fx => { fx.chroma = 0.4; }, off: fx => { fx.chroma = 0; },
    controls: [{ prop: 'chroma', label: 'Split', min: 1 }] },
  { key: 'duotone', group: 'look', label: 'Duotone', only: 'wallpaper', isOn: fx => !!fx.duotone, on: fx => { fx.duotone = { shadow: '#160f2e', highlight: '#ff9ecf' }; }, off: fx => { fx.duotone = null; },
    controls: [{ type: 'duotone' }] },
  { key: 'film', group: 'look', label: 'Old film', isOn: fx => fx.film > 0, on: fx => { fx.film = 0.5; }, off: fx => { fx.film = 0; },
    controls: [{ prop: 'film', label: 'Dust', min: 1 }, { prop: 'filmScratches', label: 'Scratches' }, { prop: 'filmFlicker', label: 'Flicker' }, { prop: 'filmWeave', label: 'Gate weave' }] },
  { key: 'grain', group: 'look', label: 'Grain', isOn: fx => fx.grain > 0, on: fx => { fx.grain = 0.2; }, off: fx => { fx.grain = 0; }, controls: [{ prop: 'grain', label: 'Amount', min: 1 }] },
  { key: 'vignette', group: 'look', label: 'Vignette', isOn: fx => fx.vignette > 0, on: fx => { fx.vignette = 0.35; }, off: fx => { fx.vignette = 0; }, controls: [{ prop: 'vignette', label: 'Amount', min: 1 }] },
  { key: 'particles', group: 'add', label: 'Particles', isOn: fx => fx.particles && fx.particles !== 'none', on: fx => { fx.particles = 'snow'; }, off: fx => { fx.particles = 'none'; },
    controls: [
      { type: 'select', prop: 'particles', label: 'Kind', options: [['snow', 'Snow'], ['dust', 'Dust motes'], ['confetti', 'Confetti'], ['embers', 'Embers']] },
      { prop: 'particleAmount', label: 'Quantity', min: 1 },
      { prop: 'particleSize', label: 'Size' },
    ] },
  { key: 'text', group: 'add', label: 'Text', isOn: fx => fx.text !== '' && fx.text != null, on: fx => { fx.text = 'Stay curious'; }, off: fx => { fx.text = ''; },
    controls: [
      { type: 'text', prop: 'text', label: 'Words' },
      { type: 'select', prop: 'textFont', label: 'Font', options: [['sans', 'Clean'], ['serif', 'Elegant serif'], ['display', 'Bold display'], ['mono', 'Typewriter']] },
      { type: 'select', prop: 'textPos', label: 'Place', options: [['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom']] },
      { prop: 'textSize', label: 'Size' },
      { type: 'select', prop: 'textColor', label: 'Color', options: [['auto', 'Auto contrast'], ['light', 'White'], ['dark', 'Black']] },
    ] },
];
const FX_PANELS = {};
function fxStateOf(studio) {
  if (studio === 'wallpaper') return (wallpaperState.effects = Object.assign({}, WP_FX_DEFAULT, wallpaperState.effects || {}));
  const st = studio === 'gradient' ? gradientState : meshState;
  return (st.fx = Object.assign({}, WP_FX_DEFAULT, st.fx || {}));
}
function fxRerender(studio) {
  if (studio === 'gradient') renderGradientPreview();
  else if (studio === 'mesh') renderMeshPreview();
  else refreshWallpaper();
}
function mountFxPanel(studio, hint) {
  const card = document.querySelector(`.fx-card[data-fx="${studio}"]`);
  if (!card) return;
  FX_PANELS[studio] = { card, hint };
  syncFxPanel(studio);
}
/* ASCII as real text: the design (without the ASCII look itself) sampled
   onto a character grid, mapped through the chosen character set. */
function fxAsciiGrid(studio, fx, cols) {
  cols = cols || 96;
  const host = studio === 'wallpaper' ? wallpaperCanvas : document.getElementById(studio === 'gradient' ? 'gradientPreview' : 'meshPreview');
  const r = host.getBoundingClientRect();
  const aspect = (r.height || 9) / (r.width || 16);
  const rows = Math.max(8, Math.round(cols * aspect * 0.5));
  const c = document.createElement('canvas'); c.width = cols; c.height = rows;
  const x = c.getContext('2d');
  if (studio === 'wallpaper') {
    const st = JSON.parse(JSON.stringify(wallpaperState));
    st.effects = Object.assign({}, fx, { stylize: 'none' });
    wpRenderScene(x, cols, rows, (performance.now() / 1000) * (wallpaperState.speed || 1), st, {});
  } else if (studio === 'gradient') drawGradientToCanvas(x, cols, rows, gradientState);
  else drawMeshToCanvas(x, cols, rows, meshState);
  const d = x.getImageData(0, 0, cols, rows).data;
  const chars = [...wpAsciiChars(fx)];
  const lines = [], colors = [];
  for (let y = 0; y < rows; y++) {
    let line = ''; const lc = [];
    for (let i = 0; i < cols; i++) {
      const k = (y * cols + i) * 4;
      const L = (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]) / 255;
      const Lc = Math.min(1, Math.max(0, (L - 0.5) * (0.4 + (fx.asciiContrast ?? 0.27) * 2.2) + 0.5));
      let t = Math.min(0.999, Math.max(0, (Lc - 0.04) / 0.76));
      if (fx.asciiInvert === 'on') t = 0.999 - t;
      const ch = chars[Math.floor(t * chars.length)];
      line += ch; lc.push([d[k], d[k + 1], d[k + 2]]);
    }
    lines.push(line); colors.push(lc);
  }
  return { lines, colors };
}
const FX_ACTIONS = {
  asciiTxt(studio, fx) {
    const { lines } = fxAsciiGrid(studio, fx, 120);
    downloadBlob(lines.join('\n') + '\n', `gradii-ascii-${Date.now()}.txt`, 'text/plain;charset=utf-8');
    if (typeof showToast === 'function') showToast('ASCII art saved as a .txt file');
  },
  asciiCopy(studio, fx) {
    const { lines } = fxAsciiGrid(studio, fx, 96);
    copyText(lines.join('\n'), 'ASCII art copied — paste it anywhere');
  },
  asciiHtml(studio, fx) {
    const { lines, colors } = fxAsciiGrid(studio, fx, 80);
    const esc = ch => ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch;
    const body = lines.map((l, y) => [...l].map((ch, i) => ch === ' ' ? ' ' : `<span style="color:rgb(${colors[y][i].join(',')})">${esc(ch)}</span>`).join('')).join('\n');
    copyText(`<pre style="background:#000;font:10px/1 ui-monospace,Menlo,monospace;letter-spacing:0;padding:16px;margin:0">${body}</pre>`, 'Colored ASCII HTML copied');
  },
};
function syncFxPanel(studio) {
  const panel = FX_PANELS[studio];
  if (!panel) return;
  const fx = fxStateOf(studio);
  const chips = FX_CHIPS.filter(c => !c.only || c.only === studio);
  const P = `fx-${studio}-`;
  panel.card.innerHTML = `
    <div class="control-label-row"><label class="control-label">Effects</label>${studio === 'wallpaper' ? '<button id="btnRemixWallpaper" class="btn btn-sm">🔀 Surprise</button>' : ''}</div>
    ${FX_GROUPS.map(([g, gl]) => `<div class="fx-chip-group"><span class="fx-chip-group-label">${gl}</span><div class="fx-chips" role="group" aria-label="${gl} effects">${chips.filter(c => c.group === g).map(c => `<button type="button" class="fx-chip${c.isOn(fx) ? ' on' : ''}" data-fx-chip="${c.key}" aria-pressed="${c.isOn(fx)}">${c.isOn(fx) ? '✓ ' : '+ '}${c.label}</button>`).join('')}</div></div>`).join('')}
    <div class="fx-groups">${chips.filter(c => c.isOn(fx)).map(c => `
      <div class="fx-group" data-fx-group="${c.key}">
        <div class="fx-group-head"><span>${c.label}</span><button type="button" class="fx-remove" data-fx-off="${c.key}" aria-label="Turn off ${c.label}" title="Turn off">✕</button></div>
        ${c.controls.filter(ctl => !ctl.when || ctl.when(fx)).map(ctl => {
          if (ctl.type === 'select') return `<div class="wp-field"><span class="wp-save-label">${ctl.label}</span><select class="select" id="${P}${ctl.prop}" data-fx-prop="${ctl.prop}">${ctl.options.map(([v, l]) => `<option value="${v}"${fx[ctl.prop] === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`;
          if (ctl.type === 'text') return `<div class="wp-field"><span class="wp-save-label">${ctl.label}</span><input type="text" class="text-input" id="${P}${ctl.prop}" data-fx-text="${ctl.prop}" maxlength="80" value="${String(fx[ctl.prop] || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"></div>`;
          if (ctl.type === 'action') return `<button type="button" class="btn btn-sm fx-action" data-fx-action="${ctl.action}">${ctl.label.replace(/</g, '&lt;')}</button>`;
          if (ctl.type === 'duotone') return `<div class="duotone-colors"><input type="color" data-duo="shadow" value="${fx.duotone.shadow}" aria-label="Shadow color" title="Shadows"><input type="color" data-duo="highlight" value="${fx.duotone.highlight}" aria-label="Highlight color" title="Highlights"></div>`;
          const v = Math.round((fx[ctl.prop] ?? 0) * 100);
          return `<div class="wp-param"><label class="control-label-row wp-param-label" for="${P}${ctl.prop}"><span>${ctl.label}</span><span class="control-value">${v}</span></label><input type="range" class="slider" id="${P}${ctl.prop}" data-fx-prop="${ctl.prop}" min="${ctl.min ?? 0}" max="100" value="${v}"></div>`;
        }).join('')}
      </div>`).join('')}</div>
    ${panel.hint ? `<p class="hint fx-hint">${panel.hint}</p>` : ''}`;
  panel.card.querySelectorAll('[data-fx-chip]').forEach(b => b.addEventListener('click', () => {
    const c = FX_CHIPS.find(x => x.key === b.dataset.fxChip);
    if (c.isOn(fx)) c.off(fx); else c.on(fx);
    syncFxPanel(studio);
    fxRerender(studio);
    haptic(8);
  }));
  panel.card.querySelectorAll('[data-fx-off]').forEach(b => b.addEventListener('click', () => {
    FX_CHIPS.find(x => x.key === b.dataset.fxOff).off(fx);
    syncFxPanel(studio);
    fxRerender(studio);
  }));
  panel.card.querySelectorAll('[data-fx-prop]').forEach(el => {
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', () => {
      if (isSelect) { fx[el.dataset.fxProp] = el.value; syncFxPanel(studio); }
      else {
        fx[el.dataset.fxProp] = Number(el.value) / 100;
        el.closest('.wp-param').querySelector('.control-value').textContent = el.value;
        if (studio === 'wallpaper') wpSyncObjectCounts();
      }
      fxRerender(studio);
    });
  });
  panel.card.querySelectorAll('[data-fx-text]').forEach(el => el.addEventListener('input', () => {
    fx[el.dataset.fxText] = el.value;
    fxRerender(studio);
  }));
  panel.card.querySelectorAll('[data-fx-action]').forEach(el => el.addEventListener('click', () => {
    const f = FX_ACTIONS[el.dataset.fxAction];
    if (f) f(studio, fx);
  }));
  panel.card.querySelectorAll('[data-duo]').forEach(el => el.addEventListener('input', () => {
    fx.duotone = Object.assign({}, fx.duotone, { [el.dataset.duo]: el.value });
    fxRerender(studio);
  }));
  const remix = panel.card.querySelector('#btnRemixWallpaper');
  if (remix) remix.addEventListener('click', surpriseWallpaperEffects);
}
function surpriseWallpaperEffects() {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const fx = Object.assign({}, WP_FX_DEFAULT, { duotone: null });
  const pool = ['glass', 'bokeh', 'sparkles', 'leak', 'flare', 'rain', 'texture', 'glow', 'vignette', 'light', 'particles', 'pattern', 'waves', 'chroma'];
  const n = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const k = pick(pool);
    FX_CHIPS.find(c => c.key === k).on(fx);
  }
  if (fx.glass !== 'none') fx.glass = pick(['frosted', 'liquid', 'fluted']);
  if (fx.texture !== 'none') fx.texture = pick(['paper', 'halftone', 'scanlines', 'holo']);
  if (fx.light !== 'none') fx.light = pick(['rays', 'spot']);
  if (fx.particles !== 'none') fx.particles = pick(['snow', 'dust', 'confetti', 'embers']);
  if (fx.pattern !== 'none') fx.pattern = pick(['grid', 'dots', 'diagonal', 'plaid']);
  fx.grain = Math.random() < 0.6 ? 0.1 + Math.random() * 0.25 : 0;
  wallpaperState.effects = fx;
  if (wallpaperState.objects) ['fxpane', 'fxdrop', 'bokeh', 'sparkle'].forEach(k => delete wallpaperState.objects[k]);
  syncFxPanel('wallpaper');
  refreshWallpaper();
  quirkyBounce(document.querySelector('#panel-wallpaper .preview-frame'));
  showToast('Effects remixed');
}
function syncFxCard(studio) { syncFxPanel(studio); }
mountFxPanel('gradient', 'Shown in the preview and PNG. A little grain also stops color banding.');
mountFxPanel('mesh', 'Shown in the preview and PNG.');
if (window.ResizeObserver) {
  const ro = new ResizeObserver((entries) => entries.forEach(en => scheduleStudioFx(en.target.id === 'gradientPreview' ? 'gradient' : 'mesh')));
  ro.observe(document.getElementById('gradientPreview'));
  ro.observe(document.getElementById('meshPreview'));
}

/* ==========================================================================
   GPU engine (WebGL 1)
   ----------------------------------------------------------------
   One shared WebGL context, drawn into an offscreen canvas and copied onto
   the 2D canvases the rest of the app uses — so shader looks and GPU post
   effects slot into the existing preview, PNG and video pipeline, and
   everything 2D (objects, glass, bokeh) still layers on top. WebGL 1 +
   GLSL ES 1.0 only, so it runs in iPad/iPhone Safari. If WebGL is missing
   or the context is lost, shader looks fall back to a 2D color field and
   post effects are skipped — the app never breaks without a GPU.
   ========================================================================== */
const WPGL = { gl: null, canvas: null, buf: null, progs: {}, failed: false, glyphTex: null, srcTex: null, maxSize: 4096 };
const WPGL_VS = 'attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }';
const WPGL_HEAD = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform float u_seed;
uniform vec3 u_bg;
uniform vec3 u_c[6];
uniform float u_n;
uniform vec4 u_p;
uniform vec2 u_q;
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fbm(vec3 p){
  float f = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { f += a * snoise(p); p = p * 2.02 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return f;
}
/* palette: foreground colors only, f in 0..1 */
vec3 pal(float f){
  f = clamp(f, 0.0, 1.0) * max(u_n - 1.0, 0.0);
  vec3 c = u_c[0];
  for (int i = 1; i < 6; i++) {
    float fi = float(i);
    if (fi >= u_n) break;
    c = mix(c, u_c[i], smoothstep(0.0, 1.0, clamp(f - (fi - 1.0), 0.0, 1.0)));
  }
  return c;
}
/* palette with the background as its first stop */
vec3 palAll(float f){
  f = clamp(f, 0.0, 1.0);
  float edge = 1.0 / (u_n + 1.0);
  if (f < edge) return mix(u_bg, u_c[0], smoothstep(0.0, 1.0, f / edge));
  return pal((f - edge) / (1.0 - edge));
}
vec2 aspectUV(){ return (v_uv - 0.5) * vec2(u_res.x / u_res.y, 1.0); }
`;
/* Each look: a fragment body that writes gl_FragColor. u_p = (density, size,
   softness, angle), u_q = (thickness, depth), all 0..1. */
const WPGL_LOOKS = {
  /* soft spiral arms that breathe around a drifting centre */
  swirl: `void main(){
    vec2 p = aspectUV() + 0.06 * vec2(sin(u_time * 0.13), cos(u_time * 0.11));
    float r = length(p), a = atan(p.y, p.x);
    float arms = 1.0 + floor(u_p.x * 3.99);
    float twist = 1.0 + u_p.y * 5.0;
    float warp = fbm(vec3(p * 0.9 + u_seed, u_time * 0.05));
    float f = 0.5 + 0.5 * sin(arms * a - twist * r * 3.0 + u_time * 0.3 + warp * 2.2);
    float soft = 0.15 + 0.6 * u_p.z;
    f = mix(smoothstep(0.5 - soft, 0.5 + soft, f), 0.5, smoothstep(0.18, 0.0, r) * 0.6);
    vec3 col = palAll(clamp(f * 0.85 + 0.12 * warp + 0.08, 0.0, 1.0));
    col *= 1.0 - 0.18 * smoothstep(0.3, 1.1, r);
    gl_FragColor = vec4(col, 1.0);
  }`,
  /* slow domain-warped liquid with a glossy rim light */
  molten: `void main(){
    vec2 p = aspectUV() * (0.35 + 0.8 * u_p.y) + u_seed;
    float t = u_time * 0.06;
    vec2 q = vec2(fbm(vec3(p, t)), fbm(vec3(p + vec2(5.2, 1.3), t)));
    vec2 r = vec2(fbm(vec3(p + 1.5 * q + vec2(1.7, 9.2), t * 1.2)), fbm(vec3(p + 1.5 * q + vec2(8.3, 2.8), t * 1.2)));
    float f = fbm(vec3(p + 1.5 * r, t * 0.7)) * 0.5 + 0.5;
    f = clamp((f - 0.5) * (1.3 + 1.6 * u_q.y) + 0.5, 0.0, 1.0);
    f = mix(smoothstep(0.1, 0.9, f), f, u_p.z);
    vec3 col = palAll(f);
    float rim = smoothstep(0.35, 0.9, length(r)) * (0.22 - 0.16 * u_p.z);
    col += rim * pal(1.0);
    gl_FragColor = vec4(col, 1.0);
  }`,
  silk: `float hgt(vec2 p){
      float t = u_time * 0.06;
      return 0.5 + 0.5 * sin(p.y * (3.0 + 5.0 * u_p.x) + 2.6 * fbm(vec3(p * 0.7 + u_seed, t)));
    }
    void main(){
      vec2 p = aspectUV() * (1.0 + 1.5 * u_p.y);
      float ang = (u_p.w - 0.5) * 3.1416;
      p = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p;
      float e = 0.003;
      float h = hgt(p);
      vec2 g = vec2(hgt(p + vec2(e, 0.0)) - h, hgt(p + vec2(0.0, e)) - h) / e;
      vec3 n = normalize(vec3(-g * (0.06 + 0.1 * u_q.y), 1.0));
      vec3 L = normalize(vec3(-0.4, 0.6, 0.7));
      float diff = clamp(dot(n, L), 0.0, 1.0);
      float spec = pow(clamp(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 24.0);
      vec3 col = palAll(h) * (0.55 + 0.6 * diff) + spec * (0.2 + 0.35 * u_p.z);
      gl_FragColor = vec4(col, 1.0);
    }`,
  /* polished stone: a soft cloudy base crossed by fine veins */
  marble: `void main(){
    vec2 p = aspectUV() * (1.0 + 1.6 * u_p.y) + u_seed;
    float t = u_time * 0.04;
    float w = fbm(vec3(p * 0.9, t)) * (2.0 + 4.0 * u_q.y);
    float v = abs(sin(p.x * 1.6 + p.y * 1.1 + w));
    float vein = pow(1.0 - v, 4.0 + 26.0 * (1.0 - u_q.x));
    float base = 0.5 + 0.5 * fbm(vec3(p * 0.45 + 3.0, t * 0.7));
    vec3 col = palAll(base * 0.75);
    col = mix(col, pal(1.0), clamp(vein, 0.0, 1.0) * 0.9);
    col += (0.015 + 0.03 * (1.0 - u_p.z)) * snoise(vec3(v_uv * u_res * 0.35, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }`,
  /* curtains of light over a night sky, tone-mapped so they never clip to white */
  aurora: `void main(){
    vec2 uv = v_uv;
    float t = u_time * 0.1;
    vec3 col = mix(u_bg * 0.55, u_bg * 1.1 + 0.015, uv.y);
    vec3 light = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float x = uv.x * (1.1 + fi * 0.5) + u_seed + fi * 3.1;
      float center = 0.5 + 0.11 * fi + 0.16 * snoise(vec3(x * 0.7, t * 0.5, fi));
      float d = uv.y - center;
      float band = exp(-d * d * (60.0 - 45.0 * u_p.y));
      float tail = smoothstep(-0.35, 0.0, d) * (1.0 - smoothstep(0.0, 0.04, d));
      float rays = 0.45 + 0.55 * snoise(vec3(x * (5.0 + 14.0 * u_p.x), uv.y * 0.5, t * 1.5 + fi));
      float gate = smoothstep(-0.2, 0.6, snoise(vec3(x * 0.45, t * 0.3, fi + 7.0)));
      light += pal(fi / 2.0) * (band * 0.8 + tail * 0.5) * rays * gate;
    }
    light *= 1.2 + 1.4 * u_q.y;
    col += 1.0 - exp(-light * 1.6);
    float star = step(0.997, fract(sin(dot(floor(uv * u_res / 2.0), vec2(12.9898, 78.233))) * 43758.5453));
    col += star * 0.5 * smoothstep(0.55, 1.0, uv.y) * (1.0 - clamp(length(light), 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }`,
  /* fluted glass: each reed refracts and squeezes the colour field behind it */
  reeds: `vec3 field(vec2 p){
      float t = u_time * 0.06;
      vec2 q = vec2(fbm(vec3(p * 0.8, t)), fbm(vec3(p * 0.8 + 4.3, t)));
      float f = fbm(vec3(p * 0.7 + 1.4 * q, t * 1.2)) * 0.5 + 0.5;
      return palAll(smoothstep(0.15, 0.85, f));
    }
    void main(){
      float strips = 6.0 + floor(u_p.x * 26.0);
      float x = v_uv.x * strips;
      float local = fract(x) - 0.5;
      vec2 base = aspectUV() * (0.35 + 0.6 * u_p.y) + u_seed;
      float stripW = u_res.x / u_res.y / strips;
      vec2 refr = vec2(base.x - local * stripW * (0.6 + 1.6 * u_q.y), base.y);
      vec3 col = field(refr);
      float curve = cos(local * 3.1416);
      col *= 0.78 + 0.22 * curve;
      col += smoothstep(0.1, 0.0, abs(local + 0.3)) * 0.18;
      col -= smoothstep(0.44, 0.5, abs(local)) * 0.08;
      gl_FragColor = vec4(col, 1.0);
    }`,
  /* thin-film interference: a calm palette washed with oil-slick colour */
  holo: `void main(){
    vec2 p = aspectUV() * (0.6 + 1.2 * u_p.y) + u_seed;
    float t = u_time * 0.06;
    float n = fbm(vec3(p, t));
    float film = n * (0.8 + 1.8 * u_p.x) + (p.x + p.y) * 0.35 + t * 0.4;
    vec3 rainbow = 0.55 + 0.45 * cos(6.2831 * (film + vec3(0.0, 0.33, 0.67)));
    vec3 base = palAll(0.5 + 0.5 * n);
    vec3 col = mix(base, base * 0.4 + rainbow * 0.75, 0.25 + 0.45 * u_q.y);
    float sheen = smoothstep(0.75, 1.0, sin((p.x - p.y) * 2.0 + t * 2.0 + n * 1.5) * 0.5 + 0.5);
    col += sheen * (0.12 + 0.18 * u_p.z);
    gl_FragColor = vec4(col, 1.0);
  }`,
  /* light focused through moving water onto a pool floor */
  caustics: `void main(){
    vec2 p = aspectUV() * 6.2831 * (0.5 + 0.9 * u_p.y) - 250.0 + u_seed;
    float t = u_time * 0.35 + 23.0;
    vec2 i = p;
    float c = 1.0;
    float inten = 0.005;
    for (int n = 0; n < 5; n++) {
      float tt = t * (1.0 - (3.5 / float(n + 1)));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
    }
    c /= 5.0;
    c = 1.17 - pow(c, 1.4);
    float light = clamp(pow(abs(c), 6.0 + 6.0 * u_p.z), 0.0, 1.0) * (0.5 + 0.8 * u_q.x);
    float depth = 0.5 + 0.5 * snoise(vec3(v_uv * 1.5 + u_seed, u_time * 0.03));
    vec3 col = palAll(0.1 + 0.45 * depth);
    col = mix(col, pal(1.0) + 0.2, clamp(light, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }`,
};
/* Post pass: chromatic aberration, pixel / dither / halftone / ASCII, then
   tone (brightness, contrast, saturation, hue) and posterize. */
const WPGL_POST = `
uniform sampler2D u_tex;
uniform sampler2D u_glyphs;
uniform vec4 u_tone;     // hue (radians), saturation, contrast, brightness
uniform vec2 u_post;     // posterize levels (0 = off), unused
uniform float u_chroma;  // 0..1
uniform float u_mode;    // 0 none, 1 pixel, 2 dither, 3 halftone, 4 ascii
uniform float u_cell;    // cell size in pixels
uniform float u_glyphN;
uniform float u_ink;     // ascii colors: 0 original, 1 terminal, 2 paper
uniform vec2 u_wave;     // displacement amount, wavelength
uniform vec4 u_sheet;    // glass sheet: kind (0 off), size, depth, angle
uniform vec4 u_sheet2;   // spectrum, shine, shade, frost
uniform vec2 u_sheet3;   // haze, drift speed
uniform vec2 u_warp;     // distort kind (0 off), amount
uniform vec3 u_blur;     // blur kind (0 off), amount, focus / angle
uniform vec2 u_bloom;    // amount, threshold
uniform vec4 u_film;     // dust, scratches, flicker, weave
uniform vec4 u_ascii;    // invert, contrast, background, motion
uniform vec2 u_ascii2;   // character opacity
vec3 srcBase(vec2 uv){
  if (u_wave.x > 0.0) {
    float f = 4.0 + (1.0 - u_wave.y) * 14.0;
    float a = u_wave.x * 0.02;
    uv += a * vec2(sin(uv.y * f + u_time * 0.9) + 0.5 * sin(uv.y * f * 2.3 - u_time * 1.3), cos(uv.x * f * 0.8 + u_time * 0.7));
    uv = clamp(uv, 0.0, 1.0);
  }
  if (u_chroma <= 0.0) return texture2D(u_tex, uv).rgb;
  vec2 d = (uv - 0.5) * u_chroma * 0.025;
  return vec3(texture2D(u_tex, uv + d).r, texture2D(u_tex, uv).g, texture2D(u_tex, uv - d).b);
}
float gsHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/* Surface normal of the glass at uv: xy = tilt (bends the light),
   z = facing term used for the shine/shade bands. */
vec3 gsField(vec2 uv){
  vec2 asp = vec2(u_res.x / u_res.y, 1.0);
  vec2 p = (uv - 0.5) * asp;
  float a = u_sheet.w * 3.14159;
  float ca = cos(a), sa = sin(a);
  vec2 q = vec2(ca * p.x + sa * p.y, -sa * p.x + ca * p.y);
  float freq = mix(46.0, 5.0, u_sheet.y);
  float tt = u_time * u_sheet3.y * 0.6;
  float kind = u_sheet.x;
  vec2 n = vec2(0.0);
  if (kind < 1.5) {
    float f = fract(q.x * freq + tt) * 2.0 - 1.0;            /* reeded: rows of half-cylinders */
    n = vec2(f * (0.6 + 0.4 * abs(f)), 0.0);
  } else if (kind < 2.5) {
    float x = q.x * freq * 0.5 + 0.35 * sin(q.y * freq * 0.18 + tt * 2.0); /* ripple: wavy ribs */
    n = vec2(cos(x * 6.2831), 0.0);
  } else if (kind < 3.5) {
    vec2 g = q * freq * 0.35;                                  /* frosted / hammered */
    float e = 0.15;
    float h0 = snoise(vec3(g, tt));
    n = vec2(snoise(vec3(g + vec2(e, 0.0), tt)) - h0, snoise(vec3(g + vec2(0.0, e), tt)) - h0) / e * 0.35;
  } else if (kind < 4.5) {
    vec2 c = fract(q * freq * 0.28 + vec2(tt, 0.0)) * 2.0 - 1.0; /* glass blocks: pillowed tiles */
    n = c * c * c;
  } else if (kind < 5.5) {
    vec2 lc = p - 0.12 * vec2(sin(tt * 1.3), cos(tt));          /* one big lens */
    float r = length(lc) / (0.18 + 0.42 * u_sheet.y);
    n = r < 1.0 ? -lc / max(length(lc), 1e-4) * (r * r) * 1.6 : vec2(0.0);
  } else {
    vec2 g = q * freq * 0.22 + vec2(tt * 0.5, 0.0);           /* crystal: flat tilted shards */
    vec2 i = floor(g), f = fract(g);
    float md = 9.0, md2 = 9.0; vec2 mi = i;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 b = vec2(float(x), float(y));
      vec2 o = vec2(gsHash(i + b), gsHash(i + b + 17.3));
      float d = length(b + o - f);
      if (d < md) { md2 = md; md = d; mi = i + b; } else if (d < md2) { md2 = d; }
    }
    n = (vec2(gsHash(mi + 3.1), gsHash(mi + 9.7)) - 0.5) * 1.6;
    n *= 1.0 + 2.0 * (1.0 - smoothstep(0.0, 0.08, md2 - md));
  }
  vec2 nw = vec2(ca * n.x - sa * n.y, sa * n.x + ca * n.y);  /* back to screen space */
  return vec3(nw, clamp(n.x * 0.7 + n.y * 0.7, -1.0, 1.0));
}
vec3 srcSheet(vec2 uv){
  if (u_sheet.x < 0.5) return srcBase(uv);
  vec3 f = gsField(uv);
  vec2 asp = vec2(u_res.x / u_res.y, 1.0);
  vec2 off = f.xy * u_sheet.z * 0.045 / asp;
  vec2 sp = off * u_sheet2.x * 0.9 + vec2(u_sheet2.x * 0.002, 0.0);
  float fr = u_sheet2.w * 0.014;
  vec3 c = vec3(0.0);
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    vec2 j = fr * vec2(cos(fk * 2.39996 + 0.5), sin(fk * 2.39996 + 0.5)) * sqrt((fk + 0.5) / 5.0) / asp;
    vec2 u2 = clamp(uv + off + j, 0.0, 1.0);
    c += vec3(srcBase(clamp(u2 + sp, 0.0, 1.0)).r, srcBase(u2).g, srcBase(clamp(u2 - sp, 0.0, 1.0)).b);
  }
  c /= 5.0;
  float shine = pow(max(0.0, f.z), 6.0) * u_sheet2.y;
  float shade = pow(max(0.0, -f.z), 2.0) * u_sheet2.z;
  c = c * (1.0 - 0.55 * shade) + shine * 0.55;
  c = mix(c, vec3(0.94, 0.95, 0.98), u_sheet3.x * 0.4);
  return c;
}
/* Lens distortions: remap where each pixel reads from. */
vec2 warpUV(vec2 uv){
  float k = u_warp.x;
  if (k < 0.5) return uv;
  float a = u_warp.y;
  vec2 asp = vec2(u_res.x / u_res.y, 1.0);
  vec2 p = (uv - 0.5) * asp;
  float r = length(p);
  if (k < 1.5) {                       /* pinch: center pulled inward */
    float w = 1.0 - min(r * r * 2.2, 1.0);
    p *= 1.0 + a * 0.9 * w;
  } else if (k < 2.5) {                /* bulge / spherize */
    float w = 1.0 - min(r * r * 2.2, 1.0);
    p *= 1.0 - a * 0.6 * w;
  } else if (k < 3.5) {                /* twirl */
    float R = 0.75;
    float t = max(0.0, 1.0 - r / R);
    float ang = a * 7.0 * t * t + 0.15 * a * sin(u_time * 0.5);
    float c = cos(ang), s2 = sin(ang);
    p = vec2(c * p.x - s2 * p.y, s2 * p.x + c * p.y);
  } else if (k < 4.5) {                /* polar coordinates */
    vec2 pol = vec2(atan(p.y, p.x) / 6.28318 + 0.5, r * 1.35);
    vec2 q = (pol - 0.5) * asp;
    p = mix(p, q, a);
  } else if (k < 5.5) {                /* kaleidoscope */
    float n = 3.0 + floor(a * 9.0);
    float seg = 6.28318 / n;
    float ang = atan(p.y, p.x) + u_time * 0.05;
    ang = mod(ang, seg);
    ang = abs(ang - seg * 0.5);
    p = r * vec2(cos(ang), sin(ang));
  } else if (k < 6.5) {                /* ripple rings */
    float rr = r + a * 0.025 * sin(r * 70.0 - u_time * 2.0);
    p = r > 1e-4 ? p / r * rr : p;
  } else if (k < 7.5) {                /* fisheye / CRT bow */
    p *= 1.0 + a * 0.55 * dot(p, p);
  } else {                             /* mirror */
    p.x = -abs(p.x) * (1.0 - a * 0.0);
  }
  return p / asp + 0.5;
}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 src(vec2 uv0){
  vec2 uv = uv0;
  if (u_film.w > 0.0) uv += vec2(snoise(vec3(0.0, 1.0, floor(u_time * 12.0) * 0.37)), snoise(vec3(5.0, 2.0, floor(u_time * 12.0) * 0.41))) * u_film.w * 0.004;
  uv = warpUV(uv);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) {
    if (u_warp.x > 6.5 && u_warp.x < 7.5) return vec3(0.0);
    uv = clamp(uv, 0.0, 1.0);
  }
  vec3 c;
  if (u_blur.x < 0.5) {
    c = srcSheet(uv);
  } else {
    vec2 asp = vec2(u_res.x / u_res.y, 1.0);
    float k = u_blur.x, a = u_blur.y;
    float amt = 0.0;
    vec2 dir = vec2(0.0);
    if (k < 1.5) amt = smoothstep(0.08, 0.45, abs(uv.y - u_blur.z)) * a * 0.03;
    else if (k < 4.5) amt = a;
    else if (k < 5.5) amt = smoothstep(0.0, 1.0, mix(uv.y, 1.0 - uv.y, step(0.5, u_blur.z))) * a * 0.035;
    else amt = a * 0.02;
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float tt = (fi + 0.5) / 12.0 - 0.5;
      vec2 o;
      if (k > 1.5 && k < 2.5) {        /* spin around the center */
        vec2 p = (uv - 0.5) * asp;
        float ang = tt * amt * 0.25;
        o = vec2(cos(ang) * p.x - sin(ang) * p.y, sin(ang) * p.x + cos(ang) * p.y) / asp + 0.5 - uv;
      } else if (k > 2.5 && k < 3.5) { /* zoom toward the center */
        o = (uv - 0.5) * tt * amt * 0.18;
      } else if (k > 3.5 && k < 4.5) { /* motion streak */
        float ang = u_blur.z * 3.14159;
        o = vec2(cos(ang), sin(ang)) * tt * amt * 0.06 / asp;
      } else {                         /* disc taps: tilt-shift, progressive, soft */
        float rr = sqrt((fi + 0.5) / 12.0);
        float ang = fi * 2.39996;
        o = vec2(cos(ang), sin(ang)) * rr * amt / asp;
      }
      float wgt = 1.0 - abs(tt) * 0.6;
      acc += srcSheet(clamp(uv + o, 0.0, 1.0)) * wgt;
      wsum += wgt;
    }
    c = acc / wsum;
  }
  if (u_bloom.x > 0.0) {
    vec3 b = vec3(0.0);
    vec2 asp = vec2(u_res.x / u_res.y, 1.0);
    for (int i = 0; i < 10; i++) {
      float fi = float(i);
      float rr = 0.012 + 0.05 * sqrt((fi + 0.5) / 10.0);
      vec2 o = vec2(cos(fi * 2.39996), sin(fi * 2.39996)) * rr / asp;
      vec3 sc = srcBase(clamp(uv + o, 0.0, 1.0));
      b += max(sc - u_bloom.y, 0.0) / max(1.0 - u_bloom.y, 0.05);
    }
    c += b / 10.0 * u_bloom.x * 1.4;
  }
  return c;
}
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float bayer4(vec2 p){
  /* 4x4 Bayer matrix built from two 2x2 levels: 4*b2(low bits) + b2(high bits) */
  vec2 q = mod(floor(p), 4.0);
  vec2 lo = mod(q, 2.0), hi = floor(q / 2.0);
  float v = lo.x == lo.y ? (lo.x == 0.0 ? 0.0 : 1.0) : (lo.x == 1.0 ? 2.0 : 3.0);
  float w = hi.x == hi.y ? (hi.x == 0.0 ? 0.0 : 1.0) : (hi.x == 1.0 ? 2.0 : 3.0);
  return (4.0 * v + w + 0.5) / 16.0;
}
void main(){
  vec2 px = v_uv * u_res;
  vec3 col;
  if (u_mode < 0.5) {
    col = src(v_uv);
  } else if (u_mode < 1.5) {
    vec2 c = (floor(px / u_cell) + 0.5) * u_cell;
    col = src(c / u_res);
  } else if (u_mode < 2.5) {
    vec2 c = (floor(px / u_cell) + 0.5) * u_cell;
    vec3 s = src(c / u_res);
    float th = bayer4(px / u_cell) - 0.5;
    float lv = 3.0;
    col = floor(s * lv + 0.5 + th) / lv;
  } else if (u_mode < 3.5) {
    float ang = 0.7854;
    mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 rp = R * px;
    vec2 cell = (floor(rp / u_cell) + 0.5) * u_cell;
    vec2 back = vec2(cos(ang) * cell.x - sin(ang) * cell.y, sin(ang) * cell.x + cos(ang) * cell.y); /* inverse of R */
    vec3 s = src(clamp(back / u_res, 0.0, 1.0));
    float rad = sqrt(1.0 - luma(s)) * 0.62 * u_cell;
    float d = length(rp - cell);
    float inkAmt = 1.0 - smoothstep(rad - 1.0, rad + 1.0, d);
    vec3 paper = vec3(0.965, 0.955, 0.93);
    col = mix(paper, s * 0.85, inkAmt);
  } else if (u_mode < 4.5) {
    vec2 cellId = floor(px / u_cell);
    vec2 c = (cellId + 0.5) * u_cell;
    vec3 s = src(c / u_res);
    float L = luma(s);
    L = clamp((L - 0.5) * (0.4 + u_ascii.y * 2.2) + 0.5, 0.0, 1.0);
    L = smoothstep(0.04, 0.8, L);
    if (u_ascii.x > 0.5) L = 1.0 - L;
    float gl = L;
    float lit = 0.0;
    if (u_ascii.w > 0.5 && u_ascii.w < 1.5) {
      gl += (hash12(cellId + floor(u_time * 9.0) * 1.37) - 0.5) * 0.22;   /* shimmer: glyphs flicker */
    } else if (u_ascii.w > 1.5) {
      float rows = u_res.y / u_cell;                                       /* rain: falling bright heads */
      float sp = 0.35 + hash12(vec2(cellId.x, 2.0)) * 0.9;
      float head = fract(u_time * sp * 0.22 + hash12(vec2(cellId.x, 9.0)));
      float yy = 1.0 - (cellId.y + 0.5) / rows;
      float d = fract(yy - head + 1.0);
      d = 1.0 - d;
      lit = exp(-d * rows * 0.12) * step(0.0, d);
      gl = max(gl * 0.75, lit);
      if (lit > 0.3) gl = hash12(cellId + floor(u_time * 14.0));
    }
    float gi = floor(clamp(gl, 0.0, 0.999) * u_glyphN);
    vec2 local = fract(px / u_cell);
    vec2 guv = vec2((gi + local.x) / u_glyphN, local.y);
    float m = texture2D(u_glyphs, guv).r;
    float Lb = 0.45 + 0.75 * L;
    vec3 ink;
    if (u_ink < 0.5) ink = s * 1.25 + 0.08;
    else if (u_ink < 1.5) ink = vec3(0.35, 1.0, 0.45) * Lb;
    else if (u_ink < 2.5) ink = vec3(0.08);
    else if (u_ink < 3.5) ink = vec3(1.0, 0.68, 0.18) * Lb;
    else ink = vec3(0.93) * Lb;
    ink += lit * vec3(0.55, 0.65, 0.55);
    vec3 bgc = u_ink < 0.5 ? s * 0.12 + 0.015 : (u_ink < 1.5 ? vec3(0.01, 0.03, 0.015) : (u_ink < 2.5 ? vec3(0.96, 0.95, 0.91) : (u_ink < 3.5 ? vec3(0.04, 0.025, 0.0) : vec3(0.02))));
    if (u_ascii.z > 0.5 && u_ascii.z < 1.5) bgc = vec3(0.0);
    else if (u_ascii.z > 1.5 && u_ascii.z < 2.5) bgc = s * 0.38;
    else if (u_ascii.z > 2.5) bgc = s;
    if (u_ink > 1.5 && u_ink < 2.5) m = texture2D(u_glyphs, vec2((floor((1.0 - clamp(gl, 0.0, 0.999)) * u_glyphN) + local.x) / u_glyphN, local.y)).r;
    col = mix(bgc, ink, m * u_ascii2.x);
  } else if (u_mode < 5.5) {
    /* LED matrix: round lamps on a dark board */
    vec2 c = (floor(px / u_cell) + 0.5) * u_cell;
    vec3 s = src(c / u_res);
    float d = length(px - c) / u_cell;
    float lamp = 1.0 - smoothstep(0.32, 0.4, d);
    float halo = (1.0 - smoothstep(0.2, 0.75, d)) * 0.35;
    col = vec3(0.02, 0.02, 0.03) + s * (lamp * 1.15 + halo);
  } else if (u_mode < 6.5) {
    /* LEGO: square bricks with a stud and side shading */
    vec2 c = (floor(px / u_cell) + 0.5) * u_cell;
    vec3 s = src(c / u_res);
    vec2 f = (px - c) / u_cell;
    float edge = max(abs(f.x), abs(f.y));
    float bevel = smoothstep(0.42, 0.5, edge);
    float lightSide = clamp(-f.x - f.y, -1.0, 1.0);
    col = s * (1.0 - bevel * (0.35 - 0.25 * lightSide));
    float stud = length(f) - 0.28;
    float studRim = 1.0 - smoothstep(0.0, 0.035, abs(stud));
    float studLit = clamp(-(f.x + f.y) * 2.0, 0.0, 1.0);
    col = mix(col, col * (0.75 + 0.55 * studLit), studRim);
    col += (1.0 - smoothstep(0.0, 0.12, length(f + vec2(0.09, 0.09)))) * 0.12 * step(stud, 0.0);
  } else if (u_mode < 7.5) {
    /* mosaic: square tesserae, grout, a little jitter */
    vec2 id = floor(px / u_cell);
    vec2 c = (id + 0.5) * u_cell;
    vec3 s = src(c / u_res);
    vec2 f = (px - c) / u_cell;
    float h1 = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
    float g = smoothstep(0.38, 0.47, max(abs(f.x), abs(f.y)));
    col = mix(s * (0.9 + 0.2 * h1), vec3(0.86, 0.84, 0.8) * (0.3 + 0.5 * luma(s)), g);
  } else if (u_mode < 8.5) {
    /* hex tiles */
    vec2 r2 = vec2(1.0, 1.7320508);
    vec2 hp = px / u_cell;
    vec2 a = mod(hp, r2) - r2 * 0.5;
    vec2 b = mod(hp - r2 * 0.5, r2) - r2 * 0.5;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 centre = (hp - gv) * u_cell;
    vec3 s = src(clamp(centre / u_res, 0.0, 1.0));
    vec2 q = abs(gv);
    float hexd = max(q.x * 0.866 + q.y * 0.5, q.y);
    col = mix(s, s * 0.35, smoothstep(0.43, 0.5, hexd));
  } else if (u_mode < 9.5) {
    /* engraving: angled line screen whose lines thicken in the shadows */
    vec3 s = src(v_uv);
    float L = luma(s);
    vec2 rp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * px;
    float line = abs(fract(rp.y / u_cell) - 0.5) * 2.0;
    float ink = 1.0 - smoothstep((1.0 - L) * 0.95 - 0.08, (1.0 - L) * 0.95 + 0.08, line);
    vec2 rp2 = mat2(0.7071, 0.7071, -0.7071, 0.7071) * px;
    float line2 = abs(fract(rp2.y / u_cell) - 0.5) * 2.0;
    ink = max(ink, (1.0 - smoothstep(0.0, 0.2, line2)) * step(L, 0.32));
    col = mix(vec3(0.95, 0.93, 0.88), vec3(0.08, 0.07, 0.1), ink);
  } else if (u_mode < 10.5) {
    /* thermal camera: luminance through an ironbow ramp */
    float L = luma(src(v_uv));
    vec3 c1 = vec3(0.02, 0.0, 0.12), c2 = vec3(0.45, 0.0, 0.55), c3 = vec3(0.95, 0.2, 0.1), c4 = vec3(1.0, 0.78, 0.0), c5 = vec3(1.0, 1.0, 0.92);
    col = L < 0.25 ? mix(c1, c2, L / 0.25) : L < 0.5 ? mix(c2, c3, (L - 0.25) / 0.25) : L < 0.75 ? mix(c3, c4, (L - 0.5) / 0.25) : mix(c4, c5, (L - 0.75) / 0.25);
  } else if (u_mode < 11.5) {
    /* neon edges: glowing outlines on black */
    vec2 e = u_cell / u_res;
    float tl = luma(src(v_uv + vec2(-e.x, e.y))), t0 = luma(src(v_uv + vec2(0.0, e.y))), tr = luma(src(v_uv + vec2(e.x, e.y)));
    float l0 = luma(src(v_uv + vec2(-e.x, 0.0))), r0 = luma(src(v_uv + vec2(e.x, 0.0)));
    float bl = luma(src(v_uv + vec2(-e.x, -e.y))), b0 = luma(src(v_uv + vec2(0.0, -e.y))), br = luma(src(v_uv + vec2(e.x, -e.y)));
    float gx = -tl - 2.0 * l0 - bl + tr + 2.0 * r0 + br;
    float gy = tl + 2.0 * t0 + tr - bl - 2.0 * b0 - br;
    float edge = clamp(length(vec2(gx, gy)) * 1.3, 0.0, 1.0);
    vec3 hue = normalize(src(v_uv) + 0.08) * 1.4;
    col = hue * edge * 0.85 + hue * edge * edge * 0.35;
  } else {
    /* CRT: curved glass, RGB phosphor mask, scanlines */
    vec2 cc = v_uv - 0.5;
    vec2 uvc = v_uv + cc * dot(cc, cc) * 0.18;
    if (uvc.x < 0.0 || uvc.x > 1.0 || uvc.y < 0.0 || uvc.y > 1.0) { col = vec3(0.0); }
    else {
      vec3 s = src(uvc);
      float scan = 0.72 + 0.28 * sin(uvc.y * u_res.y / u_cell * 3.14159);
      float ph = mod(floor(px.x / max(1.0, u_cell * 0.5)), 3.0);
      vec3 mask = ph < 0.5 ? vec3(1.1, 0.75, 0.75) : ph < 1.5 ? vec3(0.75, 1.1, 0.75) : vec3(0.75, 0.75, 1.1);
      col = s * scan * mask * 1.12;
      col *= 1.0 - smoothstep(0.32, 0.5, max(abs(cc.x), abs(cc.y))) * 0.6;
    }
  }
  // tone
  col += u_tone.w;
  col = (col - 0.5) * u_tone.z + 0.5;
  float l = luma(col);
  col = mix(vec3(l), col, u_tone.y);
  if (u_tone.x != 0.0) {
    float Y = dot(col, vec3(0.299, 0.587, 0.114));
    float I = dot(col, vec3(0.596, -0.274, -0.322));
    float Q = dot(col, vec3(0.211, -0.523, 0.312));
    float h = atan(Q, I) + u_tone.x, ch = sqrt(I * I + Q * Q);
    I = ch * cos(h); Q = ch * sin(h);
    col = vec3(Y + 0.956 * I + 0.621 * Q, Y - 0.272 * I - 0.647 * Q, Y - 1.106 * I + 1.703 * Q);
  }
  if (u_post.x > 1.0) col = floor(clamp(col, 0.0, 1.0) * (u_post.x - 1.0) + 0.5) / (u_post.x - 1.0);
  if (u_post.y > 0.0) { vec3 cc = clamp(col, 0.0, 1.0); float th = 1.0 - u_post.y * 0.6; col = mix(cc, vec3(1.0) - cc, step(vec3(th), cc)); }
  if (u_film.x + u_film.y + u_film.z > 0.0) {
    float fr = floor(u_time * 12.0);
    vec2 asp = vec2(u_res.x / u_res.y, 1.0);
    vec2 g = v_uv * asp * 90.0;
    float dn = hash12(floor(g) + fr * 7.13);
    float speck = step(1.0 - u_film.x * 0.012, dn) * (1.0 - smoothstep(0.15, 0.5, length(fract(g) - 0.5)));
    float lint = smoothstep(0.03, 0.0, abs(snoise(vec3(v_uv * asp * 3.0, fr * 0.9)) - 0.6)) * step(0.55, hash12(vec2(fr, 3.0))) * u_film.x;
    col = mix(col, vec3(0.05), clamp(speck + lint * 0.7, 0.0, 1.0) * 0.85);
    float sx = hash12(vec2(fr, 1.7));
    float line = (1.0 - smoothstep(0.0, 0.0012, abs(v_uv.x - sx))) * step(0.45, hash12(vec2(fr, 9.1))) * u_film.y;
    col += line * 0.35;
    col *= 1.0 + (hash12(vec2(fr, 4.4)) - 0.5) * u_film.z * 0.18;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function wpGL() {
  if (WPGL.gl) return WPGL.gl;
  if (WPGL.failed) return null;
  try {
    const c = document.createElement('canvas');
    const opts = { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false, alpha: false };
    const gl = c.getContext('webgl', opts) || c.getContext('experimental-webgl', opts);
    if (!gl) { WPGL.failed = true; return null; }
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); WPGL.gl = null; WPGL.progs = {}; WPGL.glyphTex = null; WPGL.srcTex = null; });
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    WPGL.maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), dims[0], dims[1], 8192);
    WPGL.canvas = c;
    WPGL.buf = buf;
    WPGL.gl = gl;
    return gl;
  } catch (e) { WPGL.failed = true; return null; }
}
function wpGLProgram(key, body) {
  const gl = wpGL();
  if (!gl) return null;
  if (WPGL.progs[key]) return WPGL.progs[key];
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Gradii shader', key, gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const vs = sh(gl.VERTEX_SHADER, WPGL_VS), fs = sh(gl.FRAGMENT_SHADER, WPGL_HEAD + body);
  if (!vs || !fs) { WPGL.progs[key] = null; return null; }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, 'a_pos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('Gradii program', key, gl.getProgramInfoLog(prog)); WPGL.progs[key] = null; return null; }
  const locs = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const u = gl.getActiveUniform(prog, i);
    const name = u.name.replace(/\[0\]$/, '');
    locs[name] = gl.getUniformLocation(prog, u.name);
  }
  return (WPGL.progs[key] = { prog, locs });
}
/* Copy the last W×H GL draw (bottom-left of the GL canvas) onto ctx. */
function wpGLBlit(ctx, w, h, W, H, smooth) {
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.imageSmoothingEnabled = smooth;
  if (smooth) ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(WPGL.canvas, 0, WPGL.canvas.height - H, W, H, 0, 0, w, h);
  ctx.restore();
}
/* Size the GL canvas for a w×h target (capped at the GPU's limit — larger
   exports are drawn at the cap and scaled up, which the soft looks hide). */
function wpGLBegin(prog, w, h) {
  const gl = WPGL.gl;
  const k = Math.min(1, WPGL.maxSize / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  /* The canvas only grows: thumbnails, paywall cards and the preview share
     it every frame, and resizing a GL canvas reallocates its buffer. Each
     draw uses a W×H viewport in the bottom-left corner instead. */
  if (WPGL.canvas.width < W || WPGL.canvas.height < H) {
    WPGL.canvas.width = Math.max(WPGL.canvas.width, W);
    WPGL.canvas.height = Math.max(WPGL.canvas.height, H);
  }
  gl.viewport(0, 0, W, H);
  gl.useProgram(prog.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, WPGL.buf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const L = prog.locs;
  if (L.u_res) gl.uniform2f(L.u_res, W, H);
  return { W, H };
}
function wpGLColors(prog, colors) {
  const gl = WPGL.gl, L = prog.locs;
  const rgb = (hex) => { const { r, g, b } = hexToRgb(hex || '#000000'); return [r / 255, g / 255, b / 255]; };
  const fg = colors.length > 1 ? colors.slice(1, 7) : colors.slice(0, 1);
  const arr = new Float32Array(18);
  fg.forEach((c, i) => arr.set(rgb(c), i * 3));
  if (L.u_c) gl.uniform3fv(L.u_c, arr);
  if (L.u_n) gl.uniform1f(L.u_n, fg.length);
  if (L.u_bg) gl.uniform3fv(L.u_bg, rgb(colors[0]));
}
/* A shader look as a wallpaper style draw function. */
function wpGLStyle(look) {
  const fn = function (ctx, w, h, T, C, p, rnd) {
    const prog = wpGL() && wpGLProgram('look:' + look, WPGL_LOOKS[look]);
    if (!prog) { wpColorField(ctx, w, h, T, C, rnd); return; }
    const gl = WPGL.gl;
    const { W, H } = wpGLBegin(prog, w, h);
    const L = prog.locs;
    wpGLColors(prog, C);
    if (L.u_time) gl.uniform1f(L.u_time, T);
    if (L.u_seed) gl.uniform1f(L.u_seed, rnd(1) * 40);
    if (L.u_p) gl.uniform4f(L.u_p, p.density, p.size, p.softness, p.angle);
    if (L.u_q) gl.uniform2f(L.u_q, p.thickness, p.depth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    wpGLBlit(ctx, w, h, W, H, true);
  };
  fn.look = look;
  return fn;
}
const WP_ASCII_SETS = {
  classic: ' .,:;~-=+*o#%@',
  dense: " .'`^,:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  blocks: ' ░▒▓█',
  braille: ' ⠁⠃⠇⠏⠟⠿⡿⣿',
  binary: ' 01',
  kana: ' ･ｰｨｳｶｻﾀﾅﾊﾏﾔﾗﾜ',
  symbols: ' ·•○◎●◉',
};
function wpAsciiChars(fx) {
  if (fx && fx.asciiSet === 'custom') {
    const c = [...String(fx.asciiChars || '').replace(/\s/g, '')].slice(0, 24).join('');
    return c ? ' ' + c : WP_ASCII_SETS.classic;
  }
  return WP_ASCII_SETS[(fx && fx.asciiSet) || 'classic'] || WP_ASCII_SETS.classic;
}
function wpGLGlyphs(chars) {
  const gl = WPGL.gl;
  chars = chars || WP_ASCII_SETS.classic;
  WPGL.glyphCache = WPGL.glyphCache || {};
  if (WPGL.glyphCache[chars]) return WPGL.glyphCache[chars];
  const list = [...chars];
  const S = 32;
  const c = document.createElement('canvas');
  c.width = S * list.length; c.height = S;
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#fff';
  x.font = `bold ${Math.round(S * 1.05)}px ui-monospace, Menlo, Consolas, monospace`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  list.forEach((ch, i) => x.fillText(ch, i * S + S / 2, S / 2 + 1));
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return (WPGL.glyphCache[chars] = { tex, n: list.length });
}
function wpGLPostActive(fx) {
  return !!fx && (fx.tone || fx.chroma > 0 || fx.waves > 0 || fx.bloom > 0 || fx.film > 0 || WP_WARP_KINDS.includes(fx.warp) || WP_BLUR_KINDS.includes(fx.blur) || (fx.stylize && fx.stylize !== 'none') || WP_SHEET_KINDS.includes(fx.sheet));
}
/* Runs the post pass over whatever is on ctx and writes the result back. */
function wpGLPost(ctx, w, h, fx, t) {
  const prog = wpGL() && wpGLProgram('post', WPGL_POST);
  if (!prog) return;
  const gl = WPGL.gl, L = prog.locs;
  const { W, H } = wpGLBegin(prog, w, h);
  if (!WPGL.srcTex) WPGL.srcTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, WPGL.srcTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (L.u_tex) gl.uniform1i(L.u_tex, 0);
  const mode = WP_STYLIZE_MODES[fx.stylize] || 0;
  if (mode === 4) {
    const g = wpGLGlyphs(wpAsciiChars(fx));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, g.tex);
    if (L.u_glyphs) gl.uniform1i(L.u_glyphs, 1);
    if (L.u_glyphN) gl.uniform1f(L.u_glyphN, g.n);
    gl.activeTexture(gl.TEXTURE0);
  }
  const m = Math.min(W, H);
  const cell = mode >= 10 && mode <= 12 ? Math.max(2, (0.002 + 0.008 * (fx.stylizeSize ?? 0.4)) * m)
    : Math.max(mode === 4 ? 6 : 2, (0.006 + 0.03 * (fx.stylizeSize ?? 0.4)) * m * (mode === 4 ? 1.3 : 1));
  const tone = fx.tone ? [((fx.toneHue ?? 0.5) - 0.5) * 2 * Math.PI, (fx.toneSat ?? 0.5) * 2, 0.4 + (fx.toneContrast ?? 0.5) * 1.2, ((fx.toneBright ?? 0.5) - 0.5) * 0.6] : [0, 1, 1, 0];
  if (L.u_tone) gl.uniform4f(L.u_tone, tone[0], tone[1], tone[2], tone[3]);
  if (L.u_post) gl.uniform2f(L.u_post, fx.tone && fx.posterize > 0 ? Math.round(2 + fx.posterize * 10) : 0, fx.tone ? (fx.solarize || 0) : 0);
  if (L.u_chroma) gl.uniform1f(L.u_chroma, fx.chroma || 0);
  if (L.u_time) gl.uniform1f(L.u_time, t || 0);
  if (L.u_wave) gl.uniform2f(L.u_wave, fx.waves || 0, fx.wavesSize ?? 0.4);
  const sk = WP_SHEET_KINDS.indexOf(fx.sheet) + 1;
  if (L.u_sheet) gl.uniform4f(L.u_sheet, sk > 0 ? sk : 0, fx.sheetSize ?? 0.5, fx.sheetDepth ?? 0.5, fx.sheetAngle || 0);
  if (L.u_sheet2) gl.uniform4f(L.u_sheet2, fx.sheetSpectrum ?? 0.3, fx.sheetShine ?? 0.5, fx.sheetShade ?? 0.4, fx.sheetFrost ?? 0.15);
  if (L.u_sheet3) gl.uniform2f(L.u_sheet3, fx.sheetHaze || 0, fx.sheetSpeed || 0);
  const wk = WP_WARP_KINDS.indexOf(fx.warp) + 1;
  if (L.u_warp) gl.uniform2f(L.u_warp, wk > 0 ? wk : 0, fx.warpAmount ?? 0.5);
  const bk = WP_BLUR_KINDS.indexOf(fx.blur) + 1;
  if (L.u_blur) gl.uniform3f(L.u_blur, bk > 0 ? bk : 0, fx.blurAmount ?? 0.5, fx.blurFocus ?? 0.5);
  if (L.u_bloom) gl.uniform2f(L.u_bloom, fx.bloom || 0, 0.35 + (fx.bloomThreshold ?? 0.6) * 0.5);
  if (L.u_film) gl.uniform4f(L.u_film, fx.film || 0, fx.film > 0 ? (fx.filmScratches ?? 0.4) : 0, fx.film > 0 ? (fx.filmFlicker ?? 0.3) : 0, fx.film > 0 ? (fx.filmWeave ?? 0.2) : 0);
  if (L.u_mode) gl.uniform1f(L.u_mode, mode);
  if (L.u_cell) gl.uniform1f(L.u_cell, cell);
  if (L.u_ink) gl.uniform1f(L.u_ink, { original: 0, terminal: 1, paper: 2, amber: 3, mono: 4 }[fx.asciiInk] || 0);
  if (L.u_ascii) gl.uniform4f(L.u_ascii, fx.asciiInvert === 'on' ? 1 : 0, fx.asciiContrast ?? 0.27, { auto: 0, black: 1, dim: 2, image: 3 }[fx.asciiBg] || 0, { still: 0, shimmer: 1, rain: 2 }[fx.asciiMotion] || 0);
  if (L.u_ascii2) gl.uniform2f(L.u_ascii2, 0.25 + 0.75 * (fx.asciiOpacity ?? 1), 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  wpGLBlit(ctx, w, h, W, H, mode === 0 || W !== w);
}

/* Touch reactions on the live preview (never in exports): the finger or
   mouse bends the finished frame — a liquid lens, a swirl, a spotlight or
   water rings. u_m = (x, y, strength) in 0..1 uv, u_mode picks the effect. */
const WPGL_TOUCH = `
uniform sampler2D u_tex;
uniform vec3 u_m;      // x, y, strength
uniform vec2 u_v;      // pointer velocity (uv per frame)
uniform float u_rad;   // radius in uv height units
uniform float u_mode;
float thHash(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
vec3 tex(vec2 uv){ return texture2D(u_tex, clamp(uv, 0.0, 1.0)).rgb; }
void main(){
  vec2 asp = vec2(u_res.x / u_res.y, 1.0);
  vec2 d = (v_uv - u_m.xy) * asp;
  float r = length(d);
  float R = u_rad;
  float k = u_m.z * smoothstep(R, 0.0, r);
  vec2 dir = d / max(r, 1e-5) / asp;
  vec2 uv = v_uv;
  vec3 col;
  float m = u_mode;
  if (m < 1.5) {                       /* liquid lens */
    uv = u_m.xy + (v_uv - u_m.xy) * (1.0 - 0.45 * k);
    col = tex(uv);
    float rim = smoothstep(R * 0.9, R, r) * (1.0 - smoothstep(R, R * 1.08, r)) * u_m.z;
    col += rim * 0.18 + k * 0.06;
  } else if (m < 2.5) {                /* swirl */
    float a = 2.6 * k * k;
    vec2 p = v_uv - u_m.xy;
    col = tex(u_m.xy + mat2(cos(a), -sin(a), sin(a), cos(a)) * p);
  } else if (m < 3.5) {                /* spotlight */
    col = tex(v_uv);
    float lit = smoothstep(R * 2.0, 0.0, r);
    col = mix(col, col * (0.35 + 0.65 * lit) + lit * 0.12, u_m.z);
  } else if (m < 4.5) {                /* water rings */
    float wv = sin(r * 70.0 - u_time * 9.0) * exp(-r * 6.0);
    col = tex(v_uv + dir * wv * 0.012 * u_m.z) + wv * 0.06 * u_m.z;
  } else if (m < 5.5) {                /* comet: smear along the motion */
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 8; i++) acc += tex(v_uv - u_v * float(i) * 2.2 * k);
    col = acc / 8.0 + k * 0.05;
  } else if (m < 6.5) {                /* black hole */
    float pull = k * k;
    col = tex(v_uv + dir * pull * R * 0.9);
    col *= smoothstep(R * 0.08, R * 0.32, r) * 0.85 + 0.15 * (1.0 - u_m.z) ;
    col += smoothstep(R * 0.34, R * 0.3, r) * smoothstep(R * 0.26, R * 0.3, r) * vec3(1.0, 0.7, 0.4) * u_m.z;
  } else if (m < 7.5) {                /* prism: split the light */
    vec2 o = dir * k * 0.03;
    col = vec3(tex(v_uv + o).r, tex(v_uv).g, tex(v_uv - o).b);
  } else if (m < 8.5) {                /* shards */
    vec2 g = v_uv * asp * 18.0;
    vec2 id = floor(g + vec2(thHash(floor(g)), 0.0));
    vec2 o = (vec2(thHash(id), thHash(id + 3.7)) - 0.5) * 0.05 * k;
    col = tex(v_uv + o) + (thHash(id + 9.1) - 0.5) * 0.12 * k;
  } else if (m < 9.5) {                /* shockwave */
    float ring = fract(u_time * 0.7) * R * 2.2;
    float band = exp(-pow((r - ring) / (R * 0.09), 2.0)) * u_m.z * (1.0 - ring / (R * 2.2));
    col = tex(v_uv - dir * band * 0.03) + band * 0.12;
  } else if (m < 10.5) {               /* x-ray */
    col = tex(v_uv);
    vec3 inv = vec3(1.0) - col;
    inv *= 0.85 + 0.15 * sin(v_uv.y * u_res.y * 1.2);
    col = mix(col, inv, smoothstep(R, R * 0.92, r) * u_m.z);
  } else if (m < 11.5) {               /* pixels */
    float cell = mix(1.0, 26.0, k);
    vec2 px = v_uv * u_res;
    col = tex((floor(px / cell) + 0.5) * cell / u_res);
  } else if (m < 12.5) {               /* glitch */
    float row = floor(v_uv.y * 46.0 + floor(u_time * 14.0) * 3.0);
    float sh = (thHash(vec2(row, floor(u_time * 14.0))) - 0.5) * 0.12 * k;
    col = vec3(tex(v_uv + vec2(sh * 1.4, 0.0)).r, tex(v_uv + vec2(sh, 0.0)).g, tex(v_uv + vec2(sh * 0.6, 0.0)).b);
  } else if (m < 13.5) {               /* repel */
    col = tex(v_uv - dir * k * R * 0.55);
  } else if (m < 14.5) {               /* push: drag the picture along */
    col = tex(v_uv - u_v * 9.0 * k);
  } else {                             /* glass lens: refraction, rainbow rim, highlight */
    float inside = smoothstep(R, R * 0.97, r);
    float t2 = clamp(r / R, 0.0, 1.0);
    vec2 o = -dir * pow(t2, 3.0) * 0.06 * inside * u_m.z;
    vec2 cs = dir * pow(t2, 4.0) * 0.012 * inside * u_m.z;
    col = vec3(tex(v_uv + o + cs).r, tex(v_uv + o).g, tex(v_uv + o - cs).b);
    float hl = smoothstep(0.5, 0.0, length((d / R) - vec2(-0.35, 0.4))) * 0.35;
    float rim = smoothstep(R * 0.86, R * 0.99, r) * inside * 0.25;
    col += (hl + rim) * u_m.z;
    col = mix(tex(v_uv), col, inside);
    col *= 1.0 - smoothstep(R, R * 1.15, r) * (1.0 - smoothstep(R * 1.15, R * 1.4, r)) * 0.25 * u_m.z;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
const WP_TOUCH_MODES = { lens: 1, swirl: 2, spot: 3, water: 4, comet: 5, blackhole: 6, prism: 7, shards: 8, shockwave: 9, xray: 10, pixels: 11, glitch: 12, repel: 13, push: 14, glasslens: 15 };
function wpGLTouch(ctx, w, h, mode, mx, my, strength, t, vx, vy, radius) {
  const prog = wpGL() && wpGLProgram('touch', WPGL_TOUCH);
  if (!prog) return;
  const gl = WPGL.gl, L = prog.locs;
  const { W, H } = wpGLBegin(prog, w, h);
  if (!WPGL.srcTex) WPGL.srcTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, WPGL.srcTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (L.u_tex) gl.uniform1i(L.u_tex, 0);
  if (L.u_m) gl.uniform3f(L.u_m, mx, 1 - my, strength);
  if (L.u_mode) gl.uniform1f(L.u_mode, WP_TOUCH_MODES[mode] || 1);
  if (L.u_v) gl.uniform2f(L.u_v, vx || 0, -(vy || 0));
  if (L.u_rad) gl.uniform1f(L.u_rad, radius || 0.22);
  if (L.u_time) gl.uniform1f(L.u_time, t || 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  wpGLBlit(ctx, w, h, W, H, true);
}

/* ==========================================================================
   Wallpaper styles (2026)
   ----------------------------------------------------------------
   Every style is a pure function of time: draw(ctx, w, h, T, colors, p,
   rnd), where T is seconds × speed, p holds the style's 0–1 knobs
   (density, size, softness, angle, thickness, depth) and rnd(i) is a
   seeded hash — so a layout is reproducible from its seed, "Layout"
   shuffles only change the seed, and any frame can be re-rendered at any
   size for exports and the seamless video loop. colors[0] is always the
   background; the rest are the foreground palette.
   ========================================================================== */
function wpHashFn(seed) {
  const s = seedToInt(String(seed || 'gradii'));
  return (i) => {
    let x = Math.imul((i | 0) ^ s, 0x9e3779b1);
    x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b);
    x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  };
}
function wpFg(C) { return C.length > 1 ? C.slice(1) : C; }
function wpShade(hex, amt) {
  const { h, s, l } = hexToHsl(hex);
  return hslToHex(h, s, clamp(l + amt * 100, 0, 100));
}
/* Additive glows vanish on a light background (screen on near-white is
   white), so light backgrounds switch to multiply, which darkens into
   the color instead. */
function wpGlowOp(bg) { return wpIsLightHex(bg) ? 'multiply' : 'screen'; }
function wpEase(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
function wpPaletteAt(C, u) {
  const fg = wpFg(C);
  if (fg.length === 1) return fg[0];
  const x = clamp(u, 0, 1) * (fg.length - 1);
  const i = Math.min(fg.length - 2, Math.floor(x));
  return wpLerpColor(fg[i], fg[i + 1], x - i);
}
/* The soft, drifting color field the glass styles sit on. */
function wpColorField(ctx, w, h, T, C, rnd) {
  const bg = C[0];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(bg);
  const fg = wpFg(C);
  const m = Math.max(w, h);
  fg.forEach((c, i) => {
    const ph = rnd(i * 3 + 11) * 6.283;
    const cx = w * (0.5 + 0.38 * Math.sin(T * 0.23 + ph));
    const cy = h * (0.5 + 0.38 * Math.cos(T * 0.19 + ph * 1.4));
    const r = m * (0.42 + 0.1 * Math.sin(T * 0.3 + i));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, c);
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.globalCompositeOperation = 'source-over';
}

/* ---- Glass ---- */
function wpStyleFrostedGlass(ctx, w, h, T, C, p, rnd) {
  wpColorField(ctx, w, h, T, C, rnd);
  wpDrawPanes(ctx, w, h, T, wpObjects(p.env, 'pane', 1 + Math.round(p.density * 7), p.size), p.softness, 1);
}
function wpStyleLiquidGlass(ctx, w, h, T, C, p, rnd) {
  wpColorField(ctx, w, h, T, C, rnd);
  wpDrawDrops(ctx, w, h, T, wpObjects(p.env, 'drop', 2 + Math.round(p.density * 22), p.size), p.depth, 1);
}
function wpStyleFlutedGlass(ctx, w, h, T, C, p, rnd) {
  wpColorField(ctx, w, h, T * 1.6, C, rnd);
  wpFlutedGlass(ctx, w, h, p.size, p.depth, 1);
}
/* ---- Abstract ---- */
function wpStyleSilk(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const n = 3 + Math.round(p.density * 5);
  const diag = Math.hypot(w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((p.angle - 0.5) * Math.PI * 0.9);
  const W = diag, H = diag;
  const band = (H / n) * (1.3 + p.size);
  for (let i = 0; i < n; i++) {
    const color = wpFg(C)[i % wpFg(C).length];
    const y0 = -H / 2 + (i + 0.3) * (H / n);
    const f = 1.2 + rnd(i * 4 + 1) * 1.6, ph = rnd(i * 4 + 2) * 6.28, A = band * 0.45;
    const top = [], bot = [];
    const S = Math.max(96, Math.ceil(W / 4));
    for (let s = 0; s <= S; s++) {
      const x = -W / 2 + (W * s) / S;
      const u = s / S;
      const y = y0 + A * Math.sin(u * 6.283 * f + T * 0.35 + ph) + A * 0.4 * Math.sin(u * 6.283 * 2.3 - T * 0.22 + ph);
      top.push([x, y]);
      bot.push([x, y + band * (0.75 + 0.25 * Math.sin(u * 6.283 * 1.3 + T * 0.3 + i))]);
    }
    ctx.beginPath();
    top.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (let k = bot.length - 1; k >= 0; k--) ctx.lineTo(bot[k][0], bot[k][1]);
    ctx.closePath();
    const lg = ctx.createLinearGradient(0, y0 - A, 0, y0 + band + A);
    lg.addColorStop(0, wpShade(color, 0.08));
    lg.addColorStop(0.18, wpShade(color, 0.2));
    lg.addColorStop(0.42, color);
    lg.addColorStop(0.7, wpShade(color, -0.12));
    lg.addColorStop(1, wpShade(color, -0.3));
    ctx.shadowColor = `rgba(0,0,0,${0.08 + 0.22 * p.depth})`;
    ctx.shadowBlur = m * 0.07;
    ctx.shadowOffsetY = m * 0.01;
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowOffsetY = 0;
  }
  ctx.restore();
}
function wpStyleInk(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(C[0]);
  const fg = wpFg(C);
  wpObjects(p.env, 'cloud', 10 + Math.round(p.density * 28), p.size).forEach((o, i) => {
    const c = fg[(o.c ?? i) % fg.length];
    const { x: cx, y: cy } = wpObjAt(o, T, w, h);
    const r = o.s * m;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((o.r || 0) + (o.pin || wpFreezeObjects ? 0 : T * 0.05 * ((o.sp || 1) - 1) * 4));
    ctx.scale(1.9, 0.65 + 0.3 * p.softness);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, wpHexToRgba(c, 0.42));
    g.addColorStop(0.55, wpHexToRgba(c, 0.18));
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 6.283);
    ctx.fill();
    ctx.restore();
  });
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineWidth = Math.max(1, m * 0.002);
  for (let j = 0; j < 8; j++) {
    const c = fg[j % fg.length];
    ctx.strokeStyle = wpHexToRgba(c, 0.18);
    ctx.beginPath();
    const x0 = w * rnd(j * 9 + 50), y0 = h * rnd(j * 9 + 51);
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(
      x0 + Math.sin(T * 0.1 + j) * w * 0.4, y0 + h * 0.2,
      w * rnd(j * 9 + 52) + Math.cos(T * 0.12 + j) * w * 0.2, h * rnd(j * 9 + 53),
      w * rnd(j * 9 + 54), h * rnd(j * 9 + 55));
    ctx.stroke();
  }
}
function wpStylePaperLayers(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const n = 4 + Math.round(p.density * 6);
  for (let i = 0; i < n; i++) {
    const u = i / Math.max(1, n - 1);
    const color = wpPaletteAt(C, u);
    const yBase = h * (0.12 + 0.86 * (i + 1) / (n + 0.4));
    const A = h * 0.035 * (0.5 + p.size * 1.5);
    const f = 1 + rnd(i * 3 + 1) * 1.5, ph = rnd(i * 3 + 2) * 6.28, dir = i % 2 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(0, h);
    const S = Math.max(80, Math.ceil(w / 4));
    for (let s = 0; s <= S; s++) {
      const x = (w * s) / S, v = s / S;
      ctx.lineTo(x, yBase + A * Math.sin(v * 6.283 * f + T * 0.25 * dir + ph) + A * 0.45 * Math.sin(v * 6.283 * 2.7 - T * 0.18 + ph));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.shadowColor = `rgba(0,0,0,${0.12 + 0.35 * p.depth})`;
    ctx.shadowBlur = m * (0.01 + 0.04 * p.depth);
    ctx.shadowOffsetY = -m * 0.006;
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.shadowColor = 'transparent';
}
function wpStyleBauhaus(ctx, w, h, T, C, p, rnd) {
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const cols = 3 + Math.round(p.density * 5);
  const s = w / cols;
  const rows = Math.ceil(h / s);
  const pad = s * 0.06 * (1 - p.size);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const x = i * s, y = j * s;
      const c1 = fg[Math.floor(rnd(k * 5 + 1) * fg.length)];
      const c2 = fg[Math.floor(rnd(k * 5 + 2) * fg.length)] === c1 ? C[0] : fg[Math.floor(rnd(k * 5 + 2) * fg.length)];
      if (rnd(k * 5 + 3) < 0.3) { ctx.fillStyle = c2; ctx.fillRect(x, y, s, s); }
      const phase = T * 0.22 + rnd(k * 5 + 4) * 5;
      const turn = Math.floor(rnd(k * 5) * 4) + Math.floor(phase) + wpEase(((phase % 1) - 0.78) / 0.22);
      ctx.save();
      ctx.translate(x + s / 2, y + s / 2);
      ctx.rotate(turn * Math.PI / 2);
      const r = s / 2 - pad;
      ctx.fillStyle = c1;
      ctx.beginPath();
      switch (Math.floor(rnd(k * 5 + 7) * 6)) {
        case 0: ctx.arc(0, 0, r, 0, 6.283); break;
        case 1: ctx.moveTo(-r, r); ctx.arc(0, r, r, Math.PI, 0); break;
        case 2: ctx.moveTo(-r, -r); ctx.arc(-r, -r, r * 2, 0, Math.PI / 2); break;
        case 3: ctx.rect(-r, -r, r * 2, r * 0.55); ctx.rect(-r, r * 0.45, r * 2, r * 0.55); break;
        case 4: ctx.moveTo(-r, r); ctx.lineTo(r, r); ctx.lineTo(-r, -r); break;
        default: ctx.rect(-r, -r, r * 2, r * 2); ctx.fill(); ctx.fillStyle = c2 === c1 ? C[0] : c2; ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, 6.283);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
}
function wpStyleOrbs(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, wpShade(C[0], 0.05));
  g.addColorStop(1, wpShade(C[0], -0.05));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const objs = wpObjects(p.env, 'orb', 3 + Math.round(p.density * 12), p.size);
  objs.map((o, i) => ({ o, r: o.s * m, pos: wpObjAt(o, T, w, h), c: fg[(o.c ?? i) % fg.length] }))
    .sort((a, b) => a.r - b.r)
    .forEach(({ r, pos, c }) => {
      const cx = pos.x, cy = pos.y;
      const off = r * (0.9 + p.depth * 0.6);
      const sh = ctx.createRadialGradient(cx, cy + off, 0, cx, cy + off, r * 1.1);
      sh.addColorStop(0, `rgba(0,0,0,${0.18 + 0.2 * p.depth})`);
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = sh;
      ctx.fillRect(cx - r * 1.2, cy, r * 2.4, r * 2.4);
      const body = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.05, cx, cy, r);
      body.addColorStop(0, wpShade(c, 0.3));
      body.addColorStop(0.5, c);
      body.addColorStop(1, wpShade(c, -0.35));
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 6.283);
      ctx.fill();
      // rim light from behind, then the specular highlight
      ctx.strokeStyle = wpHexToRgba(wpShade(c, 0.35), 0.35);
      ctx.lineWidth = Math.max(1, r * 0.03);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.985, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.38, cy - r * 0.45, r * 0.22, r * 0.12, -0.6, 0, 6.283);
      ctx.fill();
    });
}
function wpStyleHolo(ctx, w, h, T, C, p) {
  const ang = p.angle * Math.PI;
  const dx = Math.cos(ang) * w, dy = Math.sin(ang) * h;
  const base = ctx.createLinearGradient(w / 2 - dx / 2, h / 2 - dy / 2, w / 2 + dx / 2, h / 2 + dy / 2);
  C.forEach((c, i) => base.addColorStop(i / Math.max(1, C.length - 1), c));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  for (let k = 0; k < 3; k++) {
    const a = ang + (k * 40 + Math.sin(T * 0.2 + k) * 25) * Math.PI / 180;
    const cx = w / 2, cy = h / 2, L = Math.hypot(w, h) / 2;
    const g = ctx.createLinearGradient(cx - Math.cos(a) * L, cy - Math.sin(a) * L, cx + Math.cos(a) * L, cy + Math.sin(a) * L);
    const h0 = (T * 25 + k * 70) % 360;
    for (let s = 0; s <= 6; s++) g.addColorStop(s / 6, `hsl(${(h0 + s * 60) % 360}, 90%, 65%)`);
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  const off = ((T * 0.15) % 1.6) - 0.3;
  const sheen = ctx.createLinearGradient(0, 0, w, h);
  sheen.addColorStop(clamp(off - 0.12, 0, 1), 'rgba(255,255,255,0)');
  sheen.addColorStop(clamp(off, 0, 1), 'rgba(255,255,255,0.55)');
  sheen.addColorStop(clamp(off + 0.12, 0, 1), 'rgba(255,255,255,0)');
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.8;
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);
  // fine crinkle lines, like foil
  ctx.globalAlpha = 0.12 + 0.2 * p.density;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = Math.max(3, Math.min(w, h) / 90);
  for (let x = -h; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x + h * 0.6, h); }
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}
function wpStyleTopo(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const step = m / (34 + p.density * 36);
  const cols = Math.ceil(w / step) + 1, rows = Math.ceil(h / step) + 1;
  const sc = (2.2 + 3 * (1 - p.size)) / m;
  const ph1 = rnd(1) * 6.28, ph2 = rnd(2) * 6.28, ph3 = rnd(3) * 6.28;
  const v = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * step, y = j * step;
      v[j * cols + i] = Math.sin(x * sc + T * 0.12 + ph1) * Math.cos(y * sc * 0.9 - T * 0.09)
        + 0.6 * Math.sin((x + y) * sc * 0.7 + ph2 + T * 0.1)
        + 0.4 * Math.cos(x * sc * 1.6 - y * sc * 1.1 + ph3);
    }
  }
  const L = 7 + Math.round(p.density * 9);
  ctx.lineWidth = Math.max(1, m * (0.002 + 0.007 * p.thickness));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let l = 0; l < L; l++) {
    const th = -1.7 + (3.4 * (l + 0.5)) / L;
    ctx.strokeStyle = wpPaletteAt(C, l / Math.max(1, L - 1));
    ctx.beginPath();
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = v[j * cols + i], b = v[j * cols + i + 1], c = v[(j + 1) * cols + i + 1], d = v[(j + 1) * cols + i];
        const idx = (a > th ? 8 : 0) | (b > th ? 4 : 0) | (c > th ? 2 : 0) | (d > th ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const x = i * step, y = j * step;
        const top = [x + step * (th - a) / (b - a), y];
        const right = [x + step, y + step * (th - b) / (c - b)];
        const bottom = [x + step * (th - d) / (c - d), y + step];
        const left = [x, y + step * (th - a) / (d - a)];
        const seg = (P, Q) => { ctx.moveTo(P[0], P[1]); ctx.lineTo(Q[0], Q[1]); };
        switch (idx) {
          case 1: case 14: seg(left, bottom); break;
          case 2: case 13: seg(bottom, right); break;
          case 3: case 12: seg(left, right); break;
          case 4: case 11: seg(top, right); break;
          case 6: case 9: seg(top, bottom); break;
          case 7: case 8: seg(left, top); break;
          case 5: seg(left, top); seg(bottom, right); break;
          case 10: seg(top, right); seg(left, bottom); break;
        }
      }
    }
    ctx.stroke();
  }
}
function wpStyleGrainyPoster(ctx, w, h, T, C, p, rnd) {
  const M = Math.max(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  wpBlobObjects(p.env, fg.length, p.size).forEach((o, i) => {
    const c = fg[(o.c ?? i) % fg.length];
    const { x: cx, y: cy } = wpObjAt(o, T * 0.4, w, h);
    const r = o.s * M * 1.2;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, c);
    g.addColorStop(0.45 * (1 - p.softness) + 0.1, wpHexToRgba(c, 0.85));
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  wpGrain(ctx, w, h, 0.3 + 0.5 * p.density, T);
}
/* Color blobs: one per foreground color. Stored (edited) blobs are kept,
   and any color added later gets a default blob of its own. */
function wpBlobObjects(env, n, size) {
  const auto = wpGenObjects('blob', n, size, env && env.seed);
  const stored = env && env.objects && env.objects.blob;
  if (!Array.isArray(stored)) return auto;
  return stored.length >= n ? stored : stored.concat(auto.slice(stored.length));
}
/* ---- Your photo as the wallpaper base ----
   The photo stays in memory only (never in links or storage). It is
   cover-fitted, gently zoomed and drifts on a slow loop, so every effect,
   Stylize (ASCII, halftone…) and the live video work on it like any style. */
var wpPhoto = null; /* var: read by normalizeWallpaperState, which can run earlier */
function wpSetPhotoFromImage(img) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!iw || !ih) return false;
  const k = Math.min(1, 4096 / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.round(iw * k); c.height = Math.round(ih * k);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  wpPhoto = c;
  return true;
}
function wpStylePhoto(ctx, w, h, T, C, p, rnd) {
  if (!wpPhoto) {
    wpColorField(ctx, w, h, T, C, rnd);
    const m = Math.min(w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = wpIsLightHex(C[0]) ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.8)';
    ctx.font = `600 ${Math.round(m * 0.09)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+ Photo', w / 2, h / 2);
    ctx.restore();
    return;
  }
  const iw = wpPhoto.width, ih = wpPhoto.height;
  const zoom = 1.02 + 0.4 * p.size;
  const sc = Math.max(w / iw, h / ih) * zoom;
  const dw = iw * sc, dh = ih * sc;
  const mx = (dw - w) / 2, my = (dh - h) / 2;
  const a = p.depth;
  const ox = mx * a * Math.sin(T * 0.21 + rnd(3) * 6.283);
  const oy = my * a * Math.cos(T * 0.17 + rnd(4) * 6.283);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(wpPhoto, (w - dw) / 2 + ox, (h - dh) / 2 + oy, dw, dh);
  ctx.restore();
}

function wpStyleFlowingMesh(ctx, w, h, T, C, p) {
  const M = Math.max(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = wpGlowOp(C[0]);
  const fg = wpFg(C);
  wpBlobObjects(p.env, fg.length, p.size).forEach((o, i) => {
    const c = fg[(o.c ?? i) % fg.length];
    const { x: cx, y: cy } = wpObjAt(o, T, w, h);
    const r = o.s * M * (1 + (o.pin || wpFreezeObjects ? 0 : 0.2 * Math.sin(T + i)));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, c);
    g.addColorStop(1, wpHexToRgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.globalCompositeOperation = 'source-over';
}
/* ---- Patterns ---- */
function wpStyleTruchet(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const c = m / (4 + p.density * 10);
  const cols = Math.ceil(w / c), rows = Math.ceil(h / c);
  const lg = ctx.createLinearGradient(0, 0, w, h);
  wpFg(C).forEach((col, i, arr) => lg.addColorStop(arr.length > 1 ? i / (arr.length - 1) : 0, col));
  ctx.strokeStyle = lg;
  ctx.lineWidth = c * (0.08 + 0.3 * p.thickness);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const phase = T * 0.2 + rnd(k + 999) * 5;
      const turn = (rnd(k) < 0.5 ? 0 : 1) + Math.floor(phase) + wpEase(((phase % 1) - 0.85) / 0.15);
      ctx.save();
      ctx.translate(i * c + c / 2, j * c + c / 2);
      ctx.rotate(turn * Math.PI / 2);
      ctx.moveTo(0, -c / 2);
      ctx.arc(-c / 2, -c / 2, c / 2, 0, Math.PI / 2);
      ctx.moveTo(0, c / 2);
      ctx.arc(c / 2, c / 2, c / 2, Math.PI, Math.PI * 1.5);
      ctx.restore();
    }
  }
  ctx.stroke();
}
function wpStyleHalftone(ctx, w, h, T, C, p) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const s = m / (16 + p.density * 36);
  const R = Math.hypot(w, h) / 2;
  const bins = 6;
  const paths = Array.from({ length: bins }, () => []);
  const ang = p.angle * Math.PI / 2;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let gy = -R; gy < R; gy += s) {
    for (let gx = -R; gx < R; gx += s) {
      const x = w / 2 + gx * ca - gy * sa, y = h / 2 + gx * sa + gy * ca;
      if (x < -s || y < -s || x > w + s || y > h + s) continue;
      const d = Math.hypot(x - w / 2, y - h * 0.4) / R;
      const v = 0.5 + 0.5 * Math.sin(d * 9 - T * 0.9) * Math.cos(gx / R * 3 + T * 0.3);
      const r = s * 0.5 * (0.08 + 0.92 * v) * (0.6 + 0.7 * p.size);
      const b = Math.min(bins - 1, Math.floor(((y / h) + 0.5 * v) / 1.5 * bins));
      paths[Math.max(0, b)].push(x, y, r);
    }
  }
  paths.forEach((arr, b) => {
    ctx.fillStyle = wpPaletteAt(C, b / (bins - 1));
    ctx.beginPath();
    for (let q = 0; q < arr.length; q += 3) { ctx.moveTo(arr[q] + arr[q + 2], arr[q + 1]); ctx.arc(arr[q], arr[q + 1], arr[q + 2], 0, 6.283); }
    ctx.fill();
  });
}
function wpStyleIsoCubes(ctx, w, h, T, C, p) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const s = m / (4 + p.density * 9);
  const cw = s * Math.sqrt(3), rowH = s * 1.5;
  for (let j = -1; j * rowH < h + s; j++) {
    for (let i = -1; i * cw < w + cw; i++) {
      const cx = i * cw + (j % 2 ? cw / 2 : 0), cy = j * rowH;
      const wave = (Math.sin(i * 0.55 + T * 0.6) + Math.cos(j * 0.45 - T * 0.5) + 2) / 4;
      const base = fg[Math.floor(wave * fg.length) % fg.length];
      const lift = -s * 0.3 * p.depth * wave;
      const top = wpShade(base, 0.14), left = base, right = wpShade(base, -0.18);
      const y = cy + lift;
      // Each face is also stroked in its own color: anti-aliased edges of
      // two touching fills otherwise leave a faint hairline seam.
      ctx.lineWidth = 1;
      ctx.fillStyle = ctx.strokeStyle = top;
      ctx.beginPath(); ctx.moveTo(cx, y - s); ctx.lineTo(cx + cw / 2, y - s / 2); ctx.lineTo(cx, y); ctx.lineTo(cx - cw / 2, y - s / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle = left;
      ctx.beginPath(); ctx.moveTo(cx - cw / 2, y - s / 2); ctx.lineTo(cx, y); ctx.lineTo(cx, y + s); ctx.lineTo(cx - cw / 2, y + s / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle = right;
      ctx.beginPath(); ctx.moveTo(cx + cw / 2, y - s / 2); ctx.lineTo(cx, y); ctx.lineTo(cx, y + s); ctx.lineTo(cx + cw / 2, y + s / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }
}
function wpStyleRetroStripes(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const groups = 1 + Math.round(p.density * 3);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(p.angle * Math.PI * 2);
  ctx.translate(-w / 2, -h / 2);
  for (let g = 0; g < groups; g++) {
    const cx = w * (groups === 1 ? 0.5 : 0.1 + 0.8 * (g / (groups - 1))) + (rnd(g) - 0.5) * w * 0.15;
    const cy = h * (0.55 + 0.45 * rnd(g + 7));
    const R = m * (0.4 + 0.5 * p.size) * (0.7 + 0.4 * rnd(g + 3));
    const nb = 5 + Math.round(p.thickness * 4);
    for (let k = 0; k < nb; k++) {
      const r = R * (1 - k / nb) + Math.sin(T * 0.5 + k + g) * m * 0.006;
      if (r <= 0) continue;
      ctx.fillStyle = k === nb - 1 ? C[0] : fg[(k + g) % fg.length];
      ctx.beginPath();
      ctx.moveTo(cx - r, cy);
      ctx.arc(cx, cy, r, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}
function wpStyleFlowField(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const N = 150 + Math.round(p.density * 850);
  const steps = 18 + Math.round(p.size * 40);
  const len = m * 0.007;
  const sc = 3.2 / m;
  const ph = rnd(1) * 6.28;
  const turn = Math.PI * (0.7 + p.depth);
  ctx.lineWidth = Math.max(0.6, m * (0.0008 + 0.004 * p.thickness));
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.75;
  fg.forEach((col, ci) => {
    ctx.strokeStyle = col;
    ctx.beginPath();
    for (let i = ci; i < N; i += fg.length) {
      let x = rnd(i * 2 + 10) * w, y = rnd(i * 2 + 11) * h;
      ctx.moveTo(x, y);
      for (let s = 0; s < steps; s++) {
        const a = (Math.sin(x * sc + T * 0.2) + Math.cos(y * sc * 1.3 - T * 0.15) + Math.sin((x + y) * sc * 0.7 + ph)) * turn / 3;
        x += Math.cos(a) * len; y += Math.sin(a) * len;
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
}
function wpStyleSeigaiha(ctx, w, h, T, C, p) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C);
  const r = m / (3 + p.density * 7);
  const rings = 3 + Math.round(p.thickness * 3);
  for (let j = 0; j * (r / 2) < h + r * 2; j++) {
    const off = (j % 2 ? r : 0);
    for (let i = -1; i * 2 * r < w + r * 2; i++) {
      const cx = i * 2 * r + off + Math.sin(T * 0.5 + j * 0.4) * r * 0.08;
      const cy = j * (r / 2);
      for (let k = 0; k < rings; k++) {
        const rr = r * (1 - k / rings) * 0.98;
        ctx.fillStyle = k % 2 ? C[0] : fg[(j + k / 2 + i) % fg.length | 0];
        ctx.beginPath();
        ctx.moveTo(cx - rr, cy);
        ctx.arc(cx, cy, rr, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}
function wpStyleTerrazzo(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  ctx.fillStyle = C[0];
  ctx.fillRect(0, 0, w, h);
  const fg = wpFg(C).concat(wpFg(C).map(c => wpShade(c, -0.15)));
  const n = 60 + Math.round(p.density * 300);
  for (let i = 0; i < n; i++) {
    const q = rnd(i * 9 + 1);
    const s = m * (0.008 + 0.05 * p.size) * (0.3 + q * q * 1.7);
    const x = rnd(i * 9 + 2) * w + Math.sin(T * 0.1 + i) * m * 0.003;
    const y = rnd(i * 9 + 3) * h + Math.cos(T * 0.08 + i) * m * 0.003;
    const rot = rnd(i * 9 + 4) * 6.28 + T * 0.02 * (rnd(i * 9 + 5) - 0.5);
    const verts = 5 + Math.floor(rnd(i * 9 + 6) * 3);
    ctx.fillStyle = fg[Math.floor(rnd(i * 9 + 7) * fg.length)];
    ctx.beginPath();
    for (let v = 0; v < verts; v++) {
      const a = rot + (v / verts) * 6.283;
      const rr = s * (0.6 + 0.5 * rnd(i * 31 + v));
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      v ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
}
function wpStyleSynthwave(ctx, w, h, T, C, p, rnd) {
  const m = Math.min(w, h);
  const fg = wpFg(C);
  const c1 = fg[0], c2 = fg[1 % fg.length], c3 = fg[2 % fg.length];
  const hz = h * 0.58;
  const sky = ctx.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, wpShade(C[0], -0.05));
  sky.addColorStop(1, wpShade(c1, -0.1));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, hz);
  // stars
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  for (let i = 0; i < 60; i++) {
    const tw = 0.5 + 0.5 * Math.sin(T * 2 + i);
    ctx.globalAlpha = 0.3 + 0.5 * tw;
    ctx.fillRect(rnd(i * 2) * w, rnd(i * 2 + 1) * hz * 0.7, Math.max(1, m * 0.002), Math.max(1, m * 0.002));
  }
  ctx.globalAlpha = 1;
  // sun
  const R = m * (0.16 + 0.16 * p.size);
  const sx = w / 2, sy = hz - R * 0.35;
  const sun = ctx.createLinearGradient(0, sy - R, 0, sy + R);
  sun.addColorStop(0, c3);
  sun.addColorStop(1, c2);
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, R, 0, 6.283);
  ctx.clip();
  ctx.fillStyle = sun;
  ctx.fillRect(sx - R, sy - R, R * 2, R * 2);
  const scroll = (T * 0.3) % 1;
  ctx.fillStyle = sky;
  for (let k = 0; k < 8; k++) {
    const yy = sy + R * (0.05 + (k + scroll) * 0.13);
    ctx.fillRect(sx - R, yy, R * 2, R * 0.015 * (k + scroll + 1) * 2);
  }
  ctx.restore();
  // mountains
  ctx.fillStyle = wpShade(C[0], 0.04);
  ctx.beginPath();
  ctx.moveTo(0, hz);
  for (let i = 0; i <= 12; i++) ctx.lineTo((w * i) / 12, hz - (i % 2 ? 1 : 0.35) * m * 0.08 * (0.5 + rnd(i + 40)));
  ctx.lineTo(w, hz);
  ctx.closePath();
  ctx.fill();
  // floor + perspective grid
  ctx.fillStyle = C[0];
  ctx.fillRect(0, hz, w, h - hz);
  ctx.strokeStyle = c2;
  ctx.shadowColor = c2;
  ctx.shadowBlur = m * 0.01;
  ctx.lineWidth = Math.max(1, m * (0.0015 + 0.003 * p.thickness));
  ctx.beginPath();
  const lanes = 8 + Math.round(p.density * 12);
  for (let k = -lanes; k <= lanes; k++) {
    ctx.moveTo(w / 2 + k * w * 0.02, hz);
    ctx.lineTo(w / 2 + k * w * 0.35, h);
  }
  const zoff = (T * 0.6) % 1;
  for (let z = 1; z < 14; z++) {
    const d = (z - zoff);
    if (d <= 0.2) continue;
    const y = hz + (h - hz) * (1 / d) * 0.55;
    if (y > h) continue;
    ctx.moveTo(0, y); ctx.lineTo(w, y);
  }
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  const glow = ctx.createLinearGradient(0, hz - m * 0.03, 0, hz + m * 0.03);
  glow.addColorStop(0, wpHexToRgba(c2, 0));
  glow.addColorStop(0.5, wpHexToRgba(c2, 0.6));
  glow.addColorStop(1, wpHexToRgba(c2, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, hz - m * 0.03, w, m * 0.06);
}

/* Registry. Order within a category is the gallery order. pro: needs Pro.
   params: which knobs the Adjust card shows for this style. Legacy styles
   keep their original (ctx, w, h, t, colors, speed) signature. */
const WP_CATEGORIES = [
  { id: 'shader', name: 'Signature' },
  { id: 'photo', name: 'Photo' },
  { id: 'glass', name: 'Glass' },
  { id: 'abstract', name: 'Abstract' },
  { id: 'patterns', name: 'Patterns' },
  { id: 'classic', name: 'Classic' },
  { id: 'motion', name: 'Motion' },
];
const WP_PARAM_LABELS = { density: 'Amount', size: 'Size', softness: 'Softness', angle: 'Angle', thickness: 'Line weight', depth: 'Depth' };
const WP_STYLES = [
  { id: 'photo', name: 'Your Photo', cat: 'photo', params: ['size', 'depth'], labels: { size: 'Zoom', depth: 'Drift' }, draw: wpStylePhoto },
  { id: 'glVortex', name: 'Vortex', cat: 'shader', params: ['density', 'size', 'softness'], labels: { density: 'Arms', size: 'Twist' }, draw: wpGLStyle('swirl') },
  { id: 'glMolten', name: 'Molten', cat: 'shader', params: ['size', 'softness', 'depth'], labels: { depth: 'Contrast' }, draw: wpGLStyle('molten') },
  { id: 'glReeds', name: 'Glass Reeds', cat: 'shader', params: ['density', 'size', 'depth'], labels: { density: 'Reeds', depth: 'Refraction' }, draw: wpGLStyle('reeds') },
  { id: 'glSatin', name: 'Satin', cat: 'shader', pro: true, params: ['density', 'size', 'softness', 'angle', 'depth'], labels: { density: 'Folds', softness: 'Sheen' }, draw: wpGLStyle('silk') },
  { id: 'glMarble', name: 'Marble', cat: 'shader', pro: true, params: ['size', 'thickness', 'softness', 'depth'], labels: { thickness: 'Veins', depth: 'Swirl' }, draw: wpGLStyle('marble') },
  { id: 'glPolar', name: 'Polar Lights', cat: 'shader', pro: true, params: ['density', 'size', 'depth'], labels: { density: 'Rays', size: 'Spread', depth: 'Brightness' }, draw: wpGLStyle('aurora') },
  { id: 'glIridescent', name: 'Iridescent', cat: 'shader', pro: true, params: ['density', 'size', 'softness', 'depth'], labels: { density: 'Bands', depth: 'Rainbow' }, draw: wpGLStyle('holo') },
  { id: 'glCaustics', name: 'Caustics', cat: 'shader', pro: true, params: ['size', 'thickness', 'softness'], labels: { thickness: 'Light', softness: 'Sharpness' }, draw: wpGLStyle('caustics') },
  { id: 'frostedGlass', name: 'Frosted Glass', cat: 'glass', params: ['density', 'size', 'softness'], labels: { density: 'Quantity' }, objects: ['pane'], draw: wpStyleFrostedGlass },
  { id: 'flutedGlass', name: 'Fluted Glass', cat: 'glass', params: ['size', 'depth'], draw: wpStyleFlutedGlass },
  { id: 'liquidGlass', name: 'Liquid Glass', cat: 'glass', pro: true, params: ['density', 'size', 'depth'], labels: { density: 'Quantity', depth: 'Magnify' }, objects: ['drop'], draw: wpStyleLiquidGlass },
  { id: 'grainyPoster', name: 'Grainy Poster', cat: 'abstract', params: ['density', 'size', 'softness'], labels: { density: 'Grain' }, objects: ['blob'], draw: wpStyleGrainyPoster },
  { id: 'paperLayers', name: 'Paper Layers', cat: 'abstract', params: ['density', 'size', 'depth'], draw: wpStylePaperLayers },
  { id: 'silk', name: 'Silk Folds', cat: 'abstract', pro: true, params: ['density', 'size', 'angle', 'depth'], draw: wpStyleSilk },
  { id: 'ink', name: 'Ink in Water', cat: 'abstract', pro: true, params: ['density', 'size', 'softness'], labels: { density: 'Quantity' }, objects: ['cloud'], draw: wpStyleInk },
  { id: 'orbs', name: 'Glossy Orbs', cat: 'abstract', pro: true, params: ['density', 'size', 'depth'], labels: { density: 'Quantity' }, objects: ['orb'], draw: wpStyleOrbs },
  { id: 'holo', name: 'Holographic', cat: 'abstract', pro: true, params: ['angle', 'density'], draw: wpStyleHolo },
  { id: 'topo', name: 'Topographic', cat: 'abstract', pro: true, params: ['density', 'size', 'thickness'], draw: wpStyleTopo },
  { id: 'bauhaus', name: 'Bauhaus', cat: 'patterns', params: ['density', 'size'], draw: wpStyleBauhaus },
  { id: 'halftone', name: 'Halftone', cat: 'patterns', params: ['density', 'size', 'angle'], draw: wpStyleHalftone },
  { id: 'retroStripes', name: 'Retro Stripes', cat: 'patterns', params: ['density', 'size', 'thickness', 'angle'], draw: wpStyleRetroStripes },
  { id: 'truchet', name: 'Truchet Tiles', cat: 'patterns', pro: true, params: ['density', 'thickness'], draw: wpStyleTruchet },
  { id: 'isoCubes', name: 'Iso Cubes', cat: 'patterns', pro: true, params: ['density', 'depth'], draw: wpStyleIsoCubes },
  { id: 'flowField', name: 'Flow Field', cat: 'patterns', pro: true, params: ['density', 'size', 'thickness', 'depth'], draw: wpStyleFlowField },
  { id: 'seigaiha', name: 'Seigaiha Waves', cat: 'patterns', pro: true, params: ['density', 'thickness'], draw: wpStyleSeigaiha },
  { id: 'terrazzo', name: 'Terrazzo', cat: 'patterns', pro: true, params: ['density', 'size'], draw: wpStyleTerrazzo },
  { id: 'synthwave', name: 'Synthwave', cat: 'patterns', pro: true, params: ['density', 'size', 'thickness'], draw: wpStyleSynthwave },
  { id: 'flowingMesh', name: 'Flowing Mesh', cat: 'classic', params: ['size'], objects: ['blob'], draw: wpStyleFlowingMesh },
  { id: 'auroraFlow', name: 'Aurora Flow', cat: 'classic', legacy: wpDrawAuroraFlow },
  { id: 'radialPulse', name: 'Radial Pulse', cat: 'classic', legacy: wpDrawRadialPulse },
  { id: 'conicSpin', name: 'Conic Spin', cat: 'classic', legacy: wpDrawConicSpin },
  { id: 'waveBands', name: 'Wave Bands', cat: 'classic', legacy: wpDrawWaveBands },
  { id: 'starfield', name: 'Starfield', cat: 'motion', pro: true, legacy: wpDrawStarfield },
  { id: 'plasma', name: 'Plasma', cat: 'motion', pro: true, legacy: wpDrawPlasma },
  { id: 'ripple', name: 'Ripple', cat: 'motion', pro: true, legacy: wpDrawRipple },
  { id: 'voronoi', name: 'Voronoi Cells', cat: 'motion', pro: true, legacy: wpDrawVoronoi },
  { id: 'kaleidoscope', name: 'Kaleidoscope', cat: 'motion', pro: true, legacy: wpDrawKaleidoscope },
  { id: 'perlinClouds', name: 'Cloud Drift', cat: 'motion', pro: true, legacy: wpDrawPerlinClouds },
  { id: 'lavaLamp', name: 'Lava Lamp', cat: 'motion', pro: true, legacy: wpDrawLavaLamp },
  { id: 'moire', name: 'Moiré', cat: 'motion', pro: true, legacy: wpDrawMoire },
];
const WP_STYLE_MAP = Object.fromEntries(WP_STYLES.map(s => [s.id, s]));
const WP_DEFAULT_PARAMS = { density: 50, size: 50, softness: 50, angle: 10, thickness: 45, depth: 50 };

function wpRenderStyle(id, ctx, w, h, t, colors, speed, params, seed, env) {
  const st = WP_STYLE_MAP[id] || WP_STYLE_MAP.flowingMesh;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  if (st.legacy) st.legacy(ctx, w, h, t, colors, speed);
  else {
    const src = Object.assign({}, WP_DEFAULT_PARAMS, params || {});
    const p = {};
    Object.keys(WP_DEFAULT_PARAMS).forEach(k => { p[k] = clamp(Number(src[k]) || 0, 0, 100) / 100; });
    p.env = env || { seed };
    st.draw(ctx, w, h, t * speed, colors, p, wpHashFn(seed));
  }
  ctx.restore();
}
/* One full frame: style, optional layered second style, then effects. */
function wpRenderScene(ctx, w, h, t, s, opts) {
  const colors = s.timeOfDayTint ? wpApplyTimeOfDayTint(s.colors) : s.colors;
  const env = { colors, objects: s.objects || null, seed: s.seed };
  wpRenderStyle(s.pattern, ctx, w, h, t, colors, s.speed, s.params, s.seed, env);
  const ov = s.overlay;
  if (ov && ov.style && ov.style !== 'none' && WP_STYLE_MAP[ov.style]) {
    const buf = wpBuf('layer:' + ((opts && opts.bufKey) || 'main'), w, h);
    const bc = buf.getContext('2d');
    bc.clearRect(0, 0, w, h);
    wpRenderStyle(ov.style, bc, w, h, t, colors, s.speed, s.params, (s.seed || '') + ':layer');
    ctx.save();
    ctx.globalAlpha = clamp(ov.opacity ?? 0.5, 0, 1);
    ctx.globalCompositeOperation = ov.blend || 'soft-light';
    ctx.drawImage(buf, 0, 0, w, h);
    ctx.restore();
  }
  if (!(opts && opts.noEffects)) wpApplyEffects(ctx, w, h, s.effects, t, env);
}

/* ==========================================================================
   Wallpaper studio — state and UI
   ========================================================================== */

/* Built-in looks: a style + colors + effects in one tap. */
const WALLPAPER_PRESETS = [
  { name: 'Nebula Drift', pattern: 'flowingMesh', speed: 1.0, colors: ['#05030f', '#6d5dfc', '#ff6b9d', '#22d3c5'], effects: { grain: 0.15, vignette: 0.2, glow: 0.25, duotone: null } },
  { name: 'Frosted Dawn', pattern: 'frostedGlass', speed: 0.8, colors: ['#fdf1e8', '#ff9a8b', '#ff6a88', '#a18cd1'], effects: { grain: 0.08, vignette: 0, glow: 0, duotone: null } },
  { name: 'Reeded Night', pattern: 'flutedGlass', speed: 1.0, colors: ['#07060d', '#7b2ff7', '#f107a3', '#00d2ff'], effects: { grain: 0.12, vignette: 0.25, glow: 0.2, duotone: null } },
  { name: 'Bauhaus Poster', pattern: 'bauhaus', speed: 0.8, colors: ['#f1e9da', '#e4572e', '#29335c', '#f3a712', '#0f7173'], effects: { grain: 0.2, vignette: 0, glow: 0, duotone: null } },
  { name: 'Risograph', pattern: 'grainyPoster', speed: 0.7, colors: ['#fff4e6', '#ff5e5b', '#00cecb', '#ffed66'], effects: { grain: 0.15, vignette: 0, glow: 0, duotone: null } },
  { name: 'Northern Lights', pattern: 'auroraFlow', speed: 0.8, colors: ['#020814', '#00f2fe', '#43cea2', '#7b2ff7'], effects: { grain: 0.1, vignette: 0.15, glow: 0.4, duotone: null } },
  { name: 'Paper Hills', pattern: 'paperLayers', speed: 0.6, colors: ['#fdf6ec', '#f6c28b', '#e76f51', '#2a9d8f', '#264653'], effects: { grain: 0.1, vignette: 0, glow: 0, duotone: null } },
  { name: 'Seventies', pattern: 'retroStripes', speed: 0.6, colors: ['#fbeee0', '#d9480f', '#f59f00', '#6b4226'], effects: { grain: 0.18, vignette: 0.1, glow: 0, duotone: null } },
  { name: 'Ocean Waves', pattern: 'waveBands', speed: 0.7, colors: ['#04263c', '#0077b6', '#00b4d8', '#90e0ef'], effects: { grain: 0.1, vignette: 0.2, glow: 0.15, duotone: null } },
  { name: 'Film Noir', pattern: 'radialPulse', speed: 1.0, colors: ['#050505', '#b23a48', '#4a4e69'], effects: { grain: 0.45, vignette: 0.55, glow: 0.1, duotone: { shadow: '#0a0508', highlight: '#e8c4a0' } } },
  { name: 'Citrus Spin', pattern: 'conicSpin', speed: 0.5, colors: ['#fffdf5', '#f7971e', '#ffd200', '#a8ff78'], effects: { grain: 0, vignette: 0, glow: 0.15, duotone: null } },
  { name: 'Sepia Drift', pattern: 'flowingMesh', speed: 0.8, colors: ['#1a1006', '#c9944a', '#8a5a2b', '#e8c98f'], effects: { grain: 0.35, vignette: 0.4, glow: 0.15, duotone: { shadow: '#160f08', highlight: '#f0d9a8' } } },
];

const WP_EFFECTS_DEFAULT = WP_FX_DEFAULT;
let wallpaperState = {
  pattern: 'glMolten',
  speed: 1.0,
  live: true,
  colors: ['#0f1020', '#6d5dfc', '#ff6b9d', '#22d3c5'],
  locked: [false, false, false, false],
  effects: { ...WP_EFFECTS_DEFAULT },
  seed: null,
  params: { ...WP_DEFAULT_PARAMS },
  overlay: { style: 'none', opacity: 0.5, blend: 'soft-light' },
  bgMode: 'auto',
  harmony: 'random',
  timeOfDayTint: false,
  tapRipple: true,
  touchFx: 'lens',
  touchStrength: 0.5,
  touchSize: 0.5,
  doubleTapPause: true,
  shakeRandomize: false,
  parallax: false,
  videoSeconds: 10,
};

function isWallpaperStyleAllowed(id) {
  const st = WP_STYLE_MAP[id];
  return !!st && (!st.pro || isProUnlocked());
}
/* Fills in anything missing (older share links, projects and saved looks
   predate most of these fields) and drops Pro styles for free users. */
function normalizeWallpaperState(s) {
  const out = Object.assign({}, wallpaperState, s || {});
  if (!WP_STYLE_MAP[out.pattern] || !isWallpaperStyleAllowed(out.pattern)) out.pattern = 'flowingMesh';
  out.colors = (Array.isArray(out.colors) && out.colors.length >= 2 ? out.colors : wallpaperState.colors).slice(0, 6);
  out.locked = out.colors.map((_, i) => !!(s && Array.isArray(s.locked) && s.locked[i]));
  out.effects = Object.assign({}, WP_EFFECTS_DEFAULT, (s && s.effects) || {});
  out.params = Object.assign({}, WP_DEFAULT_PARAMS, (s && s.params) || {});
  if (out.pattern === 'prismLight') out.pattern = 'frostedGlass';
  if (out.pattern === 'photo' && !wpPhoto) out.pattern = 'glMolten';
  if (out.effects.glass === 'prism') out.effects.glass = 'none';
  out.objects = s && s.objects && typeof s.objects === 'object' ? JSON.parse(JSON.stringify(s.objects)) : null;
  out.overlay = Object.assign({ style: 'none', opacity: 0.5, blend: 'soft-light' }, (s && s.overlay) || {});
  if (out.overlay.style !== 'none' && !isWallpaperStyleAllowed(out.overlay.style)) out.overlay.style = 'none';
  out.speed = clamp(Number(out.speed) || 1, 0.2, 3);
  ['loopPerfect', 'loopSeconds', 'realSunTimes', 'batteryAware', 'depthParallax', 'audioReactive'].forEach(k => delete out[k]);
  return out;
}

const wallpaperCanvas = document.getElementById('wallpaperCanvas');
const wallpaperCtx = wallpaperCanvas.getContext('2d');
const wallpaperSpeedSlider = document.getElementById('wallpaperSpeedSlider');
const wallpaperSpeedValue = document.getElementById('wallpaperSpeedValue');
const wallpaperColorsList = document.getElementById('wallpaperColorsList');
const wallpaperModeSeg = document.getElementById('wallpaperModeSeg');
const btnWallpaperNewFrame = document.getElementById('btnWallpaperNewFrame');
const wallpaperResolutionSelect = document.getElementById('wallpaperResolutionSelect');

/* Shows what "My Screen" actually resolves to, so it's obvious the
   export is sized (and oriented) for this device. */
function updateWallpaperResolutionHint() {
  const hint = document.getElementById('wallpaperResolutionHint');
  if (!hint) return;
  if (wallpaperResolutionSelect.value === 'auto') {
    const size = getDeviceExportSize();
    hint.textContent = `${size.w}×${size.h}`;
  } else {
    const [w, h] = wallpaperResolutionSelect.value.split('x');
    hint.textContent = `${w}×${h}`;
  }
  updateWallpaperSentence();
}
/* Motion described in words, like a person would ("calm", "restless"). */
function wpMotionWord(speed) {
  return speed < 0.45 ? 'Drifting' : speed < 0.85 ? 'Calm' : speed < 1.4 ? 'Lively' : speed < 2.2 ? 'Brisk' : 'Restless';
}
function wpSpeedLabel() { return `${wpMotionWord(wallpaperState.speed)} · ${wallpaperState.speed.toFixed(1)}×`; }
/* One plain sentence that says exactly what Save will produce. */
function updateWallpaperSentence() {
  const el = document.getElementById('wallpaperSaveSentence');
  if (!el) return;
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  const size = wallpaperResolutionSelect.value === 'auto' ? getDeviceExportSize() : (() => { const [w, h] = wallpaperResolutionSelect.value.split('x'); return { w, h }; })();
  const esc = (t) => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  el.innerHTML = `Saves <b>${esc(st ? st.name : 'this wallpaper')}</b> at <b>${size.w}×${size.h}</b> — a still image, or a <b>${wallpaperState.videoSeconds || 10} s</b> video at 60 fps that loops seamlessly, moving <b>${wpMotionWord(wallpaperState.speed).toLowerCase()}</b>.`;
}
wallpaperResolutionSelect.addEventListener('change', updateWallpaperResolutionHint);
window.addEventListener('resize', updateWallpaperResolutionHint);
window.addEventListener('orientationchange', () => setTimeout(updateWallpaperResolutionHint, 200));

/* ---- preview loop ---- */
let wallpaperAnimId = null;
let wallpaperAnimStart = null;
let wallpaperFrozenT = 0;
const wpInteract = { ripples: [], tiltX: 0, tiltY: 0, targetX: 0, targetY: 0 };

function resizeWallpaperCanvas() {
  const rect = wallpaperCanvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.max(1, Math.round(rect.width * dpr)), H = Math.max(1, Math.round(rect.height * dpr));
  if (wallpaperCanvas.width === W && wallpaperCanvas.height === H) return false;
  wallpaperCanvas.width = W;
  wallpaperCanvas.height = H;
  return true;
}
/* The canvas's drawing size must follow its displayed size. Measuring only
   on tab switch missed the moment the panel actually appears (the switch
   animates), leaving a stretched 300×150 default — so watch it instead. */
if (window.ResizeObserver) {
  new ResizeObserver(() => {
    if (activeTab !== 'wallpaper' && !wallpaperCanvas.classList.contains('fullscreen-canvas')) return;
    if (resizeWallpaperCanvas() && !wallpaperState.live) drawWallpaperFrame(wallpaperFrozenT);
  }).observe(wallpaperCanvas);
}

function drawWallpaperFrame(t) {
  const w = wallpaperCanvas.width, h = wallpaperCanvas.height;
  const ctx = wallpaperCtx;
  if (wallpaperState.parallax && !(typeof wpEdit !== 'undefined' && wpEdit.on)) {
    // Tilt (or pointer, on a computer) shifts the scene a little; the
    // scene is drawn slightly oversized so the edges never show.
    wpInteract.tiltX += (wpInteract.targetX - wpInteract.tiltX) * 0.12;
    wpInteract.tiltY += (wpInteract.targetY - wpInteract.tiltY) * 0.12;
    const buf = wpBuf('parallax', w, h);
    wpRenderScene(buf.getContext('2d'), w, h, t, wallpaperState, { bufKey: 'preview' });
    const k = 1.08, m = Math.min(w, h) * 0.035;
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.translate(w / 2 + wpInteract.tiltX * m, h / 2 + wpInteract.tiltY * m);
    ctx.scale(k, k);
    ctx.drawImage(buf, -w / 2, -h / 2, w, h);
    ctx.restore();
    // a nearer layer of soft specks moving faster = depth
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 24; i++) {
      const r = Math.min(w, h) * (0.004 + 0.01 * ((i * 37) % 10) / 10);
      const x = ((i * 0.618) % 1) * w + wpInteract.tiltX * m * 2.6;
      const y = (((i * 0.382 + t * 0.01) % 1)) * h + wpInteract.tiltY * m * 2.6;
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.283);
      ctx.fill();
    }
    ctx.restore();
  } else {
    wpRenderScene(ctx, w, h, t, wallpaperState, { bufKey: 'preview' });
  }
  drawWallpaperTouch(ctx, w, h, t);
  drawWallpaperRipples(ctx, w, h);
}
/* The touch effect eases in while a finger (or mouse) is on the preview and
   fades out after it leaves, so it never snaps. */
const wpTouch = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5, s: 0, target: 0 };
function drawWallpaperTouch(ctx, w, h, t) {
  const mode = wallpaperState.touchFx;
  if (!mode || mode === 'off' || (typeof wpEdit !== 'undefined' && wpEdit.on)) { wpTouch.s = 0; return; }
  const vx = (wpTouch.tx - wpTouch.x) * 0.25, vy = (wpTouch.ty - wpTouch.y) * 0.25;
  wpTouch.x += vx;
  wpTouch.y += vy;
  wpTouch.vx = (wpTouch.vx || 0) * 0.7 + vx * 0.3;
  wpTouch.vy = (wpTouch.vy || 0) * 0.7 + vy * 0.3;
  wpTouch.s += (wpTouch.target - wpTouch.s) * (wpTouch.target > wpTouch.s ? 0.2 : 0.08);
  if (wpTouch.s < 0.01) { wpTouch.s = 0; return; }
  const strength = wallpaperState.touchStrength ?? 0.5, size = wallpaperState.touchSize ?? 0.5;
  wpGLTouch(ctx, w, h, mode, wpTouch.x, wpTouch.y, wpTouch.s * (0.3 + strength * 1.4), t, wpTouch.vx, wpTouch.vy, 0.08 + size * 0.32);
}
function wpTouchSettling() { return wpTouch.target > 0 || wpTouch.s > 0.01; }
function drawWallpaperRipples(ctx, w, h) {
  const now = performance.now();
  wpInteract.ripples = wpInteract.ripples.filter(r => now - r.start < 1400);
  const m = Math.min(w, h);
  wpInteract.ripples.forEach(r => {
    const age = (now - r.start) / 1400;
    for (let k = 0; k < 3; k++) {
      const a = age - k * 0.12;
      if (a <= 0) continue;
      ctx.strokeStyle = `rgba(255,255,255,${0.55 * (1 - a)})`;
      ctx.lineWidth = Math.max(1, m * 0.006 * (1 - a));
      ctx.beginPath();
      ctx.arc(r.x * w, r.y * h, m * 0.5 * a, 0, 6.283);
      ctx.stroke();
    }
  });
}

function wallpaperTick(ts) {
  if (wallpaperAnimStart === null) wallpaperAnimStart = ts - wallpaperFrozenT * 1000;
  if (wallpaperState.live) wallpaperFrozenT = (ts - wallpaperAnimStart) / 1000;
  else wallpaperAnimStart = ts - wallpaperFrozenT * 1000;
  drawWallpaperFrame(wallpaperFrozenT);
  // Still mode keeps ticking only while a ripple or tilt is settling.
  const settling = wpInteract.ripples.length || wpTouchSettling() || (wallpaperState.parallax && (Math.abs(wpInteract.targetX - wpInteract.tiltX) > 0.01 || Math.abs(wpInteract.targetY - wpInteract.tiltY) > 0.01));
  if (wallpaperState.live || settling) wallpaperAnimId = requestAnimationFrame(wallpaperTick);
  else wallpaperAnimId = null;
}
function startWallpaperAnimation() {
  if (wallpaperAnimId !== null) return;
  wallpaperAnimStart = null;
  wallpaperAnimId = requestAnimationFrame(wallpaperTick);
}
function stopWallpaperAnimation() {
  if (wallpaperAnimId !== null) {
    cancelAnimationFrame(wallpaperAnimId);
    wallpaperAnimId = null;
  }
}
/* Redraw after any change: live mode repaints next frame anyway. */
function refreshWallpaper() {
  if (wpEdit.on) { wpRenderObjHandles(); drawWallpaperFrame(wallpaperFrozenT); }
  else if (!wallpaperState.live) drawWallpaperFrame(wallpaperFrozenT);
  scheduleWallpaperThumbs();
}
function activateWallpaperTab() {
  resizeWallpaperCanvas();
  updateWallpaperResolutionHint();
  if (wallpaperState.live) startWallpaperAnimation();
  else drawWallpaperFrame(wallpaperFrozenT);
  scheduleWallpaperThumbs();
}

/* ---- style gallery ---- */
const wallpaperStyleGrid = document.getElementById('wallpaperStyleGrid');
const wallpaperStyleCats = document.getElementById('wallpaperStyleCats');
let wallpaperStyleCat = 'shader';
function renderWallpaperStyleCats() {
  wallpaperStyleCats.innerHTML = '';
  WP_CATEGORIES.forEach(c => {
    const b = document.createElement('button');
    b.className = 'collection-chip wp-cat' + (c.id === wallpaperStyleCat ? ' active' : '');
    b.textContent = c.name;
    b.setAttribute('aria-pressed', c.id === wallpaperStyleCat ? 'true' : 'false');
    b.addEventListener('click', () => { wallpaperStyleCat = c.id; renderWallpaperStyleCats(); renderWallpaperStyleGrid(); });
    wallpaperStyleCats.appendChild(b);
  });
}
function renderWallpaperStyleGrid() {
  wallpaperStyleGrid.innerHTML = '';
  WP_STYLES.filter(s => s.cat === wallpaperStyleCat).forEach(st => {
    const b = document.createElement('button');
    b.className = 'wp-style' + (st.id === wallpaperState.pattern ? ' active' : '');
    b.dataset.style = st.id;
    b.setAttribute('aria-pressed', st.id === wallpaperState.pattern ? 'true' : 'false');
    const locked = st.pro && !isProUnlocked();
    b.innerHTML = `<canvas width="120" height="180" aria-hidden="true"></canvas><span>${st.name}</span>${locked ? '<em class="wp-pro">PRO</em>' : ''}`;
    b.addEventListener('click', () => selectWallpaperStyle(st.id));
    wallpaperStyleGrid.appendChild(b);
  });
  drawWallpaperThumbs();
}
let wpThumbTimer = null;
function scheduleWallpaperThumbs() {
  clearTimeout(wpThumbTimer);
  wpThumbTimer = setTimeout(drawWallpaperThumbs, 250);
}
function drawWallpaperThumbs() {
  if (activeTab !== 'wallpaper') return;
  wallpaperStyleGrid.querySelectorAll('.wp-style').forEach(b => {
    const c = b.querySelector('canvas');
    wpRenderStyle(b.dataset.style, c.getContext('2d'), c.width, c.height, 3, wallpaperState.colors, 1, WP_DEFAULT_PARAMS, wallpaperState.seed || 'thumb');
  });
}
function selectWallpaperStyle(id) {
  if (id === 'photo' && !wpPhoto) { pickWallpaperPhoto(); return; }
  if (!isWallpaperStyleAllowed(id)) {
    showToast(`${WP_STYLE_MAP[id].name} is a Pro feature — unlock for ₹39`);
    openProModal();
    return;
  }
  wallpaperState.pattern = id;
  syncWallpaperStyleUI();
  refreshWallpaper();
  haptic(8);
}
function syncWallpaperStyleUI() {
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  if (st && st.cat !== wallpaperStyleCat) { wallpaperStyleCat = st.cat; renderWallpaperStyleCats(); renderWallpaperStyleGrid(); }
  wallpaperStyleGrid.querySelectorAll('.wp-style').forEach(b => {
    const on = b.dataset.style === wallpaperState.pattern;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  document.getElementById('wallpaperStyleName').textContent = st ? st.name : '';
  renderWallpaperParamSliders();
  updateWallpaperSentence();
}

/* ---- Adjust: speed + the current style's own knobs ---- */
function renderWallpaperParamSliders() {
  const box = document.getElementById('wallpaperParamSliders');
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  box.innerHTML = '';
  (st && st.params ? st.params : []).forEach(key => {
    const id = 'wpParam-' + key;
    const row = document.createElement('div');
    row.className = 'wp-param';
    row.innerHTML = `<label class="control-label-row wp-param-label" for="${id}"><span>${(st.labels && st.labels[key]) || WP_PARAM_LABELS[key]}</span><span class="control-value">${Math.round(wallpaperState.params[key])}</span></label>
      <input type="range" id="${id}" class="slider" min="0" max="100" value="${wallpaperState.params[key]}">`;
    const input = row.querySelector('input');
    const val = row.querySelector('.control-value');
    input.addEventListener('input', () => {
      wallpaperState.params[key] = Number(input.value);
      val.textContent = input.value;
      wpSyncObjectCounts();
      refreshWallpaper();
    });
    box.appendChild(row);
  });
  if (wallpaperState.pattern === 'photo') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm wp-photo-btn';
    btn.textContent = wpPhoto ? '🖼 Change photo' : '🖼 Choose a photo';
    btn.addEventListener('click', pickWallpaperPhoto);
    box.appendChild(btn);
  }
}
let wpPhotoInput = null;
function pickWallpaperPhoto() {
  if (!wpPhotoInput) {
    wpPhotoInput = document.createElement('input');
    wpPhotoInput.type = 'file';
    wpPhotoInput.accept = 'image/*';
    wpPhotoInput.hidden = true;
    document.body.appendChild(wpPhotoInput);
    wpPhotoInput.addEventListener('change', () => {
      const f = wpPhotoInput.files && wpPhotoInput.files[0];
      wpPhotoInput.value = '';
      if (!f) return;
      const url = URL.createObjectURL(f);
      const img = new Image();
      img.onload = () => { useImageAsWallpaper(img, false); URL.revokeObjectURL(url); };
      img.onerror = () => { URL.revokeObjectURL(url); showToast('That file could not be opened as an image'); };
      img.src = url;
    });
  }
  wpPhotoInput.click();
}
/* Load an image as the wallpaper base and take the palette from it, so
   bokeh, glass tints and the other colored effects match the photo. */
async function useImageAsWallpaper(img, switchTab) {
  if (!wpSetPhotoFromImage(img)) return;
  try {
    const cols = await extractDominantColors(img, 4);
    if (cols && cols.length) {
      const lum = (hex) => { const { r, g, b } = hexToRgb(hex); return relLuminance(r, g, b); };
      const sorted = cols.slice().sort((a, b) => lum(a) - lum(b));
      wallpaperState.colors = sorted;
      wallpaperState.locked = sorted.map(() => false);
      renderWallpaperColorsList();
    }
  } catch (e) { /* keep the current colors */ }
  if (switchTab) { setActiveTab('wallpaper'); window.scrollTo({ top: 0 }); }
  wallpaperState.pattern = 'photo';
  syncWallpaperStyleUI();
  refreshWallpaper();
  scheduleWallpaperThumbs();
  showToast('Photo set — try Effects › Stylize for ASCII or halftone');
}
wallpaperSpeedSlider.addEventListener('input', () => {
  wallpaperState.speed = Number(wallpaperSpeedSlider.value) / 10;
  wallpaperSpeedValue.textContent = wpSpeedLabel();
  updateWallpaperSentence();
});

/* ---- colors: chips with locks, background, harmony, saved palettes ---- */
function renderWallpaperColorsList() {
  wallpaperColorsList.innerHTML = '';
  wallpaperState.colors.forEach((color, i) => {
    const locked = !!wallpaperState.locked[i];
    const chip = document.createElement('div');
    chip.className = 'wallpaper-color-chip' + (locked ? ' locked' : '');
    chip.innerHTML = `
      <input type="color" value="${color}" aria-label="${i === 0 ? 'Background' : 'Color ' + i}" title="${i === 0 ? 'Background' : colorName(color)}">
      <button class="wallpaper-color-lock" aria-pressed="${locked}" title="${locked ? 'Unlock' : 'Keep when shuffling'}" aria-label="${locked ? 'Unlock color' : 'Lock color'}">${locked ? '🔒' : '🔓'}</button>
      <button class="wallpaper-color-remove" title="Remove color" aria-label="Remove color" ${wallpaperState.colors.length <= 2 ? 'disabled' : ''}>✕</button>
    `;
    chip.querySelector('input').addEventListener('input', (e) => {
      wallpaperState.colors[i] = e.target.value;
      wallpaperState.locked[i] = true;
      chip.classList.add('locked');
      chip.querySelector('.wallpaper-color-lock').textContent = '🔒';
      refreshWallpaper();
    });
    chip.querySelector('.wallpaper-color-lock').addEventListener('click', () => {
      wallpaperState.locked[i] = !wallpaperState.locked[i];
      renderWallpaperColorsList();
      haptic(8);
    });
    chip.querySelector('.wallpaper-color-remove').addEventListener('click', () => {
      if (wallpaperState.colors.length <= 2) return;
      wallpaperState.colors.splice(i, 1);
      wallpaperState.locked.splice(i, 1);
      renderWallpaperColorsList();
      refreshWallpaper();
    });
    wallpaperColorsList.appendChild(chip);
  });
}
document.getElementById('btnAddWallpaperColor').addEventListener('click', () => {
  if (wallpaperState.colors.length >= 6) { showToast('Maximum 6 colors'); return; }
  const fg = wallpaperState.colors.slice(1);
  const base = fg.length ? hexToHsl(fg[fg.length - 1]) : { h: Math.random() * 360 };
  wallpaperState.colors.push(hslToHex(base.h + 40 + Math.random() * 40, 60 + Math.random() * 25, 50 + Math.random() * 15));
  wallpaperState.locked.push(false);
  renderWallpaperColorsList();
  refreshWallpaper();
});

/* Background color by mode — the fix for "why is there always black":
   the background used to be forced near-black on every shuffle. */
function wpBackgroundFor(mode, hue) {
  if (mode === 'auto') {
    const r = Math.random();
    mode = r < 0.4 ? 'dark' : r < 0.72 ? 'light' : 'colorful';
  }
  if (mode === 'light') return hslToHex(hue + (Math.random() - 0.5) * 30, 25 + Math.random() * 30, 90 + Math.random() * 6);
  if (mode === 'colorful') return hslToHex(hue + 180 + (Math.random() - 0.5) * 40, 55 + Math.random() * 25, 38 + Math.random() * 16);
  return hslToHex(hue, 30 + Math.random() * 25, 6 + Math.random() * 9);
}
function randomizeWallpaperColorsOnly() {
  const n = Math.max(2, wallpaperState.colors.length);
  const fgCount = n - 1;
  const existingFg = wallpaperState.colors.slice(1);
  const lockedFg = wallpaperState.locked.slice(1).map(Boolean);
  const fg = generatePaletteColors(wallpaperState.harmony || 'random', fgCount, existingFg, lockedFg);
  const hue = hexToHsl(fg.find((_, i) => !lockedFg[i]) || fg[0]).h;
  const bg = wallpaperState.locked[0] ? wallpaperState.colors[0] : wpBackgroundFor(wallpaperState.bgMode, hue);
  wallpaperState.colors = [bg, ...fg];
  // On a light background, lift very light foreground colors so they
  // don't disappear into it.
  if (wpIsLightHex(bg)) {
    wallpaperState.colors = wallpaperState.colors.map((c, i) => {
      if (i === 0 || wallpaperState.locked[i]) return c;
      const { h, s, l } = hexToHsl(c);
      return l > 72 ? hslToHex(h, s, 50 + Math.random() * 15) : c;
    });
  }
  applyBrandKitToWallpaper();
}
function newWallpaperSeed() {
  wallpaperState.seed = Math.random().toString(36).slice(2, 8);
}
function randomizeWallpaper(what) {
  if (what !== 'layout') randomizeWallpaperColorsOnly();
  if (what !== 'colors') { newWallpaperSeed(); wallpaperState.objects = null; }
  renderWallpaperColorsList();
  syncWallpaperSeedUI();
  refreshWallpaper();
  quirkyBounce(document.querySelector('#panel-wallpaper .preview-frame'));
  if (!suppressRecentGenerated) pushRecentGenerated('wallpaper', `linear-gradient(135deg, ${wallpaperState.colors.join(', ')})`, wallpaperState);
}
/* Name kept for the many existing callers (Space, ⌘K, flick, boot). */
function randomizeWallpaperColors() { randomizeWallpaper('both'); }
let suppressRecentGenerated = false;

document.getElementById('btnRandomWallpaperColors').addEventListener('click', () => randomizeWallpaper('both'));
document.getElementById('btnShuffleWallpaperColors').addEventListener('click', () => { randomizeWallpaper('colors'); haptic(8); });
document.getElementById('btnShuffleWallpaperLayout').addEventListener('click', () => { randomizeWallpaper('layout'); haptic(8); });

const wallpaperBgSeg = document.getElementById('wallpaperBgSeg');
wallpaperBgSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bg]');
  if (!b) return;
  wallpaperState.bgMode = b.dataset.bg;
  syncWallpaperBgUI();
  if (!wallpaperState.locked[0]) {
    wallpaperState.colors[0] = wpBackgroundFor(wallpaperState.bgMode, hexToHsl(wallpaperState.colors[1] || '#6d5dfc').h);
    renderWallpaperColorsList();
    refreshWallpaper();
  }
});
function syncWallpaperBgUI() {
  wallpaperBgSeg.querySelectorAll('[data-bg]').forEach(b => {
    const on = b.dataset.bg === wallpaperState.bgMode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}
const wallpaperHarmonySelect = document.getElementById('wallpaperHarmonySelect');
wallpaperHarmonySelect.addEventListener('change', () => {
  wallpaperState.harmony = wallpaperHarmonySelect.value;
  randomizeWallpaper('colors');
});
const wallpaperFromPalette = document.getElementById('wallpaperFromPalette');
function renderWallpaperPaletteOptions() {
  const saved = getSavedPalettes();
  wallpaperFromPalette.innerHTML = '<option value="">Use a saved palette…</option>' + (paletteState.colors.length ? '<option value="current">Current Palettes tab</option>' : '')
    + saved.slice(0, 20).map((p, i) => `<option value="${i}">${p.collection ? escapeHtmlText(p.collection) + ' · ' : ''}${p.colors.map(c => colorName(c)).slice(0, 3).join(', ')}</option>`).join('');
  wallpaperFromPalette.disabled = !saved.length && !paletteState.colors.length;
}
wallpaperFromPalette.addEventListener('focus', renderWallpaperPaletteOptions);
wallpaperFromPalette.addEventListener('change', () => {
  const v = wallpaperFromPalette.value;
  if (!v) return;
  const src = v === 'current' ? paletteState.colors : (getSavedPalettes()[Number(v)] || {}).colors;
  if (!src || !src.length) return;
  const fg = src.slice(0, 5);
  const bg = wallpaperState.locked[0] ? wallpaperState.colors[0] : wpBackgroundFor(wallpaperState.bgMode, hexToHsl(fg[0]).h);
  wallpaperState.colors = [bg, ...fg];
  wallpaperState.locked = wallpaperState.colors.map((_, i) => i === 0 ? !!wallpaperState.locked[0] : false);
  wallpaperFromPalette.value = '';
  renderWallpaperColorsList();
  refreshWallpaper();
  showToast('Palette applied');
});

/* ---- layer a second style ---- */
const wallpaperOverlayStyle = document.getElementById('wallpaperOverlayStyle');
const wallpaperOverlayControls = document.getElementById('wallpaperOverlayControls');
const wallpaperOverlayOpacity = document.getElementById('wallpaperOverlayOpacity');
const wallpaperOverlayBlend = document.getElementById('wallpaperOverlayBlend');
wallpaperOverlayStyle.innerHTML = '<option value="none">None</option>' + WP_CATEGORIES.map(c =>
  `<optgroup label="${c.name}">${WP_STYLES.filter(s => s.cat === c.id).map(s => `<option value="${s.id}">${s.name}${s.pro ? ' ★' : ''}</option>`).join('')}</optgroup>`).join('');
wallpaperOverlayStyle.addEventListener('change', () => {
  const v = wallpaperOverlayStyle.value;
  if (v !== 'none' && !isWallpaperStyleAllowed(v)) {
    showToast(`${WP_STYLE_MAP[v].name} is a Pro feature — unlock for ₹39`);
    wallpaperOverlayStyle.value = wallpaperState.overlay.style;
    openProModal();
    return;
  }
  wallpaperState.overlay.style = v;
  syncWallpaperOverlayUI();
  refreshWallpaper();
});
wallpaperOverlayOpacity.addEventListener('input', () => {
  wallpaperState.overlay.opacity = Number(wallpaperOverlayOpacity.value) / 100;
  document.getElementById('wallpaperOverlayOpacityValue').textContent = `${wallpaperOverlayOpacity.value}%`;
  refreshWallpaper();
});
wallpaperOverlayBlend.addEventListener('change', () => {
  wallpaperState.overlay.blend = wallpaperOverlayBlend.value;
  refreshWallpaper();
});
function syncWallpaperOverlayUI() {
  const ov = wallpaperState.overlay;
  wallpaperOverlayStyle.value = ov.style;
  wallpaperOverlayControls.hidden = ov.style === 'none';
  wallpaperOverlayOpacity.value = Math.round(ov.opacity * 100);
  document.getElementById('wallpaperOverlayOpacityValue').textContent = `${Math.round(ov.opacity * 100)}%`;
  wallpaperOverlayBlend.value = ov.blend;
}

/* ---- effects: the shared Effects panel (see FX_CHIPS) ---- */
function syncWallpaperEffectsUI() {
  syncFxPanel('wallpaper');
  document.getElementById('wallpaperTimeOfDayToggle').checked = !!wallpaperState.timeOfDayTint;
}
/* Time-of-day tint: asks for location once to use real sunrise/sunset;
   works without it on a fixed hour curve. */
document.getElementById('wallpaperTimeOfDayToggle').addEventListener('change', (e) => {
  wallpaperState.timeOfDayTint = e.target.checked;
  if (e.target.checked && !window.wpSunTimes && navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => { window.wpSunTimes = wpComputeSunTimes(pos.coords.latitude, pos.coords.longitude, new Date()); refreshWallpaper(); },
      () => {},
      { timeout: 8000, maximumAge: 6 * 3600 * 1000 }
    );
  }
  refreshWallpaper();
});

/* ---- seed ---- */
const wallpaperSeedInput = document.getElementById('wallpaperSeedInput');
function syncWallpaperSeedUI() {
  if (document.activeElement !== wallpaperSeedInput) wallpaperSeedInput.value = wallpaperState.seed || '';
}
wallpaperSeedInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const v = wallpaperSeedInput.value.trim();
  if (!v) return;
  wallpaperState.seed = v.slice(0, 24);
  refreshWallpaper();
  showToast('Layout seed applied');
});
document.getElementById('btnCopySeed').addEventListener('click', () => {
  if (!wallpaperState.seed) { newWallpaperSeed(); syncWallpaperSeedUI(); }
  copyText(wallpaperState.seed, 'Seed copied');
});
function seedToInt(seedStr) {
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) h = (Math.imul(31, h) + seedStr.charCodeAt(i)) | 0;
  return h;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- looks: your saved favorites + built-in packs ---- */
function getWallpaperFavorites() {
  try { const l = JSON.parse(localStorage.getItem('gradii_wallpaper_favorites') || '[]'); return Array.isArray(l) ? l : []; }
  catch (e) { return []; }
}
function setWallpaperFavorites(list) {
  try { localStorage.setItem('gradii_wallpaper_favorites', JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function wallpaperLookState() {
  const s = JSON.parse(JSON.stringify(wallpaperState));
  delete s.live;
  return s;
}
function applyWallpaperLook(look) {
  const keepLive = wallpaperState.live;
  wallpaperState = normalizeWallpaperState(Object.assign({}, wallpaperState, look));
  wallpaperState.live = keepLive;
  applyWallpaperStateToUI();
}
function applyWallpaperPreset(preset) {
  applyWallpaperLook({ pattern: preset.pattern, speed: preset.speed, colors: [...preset.colors], locked: preset.colors.map(() => false), effects: Object.assign({}, WP_EFFECTS_DEFAULT, JSON.parse(JSON.stringify(preset.effects || {}))), overlay: { style: 'none', opacity: 0.5, blend: 'soft-light' } });
}
function drawLookThumb(canvas, look) {
  const s = normalizeWallpaperState(look);
  wpRenderScene(canvas.getContext('2d'), canvas.width, canvas.height, 3, s, { bufKey: 'thumb' });
}
function renderWallpaperLooks() {
  const grid = document.getElementById('wallpaperLooksGrid');
  grid.innerHTML = '';
  const favs = getWallpaperFavorites();
  favs.forEach(f => {
    const b = document.createElement('div');
    b.className = 'wp-look';
    b.innerHTML = `<button class="wp-look-open" aria-label="Apply saved look"><canvas width="96" height="144"></canvas></button><button class="wp-look-del" aria-label="Delete saved look" title="Delete">✕</button>`;
    drawLookThumb(b.querySelector('canvas'), f.state);
    b.querySelector('.wp-look-open').addEventListener('click', () => { applyWallpaperLook(f.state); showToast('Look applied'); });
    b.querySelector('.wp-look-del').addEventListener('click', () => {
      setWallpaperFavorites(getWallpaperFavorites().filter(x => x.id !== f.id));
      renderWallpaperLooks();
    });
    grid.appendChild(b);
  });
  WALLPAPER_PRESETS.forEach(preset => {
    const b = document.createElement('button');
    b.className = 'wp-look wp-look-pack';
    b.title = preset.name;
    b.innerHTML = `<canvas width="96" height="144"></canvas><span>${preset.name}</span>`;
    drawLookThumb(b.querySelector('canvas'), { pattern: preset.pattern, colors: preset.colors, effects: preset.effects, speed: preset.speed });
    b.addEventListener('click', () => { applyWallpaperPreset(preset); showToast(`Loaded "${preset.name}"`); });
    grid.appendChild(b);
  });
}
document.getElementById('btnSaveWallpaperLook').addEventListener('click', () => {
  const list = getWallpaperFavorites();
  const cap = isProUnlocked() ? 60 : 6;
  if (list.length >= cap) { showToast(`Free keeps ${cap} looks — unlock Pro for more`); openProModal(); return; }
  list.unshift({ id: Date.now(), state: wallpaperLookState() });
  setWallpaperFavorites(list);
  renderWallpaperLooks();
  showToast('Look saved');
  haptic(12);
});

/* ---- when Gradii opens: daily pick or seasonal pick (Pro) ---- */
function applySeasonalWallpaperStyle() {
  const month = new Date().getMonth();
  const season = month <= 1 || month === 11 ? 0 : month <= 4 ? 1 : month <= 7 ? 2 : 3;
  const names = ['Reeded Night', 'Frosted Dawn', 'Ocean Waves', 'Seventies'];
  applyWallpaperPreset(WALLPAPER_PRESETS.find(p => p.name === names[season]) || WALLPAPER_PRESETS[0]);
}
function applyWallpaperOfTheDay() {
  const now = new Date();
  const dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  applyWallpaperPreset(WALLPAPER_PRESETS[dayOfYear % WALLPAPER_PRESETS.length]);
}
const wallpaperOnOpenSelect = document.getElementById('wallpaperOnOpenSelect');
function getWallpaperOnOpen() {
  try {
    const v = localStorage.getItem('gradii_wallpaper_on_open');
    if (v) return v;
    // carry over the two older separate toggles
    if (localStorage.getItem('gradii_wallpaper_seasonal') === '1') return 'seasonal';
    if (localStorage.getItem('gradii_wallpaper_of_the_day') === '1') return 'daily';
  } catch (e) { /* ignore */ }
  return 'off';
}
wallpaperOnOpenSelect.addEventListener('change', () => {
  const v = wallpaperOnOpenSelect.value;
  if (v !== 'off' && !isProUnlocked()) {
    showToast('Auto-pick on open is a Pro feature — unlock for ₹39');
    wallpaperOnOpenSelect.value = 'off';
    openProModal();
    return;
  }
  try { localStorage.setItem('gradii_wallpaper_on_open', v); } catch (e) { /* ignore */ }
  if (v === 'daily') applyWallpaperOfTheDay();
  if (v === 'seasonal') applySeasonalWallpaperStyle();
});

/* ---- phone screen helpers ---- */
document.getElementById('wallpaperSafeZoneToggle').addEventListener('change', (e) => {
  document.getElementById('wallpaperSafeZoneOverlay').hidden = !e.target.checked;
});

/* ---- touch & motion (in the app: preview + full screen) ---- */
async function requestMotionPermission() {
  const needs = [window.DeviceMotionEvent, window.DeviceOrientationEvent].filter(E => E && typeof E.requestPermission === 'function');
  for (const E of needs) {
    try { if ((await E.requestPermission()) !== 'granted') return false; } catch (e) { return false; }
  }
  return true;
}
let wpLastShake = 0;
let wpLastAccel = null;
window.addEventListener('devicemotion', (e) => {
  if (!wallpaperState.shakeRandomize || activeTab !== 'wallpaper') return;
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  if (wpLastAccel) {
    const delta = Math.abs(a.x - wpLastAccel.x) + Math.abs(a.y - wpLastAccel.y) + Math.abs(a.z - wpLastAccel.z);
    const now = Date.now();
    if (delta > 28 && now - wpLastShake > 1200) {
      wpLastShake = now;
      randomizeWallpaper('both');
      haptic([10, 40, 10]);
    }
  }
  wpLastAccel = { x: a.x, y: a.y, z: a.z };
});
window.addEventListener('deviceorientation', (e) => {
  if (!wallpaperState.parallax || e.gamma == null) return;
  wpInteract.targetX = clamp(e.gamma / 30, -1, 1);
  wpInteract.targetY = clamp((e.beta - 45) / 30, -1, 1);
  if (!wallpaperState.live) startWallpaperAnimation();
});
wallpaperCanvas.addEventListener('pointermove', (e) => {
  if (!wallpaperState.parallax || e.pointerType !== 'mouse') return;
  const r = wallpaperCanvas.getBoundingClientRect();
  wpInteract.targetX = clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
  wpInteract.targetY = clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
  if (!wallpaperState.live) startWallpaperAnimation();
});
function wpTouchMove(e) {
  if (!wallpaperState.touchFx || wallpaperState.touchFx === 'off') return;
  const r = wallpaperCanvas.getBoundingClientRect();
  wpTouch.tx = clamp((e.clientX - r.left) / r.width, 0, 1);
  wpTouch.ty = clamp((e.clientY - r.top) / r.height, 0, 1);
  if (e.pointerType === 'mouse' || e.buttons || e.type === 'pointerdown') {
    if (wpTouch.target === 0) { wpTouch.x = wpTouch.tx; wpTouch.y = wpTouch.ty; }
    wpTouch.target = 1;
    if (!wallpaperState.live) startWallpaperAnimation();
  }
}
wallpaperCanvas.addEventListener('pointermove', wpTouchMove);
wallpaperCanvas.addEventListener('pointerdown', wpTouchMove);
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => wallpaperCanvas.addEventListener(ev, (e) => {
  if (ev === 'pointerup' && e.pointerType === 'mouse') return;
  wpTouch.target = 0;
}));
let wpTapDown = null, wpLastTap = 0;
wallpaperCanvas.addEventListener('pointerdown', (e) => { wpTapDown = { x: e.clientX, y: e.clientY, t: performance.now() }; });
wallpaperCanvas.addEventListener('pointerup', (e) => {
  if (!wpTapDown) return;
  const moved = Math.hypot(e.clientX - wpTapDown.x, e.clientY - wpTapDown.y);
  const dt = performance.now() - wpTapDown.t;
  wpTapDown = null;
  if (moved > 12 || dt > 350) return;
  const now = performance.now();
  if (wallpaperState.doubleTapPause && now - wpLastTap < 320) {
    wpLastTap = 0;
    setWallpaperLive(!wallpaperState.live);
    showToast(wallpaperState.live ? 'Playing' : 'Paused');
    return;
  }
  wpLastTap = now;
  if (wallpaperState.tapRipple) {
    const r = wallpaperCanvas.getBoundingClientRect();
    wpInteract.ripples.push({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, start: now });
    startWallpaperAnimation();
  }
});
document.getElementById('wallpaperTouchFx').addEventListener('change', (e) => { wallpaperState.touchFx = e.target.value; haptic(8); syncWallpaperMotionUI(); });
['Strength', 'Size'].forEach(k => {
  const el = document.getElementById('wallpaperTouch' + k);
  if (!el) return;
  el.addEventListener('input', () => {
    wallpaperState['touch' + k] = el.value / 100;
    document.getElementById('wallpaperTouch' + k + 'Value').textContent = el.value;
  });
});
[['wallpaperTapRipple', 'tapRipple'], ['wallpaperDoubleTapPause', 'doubleTapPause']].forEach(([id, key]) => {
  document.getElementById(id).addEventListener('change', (e) => { wallpaperState[key] = e.target.checked; });
});
[['wallpaperShakeRandomize', 'shakeRandomize'], ['wallpaperParallaxToggle', 'parallax']].forEach(([id, key]) => {
  document.getElementById(id).addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && !(await requestMotionPermission())) {
      e.target.checked = false;
      showToast('Motion access was denied — allow it in Settings › Safari › Motion & Orientation');
      return;
    }
    wallpaperState[key] = on;
    if (key === 'parallax' && !on) { wpInteract.targetX = wpInteract.targetY = 0; }
    refreshWallpaper();
  });
});
function syncWallpaperMotionUI() {
  document.getElementById('wallpaperTouchFx').value = wallpaperState.touchFx || 'lens';
  ['Strength', 'Size'].forEach(k => {
    const el = document.getElementById('wallpaperTouch' + k);
    if (!el) return;
    el.value = Math.round((wallpaperState['touch' + k] ?? 0.5) * 100);
    document.getElementById('wallpaperTouch' + k + 'Value').textContent = el.value;
    el.closest('.wp-param').hidden = wallpaperState.touchFx === 'off';
  });
  document.getElementById('wallpaperTapRipple').checked = !!wallpaperState.tapRipple;
  document.getElementById('wallpaperDoubleTapPause').checked = !!wallpaperState.doubleTapPause;
  // Sensor toggles need a fresh permission tap on iOS, so they start off.
  document.getElementById('wallpaperShakeRandomize').checked = !!wallpaperState.shakeRandomize;
  document.getElementById('wallpaperParallaxToggle').checked = !!wallpaperState.parallax;
}

/* ---- live / still ---- */
function setWallpaperLive(live) {
  if (wpEdit.on) { wpEdit.wasLive = live; wallpaperState.live = live; wallpaperModeSeg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', (b.dataset.mode === 'live') === live)); return; }
  wallpaperState.live = live;
  wallpaperModeSeg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', (b.dataset.mode === 'live') === live));
  btnWallpaperNewFrame.hidden = live;
  if (live) startWallpaperAnimation();
  else { stopWallpaperAnimation(); drawWallpaperFrame(wallpaperFrozenT); }
}
wallpaperModeSeg.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (btn) setWallpaperLive(btn.dataset.mode === 'live');
});
btnWallpaperNewFrame.addEventListener('click', () => {
  wallpaperFrozenT = Math.random() * 60;
  drawWallpaperFrame(wallpaperFrozenT);
});

/* One place that pushes wallpaperState into every control — used by
   share links, undo/redo, recents, projects, looks and packs. */
function applyWallpaperStateToUI() {
  wallpaperSpeedSlider.value = Math.round(wallpaperState.speed * 10);
  wallpaperSpeedValue.textContent = wpSpeedLabel();
  wallpaperHarmonySelect.value = wallpaperState.harmony || 'random';
  syncWallpaperBgUI();
  syncWallpaperStyleUI();
  renderWallpaperColorsList();
  syncWallpaperEffectsUI();
  syncWallpaperOverlayUI();
  syncWallpaperSeedUI();
  syncWallpaperMotionUI();
  wallpaperModeSeg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', (b.dataset.mode === 'live') === wallpaperState.live));
  btnWallpaperNewFrame.hidden = wallpaperState.live;
  refreshWallpaper();
}

/* ---- exports ---- */
function renderWallpaperExport(w, h, t, amoled) {
  const canvas = document.getElementById('exportCanvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  wpRenderScene(ctx, w, h, t, wallpaperState, { bufKey: 'export' });
  if (amoled) wpApplyAmoledCrush(ctx, w, h, 28);
  drawWatermark(ctx, w, h);
  return canvas;
}
function wpAmoledOn() { return document.getElementById('wallpaperAmoledToggle').checked; }
document.getElementById('btnDownloadWallpaperPng').addEventListener('click', () => {
  const size = resolveExportSize(wallpaperResolutionSelect);
  if (!size) return;
  const canvas = renderWallpaperExport(size.w, size.h, wallpaperFrozenT, wpAmoledOn());
  downloadCanvasPng(canvas, `wallpaper-${size.w}x${size.h}.png`);
  showToast('Wallpaper PNG downloaded');
});
document.getElementById('btnCopyWallpaperImage').addEventListener('click', () => {
  const size = resolveExportSize(wallpaperResolutionSelect);
  if (!size) return;
  copyCanvasToClipboard(renderWallpaperExport(size.w, size.h, wallpaperFrozenT, wpAmoledOn()));
});
document.getElementById('btnShareWallpaper').addEventListener('click', () => copyShareLink('wallpaper', wallpaperLookState()));
document.getElementById('btnExtractPaletteFromWallpaper').addEventListener('click', () => {
  const colors = extractColorsFromCanvas(wallpaperCanvas, paletteState.count || 5);
  if (!colors.length) { showToast('Could not read colors from the wallpaper'); return; }
  paletteState.colors = colors;
  paletteState.locked = colors.map(() => false);
  paletteState.count = colors.length;
  paletteCountSlider.value = paletteState.count;
  paletteCountValue.textContent = paletteState.count;
  renderPaletteSwatches();
  pushPaletteHistory();
  setActiveTab('palette');
  showToast('Palette extracted from this wallpaper');
});

/* Android: hand the image to the system "set wallpaper" screen. */
const btnSetAsWallpaper = document.getElementById('btnSetAsWallpaper');
if (isNativeApp() && window.Capacitor.Plugins.WallpaperSetter) btnSetAsWallpaper.hidden = false;
btnSetAsWallpaper.addEventListener('click', async () => {
  const { w, h } = getDeviceExportSize();
  const canvas = renderWallpaperExport(w, h, wallpaperFrozenT, wpAmoledOn());
  canvas.toBlob(async (blob) => {
    try {
      const base64 = await blobToBase64(blob);
      const written = await window.Capacitor.Plugins.Filesystem.writeFile({ path: `wallpaper-${Date.now()}.png`, data: base64, directory: 'CACHE', recursive: true });
      await window.Capacitor.Plugins.WallpaperSetter.setWallpaper({ uri: written.uri });
    } catch (e) {
      showToast('Could not open wallpaper chooser: ' + (e && e.message ? e.message : 'unknown error'));
    }
  }, 'image/png');
});

/* ---- live wallpaper video ----
   Two encoders, best first:
   1. WebCodecs + a small MP4 muxer (loaded on first use): every frame is
      rendered at an exact 1/60 s step and encoded offline, so the video is
      a smooth 60 fps at the screen's full resolution on any device, however
      long each frame takes to draw.
   2. MediaRecorder (fallback where WebCodecs is missing): records in real
      time, so a slow device gets fewer frames.
   Either way the loop is seamless with no toggle: over the last stretch
   the frame crossfades into the frames from just *before* the start, so
   the last frame flows straight back into the first. */
const MP4_MUXER_SRC = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js';
let mp4MuxerLoading = null;
function loadMp4Muxer() {
  if (window.Mp4Muxer) return Promise.resolve(true);
  if (!mp4MuxerLoading) {
    mp4MuxerLoading = new Promise(resolve => {
      const sc = document.createElement('script');
      sc.src = MP4_MUXER_SRC;
      sc.onload = () => resolve(!!window.Mp4Muxer);
      sc.onerror = () => { mp4MuxerLoading = null; resolve(false); };
      document.head.appendChild(sc);
    });
  }
  return mp4MuxerLoading;
}
const WP_VIDEO_TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
function pickVideoType() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return null;
  return WP_VIDEO_TYPES.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || null;
}
function renderLoopFrame(ctx, w, h, t, L, fade) {
  wpRenderScene(ctx, w, h, t, wallpaperState, { bufKey: 'video' });
  if (t > L - fade) {
    const k = wpEase((t - (L - fade)) / fade);
    const buf = wpBuf('videoLoop', w, h);
    wpRenderScene(buf.getContext('2d'), w, h, t - L, wallpaperState, { bufKey: 'videoLoop' });
    ctx.save();
    ctx.globalAlpha = k;
    ctx.drawImage(buf, 0, 0);
    ctx.restore();
  }
  // Video codecs store 8-bit color with coarse chroma, so smooth gradients
  // band into visible steps. A barely-there static dither breaks the
  // steps up (fixed tile, so it doesn't shimmer or cost bitrate).
  if (!((wallpaperState.effects && wallpaperState.effects.grain) > 0.03)) wpGrain(ctx, w, h, 0.035, 0);
  drawWatermark(ctx, w, h);
}
let wpVideoJob = null;
const wallpaperVideoSeg = document.getElementById('wallpaperVideoLengthSeg');
wallpaperVideoSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-seconds]');
  if (!b) return;
  const secs = Number(b.dataset.seconds);
  if (secs > 10 && !isProUnlocked()) {
    showToast('Videos longer than 10s are a Pro feature — unlock for ₹39');
    openProModal();
    return;
  }
  wallpaperState.videoSeconds = secs;
  syncWallpaperVideoUI();
});
function syncWallpaperVideoUI() {
  updateWallpaperSentence();
  wallpaperVideoSeg.querySelectorAll('[data-seconds]').forEach(b => {
    const on = Number(b.dataset.seconds) === wallpaperState.videoSeconds;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}
const nextPaint = () => new Promise(r => requestAnimationFrame(() => r()));
/* Picks the best encoder setup for this size: H.264 High (plays
   everywhere, iPhone/iPad Photos included), with levels high enough for
   full-resolution 60 fps; VP9-in-MP4 only where there's no H.264 encoder. */
async function pickVideoEncoderConfig(w, h, fps) {
  if (typeof VideoEncoder === 'undefined') return null;
  const bitrate = Math.round(Math.min(40e6, Math.max(8e6, w * h * fps * 0.1)));
  const options = [['avc1.640034', 'avc'], ['avc1.640033', 'avc'], ['avc1.640032', 'avc'], ['avc1.64002a', 'avc'], ['avc1.4d0034', 'avc'], ['avc1.4d0033', 'avc'], ['avc1.420034', 'avc'], ['vp09.00.51.08', 'vp9'], ['vp09.00.41.08', 'vp9']];
  for (const [codec, mux] of options) {
    const config = { codec, width: w, height: h, bitrate, framerate: fps, latencyMode: 'quality' };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, mux }; } catch (e) { /* try next */ }
  }
  return null;
}
async function encodeWithWebCodecs(canvas, ctx, w, h, L, fade, fps, progress, picked) {
  if (!picked || typeof VideoFrame === 'undefined') return null;
  if (!(await loadMp4Muxer())) return null;
  const { config, mux: muxCodec } = picked;
  const muxer = new window.Mp4Muxer.Muxer({ target: new window.Mp4Muxer.ArrayBufferTarget(), video: { codec: muxCodec, width: w, height: h }, fastStart: 'in-memory' });
  let encodeError = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encodeError = e; } });
  encoder.configure(config);
  const N = Math.round(L * fps);
  for (let i = 0; i < N; i++) {
    if (wpVideoJob.cancelled || encodeError) break;
    renderLoopFrame(ctx, w, h, i / fps, L, fade);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    progress((i + 1) / N);
    if (i % 4 === 3 || encoder.encodeQueueSize > 8) await nextPaint();
  }
  if (encodeError) throw encodeError;
  await encoder.flush();
  encoder.close();
  if (wpVideoJob.cancelled) return 'cancelled';
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}
async function encodeWithRecorder(canvas, ctx, w, h, L, fade, progress) {
  const type = pickVideoType();
  if (!type || typeof canvas.captureStream !== 'function') return null;
  // In the document (invisibly): a detached canvas only hands its first
  // frame to captureStream in Chromium, which made a still video.
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
  document.body.appendChild(canvas);
  renderLoopFrame(ctx, w, h, 0, L, fade);
  let stream = canvas.captureStream(0);
  let track = stream.getVideoTracks()[0];
  const manual = !!(track && typeof track.requestFrame === 'function');
  if (!manual) { stream.getTracks().forEach(tr => tr.stop()); stream = canvas.captureStream(60); }
  const push = () => { if (manual) track.requestFrame(); };
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(Math.min(40e6, Math.max(8e6, w * h * 6))) });
  wpVideoJob.recorder = recorder;
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start(250);
  push();
  const start = performance.now();
  await new Promise(resolve => {
    function frame(now) {
      if (wpVideoJob.cancelled) { resolve(); return; }
      const t = (now - start) / 1000;
      if (t >= L) { resolve(); return; }
      renderLoopFrame(ctx, w, h, t, L, fade);
      push();
      progress(t / L);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await new Promise(r => setTimeout(r, 120));
  recorder.stop();
  await done;
  stream.getTracks().forEach(tr => tr.stop());
  canvas.remove();
  if (wpVideoJob.cancelled) return 'cancelled';
  return new Blob(chunks, { type: type.split(';')[0] });
}
async function exportWallpaperVideo() {
  if (wpVideoJob) return;
  const size = resolveExportSize(wallpaperResolutionSelect);
  if (!size) return;
  const FPS = 60;
  // Full export size (the screen's own resolution for "My screen"), only
  // stepped down if this device's encoder can't take it — never a fixed
  // cap. Encoders want even dimensions.
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  let w = even(size.w), h = even(size.h), picked = null;
  for (const longSide of [Infinity, 4096, 3840, 2560, 1920]) {
    const k = Math.min(1, longSide / Math.max(size.w, size.h));
    w = even(size.w * k); h = even(size.h * k);
    picked = await pickVideoEncoderConfig(w, h, FPS);
    if (picked || typeof VideoEncoder === 'undefined') break;
  }
  if (!picked) { const k = Math.min(1, 3840 / Math.max(size.w, size.h)); w = even(size.w * k); h = even(size.h * k); }
  const L = wallpaperState.videoSeconds || 10;
  const fade = Math.min(2, L * 0.25);
  const overlay = document.getElementById('videoProgressOverlay');
  const bar = document.getElementById('videoProgressBar');
  const label = document.getElementById('videoProgressLabel');
  const eta = document.getElementById('videoProgressEta');
  const started = performance.now();
  const progress = (f) => {
    bar.style.width = `${Math.round(f * 100)}%`;
    const elapsed = (performance.now() - started) / 1000;
    if (f > 0.03 && elapsed > 1.5) {
      const left = Math.max(0, Math.round(elapsed / f - elapsed));
      eta.textContent = left > 90 ? `About ${Math.round(left / 60)} min left` : `About ${left}s left`;
    }
  };
  label.textContent = `Making a ${L}s live wallpaper · ${w}×${h} · ${FPS} fps`;
  eta.textContent = '';
  progress(0);
  overlay.hidden = false;
  wpVideoJob = { cancelled: false, recorder: null };
  const wasLive = wallpaperState.live;
  stopWallpaperAnimation();
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  let blob = null;
  try {
    blob = await encodeWithWebCodecs(canvas, ctx, w, h, L, fade, FPS, progress, picked);
    if (!blob) {
      label.textContent = `Recording ${L}s at ${w}×${h}… keep Gradii open`;
      blob = await encodeWithRecorder(canvas, ctx, w, h, L, fade, progress);
    }
    if (!blob) showToast('This browser can’t make videos — try Chrome or Safari');
    else if (blob === 'cancelled') showToast('Cancelled');
    else {
      const ext = blob.type === 'video/mp4' ? 'mp4' : 'webm';
      saveFile(blob, `gradii-live-${w}x${h}-${L}s.${ext}`, blob.type);
      showToast(`Live wallpaper saved · ${w}×${h} · ${L}s ${ext.toUpperCase()}`);
      haptic([10, 60, 10]);
    }
  } catch (err) {
    if (wpVideoJob.recorder && wpVideoJob.recorder.state !== 'inactive') { try { wpVideoJob.recorder.stop(); } catch (e) { /* ignore */ } }
    showToast('Video failed: ' + (err && err.message ? err.message : 'unknown error'));
  } finally {
    canvas.remove();
    wpVideoJob = null;
    overlay.hidden = true;
    if (wasLive && activeTab === 'wallpaper') startWallpaperAnimation();
  }
}
document.getElementById('btnExportWallpaperVideo').addEventListener('click', exportWallpaperVideo);
document.getElementById('btnCancelVideo').addEventListener('click', () => { if (wpVideoJob) wpVideoJob.cancelled = true; });

/* ---- more exports (Pro): batch zip, multi-monitor ---- */
document.getElementById('btnBatchExportWallpaper').addEventListener('click', async () => {
  if (!isProUnlocked()) { showToast('Batch export is a Pro feature — unlock for ₹39'); openProModal(); return; }
  if (typeof JSZip === 'undefined') { showToast('Zip library failed to load — try again online'); return; }
  const size = resolveExportSize(wallpaperResolutionSelect);
  if (!size) return;
  const count = clamp(Number(document.getElementById('wallpaperBatchCount').value) || 6, 2, 12);
  showToast(`Generating ${count} variations…`);
  const original = JSON.parse(JSON.stringify(wallpaperState));
  const zip = new JSZip();
  suppressRecentGenerated = true;
  for (let i = 0; i < count; i++) {
    randomizeWallpaperColorsOnly();
    newWallpaperSeed();
    const canvas = renderWallpaperExport(size.w, size.h, wallpaperFrozenT, wpAmoledOn());
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    zip.file(`wallpaper-${wallpaperState.seed}.png`, blob);
  }
  suppressRecentGenerated = false;
  wallpaperState = original;
  applyWallpaperStateToUI();
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  saveFile(zipBlob, 'gradii-wallpapers.zip', 'application/zip');
  showToast(`${count} wallpapers zipped and downloaded`);
});
document.getElementById('btnMultiMonitorExport').addEventListener('click', () => {
  if (!isProUnlocked()) { showToast('Multi-monitor export is a Pro feature — unlock for ₹39'); openProModal(); return; }
  const monitors = Number(document.getElementById('wallpaperMonitorCount').value) || 2;
  const w = 1920 * monitors, h = 1080;
  downloadCanvasPng(renderWallpaperExport(w, h, wallpaperFrozenT, wpAmoledOn()), `wallpaper-${monitors}monitor-${w}x${h}.png`);
  showToast(`${monitors}-monitor wallpaper downloaded — set your display mode to "Span"`);
});


/* ---- movable objects: editor ----
   Tap ✥ on the preview. Every movable thing in the current style and
   effects gets an outline; drag to move, the corner knob (or a pinch) to
   resize, the top knob (or a two-finger twist) to rotate panes and ink.
   The toolbar adds, duplicates, deletes, pins (pinned objects don't
   drift in the live wallpaper) and resets to the automatic layout. The
   preview holds still while editing so outlines sit exactly on top. */
function wpStyleObjectKinds() {
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  return (st && st.objects) || [];
}
function wpFxObjectKinds() {
  const fx = Object.assign({}, WP_FX_DEFAULT, wallpaperState.effects || {});
  const out = [];
  if (fx.glass === 'frosted') out.push('fxpane');
  if (fx.glass === 'liquid') out.push('fxdrop');
  if (fx.bokeh > 0) out.push('bokeh');
  if (fx.sparkles > 0) out.push('sparkle');
  return out;
}
function wpEditableKinds() { return [...wpStyleObjectKinds(), ...wpFxObjectKinds()]; }
function wpAutoCount(kind) {
  const d = (wallpaperState.params.density ?? 50) / 100;
  const fxc = wpFxCounts(Object.assign({}, WP_FX_DEFAULT, wallpaperState.effects || {}));
  switch (kind) {
    case 'pane': return 1 + Math.round(d * 7);
    case 'drop': return 2 + Math.round(d * 22);
    case 'orb': return 3 + Math.round(d * 12);
    case 'cloud': return 10 + Math.round(d * 28);
    case 'blob': return Math.max(1, wallpaperState.colors.length - 1);
    default: return fxc[kind] || 0;
  }
}
function wpAutoSize(kind) {
  const fx = Object.assign({}, WP_FX_DEFAULT, wallpaperState.effects || {});
  if (kind === 'fxpane' || kind === 'fxdrop') return fx.glassSize;
  if (kind === 'bokeh') return fx.bokehSize;
  if (kind === 'sparkle') return fx.sparkleSize;
  return (wallpaperState.params.size ?? 50) / 100;
}
function wpMaterialize(kind) {
  if (!wallpaperState.objects) wallpaperState.objects = {};
  if (!Array.isArray(wallpaperState.objects[kind])) {
    wallpaperState.objects[kind] = wpGenObjects(kind, wpAutoCount(kind), wpAutoSize(kind), wallpaperState.seed);
  }
  return wallpaperState.objects[kind];
}
/* Quantity sliders keep your edited objects: extra ones are appended from
   the automatic layout, and lowering the count removes from the end. */
function wpSyncObjectCounts() {
  const objs = wallpaperState.objects;
  if (!objs) return;
  Object.keys(objs).forEach(kind => {
    const list = objs[kind];
    if (!Array.isArray(list) || kind === 'blob') return;
    const n = wpAutoCount(kind);
    if (list.length > n) list.length = n;
    else if (list.length < n) list.push(...wpGenObjects(kind, n, wpAutoSize(kind), wallpaperState.seed).slice(list.length));
  });
  if (wpEdit.on) wpRenderObjHandles();
}

const wpEdit = { on: false, wasLive: true, sel: null };
const objLayer = document.getElementById('wallpaperObjLayer');
const objToolbar = document.getElementById('wallpaperObjToolbar');
const btnEditObjects = document.getElementById('btnEditObjects');
/* The toolbar lives at body level (a transformed ancestor would break
   position: fixed). Phones: docked above the bottom tab bar, clear of the
   small preview. Larger screens: floats along the preview's bottom edge. */
if (objToolbar.parentElement !== document.body) document.body.appendChild(objToolbar);
const wpPhoneQuery = window.matchMedia('(max-width: 599px)');
function wpPlaceObjToolbar() {
  if (objToolbar.hidden) return;
  if (wpPhoneQuery.matches) { objToolbar.style.left = objToolbar.style.top = objToolbar.style.width = ''; return; }
  const r = wallpaperCanvas.getBoundingClientRect();
  objToolbar.style.left = r.left + 8 + 'px';
  objToolbar.style.width = Math.max(0, r.width - 16) + 'px';
  objToolbar.style.top = Math.min(window.innerHeight - objToolbar.offsetHeight - 8, r.bottom - objToolbar.offsetHeight - 8) + 'px';
}
function wpPlaceObjLayer() {
  const c = wallpaperCanvas;
  objLayer.style.left = c.offsetLeft + 'px';
  objLayer.style.top = c.offsetTop + 'px';
  objLayer.style.width = c.offsetWidth + 'px';
  objLayer.style.height = c.offsetHeight + 'px';
  wpPlaceObjToolbar();
}
window.addEventListener('scroll', () => { if (wpEdit.on) wpPlaceObjToolbar(); }, { passive: true });
function wpObjFind(ref) {
  if (!ref || !wallpaperState.objects) return null;
  const list = wallpaperState.objects[ref.kind];
  return list && list[ref.i] ? list[ref.i] : null;
}
function wpRenderObjHandles() {
  if (!wpEdit.on) return;
  wpPlaceObjLayer();
  const W = objLayer.clientWidth, H = objLayer.clientHeight;
  const cw = wallpaperCanvas.width, ch = wallpaperCanvas.height;
  objLayer.innerHTML = '';
  // Big objects underneath, small ones on top, the selected one above all
  // — so a small bokeh light is never hidden under a large glass pane.
  const items = [];
  wpEditableKinds().forEach(kind => wpMaterialize(kind).forEach((o, i) => items.push({ kind, o, i })));
  const areaOf = ({ kind, o }) => { const meta = WP_OBJ_KINDS[kind]; const base = meta.base === 'max' ? Math.max(W, H) : Math.min(W, H); return meta.shape === 'rect' ? o.s * base * o.s * base * (o.ar || 1) : Math.PI * (o.s * base) ** 2; };
  const isSelItem = (it) => wpEdit.sel && wpEdit.sel.kind === it.kind && wpEdit.sel.i === it.i;
  items.sort((a, b) => (isSelItem(a) - isSelItem(b)) || (areaOf(b) - areaOf(a)));
  items.forEach(({ kind, o, i }) => {
    {
      const meta = WP_OBJ_KINDS[kind];
      const base = meta.base === 'max' ? Math.max(W, H) : Math.min(W, H);
      const el = document.createElement('div');
      const isSel = wpEdit.sel && wpEdit.sel.kind === kind && wpEdit.sel.i === i;
      el.className = 'obj-handle obj-' + meta.shape + (isSel ? ' sel' : '') + (o.pin ? ' pinned' : '');
      el.dataset.kind = kind;
      el.dataset.i = i;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `${meta.label}${o.pin ? ', pinned' : ''}`);
      let bw, bh;
      if (meta.shape === 'rect') { bw = o.s * base; bh = bw * (o.ar || 1); }
      else { bw = bh = Math.min(2 * o.s * base, Math.min(W, H) * 0.55); }
      bw = Math.max(bw, 28); bh = Math.max(bh, 28);
      el.style.width = bw + 'px';
      el.style.height = bh + 'px';
      el.style.left = o.x * W + 'px';
      el.style.top = o.y * H + 'px';
      el.style.transform = `translate(-50%, -50%) rotate(${meta.shape === 'rect' ? (o.r || 0) : 0}rad)`;
      if (isSel) {
        el.insertAdjacentHTML('beforeend', '<span class="obj-knob obj-resize" data-act="resize" aria-hidden="true"></span>');
        if (meta.shape === 'rect' || kind === 'cloud') el.insertAdjacentHTML('beforeend', '<span class="obj-knob obj-rotate" data-act="rotate" aria-hidden="true"></span>');
      }
      objLayer.appendChild(el);
    }
  });
  const sel = wpObjFind(wpEdit.sel);
  document.getElementById('objSelLabel').textContent = sel ? WP_OBJ_KINDS[wpEdit.sel.kind].label : 'Tap an object';
  ['btnObjPin', 'btnObjDup', 'btnObjDel', 'objSizeSlider'].forEach(id => { document.getElementById(id).disabled = !sel; });
  // Size slider on a log scale, so tiny sparkles and full-screen blobs
  // both get fine control.
  if (sel && document.activeElement !== document.getElementById('objSizeSlider')) document.getElementById('objSizeSlider').value = Math.round(((Math.log(sel.s) - Math.log(0.004)) / (Math.log(1.2) - Math.log(0.004))) * 100);
  const pinBtn = document.getElementById('btnObjPin');
  pinBtn.setAttribute('aria-pressed', sel && sel.pin ? 'true' : 'false');
  pinBtn.textContent = sel && sel.pin ? '📌 Pinned' : '📌 Pin';
  const addMenu = document.getElementById('objAddMenu');
  const kinds = [...new Set([...wpStyleObjectKinds(), 'fxpane', 'fxdrop', 'bokeh', 'sparkle'])];
  addMenu.innerHTML = kinds.map(k => `<button type="button" data-add="${k}">${WP_OBJ_KINDS[k].label}${k.startsWith('fx') ? ' (effect)' : ''}</button>`).join('');
}
let wpEditFrame = 0;
function wpEditRedraw() {
  if (wpEditFrame) return;
  wpEditFrame = requestAnimationFrame(() => { wpEditFrame = 0; drawWallpaperFrame(wallpaperFrozenT); });
}
function wpEditChanged() {
  wpEditRedraw();
  // let undo/redo pick the edit up like any other control change
  objLayer.dispatchEvent(new Event('change', { bubbles: true }));
}
function enterObjectEdit() {
  if (wpEdit.on) return;
  if (!wpEditableKinds().length) {
    showToast('This style has nothing to move — try Frosted Glass, Liquid Glass, Orbs, Flowing Mesh, or add Bokeh / Sparkles / Glass in Effects');
    return;
  }
  wpEdit.on = true;
  wpEdit.wasLive = wallpaperState.live;
  wpEdit.sel = null;
  stopWallpaperAnimation();
  wpFreezeObjects = true;
  objLayer.hidden = false;
  objToolbar.hidden = false;
  btnEditObjects.setAttribute('aria-pressed', 'true');
  document.querySelector('#panel-wallpaper .preview-frame').classList.add('editing-objects');
  wpRenderObjHandles();
  drawWallpaperFrame(wallpaperFrozenT);
}
function exitObjectEdit() {
  if (!wpEdit.on) return;
  wpEdit.on = false;
  wpFreezeObjects = false;
  objLayer.hidden = true;
  objToolbar.hidden = true;
  document.getElementById('objAddMenu').hidden = true;
  btnEditObjects.setAttribute('aria-pressed', 'false');
  document.querySelector('#panel-wallpaper .preview-frame').classList.remove('editing-objects');
  if (wpEdit.wasLive) startWallpaperAnimation(); else drawWallpaperFrame(wallpaperFrozenT);
}
btnEditObjects.addEventListener('click', (e) => { e.stopPropagation(); if (wpEdit.on) exitObjectEdit(); else enterObjectEdit(); });
document.getElementById('btnObjDone').addEventListener('click', exitObjectEdit);

/* Pointer handling: one finger moves (or resizes/rotates from a knob);
   two fingers on the same object pinch-resize and twist-rotate. */
const wpPointers = new Map();
let wpGesture = null;
objLayer.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('.obj-handle');
  if (!handle) {
    wpEdit.sel = null;
    document.getElementById('objAddMenu').hidden = true;
    wpRenderObjHandles();
    return;
  }
  e.preventDefault();
  const ref = { kind: handle.dataset.kind, i: Number(handle.dataset.i) };
  const o = wpObjFind(ref);
  if (!o) return;
  if (!wpEdit.sel || wpEdit.sel.kind !== ref.kind || wpEdit.sel.i !== ref.i) {
    wpEdit.sel = ref;
    wpRenderObjHandles();
    haptic(6);
  }
  try { objLayer.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or already-released pointer */ }
  wpPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const r = objLayer.getBoundingClientRect();
  const center = { x: r.left + o.x * r.width, y: r.top + o.y * r.height };
  const act = e.target.dataset && e.target.dataset.act;
  if (wpPointers.size === 2) {
    const [a, b] = [...wpPointers.values()];
    wpGesture = { type: 'pinch', o, d0: Math.hypot(a.x - b.x, a.y - b.y), a0: Math.atan2(b.y - a.y, b.x - a.x), s0: o.s, r0: o.r || 0 };
  } else if (act === 'resize') {
    wpGesture = { type: 'resize', o, center, d0: Math.max(4, Math.hypot(e.clientX - center.x, e.clientY - center.y)), s0: o.s };
  } else if (act === 'rotate') {
    wpGesture = { type: 'rotate', o, center, a0: Math.atan2(e.clientY - center.y, e.clientX - center.x), r0: o.r || 0 };
  } else {
    wpGesture = { type: 'move', o, sx: e.clientX, sy: e.clientY, x0: o.x, y0: o.y, rw: r.width, rh: r.height };
  }
});
objLayer.addEventListener('pointermove', (e) => {
  if (!wpPointers.has(e.pointerId) || !wpGesture) return;
  wpPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const g = wpGesture, o = g.o;
  if (g.type === 'pinch' && wpPointers.size >= 2) {
    const [a, b] = [...wpPointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    o.s = clamp(g.s0 * (d / Math.max(1, g.d0)), 0.004, 1.2);
    o.r = g.r0 + (Math.atan2(b.y - a.y, b.x - a.x) - g.a0);
  } else if (g.type === 'move') {
    o.x = clamp(g.x0 + (e.clientX - g.sx) / g.rw, -0.1, 1.1);
    o.y = clamp(g.y0 + (e.clientY - g.sy) / g.rh, -0.1, 1.1);
  } else if (g.type === 'resize') {
    const d = Math.hypot(e.clientX - g.center.x, e.clientY - g.center.y);
    o.s = clamp(g.s0 * (d / g.d0), 0.004, 1.2);
  } else if (g.type === 'rotate') {
    o.r = g.r0 + (Math.atan2(e.clientY - g.center.y, e.clientX - g.center.x) - g.a0);
  }
  wpRenderObjHandles();
  wpEditRedraw();
});
function wpEndPointer(e) {
  if (!wpPointers.has(e.pointerId)) return;
  wpPointers.delete(e.pointerId);
  if (wpPointers.size === 0 && wpGesture) { wpGesture = null; wpEditChanged(); }
  else if (wpPointers.size === 1 && wpGesture && wpGesture.type === 'pinch') {
    const [p] = [...wpPointers.values()];
    const r = objLayer.getBoundingClientRect();
    wpGesture = { type: 'move', o: wpGesture.o, sx: p.x, sy: p.y, x0: wpGesture.o.x, y0: wpGesture.o.y, rw: r.width, rh: r.height };
  }
}
objLayer.addEventListener('pointerup', wpEndPointer);
objLayer.addEventListener('pointercancel', wpEndPointer);
/* Keyboard: arrows nudge, [ ] resize, R rotates, Delete removes. */
document.addEventListener('keydown', (e) => {
  if (!wpEdit.on) return;
  if (e.key === 'Escape') { exitObjectEdit(); return; }
  const o = wpObjFind(wpEdit.sel);
  if (!o || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const step = e.shiftKey ? 0.05 : 0.01;
  let used = true;
  if (e.key === 'ArrowLeft') o.x -= step; else if (e.key === 'ArrowRight') o.x += step;
  else if (e.key === 'ArrowUp') o.y -= step; else if (e.key === 'ArrowDown') o.y += step;
  else if (e.key === ']') o.s *= 1.08; else if (e.key === '[') o.s /= 1.08;
  else if (e.key.toLowerCase() === 'r') o.r = (o.r || 0) + (e.shiftKey ? -0.1 : 0.1);
  else if (e.key === 'Delete' || e.key === 'Backspace') { document.getElementById('btnObjDel').click(); }
  else used = false;
  if (used) { e.preventDefault(); wpRenderObjHandles(); wpEditChanged(); }
});
document.getElementById('objSizeSlider').addEventListener('input', (e) => {
  const o = wpObjFind(wpEdit.sel);
  if (!o) return;
  o.s = Math.exp(Math.log(0.004) + (Number(e.target.value) / 100) * (Math.log(1.2) - Math.log(0.004)));
  wpRenderObjHandles();
  wpEditRedraw();
});
document.getElementById('objSizeSlider').addEventListener('change', wpEditChanged);
document.getElementById('btnObjPin').addEventListener('click', () => {
  const o = wpObjFind(wpEdit.sel);
  if (!o) return;
  o.pin = !o.pin;
  showToast(o.pin ? 'Pinned — it stays put in the live wallpaper' : 'Unpinned — it drifts near its spot');
  wpRenderObjHandles();
  wpEditChanged();
});
document.getElementById('btnObjDup').addEventListener('click', () => {
  const o = wpObjFind(wpEdit.sel);
  if (!o) return;
  const list = wallpaperState.objects[wpEdit.sel.kind];
  const copy = Object.assign({}, o, { x: clamp(o.x + 0.06, 0, 1), y: clamp(o.y + 0.06, 0, 1), ph: Math.random() * 6.283 });
  list.push(copy);
  wpEdit.sel = { kind: wpEdit.sel.kind, i: list.length - 1 };
  wpRenderObjHandles();
  wpEditChanged();
});
document.getElementById('btnObjDel').addEventListener('click', () => {
  if (!wpObjFind(wpEdit.sel)) return;
  wallpaperState.objects[wpEdit.sel.kind].splice(wpEdit.sel.i, 1);
  wpEdit.sel = null;
  wpRenderObjHandles();
  wpEditChanged();
});
document.getElementById('btnObjReset').addEventListener('click', () => {
  wallpaperState.objects = null;
  wpEdit.sel = null;
  wpRenderObjHandles();
  wpEditChanged();
  showToast('Back to the automatic layout');
});
{
  // Page-level, so the scrolling toolbar can't clip it.
  const menu = document.getElementById('objAddMenu');
  document.body.appendChild(menu);
}
document.getElementById('btnObjAdd').addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = document.getElementById('objAddMenu');
  menu.hidden = !menu.hidden;
  if (!menu.hidden) {
    const r = e.currentTarget.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, r.top - menu.offsetHeight - 6) + 'px';
  }
});
document.addEventListener('pointerdown', (e) => {
  const menu = document.getElementById('objAddMenu');
  if (!menu.hidden && !e.target.closest('#objAddMenu, #btnObjAdd')) menu.hidden = true;
});
document.getElementById('objAddMenu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  const kind = b.dataset.add;
  const fx = wallpaperState.effects = Object.assign({}, WP_FX_DEFAULT, wallpaperState.effects || {});
  // Adding an effect object switches that effect on.
  if (kind === 'fxpane' && fx.glass !== 'frosted') fx.glass = 'frosted';
  if (kind === 'fxdrop' && fx.glass !== 'liquid') fx.glass = 'liquid';
  if (kind === 'bokeh' && !(fx.bokeh > 0)) fx.bokeh = 0.4;
  if (kind === 'sparkle' && !(fx.sparkles > 0)) fx.sparkles = 0.35;
  const list = wpMaterialize(kind);
  const proto = wpGenObjects(kind, 1, wpAutoSize(kind), Math.random().toString(36).slice(2))[0];
  list.push(Object.assign(proto, { x: 0.5, y: 0.5, c: list.length }));
  wpEdit.sel = { kind, i: list.length - 1 };
  document.getElementById('objAddMenu').hidden = true;
  syncFxPanel('wallpaper');
  wpRenderObjHandles();
  wpEditChanged();
});
window.addEventListener('resize', () => { if (wpEdit.on) wpRenderObjHandles(); });

function initWallpaperStudio() {
  if (!wallpaperState.seed) newWallpaperSeed();
  mountFxPanel('wallpaper', 'Glass panes, bubbles, bokeh and sparkles can be moved: tap ✥ on the preview.');
  renderWallpaperStyleCats();
  renderWallpaperStyleGrid();
  renderWallpaperLooks();
  renderWallpaperPaletteOptions();
  wallpaperOnOpenSelect.value = isProUnlocked() ? getWallpaperOnOpen() : 'off';
  syncWallpaperVideoUI();
  applyWallpaperStateToUI();
  const onOpen = wallpaperOnOpenSelect.value;
  if (onOpen === 'daily') applyWallpaperOfTheDay();
  else if (onOpen === 'seasonal') applySeasonalWallpaperStyle();
}

/* ==========================================================================
   FULL SCREEN PREVIEW
   ========================================================================== */

const fullscreenOverlay = document.getElementById('fullscreenOverlay');
const fullscreenContent = document.getElementById('fullscreenContent');
const wallpaperPreviewFrame = document.querySelector('#panel-wallpaper .preview-frame');

function openFullscreenPreview(kind) {
  fullscreenContent.style.background = '';
  fullscreenContent.style.backgroundColor = '';
  fullscreenContent.style.backgroundImage = '';
  fullscreenContent.style.backgroundBlendMode = '';

  if (kind === 'gradient') {
    fullscreenContent.style.background = buildGradientCss(gradientState);
  } else if (kind === 'mesh') {
    const layers = buildMeshCssLayers(meshState);
    fullscreenContent.style.backgroundColor = meshState.baseColor;
    fullscreenContent.style.backgroundImage = layers.join(', ');
    fullscreenContent.style.backgroundBlendMode = meshState.blendMode;
  } else if (kind === 'wallpaper') {
    exitObjectEdit();
    wallpaperCanvas.classList.add('fullscreen-canvas');
    fullscreenContent.appendChild(wallpaperCanvas);
    resizeWallpaperCanvas();
    if (wallpaperState.live) startWallpaperAnimation();
    else drawWallpaperFrame(wallpaperFrozenT);
  }

  fullscreenContent.querySelectorAll('canvas.fx-layer').forEach(c => c.remove());
  if ((kind === 'gradient' && studioFxActive(gradientState.fx)) || (kind === 'mesh' && studioFxActive(meshState.fx))) {
    const c = document.createElement('canvas');
    c.className = 'fx-layer';
    fullscreenContent.prepend(c);
    requestAnimationFrame(() => paintStudioFx(kind, c, fullscreenContent));
  }
  fullscreenOverlay.dataset.kind = kind;
  fullscreenOverlay.classList.add('open');
}

function closeFullscreenPreview() {
  const kind = fullscreenOverlay.dataset.kind;
  if (kind === 'wallpaper' && wallpaperPreviewFrame) {
    wallpaperCanvas.classList.remove('fullscreen-canvas');
    wallpaperPreviewFrame.insertBefore(wallpaperCanvas, wallpaperPreviewFrame.firstChild);
    resizeWallpaperCanvas();
    if (wallpaperState.live) startWallpaperAnimation();
    else drawWallpaperFrame(wallpaperFrozenT);
  }
  fullscreenOverlay.classList.remove('open');
  fullscreenOverlay.dataset.kind = '';
}

document.getElementById('btnFullscreenGradient').addEventListener('click', () => openFullscreenPreview('gradient'));
document.getElementById('btnFullscreenMesh').addEventListener('click', () => openFullscreenPreview('mesh'));
document.getElementById('btnFullscreenWallpaper').addEventListener('click', () => openFullscreenPreview('wallpaper'));
document.getElementById('btnCloseFullscreen').addEventListener('click', closeFullscreenPreview);
fullscreenOverlay.addEventListener('click', (e) => {
  if (e.target === fullscreenOverlay || e.target === fullscreenContent) closeFullscreenPreview();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && fullscreenOverlay.classList.contains('open')) closeFullscreenPreview();
});

/* ==========================================================================
   IMAGE COLOR EXTRACTOR
   ========================================================================== */

const dropZone = document.getElementById('dropZone');
const imageInput = document.getElementById('imageInput');
const imagePreviewWrap = document.getElementById('imagePreviewWrap');
const imagePreview = document.getElementById('imagePreview');
const extractedPaletteEl = document.getElementById('extractedPalette');
const imageActions = document.getElementById('imageActions');
let extractedColors = [];

dropZone.addEventListener('click', () => imageInput.click());
dropZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') imageInput.click(); });
['dragover', 'dragenter'].forEach(evt => dropZone.addEventListener(evt, (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
}));
['dragleave', 'drop'].forEach(evt => dropZone.addEventListener(evt, (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
}));
dropZone.addEventListener('drop', (e) => {
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('image/')) handleImageFile(file);
});
imageInput.addEventListener('change', () => {
  if (imageInput.files[0]) handleImageFile(imageInput.files[0]);
});

/* Two words that summarize a palette's overall feel, from the average
   lightness (bright vs. dark) and saturation (vivid vs. muted) across
   its colors — a quick, automatic label rather than requiring someone
   to look at 6 hex codes and judge the mood themselves. */
function computeMoodLabel(colors) {
  if (!colors.length) return '';
  let totalL = 0, totalS = 0;
  colors.forEach(hex => {
    const { s, l } = hexToHsl(hex);
    totalL += l; totalS += s;
  });
  const avgL = totalL / colors.length;
  const avgS = totalS / colors.length;
  const brightness = avgL > 62 ? 'Light' : avgL < 35 ? 'Dark' : 'Balanced';
  const intensity = avgS > 55 ? 'Vibrant' : avgS < 25 ? 'Muted' : 'Soft';
  return `${brightness} & ${intensity}`;
}

let previousExtraction = null;

function handleImageFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    imagePreview.src = e.target.result;
    imagePreviewWrap.hidden = false;
    imagePreview.onload = async () => {
      if (extractedColors.length) previousExtraction = { colors: extractedColors, mood: computeMoodLabel(extractedColors) };
      extractedColors = await extractDominantColors(imagePreview, 6);
      renderExtractedPalette();
      imageActions.hidden = false;
      const moodBadge = document.getElementById('imageMoodBadge');
      moodBadge.textContent = `🎨 ${computeMoodLabel(extractedColors)}`;
      moodBadge.hidden = false;
      const compareBtn = document.getElementById('btnCompareExtractions');
      compareBtn.hidden = !previousExtraction;
      document.getElementById('imageDiffSection').hidden = true;
    };
  };
  reader.readAsDataURL(file);
}

function renderSwatchRow(container, colors) {
  container.innerHTML = '';
  colors.forEach(color => {
    const el = document.createElement('div');
    el.className = 'swatch';
    el.style.background = color;
    el.style.color = bestTextColor(color);
    el.innerHTML = `<span class="swatch-hex" style="font-size:0.68rem;">${color.toUpperCase()}</span>`;
    container.appendChild(el);
  });
}

document.getElementById('btnCompareExtractions').addEventListener('click', () => {
  if (!previousExtraction) return;
  const section = document.getElementById('imageDiffSection');
  section.hidden = !section.hidden;
  if (!section.hidden) {
    renderSwatchRow(document.getElementById('imageDiffPaletteA'), previousExtraction.colors);
    renderSwatchRow(document.getElementById('imageDiffPaletteB'), extractedColors);
    document.getElementById('imageDiffMoodA').textContent = previousExtraction.mood;
    document.getElementById('imageDiffMoodB').textContent = computeMoodLabel(extractedColors);
  }
});

/* Shared core of the color-extraction algorithm: bucket every opaque
   pixel into a coarse RGB grid, average each bucket, then greedily pick
   the most-populous buckets that are still far enough apart from ones
   already picked. Used both for an uploaded photo (extractDominantColors)
   and for reading colors straight off a generated wallpaper's own canvas
   (extractColorsFromCanvas) — same math, different pixel source. */
function clusterDominantColors(data, numColors) {
  const buckets = new Map();
  const shift = 4;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> shift) << 8) | ((g >> shift) << 4) | (b >> shift);
    const bucket = buckets.get(key) || { r: 0, g: 0, b: 0, count: 0 };
    bucket.r += r; bucket.g += g; bucket.b += b; bucket.count++;
    buckets.set(key, bucket);
  }

  const averaged = [...buckets.values()]
    .map(b => ({ r: b.r / b.count, g: b.g / b.count, b: b.b / b.count, count: b.count }))
    .sort((a, b) => b.count - a.count);

  const result = [];
  const threshold = 42;
  for (const c of averaged) {
    if (result.length >= numColors) break;
    const tooClose = result.some(r => Math.hypot(r.r - c.r, r.g - c.g, r.b - c.b) < threshold);
    if (!tooClose) result.push(c);
  }
  let i = 0;
  while (result.length < numColors && i < averaged.length) {
    if (!result.includes(averaged[i])) result.push(averaged[i]);
    i++;
  }
  return result.slice(0, numColors).map(c => rgbToHex(c.r, c.g, c.b));
}

/* Uses the browser's native Shape Detection API when available (Chrome/
   Edge only — feature-detected, not a required dependency) to find
   faces and exclude them from sampling. A face's skin tones are rarely
   what someone means by "colors from this photo" and can otherwise
   dominate the palette on a portrait shot. Silently no-ops (falls back
   to sampling the whole image, exactly as before) wherever the API
   isn't supported, so this only ever improves the result, never breaks it. */
async function detectFaceRects(imgEl) {
  if (!('FaceDetector' in window)) return null;
  try {
    const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 4 });
    const faces = await detector.detect(imgEl);
    return faces.length ? faces : null;
  } catch (e) {
    return null;
  }
}

async function extractDominantColors(imgEl, numColors) {
  const maxDim = 150;
  const scale = Math.min(1, maxDim / Math.max(imgEl.naturalWidth, imgEl.naturalHeight));
  const w = Math.max(1, Math.round(imgEl.naturalWidth * scale));
  const h = Math.max(1, Math.round(imgEl.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(imgEl, 0, 0, w, h);

  const faces = await detectFaceRects(imgEl);
  if (faces) {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    faces.forEach(f => {
      const box = f.boundingBox;
      ctx.fillRect(box.x * scale, box.y * scale, box.width * scale, box.height * scale);
    });
    ctx.restore();
  }

  const { data } = ctx.getImageData(0, 0, w, h);
  return clusterDominantColors(data, numColors);
}

function extractColorsFromCanvas(canvas, numColors) {
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return clusterDominantColors(data, numColors);
}

function renderExtractedPalette() {
  extractedPaletteEl.innerHTML = '';
  extractedColors.forEach(color => {
    const textColor = bestTextColor(color);
    const el = document.createElement('div');
    el.className = 'swatch';
    el.style.background = color;
    el.style.color = textColor;
    el.innerHTML = `
      <div class="swatch-top"></div>
      <div class="swatch-info">
        <span class="swatch-hex" title="Click to copy">${color.toUpperCase()}</span>
        <span class="color-name">${colorName(color)}</span>
      </div>
    `;
    const hexEl = el.querySelector('.swatch-hex');
    hexEl.addEventListener('click', () => copyText(color.toUpperCase(), `${color.toUpperCase()} copied`, hexEl, color));
    extractedPaletteEl.appendChild(el);
  });
  staggerIn(extractedPaletteEl);
}

document.getElementById('btnUseAsWallpaper').addEventListener('click', () => useImageAsWallpaper(imagePreview, true));
document.getElementById('btnSendToPalette').addEventListener('click', () => {
  const count = clamp(extractedColors.length, 3, 8);
  paletteState.count = count;
  paletteState.colors = extractedColors.slice(0, count);
  paletteState.locked = paletteState.colors.map(() => false);
  paletteCountSlider.value = count;
  paletteCountValue.textContent = count;
  renderPaletteSwatches();
  setActiveTab('palette');
  showToast('Sent to Palette Studio');
});

document.getElementById('btnAnotherImage').addEventListener('click', () => imageInput.click());

/* ==========================================================================
   Shareable links
   ========================================================================== */

function encodeState(obj) {
  try {
    return encodeURIComponent(btoa(JSON.stringify(obj)));
  } catch (e) {
    return '';
  }
}

function decodeState(str) {
  try {
    return JSON.parse(atob(decodeURIComponent(str)));
  } catch (e) {
    return null;
  }
}

function buildShareUrl(tab, state) {
  const encoded = encodeState(state);
  if (!encoded) return null;
  return `${location.origin}${location.pathname}?tab=${tab}&d=${encoded}`;
}

function copyShareLink(tab, state) {
  const url = buildShareUrl(tab, state);
  if (!url) { showToast('Could not create share link'); return; }
  copyText(url, 'Share link copied');
}

function loadStateFromUrl() {
  const params = new URLSearchParams(location.search);
  const tab = params.get('tab');
  const data = params.get('d');
  if (!tab || !data) return;
  const state = decodeState(data);
  if (!state) return;

  if (tab === 'gradient' && state.stops) {
    gradientState = state;
    syncGradientControlsFromState();
    renderStopsList();
    renderGradientPreview();
    setActiveTab('gradient');
  } else if (tab === 'palette' && state.colors) {
    paletteState = state;
    paletteCountSlider.value = paletteState.count;
    paletteCountValue.textContent = paletteState.count;
    harmonySelect.value = paletteState.harmony || 'random';
    renderPaletteSwatches();
    setActiveTab('palette');
  } else if (tab === 'mesh' && state.points) {
    meshState = state;
    renderMeshBlobsList();
    renderMeshPreview();
    setActiveTab('mesh');
  } else if (tab === 'wallpaper' && state.pattern && state.colors) {
    wallpaperState = normalizeWallpaperState(Object.assign({ live: true }, state));
    applyWallpaperStateToUI();
    setActiveTab('wallpaper');
    activateWallpaperTab();
  }
  showToast('Loaded shared design');
}

/* ==========================================================================
   Progressive Web App: service worker registration
   ========================================================================== */

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline install unavailable */ });
  });
}

/* Only surfaces when actually offline — the app still fully works from
   the service worker's cache at that point (see sw.js), but the person
   should know why a fresh site update or share link won't load right
   now, rather than assuming something's just broken. */
function updateOfflineIndicator() {
  document.getElementById('offlineIndicator').hidden = navigator.onLine;
}
window.addEventListener('online', updateOfflineIndicator);
window.addEventListener('offline', updateOfflineIndicator);
updateOfflineIndicator();

/* ==========================================================================
   Keyboard shortcuts — customizable
   ----------------------------------------------------------------
   A single source of truth (DEFAULT_SHORTCUTS + userShortcuts overrides
   in localStorage) that every keydown listener below consults via
   shortcutMatches(), instead of hardcoding keys. The Shortcuts modal
   (openShortcutsModal) lets someone rebind any of these; nothing else
   needs to change when they do.
   ========================================================================== */

const DEFAULT_SHORTCUTS = {
  randomize: { key: ' ', ctrl: false, shift: false, label: 'Randomize current studio' },
  undo: { key: 'z', ctrl: true, shift: false, label: 'Undo' },
  redo: { key: 'z', ctrl: true, shift: true, label: 'Redo' },
  commandPalette: { key: 'k', ctrl: true, shift: false, label: 'Open command palette' },
  tab1: { key: '1', ctrl: false, shift: false, label: 'Switch to Gradient Studio' },
  tab2: { key: '2', ctrl: false, shift: false, label: 'Switch to Palette Studio' },
  tab3: { key: '3', ctrl: false, shift: false, label: 'Switch to Mesh Studio' },
  tab4: { key: '4', ctrl: false, shift: false, label: 'Switch to Wallpaper Studio' },
  tab5: { key: '5', ctrl: false, shift: false, label: 'Switch to Image Extract' },
};
const SHORTCUT_TABS = ['gradient', 'palette', 'mesh', 'wallpaper', 'image'];

let userShortcuts = {};
function loadShortcuts() {
  try {
    const raw = localStorage.getItem('gradii_shortcuts');
    userShortcuts = raw ? JSON.parse(raw) : {};
  } catch (e) { userShortcuts = {}; }
}
function saveShortcuts() {
  try { localStorage.setItem('gradii_shortcuts', JSON.stringify(userShortcuts)); } catch (e) { /* ignore */ }
}
function getShortcut(action) {
  return userShortcuts[action] || DEFAULT_SHORTCUTS[action];
}
function isMacPlatform() {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || '');
}
function formatShortcutKey(key) {
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}
function formatShortcut(sc) {
  const parts = [];
  if (sc.ctrl) parts.push(isMacPlatform() ? '⌘' : 'Ctrl');
  if (sc.shift) parts.push(isMacPlatform() ? '⇧' : 'Shift');
  parts.push(formatShortcutKey(sc.key));
  return parts.join(isMacPlatform() && sc.ctrl ? '' : '+');
}
function shortcutMatches(e, action) {
  const sc = getShortcut(action);
  const key = sc.key === ' ' ? ' ' : sc.key.toLowerCase();
  const eKey = e.key === ' ' ? ' ' : e.key.toLowerCase();
  return eKey === key && !!sc.ctrl === !!(e.ctrlKey || e.metaKey) && !!sc.shift === !!e.shiftKey;
}
loadShortcuts();

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  /* Design and Get code are full-screen: studio shortcuts would act on
     the hidden studio behind them. */
  if (document.querySelector('#composeOverlay.open, #codeOverlay.open, #ideasOverlay.open')) return;
  if (shortcutMatches(e, 'randomize')) {
    e.preventDefault();
    if (activeTab === 'palette') generatePalette();
    else if (activeTab === 'gradient') randomizeGradient();
    else if (activeTab === 'mesh') randomizeMesh();
    else if (activeTab === 'wallpaper') randomizeWallpaperColors();
    return;
  }
  for (let i = 0; i < SHORTCUT_TABS.length; i++) {
    if (shortcutMatches(e, 'tab' + (i + 1))) {
      e.preventDefault();
      setActiveTab(SHORTCUT_TABS[i]);
      return;
    }
  }
  if (activeTab === 'palette' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    if (e.key === 'ArrowLeft') loadPaletteHistory(paletteHistoryIndex - 1);
    else loadPaletteHistory(paletteHistoryIndex + 1);
  }
});

/* ==========================================================================
   Gradii Pro — license verification (Ed25519, fully offline)
   ----------------------------------------------------------------
   The app only ever ships this public key. A license key is
   base64url(payload) + "." + base64url(signature), signed offline by a
   private key that never leaves the developer's machine (see
   gradii-license/keygen.js). Nothing here can mint a new valid key.
   ========================================================================== */

const GRADII_PUBLIC_KEY_B64 = 'vD8m0b6OYVRq79DDypK8t+GbRbAAVQe3dR9JtOKdguI=';

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function verifyLicenseKey(key) {
  try {
    const parts = key.trim().split('.');
    if (parts.length !== 2) return { valid: false };
    const [payloadPart, sigPart] = parts;
    const payloadBytes = b64urlToBytes(payloadPart);
    const sigBytes = b64urlToBytes(sigPart);
    const pubKeyBytes = b64urlToBytes(GRADII_PUBLIC_KEY_B64);
    if (!window.crypto || !window.crypto.subtle || !window.crypto.subtle.importKey) {
      return { valid: false, error: 'unsupported' };
    }
    const cryptoKey = await crypto.subtle.importKey('raw', pubKeyBytes, { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, payloadBytes);
    if (!ok) return { valid: false };
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (payload.p !== 'gradii-pro') return { valid: false };
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, error: e.message };
  }
}

function isProUnlocked() {
  try { return localStorage.getItem('gradii_pro_unlocked') === '1'; } catch (e) { return false; }
}

function setProUnlocked(key, payload) {
  try {
    localStorage.setItem('gradii_pro_unlocked', '1');
    localStorage.setItem('gradii_pro_key', key);
    localStorage.setItem('gradii_pro_info', JSON.stringify(payload));
  } catch (e) { /* ignore */ }
}

/* Drawn onto every free-tier PNG export, bottom-right, skipped entirely
   once Pro is unlocked. A translucent pill behind the text keeps it
   legible over any gradient underneath, without needing to sample the
   background color first. */
function drawWatermark(ctx, w, h) {
  if (isProUnlocked()) return;
  const text = 'Made with Gradii';
  const fontSize = Math.max(12, Math.round(Math.min(w, h) * 0.024));
  ctx.save();
  ctx.font = `600 ${fontSize}px Inter, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  const pad = fontSize * 0.9;
  const metrics = ctx.measureText(text);
  const boxW = metrics.width + pad * 1.6;
  const boxH = fontSize + pad * 0.9;
  const x = w - pad * 0.7, y = h - pad * 0.7;
  const r = boxH / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.moveTo(x - boxW + r, y - boxH);
  ctx.arcTo(x, y - boxH, x, y, r);
  ctx.arcTo(x, y, x - boxW, y, r);
  ctx.arcTo(x - boxW, y, x - boxW, y - boxH, r);
  ctx.arcTo(x - boxW, y - boxH, x, y - boxH, r);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(text, x - pad * 0.5, y - pad * 0.4);
  ctx.restore();
}

const proOverlay = document.getElementById('proOverlay');
const proLockedView = document.getElementById('proLockedView');
const proUnlockedView = document.getElementById('proUnlockedView');
const proRedeemError = document.getElementById('proRedeemError');

function refreshProUI() {
  const unlocked = isProUnlocked();
  proLockedView.hidden = unlocked;
  proUnlockedView.hidden = !unlocked;
}

function openProModal() {
  refreshProUI();
  proOverlay.classList.add('open');
  startProCards();
}
/* Live preview cards on the paywall: real Pro styles in your own colors. */
let proCardsAnim = 0;
function startProCards() {
  cancelAnimationFrame(proCardsAnim);
  const cards = [...proOverlay.querySelectorAll('.pro-card')];
  if (!cards.length || isProUnlocked()) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cards.forEach(c => { c.width = Math.round(84 * dpr); c.height = Math.round(134 * dpr); });
  const t0 = performance.now();
  const frame = (now) => {
    if (!proOverlay.classList.contains('open')) return;
    const t = 3 + (now - t0) / 1000;
    cards.forEach((c, i) => wpRenderStyle(c.dataset.style, c.getContext('2d'), c.width, c.height, t, wallpaperState.colors, 1, WP_DEFAULT_PARAMS, 'pro' + i));
    if (!prefersReducedMotionSafe()) proCardsAnim = requestAnimationFrame(frame);
  };
  proCardsAnim = requestAnimationFrame(frame);
}
function closeProModal() { proOverlay.classList.remove('open'); }

document.getElementById('btnOpenPro').addEventListener('click', openProModal);
document.getElementById('btnClosePro').addEventListener('click', closeProModal);
document.getElementById('btnProContinueFree').addEventListener('click', closeProModal);
proOverlay.addEventListener('click', (e) => { if (e.target === proOverlay) closeProModal(); });

document.getElementById('btnRedeemLicense').addEventListener('click', async () => {
  const input = document.getElementById('proLicenseInput');
  const key = input.value.trim();
  if (!key) return;
  proRedeemError.hidden = true;
  const result = await verifyLicenseKey(key);
  if (result.valid) {
    setProUnlocked(key, result.payload);
    refreshProUI();
    showToast('Gradii Pro unlocked — thank you!');
    quirkyBounce(proOverlay.querySelector('.pro-modal'));
  } else {
    proRedeemError.textContent = result.error === 'unsupported'
      ? "This app/browser can't verify license keys yet — please update and try again."
      : "That license key doesn't look right. Double-check and try again, or email for help.";
    proRedeemError.hidden = false;
  }
});
refreshProUI();

/* ==========================================================================
   OKLCH smooth interpolation toggle
   ========================================================================== */

document.getElementById('gradientOklchToggle').addEventListener('change', (e) => {
  gradientState.oklch = e.target.checked;
  renderGradientPreview();
});

const gradientTempSlider = document.getElementById('gradientTempSlider');
const gradientTempValue = document.getElementById('gradientTempValue');
gradientTempSlider.addEventListener('input', () => {
  gradientState.temperature = Number(gradientTempSlider.value);
  gradientTempValue.textContent = gradientState.temperature > 0 ? `+${gradientState.temperature}` : `${gradientState.temperature}`;
  renderGradientPreview();
});

const gradientRepeatSlider = document.getElementById('gradientRepeatSlider');
const gradientRepeatValue = document.getElementById('gradientRepeatValue');
gradientRepeatSlider.addEventListener('input', () => {
  gradientState.repeat = Number(gradientRepeatSlider.value);
  gradientRepeatValue.textContent = `${gradientState.repeat}×`;
  renderGradientPreview();
});

/* ==========================================================================
   Design Tokens (W3C) + Figma Variables export
   ========================================================================== */

function exportGradientAsTokens() {
  const tokens = {};
  gradientState.stops.forEach((s, i) => { tokens[`gradient-stop-${i + 1}`] = { $value: s.color, $type: 'color' }; });
  tokens['gradient'] = { $value: buildGradientCss(gradientState), $type: 'gradient' };
  downloadBlob(JSON.stringify(tokens, null, 2), 'gradient.tokens.json', 'application/json');
}
function exportGradientAsFigmaVariables() {
  const variables = gradientState.stops.map((s, i) => ({ name: `gradient/stop-${i + 1}`, type: 'COLOR', value: s.color }));
  const out = { figmaVariables: { collection: 'Gradii Gradient', modes: ['Default'], variables } };
  downloadBlob(JSON.stringify(out, null, 2), 'gradient.figma-variables.json', 'application/json');
}
function exportPaletteAsTokens(colors) {
  const tokens = {};
  colors.forEach((c, i) => { tokens[`palette-${i + 1}`] = { $value: c, $type: 'color' }; });
  downloadBlob(JSON.stringify(tokens, null, 2), 'palette.tokens.json', 'application/json');
}
function exportPaletteAsFigmaVariables(colors) {
  const variables = colors.map((c, i) => ({ name: `palette/color-${i + 1}`, type: 'COLOR', value: c }));
  const out = { figmaVariables: { collection: 'Gradii Palette', modes: ['Default'], variables } };
  downloadBlob(JSON.stringify(out, null, 2), 'palette.figma-variables.json', 'application/json');
}

/* ==========================================================================
   QR scan-to-import
   ========================================================================== */

/* ==========================================================================
   Code export — a live background for your own site
   ----------------------------------------------------------------
   Signature (shader) styles export as a self-contained WebGL snippet: plain
   HTML or a React component, ~5 KB, no libraries, honours reduced motion.
   Any style can also export a CSS approximation built from its colors.
   ========================================================================== */
function wpCodeShaderSource(st) {
  return (WPGL_HEAD + WPGL_LOOKS[st.draw.look]).replace(/\n\s*\n/g, '\n').trim();
}
function wpCodeUniforms() {
  const s = wallpaperState;
  const rnd = wpHashFn(s.seed);
  const p = {};
  Object.keys(WP_DEFAULT_PARAMS).forEach(k => { p[k] = Math.round(clamp(Number((s.params || {})[k] ?? WP_DEFAULT_PARAMS[k]), 0, 100)) / 100; });
  const rgb = (hex) => { const c = hexToRgb(hex); return [c.r, c.g, c.b].map(v => +(v / 255).toFixed(4)); };
  const fg = s.colors.length > 1 ? s.colors.slice(1, 7) : s.colors.slice(0, 1);
  return {
    bg: rgb(s.colors[0]), colors: fg.map(rgb), seed: +(rnd(1) * 40).toFixed(3), speed: +s.speed.toFixed(2),
    p: [p.density, p.size, p.softness, p.angle], q: [p.thickness, p.depth],
  };
}
/* The renderer shared by the HTML and React versions. */
function wpCodeCore(st) {
  const u = wpCodeUniforms();
  const flat = [].concat(...u.colors);
  while (flat.length < 18) flat.push(0);
  return `const FS = ${JSON.stringify(wpCodeShaderSource(st))};
const VS = 'attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }';
function startGradii(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false });
  if (!gl) { canvas.style.background = ${JSON.stringify(wpCodeCssBackground())}; return () => {}; }
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.bindAttribLocation(prog, 0, 'a_pos');
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const U = (n) => gl.getUniformLocation(prog, n);
  gl.uniform3fv(U('u_bg'), ${JSON.stringify(u.bg)});
  gl.uniform3fv(U('u_c'), ${JSON.stringify(flat)});
  gl.uniform1f(U('u_n'), ${u.colors.length});
  gl.uniform1f(U('u_seed'), ${u.seed});
  gl.uniform4f(U('u_p'), ${u.p.join(', ')});
  gl.uniform2f(U('u_q'), ${u.q.join(', ')});
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const speed = ${u.speed};
  let raf = 0;
  const t0 = performance.now();
  const draw = (now) => {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * d)), h = Math.max(1, Math.round(canvas.clientHeight * d));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(U('u_res'), w, h);
    gl.uniform1f(U('u_time'), (still ? 3 : 3 + (now - t0) / 1000) * speed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!still) raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  const ro = new ResizeObserver(() => { if (still) requestAnimationFrame(draw); });
  ro.observe(canvas);
  return () => { cancelAnimationFrame(raf); ro.disconnect(); };
}`;
}
function wpCodeCssBackground() {
  const s = wallpaperState;
  const rnd = wpHashFn((s.seed || 'css') + ':css');
  const fg = wpFg(s.colors);
  const layers = fg.map((c, i) => `radial-gradient(at ${Math.round(10 + rnd(i * 2) * 80)}% ${Math.round(10 + rnd(i * 2 + 1) * 80)}%, ${c} 0px, transparent ${55 + Math.round(rnd(i + 9) * 15)}%)`);
  return layers.join(', ') + ', ' + s.colors[0];
}
function wpCodeFor(kind) {
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  const live = st && st.draw && st.draw.look;
  const name = st ? st.name : 'Gradii';
  if (kind === 'css' || !live) {
    return `/* ${name} — made with Gradii. A static CSS approximation of the colors. */
.gradii-bg {
  background: ${wpCodeCssBackground()};
}`;
  }
  const core = wpCodeCore(st);
  if (kind === 'react') {
    return `// ${name} — live background made with Gradii. No dependencies.
// Usage: <GradiiBackground style={{ position: 'fixed', inset: 0, zIndex: -1 }} />
import { useEffect, useRef } from 'react';

${core}

export default function GradiiBackground({ className, style }) {
  const ref = useRef(null);
  useEffect(() => startGradii(ref.current), []);
  return <canvas ref={ref} className={className} aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%', ...style }} />;
}`;
  }
  return `<!-- ${name} — live background made with Gradii. Paste before </body>. -->
<canvas id="gradii-bg" aria-hidden="true" style="position:fixed;inset:0;width:100%;height:100%;z-index:-1;display:block"></canvas>
<script>
(() => {
${core}
startGradii(document.getElementById('gradii-bg'));
})();
</script>`;
}
let codeKind = 'html';
function openCodeExport() {
  const ov = document.getElementById('codeOverlay');
  const st = WP_STYLE_MAP[wallpaperState.pattern];
  const live = !!(st && st.draw && st.draw.look);
  if (!live) codeKind = 'css';
  ov.querySelectorAll('[data-code-kind]').forEach(b => {
    const k = b.dataset.codeKind;
    b.disabled = !live && k !== 'css';
    b.classList.toggle('active', k === codeKind);
    b.setAttribute('aria-pressed', k === codeKind ? 'true' : 'false');
  });
  document.getElementById('codeNote').textContent = live
    ? `${st.name} runs live on any site with WebGL (all modern browsers, including iPhone). Effects like glass or grain aren't included — save a video for those.`
    : `Live code is for Signature styles (Vortex, Molten…). For ${st ? st.name : 'this style'} you get a CSS gradient built from its colors.`;
  document.getElementById('codeOutput').textContent = wpCodeFor(codeKind);
  ov.classList.add('open');
}
document.getElementById('btnWallpaperCode').addEventListener('click', openCodeExport);
document.querySelectorAll('#codeOverlay [data-code-kind]').forEach(b => b.addEventListener('click', () => { codeKind = b.dataset.codeKind; openCodeExport(); }));
document.getElementById('btnCodeCopy').addEventListener('click', (e) => copyText(document.getElementById('codeOutput').textContent, 'Code copied', e.currentTarget));
document.getElementById('btnCodeDownload').addEventListener('click', () => {
  const ext = codeKind === 'react' ? 'jsx' : codeKind === 'css' ? 'css' : 'html';
  const body = codeKind === 'html'
    ? `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gradii background</title><style>html,body{margin:0;height:100%}</style></head><body>\n${wpCodeFor('html')}\n</body></html>\n`
    : wpCodeFor(codeKind) + '\n';
  saveFile(new Blob([body], { type: 'text/plain' }), `gradii-background.${ext}`, 'text/plain');
});
document.getElementById('btnCloseCode').addEventListener('click', () => document.getElementById('codeOverlay').classList.remove('open'));
document.getElementById('codeOverlay').addEventListener('click', (e) => { if (e.target.id === 'codeOverlay') e.target.classList.remove('open'); });

/* ==========================================================================
   Compose: put words on a background — website hero, call-to-action banner,
   App Store screenshot, social post. Ideas from supahero.io (hero builder),
   cta.gallery (what makes a call to action convert) and screensdesign.com
   (short captions above a device frame).
   ========================================================================== */
/* ==========================================================================
   Device frames, shared by the mockup ("Show on a device") and Design.
   Each frame fits a box with its own aspect, draws the body with a soft
   shadow, then hands the screen rect to paint() inside a clip.
   ========================================================================== */
const DEVICE_KINDS = {
  iphone: { label: 'iPhone', ar: 0.49, tall: true },
  android: { label: 'Android phone', ar: 0.46, tall: true },
  ipad: { label: 'iPad', ar: 0.75, tall: true },
  laptop: { label: 'Laptop', ar: 1.55 },
  monitor: { label: 'Desktop monitor', ar: 1.28 },
  browser: { label: 'Browser window', ar: 1.45 },
  watch: { label: 'Watch', ar: 0.6, tall: true },
};
function deviceFit(kind, cx, cy, maxW, maxH) {
  const ar = (DEVICE_KINDS[kind] || DEVICE_KINDS.iphone).ar;
  let w = maxW, h = w / ar;
  if (h > maxH) { h = maxH; w = h * ar; }
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
/* Screen rect (and corner radius) of a device fitted to box b. */
function deviceScreen(kind, b) {
  const w = b.w;
  switch (kind) {
    case 'android': { const z = w * 0.028; return { x: b.x + z, y: b.y + z, w: w - z * 2, h: b.h - z * 2, r: w * 0.09 - z }; }
    case 'ipad': { const z = w * 0.05; return { x: b.x + z, y: b.y + z, w: w - z * 2, h: b.h - z * 2, r: w * 0.03 }; }
    case 'laptop': { const lw = w * 0.86, lh = b.h * 0.9, lx = b.x + (w - lw) / 2, z = lw * 0.028; return { x: lx + z, y: b.y + z, w: lw - z * 2, h: lh - z * 2.4, r: lw * 0.006 }; }
    case 'monitor': { const dh = b.h * 0.74, z = w * 0.022; return { x: b.x + z, y: b.y + z, w: w - z * 2, h: dh - z * 2 - w * 0.05, r: w * 0.004 }; }
    case 'browser': { const bar = w * 0.05; return { x: b.x, y: b.y + bar, w, h: b.h - bar, r: w * 0.016 }; }
    case 'watch': { const ch = b.h * 0.62, cy = b.y + (b.h - ch) / 2, z = w * 0.075; return { x: b.x + z, y: cy + z, w: w - z * 2, h: ch - z * 2, r: w * 0.22 }; }
    default: { const z = w * 0.035; return { x: b.x + z, y: b.y + z, w: w - z * 2, h: b.h - z * 2, r: w * 0.16 - z }; }
  }
}
function deviceDraw(ctx, kind, b, paint, opts) {
  const o = opts || {};
  const w = b.w;
  const S = deviceScreen(kind, b);
  const rr = (x, y, ww, hh, r) => composeRoundRect(ctx, x, y, ww, hh, r);
  const shadow = () => {
    ctx.shadowColor = o.shadow || 'rgba(15, 12, 30, 0.34)';
    ctx.shadowBlur = w * 0.08;
    ctx.shadowOffsetY = w * 0.035;
  };
  const dark = '#101013';
  ctx.save();
  /* body */
  if (kind === 'laptop') {
    const lw = w * 0.86, lh = b.h * 0.9, lx = b.x + (w - lw) / 2;
    ctx.save(); shadow(); ctx.fillStyle = dark; rr(lx, b.y, lw, lh, lw * 0.025); ctx.fill(); ctx.restore();
    const baseY = b.y + lh;
    const g = ctx.createLinearGradient(0, baseY, 0, b.y + b.h);
    g.addColorStop(0, '#d9d9de'); g.addColorStop(1, '#9d9da6');
    ctx.save(); shadow(); ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(lx - w * 0.01, baseY); ctx.lineTo(lx + lw + w * 0.01, baseY);
    ctx.lineTo(b.x + w, b.y + b.h - b.h * 0.025); ctx.quadraticCurveTo(b.x + w, b.y + b.h, b.x + w - w * 0.02, b.y + b.h);
    ctx.lineTo(b.x + w * 0.02, b.y + b.h); ctx.quadraticCurveTo(b.x, b.y + b.h, b.x, b.y + b.h - b.h * 0.025);
    ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    rr(b.x + w / 2 - w * 0.08, baseY, w * 0.16, b.h * 0.025, b.h * 0.012); ctx.fill();
  } else if (kind === 'monitor') {
    const dh = b.h * 0.74;
    const nw = w * 0.16, ny = b.y + dh;
    const ng = ctx.createLinearGradient(0, ny, 0, b.y + b.h);
    ng.addColorStop(0, '#a9a9b2'); ng.addColorStop(1, '#d4d4da');
    ctx.fillStyle = ng;
    ctx.beginPath(); ctx.moveTo(b.x + w / 2 - nw / 2, ny); ctx.lineTo(b.x + w / 2 + nw / 2, ny);
    ctx.lineTo(b.x + w / 2 + nw * 0.62, b.y + b.h * 0.96); ctx.lineTo(b.x + w / 2 - nw * 0.62, b.y + b.h * 0.96); ctx.closePath(); ctx.fill();
    ctx.save(); shadow(); ctx.fillStyle = '#c8c8cf'; rr(b.x + w / 2 - w * 0.17, b.y + b.h * 0.955, w * 0.34, b.h * 0.045, b.h * 0.015); ctx.fill(); ctx.restore();
    ctx.save(); shadow(); ctx.fillStyle = '#e4e4e9'; rr(b.x, b.y, w, dh, w * 0.02); ctx.fill(); ctx.restore();
    ctx.fillStyle = dark; rr(b.x + w * 0.012, b.y + w * 0.012, w - w * 0.024, dh - w * 0.012 - w * 0.05, w * 0.012); ctx.fill();
  } else if (kind === 'browser') {
    const bar = w * 0.05, R = w * 0.016;
    ctx.save(); shadow(); ctx.fillStyle = o.darkChrome ? '#202024' : '#f3f3f6'; rr(b.x, b.y, w, b.h, R); ctx.fill(); ctx.restore();
    ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(b.x + bar * 0.6 + i * bar * 0.42, b.y + bar / 2, bar * 0.13, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = o.darkChrome ? '#34343a' : '#e2e2e8';
    rr(b.x + w * 0.3, b.y + bar * 0.22, w * 0.4, bar * 0.56, bar * 0.28); ctx.fill();
    ctx.fillStyle = o.darkChrome ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)';
    ctx.font = `500 ${Math.round(bar * 0.3)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(o.url || 'yourbrand.com', b.x + w / 2, b.y + bar / 2 + bar * 0.02);
  } else if (kind === 'watch') {
    const ch = b.h * 0.62, cy = b.y + (b.h - ch) / 2, sw = w * 0.72;
    ctx.fillStyle = o.band || '#2a2a30';
    rr(b.x + (w - sw) / 2, b.y, sw, b.h, sw * 0.18); ctx.fill();
    ctx.save(); shadow(); ctx.fillStyle = '#1b1b1f'; rr(b.x, cy, w, ch, w * 0.28); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#3a3a42'; rr(b.x + w * 0.985, cy + ch * 0.26, w * 0.05, ch * 0.16, w * 0.02); ctx.fill();
    ctx.fillStyle = '#050506'; rr(S.x - w * 0.02, S.y - w * 0.02, S.w + w * 0.04, S.h + w * 0.04, S.r + w * 0.02); ctx.fill();
  } else {
    const R = kind === 'android' ? w * 0.09 : kind === 'ipad' ? w * 0.06 : w * 0.16;
    ctx.save(); shadow(); ctx.fillStyle = dark; rr(b.x, b.y, w, b.h, R); ctx.fill(); ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = Math.max(1, w * 0.006);
    rr(b.x + w * 0.004, b.y + w * 0.004, w - w * 0.008, b.h - w * 0.008, R); ctx.stroke();
  }
  /* screen */
  ctx.save();
  if (kind === 'browser') {
    ctx.beginPath();
    ctx.moveTo(S.x, S.y); ctx.lineTo(S.x + S.w, S.y);
    ctx.lineTo(S.x + S.w, S.y + S.h - S.r); ctx.arcTo(S.x + S.w, S.y + S.h, S.x + S.w - S.r, S.y + S.h, S.r);
    ctx.lineTo(S.x + S.r, S.y + S.h); ctx.arcTo(S.x, S.y + S.h, S.x, S.y + S.h - S.r, S.r);
    ctx.closePath();
  } else rr(S.x, S.y, S.w, S.h, Math.max(0, S.r));
  ctx.clip();
  ctx.fillStyle = '#000'; ctx.fillRect(S.x, S.y, S.w, S.h);
  paint(ctx, S.x, S.y, S.w, S.h);
  const sheen = ctx.createLinearGradient(S.x, S.y, S.x + S.w * 0.7, S.y + S.h * 0.7);
  sheen.addColorStop(0, 'rgba(255,255,255,0.10)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen; ctx.fillRect(S.x, S.y, S.w, S.h);
  ctx.restore();
  /* cameras */
  ctx.fillStyle = '#050506';
  if (kind === 'iphone') { const pw = S.w * 0.3, ph = S.w * 0.085; rr(b.x + (w - pw) / 2, S.y + S.w * 0.035, pw, ph, ph / 2); ctx.fill(); }
  else if (kind === 'android') { ctx.beginPath(); ctx.arc(b.x + w / 2, S.y + S.w * 0.05, S.w * 0.026, 0, Math.PI * 2); ctx.fill(); }
  else if (kind === 'ipad' || kind === 'laptop') { ctx.fillStyle = '#26262c'; ctx.beginPath(); ctx.arc(b.x + w / 2, kind === 'ipad' ? b.y + (S.y - b.y) / 2 : b.y + (S.y - b.y) / 2, w * 0.006, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  return S;
}
/* Paints an image (or a canvas) to cover a rect, anchored at the top. */
function deviceCover(ctx, img, x, y, w, h, topAnchor) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const s = Math.max(w / iw, h / ih);
  const dw = iw * s, dh = ih * s;
  ctx.drawImage(img, x + (w - dw) / 2, topAnchor ? y : y + (h - dh) / 2, dw, dh);
}

const COMPOSE_TEMPLATES = {
  hero: { w: 1440, h: 900, head: 78 },
  mhero: { w: 1170, h: 2532, head: 118 },
  banner: { w: 1600, h: 600, head: 66 },
  appstore: { w: 1290, h: 2796, head: 126 },
  post: { w: 1080, h: 1350, head: 92 },
  story: { w: 1080, h: 1920, head: 104 },
  og: { w: 1200, h: 630, head: 68 },
};
const COMPOSE_COPY = {
  signup: [
    { eyebrow: 'New · Gradii', headline: 'Backgrounds nobody else has', sub: 'Make gradients, wallpapers and live backgrounds in seconds — right in your browser.', button: 'Start creating free', link: 'See examples →' },
    { eyebrow: 'Free to start', headline: 'Your brand, in color', sub: 'Pick a mood, get a palette, export a hero. No design skills needed.', button: 'Create my account', link: 'How it works →' },
    { eyebrow: '14-day trial', headline: 'Ship a better first impression', sub: 'Everything you need for a launch page that people remember. Cancel anytime.', button: 'Try it free — no card', link: 'Pricing →' },
  ],
  app: [
    { eyebrow: 'On iPhone & Android', headline: 'Wallpapers that move', sub: 'Live backgrounds that react to your touch. Made by you, in a minute.', button: 'Get the app', link: 'Watch the video →' },
    { eyebrow: 'Free download', headline: 'Make your phone yours', sub: 'A new look every morning — or keep the one you love.', button: 'Download free', link: 'See screenshots →' },
  ],
  buy: [
    { eyebrow: 'One price, forever', headline: 'Every style. Every effect.', sub: 'Unlock the full studio once. No subscription, free updates.', button: 'Get it for ₹39', link: 'What’s included →' },
    { eyebrow: 'Launch week', headline: 'Pro tools, small price', sub: 'Pay once and keep it. 7-day refund if it’s not for you.', button: 'Buy once, keep forever', link: 'Compare plans →' },
  ],
  newsletter: [
    { eyebrow: 'Every Friday', headline: 'One beautiful palette a week', sub: 'Hand-picked colors with ready-to-use CSS. Unsubscribe in one click.', button: 'Send me the next one', link: 'Read past issues →' },
    { eyebrow: 'Free guide', headline: 'Color, explained simply', sub: 'A 10-minute read that makes every design you touch look better.', button: 'Get the free guide', link: '' },
  ],
  waitlist: [
    { eyebrow: 'Coming soon', headline: 'Something colorful is coming', sub: 'Be first in line. Early members get Pro free for life.', button: 'Join the waitlist', link: 'Follow along →' },
    { eyebrow: 'Private beta', headline: 'Design without the wait', sub: 'We’re letting people in every week. No spam, just your invite.', button: 'Get early access', link: '' },
  ],
  appstore: [
    { eyebrow: '', headline: 'Make it yours', sub: 'Live wallpapers in one tap' },
    { eyebrow: '', headline: 'Touch it. It moves.', sub: 'Backgrounds that react to you' },
    { eyebrow: '', headline: 'Colors that fit you', sub: 'Pick a mood, get a palette' },
    { eyebrow: '', headline: 'Save in 4K', sub: 'Sharp on every screen' },
  ],
};
const COMPOSE_VERBS = /^(start|get|try|create|join|download|buy|shop|claim|book|send|grab|see|explore|make|build|sign|subscribe|unlock|save|reserve|order|discover|upgrade|request|watch|install|open|play|launch|design|apply|contact|schedule|register|begin|find|reserve|pre-?order|donate|read|listen|show|give|add|choose|pick|enter|activate|redeem|upload)\b/i;
const COMPOSE_GENERIC = /^(click here|submit|learn more|sign up|go|ok|continue|next|enter|more|here|click)$/i;
const COMPOSE_RISK = /free|no card|cancel anytime|\bonce\b|no subscription|refund|trial|no spam|unsubscribe|guarantee/i;

const composeState = {
  template: 'hero', source: 'wallpaper', layout: 'center', font: 'sans', btnStyle: 'pill', scrim: 35, goal: 'signup',
  ...COMPOSE_COPY.signup[0], suggest: { signup: 0 }, shot: null,
  device: 'iphone', cta: 'button', ctaAuto: true, appPose: 'bleed',
  price: '₹39', priceNote: 'one time', features: 'Every style and effect\nLive wallpapers and 4K exports\nFree updates, forever',
  appSet: COMPOSE_COPY.appstore.map(c => ({ ...c })), appIndex: 0,
};
composeState.appCopy = composeState.appSet[0];
try {
  const saved = JSON.parse(localStorage.getItem('gradii_compose') || 'null');
  if (saved && typeof saved === 'object') {
    ['template', 'source', 'layout', 'font', 'btnStyle', 'goal', 'eyebrow', 'headline', 'sub', 'button', 'link', 'device', 'cta', 'appPose', 'price', 'priceNote', 'features'].forEach(k => {
      if (typeof saved[k] === 'string') composeState[k] = saved[k];
    });
    if (typeof saved.scrim === 'number') composeState.scrim = clamp(saved.scrim, 0, 80);
    if (typeof saved.ctaAuto === 'boolean') composeState.ctaAuto = saved.ctaAuto;
    if (Array.isArray(saved.appSet) && saved.appSet.length === 4) composeState.appSet = saved.appSet.map(c => ({ eyebrow: '', headline: String((c && c.headline) || ''), sub: String((c && c.sub) || '') }));
    else if (saved.appCopy && typeof saved.appCopy.headline === 'string') composeState.appSet[0] = { eyebrow: '', headline: saved.appCopy.headline, sub: String(saved.appCopy.sub || '') };
    composeState.appCopy = composeState.appSet[0];
  }
} catch (e) { /* defaults */ }
if (!COMPOSE_TEMPLATES[composeState.template]) composeState.template = 'hero';
if (!['center', 'left', 'split', 'device', 'bigtype'].includes(composeState.layout)) composeState.layout = 'center';
if (!['button', 'email', 'badges', 'pricing', 'popup'].includes(composeState.cta)) composeState.cta = 'button';
if (!DEVICE_KINDS[composeState.device]) composeState.device = 'iphone';
function composeSave() {
  try {
    const { shot, suggest, appCopy, appIndex, ...rest } = composeState;
    localStorage.setItem('gradii_compose', JSON.stringify(rest));
  } catch (e) { /* private mode */ }
}
/* The App Store screenshot keeps its own short caption so switching
   templates never loses a carefully written hero headline (and back). */
function composeCopy() {
  return composeState.template === 'appstore'
    ? { eyebrow: composeState.appCopy.eyebrow || '', headline: composeState.appCopy.headline, sub: composeState.appCopy.sub, button: '', link: '' }
    : composeState;
}
function composeColors(src) {
  const raw = src === 'gradient' ? gradientState.stops.map(s => s.color)
    : src === 'mesh' ? [meshState.baseColor, ...meshState.points.map(p => p.color)]
    : wallpaperState.colors;
  return raw.filter(c => /^#[0-9a-f]{6}$/i.test(c));
}
function composeBackground(ctx, w, h, src) {
  ctx.save();
  if (src === 'gradient') {
    drawGradientToCanvas(ctx, w, h, gradientState);
    wpApplyEffects(ctx, w, h, gradientState.fx, 0, studioFxEnv('gradient'));
  } else if (src === 'mesh') {
    drawMeshToCanvas(ctx, w, h, meshState);
    wpApplyEffects(ctx, w, h, meshState.fx, 0, studioFxEnv('mesh'));
  } else {
    wpRenderScene(ctx, w, h, wallpaperFrozenT || 3, wallpaperState, { bufKey: 'compose' });
  }
  ctx.restore();
}
function composeWrap(ctx, text, maxW) {
  const lines = [];
  String(text || '').split(/\n/).forEach(par => {
    let line = '';
    par.split(/\s+/).filter(Boolean).forEach(word => {
      const t = line ? line + ' ' + word : word;
      if (line && ctx.measureText(t).width > maxW) { lines.push(line); line = word; } else line = t;
    });
    if (line) lines.push(line);
  });
  return lines;
}
function composeRoundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function composeFont(key, weightOverride, size) {
  const f = (WP_TEXT_FONTS[key] || WP_TEXT_FONTS.sans).replace('{s}', Math.round(size));
  return weightOverride ? f.replace(/^(italic )?\d+/, (m, it) => (it || '') + weightOverride) : f;
}
/* Average color of a region of what's already drawn (1×1 downsample). */
function composeSample(ctx, x, y, w, h) {
  try {
    const s = wpBuf('compose:sample', 1, 1).getContext('2d', { willReadFrequently: true });
    s.clearRect(0, 0, 1, 1);
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const sx = clamp(x, 0, cw - 1), sy = clamp(y, 0, ch - 1);
    s.drawImage(ctx.canvas, sx, sy, Math.max(1, Math.min(w, cw - sx)), Math.max(1, Math.min(h, ch - sy)), 0, 0, 1, 1);
    const d = s.getImageData(0, 0, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  } catch (e) { return '#333333'; }
}
/* Button color: the palette color that stands out most from what's behind
   it; its label is black or white, whichever reads better. If no palette
   color reaches 4.5:1 with its label, fall back to plain white/black. */
function composeButtonColors(bgHex, palette, textColor) {
  let best = null, bestScore = -1;
  palette.forEach(c => {
    const label = bestTextColor(c);
    const ok = contrastRatio(c, label) >= 4.5;
    const score = contrastRatio(c, bgHex) + (ok ? 2 : 0);
    if (score > bestScore) { bestScore = score; best = c; }
  });
  if (!best || contrastRatio(best, bgHex) < 1.6 || contrastRatio(best, bestTextColor(best)) < 4.5) best = textColor;
  return { fill: best, label: bestTextColor(best) };
}

let composeLast = { labelContrast: 21 };
/* What sits under the call to action, for sizing the text block. */
function composeCtaHeight(kind, H, btnH, subSize, hasBtn, hasLink) {
  if (kind === 'email') return btnH * 1.12;
  if (kind === 'badges') return btnH * 1.2;
  if (kind === 'pricing') {
    const n = composeFeatureList().length;
    return H * 0.5 + H * 1.05 + (n ? H * 0.3 + n * subSize * 1.65 : 0) + H * 0.4 + btnH + H * 0.5;
  }
  return hasBtn || hasLink ? btnH : 0;
}
function composeFeatureList() {
  return String(composeState.features || '').split(/\n/).map(s => s.trim()).filter(Boolean).slice(0, 5);
}
/* The screen inside a device in Design: the user's screenshot, or the
   current wallpaper with a little phone status bar / website skeleton. */
function composeScreenPaint(k, kind, shift) {
  return (c, x, y, w, h) => {
    const shot = composeState.shot;
    if (shot) { deviceCover(c, shot, x, y, w, h, true); return; }
    const bw = Math.max(2, Math.round(w * k)), bh = Math.max(2, Math.round(h * k));
    const buf = wpBuf('compose:screen' + (shift || 0), bw, bh);
    const bc = buf.getContext('2d');
    bc.clearRect(0, 0, bw, bh);
    wpRenderScene(bc, bw, bh, (wallpaperFrozenT || 3) + 1.7 + (shift || 0) * 2.1, wallpaperState, { bufKey: 'composeScreen' + (shift || 0) });
    c.drawImage(buf, 0, 0, bw, bh, x, y, w, h);
    const tall = !!(DEVICE_KINDS[kind] || {}).tall;
    c.save();
    if (tall && kind !== 'watch') {
      c.fillStyle = '#ffffff'; c.globalAlpha = 0.92;
      c.font = composeFont('sans', '600', w * 0.045);
      c.textBaseline = 'middle'; c.textAlign = 'left';
      c.fillText('9:41', x + w * 0.1, y + w * 0.08);
    } else if (kind === 'watch') {
      c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = composeFont('sans', '600', w * 0.3);
      c.fillText('10:09', x + w / 2, y + h / 2);
    } else {
      /* website skeleton: nav, headline bars, a button */
      const u = w / 100;
      c.fillStyle = 'rgba(255,255,255,0.9)';
      composeRoundRect(c, x + u * 5, y + u * 3.2, u * 9, u * 2.2, u); c.fill();
      c.globalAlpha = 0.6;
      [0, 1, 2].forEach(i => { composeRoundRect(c, x + u * (62 + i * 11), y + u * 3.6, u * 7, u * 1.4, u * 0.7); c.fill(); });
      c.globalAlpha = 0.95;
      composeRoundRect(c, x + u * 5, y + h * 0.36, u * 48, u * 4.6, u * 1.2); c.fill();
      composeRoundRect(c, x + u * 5, y + h * 0.36 + u * 6.6, u * 34, u * 4.6, u * 1.2); c.fill();
      c.globalAlpha = 0.55;
      composeRoundRect(c, x + u * 5, y + h * 0.36 + u * 14, u * 40, u * 1.6, u * 0.8); c.fill();
      c.globalAlpha = 1;
      composeRoundRect(c, x + u * 5, y + h * 0.36 + u * 19, u * 16, u * 5, u * 2.5); c.fill();
    }
    c.restore();
  };
}
function composeRender(ctx, cw, ch) {
  const st = composeState;
  const T = COMPOSE_TEMPLATES[st.template];
  const copy = composeCopy();
  const isApp = st.template === 'appstore';
  composeBackground(ctx, cw, ch, st.source);
  const k = cw / T.w;
  const wide = T.w > T.h * 1.2;
  const pad = T.w * (wide ? 0.075 : 0.085);
  const cta = isApp ? 'none' : (st.cta || 'button');
  const popup = cta === 'popup';
  let layout = isApp || popup ? 'center' : st.layout;
  if (layout === 'split' && !wide) layout = 'device';
  const left = layout === 'left' || layout === 'split' || layout === 'bigtype';
  let H = T.head * (layout === 'bigtype' ? 1.65 : 1) * (popup ? 0.78 : 1) * (layout === 'device' && wide ? 0.78 : 1);
  const cardPad = T.head * 0.75;
  let maxW = layout === 'split' ? T.w * 0.44 : left && wide ? T.w * (layout === 'bigtype' ? 0.78 : 0.52) : T.w - pad * 2;
  if (popup) maxW = Math.min(T.w - pad * 2, T.head * 10) - cardPad * 2;
  const dev = DEVICE_KINDS[st.device] ? st.device : 'iphone';

  ctx.save();
  ctx.scale(k, k);
  /* measure the text block first; a single word never runs past the edge */
  const fam = st.font;
  ctx.font = composeFont(fam, null, H);
  const longest = Math.max(0, ...String(copy.headline || '').split(/\s+/).map(wd => ctx.measureText(wd).width));
  if (longest > maxW) { H *= maxW / longest * 0.98; ctx.font = composeFont(fam, null, H); }
  const headLines = composeWrap(ctx, copy.headline, maxW);
  const subSize = (layout === 'bigtype' ? T.head : H) * (isApp ? 0.42 : 0.36);
  ctx.font = composeFont('sans', '400', subSize);
  const subLines = composeWrap(ctx, copy.sub, Math.min(maxW, subSize * 36));
  const eyeSize = Math.max(T.head * 0.22, 16);
  const btnSize = T.head * 0.3 * (popup ? 0.9 : 1);
  const hasBtn = !isApp && !!String(copy.button || '').trim();
  const hasLink = !isApp && !!String(copy.link || '').trim() && (cta === 'button' || cta === 'popup');
  const gapA = H * 0.28, gapB = H * 0.32, gapC = T.head * 0.62;
  const btnH = btnSize * 2.6;
  const ctaH = composeCtaHeight(cta, T.head, btnH, subSize, hasBtn, hasLink);
  const blockH = (copy.eyebrow ? eyeSize * 1.9 + gapA * 0.8 : 0) + headLines.length * H * 1.06
    + (subLines.length ? gapB + subLines.length * subSize * 1.4 : 0)
    + (ctaH ? gapC + ctaH : 0);
  let top;
  if (isApp) top = T.h * 0.075;
  else if (layout === 'bigtype') top = T.h - blockH - pad * 0.9;
  else if (layout === 'device') top = wide ? T.h * 0.09 : T.h * 0.07;
  else top = (T.h - blockH) / 2;
  const x = left ? pad : T.w / 2;
  const blockX = left ? pad : (T.w - maxW) / 2;

  /* pop-up: dim the page and draw the card the text sits in */
  if (popup) {
    ctx.fillStyle = 'rgba(8,8,14,0.42)';
    ctx.fillRect(0, 0, T.w, T.h);
    const cwid = maxW + cardPad * 2, chgt = blockH + cardPad * 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = T.head * 0.9; ctx.shadowOffsetY = T.head * 0.25;
    ctx.fillStyle = '#ffffff';
    composeRoundRect(ctx, blockX - cardPad, top - cardPad, cwid, chgt, T.head * 0.45); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = Math.max(2, T.head * 0.035);
    const cx2 = blockX - cardPad + cwid - cardPad * 0.55, cy2 = top - cardPad + cardPad * 0.55, s2 = T.head * 0.13;
    ctx.beginPath(); ctx.moveTo(cx2 - s2, cy2 - s2); ctx.lineTo(cx2 + s2, cy2 + s2); ctx.moveTo(cx2 + s2, cy2 - s2); ctx.lineTo(cx2 - s2, cy2 + s2); ctx.stroke();
  }

  /* text color from what's behind the text block */
  const bg = composeSample(ctx, blockX * k, top * k, maxW * k, blockH * k);
  const lightBg = relLuminance(...Object.values(hexToRgb(bg))) > 0.36;
  const textColor = lightBg ? '#111111' : '#ffffff';
  /* shade behind text: darkens (or lightens) toward the text block */
  const sa = popup ? 0 : st.scrim / 100;
  if (sa > 0) {
    const shade = lightBg ? '255,255,255' : '0,0,0';
    let g;
    if (isApp || layout === 'device') {
      g = ctx.createLinearGradient(0, 0, 0, Math.max(T.h * 0.45, top + blockH + T.head));
      g.addColorStop(0, `rgba(${shade},${sa})`); g.addColorStop(1, `rgba(${shade},0)`);
    } else if (layout === 'bigtype') {
      g = ctx.createLinearGradient(0, T.h, 0, Math.max(0, top - T.head * 2));
      g.addColorStop(0, `rgba(${shade},${sa * 1.1})`); g.addColorStop(1, `rgba(${shade},0)`);
    } else if (left && wide) {
      g = ctx.createLinearGradient(0, 0, T.w * 0.8, 0);
      g.addColorStop(0, `rgba(${shade},${sa * 1.1})`); g.addColorStop(1, `rgba(${shade},0)`);
    } else {
      g = ctx.createRadialGradient(T.w / 2, top + blockH / 2, 0, T.w / 2, top + blockH / 2, Math.max(T.w, blockH) * 0.75);
      g.addColorStop(0, `rgba(${shade},${sa})`); g.addColorStop(1, `rgba(${shade},${sa * 0.35})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, T.w, T.h);
  }
  const bgAfter = composeSample(ctx, blockX * k, top * k, maxW * k, blockH * k);

  /* a device beside or below the words */
  if (layout === 'split') {
    const tallD = !!DEVICE_KINDS[dev].tall;
    const b = deviceFit(dev, T.w * 0.75, T.h * 0.52, T.w * (tallD ? 0.3 : 0.42), T.h * 0.8);
    deviceDraw(ctx, dev, b, composeScreenPaint(k, dev, 0), { darkChrome: !lightBg });
  } else if (layout === 'device') {
    const yTop = top + blockH + T.head * 0.8;
    const room = T.h - yTop;
    const tallD = !!DEVICE_KINDS[dev].tall;
    const mw = wide ? T.w * (tallD ? 0.22 : 0.62) : T.w * (tallD ? 0.66 : 0.86);
    const b = deviceFit(dev, T.w / 2, 0, mw, Math.max(room * 1.3, T.head * 4));
    b.y = yTop;
    deviceDraw(ctx, dev, b, composeScreenPaint(k, dev, 0), { darkChrome: !lightBg });
  }

  ctx.fillStyle = textColor;
  ctx.textAlign = left ? 'left' : 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = lightBg ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = popup ? 0 : H * 0.25;
  let y = top;
  if (copy.eyebrow) {
    ctx.font = composeFont('sans', '700', eyeSize);
    const label = copy.eyebrow.toUpperCase();
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(eyeSize * 0.12).toFixed(1)}px`;
    const tw = ctx.measureText(label).width + eyeSize * 1.4;
    const px = left ? x : x - tw / 2;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.16;
    composeRoundRect(ctx, px, y, tw, eyeSize * 1.9, eyeSize);
    ctx.fill();
    ctx.restore();
    ctx.fillText(label, left ? x + eyeSize * 0.7 : x, y + eyeSize * 0.45);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    y += eyeSize * 1.9 + gapA * 0.8;
  }
  ctx.font = composeFont(fam, null, H);
  if (layout === 'bigtype' && 'letterSpacing' in ctx) ctx.letterSpacing = `${(-H * 0.02).toFixed(1)}px`;
  headLines.forEach(l => { ctx.fillText(l, x, y); y += H * 1.06; });
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  if (subLines.length) {
    y += gapB;
    ctx.font = composeFont('sans', '400', subSize);
    ctx.globalAlpha = 0.86;
    subLines.forEach(l => { ctx.fillText(l, x, y); y += subSize * 1.4; });
    ctx.globalAlpha = 1;
  }
  ctx.shadowBlur = 0;
  composeLast = { labelContrast: 21, bg: bgAfter };
  const palette = composeColors(st.source);
  if (ctaH) {
    y += gapC;
    if (cta === 'email' || cta === 'badges' || cta === 'pricing') {
      composeCtaDraw(ctx, cta, { x, y, left, maxW, btnSize, btnH, head: T.head, subSize, textColor, lightBg, bgAfter, palette, copy });
    } else {
      ctx.font = composeFont('sans', '700', btnSize);
      const bw = hasBtn ? ctx.measureText(copy.button).width + btnSize * 2.4 : 0;
      ctx.font = composeFont('sans', '600', btnSize);
      const lw = hasLink ? ctx.measureText(copy.link).width : 0;
      const gap = hasBtn && hasLink ? btnSize * 1.6 : 0;
      let bx = left ? x : x - (bw + gap + lw) / 2;
      if (hasBtn) {
        composeButton(ctx, bx, y, bw, btnH, btnSize, copy.button, { textColor, lightBg, bgAfter, palette });
        bx += bw + gap;
      }
      if (hasLink) {
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = composeFont('sans', '600', btnSize);
        ctx.fillText(copy.link, bx, y + btnH / 2 + btnSize * 0.04);
      }
    }
  }
  ctx.restore();

  if (isApp) composePhone(ctx, k, T);
}
/* One button in the chosen style; records its label contrast. */
function composeButton(ctx, bx, y, bw, btnH, btnSize, label, o) {
  const style = composeState.btnStyle;
  const r = style === 'pill' ? btnH / 2 : style === 'solid' ? btnH * 0.22 : btnH * 0.3;
  let labelColor;
  if (style === 'glass') {
    ctx.fillStyle = o.lightBg ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.16)';
    composeRoundRect(ctx, bx, y, bw, btnH, r); ctx.fill();
    ctx.strokeStyle = o.lightBg ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(1.5, btnSize * 0.06); ctx.stroke();
    labelColor = o.textColor;
    composeLast.labelContrast = contrastRatio(o.textColor, o.bgAfter);
  } else if (style === 'outline') {
    ctx.strokeStyle = o.textColor;
    ctx.lineWidth = Math.max(2, btnSize * 0.09);
    composeRoundRect(ctx, bx, y, bw, btnH, r); ctx.stroke();
    labelColor = o.textColor;
    composeLast.labelContrast = contrastRatio(o.textColor, o.bgAfter);
  } else {
    const c = composeButtonColors(o.bgAfter, o.palette, o.textColor);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = btnH * 0.4; ctx.shadowOffsetY = btnH * 0.12;
    ctx.fillStyle = c.fill;
    composeRoundRect(ctx, bx, y, bw, btnH, r); ctx.fill();
    ctx.restore();
    labelColor = c.label;
    composeLast.labelContrast = contrastRatio(c.fill, c.label);
  }
  ctx.fillStyle = labelColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = composeFont('sans', '700', btnSize);
  ctx.fillText(label, bx + bw / 2, y + btnH / 2 + btnSize * 0.04);
}
/* Calls to action from cta.gallery's most common shapes. */
function composeCtaDraw(ctx, kind, o) {
  const { x, y, left, maxW, btnSize, btnH, head, subSize, textColor, lightBg, copy } = o;
  if (kind === 'email') {
    const h = btnH * 1.12;
    const fw = Math.min(maxW, btnSize * 22);
    const fx = left ? x : x - fw / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.2)'; ctx.shadowBlur = h * 0.4; ctx.shadowOffsetY = h * 0.1;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    composeRoundRect(ctx, fx, y, fw, h, h / 2); ctx.fill();
    ctx.restore();
    if (lightBg) { ctx.strokeStyle = 'rgba(0,0,0,0.14)'; ctx.lineWidth = Math.max(1.5, btnSize * 0.05); composeRoundRect(ctx, fx, y, fw, h, h / 2); ctx.stroke(); }
    const label = String(copy.button || 'Subscribe').trim() || 'Subscribe';
    ctx.font = composeFont('sans', '700', btnSize);
    const bw = ctx.measureText(label).width + btnSize * 2.2;
    const inset = h * 0.11;
    const c = composeButtonColors('#ffffff', o.palette, '#111111');
    ctx.fillStyle = c.fill;
    composeRoundRect(ctx, fx + fw - bw - inset, y + inset, bw, h - inset * 2, (h - inset * 2) / 2); ctx.fill();
    composeLast.labelContrast = contrastRatio(c.fill, c.label);
    ctx.fillStyle = c.label; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, fx + fw - bw / 2 - inset, y + h / 2 + btnSize * 0.04);
    ctx.fillStyle = 'rgba(17,17,17,0.45)'; ctx.textAlign = 'left';
    ctx.font = composeFont('sans', '500', btnSize);
    ctx.fillText('you@email.com', fx + h * 0.45, y + h / 2 + btnSize * 0.04);
  } else if (kind === 'badges') {
    const bh = btnH * 1.2, bw = bh * 3.05, gap = btnSize * 0.9;
    let bx = left ? x : x - (bw * 2 + gap) / 2;
    [['Download on the', 'App Store', 'apple'], ['GET IT ON', 'Google Play', 'play']].forEach(([small, big, icon]) => {
      ctx.fillStyle = '#000000';
      composeRoundRect(ctx, bx, y, bw, bh, bh * 0.2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = Math.max(1.5, bh * 0.02);
      composeRoundRect(ctx, bx, y, bw, bh, bh * 0.2); ctx.stroke();
      const ix = bx + bh * 0.22, iy = y + bh * 0.22, is = bh * 0.56;
      if (icon === 'apple') {
        const g = ctx.createLinearGradient(ix, iy, ix, iy + is);
        g.addColorStop(0, '#1ec8ff'); g.addColorStop(1, '#1a6dff');
        ctx.fillStyle = g; composeRoundRect(ctx, ix, iy, is, is, is * 0.24); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = is * 0.09; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ix + is * 0.3, iy + is * 0.72); ctx.lineTo(ix + is * 0.52, iy + is * 0.28);
        ctx.moveTo(ix + is * 0.7, iy + is * 0.72); ctx.lineTo(ix + is * 0.48, iy + is * 0.28);
        ctx.moveTo(ix + is * 0.24, iy + is * 0.6); ctx.lineTo(ix + is * 0.76, iy + is * 0.6);
        ctx.stroke(); ctx.lineCap = 'butt';
      } else {
        const tri = (c, a, b2, d) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b2); ctx.lineTo(...d); ctx.closePath(); ctx.fill(); };
        const P = (u, v) => [ix + is * u, iy + is * v];
        tri('#00d7fe', P(0.12, 0.02), P(0.62, 0.5), P(0.12, 0.98));
        tri('#00f076', P(0.12, 0.02), P(0.8, 0.34), P(0.62, 0.5));
        tri('#ff3a44', P(0.12, 0.98), P(0.62, 0.5), P(0.8, 0.66));
        tri('#ffd500', P(0.62, 0.5), P(0.8, 0.34), P(0.96, 0.5));
        tri('#ffd500', P(0.62, 0.5), P(0.96, 0.5), P(0.8, 0.66));
      }
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = composeFont('sans', '500', bh * 0.17);
      ctx.fillText(small, ix + is + bh * 0.16, y + bh * 0.42);
      ctx.font = composeFont('sans', '700', bh * 0.3);
      ctx.fillText(big, ix + is + bh * 0.14, y + bh * 0.76);
      bx += bw + gap;
    });
    composeLast.labelContrast = 21;
  } else if (kind === 'pricing') {
    const feats = composeFeatureList();
    const cw = Math.min(maxW, head * 6.8);
    const ch = composeCtaHeight('pricing', head, btnH, subSize);
    const cx = left ? x : x - cw / 2;
    const p = head * 0.5;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = head * 0.6; ctx.shadowOffsetY = head * 0.15;
    ctx.fillStyle = lightBg ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.12)';
    composeRoundRect(ctx, cx, y, cw, ch, head * 0.35); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = lightBg ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = Math.max(1.5, head * 0.02);
    composeRoundRect(ctx, cx, y, cw, ch, head * 0.35); ctx.stroke();
    let yy = y + p;
    ctx.fillStyle = textColor; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.font = composeFont(composeState.font, '800', head * 0.95);
    const price = String(composeState.price || '').trim() || 'Free';
    ctx.fillText(price, cx + p, yy);
    const pw = ctx.measureText(price).width;
    ctx.globalAlpha = 0.7;
    ctx.font = composeFont('sans', '500', subSize);
    ctx.fillText(String(composeState.priceNote || ''), cx + p + pw + head * 0.2, yy + head * 0.95 - subSize * 1.35);
    ctx.globalAlpha = 1;
    yy += head * 1.05;
    if (feats.length) {
      yy += head * 0.3;
      ctx.font = composeFont('sans', '500', subSize);
      feats.forEach(f => {
        ctx.globalAlpha = 0.95;
        ctx.fillText('✓', cx + p, yy);
        ctx.globalAlpha = 0.88;
        const fl = composeWrap(ctx, f, cw - p * 2 - subSize * 1.6)[0] || '';
        ctx.fillText(fl, cx + p + subSize * 1.6, yy);
        yy += subSize * 1.65;
      });
      ctx.globalAlpha = 1;
    }
    yy += head * 0.4;
    const label = String(copy.button || 'Get it').trim() || 'Get it';
    composeButton(ctx, cx + p, yy, cw - p * 2, btnH, btnSize, label, o);
  }
}
/* App Store shot: the device below the caption, showing the user's
   screenshot (or the current wallpaper). Poses from ScreensDesign's most
   used layouts: rising from the bottom edge, whole, tilted, or a pair. */
function composePhone(ctx, k, T) {
  const st = composeState;
  const dev = DEVICE_KINDS[st.device] && DEVICE_KINDS[st.device].tall && st.device !== 'watch' ? st.device : 'iphone';
  const pose = st.appPose || 'bleed';
  const w0 = T.w * (dev === 'ipad' ? 0.84 : 0.74);
  ctx.save();
  ctx.scale(k, k);
  const rot = (b, a) => { ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.rotate(a); ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2)); };
  if (pose === 'whole') {
    const b = deviceFit(dev, T.w / 2, T.h * 0.615, w0, T.h * 0.66);
    deviceDraw(ctx, dev, b, composeScreenPaint(k, dev, 0));
  } else if (pose === 'tilt') {
    const b = deviceFit(dev, T.w / 2, 0, w0 * 0.95, 99999);
    b.y = T.h * 0.27;
    ctx.save(); rot(b, -0.12);
    deviceDraw(ctx, dev, b, composeScreenPaint(k, dev, 0));
    ctx.restore();
  } else if (pose === 'two') {
    const b2 = deviceFit(dev, T.w * 0.64, 0, w0 * 0.72, 99999); b2.y = T.h * 0.3;
    ctx.save(); rot(b2, 0.1); deviceDraw(ctx, dev, b2, composeScreenPaint(k, dev, 1)); ctx.restore();
    const b1 = deviceFit(dev, T.w * 0.38, 0, w0 * 0.72, 99999); b1.y = T.h * 0.36;
    ctx.save(); rot(b1, -0.06); deviceDraw(ctx, dev, b1, composeScreenPaint(k, dev, 0)); ctx.restore();
  } else {
    const b = deviceFit(dev, T.w / 2, 0, w0, 99999);
    b.y = T.h * 0.235;
    deviceDraw(ctx, dev, b, composeScreenPaint(k, dev, 0));
  }
  ctx.restore();
}

/* ---- checklist (from cta.gallery's teardown of converting buttons) ---- */
function composeChecks() {
  const copy = composeCopy();
  const isApp = composeState.template === 'appstore';
  const items = [];
  const headWords = String(copy.headline || '').trim().split(/\s+/).filter(Boolean).length;
  if (isApp) {
    items.push([headWords > 0 && headWords <= 6, headWords ? (headWords <= 6 ? 'Caption reads in a glance' : `Caption is ${headWords} words — 6 or fewer reads in a glance`) : 'Add a short caption']);
    items.push([!!composeState.shot, composeState.shot ? 'Your screenshot is in the frame' : 'Add your app screenshot (showing the current wallpaper for now)']);
    items.push([String(copy.sub || '').length <= 40, 'Supporting line stays short']);
  } else {
    const b = String(copy.button || '').trim();
    const words = b.split(/\s+/).filter(Boolean);
    if (composeState.cta === 'badges') items.push([true, 'Store badges take people straight to the download']);
    else if (!b) items.push([false, 'Add a button — one clear next step']);
    else {
      items.push([COMPOSE_VERBS.test(b) && !COMPOSE_GENERIC.test(b), COMPOSE_GENERIC.test(b) ? `“${b}” is generic — say what they get` : COMPOSE_VERBS.test(b) ? 'Button starts with an action' : 'Start the button with a verb (Get, Start, Join…)']);
      items.push([words.length <= 5, words.length <= 5 ? 'Button is short' : `Button is ${words.length} words — 5 or fewer`]);
      items.push([composeLast.labelContrast >= 4.5, composeLast.labelContrast >= 4.5 ? `Button text is readable (${composeLast.labelContrast.toFixed(1)}:1)` : `Button text is hard to read (${composeLast.labelContrast.toFixed(1)}:1, needs 4.5)`]);
    }
    items.push([headWords > 0 && headWords <= 10, !headWords ? 'Add a headline' : headWords <= 10 ? 'Headline is short enough to scan' : `Headline is ${headWords} words — 10 or fewer`]);
    const all = [copy.button, copy.sub, copy.link, copy.eyebrow].join(' ');
    items.push([COMPOSE_RISK.test(all), COMPOSE_RISK.test(all) ? 'Removes risk (free, no card, refund…)' : 'Tip: lower the risk — “free”, “no card needed”, “cancel anytime”']);
  }
  const ul = document.getElementById('composeChecks');
  ul.innerHTML = '';
  items.forEach(([ok, text]) => {
    const li = document.createElement('li');
    li.className = ok ? 'ok' : 'warn';
    li.textContent = text;
    ul.appendChild(li);
  });
}

/* ---- preview ---- */
const composeOverlay = document.getElementById('composeOverlay');
const composeCanvas = document.getElementById('composeCanvas');
let composeFrame = 0;
function composeDraw() {
  if (composeFrame) return;
  composeFrame = requestAnimationFrame(() => {
    composeFrame = 0;
    if (!composeOverlay.classList.contains('open')) return;
    const stage = composeCanvas.parentElement;
    const cs = getComputedStyle(stage);
    const aw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (aw < 10 || ah < 10) return;
    const T = COMPOSE_TEMPLATES[composeState.template];
    const s = Math.min(aw / T.w, ah / T.h);
    const cssW = Math.floor(T.w * s), cssH = Math.floor(T.h * s);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);
    composeCanvas.style.width = cssW + 'px';
    composeCanvas.style.height = cssH + 'px';
    if (composeCanvas.width !== pw || composeCanvas.height !== ph) { composeCanvas.width = pw; composeCanvas.height = ph; }
    const ctx = composeCanvas.getContext('2d');
    ctx.clearRect(0, 0, pw, ph);
    composeRender(ctx, pw, ph);
    composeChecks();
  });
}
function composeLoadFont() {
  const theme = WP_TEXT_FONT_THEMES[composeState.font];
  if (!theme) return;
  ensureThemeFonts(theme);
  if (document.fonts && document.fonts.load) {
    document.fonts.load(composeFont(composeState.font, null, 40)).then(() => composeDraw()).catch(() => {});
  }
}
function composeSyncUI() {
  const st = composeState;
  const copy = composeCopy();
  const isApp = st.template === 'appstore';
  document.getElementById('composeTemplate').value = st.template;
  document.getElementById('composeGoal').value = st.goal;
  document.getElementById('composeEyebrow').value = copy.eyebrow || '';
  document.getElementById('composeHeadline').value = copy.headline || '';
  document.getElementById('composeSub').value = copy.sub || '';
  document.getElementById('composeButton').value = st.button || '';
  document.getElementById('composeLink').value = st.link || '';
  document.getElementById('composeFont').value = st.font;
  document.getElementById('composeBtnStyle').value = st.btnStyle;
  document.getElementById('composeScrim').value = st.scrim;
  document.getElementById('composeScrimVal').textContent = st.scrim;
  composeOverlay.querySelectorAll('[data-compose-cta]').forEach(el => { el.hidden = isApp; });
  composeOverlay.querySelector('[data-compose-layout]').hidden = isApp;
  composeOverlay.querySelector('.compose-goal-row').hidden = isApp;
  document.getElementById('btnComposeShot').textContent = st.shot ? '🖼 Change screenshot' : (isApp ? '🖼 Add your app screenshot' : '🖼 Add a screenshot');
  document.getElementById('btnComposeHtml').hidden = isApp;
  composeOverlay.querySelectorAll('#composeSource [data-src]').forEach(b => {
    b.classList.toggle('active', b.dataset.src === st.source);
    b.setAttribute('aria-pressed', b.dataset.src === st.source ? 'true' : 'false');
  });
  document.getElementById('composeLayout').value = st.layout;
  document.getElementById('composeDevice').value = st.device;
  document.getElementById('composeCta').value = st.cta;
  document.getElementById('composeAppPose').value = st.appPose;
  document.getElementById('composePrice').value = st.price || '';
  document.getElementById('composePriceNote').value = st.priceNote || '';
  document.getElementById('composeFeatures').value = st.features || '';
  const usesDevice = isApp || ((st.layout === 'split' || st.layout === 'device') && st.cta !== 'popup');
  composeOverlay.querySelector('[data-compose-device]').hidden = !usesDevice;
  composeOverlay.querySelector('[data-compose-pose]').hidden = !isApp;
  composeOverlay.querySelector('[data-compose-ctakind]').hidden = isApp;
  composeOverlay.querySelectorAll('[data-compose-pricing]').forEach(el => { el.hidden = isApp || st.cta !== 'pricing'; });
  composeOverlay.querySelector('[data-compose-screens]').hidden = !isApp;
  document.getElementById('btnComposeSet').hidden = !isApp;
  composeOverlay.querySelectorAll('#composeScreens [data-screen]').forEach(b => {
    const on = +b.dataset.screen === st.appIndex;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  composeOverlay.querySelector('[data-compose-shot]').hidden = !usesDevice;
  const devSel = document.getElementById('composeDevice');
  [...devSel.options].forEach(o => { o.hidden = isApp && !['iphone', 'android', 'ipad'].includes(o.value); });
}
function openCompose(source) {
  if (source) composeState.source = source;
  composeSyncUI();
  composeOverlay.classList.add('open');
  composeLoadFont();
  composeDraw();
  setTimeout(() => document.getElementById('composeHeadline').focus({ preventScroll: true }), 50);
}
function closeCompose() {
  composeOverlay.classList.remove('open');
  composeSave();
}
document.querySelectorAll('[data-compose-from]').forEach(b => b.addEventListener('click', () => openCompose(b.dataset.composeFrom)));
document.getElementById('btnCloseCompose').addEventListener('click', closeCompose);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && composeOverlay.classList.contains('open')) closeCompose(); });
if ('ResizeObserver' in window) new ResizeObserver(() => composeDraw()).observe(composeCanvas.parentElement);

document.getElementById('composeTemplate').addEventListener('change', (e) => {
  composeState.template = e.target.value;
  composeSyncUI(); composeDraw(); composeSave();
});
[['composeEyebrow', 'eyebrow'], ['composeHeadline', 'headline'], ['composeSub', 'sub'], ['composeButton', 'button'], ['composeLink', 'link']].forEach(([id, key]) => {
  document.getElementById(id).addEventListener('input', (e) => {
    if (composeState.template === 'appstore' && key !== 'button' && key !== 'link') composeState.appCopy[key] = e.target.value;
    else composeState[key] = e.target.value;
    composeDraw();
  });
  document.getElementById(id).addEventListener('change', composeSave);
});
document.getElementById('composeGoal').addEventListener('change', (e) => {
  composeState.goal = e.target.value;
  if (composeState.ctaAuto) composeState.cta = { newsletter: 'email', waitlist: 'email', app: 'badges' }[composeState.goal] || 'button';
  composeState.suggest[composeState.goal] = -1;
  composeSuggest();
});
function composeSuggest() {
  const isApp = composeState.template === 'appstore';
  const key = isApp ? 'appstore' : composeState.goal;
  const list = COMPOSE_COPY[key] || COMPOSE_COPY.signup;
  const i = ((composeState.suggest[key] ?? 0) + 1 + list.length) % list.length;
  composeState.suggest[key] = i;
  const c = list[i];
  if (isApp) { composeState.appCopy = { eyebrow: '', headline: c.headline, sub: c.sub }; composeState.appSet[composeState.appIndex] = composeState.appCopy; }
  else Object.assign(composeState, { eyebrow: c.eyebrow, headline: c.headline, sub: c.sub, button: c.button, link: c.link });
  composeSyncUI(); composeDraw(); composeSave();
  haptic(8);
}
document.getElementById('btnComposeSuggest').addEventListener('click', composeSuggest);
composeOverlay.querySelectorAll('#composeSource [data-src]').forEach(b => b.addEventListener('click', () => {
  composeState.source = b.dataset.src; composeSyncUI(); composeDraw(); composeSave();
}));
document.getElementById('composeLayout').addEventListener('change', (e) => {
  composeState.layout = e.target.value;
  const dk = DEVICE_KINDS[composeState.device];
  const wideT = COMPOSE_TEMPLATES[composeState.template].w > COMPOSE_TEMPLATES[composeState.template].h * 1.2;
  if (composeState.layout === 'split' && wideT && dk && !dk.tall && composeState.device !== 'browser') composeState.device = 'iphone';
  composeSyncUI(); composeDraw(); composeSave();
});
document.getElementById('composeDevice').addEventListener('change', (e) => { composeState.device = e.target.value; composeDraw(); composeSave(); });
document.getElementById('composeAppPose').addEventListener('change', (e) => { composeState.appPose = e.target.value; composeDraw(); composeSave(); });
document.getElementById('composeCta').addEventListener('change', (e) => {
  composeState.cta = e.target.value; composeState.ctaAuto = false;
  composeSyncUI(); composeDraw(); composeSave();
});
[['composePrice', 'price'], ['composePriceNote', 'priceNote'], ['composeFeatures', 'features']].forEach(([id, key]) => {
  const el = document.getElementById(id);
  el.addEventListener('input', () => { composeState[key] = el.value; composeDraw(); });
  el.addEventListener('change', composeSave);
});
composeOverlay.querySelectorAll('#composeScreens [data-screen]').forEach(b => b.addEventListener('click', () => {
  composeState.appIndex = +b.dataset.screen;
  composeState.appCopy = composeState.appSet[composeState.appIndex];
  composeSyncUI(); composeDraw();
}));
document.getElementById('btnComposeSet').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const T = COMPOSE_TEMPLATES.appstore;
  btn.disabled = true;
  const keep = composeState.appIndex;
  try {
    for (let i = 0; i < composeState.appSet.length; i++) {
      composeState.appIndex = i; composeState.appCopy = composeState.appSet[i];
      const c = document.createElement('canvas');
      c.width = T.w; c.height = T.h;
      composeRender(c.getContext('2d'), T.w, T.h);
      const blob = await new Promise(res => c.toBlob(res, 'image/png'));
      if (blob) await saveFile(blob, `gradii-appstore-${i + 1}-${T.w}x${T.h}.png`, 'image/png');
      await new Promise(r => setTimeout(r, 350));
    }
    showToast('4 App Store screenshots saved');
    haptic(12);
  } catch (err) {
    showToast('Could not save the screenshots');
  } finally {
    composeState.appIndex = keep; composeState.appCopy = composeState.appSet[keep];
    btn.disabled = false; composeDraw();
  }
});
document.getElementById('composeFont').addEventListener('change', (e) => { composeState.font = e.target.value; composeLoadFont(); composeDraw(); composeSave(); });
document.getElementById('composeBtnStyle').addEventListener('change', (e) => { composeState.btnStyle = e.target.value; composeDraw(); composeSave(); });
document.getElementById('composeScrim').addEventListener('input', (e) => {
  composeState.scrim = +e.target.value;
  document.getElementById('composeScrimVal').textContent = composeState.scrim;
  composeDraw();
});
document.getElementById('composeScrim').addEventListener('change', composeSave);

let composeShotInput = null;
document.getElementById('btnComposeShot').addEventListener('click', () => {
  if (!composeShotInput) {
    composeShotInput = document.createElement('input');
    composeShotInput.type = 'file';
    composeShotInput.accept = 'image/*';
    composeShotInput.hidden = true;
    document.body.appendChild(composeShotInput);
    composeShotInput.addEventListener('change', () => {
      const f = composeShotInput.files && composeShotInput.files[0];
      composeShotInput.value = '';
      if (!f) return;
      const img = new Image();
      img.onload = () => { composeState.shot = img; composeSyncUI(); composeDraw(); };
      img.onerror = () => showToast('That image could not be opened');
      img.src = URL.createObjectURL(f);
    });
  }
  composeShotInput.click();
});

document.getElementById('btnComposePng').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const T = COMPOSE_TEMPLATES[composeState.template];
  btn.disabled = true;
  try {
    const c = document.createElement('canvas');
    c.width = T.w; c.height = T.h;
    composeRender(c.getContext('2d'), T.w, T.h);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    if (!blob) throw new Error('no blob');
    await saveFile(blob, `gradii-${composeState.template}-${T.w}x${T.h}.png`, 'image/png');
    haptic(12);
  } catch (err) {
    showToast('Could not save the image');
  } finally { btn.disabled = false; }
});

function composeEsc(s) {
  return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function composeHtml() {
  const st = composeState;
  const copy = composeCopy();
  const sa = st.scrim / 100;
  const textColor = composeLast.bg && relLuminance(...Object.values(hexToRgb(composeLast.bg))) > 0.36 ? '#111111' : '#ffffff';
  const shade = textColor === '#111111' ? '255,255,255' : '0,0,0';
  const scrim = sa > 0 ? `linear-gradient(rgba(${shade},${sa.toFixed(2)}), rgba(${shade},${sa.toFixed(2)}))` : '';
  let bg;
  if (st.source === 'gradient') bg = `background: ${scrim ? scrim + ', ' : ''}${buildGradientCss(gradientState)};`;
  else if (st.source === 'mesh') {
    const layers = buildMeshCssLayers(meshState);
    bg = `background-color: ${meshState.baseColor}; background-image: ${[scrim, ...layers].filter(Boolean).join(', ')};`;
  } else bg = `background: ${scrim ? scrim + ', ' : ''}${wpCodeCssBackground()};`;
  const families = {
    sans: `'Inter', system-ui, -apple-system, sans-serif`, display: `'Bricolage Grotesque', 'Archivo', system-ui, sans-serif`,
    serif: `'Instrument Serif', 'Iowan Old Style', Georgia, serif`, mono: `'IBM Plex Mono', ui-monospace, Menlo, monospace`,
  };
  const headWeight = st.font === 'serif' ? '400' : st.font === 'display' ? '800' : st.font === 'mono' ? '500' : '700';
  const left = st.layout === 'left';
  const btn = composeButtonColors(composeLast.bg || '#333333', composeColors(st.source), textColor);
  const radius = st.btnStyle === 'pill' ? '999px' : st.btnStyle === 'solid' ? '12px' : '14px';
  const btnCss = st.btnStyle === 'glass'
    ? `background: rgba(255,255,255,${textColor === '#111111' ? '0.45' : '0.16'}); color: ${textColor}; border: 1px solid ${textColor === '#111111' ? 'rgba(0,0,0,.18)' : 'rgba(255,255,255,.45)'}; backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);`
    : st.btnStyle === 'outline' ? `background: transparent; color: ${textColor}; border: 2px solid ${textColor};`
    : `background: ${btn.fill}; color: ${btn.label}; border: 0; box-shadow: 0 10px 24px -10px rgba(0,0,0,.45);`;
  const font = st.font === 'sans' ? '' : `\n<!-- Font: add ${st.font === 'serif' ? 'Instrument Serif' : st.font === 'mono' ? 'IBM Plex Mono' : 'Bricolage Grotesque'} from Google Fonts, or the fallback is used. -->`;
  return `<!-- Hero made with Gradii.${st.source === 'wallpaper' ? ' The background is a CSS version of your wallpaper — use "Get code" in the Wallpaper studio for the live one.' : ''} -->${font}
<section style="position: relative; display: grid; place-items: ${left ? 'center start' : 'center'}; min-height: min(100vh, 900px); padding: clamp(32px, 7vw, 112px); box-sizing: border-box; ${bg} color: ${textColor}; text-align: ${left ? 'left' : 'center'}; font-family: 'Inter', system-ui, -apple-system, sans-serif;">
  <div style="max-width: 46rem;">${copy.eyebrow ? `
    <p style="display: inline-block; margin: 0 0 1.2rem; padding: .45em 1em; border-radius: 999px; background: ${textColor === '#111111' ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.16)'}; font-size: .8rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase;">${composeEsc(copy.eyebrow)}</p>` : ''}
    <h1 style="margin: 0; font-family: ${families[st.font] || families.sans}; font-weight: ${headWeight}; font-size: clamp(2.4rem, 6vw, 4.8rem); line-height: 1.04; letter-spacing: -0.02em; text-wrap: balance;">${composeEsc(copy.headline)}</h1>${copy.sub ? `
    <p style="margin: 1.2rem ${left ? '0' : 'auto'} 0; max-width: 36rem; font-size: clamp(1.05rem, 2vw, 1.3rem); line-height: 1.5; opacity: .86;">${composeEsc(copy.sub)}</p>` : ''}${(copy.button || copy.link) && !['email', 'badges', 'pricing'].includes(st.cta) ? `
    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 1.4rem; justify-content: ${left ? 'flex-start' : 'center'}; margin-top: 2.2rem;">${copy.button ? `
      <a href="#" style="display: inline-block; padding: .95em 1.7em; border-radius: ${radius}; font-weight: 700; font-size: 1.05rem; text-decoration: none; ${btnCss}">${composeEsc(copy.button)}</a>` : ''}${copy.link ? `
      <a href="#" style="color: inherit; font-weight: 600; text-decoration: none;">${composeEsc(copy.link)}</a>` : ''}
    </div>` : ''}${composeHtmlCta(st, copy, left, btnCss, radius, textColor)}
  </div>
</section>`;
}
function composeHtmlCta(st, copy, left, btnCss, radius, textColor) {
  const just = left ? 'flex-start' : 'center';
  if (st.cta === 'email') return `
    <form style="display: flex; gap: 6px; max-width: 30rem; margin: 2.2rem ${left ? '0' : 'auto'} 0; padding: 6px; border-radius: 999px; background: rgba(255,255,255,.95);" onsubmit="return false">
      <input type="email" required placeholder="you@email.com" aria-label="Email address" style="flex: 1; min-width: 0; border: 0; background: transparent; padding: 0 1em; font: inherit; color: #111; outline: none;">
      <button style="padding: .85em 1.5em; border-radius: 999px; font-weight: 700; font-size: 1rem; cursor: pointer; ${btnCss.replace(/border: [^;]+;/, 'border: 0;')}">${composeEsc(copy.button || 'Subscribe')}</button>
    </form>`;
  if (st.cta === 'badges') return `
    <div style="display: flex; flex-wrap: wrap; gap: 12px; justify-content: ${just}; margin-top: 2.2rem;">
      <a href="#" style="display: inline-flex; flex-direction: column; padding: .55em 1.2em; border-radius: 12px; background: #000; color: #fff; border: 1px solid rgba(255,255,255,.45); text-decoration: none; line-height: 1.1;"><small style="font-size: .7rem;">Download on the</small><strong style="font-size: 1.2rem;">App Store</strong></a>
      <a href="#" style="display: inline-flex; flex-direction: column; padding: .55em 1.2em; border-radius: 12px; background: #000; color: #fff; border: 1px solid rgba(255,255,255,.45); text-decoration: none; line-height: 1.1;"><small style="font-size: .7rem;">GET IT ON</small><strong style="font-size: 1.2rem;">Google Play</strong></a>
    </div>`;
  if (st.cta === 'pricing') return `
    <div style="max-width: 22rem; margin: 2.2rem ${left ? '0' : 'auto'} 0; padding: 1.6rem; border-radius: 20px; text-align: left; background: rgba(255,255,255,${textColor === '#111111' ? '.72' : '.12'}); border: 1px solid rgba(255,255,255,.35); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);">
      <p style="margin: 0; font-size: 2.6rem; font-weight: 800;">${composeEsc(st.price)} <span style="font-size: 1rem; font-weight: 500; opacity: .7;">${composeEsc(st.priceNote)}</span></p>
      <ul style="list-style: none; padding: 0; margin: 1rem 0 1.4rem; line-height: 1.9;">${composeFeatureList().map(f => `<li>✓ ${composeEsc(f)}</li>`).join('')}</ul>
      <a href="#" style="display: block; text-align: center; padding: .95em 1.7em; border-radius: ${radius}; font-weight: 700; text-decoration: none; ${btnCss}">${composeEsc(copy.button || 'Get it')}</a>
    </div>`;
  return '';
}
document.getElementById('btnComposeHtml').addEventListener('click', (e) => copyText(composeHtml(), 'HTML copied — paste it into your site', e.currentTarget));


/* ==========================================================================
   Ideas: a gallery of finished looks (style + colors + effects), like the
   preset walls of Pryzm and Murmur. One tap applies the whole look to the
   Wallpaper studio; "Make a hero" goes straight on into Design.
   ========================================================================== */
const IDEAS = [
  { id: 'moltenSunset', name: 'Molten Sunset', pattern: 'glMolten', speed: 0.8, colors: ['#140608', '#ff5e3a', '#ffb347', '#c2185b'], effects: { light: 'rays', lightAmount: 0.5, grain: 0.12 }, tags: ['live', 'bold', 'web'] },
  { id: 'deepVortex', name: 'Deep Vortex', pattern: 'glVortex', speed: 0.9, colors: ['#05050f', '#5b5bff', '#00e5ff', '#ff3cac'], effects: { glow: 0.3, vignette: 0.3 }, tags: ['live', 'bold'] },
  { id: 'studioSpot', name: 'Studio Spotlight', pattern: 'glMolten', speed: 0.5, colors: ['#0a0a0c', '#2b2b33', '#8a8a99', '#e6e6ee'], effects: { light: 'spot', lightAmount: 0.7, grain: 0.18 }, tags: ['live', 'calm', 'web'] },
  { id: 'reedGarden', name: 'Reed Garden', pattern: 'glReeds', speed: 0.7, colors: ['#0b1f17', '#2ecc71', '#a8e063', '#f1f7b5'], effects: { grain: 0.1 }, tags: ['live', 'calm', 'glass'] },
  { id: 'satinRose', name: 'Satin Rose', pattern: 'glSatin', speed: 0.6, colors: ['#2a0a14', '#ff8fab', '#ffc2d1', '#fb6f92'], effects: { grain: 0.06 }, tags: ['live', 'calm', 'web'] },
  { id: 'carrara', name: 'Carrara', pattern: 'glMarble', speed: 0.4, colors: ['#f4f1ec', '#bdb7ae', '#7c7368', '#c9a227'], effects: { texture: 'paper', textureAmount: 0.3 }, tags: ['live', 'calm', 'web'] },
  { id: 'auroraNight', name: 'Aurora Night', pattern: 'glPolar', speed: 0.7, colors: ['#020814', '#00f2fe', '#43cea2', '#7b2ff7'], effects: { particles: 'snow', particleAmount: 0.3, particleSize: 0.3 }, tags: ['live', 'calm'] },
  { id: 'soapFilm', name: 'Soap Film', pattern: 'glIridescent', speed: 0.8, colors: ['#101018', '#7afcff', '#feff9c', '#ff7eb9'], effects: { chroma: 0.3 }, tags: ['live', 'bold'] },
  { id: 'poolLight', name: 'Pool Light', pattern: 'glCaustics', speed: 0.7, colors: ['#012a4a', '#2a6f97', '#61a5c2', '#a9d6e5'], effects: { waves: 0.35, wavesSize: 0.5 }, tags: ['live', 'calm'] },
  { id: 'terminal', name: 'Terminal', pattern: 'glVortex', speed: 0.8, colors: ['#000000', '#00ff66', '#00aa44', '#003311'], effects: { stylize: 'ascii', stylizeSize: 0.35, asciiInk: 'terminal' }, tags: ['live', 'retro', 'bold'] },
  { id: 'frostedPeach', name: 'Frosted Peach', pattern: 'frostedGlass', speed: 0.8, colors: ['#fdf1e8', '#ff9a8b', '#ff6a88', '#a18cd1'], effects: { grain: 0.08 }, tags: ['glass', 'calm', 'web'] },
  { id: 'neonReeds', name: 'Neon Reeds', pattern: 'flutedGlass', speed: 1.0, colors: ['#07060d', '#7b2ff7', '#f107a3', '#00d2ff'], effects: { glow: 0.25, vignette: 0.25, grain: 0.1 }, tags: ['glass', 'bold'] },
  { id: 'rainyWindow', name: 'Rainy Window', pattern: 'flowingMesh', speed: 0.6, colors: ['#0d1b2a', '#415a77', '#778da9', '#e0b872'], effects: { rain: 0.65, vignette: 0.3 }, tags: ['glass', 'calm'] },
  { id: 'bubbleBath', name: 'Bubble Bath', pattern: 'liquidGlass', speed: 0.7, colors: ['#e0f7fa', '#80deea', '#f8bbd0', '#ce93d8'], effects: { sparkles: 0.3 }, tags: ['glass', 'calm'] },
  { id: 'morningNote', name: 'Morning Note', pattern: 'frostedGlass', speed: 0.6, colors: ['#f6efe6', '#f4a261', '#e9c46a', '#e76f51'], effects: { text: 'Breathe in.', textFont: 'serif', textSize: 0.55, textPos: 'center', grain: 0.08 }, tags: ['glass', 'calm'] },
  { id: 'risoPrint', name: 'Riso Print', pattern: 'grainyPoster', speed: 0.7, colors: ['#fff4e6', '#ff5e5b', '#00cecb', '#ffed66'], effects: { texture: 'halftone', textureAmount: 0.35 }, tags: ['retro', 'bold'] },
  { id: 'seventies', name: 'Seventies Sun', pattern: 'retroStripes', speed: 0.6, colors: ['#fbeee0', '#d9480f', '#f59f00', '#6b4226'], effects: { grain: 0.18, vignette: 0.1 }, tags: ['retro', 'web'] },
  { id: 'eightBit', name: '8-bit Dusk', pattern: 'auroraFlow', speed: 0.9, colors: ['#1a1033', '#ff6ec7', '#7873f5', '#4ade80'], effects: { stylize: 'pixel', stylizeSize: 0.4 }, tags: ['retro', 'bold'] },
  { id: 'bauhaus', name: 'Bauhaus Paper', pattern: 'bauhaus', speed: 0.8, colors: ['#f1e9da', '#e4572e', '#29335c', '#f3a712', '#0f7173'], effects: { texture: 'paper', textureAmount: 0.5 }, tags: ['retro', 'web'] },
  { id: 'synthGrid', name: 'Synth Grid', pattern: 'synthwave', speed: 1.0, colors: ['#0d0221', '#ff2a6d', '#05d9e8', '#d1f7ff'], effects: { glow: 0.4, chroma: 0.2 }, tags: ['retro', 'bold'] },
  { id: 'filmNoir', name: 'Film Noir', pattern: 'radialPulse', speed: 1.0, colors: ['#050505', '#b23a48', '#4a4e69'], effects: { grain: 0.45, vignette: 0.55, glow: 0.1, duotone: { shadow: '#0a0508', highlight: '#e8c4a0' } }, tags: ['retro'] },
  { id: 'firefly', name: 'Firefly', pattern: 'flowingMesh', speed: 0.6, colors: ['#050a0e', '#1b4332', '#2d6a4f', '#ffd166'], effects: { particles: 'embers', particleAmount: 0.45, vignette: 0.4 }, tags: ['calm'] },
  { id: 'firstSnow', name: 'First Snow', pattern: 'flowingMesh', speed: 0.5, colors: ['#c9d6e3', '#ffffff', '#a1c4fd', '#c2e9fb'], effects: { particles: 'snow', particleAmount: 0.55, particleSize: 0.45 }, tags: ['calm'] },
  { id: 'party', name: 'Party Mode', pattern: 'conicSpin', speed: 0.6, colors: ['#fffdf5', '#f7971e', '#ffd200', '#a8ff78'], effects: { particles: 'confetti', particleAmount: 0.5 }, tags: ['bold', 'web'] },
  { id: 'goldenHour', name: 'Golden Hour', pattern: 'paperLayers', speed: 0.6, colors: ['#fdf6ec', '#f6c28b', '#e76f51', '#2a9d8f', '#264653'], effects: { light: 'rays', lightAmount: 0.55, lightAngle: 0.3, leak: 0.25 }, tags: ['calm', 'web'] },
  { id: 'blueprint', name: 'Blueprint', pattern: 'flowingMesh', speed: 0.5, colors: ['#0b2545', '#13315c', '#134074', '#8da9c4'], effects: { pattern: 'grid', patternAmount: 0.45, patternSize: 0.3, grain: 0.08 }, tags: ['calm', 'web'] },
  { id: 'reededLilac', name: 'Reeded Lilac', pattern: 'glMolten', speed: 0.6, colors: ['#1a1030', '#b388ff', '#ff80ab', '#8c9eff'], effects: { sheet: 'reeded', sheetSize: 0.45, sheetDepth: 0.6, sheetSpectrum: 0.45, sheetShine: 0.5 }, tags: ['live', 'glass', 'web'] },
  { id: 'showerGlass', name: 'Shower Glass', pattern: 'flowingMesh', speed: 0.6, colors: ['#0f2027', '#2c5364', '#00c9ff', '#92fe9d'], effects: { sheet: 'frosted', sheetSize: 0.35, sheetDepth: 0.7, sheetFrost: 0.4, sheetHaze: 0.15 }, tags: ['glass', 'calm'] },
  { id: 'glassBlocks', name: 'Glass Bricks', pattern: 'glSatin', speed: 0.5, colors: ['#10141f', '#ff9f1c', '#2ec4b6', '#e71d36'], effects: { sheet: 'blocks', sheetSize: 0.5, sheetDepth: 0.6, sheetShine: 0.6, sheetShade: 0.5 }, tags: ['live', 'glass', 'bold'] },
  { id: 'crystalBall', name: 'Crystal Ball', pattern: 'glIridescent', speed: 0.6, colors: ['#07070b', '#a1ffce', '#faffd1', '#c471f5'], effects: { sheet: 'lens', sheetSize: 0.65, sheetDepth: 0.8, sheetSpectrum: 0.7, sheetShine: 0.7 }, tags: ['live', 'glass', 'bold'] },
  { id: 'prismShards', name: 'Prism Shards', pattern: 'glPolar', speed: 0.6, colors: ['#05060d', '#00f5d4', '#9b5de5', '#f15bb5'], effects: { sheet: 'crystal', sheetSize: 0.5, sheetDepth: 0.6, sheetSpectrum: 0.8, sheetShine: 0.6 }, tags: ['live', 'glass', 'bold'] },
  { id: 'rippleWindow', name: 'Ripple Window', pattern: 'glCaustics', speed: 0.6, colors: ['#001219', '#005f73', '#0a9396', '#e9d8a6'], effects: { sheet: 'ripple', sheetSize: 0.4, sheetDepth: 0.55, sheetSpeed: 0.4 }, tags: ['live', 'glass', 'calm'] },
  { id: 'digitalRain', name: 'Digital Rain', pattern: 'glVortex', speed: 0.7, colors: ['#000000', '#00ff66', '#00aa44', '#003311'], effects: { stylize: 'ascii', stylizeSize: 0.25, asciiInk: 'terminal', asciiSet: 'kana', asciiMotion: 'rain', asciiBg: 'black' }, tags: ['live', 'digital', 'bold'] },
  { id: 'amberTerminal', name: 'Amber Terminal', pattern: 'glMolten', speed: 0.6, colors: ['#0b0600', '#ff9f1c', '#ffbf69', '#7f4f24'], effects: { stylize: 'ascii', stylizeSize: 0.3, asciiInk: 'amber', asciiMotion: 'shimmer', film: 0.3 }, tags: ['live', 'digital', 'retro'] },
  { id: 'brailleMist', name: 'Braille Mist', pattern: 'glPolar', speed: 0.6, colors: ['#050510', '#7f5af0', '#2cb67d', '#e0e0ff'], effects: { stylize: 'ascii', stylizeSize: 0.2, asciiSet: 'braille', asciiBg: 'dim' }, tags: ['live', 'digital', 'calm'] },
  { id: 'ledBoard', name: 'LED Board', pattern: 'auroraFlow', speed: 0.8, colors: ['#030303', '#ff006e', '#3a86ff', '#ffbe0b'], effects: { stylize: 'led', stylizeSize: 0.3, bloom: 0.4 }, tags: ['digital', 'bold'] },
  { id: 'thermalCam', name: 'Thermal Cam', pattern: 'glMolten', speed: 0.7, colors: ['#000000', '#ffffff', '#888888', '#444444'], effects: { stylize: 'thermal' }, tags: ['live', 'digital', 'bold'] },
  { id: 'crtArcade', name: 'CRT Arcade', pattern: 'synthwave', speed: 1.0, colors: ['#0d0221', '#ff2a6d', '#05d9e8', '#d1f7ff'], effects: { stylize: 'crt', stylizeSize: 0.4, warp: 'fisheye', warpAmount: 0.35, bloom: 0.35 }, tags: ['digital', 'retro', 'bold'] },
  { id: 'neonOutline', name: 'Neon Outline', pattern: 'glVortex', speed: 0.6, colors: ['#05010f', '#ff00e5', '#00e5ff', '#7c4dff'], effects: { stylize: 'neon', bloom: 0.5 }, tags: ['live', 'digital', 'bold'] },
  { id: 'brickPop', name: 'Brick Pop', pattern: 'conicSpin', speed: 0.5, colors: ['#ffffff', '#ff595e', '#ffca3a', '#1982c4'], effects: { stylize: 'lego', stylizeSize: 0.4 }, tags: ['digital', 'bold'] },
  { id: 'engraved', name: 'Engraved Note', pattern: 'glMarble', speed: 0.4, colors: ['#f5f0e6', '#2b2118', '#7a6a58', '#c2a878'], effects: { stylize: 'engrave', stylizeSize: 0.3 }, tags: ['print', 'calm'] },
  { id: 'kaleidoBloom', name: 'Kaleido Bloom', pattern: 'glIridescent', speed: 0.6, colors: ['#14001f', '#ff4ecd', '#ffd23f', '#3bceac'], effects: { warp: 'kaleido', warpAmount: 0.45, bloom: 0.3 }, tags: ['live', 'bold'] },
  { id: 'whirlpool', name: 'Whirlpool', pattern: 'glCaustics', speed: 0.7, colors: ['#011627', '#2ec4b6', '#cbf3f0', '#0b3954'], effects: { warp: 'twirl', warpAmount: 0.6 }, tags: ['live', 'calm'] },
  { id: 'tinyTown', name: 'Tiny Town', pattern: 'paperLayers', speed: 0.6, colors: ['#e8f1f2', '#f4a261', '#2a9d8f', '#264653', '#e76f51'], effects: { blur: 'tiltshift', blurAmount: 0.7, blurFocus: 0.55, tone: true, toneSat: 0.7 }, tags: ['calm', 'web'] },
  { id: 'warpSpeed', name: 'Warp Speed', pattern: 'starfield', speed: 1.2, colors: ['#000005', '#ffffff', '#8ecae6', '#ffb703'], effects: { blur: 'zoom', blurAmount: 0.6, bloom: 0.5 }, tags: ['bold'] },
  { id: 'dreamyBloom', name: 'Dreamy Bloom', pattern: 'glSatin', speed: 0.5, colors: ['#fff0f6', '#ffafcc', '#cdb4db', '#a2d2ff'], effects: { blur: 'soft', blurAmount: 0.35, bloom: 0.45, grain: 0.06 }, tags: ['live', 'calm', 'web'] },
  { id: 'oldReel', name: 'Old Reel', pattern: 'flowingMesh', speed: 0.6, colors: ['#1b1206', '#d4a373', '#7f5539', '#faedcd'], effects: { film: 0.6, filmScratches: 0.6, filmFlicker: 0.5, grain: 0.3, vignette: 0.5 }, tags: ['retro', 'print'] },
  { id: 'polarPlanet', name: 'Tiny Planet', pattern: 'glPolar', speed: 0.7, colors: ['#020617', '#22d3ee', '#a78bfa', '#f472b6'], effects: { warp: 'polar', warpAmount: 1, vignette: 0.4 }, tags: ['live', 'bold'] },
  { id: 'spinCycle', name: 'Spin Cycle', pattern: 'conicSpin', speed: 0.8, colors: ['#0a0a0a', '#ff006e', '#8338ec', '#3a86ff'], effects: { blur: 'spin', blurAmount: 0.6, glow: 0.2 }, tags: ['bold'] },
  { id: 'mirrorLake', name: 'Mirror Lake', pattern: 'glMolten', speed: 0.5, colors: ['#03045e', '#0077b6', '#00b4d8', '#caf0f8'], effects: { warp: 'mirror', sheet: 'ripple', sheetSize: 0.6, sheetDepth: 0.35 }, tags: ['live', 'calm', 'glass'] },
];
const IDEA_FILTERS = [['all', 'All'], ['saved', '♥\uFE0E Saved'], ['live', 'Live'], ['calm', 'Soft'], ['fluid', 'Fluid'], ['glass', 'Glass'], ['pattern', 'Pattern'], ['dark', 'Dark'], ['light', 'Light'], ['print', 'Print'], ['digital', 'Digital'], ['bold', 'Bold'], ['retro', 'Retro'], ['web', 'For websites'], ['classic', 'Classics']];
const IDEA_FLUID = new Set(['glMolten', 'glSatin', 'glMarble', 'glIridescent', 'glCaustics', 'glPolar', 'glVortex', 'silk', 'ink', 'flowingMesh', 'auroraFlow', 'lavaLamp', 'plasma', 'perlinClouds', 'waveBands']);
/* Categories are worked out from what an idea is made of, so new ideas
   land in the right places without hand-tagging. */
function ideaTags(idea) {
  if (idea._tags) return idea._tags;
  const t = new Set(idea.tags || []);
  const st = WP_STYLE_MAP[idea.pattern];
  const fx = idea.effects || {};
  if (st && st.cat === 'shader') t.add('live');
  if (IDEA_FLUID.has(idea.pattern)) t.add('fluid');
  if ((st && st.cat === 'glass') || (fx.sheet && fx.sheet !== 'none') || (fx.glass && fx.glass !== 'none') || fx.rain > 0) t.add('glass');
  if ((st && st.cat === 'patterns') || (fx.pattern && fx.pattern !== 'none')) t.add('pattern');
  if (['paper', 'halftone'].includes(fx.texture) || ['halftone', 'engrave'].includes(fx.stylize) || ['grainyPoster', 'halftone', 'bauhaus'].includes(idea.pattern) || fx.film > 0) t.add('print');
  if (['ascii', 'pixel', 'dither', 'led', 'lego', 'crt', 'thermal', 'neon', 'mosaic', 'hex'].includes(fx.stylize)) t.add('digital');
  const bg = idea.colors && idea.colors[0];
  if (/^#[0-9a-f]{6}$/i.test(bg || '')) {
    const c = hexToRgb(bg);
    const L = relLuminance(c.r, c.g, c.b);
    if (L < 0.06) t.add('dark');
    else if (L > 0.55) t.add('light');
  }
  return (idea._tags = [...t]);
}
function ideaFaves() {
  try { const l = JSON.parse(localStorage.getItem('gradii_idea_faves') || '[]'); return new Set(Array.isArray(l) ? l : []); } catch (e) { return new Set(); }
}
function ideaToggleFave(id) {
  const f = ideaFaves();
  if (f.has(id)) f.delete(id); else f.add(id);
  try { localStorage.setItem('gradii_idea_faves', JSON.stringify([...f])); } catch (e) { /* private mode */ }
  return f.has(id);
}
function ideaMatches(idea, q) {
  if (!q) return true;
  const st = WP_STYLE_MAP[idea.pattern];
  const hay = [idea.name, st ? st.name : idea.pattern, ideaWhat(idea), ...ideaTags(idea).map(t => (IDEA_FILTERS.find(f => f[0] === t) || [t, t])[1])].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
const IDEA_FX_NAMES = { sheet: 'glass sheet', warp: 'distort', blur: 'blur', bloom: 'bloom', film: 'old film', glow: 'glow', light: 'light', leak: 'light leak', flare: 'flare', bokeh: 'bokeh', sparkles: 'sparkles', glass: 'glass', rain: 'rain', waves: 'waves', pattern: 'pattern', texture: 'texture', stylize: 'stylize', tone: 'tone', chroma: 'chroma', duotone: 'duotone', grain: 'grain', vignette: 'vignette', particles: 'particles', text: 'words' };
function ideaList() {
  return IDEAS.concat(WALLPAPER_PRESETS.map(p => ({ id: 'classic-' + p.name, name: p.name, pattern: p.pattern, speed: p.speed, colors: p.colors, effects: p.effects || {}, tags: ['classic'] })));
}
/* The full state an idea renders with. Built directly (not through
   normalizeWallpaperState) so Pro looks still preview for free users. */
function ideaState(idea) {
  return {
    pattern: idea.pattern, speed: idea.speed || 1, colors: [...idea.colors], locked: idea.colors.map(() => false),
    params: Object.assign({}, WP_DEFAULT_PARAMS, idea.params || {}),
    effects: Object.assign({}, WP_FX_DEFAULT, JSON.parse(JSON.stringify(idea.effects || {}))),
    overlay: { style: 'none', opacity: 0.5, blend: 'soft-light' }, objects: null, seed: 'idea:' + idea.id, timeOfDayTint: false,
  };
}
function ideaWhat(idea) {
  const st = WP_STYLE_MAP[idea.pattern];
  const fx = Object.assign({}, WP_FX_DEFAULT, idea.effects || {});
  const on = Object.keys(IDEA_FX_NAMES).filter(k => {
    const v = fx[k];
    return v && v !== 'none' && (typeof v !== 'string' || k !== 'text' || v.trim());
  }).map(k => k === 'stylize' ? (fx.stylize === 'ascii' ? 'ASCII' : fx.stylize) : k === 'warp' ? fx.warp : k === 'blur' ? fx.blur + ' blur' : k === 'particles' ? fx.particles : k === 'light' ? (fx.light === 'rays' ? 'god rays' : 'spotlight') : IDEA_FX_NAMES[k]);
  return [st ? st.name : idea.pattern, ...on.slice(0, 2)].join(' · ');
}
function ideaIsPro(idea) {
  const st = WP_STYLE_MAP[idea.pattern];
  return !!(st && st.pro);
}
function applyIdea(idea, thenHero) {
  if (ideaIsPro(idea) && !isProUnlocked()) {
    showToast(`${idea.name} uses a Pro style — unlock to use it`);
    openProModal();
    return;
  }
  applyWallpaperLook(ideaState(idea));
  closeIdeas();
  setActiveTab('wallpaper');
  haptic(12);
  if (thenHero) {
    composeState.template = 'hero';
    openCompose('wallpaper');
  } else showToast(`“${idea.name}” applied — change anything you like`);
}

const ideasOverlay = document.getElementById('ideasOverlay');
let ideasFilter = 'all';
let ideasQueue = [];
let ideasRaf = 0;
let ideasObserver = null;
function ideasPump() {
  if (ideasRaf) return;
  ideasRaf = requestAnimationFrame(() => {
    ideasRaf = 0;
    const t0 = performance.now();
    while (ideasQueue.length && performance.now() - t0 < 24) {
      const { canvas, idea } = ideasQueue.shift();
      if (!canvas.isConnected) continue;
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(60, Math.round(r.width * dpr));
      canvas.height = Math.max(80, Math.round(r.height * dpr));
      try { wpRenderScene(canvas.getContext('2d'), canvas.width, canvas.height, 3, ideaState(idea), { bufKey: 'idea' }); } catch (e) { /* skip one bad thumb */ }
    }
    if (ideasQueue.length) ideasPump();
  });
}
function renderIdeas() {
  const filters = document.getElementById('ideasFilters');
  filters.innerHTML = '';
  IDEA_FILTERS.forEach(([id, label]) => {
    const b = document.createElement('button');
    b.className = 'tag-chip' + (id === ideasFilter ? ' active' : '');
    b.textContent = label;
    b.setAttribute('aria-pressed', id === ideasFilter ? 'true' : 'false');
    b.addEventListener('click', () => { ideasFilter = id; renderIdeas(); document.getElementById('ideasGrid').scrollTop = 0; });
    filters.appendChild(b);
  });
  const grid = document.getElementById('ideasGrid');
  grid.innerHTML = '';
  ideasQueue = [];
  if (ideasObserver) ideasObserver.disconnect();
  ideasObserver = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      ideasObserver.unobserve(en.target);
      ideasQueue.push({ canvas: en.target, idea: en.target._idea });
      ideasPump();
    });
  }, { root: grid, rootMargin: '200px' }) : null;
  const faves = ideaFaves();
  const q = (document.getElementById('ideasSearch') || {}).value || '';
  const list = ideaList().filter(i => {
    if (!ideaMatches(i, q.trim())) return false;
    if (ideasFilter === 'saved') return faves.has(i.id);
    if (ideasFilter === 'all') return q.trim() ? true : !i.tags.includes('classic');
    return ideaTags(i).includes(ideasFilter);
  });
  const count = document.getElementById('ideasCount');
  if (count) count.textContent = `${list.length} ${list.length === 1 ? 'look' : 'looks'}`;
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'ideas-empty';
    empty.innerHTML = ideasFilter === 'saved' && !q.trim()
      ? '<strong>Nothing saved yet</strong><span>Tap ♡ on any look to keep it here.</span>'
      : '<strong>No looks match</strong><span>Try another word — like “glass”, “ascii”, “calm” or a color mood.</span>';
    grid.appendChild(empty);
  }
  list.forEach(idea => {
    const card = document.createElement('div');
    card.className = 'idea-card';
    const pro = ideaIsPro(idea);
    const live = !!(WP_STYLE_MAP[idea.pattern] && WP_STYLE_MAP[idea.pattern].cat === 'shader');
    card.innerHTML = `<button class="idea-apply" aria-label="Use ${idea.name}"><canvas aria-hidden="true"></canvas>${live ? '<span class="idea-badge">Live</span>' : ''}${pro ? '<span class="idea-badge pro">⭐ Pro</span>' : ''}</button>
      <div class="idea-meta"><span class="idea-name"></span><span class="idea-what"></span></div>`;
    card.querySelector('.idea-name').textContent = idea.name;
    card.querySelector('.idea-what').textContent = ideaWhat(idea);
    card.querySelector('.idea-apply').addEventListener('click', () => applyIdea(idea, false));
    const fav = document.createElement('button');
    fav.className = 'idea-fave' + (faves.has(idea.id) ? ' on' : '');
    fav.setAttribute('aria-pressed', faves.has(idea.id) ? 'true' : 'false');
    fav.setAttribute('aria-label', (faves.has(idea.id) ? 'Remove ' : 'Save ') + idea.name);
    fav.textContent = faves.has(idea.id) ? '♥' : '♡';
    fav.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = ideaToggleFave(idea.id);
      fav.classList.toggle('on', on); fav.textContent = on ? '♥' : '♡';
      fav.setAttribute('aria-pressed', on ? 'true' : 'false');
      haptic(8);
      if (ideasFilter === 'saved' && !on) renderIdeas();
    });
    card.querySelector('.idea-apply').after(fav);
    if (idea.tags.includes('web')) {
      const h = document.createElement('button');
      h.className = 'btn btn-sm idea-hero';
      h.textContent = '✎ Make a hero';
      h.addEventListener('click', () => applyIdea(idea, true));
      card.querySelector('.idea-meta').appendChild(h);
    }
    const canvas = card.querySelector('canvas');
    canvas._idea = idea;
    grid.appendChild(card);
    if (ideasObserver) ideasObserver.observe(canvas);
    else { ideasQueue.push({ canvas, idea }); }
  });
  ideasPump();
}
function openIdeas() {
  ideasOverlay.classList.add('open');
  renderIdeas();
}
(() => {
  const inp = document.getElementById('ideasSearch');
  if (!inp) return;
  let tm = 0;
  inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { renderIdeas(); document.getElementById('ideasGrid').scrollTop = 0; }, 120); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Escape' && inp.value) { e.stopPropagation(); inp.value = ''; renderIdeas(); } });
})();
function closeIdeas() { ideasOverlay.classList.remove('open'); }
document.querySelectorAll('[data-open-ideas]').forEach(b => b.addEventListener('click', openIdeas));
document.getElementById('btnCloseIdeas').addEventListener('click', closeIdeas);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ideasOverlay.classList.contains('open')) closeIdeas(); });


const qrOverlay = document.getElementById('qrOverlay');
const qrCodeBox = document.getElementById('qrCodeBox');
let qrInstance = null;

function showQrFor(tab, state) {
  const url = buildShareUrl(tab, state);
  if (!url) { showToast('Could not create share link'); return; }
  qrCodeBox.innerHTML = '';
  if (window.QRCode) {
    qrInstance = new QRCode(qrCodeBox, { text: url, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M });
  } else {
    qrCodeBox.textContent = 'QR library failed to load — try again online.';
  }
  qrOverlay.classList.add('open');
}
document.getElementById('btnCloseQr').addEventListener('click', () => qrOverlay.classList.remove('open'));
qrOverlay.addEventListener('click', (e) => { if (e.target === qrOverlay) qrOverlay.classList.remove('open'); });

document.getElementById('btnQrGradient').addEventListener('click', () => showQrFor('gradient', gradientState));
document.getElementById('btnQrMesh').addEventListener('click', () => showQrFor('mesh', meshState));
document.getElementById('btnQrWallpaper').addEventListener('click', () => showQrFor('wallpaper', wallpaperState));
document.getElementById('btnQrPalette').addEventListener('click', () => showQrFor('palette', paletteState));

/* ==========================================================================
   Brand Kit — lock brand colors, keep every generator on-brand
   ========================================================================== */

let brandKitEnabled = false;
let brandKitColors = [];

function nearestBrandColor(hex) {
  if (!brandKitColors.length) return hex;
  const target = hexToOklab(hex);
  let best = brandKitColors[0], bestDist = Infinity;
  brandKitColors.forEach(c => {
    const lab = hexToOklab(c);
    const d = (lab.L - target.L) ** 2 + (lab.a - target.a) ** 2 + (lab.b - target.b) ** 2;
    if (d < bestDist) { bestDist = d; best = c; }
  });
  return best;
}
function applyBrandKitToGradient() {
  if (!brandKitEnabled || !brandKitColors.length) return;
  gradientState.stops.forEach(s => { s.color = nearestBrandColor(s.color); });
}
function applyBrandKitToMesh() {
  if (!brandKitEnabled || !brandKitColors.length) return;
  meshState.baseColor = nearestBrandColor(meshState.baseColor);
  meshState.points.forEach(p => { p.color = nearestBrandColor(p.color); });
}
function applyBrandKitToWallpaper() {
  if (!brandKitEnabled || !brandKitColors.length) return;
  wallpaperState.colors = wallpaperState.colors.map(c => nearestBrandColor(c));
}

const brandKitToggle = document.getElementById('brandKitToggle');
const brandKitSwatchesEl = document.getElementById('brandKitSwatches');
const brandKitHint = document.getElementById('brandKitHint');

function renderBrandKitSwatches() {
  brandKitSwatchesEl.innerHTML = '';
  brandKitColors.forEach(c => {
    const sw = document.createElement('button');
    sw.className = 'brand-kit-swatch';
    sw.style.background = c;
    sw.title = c.toUpperCase();
    brandKitSwatchesEl.appendChild(sw);
  });
  brandKitSwatchesEl.hidden = !brandKitColors.length;
}

brandKitToggle.addEventListener('change', (e) => {
  brandKitEnabled = e.target.checked;
  if (brandKitEnabled) {
    brandKitColors = [...paletteState.colors];
    renderBrandKitSwatches();
    brandKitHint.textContent = brandKitColors.length
      ? `Locked to your current ${brandKitColors.length}-color palette. Gradient/Mesh/Wallpaper randomizers now stay on-brand.`
      : 'Generate a palette first, then turn this on to lock it as your brand colors.';
    try { localStorage.setItem('gradii_brand_kit', JSON.stringify(brandKitColors)); } catch (err) { /* ignore */ }
  } else {
    brandKitHint.textContent = 'Lock your brand colors, and every generator (Gradient, Mesh, Wallpaper) stays within them.';
    brandKitSwatchesEl.hidden = true;
  }
});
(function initBrandKit() {
  try {
    const saved = JSON.parse(localStorage.getItem('gradii_brand_kit') || '[]');
    if (Array.isArray(saved) && saved.length) brandKitColors = saved;
  } catch (e) { /* ignore */ }
})();

/* ==========================================================================
   Undo / redo (Gradient, Mesh, Wallpaper — Palette has its own history
   already, reused below rather than duplicated)
   ----------------------------------------------------------------
   Rather than hand-instrument every single control in each studio, this
   listens for any input/change/click inside the studio's own container
   and takes a debounced JSON snapshot once things settle — so nothing
   gets missed, and rapid slider drags collapse into one history entry
   instead of flooding the stack. undo()/redo() flush any pending
   snapshot first so "act, then immediately Ctrl+Z" always undoes the
   action that was just taken, not a stale one still waiting in the
   debounce window. ========================================================================== */
function createStudioHistory(containerSelector, getState, setState, rerender, debounceMs) {
  let stack = [];
  let idx = -1;
  let timer = null;
  let restoring = false;

  function snapshotNow() {
    if (restoring) return;
    const snap = JSON.stringify(getState());
    if (idx >= 0 && stack[idx] === snap) return;
    stack = stack.slice(0, idx + 1);
    stack.push(snap);
    if (stack.length > 40) stack.shift();
    idx = stack.length - 1;
  }
  function scheduleSnapshot() {
    clearTimeout(timer);
    timer = setTimeout(snapshotNow, debounceMs || 500);
  }
  function undo() {
    clearTimeout(timer);
    snapshotNow();
    if (idx <= 0) return false;
    idx--;
    restoring = true;
    setState(JSON.parse(stack[idx]));
    restoring = false;
    rerender();
    return true;
  }
  function redo() {
    clearTimeout(timer);
    snapshotNow();
    if (idx >= stack.length - 1) return false;
    idx++;
    restoring = true;
    setState(JSON.parse(stack[idx]));
    restoring = false;
    rerender();
    return true;
  }

  const container = document.querySelector(containerSelector);
  if (container) {
    ['input', 'change', 'click'].forEach(evt => container.addEventListener(evt, scheduleSnapshot));
  }
  /* The state one step back, without moving there — for the compare
     slider. Flushes a pending snapshot first so "previous" really means
     the version before what's on screen right now. */
  function peekPrevious() {
    clearTimeout(timer);
    snapshotNow();
    return idx > 0 ? JSON.parse(stack[idx - 1]) : null;
  }

  setTimeout(snapshotNow, 200);
  return { undo, redo, peekPrevious };
}

const gradientHistory = createStudioHistory(
  '.gradient-studio',
  () => gradientState,
  (s) => { gradientState = s; syncGradientControlsFromState(); renderStopsList(); renderGradientPreview(); },
  () => renderGradientPreview()
);
const meshHistory = createStudioHistory(
  '.mesh-studio',
  () => meshState,
  (s) => { meshState = s; renderMeshBlobsList(); renderMeshPreview(); },
  () => renderMeshPreview()
);
const wallpaperHistory = createStudioHistory(
  '.wallpaper-studio',
  () => wallpaperState,
  (s) => {
    wallpaperState = normalizeWallpaperState(s);
    applyWallpaperStateToUI();
  },
  () => refreshWallpaper()
);

document.addEventListener('keydown', (e) => {
  const isUndo = shortcutMatches(e, 'undo');
  const isRedo = shortcutMatches(e, 'redo') || ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'y');
  if (!isUndo && !isRedo) return;
  const tag = document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  let handled = false;
  if (activeTab === 'gradient') handled = isUndo ? gradientHistory.undo() : gradientHistory.redo();
  else if (activeTab === 'mesh') handled = isUndo ? meshHistory.undo() : meshHistory.redo();
  else if (activeTab === 'wallpaper') handled = isUndo ? wallpaperHistory.undo() : wallpaperHistory.redo();
  else if (activeTab === 'palette') handled = isUndo ? loadPaletteHistory(paletteHistoryIndex - 1) : loadPaletteHistory(paletteHistoryIndex + 1);
  if (handled) { e.preventDefault(); showToast(isUndo ? 'Undo' : 'Redo'); }
});

/* ==========================================================================
   Cross-studio "recently generated" strip
   ----------------------------------------------------------------
   Separate from each studio's own undo history: this only captures the
   moment of a deliberate Randomize/Generate, across all four studios in
   one shared, always-visible strip — so a good result from three
   randomizes ago is still one click away even after switching tabs,
   without having to remember which studio it came from.
   ========================================================================== */
let recentGenerated = [];

function pushRecentGenerated(tab, thumbnailCss, state) {
  if (bootRandomizing) return;
  recentGenerated.unshift({ tab, thumbnailCss, state: JSON.parse(JSON.stringify(state)) });
  if (recentGenerated.length > 15) recentGenerated.length = 15;
  renderRecentStrip();
}

function renderRecentStrip() {
  const strip = document.getElementById('recentGeneratedStrip');
  strip.hidden = recentGenerated.length === 0;
  strip.innerHTML = '';
  recentGenerated.forEach((entry, i) => {
    const el = document.createElement('button');
    el.className = 'recent-thumb';
    el.style.background = entry.thumbnailCss;
    el.title = `${entry.tab.charAt(0).toUpperCase() + entry.tab.slice(1)} — click to restore`;
    el.addEventListener('click', () => restoreRecentGenerated(i));
    strip.appendChild(el);
  });
}

function restoreRecentGenerated(i) {
  const entry = recentGenerated[i];
  if (!entry) return;
  const state = JSON.parse(JSON.stringify(entry.state));
  if (entry.tab === 'gradient') {
    gradientState = state;
    syncGradientControlsFromState();
    renderStopsList();
    renderGradientPreview();
  } else if (entry.tab === 'palette') {
    paletteState = state;
    renderPaletteSwatches();
  } else if (entry.tab === 'mesh') {
    meshState = state;
    renderMeshBlobsList();
    renderMeshPreview();
  } else if (entry.tab === 'wallpaper') {
    wallpaperState = normalizeWallpaperState(state);
    applyWallpaperStateToUI();
  }
  setActiveTab(entry.tab);
  showToast('Restored from recent');
}

/* ==========================================================================
   Projects — a named bundle of all four studios' state at once
   ========================================================================== */
function loadProjects() {
  try { return JSON.parse(localStorage.getItem('gradii_projects') || '[]'); } catch (e) { return []; }
}
function saveProjectsList(list) {
  try { localStorage.setItem('gradii_projects', JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function saveCurrentAsProject(name) {
  const list = loadProjects();
  list.unshift({
    name: name || `Project — ${new Date().toLocaleString()}`,
    savedAt: Date.now(),
    gradient: JSON.parse(JSON.stringify(gradientState)),
    palette: JSON.parse(JSON.stringify(paletteState)),
    mesh: JSON.parse(JSON.stringify(meshState)),
    wallpaper: JSON.parse(JSON.stringify(wallpaperState)),
  });
  if (list.length > 20) list.length = 20;
  saveProjectsList(list);
}
function loadProject(index) {
  const list = loadProjects();
  const p = list[index];
  if (!p) return;
  gradientState = p.gradient;
  paletteState = p.palette;
  meshState = p.mesh;
  wallpaperState = normalizeWallpaperState(p.wallpaper);
  syncGradientControlsFromState();
  renderStopsList();
  renderGradientPreview();
  renderPaletteSwatches();
  renderMeshBlobsList();
  renderMeshPreview();
  applyWallpaperStateToUI();
  showToast(`Loaded project "${p.name}"`);
}

function renderProjectsList() {
  const list = loadProjects();
  const container = document.getElementById('projectsList');
  container.innerHTML = '';
  if (!list.length) {
    container.innerHTML = '<p class="hint" style="padding:0 4px;">No projects saved yet.</p>';
    return;
  }
  list.forEach((p, i) => {
    const el = document.createElement('div');
    el.className = 'project-item';
    const swatchColors = (p.wallpaper && p.wallpaper.colors) || (p.gradient && p.gradient.stops.map(s => s.color)) || [];
    el.innerHTML = `
      <div class="project-item-swatches">${swatchColors.slice(0, 4).map(c => `<span class="project-item-swatch" style="background:${c}"></span>`).join('')}</div>
      <div class="project-item-info">
        <div class="project-item-name">${p.name}</div>
        <div class="project-item-date">${new Date(p.savedAt).toLocaleDateString()}</div>
      </div>
      <button class="project-item-remove" title="Delete">✕</button>
    `;
    el.addEventListener('click', (e) => {
      if (e.target.closest('.project-item-remove')) return;
      loadProject(i);
      closeCommandPalette();
      document.getElementById('projectsOverlay').hidden = true;
    });
    el.querySelector('.project-item-remove').addEventListener('click', () => {
      const l = loadProjects();
      l.splice(i, 1);
      saveProjectsList(l);
      renderProjectsList();
    });
    container.appendChild(el);
  });
}

function openProjectsModal() {
  document.getElementById('projectsOverlay').hidden = false;
  renderProjectsList();
}
document.getElementById('btnCloseProjects').addEventListener('click', () => {
  document.getElementById('projectsOverlay').hidden = true;
});
document.getElementById('projectsOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'projectsOverlay') document.getElementById('projectsOverlay').hidden = true;
});
document.getElementById('btnSaveProject').addEventListener('click', () => {
  const name = document.getElementById('projectNameInput').value.trim();
  saveCurrentAsProject(name);
  document.getElementById('projectNameInput').value = '';
  renderProjectsList();
  showToast('Project saved');
});

/* ==========================================================================
   Command palette (⌘K / Ctrl+K)
   ========================================================================== */
const COMMANDS = [
  { icon: '🎨', label: 'Switch to Gradient Studio', hint: '1', action: () => setActiveTab('gradient') },
  { icon: '🎨', label: 'Switch to Palette Studio', hint: '2', action: () => setActiveTab('palette') },
  { icon: '🎨', label: 'Switch to Mesh Studio', hint: '3', action: () => setActiveTab('mesh') },
  { icon: '🎨', label: 'Switch to Wallpaper Studio', hint: '4', action: () => setActiveTab('wallpaper') },
  { icon: '🎨', label: 'Switch to Image Extract', hint: '5', action: () => setActiveTab('image') },
  { icon: '✦', label: 'Browse ideas — finished looks', action: () => openIdeas() },
  { icon: '✎', label: 'Design a hero, ad or App Store shot', action: () => openCompose(['gradient', 'mesh', 'wallpaper'].includes(activeTab) ? activeTab : 'wallpaper') },
  { icon: '</>', label: 'Get code for this wallpaper', action: () => { setActiveTab('wallpaper'); openCodeExport(); } },
  {
    icon: '🎲', label: 'Randomize current studio', hint: 'Space', action: () => {
      if (activeTab === 'palette') generatePalette();
      else if (activeTab === 'gradient') randomizeGradient();
      else if (activeTab === 'mesh') randomizeMesh();
      else if (activeTab === 'wallpaper') randomizeWallpaperColors();
    },
  },
  {
    icon: '↩', label: 'Undo', hint: '⌘Z', action: () => {
      if (activeTab === 'gradient') gradientHistory.undo();
      else if (activeTab === 'mesh') meshHistory.undo();
      else if (activeTab === 'wallpaper') wallpaperHistory.undo();
      else if (activeTab === 'palette') loadPaletteHistory(paletteHistoryIndex - 1);
    },
  },
  {
    icon: '↪', label: 'Redo', hint: '⌘⇧Z', action: () => {
      if (activeTab === 'gradient') gradientHistory.redo();
      else if (activeTab === 'mesh') meshHistory.redo();
      else if (activeTab === 'wallpaper') wallpaperHistory.redo();
      else if (activeTab === 'palette') loadPaletteHistory(paletteHistoryIndex + 1);
    },
  },
  { icon: '★', label: 'Save current gradient', action: () => document.getElementById('btnSaveGradient').click() },
  { icon: '★', label: 'Save current palette', action: () => document.getElementById('btnSavePalette').click() },
  { icon: '📋', label: 'Copy gradient CSS', action: () => document.getElementById('btnCopyCss').click() },
  {
    icon: '⬇', label: 'Download current tab as PNG', action: () => {
      const map = { gradient: 'btnDownloadPng', mesh: 'btnDownloadMeshPng', wallpaper: 'btnDownloadWallpaperPng' };
      const id = map[activeTab];
      if (id) document.getElementById(id).click(); else showToast('No PNG export on this tab');
    },
  },
  {
    icon: '🔗', label: 'Copy share link for current tab', action: () => {
      const map = { gradient: 'btnShareGradient', palette: 'btnSharePalette', mesh: 'btnShareMesh', wallpaper: 'btnShareWallpaper' };
      const id = map[activeTab];
      if (id) document.getElementById(id).click(); else showToast('No share link on this tab');
    },
  },
  { icon: '🌙', label: 'Theme: Light', action: () => applyTheme('light') },
  { icon: '✦', label: 'Theme: Dark', action: () => applyTheme('dark') },
  { icon: '🖥', label: 'Theme: Match System', action: () => applyTheme('system') },
  { icon: '⭐', label: 'Open Gradii Pro', action: () => openProModal() },
  { icon: '📁', label: 'Open Projects (save/load a whole session)', action: () => openProjectsModal() },
  { icon: '📁', label: 'Save current session as a Project', action: () => { openProjectsModal(); setTimeout(() => document.getElementById('projectNameInput').focus(), 50); } },
  { icon: '🎨', label: 'Extract palette from wallpaper', action: () => document.getElementById('btnExtractPaletteFromWallpaper').click() },
  { icon: '🔀', label: 'Remix wallpaper effects', action: () => document.getElementById('btnRemixWallpaper').click() },
  { icon: '📦', label: 'Batch export wallpapers', action: () => document.getElementById('btnBatchExportWallpaper').click() },
  { icon: '⌨', label: 'Keyboard Shortcuts', action: () => openShortcutsModal() },
  { icon: '❓', label: 'Replay onboarding tour', action: () => startOnboardingTour(true) },
];

let commandActiveIndex = 0;
let commandFiltered = COMMANDS;

function renderCommandList() {
  const list = document.getElementById('commandList');
  list.innerHTML = '';
  if (!commandFiltered.length) {
    list.innerHTML = '<div class="command-empty">No matching commands</div>';
    return;
  }
  commandFiltered.forEach((cmd, i) => {
    const el = document.createElement('div');
    el.className = 'command-item' + (i === commandActiveIndex ? ' active' : '');
    el.innerHTML = `<span class="command-icon">${cmd.icon}</span><span>${cmd.label}</span>${cmd.hint ? `<span class="command-hint">${cmd.hint}</span>` : ''}`;
    el.addEventListener('click', () => runCommand(cmd));
    list.appendChild(el);
  });
}

function runCommand(cmd) {
  closeCommandPalette();
  cmd.action();
}

function openCommandPalette() {
  document.getElementById('commandPaletteOverlay').hidden = false;
  const input = document.getElementById('commandInput');
  input.value = '';
  commandFiltered = COMMANDS;
  commandActiveIndex = 0;
  renderCommandList();
  setTimeout(() => input.focus(), 30);
}
function closeCommandPalette() {
  document.getElementById('commandPaletteOverlay').hidden = true;
}

document.getElementById('commandInput').addEventListener('input', (e) => {
  const q = e.target.value.toLowerCase().trim();
  commandFiltered = q ? COMMANDS.filter(c => c.label.toLowerCase().includes(q)) : COMMANDS;
  commandActiveIndex = 0;
  renderCommandList();
});

document.getElementById('commandInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); commandActiveIndex = Math.min(commandActiveIndex + 1, commandFiltered.length - 1); renderCommandList(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); commandActiveIndex = Math.max(commandActiveIndex - 1, 0); renderCommandList(); }
  else if (e.key === 'Enter') { e.preventDefault(); if (commandFiltered[commandActiveIndex]) runCommand(commandFiltered[commandActiveIndex]); }
  else if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); }
});

document.getElementById('commandPaletteOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'commandPaletteOverlay') closeCommandPalette();
});

document.addEventListener('keydown', (e) => {
  // Only guard against typing when this shortcut has been customized down to
  // a bare key with no modifier — the Ctrl/⌘+K default is safe to catch even
  // while a text field is focused (same convention as most editors).
  const sc = getShortcut('commandPalette');
  if (!sc.ctrl && !sc.shift) {
    const tag = document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  }
  if (shortcutMatches(e, 'commandPalette')) {
    e.preventDefault();
    const overlay = document.getElementById('commandPaletteOverlay');
    if (overlay.hidden) openCommandPalette(); else closeCommandPalette();
  }
});
document.getElementById('btnOpenCommandPalette').addEventListener('click', openCommandPalette);

/* ==========================================================================
   Keyboard shortcuts modal — rebind any action above
   ========================================================================== */

let shortcutCapturingAction = null;

function renderShortcutsList() {
  const list = document.getElementById('shortcutsList');
  list.innerHTML = '';
  Object.keys(DEFAULT_SHORTCUTS).forEach((action) => {
    const sc = getShortcut(action);
    const isCustom = !!userShortcuts[action];
    const isCapturing = shortcutCapturingAction === action;
    const row = document.createElement('div');
    row.className = 'shortcut-row';
    row.innerHTML = `
      <span class="shortcut-row-label">${DEFAULT_SHORTCUTS[action].label}</span>
      <div class="shortcut-row-actions">
        <span class="shortcut-key${isCapturing ? ' capturing' : ''}">${isCapturing ? 'Press a key…' : formatShortcut(sc)}</span>
        <button class="btn btn-sm" data-shortcut-change="${action}">${isCapturing ? 'Cancel' : 'Change'}</button>
        ${isCustom ? `<button class="btn btn-sm" data-shortcut-reset="${action}" title="Reset to default">↺</button>` : ''}
      </div>`;
    list.appendChild(row);
  });
}

function beginShortcutCapture(action) {
  shortcutCapturingAction = action;
  renderShortcutsList();
}

function cancelShortcutCapture() {
  shortcutCapturingAction = null;
  renderShortcutsList();
}

document.getElementById('shortcutsList').addEventListener('click', (e) => {
  const changeBtn = e.target.closest('[data-shortcut-change]');
  const resetBtn = e.target.closest('[data-shortcut-reset]');
  if (changeBtn) {
    const action = changeBtn.dataset.shortcutChange;
    if (shortcutCapturingAction === action) cancelShortcutCapture();
    else beginShortcutCapture(action);
  } else if (resetBtn) {
    delete userShortcuts[resetBtn.dataset.shortcutReset];
    saveShortcuts();
    renderShortcutsList();
  }
});

// Capture-phase listener so a rebind (e.g. a bare letter) never also fires
// its old/new action or leaks into the page while the modal is capturing.
document.addEventListener('keydown', (e) => {
  if (!shortcutCapturingAction) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { cancelShortcutCapture(); return; }
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) return; // wait for a real key
  const action = shortcutCapturingAction;
  const candidate = { key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, label: DEFAULT_SHORTCUTS[action].label };
  const collision = Object.keys(DEFAULT_SHORTCUTS).find((other) => {
    if (other === action) return false;
    const sc = getShortcut(other);
    return sc.key.toLowerCase() === (candidate.key === ' ' ? ' ' : candidate.key.toLowerCase())
      && !!sc.ctrl === !!candidate.ctrl && !!sc.shift === !!candidate.shift;
  });
  if (collision) {
    showToast(`Already used by "${DEFAULT_SHORTCUTS[collision].label}"`);
    cancelShortcutCapture();
    return;
  }
  userShortcuts[action] = candidate;
  saveShortcuts();
  shortcutCapturingAction = null;
  renderShortcutsList();
  showToast('Shortcut updated');
}, true);

function openShortcutsModal() {
  shortcutCapturingAction = null;
  renderShortcutsList();
  document.getElementById('shortcutsOverlay').hidden = false;
}
function closeShortcutsModal() {
  shortcutCapturingAction = null;
  document.getElementById('shortcutsOverlay').hidden = true;
}
document.getElementById('btnEyedropperInfo').addEventListener('click', openShortcutsModal);
document.getElementById('btnCloseShortcuts').addEventListener('click', closeShortcutsModal);
document.getElementById('shortcutsOverlay').addEventListener('click', (e) => {
  if (e.target.id === 'shortcutsOverlay') closeShortcutsModal();
});
document.getElementById('btnResetShortcuts').addEventListener('click', () => {
  userShortcuts = {};
  saveShortcuts();
  renderShortcutsList();
  showToast('Shortcuts reset to default');
});

/* ==========================================================================
   First-time onboarding tour
   ----------------------------------------------------------------
   Runs once automatically (gated on a localStorage flag) and can be
   replayed anytime via the command palette. Points at real, currently
   visible controls on the default (gradient) tab rather than switching
   tabs mid-tour, and skips any step whose target isn't actually on
   screen instead of highlighting nothing.
   ========================================================================== */

const ONBOARDING_STEPS = [
  { selector: '.tabs', title: 'Five studios, one app', text: 'Gradients, Palettes, Mesh, Wallpaper, and Image Extract — switch anytime, and your work in each is kept as you go.' },
  { selector: '#btnRandomGradient', title: 'Randomize anything', text: 'Click Randomize, or just press Space — it works on whichever studio tab you’re on.' },
  { selector: '#btnOpenCommandPalette', title: 'Command palette', text: 'Press Ctrl/⌘K to jump to any action: switch tabs, undo, export, change theme, and more.' },
  { selector: '#btnEyedropperInfo', title: 'Your shortcuts, your way', text: 'Every keyboard shortcut here can be rebound to whatever feels natural to you.' },
  { selector: '#themeToggle', title: 'Pick a look', text: 'Seven themes, including a high-contrast one for accessibility and one that follows your system automatically.' },
  { selector: '#btnOpenPro', title: 'Gradii Pro', text: 'Unlocks batch export, multi-monitor wallpapers, extra themes, and more — everything else here stays free.' },
];

let onboardingStepIndex = 0;
let onboardingActive = false;

const onboardingEls = {};
function getOnboardingEls() {
  if (!onboardingEls.top) {
    onboardingEls.top = document.getElementById('onboardingMaskTop');
    onboardingEls.bottom = document.getElementById('onboardingMaskBottom');
    onboardingEls.left = document.getElementById('onboardingMaskLeft');
    onboardingEls.right = document.getElementById('onboardingMaskRight');
    onboardingEls.ring = document.getElementById('onboardingRing');
    onboardingEls.card = document.getElementById('onboardingCard');
  }
  return onboardingEls;
}

function setOnboardingUiHidden(hidden) {
  const els = getOnboardingEls();
  [els.top, els.bottom, els.left, els.right, els.ring, els.card].forEach(el => { el.hidden = hidden; });
}

function positionOnboardingUi(target) {
  const els = getOnboardingEls();
  const r = target.getBoundingClientRect();
  const pad = 6;
  const top = Math.max(0, r.top - pad);
  const bottom = Math.min(window.innerHeight, r.bottom + pad);
  const left = Math.max(0, r.left - pad);
  const right = Math.min(window.innerWidth, r.right + pad);

  Object.assign(els.top.style, { top: '0px', left: '0px', width: '100%', height: `${top}px` });
  Object.assign(els.bottom.style, { top: `${bottom}px`, left: '0px', width: '100%', height: `${Math.max(0, window.innerHeight - bottom)}px` });
  Object.assign(els.left.style, { top: `${top}px`, left: '0px', width: `${left}px`, height: `${bottom - top}px` });
  Object.assign(els.right.style, { top: `${top}px`, left: `${right}px`, width: `${Math.max(0, window.innerWidth - right)}px`, height: `${bottom - top}px` });
  Object.assign(els.ring.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${bottom - top}px` });

  const cardRect = els.card.getBoundingClientRect();
  const gap = 12;
  let cardTop = bottom + gap;
  if (cardTop + cardRect.height > window.innerHeight - 16) cardTop = Math.max(16, top - gap - cardRect.height);
  let cardLeft = Math.min(left, window.innerWidth - cardRect.width - 16);
  cardLeft = Math.max(16, cardLeft);
  els.card.style.top = `${Math.round(cardTop)}px`;
  els.card.style.left = `${Math.round(cardLeft)}px`;
}

function renderOnboardingStep() {
  while (onboardingStepIndex < ONBOARDING_STEPS.length) {
    const step = ONBOARDING_STEPS[onboardingStepIndex];
    const target = document.querySelector(step.selector);
    if (target && target.getBoundingClientRect().width > 0) break;
    onboardingStepIndex++;
  }
  if (onboardingStepIndex >= ONBOARDING_STEPS.length) { endOnboardingTour(); return; }

  const step = ONBOARDING_STEPS[onboardingStepIndex];
  const target = document.querySelector(step.selector);
  // Always instant, never smooth: positionOnboardingUi() below reads the
  // target's post-scroll rect one frame later, and a smooth scroll (still
  // animating at that point) leaves the fixed card positioned from a stale
  // rect — it can end up placed outside the viewport entirely.
  target.scrollIntoView({ block: 'center', behavior: 'auto' });

  document.getElementById('onboardingStepCount').textContent = `Step ${onboardingStepIndex + 1} of ${ONBOARDING_STEPS.length}`;
  document.getElementById('onboardingTitle').textContent = step.title;
  document.getElementById('onboardingText').textContent = step.text;
  document.getElementById('btnOnboardingBack').style.visibility = onboardingStepIndex === 0 ? 'hidden' : 'visible';
  document.getElementById('btnOnboardingNext').textContent = onboardingStepIndex === ONBOARDING_STEPS.length - 1 ? 'Done' : 'Next';

  requestAnimationFrame(() => positionOnboardingUi(target));
}

function onboardingResizeHandler() {
  if (!onboardingActive) return;
  const step = ONBOARDING_STEPS[onboardingStepIndex];
  if (!step) return;
  const target = document.querySelector(step.selector);
  if (target) positionOnboardingUi(target);
}
window.addEventListener('resize', onboardingResizeHandler);

function startOnboardingTour(force) {
  if (!force) {
    let seen = false;
    try { seen = localStorage.getItem('gradii_onboarding_seen') === '1'; } catch (e) { /* ignore */ }
    if (seen) return;
  }
  onboardingStepIndex = 0;
  onboardingActive = true;
  setOnboardingUiHidden(false);
  renderOnboardingStep();
}

function endOnboardingTour() {
  onboardingActive = false;
  setOnboardingUiHidden(true);
  try { localStorage.setItem('gradii_onboarding_seen', '1'); } catch (e) { /* ignore */ }
}

document.getElementById('btnOnboardingNext').addEventListener('click', () => {
  onboardingStepIndex++;
  if (onboardingStepIndex >= ONBOARDING_STEPS.length) endOnboardingTour();
  else renderOnboardingStep();
});
document.getElementById('btnOnboardingBack').addEventListener('click', () => {
  if (onboardingStepIndex > 0) { onboardingStepIndex--; renderOnboardingStep(); }
});
document.getElementById('btnOnboardingSkip').addEventListener('click', endOnboardingTour);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && onboardingActive) endOnboardingTour();
});
// The mask is click-through (see its CSS), so a click reaching anywhere
// outside the tour card means the person went straight for the real app
// instead of using Next/Skip — treat that as "got it" rather than trapping
// the click or leaving the tour open over whatever they just did.
document.addEventListener('click', (e) => {
  if (!onboardingActive) return;
  if (e.target.closest('#onboardingCard')) return;
  endOnboardingTour();
}, true);

/* ==========================================================================
   Init
   ========================================================================== */

let bootRandomizing = false;
function init() {
  /* A fresh look on every launch instead of the same violet→pink default
     each time — the first thing on screen should already show what
     Randomize does. Shared links (loadStateFromUrl, below) still win. */
  bootRandomizing = true;
  try {
    const count = 2 + Math.floor(Math.random() * 2);
    gradientState.stops = Array.from({ length: count }, (_, i) => ({ color: '#000000', pos: Math.round((i / (count - 1)) * 100) }));
    randomizeGradient();
    randomizeWallpaperColors();
    meshState.baseColor = wpBackgroundFor('auto', Math.random() * 360);
  } finally { bootRandomizing = false; }
  syncGradientControlsFromState();
  renderStopsList();
  renderGradientPreview();
  renderPresetTagFilter();
  renderPresets();
  renderSavedGradients();

  ensurePaletteArrays();
  paletteState.colors = generatePaletteColors('random', paletteState.count, [], paletteState.locked);
  renderPaletteSwatches();
  pushPaletteHistory();
  renderSavedPalettes();

  meshState.points = randomMeshPoints(5, meshState.family);
  renderMeshBlobsList();
  renderMeshPresets();
  renderMeshPreview();

  initWallpaperStudio();
  updateWallpaperResolutionHint();

  loadStateFromUrl();

  initGlobalPressFeedback();
  introReveal();

  setTimeout(() => startGuidedFirstRun(false), prefersReducedMotion ? 200 : 900);
}

/* ==========================================================================
   2026 redesign — interaction layer
   ----------------------------------------------------------------
   Everything here is an extra *path* to something the app already does
   (randomize, undo, copy, lock, export) — never the only path. Each
   gesture has a visible button equivalent, so nobody has to discover a
   gesture to get work done (a gesture is an accelerator, not a door).
   ========================================================================== */

/* ---- haptics ----
   Android WebView and Chrome support navigator.vibrate; iOS Safari
   silently doesn't, which is fine — haptics only ever confirm something
   already shown on screen. */
let hapticsOn = true;
try { hapticsOn = localStorage.getItem('gradii_haptics') !== '0'; } catch (e) { /* ignore */ }
function haptic(pattern) {
  if (!hapticsOn || !navigator.vibrate) return;
  try { navigator.vibrate(pattern); } catch (e) { /* ignore */ }
}
function setHaptics(on) {
  hapticsOn = on;
  try { localStorage.setItem('gradii_haptics', on ? '1' : '0'); } catch (e) { /* ignore */ }
  showToast(on ? 'Haptics on' : 'Haptics off');
  if (on) haptic(12);
}
['btnRandomGradient', 'btnRandomMesh', 'btnRandomWallpaperColors', 'btnGeneratePalette'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', () => haptic(10));
});

/* ---- color names ----
   A human name next to every hex, so a palette can be talked about
   ("the Harbor blue") and not only pasted. Hue buckets plus a lightness/
   saturation modifier — deliberately a small, predictable vocabulary
   rather than a 1,500-entry lookup whose nearest match is often absurd. */
const COLOR_HUE_NAMES = [
  [8, 'Scarlet'], [18, 'Vermilion'], [28, 'Ember'], [38, 'Tangerine'], [48, 'Amber'], [58, 'Marigold'],
  [68, 'Citron'], [80, 'Chartreuse'], [100, 'Lime'], [130, 'Fern'], [155, 'Jade'], [170, 'Mint'],
  [185, 'Lagoon'], [200, 'Tide Pool'], [212, 'Cerulean'], [225, 'Harbor'], [240, 'Cobalt'], [255, 'Iris'],
  [270, 'Violet'], [285, 'Dusk Plum'], [300, 'Orchid'], [318, 'Magenta'], [335, 'Fuchsia'], [348, 'Rosehip'], [361, 'Scarlet'],
];
function colorName(hex) {
  const { h, s, l } = hexToHsl(hex);
  if (s < 12 || l < 6 || l > 96) {
    if (l < 12) return 'Ink';
    if (l < 30) return 'Graphite';
    if (l < 50) return 'Slate';
    if (l < 70) return 'Pewter';
    if (l < 90) return 'Fog';
    return 'Chalk';
  }
  if (h >= 18 && h < 50 && s < 40) return l < 35 ? 'Cocoa' : l < 62 ? 'Clay' : 'Sand';
  const base = COLOR_HUE_NAMES.find(n => h < n[0])[1];
  if (l < 28) return 'Deep ' + base;
  if (l > 78) return 'Pale ' + base;
  if (s < 35) return 'Dusty ' + base;
  return base;
}

/* ---- stage grip: resize the pinned preview on phones ---- */
const STAGE_SIZES = [
  { vh: 24, label: 'Compact' },
  { vh: 38, label: 'Balanced' },
  { vh: 58, label: 'Tall' },
];
let stageIndex = 1;
try { const saved = parseInt(localStorage.getItem('gradii_stage'), 10); if (saved >= 0 && saved < STAGE_SIZES.length) stageIndex = saved; } catch (e) { /* ignore */ }
function stagePx(i) { return Math.round(window.innerHeight * STAGE_SIZES[i].vh / 100); }
function applyStage(i, persist) {
  stageIndex = i;
  document.documentElement.style.setProperty('--stage-h', STAGE_SIZES[i].vh + 'vh');
  document.querySelectorAll('.stage-size').forEach(el => { el.textContent = STAGE_SIZES[i].label; });
  document.querySelectorAll('.sheet-grip').forEach(el => el.setAttribute('aria-valuenow', String(STAGE_SIZES[i].vh)));
  if (persist) { try { localStorage.setItem('gradii_stage', String(i)); } catch (e) { /* ignore */ } }
}
document.querySelectorAll('#panel-gradient .preview-frame, #panel-mesh .preview-frame, #panel-wallpaper .preview-frame').forEach(frame => {
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'sheet-grip';
  grip.setAttribute('role', 'slider');
  grip.setAttribute('aria-label', 'Preview size — tap to cycle, drag to resize');
  grip.setAttribute('aria-valuemin', '24');
  grip.setAttribute('aria-valuemax', '58');
  grip.innerHTML = '<span class="swipe-hint"></span><span class="stage-size"></span>';
  frame.appendChild(grip);
  frame.classList.add('has-grip');

  let startY = 0, startH = 0, moved = false, dragging = false;
  grip.addEventListener('pointerdown', (e) => {
    dragging = true; moved = false;
    startY = e.clientY;
    startH = stagePx(stageIndex);
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('stage-resizing');
  });
  grip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    const h = clamp(startH + dy, stagePx(0) - 20, stagePx(STAGE_SIZES.length - 1) + 20);
    document.documentElement.style.setProperty('--stage-h', h + 'px');
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('stage-resizing');
    if (!moved) { applyStage((stageIndex + 1) % STAGE_SIZES.length, true); haptic(8); return; }
    const h = stagePx(stageIndex) + (e.clientY - startY);
    let best = 0;
    STAGE_SIZES.forEach((_, i) => { if (Math.abs(stagePx(i) - h) < Math.abs(stagePx(best) - h)) best = i; });
    applyStage(best, true);
    haptic(8);
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); applyStage(Math.max(0, stageIndex - 1), true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); applyStage(Math.min(STAGE_SIZES.length - 1, stageIndex + 1), true); }
  });
});
applyStage(stageIndex, false);

/* ---- flick the stage: ← new, → back ----
   Only a fast, mostly-horizontal flick from a touch counts (under 350ms,
   over 60px) — slow drags keep their existing meaning (setting the angle,
   moving a mesh blob). Because those drags have already nudged the design
   by the time a flick is recognised, the state captured at touch-down is
   restored first, so a flick never leaves a half-applied drag behind. */
const STAGE_FLICK = {
  gradient: {
    el: () => document.getElementById('gradientPreview'),
    snap: () => JSON.stringify(gradientState),
    restore: (j) => { gradientState = JSON.parse(j); syncGradientControlsFromState(); renderStopsList(); renderGradientPreview(); },
    next: () => randomizeGradient(),
    back: () => gradientHistory.undo(),
  },
  mesh: {
    el: () => document.getElementById('meshPreview'),
    snap: () => JSON.stringify(meshState),
    restore: (j) => { meshState = JSON.parse(j); renderMeshBlobsList(); renderMeshPreview(); },
    next: () => randomizeMesh(),
    back: () => meshHistory.undo(),
  },
  wallpaper: {
    el: () => document.getElementById('wallpaperCanvas'),
    snap: () => null,
    restore: () => {},
    next: () => randomizeWallpaperColors(),
    back: () => wallpaperHistory.undo(),
  },
  palette: {
    el: () => document.getElementById('paletteSwatches'),
    snap: () => null,
    restore: () => {},
    next: () => generatePalette(),
    back: () => loadPaletteHistory(paletteHistoryIndex - 1),
  },
};
Object.entries(STAGE_FLICK).forEach(([tab, cfg]) => {
  const el = cfg.el();
  if (!el) return;
  let start = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary) { start = null; return; }
    if (e.target.closest('button, input, .compare-divider')) { start = null; return; }
    start = { x: e.clientX, y: e.clientY, t: performance.now(), snap: cfg.snap() };
  }, true);
  el.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = performance.now() - start.t;
    const snap = start.snap;
    start = null;
    if (dt > 350 || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return;
    if (snap) cfg.restore(snap);
    closeCompare();
    if (dx < 0) { cfg.next(); haptic(10); }
    else if (cfg.back()) { haptic([6, 40, 6]); showToast('Undo'); }
    else showToast('Nothing earlier — flick left for a new one');
  }, true);
  el.addEventListener('pointercancel', () => { start = null; }, true);
});

/* ---- long-press (or right-click) a palette color ---- */
const colorPop = document.getElementById('colorPop');
let colorPopIndex = -1;
let suppressNextClick = false;
function placePop(pop, x, y) {
  pop.hidden = false;
  const r = pop.getBoundingClientRect();
  const left = clamp(x - r.width / 2, 12, window.innerWidth - r.width - 12);
  const top = y + r.height + 16 > window.innerHeight ? Math.max(12, y - r.height - 12) : y + 12;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  const first = pop.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
function openColorPop(i, x, y) {
  const color = paletteState.colors[i];
  if (!color) return;
  colorPopIndex = i;
  document.getElementById('colorPopChip').style.background = color;
  document.getElementById('colorPopName').textContent = colorName(color);
  document.getElementById('colorPopHex').textContent = color.toUpperCase();
  const v = currentVoice();
  const lockLabel = paletteState.locked[i] ? 'Unlock' : (v === VOICE.friendly ? 'Keep this color' : v === VOICE.playful ? 'Pin it' : 'Lock');
  colorPop.querySelector('[data-pop="lock"]').textContent = lockLabel;
  placePop(colorPop, x, y);
  haptic(15);
}
function closePops() {
  colorPop.hidden = true;
  collectionPop.hidden = true;
}
paletteSwatchesEl.addEventListener('pointerdown', (e) => {
  const sw = e.target.closest('.swatch');
  if (!sw || e.button > 0 || e.target.closest('button, input')) return;
  const i = Array.from(paletteSwatchesEl.children).indexOf(sw);
  const x0 = e.clientX, y0 = e.clientY;
  sw.classList.add('pressing');
  const timer = setTimeout(() => {
    sw.classList.remove('pressing');
    suppressNextClick = true;
    openColorPop(i, x0, y0);
  }, 480);
  const cancel = () => { clearTimeout(timer); sw.classList.remove('pressing'); cleanup(); };
  const move = (ev) => { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10) cancel(); };
  function cleanup() {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', cancel);
    window.removeEventListener('pointercancel', cancel);
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', cancel);
  window.addEventListener('pointercancel', cancel);
});
paletteSwatchesEl.addEventListener('contextmenu', (e) => {
  const sw = e.target.closest('.swatch');
  if (!sw) return;
  e.preventDefault();
  if (colorPop.hidden) openColorPop(Array.from(paletteSwatchesEl.children).indexOf(sw), e.clientX, e.clientY);
});
paletteSwatchesEl.addEventListener('click', (e) => {
  if (suppressNextClick) { suppressNextClick = false; e.stopPropagation(); e.preventDefault(); }
}, true);
colorPop.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-pop]');
  if (!btn) return;
  const i = colorPopIndex;
  const color = paletteState.colors[i];
  closePops();
  if (!color) return;
  const act = btn.dataset.pop;
  if (act === 'hex') copyText(color.toUpperCase(), `${color.toUpperCase()} copied`);
  else if (act === 'rgb') { const { r, g, b } = hexToRgb(color); copyText(`rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`, 'RGB copied'); }
  else if (act === 'lock') {
    paletteState.locked[i] = !paletteState.locked[i];
    renderPaletteSwatches();
    const v = currentVoice() || VOICE.precise;
    showToast(paletteState.locked[i] ? v.locked : v.unlocked);
    haptic(10);
  } else if (act === 'gradient') {
    const { h, s, l } = hexToHsl(color);
    gradientState.stops = [
      { color, pos: 0 },
      { color: hslToHex(h + 35, clamp(s, 40, 95), clamp(l + 8, 25, 80)), pos: 100 },
    ];
    syncGradientControlsFromState();
    renderStopsList();
    renderGradientPreview();
    setActiveTab('gradient');
    window.scrollTo({ top: 0 });
    showToast(`Gradient started from ${colorName(color)}`);
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.color-pop')) closePops();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePops(); });

/* ---- compare with the previous version ---- */
let compareState = null;
function closeCompare() {
  if (!compareState) return;
  compareState.layer.remove();
  compareState.divider.remove();
  compareState.tags.forEach(t => t.remove());
  compareState.btn.setAttribute('aria-pressed', 'false');
  compareState = null;
}
function openCompare(studio, btn) {
  const prev = studio === 'gradient' ? gradientHistory.peekPrevious() : meshHistory.peekPrevious();
  if (!prev) { showToast('Nothing to compare yet — change something first'); return; }
  const host = document.getElementById(studio === 'gradient' ? 'gradientPreview' : 'meshPreview');
  const layer = document.createElement('div');
  layer.className = 'compare-layer';
  if (studio === 'gradient') layer.style.background = buildGradientCss(prev);
  else {
    layer.style.backgroundColor = prev.baseColor;
    layer.style.backgroundImage = buildMeshCssLayers(prev).join(', ');
    layer.style.backgroundBlendMode = prev.blendMode;
  }
  const divider = document.createElement('div');
  divider.className = 'compare-divider';
  divider.setAttribute('role', 'slider');
  divider.setAttribute('tabindex', '0');
  divider.setAttribute('aria-label', 'Before / after position');
  const tagA = document.createElement('span'); tagA.className = 'compare-tag compare-tag-before'; tagA.textContent = 'Before';
  const tagB = document.createElement('span'); tagB.className = 'compare-tag compare-tag-after'; tagB.textContent = 'Now';
  host.append(layer, divider, tagA, tagB);
  const setPos = (pct) => {
    pct = clamp(pct, 0, 100);
    layer.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    divider.style.left = pct + '%';
    divider.setAttribute('aria-valuenow', String(Math.round(pct)));
    compareState.pct = pct;
  };
  compareState = { layer, divider, tags: [tagA, tagB], btn, pct: 50 };
  setPos(50);
  divider.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    divider.setPointerCapture(e.pointerId);
    const move = (ev) => { const r = host.getBoundingClientRect(); setPos(((ev.clientX - r.left) / r.width) * 100); };
    const up = () => { divider.removeEventListener('pointermove', move); divider.removeEventListener('pointerup', up); };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', up);
  });
  divider.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setPos(compareState.pct - 5); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setPos(compareState.pct + 5); }
  });
  btn.setAttribute('aria-pressed', 'true');
}
document.querySelectorAll('.compare-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (compareState) { const same = compareState.btn === btn; closeCompare(); if (same) return; }
    openCompare(btn.dataset.compare, btn);
  });
});
document.querySelectorAll('.btn-primary, .tab-btn, .nav-btn').forEach(el => el.addEventListener('click', closeCompare));

/* ---- device mockup ---- */
let mockupStudio = 'gradient';
let mockupDevice = 'iphone';
let mockupBackdrop = 'soft';
let mockupPose = 'straight';
const mockupOverlay = document.getElementById('mockupOverlay');
const mockupCanvas = document.getElementById('mockupCanvas');
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function mixHex(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A.r + (B.r - A.r) * t, A.g + (B.g - A.g) * t, A.b + (B.b - A.b) * t);
}
function renderDesignInto(ctx, w, h) {
  if (mockupStudio === 'gradient') { drawGradientToCanvas(ctx, w, h, gradientState); wpApplyEffects(ctx, w, h, gradientState.fx, 0); }
  else if (mockupStudio === 'mesh') { drawMeshToCanvas(ctx, w, h, meshState); wpApplyEffects(ctx, w, h, meshState.fx, 0); }
  else wpRenderScene(ctx, w, h, wallpaperFrozenT, wallpaperState, { bufKey: 'mockup' });
}
function drawMockup() {
  const W = mockupCanvas.width, H = mockupCanvas.height;
  const ctx = mockupCanvas.getContext('2d');
  const colors = (mockupStudio === 'gradient' ? gradientState.stops.map(s => s.color)
    : mockupStudio === 'mesh' ? meshState.points.map(p => p.color) : wallpaperState.colors.slice(1))
    .filter(c => /^#[0-9a-f]{6}$/i.test(c));
  const c0 = colors[0] || '#6d5dfc', c1 = colors[colors.length - 1] || '#ff6b9d';
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  if (mockupBackdrop === 'dark') {
    const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, W * 0.75);
    g.addColorStop(0, mixHex(c0, '#16161c', 0.78)); g.addColorStop(1, '#08080a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else if (mockupBackdrop === 'design') {
    const small = wpBuf('mockup:bd', 48, 36);
    const sc = small.getContext('2d');
    renderDesignInto(sc, 48, 36);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(0, 0, W, H);
  } else if (mockupBackdrop === 'white') {
    ctx.fillStyle = '#f7f7f9'; ctx.fillRect(0, 0, W, H);
  } else {
    // The design's own two ends, washed almost to white — the device sits
    // in its own light rather than on a generic grey.
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, mixHex(c0, '#ffffff', 0.86));
    bg.addColorStop(1, mixHex(c1, '#ffffff', 0.9));
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  }
  const kind = mockupDevice;
  const tall = !!(DEVICE_KINDS[kind] || {}).tall;
  const paint = (shift) => (c, x, y, w, h) => {
    const off = wpBuf('mockup:screen' + (shift ? 2 : 1), Math.max(2, Math.round(w)), Math.max(2, Math.round(h)));
    const oc = off.getContext('2d');
    oc.clearRect(0, 0, off.width, off.height);
    if (shift && mockupStudio === 'wallpaper') wpRenderScene(oc, off.width, off.height, (wallpaperFrozenT || 3) + 2.3, wallpaperState, { bufKey: 'mockup2' });
    else renderDesignInto(oc, off.width, off.height);
    c.drawImage(off, 0, 0, off.width, off.height, x, y, w, h);
  };
  const shadow = mockupBackdrop === 'dark' ? 'rgba(0,0,0,0.6)' : undefined;
  const opts = { shadow, darkChrome: mockupBackdrop === 'dark' };
  if (mockupPose === 'pair') {
    if (tall) {
      const b2 = deviceFit(kind, W * 0.6, H * 0.47, W * 0.4, H * 0.76);
      ctx.save(); ctx.translate(b2.x + b2.w / 2, b2.y + b2.h / 2); ctx.rotate(0.09); ctx.translate(-(b2.x + b2.w / 2), -(b2.y + b2.h / 2));
      deviceDraw(ctx, kind, b2, paint(true), opts); ctx.restore();
      const b1 = deviceFit(kind, W * 0.41, H * 0.53, W * 0.4, H * 0.8);
      deviceDraw(ctx, kind, b1, paint(false), opts);
    } else {
      const b1 = deviceFit(kind, W * 0.45, H * 0.5, W * 0.74, H * 0.76);
      deviceDraw(ctx, kind, b1, paint(false), opts);
      const b2 = deviceFit('iphone', W * 0.8, H * 0.6, W * 0.2, H * 0.56);
      deviceDraw(ctx, 'iphone', b2, paint(true), opts);
    }
  } else {
    const b = tall ? deviceFit(kind, W / 2, H / 2, W * 0.6, H * 0.84) : deviceFit(kind, W / 2, H / 2, W * 0.78, H * 0.8);
    if (mockupPose === 'tilt') {
      ctx.translate(W / 2, H / 2); ctx.rotate(-0.13); ctx.scale(0.92, 0.92); ctx.translate(-W / 2, -H / 2);
    }
    deviceDraw(ctx, kind, b, paint(false), opts);
  }
  ctx.restore();
  drawWatermark(ctx, W, H);
}
function openMockup(studio) {
  mockupStudio = studio;
  mockupOverlay.hidden = false;
  document.getElementById('btnMockupShare').hidden = !(navigator.canShare && navigator.share);
  drawMockup();
}
document.querySelectorAll('.mockup-btn').forEach(btn => btn.addEventListener('click', (e) => { e.stopPropagation(); openMockup(btn.dataset.mockup); }));
document.getElementById('btnCloseMockup').addEventListener('click', () => { mockupOverlay.hidden = true; });
mockupOverlay.addEventListener('click', (e) => { if (e.target === mockupOverlay) mockupOverlay.hidden = true; });
document.getElementById('mockupDevice').addEventListener('change', (e) => { mockupDevice = e.target.value; drawMockup(); });
document.getElementById('mockupBackdrop').addEventListener('change', (e) => { mockupBackdrop = e.target.value; drawMockup(); });
document.getElementById('mockupPose').addEventListener('change', (e) => { mockupPose = e.target.value; drawMockup(); });
document.getElementById('btnMockupDownload').addEventListener('click', () => {
  downloadCanvasPng(mockupCanvas, `gradii-${mockupStudio}-${mockupDevice}-mockup.png`);
  showToast('Mockup PNG downloaded');
});
document.getElementById('btnMockupShare').addEventListener('click', () => {
  mockupCanvas.toBlob(async (blob) => {
    const file = new File([blob], `gradii-${mockupStudio}-${mockupDevice}.png`, { type: 'image/png' });
    if (!navigator.canShare({ files: [file] })) { showToast('Sharing images isn’t supported here — use Download'); return; }
    try { await navigator.share({ files: [file], title: 'Made in Gradii' }); } catch (err) { /* user cancelled */ }
  }, 'image/png');
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mockupOverlay.hidden) mockupOverlay.hidden = true; });

/* ---- collections for saved palettes ---- */
let activeCollection = 'all';
const collectionPop = document.getElementById('collectionPop');
function getCollections() {
  try { const l = JSON.parse(localStorage.getItem('gradii_collections') || '[]'); return Array.isArray(l) ? l : []; }
  catch (e) { return []; }
}
function setCollections(list) {
  try { localStorage.setItem('gradii_collections', JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function createCollection(name) {
  name = (name || '').trim().slice(0, 32);
  if (!name) return null;
  const list = getCollections();
  if (!list.includes(name)) { list.push(name); setCollections(list); }
  return name;
}
function renderCollectionBar() {
  const bar = document.getElementById('collectionBar');
  if (!bar) return;
  const saved = getSavedPalettes();
  const cols = getCollections();
  if (activeCollection !== 'all' && !cols.includes(activeCollection)) activeCollection = 'all';
  bar.innerHTML = '';
  const chip = (label, key, count) => {
    const b = document.createElement('button');
    b.className = 'collection-chip' + (activeCollection === key ? ' active' : '');
    b.innerHTML = `${escapeHtmlText(label)}<span class="count">${count}</span>`;
    b.setAttribute('aria-pressed', activeCollection === key ? 'true' : 'false');
    b.addEventListener('click', () => { activeCollection = key; renderSavedPalettes(); });
    bar.appendChild(b);
  };
  chip('All', 'all', saved.length);
  cols.forEach(c => chip(c, c, saved.filter(p => p.collection === c).length));
  const add = document.createElement('button');
  add.className = 'collection-chip';
  add.textContent = '+ New collection';
  add.addEventListener('click', () => {
    const input = document.createElement('input');
    input.className = 'text-input collection-new-input';
    input.placeholder = 'Name, then Enter';
    input.maxLength = 32;
    add.replaceWith(input);
    input.focus();
    const commit = () => {
      const name = createCollection(input.value);
      if (name) { activeCollection = name; showToast(`Collection “${name}” created`); }
      renderSavedPalettes();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') renderSavedPalettes(); });
    input.addEventListener('blur', () => { if (input.isConnected) commit(); });
  });
  bar.appendChild(add);
}
function escapeHtmlText(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function openCollectionPop(paletteId, anchor) {
  const item = getSavedPalettes().find(p => p.id === paletteId);
  if (!item) return;
  collectionPop.innerHTML = '<div class="color-pop-title">Move to</div>';
  const opt = (label, key) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    if ((item.collection || null) === key) b.classList.add('current');
    b.addEventListener('click', () => {
      const list = getSavedPalettes().map(p => (p.id === paletteId ? { ...p, collection: key || undefined } : p));
      setSavedPalettes(list);
      closePops();
      renderSavedPalettes();
      showToast(key ? `Moved to ${key}` : 'Removed from collection');
    });
    collectionPop.appendChild(b);
  };
  getCollections().forEach(c => opt(c, c));
  opt('No collection', null);
  const input = document.createElement('input');
  input.className = 'text-input';
  input.placeholder = 'New collection…';
  input.maxLength = 32;
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const name = createCollection(input.value);
    if (!name) return;
    const list = getSavedPalettes().map(p => (p.id === paletteId ? { ...p, collection: name } : p));
    setSavedPalettes(list);
    closePops();
    renderSavedPalettes();
    showToast(`Moved to ${name}`);
  });
  collectionPop.appendChild(input);
  const r = anchor.getBoundingClientRect();
  placePop(collectionPop, r.left + r.width / 2, r.bottom);
}

/* ---- guided first run ----
   Three decisions, each one tap, ending on a real result instead of a
   tour of controls: what you're making → a mood → your first design,
   live in the studio, with the two or three gestures worth knowing. */
const GUIDE_MAKES = [
  { key: 'gradient', title: 'A background', sub: 'Smooth gradient for a site, slide or wallpaper' },
  { key: 'palette', title: 'A color palette', sub: '5 colors that work together, with names' },
  { key: 'wallpaper', title: 'A live wallpaper', sub: 'Animated, sized for your phone or tablet' },
  { key: 'mesh', title: 'A soft blend', sub: 'Blurry mesh of colors, drag the blobs around' },
];
const GUIDE_MOODS = {
  calm: { title: 'Calm', hues: [[175, 235]], s: [30, 55], l: [58, 80] },
  bold: { title: 'Bold', hues: [[0, 360]], s: [80, 95], l: [45, 56], spread: 120 },
  sunset: { title: 'Sunset', hues: [[330, 400]], s: [72, 92], l: [52, 66] },
  ocean: { title: 'Ocean', hues: [[180, 235]], s: [60, 88], l: [28, 58] },
  forest: { title: 'Forest', hues: [[85, 160]], s: [32, 60], l: [24, 50] },
  neon: { title: 'Neon', hues: [[0, 360]], s: [95, 100], l: [52, 60], spread: 150 },
  pastel: { title: 'Pastel', hues: [[0, 360]], s: [60, 78], l: [80, 88], spread: 140 },
  mono: { title: 'Mono', hues: [[0, 360]], s: [8, 18], l: [18, 82], spread: 0 },
};
function moodColors(moodKey, n) {
  const m = GUIDE_MOODS[moodKey] || GUIDE_MOODS.bold;
  const [h0, h1] = m.hues[0];
  const r = (a, b) => a + Math.random() * (b - a);
  const base = r(h0, h1);
  const spread = m.spread ?? (h1 - h0);
  const out = Array.from({ length: n }, (_, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    const h = (m.spread != null ? base + (t - 0.5) * spread : h0 + t * (h1 - h0) + r(-8, 8)) % 360;
    const l = moodKey === 'mono' ? m.l[0] + t * (m.l[1] - m.l[0]) : r(m.l[0], m.l[1]);
    return hslToHex((h + 360) % 360, r(m.s[0], m.s[1]), l);
  });
  return out;
}
function applyMoodTo(studio, mood) {
  if (studio === 'gradient') {
    const cols = moodColors(mood, 3);
    gradientState.stops = cols.map((c, i) => ({ color: c, pos: Math.round((i / (cols.length - 1)) * 100) }));
    if (gradientState.type === 'linear') gradientState.angle = Math.round(100 + Math.random() * 60);
    syncGradientControlsFromState(); renderStopsList(); renderGradientPreview();
    pushRecentGenerated('gradient', buildGradientCss(gradientState), gradientState);
  } else if (studio === 'palette') {
    paletteState.count = 5;
    paletteState.colors = moodColors(mood, 5);
    paletteState.locked = paletteState.colors.map(() => false);
    paletteCountSlider.value = 5; paletteCountValue.textContent = '5';
    renderPaletteSwatches(); pushPaletteHistory();
  } else if (studio === 'mesh') {
    const cols = moodColors(mood, 5);
    meshState.points = randomMeshPoints(5, meshState.family).map((p, i) => ({ ...p, color: cols[i] }));
    meshState.baseColor = Math.random() < 0.5 ? mixHex(cols[0], '#000000', 0.55) : mixHex(cols[0], '#ffffff', 0.85);
    renderMeshBlobsList(); renderMeshPreview();
  } else if (studio === 'wallpaper') {
    const cols = moodColors(mood, 3);
    wallpaperState.colors = [wpBackgroundFor(wallpaperState.bgMode, hexToHsl(cols[0]).h), ...cols];
    wallpaperState.locked = wallpaperState.colors.map(() => false);
    renderWallpaperColorsList();
    refreshWallpaper();
  }
  if (typeof updateAuroraBackdrop === 'function') updateAuroraBackdrop();
}
const guideEl = {
  overlay: document.getElementById('guideOverlay'),
  step: document.getElementById('guideStep'),
  title: document.getElementById('guideTitle'),
  options: document.getElementById('guideOptions'),
  back: document.getElementById('btnGuideBack'),
  shuffle: document.getElementById('btnGuideShuffle'),
  done: document.getElementById('btnGuideDone'),
  skip: document.getElementById('btnGuideSkip'),
};
const guide = { step: 0, make: null, mood: null };
function renderGuide() {
  const g = guideEl;
  g.overlay.classList.toggle('result', guide.step === 2);
  g.overlay.querySelectorAll('.guide-progress i').forEach((bar, i) => bar.classList.toggle('done', i <= guide.step));
  g.step.textContent = `Step ${guide.step + 1} of 3`;
  g.back.hidden = guide.step === 0;
  g.shuffle.hidden = guide.step !== 2;
  g.done.hidden = guide.step !== 2;
  g.skip.hidden = guide.step === 2;
  g.options.innerHTML = '';
  g.options.className = 'guide-options';
  if (guide.step === 0) {
    g.title.textContent = 'What are you making?';
    GUIDE_MAKES.forEach(m => {
      const b = document.createElement('button');
      b.className = 'guide-option';
      const sample = m.key === 'palette'
        ? `linear-gradient(90deg, #ff6b9d 0 20%, #ffb02e 20% 40%, #22d3c5 40% 60%, #6d5dfc 60% 80%, #1c1830 80%)`
        : m.key === 'mesh' ? 'radial-gradient(circle at 25% 30%, #ff6b9d, transparent 55%), radial-gradient(circle at 75% 70%, #22d3c5, transparent 55%), #6d5dfc'
        : m.key === 'wallpaper' ? 'linear-gradient(160deg, #0f1020 20%, #6d5dfc 70%, #ff6b9d)' : 'linear-gradient(120deg, #6d5dfc, #ff6b9d)';
      b.innerHTML = `<i style="background:${sample}"></i><b>${m.title}</b><small>${m.sub}</small>`;
      b.addEventListener('click', () => { guide.make = m.key; guide.step = 1; setActiveTab(m.key); renderGuide(); });
      g.options.appendChild(b);
    });
  } else if (guide.step === 1) {
    g.title.textContent = 'Pick a mood';
    g.options.classList.add('moods');
    Object.entries(GUIDE_MOODS).forEach(([key, m]) => {
      const b = document.createElement('button');
      b.className = 'guide-option';
      const cols = moodColors(key, 3);
      b.innerHTML = `<i style="background:linear-gradient(120deg, ${cols.join(', ')})"></i><b>${m.title}</b>`;
      b.addEventListener('click', () => {
        guide.mood = key; guide.step = 2;
        applyMoodTo(guide.make, key);
        haptic(12);
        renderGuide();
      });
      g.options.appendChild(b);
    });
  } else {
    g.title.textContent = 'Here’s your first one';
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const tips = document.createElement('ul');
    tips.className = 'guide-tips';
    const items = [];
    items.push(touch ? '<b>Flick the preview</b> left for a new one, right to go back.' : '<b>Space</b> makes a new one, <b>⌘/Ctrl Z</b> goes back.');
    if (guide.make === 'palette') items.push(`<b>${touch ? 'Long-press' : 'Right-click'} a color</b> to copy, lock or start a gradient from it.`);
    else if (guide.make === 'wallpaper') items.push('<b>The phone icon on the preview</b> shows it on a device; Live/Static switches animation.');
    else items.push('<b>⇆ on the preview</b> compares with the version before; <b>the phone icon</b> shows it on a device.');
    items.push(touch ? '<b>Drag the grip</b> under the preview to make it bigger or smaller.' : '<b>⌘/Ctrl K</b> finds any action or theme by name.');
    tips.innerHTML = items.map(t => `<li>${t}</li>`).join('');
    g.options.className = '';
    g.options.appendChild(tips);
  }
}
function finishGuide() {
  guideEl.overlay.hidden = true;
  try { localStorage.setItem('gradii_onboarding_seen', '1'); } catch (e) { /* ignore */ }
}
function startGuidedFirstRun(force) {
  let seen = false;
  try { seen = localStorage.getItem('gradii_onboarding_seen') === '1'; } catch (e) { /* ignore */ }
  if (seen && !force) return false;
  // A shared link opens straight into someone's design — don't cover it.
  if (!force && new URLSearchParams(location.search).get('d')) return false;
  guide.step = 0; guide.make = null; guide.mood = null;
  guideEl.overlay.hidden = false;
  renderGuide();
  const first = guideEl.options.querySelector('button');
  if (first) first.focus({ preventScroll: true });
  return true;
}
guideEl.skip.addEventListener('click', finishGuide);
guideEl.done.addEventListener('click', () => { finishGuide(); showToast('Have fun'); });
guideEl.back.addEventListener('click', () => { guide.step = Math.max(0, guide.step - 1); renderGuide(); });
guideEl.shuffle.addEventListener('click', () => { applyMoodTo(guide.make, guide.mood); haptic(10); });
guideEl.overlay.addEventListener('click', (e) => { if (e.target === guideEl.overlay && guide.step < 2) finishGuide(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !guideEl.overlay.hidden) finishGuide(); });

/* ---- command palette: new entries ---- */
[
  { icon: '⇆', label: 'Compare with previous version', action: () => {
    const btn = document.querySelector(`.compare-btn[data-compare="${activeTab}"]`);
    if (btn) btn.click(); else showToast('Compare works in Gradient and Mesh');
  } },
  { icon: '▯', label: 'Show on a device (mockup)', action: () => {
    if (['gradient', 'mesh', 'wallpaper'].includes(activeTab)) openMockup(activeTab); else showToast('Mockups work in Gradient, Mesh and Wallpaper');
  } },
  { icon: '🎬', label: 'Save live wallpaper video', action: () => { setActiveTab('wallpaper'); exportWallpaperVideo(); } },
  { icon: '★', label: 'Save this wallpaper look', action: () => { setActiveTab('wallpaper'); document.getElementById('btnSaveWallpaperLook').click(); } },
  { icon: '🎲', label: 'Wallpaper: new colors only', action: () => { setActiveTab('wallpaper'); randomizeWallpaper('colors'); } },
  { icon: '🎲', label: 'Wallpaper: new layout only', action: () => { setActiveTab('wallpaper'); randomizeWallpaper('layout'); } },
  { icon: '✦', label: 'Guided start (3 steps)', action: () => startGuidedFirstRun(true) },
  { icon: '❓', label: 'Feature tour', action: () => startOnboardingTour(true) },
  { icon: '▤', label: 'New palette collection', action: () => { setActiveTab('palette'); setTimeout(() => { const add = document.querySelector('#collectionBar .collection-chip:last-child'); if (add) { add.scrollIntoView({ block: 'center' }); add.click(); } }, 250); } },
  { icon: '〰', label: 'Haptics: turn on / off', action: () => setHaptics(!hapticsOn) },
  ...['darkroom', 'paintchip', 'prism', 'specsheet', 'outline', 'aurora', 'bento', 'editorial', 'neon'].map(t => ({
    icon: '◐', label: `Theme: ${THEME_LABEL[t]}`, action: () => {
      if (!isThemeUnlocked(t)) { showToast(THEME_LABEL[t] + ' is a Pro theme — unlock for ₹39'); openProModal(); return; }
      applyTheme(t);
    },
  })),
].forEach(c => COMMANDS.push(c));
const replayIdx = COMMANDS.findIndex(c => c.label === 'Replay onboarding tour');
if (replayIdx >= 0) COMMANDS.splice(replayIdx, 1);
if (window.matchMedia('(hover: none)').matches) {
  const cmdBtn = document.getElementById('btnOpenCommandPalette');
  cmdBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
  cmdBtn.title = 'Search actions and themes';
  cmdBtn.setAttribute('aria-label', 'Search actions and themes');
}
applyVoice();


init();

/* ==========================================================================
   Glass: live artwork backdrop, pointer sheen, Chromium refraction
   --------------------------------------------------------------------------
   The ambient canvas is tiny (48×36) and CSS-scaled + blurred, so painting
   it is a handful of fills or one drawImage — cheap enough to follow a
   live wallpaper at ~10 fps. Only runs while the Glass theme is on and
   the page is visible.
   ========================================================================== */
const glassAmbient = document.getElementById('glassAmbient');
const glassFx = { last: 0, raf: 0, refractOn: false, maps: new Map() };
function isGlassTheme() { return document.documentElement.getAttribute('data-theme') === 'glass'; }
function glassPaintAmbient() {
  if (!glassAmbient) return;
  const ctx = glassAmbient.getContext('2d');
  const W = glassAmbient.width, H = glassAmbient.height;
  const colors = (typeof getActiveStudioColors === 'function' ? getActiveStudioColors() : []).filter(Boolean);
  let drewImage = false;
  try {
    if (activeTab === 'wallpaper') {
      const c = document.getElementById('wallpaperCanvas');
      if (c && c.width > 2) { ctx.drawImage(c, 0, 0, W, H); drewImage = true; }
    } else if (activeTab === 'image') {
      const img = document.getElementById('imagePreview');
      if (img && img.complete && img.naturalWidth) { ctx.drawImage(img, 0, 0, W, H); drewImage = true; }
    }
  } catch (e) { drewImage = false; }
  if (!drewImage) {
    if (activeTab === 'mesh' && typeof meshState !== 'undefined') {
      ctx.fillStyle = meshState.baseColor; ctx.fillRect(0, 0, W, H);
      meshState.points.forEach(p => {
        const r = Math.max(W, H) * (p.size || 50) / 100;
        const g = ctx.createRadialGradient(W * p.x / 100, H * p.y / 100, 0, W * p.x / 100, H * p.y / 100, r);
        g.addColorStop(0, p.color); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = p.opacity ?? 1; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      });
    } else if (activeTab === 'gradient' && typeof gradientState !== 'undefined') {
      const a = (gradientState.angle - 90) * Math.PI / 180;
      const cx = W / 2, cy = H / 2, L = Math.hypot(W, H) / 2;
      const g = gradientState.type === 'linear'
        ? ctx.createLinearGradient(cx - Math.cos(a) * L, cy - Math.sin(a) * L, cx + Math.cos(a) * L, cy + Math.sin(a) * L)
        : ctx.createRadialGradient(W * gradientState.posX / 100, H * gradientState.posY / 100, 0, W * gradientState.posX / 100, H * gradientState.posY / 100, L);
      [...gradientState.stops].sort((p, q) => p.pos - q.pos).forEach(s => g.addColorStop(Math.min(1, Math.max(0, s.pos / 100)), s.color));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    } else if (colors.length) {
      const g = ctx.createLinearGradient(0, 0, W, H);
      colors.forEach((c, i) => g.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, c));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  }
  const root = document.documentElement;
  const hex = colors.filter(c => /^#[0-9a-f]{6}$/i.test(c));
  if (hex.length) {
    /* the most colourful two drive the caustic edge glow */
    const sat = h => { const n = parseInt(h.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return Math.max(r, g, b) - Math.min(r, g, b); };
    const by = [...hex].sort((p, q) => sat(q) - sat(p));
    root.style.setProperty('--amb-1', by[0]);
    root.style.setProperty('--amb-2', by[1] || by[0]);
  }
}
function glassLoop(t) {
  glassFx.raf = 0;
  if (!isGlassTheme() || document.hidden) return;
  const live = activeTab === 'wallpaper' && typeof wallpaperState !== 'undefined' && wallpaperState.live !== false;
  if (t - glassFx.last > (live ? 100 : 400)) { glassFx.last = t; glassPaintAmbient(); }
  glassFx.raf = requestAnimationFrame(glassLoop);
}
function glassStart() {
  if (!glassFx.raf && isGlassTheme()) glassFx.raf = requestAnimationFrame(glassLoop);
  if (isGlassTheme()) { glassPaintAmbient(); glassRefreshRefraction(); }
}
document.addEventListener('visibilitychange', glassStart);
new MutationObserver(glassStart).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/* Specular sheen follows the pointer across whichever pane it is over. */
(function glassSheen() {
  let pending = null, frame = 0;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !isGlassTheme()) return;
    pending = e;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const pane = pending.target.closest && pending.target.closest('.control-card, .topbar, .dropdown-menu, .bottom-nav, .pro-modal, .guide-card, .palette-toolbar, .saved-section, .tool-tabs');
      if (!pane) return;
      const r = pane.getBoundingClientRect();
      pane.style.setProperty('--mx', ((pending.clientX - r.left) / r.width * 100).toFixed(1) + '%');
      pane.style.setProperty('--my', ((pending.clientY - r.top) / r.height * 100).toFixed(1) + '%');
    });
  }, { passive: true });
})();

/* Real refraction at the rim, Chromium only: Safari and Firefox accept
   backdrop-filter:url() but draw nothing, so this is opt-in by engine,
   never by @supports. One displacement map per element size. */
const GLASS_CAN_REFRACT = !!(navigator.userAgentData && navigator.userAgentData.brands &&
  navigator.userAgentData.brands.some(b => /Chromium/.test(b.brand))) && !prefersReducedMotionGlass();
function prefersReducedMotionGlass() {
  try { return matchMedia('(prefers-reduced-transparency: reduce)').matches; } catch (e) { return false; }
}
function glassDisplacementMap(w, h, r, bezel) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); const img = x.createImageData(w, h); const d = img.data;
  const sdf = (px, py) => {
    const qx = Math.abs(px - w / 2) - (w / 2 - r), qy = Math.abs(py - h / 2) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const inset = -sdf(px, py); let dx = 0, dy = 0;
      if (inset > 0 && inset < bezel) {
        const nx = sdf(px + 1, py) - sdf(px - 1, py), ny = sdf(px, py + 1) - sdf(px, py - 1);
        const len = Math.hypot(nx, ny) || 1; const t = 1 - inset / bezel;
        /* convex squircle profile: steepest right at the rim */
        const s = t * t * (3 - 2 * t);
        dx = -nx / len * s; dy = -ny / len * s;
      }
      const i = (py * w + px) * 4;
      d[i] = 128 + dx * 127; d[i + 1] = 128 + dy * 127; d[i + 2] = 128; d[i + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  return c.toDataURL();
}
function glassFilterFor(el) {
  const rect = el.getBoundingClientRect();
  const w = Math.round(rect.width), h = Math.round(rect.height);
  if (w < 8 || h < 8 || w * h > 900000) return null;
  const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
  const bezel = Math.min(28, Math.min(w, h) / 2.2);
  const key = w + 'x' + h + 'r' + Math.round(r);
  if (glassFx.maps.has(key)) return glassFx.maps.get(key);
  let svg = document.getElementById('glassFilters');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'glassFilters'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true'); svg.style.position = 'absolute';
    document.body.appendChild(svg);
  }
  const id = 'lg' + glassFx.maps.size;
  const NS = 'http://www.w3.org/2000/svg';
  const f = document.createElementNS(NS, 'filter');
  f.setAttribute('id', id); f.setAttribute('x', '0'); f.setAttribute('y', '0');
  f.setAttribute('width', w); f.setAttribute('height', h);
  f.setAttribute('filterUnits', 'userSpaceOnUse'); f.setAttribute('color-interpolation-filters', 'sRGB');
  const im = document.createElementNS(NS, 'feImage');
  im.setAttribute('href', glassDisplacementMap(w, h, r, bezel)); im.setAttribute('x', '0'); im.setAttribute('y', '0');
  im.setAttribute('width', w); im.setAttribute('height', h); im.setAttribute('preserveAspectRatio', 'none'); im.setAttribute('result', 'map');
  const dm = document.createElementNS(NS, 'feDisplacementMap');
  dm.setAttribute('in', 'SourceGraphic'); dm.setAttribute('in2', 'map');
  dm.setAttribute('scale', String(Math.round(Math.min(70, bezel * 2.2))));
  dm.setAttribute('xChannelSelector', 'R'); dm.setAttribute('yChannelSelector', 'G');
  f.appendChild(im); f.appendChild(dm); svg.appendChild(f);
  const v = `url(#${id})`;
  glassFx.maps.set(key, v);
  return v;
}
const GLASS_REFRACT_SEL = '.topbar, .bottom-nav, .tabs, .fullscreen-btn, .tool-tabs';
let glassRefractTimer = 0;
function glassRefreshRefraction() {
  if (!GLASS_CAN_REFRACT) return;
  clearTimeout(glassRefractTimer);
  glassRefractTimer = setTimeout(() => {
    const on = isGlassTheme();
    document.querySelectorAll(GLASS_REFRACT_SEL).forEach(el => {
      if (!on || !el.offsetParent && getComputedStyle(el).position !== 'fixed') { el.classList.remove('lg-refract'); return; }
      const v = glassFilterFor(el);
      if (v) { el.style.setProperty('--lg-filter', v); el.classList.add('lg-refract'); }
    });
  }, 160);
}
window.addEventListener('resize', glassRefreshRefraction, { passive: true });
document.addEventListener('click', (e) => { if (e.target.closest('[data-tab], .tool-tab')) glassRefreshRefraction(); }, { passive: true });
glassStart();

/* ==========================================================================
   Tool tabs: each studio's settings split into a few named tools
   --------------------------------------------------------------------------
   Built at startup from the existing cards (ids untouched), matched by the
   card's own heading. Switching uses a .tool-off class, never `hidden`,
   because several cards already toggle `hidden` themselves. The export
   block moves into the "Save" tool so the stage column is just the art.
   ========================================================================== */
const TOOL_TABS = {
  wallpaper: {
    tools: [['style', 'Style'], ['colors', 'Colors'], ['adjust', 'Adjust'], ['effects', 'Effects'], ['motion', 'Motion'], ['save', 'Save']],
    match: [[/^style/i, 'style'], [/^looks/i, 'style'], [/^adjust/i, 'adjust'], [/^phone screen/i, 'adjust'], [/^colors/i, 'colors'],
      [/^layer a second/i, 'effects'], [/^touch/i, 'motion'], [/^more exports/i, 'save']],
  },
  gradient: {
    tools: [['colors', 'Colors'], ['shape', 'Shape'], ['effects', 'Effects'], ['library', 'Library'], ['save', 'Save']],
    match: [[/^smoother/i, 'colors'], [/^temperature/i, 'colors'], [/^color stops/i, 'colors'], [/^repeat/i, 'shape'], [/^type/i, 'shape'],
      [/^angle/i, 'shape'], [/^shape/i, 'shape'], [/^center/i, 'shape'], [/^more options/i, 'library'], [/^saved/i, 'library'], [/^crossfade/i, 'library']],
  },
  mesh: {
    tools: [['blobs', 'Blobs'], ['layout', 'Layout'], ['effects', 'Effects'], ['save', 'Save']],
    match: [[/^base color/i, 'blobs'], [/^blobs/i, 'blobs'], [/^layout/i, 'layout'], [/^more options/i, 'layout']],
  },
};
function toolCardHeading(card) {
  const lab = card.querySelector('.control-label, summary');
  return lab ? lab.textContent.replace(/\s+/g, ' ').trim() : '';
}
function setTool(studio, tool, opts) {
  const panel = document.getElementById('panel-' + studio);
  if (!panel) return;
  const col = panel.querySelector('.controls-col');
  col.querySelectorAll(':scope > [data-tool]').forEach(c => c.classList.toggle('tool-off', c.dataset.tool !== tool));
  col.querySelectorAll('.tool-tab').forEach(b => {
    const on = b.dataset.toolName === tool;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
  col.dataset.activeTool = tool;
  try { localStorage.setItem('gradii_tool_' + studio, tool); } catch (e) { /* ignore */ }
  if (!(opts && opts.quiet)) {
    if (typeof glassRefreshRefraction === 'function') glassRefreshRefraction();
    /* the wallpaper canvas and effect thumbs re-measure on visibility */
    window.dispatchEvent(new Event('resize'));
  }
}
/* Anything that needs a control on another tool (a command, a deep link)
   can call revealTool(el) first. */
function revealTool(el) {
  const card = el && el.closest('.controls-col > [data-tool]');
  if (!card || !card.classList.contains('tool-off')) return;
  const studio = card.closest('.panel').id.replace('panel-', '');
  setTool(studio, card.dataset.tool);
}
(function buildToolTabs() {
  Object.entries(TOOL_TABS).forEach(([studio, def]) => {
    const panel = document.getElementById('panel-' + studio);
    const col = panel && panel.querySelector('.controls-col');
    if (!col) return;
    const exp = panel.querySelector('.preview-col .export-block');
    if (exp) { exp.dataset.tool = 'save'; exp.classList.add('tool-card'); col.appendChild(exp); }
    [...col.children].forEach(card => {
      if (card.dataset.tool) return;
      if (card.classList.contains('fx-card')) { card.dataset.tool = 'effects'; return; }
      const h = toolCardHeading(card);
      const hit = def.match.find(([re]) => re.test(h));
      card.dataset.tool = hit ? hit[1] : def.tools[0][0];
    });
    const bar = document.createElement('div');
    bar.className = 'tool-tabs';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', 'Tools');
    def.tools.forEach(([id, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tool-tab'; b.dataset.toolName = id;
      b.setAttribute('role', 'tab'); b.textContent = label;
      b.addEventListener('click', () => setTool(studio, id));
      bar.appendChild(b);
    });
    bar.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const tabs = [...bar.querySelectorAll('.tool-tab')];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault(); e.stopPropagation();
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      n.focus(); n.click();
    });
    col.prepend(bar);
    let saved = null;
    try { saved = localStorage.getItem('gradii_tool_' + studio); } catch (e) { /* ignore */ }
    setTool(studio, def.tools.some(([id]) => id === saved) ? saved : def.tools[0][0], { quiet: true });
  });
})();
