// Space icons: plain line drawings in the text colour; on hover their colour fills in from the bottom
// right corner to the top left.
// A space saves its choice as icon: 'i:<name>'. Spaces that still have an emoji saved from before show
// the matching drawing (EMOJI below); an emoji with no match shows in grey and gets its colours on hover.
// Each drawing has up to three layers: .b fills with the colour, .s is lines in the colour, and .d is
// detail drawn over the fill. This file is generated; the look lives in app.css (.space-ico.is-line).
import { html } from './ui.js';

// name: [label, colour, drawing]
export const SPACE_ICONS = {
  zap: ["Lightning bolt", '#FACC15', '<g class="b"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></g>'],
  plug: ["Plug", '#A78BFA', '<g class="s"><path d="M9 3v5M15 3v5M12 17v4"/></g><g class="b"><path d="M7 8h10v4a5 5 0 0 1-10 0z"/></g>'],
  battery: ["Battery", '#22C55E', '<g class="s"><path d="M22 11v2"/></g><g class="b"><rect x="3" y="7" width="16" height="10" rx="2"/></g><g class="d"><path d="M7 10.5v3M10.5 10.5v3"/></g>'],
  bulb: ["Light bulb", '#FACC15', '<g class="b"><path d="M9 17a6.5 6.5 0 1 1 6 0v1H9z"/></g><g class="s"><path d="M10 21.5h4"/></g>'],
  gear: ["Gear", '#9CA3AF', '<g class="b"><path d="M18.38 10.30L21.29 10.60L21.29 13.40L18.38 13.70L17.71 15.31L19.57 17.58L17.58 19.57L15.31 17.71L13.70 18.38L13.40 21.29L10.60 21.29L10.30 18.38L8.69 17.71L6.42 19.57L4.43 17.58L6.29 15.31L5.62 13.70L2.71 13.40L2.71 10.60L5.62 10.30L6.29 8.69L4.43 6.42L6.42 4.43L8.69 6.29L10.30 5.62L10.60 2.71L13.40 2.71L13.70 5.62L15.31 6.29L17.58 4.43L19.57 6.42L17.71 8.69z"/></g><g class="d"><circle cx="12" cy="12" r="2.6"/></g>'],
  nut: ["Nut", '#94A3B8', '<g class="b"><path d="M21.50 12.00L16.75 20.23L7.25 20.23L2.50 12.00L7.25 3.77L16.75 3.77z"/></g><g class="d"><circle cx="12" cy="12" r="3.6"/></g>'],
  wrench: ["Wrench", '#94A3B8', '<g class="b"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></g>'],
  hammer: ["Hammer", '#C2884A', '<g class="b"><rect x="10" y="3" width="11" height="6" rx="1.5"/><path d="M12.5 9.5l2 2L6.2 20.3a1.4 1.4 0 0 1-2-2z"/></g>'],
  toolbox: ["Toolbox", '#EF4444', '<g class="s"><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></g><g class="b"><rect x="3" y="8" width="18" height="12" rx="2"/></g><g class="d"><path d="M3 13h18M12 12v2.5"/></g>'],
  triangle: ["Set square", '#F59E0B', '<g class="b"><path d="M4 20V5l15 15z"/></g><g class="d"><path d="M8 16.5v-4l4 4z"/></g>'],
  ruler: ["Ruler", '#F5B942', '<g class="b"><path d="M3 16 16 3l5 5L8 21z"/></g><g class="d"><path d="M6.5 12.5 8 14M9.5 9.5 11 11M12.5 6.5 14 8"/></g>'],
  joystick: ["Joystick", '#EF4444', '<g class="s"><path d="M12 9v6"/></g><g class="b"><rect x="4" y="15" width="16" height="5" rx="2"/><circle cx="12" cy="6" r="3"/></g>'],
  laptop: ["Laptop", '#60A5FA', '<g class="b"><rect x="4" y="5" width="16" height="11" rx="1.5"/></g><g class="s"><path d="M2 19.5h20"/></g>'],
  robot: ["Robot", '#38BDF8', '<g class="s"><path d="M12 8V4.5M9 19v2M15 19v2M12 4h.01"/></g><g class="b"><rect x="5" y="8" width="14" height="11" rx="2.5"/></g><g class="d"><path d="M9.5 13h.01M14.5 13h.01"/></g>'],
  antenna: ["Antenna", '#60A5FA', '<g class="s"><path d="M12 12v9M8.5 21h7M7.8 14.2a6 6 0 0 1 0-8.4M16.2 5.8a6 6 0 0 1 0 8.4M5 17a10 10 0 0 1 0-14M19 3a10 10 0 0 1 0 14"/></g><g class="b"><circle cx="12" cy="10" r="2"/></g>'],
  flask: ["Flask", '#34D399', '<g class="s"><path d="M8.5 3h7"/></g><g class="b"><path d="M10 3v6l-5.2 9.2A1.9 1.9 0 0 0 6.5 21h11a1.9 1.9 0 0 0 1.7-2.8L14 9V3z"/></g><g class="d"><path d="M7.8 15h8.4"/></g>'],
  magnet: ["Magnet", '#EF4444', '<g class="b"><path d="M5 4h5v8a2 2 0 0 0 4 0V4h5v8a7 7 0 0 1-14 0z"/></g><g class="d"><path d="M5 8h5M14 8h5"/></g>'],
  brain: ["Brain", '#F472B6', '<g class="b"><path d="M12 5a3 3 0 0 0-5.6-1.2A3.2 3.2 0 0 0 4 8.5 3.5 3.5 0 0 0 4.5 14 3.5 3.5 0 0 0 8 19.5a3 3 0 0 0 4-1 3 3 0 0 0 4 1 3.5 3.5 0 0 0 3.5-5.5 3.5 3.5 0 0 0 .5-5.5 3.2 3.2 0 0 0-2.4-4.7A3 3 0 0 0 12 5z"/></g><g class="d"><path d="M12 5v13.5M8 10.5A2.5 2.5 0 0 0 10.5 8M16 10.5A2.5 2.5 0 0 1 13.5 8M8.5 15.5a2.5 2.5 0 0 1 2-1.5M15.5 15.5a2.5 2.5 0 0 0-2-1.5"/></g>'],
  arm: ["Robot arm", '#A3B1C6', '<g class="s"><path d="M4 21h9M8 21v-4M9.4 13.4 13.8 8.2M17 6.5h2.2M19.2 4.3v4.4M19.2 4.3h2M19.2 8.7h2"/></g><g class="b"><circle cx="8" cy="15" r="2"/><circle cx="15" cy="6.5" r="2"/></g>'],
  hand: ["Hand", '#FBBF24', '<g class="b"><path d="M6 14V6a2 2 0 0 1 4 0V4a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L6 15z"/></g><g class="d"><path d="M10 6v5M14 6v5M18 8v3"/></g>'],
  wave: ["Waves", '#38BDF8', '<g class="s"><path d="M2 7c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1M2 12.5c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1M2 18c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 3.5-2 5-1"/></g>'],
  balloon: ["Balloon", '#EF4444', '<g class="b"><ellipse cx="12" cy="9" rx="6" ry="7"/><path d="M11 16h2l.6 1.6h-3.2z"/></g><g class="s"><path d="M12 17.6c0 2-2 2-1 4.2"/></g>'],
  anchor: ["Anchor", '#60A5FA', '<g class="s"><path d="M12 7.5V21M4 13a8 8 0 0 0 16 0M8.5 11h7"/></g><g class="b"><circle cx="12" cy="5" r="2.5"/></g>'],
  fish: ["Fish", '#60A5FA', '<g class="b"><path d="M3 12c3-5 9-6 13-2l5-3v10l-5-3c-4 4-10 3-13-2z"/></g><g class="d"><path d="M7.5 11h.01"/></g>'],
  bull: ["Bull", '#C2884A', '<g class="s"><path d="M7 8C4 8 3 6 3 3M17 8c3 0 4-2 4-5"/></g><g class="b"><path d="M7 8h10l1 6-3 6H9l-3-6z"/></g><g class="d"><path d="M9.6 12h.01M14.4 12h.01M10.5 16.8h3"/></g>'],
  rocket: ["Rocket", '#F97316', '<g class="s"><path d="M7.6 13 5 16v3l3.5-2M16.4 13l2.6 3v3l-3.5-2M12 19.5V22"/></g><g class="b"><path d="M12 2c3 2.5 4.5 6 4.5 10l-1.5 5H9l-1.5-5C7.5 8 9 4.5 12 2z"/></g><g class="d"><circle cx="12" cy="9" r="1.8"/></g>'],
  camera: ["Camera", '#A78BFA', '<g class="b"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/></g><g class="d"><circle cx="12" cy="13" r="3.5"/></g>'],
  clapper: ["Clapperboard", '#F472B6', '<g class="b"><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></g><g class="d"><path d="m6.2 5.3 3.1 3.9M12.4 3.4l3.1 4"/></g>'],
  palette: ["Palette", '#F472B6', '<g class="b"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.12a1.64 1.64 0 0 1 1.67-1.67h1.99c3.05 0 5.56-2.5 5.56-5.55C21.97 5.96 17.46 2 12 2z"/></g><g class="d"><path d="M13.5 6.5h.01M17.5 10.5h.01M8.5 7.5h.01M6.5 12.5h.01"/></g>'],
  megaphone: ["Megaphone", '#F97316', '<g class="b"><path d="m3 11 18-5v12L3 14z"/></g><g class="s"><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></g>'],
  briefcase: ["Briefcase", '#D08A3C', '<g class="s"><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></g><g class="b"><rect x="3" y="7" width="18" height="13" rx="2"/></g><g class="d"><path d="M3 13h18"/></g>'],
  coin: ["Coin", '#22C55E', '<g class="b"><circle cx="12" cy="12" r="9.5"/></g><g class="d"><path d="M12 6.5v11M14.6 9.6c-.5-1-1.4-1.4-2.6-1.4-1.5 0-2.5.8-2.5 1.9 0 2.6 5 1.2 5 3.8 0 1.1-1 1.9-2.5 1.9-1.2 0-2.2-.4-2.7-1.4"/></g>'],
  chart: ["Chart", '#22C55E', '<g class="s"><path d="M3 3v18h18M7 15l4-4 3 3 6-7M16 7h4v4"/></g>'],
  people: ["People", '#FBBF24', '<g class="b"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0z"/></g><g class="s"><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/></g>'],
  trophy: ["Trophy", '#FACC15', '<g class="s"><path d="M7 5H4v1a3 3 0 0 0 3 3M17 5h3v1a3 3 0 0 1-3 3M12 14v4M8.5 21h7"/></g><g class="b"><path d="M7 3h10v6a5 5 0 0 1-10 0z"/></g>'],
  cap: ["Graduation cap", '#60A5FA', '<g class="s"><path d="M6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5M22 9v6"/></g><g class="b"><path d="M12 4 2 9l10 5 10-5z"/></g>'],
  target: ["Target", '#EF4444', '<g class="b"><circle cx="12" cy="12" r="9.5"/></g><g class="d"><circle cx="12" cy="12" r="5.3"/><circle cx="12" cy="12" r="1.2"/></g>'],
  compass: ["Compass", '#EF4444', '<g class="b"><circle cx="12" cy="12" r="9.5"/></g><g class="d"><path d="M15.8 8.2l-2.2 5.4-5.4 2.2 2.2-5.4z"/></g>'],
  warning: ["Warning", '#F59E0B', '<g class="b"><path d="M12 3 2.5 20h19z"/></g><g class="d"><path d="M12 10v4M12 17h.01"/></g>'],
  heart: ["Heart", '#EF4444', '<g class="b"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"/></g>'],
  star: ["Star", '#FACC15', '<g class="b"><path d="M12.00 3.10L14.47 9.20L21.04 9.66L15.99 13.90L17.58 20.29L12.00 16.80L6.42 20.29L8.01 13.90L2.96 9.66L9.53 9.20z"/></g>'],
  box: ["Box", '#D4A373', '<g class="b"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></g><g class="d"><path d="M3.3 7 12 12l8.7-5M12 22V12"/></g>'],
  page: ["Page", '#94A3B8', '<g class="b"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/></g><g class="d"><path d="M14 2v5h5M9 13h6M9 17h4"/></g>'],
  pin: ["Pin", '#EF4444', '<g class="s"><path d="M12 13v8"/></g><g class="b"><path d="M9 3h6l-1 6 3 4H7l3-4z"/></g>'],
  clipboard: ["Clipboard", '#F59E0B', '<g class="b"><rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/></g><g class="d"><path d="M9 11h6M9 15h6"/></g>'],
  folder: ["Folder", '#F5B942', '<g class="b"><path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></g>'],
  paperclip: ["Paperclip", '#94A3B8', '<g class="s"><path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></g>'],
  pencil: ["Pencil", '#F59E0B', '<g class="b"><path d="M4 20l1-5L16 4l4 4L9 19z"/></g><g class="d"><path d="M14 6l4 4"/></g>'],
  check: ["Check mark", '#22C55E', '<g class="b"><circle cx="12" cy="12" r="9.5"/></g><g class="d"><path d="M8 12.5l3 3 5-6"/></g>'],
  calendar: ["Calendar", '#EF4444', '<g class="s"><path d="M8 3v4M16 3v4"/></g><g class="b"><rect x="4" y="5" width="16" height="16" rx="2"/></g><g class="d"><path d="M4 10h16"/></g>'],
};

const EMOJI = {"📄": "page", "📌": "pin", "📋": "clipboard", "🗂": "folder", "📎": "paperclip", "📝": "pencil", "✅": "check", "🗓": "calendar", "📅": "calendar", "🛠": "wrench", "🔧": "wrench", "🔨": "hammer", "🔩": "nut", "⚙": "gear", "🧰": "toolbox", "📐": "triangle", "📏": "ruler", "⚡": "zap", "🔌": "plug", "🔋": "battery", "💡": "bulb", "💻": "laptop", "🕹": "joystick", "🤖": "robot", "📡": "antenna", "🧪": "flask", "🔬": "flask", "🧲": "magnet", "🧠": "brain", "🦾": "arm", "🦿": "arm", "✋": "hand", "🛰": "antenna", "🌊": "wave", "🏊": "wave", "🎈": "balloon", "⚓": "anchor", "🐙": "fish", "🦈": "fish", "🐟": "fish", "🐂": "bull", "🐃": "bull", "🐄": "bull", "🚀": "rocket", "📷": "camera", "📸": "camera", "🎬": "clapper", "🎥": "clapper", "🎨": "palette", "📣": "megaphone", "📢": "megaphone", "💼": "briefcase", "💰": "coin", "📈": "chart", "📊": "chart", "🤝": "people", "👥": "people", "🏆": "trophy", "🎓": "cap", "🎯": "target", "🧭": "compass", "⚠": "warning", "❤": "heart", "⭐": "star", "🌟": "star", "📦": "box"};

// The drawing a saved icon stands for: 'i:zap' → 'zap', '⚡' → 'zap', anything else → ''
export function lineIconName(icon) {
  if (typeof icon !== 'string' || !icon) return '';
  if (icon.startsWith('i:')) return SPACE_ICONS[icon.slice(2)] ? icon.slice(2) : '';
  return EMOJI[icon.replace(/\uFE0F/g, '')] || '';
}

// Two copies stacked: the plain one, and a coloured one on top that app.css wipes in on hover
export function LineIcon({ name, size = 18 }) {
  const [, color, art] = SPACE_ICONS[name];
  const svg = (cls) => html`<svg class=${cls} viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML=${{ __html: art }}></svg>`;
  return html`<span class="space-ico is-line" aria-hidden="true" style=${{ width: size + 'px', height: size + 'px', '--ico': color }}>${svg('base')}${svg('tint')}</span>`;
}
