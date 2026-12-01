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
