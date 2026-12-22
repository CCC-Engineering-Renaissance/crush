// One purchase: how it's shown, and every form that moves it along (lib/finance.js has the steps).
// The member's Forms page and the officers' Finance area both use these.
import { html, useState, useEffect, Icon, Modal, openModal, Field, Notice, Menu, Spinner, toast, toastError, confirmDialog } from '../lib/ui.js';
import { useStore, getState } from '../lib/store.js';
import { fmtDate, isoDate, parseIsoDate, relTime } from '../lib/time.js';
import {
  PROJECTS, projectName, STAGES, STEPS, stepsDone, money, parseMoney, owedAmount, nextStep, waitingOn, suggestCode,
  isFinanceManager, receiptPhoto, isReceiptPhoto,
} from '../lib/finance.js';

// ── Small pieces ──
export function StageBadge({ p, officer }) {
  const [mine, theirs, cls] = STAGES[p.status] || [p.status, p.status, 'badge-plain'];
  return html`<span class=${'badge ' + cls}>${officer ? theirs : mine.split(':')[0]}</span>`;
}

// The path as dots: filled ones are done, the ring is where it is now.
export function Steps({ p, labels }) {
  const done = stepsDone(p.status);
  const stopped = p.status === 'denied' || p.status === 'cancelled';
  const text = stopped ? STAGES[p.status][0] : done >= STEPS.length ? 'All six steps done' : `Step ${Math.min(done + 1, STEPS.length)} of ${STEPS.length}: ${STEPS[Math.min(done, STEPS.length - 1)][1]} is next`;
  return html`<ol class=${'fin-steps' + (labels ? ' with-labels' : '') + (stopped ? ' stopped' : '')} aria-label=${text}>
    ${STEPS.map(([, label], i) => html`<li key=${label} class=${i < done ? 'done' : i === done && !stopped ? 'now' : ''} aria-hidden="true"><i></i>${labels && html`<span>${label}</span>`}</li>`)}
  </ol>`;
}

// A purchase as one row: what it is, where it stands, and the one button that matters.
export function PurchaseRow({ p, officer }) {
  const step = nextStep(p);
  const amount = p.status === 'requested' ? p.estimate : owedAmount(p);
  return html`<li class="fin-row">
    <button type="button" class="fin-row-main" onClick=${() => openPurchase(p.id)}>
      <span class="fin-row-title"><b>${p.item}</b>${p.code && html`<code>${p.code}</code>`}</span>
      <span class="fin-row-meta">${officer ? html`${p.requesterName} · ` : ''}${projectName(p.project)}${p.team ? ` · ${p.team}` : ''} · ${relTime(p.createdAt)}</span>
      ${!officer && html`<${Steps} p=${p} />`}
      ${p.sentBack && p.status === 'approved' && html`<span class="fin-row-flag"><${Icon} name="alert" size=${14} />Receipt sent back: ${p.sentBack}</span>`}
    </button>
    <span class="fin-row-side">
      <span class="fin-amount">${money(amount)}</span>
      ${step ? html`<button type="button" class="btn btn-primary btn-sm" onClick=${() => runStep(p, step.key)}>${step.label}</button>` : html`<${StageBadge} p=${p} officer=${officer} />`}
    </span>
  </li>`;
}

// ── Doing a step ──
const signature = () => { const me = getState().profile; return { uid: me.uid, name: me.name, at: '@now' }; };
async function save(p, change, done, logText) {
  const { api, profile } = getState();
  await api.updatePurchase(p.id, change);
  if (logText && profile.role !== 'member') api.log(profile, 'finance', `${logText}: “${p.item}” for ${p.requesterName}`, { type: 'purchase', id: p.id });
  toast(done);
}

export function runStep(p, key) {
  const forms = { 'approve-fin': ApproveForm, 'approve-lead': ApproveForm, receipt: ReceiptForm, verify: VerifyForm, submit: SubmitForm, paid: PaidForm, confirm: ConfirmForm };
  const Form = forms[key];
  if (Form) openModal((close) => html`<${Form} p=${p} step=${key} close=${close} />`);
}

function Summary({ p }) {
  return html`<dl class="fin-facts">
    <div><dt>Asked by</dt><dd>${p.requesterName}</dd></div>
    <div><dt>For</dt><dd>${projectName(p.project)}${p.team ? ` · ${p.team}` : ''}</dd></div>
    <div><dt>Estimated cost</dt><dd>${money(p.estimate)}</dd></div>
    ${p.approvedAmount != null && html`<div><dt>Approved up to</dt><dd>${money(p.approvedAmount)}</dd></div>`}
    ${p.description && html`<div class="full"><dt>Why it’s needed</dt><dd>${p.description}</dd></div>`}
    ${p.link && html`<div class="full"><dt>Link</dt><dd><a href=${p.link} target="_blank" rel="noopener noreferrer">${p.link}</a></dd></div>`}
  </dl>`;
}

// Step 2: the Treasurer's line, or the other officer's line.
function ApproveForm({ p, step, close }) {
  const { api, finance } = useStore((s) => ({ api: s.api, finance: s.finance }));
  const all = useStore((s) => s.purchases);
  const asTreasurer = step === 'approve-fin';
  const limit = finance.boardVoteOver ?? 500;
  const [f, setF] = useState({ amount: String(p.estimate ?? ''), code: p.code || suggestCode(p, all), vote: p.boardVote || '', reason: '' });
  const [mode, setMode] = useState('approve');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const amount = parseMoney(f.amount);
  const needsVote = asTreasurer && amount != null && amount > limit;
  const other = asTreasurer ? p.lead : p.fin;
  const go = async () => {
    setErr('');
    if (mode === 'deny') {
      if (!f.reason.trim()) return setErr('Say why, so they know what to change.');
      setBusy(true);
      try { await save(p, { status: 'denied', denyReason: f.reason.trim(), deniedBy: getState().profile.name }, 'Marked not approved.', 'Did not approve'); close(); } catch (e) { toastError(e); setBusy(false); }
      return;
    }
    let change;
    if (asTreasurer) {
      if (amount == null) return setErr('Enter the most the club will pay back, like 24.99.');
      if (!f.code.trim()) return setErr('Give it a Purchase ID.');
      if (all.some((x) => x.id !== p.id && x.code === f.code.trim())) return setErr('Another purchase already has that Purchase ID.');
      if (needsVote && !f.vote.trim()) return setErr(`Purchases over ${money(limit)} need an Executive Board vote. Note where it’s recorded.`);
      change = { fin: signature(), approvedAmount: amount, code: f.code.trim().toUpperCase(), boardVote: needsVote ? f.vote.trim() : null, status: p.lead ? 'approved' : 'requested' };
    } else {
      change = { lead: signature(), status: p.fin ? 'approved' : 'requested' };
    }
    setBusy(true);
    try {
      await save(p, change, change.status === 'approved' ? `Approved. ${p.requesterName.split(' ')[0]} can buy it now.` : 'Your approval is in. One more to go.', 'Approved');
      close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title=${asTreasurer ? 'Treasurer’s approval' : 'Officer’s approval'} onClose=${close} wide
    footer=${html`<button class="btn" onClick=${close}>Cancel</button>
      ${mode === 'approve' ? html`<button class="btn btn-danger" onClick=${() => setMode('deny')}>Don’t approve</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Approve</button>`
    : html`<button class="btn" onClick=${() => setMode('approve')}>Back</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Send it back as not approved</button>`}`}>
    <div class="stack">
      <h3 class="fin-item">${p.item}</h3>
      <${Summary} p=${p} />
      <p class="small muted" style="margin:0">${other ? html`${other.name} already approved, so yours is the second approval and ${p.requesterName.split(' ')[0]} can buy it once you approve.`
        : html`A purchase needs two approvals: the Treasurer and one other Executive Board officer. ${asTreasurer ? 'An officer still has to approve after you.' : 'The Treasurer still has to approve after you.'}`}</p>
      ${mode === 'deny' ? html`<${Field} label="Why isn’t it approved?" hint=${`${p.requesterName.split(' ')[0]} will see this.`}><textarea class="textarea" maxlength="500" value=${f.reason} onInput=${(e) => setF({ ...f, reason: e.target.value })}></textarea></${Field}>`
    : asTreasurer && html`<div class="form-grid">
        <${Field} label="Approve up to" hint="The most the club will pay back. A receipt over this needs a new approval."><input class="input" inputmode="decimal" value=${f.amount} onInput=${(e) => setF({ ...f, amount: e.target.value })} /></${Field}>
        <${Field} label="Purchase ID" hint="Suggested from the year, semester, project and team. Change it if you number them differently."><input class="input" maxlength="16" value=${f.code} onInput=${(e) => setF({ ...f, code: e.target.value })} /></${Field}>
        ${needsVote && html`<${Field} full label=${`Executive Board vote (needed over ${money(limit)})`} hint="Where the vote is recorded, like “Officer meeting minutes, Dec 3”."><input class="input" maxlength="200" value=${f.vote} onInput=${(e) => setF({ ...f, vote: e.target.value })} /></${Field}>`}
      </div>`}
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// Step 3: the member turns in the receipt.
function ReceiptForm({ p, close }) {
  const { api, finance } = useStore((s) => ({ api: s.api, finance: s.finance }));
  const r = p.receipt || {};
  const [f, setF] = useState({ total: r.total != null ? String(r.total) : '', date: isoDate(r.date || new Date()), vendor: r.vendor || '', link: r.link || '', clubOnly: r.clubOnly ?? true, note: r.note || '' });
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const total = parseMoney(f.total);
  const over = total != null && p.approvedAmount != null && total > p.approvedAmount ? total - p.approvedAmount : 0;
  const pick = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setErr('');
    try { setPhoto(await receiptPhoto(file)); } catch (x) { setPhoto(null); e.target.value = ''; setErr(x.message); }
  };
  const submit = async () => {
    setErr('');
    if (total == null) return setErr('Enter the total you paid, like 24.99. Include tax and shipping.');
    if (!f.vendor.trim()) return setErr('Say where you bought it.');
    if (f.link && !/^https:\/\/\S+$/.test(f.link.trim())) return setErr('The link has to start with https://');
    if (!photo && !f.link.trim() && !r.photo) return setErr('Add a photo of the receipt, or paste a link to it.');
    if (!f.clubOnly && !f.note.trim()) return setErr('Say which lines on the receipt are for the club.');
    setBusy(true);
    try {
      if (photo) await api.saveReceiptPhoto(p.id, photo);
      await save(p, { receipt: { total, date: parseIsoDate(f.date) || new Date(), vendor: f.vendor.trim(), link: f.link.trim(), photo: !!photo || !!r.photo, clubOnly: f.clubOnly, note: f.note.trim(), at: '@now' }, status: 'bought', sentBack: null },
        'Receipt turned in. The Treasurer will check it.');
      close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title="Turn in your receipt" onClose=${close} wide
    footer=${html`<button class="btn" onClick=${close}>Cancel</button><button class="btn btn-primary" onClick=${submit} disabled=${busy}>${busy ? 'Sending…' : 'Turn in receipt'}</button>`}>
    <div class="stack">
      <h3 class="fin-item">${p.item}${p.code && html` <code>${p.code}</code>`}</h3>
      ${p.sentBack && html`<${Notice} kind="warn">The Treasurer sent this back: <b>${p.sentBack}</b></${Notice}>`}
      <div class="form-grid">
        <${Field} label="Total you paid" hint=${`Item, tax and shipping together. Approved up to ${money(p.approvedAmount)}.`}><input class="input" inputmode="decimal" placeholder="0.00" value=${f.total} onInput=${(e) => setF({ ...f, total: e.target.value })} /></${Field}>
        <${Field} label="Date you bought it"><input class="input" type="date" max=${isoDate(new Date())} value=${f.date} onInput=${(e) => setF({ ...f, date: e.target.value })} /></${Field}>
        <${Field} label="Where you bought it"><input class="input" maxlength="80" placeholder="Amazon, Home Depot…" value=${f.vendor} onInput=${(e) => setF({ ...f, vendor: e.target.value })} /></${Field}>
        <${Field} label="Photo of the receipt" hint="Itemized, readable, and showing that you paid. A screenshot of an order page works."><input class="input" type="file" accept="image/*" onChange=${pick} /></${Field}>
        <${Field} full label="Or a link to the receipt" hint=${finance.requisitionUrl ? 'A PDF receipt goes in the club Drive: upload it with the Requisition form, then paste its link here.' : 'For a PDF receipt: put it in the club Drive and paste its link.'}>
          <input class="input" inputmode="url" placeholder="https://drive.google.com/…" maxlength="300" value=${f.link} onInput=${(e) => setF({ ...f, link: e.target.value })} /></${Field}>
      </div>
      ${photo && html`<img class="fin-photo" src=${photo} alt="The receipt photo you chose" />`}
      ${finance.requisitionUrl && html`<p class="small" style="margin:0"><a href=${finance.requisitionUrl} target="_blank" rel="noopener noreferrer">Open the Requisition form</a> to upload a file.</p>`}
      ${over > 0 && html`<${Notice} kind="warn">That’s <b>${money(over)} over</b> what was approved. You’ll be paid back up to ${money(p.approvedAmount)} unless the extra gets its own approval.</${Notice}>`}
      <label class="check"><input type="checkbox" checked=${f.clubOnly} onChange=${(e) => setF({ ...f, clubOnly: e.target.checked })} />Everything on this receipt is for the club</label>
      ${!f.clubOnly && html`<${Field} label="Which lines are for the club?" hint="Only club items are paid back."><textarea class="textarea" maxlength="500" value=${f.note} onInput=${(e) => setF({ ...f, note: e.target.value })}></textarea></${Field}>`}
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// The receipt as the Treasurer (or the member) sees it. The photo loads only when asked for.
function ReceiptView({ p }) {
  const api = useStore((s) => s.api);
  const [photo, setPhoto] = useState(undefined);
  const r = p.receipt;
  useEffect(() => { setPhoto(undefined); }, [p.id]);
  if (!r) return null;
  const show = async () => { setPhoto(null); try { const d = await api.getReceiptPhoto(p.id); setPhoto(isReceiptPhoto(d) ? d : false); } catch (e) { setPhoto(false); toastError(e, 'Couldn’t load the photo.'); } };
  return html`<div class="fin-receipt">
    <dl class="fin-facts">
      <div><dt>Receipt total</dt><dd>${money(r.total)}</dd></div>
      <div><dt>Bought</dt><dd>${fmtDate(r.date)} at ${r.vendor}</dd></div>
      ${!r.clubOnly && html`<div class="full"><dt>Club items on it</dt><dd>${r.note}</dd></div>`}
      ${r.link && html`<div class="full"><dt>Receipt file</dt><dd><a href=${r.link} target="_blank" rel="noopener noreferrer">Open the receipt</a></dd></div>`}
    </dl>
    ${r.photo && (photo === undefined ? html`<button type="button" class="btn btn-sm" onClick=${show}><${Icon} name="eye" />Show the receipt photo</button>`
      : photo === null ? html`<span class="small muted"><${Spinner} /> Loading the photo…</span>`
      : photo ? html`<a href=${photo} download=${`receipt-${p.code || p.id}.jpg`} title="Download the photo"><img class="fin-photo" src=${photo} alt=${`Receipt from ${r.vendor}`} /></a>`
      : html`<span class="small muted">The photo couldn’t be loaded.</span>`)}
  </div>`;
}

// Step 4: the Treasurer checks the receipt.
function VerifyForm({ p, close }) {
  const r = p.receipt || {};
  const cap = Math.min(r.total ?? 0, p.approvedAmount ?? r.total ?? 0);
  const [amount, setAmount] = useState(String(cap));
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState('ok');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const over = (r.total ?? 0) - (p.approvedAmount ?? 0);
  const go = async () => {
    setErr('');
    const me = getState().profile;
    if (mode === 'back') {
      if (!reason.trim()) return setErr('Say what’s wrong with it, so they can fix it.');
      setBusy(true);
      try { await save(p, { status: 'approved', sentBack: reason.trim() }, 'Sent back to fix.', 'Sent a receipt back'); close(); } catch (e) { toastError(e); setBusy(false); }
      return;
    }
    const n = parseMoney(amount);
    if (n == null) return setErr('Enter the amount to pay back, like 24.99.');
    if (n > (r.total ?? 0) + 0.001) return setErr('That’s more than the receipt total.');
    if (n > (p.approvedAmount ?? 0) + 0.001) return setErr(`That’s more than the ${money(p.approvedAmount)} that was approved. The extra needs its own approval.`);
    setBusy(true);
    try { await save(p, { reimburse: n, verifiedAt: '@now', verifiedBy: me.name, status: 'verified' }, `Receipt checked. The club owes ${p.requesterName.split(' ')[0]} ${money(n)}.`, 'Checked a receipt'); close(); } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title="Check the receipt" onClose=${close} wide
    footer=${html`<button class="btn" onClick=${close}>Cancel</button>
      ${mode === 'ok' ? html`<button class="btn btn-danger" onClick=${() => setMode('back')}>Send it back</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Receipt is good</button>`
    : html`<button class="btn" onClick=${() => setMode('ok')}>Back</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Send back to ${p.requesterName.split(' ')[0]}</button>`}`}>
    <div class="stack">
      <h3 class="fin-item">${p.item}${p.code && html` <code>${p.code}</code>`}</h3>
      <${Summary} p=${p} />
      <${ReceiptView} p=${p} />
      ${over > 0.001 && html`<${Notice} kind="warn">The receipt is <b>${money(over)} over</b> the approved amount.</${Notice}>`}
      ${mode === 'ok' ? html`<ul class="fin-checks small">
          <li>Itemized, readable, and shows that ${p.requesterName.split(' ')[0]} paid</li>
          <li>The total matches: cost × quantity, plus tax and shipping</li>
          <li>Club items only. Take personal items off the amount below</li>
          <li>Not already turned in under another request</li>
        </ul>
        <${Field} label="Amount to pay back"><input class="input" inputmode="decimal" style="max-width:200px" value=${amount} onInput=${(e) => setAmount(e.target.value)} /></${Field}>`
    : html`<${Field} label="What needs fixing?" hint=${`${p.requesterName.split(' ')[0]} will see this and can turn the receipt in again.`}><textarea class="textarea" maxlength="500" value=${reason} onInput=${(e) => setReason(e.target.value)}></textarea></${Field}>`}
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// Step 5a: sent to ASG. One person's checked receipts usually go in together, so this can cover several.
export function SubmitForm({ p, group, close }) {
  const list = group || [p];
  const [f, setF] = useState({ date: isoDate(new Date()), link: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (f.link && !/^https:\/\/\S+$/.test(f.link.trim())) return setErr('The link has to start with https://');
    setBusy(true);
    try {
      const { api, profile } = getState();
      for (const x of list) await api.updatePurchase(x.id, { asg: { at: parseIsoDate(f.date) || new Date(), link: f.link.trim() }, status: 'submitted' });
      api.log(profile, 'finance', `Sent ${list.length} ${list.length === 1 ? 'purchase' : 'purchases'} for ${list[0].requesterName} to ASG`, { type: 'purchase', id: list[0].id });
      toast(list.length === 1 ? 'Marked as sent to ASG.' : `${list.length} purchases marked as sent to ASG.`);
      close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  const total = list.reduce((n, x) => n + owedAmount(x), 0);
  return html`<${Modal} title="Sent to ASG" onClose=${close}
    footer=${html`<button class="btn" onClick=${close}>Cancel</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Mark as sent</button>`}>
    <div class="stack">
      <p style="margin:0">${list.length === 1 ? html`<b>${list[0].item}</b> for ${list[0].requesterName}, ${money(total)}.` : html`<b>${list.length} purchases</b> for ${list[0].requesterName}, ${money(total)} together.`}
        Submit it with ASG’s club funding request form first, then record it here.</p>
      <${Field} label="Date you submitted it"><input class="input" type="date" max=${isoDate(new Date())} value=${f.date} onInput=${(e) => setF({ ...f, date: e.target.value })} /></${Field}>
      <${Field} label="Link to the ASG submission (optional)" hint="The link ASG’s form gives you after you submit."><input class="input" inputmode="url" maxlength="300" placeholder="https://" value=${f.link} onInput=${(e) => setF({ ...f, link: e.target.value })} /></${Field}>
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// Step 5b: ASG paid the member.
function PaidForm({ p, close }) {
  const [date, setDate] = useState(isoDate(new Date()));
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await save(p, { paidAt: parseIsoDate(date) || new Date(), status: 'paid' }, `Marked paid. ${p.requesterName.split(' ')[0]} will be asked to confirm.`, 'Marked paid'); close(); } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title="ASG paid this" onClose=${close}
    footer=${html`<button class="btn" onClick=${close}>Cancel</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>Mark paid</button>`}>
    <div class="stack">
      <p style="margin:0"><b>${p.item}</b> for ${p.requesterName}, ${money(owedAmount(p))}. ${p.requesterName.split(' ')[0]} will be asked to confirm they got it, which closes this purchase.</p>
      <${Field} label="Date it was paid"><input class="input" type="date" max=${isoDate(new Date())} value=${date} onInput=${(e) => setDate(e.target.value)} /></${Field}>
    </div>
  </${Modal}>`;
}

// Step 6: the Reimbursement Confirmation Form, signed by typing a name.
function ConfirmForm({ p, close }) {
  const me = useStore((s) => s.profile);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (name.trim().toLowerCase() !== me.name.trim().toLowerCase()) return setErr(`Type your name as it is on your profile: ${me.name}.`);
    setBusy(true);
    try { await save(p, { confirm: { name: me.name, at: '@now' }, status: 'closed' }, 'Confirmed. This purchase is done.'); close(); } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title="Confirm you were paid" onClose=${close}
    footer=${html`<button class="btn" onClick=${close}>Not yet</button><button class="btn btn-primary" onClick=${go} disabled=${busy}>I got it</button>`}>
    <div class="stack">
      <p style="margin:0">The Treasurer marked <b>${p.item}</b>${p.code ? html` (${p.code})` : ''} as paid on ${fmtDate(p.paidAt)}: <b>${money(owedAmount(p))}</b>.</p>
      <div class="fin-agree small">By confirming, I say that I received this reimbursement, that the amount matches my approved and documented expenses, that the items are and stay the property of the Engineering Renaissance Club, and that I have no further claim for this purchase.</div>
      <p class="small muted" style="margin:0">Haven’t seen the money yet? Choose “Not yet” and tell the Treasurer.</p>
      <${Field} label="Type your full name to sign"><input class="input" autocomplete="off" value=${name} onInput=${(e) => setName(e.target.value)} /></${Field}>
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// ── Step 1: asking to buy something (also used to edit a request nobody has approved yet) ──
export function openRequest(p) { openModal((close) => html`<${RequestForm} p=${p} close=${close} />`); }
function RequestForm({ p, close }) {
  const { api, profile, subteams } = useStore((s) => ({ api: s.api, profile: s.profile, subteams: s.subteams }));
  const mine = subteams.filter((t) => profile.subteams?.includes(t.id));
  const [f, setF] = useState({ item: p?.item || '', description: p?.description || '', link: p?.link || '', project: p?.project || '', team: p?.team ?? (mine[0]?.name || ''), estimate: p?.estimate != null ? String(p.estimate) : '', agreed: !!p });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const teams = [...new Set(subteams.map((t) => t.name))];
  const submit = async () => {
    setErr('');
    const estimate = parseMoney(f.estimate);
    if (!f.item.trim()) return setErr('Say what you want to buy.');
    if (!f.project) return setErr('Choose which project it’s for.');
    if (estimate == null) return setErr('Enter your best estimate of the total, like 24.99. Include tax and shipping.');
    if (!f.description.trim()) return setErr('Say why it’s needed. One sentence is enough.');
    if (f.link && !/^https:\/\/\S+$/.test(f.link.trim())) return setErr('The link has to start with https://');
    if (!f.agreed) return setErr('Tick the box to agree to the purchase terms.');
    const data = { item: f.item.trim(), description: f.description.trim(), link: f.link.trim(), project: f.project, team: f.team.trim(), estimate, agreed: true };
    setBusy(true);
    try {
      if (p) { await api.updatePurchase(p.id, data); toast('Request updated.'); } else { await api.createPurchase(data, profile); toast('Request sent. You’ll see it here when it’s approved.'); }
      close();
    } catch (e) { toastError(e); setBusy(false); }
  };
  return html`<${Modal} title=${p ? 'Edit your request' : 'Ask to buy something'} onClose=${close} wide
    footer=${html`<button class="btn" onClick=${close}>Cancel</button><button class="btn btn-primary" onClick=${submit} disabled=${busy}>${p ? 'Save' : 'Send request'}</button>`}>
    <div class="stack">
      ${!p && html`<${Notice} kind="info"><b>Ask before you buy.</b> The club can only pay you back for purchases that were approved first.</${Notice}>`}
      <div class="form-grid">
        <${Field} full label="What do you want to buy?"><input class="input" maxlength="120" placeholder="M5 stainless bolt kit" value=${f.item} onInput=${set('item')} /></${Field}>
        <${Field} label="Which project is it for?"><select class="select" value=${f.project} onChange=${set('project')}><option value="">Choose…</option>${PROJECTS.map(([id, name]) => html`<option key=${id} value=${id}>${name}</option>`)}</select></${Field}>
        <${Field} label="Team or department (optional)"><input class="input" list="fin-teams" maxlength="60" value=${f.team} onInput=${set('team')} /><datalist id="fin-teams">${teams.map((t) => html`<option key=${t} value=${t} />`)}</datalist></${Field}>
        <${Field} label="Estimated total" hint="Item, tax and shipping together."><input class="input" inputmode="decimal" placeholder="0.00" value=${f.estimate} onInput=${set('estimate')} /></${Field}>
        <${Field} label="Link to the item (optional)"><input class="input" inputmode="url" maxlength="300" placeholder="https://" value=${f.link} onInput=${set('link')} /></${Field}>
        <${Field} full label="Why is it needed?" hint="What it’s for, and why this one over the alternatives."><textarea class="textarea" maxlength="1000" value=${f.description} onInput=${set('description')}></textarea></${Field}>
      </div>
      <label class="check"><input type="checkbox" checked=${f.agreed} onChange=${set('agreed')} /><span>I agree: anything I buy under this approval belongs to the Engineering Renaissance Club from the moment I buy it. I’ll keep the itemized receipt. The club submits my reimbursement to ASG in good faith, and ASG makes the final decision on paying it.</span></label>
      ${err && html`<p class="form-error" role="alert">${err}</p>`}
    </div>
  </${Modal}>`;
}

// ── The full record of one purchase ──
export function openPurchase(id) { openModal((close) => html`<${PurchaseDetail} id=${id} close=${close} />`); }
function PurchaseDetail({ id, close }) {
  const { profile } = useStore((s) => ({ profile: s.profile, finance: s.finance }));
  const p = useStore((s) => s.purchases.find((x) => x.id === id));
  if (!p) return html`<${Modal} title="Purchase" onClose=${close}><p>This purchase isn’t available any more.</p></${Modal}>`;
  const mine = p.requesterUid === profile.uid;
  const manager = isFinanceManager() && !mine;
  const step = nextStep(p);
  const act = (key) => { close(); runStep(p, key); };
  const change = async (data, done, ask) => {
    if (ask && !(await confirmDialog(ask))) return;
    try { await save(p, data, done, ask?.log); } catch (e) { toastError(e); }
  };
  const undo = { verified: [{ status: 'bought', reimburse: null, verifiedAt: null, verifiedBy: null }, 'Back to “Receipt to check”'], submitted: [{ status: 'verified', asg: null }, 'Back to “Ready to send to ASG”'], paid: [{ status: 'submitted', paidAt: null }, 'Back to “At ASG”'] }[p.status];
  const menu = [
    mine && p.status === 'requested' && !p.fin && !p.lead && { label: 'Edit request', icon: 'edit', onClick: () => { close(); openRequest(p); } },
    mine && p.status === 'requested' && { label: 'Cancel request', icon: 'x', danger: true, onClick: () => change({ status: 'cancelled' }, 'Request cancelled.', { title: 'Cancel this request?', body: `“${p.item}” won’t be approved or paid back.`, confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true }) },
    manager && undo && { label: `Undo: ${undo[1]}`, icon: 'history', onClick: () => change(undo[0], 'Moved back one step.', { title: 'Move this back one step?', body: undo[1] + '.', confirmLabel: 'Move it back', log: 'Moved back a step' }) },
    manager && p.status === 'approved' && { label: 'Withdraw the approval', icon: 'x', danger: true, onClick: () => change({ status: 'denied', denyReason: 'The approval was withdrawn before anything was bought.', deniedBy: profile.name }, 'Approval withdrawn.', { title: 'Withdraw this approval?', body: `${p.requesterName} will see it as not approved. Do this only if nothing has been bought.`, confirmLabel: 'Withdraw', danger: true, log: 'Withdrew an approval' }) },
  ];
  const line = (label, who, at) => html`<li><b>${label}</b><span>${who}${at ? html` · ${fmtDate(at)}` : ''}</span></li>`;
  return html`<${Modal} title=${p.item} onClose=${close} wide
    footer=${html`<${Menu} items=${menu} btnClass="btn btn-icon" label="More actions" /><span style="flex:1"></span><button class="btn" onClick=${close}>Close</button>
      ${step && html`<button class="btn btn-primary" onClick=${() => act(step.key)}>${step.label}</button>`}`}>
    <div class="stack">
      <div class="row wrap" style="gap:8px"><${StageBadge} p=${p} officer=${!mine} />${p.code && html`<code class="fin-code">${p.code}</code>`}</div>
      <${Steps} p=${p} labels />
      ${p.status === 'denied' ? html`<${Notice} kind="bad"><b>Not approved${p.deniedBy ? ` by ${p.deniedBy}` : ''}.</b> ${p.denyReason}</${Notice}>`
    : p.status === 'approved' && mine ? html`<${Notice} kind="ok"><b>Approved up to ${money(p.approvedAmount)}.</b> Buy it with your own money, keep the itemized receipt, then turn the receipt in here.${p.sentBack ? html` The Treasurer sent your last receipt back: <b>${p.sentBack}</b>` : ''}</${Notice}>`
    : p.status === 'requested' && mine && isFinanceManager() ? html`<${Notice} kind="info">Nobody approves their own request. Another Treasurer or admin signs the Treasurer’s line for this one.</${Notice}>`
    : waitingOn(p) && html`<p class="fin-waiting"><${Icon} name="clock" size=${16} />Waiting on: <b>${waitingOn(p)}</b></p>`}
      <${Summary} p=${p} />
      <${ReceiptView} p=${p} />
      <ul class="fin-trail">
        ${line('Asked', p.requesterName, p.createdAt)}
        ${p.fin && line('Treasurer approved', p.fin.name, p.fin.at)}
        ${p.lead && line('Officer approved', p.lead.name, p.lead.at)}
        ${p.boardVote && line('Executive Board vote', p.boardVote)}
        ${p.receipt && line('Receipt turned in', money(p.receipt.total), p.receipt.at)}
        ${p.verifiedAt && line('Receipt checked', `${p.verifiedBy || 'Treasurer'}, pay back ${money(p.reimburse)}`, p.verifiedAt)}
        ${p.asg && html`<li><b>Sent to ASG</b><span>${fmtDate(p.asg.at)}${p.asg.link ? html` · <a href=${p.asg.link} target="_blank" rel="noopener noreferrer">Submission</a>` : ''}</span></li>`}
        ${p.paidAt && line('Paid', money(owedAmount(p)), p.paidAt)}
        ${p.confirm && line('Confirmed', `Signed by ${p.confirm.name}`, p.confirm.at)}
      </ul>
    </div>
  </${Modal}>`;
}
