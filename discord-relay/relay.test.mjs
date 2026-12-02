// Tests for the Discord relay (worker.js), run in Node with a pretend Discord. No network, no accounts.
//
//   node --test discord-relay/relay.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// worker.js is pasted into Cloudflare as is, so load it as a module here without renaming it
const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const env = { RELAY_KEY: 'k3y-for-tests-0123456789abcdef' };
let sent;
beforeEach(() => {
  sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, ...init, headers: new Headers(init.headers) });
    if (init.method === 'PUT') return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ id: '2001', name: 'Engineering Renaissance' }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4', 'set-cookie': '__cf=1' },
    });
  };
});

const call = (path, { key = env.RELAY_KEY, method = 'GET', headers = {}, body } = {}) => worker.fetch(
  new Request('https://er-discord-relay.example.workers.dev' + path, { method, body, headers: { ...(key ? { 'x-relay-key': key } : {}), ...headers } }),
  env,
);

test('without the right key nothing reaches Discord', async () => {
  for (const key of [null, 'wrong', env.RELAY_KEY + 'x', env.RELAY_KEY.slice(0, -1)]) {
    const res = await call('/api/v10/users/@me', { key });
    assert.equal(res.status, 403);
  }
  assert.equal((await worker.fetch(new Request('https://relay/api/v10/users/@me', { headers: { 'x-relay-key': '' } }), {})).status, 403);
  assert.equal(sent.length, 0);
});

test('a key pasted with a line break at the end still works', async () => {
  const res = await worker.fetch(new Request('https://relay/api/v10/users/@me', { headers: { 'x-relay-key': env.RELAY_KEY } }), { RELAY_KEY: env.RELAY_KEY + '\n' });
  assert.equal(res.status, 200);
});

test('only Discord’s API, nowhere else', async () => {
  assert.equal((await call('/')).status, 404);
  assert.equal((await call('/elsewhere/api/v10/users/@me')).status, 404);
  assert.equal(sent.length, 0);
});

test('passes a request on to Discord as a bot, and Discord’s answer back', async () => {
  const res = await call('/api/v10/guilds/2001/members/search?query=sofia&limit=1', {
    headers: { authorization: 'Bot token', cookie: 'secret=1', 'user-agent': 'Mozilla/5.0 (compatible; Google-Apps-Script)' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: '2001', name: 'Engineering Renaissance' });
  assert.equal(res.headers.get('x-ratelimit-remaining'), '4');
  assert.equal(res.headers.get('set-cookie'), null);
  const [req] = sent;
  assert.equal(req.url, 'https://discord.com/api/v10/guilds/2001/members/search?query=sofia&limit=1');
  assert.equal(req.method, 'GET');
  assert.equal(req.headers.get('authorization'), 'Bot token');
  assert.match(req.headers.get('user-agent'), /^DiscordBot \(/);
  assert.equal(req.headers.get('cookie'), null);
  assert.equal(req.headers.get('x-relay-key'), null);
});

test('sends bodies on, and empty answers come back empty', async () => {
  await call('/api/v10/users/@me/channels', { method: 'POST', headers: { authorization: 'Bot token', 'content-type': 'application/json' }, body: '{"recipient_id":"3002"}' });
  assert.equal(new TextDecoder().decode(sent[0].body), '{"recipient_id":"3002"}');
  assert.equal(sent[0].headers.get('content-type'), 'application/json');
  const res = await call('/api/v10/channels/5001/messages/1/reactions/%E2%9C%85/@me', { method: 'PUT', headers: { authorization: 'Bot token' } });
  assert.equal(res.status, 204);
  assert.equal(sent[1].url, 'https://discord.com/api/v10/channels/5001/messages/1/reactions/%E2%9C%85/@me');
});

// ───────── Notifications (web push) ─────────

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const utf8 = (s) => new TextEncoder().encode(s);
const cat = (...parts) => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));

// A pretend phone: its keys, as a browser would hand them to the portal
async function device(endpoint) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { endpoint, pair, pub, auth, sub: { endpoint, p256dh: b64(pub), auth: b64(auth) } };
}

// What the phone does with a notification it receives (RFC 8291, the receiving side)
async function open(body, dev) {
  const salt = body.slice(0, 16);
  assert.equal(new DataView(body.buffer, body.byteOffset).getUint32(16), 4096);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const hkdf = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info },
    await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const theirs = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, dev.pair.privateKey, 256));
  const ikm = await hkdf(dev.auth, shared, cat(utf8('WebPush: info\0'), dev.pub, asPub), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12) }, key, body.slice(21 + idlen)));
  assert.equal(plain[plain.length - 1], 2, 'one record, ending with the last-record marker');
  return new TextDecoder().decode(plain.slice(0, -1));
}

let pushed;
const pushService = (statusFor = () => 201) => {
  pushed = [];
  globalThis.fetch = async (url, init) => {
    pushed.push({ url, method: init.method, headers: new Headers(init.headers), body: new Uint8Array(init.body) });
    const status = statusFor(url);
    return new Response(status === 410 ? 'push subscription has unsubscribed or expired.' : null, { status });
  };
};
const push = (messages, extra = {}) => call('/push', { method: 'POST', body: JSON.stringify({ messages, ...extra }), headers: { 'content-type': 'application/json' } });

test('notification key: a P-256 public key worked out from RELAY_KEY, the same every time', async () => {
  const a = await (await call('/push/key')).json();
  const b = await (await call('/push/key')).json();
  assert.equal(a.publicKey, b.publicKey);
  const raw = unb64(a.publicKey);
  assert.equal(raw.length, 65);
  assert.equal(raw[0], 4);
  await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); // a real point
  const other = await (await worker.fetch(new Request('https://relay/push/key', { headers: { 'x-relay-key': 'another-key' } }), { RELAY_KEY: 'another-key' })).json();
  assert.notEqual(other.publicKey, a.publicKey);
  assert.equal((await call('/push/key', { key: 'wrong' })).status, 403);
});

test('a notification reaches the push service encrypted for that device, signed by the portal', async () => {
  pushService();
  const phone = await device('https://web.push.apple.com/QGv8abc');
  const payload = { title: 'In 15 minutes: Pool test', body: '3:30–6:00 PM · Aquatics center ✓', url: '#/calendar', tag: 'ev-1' };
  const res = await push([{ ...phone.sub, payload, ttl: 840, urgency: 'high', topic: 'ev1' }], { contact: 'https://engineeringrenaissance.org' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { results: [{ status: 201 }] });
  const [p] = pushed;
  assert.equal(p.url, 'https://web.push.apple.com/QGv8abc');
  assert.equal(p.method, 'POST');
  assert.equal(p.headers.get('ttl'), '840');
  assert.equal(p.headers.get('urgency'), 'high');
  assert.equal(p.headers.get('topic'), 'ev1');
  assert.equal(p.headers.get('content-encoding'), 'aes128gcm');
  assert.equal(p.headers.get('x-relay-key'), null);
  assert.deepEqual(JSON.parse(await open(p.body, phone)), payload);
  // The signature (RFC 8292) checks out against the public key, for this push service, for at most a day
  const [, token, k] = p.headers.get('authorization').match(/^vapid t=(\S+), k=(\S+)$/);
  assert.equal(k, (await (await call('/push/key')).json()).publicKey);
  const [h, c, s] = token.split('.');
  const key = await crypto.subtle.importKey('raw', unb64(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(s), utf8(h + '.' + c)));
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://engineeringrenaissance.org');
  assert.ok(claims.exp > Date.now() / 1000 + 3600 && claims.exp <= Date.now() / 1000 + 86400);
});

test('the encryption matches the worked example in RFC 8291 byte for byte', async () => {
  pushService();
  const asPub = unb64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const fixed = {
    privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: b64(asPub.slice(1, 33)), y: b64(asPub.slice(33)) },
      { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
    publicKey: await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
  };
  const generateKey = crypto.subtle.generateKey, getRandomValues = crypto.getRandomValues;
  crypto.subtle.generateKey = async (alg, ...rest) => (alg.name === 'ECDH' ? fixed : generateKey.call(crypto.subtle, alg, ...rest));
  crypto.getRandomValues = (a) => (a.length === 16 ? (a.set(unb64('DGv6ra1nlYgDCS1FRnbzlw')), a) : getRandomValues.call(crypto, a));
  try {
    await push([{ endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg', payload: 'When I grow up, I want to be a watermelon' }]);
  } finally {
    crypto.subtle.generateKey = generateKey;
    crypto.getRandomValues = getRandomValues;
  }
  assert.equal(b64(pushed[0].body), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('each device gets its own answer: sent, gone, not a push service, unusable keys', async () => {
  pushService((url) => (url.includes('gone') ? 410 : url.includes('nope') ? 404 : 201));
  const [a, b, c] = await Promise.all(['https://fcm.googleapis.com/fcm/send/a', 'https://fcm.googleapis.com/fcm/send/gone', 'https://wns2-par02p.notify.windows.com/w/?token=nope'].map(device));
  const res = await (await push([
    { ...a.sub, payload: { title: 'One' } },
    { ...b.sub, payload: { title: 'Two' } },
    { ...c.sub, payload: { title: 'Three' } },
    { ...a.sub, endpoint: 'https://evil.example.com/collect', payload: { title: 'Four' } },
    { ...a.sub, endpoint: 'http://fcm.googleapis.com/fcm/send/a', payload: { title: 'Five' } },
    { ...a.sub, p256dh: 'AAAA', payload: { title: 'Six' } },
    { ...a.sub, payload: { title: 'x'.repeat(4000) } },
  ])).json();
  assert.deepEqual(res.results.map((r) => [r.status, !!r.gone, !!r.bad]), [
    [201, false, false], [410, true, false], [404, true, false], [0, false, true], [0, false, true], [0, false, true], [0, false, false],
  ]);
  assert.deepEqual(pushed.map((p) => p.url).sort(), [a.endpoint, b.endpoint, c.endpoint].sort(), 'nothing else went out');
  assert.equal(JSON.parse(await open(pushed.find((p) => p.url === a.endpoint).body, a)).title, 'One');
});

test('bad requests: not JSON, no messages, too many at once', async () => {
  pushService();
  assert.equal((await call('/push', { method: 'POST', body: 'hello' })).status, 400);
  assert.equal((await push([])).status, 400);
  assert.equal((await push(Array.from({ length: 21 }, () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/a' })))).status, 400);
  assert.equal((await call('/push', { method: 'GET' })).status, 404);
  assert.equal(pushed.length, 0);
});
