# CLAUDE.md: notes-app

Harold's note-taking PWA. **Public repo: never commit notes, tokens or personal data here.**
Notes live in the private repo `harold-rss/notes` (format spec in its CLAUDE.md).
Live at https://harold-rss.github.io/notes-app/ (GitHub Pages, from `main`).

## Rules
- Plain HTML/CSS/ES modules, no build step and no dependencies. Keep it that way.
- Harold is learning: explain changes in plain language. Times are UTC+2.
- Personal repo: Claude may merge its own branches into `main`.
- **Bump `VERSION` in `sw.js` on every change** to app files, or phones keep the old version.
- The note file format is shared with `harold-rss/notes`. Change both together.
- Branches: the five Lifebranch branches (AI, Theology, Aviation, Writing, Stewardship) are the
  `BRANCHES` list in js/app.js. Folders join one through `branch` in folders.json. PC: branch bar
  plus a folder strip that slides with the mouse wheel. Phone (<=700px): five icons and the dropdown.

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
sw.js                 offline cache of app files
```

## Testing locally
`python3 -m http.server 8000` in this folder. To test without touching the real repo, run a
fake GitHub API and set `localStorage.apiBase` to it before connecting.
