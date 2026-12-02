// Notifications on phones and computers: the section on Your profile, the nudge on Home, and keeping this
// device's sign-up current when the portal opens. The logic lives in ../lib/push.js.
import { html, useState, useEffect, Icon, Spinner, toast, toastError, friendlyError } from '../lib/ui.js';
import { useStore, getState, isAdmin } from '../lib/store.js';
import { fmtDate } from '../lib/time.js';
import { openInstallSheet, device as phone } from './install.js';
import {
  KINDS, wants, pushSupport, permission, deviceLabel, registration, thisDeviceId, turnOn, turnOff, showHere,
  syncThisDevice, forgetThisDevice, listenToWorker,
} from '../lib/push.js';

// In the portal shell: renew this device's sign-up, open the page a tapped notification points to, and
// forget this device on sign-out.
export function usePushSync() {
  const { api, uid } = useStore((s) => ({ api: s.api, uid: s.profile?.uid }));
  useEffect(() => {
    if (!api || !uid) return undefined;
    const offs = [listenToWorker(), api.onSignOut ? api.onSignOut(() => forgetThisDevice(api)) : null];
    syncThisDevice(api, getState().profile).catch(() => {});
    return () => offs.forEach((f) => f && f());
  }, [api, uid]);
}

// Everything the section and the nudge need about this device, loaded once they're on screen
function useDevice() {
  const { api, profile } = useStore((s) => ({ api: s.api, profile: s.profile }));
  const support = pushSupport();
  const [st, setSt] = useState({ loading: true });
  const load = async () => {
    try {
      const [r, key, devices] = await Promise.all([
        support.ok ? registration() : null,
        api.mode === 'demo' ? 'demo' : api.getPushKey(),
        api.listMyPushDevices(profile.uid),
      ]);
      const id = support.ok ? await thisDeviceId(api, r) : null;
      setSt({ loading: false, r, key, devices: devices.sort((a, b) => String(a.device).localeCompare(String(b.device))), id, perm: permission() });
    } catch (e) {
      setSt({ loading: false, error: e, devices: [] });
    }
  };
  useEffect(() => { load(); }, [api, profile.uid]);
  const on = !!st.id && (st.devices || []).some((d) => d.id === st.id) && st.perm === 'granted';
  return { api, profile, support, st, on, reload: load };
}

const whyNot = (e) => (e?.name === 'NotAllowedError' || permission() === 'denied'
  ? 'Notifications are blocked for this site. Allow them in your browser’s settings, then try again.'
  : friendlyError(e, 'Couldn’t turn notifications on. Try again.'));

export function NotificationSettings() {
  const { api, profile, support, st, on, reload } = useDevice();
  const admin = isAdmin(profile);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [test, setTest] = useState('');      // '', 'sent', 'arrived'
  const [notify, setNotify] = useState(() => Object.fromEntries(KINDS.map(([k]) => [k, wants(profile, k)])));
  useEffect(() => {
    const arrived = () => setTest('arrived');
    window.addEventListener('er-push-test', arrived);
    return () => window.removeEventListener('er-push-test', arrived);
  }, []);

  const start = () => {
    setBusy('on'); setErr('');
    turnOn(api, profile, st.r, st.key)
      .then(() => { toast('Notifications are on for this device.'); return reload(); })
      .catch((e) => setErr(whyNot(e)))
      .finally(() => setBusy(''));
  };
  const stop = async () => {
    setBusy('off'); setErr('');
    try { await turnOff(api, st.r, st.id); toast('Notifications are off for this device.'); setTest(''); await reload(); } catch (e) { toastError(e); }
    setBusy('');
  };
  const sendTest = async () => {
    setBusy('test'); setErr('');
    try {
      if (api.mode === 'demo') {
        await api.testPushDevice(st.id);
        setTimeout(() => { showHere('Notifications are on', `This is how the portal will reach you on ${deviceLabel()}.`).catch(() => {}); setTest('arrived'); }, 1200);
      } else {
        await api.testPushDevice(st.id);
      }
      setTest('sent');
    } catch (e) { setErr(friendlyError(e, 'Couldn’t send a test. Wait a moment and try again.')); }
    setBusy('');
  };
  const remove = async (d) => {
    try { await api.deletePushDevice(d.id); toast(`Notifications are off for ${d.device || 'that device'}.`); await reload(); } catch (e) { toastError(e); }
  };
  const pick = async (k, v) => {
    const next = { ...notify, [k]: v };
    setNotify(next);
    try { await api.updateMyProfile(profile.uid, { notify: next }); } catch (e) { setNotify(notify); toastError(e); }
  };

  const others = (st.devices || []).filter((d) => d.id !== st.id || !on);
  return html`<section class="panel panel-pad notify" id="notifications" aria-labelledby="notify-h" style="margin-top:16px">
    <h2 id="notify-h" style="margin:0 0 6px;font-size:16px">Notifications</h2>
    <p class="small muted" style="margin:0 0 14px">Reminders that pop up on your phone or computer as ER Portal, even when the portal is closed.</p>
    ${st.loading ? html`<div class="row small muted" style="gap:8px"><${Spinner} />Checking this device…</div>`
      : html`<${ThisDevice} api=${api} admin=${admin} support=${support} st=${st} on=${on} busy=${busy} test=${test}
          onStart=${start} onStop=${stop} onTest=${sendTest} />`}
    ${err && html`<p class="form-error" role="alert" style="margin:10px 0 0">${err}</p>`}
    <fieldset class="notify-kinds">
      <legend>Tell me about</legend>
      ${KINDS.map(([k, label, hint]) => html`<label class="check" key=${k}>
        <input type="checkbox" checked=${notify[k]} onChange=${(e) => pick(k, e.target.checked)} />
        <span><b>${label}</b><small>${hint}</small></span></label>`)}
      ${profile.discord && html`<p class="small muted" style="margin:2px 0 0">New tasks and long clock-ins also reach you as Discord DMs; these choices apply there too.</p>`}
    </fieldset>
    ${others.length > 0 && html`<div class="notify-others">
      <h3>${on ? 'Your other devices' : 'Devices with notifications on'}</h3>
      <ul>${others.map((d) => html`<li key=${d.id}><${Icon} name="bell" size=${16} />
        <span class="grow">${d.device || 'A device'}<span class="small muted">${d.updatedAt ? ` · since ${fmtDate(d.updatedAt)}` : ''}</span></span>
        <button class="btn btn-sm btn-quiet" onClick=${() => remove(d)} aria-label=${'Turn notifications off for ' + (d.device || 'this device')}>Turn off</button></li>`)}</ul>
    </div>`}
  </section>`;
}

function ThisDevice({ api, admin, support, st, on, busy, test, onStart, onStop, onTest }) {
  const label = deviceLabel();
  if (st.error) return html`<div class="notice bad"><${Icon} name="alert" /><div>${friendlyError(st.error, 'Couldn’t check notifications. Reload the page.')}</div></div>`;
  if (!support.ok) {
    const d = phone();
    if (support.why === 'ios-install' || support.why === 'ios-inapp') {
      return html`<div class="notice info"><${Icon} name="info" /><div class="grow">
        On ${d.iPad ? 'iPad' : 'iPhone'}, notifications come through the portal app on your Home Screen.
        ${support.why === 'ios-inapp' ? ' Open this page in Safari, add it to your Home Screen,' : ' Add it to your Home Screen,'} open it from there, sign in, and turn them on here.
        <div style="margin-top:10px"><button class="btn btn-sm" onClick=${openInstallSheet}><${Icon} name="addSquare" />Show me how</button></div></div></div>`;
    }
    if (support.why === 'ios-old') return html`<div class="notice info"><${Icon} name="info" /><div>Notifications need iOS 16.4 or later. Update in <b>Settings → General → Software Update</b>.</div></div>`;
    return html`<div class="notice info"><${Icon} name="info" /><div>This browser can’t show notifications. Chrome, Edge, Firefox and Safari can.</div></div>`;
  }
  if (!st.key) {
    return html`<div class="notice info"><${Icon} name="info" /><div>Notifications aren’t switched on for the portal yet.${admin
      ? html` To finish setting them up, update the relay and the portal bot (SETUP.md, step 8d). The bot publishes the portal’s key within a minute of running.`
      : ' An admin is setting them up.'}</div></div>`;
  }
  if (st.perm === 'denied' && !on) {
    const d = phone();
    return html`<div class="notice warn"><${Icon} name="alert" /><div>Notifications are blocked for this site on this ${label}.
      ${d.ios ? html` Turn them on in <b>Settings → Notifications → ER Portal</b>, then come back.` : ' Allow them in your browser’s site settings for this page, then reload.'}</div></div>`;
  }
  if (on) {
    return html`<div class="notify-device on">
      <span class="notify-icon"><${Icon} name="bell" size=${20} /></span>
      <div class="grow"><b>On for this ${label}</b>
        <div class="small muted" role="status">${test === 'arrived' ? html`<span class="ok-text">The test arrived.</span>` : test === 'sent' ? 'Test sent. It should pop up within a minute.' : api.mode === 'demo' ? 'In the demo, the test comes from this page. Nothing is sent from a server.' : 'You’ll get the ones you picked below.'}</div></div>
      <div class="row wrap" style="gap:8px">
        <button class="btn btn-sm" onClick=${onTest} disabled=${!!busy}>${busy === 'test' ? 'Sending…' : 'Send a test'}</button>
        <button class="btn btn-sm btn-quiet" onClick=${onStop} disabled=${!!busy}>${busy === 'off' ? 'Turning off…' : 'Turn off'}</button>
      </div>
    </div>`;
  }
  return html`<div class="notify-device">
    <span class="notify-icon"><${Icon} name="bellOff" size=${20} /></span>
    <div class="grow"><b>Off on this ${label}</b><div class="small muted">Your browser will ask whether the portal can send notifications.</div></div>
    <button class="btn btn-primary btn-sm" onClick=${onStart} disabled=${!!busy || !st.r}><${Icon} name="bell" />${busy === 'on' ? 'Turning on…' : 'Turn on notifications'}</button>
  </div>`;
}

// On Home: one invitation to turn notifications on, where the browser can and hasn't been asked yet.
// Otherwise it shows the fallback (the "When are you usually free?" nudge).
const NUDGE_KEY = 'er-notify-nudge-later';
export function NotifyNudge({ fallback = null }) {
  const support = pushSupport();
  const [later, setLater] = useState(() => { try { return Date.now() < Number(localStorage.getItem(NUDGE_KEY) || 0); } catch { return false; } });
  const ask = support.ok && !later && permission() === 'default';
  return ask ? html`<${NudgeCard} onDone=${() => setLater(true)} fallback=${fallback} />` : fallback;
}

function NudgeCard({ onDone, fallback }) {
  const { api, profile, st, on, reload } = useDevice();
  const [busy, setBusy] = useState(false);
  if (st.loading || on || !st.key || !st.r) return st.loading ? null : fallback;
  const snooze = () => { try { localStorage.setItem(NUDGE_KEY, String(Date.now() + 21 * 86400e3)); } catch { /* ignore */ } onDone(); };
  const start = () => {
    setBusy(true);
    turnOn(api, profile, st.r, st.key)
      .then(() => { toast('Notifications are on. Choose what you get under Your profile.'); onDone(); return reload(); })
      .catch((e) => { toast(whyNot(e), { kind: 'bad', timeout: 6500 }); snooze(); })
      .finally(() => setBusy(false));
  };
  return html`<div class="notice info week-nudge"><${Icon} name="bell" />
    <div class="grow"><b>Get a heads-up before events and when you get a task.</b> Notifications pop up on this device as ER Portal.</div>
    <div class="row" style="gap:8px"><button class="btn btn-sm" onClick=${start} disabled=${busy}>${busy ? 'Turning on…' : 'Turn on'}</button>
      <button class="btn btn-sm btn-quiet" onClick=${snooze}>Not now</button></div>
  </div>`;
}
