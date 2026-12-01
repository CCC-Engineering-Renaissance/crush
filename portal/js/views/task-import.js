// Add many tasks to a board at once from a CSV file: the template below, filled in with Google Sheets, Excel or
// Numbers. Every row is checked and shown before anything is added. "Part of" names a main task, either another
// row in the file or a task already on the board, so a big task and its subtasks come in together.
import { html, useState, useRef, Modal, openModal, Icon, toast, toastError } from '../lib/ui.js';
import { useStore } from '../lib/store.js';
import { parseCsv, downloadCsv } from '../lib/csv.js';
import { isoDate, parseIsoDate, fmtShortDate } from '../lib/time.js';
import { plural } from '../lib/text.js';

const MAX_ROWS = 300;
const STATUS_LABEL = { todo: 'To do', doing: 'In progress', blocked: 'Blocked', done: 'Done' };
const PRIORITY_LABEL = { high: 'High', normal: 'Normal', low: 'Low' };

export const TEMPLATE = [
  ['Title', 'Details', 'Status', 'Assigned to', 'Due', 'Priority', 'Part of'],
  ['Custom power distribution PCB', 'Splits tether power between the thrusters and the electronics', 'In progress', '', '2027-01-29', 'High', ''],
  ['Draw the schematic', '', 'Done', 'first.last@example.com', '2026-12-11', 'Normal', 'Custom power distribution PCB'],
  ['Lay out the board', 'Keep the high-current traces short and wide', 'To do', 'First Last; another.member@example.com', '2027-01-08', 'Normal', 'Custom power distribution PCB'],
  ['Order parts', '', 'To do', '', '2027-01-15', 'Low', 'Custom power distribution PCB'],
  ['Bench-test the thruster ESCs', '', 'Blocked', '', '', 'Normal', ''],
];

// Column names people might use, after lower-casing and dropping anything in brackets
const HEADERS = {
  title: ['title', 'task', 'name', 'task name'],
  description: ['details', 'description', 'notes'],
  status: ['status', 'column', 'state'],
  assignees: ['assigned to', 'assignees', 'assignee', 'owner', 'owners', 'people'],
  due: ['due', 'due date', 'deadline'],
  priority: ['priority'],
  parent: ['part of', 'parent', 'main task', 'parent task'],
};
const STATUS = {
  '': 'todo', 'to do': 'todo', todo: 'todo', 'not started': 'todo', open: 'todo',
  'in progress': 'doing', doing: 'doing', started: 'doing', working: 'doing',
  blocked: 'blocked', stuck: 'blocked', 'on hold': 'blocked', waiting: 'blocked',
  done: 'done', complete: 'done', completed: 'done', finished: 'done',
};
const PRIORITY = { '': 'normal', normal: 'normal', medium: 'normal', med: 'normal', high: 'high', urgent: 'high', low: 'low' };

const headKey = (s) => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]+/g, ' ').trim();
const valueKey = (s) => String(s).toLowerCase().replace(/[\s_-]+/g, ' ').trim();

// 2027-01-15, or 1/15/2027 and 1/15/27 as Excel saves dates in the US
function parseDue(s) {
  if (!s) return { value: null };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) { [, mo, d, y] = m; if (y.length === 2) y = '20' + y; }
  else return { error: `Due date “${s}” should look like 2027-01-15 or 1/15/2027` };
  const date = new Date(+y, +mo - 1, +d);
  if (date.getFullYear() !== +y || date.getMonth() !== +mo - 1 || date.getDate() !== +d) return { error: `“${s}” isn’t a real date` };
  return { value: isoDate(date) };
}

export function checkRows(table, { tasks = [], members = [] } = {}) {
  const filled = (r) => r.some((c) => c.trim() !== '');
  const start = table.findIndex(filled);
  if (start < 0) return { error: 'That file is empty.' };
  const head = table[start].map(headKey);
  const col = {};
  for (const [k, names] of Object.entries(HEADERS)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) col[k] = i; }
  if (col.title == null) return { error: 'The first row needs the column names from the template, including Title.' };
  // line: the row's number in the spreadsheet, so people can find it
  const body = table.map((r, i) => ({ r, line: i + 1 })).slice(start + 1).filter(({ r }) => filled(r));
  if (!body.length) return { error: 'There are no tasks under the column names.' };
  if (body.length > MAX_ROWS) return { error: `That file has ${body.length} tasks. Add at most ${MAX_ROWS} at a time.` };
  const cell = (r, k) => (col[k] == null ? '' : String(r[col[k]] ?? '').trim());

  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
  const byName = new Map(members.map((m) => [m.name.toLowerCase(), m]));
  const byFirst = {};
  members.forEach((m) => { (byFirst[m.name.split(' ')[0].toLowerCase()] ||= []).push(m); });
  const person = (s) => {
    const k = s.toLowerCase();
    if (k.includes('@')) return byEmail.get(k);
    return byName.get(k) || (byFirst[k]?.length === 1 ? byFirst[k][0] : undefined);
  };

  const rows = body.map(({ r, line }) => {
    const row = { key: 'row' + line, line, notes: [], names: [] };
    row.title = cell(r, 'title');
    if (!row.title) { row.error = 'No title'; return row; }
    if (row.title.length > 200) { row.error = 'The title is over 200 characters'; return row; }
    row.description = cell(r, 'description');
    if (row.description.length > 4000) { row.description = row.description.slice(0, 4000); row.notes.push('Details cut to 4,000 characters'); }
    row.status = STATUS[valueKey(cell(r, 'status'))];
    if (!row.status) { row.error = `Status “${cell(r, 'status')}” should be To do, In progress, Blocked or Done`; return row; }
    row.priority = PRIORITY[valueKey(cell(r, 'priority'))];
    if (!row.priority) { row.error = `Priority “${cell(r, 'priority')}” should be High, Normal or Low`; return row; }
    const due = parseDue(cell(r, 'due'));
    if (due.error) { row.error = due.error; return row; }
    row.due = due.value;
    const people = [];
    cell(r, 'assignees').split(/[;,\n]+/).map((s) => s.trim()).filter(Boolean).forEach((s) => {
      const m = person(s);
      if (!m) row.notes.push(`No member matches “${s}”, so they’re left off`);
      else if (!people.includes(m)) people.push(m);
    });
    if (people.length > 12) row.notes.push('Only the first 12 people are assigned');
    row.assignees = people.slice(0, 12).map((m) => m.uid);
    row.names = people.slice(0, 12).map((m) => m.name);
    row.parentText = cell(r, 'parent');
    return row;
  });

  // Subtasks: the main task can be a row without "Part of" in this file, or a main task already on the board
  const lower = (s) => s.toLowerCase();
  const mainsInFile = new Map();
  rows.forEach((r) => { if (!r.error && !r.parentText && !mainsInFile.has(lower(r.title))) mainsInFile.set(lower(r.title), r); });
  const subsInFile = new Set(rows.filter((r) => !r.error && r.parentText).map((r) => lower(r.title)));
  const mainsOnBoard = new Map();
  tasks.forEach((t) => { if (!t.parentId && !mainsOnBoard.has(lower(t.title))) mainsOnBoard.set(lower(t.title), t); });
  rows.forEach((r) => {
    if (r.error || !r.parentText) return;
    const k = lower(r.parentText);
    const inFile = mainsInFile.get(k), onBoard = mainsOnBoard.get(k);
    if (inFile && inFile !== r) { r.parentKey = inFile.key; r.parentTitle = inFile.title; }
    else if (onBoard) { r.parentId = onBoard.id; r.parentTitle = onBoard.title; }
    else r.notes.push(subsInFile.has(k) ? `“${r.parentText}” is a subtask itself, so this is added as a task of its own`
      : `No main task called “${r.parentText}”, so this is added as a task of its own`);
  });
  return { rows };
}

export function openTaskImport(opts) {
  openModal((close) => html`<${TaskImport} ...${opts} close=${close} />`, {});
}

function TaskImport({ space, tasks, members, close }) {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const [checked, setChecked] = useState(null); // { name, rows }
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef();

  const choose = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProblem('');
    if (file.size > 1e6) { setProblem('That file is over 1 MB. Split it into smaller files.'); return; }
    try {
      const out = checkRows(parseCsv(await file.text()), { tasks, members });
      if (out.error) setProblem(out.error);
      else setChecked({ name: file.name, rows: out.rows });
    } catch { setProblem('That file couldn’t be read. Save it as a CSV file and try again.'); }
  };

  const ready = checked ? checked.rows.filter((r) => !r.error) : [];
  const skipped = checked ? checked.rows.length - ready.length : 0;
  const subs = ready.filter((r) => r.parentKey || r.parentId).length;

  const add = async () => {
    setBusy(true);
    const base = Date.now();
    const list = ready.map((r, i) => ({
      key: r.key, parentKey: r.parentKey || null, parentId: r.parentId || null,
      title: r.title, description: r.description, status: r.status, assignees: r.assignees, due: r.due,
      priority: r.priority, labels: [], order: base + i, completedAt: r.status === 'done' ? new Date() : null,
    }));
    try {
      await api.importTasks(space.id, list, profile);
      toast(`Added ${plural(list.length, 'task')} to #${space.name}.`);
      close();
    } catch (ex) {
      toastError(ex, 'Adding stopped partway. Check the board before trying again, so nothing is added twice.');
      setBusy(false);
    }
  };

  const picker = html`<input type="file" accept=".csv,text/csv" hidden ref=${input} onChange=${choose} />`;
  if (!checked) {
    return html`<${Modal} title="Add tasks from a spreadsheet" onClose=${close} wide
      footer=${html`<button class="btn" onClick=${close}>Cancel</button>`}>
      <p style="margin-top:0">Each row becomes a task on #${space.name}. Fill in the template in Google Sheets, Excel or Numbers, save or download it as a CSV file, then choose it here. You’ll see every task before anything is added.</p>
      <div class="row wrap" style="gap:10px">
        <button class="btn" onClick=${() => downloadCsv('task-template.csv', TEMPLATE)}><${Icon} name="download" />Download the template</button>
        <button class="btn btn-primary" onClick=${() => input.current.click()}><${Icon} name="upload" />Choose a CSV file</button>
        ${picker}
      </div>
      ${problem && html`<p class="form-error" role="alert" style="margin:12px 0 0">${problem}</p>`}
      <details class="import-help">
        <summary>What goes in each column</summary>
        <dl>
          <dt>Title</dt><dd>The task’s name. The only column you have to fill in.</dd>
          <dt>Details</dt><dd>Anything else people should know.</dd>
          <dt>Status</dt><dd>To do, In progress, Blocked or Done. Empty means To do.</dd>
          <dt>Assigned to</dt><dd>Members’ emails or full names, with a semicolon between people.</dd>
          <dt>Due</dt><dd>A date like 2027-01-15 or 1/15/2027. Can be empty.</dd>
          <dt>Priority</dt><dd>High, Normal or Low. Empty means Normal.</dd>
          <dt>Part of</dt><dd>Makes it a subtask: the exact title of its main task, from the file or already on this board.</dd>
        </dl>
      </details>
    </${Modal}>`;
  }

  return html`<${Modal} title="Add tasks from a spreadsheet" onClose=${close} wide
    footer=${html`<button class="btn left" onClick=${() => input.current.click()} disabled=${busy}>Choose another file</button>
      <button class="btn" onClick=${close}>Cancel</button>
      <button class="btn btn-primary" onClick=${add} disabled=${busy || !ready.length}>${busy ? 'Adding…' : ready.length ? `Add ${plural(ready.length, 'task')}` : 'Nothing to add'}</button>`}>
    ${picker}
    <p style="margin-top:0"><b>${checked.name}</b>: ${plural(ready.length, 'task')} ready${subs ? `, ${subs} of them subtasks` : ''}.${skipped ? ` ${plural(skipped, 'row')} can’t be added; the reason is in red.` : ''}</p>
    ${problem && html`<p class="form-error" role="alert">${problem}</p>`}
    <div class="table-wrap import-preview" tabindex="0" role="region" aria-label="Tasks in the file"><table class="table">
      <thead><tr><th class="num">Row</th><th>Task</th><th>Status</th><th>Assigned to</th><th>Due</th><th>Priority</th></tr></thead>
      <tbody>${checked.rows.map((r) => html`<tr key=${r.key}>
        <td class="num muted">${r.line}</td>
        <td>${r.title || html`<span class="muted">No title</span>`}
          ${r.parentTitle && html`<div class="tiny muted">Part of ${r.parentTitle}</div>`}
          ${r.error && html`<div class="tiny import-bad">Not added: ${r.error}</div>`}
          ${r.notes.map((n, i) => html`<div key=${i} class="tiny import-note">${n}</div>`)}</td>
        <td class="nowrap">${r.error ? '' : STATUS_LABEL[r.status]}</td>
        <td>${r.error ? '' : r.names.length ? r.names.join(', ') : html`<span class="muted">Nobody</span>`}</td>
        <td class="nowrap">${r.due ? fmtShortDate(parseIsoDate(r.due)) : ''}</td>
        <td>${r.error ? '' : PRIORITY_LABEL[r.priority]}</td>
      </tr>`)}</tbody>
    </table></div>
  </${Modal}>`;
}
