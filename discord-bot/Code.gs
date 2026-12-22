/**
 * Engineering Renaissance member portal: the portal bot (Discord announcements, DMs and notifications).
 *
 * Runs in Google Apps Script under the club Google account, so there is no server to keep
 * running. Every minute it checks the Discord server for new posts that mention the bot, and
 * copies each one into the portal's announcements:
 *   - for the subteams whose Discord roles the post mentions (a role linked to a subsidiary
 *     means every subteam in it), or
 *   - for everyone when the post says @everyone or @here, or mentions no roles.
 * Editing the Discord post updates the announcement; deleting it (or removing the bot's mention)
 * takes it down. The bot reacts with ✅ when a post is on the portal.
 *
 * Only officers can post this way: people whose Discord roles can @everyone, manage messages or
 * manage the server, or who have one of the roles listed in POSTER_ROLES.
 *
 * It also tells members about things in the portal (see "Telling people" below):
 *   - Notifications that pop up on their phones and computers as ER Portal, on every device where they
 *     turned them on: events 15 minutes before they start, new tasks, tasks due tomorrow, new
 *     announcements, and clock-ins that ran too long. These go out through the relay.
 *   - Discord DMs about new tasks and long clock-ins, for people with a Discord username on their
 *     portal profile.
 *
 * Setup (SETUP.md, step 8): paste this file and appsscript.json into a new Apps Script project,
 * add the script properties below, then run setup() once. Notifications: step 8d.
 *
 * Script properties (Project Settings → Script properties):
 *   DISCORD_BOT_TOKEN    required. Discord developer portal → your app → Bot → Reset Token.
 *   FIREBASE_PROJECT_ID  required. Firebase → Project settings → Project ID, e.g. er-portal-19d4a.
 *   DISCORD_RELAY_URL    the relay's address (SETUP.md, step 8a.5). Notifications need it too.
 *   DISCORD_RELAY_KEY    the relay's key, the same as its RELAY_KEY secret.
 *   DISCORD_GUILD_ID     only if the bot is in more than one Discord server.
 *   DISCORD_CHANNELS     optional. Channel names or IDs to watch, separated by commas.
 *                        Default: every text channel the bot can see.
 *   POSTER_ROLES         optional. Role names or IDs that may post, separated by commas.
 *                        When set, only these roles (and server admins) can post.
 *   PORTAL_URL           optional. The portal's address for links in DMs.
 *                        Default: https://engineeringrenaissance.org/portal/
 *   DIRECT_MESSAGES      optional. Set to off to stop the DMs.
 *   NOTIFICATIONS        optional. Set to off to stop the notifications.
 *
 * Functions to run from the editor: setup() once, checkSetup() to see what the bot sees, stop()
 * to turn it off. poll() is what the one-minute trigger runs.
 */

var API = 'https://discord.com/api/v10';
var FIRESTORE = 'https://firestore.googleapis.com/v1';
var TZ = 'America/Los_Angeles';
var SCAN = 50;                // how many recent messages a re-check reads per channel
var RESCAN_EVERY_MIN = 10;    // edits and deletions are picked up within this many minutes
var KEEP_DAYS = 14;           // posts older than this are no longer kept in sync
var EMOJI_POSTED = '✅';
var EMOJI_NOT_ALLOWED = '🚫';
var PERM = { ADMINISTRATOR: 3, MANAGE_GUILD: 5, MANAGE_MESSAGES: 13, MENTION_EVERYONE: 17 };
var FIELDS = ['title', 'body', 'subteams', 'source', 'authorUid', 'authorName', 'authorPhoto', 'createdAt', 'updatedAt', 'discord'];

// ───────── Entry points ─────────

/** Run once from the editor: checks everything, then checks Discord every minute. */
function setup() {
  var report = checkSetup();
  stop_();
  ScriptApp.newTrigger('poll').timeBased().everyMinutes(1).create();
  console.log(report + '\n\nAll set. The bot now checks Discord every minute. Post a message that mentions the bot (and a subteam role, or @everyone) to try it.');
}

/** Shows what the bot can see and how Discord roles map to portal subteams. Changes nothing in Discord. */
function checkSetup() {
  var cfg = config_();
  var ctx = context_(cfg);
  var lines = ['Bot: @' + ctx.bot.name + ' in the "' + ctx.guild().name + '" server'
    + (cfg.relayUrl ? ', through the relay at ' + cfg.relayUrl.replace(/^https:\/\//, '') + '.' : '.')];
  var teams;
  try { teams = ctx.teams(); } catch (e) { throw new Error(firestoreHelp_(e, cfg)); }
  lines.push('Portal: ' + teams.subteams.length + ' subteams and ' + teams.subsidiaries.length + ' subsidiaries in Firebase project ' + cfg.project + '.');
  var linked = {};
  ctx.roles().forEach(function (r) {
    if (r.id === ctx.guildId || r.managed) return;
    var ids = teamsForRole_(r, teams);
    if (!ids.length) return;
    ids.forEach(function (id) { linked[id] = true; });
    lines.push('  @' + r.name + ' → ' + ids.map(function (id) { return teamName_(id, teams); }).join(', '));
  });
  var unlinked = teams.subteams.filter(function (t) { return !linked[t.id]; });
  if (unlinked.length) lines.push('Not linked to a Discord role yet: ' + unlinked.map(function (t) { return teamName_(t.id, teams); }).join(', ') + '. Link them in the portal under Admin → Subsidiaries and subteams.');
  var channels = watchedChannels_(cfg, ctx);
  lines.push('Watching ' + channels.length + ' channels: ' + channels.map(function (c) { return '#' + c.name; }).join(', ') + '.');
  if (cfg.directMessages) {
    var active = listDocs_(cfg, 'users').filter(function (u) { return u.status === 'active'; });
    var linkedPeople = active.filter(function (u) { return discordHandle_(u.discord); });
    lines.push('DMs: ' + linkedPeople.length + ' of ' + active.length + ' active members have a Discord username on their portal profile. '
      + 'They get a DM when someone assigns them a task, and when they’re clocked in for more than ' + sessionLimitHours_(cfg) + ' hours.');
    try { discord_(cfg, 'get', '/guilds/' + ctx.guildId + '/members/search?query=' + encodeURIComponent(ctx.bot.name) + '&limit=1'); }
    catch (e) {
      if (e.status !== 403) throw e;
      lines.push('Discord won’t let the bot look members up, so DMs can’t go out. Turn on Server Members Intent: Discord developer portal → your app → Bot → Privileged Gateway Intents.');
    }
  } else {
    lines.push('DMs are off (the DIRECT_MESSAGES script property).');
  }
  lines.push(notificationStatus_(cfg, PropertiesService.getScriptProperties()));
  var index = cfg.directMessages || cfg.notifications ? taskIndexStatus_(cfg, PropertiesService.getScriptProperties()) : null;
  if (index) lines.push(index);
  // Start from now: posts from before setup aren't copied.
  var props = PropertiesService.getScriptProperties();
  channels.forEach(function (c) {
    if (!props.getProperty('ch_' + c.id)) props.setProperty('ch_' + c.id, JSON.stringify({ last: c.last_message_id || '0', tracked: {} }));
  });
  var text = lines.join('\n');
  console.log(text);
  return text;
}

/** Turns the bot off. Announcements already in the portal stay. */
function stop() { stop_(); console.log('Stopped. Run setup() to start again.'); }

/** What the one-minute trigger runs. */
function poll() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still going
  try { return run_({}); }
  catch (e) {
    if (e.rateLimited) { console.warn(e.message + '. Trying again next minute.'); return []; }
    throw e;
  } finally { lock.releaseLock(); }
}

function stop_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'poll') ScriptApp.deleteTrigger(t); });
}

// ───────── One run ─────────

function run_(opts) {
  var cfg = config_();
  var props = PropertiesService.getScriptProperties();
  var log = [];
  var ctx = null;
  var getCtx = function () { return ctx || (ctx = context_(cfg)); };
  // Notifications and DMs first: notifications don't need Discord, so they go out even when it's down
  if (opts.dms !== false && (cfg.directMessages || cfg.notifications)) {
    try { tellPeople_(cfg, getCtx, props, opts.now || Date.now(), log); }
    catch (e) { if (e.rateLimited) throw e; console.warn('Skipped the DMs and notifications this time: ' + e.message); }
  }
  ctx = getCtx();
  var channels = watchedChannels_(cfg, ctx);
  var recheck = opts.recheck !== undefined ? opts.recheck : new Date().getMinutes() % RESCAN_EVERY_MIN === 0;
  var work = [];
  channels.forEach(function (ch) {
    var key = 'ch_' + ch.id;
    var raw = props.getProperty(key);
    if (!raw) { props.setProperty(key, JSON.stringify({ last: ch.last_message_id || '0', tracked: {} })); return; }
    var st = JSON.parse(raw);
    var fresh = !!ch.last_message_id && snowCmp_(ch.last_message_id, st.last) > 0;
    var again = recheck && Object.keys(st.tracked).length > 0;
    if (fresh || again) work.push({ ch: ch, st: st, key: key, full: again });
  });
  if (!work.length) { log.forEach(function (line) { console.log(line); }); return log; }

  var requests = work.map(function (w) {
    var query = w.full ? 'limit=' + SCAN : 'after=' + w.st.last + '&limit=100';
    return Object.assign({ url: discordBase_(cfg) + '/channels/' + w.ch.id + '/messages?' + query }, discordRequest_(cfg, 'get'));
  });
  var responses = UrlFetchApp.fetchAll(requests);
  work.forEach(function (w, i) {
    var messages;
    try { messages = parse_(responses[i], 'Reading #' + w.ch.name); }
    catch (e) {
      if (e.status === 403 || e.status === 404) { CacheService.getScriptCache().put('noaccess_' + w.ch.id, '1', 3600); return; }
      throw e;
    }
    handleChannel_(cfg, ctx, w, messages || [], log);
    props.setProperty(w.key, JSON.stringify(w.st));
  });
  log.forEach(function (line) { console.log(line); });
  return log;
}

function handleChannel_(cfg, ctx, w, messages, log) {
  var st = w.st;
  var sorted = messages.slice().sort(function (a, b) { return snowCmp_(a.id, b.id); });
  var seen = {};
  sorted.forEach(function (m) {
    seen[m.id] = true;
    if (snowCmp_(m.id, st.last) > 0) st.last = m.id;
    handleMessage_(cfg, ctx, w.ch, st, m, log);
  });
  if (w.full) {
    // A post the bot copied that's gone from the channel was deleted in Discord.
    var oldest = sorted.length ? sorted[0].id : null;
    var wholeChannel = sorted.length < SCAN;
    Object.keys(st.tracked).forEach(function (id) {
      if (seen[id]) return;
      if (wholeChannel || (oldest && snowCmp_(id, oldest) >= 0)) {
        if (st.tracked[id].p) { unpublish_(cfg, id); log.push('Took down a post from #' + w.ch.name + ': it was deleted in Discord.'); }
        delete st.tracked[id];
      }
    });
  }
  var cutoff = Date.now() - KEEP_DAYS * 86400000;
  Object.keys(st.tracked).forEach(function (id) { if (snowTime_(id) < cutoff) delete st.tracked[id]; });
}

function handleMessage_(cfg, ctx, ch, st, m, log) {
  if (!m || (m.author && m.author.bot) || (m.type !== 0 && m.type !== 19)) return;
  var roles = m.mention_roles || [];
  var mentioned = (m.mentions || []).some(function (u) { return u.id === ctx.bot.id; })
    || (roles.length > 0 && !!ctx.botRoleId() && roles.indexOf(ctx.botRoleId()) >= 0);
  var prev = st.tracked[m.id];
  var version = m.edited_timestamp || m.timestamp;

  if (!mentioned) {
    if (prev) {
      if (prev.p) { unpublish_(cfg, m.id); log.push('Took down a post from #' + ch.name + ': it no longer mentions the bot.'); }
      delete st.tracked[m.id];
    }
    return;
  }
  if (prev && prev.v === version) return; // already handled this version

  var member = ctx.member(m.author.id);
  var name = displayName_(m.author, member);
  if (!canPost_(cfg, ctx, member)) {
    if (!prev) react_(cfg, ch.id, m.id, EMOJI_NOT_ALLOWED);
    if (prev && prev.p) unpublish_(cfg, m.id);
    st.tracked[m.id] = { v: version, p: false, e: 'perm' };
    log.push('Didn’t post ' + name + '’s message in #' + ch.name + ': only officers can post to the portal.');
    return;
  }

  var aud = audience_(m, ctx);
  if (aud.problem) {
    if (!prev || prev.e !== 'role') reply_(cfg, ch.id, m.id, aud.problem);
    if (prev && prev.p) unpublish_(cfg, m.id);
    st.tracked[m.id] = { v: version, p: false, e: 'role' };
    log.push('Didn’t post ' + name + '’s message in #' + ch.name + ': ' + aud.unknown.join(', ') + ' isn’t linked to a subteam.');
    return;
  }

  var post = toAnnouncement_(m, ch, ctx, member, aud);
  publish_(cfg, m.id, post);
  var forWhom = aud.subteams.length ? 'for ' + aud.subteams.map(function (id) { return teamName_(id, ctx.teams()); }).join(', ') : 'for everyone';
  if (!prev || !prev.p) {
    react_(cfg, ch.id, m.id, EMOJI_POSTED);
    audit_(cfg, 'Posted “' + post.title + '” from #' + ch.name + ' ' + forWhom + ' (sent by ' + name + ')', 'discord-' + m.id);
    log.push('Posted “' + post.title + '” from #' + ch.name + ' ' + forWhom + '.');
  } else {
    log.push('Updated “' + post.title + '” after an edit in #' + ch.name + '.');
  }
  st.tracked[m.id] = { v: version, p: true };
}

// ───────── Who it's for ─────────

function audience_(m, ctx) {
  var everyone = !!m.mention_everyone || /(^|\s)@(everyone|here)\b/.test(m.content || '');
  if (everyone) return { subteams: [], unknown: [] };
  var botRole = ctx.botRoleId();
  var teams = null;
  var subteams = [], unknown = [];
  (m.mention_roles || []).forEach(function (id) {
    if (id === botRole) return;
    teams = teams || ctx.teams();
    var role = ctx.roleById(id) || { id: id, name: id };
    var ids = teamsForRole_(role, teams);
    if (ids.length) ids.forEach(function (x) { subteams.push(x); });
    else unknown.push('@' + role.name);
  });
  subteams = unique_(subteams);
  if (!subteams.length && unknown.length) {
    return {
      unknown: unknown,
      problem: 'Not posted to the portal: ' + unknown.join(', ') + (unknown.length === 1 ? ' isn’t' : ' aren’t') +
        ' linked to a portal subteam yet. An admin can link it in the portal under Admin → Subsidiaries and subteams, then edit your message to try again.',
    };
  }
  return { subteams: subteams, unknown: unknown };
}

// The portal subteams a Discord role stands for. A subteam or subsidiary is linked by putting the
// role's name or ID in its "Discord role" field; one with that field blank matches a role with
// the same name, as long as only one does.
function teamsForRole_(role, teams) {
  var matches = function (item) {
    var ref = String(item.discordRole || '').trim().replace(/^@/, '');
    return !!ref && (ref === role.id || norm_(ref) === norm_(role.name));
  };
  var ids = teams.subteams.filter(matches).map(function (t) { return t.id; });
  teams.subsidiaries.filter(matches).forEach(function (s) {
    teams.subteams.forEach(function (t) { if (t.subsidiaryId === s.id) ids.push(t.id); });
  });
  if (!ids.length) {
    var named = teams.subteams.filter(function (t) { return !t.discordRole && norm_(t.name) === norm_(role.name); });
    if (named.length === 1) ids.push(named[0].id);
    else if (!named.length) {
      var namedSub = teams.subsidiaries.filter(function (s) { return !s.discordRole && norm_(s.name) === norm_(role.name); });
      if (namedSub.length === 1) teams.subteams.forEach(function (t) { if (t.subsidiaryId === namedSub[0].id) ids.push(t.id); });
    }
  }
  return unique_(ids);
}

function canPost_(cfg, ctx, member) {
  if (!member || !member.user) return false;
  if (ctx.guild().owner_id === member.user.id) return true;
  var mine = ctx.roles().filter(function (r) { return r.id === ctx.guildId || (member.roles || []).indexOf(r.id) >= 0; });
  if (mine.some(function (r) { return hasBit_(r.permissions, PERM.ADMINISTRATOR); })) return true;
  if (cfg.posterRoles.length) {
    return mine.some(function (r) { return cfg.posterRoles.some(function (x) { return x === r.id || norm_(x) === norm_(r.name); }); });
  }
  return mine.some(function (r) {
    return hasBit_(r.permissions, PERM.MANAGE_GUILD) || hasBit_(r.permissions, PERM.MANAGE_MESSAGES) || hasBit_(r.permissions, PERM.MENTION_EVERYONE);
  });
}

// ───────── Turning a Discord post into an announcement ─────────

function toAnnouncement_(m, ch, ctx, member, aud) {
  var text = cleanText_(m.content || '', m, ctx);
  var parts = text ? splitTitle_(text) : { title: 'New post in #' + ch.name, body: '' };
  var attachments = (m.attachments || []).length;
  return {
    title: parts.title,
    body: clip_(parts.body, 8000),
    subteams: aud.subteams,
    source: 'discord',
    authorUid: null,
    authorName: displayName_(m.author, member),
    authorPhoto: avatarUrl_(m.author, member, ctx.guildId),
    createdAt: new Date(m.timestamp),
    updatedAt: new Date(m.edited_timestamp || m.timestamp),
    discord: {
      messageId: m.id, channelId: ch.id, channelName: ch.name, guildId: ctx.guildId, attachments: attachments,
      url: 'https://discord.com/channels/' + ctx.guildId + '/' + ch.id + '/' + m.id,
    },
  };
}

function cleanText_(content, m, ctx) {
  var s = String(content);
  // The bot, role and @everyone mentions at the very start or end ("@Portal @Chassis …") say who
  // it's for, so they're dropped. Mentions of people stay, as names.
  var who = '(?:<@!?' + ctx.bot.id + '>|<@&\\d+>|@everyone|@here)';
  s = s.replace(new RegExp('^(?:\\s*' + who + '[\\s,]*)+'), '')
    .replace(new RegExp('(?:[\\s,]*' + who + '\\s*)+$'), '');
  s = s.replace(/<@!?(\d+)>/g, function (all, id) { return id === ctx.bot.id ? '' : '@' + userName_(m, id); })
    .replace(/<@&(\d+)>/g, function (all, id) { var r = ctx.roleById(id); return '@' + (r ? r.name : 'role'); })
    .replace(/(^|\s)@(everyone|here)\b/g, '$1')
    .replace(/<#(\d+)>/g, function (all, id) { return '#' + (ctx.channelNames[id] || 'channel'); })
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<t:(-?\d+)(?::[tTdDfFR])?>/g, function (all, sec) { return Utilities.formatDate(new Date(Number(sec) * 1000), TZ, 'EEE, MMM d, h:mm a'); })
    .replace(/<(https?:\/\/[^\s>]+)>/g, '$1');
  return discordMarkdown_(s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Discord formatting → the portal's short list: **bold**, *italic*, `code`, links and "- " lists.
function discordMarkdown_(s) {
  var out = [];
  var inCode = false;
  s.split('\n').forEach(function (line) {
    if (/^\s*```/.test(line)) { inCode = !inCode; return; }
    if (inCode) { out.push(line); return; }
    out.push(line
      .replace(/^\s*-#\s+/, '')
      .replace(/^\s*>>>\s?/, '').replace(/^\s*>\s?/, '')
      .replace(/^\s*#{1,3}\s+(.+)$/, function (all, t) { return '**' + t.replace(/\*\*/g, '').trim() + '**'; })
      .replace(/__([^_\n]+)__/g, '$1')
      .replace(/~~([^~\n]+)~~/g, '$1')
      .replace(/\|\|([^|\n]+)\|\|/g, '$1')
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/g, '$1*$2*')
      .replace(/^(\s*)\*\s+/, '$1- '));
  });
  // The portal renders a list only when it stands in its own paragraph.
  var item = function (l) { return /^\s*(?:[-•]|\d+[.)])\s+/.test(l); };
  var spaced = [];
  out.forEach(function (line, i) {
    if (i > 0 && line.trim() && out[i - 1].trim() && item(line) !== item(out[i - 1])) spaced.push('');
    spaced.push(line);
  });
  return spaced.join('\n');
}

// A short first line becomes the title. One long paragraph keeps its first sentence as the title.
function splitTitle_(text) {
  var lines = text.split('\n');
  var first = lines[0].trim();
  var rest = lines.slice(1).join('\n').trim();
  var plain = function (x) { return x.replace(/\*\*|\*/g, '').trim(); };
  if (first.length <= 100) return { title: clip_(plain(first).replace(/:$/, ''), 160), body: rest };
  var sentence = /^(.{10,110}?[.!?])(\s|$)/.exec(plain(first));
  return { title: clip_(sentence ? sentence[1] : plain(first), 110), body: text };
}

function displayName_(user, member) {
  return (member && member.nick) || user.global_name || user.username || 'Someone';
}

function userName_(m, id) {
  var u = (m.mentions || []).filter(function (x) { return x.id === id; })[0];
  return u ? (u.global_name || u.username) : 'someone';
}

function avatarUrl_(user, member, guildId) {
  if (member && member.avatar) return 'https://cdn.discordapp.com/guilds/' + guildId + '/users/' + user.id + '/avatars/' + member.avatar + '.png?size=128';
  if (user.avatar) return 'https://cdn.discordapp.com/avatars/' + user.id + '/' + user.avatar + '.png?size=128';
  return null;
}

// ───────── Discord ─────────

// Discord turns away most requests that come straight from Apps Script (403 "internal network error", code
// 40333), because Apps Script always sends a browser-like user agent. With DISCORD_RELAY_URL set, requests go
// through the club's relay (discord-relay/worker.js), which passes them on as a bot; the relay key proves
// they're from this script.
function discordBase_(cfg) { return cfg.relayUrl ? cfg.relayUrl + '/api/v10' : API; }

function discordRequest_(cfg, method, body) {
  var headers = { Authorization: 'Bot ' + cfg.token };
  if (cfg.relayUrl) headers['X-Relay-Key'] = cfg.relayKey;
  var req = { method: method, headers: headers, muteHttpExceptions: true };
  if (body !== undefined) { req.contentType = 'application/json'; req.payload = JSON.stringify(body); }
  return req;
}

function discord_(cfg, method, path, body) {
  var what = 'Discord ' + method.toUpperCase() + ' ' + path.split('?')[0];
  for (var attempt = 0; ; attempt++) {
    try { return parse_(UrlFetchApp.fetch(discordBase_(cfg) + path, discordRequest_(cfg, method, body)), what); }
    catch (e) {
      // A short rate limit (common on reactions) is worth one wait; anything longer waits for the next run.
      if (e.rateLimited && attempt === 0 && e.retryAfter <= 2) { Utilities.sleep(Math.ceil(e.retryAfter * 1000) + 50); continue; }
      throw e;
    }
  }
}

function react_(cfg, channelId, messageId, emoji) {
  try { discord_(cfg, 'put', '/channels/' + channelId + '/messages/' + messageId + '/reactions/' + encodeURIComponent(emoji) + '/@me'); }
  catch (e) { console.warn('Couldn’t add the ' + emoji + ' reaction: ' + e.message); }
}

function reply_(cfg, channelId, messageId, text) {
  try {
    discord_(cfg, 'post', '/channels/' + channelId + '/messages', {
      content: text,
      message_reference: { message_id: messageId, fail_if_not_exists: false },
      allowed_mentions: { parse: [], replied_user: false },
    });
  } catch (e) { console.warn('Couldn’t reply in Discord: ' + e.message); }
}

function context_(cfg) {
  var cache = CacheService.getScriptCache();
  var cached = function (key, seconds, load) {
    var hit = cache.get(key);
    if (hit) return JSON.parse(hit);
    var value = load();
    try { cache.put(key, JSON.stringify(value), seconds); } catch (e) { /* too big to cache; fine */ }
    return value;
  };
  var bot = cached('bot', 21600, function () { var me = discord_(cfg, 'get', '/users/@me'); return { id: me.id, name: me.username }; });
  var guildId = cfg.guildId || guildId_(cfg);
  var roles = null, guild = null, teams = null, members = {};
  var ctx = {
    bot: bot,
    guildId: guildId,
    channelNames: {},
    roles: function () { return roles || (roles = cached('roles_' + guildId, 600, function () { return discord_(cfg, 'get', '/guilds/' + guildId + '/roles'); })); },
    guild: function () {
      return guild || (guild = cached('guild_' + guildId, 3600, function () {
        var g = discord_(cfg, 'get', '/guilds/' + guildId);
        return { id: g.id, name: g.name, owner_id: g.owner_id };
      }));
    },
    teams: function () {
      return teams || (teams = {
        subteams: listDocs_(cfg, 'subteams').filter(function (t) { return !t.archived; }),
        subsidiaries: listDocs_(cfg, 'subsidiaries'),
      });
    },
    member: function (uid) {
      if (!(uid in members)) {
        try { members[uid] = discord_(cfg, 'get', '/guilds/' + guildId + '/members/' + uid); }
        catch (e) { if (e.rateLimited) throw e; members[uid] = null; }
      }
      return members[uid];
    },
    roleById: function (id) { return ctx.roles().filter(function (r) { return r.id === id; })[0] || null; },
    // The role Discord gives the bot itself, in case someone picks it instead of the bot.
    botRoleId: function () {
      var r = ctx.roles().filter(function (x) { return x.tags && x.tags.bot_id === bot.id; })[0];
      return r ? r.id : null;
    },
  };
  return ctx;
}

function guildId_(cfg) {
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty('GUILD_ID_FOUND');
  if (saved) return saved;
  var guilds = discord_(cfg, 'get', '/users/@me/guilds');
  if (guilds.length !== 1) {
    throw new Error(guilds.length
      ? 'The bot is in ' + guilds.length + ' Discord servers (' + guilds.map(function (g) { return g.name + ': ' + g.id; }).join(', ') + '). Add DISCORD_GUILD_ID with the right one.'
      : 'The bot isn’t in a Discord server yet. Invite it with the link from SETUP.md, step 8.');
  }
  props.setProperty('GUILD_ID_FOUND', guilds[0].id);
  return guilds[0].id;
}

function watchedChannels_(cfg, ctx) {
  var cache = CacheService.getScriptCache();
  var all = discord_(cfg, 'get', '/guilds/' + ctx.guildId + '/channels');
  all.forEach(function (c) { ctx.channelNames[c.id] = c.name; });
  return all.filter(function (c) {
    return (c.type === 0 || c.type === 5)
      && (!cfg.channels.length || cfg.channels.some(function (x) { return x === c.id || norm_(x) === norm_(c.name); }))
      && !cache.get('noaccess_' + c.id);
  });
}

// ───────── Telling people: Discord DMs and portal notifications ─────────
// The bot tells members about things in the portal in two ways:
//   - Notifications on their phones and computers, from every device where they turned notifications on
//     in the portal (Your profile → Notifications). They pop up as ER Portal, even with the portal closed.
//     The relay (discord-relay/worker.js) encrypts each one and hands it to the device's push service.
//   - Discord DMs, for people with a Discord username on their portal profile (new tasks and long
//     clock-ins only). See dmSender_.
// What it tells them about:
//   every minute
//     - events starting in the next 15 minutes, for their subteams or for everyone (notification)
//     - a test, when someone presses "Send a test" in the portal (notification)
//   every five minutes
//     - a task someone just assigned them: once per task and person, and again only if they're taken
//       off it and put back on. Assigning yourself sends nothing. (notification and DM)
//     - a clock-in that has run longer than the portal's "Longest session without approval" (Admin →
//       Settings, 10 hours unless an admin changed it): once per session (notification and DM)
//     - a new announcement for their subteams or for everyone (notification)
//   once a day, at 4 PM
//     - their tasks due tomorrow that aren't done (notification)
// Each person can turn any of these off under Your profile → Notifications (users/{uid}.notify). People
// with no Discord username, who aren't in the server, or whose Discord settings block DMs from server
// members get no DM, and the run log says who and why.

var DM_EVERY_MIN = 5;          // how often the five-minute checks run
var DM_TASK_DAYS = 3;          // a task last changed longer ago than this is old news: nobody's told
var EVENT_REMIND_MIN = 15;     // event reminders go out this many minutes before the start
var DUE_HOUR = 16;             // "due tomorrow" goes out at 4 PM Pacific (not after 9 PM, if the bot was off)
var ANNOUNCE_WINDOW_MIN = 60;  // announcements from the last hour count as new
var PUSH_BATCH = 4;            // notifications per request to the relay, under Cloudflare's free-plan limits
var USER_FIELDS = ['name', 'status', 'discord', 'subteams', 'notify'];

function tellPeople_(cfg, getCtx, props, now, log) {
  var out = outbox_(cfg, getCtx, log);
  var due = now - Number(props.getProperty('DM_LAST') || 0) >= DM_EVERY_MIN * 60000 - 20000; // the five-minute checks
  // A notification check that fails is skipped this time without holding up the others
  var guard = function (what, fn) {
    try { fn(); } catch (e) { if (e.rateLimited) throw e; console.warn('Skipped ' + what + ' this time: ' + e.message); }
  };
  try {
    if (cfg.notifications) {
      out.key = pushKey_(cfg, props, now, log);
      if (out.key && due) guard('the next event', function () { nextEvent_(cfg, props, now); });
      if (out.key) guard('the event reminders', function () { everyMinute_(cfg, out, props, now); });
    }
    if (!due) return;
    props.setProperty('DM_LAST', String(now));
    longSessions_(cfg, out, props, now);
    newTasks_(cfg, out, props, now);
    if (out.key) guard('the announcement notifications', function () { announcements_(cfg, out, props, now); });
    guard('the daily task check', function () { dailyTasks_(cfg, out, props, now); });
  } finally {
    try { out.flush(); } catch (e) { console.warn('Notifications didn’t go out this time: ' + e.message); }
  }
}

// Collects what to tell whom. Notifications go out together at the end of the run (flush); DMs right away.
function outbox_(cfg, getCtx, log) {
  var people = null, devices = null, dm = null, queue = [], stale = {};
  var out = {
    key: null,   // the notification key devices signed up with; none means no notifications this run
    people: function () {
      if (!people) { people = {}; listDocs_(cfg, 'users', USER_FIELDS).forEach(function (u) { people[u.id] = u; }); }
      return people;
    },
    person: function (uid) { return out.people()[uid] || null; },
    // Active members hear about everything they haven't turned off
    wants: function (u, kind) { return !!u && u.status === 'active' && !(u.notify && u.notify[kind] === false); },
    // Tells someone something on each of their devices and, if msg.dm is set, in a Discord DM.
    // Returns how the DM went: 'sent', 'skipped' (no use trying again), 'later' or 'off' (none was due).
    send: function (uid, msg) {
      var u = out.person(uid);
      if (!out.wants(u, msg.kind)) return 'off';
      if (out.key && !msg.skipPush) out.devicesOf(uid).forEach(function (d) { out.queue(d, msg); });
      if (!msg.dm || !cfg.directMessages) return 'off';
      if (!dm) dm = dmSender_(cfg, getCtx, log, out.person);
      return dm.send(uid, msg.dm, msg.about);
    },
    devicesOf: function (uid) {
      if (!devices) {
        devices = {};
        listDocs_(cfg, 'pushSubs').forEach(function (d) {
          // Signed up with an older key (RELAY_KEY changed): it can't get notifications any more. The portal
          // signs the device up again the next time its owner opens it.
          if (d.key !== out.key) { stale[d.id] = true; return; }
          (devices[d.uid] = devices[d.uid] || []).push(d);
        });
      }
      return devices[uid] || [];
    },
    queue: function (d, msg) {
      queue.push({ device: d, kind: msg.kind, message: {
        endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, ttl: Math.round(msg.ttl || 86400), urgency: msg.urgency || 'normal',
        payload: { title: msg.title, body: msg.body || '', url: msg.url || '#/', tag: msg.tag || msg.kind, kind: msg.kind },
      } });
    },
    flush: function () {
      Object.keys(stale).forEach(function (id) { forgetDevice_(cfg, id); });
      if (!queue.length) return;
      var batches = [];
      for (var i = 0; i < queue.length; i += PUSH_BATCH) batches.push(queue.slice(i, i + PUSH_BATCH));
      var contact = (cfg.portalUrl.match(/^https:\/\/[^/]+/) || ['https://engineeringrenaissance.org'])[0];
      var responses = UrlFetchApp.fetchAll(batches.map(function (b) {
        return {
          url: cfg.relayUrl + '/push', method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          headers: { 'X-Relay-Key': cfg.relayKey },
          payload: JSON.stringify({ contact: contact, messages: b.map(function (q) { return q.message; }) }),
        };
      }));
      var sent = 0, gone = {}, failed = [], kinds = {};
      responses.forEach(function (res, i) {
        var results;
        try { results = (parse_(res, 'Sending notifications through the relay') || {}).results || []; }
        catch (e) { failed.push(e.message); return; }
        batches[i].forEach(function (q, j) {
          var r = results[j] || {};
          if (r.status >= 200 && r.status < 300) { sent++; kinds[q.kind] = (kinds[q.kind] || 0) + 1; }
          else if (r.gone || r.bad) gone[q.device.id] = true;
          else failed.push((r.status || 'no answer') + (r.error ? ': ' + r.error : ''));
        });
      });
      Object.keys(gone).forEach(function (id) { forgetDevice_(cfg, id); });
      log.push('Notifications: ' + sent + ' of ' + queue.length + ' sent'
        + (sent ? ' (' + Object.keys(kinds).map(function (k) { return kinds[k] + ' ' + KIND_LABEL[k]; }).join(', ') + ')' : '')
        + (Object.keys(gone).length ? '; ' + Object.keys(gone).length + ' device(s) had turned them off and were forgotten' : '') + '.');
      if (failed.length) console.warn('Some notifications didn’t go out: ' + unique_(failed).slice(0, 5).join('; '));
    },
  };
  return out;
}

var KIND_LABEL = { events: 'event reminders', assigned: 'new tasks', due: 'due tomorrow', announcements: 'announcements', clock: 'long clock-ins', test: 'tests' };

function forgetDevice_(cfg, id) {
  try { firestore_(cfg, 'delete', 'pushSubs/' + encodeURIComponent(id)); }
  catch (e) { if (e.status !== 404) console.warn('Couldn’t forget a device: ' + e.message); }
}

// The public key devices sign up with, from the relay, published in config/push for the portal to read.
// Checked every hour (every 10 minutes until it works); the last one that worked is used in between.
function pushKey_(cfg, props, now, log, force) {
  var key = props.getProperty('PUSH_KEY');
  var wait = (key ? 60 : 10) * 60000;
  if (!force && now - Number(props.getProperty('PUSH_KEY_AT') || 0) < wait) return key;
  props.setProperty('PUSH_KEY_AT', String(now));
  var fresh;
  try {
    var res = UrlFetchApp.fetch(cfg.relayUrl + '/push/key', { method: 'get', headers: { 'X-Relay-Key': cfg.relayKey }, muteHttpExceptions: true });
    if (res.getResponseCode() === 404) {
      throw new Error('the relay can’t send them yet. Paste the new discord-relay/worker.js into its Cloudflare Worker and click Deploy (SETUP.md, step 8d).');
    }
    fresh = (parse_(res, 'Asking the relay for the notification key') || {}).publicKey;
    if (!/^[A-Za-z0-9_-]{86,88}$/.test(fresh || '')) throw new Error('the relay sent back something that isn’t a notification key.');
    var doc = null;
    try { doc = fsDoc_(firestore_(cfg, 'get', 'config/push')); } catch (e) { if (e.status !== 404) throw e; }
    if (!doc || doc.publicKey !== fresh) {
      firestore_(cfg, 'patch', 'config/push', { fields: fsFields_({ publicKey: fresh, updatedAt: new Date(now) }) });
      log.push(key && key !== fresh
        ? 'Notifications: the relay’s key changed (a new RELAY_KEY?). Devices sign up again by themselves the next time people open the portal.'
        : 'Notifications: published the key devices sign up with. Members can turn notifications on under Your profile.');
    }
  } catch (e) {
    if (force) throw e;
    console.warn('Notifications: ' + e.message);
    return key;
  }
  props.setProperty('PUSH_KEY', fresh);
  return fresh;
}

// Every minute: test requests, and the events about to start. Events are only queried in the quarter hour
// before the next one; the five-minute check notes when that is (NEXT_EVENT: its start, or 0 for none).
function everyMinute_(cfg, out, props, now) {
  var next = props.getProperty('NEXT_EVENT');
  var soon = next === null || (Number(next) > 0 && Number(next) - now <= (EVENT_REMIND_MIN + 1) * 60000);
  var requests = [queryRequest_(cfg, 'pushSubs', [['testAt', 'GREATER_THAN', new Date(now - 10 * 60000)]], 20)];
  if (soon) requests.push(queryRequest_(cfg, 'events', [['start', 'GREATER_THAN', new Date(now)], ['start', 'LESS_THAN_OR_EQUAL', new Date(now + EVENT_REMIND_MIN * 60000)]], 50));
  var res = UrlFetchApp.fetchAll(requests);
  pushTests_(out, props, rows_(res[0], 'Reading test requests'));
  if (soon) eventReminders_(out, props, now, rows_(res[1], 'Reading the events about to start'));
}

function nextEvent_(cfg, props, now) {
  var first = query_(cfg, 'events', [['start', 'GREATER_THAN', new Date(now)]], 1, 'start')[0];
  props.setProperty('NEXT_EVENT', String(first && first.start instanceof Date ? first.start.getTime() : 0));
}

// One reminder per event and start time, so moving an event sends a new one.
function eventReminders_(out, props, now, events) {
  var told = JSON.parse(props.getProperty('PUSH_EVENTS') || '{}'), keep = {};
  Object.keys(told).forEach(function (k) { if (told[k] > now - 3600000) keep[k] = told[k]; });
  events.forEach(function (ev) {
    var start = ev.start instanceof Date ? ev.start.getTime() : NaN;
    if (!(start > now)) return;
    var key = ev.id + '@' + start;
    if (keep[key]) return;
    keep[key] = start;
    var mins = Math.max(1, Math.round((start - now) / 60000));
    var msg = {
      kind: 'events',
      title: (mins === 1 ? 'In 1 minute: ' : 'In ' + mins + ' minutes: ') + clip_(ev.title || 'Event', 100),
      body: [timeRange_(ev.start, ev.end), clip_(ev.location || '', 80)].filter(Boolean).join(' · '),
      url: '#/calendar', tag: 'ev-' + ev.id, ttl: (start - now) / 1000 + 600, urgency: 'high',
    };
    forTeams_(out.people(), ev.subteams).forEach(function (u) { out.send(u.id, msg); });
  });
  props.setProperty('PUSH_EVENTS', JSON.stringify(keep));
}

// "Send a test" in the portal stamps the device's testAt; it gets one test, on that device only.
function pushTests_(out, props, devices) {
  var done = JSON.parse(props.getProperty('PUSH_TESTS') || '{}'), keep = {};
  devices.forEach(function (d) {
    var at = d.testAt instanceof Date ? d.testAt.getTime() : 0;
    keep[d.id] = at;
    if (done[d.id] === at || d.key !== out.key) return;
    var u = out.person(d.uid);
    if (!u || u.status !== 'active') return;
    out.queue(d, {
      kind: 'test', title: 'Notifications are on', body: 'This is how the portal will reach you on ' + (d.device || 'this device') + '.',
      url: '#/profile/notifications', tag: 'test', ttl: 600, urgency: 'high',
    });
  });
  props.setProperty('PUSH_TESTS', JSON.stringify(keep));
}

// Everyone still clocked in past the limit hears about it once per session. DM_LONG remembers each session:
// 1 once they've been told, 'dm' when the notification went out but the DM is still to send.
function longSessions_(cfg, out, props, now) {
  var hours = sessionLimitHours_(cfg);
  var told = JSON.parse(props.getProperty('DM_LONG') || '{}'), keep = {};
  listDocs_(cfg, 'presence').forEach(function (p) {
    var start = p.start instanceof Date ? p.start.getTime() : NaN;
    if (!p.uid || !p.entryId || !(now - start > hours * 3600000)) return;
    if (told[p.entryId] === 1) { keep[p.entryId] = 1; return; }
    var since = Utilities.formatDate(new Date(start), TZ, 'EEE h:mm a');
    var dm = out.send(p.uid, {
      kind: 'clock', title: 'Still clocked in?',
      body: 'Since ' + since + '. If you’ve left, clock out and say when you actually left.',
      url: '#/', tag: 'clock-' + p.entryId, ttl: 6 * 3600, urgency: 'normal', skipPush: told[p.entryId] === 'dm',
      dm: 'You’ve been clocked in to the portal for more than ' + hours + ' hours, since ' + since + '. If you’ve left, open the portal, clock out and '
        + 'say when you actually left. Sessions this long need a lead’s OK: ' + cfg.portalUrl,
      about: 'a ' + Math.floor((now - start) / 3600000) + '-hour clock-in',
    });
    keep[p.entryId] = dm === 'later' ? 'dm' : 1;
  });
  props.setProperty('DM_LONG', JSON.stringify(keep));
}

function sessionLimitHours_(cfg) {
  try {
    var h = Number(fsDoc_(firestore_(cfg, 'get', 'config/settings')).maxSessionHours);
    return h > 0 ? h : 10;
  } catch (e) {
    if (e.status === 404) return 10; // no settings saved yet: the portal's default
    throw e;
  }
}

// New assignments. Each check reads only the tasks changed since the last one, space by space (the first
// check after a space appears reads all of its tasks). Who has heard about each task lives in a script
// property, dmt_<task id>: the portal user ids, comma-separated; "uid~" means their notification went out
// but the DM is still to send. The very first run only takes note of who's assigned what, so nobody hears
// about tasks from before the bot started.
function newTasks_(cfg, out, props, now) {
  var first = !props.getProperty('DM_TASKS_SINCE');
  var seen = Number(props.getProperty('TASKS_SEEN') || 0);
  var known = (props.getProperty('TASK_SPACES') || '').split(',');
  var spaces = spaceList_(cfg), names = {}, since = {}, channels = {};
  spaces.forEach(function (sp) {
    names[sp.id] = sp.name;
    if (/^\d{15,22}$/.test(sp.channel || '')) channels[sp.id] = sp.channel;
    since[sp.id] = !first && seen && known.indexOf(sp.id) >= 0 ? seen - 120000 : 0; // two minutes' overlap
  });
  var tasks = changedTasks_(cfg, spaces, since, props, now), byId = {}, all = props.getProperties();
  tasks.forEach(function (t) { byId[t.id] = t; });
  // Tasks with a DM still to send are read again even if they haven't changed (DM_OWED: task id → space id)
  var owed = JSON.parse(props.getProperty('DM_OWED') || '{}'), stillOwed = {};
  Object.keys(owed).forEach(function (id) {
    if (byId[id]) return;
    var t = task_(cfg, owed[id], id);
    if (t) { if (!t.spaceId) t.spaceId = owed[id]; byId[id] = t; tasks.push(t); }
  });
  tasks.forEach(function (t) {
    var key = 'dmt_' + t.id;
    var assignees = unique_((t.assignees || []).filter(Boolean));
    if (t.status === 'done') return;                              // kept, so reopening it soon after tells nobody again
    if (!assignees.length) { if (all[key]) props.deleteProperty(key); return; }
    var told = String(all[key] || '').split(',').filter(Boolean).map(function (e) { return { uid: e.replace(/~$/, ''), owed: /~$/.test(e) }; })
      .filter(function (e) { return assignees.indexOf(e.uid) >= 0; });
    var updated = t.updatedAt instanceof Date ? t.updatedAt.getTime() : 0;
    var recent = now - updated <= DM_TASK_DAYS * 86400000;
    var fresh = [];                                               // people newly on this task, for the space's channel
    assignees.forEach(function (uid) {
      var entry = told.filter(function (e) { return e.uid === uid; })[0];
      if (entry && !entry.owed) return;
      if (entry && !recent) { entry.owed = false; return; }       // the DM never went: old news now, give up
      if (!entry && !first && recent) fresh.push(uid);            // the channel hears about it even if they assigned it to themselves
      if (!entry && (first || !recent || uid === t.createdBy)) { told.push({ uid: uid }); return; }
      var main = t.parentId ? byId[t.parentId] || (byId[t.parentId] = task_(cfg, t.spaceId, t.parentId)) : null;
      var about = [main ? 'part of ' + clip_(main.title || 'Untitled', 80) : '', names[t.spaceId] ? '#' + names[t.spaceId] : '',
        t.due ? 'due ' + dueDate_(t.due) : '', t.priority === 'high' ? 'high priority' : ''].filter(Boolean);
      var title = clip_(t.title || 'Untitled', 200);
      var dm = out.send(uid, {
        kind: 'assigned', title: 'New task: ' + clip_(title, 100), body: about.length ? capital_(about.join(' · ')) : 'Assigned to you',
        url: '#/tasks', tag: 'task-' + t.id, ttl: 3 * 86400, urgency: 'normal', skipPush: !!entry,
        dm: 'You have a new task on the portal: **' + title + '**' + (about.length ? ' (' + about.join(', ') + ')' : '') + '. Your tasks: ' + cfg.portalUrl + '#/tasks',
        about: 'the task "' + clip_(t.title || 'Untitled', 60) + '"',
      });
      if (entry) entry.owed = dm === 'later';
      else told.push({ uid: uid, owed: dm === 'later' });
    });
    var value = told.map(function (e) { return e.uid + (e.owed ? '~' : ''); }).join(',');
    if (value !== (all[key] || '')) props.setProperty(key, value);
    // After the record above is saved, so a failed post can never make the DMs go out twice
    if (fresh.length && channels[t.spaceId]) taskToChannel_(cfg, out, channels[t.spaceId], t, fresh, names[t.spaceId], byId);
    if (/~/.test(value)) stillOwed[t.id] = t.spaceId;
  });
  props.setProperty('DM_OWED', JSON.stringify(stillOwed));
  props.setProperty('TASKS_SEEN', String(now));
  props.setProperty('TASK_SPACES', spaces.map(function (sp) { return sp.id; }).join(','));
  if (first) props.setProperty('DM_TASKS_SINCE', new Date(now).toISOString());
}

// A space can name a Discord channel (Space settings in the portal, admins only). Each time one of its tasks
// is assigned, the bot posts it there once, so the whole channel sees it. The person still gets their DM.
// Names are plain text, not mentions: nobody is pinged twice. A post that fails is logged, not retried.
function taskToChannel_(cfg, out, channelId, t, uids, spaceName, byId) {
  var who = uids.map(function (uid) { return (out.person(uid) || {}).name || 'a member'; });
  var main = t.parentId && byId[t.parentId] ? byId[t.parentId] : null;
  var about = [t.due ? 'due ' + dueDate_(t.due) : '', t.priority === 'high' ? 'high priority' : '', main ? 'part of ' + clip_(main.title || 'Untitled', 80) : ''].filter(Boolean);
  var by = t.createdBy && uids.indexOf(t.createdBy) < 0 ? (out.person(t.createdBy) || {}).name : '';
  var text = '📌 **' + clip_(t.title || 'Untitled', 200) + '** → ' + who.join(', ')
    + (about.length ? '\n' + capital_(about.join(' · ')) : '')
    + '\n' + (by ? 'Assigned by ' + by + ' · ' : '') + '<' + cfg.portalUrl + '#/s/' + t.spaceId + '/board?task=' + t.id + '>';
  try {
    discord_(cfg, 'post', '/channels/' + channelId + '/messages', { content: text, allowed_mentions: { parse: [] } });
  } catch (e) {
    console.warn('Couldn’t post the task "' + clip_(t.title || 'Untitled', 60) + '" in the Discord channel set for #' + (spaceName || t.spaceId) + ': '
      + (e.status === 403 || e.status === 404 ? 'the bot can’t see or write in that channel. Add the bot to the channel, or fix the channel in the space’s settings.' : e.message));
  }
}

// Spaces' ids, names and Discord channels, remembered for ten minutes
function spaceList_(cfg) {
  var cache = CacheService.getScriptCache(), hit = cache.get('space_list');
  if (hit) return JSON.parse(hit);
  var list = listDocs_(cfg, 'spaces', ['name', 'discordChannel']).map(function (s) { return { id: s.id, name: s.name || '', channel: s.discordChannel || '' }; });
  try { cache.put('space_list', JSON.stringify(list), 600); } catch (e) { /* too big to cache; fine */ }
  return list;
}

// The tasks changed after since[space id] (every task, for 0). Spaces the bot already knows go in one query
// across all spaces, once Firestore has the index it needs (checkSetup gives the link); until then, and for
// new spaces, one query per space, sent together.
function changedTasks_(cfg, spaces, since, props, now) {
  var known = spaces.filter(function (sp) { return since[sp.id]; });
  var each = spaces.filter(function (sp) { return !since[sp.id]; });
  var out = [], seen = {};
  var add = function (t, spaceId) {
    if (!t.spaceId) t.spaceId = spaceId;
    if (!seen[t.spaceId + '/' + t.id]) { seen[t.spaceId + '/' + t.id] = true; out.push(t); }
  };
  if (known.length && Number(props.getProperty('TASK_INDEX_RETRY') || 0) <= now) {
    var from = Math.min.apply(null, known.map(function (sp) { return since[sp.id]; }));
    try {
      firestore_(cfg, 'post', ':runQuery', { structuredQuery: { from: [{ collectionId: 'tasks', allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: fsValue_(new Date(from)) } } } })
        .forEach(function (r) { if (r.document) add(fsDoc_(r.document), r.document.name.split('/').slice(-3)[0]); });
      known = [];
    } catch (e) {
      if (e.status !== 400) throw e;
      taskIndexMissing_(props, e, now);
    }
  }
  each = each.concat(known);
  if (!each.length) return out;
  var responses = UrlFetchApp.fetchAll(each.map(function (sp) {
    var q = { from: [{ collectionId: 'tasks' }] };
    if (since[sp.id]) q.where = { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: fsValue_(new Date(since[sp.id])) } };
    return firestoreRequest_(cfg, 'post', 'spaces/' + sp.id + ':runQuery', { structuredQuery: q });
  }));
  responses.forEach(function (res, i) {
    rows_(res, 'Reading the tasks in ' + (each[i].name || each[i].id)).forEach(function (t) { add(t, each[i].id); });
  });
  return out;
}

// Firestore needs an index to look for changed tasks across every space at once. Until someone adds it (the
// error carries a link that creates it), the bot asks space by space, and tries again every six hours.
function taskIndexMissing_(props, e, now) {
  props.setProperty('TASK_INDEX_RETRY', String(now + 6 * 3600000));
  var link = (String(e.message).match(/https:\/\/console\.firebase\.google\.com\/[^\s"']+/) || [])[0];
  if (link) props.setProperty('TASK_INDEX_LINK', link);
}

// For checkSetup: whether the bot can read changed tasks in one request
function taskIndexStatus_(cfg, props) {
  try {
    firestore_(cfg, 'post', ':runQuery', { structuredQuery: { from: [{ collectionId: 'tasks', allDescendants: true }], limit: 1,
      where: { fieldFilter: { field: { fieldPath: 'updatedAt' }, op: 'GREATER_THAN', value: fsValue_(new Date()) } } } });
    props.deleteProperty('TASK_INDEX_RETRY');
    return null;
  } catch (e) {
    if (e.status !== 400) return null;
    taskIndexMissing_(props, e, Date.now());
    var link = props.getProperty('TASK_INDEX_LINK');
    return 'Tasks: the bot checks them space by space. One index lets it check them all in one request, which keeps it well '
      + 'inside Google’s daily limits as spaces add up' + (link ? ': open ' + link + ' and click Save.' : ' (SETUP.md, step 8d).');
  }
}

// Tasks live under each space (spaces/{id}/tasks), so one query asks for every collection named tasks.
// If Firestore refuses that, the bot reads space by space instead.
function allTasks_(cfg) {
  try {
    var rows = firestore_(cfg, 'post', ':runQuery', { structuredQuery: { from: [{ collectionId: 'tasks', allDescendants: true }] } }) || [];
    return rows.filter(function (r) { return r.document; }).map(function (r) { return fsDoc_(r.document); });
  } catch (e) {
    if (e.status !== 400) throw e;
    var out = [];
    listDocs_(cfg, 'spaces').forEach(function (sp) {
      listDocs_(cfg, 'spaces/' + sp.id + '/tasks').forEach(function (t) { if (!t.spaceId) t.spaceId = sp.id; out.push(t); });
    });
    return out;
  }
}

function task_(cfg, spaceId, id) {
  try { return fsDoc_(firestore_(cfg, 'get', 'spaces/' + spaceId + '/tasks/' + id)); }
  catch (e) { if (e.status === 404) return null; throw e; }
}

// Once a day, from 4 PM: everyone's tasks due tomorrow, and the task records above for tasks that are gone
// (or done for a month) are forgotten. It reads every task, so it runs once a day.
function dailyTasks_(cfg, out, props, now) {
  var day = Utilities.formatDate(new Date(now), TZ, 'yyyy-MM-dd');
  var hour = Number(Utilities.formatDate(new Date(now), TZ, 'H'));
  if (hour < DUE_HOUR || props.getProperty('TASKS_DAY') === day) return;
  var tasks = allTasks_(cfg);
  props.setProperty('TASKS_DAY', day);
  if (out.key && hour < DUE_HOUR + 5) dueTomorrow_(cfg, out, tasks, now);
  var keep = {};
  tasks.forEach(function (t) {
    var updated = t.updatedAt instanceof Date ? t.updatedAt.getTime() : 0;
    if (t.status === 'done' ? now - updated < 30 * 86400000 : (t.assignees || []).length) keep['dmt_' + t.id] = true;
  });
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) { if (k.indexOf('dmt_') === 0 && !keep[k]) props.deleteProperty(k); });
}

function dueTomorrow_(cfg, out, tasks, now) {
  var tomorrow = Utilities.formatDate(new Date(now + 86400000), TZ, 'yyyy-MM-dd');
  var names = {}, mine = {};
  spaceList_(cfg).forEach(function (sp) { names[sp.id] = sp.name; });
  tasks.forEach(function (t) {
    if (t.due !== tomorrow || t.status === 'done') return;
    unique_((t.assignees || []).filter(Boolean)).forEach(function (uid) { (mine[uid] = mine[uid] || []).push(t); });
  });
  Object.keys(mine).forEach(function (uid) {
    var list = mine[uid], one = list.length === 1 ? list[0] : null;
    out.send(uid, {
      kind: 'due',
      title: one ? 'Due tomorrow: ' + clip_(one.title || 'Untitled', 100) : list.length + ' of your tasks are due tomorrow',
      body: one
        ? capital_([names[one.spaceId] ? '#' + names[one.spaceId] : '', one.priority === 'high' ? 'high priority' : '', one.status === 'blocked' ? 'marked blocked' : ''].filter(Boolean).join(' · ') || 'Open your tasks to update it')
        : list.slice(0, 3).map(function (t) { return clip_(t.title || 'Untitled', 50); }).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : ''),
      url: '#/tasks', tag: 'due-' + tomorrow, ttl: 20 * 3600, urgency: 'normal',
    });
  });
}

// New announcements, for the subteams they're for (or everyone). Not to whoever wrote them, and not
// hidden ones. ANN_TOLD remembers the ones from the last hour that were already handled.
function announcements_(cfg, out, props, now) {
  var rows = query_(cfg, 'announcements', [['createdAt', 'GREATER_THAN', new Date(now - ANNOUNCE_WINDOW_MIN * 60000)]], 25);
  var raw = props.getProperty('ANN_TOLD'), told = raw ? JSON.parse(raw) : null, keep = {};
  rows.forEach(function (a) {
    keep[a.id] = 1;
    if (!told || told[a.id] || a.hidden) return; // the first run only takes note of what's there
    var msg = {
      kind: 'announcements', title: clip_(a.title || 'New announcement', 120), body: clip_(plainText_(a.body), 160),
      url: '#/announcements', tag: 'an-' + a.id, ttl: 2 * 86400, urgency: 'normal',
    };
    forTeams_(out.people(), a.subteams).forEach(function (u) { if (u.id !== a.authorUid) out.send(u.id, msg); });
  });
  props.setProperty('ANN_TOLD', JSON.stringify(keep));
}

// Active members in any of these subteams; everyone when there are none
function forTeams_(people, teams) {
  teams = (teams || []).filter(Boolean);
  return Object.keys(people).map(function (k) { return people[k]; }).filter(function (u) {
    return u.status === 'active' && (!teams.length || (u.subteams || []).some(function (s) { return teams.indexOf(s) >= 0; }));
  });
}

// Sends a DM to a portal member. Returns 'sent', 'skipped' (won't work until something changes, so
// don't try again) or 'later' (worth another try next time).
function dmSender_(cfg, getCtx, log, person) {
  var cache = CacheService.getScriptCache();
  return {
    send: function (uid, text, about) {
      var u = person(uid) || {}, name = u.name || 'A member', handle = discordHandle_(u.discord);
      var skip = function (why) { log.push('No DM to ' + name + ' about ' + about + ': ' + why + '.'); return 'skipped'; };
      if (!handle) return skip('no Discord username on their portal profile');
      var ctx, id;
      try { ctx = getCtx(); id = discordUserId_(cfg, ctx, handle); }
      catch (e) { if (e.rateLimited) throw e; console.warn('Couldn’t look up @' + handle + ' in Discord: ' + e.message); return 'later'; }
      if (!id) return skip('nobody in the Discord server goes by @' + handle);
      try {
        var channel = cache.get('dm_' + id);
        if (!channel) { channel = discord_(cfg, 'post', '/users/@me/channels', { recipient_id: id }).id; cache.put('dm_' + id, channel, 21600); }
        discord_(cfg, 'post', '/channels/' + channel + '/messages', { content: text, allowed_mentions: { parse: [] } });
      } catch (e) {
        if (e.rateLimited) throw e;
        if (e.status === 403) return skip('their Discord settings block DMs from server members');
        console.warn('Couldn’t DM ' + name + ': ' + e.message);
        return 'later';
      }
      log.push('DM to ' + name + ' (@' + handle + ') about ' + about + '.');
      return 'sent';
    },
  };
}

// What someone typed as their Discord username → what to look for: '@Sofia_R ' → 'sofia_r'.
// Old-style names keep just the part before the #1234 tag.
function discordHandle_(raw) {
  return String(raw || '').trim().replace(/^@/, '').replace(/#\d{1,4}$/, '').trim().toLowerCase();
}

// The server member with that username, or else the one member with that display name or nickname.
// Remembered for six hours (an hour when nobody matched).
function discordUserId_(cfg, ctx, handle) {
  var cache = CacheService.getScriptCache(), key = 'du_' + handle.slice(0, 200), hit = cache.get(key);
  if (hit) return hit === '-' ? null : hit;
  var found = discord_(cfg, 'get', '/guilds/' + ctx.guildId + '/members/search?query=' + encodeURIComponent(handle) + '&limit=25') || [];
  var same = function (v) { return !!v && String(v).toLowerCase() === handle; };
  var match = found.filter(function (m) { return m.user && same(m.user.username); });
  if (!match.length) match = found.filter(function (m) { return m.user && (same(m.nick) || same(m.user.global_name)); });
  var id = match.length === 1 ? match[0].user.id : null;
  cache.put(key, id || '-', id ? 21600 : 3600);
  return id;
}

// For checkSetup: whether notifications work, and how many people have them on
function notificationStatus_(cfg, props) {
  if (cfg.notificationsOff) return 'Notifications are off (the NOTIFICATIONS script property).';
  if (!cfg.notifications) return 'Notifications need the relay: set it up (SETUP.md, step 8a.5) and add DISCORD_RELAY_URL and DISCORD_RELAY_KEY.';
  var key;
  try { key = pushKey_(cfg, props, Date.now(), [], true); }
  catch (e) { return 'Notifications are waiting: ' + e.message; }
  var devices = listDocs_(cfg, 'pushSubs').filter(function (d) { return d.key === key; });
  var people = unique_(devices.map(function (d) { return d.uid; })).length;
  return 'Notifications: on. ' + people + (people === 1 ? ' member has' : ' members have') + ' turned them on, on ' + devices.length
    + (devices.length === 1 ? ' device' : ' devices') + '. They go out ' + EVENT_REMIND_MIN + ' minutes before events, for new tasks, new announcements and long clock-ins, and at '
    + (DUE_HOUR > 12 ? DUE_HOUR - 12 + ' PM' : DUE_HOUR + ' AM') + ' for tasks due the next day.';
}

// '2026-12-05' → 'Sat, Dec 5'
function dueDate_(ymd) {
  var d = new Date(String(ymd) + 'T12:00:00Z');
  return isNaN(d.getTime()) ? String(ymd) : Utilities.formatDate(d, TZ, 'EEE, MMM d');
}

// 3:30–6:00 PM, or 11:30 AM–1:00 PM
function timeRange_(start, end) {
  if (!(start instanceof Date)) return '';
  var a = Utilities.formatDate(start, TZ, 'h:mm a');
  if (!(end instanceof Date) || end <= start) return a;
  var b = Utilities.formatDate(end, TZ, 'h:mm a');
  return a.slice(-2) === b.slice(-2) && end - start < 86400000 ? a.slice(0, -3) + '–' + b : a + '–' + b;
}

// Markdown → one line of plain text for a notification
function plainText_(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capital_(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

// ───────── Firestore (the portal's database) ─────────
// Requests go out as the Google account running this script, so the portal's security rules
// don't apply; that account needs access to the Firebase project.

function firestore_(cfg, method, path, body) {
  var req = firestoreRequest_(cfg, method, path, body);
  return parse_(UrlFetchApp.fetch(req.url, req), 'Firestore ' + method.toUpperCase() + ' ' + path.split('?')[0]);
}

// A Firestore request the way UrlFetchApp takes it, so several can go out at once with fetchAll
function firestoreRequest_(cfg, method, path, body) {
  var req = {
    url: FIRESTORE + '/projects/' + cfg.project + '/databases/(default)/documents' + (path.charAt(0) === ':' ? '' : '/') + path,
    method: method, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': cfg.project },
  };
  if (body) { req.contentType = 'application/json'; req.payload = JSON.stringify(body); }
  return req;
}

// A query on one collection. filters: [field, op, value], op as Firestore's REST API names it (EQUAL,
// GREATER_THAN, LESS_THAN_OR_EQUAL…). Ranges on one field need no extra index.
function queryRequest_(cfg, collection, filters, limit, orderBy) {
  var where = filters.map(function (f) { return { fieldFilter: { field: { fieldPath: f[0] }, op: f[1], value: fsValue_(f[2]) } }; });
  var q = { from: [{ collectionId: collection }], limit: limit || 100 };
  if (orderBy) q.orderBy = [{ field: { fieldPath: orderBy }, direction: 'ASCENDING' }];
  if (where.length === 1) q.where = where[0];
  else if (where.length) q.where = { compositeFilter: { op: 'AND', filters: where } };
  return firestoreRequest_(cfg, 'post', ':runQuery', { structuredQuery: q });
}

function query_(cfg, collection, filters, limit, orderBy) {
  var req = queryRequest_(cfg, collection, filters, limit, orderBy);
  return rows_(UrlFetchApp.fetch(req.url, req), 'Reading ' + collection);
}

function rows_(res, what) {
  return (parse_(res, what) || []).filter(function (r) { return r.document; }).map(function (r) { return fsDoc_(r.document); });
}

// Every document in a collection; with fields, only those fields of each
function listDocs_(cfg, collection, fields) {
  var out = [], token = '';
  var mask = (fields || []).map(function (f) { return '&mask.fieldPaths=' + f; }).join('');
  do {
    var page = firestore_(cfg, 'get', collection + '?pageSize=300' + mask + (token ? '&pageToken=' + encodeURIComponent(token) : '')) || {};
    (page.documents || []).forEach(function (d) { out.push(fsDoc_(d)); });
    token = page.nextPageToken || '';
  } while (token);
  return out;
}

function publish_(cfg, messageId, post) {
  var mask = FIELDS.map(function (f) { return 'updateMask.fieldPaths=' + f; }).join('&');
  firestore_(cfg, 'patch', 'announcements/discord-' + messageId + '?' + mask, { fields: fsFields_(post) });
}

function unpublish_(cfg, messageId) {
  try { firestore_(cfg, 'delete', 'announcements/discord-' + messageId); }
  catch (e) { if (e.status !== 404) throw e; }
}

function audit_(cfg, summary, docId) {
  try {
    firestore_(cfg, 'post', 'audit', { fields: fsFields_({
      at: new Date(), actorUid: null, actorName: 'Discord bot', action: 'announcement.discord',
      summary: clip_(summary, 500), targetType: 'announcement', targetId: docId,
    }) });
  } catch (e) { console.warn('Audit log entry skipped: ' + e.message); }
}

function firestoreHelp_(e, cfg) {
  var text = String(e.message || e);
  if (/has not been used in project|SERVICE_DISABLED|disabled/i.test(text)) {
    return 'Google says the Firestore API isn’t turned on for this script’s project. In this Apps Script project open Project Settings → Google Cloud Platform (GCP) Project → Change project, and enter the project number from Firebase → Project settings. Details: ' + text;
  }
  if (e.status === 403 || e.status === 401) {
    return 'This Google account can’t reach the portal’s database in ' + cfg.project + '. Run the script as the account that owns the Firebase project, or add this account in Firebase → Project settings → Users and permissions. Details: ' + text;
  }
  if (e.status === 404) return 'No Firestore database found for project ' + cfg.project + '. Check FIREBASE_PROJECT_ID. Details: ' + text;
  return text;
}

function fsValue_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(fsValue_) } : {} };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'object') return { mapValue: { fields: fsFields_(v) } };
  throw new Error('Can’t store a ' + typeof v + ' in Firestore');
}

function fsFields_(obj) {
  var out = {};
  Object.keys(obj).forEach(function (k) { out[k] = fsValue_(obj[k]); });
  return out;
}

function fsPlain_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsPlain_);
  if ('mapValue' in v) {
    var o = {}, f = v.mapValue.fields || {};
    Object.keys(f).forEach(function (k) { o[k] = fsPlain_(f[k]); });
    return o;
  }
  return null;
}

function fsDoc_(d) {
  var o = { id: d.name.split('/').pop() }, f = d.fields || {};
  Object.keys(f).forEach(function (k) { o[k] = fsPlain_(f[k]); });
  return o;
}

// ───────── Small helpers ─────────

function config_() {
  var p = PropertiesService.getScriptProperties();
  var token = (p.getProperty('DISCORD_BOT_TOKEN') || '').trim();
  var project = (p.getProperty('FIREBASE_PROJECT_ID') || '').trim();
  var relayUrl = (p.getProperty('DISCORD_RELAY_URL') || '').trim().replace(/\/+$/, '');
  var relayKey = (p.getProperty('DISCORD_RELAY_KEY') || '').trim();
  if (!token) throw new Error('Add DISCORD_BOT_TOKEN under Project Settings → Script properties.');
  if (!project) throw new Error('Add FIREBASE_PROJECT_ID under Project Settings → Script properties.');
  if (relayUrl && !/^https:\/\/[^\s/]+$/.test(relayUrl)) throw new Error('DISCORD_RELAY_URL should be the relay’s address on its own, like https://er-discord-relay.yourname.workers.dev');
  if (relayUrl && !relayKey) throw new Error('Add DISCORD_RELAY_KEY under Script properties: the same key as the relay’s RELAY_KEY secret.');
  return {
    token: token, project: project, relayUrl: relayUrl, relayKey: relayKey,
    guildId: (p.getProperty('DISCORD_GUILD_ID') || '').trim(),
    channels: list_(p.getProperty('DISCORD_CHANNELS')),
    posterRoles: list_(p.getProperty('POSTER_ROLES')),
    portalUrl: (p.getProperty('PORTAL_URL') || 'https://engineeringrenaissance.org/portal/').trim(),
    directMessages: !/^(off|no|false|0)$/i.test((p.getProperty('DIRECT_MESSAGES') || '').trim()),
    notificationsOff: /^(off|no|false|0)$/i.test((p.getProperty('NOTIFICATIONS') || '').trim()),
    notifications: !!relayUrl && !/^(off|no|false|0)$/i.test((p.getProperty('NOTIFICATIONS') || '').trim()),
  };
}

function parse_(res, what) {
  var code = res.getResponseCode();
  var text = res.getContentText() || '';
  if (code === 429) {
    var info = {};
    try { info = JSON.parse(text); } catch (e) { /* not JSON */ }
    var err = new Error(what + ' was rate limited by Discord');
    err.rateLimited = true; err.status = 429; err.retryAfter = Number(info.retry_after) || 5;
    throw err;
  }
  if (code === 403 && /"code":\s*40333/.test(text)) {
    var blocked = new Error(what + ' was turned away by Discord before it was read (403, code 40333). Discord blocks most requests '
      + 'that come straight from Google Apps Script, so the bot talks to Discord through a small relay: set it up (SETUP.md, step 8a.5), '
      + 'then add DISCORD_RELAY_URL and DISCORD_RELAY_KEY under Project Settings → Script properties.');
    blocked.status = 403;
    throw blocked;
  }
  if (code >= 400) {
    var e2 = new Error(what + ' failed (' + code + '): ' + text.slice(0, 300));
    e2.status = code;
    throw e2;
  }
  return text ? JSON.parse(text) : null;
}

function list_(v) {
  return String(v || '').split(',').map(function (x) { return x.trim().replace(/^[#@]/, ''); }).filter(Boolean);
}

function norm_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

function unique_(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

function clip_(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
}

function teamName_(id, teams) {
  var t = teams.subteams.filter(function (x) { return x.id === id; })[0];
  if (!t) return id;
  var sub = teams.subsidiaries.filter(function (s) { return s.id === t.subsidiaryId; })[0];
  return sub ? t.name + ' (' + sub.name + ')' : t.name;
}

// Discord ids ("snowflakes") are too big for JavaScript numbers; compare them as strings.
function snowCmp_(a, b) {
  a = String(a || '0'); b = String(b || '0');
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function snowTime_(id) { return Math.floor(Number(id) / 4194304) + 1420070400000; }

// Discord permissions are a big number written as a decimal string; read one bit of it.
function hasBit_(perm, bit) {
  var digits = String(perm || '0').replace(/\D/g, '') || '0';
  for (var i = 0; i < bit; i++) digits = halve_(digits);
  return Number(digits.charAt(digits.length - 1)) % 2 === 1;
}

function halve_(digits) {
  var out = '', carry = 0;
  for (var i = 0; i < digits.length; i++) {
    var cur = carry * 10 + Number(digits.charAt(i));
    out += Math.floor(cur / 2);
    carry = cur % 2;
  }
  return out.replace(/^0+(?=\d)/, '');
}
