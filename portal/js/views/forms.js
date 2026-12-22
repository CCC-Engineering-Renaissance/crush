// Forms: where every member asks to buy something, turns in receipts and confirms they were paid.
// Officers work the other side of the same purchases in Finance (views/finance.js).
import { html, Icon, Empty, Loading } from '../lib/ui.js';
import { useStore } from '../lib/store.js';
import { useTitle } from './common.js';
import { isOpen, nextStep, money, owedAmount, isFinanceApprover } from '../lib/finance.js';
import { PurchaseRow, openRequest, runStep, openPurchase } from './purchase.js';
import { href } from '../lib/router.js';

export function Forms() {
  useTitle('Forms');
  const { profile, loaded, finance } = useStore((s) => ({ profile: s.profile, loaded: s.purchasesLoaded, finance: s.finance }));
  const mine = useStore((s) => s.purchases).filter((p) => p.requesterUid === profile.uid);
  const receipts = mine.filter((p) => nextStep(p)?.key === 'receipt');
  const confirms = mine.filter((p) => nextStep(p)?.key === 'confirm');
  const open = mine.filter(isOpen), past = mine.filter((p) => !isOpen(p));
  const owed = mine.filter((p) => ['bought', 'verified', 'submitted'].includes(p.status)).reduce((n, p) => n + owedAmount(p), 0);
  // With one thing waiting, the card goes straight to it; with several, it opens the first and the list shows the rest.
  const start = (list) => (list.length ? runStep(list[0], nextStep(list[0]).key) : null);
  return html`<div class="content">
    <div class="page-head">
      <div><h1>Forms</h1><p>Buying something for the club? Ask here first, then turn in your receipt here to get paid back.</p></div>
      ${isFinanceApprover() && html`<div class="actions"><a class="btn" href=${href('/finance')}><${Icon} name="sheet" />Open Finance</a></div>`}
    </div>

    <div class="fin-cards">
      <button type="button" class="fin-card primary" onClick=${() => openRequest(null)}>
        <span class="fin-card-n">1</span><b>Ask to buy something</b>
        <span>Before you spend anything. Two officers approve it, usually within a few days.</span>
      </button>
      <button type="button" class=${'fin-card' + (receipts.length ? ' ready' : '')} disabled=${!receipts.length} onClick=${() => start(receipts)}>
        <span class="fin-card-n">2</span><b>Turn in a receipt</b>
        <span>${receipts.length ? `${receipts.length} approved ${receipts.length === 1 ? 'purchase is' : 'purchases are'} waiting for a receipt.` : 'After you buy something that was approved.'}</span>
      </button>
      <button type="button" class=${'fin-card' + (confirms.length ? ' ready' : '')} disabled=${!confirms.length} onClick=${() => start(confirms)}>
        <span class="fin-card-n">3</span><b>Confirm you were paid</b>
        <span>${confirms.length ? `${confirms.length} ${confirms.length === 1 ? 'payment is' : 'payments are'} waiting for you to confirm.` : 'When ASG pays you back. This closes the purchase.'}</span>
      </button>
    </div>

    <section class="panel" aria-labelledby="fin-mine">
      <div class="panel-head"><h2 id="fin-mine">Your requests</h2>${owed > 0 && html`<span class="small muted">The club owes you <b style="color:var(--text)">${money(owed)}</b></span>`}</div>
      <div class="panel-body">
        ${!loaded ? html`<${Loading} />` : !mine.length ? html`<${Empty} title="Nothing yet">When you ask to buy something, you can follow it here from approval to payment.</${Empty}>`
    : html`<ul class="list fin-list">${open.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} />`)}</ul>
          ${past.length > 0 && html`<details class="fin-past"><summary>${past.length} finished or closed</summary><ul class="list fin-list">${past.map((p) => html`<${PurchaseRow} key=${p.id} p=${p} />`)}</ul></details>`}`}
      </div>
    </section>

    <section class="panel panel-pad fin-how" aria-labelledby="fin-how">
      <h2 id="fin-how">How getting paid back works</h2>
      <ol>
        <li><b>Ask first.</b> The Treasurer and one other officer approve the purchase and its top price.</li>
        <li><b>Buy it</b> with your own money and keep the itemized receipt. It belongs to the club once it’s bought.</li>
        <li><b>Turn in the receipt</b> here. The Treasurer checks it and sends it to ASG.</li>
        <li><b>ASG pays you.</b> This takes weeks, not days, and ASG has the final say.</li>
        <li><b>Confirm</b> here that the money arrived.</li>
      </ol>
      ${finance.requisitionUrl && html`<p class="small muted" style="margin:12px 0 0">Need to upload a PDF receipt? Use the <a href=${finance.requisitionUrl} target="_blank" rel="noopener noreferrer">Requisition form</a>, then paste its link when you turn in the receipt.</p>`}
    </section>
  </div>`;
}
