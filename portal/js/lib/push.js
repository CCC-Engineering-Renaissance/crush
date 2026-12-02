// Notifications on this device (web push). A device signs up with the public key the portal bot publishes
// in config/push, and is saved as pushSubs/{SHA-256 of its push address} with that address and the keys to
// encrypt for it. The bot sends notifications through the relay (discord-bot/, discord-relay/); ../sw.js
// shows them, and opens the portal on the right page when one is tapped.
import { device as phone } from '../views/install.js';

// What people can hear about: users/{uid}.notify[kind]; anything missing counts as on
export const KINDS = [
  ['events', 'Events', '15 minutes before they start, for your subteams and the whole club'],
  ['assigned', 'New tasks', 'When someone assigns you one'],
  ['due', 'Tasks due tomorrow', 'At 4 PM the day before, until they’re done'],
  ['announcements', 'Announcements', 'For your subteams or everyone'],
  ['clock', 'Long clock-ins', 'When you’ve been clocked in so long you probably forgot to clock out'],
];
export const wants = (profile, kind) => !(profile?.notify && profile.notify[kind] === false);

const ON_KEY = 'er-push-on';       // { uid, id }: who turned notifications on here, and the device id it saved
const DEMO_KEY = 'er-demo-device'; // the demo's stand-in for this device's id

// Whether this browser can get notifications, and if not, why
export function pushSupport() {
  const d = phone();
  if (!window.isSecureContext) return { ok: false, why: 'browser' };
  if (d.ios && !d.standalone) return { ok: false, why: d.inApp ? 'ios-inapp' : 'ios-install' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, why: d.ios ? 'ios-old' : 'browser' };
  return { ok: true };
}
export const permission = () => (typeof Notification !== 'undefined' ? Notification.permission : 'default');

// 'iPhone (Home Screen app)', 'Mac (Chrome)', 'Android phone (Samsung Internet)'…
export function deviceLabel() {
  const ua = navigator.userAgent || '', d = phone();
  const what = d.ios ? (d.iPad ? 'iPad' : 'iPhone') : d.android ? (/Mobile/i.test(ua) ? 'Android phone' : 'Android tablet')
    : /CrOS/.test(ua) ? 'Chromebook' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : /Linux/.test(ua) ? 'Linux computer' : 'Computer';
  const browser = d.standalone ? (d.ios || d.android ? 'Home Screen app' : 'installed app')
    : /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera'
      : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return (browser ? `${what} (${browser})` : what).slice(0, 60);
}

// The service worker (registering it once; null where there's none)
let reg = null;
export function registration() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!reg) {
    reg = navigator.serviceWorker.register('sw.js', { scope: './' })
      .then(() => navigator.serviceWorker.ready)
      .catch((e) => { console.warn('Notifications: the service worker didn’t start', e); reg = null; return null; });
  }
  return reg;
}
const existingRegistration = () => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistration('./').catch(() => null) : Promise.resolve(null));

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
// The key a sign-up was made with ('' when the browser doesn't say)
const keyOf = (sub) => { const k = sub?.options?.applicationServerKey; return k ? b64url(k) : ''; };

// A sign-up as the pushSubs document the rules expect
async function asDevice(sub, key) {
  const j = sub.toJSON();
  return { id: await sha256Hex(j.endpoint), endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, key, device: deviceLabel() };
}

function remembered() { try { return JSON.parse(localStorage.getItem(ON_KEY) || 'null'); } catch { return null; } }
function remember(uid, id) { try { localStorage.setItem(ON_KEY, JSON.stringify({ uid, id })); } catch { /* private mode */ } }
function forget() { try { localStorage.removeItem(ON_KEY); } catch { /* ignore */ } }
export function demoDeviceId() {
  try {
    let id = localStorage.getItem(DEMO_KEY);
    if (!id) { id = 'demo-' + Math.random().toString(36).slice(2, 10); localStorage.setItem(DEMO_KEY, id); }
    return id;
  } catch { return 'demo-device'; }
}

// This device's id, if it has signed up (the demo pretends it has one)
export async function thisDeviceId(api, r) {
  if (api.mode === 'demo') return demoDeviceId();
  const sub = r && (await r.pushManager.getSubscription().catch(() => null));
  return sub ? sha256Hex(sub.endpoint) : null;
}

// Turn notifications on. Call it straight from a click, with the service worker and key already loaded:
// Safari only asks for permission inside a tap, so nothing is awaited before the browser asks.
export function turnOn(api, profile, r, key) {
  if (api.mode === 'demo') {
    return Notification.requestPermission().then(async (p) => {
      if (p !== 'granted') throw Object.assign(new Error('Not allowed'), { name: 'NotAllowedError' });
      const id = demoDeviceId();
      await api.savePushDevice(profile.uid, { id, endpoint: 'https://fcm.googleapis.com/fcm/send/' + id, p256dh: 'demo', auth: 'demo', key: 'demo', device: deviceLabel() });
      remember(profile.uid, id);
    });
  }
  const opts = { userVisibleOnly: true, applicationServerKey: unb64url(key) };
  return r.pushManager.subscribe(opts)
    .catch(async (e) => {
      if (e?.name !== 'InvalidStateError') throw e;
      // Signed up before with another key: drop that and sign up again
      const old = await r.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      return r.pushManager.subscribe(opts);
    })
    .then(async (sub) => {
      let d = await asDevice(sub, key);
      try { await api.savePushDevice(profile.uid, d); }
      catch (e) {
        if (!/permission/i.test(String(e?.code || e?.message || ''))) throw e;
        // This address belongs to someone who used notifications in this browser before: get a new one
        await sub.unsubscribe();
        d = await asDevice(await r.pushManager.subscribe(opts), key);
        await api.savePushDevice(profile.uid, d);
      }
      // The sign-up this device had before (lost, or with another key) is no use any more
      const before = remembered();
      if (before && before.uid === profile.uid && before.id && before.id !== d.id) api.deletePushDevice(before.id).catch(() => {});
      remember(profile.uid, d.id);
      return d;
    });
}

export async function turnOff(api, r, id) {
  forget();
  if (id) await api.deletePushDevice(id);
  if (api.mode === 'demo') return;
  const sub = r && (await r.pushManager.getSubscription().catch(() => null));
  if (sub) await sub.unsubscribe().catch(() => {});
}

// Before signing out: forget this device, so the next person here doesn't get this person's notifications
export async function forgetThisDevice(api) {
  forget();
  if (api.mode === 'demo') return;
  const r = await existingRegistration();
  const sub = r && (await r.pushManager.getSubscription().catch(() => null));
  if (!sub) return;
  await api.deletePushDevice(await sha256Hex(sub.endpoint)).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

// Shows a notification from this page (the demo's test)
export async function showHere(title, body) {
  const r = await registration();
  const opts = { body, icon: 'assets/icon-192.png', badge: 'assets/badge-96.png', tag: 'test', data: { url: location.href.split('#')[0] + '#/profile/notifications' } };
  if (r) return r.showNotification(title, opts);
  return new Notification(title, opts);
}

// When the portal opens: keep this device's sign-up current. A device that signed up with an older key
// (RELAY_KEY changed) signs up again; a new push address (browsers renew them now and then) is saved; a
// device someone removed from another device stays removed.
export async function syncThisDevice(api, profile) {
  const mine = remembered();
  if (api.mode === 'demo' || !mine || mine.uid !== profile.uid || !pushSupport().ok) return;
  const r = await existingRegistration();
  if (!r || permission() !== 'granted') { forget(); return; }
  const key = await api.getPushKey().catch(() => null);
  if (!key) return;
  let sub = await r.pushManager.getSubscription().catch(() => null);
  const devices = await api.listMyPushDevices(profile.uid).catch(() => null);
  if (!devices) return;
  if (sub && keyOf(sub) && keyOf(sub) !== key) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (sub) {
    const id = await sha256Hex(sub.endpoint);
    if (id === mine.id && !devices.some((d) => d.id === id)) { forget(); await sub.unsubscribe().catch(() => {}); return; } // removed
    if (devices.some((d) => d.id === id && d.key === key)) return;
  }
  try {
    sub = sub || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64url(key) });
    const d = await asDevice(sub, key);
    await api.savePushDevice(profile.uid, d);
    if (mine.id && mine.id !== d.id) api.deletePushDevice(mine.id).catch(() => {});
    remember(profile.uid, d.id);
  } catch (e) {
    console.warn('Notifications: couldn’t renew this device', e);
  }
}

// Messages from the service worker: a tapped notification opens its page; a test says it arrived
export function listenToWorker() {
  if (!('serviceWorker' in navigator)) return () => {};
  const on = (e) => {
    const m = e.data || {};
    if (m.type === 'er-open' && typeof m.url === 'string') {
      try { const u = new URL(m.url); if (u.origin === location.origin && u.hash.startsWith('#/')) location.hash = u.hash; } catch { /* ignore */ }
    }
    if (m.type === 'er-push-test') window.dispatchEvent(new Event('er-push-test'));
  };
  navigator.serviceWorker.addEventListener('message', on);
  return () => navigator.serviceWorker.removeEventListener('message', on);
}
