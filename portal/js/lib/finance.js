// Finance: the purchase and reimbursement process, as plain data and small helpers.
//
// One purchase moves through these steps (the club's Purchase & Reimbursement Process):
//   requested → approved → bought → verified → submitted → paid → closed
//   1. A member asks to buy something. Nothing is bought yet.
//   2. Two people approve: the Treasurer and one other Executive Board officer. Nobody approves their own.
//   3. The member buys it and turns in the receipt ("bought").
//   4. The Treasurer checks the receipt ("verified": the club now owes this money).
//   5. The Treasurer sends it to ASG ("submitted"), and marks it paid when ASG pays.
//   6. The member confirms they got the money ("closed").
// A request can also end as "denied" or "cancelled".
//
// firebase/firestore.rules enforces who may make each change. This file only decides what to show.
import { getState } from './store.js';

// The budget lines on the Master Finance sheet's MAIN tab, so totals here line up with it.
export const PROJECTS = [
  ['crush', 'Crush Depth (MATE ROV)', 'M'],
  ['fall', 'Fall Projects', 'F'],
  ['intro', 'Intro Projects', 'I'],
  ['prosthetic', 'Prosthetic', 'P'],
  ['community', 'Community', 'C'],
  ['operational', 'Operational', 'O'],
  ['fundraising', 'Fundraising Events', 'E'],
  ['marketing', 'Marketing', 'K'],
  ['travel', 'Travel', 'T'],
  ['other', 'Other', 'X'],
];
export const projectName = (id) => PROJECTS.find((p) => p[0] === id)?.[1] || 'Other';

// [label for the person who asked, label for officers, badge style]
export const STAGES = {
  requested: ['Waiting for approval', 'Needs approval', 'badge-warn'],
  approved: ['Approved: buy it, then turn in the receipt', 'Approved, not bought yet', 'badge-info'],
  bought: ['Receipt turned in', 'Receipt to check', 'badge-warn'],
  verified: ['Receipt checked', 'Ready to send to ASG', 'badge-info'],
  submitted: ['Sent to ASG', 'At ASG', 'badge-info'],
  paid: ['Paid: confirm you got it', 'Paid, waiting for confirmation', 'badge-warn'],
  closed: ['Done', 'Done', 'badge-ok'],
  denied: ['Not approved', 'Not approved', 'badge-bad'],
  cancelled: ['Cancelled', 'Cancelled', 'badge-plain'],
};
// The path shown as dots on every purchase.
export const STEPS = [['requested', 'Asked'], ['approved', 'Approved'], ['bought', 'Receipt in'], ['submitted', 'Sent to ASG'], ['paid', 'Paid'], ['closed', 'Confirmed']];
const ORDER = ['requested', 'approved', 'bought', 'verified', 'submitted', 'paid', 'closed'];
// How many of STEPS are finished for a purchase at this status.
export function stepsDone(status) {
  const i = ORDER.indexOf(status);
  if (i < 0) return 0;
  return [1, 2, 3, 3, 4, 5, 6][i];
}
export const isOpen = (p) => !['closed', 'denied', 'cancelled'].includes(p.status);

// ── Money ──
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (n) => usd.format(Number(n) || 0);
// "12.5", "$1,204.10" → 12.5, 1204.1. Anything else → null.
export function parseMoney(text) {
  const t = String(text ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Math.round(parseFloat(t) * 100) / 100;
  return n > 0 && n <= 100000 ? n : null;
}
// What the club owes for this purchase: the checked amount if there is one, else what the receipt says, capped at what was approved.
export function owedAmount(p) {
  if (p.reimburse != null) return p.reimburse;
  if (p.receipt?.total != null) return Math.min(p.receipt.total, p.approvedAmount ?? p.receipt.total);
  return p.approvedAmount ?? p.estimate ?? 0;
}

// ── Who can do what ──
export const DEFAULT_FINANCE = { managers: [], approvers: [], boardVoteOver: 500, requisitionUrl: '' }; // the same defaults as lib/store.js
// Treasurers run Finance. Admins always can, so the first Treasurer can be picked.
export function isFinanceManager(p = getState().profile, cfg = getState().finance) {
  return !!p && p.status === 'active' && (p.role === 'admin' || (cfg?.managers || []).includes(p.uid));
}
// Executive Board officers who can give the second approval.
export function isFinanceApprover(p = getState().profile, cfg = getState().finance) {
  return isFinanceManager(p, cfg) || (!!p && p.status === 'active' && (cfg?.approvers || []).includes(p.uid));
}

// The one thing this person should do next for this purchase, or null. Drives every button and badge.
//   { key, label, who }  who: 'you' (the person who asked) or 'officer'
export function nextStep(p, me = getState().profile, cfg = getState().finance) {
  if (!p || !me) return null;
  const mine = p.requesterUid === me.uid;
  if (mine) {
    if (p.status === 'approved') return { key: 'receipt', label: p.sentBack ? 'Fix the receipt' : 'Turn in receipt', who: 'you' };
    if (p.status === 'paid') return { key: 'confirm', label: 'Confirm you were paid', who: 'you' };
    return null; // nobody acts on their own request beyond this
  }
  const manager = isFinanceManager(me, cfg), approver = isFinanceApprover(me, cfg);
  if (p.status === 'requested' && approver) {
    // A Treasurer signs the financial line first. Anyone else on the list signs the officer line.
    if (manager && !p.fin && p.lead?.uid !== me.uid) return { key: 'approve-fin', label: 'Review', who: 'officer' };
    if (!p.lead && p.fin?.uid !== me.uid) return { key: 'approve-lead', label: 'Review', who: 'officer' };
    return null;
  }
  if (!manager) return null;
  if (p.status === 'bought') return { key: 'verify', label: 'Check receipt', who: 'officer' };
  if (p.status === 'verified') return { key: 'submit', label: 'Mark sent to ASG', who: 'officer' };
  if (p.status === 'submitted') return { key: 'paid', label: 'Mark paid', who: 'officer' };
  return null;
}

// Who a purchase is waiting on, in a few words.
export function waitingOn(p) {
  switch (p.status) {
    case 'requested': return !p.fin && !p.lead ? 'Treasurer and one officer' : !p.fin ? 'Treasurer' : 'One more officer';
    case 'approved': return `${first(p.requesterName)} to buy it and turn in the receipt`;
    case 'bought': return 'Treasurer to check the receipt';
    case 'verified': return 'Treasurer to send it to ASG';
    case 'submitted': return 'ASG to pay';
    case 'paid': return `${first(p.requesterName)} to confirm`;
    default: return '';
  }
}
const first = (name) => String(name || 'The member').trim().split(/\s+/)[0];

// ── Purchase IDs ──
// The club's pattern: two-digit year + semester (F or S) + project letter + team letter + a three-digit number,
// like 26FME011. This suggests the next free one; the Treasurer can type over it.
export function suggestCode(p, all, now = new Date()) {
  const yy = String(now.getFullYear()).slice(2);
  const sem = now.getMonth() >= 6 ? 'F' : 'S';
  const proj = PROJECTS.find((x) => x[0] === p.project)?.[2] || 'X';
  const team = (String(p.team || '').match(/[A-Za-z]/)?.[0] || 'G').toUpperCase();
  const prefix = yy + sem + proj + team;
  const used = new Set(all.map((x) => x.code).filter(Boolean));
  for (let n = all.filter((x) => (x.code || '').startsWith(prefix)).length + 1; n < 1000; n++) {
    const code = prefix + String(n).padStart(3, '0');
    if (!used.has(code)) return code;
  }
  return prefix + '001';
}

// ── Spreadsheet exports, in the Master Finance sheet's own columns ──
export function approvalRows(list) {
  return [['Purchase ID', 'Purchaser', 'Project', 'Item', 'Project / Leadership Approval', 'Financial Approval', 'Approved Amount', 'Status'],
    ...list.filter((p) => p.fin && p.lead).map((p) => [p.code || '', p.requesterName, projectName(p.project), p.item, p.lead.name, p.fin.name, p.approvedAmount ?? '', STAGES[p.status]?.[1] || p.status])];
}
export function ledgerRows(list) {
  const d = (v) => (v ? new Date(v).toLocaleDateString('en-US') : '');
  return [['Purchaser', 'Category', 'Description', 'Invoice/Receipt File', 'Cost', 'Purchase ID', 'Submitted to ASG', 'ASG submission link', 'Paid', 'Confirmed by purchaser'],
    ...list.filter((p) => ['bought', 'verified', 'submitted', 'paid', 'closed'].includes(p.status))
      .sort((a, b) => a.requesterName.localeCompare(b.requesterName))
      .map((p) => [p.requesterName, projectName(p.project), p.item, p.receipt?.link || (p.receipt?.photo ? 'Photo in the portal' : ''), owedAmount(p), p.code || '', d(p.asg?.at), p.asg?.link || '', d(p.paidAt), d(p.confirm?.at)])];
}

// ── Receipt photos ──
// A photo is shrunk to a JPEG that fits in one database document, so the portal needs no file storage.
// Receipts need to stay readable, so this keeps far more detail than an icon.
const MAX_PHOTO_CHARS = 700000; // firestore.rules allows 900,000
export async function receiptPhoto(file) {
  if (!/^image\//.test(file?.type || '')) throw new Error('Choose a photo or screenshot of the receipt (a PNG or JPG). For a PDF receipt, paste a link to it instead.');
  if (file.size > 25 * 1024 * 1024) throw new Error('That picture is over 25 MB. Choose a smaller one.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('That file couldn’t be opened as a picture. Try a PNG or JPG.'); }
    for (const [side, q] of [[1800, 0.8], [1500, 0.72], [1200, 0.66], [1000, 0.6], [800, 0.55]]) {
      const s = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * s)), height: Math.max(1, Math.round(img.naturalHeight * s)) });
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // see-through screenshots get a white page
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q);
      if (out.length <= MAX_PHOTO_CHARS) return out;
    }
    throw new Error('That picture has too much detail to store. Crop it to just the receipt and try again.');
  } finally { URL.revokeObjectURL(url); }
}
export const isReceiptPhoto = (v) => typeof v === 'string' && v.length <= 900000 && /^data:image\/jpeg;base64,/.test(v);
