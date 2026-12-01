// Tests for the Drive activity script (Code.gs) against a pretend Drive and Firestore.
// Run: node --test drive-activity/activity.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CODE = readFileSync(new URL('./Code.gs', import.meta.url), 'utf8');
const FOLDER = 'application/vnd.google-apps.folder';
const HOUR = 3600e3, DAY = 864e5;

const enc = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } }
  : v === null ? { nullValue: null } : { stringValue: String(v) });
const dec = (v) => ('stringValue' in v ? v.stringValue : 'timestampValue' in v ? new Date(v.timestampValue) : 'nullValue' in v ? null
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(dec) : 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields).map(([k, x]) => [k, dec(x)])) : v);

function world() {
  const now = Date.now();
  const files = {};
  const add = (id, name, parent, ago, extra = {}) => {
    files[id] = { id, name, parents: parent ? [parent] : [], mimeType: 'application/vnd.google-apps.document', modifiedTime: new Date(now - ago).toISOString(),
      createdTime: new Date(now - ago - 5 * DAY).toISOString(), webViewLink: `https://drive.google.com/${id}`, trashed: false, ...extra };
  };
  const folder = (id, name, parent) => add(id, name, parent, 60 * DAY, { mimeType: FOLDER });
  folder('F1', 'Electrical', null);
  add('fuse', 'Fuse sizing', 'F1', 1 * HOUR, { mimeType: 'application/vnd.google-apps.spreadsheet', lastModifyingUser: { displayName: 'Jordan Kim', photoLink: 'https://lh3.googleusercontent.com/j' } });
  folder('SA', 'Schematics', 'F1');
  add('board3', 'Power board v3', 'SA', 2 * DAY, { lastModifyingUser: { displayName: 'Zoe Park' } });
  folder('SA1', 'Old revisions', 'SA');
  add('board1', 'Power board v1', 'SA1', 10 * DAY);
  folder('SA2', 'Archive', 'SA1');                 // 3 levels down: searched
  add('notes', 'Archive notes', 'SA2', 12 * DAY);
  folder('SA3', 'Deep', 'SA2');                     // 4 levels down: not searched
  add('deep', 'Too deep', 'SA3', 3 * HOUR);
  folder('SB', 'Photos', 'F1');
  add('photo', 'tether.jpg', 'SB', 30 * 60e3, { mimeType: 'image/jpeg', createdTime: new Date(now - 30 * 60e3).toISOString() });
  add('gone', 'Trashed file', 'F1', 10 * 60e3, { trashed: true });
  add('old', 'Last season', 'F1', 40 * DAY);
  const w = {
    files, saved: {}, triggers: [], logs: [], driveQueries: [], driveDisabled: false,
    spaceContent: {
      'cd-electrical': { driveFolder: { id: 'F1', name: 'Electrical', url: '' } },
      'cd-housing': { driveFolder: { id: 'NOPE', name: 'Housing', url: '' } },
      'cd-leads': { driveFolder: { id: 'demo-crush-folder', name: 'Crush Depth 2027', url: '' } },
      'club-hq': { driveFolder: null },
    },
  };
  const res = (code, body) => ({ getResponseCode: () => code, getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  const drive = (u) => {
    if (w.driveDisabled) return res(403, '{"error":{"message":"Google Drive API has not been used in project 1524 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=1524 then retry.","status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}]}}');
    const path = u.pathname.replace('/drive/v3', '');
    if (path === '/about') return res(200, { user: { emailAddress: 'club@example.com' } });
    const one = path.match(/^\/files\/([^/]+)$/);
    if (one) return files[one[1]] ? res(200, files[one[1]]) : res(404, { error: { message: 'File not found' } });
    assert.equal(path, '/files');
    assert.equal(u.searchParams.get('supportsAllDrives'), 'true');
    const q = u.searchParams.get('q');
    w.driveQueries.push(q);
    const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
    const since = (q.match(/modifiedTime > '([^']+)'/) || [])[1];
    assert.match(q, /trashed = false$/);
    let list = Object.values(files).filter((f) => !f.trashed && f.parents.some((p) => parents.includes(p))
      && (q.includes(`mimeType = '${FOLDER}'`) ? f.mimeType === FOLDER : f.mimeType !== FOLDER)
      && (!since || f.modifiedTime > since));
    if (u.searchParams.get('orderBy') === 'modifiedTime desc') list.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
    return res(200, { files: list.slice(0, Number(u.searchParams.get('pageSize'))) });
  };
  const firestore = (u, opts) => {
    assert.equal(opts.headers['X-Goog-User-Project'], 'demo');
    const path = decodeURIComponent(u.pathname).replace('/v1/projects/demo/databases/(default)/documents', '');
    if (path === '/spaceContent' && opts.method === 'get') {
      return res(200, { documents: Object.entries(w.spaceContent).map(([id, d]) => ({ name: `projects/demo/databases/(default)/documents/spaceContent/${id}`, fields: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, enc(v)])) })) });
    }
    const m = path.match(/^\/driveActivity\/([^/]+)$/);
    if (m && opts.method === 'patch') {
      w.saved[m[1]] = Object.fromEntries(Object.entries(JSON.parse(opts.payload).fields).map(([k, v]) => [k, dec(v)]));
      return res(200, {});
    }
    throw new Error('Unexpected Firestore call: ' + opts.method + ' ' + path);
  };
  const trigger = (fn) => ({ getHandlerFunction: () => fn });
  w.ctx = vm.createContext({
    console: { log() {}, warn: (m) => w.logs.push('warn: ' + m) },
    Logger: { log: (fmt, ...a) => w.logs.push(a.reduce((s, x) => s.replace('%s', x), fmt)) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'FIREBASE_PROJECT_ID' ? 'demo' : null) }) },
    ScriptApp: {
      getOAuthToken: () => 'token',
      getProjectTriggers: () => w.triggers.slice(),
      deleteTrigger: (t) => { w.triggers = w.triggers.filter((x) => x !== t); },
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (n) => ({ create: () => { const t = trigger(fn); t.minutes = n; w.triggers.push(t); return t; } }) }) }),
    },
    UrlFetchApp: {
      fetch(url, opts = {}) {
        assert.equal(opts.headers.Authorization, 'Bearer token');
        const u = new URL(url);
        return u.hostname === 'www.googleapis.com' ? drive(u) : firestore(u, opts);
      },
    },
  });
  vm.runInContext(CODE, w.ctx);
  return w;
}

test('saves the newest changes from the folder and three levels of subfolders, with who and where', () => {
  const w = world();
  w.ctx.refresh();
  const a = w.saved['cd-electrical'];
  assert.equal(a.folderId, 'F1');
  assert.equal(a.error, null);
  assert.ok(Date.now() - a.updatedAt < 60e3);
  assert.deepEqual(a.files.map((f) => f.name), ['tether.jpg', 'Fuse sizing', 'Power board v3', 'Power board v1', 'Archive notes'],
    'newest first; nothing trashed, older than 30 days or four levels down');
  assert.deepEqual(a.files.map((f) => f.folder), ['Photos', '', 'Schematics', 'Old revisions', 'Archive']);
  assert.equal(a.files[1].by, 'Jordan Kim');
  assert.equal(a.files[1].byPhoto, 'https://lh3.googleusercontent.com/j');
  assert.equal(a.files[1].url, 'https://drive.google.com/fuse');
  assert.equal(a.files[1].mimeType, 'application/vnd.google-apps.spreadsheet');
  assert.ok(a.files[0].modifiedAt instanceof Date && a.files[0].createdAt instanceof Date);
});

test('a folder the account can’t open gets a note for leads; demo folders and spaces without one are skipped', () => {
  const w = world();
  w.ctx.refresh();
  assert.deepEqual(Object.keys(w.saved).sort(), ['cd-electrical', 'cd-housing']);
  assert.deepEqual(w.saved['cd-housing'].files, []);
  assert.match(w.saved['cd-housing'].error, /club@example\.com.*Share the folder with it as a Viewer/);
});

test('keeps the latest 12, and asks Drive about at most 15 folders a search', () => {
  const w = world();
  w.spaceContent = { big: { driveFolder: { id: 'R' } } };
  w.files.R = { id: 'R', name: 'Big', parents: [], mimeType: FOLDER, trashed: false };
  for (let i = 0; i < 20; i++) {
    w.files['d' + i] = { id: 'd' + i, name: 'Sub ' + i, parents: ['R'], mimeType: FOLDER, trashed: false, modifiedTime: new Date().toISOString() };
    w.files['f' + i] = { id: 'f' + i, name: 'File ' + i, parents: ['d' + i], mimeType: 'text/plain', trashed: false, modifiedTime: new Date(Date.now() - i * HOUR).toISOString(), createdTime: new Date(0).toISOString() };
  }
  w.ctx.refresh();
  assert.equal(w.saved.big.files.length, 12);
  assert.equal(w.saved.big.files[0].name, 'File 0');
  assert.ok(w.driveQueries.every((q) => (q.match(/in parents/g) || []).length <= 15));
});

test('setup checks everything and starts one 15-minute schedule; stop ends it', () => {
  const w = world();
  w.ctx.setup();
  w.ctx.setup();
  assert.equal(w.triggers.length, 1);
  assert.equal(w.triggers[0].getHandlerFunction(), 'refresh');
  assert.equal(w.triggers[0].minutes, 15);
  assert.ok(w.logs.some((l) => l === 'Firestore OK. 2 spaces have a Drive folder linked.'));
  assert.ok(w.logs.some((l) => l.startsWith('Drive OK, running as club@example.com.')));
  w.ctx.stop();
  assert.equal(w.triggers.length, 0);
});

test('with the Drive API off, it says where to turn it on and saves nothing', () => {
  const w = world();
  w.driveDisabled = true;
  assert.throws(() => w.ctx.checkSetup(), /Google Drive API is off.*https:\/\/console\.developers\.google\.com\/apis\/api\/drive\.googleapis\.com\/overview\?project=1524/);
  w.ctx.refresh();
  assert.deepEqual(w.saved, {}, 'no space gets a wrong "can’t open this folder" note');
  assert.ok(w.logs.some((l) => /warn: cd-electrical: The Google Drive API is off/.test(l)));
});
