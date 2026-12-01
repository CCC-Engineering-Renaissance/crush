// ER Portal Discord relay: a Cloudflare Worker that passes the portal bot's requests on to Discord's API.
//
// Discord turns away most requests that come straight from Google Apps Script (403 "internal network error",
// code 40333): Apps Script always sends a browser-like user agent, and Discord blocks those on bot routes.
// Through here the same requests reach Discord the way it expects, from a bot that says who it is.
//
// Only the portal bot can use it: every request needs the relay key, the RELAY_KEY secret on this Worker and
// DISCORD_RELAY_KEY in the bot's script properties. It only talks to discord.com/api, and keeps and logs nothing.
// Setup is in SETUP.md, step 8a.5.

const USER_AGENT = 'DiscordBot (https://engineeringrenaissance.org, 1.0)';
const PASS_IN = ['authorization', 'content-type', 'x-audit-log-reason'];
const PASS_OUT = ['content-type', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
  'x-ratelimit-reset-after', 'x-ratelimit-bucket', 'x-ratelimit-global', 'x-ratelimit-scope'];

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
