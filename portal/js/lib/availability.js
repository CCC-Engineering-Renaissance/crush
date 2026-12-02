// Weekly availability, When2meet style. Each member's is saved at availability/{uid}:
//   usual: when they're usually free, repeating every week
//   weeks: weeks that are different (exams, trips), keyed by that week's Monday, like '2026-12-07'
// A week is a string of 336 '0'/'1' characters: 7 days from Monday × 48 half hours from midnight,
// in the club's local time. The grid shows FIRST to LAST; the rest of each day stays '0'.
import { startOfWeek, addDays, isoDate } from './time.js';

export const PER_DAY = 48;
export const WEEK_SLOTS = 7 * PER_DAY;
export const FIRST = 14; // 7:00 AM
export const LAST = 46;  // 11:00 PM, the end of the last half hour shown
export const MAX_CHANGED_WEEKS = 8;
export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const SHOWN = Array.from({ length: LAST - FIRST }, (_, k) => FIRST + k); // slot numbers in a day

export const emptyWeek = () => '0'.repeat(WEEK_SLOTS);
export const idx = (day, slot) => day * PER_DAY + slot;
export const mondayKey = (d) => isoDate(startOfWeek(d));

// 7 AM, 7:30 AM; the end of the last slot is 11 PM
export function slotLabel(slot) {
  const h = Math.floor(slot / 2) % 24, m = slot % 2 ? '30' : '00';
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}
export const hourLabel = (slot) => { const h = Math.floor(slot / 2) % 24; return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; };
export const rangeLabel = (slot, count) => `${slotLabel(slot)} to ${slotLabel(slot + count)}`;

// The start of a slot as a real date, for the week that starts on `monday`
export function slotDate(monday, day, slot) {
  const d = addDays(startOfWeek(monday), day);
  d.setHours(Math.floor(slot / 2), slot % 2 ? 30 : 0, 0, 0);
  return d;
}

// The week someone follows for the week starting on `monday`: a changed week, else their usual one
export function weekFor(doc, monday) {
  if (!doc) return null;
  return doc.weeks?.[mondayKey(monday)] || doc.usual || null;
}
export const isChanged = (doc, monday) => !!doc?.weeks?.[mondayKey(monday)];
export const hasAny = (week) => !!week && week.includes('1');

// Set a rectangle of slots (days a..b, slots s..t, both inclusive) to free or not
export function paint(week, a, b, s, t, on) {
  const chars = (week || emptyWeek()).split('');
  for (let d = Math.min(a, b); d <= Math.max(a, b); d++) {
    for (let k = Math.min(s, t); k <= Math.max(s, t); k++) chars[idx(d, k)] = on ? '1' : '0';
  }
  return chars.join('');
}

// Changed weeks from before this week are dropped, and at most MAX_CHANGED_WEEKS are kept
export function tidyWeeks(weeks = {}, now = new Date()) {
  const thisWeek = mondayKey(now);
  return Object.fromEntries(Object.entries(weeks).filter(([k]) => k >= thisWeek).sort(([x], [y]) => x.localeCompare(y)).slice(0, MAX_CHANGED_WEEKS));
}

// For a group of people and a week: who's free in each slot, and who hasn't set their week
export function groupWeek(people, docs, monday) {
  const byUid = new Map(docs.map((d) => [d.uid || d.id, d]));
  const set = [], unset = [];
  people.forEach((p) => {
    const week = weekFor(byUid.get(p.uid), monday);
    if (hasAny(week)) set.push({ person: p, week });
    else unset.push(p);
  });
  const freeAt = (i) => set.filter((x) => x.week[i] === '1').map((x) => x.person);
  const counts = Array.from({ length: WEEK_SLOTS }, (_, i) => set.reduce((n, x) => n + (x.week[i] === '1' ? 1 : 0), 0));
  return { set: set.map((x) => x.person), unset, counts, freeAt, weeks: set };
}

// When the most people are free for at least `length` half hours, best first. Back-to-back starts with
// the same people free join into one window ("5:00 to 7:30 PM"); windows don't overlap. Times that
// already started (this week) are skipped.
export function bestTimes(group, monday, { length = 2, limit = 5, now = new Date() } = {}) {
  if (!group.set.length) return [];
  const windows = [];
  for (let day = 0; day < 7; day++) {
    let cur = null;
    for (let slot = FIRST; slot + length <= LAST; slot++) {
      const free = slotDate(monday, day, slot) < now ? [] : group.weeks.filter((x) => {
        for (let k = 0; k < length; k++) if (x.week[idx(day, slot + k)] !== '1') return false;
        return true;
      });
      const key = free.map((x) => x.person.uid).join(',');
      if (cur && key && key === cur.key) { cur.last = slot; continue; }
      if (cur) windows.push(cur);
      cur = key ? { day, slot, last: slot, key, free: free.map((x) => x.person) } : null;
    }
    if (cur) windows.push(cur);
  }
  windows.forEach((w) => { w.span = w.last - w.slot + length; });
  windows.sort((x, y) => y.free.length - x.free.length || y.span - x.span || x.day - y.day || x.slot - y.slot);
  const picked = [];
  for (const w of windows) {
    if (picked.some((p) => p.day === w.day && w.slot < p.slot + p.span && p.slot < w.slot + w.span)) continue;
    picked.push(w);
    if (picked.length >= limit) break;
  }
  return picked.map(({ day, slot, span, free }) => ({ day, slot, span, free, busy: group.set.filter((m) => !free.includes(m)) }));
}
