// Notes app: screens, list, editor. Data lives in IndexedDB (db.js) and syncs
// to the GitHub repo (sync.js). Everything saves locally first, so the app
// works offline; sync catches up later.

import { db } from './db.js';
import { sync, onSyncStatus, connect, getConfig, assetUrl, addAsset, addAssetAs } from './sync.js';
import { newId, nowIso, displayTitle, isEmpty, plainText, firstImage, assetName, fold, companion } from './note.js';
import { prepareFile, MAX_BYTES, sizeText } from './media.js';
import { render, toggleCheck, markText, toEdit, fromEdit, imgMarker, fxRe, FX_SIZES } from './md.js';
import { Doodle } from './doodle.js';
import { lock } from './lock.js';
import { RELEASE } from './version.js';
import { swipeToClose } from './swipe.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Folder colours: many distinct hues so every folder can have its own.
const PALETTE = ['#ef5350', '#ff7043', '#ffa726', '#ffd54f', '#d4e157', '#9ccc65', '#66bb6a', '#26a69a',
  '#4dd0e1', '#29b6f6', '#42a5f5', '#5c6bc0', '#7e57c2', '#ab47bc', '#ec407a', '#f48fb1',
  '#a1887f', '#8d6e63', '#78909c', '#bdbdbd'];
const unusedColor = () => PALETTE.find((c) => !state.folders.some((f) => f.color === c)) || PALETTE[state.folders.length % PALETTE.length];
const TZ = 'Africa/Johannesburg';
const PAGE = 50;

const state = {
  notes: new Map(),      // id -> note record
  folders: [],           // [{name, color}]
  filter: 'all',         // 'all' | 'fav' | 'unfiled' | folder name
  query: '',
  sort: localStorage.getItem('sort') || 'updated',
  branch: localStorage.getItem('branch') || '', // '' = all branches, else a BRANCHES key
  current: null,         // note being viewed/edited
  editing: false,
  shown: 0,
  list: [],
};

// A locked note is "hidden" until the lock is opened (pattern or fingerprint) on this device.
const isHidden = (n) => n.locked && !lock.unlocked;
const LOCK_ICON = '<svg viewBox="0 0 24 24" class="lk"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>';
const FP_ICON = '<svg viewBox="0 0 24 24"><path d="M7 19c1.5-2 2-4.5 2-7a3 3 0 0 1 6 0c0 3-.5 5.5-1.5 8"/><path d="M4.5 15c.3-1 .5-2 .5-3a7 7 0 0 1 12.8-3.9"/><path d="M19 12c0 3-.4 5.5-1.3 7.5"/><path d="M12 12c0 3.5-.8 6.3-2.5 8.5"/></svg>';

// ---------------------------------------------------------------- dates

const fmt = (opts) => new Intl.DateTimeFormat('en-ZA', { timeZone: TZ, ...opts });
const dayKey = (d) => fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function shortDate(iso, approx) {
  if (approx) return 'Old import';
  const d = new Date(iso);
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return 'Today ' + fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  if (dayKey(d) === dayKey(new Date(now - 864e5))) return 'Yesterday';
  const sameYear = fmt({ year: 'numeric' }).format(d) === fmt({ year: 'numeric' }).format(now);
  return fmt(sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

function longDate(iso) {
  const d = new Date(iso);
  const time = fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const s = shortDate(iso);
  return s.startsWith('Today') ? s : `${fmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(d)}, ${time}`;
}

// ---------------------------------------------------------------- data

async function loadAll() {
  const all = await db.all('notes');
  state.notes = new Map(all.map((n) => [n.id, n]));
  state.folders = (await db.meta.get('folders')) || [];
}

// The five main branches, the same as Lifebranch (same colours). Every folder sits under one
// branch via its `branch` key in folders.json; a folder without one is "unsorted" and only
// shows under All. Claude sorts unsorted notes and folders into branches.
const ico = (d) => `<svg class="bi" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const BRANCHES = [
  { key: 'ai', label: 'AI', color: '#5b8def', icon: ico('<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5M10 10h4v4h-4z"/>') },
  { key: 'theology', label: 'Theology', color: '#e0705a', icon: ico('<path d="M12 2.5v19M6.5 8h11"/>') },
  { key: 'aviation', label: 'Aviation', color: '#2aa898', icon: ico('<path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/>') },
  { key: 'writing', label: 'Writing', color: '#9b7be8', icon: ico('<path d="M12 20.5h8.5"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>') },
  { key: 'stewardship', label: 'Stewardship', color: '#4fae5c', icon: ico('<path d="M12 21v-9"/><path d="M12 12C12 7.5 8.5 5 4 5c0 4.5 3.5 7 8 7z"/><path d="M12 14.5c0-4 3-6.5 8-6.5 0 4-3 6.5-8 6.5z"/>') },
];
const branchOf = (key) => BRANCHES.find((b) => b.key === key);
const folderBranch = (name) => (name && state.folders.find((f) => f.name === name)?.branch) || '';
const inBranch = (n) => !state.branch || folderBranch(n.folder) === state.branch;
const branchFolders = (key) => state.folders.filter((f) => (f.branch || '') === key);
// Small branch icon in the folder's branch colour, shown beside folder names in the All view.
const branchMark = (name) => { const b = branchOf(folderBranch(name)); return b && !state.branch ? `<span class="bmark" style="color:${b.color}">${b.icon}</span>` : ''; };

function folderColor(name) {
  return state.folders.find((f) => f.name === name)?.color || (name ? '#8eaaa6' : 'transparent');
}

function searchText(n) {
  if (n._fkey !== n.updated + n.rev) {
    n._f = fold(`${n.title}\n${n.body}`);
    n._fkey = n.updated + n.rev;
  }
  return n._f;
}

async function saveNote(n, { touch = true } = {}) {
  if (touch) n.updated = nowIso();
  n.dirty = true;
  n.rev = (n.rev || 0) + 1;
  state.notes.set(n.id, n);
  const { _f, _fkey, ...rec } = n;
  await db.put('notes', rec);
  scheduleSync(15000);
  updateSyncBadge();
}

// ---------------------------------------------------------------- sync glue

let syncTimer;
function scheduleSync(delay) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

async function runSync() {
  clearTimeout(syncTimer);
  try {
    await sync({ onChange: refreshAfterSync });
  } catch { /* status already shown */ }
  updateSyncBadge();
}

let lastStatus = { state: 'idle', text: '' };
onSyncStatus((s) => { lastStatus = s; updateSyncBadge(); });

async function refreshAfterSync() {
  // Typing in the title counts as editing too, even when the body is in view mode.
  const editing = state.editing || document.activeElement === titleEl();
  const keep = editing ? state.current : null;
  await loadAll();
  if (keep) {
    // Never yank a note out from under the editor, but take the file path and sha the
    // sync just recorded, so the next save edits the same file instead of making a new one.
    const fresh = state.notes.get(keep.id);
    if (fresh) {
      keep.path = fresh.path;
      keep.sha = fresh.sha;
      if (fresh.rev === keep.rev) keep.dirty = fresh.dirty;
    }
    state.notes.set(keep.id, keep);
  }
  if (state.current && !editing) {
    const fresh = state.notes.get(state.current.id);
    if (fresh) { state.current = fresh; fillNote(); }
  }
  if (screen() === 'list') renderList();
}

async function updateSyncBadge() {
  const waiting = [...state.notes.values()].filter((n) => n.dirty || n.deleted).length;
  const dot = $('#sync-dot');
  dot.className = 'sync-dot ' + (lastStatus.state === 'busy' ? 'busy' : lastStatus.state === 'error' ? 'error' : waiting ? 'dirty' : '');
  const last = await db.meta.get('lastSync');
  const token = await db.meta.get('token');
  let text;
  if (!token) text = 'Not connected: notes stay on this device';
  else if (lastStatus.state === 'busy' || lastStatus.state === 'error') text = lastStatus.text;
  else if (lastStatus.state === 'offline') text = `Offline${waiting ? ` · ${waiting} waiting to sync` : ''}`;
  else text = (last ? `Synced ${shortDate(nowIso(new Date(last))).replace('Today ', '')}` : 'Not synced yet') + (waiting ? ` · ${waiting} waiting` : '');
  $('#sync-status').textContent = text;
  $('#update-info').textContent = text;
}

// ---------------------------------------------------------------- screens & back button

function screen() {
  return ['list', 'note', 'doodle', 'settings'].find((s) => !$(`#${s}-screen`).classList.contains('hidden'));
}

function show(name) {
  for (const s of ['list', 'note', 'doodle', 'settings']) $(`#${s}-screen`).classList.toggle('hidden', s !== name);
}

function go(name, data = {}) {
  history.pushState({ screen: name, ...data }, '');
  route({ screen: name, ...data });
}

// Where the list was when we left it, so Back returns to the same spot.
let listPos = null;

function route(st) {
  const target = st?.screen || 'list';
  const from = screen();
  if (from === 'list' && target !== 'list') {
    const card = st?.id && document.querySelector(`.card-wrap[data-id="${CSS.escape(st.id)}"]`);
    listPos = { y: window.scrollY, shown: state.shown, id: st?.id, top: card ? card.getBoundingClientRect().top : null };
  }
  if (from === 'note' && target === 'list') leaveNote();
  if (target === 'list') {
    show('list');
    renderList();
    if (from !== 'list' && listPos) restoreListPos(listPos);
    listPos = null;
  }
  if (target === 'note') {
    show('note'); // show first: hidden elements can't be focused or measured
    if (from !== 'doodle') openNote(st.id);
  }
  if (target === 'doodle') { show('doodle'); requestAnimationFrame(() => doodle.reset(doodleEdit)); }
  if (target === 'settings') { show('settings'); renderSettings(); }
}

function restoreListPos(pos) {
  // Render at least as many cards as before, including the note that was opened.
  const idx = pos.id ? state.list.findIndex((n) => n.id === pos.id) : -1;
  const need = Math.max(pos.shown, idx + 1);
  while (state.shown < need && state.shown < state.list.length) renderMore();
  const card = pos.id && document.querySelector(`.card-wrap[data-id="${CSS.escape(pos.id)}"]`);
  // Put the opened note back where it was on screen (it may have moved if it was edited).
  if (card && pos.top !== null) window.scrollTo(0, window.scrollY + card.getBoundingClientRect().top - pos.top);
  else window.scrollTo(0, pos.y);
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

window.addEventListener('popstate', (e) => {
  if (!$('#sheet').classList.contains('hidden')) { hideSheet(); return; }
  route(e.state);
});

// ---------------------------------------------------------------- list

function filtered() {
  const terms = fold(state.query).split(/\s+/).filter(Boolean);
  const out = [];
  for (const n of state.notes.values()) {
    if (n.deleted || !inBranch(n)) continue;
    if (state.filter === 'fav' && !n.favourite) continue;
    if (state.filter === 'unfiled' && n.folder) continue;
    if (!['all', 'fav', 'unfiled'].includes(state.filter) && n.folder !== state.filter) continue;
    if (terms.length) {
      if (isHidden(n)) continue; // search never looks inside locked notes
      const t = searchText(n);
      if (!terms.every((w) => t.includes(w))) continue;
    }
    out.push(n);
  }
  const key = state.sort;
  // While searching, notes whose heading (title or first line) has every word come first.
  const head = (n) => { const t = fold(displayTitle(n)); return terms.length && terms.every((w) => t.includes(w)) ? 0 : 1; };
  out.sort((a, b) => (terms.length ? head(a) - head(b) : 0) || (b[key] || '').localeCompare(a[key] || ''));
  return { list: out, terms };
}

// Folder picker for the list: one button showing the current folder; tap opens a list.
// On a PC the branch's folders also show as pills beside it (see renderPills).
function folderOptions() {
  const live = [...state.notes.values()].filter((n) => !n.deleted && inBranch(n));
  const count = (fn) => live.filter(fn).length;
  const b = branchOf(state.branch);
  const names = (b ? branchFolders(b.key) : sortedFolders()).map((f) => f.name);
  if (!b) for (const n of live) if (n.folder && !names.includes(n.folder)) names.push(n.folder);
  return [
    { key: 'all', label: b ? `All ${b.label}` : 'All notes', n: live.length, color: b ? b.color : 'var(--accent)' },
    { key: 'fav', label: '★ Favourites', n: count((n) => n.favourite), color: '#f2c94c' },
    ...names.map((name) => ({ key: name, label: name, n: count((n) => n.folder === name), color: folderColor(name) })),
    ...(!b ? [{ key: 'unfiled', label: 'Unfiled', n: count((n) => !n.folder), color: 'var(--faint)' }] : []),
  ];
}

// Folders in branch order (AI, Theology, …), unsorted ones last; folders.json order within a branch.
function sortedFolders() {
  const rank = (f) => { const i = BRANCHES.findIndex((b) => b.key === f.branch); return i < 0 ? 99 : i; };
  return state.folders.map((f, i) => [f, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}

function renderBranches() {
  $('#branches').innerHTML = BRANCHES.map((b) => `<button data-branch="${b.key}" class="${state.branch === b.key ? 'active' : ''}" style="--bc:${b.color}" aria-pressed="${state.branch === b.key}" title="${b.label}">${b.icon}<span class="bl">${b.label}</span></button>`).join('');
}

function renderChips() {
  const opts = folderOptions();
  if (!opts.some((o) => o.key === state.filter)) state.filter = 'all';
  const cur = opts.find((o) => o.key === state.filter);
  $('#chips').innerHTML = `<button id="folder-select" class="folder-select">
    <span class="dot" style="background:${cur.color}"></span>${branchMark(cur.key)}<span class="name">${esc(cur.label)}</span>
    <span class="n">${cur.n}</span><svg viewBox="0 0 24 24" class="caret"><path d="M7 10l5 5 5-5"/></svg></button>`;
  renderBranches();
  renderPills(opts);
}

// PC only (hidden on phones by CSS): every folder of the current branch (or all folders) as
// pills that wrap onto as many rows as needed, so all are visible at once.
// PC: one block of pills filling the whole width: All notes, Favourites, every folder,
// Unfiled, then "+ New" and the sort switch at the end. (Phones use the dropdown instead.)
function renderPills(opts) {
  const pill = (o) => `<button class="chip ${o.key === 'all' ? 'all-pill ' : ''}${state.filter === o.key ? 'active' : ''}" data-f="${esc(o.key)}" style="--fc:${o.color}"><span class="dot" style="background:${o.color}"></span>${branchMark(o.key)}${esc(o.label)}<span class="n">${o.n}</span></button>`;
  $('#pills').innerHTML = opts.map(pill).join('')
    + '<button class="chip new-pill" data-new="1" title="New folder"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New</button>'
    + `<button class="text-btn sort-pill" data-sort="1">Sort: ${state.sort === 'updated' ? 'edited' : 'created'}</button>`;
}

function openFolderSelect() {
  const opts = folderOptions();
  const row = (o) => `<button class="sheet-item ${state.filter === o.key ? 'selected' : ''}" data-act="${esc(o.key)}"><span class="dot" style="background:${o.color}"></span>${branchMark(o.key)}<span class="grow">${esc(o.label)}</span><span class="count">${o.n}</span></button>`;
  const fixed = opts.filter((o) => ['all', 'fav'].includes(o.key));
  const folders = opts.filter((o) => !['all', 'fav'].includes(o.key));
  openSheet(`${fixed.map(row).join('')}<h4>Folders</h4>${folders.map(row).join('')}
    <button class="sheet-item" data-act="__new"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New folder</button>`, (act) => {
    if (act === '__new') { afterClose = () => folderEditor(null, (name) => { state.filter = name; }); return; }
    state.filter = act;
    renderList();
    window.scrollTo({ top: 0 });
  });
}

function renderList() {
  updateLockBtn();
  renderChips();
  const { list: all, terms } = filtered();
  const list = state.query ? all : all.filter((n) => !n.pinned); // pinned notes sit in the tiles instead
  state.list = list;
  state.terms = terms;
  state.shown = 0;
  const heading = state.filter === 'all' ? (branchOf(state.branch)?.label || 'Notes') : state.filter === 'fav' ? 'Favourites' : state.filter === 'unfiled' ? 'Unfiled' : state.filter;
  $('#list-heading').textContent = heading;
  $('#list-count').textContent = `${all.length} note${all.length === 1 ? '' : 's'}`;
  $('#result-info').textContent = state.query ? `Found ${list.length}` : '';
  $('#sort-btn').textContent = `Sort: ${state.sort === 'updated' ? 'edited' : 'created'}`;
  $('#note-list').innerHTML = '';
  const empty = $('#empty-state');
  empty.classList.toggle('hidden', all.length > 0);
  if (!all.length) {
    empty.innerHTML = state.query ? `<b>No matches</b>Nothing contains “${esc(state.query)}”.`
      : state.notes.size ? '<b>Nothing here yet</b>Tap + to write one.' : '<b>No notes yet</b>Connect your repo in settings, or tap + to start.';
  }
  renderPins();
  renderMore();
}

// Pinned notes (owner, 2026-12-16): square tiles stacked down the right of the list, in every view
// but search; they leave the list itself, and the first notes run beside them. Tap opens,
// long press gives the note's menu (where Unpin lives).
function renderPins() {
  const pins = state.query ? [] : [...state.notes.values()].filter((n) => n.pinned && !n.deleted)
    .sort((a, b) => (a.updated < b.updated ? 1 : -1));
  if (!pins.length) return;
  const html = pins.map((n) => {
    const color = folderColor(n.folder);
    if (isHidden(n)) return `<button class="pin locked" data-id="${esc(n.id)}" style="--fc:${color}" aria-label="Locked note">${LOCK_ICON}</button>`;
    const img = firstImage(n.body);
    const title = displayTitle(n) || 'Empty note';
    return `<button class="pin" data-id="${esc(n.id)}" style="--fc:${color}" aria-label="${esc(title)}">`
      + (img ? `<img data-asset="${esc(img)}" alt="">` : '') + `<span>${esc(title)}</span></button>`;
  }).join('');
  const box = $('#note-list');
  box.insertAdjacentHTML('afterbegin', `<div id="pins" class="pins" aria-label="Pinned notes">${html}</div>`);
  box.querySelectorAll('#pins img[data-asset]').forEach((img) => assetUrl(img.dataset.asset)
    .then((url) => { if (url) { img.src = url; img.parentElement.classList.add('pic'); } else img.remove(); })
    .catch(() => img.remove()));
}

function setupPins() {
  const box = $('#note-list');
  let timer = null, held = false;
  const menu = (pin) => { const n = state.notes.get(pin.dataset.id); if (n) noteMenu(n); };
  box.addEventListener('pointerdown', (e) => {
    const pin = e.target.closest('.pin');
    if (!pin) return;
    held = false;
    clearTimeout(timer);
    timer = setTimeout(() => { held = true; navigator.vibrate?.(15); menu(pin); }, 500);
  });
  const stop = () => clearTimeout(timer);
  box.addEventListener('pointerup', stop);
  box.addEventListener('pointercancel', stop);
  box.addEventListener('pointerleave', stop);
  box.addEventListener('contextmenu', (e) => {
    const pin = e.target.closest('.pin');
    if (!pin) return;
    e.preventDefault();
    stop();
    held = true;
    menu(pin);
  });
  box.addEventListener('click', (e) => {
    const pin = e.target.closest('.pin');
    if (!pin || held) { held = false; return; }
    const n = state.notes.get(pin.dataset.id);
    if (!n) return;
    if (isHidden(n)) unlockNotes().then((ok) => { if (ok) { renderList(); go('note', { id: n.id }); } });
    else go('note', { id: n.id });
  });
}

function renderMore() {
  const box = $('#note-list');
  box.querySelector('.list-sentinel')?.remove();
  const slice = state.list.slice(state.shown, state.shown + PAGE);
  box.insertAdjacentHTML('beforeend', slice.map((n) => cardHtml(n, state.terms)).join(''));
  state.shown += slice.length;
  if (state.shown < state.list.length) {
    box.insertAdjacentHTML('beforeend', '<div class="list-sentinel"></div>');
    listObserver.observe(box.querySelector('.list-sentinel'));
  }
  box.querySelectorAll('img.thumb:not([src])').forEach((img) => thumbObserver.observe(img));
}

const listObserver = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) { listObserver.disconnect(); renderMore(); }
}, { rootMargin: '600px' });

const thumbObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    thumbObserver.unobserve(e.target);
    assetUrl(e.target.dataset.asset).then((url) => { if (url) e.target.src = url; else e.target.remove(); }).catch(() => e.target.remove());
  }
}, { rootMargin: '300px' });

function snippet(n, terms) {
  const text = plainText(n.body);
  if (!terms.length) return '';
  const f = fold(text);
  const at = Math.min(...terms.map((t) => { const i = f.indexOf(t); return i < 0 ? Infinity : i; }));
  if (at === Infinity) return '';
  const start = Math.max(0, at - 40);
  return (start ? '…' : '') + text.slice(start, start + 140);
}

function cardHtml(n, terms) {
  if (isHidden(n)) return lockedCardHtml(n);
  const title = displayTitle(n);
  const preview = plainText(n.body).slice(0, 90);
  const dateIso = state.sort === 'created' ? n.created : n.updated;
  const date = shortDate(dateIso, n.date_approx && (state.sort === 'created' || n.updated === n.created));
  const color = folderColor(n.folder);
  const thumb = firstImage(n.body);
  const hl = (s) => markText(esc(s), terms);
  const snip = snippet(n, terms);
  const meta = [`<span>${date}</span>`];
  if (n.folder && state.filter !== n.folder) meta.push(`<span class="fname">${branchMark(n.folder)}${esc(n.folder)}</span>`);
  if (!snip && preview && (n.title || '').trim()) meta.push(`<span>${esc(preview)}</span>`);
  return `<div class="card-wrap" data-id="${esc(n.id)}">
    <div class="swipe-bg"><span class="l">${n.locked ? 'Remove lock' : 'Lock'}</span><span class="r">Delete</span></div>
    <div class="card" style="--fc:${color}">
      <div class="txt">
        <div class="t ${title ? '' : 'untitled'}">${title ? hl(title) : 'Empty note'}${n.conflict ? '<span class="tag">check</span>' : ''}</div>
        <div class="m">${meta.join(' · ')}</div>
        ${snip ? `<div class="snip">${hl(snip)}</div>` : ''}
      </div>
      ${thumb ? `<img class="thumb" data-asset="${esc(thumb)}" alt="">` : ''}
      <div class="flags">${n.locked ? LOCK_ICON : ''}${n.dirty || n.deleted ? '<span class="unsynced" title="Not synced yet"></span>' : ''}${n.favourite ? '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>' : ''}</div>
    </div>
  </div>`;
}

// A locked note in the list: no title, text or picture, just a padlock and its date/folder.
function lockedCardHtml(n) {
  const date = shortDate(state.sort === 'created' ? n.created : n.updated, n.date_approx);
  const meta = [`<span>${date}</span>`];
  if (n.folder && state.filter !== n.folder) meta.push(`<span class="fname">${branchMark(n.folder)}${esc(n.folder)}</span>`);
  return `<div class="card-wrap locked" data-id="${esc(n.id)}">
    <div class="swipe-bg"><span class="l">Remove lock</span><span class="r"></span></div>
    <div class="card" style="--fc:${folderColor(n.folder)}">
      <div class="txt"><div class="t untitled">${LOCK_ICON} Locked note</div><div class="m">${meta.join(' · ')}</div></div>
    </div>
  </div>`;
}

// Card taps, swipes (left: delete, right: lock or remove the lock) and long press (a menu of actions).
function setupListGestures() {
  const list = $('#note-list');
  let drag = null;
  let pressTimer = null;
  const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
  list.addEventListener('pointerdown', (e) => {
    const wrap = e.target.closest('.card-wrap');
    if (!wrap || e.button > 0) return;
    drag = { wrap, card: wrap.querySelector('.card'), x: e.clientX, y: e.clientY, dx: 0, active: false };
    // Hold still for half a second: the note's menu opens (and the tap that follows is ignored).
    cancelPress();
    pressTimer = setTimeout(() => {
      pressTimer = null;
      drag = null;
      wrap.dataset.swiped = '1';
      setTimeout(() => delete wrap.dataset.swiped, 700);
      navigator.vibrate?.(15);
      const n = state.notes.get(wrap.dataset.id);
      if (n) noteMenu(n);
    }, 500);
  });
  // The phone's own long-press menu (and right-click on a PC) gives way to ours.
  list.addEventListener('contextmenu', (e) => {
    const wrap = e.target.closest('.card-wrap');
    if (!wrap) return;
    e.preventDefault();
    cancelPress();
    drag = null;
    wrap.dataset.swiped = '1';
    setTimeout(() => delete wrap.dataset.swiped, 700);
    const n = state.notes.get(wrap.dataset.id);
    if (n) noteMenu(n);
  });
  list.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) cancelPress();
    if (!drag.active) {
      if (Math.abs(dy) > 10) { drag = null; return; }
      if (Math.abs(dx) > 12) { drag.active = true; drag.card.style.transition = 'none'; drag.card.setPointerCapture?.(e.pointerId); }
    }
    if (drag.active) { drag.dx = dx; drag.card.style.transform = `translateX(${dx}px)`; }
  });
  const end = () => {
    cancelPress();
    if (!drag) return;
    const { wrap, card, dx, active } = drag;
    drag = null;
    card.style.transition = '';
    if (!active) return;
    wrap.dataset.swiped = '1';
    setTimeout(() => delete wrap.dataset.swiped, 50);
    const n = state.notes.get(wrap.dataset.id);
    if (n && isHidden(n) && dx < -100) { card.style.transform = ''; snack('Unlock first'); return; }
    if (dx < -100 && n) {
      card.style.transform = 'translateX(-110%)';
      setTimeout(() => deleteNote(n), 180);
    } else if (dx > 100 && n) {
      // Drag from the left: lock the note, or (after the pattern) remove its lock.
      card.style.transform = '';
      (async () => {
        if (n.locked && !(await unlockNotes())) return;
        await toggleNoteLock(n);
        if (!n.locked) relockNow(); // the pattern opened only this one change
        renderList();
      })();
    } else {
      card.style.transform = '';
    }
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
  list.addEventListener('click', (e) => {
    const wrap = e.target.closest('.card-wrap');
    if (!wrap || wrap.dataset.swiped) return;
    const n = state.notes.get(wrap.dataset.id);
    if (n && isHidden(n)) unlockNotes().then((ok) => { if (ok) { renderList(); go('note', { id: n.id }); } });
    else go('note', { id: wrap.dataset.id });
  });
}

// Long press on a card: everything you can do to a note without opening it.
async function noteMenu(n) {
  if (!$('#sheet').classList.contains('hidden')) return; // already open (long press and the phone's own menu both fire)
  if (isHidden(n) && !(await unlockNotes())) return;
  renderList();
  const icon = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
  openSheet(`
    <h4 class="menu-title">${esc(displayTitle(n))}</h4>
    <button class="sheet-item" data-act="open">${icon('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>')}Open</button>
    <button class="sheet-item" data-act="move"><span class="dot" style="background:${n.folder ? folderColor(n.folder) : 'var(--faint)'}"></span>Move to folder<span class="sheet-hint">${esc(n.folder || 'No folder')}</span></button>
    <button class="sheet-item" data-act="pin">${icon('<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>')}${n.pinned ? 'Unpin' : 'Pin to top'}</button>
    <button class="sheet-item" data-act="fav">${icon('<path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/>')}${n.favourite ? 'Remove from favourites' : 'Add to favourites'}</button>
    <button class="sheet-item" data-act="share">${icon('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>')}Share</button>
    <button class="sheet-item" data-act="copy">${icon('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>')}Copy text</button>
    <button class="sheet-item" data-act="lock">${LOCK_ICON}${n.locked ? 'Remove lock' : 'Lock note'}</button>
    <button class="sheet-item danger" data-act="delete">${icon('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>')}Delete</button>`, async (act) => {
    const text = `${n.title ? n.title + '\n\n' : ''}${plainText(n.body) && n.body}`;
    if (act === 'open') afterClose = () => go('note', { id: n.id });
    if (act === 'move') afterClose = () => pickFolder(n, renderList);
    if (act === 'pin') {
      n.pinned = !n.pinned;
      await saveNote(n, { touch: false });
      renderList();
      snack(n.pinned ? 'Pinned' : 'Unpinned');
    }
    if (act === 'fav') {
      n.favourite = !n.favourite;
      await saveNote(n, { touch: false });
      renderList();
      snack(n.favourite ? 'Added to favourites' : 'Removed from favourites');
    }
    if (act === 'share') {
      if (navigator.share) navigator.share({ title: displayTitle(n), text }).catch(() => {});
      else { await navigator.clipboard?.writeText(text); snack('Copied (sharing not supported here)'); }
    }
    if (act === 'copy') { await navigator.clipboard?.writeText(text); snack('Copied'); }
    if (act === 'lock') afterClose = async () => { await toggleNoteLock(n); renderList(); };
    if (act === 'delete') afterClose = () => deleteNote(n);
  });
}

// ---------------------------------------------------------------- note screen

const titleEl = () => $('#title-input');
const bodyEl = () => $('#body-input');

// Resize a text box to fit its text. Shrinking it to "auto" first makes the page jump to the
// top, so the scroll position is saved and put back, then the cursor is kept in view.
function autoGrow(el) {
  const y = window.scrollY, sy = $('#note-scroll').scrollTop;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
  window.scrollTo(0, y);
  $('#note-scroll').scrollTop = sy;
  if (el === bodyEl()) requestAnimationFrame(() => keepCaretVisible(el));
}

// Where the cursor is on screen: measured with a hidden copy of the text up to the cursor.
function caretBox(el) {
  const cs = getComputedStyle(el);
  const d = document.createElement('div');
  for (const p of ['width', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing']) d.style[p] = cs[p];
  d.style.cssText += ';position:absolute;visibility:hidden;left:-9999px;top:0;white-space:pre-wrap;overflow-wrap:break-word;padding:0;box-sizing:border-box';
  d.textContent = el.value.slice(0, el.selectionEnd);
  const s = document.createElement('span');
  s.textContent = '\u200b';
  d.appendChild(s);
  document.body.appendChild(d);
  const y = s.offsetTop;
  d.remove();
  return { y, h: parseFloat(cs.lineHeight) || 28 };
}

// Top of the edit toolbar, or of the format choices when they are open above it.
const toolsTop = () => { const pop = $('#format-pop'); return (pop.classList.contains('hidden') ? $('#edit-toolbar') : pop).getBoundingClientRect().top; };
// Scroll just enough that the cursor line is not hidden behind the keyboard toolbar (or the header).
function keepCaretVisible(el) {
  if (document.activeElement !== el || el.classList.contains('hidden')) return;
  const { y, h } = caretBox(el);
  const top = el.getBoundingClientRect().top + y;
  const bottom = top + h;
  const limit = Math.min(window.innerHeight, toolsTop()) - 14;
  if (bottom > limit) window.scrollBy(0, bottom - limit);
  else if (top < 70) window.scrollBy(0, top - 70);
}

// When editing starts, put the cursor line in the middle of the visible area. The keyboard
// slides up a moment later and shrinks the screen, so this is repeated while it opens.
function centerCaret(el) {
  if (document.activeElement !== el) return;
  const { y, h } = caretBox(el);
  const top = el.getBoundingClientRect().top + y;
  const visible = Math.min(window.innerHeight, window.visualViewport?.height || Infinity, toolsTop());
  window.scrollBy(0, top + h / 2 - visible / 2);
}
// Editing always starts with the cursor at the end of the note.
function startEditing() {
  if (!state.editing) setEditing(true);
  const el = bodyEl();
  autoGrow(el);
  const pos = el.value.length;
  el.focus({ preventScroll: true });
  el.setSelectionRange(pos, pos);
  const again = () => requestAnimationFrame(() => centerCaret(el));
  again();
  window.addEventListener('resize', again);
  window.visualViewport?.addEventListener('resize', again);
  setTimeout(() => {
    window.removeEventListener('resize', again);
    window.visualViewport?.removeEventListener('resize', again);
  }, 1500);
}

function openNote(id) {
  const n = state.notes.get(id);
  if (!n || isHidden(n)) { history.replaceState({ screen: 'list' }, ''); route({ screen: 'list' }); return; }
  state.current = n;
  state.editing = false;
  fillNote();
  const fresh = isEmpty(n) && !n.path;
  setEditing(fresh);
  // New note: cursor in the title, page at the top (focusing the body made the
  // browser scroll the title out of view).
  if (fresh) titleEl().focus({ preventScroll: true });
  $('#note-scroll').scrollTop = 0;
  window.scrollTo(0, 0);
  if (fresh) requestAnimationFrame(() => window.scrollTo(0, 0));
}

function fillNote() {
  const n = state.current;
  titleEl().value = n.title || '';
  bodyEl().value = toEdit(n.body);
  updateTitleHint();
  autoGrow(titleEl());
  renderDates();
  renderFolderChip();
  $('#fav-btn').classList.toggle('on', !!n.favourite);
  $('#conflict-banner').classList.toggle('hidden', !n.conflict);
  if (!state.editing) renderView();
  updateWordCount();
}

// An empty title shows the note's first line greyed out, as in the list. Nothing is saved
// into the title unless you type one.
function updateTitleHint() {
  const n = state.current;
  if (!n) return;
  titleEl().placeholder = displayTitle({ body: state.editing ? fromEdit(bodyEl().value) : n.body }) || 'Title';
}

function renderDates() {
  const n = state.current;
  const created = n.date_approx ? 'Created: unknown (old import)' : `Created ${longDate(n.created)}`;
  const edited = n.updated !== n.created ? ` · Edited ${shortDate(n.updated)}` : '';
  $('#note-dates').textContent = created + (n.date_approx ? '' : edited);
}

function renderFolderChip() {
  const n = state.current;
  const chip = $('#folder-chip');
  chip.querySelector('.dot').style.background = n.folder ? folderColor(n.folder) : 'var(--faint)';
  chip.querySelector('.name').innerHTML = esc(n.folder || 'No folder');
}

function renderView() {
  const view = $('#note-view');
  view.innerHTML = render(state.current.body, { highlight: state.query ? fold(state.query).split(/\s+/).filter(Boolean) : null });
  view.querySelectorAll('[data-src]').forEach(async (el) => {
    const url = await assetUrl(assetName(el.dataset.src)).catch(() => null);
    if (el.tagName === 'A') { if (url) el.href = url; else el.textContent += ' (not available offline)'; }
    else if (url) el.src = url;
    else if (el.tagName === 'IMG') el.alt = el.alt || 'Image not available offline';
  });
}

function updateWordCount() {
  const words = plainText(state.current?.body).split(/\s+/).filter(Boolean).length;
  $('#word-count').textContent = words ? `${words} word${words === 1 ? '' : 's'}` : '';
}

function setEditing(on) {
  state.editing = on;
  $('#note-view').classList.toggle('hidden', on);
  bodyEl().classList.toggle('hidden', !on);
  $('[data-cmd="done"]').textContent = on ? 'Done' : 'Edit';
  if (!on) showFormatPop(false);
  if (on) { bodyEl().value = toEdit(state.current.body); requestAnimationFrame(() => autoGrow(bodyEl())); }
  else renderView();
}

let saveTimer;
function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 350);
}

async function flushSave() {
  clearTimeout(saveTimer);
  const n = state.current;
  if (!n) return;
  const title = titleEl().value.replace(/\n/g, ' ');
  const body = state.editing ? fromEdit(bodyEl().value) : n.body;
  if (title === (n.title || '') && body === (n.body || '')) return;
  n.title = title;
  n.body = body;
  await saveNote(n);
  renderDates();
  updateWordCount();
}

async function leaveNote() {
  await flushSave();
  const n = state.current;
  state.current = null;
  if (n?.locked && lock.unlocked) { lock.relock(); updateLockBtn(); } // a locked note asks for the pattern every time it is opened
  state.editing = false;
  document.activeElement?.blur();
  if (n && isEmpty(n) && !n.path) {
    state.notes.delete(n.id);
    await db.del('notes', n.id);
  }
}

async function deleteNote(n) {
  n.deleted = true;
  await saveNote(n, { touch: false });
  if (screen() === 'list') renderList();
  snack('Note deleted', 'Undo', async () => {
    n.deleted = false;
    await saveNote(n, { touch: false });
    renderList();
  });
}

// Insert text at the cursor, on its own line(s).
let savedCursor = null;
function insertBlock(text) {
  if (/^!\[/.test(text)) text = imgMarker(text); // images show as a short marker while editing
  if (!state.editing) setEditing(true);
  const el = bodyEl();
  const pos = savedCursor ?? el.selectionStart ?? el.value.length;
  savedCursor = null;
  const before = el.value.slice(0, pos);
  const after = el.value.slice(pos);
  const pre = before && !before.endsWith('\n') ? '\n' : '';
  const post = after.startsWith('\n') ? '' : '\n';
  el.value = before + pre + text + post + after;
  const caret = (before + pre + text + post).length;
  el.setSelectionRange(caret, caret);
  autoGrow(el);
  queueSave();
}

// Toggle a prefix ("- [ ] ", "- ", "## ") on the selected lines.
function togglePrefix(prefix, pattern) {
  const el = bodyEl();
  const v = el.value;
  const start = v.lastIndexOf('\n', el.selectionStart - 1) + 1;
  let end = v.indexOf('\n', el.selectionEnd);
  if (end < 0) end = v.length;
  const lines = v.slice(start, end).split('\n');
  const all = lines.every((l) => pattern.test(l));
  const strip = /^(\s*)([\u2610\u2611]\s?|[-*]\s+\[[ xX]\]\s|[-*•]\s+|#{1,3}\s+|\d+[.)]\s+)/;
  const next = lines.map((l) => (all ? l.replace(pattern, '') : prefix + l.replace(strip, '$1'))).join('\n');
  el.value = v.slice(0, start) + next + v.slice(end);
  const caret = start + next.length;
  el.setSelectionRange(caret, caret);
  el.focus();
  queueSave();
}

function wrapSelection(mark) {
  const el = bodyEl();
  const { selectionStart: s, selectionEnd: e, value: v } = el;
  const sel = v.slice(s, e);
  el.value = v.slice(0, s) + mark + sel + mark + v.slice(e);
  el.setSelectionRange(s + mark.length, e + mark.length);
  el.focus();
  queueSave();
}

// ---- text format: size and colour, stored as {big red: words}
// Pick with text selected to format it; with no selection the whole line is formatted.
// With the cursor inside already formatted text, a pick changes (or clears) that part.
function fxGroupAt(v, s, e) {
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  const le = v.indexOf('\n', e) < 0 ? v.length : v.indexOf('\n', e);
  for (const m of v.slice(ls, le).matchAll(fxRe())) {
    const start = ls + m.index, end = start + m[0].length;
    if (start <= s && e <= end) return { start, end, opts: m[1].split(' '), text: m[2] };
  }
  return null;
}
const PREFIX_RE = /^(\s*(?:[☐☑]\s?|[-*•]\s+|#{1,3}\s+|\d+[.)]\s+|>\s?)?)/;

function applyFx(kind, value) {
  const el = bodyEl();
  const v = el.value;
  let { selectionStart: s, selectionEnd: e } = el;
  const isSize = (o) => FX_SIZES.includes(o);
  const g = fxGroupAt(v, s, e);
  let out, from, to, selFrom, selTo;
  if (g) { // change what is already formatted
    const opts = g.opts.filter((o) => (kind === 'size' ? !isSize(o) : isSize(o)));
    if (value) kind === 'size' ? opts.unshift(value) : opts.push(value);
    const head = opts.length ? `{${opts.join(' ')}: ` : '';
    out = opts.length ? `${head}${g.text}}` : g.text;
    [from, to] = [g.start, g.end];
    selFrom = from + head.length; selTo = selFrom + g.text.length;
  } else {
    if (!value) return; // "normal" on plain text: nothing to do
    if (s === e) { // no selection: the whole line, after any checkbox / bullet / heading mark
      s = v.lastIndexOf('\n', s - 1) + 1;
      e = v.indexOf('\n', s) < 0 ? v.length : v.indexOf('\n', s);
      s += v.slice(s, e).match(PREFIX_RE)[1].length;
    }
    // a selection over several lines formats each line on its own
    const parts = v.slice(s, e).split('\n');
    out = parts.map((t) => {
      const lead = t.match(PREFIX_RE)[1];
      const body = t.slice(lead.length).replace(/\s+$/, '');
      const tail = t.slice(lead.length + body.length);
      return body && !/^[▣♪▶▤] /.test(body) ? `${lead}{${value}: ${body}}${tail}` : t;
    }).join('\n');
    if (!v.slice(s, e).trim()) out = `{${value}: }`; // empty line: start formatted text here
    [from, to] = [s, e];
    const head = `{${value}: `;
    selFrom = from + (parts.length === 1 && out.startsWith(head) ? head.length : 0);
    selTo = from + out.length - (parts.length === 1 && out.endsWith('}') ? 1 : 0);
    if (!v.slice(s, e).trim()) selFrom = selTo = from + head.length;
  }
  el.value = v.slice(0, from) + out + v.slice(to);
  el.setSelectionRange(selFrom, selTo);
  el.focus();
  autoGrow(el);
  queueSave();
  markFxActive();
}

// Light up the size and colour of the text at the cursor.
function markFxActive() {
  const pop = $('#format-pop');
  if (pop.classList.contains('hidden')) return;
  const el = bodyEl();
  const g = fxGroupAt(el.value, el.selectionStart, el.selectionEnd);
  const opts = g ? g.opts : [];
  pop.querySelectorAll('.fx-row').forEach((row) => {
    const cur = opts.find((o) => (row.dataset.kind === 'size') === FX_SIZES.includes(o)) || '';
    row.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.fx === cur));
  });
}
function showFormatPop(on) {
  $('#format-pop').classList.toggle('hidden', !on);
  $('[data-cmd="format"]').classList.toggle('on', on);
  markFxActive();
  if (on) requestAnimationFrame(() => keepCaretVisible(bodyEl()));
}

async function handleCommand(cmd) {
  if (cmd !== 'format') showFormatPop(false);
  if (cmd === 'done') {
    if (state.editing) { await flushSave(); setEditing(false); document.activeElement?.blur(); }
    else startEditing();
    return;
  }
  if (!state.editing) startEditing();
  if (cmd === 'check') togglePrefix('\u2610 ', /^\s*[\u2610\u2611]\s?/);
  if (cmd === 'list') togglePrefix('- ', /^\s*[-*•]\s+(?!\[[ xX]\])/);
  if (cmd === 'heading') togglePrefix('## ', /^#{1,3}\s+/);
  if (cmd === 'bold') wrapSelection('**');
  if (cmd === 'format') showFormatPop($('#format-pop').classList.contains('hidden'));
  if (cmd === 'attach') { savedCursor = bodyEl().selectionStart; $('#image-input').click(); }
  if (cmd === 'doodle') {
    doodleEdit = null;
    savedCursor = bodyEl().selectionStart;
    await flushSave();
    document.activeElement?.blur(); // close the keyboard before measuring the drawing square
    go('doodle');
  }
}

// Big view of a picture, with a button to draw on it.
function openLightbox(img) {
  if (!img.src) return;
  const src = img.dataset.src;
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${img.src}" alt=""><div class="lb-bar"><button data-act="edit">Draw on it</button><button data-act="close">Close</button></div>`;
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    box.remove();
    if (b?.dataset.act === 'edit') editPicture(src);
  });
  document.body.appendChild(box);
  swipeToClose(box, () => box.remove(), { wide: Infinity }); // swipe the picture down to close it
}

// Re-open a doodle in the drawing pad. A doodle saved by this version brings its strokes back
// (everything can be erased or changed); an older doodle or any other picture is drawn on top of.
let doodleEdit = null;
async function editPicture(src) {
  const name = assetName(src);
  await flushSave();
  let strokes = null, base = null;
  try {
    const j = companion(name) && await assetUrl(companion(name));
    if (j) strokes = await (await fetch(j)).json();
  } catch { strokes = null; }
  if (!strokes) {
    const url = await assetUrl(name).catch(() => null);
    base = url && await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
    if (!base) { snack('Picture not available offline'); return; }
  }
  doodleEdit = { src, strokes, base };
  go('doodle');
}

function setupNoteScreen() {
  $('#back-btn').addEventListener('click', () => history.back());
  titleEl().addEventListener('input', () => {
    const el = titleEl();
    if (el.value.includes('\n')) { // Enter typed: keep the title on one line, go to the body
      el.value = el.value.replace(/\n/g, '');
      if (!state.editing) setEditing(true);
      bodyEl().focus();
      bodyEl().setSelectionRange(0, 0);
    }
    autoGrow(el);
    queueSave();
  });
  titleEl().addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!state.editing) setEditing(true);
      bodyEl().focus();
      bodyEl().setSelectionRange(0, 0);
    }
  });
  bodyEl().addEventListener('input', () => { autoGrow(bodyEl()); updateTitleHint(); queueSave(); });

  // Smart Enter: continue checklists and bullet lists.
  bodyEl().addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    const el = bodyEl();
    const pos = el.selectionStart;
    const lineStart = el.value.lastIndexOf('\n', pos - 1) + 1;
    const line = el.value.slice(lineStart, pos);
    const m = line.match(/^(\s*)([\u2610\u2611]\s|[-*]\s+\[[ xX]\]\s|[-*•]\s+|(\d+)[.)]\s+)(.*)$/);
    if (!m) return;
    e.preventDefault();
    if (!m[4].trim()) { // empty item: end the list
      el.value = el.value.slice(0, lineStart) + el.value.slice(pos);
      el.setSelectionRange(lineStart, lineStart);
    } else {
      const marker = m[3] ? `${Number(m[3]) + 1}. ` : m[2].replace(/\[[xX]\]/, '[ ]').replace('\u2611', '\u2610');
      const ins = '\n' + m[1] + marker;
      el.value = el.value.slice(0, pos) + ins + el.value.slice(el.selectionEnd);
      el.setSelectionRange(pos + ins.length, pos + ins.length);
    }
    autoGrow(el);
    queueSave();
  });

  $('#note-view').addEventListener('click', async (e) => {
    const li = e.target.closest('li[data-line]');
    if (li) {
      state.current.body = toggleCheck(state.current.body, Number(li.dataset.line));
      await saveNote(state.current);
      renderView();
      return;
    }
    if (e.target.closest('a')) return;
    const pic = e.target.closest('img');
    if (pic) { openLightbox(pic); return; } // a picture opens big; it does not switch to editing
    if (e.target.closest('.media')) return; // audio / video players
    startEditing();
  });

  $('#edit-toolbar').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // keep keyboard open
  $('#edit-toolbar').addEventListener('click', (e) => {
    const fx = e.target.closest('button[data-fx]');
    if (fx) { applyFx(fx.parentElement.dataset.kind, fx.dataset.fx); return; }
    const b = e.target.closest('button[data-cmd]');
    if (b) handleCommand(b.dataset.cmd);
  });
  document.addEventListener('selectionchange', markFxActive);
  document.addEventListener('pointerdown', (e) => { // tap anywhere outside the toolbar closes the format choices
    if (!$('#format-pop').classList.contains('hidden') && !e.target.closest('#edit-toolbar') && e.target !== bodyEl()) showFormatPop(false);
  });

  $('#image-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) snack('Making it smaller…');
    let f;
    try { f = await prepareFile(file); } catch { snack('Could not read that file'); return; }
    if (f.blob.size > MAX_BYTES) { snack(`Too big to add (${sizeText(f.blob.size)}, limit ${sizeText(MAX_BYTES)})`); return; }
    const name = await addAsset(f.blob, f.ext);
    insertBlock(`![${f.alt}](../../assets/${name})`);
    if (f.kind !== 'image') snack(f.blob === file ? `Added (${sizeText(file.size)})` : `Added: ${sizeText(file.size)} → ${sizeText(f.blob.size)}`);
  });

  $('#fav-btn').addEventListener('click', async () => {
    const n = state.current;
    n.favourite = !n.favourite;
    $('#fav-btn').classList.toggle('on', n.favourite);
    await saveNote(n, { touch: false });
  });

  $('#folder-chip').addEventListener('click', () => pickFolder(state.current));
  $('#conflict-banner').addEventListener('click', async () => {
    const n = state.current;
    n.conflict = false;
    const { _f, _fkey, ...rec } = n;
    await db.put('notes', rec);
    $('#conflict-banner').classList.add('hidden');
  });

  $('#more-btn').addEventListener('click', async () => {
    await flushSave();
    const n = state.current;
    openSheet(`
      <button class="sheet-item" data-act="share"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>Share</button>
      <button class="sheet-item" data-act="copy"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>Copy text</button>
      <button class="sheet-item" data-act="lock">${LOCK_ICON}${n.locked ? 'Remove lock' : 'Lock note'}</button>
      <button class="sheet-item danger" data-act="delete"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>Delete</button>`, async (act) => {
      if (act === 'lock') afterClose = () => toggleNoteLock(n);
      const text = `${n.title ? n.title + '\n\n' : ''}${plainText(n.body) && n.body}`;
      if (act === 'share') {
        if (navigator.share) navigator.share({ title: displayTitle(n), text }).catch(() => {});
        else { await navigator.clipboard?.writeText(text); snack('Copied (sharing not supported here)'); }
      }
      if (act === 'copy') { await navigator.clipboard?.writeText(text); snack('Copied'); }
      if (act === 'delete') afterClose = () => { history.back(); setTimeout(() => deleteNote(n), 50); };
    });
  });
}

// ---------------------------------------------------------------- doodle

let doodle;
function setupDoodle() {
  doodle = new Doodle($('#doodle-canvas'), $('#doodle-colors'), $('#doodle-sizes'));
  $('#doodle-cancel').addEventListener('click', () => { doodleEdit = null; history.back(); });
  $('#doodle-undo').addEventListener('click', () => doodle.undo());
  $('#doodle-clear').addEventListener('click', () => doodle.clear());
  $('#doodle-save').addEventListener('click', async () => {
    const edit = doodleEdit;
    doodleEdit = null;
    if (edit ? !doodle.changed : doodle.isEmpty) { history.back(); return; }
    const blob = await doodle.toBlob();
    const name = await addAsset(blob, 'jpg');
    // Keep the strokes beside the picture so it can be edited again (not when it was drawn on top of a picture).
    if (!doodle.base) await addAssetAs(companion(name), new Blob([JSON.stringify(doodle.toJSON())], { type: 'application/json' }));
    history.back();
    if (edit) { // swap the old picture for the new one in the note
      setTimeout(async () => {
        const n = state.current;
        n.body = (n.body || '').replace(edit.src, `../../assets/${name}`);
        await saveNote(n);
        if (state.editing) bodyEl().value = toEdit(n.body); else renderView();
      }, 60);
      return;
    }
    setTimeout(() => { setEditing(true); insertBlock(`![doodle](../../assets/${name})`); }, 60);
  });
}

// ---------------------------------------------------------------- folders

async function saveFolders() {
  await db.meta.set('folders', state.folders);
  await db.meta.set('foldersDirty', true);
  scheduleSync(5000);
}

function pickFolder(n, onDone = renderFolderChip) {
  const item = (f) => `<button class="sheet-item ${n.folder === f.name ? 'selected' : ''}" data-act="${esc(f.name)}"><span class="dot" style="background:${f.color}"></span>${esc(f.label || f.name)}</button>`;
  const groups = BRANCHES.map((b) => [b, branchFolders(b.key)]).filter(([, fs]) => fs.length);
  const loose = state.folders.filter((f) => !branchOf(f.branch));
  openSheet(`${item({ name: '', color: 'var(--faint)', label: 'No folder (Claude sorts it later)' })}
    ${groups.map(([b, fs]) => `<h4 class="branch-h" style="color:${b.color}">${b.icon}${b.label}</h4>${fs.map(item).join('')}`).join('')}
    ${loose.length ? `<h4>Unsorted</h4>${loose.map(item).join('')}` : ''}
    <button class="sheet-item" data-act="__new"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New folder</button>`, async (act) => {
    if (act === '__new') { afterClose = () => folderEditor(null, async (name) => { n.folder = name; await saveNote(n, { touch: false }); onDone(); }); return; }
    n.folder = act;
    await saveNote(n, { touch: false });
    onDone();
  });
}

// Create (folder = null) or edit a folder: name, colour, delete.
function folderEditor(folder, onCreated) {
  let color = folder?.color || unusedColor();
  let branch = folder ? folder.branch || '' : state.branch || 'ai';
  openSheet(`<h4>${folder ? 'Edit folder' : 'New folder'}</h4>
    <input class="sheet-input" id="folder-name" value="${esc(folder?.name || '')}" placeholder="Folder name" maxlength="40">
    <div class="colors">${PALETTE.map((c) => `<button data-color="${c}" style="background:${c}" class="${c === color ? 'active' : ''}${state.folders.some((f) => f.color === c && f !== folder) ? ' used' : ''}"></button>`).join('')}</div>
    <div class="branch-pick">${BRANCHES.map((b) => `<button data-branch="${b.key}" style="--bc:${b.color}" class="${branch === b.key ? 'active' : ''}">${b.icon}<span>${b.label}</span></button>`).join('')}</div>
    <div class="sheet-actions">${folder ? '<button class="text-btn" data-act="delete" style="color:var(--danger)">Delete folder</button><span class="spacer"></span>' : ''}<button class="done-btn" data-act="save">${folder ? 'Save' : 'Create'}</button></div>`,
  async (act) => {
    const name = $('#folder-name').value.trim().replace(/[\r\n]/g, ' ');
    if (act === 'delete') {
      state.folders = state.folders.filter((f) => f !== folder);
      for (const n of state.notes.values()) if (n.folder === folder.name) { n.folder = ''; await saveNote(n, { touch: false }); }
      if (state.filter === folder.name) state.filter = 'all';
    }
    if (act === 'save') {
      if (!name) return false;
      if (folder) {
        if (name !== folder.name) {
          if (state.folders.some((f) => f.name === name)) { snack('A folder with that name exists'); return false; }
          for (const n of state.notes.values()) if (n.folder === folder.name) { n.folder = name; await saveNote(n, { touch: false }); }
          if (state.filter === folder.name) state.filter = name;
        }
        folder.name = name;
        folder.color = color;
        folder.branch = branch;
        delete folder.space;
      } else {
        if (!state.folders.some((f) => f.name === name)) state.folders.push({ name, color, branch });
        onCreated?.(name);
      }
    }
    await saveFolders();
    if (screen() === 'list') renderList();
    if (screen() === 'settings') renderSettings();
  }, (sheet) => {
    sheet.querySelector('.colors').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      color = b.dataset.color;
      sheet.querySelectorAll('.colors button').forEach((x) => x.classList.toggle('active', x === b));
    });
    sheet.querySelector('.branch-pick').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      branch = branch === b.dataset.branch ? '' : b.dataset.branch; // tap again: no branch
      sheet.querySelectorAll('.branch-pick button').forEach((x) => x.classList.toggle('active', x.dataset.branch === branch));
    });
    if (!folder) setTimeout(() => $('#folder-name').focus(), 100);
  });
}

// ---------------------------------------------------------------- sheet & snackbar

let sheetHandler = null;
function openSheet(html, onAction, onOpen) {
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.classList.remove('hidden');
  $('#sheet-backdrop').classList.remove('hidden');
  sheetHandler = onAction;
  history.pushState({ ...(history.state || {}), sheet: true }, '');
  onOpen?.(sheet);
}

// Run something once the current sheet has fully closed (e.g. open a second sheet).
let afterClose = null;
let onSheetClose = null;
function hideSheet() {
  const closing = onSheetClose;
  onSheetClose = null;
  closing?.();
  $('#sheet').classList.add('hidden');
  $('#sheet-backdrop').classList.add('hidden');
  sheetHandler = null;
  const fn = afterClose;
  afterClose = null;
  if (fn) setTimeout(fn, 0);
}

function closeSheet() { if (!$('#sheet').classList.contains('hidden')) history.back(); }

function setupSheet() {
  $('#sheet-backdrop').addEventListener('click', closeSheet);
  swipeToClose($('#sheet'), closeSheet, { wide: Infinity }); // swipe the sheet down to close it (not while drawing a pattern)
  $('#sheet').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !sheetHandler) return;
    const handler = sheetHandler;
    const result = await handler(b.dataset.act);
    if (result !== false) closeSheet();
  });
}

let snackTimer;
function snack(text, action, fn) {
  const bar = $('#snackbar');
  $('#snack-text').textContent = text;
  const btn = $('#snack-action');
  btn.textContent = action || '';
  btn.classList.toggle('hidden', !action);
  btn.onclick = () => { bar.classList.add('hidden'); fn?.(); };
  bar.classList.remove('hidden');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => bar.classList.add('hidden'), action ? 5000 : 2200);
}

// ---------------------------------------------------------------- lock

// Pattern lock: 8 dots on a ring, each in its own colour. Draw through at least 4 of them.
// A trail of light follows your finger or mouse; each segment takes the colour of the dot it
// reaches. On a PC you can also press 1-8 and Enter.
const PAT_COLORS = ['#5b8def', '#e0705a', '#2aa898', '#9b7be8', '#4fae5c', '#f2c94c', '#ec407a', '#4dd0e1'];
const PAT_R = 102;
const patPos = (i) => { const a = (-90 + i * 45) * Math.PI / 180; return [Math.cos(a) * PAT_R, Math.sin(a) * PAT_R]; };

// verify(pattern) may return false (wrong: shake and clear) or a value to finish with.
// Resolves with that value, true after a fingerprint unlock, or null if closed.
function patternPad({ title, sub = '', verify, bio = false }) {
  return new Promise((resolve) => {
    const dots = PAT_COLORS.map((c, i) => { const [x, y] = patPos(i);
      return `<g class="pat-dot" data-i="${i}" style="--c:${c}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle class="halo" r="24"/><circle class="ring" r="14"/><circle class="core" r="7"/></g>`; }).join('');
    openSheet(`<div class="patpad"><h4>${title}</h4><div class="pin-sub muted">${sub}</div>
      <svg class="pat" data-noswipe viewBox="-150 -150 300 300" aria-label="Draw your pattern">
        <circle class="pat-orbit" r="${PAT_R}"/><circle class="pat-core" r="34"/>
        <g class="pat-glyph" transform="translate(-12 -12)"><path d="M12 21v-9"/><path d="M12 12C12 7.5 8.5 5 4 5c0 4.5 3.5 7 8 7z"/><path d="M12 14.5c0-4 3-6.5 8-6.5 0 4-3 6.5-8 6.5z"/></g>
        <g class="pat-lines"></g><line class="pat-live" x1="0" y1="0" x2="0" y2="0"/>${dots}</svg>
      <div class="pat-foot">${bio ? `<button class="text-btn pat-bio">${FP_ICON}Face / fingerprint</button>` : ''}</div></div>`, null, (sheet) => {
      const svg = sheet.querySelector('svg.pat'), lines = svg.querySelector('.pat-lines'), live = svg.querySelector('.pat-live');
      const subEl = sheet.querySelector('.pin-sub');
      let seq = [], drawing = false, busy = false, result = null;
      const toSvg = (e) => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 300 - 150, (e.clientY - r.top) / r.height * 300 - 150]; };
      const paint = () => {
        svg.querySelectorAll('.pat-dot').forEach((d) => d.classList.toggle('on', seq.includes(+d.dataset.i)));
        lines.innerHTML = seq.slice(1).map((i, k) => { const [x1, y1] = patPos(seq[k]), [x2, y2] = patPos(i);
          return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" style="--c:${PAT_COLORS[i]}"/>`; }).join('');
        live.style.display = drawing && seq.length ? '' : 'none';
      };
      const add = (i) => { if (seq.includes(i)) return; seq.push(i); navigator.vibrate?.(12); paint(); };
      const hit = ([x, y]) => PAT_COLORS.findIndex((_, i) => { const [dx, dy] = patPos(i); return Math.hypot(x - dx, y - dy) < 30; });
      const reset = (msg) => { svg.classList.add('bad'); if (msg) subEl.textContent = msg;
        setTimeout(() => { seq = []; svg.classList.remove('bad'); paint(); }, 480); };
      const finish = async () => {
        drawing = false; paint();
        if (!seq.length || busy) return;
        if (seq.length < 4) { reset('Join at least 4 dots'); return; }
        busy = true;
        const r = verify ? await verify(seq.join('-')) : seq.join('-');
        busy = false;
        if (r === false) { reset(sub); return; }
        result = r; svg.classList.add('good'); setTimeout(closeSheet, 320);
      };
      svg.addEventListener('pointerdown', (e) => {
        if (busy) return;
        e.preventDefault(); svg.setPointerCapture(e.pointerId);
        seq = []; drawing = true; const p = toSvg(e), i = hit(p); if (i >= 0) add(i);
        live.setAttribute('x2', p[0]); live.setAttribute('y2', p[1]); paint();
      });
      svg.addEventListener('pointermove', (e) => {
        if (!drawing) return;
        const p = toSvg(e), i = hit(p); if (i >= 0) add(i);
        if (seq.length) { const [x, y] = patPos(seq[seq.length - 1]);
          live.setAttribute('x1', x); live.setAttribute('y1', y); live.setAttribute('x2', p[0]); live.setAttribute('y2', p[1]);
          live.style.setProperty('--c', PAT_COLORS[seq[seq.length - 1]]); }
      });
      svg.addEventListener('pointerup', finish);
      svg.addEventListener('pointercancel', () => { drawing = false; seq = []; paint(); });
      const bioBtn = sheet.querySelector('.pat-bio');
      const tryBio = async () => { if (busy) return; busy = true; const ok = await lock.unlockWithBio(); busy = false; if (ok) { result = true; closeSheet(); } };
      bioBtn?.addEventListener('click', tryBio);
      const keys = (e) => {
        if (/^[1-8]$/.test(e.key)) { e.preventDefault(); add(+e.key - 1); }
        else if (e.key === 'Backspace') { e.preventDefault(); seq.pop(); paint(); }
        else if (e.key === 'Enter') { e.preventDefault(); finish(); }
      };
      document.addEventListener('keydown', keys);
      document.activeElement?.blur();
      onSheetClose = () => { document.removeEventListener('keydown', keys); setTimeout(() => resolve(result), 0); };
      paint();
      if (bio) setTimeout(tryBio, 300); // ask for the fingerprint straight away
    });
  });
}

// Open the lock for this session. Returns true when open.
async function unlockNotes() {
  if (lock.unlocked) return true;
  if (!(await lock.hasPin())) return choosePattern('This device has no pattern yet. Draw one to open locked notes.');
  const ok = await patternPad({ title: 'Draw your pattern', sub: 'to open locked notes', verify: async (p) => (await lock.checkPin(p)) || false, bio: await lock.hasBio() });
  if (ok) updateLockBtn();
  return !!ok;
}

async function choosePattern(sub = 'Join at least 4 of the 8 dots. You draw it to open locked notes.') {
  const first = await patternPad({ title: 'Draw a new pattern', sub });
  if (!first) return false;
  const again = await patternPad({ title: 'Draw it again', sub: 'to make sure', verify: (p) => (p === first ? p : false) });
  if (!again) return false;
  await lock.setPin(first);
  updateLockBtn();
  if (!(await lock.hasBio()) && (await lock.bioAvailable())) snack('Pattern set', 'Use fingerprint too', () => enableBio());
  else snack('Pattern set');
  return true;
}

async function enableBio() {
  try { await lock.enableBio(); snack('Fingerprint / face unlock is on'); } catch { snack('Could not turn on fingerprint here'); }
  if (screen() === 'settings') renderSettings();
}

async function toggleNoteLock(n) {
  if (!n.locked) {
    if (!(await lock.hasPin()) && !(await choosePattern())) return;
    n.locked = true;
    snack('Note locked');
  } else {
    n.locked = false;
    snack('Lock removed');
  }
  await saveNote(n, { touch: false });
  updateLockBtn();
}

// Padlock in the list header: shows when there are locked notes. Tap to open them,
// or (while open) to lock them again.
function updateLockBtn() {
  const any = [...state.notes.values()].some((n) => n.locked && !n.deleted);
  const b = $('#lock-btn');
  b.classList.toggle('hidden', !any);
  b.classList.toggle('open', lock.unlocked);
  b.setAttribute('aria-label', lock.unlocked ? 'Lock notes again' : 'Open locked notes');
  b.title = b.getAttribute('aria-label');
}

function relockNow() {
  if (!lock.unlocked) return;
  lock.relock();
  updateLockBtn();
  if (screen() === 'note' && state.current?.locked) history.back();
  else if (screen() === 'list') renderList();
}

function renderLockSettings(hasPin, hasBio, bioOk) {
  $('#lock-info').textContent = hasPin
    ? `Pattern is set on this device${hasBio ? ', fingerprint / face unlock on' : ''}. Locked notes ask for the pattern every time you open one.`
    : 'No pattern yet. Lock a note (⋮ menu in a note) and you will be asked to draw one.';
  $('#pin-change').textContent = hasPin ? 'Change pattern' : 'Set pattern';
  $('#bio-toggle').classList.toggle('hidden', !hasPin || !bioOk);
  $('#bio-toggle').textContent = hasBio ? 'Turn off fingerprint / face unlock' : 'Use fingerprint / face unlock';
  $('#pin-forgot').classList.toggle('hidden', !hasPin);
}

function setupLock() {
  $('#lock-btn').addEventListener('click', async () => {
    if (lock.unlocked) { relockNow(); snack('Locked'); }
    else if (await unlockNotes()) renderList();
  });
  $('#pin-change').addEventListener('click', async () => {
    if ((await lock.hasPin()) && !(await patternPad({ title: 'Current pattern', verify: async (p) => (await lock.checkPin(p)) || false }))) return;
    await choosePattern();
    renderSettings();
  });
  $('#bio-toggle').addEventListener('click', async () => {
    if (await lock.hasBio()) { await lock.disableBio(); snack('Fingerprint / face unlock is off'); renderSettings(); }
    else enableBio();
  });
  // Forgot the pattern: paste the GitHub token again to prove it's you, then draw a new one.
  $('#pin-forgot').addEventListener('click', async () => {
    const t = prompt('Forgot your pattern?\n\nPaste your GitHub token (the one this app uses) to draw a new one:');
    if (!t) return;
    if (t.trim() !== (await db.meta.get('token'))) { snack('That token does not match'); return; }
    await lock.clearPin();
    await choosePattern();
    renderSettings();
  });
  // Leaving the app locks again at once (owner, 2026-12-14: unlock every time).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !(screen() === 'note' && state.current?.locked)) relockNow();
    if (document.visibilityState === 'hidden') lock.hiddenAt = Date.now();
    else if (lock.hiddenAt && Date.now() - lock.hiddenAt > 60e3) relockNow();
  });
}

// ---------------------------------------------------------------- settings

async function renderSettings() {
  const cfg = await getConfig();
  $('#setup-intro').classList.toggle('hidden', !!cfg.token);
  $('#token-input').value = '';
  $('#token-input').placeholder = cfg.token ? 'Saved (paste a new one to replace)' : 'github_pat_…';
  $('#repo-input').value = cfg.repo;
  $('#connect-btn').textContent = cfg.token ? 'Save and sync' : 'Connect and download notes';
  const live = [...state.notes.values()].filter((n) => !n.deleted);
  renderLockSettings(await lock.hasPin(), await lock.hasBio(), await lock.bioAvailable());
  $('#folder-admin').innerHTML = state.folders.map((f, i) => `<button class="folder-row" data-i="${i}"><span class="dot" style="background:${f.color}"></span><span class="name">${esc(f.name)}</span><span class="bname" style="color:${branchOf(f.branch)?.color || 'var(--faint)'}">${branchOf(f.branch)?.label || 'Unsorted'}</span><span class="n">${live.filter((n) => n.folder === f.name).length}</span></button>`).join('') || '<div class="muted">No folders yet.</div>';
  const waiting = [...state.notes.values()].filter((n) => n.dirty || n.deleted).length;
  const last = await db.meta.get('lastSync');
  $('#device-info').innerHTML = `${live.length} notes on this device · ${waiting} waiting to sync<br>Last sync: ${last ? longDate(nowIso(new Date(last))) : 'never'}`;
}

function setupSettings() {
  $('#settings-btn').addEventListener('click', () => go('settings'));
  $('#settings-back').addEventListener('click', () => history.back());
  $('#connect-btn').addEventListener('click', async () => {
    const msg = $('#settings-msg');
    const token = $('#token-input').value.trim() || (await db.meta.get('token'));
    const repo = $('#repo-input').value.trim();
    if (!token) { msg.textContent = 'Paste your token first.'; return; }
    msg.textContent = 'Checking…';
    try {
      await connect(token, repo);
      msg.textContent = 'Connected. Downloading notes…';
      onSyncStatus((s) => { lastStatus = s; updateSyncBadge(); if (screen() === 'settings') msg.textContent = s.text; });
      await sync({ onChange: refreshAfterSync });
      msg.textContent = 'All synced ✓';
      renderSettings();
    } catch (err) {
      msg.textContent = err.status === 401 ? 'GitHub rejected the token.' : err.status === 404 ? 'Repo not found, or the token has no access to it.' : `Failed: ${err.message}`;
    }
  });
  $('#folder-admin').addEventListener('click', (e) => {
    const row = e.target.closest('.folder-row');
    if (row) folderEditor(state.folders[Number(row.dataset.i)]);
  });
  $('#add-folder-btn').addEventListener('click', () => folderEditor(null));
  $('#reset-btn').addEventListener('click', () => {
    const waiting = [...state.notes.values()].filter((n) => n.dirty || n.deleted).length;
    openSheet(`<h4>Remove all notes and the token from this device?${waiting ? ` <b style="color:var(--danger)">${waiting} changes have not synced and will be lost.</b>` : ' Your repo is not touched.'}</h4>
      <button class="sheet-item danger" data-act="wipe">Remove from this device</button>
      <button class="sheet-item" data-act="cancel">Cancel</button>`, async (act) => {
      if (act !== 'wipe') return;
      await db.wipe();
      location.reload();
    });
  });
}

// ---------------------------------------------------------------- start

function setupList() {
  setupListGestures();
  setupPins();
  const search = $('#search');
  let t;
  search.addEventListener('input', () => {
    $('#search-clear').classList.toggle('hidden', !search.value);
    clearTimeout(t);
    t = setTimeout(() => { state.query = search.value.trim(); renderList(); }, 120);
  });
  $('#search-clear').addEventListener('click', () => { search.value = ''; state.query = ''; $('#search-clear').classList.add('hidden'); renderList(); search.focus(); });
  $('#chips').addEventListener('click', (e) => { if (e.target.closest('#folder-select')) openFolderSelect(); });
  // Branch bar: tap a branch to show only its notes; tap it again to show everything.
  $('#branches').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.branch = state.branch === b.dataset.branch ? '' : b.dataset.branch;
    localStorage.setItem('branch', state.branch);
    if (state.branch && !['all', 'fav'].includes(state.filter) && folderBranch(state.filter) !== state.branch) state.filter = 'all';
    renderList();
    window.scrollTo({ top: 0 });
  });
  $('#pills').addEventListener('click', (e) => {
    if (e.target.closest('[data-sort]')) { $('#sort-btn').click(); return; }
    if (e.target.closest('[data-new]')) { folderEditor(null, (name) => { state.filter = name; }); return; }
    const b = e.target.closest('[data-f]');
    if (!b) return;
    state.filter = state.filter === b.dataset.f ? 'all' : b.dataset.f;
    renderList();
    window.scrollTo({ top: 0 });
  });
  $('#sort-btn').addEventListener('click', () => {
    state.sort = state.sort === 'updated' ? 'created' : 'updated';
    localStorage.setItem('sort', state.sort);
    renderList();
  });
  // Update: sync the notes, then check for a newer app online (its release name
  // differs from this one's) and reload into it.
  $('#sync-btn').addEventListener('click', async () => {
    if (await db.meta.get('token')) await runSync();
    try {
      const src = await (await fetch(`js/version.js?${Date.now()}`, { cache: 'no-store' })).text();
      const name = src.match(/name: '([^']*)'/)?.[1];
      if (name && name !== RELEASE.name) {
        await flushSave();
        const reg = await navigator.serviceWorker?.getRegistration();
        await reg?.update().catch(() => {});
        $('#update-info').textContent = `New app: ${name}. Reloading...`;
        setTimeout(() => location.reload(), 900);
      }
    } catch { /* offline: keep this version */ }
  });
  const when = (t) => new Date(t).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  $('#rel-name').textContent = RELEASE.name;
  $('#rel-at').textContent = when(RELEASE.at);
  $('#fab').addEventListener('click', async () => {
    const now = nowIso();
    const isFolder = !['all', 'fav', 'unfiled'].includes(state.filter);
    // In a branch with no folder picked, a new note goes to that branch's first folder.
    // With no branch picked it has no folder (not the first unsorted one, Gesluit).
    const folder = isFolder ? state.filter : (state.branch && branchFolders(state.branch)[0]?.name) || '';
    const n = { id: newId(), title: '', body: '', folder, created: now, updated: now,
      favourite: state.filter === 'fav', source: 'app', date_approx: false, path: null, sha: null, dirty: true, deleted: false, rev: 1 };
    state.notes.set(n.id, n);
    await db.put('notes', n);
    go('note', { id: n.id });
  });
}

async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  await loadAll();

  // Clean up empty drafts left behind if the app was closed mid-note.
  for (const n of state.notes.values()) {
    if (!n.path && isEmpty(n)) { state.notes.delete(n.id); await db.del('notes', n.id); }
  }

  setupList();
  setupNoteScreen();
  setupDoodle();
  setupSettings();
  setupSheet();
  setupLock();

  history.replaceState({ screen: 'list' }, '');
  route({ screen: 'list' });
  updateSyncBadge();

  window.addEventListener('online', () => runSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { flushSave().then(runSync); }
    else runSync();
  });
  setInterval(() => { if (document.visibilityState === 'visible') runSync(); }, 5 * 60e3);

  if (!(await db.meta.get('token'))) { go('settings'); return; }
  runSync();
}

start();
