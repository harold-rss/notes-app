// Sync engine: pull what changed in the repo, then push local changes as one commit.
//
// Each note record keeps `sha`: git's fingerprint of the file as last synced.
// - repo sha differs and note not edited here  -> take the repo version
// - repo sha differs and note edited here too  -> conflict: keep both
// - note edited here                           -> push it

import { db } from './db.js';
import { GitHub, gitBlobSha } from './github.js';
import { parseNote, serializeNote, makePath, newId, displayTitle, assetName, companion } from './note.js';

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
  aac: 'audio/aac', amr: 'audio/amr', flac: 'audio/flac', weba: 'audio/webm',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp', mkv: 'video/x-matroska',
  pdf: 'application/pdf', json: 'application/json', txt: 'text/plain',
};
let running = null;
let statusListener = () => {};

export function onSyncStatus(fn) { statusListener = fn; }
function status(state, text) { statusListener({ state, text }); }

export async function getConfig() {
  return {
    token: await db.meta.get('token'),
    repo: (await db.meta.get('repo')) || 'harold-rss/notes',
    branch: (await db.meta.get('branch')) || 'main',
    apiBase: (await db.meta.get('apiBase')) || localStorage.getItem('apiBase') || 'https://api.github.com',
  };
}

export async function client() {
  const cfg = await getConfig();
  return cfg.token ? { gh: new GitHub(cfg), cfg } : null;
}

// Check a token/repo pair and remember the repo's main branch.
export async function connect(token, repo) {
  const cfg = await getConfig();
  const gh = new GitHub({ token, repo, apiBase: cfg.apiBase });
  const info = await gh.repoInfo();
  if (info.permissions && !info.permissions.push) throw new Error('Token can read but not write this repo');
  await db.meta.set('token', token);
  await db.meta.set('repo', repo);
  await db.meta.set('branch', info.default_branch || 'main');
}

export function sync(opts = {}) {
  if (!running) running = runSync(opts).finally(() => { running = null; });
  return running;
}

async function runSync({ onChange = () => {} } = {}, attempt = 0) {
  const c = await client();
  if (!c) return;
  if (!navigator.onLine) { status('offline', 'Offline'); return; }
  const { gh, cfg } = c;
  status('busy', 'Syncing…');
  try {
    const head = await gh.head(cfg.branch);
    const prevHead = await db.meta.get('head');
    let remote = (await db.meta.get('remoteShas')) || {};
    let changed = false;

    if (!prevHead || prevHead.commit !== head.commit) {
      const entries = await gh.tree(head.tree);
      const before = remote;
      remote = Object.fromEntries(entries.map((e) => [e.path, e.sha]));
      // Forget shown images that changed in the repo, so they load fresh.
      for (const name of urlCache.keys()) if (remote[`assets/${name}`] !== before[`assets/${name}`]) urlCache.delete(name);
      changed = await pull(gh, remote, onChange);
      await db.meta.set('remoteShas', remote);
      await db.meta.set('head', head);
    }

    const pushed = await push(gh, cfg, head, remote);
    if (pushed) changed = true;
    await db.meta.set('lastSync', Date.now());
    status('idle', 'Synced');
    if (changed) onChange();
  } catch (err) {
    // 409/422: the repo moved while we were pushing. Pull again and retry once.
    if ((err.status === 422 || err.status === 409) && attempt < 2) {
      await db.meta.set('head', null);
      return runSync({ onChange }, attempt + 1);
    }
    console.error(err);
    status('error', err.status === 401 ? 'Token rejected. Check settings' : `Sync failed: ${err.message}`);
    throw err;
  }
}

async function pull(gh, remote, onChange) {
  const notes = await db.all('notes');
  const byPath = new Map(notes.filter((n) => n.path).map((n) => [n.path, n]));
  const toFetch = Object.keys(remote).filter((p) => /^notes\/.*\.md$/.test(p) && byPath.get(p)?.sha !== remote[p]);
  let changed = false;

  // Notes deleted in the repo.
  for (const n of notes) {
    if (!n.path || !n.sha || remote[n.path]) continue;
    if (n.dirty && !n.deleted) {
      await db.put('notes', { ...n, path: null, sha: null }); // edited here: recreate it
    } else {
      await db.del('notes', n.id);
    }
    changed = true;
  }

  // New or changed notes, downloaded a few at a time.
  let done = 0;
  const batch = [];
  await pool(toFetch, 6, async (path) => {
    const text = await gh.blobText(remote[path]);
    const incoming = { ...parseNote(text, path), sha: remote[path], dirty: false, deleted: false, conflict: false, rev: 0 };
    const local = byPath.get(path);
    if (local && local.dirty && !local.deleted) {
      // Changed in both places: keep the repo version, save ours as a copy.
      batch.push({ ...local, id: newId(), path: null, sha: null, conflict: true, rev: (local.rev || 0) + 1,
        title: `${displayTitle(local)} (phone copy)` });
    }
    if (local && local.id !== incoming.id) await db.del('notes', local.id);
    batch.push(incoming);
    done++;
    if (toFetch.length > 20 && done % 20 === 0) status('busy', `Downloading ${done}/${toFetch.length}…`);
    if (batch.length >= 100) { await db.putMany('notes', batch.splice(0)); onChange(); }
  });
  if (batch.length) await db.putMany('notes', batch);
  if (toFetch.length) changed = true;

  // Folder list.
  const fsha = remote['folders.json'];
  if (fsha && fsha !== (await db.meta.get('foldersSha'))) {
    const theirs = JSON.parse(await gh.blobText(fsha));
    if (await db.meta.get('foldersDirty')) {
      const mine = (await db.meta.get('folders')) || [];
      const names = new Set(mine.map((f) => f.name));
      await db.meta.set('folders', [...mine, ...theirs.filter((f) => !names.has(f.name))]);
    } else {
      await db.meta.set('folders', theirs);
    }
    await db.meta.set('foldersSha', fsha);
    changed = true;
  }
  return changed;
}

async function push(gh, cfg, head, remote) {
  const notes = await db.all('notes');
  const live = notes.filter((n) => !n.deleted);
  const edited = live.filter((n) => n.dirty && (n.path || (n.title || n.body || '').trim()));
  const removed = notes.filter((n) => n.deleted);
  const assets = (await db.all('assets')).filter((a) => a.dirty);
  const foldersDirty = await db.meta.get('foldersDirty');

  // Deleted notes that never reached the repo just disappear.
  for (const n of removed.filter((n) => !n.path)) await db.del('notes', n.id);
  const removedRemote = removed.filter((n) => n.path);
  if (!edited.length && !removedRemote.length && !assets.length && !foldersDirty) return false;

  const entries = [];
  const results = [];
  const taken = new Set(Object.keys(remote));

  for (const n of edited) {
    let path = n.path;
    if (!path) {
      path = makePath(n);
      for (let i = 2; taken.has(path); i++) path = makePath(n).replace(/\.md$/, `-${i}.md`);
      taken.add(path);
    }
    const content = serializeNote({ ...n, path });
    entries.push({ path, content });
    results.push({ id: n.id, rev: n.rev, path, sha: await gitBlobSha(new TextEncoder().encode(content)) });
  }

  // Images: only the ones still used by a note.
  const used = new Set();
  for (const n of live) for (const m of (n.body || '').matchAll(/\]\(([^)]*assets\/[^)]+)\)/g)) {
    used.add(assetName(m[1]));
    if (companion(assetName(m[1]))) used.add(companion(assetName(m[1]))); // doodle strokes
  }
  const assetResults = [];
  for (const a of assets) {
    if (!used.has(a.name)) { await db.del('assets', a.name); continue; }
    const bytes = new Uint8Array(await a.blob.arrayBuffer());
    const sha = await gh.createBlob(bytes);
    entries.push({ path: `assets/${a.name}`, sha });
    assetResults.push({ name: a.name, sha });
  }

  for (const n of removedRemote) {
    entries.push({ path: n.path, sha: null });
    // Remove images that only this note used.
    for (const m of (n.body || '').matchAll(/\]\(([^)]*assets\/[^)]+)\)/g)) {
      const name = assetName(m[1]);
      if (name && !used.has(name) && remote[`assets/${name}`]) entries.push({ path: `assets/${name}`, sha: null });
      const cj = companion(name);
      if (cj && !used.has(cj) && remote[`assets/${cj}`]) entries.push({ path: `assets/${cj}`, sha: null });
    }
  }

  let foldersContent;
  if (foldersDirty) {
    foldersContent = JSON.stringify((await db.meta.get('folders')) || [], null, 2) + '\n';
    entries.push({ path: 'folders.json', content: foldersContent });
  }
  if (!entries.length) return false;

  const parts = [];
  const created = edited.filter((n) => !n.path).length;
  if (created) parts.push(`${created} new`);
  if (edited.length - created) parts.push(`${edited.length - created} edited`);
  if (removedRemote.length) parts.push(`${removedRemote.length} deleted`);
  if (foldersDirty) parts.push('folders');
  const title = edited.length === 1 && !removedRemote.length ? `: ${displayTitle(edited[0]).slice(0, 50)}` : '';
  const message = `Notes app: ${parts.join(', ')}${title}`;

  const next = await gh.commit({ baseTree: head.tree, parent: head.commit, entries, message });
  await gh.updateRef(cfg.branch, next.commit);

  // Success: record what the repo now holds.
  for (const r of results) {
    const cur = await db.get('notes', r.id);
    if (!cur) continue;
    remote[r.path] = r.sha;
    // If the note was edited again during the push, keep it marked as edited.
    await db.put('notes', { ...cur, path: r.path, sha: r.sha, dirty: cur.rev !== r.rev });
  }
  for (const n of removedRemote) { delete remote[n.path]; await db.del('notes', n.id); }
  for (const e of entries) if (e.sha === null) delete remote[e.path];
  for (const a of assetResults) {
    remote[`assets/${a.name}`] = a.sha;
    const cur = await db.get('assets', a.name);
    if (cur) await db.put('assets', { ...cur, dirty: false, sha: a.sha });
  }
  if (foldersDirty) {
    remote['folders.json'] = await gitBlobSha(new TextEncoder().encode(foldersContent));
    await db.meta.set('foldersSha', remote['folders.json']);
    await db.meta.set('foldersDirty', false);
  }
  await db.meta.set('remoteShas', remote);
  await db.meta.set('head', next);
  return true;
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

// ---------- attachments (images, audio, other files) ----------
const urlCache = new Map();

export async function assetUrl(name) {
  if (!name) return null;
  if (urlCache.has(name)) return urlCache.get(name);
  let rec = await db.get('assets', name);
  const sha = ((await db.meta.get('remoteShas')) || {})[`assets/${name}`];
  // An image can change in the repo under the same name (e.g. Claude re-renders doodles).
  // Compare the saved copy's git sha with the repo's and download again if they differ.
  if (rec && !rec.dirty && sha && rec.sha !== sha) {
    const local = rec.sha || await gitBlobSha(new Uint8Array(await rec.blob.arrayBuffer()));
    if (local === sha) { rec = { ...rec, sha }; await db.put('assets', rec); } else rec = null;
  }
  if (!rec) {
    const c = await client();
    if (!sha || !c) return null;
    const bytes = await c.gh.blobBytes(sha);
    rec = { name, sha, blob: new Blob([bytes], { type: MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream' }), dirty: false };
    await db.put('assets', rec);
  }
  const url = URL.createObjectURL(rec.blob);
  urlCache.set(name, url);
  return url;
}

export async function addAsset(blob, ext) {
  const name = `${newId()}.${ext}`;
  await db.put('assets', { name, blob, dirty: true });
  urlCache.set(name, URL.createObjectURL(blob));
  return name;
}

// Save a file under a chosen name (used for a doodle's stroke file).
export async function addAssetAs(name, blob) {
  await db.put('assets', { name, blob, dirty: true });
  return name;
}
