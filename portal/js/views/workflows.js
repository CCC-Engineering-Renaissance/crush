// Workflows: paperwork that officers do again and again, turned into fill-in-once forms.
// The first one builds the college's Fundraising Event Request and keeps track of what goes with it.
import { html, useState, useEffect, Icon, Empty, Loading, Field, Notice, Menu, toast, toastError, confirmDialog, useLive } from '../lib/ui.js';
import { useStore } from '../lib/store.js';
import { useTitle } from './common.js';
import { href, go } from '../lib/router.js';
import { fmtDate, parseIsoDate, addDays, isoDate, relTime, startOfDay } from '../lib/time.js';
import { isFinanceApprover } from '../lib/finance.js';
import { fillFundraiserRequest, fundraiserFileName } from '../lib/fundraiser-pdf.js';

// The college's deadlines, counted back from the event (Treasurer's Bible, section 3).
const DUE = [
  ['request', 30, 'Fundraising Event Request due', 'With the facilities request, flyer and Revenue Potential Form attached. The college doesn’t accept it later than this.'],
  ['promo', 28, 'Start promoting', 'Flyers and posts need about four weeks.'],
  ['facilities', 10, 'Facilities permit deadline', 'It goes in with the request, so this is only the last possible day.'],
];
const ATTACH = [
  ['facilities', 'Application/Permit for Use of College Facilities', 'Room or outdoor area, times with set-up and clean-up, tables, chairs, canopies, power.'],
  ['flyer', 'Event flyer', 'No CCC logo or name. It must show the event name, “Engineering Renaissance”, the date and the location. 8.5 × 14 in at most.'],
  ['revenue', 'Revenue Potential Form, step 1', 'Projected sales, item costs or whether they were donated, and the account number.'],
];
const daysUntil = (d) => Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
function dueText(date) {
  const n = daysUntil(date);
  return n < 0 ? `${-n} ${n === -1 ? 'day' : 'days'} ago` : n === 0 ? 'today' : `in ${n} ${n === 1 ? 'day' : 'days'}`;
}

export function Workflows() {
  useTitle('Workflows');
  const api = useStore((s) => s.api);
  const finance = useStore((s) => isFinanceApprover(s.profile, s.finance));
  const { data: runs, error } = useLive((cb, onErr) => api.watchWorkflows(cb, onErr), [api]);
  const list = (runs || []).filter((w) => w.type === 'fundraiser');
  return html`<div class="content">
    <div class="page-head"><div><h1>Workflows</h1><p>Paperwork the club does over and over. Fill in the details once and the forms are made for you.</p></div></div>
    <div class="fin-cards">
      <a class="fin-card primary" href=${href('/workflows/fundraiser/new')}><span class="fin-card-n"><${Icon} name="sheet" size=${18} /></span><b>Fundraiser request</b>
        <span>Fills in the college’s Fundraising Event Request and tracks its deadlines and attachments.</span></a>
      <a class="fin-card ready" href=${href('/forms')}><span class="fin-card-n"><${Icon} name="receipt" size=${18} /></span><b>Purchase request</b>
        <span>Ask to buy something, turn in the receipt and confirm the reimbursement.</span></a>
      ${finance && html`<a class="fin-card ready" href=${href('/finance')}><span class="fin-card-n"><${Icon} name="wallet" size=${18} /></span><b>Reimbursements</b>
        <span>Approve requests, check receipts, send them to ASG and mark them paid.</span></a>`}
    </div>
    <section class="panel" aria-labelledby="wf-runs">
      <div class="panel-head"><h2 id="wf-runs">Fundraiser requests</h2><a href=${href('/workflows/fundraiser/new')}>New request</a></div>
      <div class="panel-body">
        ${error ? html`<${Notice} kind="bad">These couldn’t be loaded. Reload the page.</${Notice}>` : !runs ? html`<${Loading} />`
    : !list.length ? html`<${Empty} title="No fundraiser requests yet">Start one at least six weeks before the event. The college needs the request 30 days ahead.</${Empty}>`
    : html`<ul class="list fin-list">${list.map((w) => html`<${RunRow} key=${w.id} w=${w} />`)}</ul>`}
      </div>
    </section>
  </div>`;
}

function RunRow({ w }) {
  const event = parseIsoDate(w.data?.date);
  const due = event && addDays(event, -30);
  const left = ATTACH.filter(([k]) => !w.checks?.[k]).length;
  const late = due && daysUntil(due) < 0 && daysUntil(event) >= 0 && !w.submitted;
  return html`<li class="fin-row">
    <a class="fin-row-main" href=${href('/workflows/fundraiser/' + w.id)}>
      <span class="fin-row-title"><b>${w.title || 'Untitled fundraiser'}</b></span>
      <span class="fin-row-meta">${event ? `Event ${fmtDate(event)}` : 'No date yet'} · saved ${relTime(w.updatedAt)} by ${w.updatedByName}</span>
    </a>
    <span class="fin-row-side">${w.submitted ? html`<span class="badge badge-ok">Submitted</span>`
      : late ? html`<span class="badge badge-bad">Past the 30-day deadline</span>`
      : due ? html`<span class=${'badge ' + (daysUntil(due) <= 7 ? 'badge-warn' : 'badge-info')}>Request due ${dueText(due)}</span>` : html`<span class="badge badge-plain">Draft</span>`}
      ${!w.submitted && left > 0 && html`<span class="small muted">${left} to attach</span>`}</span>
  </li>`;
}

const BLANK = { submittedBy: '', ext: '', org: 'Engineering Renaissance Club', eventName: '', purpose: '', items: '', date: '', endDate: '', from: '', to: '', location: '', attendance: '', fee: '', personInCharge: '', department: 'Engineering', phone: '', account: '', foundation: '', goal: '' };
// Answers that rarely change are carried over from the last request, so they're typed once a year.
const CARRY = ['org', 'department', 'phone', 'account', 'foundation', 'personInCharge', 'ext'];

export function FundraiserRequest({ id }) {
  useTitle('Fundraiser request');
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const { data: runs } = useLive((cb, onErr) => api.watchWorkflows(cb, onErr), [api]);
  const isNew = !id || id === 'new';
  const saved = runs && !isNew ? runs.find((w) => w.id === id) : null;
  const [f, setF] = useState(null);
  const [checks, setChecks] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [dirty, setDirty] = useState(false);
  // Fill the form once the saved copy (or, for a new one, the most recent request) has loaded.
  useEffect(() => {
    if (!runs || f) return;
    if (!isNew) { if (saved) { setF({ ...BLANK, ...saved.data }); setChecks(saved.checks || {}); setSubmitted(!!saved.submitted); } return; }
    const last = runs.find((w) => w.type === 'fundraiser');
    setF({ ...BLANK, submittedBy: profile.name, personInCharge: profile.name, ...(last ? Object.fromEntries(CARRY.filter((k) => last.data?.[k]).map((k) => [k, last.data[k]])) : {}) });
  }, [runs, saved?.id]);
  if (!runs || (!isNew && !saved && !f)) return html`<div class="content">${runs ? html`<div class="panel"><${Empty} title="That request doesn’t exist" action=${html`<a class="btn btn-primary" href=${href('/workflows')}>Back to Workflows</a>`}>It may have been deleted.</${Empty}></div>` : html`<${Loading} />`}</div>`;
  if (!f) return html`<div class="content"><${Loading} /></div>`;

  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setDirty(true); };
  const event = parseIsoDate(f.date);
  const until = event ? daysUntil(event) : null;
  const tooLate = until != null && until < 30 && until >= 0;
  const missing = [['eventName', 'the event name'], ['date', 'the event date'], ['purpose', 'what the fundraiser is for'], ['location', 'the location'], ['submittedBy', 'who is submitting it']].filter(([k]) => !String(f[k]).trim()).map(([, label]) => label);

  const save = async (extra = {}) => {
    if (!f.eventName.trim()) { setErr('Give the event a name first.'); return null; }
    setErr(''); setBusy('save');
    try {
      const key = await api.saveWorkflow({ ...(isNew ? {} : { id }), type: 'fundraiser', title: f.eventName.trim(), data: f, checks, submitted, ...extra }, profile);
      setDirty(false);
      if (isNew) go('/workflows/fundraiser/' + key, { replace: true });
      return key;
    } catch (e) { toastError(e); return null; } finally { setBusy(''); }
  };
  const download = async () => {
    if (missing.length) return setErr(`Still needed for the form: ${missing.join(', ')}.`);
    if (!(await save())) return;
    setBusy('pdf');
    try {
      const url = URL.createObjectURL(await fillFundraiserRequest(f));
      Object.assign(document.createElement('a'), { href: url, download: fundraiserFileName(f) }).click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Form filled in and downloaded. It still needs signatures.');
    } catch (e) { toastError(e, 'The form couldn’t be made. Try again.'); }
    setBusy('');
  };
  const tick = (k) => async (e) => { const next = { ...checks, [k]: e.target.checked }; setChecks(next); if (!isNew) { try { await api.saveWorkflow({ id, checks: next }, profile); } catch (x) { toastError(x); } } };
  const markSubmitted = async (v) => { setSubmitted(v); if (await save({ submitted: v })) toast(v ? 'Marked as submitted.' : 'Marked as not submitted yet.'); };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete this request?', body: `“${f.eventName || 'Untitled'}” and its checklist will be removed. Files you downloaded stay on your computer.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.deleteWorkflow(id); toast('Request deleted.'); go('/workflows'); } catch (e) { toastError(e); }
  };

  return html`<div class="content">
    <p class="crumbs"><a href=${href("/workflows")}>Workflows</a><span aria-hidden="true">/</span>Fundraiser request</p>
    <div class="page-head">
      <div><h1>${f.eventName.trim() || 'New fundraiser request'}</h1><p>Fill this in once. It makes the college’s Fundraising Event Request, ready to sign, and tracks what has to go with it.</p></div>
      <div class="actions">
        ${!isNew && html`<${Menu} items=${[{ label: submitted ? 'Mark as not submitted' : 'Mark as submitted', icon: 'check', onClick: () => markSubmitted(!submitted) }, { label: 'Delete request', icon: 'trash', danger: true, onClick: remove }]} btnClass="btn btn-icon" />`}
        <button class="btn" onClick=${() => save().then((k) => k && toast('Saved.'))} disabled=${!!busy}>${busy === 'save' ? 'Saving…' : dirty || isNew ? 'Save' : 'Saved'}</button>
        <button class="btn btn-primary" onClick=${download} disabled=${!!busy}><${Icon} name="download" />${busy === 'pdf' ? 'Making the form…' : 'Download filled form'}</button>
      </div>
    </div>
    ${err && html`<p class="form-error" role="alert" style="margin:0 0 16px">${err}</p>`}
    <div class="wf-layout">
      <div class="stack">
        <section class="panel panel-pad" aria-labelledby="wf-event"><h2 id="wf-event" class="wf-h">The event</h2>
          <div class="form-grid">
            <${Field} full label="Event name"><input class="input" maxlength="80" placeholder="Pi Day Pie Toss" value=${f.eventName} onInput=${set('eventName')} /></${Field}>
            <${Field} full label="What is it, and what is the money for?"><input class="input" maxlength="110" placeholder="Throwing pies at officers to raise money for the competition team" value=${f.purpose} onInput=${set('purpose')} /></${Field}>
            <${Field} full label="Items to be sold" hint="Raffles are not allowed."><input class="input" maxlength="110" placeholder="Whipped cream pie plates" value=${f.items} onInput=${set('items')} /></${Field}>
            <${Field} label="Date of the event"><input class="input" type="date" value=${f.date} onInput=${set('date')} /></${Field}>
            <${Field} label="Last day (if more than one)"><input class="input" type="date" min=${f.date} value=${f.endDate} onInput=${set('endDate')} /></${Field}>
            <${Field} label="From"><input class="input" type="time" value=${f.from} onInput=${set('from')} /></${Field}>
            <${Field} label="To"><input class="input" type="time" value=${f.to} onInput=${set('to')} /></${Field}>
            <${Field} full label="Location"><input class="input" maxlength="110" placeholder="Clovis Community College, AC1 courtyard" value=${f.location} onInput=${set('location')} /></${Field}>
            <${Field} label="Estimated attendance"><input class="input" maxlength="30" placeholder="150" value=${f.attendance} onInput=${set('attendance')} /></${Field}>
            <${Field} label="Attendance fee (if charged)"><input class="input" maxlength="20" placeholder="$0" value=${f.fee} onInput=${set('fee')} /></${Field}>
            <${Field} label="Revenue goal (not on the form)" hint="For your own planning and the Projected column on MAIN."><input class="input" inputmode="decimal" maxlength="12" placeholder="300" value=${f.goal} onInput=${set('goal')} /></${Field}>
          </div>
        </section>
        <section class="panel panel-pad" aria-labelledby="wf-people"><h2 id="wf-people" class="wf-h">People and account</h2>
          <p class="small muted" style="margin:-6px 0 14px">These are remembered from your last request.</p>
          <div class="form-grid">
            <${Field} label="Submitted by"><input class="input" maxlength="50" value=${f.submittedBy} onInput=${set('submittedBy')} /></${Field}>
            <${Field} label="Their phone or extension"><input class="input" maxlength="24" value=${f.ext} onInput=${set('ext')} /></${Field}>
            <${Field} full label="Organization"><input class="input" maxlength="70" value=${f.org} onInput=${set('org')} /></${Field}>
            <${Field} label="Person in charge of the event"><input class="input" maxlength="50" value=${f.personInCharge} onInput=${set('personInCharge')} /></${Field}>
            <${Field} label="Department"><input class="input" maxlength="40" value=${f.department} onInput=${set('department')} /></${Field}>
            <${Field} label="Their phone number"><input class="input" maxlength="24" value=${f.phone} onInput=${set('phone')} /></${Field}>
            <${Field} label="Club account number" hint="Copy it from a past request or ask the Business Office. Only leads and admins can see it here."><input class="input" maxlength="40" autocomplete="off" value=${f.account} onInput=${set('account')} /></${Field}>
            <${Field} full label="Foundation account (only if the money goes to the Foundation)"><input class="input" maxlength="40" autocomplete="off" value=${f.foundation} onInput=${set('foundation')} /></${Field}>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel panel-pad" aria-labelledby="wf-due"><h2 id="wf-due" class="wf-h">Deadlines</h2>
          ${!event ? html`<p class="small muted" style="margin:0">Pick the event date to see when everything is due.</p>` : html`
            ${tooLate && !submitted && html`<${Notice} kind="bad"><b>The event is ${until} ${until === 1 ? 'day' : 'days'} away.</b> The college needs this request 30 days before, so talk to the ASG Advisor before counting on this date.</${Notice}>`}
            <ul class="wf-due">${DUE.map(([k, days, label, hint]) => { const d = addDays(event, -days); const n = daysUntil(d); return html`<li key=${k} class=${n < 0 ? 'past' : n <= 7 ? 'soon' : ''}><b>${fmtDate(d)}</b><span>${label} <i>${dueText(d)}</i></span><small>${hint}</small></li>`; })}
              <li><b>${fmtDate(event)}</b><span>The event <i>${dueText(event)}</i></span><small>The advisor has to be there and oversee the cash. Count the money with two people and deposit it the same or next business day.</small></li></ul>`}
        </section>
        <section class="panel panel-pad" aria-labelledby="wf-attach"><h2 id="wf-attach" class="wf-h">Attach with the request</h2>
          ${isNew && html`<p class="small muted" style="margin:-6px 0 12px">Save the request to keep this checklist.</p>`}
          <div class="stack" style="gap:12px">${ATTACH.map(([k, label, hint]) => html`<label class="check" key=${k}><input type="checkbox" checked=${!!checks[k]} onChange=${tick(k)} /><span><b>${label}</b><br /><span class="small muted">${hint}</span></span></label>`)}</div>
        </section>
        <section class="panel panel-pad" aria-labelledby="wf-sign"><h2 id="wf-sign" class="wf-h">Then get it signed</h2>
          <ol class="wf-sign small"><li>Advisor: certifies they’ll be at the event</li><li>ASG member: approves it for student clubs</li><li>Director, Area Dean, VP of Administrative Services</li><li>Executive Director of the Foundation</li></ol>
          <p class="small muted" style="margin:10px 0 0">The Secretary gathers the documents, the President signs and the Secretary submits to ASG.</p>
          ${!isNew && html`<label class="check" style="margin-top:14px"><input type="checkbox" checked=${submitted} onChange=${(e) => markSubmitted(e.target.checked)} /><b>Submitted to ASG</b></label>`}
        </section>
      </aside>
    </div>
  </div>`;
}
