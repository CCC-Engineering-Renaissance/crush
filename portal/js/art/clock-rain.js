// The clock panel's art on Home (views/bull-art.js, ClockArt). Each kind of work has its own scene
// (art/clock-themes.js: rain for meetings, circuits for wiring, a blueprint for CAD…), and switching
// activities cross-fades from one to the next. When someone clocks in, the club's bull logo pops up
// in the bottom-right corner in the scene's colours, drawn so large that only its top-left quarter
// fits in the panel. No framework: give it a box, a canvas and options.
//
//   const art = createClockArt(box, canvas, { reduce, paused, on, theme })
//   art.setTheme(key)      cross-fades to another scene (instantly when nothing's moving)
//   art.setClockedIn(on)   pops the logo up (or dissolves it) when the scene is moving, else just shows it
//   art.setPaused(paused)  freezes everything where it is
//   art.destroy()
//
// Nothing moves under prefers-reduced-motion (one still frame), while paused, while the tab is hidden
// or while the panel is off screen.
import BULL from './bull-map.js';
import { sampleLogo } from './engine.js';
import { THEMES, rgba } from './clock-themes.js';

const MONO = '"DM Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const FONT_PX = 11;
const LINE_PX = 13;
const FPS = 60;
const FADE = 0.8; // seconds to cross-fade between scenes, the same as the panel's colour in app.css
const SPARK = '01#%@*+=<>/\\|&$';
const RAMP = ' .:-=+*#%@';
const POP = 1.15; // seconds for the logo to pop up and settle
const GO = 0.6;   // seconds for it to dissolve at clock-out

const pick = (s) => s[(Math.random() * s.length) | 0];
// Overshoots a little, then settles: the "pop"
const back = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2; };

export function createClockArt(box, canvas, { reduce = false, paused = false, on = false, theme = 'general' } = {}) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, cw = 7, cols = 0, rows = 0;
  let world = null;
  let key = THEMES[theme] ? theme : 'general';
  let scene = null, old = null, fadeFrom = 0;
  let cells = [], mask = null, caches = new Map(), logoStale = false;
  let state = on ? 'on' : 'off'; // off | popping | on | leaving
  let wantOn = on, t0 = 0;
  let visible = true, running = false, raf = 0, last = 0, destroyed = false;
  const now = () => performance.now() / 1000;

  // A scene starts a few seconds in, so bubbles and sparks are already everywhere
  function makeScene(k) {
    const s = THEMES[k].scene(world);
    for (let i = 0; i < 60; i++) s.step(0.05);
    return s;
  }

  function measure() {
    const oldW = W, oldH = H;
    const r = box.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${FONT_PX}px ${MONO}`;
    ctx.textBaseline = 'top';
    cw = ctx.measureText('M').width || 7;
    cols = Math.ceil(W / cw);
    rows = Math.ceil(H / LINE_PX);
    world = { W, H, cw, lh: LINE_PX, cols, rows, dpr, font: ctx.font };
    scene = makeScene(key);
    old = null;
    // Clocking out makes the panel taller mid-dissolve: keep the leaving logo on the corner as it moves
    if (state === 'leaving' && cells.length) {
      for (const c of cells) { c.px += W - oldW; c.py += H - oldH; }
      logoStale = true;
    } else buildLogo();
  }

  // The logo's centre sits on the panel's bottom-right corner, so its top-left quarter shows.
  function buildLogo() {
    const aspect = BULL.w / BULL.h;
    const lh = Math.min((W * 0.95) / aspect, H * 1.7);
    const lw = lh * aspect;
    const lcols = Math.max(8, Math.round(lw / cw)), lrows = Math.max(6, Math.round(lh / LINE_PX));
    const { ch, cl } = sampleLogo(BULL, lcols, lrows);
    const gx0 = Math.round((W - lw / 2) / cw), gy0 = Math.round((H - lh / 2) / LINE_PX);
    const far = Math.hypot(lw / 2, lh / 2);
    cells = [];
    for (let y = 0; y < lrows; y++) {
      for (let x = 0; x < lcols; x++) {
        const k = ch[y * lcols + x];
        if (!k) continue;
        const gx = gx0 + x, gy = gy0 + y;
        if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) continue;
        const px = gx * cw, py = gy * LINE_PX;
        // r: when this character appears, 0 at the corner and later further out, a little ragged
        const r = Math.min(1, Math.hypot(W - px, H - py) / far) * 0.72 + Math.random() * 0.12;
        cells.push({ px, py, c: RAMP[k], k: cl[y * lcols + x], r, s: pick(SPARK) });
      }
    }
    // The logo's shape, to clear the scene out from under it once it has settled
    mask = document.createElement('canvas');
    mask.width = canvas.width;
    mask.height = canvas.height;
    const m = mask.getContext('2d');
    m.setTransform(dpr, 0, 0, dpr, 0, 0);
    m.fillStyle = '#000';
    for (const c of cells) m.fillRect(c.px - 1, c.py, cw + 2, LINE_PX);
    caches = new Map();
  }

  // The settled logo in one theme's colours, drawn once
  function logoImage(k) {
    let img = caches.get(k);
    if (img) return img;
    img = document.createElement('canvas');
    img.width = canvas.width;
    img.height = canvas.height;
    const c2 = img.getContext('2d');
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2.font = ctx.font;
    c2.textBaseline = 'top';
    const pal = THEMES[k].logo;
    for (const c of cells) { const v = pal[c.k] || pal[3]; c2.fillStyle = rgba(v, v[3]); c2.fillText(c.c, c.px, c.py); }
    caches.set(k, img);
    return img;
  }
  const colorOf = (c) => { const v = THEMES[key].logo[c.k] || THEMES[key].logo[3]; return rgba(v, v[3]); };

  function drawLogo(t) {
    if (state === 'off' || !cells.length) return;
    const th = THEMES[key];
    if (state === 'on') {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(logoImage(key), 0, 0);
      ctx.restore();
      return;
    }
    if (state === 'popping') {
      const p = (t - t0) / POP;
      if (p >= 1) { state = 'on'; drawLogo(t); return; }
      // A soft flash from the corner, then the logo grows out of it while its characters resolve
      if (p < 0.45) {
        const g = ctx.createRadialGradient(W, H, 0, W, H, Math.max(W, H) * 0.55);
        g.addColorStop(0, rgba(th.glow, 0.32 * (1 - p / 0.45)));
        g.addColorStop(1, rgba(th.glow, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      const s = 0.5 + 0.5 * back(Math.min(1, p / 0.62));
      ctx.save();
      ctx.translate(W, H); ctx.scale(s, s); ctx.translate(-W, -H);
      for (const c of cells) {
        const q = (p - c.r * 0.82) / 0.16;
        if (q < 0) continue;
        if (q < 1) {
          if (Math.random() < 0.35) c.s = pick(SPARK);
          ctx.fillStyle = rgba(th.hot, 0.95 - 0.35 * q);
          ctx.fillText(c.s, c.px, c.py);
        } else {
          ctx.fillStyle = colorOf(c);
          ctx.fillText(c.c, c.px, c.py);
        }
      }
      ctx.restore();
      return;
    }
    // leaving: the far edge goes first, scrambling as it goes, back into the corner
    const p = (t - t0) / GO;
    if (p >= 1) { state = 'off'; return; }
    for (const c of cells) {
      const q = (1 - p) - c.r * 0.9;
      if (q <= 0) continue;
      if (q < 0.15) { ctx.fillStyle = rgba(th.hot, (q / 0.15) * 0.8); ctx.fillText(pick(SPARK), c.px, c.py); }
      else { ctx.fillStyle = colorOf(c); ctx.fillText(c.c, c.px, c.py); }
    }
  }

  function draw(t, dt) {
    ctx.clearRect(0, 0, W, H);
    if (dt) { scene.step(dt); if (old) old.step(dt); }
    let mix = 1;
    if (old) {
      mix = Math.min(1, (t - fadeFrom) / FADE);
      if (mix >= 1) old = null;
      else old.draw(ctx, 1 - mix);
    }
    scene.draw(ctx, mix);
    drawLogo(t);
  }

  // One still frame: the scene where it is and the logo settled (or gone)
  function still() {
    if (state === 'popping') state = 'on';
    if (state === 'leaving') state = 'off';
    old = null;
    draw(now(), 0);
  }

  function frame(ms) {
    raf = 0;
    if (!running) return;
    const t = ms / 1000;
    if (last && t - last < 1 / FPS - 0.002) { raf = requestAnimationFrame(frame); return; }
    const dt = last ? Math.min(0.1, t - last) : 0;
    last = t;
    draw(t, dt);
    raf = requestAnimationFrame(frame);
  }

  function update() {
    const go = !destroyed && !reduce && !paused && visible && !document.hidden;
    if (go && !running) { running = true; last = 0; raf = requestAnimationFrame(frame); }
    else if (!go && running) { running = false; cancelAnimationFrame(raf); raf = 0; if (!destroyed) still(); }
  }

  let resizing = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(() => { measure(); if (!running) still(); });
  });
  const io = new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting); update(); });
  const onVis = () => update();
  measure();
  still();
  ro.observe(box);
  io.observe(box);
  document.addEventListener('visibilitychange', onVis);
  // DM Mono may arrive after the first frame and change the character width
  document.fonts?.ready?.then(() => { if (!destroyed) { measure(); if (!running) still(); } });
  update();

  return {
    setTheme(next) {
      if (!THEMES[next] || next === key) return;
      if (running) { old = scene; fadeFrom = now(); }
      key = next;
      scene = makeScene(key);
      if (!running) still();
    },
    setClockedIn(next) {
      if (next === wantOn) return;
      wantOn = next;
      if (next && logoStale) { buildLogo(); logoStale = false; }
      t0 = now();
      if (next) state = running ? 'popping' : 'on';
      else state = running && state !== 'off' ? 'leaving' : 'off';
      if (!running) still();
    },
    setPaused(p) { paused = p; update(); },
    destroy() {
      destroyed = true;
      running = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(resizing);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}
