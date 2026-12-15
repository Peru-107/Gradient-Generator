# Gradii — working notes

Vanilla HTML/CSS/JS (no build step, no framework), packaged as an Android
APK via Capacitor. `index.html` / `style.css` / `app.js` / `animations.js`
are the whole app. `Gradii.apk` at the repo root is a committed binary
asset so GitHub Pages serves it at a stable download URL — don't edit it
by hand, always rebuild via the Capacitor Android project.

## UI/CSS principles — grounded in the spec and real incidents

Each of these caused a real, shipped bug in this repo. Each is also a
named, documented phenomenon elsewhere — not a one-off — so the fix is a
rule to follow going forward, not a patch to remember.

### Stacking contexts and z-index

**The rule** (MDN, [Stacking context](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Positioned_layout/Stacking_context) · [z-index](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/z-index)):
`z-index` only has effect on a *positioned* element (`position` other
than `static`), and a laundry list of other properties create a new
stacking context even without any `z-index` at all — most relevantly
for animation-heavy UI: **any `transform` value other than `none`**,
`opacity < 1`, `filter`, `backdrop-filter`, `will-change`, `isolation:
isolate`. Once a container creates a stacking context, a child's
`z-index: 9999` inside it can only win *within that container* — it can
no longer out-rank unrelated elements elsewhere on the page, no matter
how high the number.

**What actually happened here:** the theme picker dropdown (`z-index:
20`, correctly positioned) rendered invisibly behind the gradient
preview. The real cause: a GSAP intro-reveal tween left an identity
transform (`matrix(1, 0, 0, 1, 0, 0)`) on an ancestor of the dropdown —
mathematically a no-op, but *any* non-`none` transform value creates a
stacking context regardless of what it actually does. That trapped the
dropdown's z-index inside a context it could no longer escape.

**The fix, and the rule going forward:** don't try to out-number your
way past a broken stacking context. Give the actual *chrome* container
(here, `.topbar`) its own `position: relative` + a real z-index (`50`)
above the studio content, so overlays anchored inside it always win
regardless of what any descendant's animation library does to its own
transform. When debugging "z-index isn't working," check every ancestor
for these properties before adding more z-index — a higher number never
fixes a broken stacking context.

### `hidden` attribute vs. a class rule setting `display`

A component that toggles visibility with the native `hidden` attribute,
and *also* has a class rule setting `display: flex`/`block`/etc. for
its shown state, stays visible even while `hidden` is set — at equal
specificity the *author* stylesheet always beats the browser's own
built-in `[hidden] { display: none }` rule (a plain fact of the
cascade, not a bug in any one component). This bit the contrast
checker's result row and the Brand Kit swatch strip. Fixed globally
with `[hidden] { display: none !important; }` near the top of
`style.css` — that covers every future `hidden`-toggled element
automatically; don't remove it, and don't re-solve this per component.

### Theme-scoped overrides and specificity

The same *class* of cascade mistake happened twice — `.orb-live` vs.
`[data-theme="aurora"] .orb`, and the `hidden` issue above — a broader
rule accidentally beat a narrower one because it had more selector
parts. When a theme-scoped override should NOT apply to some element
that otherwise matches a broader selector, use `:not(.the-exception)`
on the broad rule rather than adding a second rule and hoping source
order saves you. Verify by actually computing specificity — (inline,
IDs, classes/attrs/pseudo-classes, elements) — not by eyeballing which
selector "looks" more specific.

### Grid blowout: content can force a grid track wider than intended

**The phenomenon** (documented as "grid blowout" — [CSS-Tricks](https://css-tricks.com/preventing-a-grid-blowout/), [MDN `minmax()`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/minmax)):
a `1fr` grid track's default minimum size is `auto`, not `0` — meaning
a track won't shrink below its content's min-content size even when
`1fr` implies it should share space evenly. One oversized child (long
text, a wide control) silently blows the whole track past its fair
share. **The fix**: `grid-template-columns: minmax(0, 1fr) minmax(0,
1fr)` instead of bare `1fr 1fr` whenever a grid track must actually
respect its share of the available width. Already applied in this repo
for the (now-removed) bento grid; keep doing this by default for any
new CSS Grid layout, not just when a bug shows up.

### Don't apply a layout change uniformly without checking every control fits it

The (now-removed) Aurora Bento mobile layout put every `.control-card`
into a 2-column grid, but multi-button segmented controls (Linear/
Radial/Conic) and sliders with a value label were designed for full
width and clipped/crushed at ~174px. Before narrowing an existing
control's container, check what it actually needs — a segmented
control with 3+ options, anything with a long inline label, and stop/
color-list rows are usually full-width-only. Default to full width;
only narrow controls that are visibly compact (a single toggle switch,
a short label + small input). This is also why the mobile Aurora bento
grid was simplified back to a single column entirely — the visual
density wasn't worth re-litigating this check for every control type
every time a new one is added.

### Color: WCAG contrast math, and OKLCH gamut mapping

**Contrast ratio is exact, not a vibe** ([WCAG 2.1 SC 1.4.3](https://www.w3.org/TR/WCAG21/#contrast-minimum)):
normal text needs **4.5:1**, large text (≥18pt / ≥14pt bold) needs
**3:1**, computed via relative luminance = `0.2126·R + 0.7152·G +
0.0722·B` on linearized channels. For many colorful, medium-lightness
backgrounds, only near-black or near-white text actually clears 4.5:1
— that's correct math, not a bug to "fix" by loosening the target.

**What looked like a bug but wasn't (quite):** the Text Contrast Checker's
auto-fix appeared to only ever produce white or black regardless of the
text color you started from. The contrast math was right; the color
*rendering* wasn't. Converting an out-of-gamut OKLCH color to sRGB by
clamping each RGB channel independently — what `oklchToHex` alone does
— distorts the hue unpredictably as lightness drops, because different
channels clip at different points. A saturated yellow walked dark
enough to hit 4.5:1 came out `#391000` (a random reddish near-black)
instead of a recognizable dark gold. This is a **known, spec-relevant
gap**: the CSS Color 4 spec [requires](https://www.w3.org/TR/css-color-4/#css-gamut-mapping)
browsers to gamut-map OKLCH by reducing chroma (preserving lightness
and hue), but Chrome and Safari's native `oklch()` still use the faster,
lossier clip-each-channel method as of this writing ([Evil Martians,
OKLCH in CSS](https://evilmartians.com/chronicles/oklch-in-css-why-quit-rgb-hsl#gamut-correction)).
The fix at the time was a binary-search-chroma helper (`oklchToHexInGamut`)
that never touched L or H — but the Text Contrast Checker feature itself
was later removed as unwanted UI complexity, and that helper went with
it since it had no other caller. **The rule going forward, if OKLCH
gamut mapping is needed again:** never hex-convert an OKLCH color that
might be out of gamut by clamping each RGB channel independently —
reduce chroma only (never L or H) until it's in-gamut, then convert.
This matters anywhere a computed L/C/H triple might be pushed toward
the lightness extremes (dark/light theme variants of a user color,
any future contrast/accessibility tooling, etc.) — re-implement the
binary-search-chroma approach rather than reaching for plain
`oklchToHex` on an unchecked triple.

### Motion and `prefers-reduced-motion`

Every animation in this repo already checks `prefersReducedMotion`
(`window.matchMedia('(prefers-reduced-motion: reduce)').matches`,
captured once in `animations.js`) before running — keep doing that for
any new animation, it's a real accessibility requirement, not a nicety
([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion),
[web.dev](https://web.dev/articles/prefers-reduced-motion)): motion can
trigger vestibular disorders in some users, and the media query is how
they've told the OS they want it minimized. Beyond correctness: a
stagger/reveal animation on something the user needs to interact with
*immediately* (a dropdown menu they just opened, expecting to tap an
option) adds latency without benefit — reserve staggered reveals for
content being scanned/read (grids, swatch lists), not for controls
someone is about to act on right away. A 6-item dropdown menu with a
~600ms stagger to fully settle was reverted for exactly this reason.

## Testing this repo

No test framework — verify manually with Playwright against a local
static server (`python3 -m http.server` in the repo root), headless
Chromium at `/opt/pw-browsers/chromium`.

`document.documentElement.scrollWidth` staying equal to the viewport
only catches horizontal *page* overflow — it says nothing about content
clipping *inside* a narrow grid cell, an element rendering invisibly
behind another due to a stacking-context bug, or a color computation
being technically-correct-but-ugly. So beyond that overflow check
(across all 5 tabs, mobile ~390px and desktop, every theme), also:
check individual component widths against their actual rendered column
width; use `document.elementFromPoint()` or an actual Playwright click
(not just "the event listener ran") to confirm an element is genuinely
reachable, not just present in the DOM with correct computed `display`;
and when a visual bug is reported, get a real screenshot or numeric
readout before proposing a fix — reasoning about CSS cascade/stacking
from memory is exactly how the bugs above shipped in the first place.

## Android build

Capacitor project lives outside this repo (scratchpad, gitignored by
convention), but its hand-written native pieces are mirrored in
`android-native/` — `MainActivity.java` (plugin registration),
`WallpaperSetterPlugin.java`, `DeviceSaverPlugin.java` (saves exports
straight into Pictures/Movies/Download › Gradii via MediaStore, so
"Download" never falls back to the Share sheet) and `AndroidManifest.xml`
(VIBRATE for haptics, WRITE_EXTERNAL_STORAGE capped at SDK 28). When
recreating the Capacitor project, copy these into
`android/app/src/main/` first. To rebuild the APK: copy `index.html`/`style.css`/`app.js`/
`animations.js` into that project's `www/`, `npx cap sync android`,
`./gradlew assembleDebug --no-daemon --max-workers=1` (max-workers=1
avoids Maven Central 429 rate-limiting), then `apksigner verify
--print-certs` before shipping. Copy the resulting APK back to
`Gradii.apk` at the repo root.

## Randomness

`Math.random` is replaced at the top of `app.js` by an sfc32 generator
seeded from `crypto.getRandomValues` — the Android WebView was repeating
the same sequence on every cold start (same colors every launch). Keep
new random code on `Math.random`; it's already covered.

## Canvas effects must work in Safari (iPad/iPhone)

`CanvasRenderingContext2D.filter` (`ctx.filter = 'blur(...)'`) is ignored
by Safari, which is why blurs/glows used to be wrong on iPad. Shared
effects (`wpBlurred`, `wpGlow`, `wpGrain`, glass: `wpGlassPanes`,
`wpFlutedGlass`, `wpLiquidDrops`, `wpPrismBeams`) blur by downscale +
upscale through reusable offscreen buffers (`wpBuf`) instead. Don't add
new `ctx.filter` uses. Also clamp `drawImage` source rects to the image
(`wpDrawSub`) — older Safari draws nothing when a source rect overhangs.
A near-transparent fill casts a near-invisible shadow: to shadow a glass
shape, fill it opaque with the shadow on, then repaint its inside.

## Wallpaper styles and the live-wallpaper video

Styles live in the `WP_STYLES` registry: each is a pure function of
`(ctx, w, h, T, colors, p, rnd)` — `T` is seconds × speed, `p` the 0–1
knobs, `rnd` a hash seeded by the layout seed — so any frame can be
re-rendered at any size and time. `colors[0]` is always the background;
glowing styles blend with `wpGlowOp(bg)` (screen on dark, multiply on
light) so they don't wash out on light backgrounds.

The "Live" export is a video, not an HTML file. Preferred path: WebCodecs
`VideoEncoder` + `mp4-muxer` (jsDelivr, loaded on first use), rendering
each frame at an exact 1/30 s step — smooth on any device. Fallback:
`MediaRecorder` in real time (the capture canvas must be in the
document, or Chromium only records the first frame). The loop is always
seamless: the last stretch crossfades into frames from just before t=0,
so the final frame leads straight into the first. Headless test Chromium
has no H.264 encoder; the code falls back to VP9-in-MP4 there, and the
service worker must be blocked (`serviceWorkers: 'block'`) for Playwright
`page.route` to intercept the muxer script.

## Movable objects and the Effects panel

Panes, bubbles, orbs, color blobs, ink clouds, bokeh and sparkles are
"objects" (`WP_OBJ_KINDS`, `wpGenObjects`). Styles and effects draw them
through `wpObjects(env, kind, n, size)`: the seeded default layout unless
`wallpaperState.objects[kind]` holds an edited list. The editor (✥ on the
wallpaper preview) materializes the kinds on screen, then edits that list;
`pin` stops an object drifting (`wpObjAt`). Layout shuffles reset
`objects` to null. While editing, `wpFreezeObjects` draws everything on its
anchor so the outlines line up. The editor toolbar and add menu live at
body level (a transformed or backdrop-filtered ancestor breaks
`position: fixed`), docked above the tab bar on phones.

Effects for all three studios come from one list, `FX_CHIPS`, rendered as
chips by `syncFxPanel(studio)`; state is `gradientState.fx`,
`meshState.fx` and `wallpaperState.effects`, all shaped like
`WP_FX_DEFAULT`, applied by `wpApplyEffects(ctx, w, h, fx, t, env)`.

## GPU engine (WebGL) — shader styles and post effects

One shared WebGL 1 context (`wpGL()`, state in `WPGL`) renders into an
offscreen canvas that is copied onto the normal 2D canvases, so shader
styles and GPU effects go through the same preview / PNG / video pipeline
as everything else. GLSL ES 1.0 only (Safari). Rules:
- Shader styles are `draw: wpGLStyle('<look>')` entries in `WP_STYLES`
  (category `shader`, shown as "Signature"); the fragment bodies live in
  `WPGL_LOOKS` and get `WPGL_HEAD` (simplex `snoise`, `fbm`, `pal`/`palAll`
  palette helpers, `u_p`/`u_q` knobs) prepended.
- Post effects (`fx.stylize`, `fx.tone`, `fx.chroma`) run in `wpGLPost`,
  called from `wpApplyEffects` after textures and before vignette/grain.
- The GL canvas only ever grows; each draw uses a W×H viewport and
  `wpGLBlit` copies that bottom-left rectangle out. Don't resize it per
  draw — thumbnails, paywall cards and the preview all share it per frame.
- Never name a GLSL variable after a built-in (`dot`, `length`…): it
  shadows the function and the shader fails to compile.
- Without WebGL (or after context loss) shader styles fall back to
  `wpColorField` and post effects are skipped — keep it that way.
- Headless test Chromium needs `--use-gl=swiftshader --enable-webgl
  --ignore-gpu-blocklist --enable-unsafe-swiftshader`; frame times there
  are CPU-bound and say nothing about real devices.

The wallpaper photo base (`wpPhoto`, style `photo`) is memory-only: never
put it in links or storage; `normalizeWallpaperState` drops back to
`glMolten` when a restored state points at `photo` with no photo loaded.

When inserting CSS with a script, anchor on a unique full line —
`.toast {` also matches inside `[data-theme="outline"] .toast {`, which
once broke the whole Outline theme.

### Layers, touch reactions, code export, Design, Ideas

- New effect layers (`wpLightRays`, `wpParticles`, `wpPatternOverlay`,
  `wpTextOverlay`, wave displacement in the GL post shader) are all
  pure functions of seed and time, like the styles. `FX_CHIPS` entries
  carry a `group` (light / surface / look / add) that `syncFxPanel`
  uses for its rows.
- `wpLerpColor` and `wpPaletteAt` return `rgb()` strings, not hex.
  `wpHexToRgba` only parses hex and silently turns anything else into
  black — build a hex yourself before passing a blended color to it.
- Touch reactions (`WPGL_TOUCH`, `drawWallpaperTouch`) are preview-only
  and never reach PNG/video exports.
- Get code (`wpCodeFor`) only emits live HTML/React for Signature
  (shader) styles; everything else gets a CSS approximation.
- Design (`composeRender`) draws the background at canvas pixels, then
  scales to template units (`COMPOSE_TEMPLATES`) for the text, so the
  preview and the full-size PNG lay out identically. Text color and
  button contrast come from sampling what is actually under the text.
- Ideas (`IDEAS`) render with `ideaState`, which deliberately skips
  `normalizeWallpaperState` so Pro looks still preview for free users;
  `applyIdea` is where the Pro check happens.
- Full-screen overlays: `.fullscreen-overlay` sets a black background
  and centering, so overlay-specific rules must out-rank it
  (`.fullscreen-overlay.ideas-overlay`) or come after it. Design and
  Ideas sit at z-index 1100, the paywall (`#proOverlay`) at 1200 and
  toasts at 1300 — anything that can open from inside an overlay must
  sit above it. Studio keyboard shortcuts are ignored while one is open.
- A grid of cards with `overflow: hidden` can collapse its rows to
  nothing in a fixed-height scroller (a scroll container's automatic
  minimum size is 0). Use `grid-auto-rows: max-content`, and clip inside
  the card instead of on it.

### Glass/Console shell, tool tabs, new effects, devices

- Glass (`data-theme="glass"`) is the default look, Console the second.
  Glass panes take their color from `#glassAmbient` (a tiny blurred
  copy of the current artwork) through `--amb-1/--amb-2`. Real
  refraction (`backdrop-filter: url(#…)`) is Chromium-only, so it's
  gated on `GLASS_CAN_REFRACT`. Never on `@supports`, which lies in
  Safari.
- Studio controls are split into tool tabs (`TOOL_TABS`,
  `buildToolTabs`, `setTool`). A card belongs to a tab via `data-tool`,
  and hidden cards use `.tool-off`.
- The GPU post shader samples through `src()`. The chain is: film
  weave → distort (`warpUV`) → blur taps → `srcSheet` (glass sheet) →
  `srcBase` (waves + chromatic). Bloom is added after that, and film
  dust/scratches at the very end. Loop counts are constant (GLSL ES 1.0).
- ASCII lives in the Stylize chip (labelled "ASCII & stylize"). The
  shader's invert/contrast math is mirrored in `fxAsciiGrid` so that
  Copy/Save .txt matches what's on screen.
- Ideas categories come from `ideaTags()` (worked out from the style,
  effects and background lightness), not from hand tags. Saved looks
  are stored in `gradii_idea_faves`.
- Device frames come from one place: `DEVICE_KINDS`, `deviceFit`,
  `deviceScreen` and `deviceDraw`. Both the mockup and Design use them.
  Add a new device there, not inline.
