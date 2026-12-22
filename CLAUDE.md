# CLAUDE.md: notes-app

Harold's note-taking PWA. **Public repo: never commit notes, tokens or personal data here.**
Notes live in the private repo `harold-rss/notes` (format spec in its CLAUDE.md).
Live at https://harold-rss.github.io/notes-app/ (GitHub Pages, from `main`).

## Rules
- Plain HTML/CSS/ES modules, no build step and no dependencies. Keep it that way.
- Harold is learning: explain changes in plain language. Times are UTC+2.
- Personal repo: Claude may merge its own branches into `main`.
- **Bump `VERSION` in `sw.js` on every change** to app files, or phones keep the old version.
  The service worker fetches app files with `cache: 'no-cache'` so a phone never mixes a new page with old scripts
  (a half-update broke the list once, 2026-12-16).
- **Name every push** in `js/version.js`: `RELEASE = {name, at}`: a short, quirky name that says
  what the push did ("Name Tag") and its date and time (UTC+2). Settings shows it at the top so the
  owner sees at a glance which version the phone runs (owner, 2026-12-07).
- The Update row at the top of Settings syncs the notes, then checks `js/version.js` online and
  reloads into a newer app. No sync button in the list header (auto sync still runs).
- One neutral, darkish-teal theme; no light or dark modes (owner).
- A note always shows its original creation date, also after edits (owner).
- The doodle tool stays simple: it is for sketching concepts, not handwriting text (owner).
- Voice notes: transcription runs locally (Whisper on the owner's PC). Always tell it the language (Afrikaans or English);
  never auto-detect, which failed on his recordings (owner, 2026-12-03).
- The note file format is shared with `harold-rss/notes`. Change both together.
- Branches: the five Lifebranch branches (AI, Theology, Aviation, Writing, Stewardship) are the
  `BRANCHES` list in js/app.js. Folders join one through `branch` in folders.json. PC: branch bar
  plus one full-width block of pills (All notes, Favourites, folders, Unfiled, + New, sort). Phone (<=700px): five icons and the dropdown.
- Lock: `locked: true` in a note hides it (list, search, opening) until the drawn pattern (8 dots) or fingerprint is
  given. Asks every time (owner, 2026-12-14): closing a locked note locks again, so does leaving the app (a locked note
  that is open survives a minute away), or the header padlock. Privacy lock only, not encryption.
- List swipes (owner, 2026-12-14): drag from the left locks a note or (after the pattern) removes its lock; drag from
  the right deletes. Favourite lives in the long-press menu and the note's star.
- Pins (owner, 2026-12-16): `pinned: true` in a note puts it as a square tile in a column at the top right of the list (it
  leaves the list itself; the first notes run beside the column), in every
  view but search (picture if it has one, else its title; a locked one shows a padlock). Long-press menu: Pin to top / Unpin.
- Search puts notes whose heading (title or first line) holds every word before notes that match only in the text.
- A new note made under All notes (no branch picked) has no folder.
- Text format (owner, 2026-12-10): the Aa toolbar button opens size (small, normal, big, huge) and colour
  choices. Stored as `{big red: words}` (one line, known words only; see `fxRe` in js/md.js). No selection =
  the whole line; cursor inside formatted text = change or clear that part. Visible as-is while editing.
- Sheets close with a swipe down (owner, 2026-12-08): `js/swipe.js` `swipeToClose(sheet, close)`; drag from anywhere
  while the sheet's list is at the top; past a third of its height or a flick closes it, else it springs back.
  Put `data-noswipe` on anything inside a sheet that needs vertical drags of its own.

## Layout
```
index.html            all screens (list, note, doodle, settings)
css/app.css           single fixed dark-teal theme
js/app.js             UI: list, search, editor, folders, sheets
js/note.js            note file parse/serialize, paths, helpers
js/sync.js            pull/push with GitHub (one commit per sync, conflict copies)
js/github.js          GitHub git-data API client + git blob sha
js/db.js              IndexedDB wrapper (notes, assets, meta)
js/md.js              small markdown renderer (checklists, images, tags)
js/doodle.js          drawing pad on textured charcoal, exports JPG
js/lock.js            note lock: per-device pattern (PBKDF2 hash) + fingerprint/face (WebAuthn)
sw.js                 offline cache of app files
```

## Testing locally
`python3 -m http.server 8000` in this folder. To test without touching the real repo, run a
fake GitHub API and set `localStorage.apiBase` to it before connecting.
