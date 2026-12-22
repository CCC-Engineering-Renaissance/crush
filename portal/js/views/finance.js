// Finance: the officers' side of every purchase. It opens on what needs doing, so the Treasurer
// never has to hunt through a list: approve, check receipts, send to ASG, mark paid.
import { html, useState, useEffect, useMemo, Icon, Avatar, Empty, Loading, Field, Seg, Menu, Notice, MultiSelect, openModal, toast, toastError } from '../lib/ui.js';
import { useStore, getState } from '../lib/store.js';
import { useTitle } from './common.js';
import { href, go } from '../lib/router.js';
import { downloadCsv } from '../lib/csv.js';
import { isoDate } from '../lib/time.js';
import {
  PROJECTS, projectName, STAGES, isOpen, money, owedAmount, nextStep, isFinanceManager, isFinanceApprover, approvalRows, ledgerRows, DEFAULT_FINANCE,
} from '../lib/finance.js';
import { PurchaseRow, SubmitForm, StageBadge, openPurchase, openRequest } from './purchase.js';

const TABS = [['todo', 'To do'], ['all', 'All purchases'], ['totals', 'Totals'], ['settings', 'Settings']];
const sum = (list, f = owedAmount) => list.reduce((n, p) => n + (f(p) || 0), 0);

export function Finance({ tab = 'todo' }) {
  useTitle('Finance');
  const { loaded, finance, profile } = useStore((s) => ({ loaded: s.purchasesLoaded, finance: s.finance, profile: s.profile }));
  const all = useStore((s) => s.purchases);
  const manager = isFinanceManager();
  const tabs = TABS.filter(([k]) => k !== 'settings' || manager);
  const owed = all.filter((p) => ['verified', 'submitted'].includes(p.status));
  const unchecked = all.filter((p) => p.status === 'bought');
  const committed = all.filter((p) => p.status === 'approved');
  const yours = all.filter((p) => nextStep(p)?.who === 'officer');
  const year = new Date().getFullYear();
  const paid = all.filter((p) => p.paidAt && new Date(p.paidAt).getFullYear() === year);
  const exportMenu = [
    { label: 'Purchase approvals (CSV)', icon: 'download', onClick: () => downloadCsv(`purchase-approvals-${isoDate(new Date())}.csv`, approvalRows(all)) },
    { label: 'Reimbursement ledger (CSV)', icon: 'download', onClick: () => downloadCsv(`reimbursement-ledger-${isoDate(new Date())}.csv`, ledgerRows(all)) },
  ];
  return html`<div class="content">
    <div class="page-head">
      <div><h1>Finance</h1><p>Every purchase from request to reimbursement. ${manager ? 'You’re a Treasurer here.' : 'You can give the officer’s approval on requests.'}</p></div>
      <div class="actions"><${Menu} items=${exportMenu} icon="download" text="Export" btnClass="btn" /><button class="btn btn-primary" onClick=${() => openRequest(null)}><${Icon} name="plus" />New request</button></div>
    </div>
    <div class="fin-stats">
      <${Stat} label="Waiting on you" value=${yours.length} hint=${yours.length ? 'See “To do” below' : 'You’re all caught up'} tone=${yours.length ? 'warn' : 'ok'} />
      <${Stat} label="Owed to members" value=${money(sum(owed))} hint=${`${owed.length} checked ${owed.length === 1 ? 'receipt' : 'receipts'}${unchecked.length ? `, plus ${unchecked.length} to check` : ''}`} />
      <${Stat} label="Approved, not bought yet" value=${money(sum(committed, (p) => p.approvedAmount))} hint=${`${committed.length} ${committed.length === 1 ? 'purchase' : 'purchases'}`} />
      <${Stat} label=${`Paid back in ${year}`} value=${money(sum(paid))} hint=${`${paid.length} ${paid.length === 1 ? 'purchase' : 'purchases'}`} />
    </div>
    <div class="tabs" role="tablist">${tabs.map(([k, label]) => html`<a key=${k} role="tab" href=${href(k === 'todo' ? '/finance' : '/finance/' + k)} aria-selected=${String(tab === k)}>${label}${k === 'todo' && yours.length ? html` <span class="tab-count">${yours.length}</span>` : ''}</a>`)}</div>
    ${!loaded ? html`<${Loading} />`
    : tab === 'all' ? html`<${Everything} all=${all} />`
    : tab === 'totals' ? html`<${Totals} all=${all} />`
    : tab === 'settings' && manager ? html`<${Settings} />`
    : html`<${Todo} all=${all} manager=${manager} />`}
  </div>`;
}

function Stat({ label, value, hint, tone }) {
  return html`<div class=${'fin-stat' + (tone ? ' ' + tone : '')}><span>${label}</span><b>${value}</b><small>${hint}</small></div>`;
}

// ── To do: one group per kind of work, each row with its one button ──
function Group({ title, hint, list, children, action }) {
  if (!list.length) return null;
  return html`<section class="panel" aria-label=${title}>
    <div class="panel-head"><h2>${title} <span class="fin-n">${list.length}</span></h2>${action}</div>
    ${hint && html`<p class="fin-group-hint">${hint}</p>`}
    <div class="panel-body">${children || html`<ul class="list fin-list">${list.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} officer />`)}</ul>`}</div>
  </section>`;
}

function Todo({ all, manager }) {
  const me = getState().profile;
  const step = (key) => all.filter((p) => nextStep(p)?.key === key);
  const approve = all.filter((p) => ['approve-fin', 'approve-lead'].includes(nextStep(p)?.key));
  const verify = step('verify'), submit = step('submit'), paid = step('paid');
  const waiting = all.filter((p) => isOpen(p) && !nextStep(p) && p.requesterUid !== me.uid);
  const own = all.filter((p) => isOpen(p) && p.requesterUid === me.uid);
  // Checked receipts go to ASG bundled by person, so they're grouped that way with one button for the bundle.
  const byPerson = Object.values(submit.reduce((m, p) => { (m[p.requesterUid] ||= []).push(p); return m; }, {}));
  if (!approve.length && !verify.length && !submit.length && !paid.length && !waiting.length && !own.length) {
    return html`<div class="panel"><${Empty} title="Nothing to do">No requests are open. When a member asks to buy something, it shows up here.</${Empty}></div>`;
  }
  return html`<div class="stack">
    ${!approve.length && !verify.length && !submit.length && !paid.length && html`<${Notice} kind="ok">You’re all caught up. Everything open is waiting on someone else.</${Notice}>`}
    <${Group} title="Approve" list=${approve} hint="A purchase needs the Treasurer and one other Executive Board officer. Nobody approves their own." />
    <${Group} title="Check receipts" list=${verify} hint="Match each receipt to what was approved, then it counts as money the club owes." />
    <${Group} title="Send to ASG" list=${submit} hint="Submit each person’s checked receipts with ASG’s club funding request form, then record it here.">
      ${byPerson.map((list) => html`<div class="fin-bundle" key=${list[0].requesterUid}>
        <div class="fin-bundle-head"><b>${list[0].requesterName}</b><span class="muted">${money(sum(list))} in ${list.length} ${list.length === 1 ? 'receipt' : 'receipts'}</span>
          ${list.length > 1 && html`<button class="btn btn-sm" onClick=${() => openModal((close) => html`<${SubmitForm} group=${list} close=${close} />`)}>Mark all ${list.length} sent</button>`}</div>
        <ul class="list fin-list">${list.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} officer />`)}</ul>
      </div>`)}
    </${Group}>
    <${Group} title="Mark paid" list=${paid} hint="These are at ASG. When the Business Office pays the member, mark it here and they’ll be asked to confirm." />
    <${Group} title="Waiting on someone else" list=${waiting}>
      <ul class="list fin-list">${waiting.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} officer />`)}</ul>
    </${Group}>
    <${Group} title="Your own requests" list=${own} hint=${manager ? 'Another Treasurer or admin handles these: nobody approves their own.' : null}>
      <ul class="list fin-list">${own.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} />`)}</ul>
    </${Group}>
  </div>`;
}

// ── All purchases: a table to search and filter ──
function Everything({ all }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState([]);
  const [project, setProject] = useState([]);
  const text = q.trim().toLowerCase();
  const list = all.filter((p) => (!status.length || status.includes(p.status)) && (!project.length || project.includes(p.project))
    && (!text || [p.item, p.requesterName, p.code, p.team, p.receipt?.vendor].some((v) => String(v || '').toLowerCase().includes(text))));
  return html`<div class="stack">
    <div class="fin-filters">
      <${Field} label="Search"><input class="input" type="search" placeholder="Item, person, Purchase ID, store" value=${q} onInput=${(e) => setQ(e.target.value)} /></${Field}>
      <div class="field"><span>Status</span><${MultiSelect} options=${Object.entries(STAGES).map(([v, s]) => ({ value: v, label: s[1] }))} value=${status} onChange=${setStatus} placeholder="Any status" /></div>
      <div class="field"><span>Project</span><${MultiSelect} options=${PROJECTS.map(([v, label]) => ({ value: v, label }))} value=${project} onChange=${setProject} placeholder="Any project" /></div>
    </div>
    ${!list.length ? html`<div class="panel"><${Empty} title=${all.length ? 'Nothing matches' : 'No purchases yet'}>${all.length ? 'Try a different search or clear the filters.' : 'Requests show up here as members send them.'}</${Empty}></div>`
    : html`<div class="table-wrap"><table class="table fin-table">
      <thead><tr><th>Purchase</th><th>Asked by</th><th>Project</th><th>Status</th><th class="num">Approved</th><th class="num">Receipt</th><th class="num">Pay back</th></tr></thead>
      <tbody>${list.map((p) => html`<tr key=${p.id}>
        <td><button class="link-btn fin-link" onClick=${() => openPurchase(p.id)}>${p.item}</button>${p.code && html`<div class="tiny muted"><code>${p.code}</code></div>`}</td>
        <td>${p.requesterName}</td><td>${projectName(p.project)}</td><td><${StageBadge} p=${p} officer /></td>
        <td class="num">${p.approvedAmount != null ? money(p.approvedAmount) : html`<span class="muted" title="Estimate">${money(p.estimate)}</span>`}</td>
        <td class="num">${p.receipt ? money(p.receipt.total) : ''}</td>
        <td class="num">${p.reimburse != null ? money(p.reimburse) : ''}</td>
      </tr>`)}</tbody>
      <tfoot><tr><td colspan="4">${list.length} ${list.length === 1 ? 'purchase' : 'purchases'}</td><td class="num">${money(sum(list, (p) => p.approvedAmount))}</td><td class="num">${money(sum(list, (p) => p.receipt?.total))}</td><td class="num">${money(sum(list, (p) => p.reimburse))}</td></tr></tfoot>
    </table></div>`}
  </div>`;
}

// ── Totals: the numbers the Master Finance sheet asks for ──
function Totals({ all }) {
  const spent = all.filter((p) => ['verified', 'submitted', 'paid', 'closed'].includes(p.status));
  const people = Object.values(all.filter((p) => ['bought', 'verified', 'submitted', 'paid', 'closed'].includes(p.status)).reduce((m, p) => {
    const r = (m[p.requesterUid] ||= { uid: p.requesterUid, name: p.requesterName, outstanding: 0, disbursed: 0, unchecked: 0 });
    if (p.status === 'bought') r.unchecked += owedAmount(p);
    else if (['paid', 'closed'].includes(p.status)) r.disbursed += owedAmount(p);
    else r.outstanding += owedAmount(p);
    return m;
  }, {})).sort((a, b) => b.outstanding - a.outstanding || a.name.localeCompare(b.name));
  const lines = PROJECTS.map(([id, name]) => ({ id, name, accrued: sum(spent.filter((p) => p.project === id)), committed: sum(all.filter((p) => p.project === id && ['approved', 'bought'].includes(p.status)), (p) => p.approvedAmount) }))
    .filter((r) => r.accrued || r.committed);
  return html`<div class="grid-2" style="align-items:start">
    <section class="panel" aria-labelledby="fin-enc">
      <div class="panel-head"><h2 id="fin-enc">Owed to each person</h2></div>
      <p class="fin-group-hint">The Encumbrances table on MAIN. Outstanding is checked and not paid yet; Disbursed has been paid.</p>
      ${!people.length ? html`<${Empty} title="Nobody is owed anything" />` : html`<div class="table-wrap flat"><table class="table">
        <thead><tr><th>Person</th><th class="num">Outstanding</th><th class="num">Disbursed</th></tr></thead>
        <tbody>${people.map((r) => html`<tr key=${r.uid}><td>${r.name}${r.unchecked > 0 && html`<div class="tiny muted">plus ${money(r.unchecked)} in receipts to check</div>`}</td><td class="num">${money(r.outstanding)}</td><td class="num">${money(r.disbursed)}</td></tr>`)}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${money(people.reduce((n, r) => n + r.outstanding, 0))}</td><td class="num">${money(people.reduce((n, r) => n + r.disbursed, 0))}</td></tr></tfoot>
      </table></div>`}
    </section>
    <section class="panel" aria-labelledby="fin-proj">
      <div class="panel-head"><h2 id="fin-proj">Spending by project</h2></div>
      <p class="fin-group-hint">For the Accrued column on MAIN. Accrued counts checked receipts; Approved is promised and not yet checked.</p>
      ${!lines.length ? html`<${Empty} title="Nothing spent yet" />` : html`<div class="table-wrap flat"><table class="table">
        <thead><tr><th>Project</th><th class="num">Accrued</th><th class="num">Approved</th></tr></thead>
        <tbody>${lines.map((r) => html`<tr key=${r.id}><td>${r.name}</td><td class="num">${money(r.accrued)}</td><td class="num">${money(r.committed)}</td></tr>`)}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${money(lines.reduce((n, r) => n + r.accrued, 0))}</td><td class="num">${money(lines.reduce((n, r) => n + r.committed, 0))}</td></tr></tfoot>
      </table></div>`}
    </section>
  </div>`;
}

// ── Settings: who runs Finance ──
function Settings() {
  const { api, finance, profile, saved } = useStore((s) => ({ api: s.api, finance: s.finance, profile: s.profile, saved: s.financeSaved }));
  const [members, setMembers] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api.listMembers().then((m) => setMembers(m.sort((a, b) => a.name.localeCompare(b.name)))).catch(toastError); }, [api]);
  useEffect(() => { setF({ managers: finance.managers || [], approvers: finance.approvers || [], boardVoteOver: String(finance.boardVoteOver ?? 500), requisitionUrl: finance.requisitionUrl || '' }); }, [finance]);
  if (!members || !f) return html`<${Loading} />`;
  const options = members.map((m) => ({ value: m.uid, label: m.title ? `${m.name} (${m.title})` : m.name }));
  const save = async () => {
    setErr('');
    const limit = Number(f.boardVoteOver);
    if (!Number.isFinite(limit) || limit < 0 || limit > 100000) return setErr('The vote limit has to be a dollar amount, like 500.');
    if (f.requisitionUrl && !/^https:\/\/\S+$/.test(f.requisitionUrl.trim())) return setErr('The form link has to start with https://');
    setBusy(true);
    try {
      await api.saveFinance({ managers: f.managers, approvers: f.approvers.filter((u) => !f.managers.includes(u)), boardVoteOver: limit, requisitionUrl: f.requisitionUrl.trim() });
      api.log(profile, 'finance.settings', 'Changed who runs Finance', { type: 'config', id: 'finance' });
      toast('Finance settings saved.');
    } catch (e) { toastError(e); }
    setBusy(false);
  };
  return html`<div class="panel panel-pad" style="max-width:720px"><div class="stack">
    ${!saved && html`<${Notice} kind="info">Nobody has been picked yet, so admins act as Treasurer. Choose the Treasurer and the officers who can approve, then save.</${Notice}>`}
    <div class="field"><span>Treasurers</span><${MultiSelect} options=${options} value=${f.managers} onChange=${(v) => setF({ ...f, managers: v })} placeholder="Choose people" searchable />
      <small>They sign the financial approval, check receipts and track ASG. Admins can always do this too.</small></div>
    <div class="field"><span>Officers who can approve</span><${MultiSelect} options=${options} value=${f.approvers} onChange=${(v) => setF({ ...f, approvers: v })} placeholder="Choose people" searchable />
      <small>The Executive Board officers (President, Vice President, Secretary) who give the second approval. They can see every purchase.</small></div>
    <div class="form-grid">
      <${Field} label="Executive Board vote needed over" hint="A single purchase above this needs a recorded vote. The Constitution sets $500."><input class="input" inputmode="decimal" value=${f.boardVoteOver} onInput=${(e) => setF({ ...f, boardVoteOver: e.target.value })} /></${Field}>
      <${Field} label="Requisition form link (optional)" hint="Your Google Form for uploading receipt files. Members see it when they turn in a receipt."><input class="input" inputmode="url" maxlength="300" placeholder="https://forms.gle/…" value=${f.requisitionUrl} onInput=${(e) => setF({ ...f, requisitionUrl: e.target.value })} /></${Field}>
    </div>
    ${err && html`<p class="form-error" role="alert">${err}</p>`}
    <div><button class="btn btn-primary" onClick=${save} disabled=${busy}>Save</button></div>
  </div></div>`;
}
