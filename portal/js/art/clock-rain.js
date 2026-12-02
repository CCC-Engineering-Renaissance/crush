// The clock panel's art on Home (views/bull-art.js, ClockArt): ASCII characters falling like rain,
// and when someone clocks in, the club's bull logo pops up in the bottom-right corner, drawn so large
// that only its top-left quarter fits in the panel. No framework: give it a box, a canvas and options.
//
//   const art = createClockArt(box, canvas, { reduce, paused, on })
//   art.setClockedIn(on)   pops the logo up (or dissolves it) when the rain is moving, else just shows it
//   art.setPaused(paused)  freezes everything where it is
//   art.destroy()
//
// Nothing moves under prefers-reduced-motion (one still frame), while paused, while the tab is hidden
// or while the panel is off screen.
import BULL from './bull-map.js';
import { sampleLogo } from './engine.js';

const MONO = '"DM Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const FONT_PX = 13;
const LINE_PX = 16;
const FPS = 30;
const RAIN = '0101<>/\\|=+*#%:.';
const SPARK = '01#%@*+=<>/\\|&$';
const RAMP = ' .:-=+*#%@';
const POP = 1.15; // seconds for the logo to pop up and settle
const GO = 0.6;   // seconds for it to dissolve at clock-out
// Rain: teal trails with a pale head, fainter on the left where the panel's words are
const HEAD = [226, 250, 255];
const TRAIL = [138, 214, 222];
// The logo's colour classes (art/bull-map.js) turned around for the dark panel: outlines light up
const LOGO = { 2: [120, 170, 205, 0.4], 3: [170, 200, 228, 0.6], 4: [236, 244, 255, 0.92], 5: [168, 214, 106, 0.95], 6: [110, 205, 240, 0.95] };
const HOT = [255, 255, 255];
const GLOW = [152, 199, 65];

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const pick = (s) => s[(Math.random() * s.length) | 0];
// Overshoots a little, then settles: the "pop"
const back = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2; };

export function createClockArt(box, canvas, { reduce = false, paused = false, on = false } = {}) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, cw = 8, cols = 0, rows = 0;
  let glyphs = [], drops = [], occ = new Uint8Array(0);
  let cells = [], cache = null, logoStale = false;
  let state = on ? 'on' : 'off'; // off | popping | on | leaving
  let wantOn = on, t0 = 0;
  let visible = true, running = false, raf = 0, last = 0, destroyed = false;

  const newDrop = (anywhere) => ({
    y: anywhere ? Math.random() * rows * 1.6 - rows * 0.6 : -Math.random() * rows * 0.9,
    v: 3 + Math.random() * 7, // rows a second
    len: 5 + ((Math.random() * 12) | 0),
    on: Math.random() < 0.42,
  });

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
    cw = ctx.measureText('M').width || 8;
    cols = Math.ceil(W / cw);
    rows = Math.ceil(H / LINE_PX);
    glyphs = Array.from({ length: cols * rows }, () => pick(RAIN));
    drops = Array.from({ length: cols }, () => newDrop(true));
    // Clocking out makes the panel taller mid-dissolve: keep the leaving logo on the corner as it moves
    if (state === 'leaving' && cells.length) {
      for (const c of cells) { c.px += W - oldW; c.py += H - oldH; }
      occ = new Uint8Array(cols * rows);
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
    const gx0 = Math.round((W - lw / 2) / cw), gy0 = Math.round((H - lh / 2) / LINE_PX); // on the rain's grid
    const far = Math.hypot(lw / 2, lh / 2);
    cells = [];
    occ = new Uint8Array(cols * rows);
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
        occ[gy * cols + gx] = 1;
      }
    }
    cache = document.createElement('canvas');
    cache.width = canvas.width;
    cache.height = canvas.height;
    const c2 = cache.getContext('2d');
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2.font = ctx.font;
    c2.textBaseline = 'top';
    for (const c of cells) { const v = LOGO[c.k] || LOGO[3]; c2.fillStyle = rgba(v, v[3]); c2.fillText(c.c, c.px, c.py); }
  }

  function drawRain(dt) {
    const hideUnder = state === 'on';
    for (let x = 0; x < cols; x++) {
      let d = drops[x];
      if (dt) {
        d.y += d.v * dt;
        if (d.y - d.len > rows) d = drops[x] = newDrop(false);
      }
      if (!d.on) continue;
      const fade = 0.45 + 0.55 * (x / cols);
      const head = Math.floor(d.y);
      for (let k = 0; k < d.len; k++) {
        const y = head - k;
        if (y < 0 || y >= rows) continue;
        const i = y * cols + x;
        if (hideUnder && occ[i]) continue;
        if (dt && Math.random() < 0.03) glyphs[i] = pick(RAIN);
        ctx.fillStyle = k === 0 ? rgba(HEAD, 0.5 * fade) : rgba(TRAIL, 0.34 * (1 - k / d.len) ** 1.4 * fade);
        ctx.fillText(glyphs[i], x * cw, y * LINE_PX);
      }
    }
  }

  function drawLogo(t) {
    if (state === 'off' || !cells.length) return;
    if (state === 'on') {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(cache, 0, 0);
      ctx.restore();
      return;
    }
    if (state === 'popping') {
      const p = (t - t0) / POP;
      if (p >= 1) { state = 'on'; drawLogo(t); return; }
      // A soft flash from the corner, then the logo grows out of it while its characters resolve
      if (p < 0.45) {
        const g = ctx.createRadialGradient(W, H, 0, W, H, Math.max(W, H) * 0.55);
        g.addColorStop(0, rgba(GLOW, 0.32 * (1 - p / 0.45)));
        g.addColorStop(1, rgba(GLOW, 0));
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
          ctx.fillStyle = rgba(HOT, 0.95 - 0.35 * q);
          ctx.fillText(c.s, c.px, c.py);
        } else {
          const v = LOGO[c.k] || LOGO[3];
          ctx.fillStyle = rgba(v, v[3]);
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
      if (q < 0.15) {
        ctx.fillStyle = rgba(HOT, q / 0.15 * 0.8);
        ctx.fillText(pick(SPARK), c.px, c.py);
      } else {
        const v = LOGO[c.k] || LOGO[3];
        ctx.fillStyle = rgba(v, v[3]);
        ctx.fillText(c.c, c.px, c.py);
      }
    }
  }

  function draw(t, dt) {
    ctx.clearRect(0, 0, W, H);
    drawRain(dt);
    drawLogo(t);
  }

  // One still frame: the rain where it is and the logo settled (or gone)
  function still() {
    if (state === 'popping') state = 'on';
    if (state === 'leaving') state = 'off';
    draw(performance.now() / 1000, 0);
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    const t = now / 1000;
    if (last && t - last < 1 / FPS - 0.004) { raf = requestAnimationFrame(frame); return; }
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
    setClockedIn(next) {
      if (next === wantOn) return;
      wantOn = next;
      if (next && logoStale) { buildLogo(); logoStale = false; }
      t0 = performance.now() / 1000;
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
