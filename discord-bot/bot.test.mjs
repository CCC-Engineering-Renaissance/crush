// Tests for the Discord announcements bot (Code.gs), run in Node with a pretend Discord server,
// a pretend Firestore and stand-ins for the Apps Script services. No network, no accounts.
//
//   node --test discord-bot/bot.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('./Code.gs', import.meta.url), 'utf8');

const KEY = 'B' + 'k'.repeat(86); // a notification key as the relay sends it: 65 bytes in base64url

// Snowflake ids that encode "now", so the bot's two-week window keeps them.
let seq = 0;
const snow = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + BigInt(++seq));

// Discord ids are numbers. Tests write them by name (BOT, R_CHASSIS, C1…) and x() swaps in the number.
const N = {
  BOT: '1001', OWNER: '1999', G: '2001', U_LEAD: '3001', U_MEM: '3002',
  R_OFFICER: '4001', R_ADMIN: '4002', R_CHASSIS: '4003', R_FLOAT: '4004', R_ELEC: '4005', R_MATE: '4006', R_BOT: '4007',
  C1: '5001', C2: '5002', C3: '5003', CAT: '5009',
};
const x = (str) => str.replace(/\b(BOT|OWNER|G|U_LEAD|U_MEM|R_[A-Z]+|C[1-3]|CAT)\b/g, (k) => N[k]);

let world;
function newWorld() {
  const val = (v) => (v === null || v === undefined ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() }
    : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : typeof v === 'boolean' ? { booleanValue: v }
    : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'object' ? { mapValue: { fields: fields(v) } } : { stringValue: String(v) });
  const fields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)]));
  const w = {
    roles: [
      { id: N.G, name: '@everyone', permissions: '0' },
      { id: N.R_OFFICER, name: 'Officer', permissions: String(1 << 17) },          // can @everyone
      { id: N.R_ADMIN, name: 'Admin', permissions: '2251799813685247' },             // every bit
      { id: N.R_CHASSIS, name: 'Chassis', permissions: '0' },
      { id: N.R_FLOAT, name: 'Float', permissions: '0' },
      { id: N.R_ELEC, name: 'Electrical', permissions: '0' },
      { id: N.R_MATE, name: 'MATE', permissions: '0' },
      { id: N.R_BOT, name: 'ER Portal', managed: true, tags: { bot_id: N.BOT }, permissions: '0' },
    ],
    members: {
      [N.U_LEAD]: { user: { id: N.U_LEAD, username: 'priya', global_name: 'Priya' }, nick: 'Priya N.', roles: [N.R_OFFICER], avatar: null },
      [N.U_MEM]: { user: { id: N.U_MEM, username: 'sofia', global_name: 'Sofia', avatar: 'abc' }, nick: null, roles: [N.R_CHASSIS] },
    },
    channels: [
      { id: N.C1, type: 0, name: 'chassis', messages: [] },
      { id: N.C2, type: 0, name: 'mate-club-mgmt', messages: [] },
      { id: N.CAT, type: 4, name: 'MATE' },
    ],
    docs: {
      subteams: {
        'cd-chassis': { name: 'Chassis', subsidiaryId: 'crush', discordRole: '' },
        'cd-float': { name: 'Float', subsidiaryId: 'crush', discordRole: '' },
        'cd-electrical': { name: 'Electrical', subsidiaryId: 'crush', discordRole: '' },
        'pr-electrical': { name: 'Electrical', subsidiaryId: 'prosthetic', discordRole: '' },
        'old': { name: 'Old', subsidiaryId: null, discordRole: 'Chassis', archived: true },
      },
      subsidiaries: { crush: { name: 'Crush Depth', discordRole: 'MATE' }, prosthetic: { name: 'Prosthetic', discordRole: '' } },
      // Portal members: Sofia and Priya have their Discord usernames on their profiles, Max doesn't.
      users: {
        'u-sofia': { name: 'Sofia', status: 'active', discord: '@Sofia' },
        'u-priya': { name: 'Priya', status: 'active', discord: 'priya' },
        'u-max': { name: 'Max', status: 'active' },
      },
      presence: {},
      spaces: {},
      events: {},
      pushSubs: {},   // devices with notifications on
    },
    configPush: null, // config/push, where the bot publishes the notification key
    pushKey: KEY,     // what the relay says its notification key is
    relayOld: false,  // a relay from before notifications: no /push routes
    pushes: [],       // notifications the relay was asked to send
    relayBatches: [], // how many went in each request to the relay
    pushStatus: () => 201,
    searchFails: false,
    noTaskIndex: false, // Firestore without the index for changed tasks across every space
    queries: [],      // the collection each query read ('tasks*': across every space, 'tasks@s1': one space)
    tasks: [],        // spaces/{spaceId}/tasks/{id}, as { id, spaceId, ...fields }
    settings: null,   // config/settings
    dms: [],
    dmBlocked: [],    // Discord users whose settings block DMs from the server
    announcements: {},
    audit: [],
    reactions: [],
    replies: [],
    calls: [],
    rateLimitMessages: false,
    props: { DISCORD_BOT_TOKEN: 'token', FIREBASE_PROJECT_ID: 'er-test' },
    cache: {},
    triggers: [],
  };
  w.fields = fields;
  w.fsDocs = (coll) => ({ documents: Object.entries(w.docs[coll]).map(([id, d]) => ({ name: `projects/er-test/databases/(default)/documents/${coll}/${id}`, fields: fields(d) })) });
  return w;
}

const res = (code, body) => ({ getResponseCode: () => code, getContentText: () => (body === undefined ? '' : JSON.stringify(body)) });

const RELAY = 'er-discord-relay.example.workers.dev';

// Turning Firestore's REST values back into plain ones, for the pretend database's queries
const fromVal = (v) => ('timestampValue' in v ? new Date(v.timestampValue) : 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue
  : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(fromVal)
  : 'mapValue' in v ? plainOf(v.mapValue.fields || {}) : null);
const plainOf = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromVal(v)]));
const ms = (v) => (v instanceof Date ? v.getTime() : v);
const OPS = {
  EQUAL: (a, b) => ms(a) === ms(b), GREATER_THAN: (a, b) => ms(a) > ms(b), GREATER_THAN_OR_EQUAL: (a, b) => ms(a) >= ms(b),
  LESS_THAN: (a, b) => ms(a) < ms(b), LESS_THAN_OR_EQUAL: (a, b) => ms(a) <= ms(b),
};
function docsIn(coll) {
  if (coll === 'tasks') return world.tasks.map(({ id, ...t }) => ({ id, data: t, path: `spaces/${t.spaceId}/tasks/${id}` }));
  if (coll === 'announcements') return Object.entries(world.announcements).map(([id, f]) => ({ id, data: plainOf(f) }));
  return Object.entries(world.docs[coll] || {}).map(([id, d]) => ({ id, data: d }));
}
// A structuredQuery on one collection (in one space, or across all spaces for tasks), with AND-ed field filters
function runQuery(sq, parent) {
  const from = sq.from[0];
  let docs = docsIn(from.collectionId);
  if (from.collectionId === 'tasks' && !from.allDescendants) docs = docs.filter((d) => parent === `spaces/${d.data.spaceId}`);
  const filters = !sq.where ? [] : sq.where.compositeFilter ? sq.where.compositeFilter.filters : [sq.where];
  for (const { fieldFilter: f } of filters) docs = docs.filter((d) => d.data[f.field.fieldPath] !== undefined && OPS[f.op](d.data[f.field.fieldPath], fromVal(f.value)));
  for (const o of [...(sq.orderBy || [])].reverse()) docs.sort((a, b) => ms(a.data[o.field.fieldPath]) - ms(b.data[o.field.fieldPath]));
  if (sq.limit) docs = docs.slice(0, sq.limit);
  return [...docs.map((d) => ({ document: { name: `projects/er-test/databases/(default)/documents/${d.path || from.collectionId + '/' + d.id}`, fields: world.fields(d.data) } })),
    { readTime: new Date().toISOString() }];
}

function handle(url, req) {
  const method = (req.method || 'get').toLowerCase();
  world.calls.push(`${method} ${url}`);
  const u = new URL(url);
  if (u.host === RELAY && u.pathname.startsWith('/push')) {
    assert.equal(req.headers['X-Relay-Key'], world.props.DISCORD_RELAY_KEY);
    if (world.relayOld) return res(404, 'Not found');
    if (u.pathname === '/push/key' && method === 'get') return res(200, { publicKey: world.pushKey });
    assert.equal(u.pathname, '/push');
    const body = JSON.parse(req.payload);
    assert.equal(body.contact, 'https://engineeringrenaissance.org');
    world.relayBatches.push(body.messages.length);
    return res(200, { results: body.messages.map((m) => {
      world.pushes.push(m);
      const status = world.pushStatus(m.endpoint);
      return status === 410 ? { status, gone: true } : { status };
    }) });
  }
  if ((u.host === 'discord.com' || u.host === RELAY) && world.discordDown) return res(502, { message: 'Bad gateway' });
  if (u.host === 'discord.com' || u.host === RELAY) {
    // Straight from Apps Script, Discord may turn the request away; through the relay, it needs the relay key
    if (u.host === RELAY) assert.equal(req.headers['X-Relay-Key'], world.props.DISCORD_RELAY_KEY);
    else if (world.blockDirect) return res(403, { message: 'internal network error', code: 40333 });
    assert.equal(req.headers.Authorization, 'Bot token');
    const path = u.pathname.replace('/api/v10', '');
    if (path === '/users/@me') return res(200, { id: N.BOT, username: 'ER Portal' });
    if (path === '/users/@me/guilds') return res(200, [{ id: N.G, name: 'Engineering Renaissance' }]);
    if (path === x('/guilds/G')) return res(200, { id: N.G, name: 'Engineering Renaissance', owner_id: N.OWNER });
    if (path === x('/guilds/G/roles')) return res(200, world.roles);
    if (path === x('/guilds/G/channels')) {
      return res(200, world.channels.map(({ messages, ...c }) => ({ ...c, last_message_id: messages?.length ? messages[messages.length - 1].id : null })));
    }
    if (path === x('/guilds/G/members/search')) {
      if (world.searchFails) return res(500, { message: 'Discord had a hiccup' });
      const q = u.searchParams.get('query').toLowerCase();
      return res(200, Object.values(world.members).filter((mb) => [mb.user.username, mb.user.global_name, mb.nick].some((n) => n && n.toLowerCase().startsWith(q))));
    }
    if (path === '/users/@me/channels' && method === 'post') return res(200, { id: '8' + JSON.parse(req.payload).recipient_id, type: 1 });
    let m = path.match(new RegExp(`^/guilds/${N.G}/members/(\\d+)$`));
    if (m) return world.members[m[1]] ? res(200, world.members[m[1]]) : res(404, { message: 'Unknown Member' });
    m = path.match(/^\/channels\/(\d+)\/messages$/);
    if (m && method === 'get') {
      if (world.rateLimitMessages) return res(429, { retry_after: 30 });
      const ch = world.channels.find((c) => c.id === m[1]);
      const after = u.searchParams.get('after');
      const limit = Number(u.searchParams.get('limit') || 50);
      let list = ch.messages.slice();
      if (after) list = list.filter((x) => BigInt(x.id) > BigInt(after)).slice(0, limit);
      else list = list.slice(-limit);
      return res(200, list.slice().reverse()); // newest first, like Discord
    }
    if (m && method === 'post' && m[1].startsWith('8')) { // a DM channel: '8' + the user's id
      const to = m[1].slice(1);
      if (world.dmBlocked.includes(to)) return res(403, { message: 'Cannot send messages to this user', code: 50007 });
      world.dms.push({ to, ...JSON.parse(req.payload) });
      return res(200, { id: snow() });
    }
    if (m && method === 'post') { world.replies.push({ channel: m[1], ...JSON.parse(req.payload) }); return res(200, { id: snow() }); }
    m = path.match(/^\/channels\/(\d+)\/messages\/(\d+)\/reactions\/([^/]+)\/@me$/);
    if (m && method === 'put') { world.reactions.push({ message: m[2], emoji: decodeURIComponent(m[3]) }); return res(204); }
    throw new Error('Unexpected Discord call ' + method + ' ' + path);
  }
  if (u.host === 'firestore.googleapis.com') {
    assert.equal(req.headers['X-Goog-User-Project'], 'er-test');
    assert.equal(req.headers.Authorization, 'Bearer oauth-token');
    const path = decodeURIComponent(u.pathname).replace('/v1/projects/er-test/databases/(default)/documents/', '');
    const [coll, id] = path.split('/');
    if (path.endsWith(':runQuery') && method === 'post') {
      const sq = JSON.parse(req.payload).structuredQuery;
      world.queries.push(sq.from[0].collectionId + (sq.from[0].allDescendants ? '*' : path.startsWith('spaces/') ? '@' + path.split(/[/:]/)[1] : '') + (sq.orderBy ? '^first' : ''));
      // Without its index, Firestore refuses a filtered query across every space, and says where to add it
      if (sq.from[0].allDescendants && sq.where && world.noTaskIndex) {
        return res(400, { error: { code: 400, status: 'FAILED_PRECONDITION', message: 'The query requires a COLLECTION_GROUP_ASC index for collection tasks and field updatedAt. You can create it here: https://console.firebase.google.com/v1/r/project/er-test/firestore/indexes?create_exemption=ClBwcm9q' } });
      }
    }
    if (path.endsWith('documents:runQuery') && method === 'post') return res(200, runQuery(JSON.parse(req.payload).structuredQuery));
    if (path.endsWith(':runQuery') && method === 'post') return res(200, runQuery(JSON.parse(req.payload).structuredQuery, path.replace(/:runQuery$/, '')));
    const segs = path.split('/');
    if (segs.length === 4 && segs[0] === 'spaces' && segs[2] === 'tasks' && method === 'get') {
      const t = world.tasks.find((x) => x.id === segs[3] && x.spaceId === segs[1]);
      return t ? res(200, { name: path, fields: world.fields(t) }) : res(404, { error: { status: 'NOT_FOUND' } });
    }
    if (coll === 'config' && id === 'push') {
      if (method === 'get') return world.configPush ? res(200, { name: path, fields: world.fields(world.configPush) }) : res(404, { error: { status: 'NOT_FOUND' } });
      if (method === 'patch') { world.configPush = plainOf(JSON.parse(req.payload).fields); return res(200, {}); }
    }
    if (coll === 'pushSubs' && method === 'delete') { delete world.docs.pushSubs[id]; return res(200, {}); }
    if (coll === 'config' && id === 'settings' && method === 'get') {
      return world.settings ? res(200, { name: path, fields: world.fields(world.settings) }) : res(404, { error: { status: 'NOT_FOUND' } });
    }
    if (method === 'get' && world.docs[coll]) return res(200, world.fsDocs(coll));
    if (coll === 'announcements' && method === 'patch') {
      const mask = u.searchParams.getAll('updateMask.fieldPaths');
      const body = JSON.parse(req.payload).fields;
      const prev = world.announcements[id] || {};
      for (const f of mask) { if (f in body) prev[f] = body[f]; else delete prev[f]; }
      world.announcements[id] = prev;
      return res(200, { name: path, fields: prev });
    }
    if (coll === 'announcements' && method === 'delete') { delete world.announcements[id]; return res(200, {}); }
    if (coll === 'audit' && method === 'post') { world.audit.push(JSON.parse(req.payload).fields); return res(200, {}); }
    throw new Error('Unexpected Firestore call ' + method + ' ' + path);
  }
  throw new Error('Unexpected host ' + u.host);
}

// Apps Script's Utilities.formatDate for the patterns the bot uses
function formatDate(d, tz, pattern) {
  const get = (opts) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).formatToParts(d).map((p) => [p.type, p.value]));
  const word = get({ weekday: 'short', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const num = get({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  return pattern.replace(/yyyy|MMM|MM|dd|EEE|H|h|mm|a|d/g, (t) => ({
    yyyy: num.year, MMM: word.month, MM: num.month, dd: num.day, d: String(Number(num.day)), EEE: word.weekday,
    H: String(Number(num.hour)), h: word.hour, mm: word.minute, a: word.dayPeriod,
  })[t]);
}

function load() {
  const sandbox = {
    console: { log() {}, warn() {}, error: console.error },
    UrlFetchApp: {
      fetch: (url, req) => handle(url, req),
      fetchAll: (reqs) => reqs.map((r) => handle(r.url, r)),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in world.props ? world.props[k] : null),
      setProperty: (k, v) => { world.props[k] = String(v); },
      getProperties: () => ({ ...world.props }),
      deleteProperty: (k) => { delete world.props[k]; },
    }) },
    CacheService: { getScriptCache: () => ({ get: (k) => world.cache[k] ?? null, put: (k, v) => { world.cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: {
      getOAuthToken: () => 'oauth-token',
      getProjectTriggers: () => world.triggers,
      deleteTrigger: (t) => { world.triggers = world.triggers.filter((x) => x !== t); },
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (n) => ({ create: () => { world.triggers.push({ getHandlerFunction: () => fn, n }); } }) }) }),
    },
    Utilities: { formatDate, sleep() {} },
    URL, Date, JSON, Math, Number, String, Object, Array, RegExp, Error, encodeURIComponent, decodeURIComponent,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox;
}

let bot;
const mentionsIn = (content) => [...content.matchAll(/<@!?(\d+)>/g)].map((r) => ({ id: r[1], username: 'user' + r[1], global_name: r[1] === N.U_MEM ? 'Sofia' : null }));
const rolesIn = (content) => [...content.matchAll(/<@&(\d+)>/g)].map((r) => r[1]);
const post = (channel, author, text, extra = {}) => {
  const ch = world.channels.find((c) => c.id === N[channel]);
  const content = x(text);
  const m = {
    id: snow(), type: 0, channel_id: ch.id, content, timestamp: new Date().toISOString(), edited_timestamp: null,
    author: { ...(world.members[N[author]]?.user || { id: N[author], username: author }), bot: false },
    mentions: mentionsIn(content), mention_roles: rolesIn(content), mention_everyone: /@everyone/.test(content), attachments: [], ...extra,
  };
  ch.messages.push(m);
  return m;
};
const edit = (m, text) => {
  m.content = x(text);
  m.mentions = mentionsIn(m.content);
  m.mention_roles = rolesIn(m.content);
  m.edited_timestamp = new Date(Date.now() + 1000 * (++seq)).toISOString();
};
const doc = (m) => world.announcements['discord-' + m.id];
const str = (f) => f?.stringValue;
const arr = (f) => (f?.arrayValue?.values || []).map((v) => v.stringValue);

beforeEach(() => {
  world = newWorld();
  bot = load();
});

test('setup checks everything and starts the one-minute check; older posts are left alone', () => {
  post('C1', 'U_LEAD', '<@BOT> <@&R_CHASSIS> posted before setup');
  bot.setup();
  assert.equal(world.triggers.length, 1);
  assert.equal(world.triggers[0].getHandlerFunction(), 'poll');
  assert.equal(world.triggers[0].n, 1);
  bot.setup(); // running it again doesn't add a second trigger
  assert.equal(world.triggers.length, 1);
  bot.run_({ recheck: false });
  assert.deepEqual(Object.keys(world.announcements), []);
});

test('Discord’s block on Apps Script points to the relay; with the relay set, everything goes through it', () => {
  world.blockDirect = true;
  assert.throws(() => bot.setup(), /code 40333.*DISCORD_RELAY_URL and DISCORD_RELAY_KEY/s);
  world.props.DISCORD_RELAY_URL = 'https://' + RELAY + '/';
  assert.throws(() => bot.setup(), /DISCORD_RELAY_KEY/);
  world.props.DISCORD_RELAY_KEY = 'relay-key';
  world.calls = [];
  bot.setup();
  const m = post('C1', 'U_LEAD', '<@BOT> <@&R_CHASSIS> Pool test moved to 10 AM');
  bot.run_({ recheck: false });
  assert.ok(doc(m), 'announcement created');
  const toDiscord = world.calls.filter((c) => /discord\.com|workers\.dev/.test(c) && !c.includes(RELAY + '/push'));
  assert.ok(toDiscord.length > 3);
  assert.ok(toDiscord.every((c) => c.includes(RELAY + '/api/v10/')), toDiscord.join('\n'));
});

test('an officer’s post for a subteam role lands in the portal, with a ✅', () => {
  bot.setup();
  const m = post('C1', 'U_LEAD', '<@BOT> <@&R_CHASSIS> # Pool test moved\nNow at **10 AM**, see <#C2>.\n- bring glasses\n- bring the tether');
  const log = bot.run_({ recheck: false });
  const d = doc(m);
  assert.ok(d, 'announcement created');
  assert.equal(str(d.title), 'Pool test moved');
  assert.equal(str(d.body), 'Now at **10 AM**, see #mate-club-mgmt.\n\n- bring glasses\n- bring the tether');
  assert.deepEqual(arr(d.subteams), ['cd-chassis']);
  assert.equal(str(d.source), 'discord');
  assert.equal(str(d.authorName), 'Priya N.');
  assert.equal(d.authorUid.nullValue, null);
  assert.equal(str(d.discord.mapValue.fields.channelName), 'chassis');
  assert.equal(str(d.discord.mapValue.fields.url), `https://discord.com/channels/${N.G}/${N.C1}/${m.id}`);
  assert.ok(!('pinned' in d) && !('hidden' in d), 'leaves pinned and hidden to the portal');
  assert.deepEqual(world.reactions, [{ message: m.id, emoji: '✅' }]);
  assert.equal(world.audit.length, 1);
  assert.match(str(world.audit[0].summary), /Posted “Pool test moved” from #chassis for Chassis \(Crush Depth\) \(sent by Priya N\.\)/);
  assert.equal(log.length, 1);
  // Nothing new: nothing happens.
  world.calls = [];
  bot.run_({ recheck: false });
  assert.ok(!world.calls.some((c) => c.includes('/messages?')), 'no channel was read');
});

test('edits update the announcement; deletes and dropped mentions take it down', () => {
  bot.setup();
  const a = post('C1', 'U_LEAD', '<@BOT> <@&R_CHASSIS> Build day Saturday');
  const b = post('C1', 'U_LEAD', '<@BOT> Lab closed Monday');
  bot.run_({ recheck: false });
  assert.equal(str(doc(a).title), 'Build day Saturday');
  assert.equal(str(doc(b).title), 'Lab closed Monday');
  assert.deepEqual(arr(doc(b).subteams), [], 'no roles means everyone');

  edit(a, '<@BOT> <@&R_CHASSIS> <@&R_FLOAT> Build day moved to Sunday');
  bot.run_({ recheck: true });
  assert.equal(str(doc(a).title), 'Build day moved to Sunday');
  assert.deepEqual(arr(doc(a).subteams), ['cd-chassis', 'cd-float']);
  assert.equal(world.reactions.length, 2, 'no second ✅ for an edit');
  assert.equal(world.audit.length, 2);

  // Deleted in Discord
  const ch = world.channels.find((c) => c.id === N.C1);
  ch.messages = ch.messages.filter((x) => x.id !== a.id);
  bot.run_({ recheck: true });
  assert.equal(doc(a), undefined);
  // The bot's mention edited out
  edit(b, 'Lab closed Monday');
  bot.run_({ recheck: true });
  assert.equal(doc(b), undefined);
});

test('only officers can post; others get a 🚫 and nothing is posted', () => {
  bot.setup();
  const m = post('C1', 'U_MEM', '<@BOT> <@&R_CHASSIS> free pizza');
  bot.run_({ recheck: false });
  assert.equal(doc(m), undefined);
  assert.deepEqual(world.reactions, [{ message: m.id, emoji: '🚫' }]);
  // POSTER_ROLES lets a named role post (and only it).
  world.props.POSTER_ROLES = 'Chassis';
  const m2 = post('C1', 'U_MEM', '<@BOT> <@&R_CHASSIS> frame plates are cut');
  bot.run_({ recheck: false });
  assert.ok(doc(m2));
  const m3 = post('C1', 'U_LEAD', '<@BOT> officer without the listed role');
  bot.run_({ recheck: false });
  assert.equal(doc(m3), undefined);
});

test('@everyone, a subsidiary role and the bot’s own role', () => {
  bot.setup();
  const a = post('C2', 'U_LEAD', '<@BOT> @everyone General meeting is in room 210 today');
  const b = post('C2', 'U_LEAD', '<@&R_BOT> <@&R_MATE> MATE registration is due Friday');
  bot.run_({ recheck: false });
  assert.deepEqual(arr(doc(a).subteams), []);
  assert.equal(str(doc(a).title), 'General meeting is in room 210 today');
  assert.deepEqual(arr(doc(b).subteams).sort(), ['cd-chassis', 'cd-electrical', 'cd-float']);
  assert.equal(str(doc(b).title), 'MATE registration is due Friday');
});

test('a role two subteams share asks for a link instead of guessing, once', () => {
  bot.setup();
  const m = post('C1', 'U_LEAD', '<@BOT> <@&R_ELEC> Tether is ready');
  bot.run_({ recheck: false });
  assert.equal(doc(m), undefined);
  assert.equal(world.replies.length, 1);
  assert.match(world.replies[0].content, /@Electrical isn’t linked to a portal subteam/);
  assert.deepEqual(world.replies[0].allowed_mentions, { parse: [], replied_user: false });
  bot.run_({ recheck: true });
  assert.equal(world.replies.length, 1, 'doesn’t repeat itself');
  // An admin links the role, the lead edits the post: now it goes through.
  world.docs.subteams['cd-electrical'].discordRole = N.R_ELEC;
  edit(m, '<@BOT> <@&R_ELEC> Tether is ready to test');
  bot.run_({ recheck: true });
  assert.deepEqual(arr(doc(m).subteams), ['cd-electrical']);
});

test('a rate limit stops the run without losing anything', () => {
  bot.setup();
  const m = post('C1', 'U_LEAD', '<@BOT> Pool test at 9');
  world.rateLimitMessages = true;
  assert.deepEqual([...bot.poll()], []);
  assert.equal(doc(m), undefined);
  world.rateLimitMessages = false;
  bot.run_({ recheck: false });
  assert.ok(doc(m));
});

test('a channel the bot can’t read is skipped for an hour', () => {
  bot.setup();
  world.cache = {};
  world.channels.push({ id: N.C3, type: 0, name: 'secret', messages: [] });
  bot.run_({ recheck: false }); // first sight: remembers where the channel is
  post('C3', 'U_LEAD', '<@BOT> hi');
  const orig = handle;
  // Discord answers 403 for this channel
  bot.UrlFetchApp.fetchAll = (reqs) => reqs.map((r) => (r.url.includes(`/channels/${N.C3}/`) ? res(403, { message: 'Missing Access' }) : orig(r.url, r)));
  bot.run_({ recheck: false });
  assert.equal(world.cache['noaccess_' + N.C3], '1');
});

test('text clean-up', () => {
  bot.setup();
  const ctx = bot.context_(bot.config_());
  ctx.channelNames = { [N.C2]: 'mate-club-mgmt' };
  const m = { mentions: [{ id: N.U_MEM, global_name: 'Sofia' }] };
  const clean = (s) => bot.cleanText_(x(s), m, ctx);
  assert.equal(clean('<@BOT> <@&R_CHASSIS>, hello <@U_MEM> :) <:party:123> <@&R_FLOAT>'), 'hello @Sofia :) :party:');
  assert.equal(clean('Meet at <t:1700000000:F> in <#C2>, details <https://example.com/x>'), 'Meet at Tue, Nov 14, 2:13 PM in #mate-club-mgmt, details https://example.com/x');
  assert.equal(clean('__Bring__ ~~nothing~~ ||snacks|| and _gloves_ for snake_case_names'), 'Bring nothing snacks and *gloves* for snake_case_names');
  assert.equal(clean('> quoted\n```\ncode line\n```\n* one\n* two'), 'quoted\ncode line\n\n- one\n- two');
  const long = 'We finished the frame today and it looks great. Next week we start wiring the electronics can and testing the thrusters in the pool, so bring your safety glasses.';
  const parts = bot.splitTitle_(long);
  assert.equal(parts.title, 'We finished the frame today and it looks great.');
  assert.equal(parts.body, long);
  assert.deepEqual({ ...bot.splitTitle_('**Pool test:**\nAt 9') }, { title: 'Pool test', body: 'At 9' });
});

test('helpers: permission bits, snowflakes and Firestore values', () => {
  assert.equal(bot.hasBit_(String(1 << 17), 17), true);
  assert.equal(bot.hasBit_(String(1 << 17), 13), false);
  assert.equal(bot.hasBit_('2251799813685247', 50), true);
  assert.equal(bot.hasBit_('2251799813685248', 51), true);  // 2^51
  assert.equal(bot.hasBit_('2251799813685248', 3), false);
  assert.equal(bot.hasBit_('0', 3), false);
  assert.ok(bot.snowCmp_('1200000000000000002', '999999999999999999') > 0);
  assert.ok(bot.snowCmp_('1200000000000000001', '1200000000000000002') < 0);
  assert.equal(bot.snowCmp_('5', '5'), 0);
  const v = bot.fsFields_({ a: 'x', n: 3, f: 1.5, b: false, z: null, l: [], d: new Date('2026-01-02T03:04:05Z'), m: { k: ['y'] } });
  assert.deepEqual(JSON.parse(JSON.stringify(v)), {
    a: { stringValue: 'x' }, n: { integerValue: '3' }, f: { doubleValue: 1.5 }, b: { booleanValue: false }, z: { nullValue: null },
    l: { arrayValue: {} }, d: { timestampValue: '2026-01-02T03:04:05.000Z' }, m: { mapValue: { fields: { k: { arrayValue: { values: [{ stringValue: 'y' }] } } } } },
  });
  assert.equal(bot.fsPlain_({ mapValue: { fields: { k: { integerValue: '7' } } } }).k, 7);
});

test('missing settings say exactly what to add', () => {
  delete world.props.DISCORD_BOT_TOKEN;
  assert.throws(() => bot.poll(), /Add DISCORD_BOT_TOKEN/);
  world.props.DISCORD_BOT_TOKEN = 'token';
  delete world.props.FIREBASE_PROJECT_ID;
  assert.throws(() => bot.checkSetup(), /Add FIREBASE_PROJECT_ID/);
});

// ───────── Direct messages ─────────

const tick = () => { world.props.DM_LAST = '0'; return bot.run_({ recheck: false }); }; // as if five minutes had passed

test('a space with a Discord channel gets one post per assignment, self-assigned included; the DMs still go out', () => {
  const now = Date.now();
  world.docs.spaces = { s1: { name: 'officers', discordChannel: '555000111222333444' }, s2: { name: 'electrical' }, s3: { name: 'bad', discordChannel: 'general' } };
  world.tasks = [{ id: 't0', spaceId: 's1', title: 'From before', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now) }];
  bot.setup();
  tick();
  assert.equal(world.replies.length, 0, 'nothing about tasks from before the bot');

  world.tasks.push(
    { id: 't1', spaceId: 's1', title: 'Book the pool', status: 'todo', priority: 'high', due: '2026-12-05', assignees: ['u-sofia', 'u-priya'], createdBy: 'u-priya', updatedAt: new Date(now) },
    { id: 't2', spaceId: 's2', title: 'Wire the tether', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now) },
    { id: 't3', spaceId: 's3', title: 'No channel really', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now) },
  );
  tick();
  assert.equal(world.replies.length, 1, 'only the space with a real channel ID');
  const post = world.replies[0];
  assert.equal(post.channel, '555000111222333444');
  assert.match(post.content, /^📌 \*\*Book the pool\*\* → Sofia, Priya\nDue .+ · high priority\n<https:\/\/engineeringrenaissance\.org\/portal\/#\/s\/s1\/board\?task=t1>$/);
  assert.deepEqual(post.allowed_mentions, { parse: [] }, 'names only: nobody is pinged twice');
  assert.equal(world.dms.length, 3, 'Sofia still gets her own DM for each task; Priya assigned herself');

  tick();
  assert.equal(world.replies.length, 1, 'no repeats');

  world.tasks.push({ id: 't4', spaceId: 's1', title: 'Email the dean', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now) });
  tick();
  assert.match(world.replies[1].content, /^📌 \*\*Email the dean\*\* → Sofia\nAssigned by Priya · <https:/);

  world.tasks[1].assignees.push('u-max'); tick();
  assert.match(world.replies[2].content, /^📌 \*\*Book the pool\*\* → Max\n/, 'someone added later gets a post of their own');
});

test('a newly assigned task DMs each assignee once; tasks from before the bot, old ones and self-assigned ones send nothing', () => {
  const now = Date.now(), day = 86400e3;
  world.docs.spaces = { s1: { name: 'electrical' } };
  world.tasks = [{ id: 't0', spaceId: 's1', title: 'From before', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now) }];
  bot.setup();
  tick(); // first run only takes note of who's assigned what
  assert.equal(world.dms.length, 0);

  world.tasks.push(
    { id: 't1', spaceId: 's1', title: 'Wire the tether', status: 'todo', priority: 'high', due: '2026-12-05', assignees: ['u-sofia', 'u-priya'], createdBy: 'u-priya', updatedAt: new Date(now) },
    { id: 't2', spaceId: 's1', title: 'Old news', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now - 10 * day) },
  );
  const log = tick();
  assert.equal(world.dms.length, 1, 'Sofia only: Priya assigned herself, and t2 is old');
  assert.equal(world.dms[0].to, N.U_MEM);
  assert.match(world.dms[0].content, /^You have a new task on the portal: \*\*Wire the tether\*\* \(#electrical, due .+, high priority\)\. Your tasks: https:\/\/engineeringrenaissance\.org\/portal\/#\/tasks$/);
  assert.deepEqual(world.dms[0].allowed_mentions, { parse: [] });
  assert.ok(log.some((l) => l.startsWith('DM to Sofia (@sofia) about the task "Wire the tether"')));

  tick();
  assert.equal(world.dms.length, 1, 'no repeats');

  world.tasks[1].assignees.push('u-max');
  assert.ok(tick().some((l) => /^No DM to Max about the task "Wire the tether": no Discord username/.test(l)));
  assert.ok(!tick().some((l) => /Max/.test(l)), 'and that is said once, not every run');

  world.tasks[1].assignees = ['u-priya', 'u-max']; tick();
  world.tasks[1].assignees = ['u-priya', 'u-max', 'u-sofia']; tick();
  assert.equal(world.dms.length, 2, 'taken off and put back on: told again');

  world.tasks = world.tasks.filter((t) => t.id !== 't1'); tick();
  assert.ok(world.props.dmt_t1, 'the five-minute checks only read changed tasks');
  world.props.DM_LAST = '0';
  bot.run_({ recheck: false, now: Date.now() + 2 * day - ((Date.now() + 2 * day) % day) + 25 * 3600e3 }); // 5 PM Pacific, two days on
  assert.equal(world.props.dmt_t1, undefined, 'a deleted task is forgotten in the once-a-day check');
});

test('a subtask’s DM names the task it’s part of', () => {
  const now = new Date();
  world.docs.spaces = { s1: { name: 'electrical' } };
  world.tasks = [{ id: 'pcb', spaceId: 's1', title: 'Custom PCB', status: 'doing', priority: 'high', assignees: ['u-priya'], createdBy: 'u-priya', updatedAt: now }];
  bot.setup();
  tick();
  world.tasks.push({ id: 'layout', spaceId: 's1', parentId: 'pcb', title: 'Lay out the board', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: now });
  tick();
  assert.equal(world.dms.length, 1);
  assert.match(world.dms[0].content, /^You have a new task on the portal: \*\*Lay out the board\*\* \(part of Custom PCB, #electrical\)\./);
});

test('someone clocked in past the session limit gets one DM per session; blocked DMs are noted once', () => {
  const now = Date.now(), hour = 3600e3;
  world.settings = { maxSessionHours: 8 };
  world.docs.presence = {
    'u-sofia': { uid: 'u-sofia', entryId: 'e1', start: new Date(now - 9 * hour), name: 'Sofia' },
    'u-max': { uid: 'u-max', entryId: 'e2', start: new Date(now - 2 * hour), name: 'Max' },
    'u-priya': { uid: 'u-priya', entryId: 'e3', start: new Date(now - 12 * hour), name: 'Priya' },
  };
  world.dmBlocked = [N.U_LEAD];
  bot.setup();
  const log = tick();
  assert.equal(world.dms.length, 1, 'Sofia: Max is under the limit, Priya blocks DMs');
  assert.equal(world.dms[0].to, N.U_MEM);
  assert.match(world.dms[0].content, /clocked in to the portal for more than 8 hours, since .+ Sessions this long need a lead’s OK: https:\/\/engineeringrenaissance\.org\/portal\/$/);
  assert.ok(log.some((l) => /^No DM to Priya about a 12-hour clock-in: their Discord settings block DMs/.test(l)));
  assert.ok(!tick().some((l) => /Priya/.test(l)));
  assert.equal(world.dms.length, 1, 'once per session');
  delete world.docs.presence['u-sofia']; tick();
  assert.deepEqual(Object.keys(JSON.parse(world.props.DM_LONG)), ['e3'], 'clocked-out sessions are forgotten');
});

test('DMs: every five minutes at most, the portal’s default limit, usernames as people type them, and an off switch', () => {
  bot.setup();
  assert.match(bot.checkSetup(), /DMs: 2 of 3 active members have a Discord username on their portal profile\. .+ more than 10 hours\./);
  const reads = () => world.calls.filter((c) => c.includes('/documents/presence')).length;
  bot.run_({ recheck: false });
  const n = reads();
  assert.ok(n > 0);
  bot.run_({ recheck: false });
  assert.equal(reads(), n, 'not again within five minutes');

  assert.equal(bot.discordHandle_(' @Sofia_R '), 'sofia_r');
  assert.equal(bot.discordHandle_('oldname#1234'), 'oldname');
  const cfg = bot.config_(), ctx = { guildId: N.G };
  assert.equal(bot.discordUserId_(cfg, ctx, 'priya'), N.U_LEAD);
  assert.equal(bot.discordUserId_(cfg, ctx, 'priya n.'), N.U_LEAD, 'a nickname works when nobody else has it');
  assert.equal(bot.discordUserId_(cfg, ctx, 'nobody'), null);

  world.props.DIRECT_MESSAGES = 'off';
  const before = reads(); tick();
  assert.equal(reads(), before, 'off means off');
  assert.match(bot.checkSetup(), /DMs are off/);
});


// ───────── Notifications ─────────

const at = (iso) => new Date(iso).getTime();
const runAt = (now) => bot.run_({ recheck: false, now });
const tickAt = (now) => { world.props.DM_LAST = '0'; return runAt(now); };
function withRelay() {
  world.props.DISCORD_RELAY_URL = 'https://' + RELAY;
  world.props.DISCORD_RELAY_KEY = 'relay-key';
}
// A device where someone turned notifications on, as the portal saves it
function device(uid, id, extra = {}) {
  world.docs.pushSubs[id] = { uid, endpoint: 'https://fcm.googleapis.com/fcm/send/' + id, p256dh: 'p256dh-' + id, auth: 'auth-' + id, key: KEY, device: 'Pixel 8 (Chrome)', ...extra };
}
const to = (id) => world.pushes.filter((m) => m.endpoint.endsWith('/' + id)).map((m) => m.payload);
const pushed = (kind) => world.pushes.filter((m) => m.payload.kind === kind);

test('notifications: the relay’s key is published for the portal, checked hourly, and an old relay is pointed out', () => {
  withRelay();
  world.relayOld = true;
  bot.setup();
  assert.match(bot.checkSetup(), /Notifications are waiting: the relay can’t send them yet\. Paste the new discord-relay\/worker\.js .+step 8d/);
  assert.equal(world.configPush, null);
  world.relayOld = false;
  const log = bot.checkSetup();
  assert.match(log, /Notifications: on\. 0 members have turned them on, on 0 devices\. .+15 minutes before events.+4 PM/);
  assert.equal(world.configPush.publicKey, KEY);
  const keyReads = () => world.calls.filter((c) => c.includes(RELAY + '/push/key')).length;
  const now = Date.now(), n = keyReads();
  runAt(now); runAt(now + 30 * 60e3);
  assert.equal(keyReads(), n, 'not again within the hour');
  // A new RELAY_KEY means a new key: published again, and devices that signed up with the old one are forgotten
  device('u-sofia', 'old');
  world.pushKey = 'B' + 'n'.repeat(86);
  runAt(now + 61 * 60e3);
  assert.equal(world.configPush.publicKey, world.pushKey);
  world.docs.events = { e1: { title: 'Pool test', start: new Date(now + 70 * 60e3), end: new Date(now + 200 * 60e3), subteams: [] } };
  tickAt(now + 62 * 60e3);
  assert.equal(world.pushes.length, 0);
  assert.deepEqual(Object.keys(world.docs.pushSubs), [], 'the device with the old key is forgotten, not sent to');
  world.props.NOTIFICATIONS = 'off';
  assert.match(bot.checkSetup(), /Notifications are off/);
});

test('events: 15 minutes before, to the subteams it’s for (or everyone), once; moving it sends a new one', () => {
  withRelay();
  Object.assign(world.docs.users['u-sofia'], { subteams: ['cd-chassis'] });
  Object.assign(world.docs.users['u-priya'], { subteams: ['cd-float'] });
  world.docs.users['u-old'] = { name: 'Old member', status: 'inactive', subteams: ['cd-chassis'] };
  device('u-sofia', 'd1'); device('u-sofia', 'd2', { device: 'iPhone' }); device('u-priya', 'd3'); device('u-max', 'd4'); device('u-old', 'd5');
  const t = (hm) => at(`2026-12-03T${hm}:00-08:00`);
  world.docs.events = {
    pool: { title: 'Pool test', start: new Date(t('15:30')), end: new Date(t('18:00')), location: 'Aquatics center', subteams: ['cd-chassis'] },
    general: { title: 'General meeting', start: new Date(t('15:31')), end: new Date(t('16:30')), location: '', subteams: [] },
    later: { title: 'Later', start: new Date(t('16:00')), end: new Date(t('17:00')), subteams: [] },
  };
  bot.setup();
  world.pushes = [];
  runAt(t('15:16'));
  assert.deepEqual(to('d1').map((p) => p.title), ['In 14 minutes: Pool test', 'In 15 minutes: General meeting']);
  assert.deepEqual(to('d2'), to('d1'), 'every device someone turned them on for');
  assert.deepEqual(to('d3').map((p) => p.title), ['In 15 minutes: General meeting'], 'Priya isn’t on Chassis');
  assert.deepEqual(to('d4').map((p) => p.title), ['In 15 minutes: General meeting']);
  assert.deepEqual(to('d5'), [], 'nothing for people who left');
  const [pool] = to('d1');
  assert.deepEqual(pool, { title: 'In 14 minutes: Pool test', body: '3:30–6:00 PM · Aquatics center', url: '#/calendar', tag: 'ev-pool', kind: 'events' });
  const msg = world.pushes.find((m) => m.payload.tag === 'ev-pool');
  assert.equal(msg.urgency, 'high');
  assert.equal(msg.ttl, 14 * 60 + 600);
  assert.equal(msg.p256dh, 'p256dh-d1');
  assert.ok(world.relayBatches.every((n) => n <= 4), 'a few at a time, for Cloudflare’s free plan');

  world.pushes = [];
  runAt(t('15:17')); runAt(t('15:20'));
  assert.deepEqual(world.pushes, [], 'once per event');
  world.docs.events.pool.start = new Date(t('15:34'));
  runAt(t('15:21'));
  assert.deepEqual(world.pushes.map((m) => m.payload.title), ['In 13 minutes: Pool test', 'In 13 minutes: Pool test'], 'moved: told again');
  world.pushes = [];
  runAt(t('15:45'));
  assert.deepEqual(world.pushes.map((m) => m.payload.title), ['In 15 minutes: Later', 'In 15 minutes: Later', 'In 15 minutes: Later', 'In 15 minutes: Later']);
});

test('people choose what they hear about, and devices that turned notifications off are forgotten', () => {
  withRelay();
  world.docs.users['u-priya'].notify = { events: false, assigned: true };
  device('u-sofia', 'd1'); device('u-priya', 'd2'); device('u-max', 'gone1');
  world.pushStatus = (endpoint) => (endpoint.endsWith('gone1') ? 410 : 201);
  const now = at('2026-12-03T15:16:00-08:00');
  world.docs.events = { e: { title: 'Build day', start: new Date(now + 10 * 60e3), end: new Date(now + 3 * 3600e3), subteams: [] } };
  bot.setup();
  const log = runAt(now);
  assert.deepEqual(world.pushes.map((m) => m.endpoint.split('/').pop()).sort(), ['d1', 'gone1']);
  assert.deepEqual(Object.keys(world.docs.pushSubs).sort(), ['d1', 'd2'], 'the device that said it’s gone is forgotten');
  assert.ok(log.some((l) => /^Notifications: 1 of 2 sent \(1 event reminders\); 1 device\(s\) had turned them off and were forgotten\.$/.test(l)), log.join('\n'));
});

test('a new task: a notification on each device and a DM; a DM that has to wait doesn’t send the notification twice', () => {
  withRelay();
  const now = Date.now();
  world.docs.spaces = { s1: { name: 'electrical' } };
  device('u-sofia', 'd1'); device('u-max', 'd2');
  bot.setup();
  tickAt(now); // the first run only takes note
  world.tasks.push({ id: 't1', spaceId: 's1', title: 'Wire the tether', status: 'todo', priority: 'high', due: '2026-12-05', assignees: ['u-sofia', 'u-max'], createdBy: 'u-priya', updatedAt: new Date(now) });
  world.searchFails = true; // Discord can't look Sofia up right now
  tickAt(now + 5 * 60e3);
  assert.deepEqual(pushed('assigned').map((m) => [m.endpoint.split('/').pop(), m.payload.title, m.payload.body]), [
    ['d1', 'New task: Wire the tether', '#electrical · due Sat, Dec 5 · high priority'],
    ['d2', 'New task: Wire the tether', '#electrical · due Sat, Dec 5 · high priority'],
  ]);
  assert.equal(world.dms.length, 0);
  assert.equal(world.props.dmt_t1, 'u-sofia~,u-max', 'Sofia’s DM is still to send; Max has no Discord username');
  world.searchFails = false;
  tickAt(now + 10 * 60e3);
  assert.equal(world.dms.length, 1, 'the DM goes out next time');
  assert.equal(pushed('assigned').length, 2, 'and the notification isn’t sent again');
  assert.equal(world.props.dmt_t1, 'u-sofia,u-max');
  // Someone who turned new-task notifications off hears nothing, here or on Discord
  world.docs.users['u-sofia'].notify = { assigned: false };
  world.tasks.push({ id: 't2', spaceId: 's1', title: 'Pot the camera', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now + 11 * 60e3) });
  tickAt(now + 15 * 60e3);
  assert.equal(pushed('assigned').length, 2);
  assert.equal(world.dms.length, 1);
});

test('tasks due tomorrow: one notification per person at 4 PM, once a day, never late at night', () => {
  withRelay();
  world.docs.spaces = { s1: { name: 'electrical' } };
  device('u-sofia', 'd1'); device('u-priya', 'd2');
  const task = (id, title, due, assignees, extra = {}) => ({ id, spaceId: 's1', title, status: 'todo', priority: 'normal', due, assignees, createdBy: 'u-max', updatedAt: new Date(at('2026-11-20T10:00:00-08:00')), ...extra });
  world.tasks = [
    task('a', 'Wire the tether', '2026-12-04', ['u-sofia']),
    task('b', 'Print the gripper', '2026-12-04', ['u-sofia', 'u-priya'], { priority: 'high' }),
    task('c', 'Done already', '2026-12-04', ['u-sofia'], { status: 'done' }),
    task('d', 'Next week', '2026-12-10', ['u-sofia']),
  ];
  bot.setup();
  tickAt(at('2026-12-03T15:55:00-08:00'));
  assert.equal(pushed('due').length, 0, 'not before 4 PM');
  tickAt(at('2026-12-03T16:02:00-08:00'));
  assert.deepEqual(to('d1'), [{ title: '2 of your tasks are due tomorrow', body: 'Wire the tether, Print the gripper', url: '#/tasks', tag: 'due-2026-12-04', kind: 'due' }]);
  assert.deepEqual(to('d2').map((p) => [p.title, p.body]), [['Due tomorrow: Print the gripper', '#electrical · high priority']]);
  tickAt(at('2026-12-03T16:30:00-08:00'));
  assert.equal(pushed('due').length, 2, 'once a day');
  world.tasks.push(task('e', 'Late one', '2026-12-05', ['u-sofia']));
  tickAt(at('2026-12-04T21:30:00-08:00'));
  assert.equal(pushed('due').length, 2, 'the bot was off at 4 PM: too late to send them at 9:30');
});

test('announcements: for their subteams or everyone, not the author, not hidden ones, in plain text', () => {
  withRelay();
  Object.assign(world.docs.users['u-sofia'], { subteams: ['cd-chassis'] });
  device('u-sofia', 'd1'); device('u-priya', 'd2'); device('u-max', 'd3');
  const now = Date.now();
  world.announcements.old = world.fields({ title: 'From before', body: '', subteams: [], createdAt: new Date(now - 20 * 60e3) });
  bot.setup();
  tickAt(now);
  assert.equal(pushed('announcements').length, 0, 'the first run only takes note');
  world.announcements.a1 = world.fields({ title: 'Pool test moved', body: '**Now** at [10 AM](https://example.com) for the chassis\n- bring goggles', subteams: ['cd-chassis'], authorUid: 'u-priya', createdAt: new Date(now + 60e3) });
  world.announcements.a2 = world.fields({ title: 'Everyone: shop cleanup', body: '', subteams: [], authorUid: 'u-priya', createdAt: new Date(now + 2 * 60e3) });
  world.announcements.a3 = world.fields({ title: 'Hidden', body: '', subteams: [], hidden: true, createdAt: new Date(now + 2 * 60e3) });
  tickAt(now + 5 * 60e3);
  assert.deepEqual(to('d1').map((p) => [p.title, p.body]), [['Pool test moved', 'Now at 10 AM for the chassis bring goggles'], ['Everyone: shop cleanup', '']]);
  assert.deepEqual(to('d2'), [], 'Priya wrote them');
  assert.deepEqual(to('d3').map((p) => p.title), ['Everyone: shop cleanup']);
  tickAt(now + 10 * 60e3);
  assert.equal(pushed('announcements').length, 3, 'once each');
});

test('a long clock-in: a notification and a DM, once per session', () => {
  withRelay();
  world.settings = { maxSessionHours: 8 };
  device('u-sofia', 'd1');
  const now = Date.now();
  world.docs.presence = { 'u-sofia': { uid: 'u-sofia', entryId: 'e1', start: new Date(now - 9 * 3600e3), name: 'Sofia' } };
  bot.setup();
  tickAt(now);
  assert.equal(world.dms.length, 1);
  assert.deepEqual(to('d1').map((p) => [p.title, p.url, p.kind]), [['Still clocked in?', '#/', 'clock']]);
  assert.match(to('d1')[0].body, /^Since \w{3} \d{1,2}:\d{2} [AP]M\. If you’ve left, clock out and say when you actually left\.$/);
  tickAt(now + 5 * 60e3);
  assert.equal(world.pushes.length, 1);
});

test('“Send a test” in the portal: one test notification, to that device only', () => {
  withRelay();
  device('u-sofia', 'd1', { testAt: new Date(Date.now() - 20e3), device: 'iPhone (Home Screen app)' });
  device('u-sofia', 'd2');
  device('u-priya', 'd3', { testAt: new Date(Date.now() - 3600e3) }); // an old request
  bot.setup();
  runAt(Date.now());
  assert.deepEqual(world.pushes.map((m) => [m.endpoint.split('/').pop(), m.payload.title, m.payload.body]), [
    ['d1', 'Notifications are on', 'This is how the portal will reach you on iPhone (Home Screen app).'],
  ]);
  runAt(Date.now() + 60e3);
  assert.equal(world.pushes.length, 1, 'once per press');
  world.docs.pushSubs.d1.testAt = new Date();
  runAt(Date.now() + 120e3);
  assert.equal(world.pushes.length, 2, 'pressed again');
});

test('notifications still go out when Discord is down', () => {
  withRelay();
  device('u-sofia', 'd1');
  const now = Date.now();
  world.docs.events = { e: { title: 'Build day', start: new Date(now + 10 * 60e3), end: new Date(now + 3 * 3600e3), subteams: [] } };
  bot.setup();
  world.pushes = [];
  world.discordDown = true;
  assert.throws(() => bot.run_({ recheck: false, now }), /failed \(502\)/);
  assert.deepEqual(world.pushes.map((m) => m.payload.title), ['In 10 minutes: Build day'], 'the reminder went out before the Discord part failed');
});

test('event reminders only query Firestore in the quarter hour before an event', () => {
  withRelay();
  device('u-sofia', 'd1');
  const t = (hm) => at(`2026-12-03T${hm}:00-08:00`);
  world.docs.events = { e: { title: 'Build day', start: new Date(t('18:00')), end: new Date(t('20:00')), subteams: [] } };
  bot.setup();
  tickAt(t('15:00'));
  assert.equal(world.props.NEXT_EVENT, String(t('18:00')));
  world.queries = [];
  for (let m = 1; m < 5; m++) runAt(t('15:00') + m * 60e3);
  assert.deepEqual(world.queries.filter((q) => q === 'events'), [], 'nothing to look for yet');
  world.queries = [];
  runAt(t('17:44')); runAt(t('17:45'));
  assert.equal(world.queries.filter((q) => q === 'events').length, 2, 'every minute from a quarter hour before');
  assert.deepEqual(world.pushes.map((m) => m.payload.title), ['In 15 minutes: Build day']);
  world.docs.events = {};
  tickAt(t('18:30'));
  assert.equal(world.props.NEXT_EVENT, '0', 'no events coming');
});

test('changed tasks: one query across every space once the index exists; space by space until then', () => {
  const now = Date.now();
  world.docs.spaces = { s1: { name: 'electrical' }, s2: { name: 'chassis' }, s3: { name: 'float' } };
  world.noTaskIndex = true;
  assert.match(bot.checkSetup(), /Tasks: the bot checks them space by space\. .+open https:\/\/console\.firebase\.google\.com\/v1\/r\/project\/er-test\/firestore\/indexes\?create_exemption=ClBwcm9q and click Save\./);
  bot.setup();
  tickAt(now); // the first run reads each space once
  world.tasks.push({ id: 't1', spaceId: 's2', title: 'Cut the frame', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now + 1000) });
  world.queries = [];
  tickAt(now + 5 * 60e3);
  assert.deepEqual(world.queries.filter((q) => q.startsWith('tasks')), ['tasks@s1', 'tasks@s2', 'tasks@s3'], 'setup found no index: space by space');
  assert.equal(world.dms.length, 1);
  // Found missing during a run: noted, and not tried again for six hours
  delete world.props.TASK_INDEX_RETRY;
  world.queries = [];
  tickAt(now + 10 * 60e3);
  tickAt(now + 15 * 60e3);
  assert.deepEqual(world.queries.filter((q) => q.startsWith('tasks')), ['tasks*', 'tasks@s1', 'tasks@s2', 'tasks@s3', 'tasks@s1', 'tasks@s2', 'tasks@s3']);
  // Someone adds the index; checkSetup notices
  world.noTaskIndex = false;
  assert.doesNotMatch(bot.checkSetup(), /Tasks:/);
  world.queries = [];
  world.tasks.push({ id: 't2', spaceId: 's3', title: 'Seal the float', status: 'todo', priority: 'normal', assignees: ['u-sofia'], createdBy: 'u-priya', updatedAt: new Date(now + 19 * 60e3) });
  tickAt(now + 20 * 60e3);
  assert.deepEqual(world.queries.filter((q) => q.startsWith('tasks')), ['tasks*'], 'one request for every space');
  assert.equal(world.dms.length, 2);
  // A space made since the last check: read in full, in its own query
  world.docs.spaces.s4 = { name: 'housing' };
  delete world.cache.space_list;
  world.tasks.push({ id: 't3', spaceId: 's4', title: 'Pot the camera', status: 'todo', priority: 'normal', assignees: ['u-priya'], createdBy: 'u-sofia', updatedAt: new Date(now + 24 * 60e3) });
  world.queries = [];
  tickAt(now + 25 * 60e3);
  assert.deepEqual(world.queries.filter((q) => q.startsWith('tasks')), ['tasks*', 'tasks@s4']);
  assert.equal(world.dms.length, 3, 'told once, though both queries found it');
});
