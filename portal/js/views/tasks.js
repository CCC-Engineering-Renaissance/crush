// Tasks: a kanban board per space, plus "My tasks" across every space.
import { html, useState, useEffect, useMemo, useRef, Icon, Avatar, Modal, openModal, Field, MultiSelect, Seg, Menu, Loading, Empty, useAsync, toast, toastError, confirmDialog } from '../lib/ui.js';
import { useStore, setState, getState, isLead, spaceById, canSeeSpace, visibleSpaces, spaceLabel } from '../lib/store.js';
import { useRoute, href, go } from '../lib/router.js';
import { isoDate, parseIsoDate, fmtShortDate, addDays, startOfDay, relTime } from '../lib/time.js';
import { Markdown, plural } from '../lib/text.js';
import { useTitle, SpaceIcon } from './common.js';
import { NoAccess } from './spaces.js';
import { openTaskImport } from './task-import.js';

export const COLUMNS = [['todo', 'To do'], ['doing', 'In progress'], ['blocked', 'Blocked'], ['done', 'Done']];
const PRIORITY = { high: 'High', normal: 'Normal', low: 'Low' };

export function useMembers() {
  const api = useStore((s) => s.api);
  const cached = useStore((s) => s.membersCache);
  useEffect(() => { if (!getState().membersCache) api.listMembers().then((m) => setState({ membersCache: m })).catch(() => {}); }, [api]);
  return cached || [];
}

export const dueLabel = (due, status) => {
  if (!due) return null;
  if (status === 'done') return ['Was due ' + fmtShortDate(parseIsoDate(due)), false];
  const today = isoDate(new Date());
  if (due < today) return ['Overdue, ' + fmtShortDate(parseIsoDate(due)), true];
  if (due === today) return ['Due today', false];
  return ['Due ' + fmtShortDate(parseIsoDate(due)), false];
};

// Most urgent first: overdue and soonest due at the top, high priority ahead of the rest on the same day,
// tasks with no date last (in the order they were added). Finished tasks: most recently finished first.
const when = (v) => (v ? new Date(v).getTime() || 0 : 0);
export function byUrgency(a, b) {
  if (a.status === 'done' || b.status === 'done') return (b.status === 'done') - (a.status === 'done') || when(b.completedAt) - when(a.completedAt);
  return (a.due || '9999').localeCompare(b.due || '9999') || (b.priority === 'high') - (a.priority === 'high') || (a.order || 0) - (b.order || 0);
}

// Finishing (or reopening) a task, from anywhere it's shown. People on the task can always do it;
// so can anyone who may edit the space. Finishing offers an Undo for a few seconds.
export async function setTaskDone(t, done, { canEdit, undo = true } = {}) {
  const { api, profile } = getState();
  const save = (status) => api.saveTask({ id: t.id, spaceId: t.spaceId, status, order: t.order || Date.now(), completedAt: status === 'done' ? new Date() : null }, profile, { assigneeOnly: !canEdit });
  await save(done ? 'done' : t.status === 'done' ? 'todo' : t.status);
  if (done && undo) toast(`Done: ${t.title}`, { timeout: 6000, action: { label: 'Undo', run: () => save(t.status === 'done' ? 'todo' : t.status).catch(toastError) } });
}

// The round tick beside a task. Filled when it's done; click to flip it.
export function DoneCheck({ t, spaceId, canMove, canEdit, onChange, size = 22 }) {
  const [busy, setBusy] = useState(false);
  const done = t.status === 'done';
  const flip = async (e) => {
    e.stopPropagation(); e.preventDefault();
    if (busy) return;
    setBusy(true);
    try { await setTaskDone({ ...t, spaceId: t.spaceId || spaceId }, !done, { canEdit }); onChange?.(); } catch (x) { toastError(x); }
    setBusy(false);
  };
  if (!canMove) return html`<span class=${'done-check off' + (done ? ' on' : '')} style=${`--s:${size}px`} title=${done ? 'Done' : 'Only leads and people on this task can finish it'}>${done && html`<${Icon} name="check" size=${Math.round(size * 0.62)} />`}</span>`;
  return html`<button type="button" class=${'done-check' + (done ? ' on' : '') + (busy ? ' busy' : '')} style=${`--s:${size}px`} role="checkbox" aria-checked=${String(done)}
    aria-label=${(done ? 'Done. Mark as not done: ' : 'Mark as done: ') + t.title} title=${done ? 'Mark as not done' : 'Mark as done'} onClick=${flip}><${Icon} name="check" size=${Math.round(size * 0.62)} /></button>`;
}

// ───────── My tasks ─────────
export function MyTasks() {
  useTitle('Tasks');
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const spaces = useStore((s) => visibleSpaces(s));
  const spaceIds = spaces.map((s) => s.id).join(',');
  const [tick, setTick] = useState(0);
  const res = useAsync(() => api.listMyTasks(profile.uid, spaceIds ? spaceIds.split(',') : []), [api, profile.uid, tick, spaceIds]);
  const tasks = res.data || [];
  // A subtask shows its main task's name, which may not be on this list
  const parents = useAsync(async () => {
    const need = [...new Set(tasks.filter((t) => t.parentId).map((t) => `${t.spaceId}/${t.parentId}`))];
    const got = await Promise.all(need.map((k) => api.getTask(...k.split('/')).catch(() => null)));
    return Object.fromEntries(got.filter(Boolean).map((t) => [t.id, t]));
  }, [api, res.data]);
  const today = isoDate(new Date()), weekOut = isoDate(addDays(new Date(), 7));
  const groups = [
    ['Overdue', tasks.filter((t) => t.status !== 'done' && t.due && t.due < today)],
    ['Due this week', tasks.filter((t) => t.status !== 'done' && t.due && t.due >= today && t.due <= weekOut)],
    ['Later', tasks.filter((t) => t.status !== 'done' && t.due && t.due > weekOut)],
    ['No due date', tasks.filter((t) => t.status !== 'done' && !t.due)],
    ['Done', tasks.filter((t) => t.status === 'done').sort(byUrgency).slice(0, 10)],
  ].filter(([, l]) => l.length).map(([label, l]) => [label, label === 'Done' ? l : l.slice().sort(byUrgency)]);
  return html`<div class="content">
    <div class="page-head"><div><h1>Tasks</h1><p>Everything assigned to you, across every space. Tick the circle when one is done.</p></div></div>
    ${res.loading && !res.data ? html`<${Loading} />` : !groups.length
      ? html`<div class="panel"><${Empty} title="Nothing assigned to you">Open a space’s board to pick something up, or ask a lead what needs doing.</${Empty}></div>`
      : groups.map(([label, list]) => html`<section key=${label} style="margin-bottom:20px">
          <h2 class="section-title" style="margin-top:0">${label} <span class="muted small" style="font-weight:500">${list.length}</span></h2>
          <div class="panel"><ul class="list list-flush">${list.map((t) => {
            const sp = spaceById(t.spaceId); const d = dueLabel(t.due, t.status);
            return html`<li key=${t.id}>
              <${DoneCheck} t=${t} canMove onChange=${() => setTick((n) => n + 1)} size=${24} />
              <span class="grow"><a class="title" href=${href(`/s/${t.spaceId}/board?task=${t.id}`)} style=${t.status === 'done' ? 'text-decoration:line-through;color:var(--text-3)' : ''}>${parents.data?.[t.parentId] && html`<span class="muted" style="font-weight:500">${parents.data[t.parentId].title} › </span>`}${t.title}</a>
                <div class="meta">${sp ? `#${spaceLabel(sp)}` : ''}${t.status !== 'todo' && t.status !== 'done' ? `, ${COLUMNS.find(([k]) => k === t.status)?.[1]}` : ''}</div></span>
              ${d && html`<span class="small nowrap" style=${d[1] ? 'color:var(--bad);font-weight:700' : 'color:var(--text-3)'}>${d[0]}</span>`}
            </li>`;
          })}</ul></div></section>`)}
    <details class="board-links"><summary>Open a space’s board</summary>
      <div class="chips">${spaces.map((s) => html`<a key=${s.id} class="chip chip-toggle" style="text-decoration:none" href=${href(`/s/${s.id}/board`)}><${SpaceIcon} space=${s} size=${14} />${spaceLabel(s)}</a>`)}</div>
    </details>
  </div>`;
}

// ───────── Board ─────────
export function Board({ spaceId }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId));
  useTitle(space ? `${space.name} board` : 'Board');
  const route = useRoute();
  const members = useMembers();
  const [tasks, setTasks] = useState(null);
  const [mine, setMine] = useState(false);
  const [subCards, setSubCards] = useState(false);
  const [oldDone, setOldDone] = useState(false);   // Done shows the last two weeks until asked for the rest
  // By status (the usual columns) or by person (a column for each assignee); remembered on this device
  const [view, setView] = useState(() => { try { return localStorage.getItem('er-board-view') === 'person' ? 'person' : 'status'; } catch { return 'status'; } });
  const pickView = (v) => { setView(v); try { localStorage.setItem('er-board-view', v); } catch { /* private mode */ } };
  const [q, setQ] = useState('');
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);
  const allowed = canSeeSpace(space, profile);
  const canEdit = allowed && (isLead(profile) || !!space?.memberEdit);
  useEffect(() => (allowed ? api.watchTasks(spaceId, setTasks, (e) => { setTasks([]); toastError(e); }) : undefined), [api, spaceId, allowed]);

  // Open a task straight from a link (#/s/<space>/board?task=<id>)
  const opened = useRef(false);
  useEffect(() => {
    const id = route.query.get('task');
    if (id && tasks && !opened.current) {
      const t = tasks.find((x) => x.id === id);
      if (t) { opened.current = true; openTask(t, spaceId); }
    }
  }, [tasks]);

  if (!space) return html`<div class="content"><${Empty} title="This space doesn’t exist">It may have been deleted.</${Empty}></div>`;
  if (!allowed) return html`<div class="content"><${NoAccess} space=${space} /></div>`;
  // Subtasks live inside their main task's card unless "As cards" is on. "Mine" always shows the
  // ones assigned to you. A subtask whose main task is gone counts as a main task.
  const all = tasks || [];
  const byId = new Map(all.map((t) => [t.id, t]));
  const parentOf = (t) => (t.parentId && byId.get(t.parentId)) || null;
  const kids = {};
  all.forEach((t) => { if (parentOf(t)) (kids[t.parentId] ||= []).push(t); });
  const hit = (t) => !q || t.title.toLowerCase().includes(q.toLowerCase());
  const shown = all.filter((t) => {
    const mineOk = !mine || t.assignees?.includes(profile.uid);
    if (parentOf(t)) return (subCards || mine) && mineOk && hit(t);
    return mineOk && (hit(t) || (kids[t.id] || []).some(hit));
  });

  const move = async (t, status) => {
    if (t.status === status) return;
    const assignee = t.assignees?.includes(profile.uid);
    if (!canEdit && !assignee) { toast('Only leads and people on this task can move it.', { kind: 'bad' }); return; }
    setTasks((cur) => cur.map((x) => (x.id === t.id ? { ...x, status } : x)));
    try { await api.saveTask({ id: t.id, spaceId, status, order: Date.now(), completedAt: status === 'done' ? new Date() : null }, profile, { assigneeOnly: !canEdit }); }
    catch (e) { toastError(e); }
  };

  // By person: every task and subtask under each person it's assigned to (so a shared task shows in each
  // of their columns), then the ones nobody has. Most urgent first: blocked, in progress, to do, done.
  const byPerson = () => {
    const list = all.filter((t) => (!mine || t.assignees?.includes(profile.uid)) && hit(t));
    const uids = [...new Set(list.flatMap((t) => t.assignees || []))];
    const people = uids.map((uid) => members.find((m) => m.uid === uid) || { uid, name: 'Former member' })
      .sort((a, b) => (b.uid === profile.uid) - (a.uid === profile.uid) || a.name.localeCompare(b.name));
    const rank = { blocked: 0, doing: 1, todo: 2, done: 3 };
    const sorted = (l) => l.slice().sort((a, b) => rank[a.status] - rank[b.status] || (a.due || '9999').localeCompare(b.due || '9999') || (a.order || 0) - (b.order || 0));
    const cols = [...people.map((p) => ({ key: p.uid, person: p, tasks: sorted(list.filter((t) => t.assignees?.includes(p.uid))) })),
      { key: 'nobody', person: null, tasks: sorted(list.filter((t) => !t.assignees?.length)) }];
    return html`<div class="board by-person">${cols.map((c) => html`<section key=${c.key} class="column" aria-label=${c.person ? c.person.name : 'Nobody yet'}>
      <div class="column-head">${c.person ? html`<${Avatar} person=${c.person} size=${22} /><span class="who">${c.person.uid === profile.uid ? 'You' : c.person.name}</span>` : 'Nobody yet'}
        <span class="n">${c.tasks.filter((t) => t.status !== 'done').length} open</span></div>
      ${canEdit && html`<${QuickAdd} spaceId=${spaceId} status="todo" assignees=${c.person ? [c.person.uid] : []} />`}
      ${c.tasks.map((t) => html`<${Card} key=${t.id} t=${t} members=${members} parent=${parentOf(t)} kids=${kids[t.id]} spaceId=${spaceId} showStatus canEdit=${canEdit} canMove=${canEdit || !!t.assignees?.includes(profile.uid)} />`)}
      ${!c.tasks.length && html`<p class="tiny muted" style="padding:4px 6px;margin:0">Nothing here.</p>`}
    </section>`)}</div>`;
  };

  return html`<div class="content wide">
    <div class="crumbs"><a href=${href('/s/' + space.id)} class="row" style="gap:4px"><${SpaceIcon} space=${space} size=${15} />${space.name}</a><${Icon} name="chevronRight" /><span>Task board</span></div>
    <div class="page-head">
      <div><h1>#${space.name} tasks</h1><p>${view === 'person' ? 'Who’s on what, most urgent first. Tick the circle when a task is done.' : canEdit ? 'Tick the circle when a task is done. Open a card to change anything else.' : 'Leads manage this board. You can move tasks assigned to you.'}</p></div>
      <div class="actions">
        <div class="search" style="width:220px"><${Icon} name="search" /><input class="input" type="search" placeholder="Find a task" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
        <${Seg} label="View" value=${view} onChange=${pickView} options=${[['status', 'By status'], ['person', 'By person']]} />
        <${Seg} label="Show" value=${mine ? 'mine' : 'all'} onChange=${(v) => setMine(v === 'mine')} options=${[['all', 'Everyone'], ['mine', 'Mine']]} />
        <${Menu} label="More board options" btnClass="btn btn-icon" items=${[
          view === 'status' && Object.keys(kids).length > 0 && { label: subCards ? 'Keep subtasks inside their task' : 'Show subtasks as their own cards', icon: 'tasks', onClick: () => setSubCards(!subCards) },
          canEdit && { label: 'Import tasks from a CSV file', icon: 'upload', onClick: () => openTaskImport({ space, tasks: tasks || [], members }) },
        ]} />
      </div>
    </div>
    ${!tasks ? html`<${Loading} />` : view === 'person' ? byPerson() : html`<div class="board">
      ${COLUMNS.map(([key, label]) => {
        const every = shown.filter((t) => t.status === key).sort(byUrgency);
        // Done keeps the last two weeks in view, so the column doesn't grow for ever
        const cutoff = Date.now() - 14 * 864e5;
        const list = key === 'done' && !oldDone && !q ? every.filter((t) => !t.completedAt || when(t.completedAt) >= cutoff) : every;
        const hidden = every.length - list.length;
        return html`<section key=${key} class=${'column col-' + key + (over === key ? ' drop' : '')} aria-label=${label}
          onDragOver=${(e) => { if (dragId) { e.preventDefault(); setOver(key); } }}
          onDragLeave=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
          onDrop=${(e) => { e.preventDefault(); setOver(null); const t = (tasks || []).find((x) => x.id === dragId); setDragId(null); if (t) move(t, key); }}>
          <div class="column-head">${label}<span class="n">${every.length}</span></div>
          ${canEdit && key !== 'done' && html`<${QuickAdd} spaceId=${spaceId} status=${key} />`}
          ${list.map((t) => html`<${Card} key=${t.id} t=${t} members=${members} dragging=${dragId === t.id} parent=${parentOf(t)} kids=${kids[t.id]}
            draggable=${canEdit || t.assignees?.includes(profile.uid)} onDragStart=${() => setDragId(t.id)} onDragEnd=${() => { setDragId(null); setOver(null); }} spaceId=${spaceId}
            canEdit=${canEdit} canMove=${canEdit || !!t.assignees?.includes(profile.uid)} />`)}
          ${hidden > 0 && html`<button class="btn btn-sm btn-quiet add-task" onClick=${() => setOldDone(true)}>Show ${hidden} finished earlier</button>`}
          ${!every.length && html`<p class="tiny muted" style="padding:4px 6px;margin:0">${key === 'done' ? 'Finished work lands here.' : 'Nothing here.'}</p>`}
        </section>`;
      })}
    </div>`}
  </div>`;
}

function Card({ t, members, dragging, draggable, onDragStart, onDragEnd, spaceId, parent, kids, showStatus, canMove, canEdit }) {
  const d = dueLabel(t.due, t.status);
  const done = (kids || []).filter((k) => k.status === 'done').length;
  const people = (t.assignees || []).map((uid) => members.find((m) => m.uid === uid) || { uid, name: '?' });
  // The tick and the card's own button sit side by side: a button can't hold another button.
  return html`<div class=${'task' + (dragging ? ' dragging' : '') + (t.status === 'done' ? ' is-done' : '')} draggable=${draggable ? 'true' : 'false'}
    onDragStart=${(e) => { if (!onDragStart) return; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); onDragStart(); }} onDragEnd=${onDragEnd}>
    <${DoneCheck} t=${t} spaceId=${spaceId} canMove=${canMove} canEdit=${canEdit} />
    <button type="button" class="task-open" onClick=${() => openTask(t, spaceId)}>
      ${parent && html`<span class="t-parent">Part of ${parent.title}</span>`}
      <span class="t">${t.title}</span>
      ${kids?.length > 0 && html`<span class="t-progress"><span class="bar" aria-hidden="true"><i style=${`width:${Math.round((done / kids.length) * 100)}%`}></i></span>${done} of ${kids.length} subtasks done</span>`}
      <span class="foot">
        ${t.priority === 'high' && t.status !== 'done' && html`<span class="prio-pill">High priority</span>`}
        ${showStatus && html`<span class="t-status"><i class=${'st-' + t.status} aria-hidden="true"></i>${COLUMNS.find(([k]) => k === t.status)?.[1]}</span>`}
        ${d && html`<span class=${'due' + (d[1] && t.status !== 'done' ? ' late' : '')}>${d[0]}</span>`}
        <span class="spacer"></span>
        ${people.length > 0 && html`<span class="avatars">${people.slice(0, 3).map((p) => html`<${Avatar} key=${p.uid} person=${p} size=${22} />`)}</span>`}
      </span>
    </button>
  </div>`;
}

function QuickAdd({ spaceId, status, assignees = [] }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const add = async () => {
    if (!title.trim()) { setOpen(false); return; }
    try {
      await api.saveTask({ spaceId, title: title.trim(), description: '', status, assignees, due: null, priority: 'normal', labels: [], order: Date.now(), completedAt: null }, profile);
      setTitle('');
    } catch (e) { toastError(e); }
  };
  if (!open) return html`<button class="btn btn-sm btn-quiet add-task" onClick=${() => setOpen(true)}><${Icon} name="plus" />Add task</button>`;
  return html`<div style="margin-bottom:8px"><input class="input" autofocus value=${title} placeholder="Task name, then Enter" maxlength="200"
    onInput=${(e) => setTitle(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { setTitle(''); setOpen(false); } }} onBlur=${() => { if (!title.trim()) setOpen(false); }} /></div>`;
}

export function openTask(t, spaceId) { openModal((close) => html`<${TaskEditor} task=${t} spaceId=${spaceId} close=${close} />`, {}); }

function TaskEditor({ task, spaceId, close }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId));
  const members = useMembers();
  const canEdit = canSeeSpace(space, profile) && (isLead(profile) || !!space?.memberEdit);
  // The board, live: this task's subtasks, its main task and the "Part of" choices
  const [board, setBoard] = useState([]);
  useEffect(() => api.watchTasks(spaceId, setBoard, () => setBoard([])), [api, spaceId]);
  const subs = board.filter((x) => x.parentId === task.id).sort((a, b) => (a.order || 0) - (b.order || 0));
  const parent = board.find((x) => x.id === task.parentId) || null;
  const mains = board.filter((x) => x.id !== task.id && !x.parentId).sort((a, b) => a.title.localeCompare(b.title));
  const [f, setF] = useState({ title: task.title, description: task.description || '', status: task.status, assignees: task.assignees || [], due: task.due || '', priority: task.priority || 'normal', parentId: task.parentId || '' });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newSub, setNewSub] = useState('');
  const mayDelete = (t) => isLead(profile) || (canEdit && t.createdBy === profile.uid);
  const switchTo = (t) => { close(); openTask(t, spaceId); };
  const save = async () => {
    if (!f.title.trim()) return;
    setBusy(true);
    try {
      if (canEdit) await api.saveTask({ id: task.id, spaceId, title: f.title.trim(), description: f.description.trim(), status: f.status, assignees: f.assignees, due: f.due || null, priority: f.priority, labels: task.labels || [], order: task.order || Date.now(), completedAt: f.status === 'done' ? (task.completedAt || new Date()) : null, parentId: subs.length ? null : (f.parentId || null) }, profile);
      else await api.saveTask({ id: task.id, spaceId, status: f.status, order: task.order || Date.now(), completedAt: f.status === 'done' ? new Date() : null }, profile, { assigneeOnly: true });
      toast('Task saved.'); close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  // Finish (or reopen) it in one click. Any other edits made in this window are saved with it.
  const finish = async () => {
    const status = task.status === 'done' ? 'todo' : 'done';
    setBusy(true);
    try {
      if (canEdit && f.title.trim()) await api.saveTask({ id: task.id, spaceId, title: f.title.trim(), description: f.description.trim(), status, assignees: f.assignees, due: f.due || null, priority: f.priority, labels: task.labels || [], order: task.order || Date.now(), completedAt: status === 'done' ? new Date() : null, parentId: subs.length ? null : (f.parentId || null) }, profile);
      else await api.saveTask({ id: task.id, spaceId, status, order: task.order || Date.now(), completedAt: status === 'done' ? new Date() : null }, profile, { assigneeOnly: true });
      toast(status === 'done' ? `Done: ${f.title.trim() || task.title}` : 'Task reopened.'); close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  const remove = async () => {
    const n = subs.length;
    const body = n ? `“${task.title}” and its ${n === 1 ? 'subtask' : n + ' subtasks'} will be removed from the board.` : `“${task.title}” will be removed from the board.`;
    if (!(await confirmDialog({ title: 'Delete this task?', body, confirmLabel: 'Delete task', danger: true }))) return;
    // Subtasks you couldn't delete on their own stay on the board as tasks of their own
    const keep = subs.filter((x) => !mayDelete(x));
    try {
      await api.deleteTask({ id: task.id, spaceId }, { remove: subs.filter(mayDelete).map((x) => x.id), detach: keep.map((x) => x.id) });
      toast(keep.length ? `Task deleted. ${keep.length === 1 ? 'One subtask was' : keep.length + ' subtasks were'} made by someone else, so ${keep.length === 1 ? 'it stays' : 'they stay'} as a task of ${keep.length === 1 ? 'its' : 'their'} own.` : 'Task deleted.');
      close();
    } catch (e) { toastError(e); }
  };
  const toggleSub = async (x) => {
    try { await api.saveTask({ id: x.id, spaceId, status: x.status === 'done' ? 'todo' : 'done', order: x.order || Date.now(), completedAt: x.status === 'done' ? null : new Date() }, profile, { assigneeOnly: !canEdit }); }
    catch (e) { toastError(e); }
  };
  const addSub = async () => {
    const title = newSub.trim();
    if (!title) return;
    try {
      await api.saveTask({ spaceId, title, description: '', status: 'todo', assignees: [], due: null, priority: 'normal', labels: [], order: Date.now(), completedAt: null, parentId: task.id }, profile);
      setNewSub('');
    } catch (e) { toastError(e); }
  };
  const canDelete = mayDelete(task);
  const canMove = canEdit || (task.assignees || []).includes(profile.uid);
  const memberOpts = members.slice().sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ value: m.uid, label: m.name }));
  const person = (uid) => members.find((m) => m.uid === uid) || { uid, name: '?' };
  const doneN = subs.filter((x) => x.status === 'done').length;
  return html`<${Modal} title=${canEdit ? (task.parentId ? 'Subtask' : 'Task') : task.title} onClose=${close} wide
    footer=${html`${canDelete && html`<button class="btn btn-danger left" onClick=${remove}><${Icon} name="trash" />Delete</button>`}
      ${canMove ? html`<button class="btn" onClick=${close}>Cancel</button>
        <button class="btn" onClick=${finish} disabled=${busy}><${Icon} name=${task.status === 'done' ? 'history' : 'check'} />${task.status === 'done' ? 'Reopen' : 'Mark done'}</button>
        <button class="btn btn-primary" onClick=${save} disabled=${busy}>Save task</button>` : html`<button class="btn" onClick=${close}>Close</button>`}`}>
    ${parent && html`<p class="small" style="margin:0 0 14px">Part of <button class="link-btn" onClick=${() => switchTo(parent)}>${parent.title}</button></p>`}
    <div class="form-grid">
      ${canEdit && html`<${Field} label="Title" full><input class="input" value=${f.title} maxlength="200" onInput=${(e) => setF({ ...f, title: e.target.value })} /></${Field}>`}
      <${Field} label="Status"><select class="select" value=${f.status} disabled=${!canMove} onChange=${(e) => setF({ ...f, status: e.target.value })}>${COLUMNS.map(([k, l]) => html`<option value=${k} key=${k}>${l}</option>`)}</select></${Field}>
      <${Field} label="Due date"><input class="input" type="date" value=${f.due} disabled=${!canEdit} onInput=${(e) => setF({ ...f, due: e.target.value })} /></${Field}>
      <div class="field"><span>Assigned to</span>${canEdit ? html`<${MultiSelect} options=${memberOpts} value=${f.assignees} onChange=${(v) => setF({ ...f, assignees: v.slice(0, 12) })} allLabel="Nobody yet" searchable />`
        : html`<div class="avatars">${f.assignees.map((uid) => html`<${Avatar} key=${uid} person=${person(uid)} size=${28} />`)}</div>`}</div>
      <${Field} label="Priority"><select class="select" value=${f.priority} disabled=${!canEdit} onChange=${(e) => setF({ ...f, priority: e.target.value })}>${Object.entries(PRIORITY).map(([k, l]) => html`<option value=${k} key=${k}>${l}</option>`)}</select></${Field}>
      ${canEdit && !subs.length && (mains.length > 0 || f.parentId) && html`<${Field} label="Part of" hint="Put this under a bigger task, as one of its steps.">
        <select class="select" value=${f.parentId} onChange=${(e) => setF({ ...f, parentId: e.target.value })}>
          <option value="">Nothing. It’s a main task</option>${mains.map((m) => html`<option key=${m.id} value=${m.id}>${m.title}</option>`)}</select></${Field}>`}
      <div class="field full"><span>Details</span>
        ${canEdit && (editing || !f.description)
          ? html`<textarea class="textarea" value=${f.description} maxlength="4000" placeholder="What does done look like? Links, part numbers, drawings…" onInput=${(e) => setF({ ...f, description: e.target.value })}></textarea>`
          : html`<div class="panel panel-pad" style="padding:12px 14px" onDblClick=${() => canEdit && setEditing(true)}>${f.description ? html`<${Markdown} text=${f.description} />` : html`<span class="muted">No details.</span>`}
              ${canEdit && html`<div><button class="link-btn small" onClick=${() => setEditing(true)}>Edit details</button></div>`}</div>`}
      </div>
      ${!task.parentId && (subs.length > 0 || canEdit) && html`<div class="field full"><span>Subtasks${subs.length > 0 && html` <span class="muted" style="font-weight:500">${doneN} of ${subs.length} done</span>`}</span>
        ${subs.length > 0 && html`<ul class="subtasks">${subs.map((x) => {
          const d = dueLabel(x.due, x.status);
          const mine = canEdit || (x.assignees || []).includes(profile.uid);
          const st = x.status === 'doing' || x.status === 'blocked' ? COLUMNS.find(([k]) => k === x.status)[1] : '';
          return html`<li key=${x.id} class=${x.status === 'done' ? 'done' : ''}>
            <input type="checkbox" checked=${x.status === 'done'} disabled=${!mine} aria-label=${'Done: ' + x.title} onChange=${() => toggleSub(x)} />
            <button class="link-btn sub-title" onClick=${() => switchTo(x)}>${x.title}</button>
            ${st && html`<span class=${'tiny nowrap' + (x.status === 'blocked' ? ' late' : ' muted')}>${st}</span>`}
            <span class="avatars" aria-hidden="true">${(x.assignees || []).slice(0, 3).map((uid) => html`<${Avatar} key=${uid} person=${person(uid)} size=${22} />`)}</span>
            ${d && html`<span class=${'tiny nowrap' + (d[1] ? ' late' : ' muted')}>${d[0]}</span>`}
          </li>`;
        })}</ul>`}
        ${canEdit && html`<input class="input" value=${newSub} maxlength="200" placeholder="Add a subtask, then press Enter" aria-label="New subtask"
          onInput=${(e) => setNewSub(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } }} />`}
      </div>`}
    </div>
    <p class="tiny muted" style="margin:12px 0 0">Created ${relTime(task.createdAt)}${task.updatedAt ? `, updated ${relTime(task.updatedAt)}` : ''}</p>
  </${Modal}>`;
}
