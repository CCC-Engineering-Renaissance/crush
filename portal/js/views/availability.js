// Weekly availability, When2meet style. Members mark when they're usually free (and weeks that are
// different); each subteam's space shows when its people are free and the best times to meet, and leads
// put a meeting on the calendar from there. The week format and the math: lib/availability.js.
import { html, useState, useEffect, useMemo, useRef, Icon, Avatar, Loading, Empty, Notice, Seg, useAsync, toastError, confirmDialog } from '../lib/ui.js';
import { useStore, isLead, subteamById, subsidiaryById, canSeeSpace } from '../lib/store.js';
import { href } from '../lib/router.js';
import { startOfWeek, addDays, fmtShortDate } from '../lib/time.js';
import { plural } from '../lib/text.js';
import * as A from '../lib/availability.js';
import { useMembers } from './tasks.js';
import { useTitle } from './common.js';
import { openEventEditor } from './calendar.js';

const WEEKS_AHEAD = 4; // this week and the next three
const mondays = () => Array.from({ length: WEEKS_AHEAD }, (_, k) => addDays(startOfWeek(new Date()), 7 * k));
const weeksAway = (monday) => Math.round((startOfWeek(monday) - startOfWeek(new Date())) / (7 * 864e5));
function weekTitle(monday) {
  const k = weeksAway(monday);
  return k === 0 ? 'This week' : k === 1 ? 'Next week' : `Week of ${fmtShortDate(monday)}`;
}
const weekRange = (monday) => `${fmtShortDate(monday)} to ${fmtShortDate(addDays(monday, 6))}`;
const names = (list, max = 4) => (list.length <= max ? list.map((p) => p.name).join(', ')
  : `${list.slice(0, max).map((p) => p.name).join(', ')} and ${list.length - max} more`);
function freeHours(week) {
  if (!week) return 0;
  let n = 0;
  for (let d = 0; d < 7; d++) for (const s of A.SHOWN) if (week[A.idx(d, s)] === '1') n++;
  return n / 2;
}

// ───────── The grid ─────────
// Days across, half hours down. "edit": drag with a mouse, pen or finger to mark a box of time free (or,
// starting on free time, not free), like When2meet; arrow keys move and Space switches one half hour.
// "heat": each half hour is shaded by how many people are free; pointing at one or tabbing to it picks it.
function WeekGrid({ mode, week, onChange, counts, total, monday, label, onPick, picked, describedBy }) {
  const edit = mode === 'edit';
  const body = useRef();
  const drag = useRef(null);
  const previewRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [focusI, setFocusI] = useState(A.idx(0, 36)); // Monday, 6 PM
  const shown = preview || week || A.emptyWeek();
  const show = (w) => { previewRef.current = w; setPreview(w); };
  const cellOf = (el) => el?.closest?.('td[data-i]');
  const cellAt = (e) => { const el = cellOf(document.elementFromPoint(e.clientX, e.clientY)); return el && body.current?.contains(el) ? el : null; };
  const pos = (td) => [Number(td.dataset.d), Number(td.dataset.s)];
  const now = new Date();

  const down = (e) => {
    const td = cellOf(e.target);
    if (!td || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const [d, s] = pos(td);
    setFocusI(A.idx(d, s));
    if (!edit) { onPick?.(A.idx(d, s)); return; }
    e.preventDefault();
    const on = shown[A.idx(d, s)] !== '1';
    drag.current = { d, s, on, id: e.pointerId };
    try { body.current.setPointerCapture(e.pointerId); } catch { /* the drag still works without capture */ }
    show(A.paint(week, d, d, s, s, on));
  };
  const move = (e) => {
    const g = drag.current;
    if (!g) {
      if (!edit && e.pointerType === 'mouse') { const td = cellOf(e.target); if (td) onPick?.(Number(td.dataset.i)); }
      return;
    }
    if (e.pointerId !== g.id) return;
    const td = cellAt(e);
    if (!td) return;
    const [d, s] = pos(td);
    show(A.paint(week, g.d, d, g.s, s, g.on));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    const w = previewRef.current;
    show(null);
    if (w && w !== week) onChange(w);
  };
  const cancel = () => { drag.current = null; show(null); };
  // A finger's touch is captured by the cell it starts on until the grid takes it over; only the grid
  // losing it ends the drag.
  const lost = (e) => { if (e.target === body.current) up(); };
  const key = (e) => {
    const i = focusI, d = Math.floor(i / A.PER_DAY), s = i % A.PER_DAY;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], Home: [0, A.FIRST - s], End: [0, A.LAST - 1 - s] }[e.key];
    if (step) {
      e.preventDefault();
      const nd = Math.min(6, Math.max(0, d + step[0])), ns = Math.min(A.LAST - 1, Math.max(A.FIRST, s + step[1]));
      const ni = A.idx(nd, ns);
      if (edit && e.shiftKey) onChange(A.paint(week, nd, nd, ns, ns, shown[i] === '1'));
      setFocusI(ni);
      body.current.querySelector(`td[data-i="${ni}"]`)?.focus();
    } else if (edit && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      onChange(A.paint(week, d, d, s, s, shown[i] !== '1'));
    }
  };
  const focused = (e) => { const td = cellOf(e.target); if (td) { setFocusI(Number(td.dataset.i)); if (!edit) onPick?.(Number(td.dataset.i)); } };

  const cell = (d, s) => {
    const i = A.idx(d, s);
    const common = { key: d, role: 'gridcell', 'data-i': i, 'data-d': d, 'data-s': s, tabindex: i === focusI ? 0 : -1 };
    if (edit) {
      const on = shown[i] === '1';
      return html`<td ...${common} class=${on ? 'on' : ''} aria-selected=${String(on)} aria-label=${`${A.DAY_LONG[d]} ${A.slotLabel(s)}`}></td>`;
    }
    const n = counts?.[i] || 0;
    const past = monday && A.slotDate(monday, d, s + 1) <= now;
    const cls = [n && n === total ? 'all' : '', picked === i ? 'picked' : '', past ? 'past' : ''].filter(Boolean).join(' ');
    const style = n ? { backgroundColor: `color-mix(in oklab, var(--heat) ${Math.round(18 + 74 * (n / Math.max(total, 1)))}%, var(--panel))` } : undefined;
    return html`<td ...${common} class=${cls} style=${style} aria-label=${`${A.DAY_LONG[d]} ${A.slotLabel(s)}: ${n} of ${total} free`}></td>`;
  };

  return html`<div class="wk-wrap">
    <table class=${'wk ' + (edit ? 'wk-edit' : 'wk-heat')} role="grid" aria-label=${label} aria-describedby=${describedBy}
      aria-readonly=${edit ? undefined : 'true'} aria-multiselectable=${edit ? 'true' : undefined}>
      <thead><tr><td class="wk-corner"></td>${[0, 1, 2, 3, 4, 5, 6].map((d) => html`<th scope="col" key=${d}>
        <span class="wk-dn">${A.DAY_SHORT[d]}</span>${monday && html`<span class="wk-dd">${fmtShortDate(addDays(monday, d)).replace(/^\w+ /, '')}</span>`}</th>`)}</tr></thead>
      <tbody ref=${body} onpointerdown=${down} onpointermove=${move} onpointerup=${up} onpointercancel=${cancel}
        onlostpointercapture=${lost} onkeydown=${key} onfocusin=${focused}>
        ${A.SHOWN.map((s) => html`<tr key=${s} class=${s % 2 ? 'half' : 'hour'}>
          <th scope="row" class="wk-time">${s % 2 ? html`<span class="sr-only">${A.slotLabel(s)}</span>` : A.hourLabel(s)}</th>
          ${[0, 1, 2, 3, 4, 5, 6].map((d) => cell(d, s))}
        </tr>`)}
      </tbody>
    </table>
  </div>`;
}

function HeatLegend({ total }) {
  const swatch = (f) => ({ backgroundColor: `color-mix(in oklab, var(--heat) ${Math.round(18 + 74 * f)}%, var(--panel))` });
  return html`<div class="heat-legend" aria-hidden="true">
    <span>Fewer people free</span>
    ${[0.2, 0.4, 0.6, 0.8].map((f) => html`<i key=${f} style=${swatch(f)}></i>`)}
    <i class="all" style=${swatch(1)}></i><span>Everyone free (${total})</span>
  </div>`;
}

// ───────── Your week ─────────
export function MyAvailability() {
  useTitle('Your week');
  const { api, profile, spaces } = useStore((s) => ({ api: s.api, profile: s.profile, spaces: s.spaces }));
  const res = useAsync(() => api.getAvailability(profile.uid), [api, profile.uid]);
  const [doc, setDoc] = useState(null); // { usual, weeks } being edited
  const [view, setView] = useState('usual');
  const [status, setStatus] = useState(''); // saving | saved | error
  const timer = useRef(null);
  const pending = useRef(null);
  useEffect(() => {
    if (res.data !== undefined && !doc) setDoc({ usual: res.data?.usual || null, weeks: A.tidyWeeks(res.data?.weeks || {}) });
  }, [res.data]);

  const flush = async () => {
    clearTimeout(timer.current);
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    setStatus('saving');
    try {
      const weeks = A.tidyWeeks(d.weeks);
      // Nothing marked anywhere: remove it, rather than keep an empty week
      if (!A.hasAny(d.usual) && !Object.keys(weeks).length) await api.clearAvailability(profile.uid);
      else await api.saveAvailability(profile.uid, { usual: d.usual || A.emptyWeek(), weeks });
      setStatus(pending.current ? 'saving' : 'saved');
    } catch (e) {
      pending.current = pending.current || d;
      setStatus('error');
      toastError(e, 'Your week wasn’t saved. Check your connection and try again.');
    }
  };
  useEffect(() => () => { if (pending.current) flush(); }, []); // leaving the page saves what's left
  const update = (next) => {
    setDoc(next);
    pending.current = next;
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  };

  const weeks = mondays();
  const tabs = [['usual', 'Usual week'], ...weeks.map((m) => [A.mondayKey(m), weekTitle(m)])];
  const monday = view === 'usual' ? null : weeks.find((m) => A.mondayKey(m) === view);
  const changed = !!doc && view !== 'usual' && !!doc.weeks[view];
  const value = !doc ? null : view === 'usual' ? doc.usual : (doc.weeks[view] || doc.usual);
  const onChange = (w) => update(view === 'usual' ? { ...doc, usual: w } : { ...doc, weeks: { ...doc.weeks, [view]: w } });
  const useUsual = () => { const rest = { ...doc.weeks }; delete rest[view]; update({ ...doc, weeks: rest }); };
  const clear = async () => {
    const ok = await confirmDialog(view === 'usual'
      ? { title: 'Clear your usual week?', body: 'Every half hour goes back to not free. Weeks you changed stay as they are.', confirmLabel: 'Clear', danger: true }
      : { title: `Not free ${weekTitle(monday).toLowerCase()}?`, body: 'Your teammates will see you as busy all week. Your usual week doesn’t change.', confirmLabel: 'Mark as busy', danger: true });
    if (ok) onChange(A.emptyWeek());
  };
  const mine = spaces.filter((s) => s.subteamId && (profile.subteams || []).includes(s.subteamId) && canSeeSpace(s, profile));
  const hrs = freeHours(value);

  return html`<div class="content">
    <div class="page-head">
      <div><h1>Your week</h1><p>Mark when you can usually come in or meet. It repeats every week. Teammates see when you’re free or busy, never why.</p></div>
      ${mine.length ? html`<div class="actions">${mine.map((s) => html`<a key=${s.id} class="btn" href=${href(`/s/${s.id}/availability`)}><${Icon} name="users" />When ${subteamById(s.subteamId)?.name || s.name} is free</a>`)}</div>` : null}
    </div>
    ${res.error ? html`<${Notice} kind="bad">Your week couldn’t be loaded. Refresh the page to try again.</${Notice}>`
      : !doc ? html`<${Loading} />` : html`
      <div class="avail-bar">
        <${Seg} options=${tabs} value=${view} onChange=${setView} label="Which week" />
        <span class="small muted" aria-live="polite">${status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'error'
          ? html`<span class="import-bad">Not saved.</span> <button class="link-btn" onClick=${() => { pending.current = pending.current || doc; flush(); }}>Try again</button>` : ''}</span>
      </div>
      <section class="panel"><div class="panel-body">
        <div class="avail-status">
          <p class="small" style="margin:0">${view === 'usual'
            ? (doc.usual && doc.usual.includes('1') ? 'Repeats every week unless you change one.' : 'You haven’t marked any time yet.')
            : changed ? html`Different from your usual week. <button class="link-btn" onClick=${useUsual}>Go back to my usual week</button>`
            : 'Same as your usual week. Changes here count for this week only.'}
            ${hrs ? html` <span class="muted">${plural(hrs, 'hour')} free.</span>` : ''}</p>
          <button class="btn btn-sm btn-quiet" onClick=${clear}><${Icon} name="trash" />${view === 'usual' ? 'Clear' : 'Not free this week'}</button>
        </div>
        <p class="small muted" id="wk-help" style="margin:0 0 12px">Drag across the grid to mark time free. Start on free time to clear it. Keyboard: arrow keys and Space.</p>
        <${WeekGrid} mode="edit" week=${value} onChange=${onChange} monday=${monday} describedBy="wk-help"
          label=${view === 'usual' ? 'Your usual week' : `${weekTitle(monday)}, ${weekRange(monday)}`} />
      </div></section>`}
  </div>`;
}

// ───────── When a subteam is free ─────────
export function SpaceAvailability({ spaceId }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId));
  const team = space ? subteamById(space.subteamId) : null;
  useTitle(team ? `When ${team.name} is free` : 'Availability');
  const members = useMembers();
  const [who, setWho] = useState('team');
  const [offset, setOffset] = useState(0);
  const [len, setLen] = useState(2);
  const [picked, setPicked] = useState(null);
  const monday = useMemo(() => addDays(startOfWeek(new Date()), 7 * offset), [offset]);
  const teamPeople = useMemo(() => (team ? members.filter((m) => (m.subteams || []).includes(team.id)) : []), [members, team]);
  const people = who === 'team' ? teamPeople : members;
  const uidKey = who === 'team' ? teamPeople.map((m) => m.uid).join(',') : '*';
  const res = useAsync(() => (!members.length ? Promise.resolve(null) : who === 'team'
    ? (teamPeople.length ? api.listAvailability(teamPeople.map((m) => m.uid)) : Promise.resolve([]))
    : api.listAvailability()), [api, members.length, uidKey]);
  const group = useMemo(() => A.groupWeek(people, res.data || [], monday), [people, res.data, monday]);
  const best = useMemo(() => A.bestTimes(group, monday, { length: len, limit: 5 }), [group, monday, len]);

  if (!space) return html`<div class="content"><${Empty} title="This space doesn’t exist">It may have been deleted.</${Empty}></div>`;
  if (!canSeeSpace(space, profile)) return html`<div class="content"><${Empty} title=${`You can’t open #${space.name}`}>It’s a private space. Ask an admin to add you.</${Empty}></div>`;
  const sub = subsidiaryById(space.subsidiaryId);
  const crumbs = html`<div class="crumbs">${sub && html`<span>${sub.name}</span><${Icon} name="chevronRight" />`}<a href=${href('/s/' + space.id)}>${space.name}</a><${Icon} name="chevronRight" /><span>Availability</span></div>`;
  if (!team) {
    return html`<div class="content">${crumbs}<${Empty} title="This space isn’t linked to a subteam">${isLead(profile)
      ? 'Link it to its subteam in the space’s settings to see when the team is free.' : 'A lead can link it to its subteam to show when the team is free.'}</${Empty}></div>`;
  }
  const lead = isLead(profile);
  const loading = !members.length || (res.loading && !res.data);
  const teamWord = who === 'team' ? team.name : 'the club';
  const book = ({ day, slot }) => {
    const start = A.slotDate(monday, day, slot);
    openEventEditor(null, {
      start, end: new Date(start.getTime() + len * 30 * 60e3), type: 'meeting',
      title: who === 'team' ? `${team.name} meeting` : 'Meeting', subteams: who === 'team' ? [team.id] : [],
    });
  };
  const pd = picked == null ? null : { day: Math.floor(picked / A.PER_DAY), slot: picked % A.PER_DAY };
  const pFree = picked == null ? [] : group.freeAt(picked);
  const pBusy = picked == null ? [] : group.set.filter((m) => !pFree.includes(m));
  const meNotSet = group.unset.some((p) => p.uid === profile.uid) && teamPeople.some((p) => p.uid === profile.uid);

  return html`<div class="content wide">
    ${crumbs}
    <div class="page-head">
      <div><h1>When ${team.name} is free</h1><p>From the weeks people mark in the portal. Darker means more people are free.</p></div>
      <div class="actions"><a class="btn" href="#/availability"><${Icon} name="edit" />Edit my week</a></div>
    </div>
    ${meNotSet && html`<div style="margin-bottom:16px"><${Notice} icon="clock">You haven’t marked your week yet, so you’re not counted here. <a href="#/availability">Mark when you’re free</a>.</${Notice}></div>`}
    <div class="avail-bar">
      <div class="week-nav">
        <button class="btn btn-icon btn-sm" aria-label="Previous week" disabled=${offset === 0} onClick=${() => { setOffset(offset - 1); setPicked(null); }}><${Icon} name="chevronLeft" /></button>
        <span class="week-label" aria-live="polite"><b>${weekTitle(monday)}</b> <span class="muted small">${weekRange(monday)}</span></span>
        <button class="btn btn-icon btn-sm" aria-label="Next week" disabled=${offset >= WEEKS_AHEAD - 1} onClick=${() => { setOffset(offset + 1); setPicked(null); }}><${Icon} name="chevronRight" /></button>
      </div>
      <${Seg} label="Whose time" value=${who} onChange=${(v) => { setWho(v); setPicked(null); }}
        options=${[['team', `${team.name} (${teamPeople.length})`], ['everyone', `Everyone (${members.length})`]]} />
    </div>
    ${loading ? html`<${Loading} />` : res.error ? html`<${Notice} kind="bad">Availability couldn’t be loaded. Refresh the page to try again.</${Notice}>` : !people.length
      ? html`<${Empty} title=${`Nobody has picked ${team.name} yet`}>People add subteams on their profile.</${Empty}>`
      : html`<p class="small muted" style="margin:-4px 0 12px">${group.set.length} of ${plural(people.length, 'person', 'people')} marked their week.${group.unset.length ? ` Not yet: ${names(group.unset, 6)}.` : ''}</p>
      <div class="avail-layout">
        <section class="panel"><div class="panel-body">
          ${group.set.length ? html`<p class="sr-only" id="heat-help">Each cell is a half hour. Use the arrow keys to move between them; the panel next to the grid lists who’s free.</p>
            <${WeekGrid} mode="heat" counts=${group.counts} total=${group.set.length} monday=${monday} picked=${picked} onPick=${setPicked}
              describedBy="heat-help" label=${`When ${teamWord} is free, ${weekRange(monday)}`} />
            <${HeatLegend} total=${group.set.length} />`
          : html`<${Empty} title="Nobody has marked their week yet">Once people mark when they’re free, it shows up here. <a href="#/availability">Mark yours</a>.</${Empty}>`}
        </div></section>
        <div class="avail-side">
          <section class="panel best-panel" aria-labelledby="best-h">
            <div class="panel-head"><h2 id="best-h">Best times</h2>
              <${Seg} label="Meeting length" value=${len} onChange=${setLen} options=${[[2, '1 hr'], [3, '1½ hr'], [4, '2 hr']]} /></div>
            <div class="panel-body">${!group.set.length ? html`<p class="muted" style="margin:6px 0">Nobody has marked their week yet.</p>`
              : !best.length ? html`<p class="muted" style="margin:6px 0">No ${len === 2 ? 'hour' : 'block that long'} left ${weeksAway(monday) ? 'that week' : 'this week'} when anyone is free.</p>`
              : html`<ul class="best-list">${best.map((b) => html`<li key=${b.day + '-' + b.slot}>
                <span class="grow"><b>${A.DAY_LONG[b.day]}, ${fmtShortDate(addDays(monday, b.day))}</b>
                  <span class="meta">${A.rangeLabel(b.slot, b.span)}</span>
                  <span class="small">${b.free.length === group.set.length ? html`<b class="ok-text">Everyone free</b>` : `${b.free.length} of ${group.set.length} free`}${b.busy.length ? html`<span class="muted">. Busy: ${names(b.busy)}</span>` : ''}</span></span>
                ${lead && html`<button class="btn btn-sm" onClick=${() => book(b)} aria-label=${`Add a meeting on ${A.DAY_LONG[b.day]} at ${A.slotLabel(b.slot)} to the calendar`}><${Icon} name="calendar" />Add</button>`}
              </li>`)}</ul>`}</div>
          </section>
          <section class="panel slot-panel" aria-labelledby="slot-h">
            <div class="panel-head"><h2 id="slot-h">${pd ? `${A.DAY_LONG[pd.day]}, ${A.slotLabel(pd.slot)}` : 'Who’s free'}</h2>${pd && html`<span class="small muted">${pFree.length} of ${group.set.length}</span>`}</div>
            <div class="panel-body">${!pd ? html`<p class="muted" style="margin:6px 0">Point at a half hour, or tap it, to see who’s free.</p>` : html`
              <${People} title="Free" list=${pFree} />
              <${People} title="Busy" list=${pBusy} />
              ${group.unset.length ? html`<${People} title="Haven’t marked their week" list=${group.unset} />` : null}
              ${lead && html`<button class="btn btn-sm" onClick=${() => book(pd)}><${Icon} name="calendar" />Plan a meeting at ${A.slotLabel(pd.slot)}</button>`}`}
            </div>
          </section>
        </div>
      </div>`}
  </div>`;
}

function People({ title, list }) {
  if (!list.length) return null;
  return html`<div class="people-inline-group"><span class="tiny muted">${title} (${list.length})</span>
    <div class="people-inline">${list.slice(0, 14).map((p) => html`<a key=${p.uid} href=${href('/members/' + p.uid)}><${Avatar} person=${p} size=${22} />${p.name}</a>`)}
      ${list.length > 14 ? html`<span class="small muted">and ${list.length - 14} more</span>` : null}</div></div>`;
}

// ───────── On a subteam's space: the best times this week ─────────
export function TeamAvailability({ space, team }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const members = useMembers();
  const people = members.filter((m) => (m.subteams || []).includes(team.id));
  const key = people.map((p) => p.uid).join(',');
  const res = useAsync(() => (people.length ? api.listAvailability(people.map((p) => p.uid)) : Promise.resolve([])), [api, key]);
  const monday = startOfWeek(new Date());
  const group = A.groupWeek(people, res.data || [], monday);
  const best = A.bestTimes(group, monday, { length: 2, limit: 3 });
  const meNotSet = group.unset.some((p) => p.uid === profile.uid);
  const page = href(`/s/${space.id}/availability`);
  return html`<section class="panel" aria-labelledby="sp-free-h">
    <div class="panel-head"><h2 id="sp-free-h">Best times this week</h2><a href=${page}>When ${team.name} is free</a></div>
    <div class="panel-body">${!members.length || (res.loading && !res.data) ? html`<${Loading} />`
      : !people.length ? html`<p class="muted" style="margin:6px 0">Nobody has picked ${team.name} on their profile yet.</p>`
      : !group.set.length ? html`<p class="muted" style="margin:6px 0">Nobody on ${team.name} has marked their week yet. <a href="#/availability">Mark yours</a>.</p>`
      : !best.length ? html`<p class="muted" style="margin:6px 0">No hour left this week when anyone on ${team.name} is free.</p>`
      : html`<ul class="best-list">${best.map((b) => html`<li key=${b.day + '-' + b.slot}><span class="grow">
          <b>${A.DAY_LONG[b.day]}</b> <span class="muted">${A.rangeLabel(b.slot, b.span)}</span>
          <span class="small">${b.free.length === group.set.length ? html`<b class="ok-text">Everyone free</b>` : `${b.free.length} of ${group.set.length} free`}</span></span></li>`)}</ul>`}
      ${people.length && group.set.length ? html`<p class="small muted" style="margin:10px 0 0">${group.set.length} of ${people.length} marked their week.${meNotSet ? html` <a href="#/availability">Mark yours</a>.` : ''}</p>` : null}
    </div>
  </section>`;
}

// ───────── Home: a prompt for people who haven't marked their week ─────────
// Shows every time someone opens the portal until they've saved a week (their availability document
// exists). "Not now" only puts it away until the next time they open the portal.
const NUDGE_KEY = 'er-week-nudge-later';
export function WeekNudge() {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem(NUDGE_KEY) === '1'; } catch { return false; } });
  const res = useAsync(() => (hidden ? Promise.resolve(true) : api.getAvailability(profile.uid)), [api, profile.uid, hidden]);
  if (hidden || res.loading || res.error || res.data) return null;
  const hide = () => { try { sessionStorage.setItem(NUDGE_KEY, '1'); } catch { /* ignore */ } setHidden(true); };
  return html`<div class="notice info week-nudge"><${Icon} name="clock" />
    <div class="grow"><b>Fill out your weekly schedule.</b> Mark when you’re usually free so your subteam can find times to meet.</div>
    <div class="row" style="gap:8px"><a class="btn btn-sm" href="#/availability">Mark my week</a><button class="btn btn-sm btn-quiet" onClick=${hide}>Not now</button></div>
  </div>`;
}
