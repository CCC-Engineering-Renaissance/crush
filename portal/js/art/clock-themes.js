// The clock panel's scenes, one for each kind of work. Home picks one from the name of the activity
// selected (or clocked in on) with themeFor(), and art/clock-rain.js cross-fades between them.
//
// A theme has the panel's colour (bg), the bull logo's colours for the clock-in pop-up (logo, hot,
// glow) and a scene: scene(world) → { step(dt), draw(ctx, a) }.
//   world  { W, H, cw, lh, cols, rows, dpr }: the panel in CSS pixels and its character grid
//   a      the scene's opacity while two scenes cross-fade
// Scenes draw at fractional pixel positions, not snapped to the grid, so everything moves smoothly.
// The canvas font and textBaseline 'top' are set by the caller.

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (s) => s[(Math.random() * s.length) | 0];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${clamp(a, 0, 1).toFixed(3)})`;
const mixc = (c1, c2, k) => [0, 1, 2].map((i) => Math.round(c1[i] + (c2[i] - c1[i]) * k));
// Characters are fainter on the left, where the panel's words are
const leftFade = (x, W) => 0.45 + 0.55 * clamp(x / W, 0, 1);

function layer(world) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(world.W * world.dpr));
  c.height = Math.max(1, Math.round(world.H * world.dpr));
  const x = c.getContext('2d');
  x.setTransform(world.dpr, 0, 0, world.dpr, 0, 0);
  x.font = world.font;
  x.textBaseline = 'top';
  return { c, x };
}
function blit(ctx, l, a) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = a;
  ctx.drawImage(l.c, 0, 0);
  ctx.restore();
}

// ───────── Rain: columns of characters sliding down ─────────
function rain(o) {
  return (w) => {
    const drops = [];
    const spawn = (d, anywhere) => {
      d.len = Math.round(rnd(o.len[0], o.len[1]));
      d.y = anywhere ? rnd(-w.H * 0.4, w.H * 1.3) : -rnd(0, w.H * 0.7);
      d.v = rnd(o.speed[0], o.speed[1]);
      d.on = Math.random() < o.density;
      d.g = Array.from({ length: d.len }, () => pick(o.glyphs));
      return d;
    };
    for (let x = 0; x < w.cols; x++) drops.push(spawn({ x }, true));
    return {
      step(dt) {
        for (const d of drops) {
          d.y += d.v * dt;
          if (d.y - d.len * w.lh > w.H) spawn(d, false);
          else if (Math.random() < o.mutate * dt) d.g[(Math.random() * d.len) | 0] = pick(o.glyphs);
        }
      },
      draw(ctx, a) {
        for (const d of drops) {
          if (!d.on) continue;
          const px = d.x * w.cw, fade = leftFade(px, w.W) * a;
          for (let k = 0; k < d.len; k++) {
            const py = d.y - k * w.lh;
            if (py < -w.lh || py > w.H) continue;
            ctx.fillStyle = k === 0 ? rgba(o.head, o.headA * fade) : rgba(o.trail, o.trailA * (1 - k / d.len) ** 1.4 * fade);
            ctx.fillText(d.g[k], px, py);
          }
        }
      },
    };
  };
}

// ───────── Particles: bubbles, coins, confetti, sparks, reactions ─────────
// o.n(w): how many; o.spawn(p, w, first); o.move(p, dt, t, w) returns false once it's gone;
// o.look(p, t, w) returns [glyph, colour, alpha]; o.extra(ctx, a, t, w) draws anything else.
function particles(o) {
  return (w) => {
    let t = 0;
    const ps = Array.from({ length: o.n(w) }, () => o.spawn({}, w, true));
    return {
      step(dt) {
        t += dt;
        for (const p of ps) if (!o.move(p, dt, t, w)) o.spawn(p, w, false);
      },
      draw(ctx, a) {
        o.under?.(ctx, a, t, w);
        for (const p of ps) {
          if (p.x < -30 || p.x > w.W + 10 || p.y < -20 || p.y > w.H + 10) continue;
          const [g, c, al] = o.look(p, t, w);
          if (al <= 0.01) continue;
          ctx.fillStyle = rgba(c, al * a);
          ctx.fillText(g, p.x, p.y);
        }
        o.extra?.(ctx, a, t, w);
      },
    };
  };
}
const area = (w, per, lo, hi) => Math.round(clamp((w.W * w.H) / per, lo, hi));

// ───────── Electrical: circuit traces with current running through them ─────────
const YELLOW = [245, 197, 24];
const PARTS = [
  { g: '/\\/\\/', label: () => `R${(Math.random() * 9 + 1) | 0}`, value: () => pick(['10k', '220', '4k7', '1M', '330']) },
  { g: '-| |-', label: () => `C${(Math.random() * 9 + 1) | 0}`, value: () => pick(['10u', '100n', '1u']) },
  { g: '->|-', label: () => `D${(Math.random() * 9 + 1) | 0}`, value: () => '' },
  { g: '(~)', label: () => 'AC', value: () => '' },
  { g: 'ooo', label: () => `L${(Math.random() * 9 + 1) | 0}`, value: () => pick(['10uH', '47uH']) },
  { g: '_/ _', label: () => `S${(Math.random() * 9 + 1) | 0}`, value: () => '' },
];
function circuit() {
  return (w) => {
    const traces = [];
    const used = new Uint8Array(w.cols * w.rows);
    const inside = (x, y) => x >= 0 && y >= 0 && x < w.cols && y < w.rows;
    const want = Math.round(clamp((w.cols * w.rows) / 240, 6, 24));
    for (let n = 0; n < want; n++) {
      let x = (Math.random() * w.cols) | 0, y = (Math.random() * w.rows) | 0;
      let horiz = Math.random() < 0.65;
      const cells = [];
      for (let s = 0, segs = 3 + ((Math.random() * 4) | 0); s < segs && inside(x, y); s++) {
        const len = horiz ? 6 + ((Math.random() * 24) | 0) : 2 + ((Math.random() * 6) | 0);
        const dir = Math.random() < 0.5 ? -1 : 1;
        for (let k = 0; k < len && inside(x, y); k++) {
          cells.push({ x, y, ch: horiz ? '-' : '|' });
          if (horiz) x += dir; else y += dir;
        }
        if (cells.length) cells[cells.length - 1].ch = '+';
        horiz = !horiz;
      }
      if (cells.length < 6) continue;
      // A part on a long straight stretch, with its name and value above it
      const parts = [];
      for (let i = 2; i < cells.length - 8; i++) {
        if (Math.random() > 0.08) continue;
        const run = cells.slice(i, i + 7);
        if (!run.every((c, k) => c.ch === '-' && (k === 0 || c.y === run[0].y))) continue;
        const part = pick(PARTS);
        const x0 = Math.min(...run.map((c) => c.x)) + 1;
        parts.push({ x: x0, y: run[0].y, g: part.g, label: `${part.label()} ${part.value()}`.trim(), from: i, to: i + 6, glow: 0 });
        for (const c of run) if (c.x >= x0 && c.x < x0 + part.g.length) c.ch = ' ';
        i += 9;
      }
      cells.forEach((c) => { const j = c.y * w.cols + c.x; if (used[j] && c.ch !== ' ') c.ch = 'o'; used[j] = 1; });
      traces.push({ cells, parts, pulses: [{ pos: -rnd(0, 40), v: rnd(14, 34) }, { pos: -rnd(40, 120), v: rnd(14, 34) }] });
    }
    // The wiring, drawn once
    const still = layer(w);
    for (const t of traces) {
      for (const c of t.cells) {
        if (c.ch === ' ') continue;
        still.x.fillStyle = rgba(YELLOW, (c.ch === 'o' ? 0.6 : 0.26) * leftFade(c.x * w.cw, w.W));
        still.x.fillText(c.ch, c.x * w.cw, c.y * w.lh);
      }
      for (const p of t.parts) {
        const f = leftFade(p.x * w.cw, w.W);
        still.x.fillStyle = rgba(YELLOW, 0.5 * f);
        still.x.fillText(p.g, p.x * w.cw, p.y * w.lh);
        still.x.fillStyle = rgba(YELLOW, 0.28 * f);
        if (p.y > 0) still.x.fillText(p.label, p.x * w.cw, (p.y - 1) * w.lh);
      }
    }
    let t = 0;
    return {
      step(dt) {
        t += dt;
        for (const tr of traces) {
          for (const p of tr.pulses) {
            p.pos += p.v * dt;
            if (p.pos > tr.cells.length + 10) { p.pos = -rnd(10, 90); p.v = rnd(14, 34); }
            for (const part of tr.parts) if (p.pos >= part.from && p.pos <= part.to) part.glow = 1;
          }
          for (const part of tr.parts) part.glow = Math.max(0, part.glow - dt * 1.6);
        }
      },
      draw(ctx, a) {
        blit(ctx, still, a);
        for (const tr of traces) {
          for (const part of tr.parts) {
            if (!part.glow) continue;
            ctx.fillStyle = rgba([255, 236, 140], part.glow * 0.9 * a);
            ctx.fillText(part.g, part.x * w.cw, part.y * w.lh);
          }
          for (const p of tr.pulses) {
            const head = Math.floor(p.pos);
            for (let k = 1; k < 8; k++) {
              const c = tr.cells[head - k];
              if (!c || c.ch === ' ') continue;
              ctx.fillStyle = rgba(YELLOW, 0.75 * (1 - k / 8) * a);
              ctx.fillText(c.ch, c.x * w.cw, c.y * w.lh);
            }
            const c0 = tr.cells[head], c1 = tr.cells[head + 1];
            if (!c0) continue;
            const f = p.pos - head, x = c1 ? c0.x + (c1.x - c0.x) * f : c0.x, y = c1 ? c0.y + (c1.y - c0.y) * f : c0.y;
            ctx.fillStyle = rgba([255, 246, 196], a);
            ctx.fillText('*', x * w.cw, y * w.lh);
          }
        }
        // Hazard tape along the bottom, creeping left
        const off = (t * 22) % (8 * w.cw);
        ctx.fillStyle = rgba(YELLOW, 0.3 * a);
        for (let x = -off; x < w.W; x += w.cw) {
          if (((Math.round((x + off) / w.cw)) % 8) < 4) ctx.fillText('/', x, w.H - w.lh - 2);
        }
      },
    };
  };
}

// ───────── Design: a wireframe turning over a blueprint grid ─────────
function blueprint() {
  // A frame like the ROV's: an outer box and an inner one, joined at the corners
  const V = [];
  for (const s of [1, 0.48]) for (const x of [-1, 1]) for (const y of [-0.62, 0.62]) for (const z of [-0.8, 0.8]) V.push([x * s, y * s, z * s]);
  const E = [];
  for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) {
    const same = (i < 8) === (j < 8);
    const d = V[i].map((v, k) => Math.abs(v - V[j][k]) > 1e-6);
    if (same && d.filter(Boolean).length === 1) E.push([i, j]);
    if (!same && j === i + 8) E.push([i, j]);
  }
  return (w) => {
    const grid = layer(w);
    for (let gx = 0; gx < w.cols; gx += 8) {
      for (let gy = 0; gy < w.rows; gy += 4) {
        grid.x.fillStyle = rgba([170, 205, 255], 0.13 * leftFade(gx * w.cw, w.W));
        grid.x.fillText('+', gx * w.cw, gy * w.lh);
      }
    }
    let t = 0;
    const cx = w.W * 0.8, cy = w.H * 0.4, size = Math.min(w.H * 0.3, w.W * 0.15);
    return {
      step(dt) { t += dt; },
      draw(ctx, a) {
        blit(ctx, grid, a);
        const ax = 0.45 + Math.sin(t * 0.21) * 0.25, ay = t * 0.42;
        const P = V.map(([x, y, z]) => {
          const x1 = x * Math.cos(ay) + z * Math.sin(ay), z1 = -x * Math.sin(ay) + z * Math.cos(ay);
          const y1 = y * Math.cos(ax) - z1 * Math.sin(ax), z2 = y * Math.sin(ax) + z1 * Math.cos(ax);
          const k = 3.4 / (3.4 + z2);
          return [cx + x1 * size * k * 1.15, cy + y1 * size * k, z2];
        });
        for (const [i, j] of E) {
          const [x0, y0, z0] = P[i], [x1, y1, z1] = P[j];
          const gx = (x1 - x0) / w.cw, gy = (y1 - y0) / w.lh;
          const ch = Math.abs(gx) >= 2 * Math.abs(gy) ? '-' : Math.abs(gy) >= 2 * Math.abs(gx) ? '|' : gx * gy > 0 ? '\\' : '/';
          const n = Math.max(1, Math.ceil(Math.max(Math.abs(gx), Math.abs(gy)) * 1.1));
          ctx.fillStyle = rgba([214, 232, 255], (0.36 + 0.22 * (1 - (z0 + z1) / 2)) * a);
          for (let s = 1; s < n; s++) ctx.fillText(ch, x0 + ((x1 - x0) * s) / n - w.cw / 2, y0 + ((y1 - y0) * s) / n - w.lh / 2);
        }
        ctx.fillStyle = rgba([255, 255, 255], 0.85 * a);
        for (const [x, y] of P) ctx.fillText('o', x - w.cw / 2, y - w.lh / 2);
        // A dimension under it
        const label = `|<-- ${(457.2 + Math.sin(t * 0.3) * 0.4).toFixed(1)} mm -->|`;
        ctx.fillStyle = rgba([170, 205, 255], 0.4 * a);
        ctx.fillText(label, cx - (label.length * w.cw) / 2, Math.min(w.H - w.lh * 1.5, cy + size * 1.35));
      },
    };
  };
}

// ───────── Docs: notes typing themselves out ─────────
const NOTES = [
  '## Thruster test, rev B', '- [x] o-rings greased', '- [x] tether strain relief', '- [ ] pressure test to 2 m',
  '12.1 V at 3.2 A, 4 thrusters', '> seal held for 15 min', '## Wiring notes', '- ESC 3 swapped (sync issue)',
  '- fuse: 25 A, inline', '```', 'ping rov.local', '```', '## Next', '- re-pot the camera housing',
  '- print gripper jaw v4', 'Figure 3: frame, side view', '## Float', '- buoyancy engine: 42 mL', '- [x] vertical profile 1',
];
function typing() {
  return (w) => {
    const x0 = w.W * 0.56, maxChars = Math.max(10, Math.floor((w.W - x0 - 18) / w.cw));
    const gap = w.lh * 1.35, top = 14;
    const lines = [];
    let next = (Math.random() * NOTES.length) | 0, typed = 0, wait = 0, scroll = 0, t = 0;
    const fits = Math.max(2, Math.floor((w.H - top - 10) / gap));
    const add = () => { lines.push(NOTES[next % NOTES.length].slice(0, maxChars)); next++; typed = 0; };
    add();
    return {
      step(dt) {
        t += dt;
        if (wait > 0) { wait -= dt; if (wait <= 0) add(); }
        else {
          typed += dt * 24;
          if (typed >= lines[lines.length - 1].length) { typed = lines[lines.length - 1].length; wait = 0.45; }
        }
        const target = Math.max(0, lines.length - fits) * gap;
        scroll += (target - scroll) * Math.min(1, dt * 6);
        while (lines.length > fits + 2 && scroll > gap * 2) { lines.shift(); scroll -= gap; }
      },
      draw(ctx, a) {
        lines.forEach((text, i) => {
          const y = top + i * gap - scroll;
          if (y < -w.lh || y > w.H) return;
          const last = i === lines.length - 1;
          const shown = last ? text.slice(0, Math.floor(typed)) : text;
          const head = text.startsWith('#'), code = text.startsWith('```') || text.startsWith('ping');
          ctx.fillStyle = rgba(head ? [255, 209, 102] : code ? [140, 220, 255] : [222, 228, 238], (head ? 0.62 : 0.44) * a * clamp((y + w.lh) / (w.lh * 3), 0, 1));
          ctx.fillText(shown, x0, y);
          if (last && (t * 2) % 2 < 1.2) { ctx.fillStyle = rgba([255, 255, 255], 0.8 * a); ctx.fillText('_', x0 + shown.length * w.cw, y); }
        });
      },
    };
  };
}

// ───────── Signal: brain and heart traces scrolling like a monitor ─────────
function ecg(u) {
  const p = ((u % 1) + 1) % 1;
  if (p < 0.08) return Math.sin((p / 0.08) * Math.PI) * 0.15;
  if (p < 0.16) return 0;
  if (p < 0.18) return -0.25 * ((p - 0.16) / 0.02);
  if (p < 0.21) return -0.25 + 1.6 * ((p - 0.18) / 0.03);
  if (p < 0.24) return 1.35 - 1.75 * ((p - 0.21) / 0.03);
  if (p < 0.27) return -0.4 + 0.4 * ((p - 0.24) / 0.03);
  if (p < 0.38) return 0;
  if (p < 0.52) return Math.sin(((p - 0.38) / 0.14) * Math.PI) * 0.3;
  return 0;
}
function scope() {
  const CH = [
    { name: 'Fp1', y: 0.24, color: [120, 255, 180], f: (x, t) => 0.55 * Math.sin(x * 0.11 - t * 3.1) + 0.3 * Math.sin(x * 0.29 - t * 5.3 + 1) + 0.15 * Math.sin(x * 0.7 - t * 9) },
    { name: 'ECG', y: 0.52, color: [140, 230, 255], f: (x, t) => ecg((x * 0.012) - t * 0.55) },
    { name: 'O2', y: 0.8, color: [205, 255, 130], f: (x, t) => (0.6 + 0.4 * Math.sin(t * 0.7)) * Math.sin(x * 0.17 - t * 4.2) },
  ];
  return (w) => {
    const grid = layer(w);
    for (let gx = 0; gx < w.cols; gx += 5) {
      for (let gy = 0; gy < w.rows; gy += 2) {
        grid.x.fillStyle = rgba([120, 255, 180], 0.07 * leftFade(gx * w.cw, w.W));
        grid.x.fillText('.', gx * w.cw, gy * w.lh);
      }
    }
    let t = 0;
    const amp = Math.min(w.H * 0.11, 26);
    return {
      step(dt) { t += dt; },
      draw(ctx, a) {
        blit(ctx, grid, a);
        for (const ch of CH) {
          const base = w.H * ch.y;
          let prev = base - ch.f(0, t) * amp;
          for (let x = w.cw; x < w.W; x += w.cw) {
            const y = base - ch.f(x / w.cw, t) * amp;
            const dy = (y - prev) / w.lh;
            const g = Math.abs(dy) < 0.35 ? '-' : Math.abs(dy) > 1.3 ? '|' : dy < 0 ? '/' : '\\';
            ctx.fillStyle = rgba(ch.color, 0.62 * leftFade(x, w.W) * a);
            ctx.fillText(g, x, (y + prev) / 2 - w.lh / 2);
            prev = y;
          }
          ctx.fillStyle = rgba(ch.color, 0.42 * a);
          ctx.fillText(ch.name, w.W - w.cw * 5, base - amp - w.lh);
        }
      },
    };
  };
}

// ───────── The themes ─────────
const LOGO_GENERAL = { 2: [120, 170, 205, 0.4], 3: [170, 200, 228, 0.6], 4: [236, 244, 255, 0.92], 5: [168, 214, 106, 0.95], 6: [110, 205, 240, 0.95] };
const tint = (c, dim = [0, 0, 0]) => ({ 2: [...mixc(c, dim, 0.45), 0.4], 3: [...mixc(c, dim, 0.2), 0.6], 4: [...mixc(c, [255, 255, 255], 0.35), 0.94], 5: [...c, 0.95], 6: [...mixc(c, [255, 255, 255], 0.55), 0.95] });

export const THEMES = {
  general: {
    bg: '#273784', logo: LOGO_GENERAL, hot: [255, 255, 255], glow: [152, 199, 65],
    scene: rain({ glyphs: '0101<>/\\|=+*#%:.', head: [226, 250, 255], trail: [138, 214, 222], speed: [42, 115], density: 0.5, len: [5, 16], headA: 0.55, trailA: 0.38, mutate: 1.6 }),
  },
  electrical: {
    bg: '#111111', logo: tint(YELLOW), hot: [255, 246, 196], glow: YELLOW,
    scene: circuit(),
  },
  design: {
    bg: '#123F7A', logo: tint([200, 225, 255], [18, 63, 122]), hot: [255, 255, 255], glow: [140, 200, 255],
    scene: blueprint(),
  },
  software: {
    bg: '#0A1A12', logo: tint([110, 235, 150]), hot: [220, 255, 230], glow: [110, 235, 150],
    scene: rain({ glyphs: '{}()[];<>=/*+-01!&|_$#', head: [210, 255, 225], trail: [80, 215, 135], speed: [60, 165], density: 0.5, len: [6, 18], headA: 0.68, trailA: 0.4, mutate: 3 }),
  },
  pool: {
    bg: '#06405E', logo: tint([120, 225, 240]), hot: [235, 252, 255], glow: [120, 225, 240],
    scene: particles({
      n: (w) => area(w, 7000, 30, 110),
      spawn(p, w, first) {
        p.x0 = w.W * (0.2 + 0.8 * Math.random() ** 0.7); p.x = p.x0;
        p.y = first ? rnd(0, w.H + 20) : w.H + rnd(4, 40);
        p.v = rnd(18, 55); p.amp = rnd(2, 9); p.f = rnd(0.8, 2.2); p.ph = rnd(0, 6.3); p.s = Math.random();
        return p;
      },
      move(p, dt, t) { p.y -= p.v * dt * (0.7 + 0.6 * p.s); p.x = p.x0 + Math.sin(t * p.f + p.ph) * p.amp; return p.y > -16; },
      look(p, t, w) {
        const g = p.s > 0.86 ? 'O' : p.s > 0.6 ? 'o' : p.s > 0.3 ? '°' : '.';
        return [g, p.s > 0.6 ? [225, 250, 255] : [120, 225, 240], (0.22 + 0.42 * p.s) * (0.35 + 0.65 * clamp(p.y / (w.H * 0.3), 0, 1))];
      },
      extra(ctx, a, t, w) {
        for (let x = 0; x < w.W; x += w.cw) {
          const y = 6 + Math.sin(x * 0.035 + t * 1.6) * 3 + Math.sin(x * 0.011 - t * 0.9) * 2;
          ctx.fillStyle = rgba([120, 225, 240], 0.3 * a * leftFade(x, w.W));
          ctx.fillText('~', x, y);
        }
      },
    }),
  },
  docs: {
    bg: '#222A38', logo: tint([226, 232, 242]), hot: [255, 255, 255], glow: [255, 209, 102],
    scene: typing(),
  },
  media: {
    bg: '#2B1838', logo: tint([255, 150, 200]), hot: [255, 235, 245], glow: [255, 120, 170],
    scene: particles({
      n: (w) => area(w, 11000, 20, 70),
      spawn(p, w, first) {
        p.x0 = w.W * rnd(0.5, 0.97); p.x = p.x0; p.y = first ? rnd(0, w.H + 20) : w.H + rnd(4, 60);
        p.v = rnd(26, 62); p.amp = rnd(4, 14); p.f = rnd(0.6, 1.6); p.ph = rnd(0, 6.3);
        p.g = pick(['<3', '♥', '♥', '+1', '★', '#', '@', '!!', '♥']);
        p.c = pick([[255, 120, 170], [255, 90, 120], [255, 255, 255], [140, 210, 255], [255, 210, 120]]);
        return p;
      },
      move(p, dt, t) { p.y -= p.v * dt; p.x = p.x0 + Math.sin(t * p.f + p.ph) * p.amp; return p.y > -16; },
      look(p, t, w) { const k = clamp(p.y / w.H, 0, 1); return [p.g, p.c, 0.62 * Math.min(1, k * 3) * Math.min(1, (1 - k) * 4 + 0.2)]; },
    }),
  },
  money: {
    bg: '#0F3D2C', logo: tint([242, 196, 72]), hot: [255, 245, 200], glow: [242, 196, 72],
    scene: particles({
      n: (w) => area(w, 9000, 24, 90),
      spawn(p, w, first) { p.x = rnd(0, w.W); p.y = first ? rnd(-20, w.H) : -rnd(10, 80); p.v = rnd(35, 95); p.spin = rnd(4, 9); p.ph = rnd(0, 4); p.kind = Math.random(); return p; },
      move(p, dt, t, w) { p.y += p.v * dt; return p.y < w.H + 16; },
      look(p, t, w) {
        const f = leftFade(p.x, w.W);
        if (p.kind < 0.7) return [['$', 'S', '|', 'S'][Math.floor(t * p.spin + p.ph) % 4], [242, 196, 72], 0.62 * f];
        if (p.kind < 0.85) return ['¢', [150, 225, 170], 0.5 * f];
        return [Math.sin(t * 6 + p.ph) > 0.5 ? '*' : '.', [255, 236, 170], 0.5 * f];
      },
    }),
  },
  signal: {
    bg: '#0A1F1A', logo: tint([120, 255, 180]), hot: [220, 255, 235], glow: [120, 255, 180],
    scene: scope(),
  },
  build: {
    bg: '#2A2522', logo: tint([255, 150, 60]), hot: [255, 240, 200], glow: [255, 150, 60],
    scene: particles({
      n: (w) => area(w, 4500, 50, 150),
      spawn(p, w) {
        const ex = w.W * 0.9, ey = w.H * 0.22, ang = rnd(Math.PI * 0.92, Math.PI * 1.3), sp = rnd(110, 330);
        p.x = ex + rnd(-4, 4); p.y = ey + rnd(-3, 3); p.vx = Math.cos(ang) * sp; p.vy = Math.sin(ang) * sp;
        p.life = rnd(0.45, 1.25); p.age = 0;
        return p;
      },
      move(p, dt, t, w) { p.age += dt; p.vy += 520 * dt; p.vx *= 1 - 0.6 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.age < p.life && p.y < w.H + 8; },
      look(p) {
        const k = p.age / p.life;
        return [k < 0.3 ? '*' : k < 0.6 ? '+' : k < 0.85 ? '.' : '\'', mixc([255, 236, 170], [210, 70, 20], k), 0.95 * (1 - k)];
      },
      extra(ctx, a, t, w) {
        // The grinder wheel the sparks come off
        const ex = w.W * 0.9, ey = w.H * 0.22, r = Math.min(26, w.H * 0.08);
        for (let i = 0; i < 12; i++) {
          const ang = (i / 12) * Math.PI * 2 + t * 7;
          ctx.fillStyle = rgba([255, 170, 90], 0.55 * a);
          ctx.fillText('|/-\\'[(i + Math.floor(t * 14)) % 4], ex + Math.cos(ang) * r * 1.6 - w.cw / 2, ey + Math.sin(ang) * r - w.lh / 2);
        }
      },
    }),
  },
  outreach: {
    bg: '#3D1A52', logo: tint([255, 190, 120]), hot: [255, 245, 230], glow: [255, 138, 128],
    scene: particles({
      n: (w) => area(w, 6500, 30, 120),
      spawn(p, w, first) {
        p.x0 = rnd(0, w.W); p.x = p.x0; p.y = first ? rnd(-10, w.H) : -rnd(6, 60); p.v = rnd(24, 70);
        p.drift = rnd(-14, 14); p.amp = rnd(5, 18); p.f = rnd(1, 2.6); p.ph = rnd(0, 6.3);
        p.g = pick('*+o~x•^'); p.c = pick([[255, 138, 128], [255, 209, 102], [255, 160, 200], [120, 220, 210], [200, 170, 255]]);
        return p;
      },
      move(p, dt, t, w) { p.y += p.v * dt; p.x0 += p.drift * dt; p.x = p.x0 + Math.sin(t * p.f + p.ph) * p.amp; return p.y < w.H + 12; },
      look(p, t, w) { return [p.g, p.c, 0.72 * leftFade(p.x, w.W)]; },
    }),
  },
};

// Which theme an activity gets, from words in its name. Anything else gets the general rain.
const MATCH = [
  [/electr|wir(e|ing)|solder|circuit|pcb/, 'electrical'],
  [/\bcad\b|design|model|draft/, 'design'],
  [/software|program|code|coding|controls?\b|firmware/, 'software'],
  [/pool|water|swim|dive/, 'pool'],
  [/doc|writ|report|journal|paper/, 'docs'],
  [/photo|video|social|media|market|film/, 'media'],
  [/fund|sponsor|money|financ|budget|donat/, 'money'],
  [/eeg|signal|sensor|data/, 'signal'],
  [/build|fabricat|machin|shop|assembl|prosthetic|hand|print/, 'build'],
  [/outreach|event|stem|volunteer|community|rush/, 'outreach'],
];
export function themeFor(name = '') {
  const n = String(name).toLowerCase();
  for (const [re, key] of MATCH) if (re.test(n)) return key;
  return 'general';
}
