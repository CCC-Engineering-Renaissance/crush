/**
 * ER portal: recent changes in each space's Google Drive folder
 *
 * The portal itself can only see the Drive files someone picks (Google's narrowest Drive permission), so
 * it can't list what changed in a folder. This script can. It runs as the account that owns the Firebase
 * project, and every 15 minutes it looks through each space's linked folder, and its subfolders a few
 * levels down, for the files changed most recently. It saves a short list at driveActivity/{spaceId},
 * which the portal shows under the space's Google Drive folder to the people who can open the space.
 *
 * Setup is in SETUP.md, step 10: add the FIREBASE_PROJECT_ID script property, then run setup() once.
 * The account needs to be able to open each folder, so share the folders with it (Viewer is enough).
 * stop() turns it off.
 */

var ACTIVITY = {
  everyMinutes: 15,
  keep: 12,         // changes kept per space
  days: 30,         // how far back to look
  depth: 3,         // subfolder levels searched below the linked folder
  maxFolders: 40,   // folders searched per space, at most
  perQuery: 15,     // folders asked about in one Drive search
};
var FOLDER = 'application/vnd.google-apps.folder';

function setup() {
  checkSetup();
  stopTriggers_();
  ScriptApp.newTrigger('refresh').timeBased().everyMinutes(ACTIVITY.everyMinutes).create();
  refresh();
  Logger.log('Running. It checks the folders every %s minutes.', ACTIVITY.everyMinutes);
}

function stop() {
  stopTriggers_();
  Logger.log('Stopped. Run setup() to start again.');
}

function checkSetup() {
  var linked = linkedFolders_();
  Logger.log('Firestore OK. %s spaces have a Drive folder linked.', linked.length);
  Logger.log('Drive OK, running as %s. Share each space’s folder with this account (Viewer is enough).', accountEmail_());
}

// Every space with a linked folder gets its latest changes saved. A folder the account can't open
// gets a note for the space's leads instead; anything else (Drive down, say) waits for the next run.
function refresh() {
  var email = null;
  linkedFolders_().forEach(function (s) {
    var out;
    try {
      out = activityFor_(s.folderId);
    } catch (e) {
      if (e.disabled || !(e.status === 404 || e.status === 403)) { console.warn(s.spaceId + ': ' + e.message); return; }
      email = email || accountEmail_();
      out = { files: [], error: 'The portal’s Drive account (' + email + ') can’t open this folder. Share the folder with it as a Viewer.' };
    }
    save_(s.spaceId, s.folderId, out);
  });
}

function linkedFolders_() {
  return listDocs_('spaceContent')
    .filter(function (c) { return c.driveFolder && c.driveFolder.id && !/^demo-/.test(c.driveFolder.id); })
    .map(function (c) { return { spaceId: c.id, folderId: c.driveFolder.id }; });
}

// The most recently changed files in a folder and its subfolders
function activityFor_(rootId) {
  var root = drive_('/files/' + encodeURIComponent(rootId) + '?supportsAllDrives=true&fields=id,name,mimeType');
  if (root.mimeType !== FOLDER) { var e = new Error('Not a folder'); e.status = 404; throw e; }
  var names = {};
  names[root.id] = '';            // files right in the linked folder get no "in …"
  var folders = [root.id], level = [root.id];
  for (var d = 0; d < ACTIVITY.depth && level.length && folders.length < ACTIVITY.maxFolders; d++) {
    var next = [];
    chunks_(level, ACTIVITY.perQuery).forEach(function (ids) {
      search_(inParents_(ids) + " and mimeType = '" + FOLDER + "'", 'files(id,name)', 'name', 200).forEach(function (f) {
        if (folders.length >= ACTIVITY.maxFolders || names[f.id] !== undefined) return;
        names[f.id] = f.name;
        folders.push(f.id);
        next.push(f.id);
      });
    });
    level = next;
  }
  var since = new Date(Date.now() - ACTIVITY.days * 864e5).toISOString();
  var found = [];
  chunks_(folders, ACTIVITY.perQuery).forEach(function (ids) {
    found = found.concat(search_(inParents_(ids) + " and mimeType != '" + FOLDER + "' and modifiedTime > '" + since + "'",
      'files(id,name,mimeType,webViewLink,modifiedTime,createdTime,parents,lastModifyingUser(displayName,photoLink))',
      'modifiedTime desc', ACTIVITY.keep));
  });
  found.sort(function (a, b) { return a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : 0; });
  return {
    error: null,
    files: found.slice(0, ACTIVITY.keep).map(function (f) {
      var parent = (f.parents || []).filter(function (p) { return names[p] !== undefined; })[0];
      var who = f.lastModifyingUser || {};
      return {
        id: f.id, name: f.name || 'Untitled', mimeType: f.mimeType || '', url: f.webViewLink || '',
        modifiedAt: new Date(f.modifiedTime), createdAt: new Date(f.createdTime || f.modifiedTime),
        by: who.displayName || '', byPhoto: who.photoLink || '', folder: parent ? names[parent] : '',
      };
    }),
  };
}

function save_(spaceId, folderId, out) {
  call_('patch', '/driveActivity/' + encodeURIComponent(spaceId), {
    fields: encodeFields_({ folderId: folderId, updatedAt: new Date(), error: out.error || null, files: out.files || [] }),
  });
}

function stopTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refresh') ScriptApp.deleteTrigger(t);
  });
}

function chunks_(list, size) {
  var out = [];
  for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
function inParents_(ids) {
  return '(' + ids.filter(function (id) { return /^[A-Za-z0-9_-]+$/.test(id); })
    .map(function (id) { return "'" + id + "' in parents"; }).join(' or ') + ')';
}

// ── Google Drive over REST, as this account ──
function accountEmail_() { return (drive_('/about?fields=user(emailAddress)').user || {}).emailAddress || 'this script’s account'; }
function search_(q, fields, orderBy, pageSize) {
  return drive_('/files?corpora=allDrives&includeItemsFromAllDrives=true&supportsAllDrives=true'
    + '&q=' + encodeURIComponent(q + ' and trashed = false') + '&orderBy=' + encodeURIComponent(orderBy)
    + '&pageSize=' + pageSize + '&fields=' + encodeURIComponent(fields)).files || [];
}
function drive_(path) {
  var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3' + path, {
    muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
  });
  var code = res.getResponseCode(), text = res.getContentText();
  if (code < 300) return JSON.parse(text || '{}');
  var err = new Error('Drive said ' + code + ': ' + text.slice(0, 300));
  err.status = code;
  // The Drive API is off for this script's Google Cloud project: say where to turn it on
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used in project/.test(text)) {
    var link = (text.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/[^\s"\\]+/) || [])[0];
    err = new Error('The Google Drive API is off for this script’s Google Cloud project. Turn it on'
      + (link ? ' here: ' + link : ' under APIs & Services → Library → Google Drive API') + ', wait a minute and run again.');
    err.disabled = true;
  }
  throw err;
}

// ── Firestore over REST, as this account ──
function base_() {
  var pid = PropertiesService.getScriptProperties().getProperty('FIREBASE_PROJECT_ID');
  if (!pid) throw new Error('Add the FIREBASE_PROJECT_ID script property first (SETUP.md step 10).');
  return { pid: pid, url: 'https://firestore.googleapis.com/v1/projects/' + pid + '/databases/(default)/documents' };
}
function call_(method, path, body) {
  var b = base_();
  var options = {
    method: method, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': b.pid },
  };
  if (body) { options.contentType = 'application/json'; options.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(b.url + path, options);
  var code = res.getResponseCode();
  if (code === 404) return null;
  if (code >= 300) throw new Error('Firestore said ' + code + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText() || 'null');
}
function listDocs_(coll) {
  var out = [];
  var token = '';
  do {
    var page = call_('get', '/' + coll + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : '')) || {};
    (page.documents || []).forEach(function (d) { out.push(decodeDoc_(d)); });
    token = page.nextPageToken || '';
  } while (token);
  return out;
}
function decodeDoc_(d) {
  var o = decodeFields_(d.fields || {});
  o.id = String(d.name).split('/').pop();
  return o;
}
function decodeFields_(f) {
  var o = {};
  Object.keys(f).forEach(function (k) { o[k] = decode_(f[k]); });
  return o;
}
function decode_(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode_);
  if ('mapValue' in v) return decodeFields_(v.mapValue.fields || {});
  return null;
}
function encodeFields_(o) {
  var f = {};
  Object.keys(o).forEach(function (k) { f[k] = encode_(o[k]); });
  return f;
}
function encode_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode_) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') return { mapValue: { fields: encodeFields_(v) } };
  return { stringValue: String(v) };
}
