// Invite a whole roster at once from a CSV file: the template below, filled in with Google Sheets, Excel or
// Numbers. Every row is checked and shown before anything is saved. Invited people skip the approval step the
// first time they sign in with that Google account and get the role, title and subteams from their row.
import { html, useState, useRef, Modal, openModal, Icon, toast, toastError } from '../lib/ui.js';
import { useStore, subteamLabel } from '../lib/store.js';
import { parseCsv, downloadCsv } from '../lib/csv.js';
import { plural } from '../lib/text.js';

const MAX_ROWS = 300;
const ROLE_LABEL = { member: 'Member', lead: 'Lead', admin: 'Admin' };
const STATUS_LABEL = { active: 'an active member', pending: 'waiting for approval', inactive: 'inactive (alumni)', denied: 'not approved' };

export const TEMPLATE = [
  ['Email', 'Name', 'Role', 'Title', 'Subteams'],
  ['first.last@gmail.com', 'First Last', 'Lead', 'Electrical Lead', 'Electrical'],
  ['another.member@gmail.com', 'Another Member', 'Member', '', 'Chassis; Manips'],
  ['new.officer@gmail.com', 'New Officer', 'Lead', 'Secretary', ''],
];

// Column names people might use, after lower-casing and dropping anything in brackets
const HEADERS = {
  email: ['email', 'email address', 'e mail', 'gmail', 'google account', 'preferred email'],
  name: ['name', 'full name', 'member', 'first last name', 'first and last name'],
  role: ['role', 'access', 'portal role'],
  title: ['title', 'position', 'office'],
  subteams: ['subteams', 'subteam', 'teams', 'team'],
};
const ROLE = {
  '': 'member', member: 'member', members: 'member', lead: 'lead', leads: 'lead', officer: 'lead',
  'team lead': 'lead', 'subteam lead': 'lead', admin: 'admin', administrator: 'admin',
};
// Gmail addresses typed wrong in sign-up forms. Nobody can sign in with them, so the row waits for a fix.
const GMAIL_TYPOS = ['gmail.con', 'gmail.cm', 'gmail.om', 'gmail.comm', 'gmail.co', 'gmial.com', 'gmai.com', 'gamil.com', 'gmal.com', 'gnail.com'];

const headKey = (s) => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]+/g, ' ').trim();
const valueKey = (s) => String(s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[\s_-]+/g, ' ').trim();
const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Finds subteams by name. A name two subsidiaries share needs the subsidiary too, written the way the portal
// shows it, "Electrical (Crush Depth)", or as "Crush Depth Electrical".
export function subteamMatcher(subteams = [], subsidiaries = []) {
  const subName = (t) => subsidiaries.find((s) => s.id === t.subsidiaryId)?.name || 'Club';
  const label = (t) => (subteams.some((o) => o.id !== t.id && words(o.name) === words(t.name)) ? `${t.name} (${subName(t)})` : t.name);
  const byKey = new Map();
  const add = (k, t) => { if (!k) return; const list = byKey.get(k) || []; if (!list.includes(t)) list.push(t); byKey.set(k, list); };
  subteams.forEach((t) => {
    add(words(t.name), t);
    add(words(`${t.name} ${subName(t)}`), t);
    add(words(`${subName(t)} ${t.name}`), t);
  });
  return (text) => {
    const k = words(text);
    const exact = byKey.get(k) || [];
    if (exact.length === 1) return { team: exact[0] };
    if (exact.length > 1) return { note: `More than one subteam is called “${text}”. Write it as ${exact.map(label).join(' or ')}` };
    // "Controls" for "Controls systems", "Float design" for "Float"
    const near = subteams.filter((t) => { const n = words(t.name); return n && (n.startsWith(k + ' ') || k.startsWith(n + ' ')); });
    if (near.length === 1) return { team: near[0], note: `“${text}” is taken to mean ${label(near[0])}` };
    return { note: `No subteam is called “${text}”, so it’s left off` };
  };
}

export function checkInviteRows(table, { subteams = [], subsidiaries = [], members = [], invites = [] } = {}) {
  const filled = (r) => r.some((c) => String(c).trim() !== '');
  const start = table.findIndex(filled);
  if (start < 0) return { error: 'That file is empty.' };
  const head = table[start].map(headKey);
  const col = {};
  for (const [k, names] of Object.entries(HEADERS)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) col[k] = i; }
  if (col.email == null) return { error: 'The first row needs the column names from the template, including Email.' };
  // line: the row's number in the spreadsheet, so people can find it
  const body = table.map((r, i) => ({ r, line: i + 1 })).slice(start + 1).filter(({ r }) => filled(r));
  if (!body.length) return { error: 'There are no people under the column names.' };
  if (body.length > MAX_ROWS) return { error: `That file has ${body.length} people. Invite at most ${MAX_ROWS} at a time.` };
  const cell = (r, k) => (col[k] == null ? '' : String(r[col[k]] ?? '').trim());

  const memberByEmail = new Map(members.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
  const invited = new Set(invites.map((i) => String(i.email || '').toLowerCase()));
  const seen = new Map();
  const findTeam = subteamMatcher(subteams, subsidiaries);

  const rows = body.map(({ r, line }) => {
    const row = { key: 'row' + line, line, notes: [], teams: [] };
    row.name = cell(r, 'name');
    if (row.name.length > 80) { row.name = row.name.slice(0, 80); row.notes.push('Name cut to 80 characters'); }
    row.email = cell(r, 'email').replace(/^mailto:/i, '').toLowerCase();
    if (!row.email) { row.error = 'No email yet'; return row; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email)) { row.error = `“${row.email}” isn’t a whole email address`; return row; }
    const domain = row.email.split('@')[1];
    if (GMAIL_TYPOS.includes(domain)) { row.error = `Check “${row.email}”: it looks like a typo for @gmail.com`; return row; }
    if (seen.has(row.email)) { row.error = `Same email as row ${seen.get(row.email)}`; return row; }
    seen.set(row.email, line);
    const member = memberByEmail.get(row.email);
    if (member) {
      row.error = `${member.name || 'This person'} is already in the portal, ${STATUS_LABEL[member.status] || member.status}. Change them on the Members tab`;
      return row;
    }
    row.role = ROLE[valueKey(cell(r, 'role'))];
    if (!row.role) { row.error = `Role “${cell(r, 'role')}” should be Member, Lead or Admin`; return row; }
    row.title = cell(r, 'title');
    if (row.title.length > 80) { row.title = row.title.slice(0, 80); row.notes.push('Title cut to 80 characters'); }
    cell(r, 'subteams').split(/[;,\n]+/).map((s) => s.trim()).filter(Boolean).forEach((s) => {
      const { team, note } = findTeam(s);
      if (note) row.notes.push(note);
      if (team && !row.teams.includes(team)) row.teams.push(team);
    });
    if (invited.has(row.email)) row.notes.push('Replaces the invite already on the list');
    return row;
  });
  return { rows };
}

export function openInviteImport(opts) {
  openModal((close) => html`<${InviteImport} ...${opts} close=${close} />`, {});
}

function InviteImport({ members, invites, onDone, close }) {
  const { api, profile, subteams, subsidiaries } = useStore((s) => ({ api: s.api, profile: s.profile, subteams: s.subteams, subsidiaries: s.subsidiaries }));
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
      const out = checkInviteRows(parseCsv(await file.text()), { subteams, subsidiaries, members, invites });
      if (out.error) setProblem(out.error);
      else setChecked({ name: file.name, rows: out.rows });
    } catch { setProblem('That file couldn’t be read. Save it as a CSV file and try again.'); }
  };

  const ready = checked ? checked.rows.filter((r) => !r.error) : [];
  const skipped = checked ? checked.rows.length - ready.length : 0;

  const save = async () => {
    setBusy(true);
    const list = ready.map((r) => ({ email: r.email, name: r.name, role: r.role, title: r.title, subteams: r.teams.map((t) => t.id) }));
    try {
      await api.importInvites(list, profile);
      api.log(profile, 'invite.import', `Invited ${plural(list.length, 'person', 'people')} from ${checked.name}`);
      toast(`${plural(list.length, 'person', 'people')} invited. Share the portal link with them.`);
      onDone?.();
      close();
    } catch (ex) {
      toastError(ex, 'Inviting stopped partway. The invite list shows who was added; choose the file again to finish.');
      onDone?.();
      setBusy(false);
    }
  };

  const picker = html`<input type="file" accept=".csv,text/csv" hidden ref=${input} onChange=${choose} />`;
  if (!checked) {
    return html`<${Modal} title="Invite people from a spreadsheet" onClose=${close} wide
      footer=${html`<button class="btn" onClick=${close}>Cancel</button>`}>
      <p style="margin-top:0">Each row invites one person. The first time they sign in with that Google account they skip the approval step and get the role, title and subteams from their row. Fill in the template in Google Sheets, Excel or Numbers, save or download it as a CSV file, then choose it here. You’ll see everyone before anyone is invited.</p>
      <div class="row wrap" style="gap:10px">
        <button class="btn" onClick=${() => downloadCsv('invite-template.csv', TEMPLATE)}><${Icon} name="download" />Download the template</button>
        <button class="btn btn-primary" onClick=${() => input.current.click()}><${Icon} name="upload" />Choose a CSV file</button>
        ${picker}
      </div>
      ${problem && html`<p class="form-error" role="alert" style="margin:12px 0 0">${problem}</p>`}
      <details class="import-help">
        <summary>What goes in each column</summary>
        <dl>
          <dt>Email</dt><dd>The Google account they’ll sign in with. The only column you have to fill in.</dd>
          <dt>Name</dt><dd>Shows on the invite list so you know who each email belongs to.</dd>
          <dt>Role</dt><dd>Member, Lead or Admin. Empty means Member. Leads approve hours and run tasks; admins also run this page.</dd>
          <dt>Title</dt><dd>Shown with their name, like Secretary or Chassis Lead. Can be empty.</dd>
          <dt>Subteams</dt><dd>Subteam names with a semicolon between them. If two subsidiaries have a subteam with the same name, add the subsidiary, like Electrical (Crush Depth).</dd>
        </dl>
        <p class="tiny muted" style="margin:10px 0 0">Other columns, like notes, are left alone.</p>
      </details>
    </${Modal}>`;
  }

  return html`<${Modal} title="Invite people from a spreadsheet" onClose=${close} wide
    footer=${html`<button class="btn left" onClick=${() => input.current.click()} disabled=${busy}>Choose another file</button>
      <button class="btn" onClick=${close}>Cancel</button>
      <button class="btn btn-primary" onClick=${save} disabled=${busy || !ready.length}>${busy ? 'Inviting…' : ready.length ? `Invite ${plural(ready.length, 'person', 'people')}` : 'Nobody to invite'}</button>`}>
    ${picker}
    <p style="margin-top:0"><b>${checked.name}</b>: ${plural(ready.length, 'person', 'people')} ready to invite.${skipped ? ` ${plural(skipped, 'row')} won’t be invited; the reason is in red.` : ''}</p>
    ${problem && html`<p class="form-error" role="alert">${problem}</p>`}
    <div class="table-wrap import-preview" tabindex="0" role="region" aria-label="People in the file"><table class="table">
      <thead><tr><th class="num">Row</th><th>Person</th><th>Role</th><th>Subteams</th></tr></thead>
      <tbody>${checked.rows.map((r) => html`<tr key=${r.key}>
        <td class="num muted">${r.line}</td>
        <td>${r.name || (r.email ? '' : html`<span class="muted">No name</span>`)}
          ${r.email && html`<div class=${r.name ? 'tiny muted' : ''}>${r.email}</div>`}
          ${r.error && html`<div class="tiny import-bad">Not invited: ${r.error}</div>`}
          ${r.notes.map((n, i) => html`<div key=${i} class="tiny import-note">${n}</div>`)}</td>
        <td>${r.error ? '' : html`${ROLE_LABEL[r.role]}${r.title && html`<div class="tiny muted">${r.title}</div>`}`}</td>
        <td>${r.error ? '' : r.teams.length ? r.teams.map(subteamLabel).join(', ') : html`<span class="muted">None</span>`}</td>
      </tr>`)}</tbody>
    </table></div>
  </${Modal}>`;
}
