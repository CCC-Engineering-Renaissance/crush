// ER Portal relay: a Cloudflare Worker that does two jobs for the portal bot (discord-bot/Code.gs).
//
// 1. Passes the bot's requests on to Discord's API. Discord turns away most requests that come straight from
//    Google Apps Script (403 "internal network error", code 40333): Apps Script always sends a browser-like
//    user agent, and Discord blocks those on bot routes. Through here they reach Discord from a bot that
//    says who it is.
// 2. Sends the portal's notifications to members' phones and computers (web push). Apps Script can't do the
//    encryption web push needs, so the bot hands each notification here and this sends it to the push
//    service of the member's browser (Apple, Google, Mozilla or Microsoft), which shows it as ER Portal.
//
// Only the portal bot can use it: every request needs the relay key, the RELAY_KEY secret on this Worker and
// DISCORD_RELAY_KEY in the bot's script properties. The key that signs notifications is worked out from
// RELAY_KEY, so there's no second secret to keep; a new RELAY_KEY means devices turn notifications back on
// by themselves the next time someone opens the portal. It keeps and logs nothing.
// Setup is in SETUP.md, steps 8a.5 and 8d.

const USER_AGENT = 'DiscordBot (https://engineeringrenaissance.org, 1.0)';
const PASS_IN = ['authorization', 'content-type', 'x-audit-log-reason'];
const PASS_OUT = ['content-type', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
  'x-ratelimit-reset-after', 'x-ratelimit-bucket', 'x-ratelimit-global', 'x-ratelimit-scope'];

// Notifications only go to browsers' push services, never anywhere else
const PUSH_HOST = /^([a-z0-9-]+\.)*(googleapis|google|mozilla|apple|windows)\.com$/;
const MAX_PUSHES = 20;          // per request, under Cloudflare's free-plan limits
const MAX_PAYLOAD = 3000;       // bytes of JSON; web push carries about 4 KB
const CONTACT = 'https://engineeringrenaissance.org';

// Compares every character, so how long a wrong key takes to fail says nothing about it
function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    // Trimmed, since a key pasted from Terminal can carry a line break
    if (!sameKey((request.headers.get('x-relay-key') || '').trim(), (env.RELAY_KEY || '').trim())) {
      return new Response('Not allowed', { status: 403 });
    }
    const url = new URL(request.url);
    if (url.pathname === '/push/key' && request.method === 'GET') {
      return json({ publicKey: (await vapidKeys(env)).publicKey });
    }
    if (url.pathname === '/push' && request.method === 'POST') return sendPushes(request, env);
    if (!/^\/api\/v\d+\//.test(url.pathname)) return new Response('Not found', { status: 404 });

    const headers = new Headers({ 'user-agent': USER_AGENT });
    for (const name of PASS_IN) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const res = await fetch('https://discord.com' + url.pathname + url.search, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: 'manual',
    });

    const out = new Headers();
    for (const name of PASS_OUT) {
      const value = res.headers.get(name);
      if (value) out.set(name, value);
    }
    return new Response(res.body, { status: res.status, headers: out });
  },
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// ───────── Notifications (web push: RFC 8030, encrypted per RFC 8291, signed per RFC 8292) ─────────

// POST /push  { contact, messages: [{ endpoint, p256dh, auth, payload, ttl, urgency, topic }] }
//   → { results: [{ status, gone?, bad?, error? }] } in the same order.
// gone: the device turned notifications off or the app was removed, so forget it. bad: its keys can't be used.
async function sendPushes(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400); }
  const messages = body && body.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > MAX_PUSHES) return json({ error: `Send 1 to ${MAX_PUSHES} messages.` }, 400);
  const contact = /^(mailto:|https:\/\/)\S+$/.test(body.contact || '') ? body.contact : CONTACT;
  const keys = await vapidKeys(env);
  const results = await Promise.all(messages.map((m) => sendOne(m, contact, keys).catch((e) => ({ status: 0, error: String(e.message || e).slice(0, 200) }))));
  return json({ results });
}

async function sendOne(m, contact, keys) {
  let endpoint;
  try { endpoint = new URL(m && m.endpoint); } catch { return { status: 0, bad: true, error: 'Not a push address.' }; }
  if (endpoint.protocol !== 'https:' || !PUSH_HOST.test(endpoint.hostname)) return { status: 0, bad: true, error: 'Not a browser push service.' };
  const payload = new TextEncoder().encode(typeof m.payload === 'string' ? m.payload : JSON.stringify(m.payload ?? {}));
  if (payload.length > MAX_PAYLOAD) return { status: 0, error: 'Too long for a notification.' };
  let sealed;
  try { sealed = await encrypt(payload, m.p256dh, m.auth); } catch { return { status: 0, bad: true, error: 'The device’s keys can’t be used.' }; }
  const headers = {
    TTL: String(Math.max(0, Math.min(2419200, Math.round(Number(m.ttl) || 86400)))),
    Urgency: ['very-low', 'low', 'normal', 'high'].includes(m.urgency) ? m.urgency : 'normal',
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    Authorization: await vapidHeader(endpoint.origin, contact, keys),
  };
  if (typeof m.topic === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(m.topic)) headers.Topic = m.topic;
  const res = await fetch(endpoint.href, { method: 'POST', headers, body: sealed, redirect: 'manual' });
  if (res.ok) return { status: res.status };
  const text = (await res.text().catch(() => '')).slice(0, 200);
  return { status: res.status, ...(res.status === 404 || res.status === 410 ? { gone: true } : {}), ...(text ? { error: text } : {}) };
}

// The key pair that identifies the portal to push services ("VAPID"), worked out from RELAY_KEY with HKDF
// and kept for as long as this copy of the Worker runs.
let vapid = null;
const P256_ORDER = 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551';
async function vapidKeys(env) {
  const secret = (env.RELAY_KEY || '').trim();
  if (vapid && vapid.from === secret) return vapid;
  const base = await crypto.subtle.importKey('raw', utf8(secret), 'HKDF', false, ['deriveBits']);
  for (let i = 0; i < 4; i++) {
    const d = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8('er-portal-push'), info: utf8('vapid p-256 ' + i) }, base, 256));
    const hex = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (/^0+$/.test(hex) || hex >= P256_ORDER) continue; // not a valid private key (about 1 in 4 billion)
    // PKCS #8 with just the private number: the runtime works out the public point
    const der = concat([0x30, 0x41, 0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08,
      0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x04, 0x27, 0x30, 0x25, 0x02, 0x01, 0x01, 0x04, 0x20], d);
    const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', key);
    const publicKey = b64url(concat([4], unb64url(jwk.x), unb64url(jwk.y)));
    vapid = { from: secret, key, publicKey, jwts: new Map() };
    return vapid;
  }
  throw new Error('Couldn’t make a notification key from RELAY_KEY.');
}

// "vapid t=<signed token for this push service>, k=<public key>"; a token is reused for up to 11 hours
async function vapidHeader(audience, contact, keys) {
  const now = Math.floor(Date.now() / 1000);
  const hit = keys.jwts.get(audience + ' ' + contact);
  if (hit && hit.exp - now > 3600) return hit.value;
  const exp = now + 12 * 3600;
  const part = (o) => b64url(utf8(JSON.stringify(o)));
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: audience, exp, sub: contact });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.key, utf8(unsigned));
  const value = `vapid t=${unsigned}.${b64url(new Uint8Array(sig))}, k=${keys.publicKey}`;
  keys.jwts.set(audience + ' ' + contact, { value, exp });
  return value;
}

// One aes128gcm record for the device's keys (RFC 8291): salt, record size, our one-time public key, ciphertext
async function encrypt(payload, p256dh, auth) {
  const uaPublic = unb64url(p256dh);
  const authSecret = unb64url(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error('bad keys');
  const ua = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: ua }, mine.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(utf8('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(payload, [2])));
  const head = new Uint8Array(21);
  head.set(salt);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPublic.length;
  return concat(head, asPublic, sealed);
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

function utf8(s) { return new TextEncoder().encode(s); }
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
