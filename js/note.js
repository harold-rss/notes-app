import { stripFx } from './md.js';
// Note file format (must match the notes repo CLAUDE.md):
// simple "key: value" frontmatter between --- lines, then the markdown body.

const KEYS = ['id', 'title', 'folder', 'created', 'updated', 'favourite', 'source', 'date_approx', 'locked', 'pinned'];

export function parseNote(text, path) {
  const note = { path, title: '', folder: '', favourite: false, source: 'app', date_approx: false, body: text, extra: {} };
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).trim();
      const value = line.slice(i + 1).trim();
      if (KEYS.includes(key)) note[key] = value;
      else note.extra[key] = value;
    }
    note.body = text.slice(m[0].length);
  }
  note.favourite = note.favourite === true || note.favourite === 'true';
  note.date_approx = note.date_approx === true || note.date_approx === 'true';
  note.locked = note.locked === true || note.locked === 'true';
  note.pinned = note.pinned === true || note.pinned === 'true';
  note.body = note.body.replace(/\s+$/, '');
  if (!note.id) note.id = 'path:' + path; // file written by hand without an id
  if (!note.created) note.created = nowIso();
  if (!note.updated) note.updated = note.created;
  return note;
}

export function serializeNote(note) {
  const oneLine = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    `id: ${note.id}`,
    `title: ${oneLine(note.title)}`,
    `folder: ${oneLine(note.folder)}`,
    `created: ${note.created}`,
    `updated: ${note.updated}`,
    `favourite: ${note.favourite ? 'true' : 'false'}`,
    `source: ${note.source || 'app'}`,
  ];
  if (note.date_approx) lines.push('date_approx: true');
  if (note.locked) lines.push('locked: true');
  if (note.pinned) lines.push('pinned: true');
  // Keep any extra keys Claude or a script may have added.
  for (const [k, v] of Object.entries(note.extra || {})) if (!KEYS.includes(k)) lines.push(`${k}: ${oneLine(v)}`);
  return `---\n${lines.join('\n')}\n---\n${(note.body || '').replace(/\s+$/, '')}\n`;
}

// Timestamps are stored in South African time (UTC+2, no daylight saving).
export function nowIso(date = new Date()) {
  const t = new Date(date.getTime() + 2 * 3600e3);
  return t.toISOString().slice(0, 19) + '+02:00';
}

export function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    });
}

export function slugify(text) {
  return (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'note';
}

// Path is decided the first time a note is pushed, then never changes.
export function makePath(note) {
  const date = note.created.slice(0, 10);
  return `notes/${date.slice(0, 4)}/${date}-${slugify(displayTitle(note))}-${note.id.slice(0, 8)}.md`;
}

// What to show as the title: the title, or the first line of text.
export function displayTitle(note) {
  if (note.title && note.title.trim()) return note.title.trim();
  const line = (note.body || '').split('\n').map((l) => l.replace(/^[#>\-*\s]+|\[[ x]\]\s*/g, '').trim())
    .find((l) => l && !l.startsWith('!['));
  return line ? line.slice(0, 80) : '';
}

export function isEmpty(note) {
  return !(note.title || '').trim() && !(note.body || '').trim();
}

// Plain-text preview without markdown symbols or image links.
export function plainText(body) {
  return stripFx(body || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/^\s*[-*]\s+\[[ x]\]\s*/gim, '')
    .replace(/^\s*(#{1,3}|>|[-*]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// What an attached file is, from its extension: image, audio, video or file.
export function assetKind(name) {
  const e = ((name || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (/^(jpe?g|png|gif|webp)$/.test(e)) return 'image';
  if (/^(ogg|opus|oga|m4a|mp3|wav|aac|amr|flac|weba)$/.test(e)) return 'audio';
  if (/^(mp4|mov|webm|m4v|3gp|mkv)$/.test(e)) return 'video';
  return 'file';
}

export function firstImage(body) {
  for (const m of (body || '').matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) {
    const name = assetName(m[1]);
    if (assetKind(name) === 'image') return name;
  }
  return null;
}

// "../../assets/abc.jpg" -> "abc.jpg"
export function assetName(src) {
  const m = src.match(/assets\/([^)\s]+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

// Text used for search: lowercase, accents removed (ê -> e), so "ken" finds "kên".
export function fold(text) {
  return (text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// A doodle's strokes are kept beside its picture: "abc.jpg" -> "abc.json". Other files have none.
export function companion(name) {
  return /\.jpg$/i.test(name || '') ? name.replace(/\.jpg$/i, '.json') : null;
}
