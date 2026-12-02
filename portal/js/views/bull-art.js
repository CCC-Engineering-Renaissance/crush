// The sign-in page's art: the club's bull logo drawn in ASCII characters (js/art/engine.js).
// Streams of characters drift through the bull toward a dotted "portal" line, and the things
// members do in the portal light up beside it as they arrive.
import { html, useEffect, useRef, useState, Icon } from '../lib/ui.js';
import { createAsciiArt } from '../art/engine.js';
import BULL from '../art/bull-map.js';
import { createClockArt } from '../art/clock-rain.js';

const LABELS = ['hours logged', 'doc linked', 'task done', 'event added', 'news posted'];

export function useReducedMotion() {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [reduce, setReduce] = useState(!!(query && query.matches));
  useEffect(() => {
    if (!query?.addEventListener) return undefined;
    const on = () => setReduce(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return reduce;
}

export function BullArt() {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const art = useRef(null);
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!window.ResizeObserver || !window.IntersectionObserver) return undefined;
    art.current = createAsciiArt(wrap.current, canvas.current, { key: 'gate', layout: 'gate', labels: LABELS, logos: [{ map: BULL, effect: 'steam' }] });
    return () => art.current && art.current.destroy();
  }, []);
  useEffect(() => { art.current && art.current.setPaused(paused); }, [paused]);
  return html`<div class="gate-art" ref=${wrap}>
    <canvas ref=${canvas} aria-hidden="true"></canvas>
    ${!reduce && html`<button type="button" class="art-pause" aria-pressed=${String(paused)} title=${paused ? 'Play the animation' : 'Pause the animation'}
      onClick=${() => setPaused(!paused)}><${Icon} name=${paused ? 'play' : 'pause'} size=${14} /><span class="sr-only">Pause the animation</span></button>`}
  </div>`;
}

// Home's clock panel: a scene for the kind of work picked (rain, circuits, a blueprint…) and the bull
// popping up in the corner on clock-in (js/art/clock-rain.js, js/art/clock-themes.js). The pause button
// stops the motion and is remembered on this device.
const CLOCK_PAUSE_KEY = 'er-clock-art-paused';
export function ClockArt({ on = false, theme = 'general' }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const art = useRef(null);
  const reduce = useReducedMotion();
  const [paused, setPaused] = useState(() => { try { return localStorage.getItem(CLOCK_PAUSE_KEY) === '1'; } catch { return false; } });
  useEffect(() => {
    if (!window.ResizeObserver || !window.IntersectionObserver) return undefined;
    art.current = createClockArt(wrap.current, canvas.current, { reduce, paused, on, theme });
    return () => { art.current && art.current.destroy(); art.current = null; };
  }, [reduce]);
  useEffect(() => { art.current && art.current.setClockedIn(on); }, [on]);
  useEffect(() => { art.current && art.current.setTheme(theme); }, [theme]);
  const toggle = () => {
    const next = !paused;
    setPaused(next);
    art.current && art.current.setPaused(next);
    try { localStorage.setItem(CLOCK_PAUSE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
  };
  return html`<div class="clock-art" ref=${wrap} aria-hidden="true"><canvas ref=${canvas}></canvas></div>
    ${!reduce && html`<button type="button" class="art-pause clock-art-pause" aria-pressed=${String(paused)} title=${paused ? 'Play the animation' : 'Pause the animation'}
      onClick=${toggle}><${Icon} name=${paused ? 'play' : 'pause'} size=${14} /><span class="sr-only">Pause the animation</span></button>`}`;
}

