# Lessons learned: building the notes app (2 Dec 2026)

What worked, what didn't, and what to reuse next time.

## 1. Getting data out of a web app

**Look before you scrape.** The first scraper (2025, Selenium + Brave) clicked through every note
and read text off the screen. It was slow (~3 s per note), lost all dates, and broke on images.
Opening **DevTools → Network** and clicking one note showed the page fetching clean JSON from
its own API. Using that API directly exported 1,580 notes with exact dates in minutes.

**Steps that found the API without exposing secrets:**
1. Network tab, click one item, look for `xhr`/`fetch` requests (here: `notepad/note/query`).
2. Paste a small *inspector* into the Console that hooks `XMLHttpRequest` and records request
   URLs, header **names** (not values), and the *shape* of bodies/responses (truncated values).
3. Requests made during page load are missed by a hook added later; list them with
   `performance.getEntriesByType('resource')` (here: `simplenote/query` = note list,
   `notetag/query` = folders).

**Run the export inside the logged-in tab.** The script borrows the page's own headers
(CSRFToken, device ids) by hooking `setRequestHeader` while you click one note. No password or
token is copied out, and nothing goes anywhere except the site's own servers. Always test with
`hexport({ limit: 5 })` before the full run.

**Huawei Cloud Notepad specifics** (see `harold-rss/notes/tools/huawei_export.js`):
- List: `POST /notepad/simplenote/query` `{index, status:0, guids:""}`, 100 per page.
- Folders: `POST /notepad/notetag/query` `{index}`; a `work|` name prefix = the "work" parent group;
  `sys-def-*` are built-in folders (work, personal, life, Untagged).
- Note: `POST /notepad/note/query` `{guid, startCursor, kind:"note"}` → `rspInfo.data` is JSON with
  `content.html_content`, `created`/`modified` (ms), `favorite`, `tag_id`.
- Images: `GET /proxy/v1/download/<encoded /v2/dataSync/.../record/<guid>/assets/<assetId>/revisions/<versionId>>`;
  skip the `_original` duplicates.

**Old scraper pitfalls (if screen-scraping is ever needed):** CodeMirror only renders the lines
on screen, so read the editor's `.CodeMirror.getValue()` instead of `pre span`; nested spans
duplicated every line; fixed `sleep(3)` waits are fragile.

## 2. GitHub as a free backend

- **Two repos:** private `notes` (data) + public `notes-app` (code). Free GitHub Pages only serves
  public repos.
- **One commit per sync** with the git data API: refs → trees (`content` inline for text) → commit
  → update ref (fails with 422 if someone pushed meanwhile → pull and retry).
- **Git blob sha** (`sha1("blob <size>\0" + bytes)`) computed locally tells whether a file changed,
  without downloading it.
- **Conflicts never overwrite:** if a note changed both here and in the repo, keep the repo
  version and save ours as "(phone copy)".
- **Fine-grained token** limited to one repo, Contents read/write, 1-year expiry.
- From a Claude session, some GitHub API paths (e.g. enabling Pages) are blocked: do repo
  settings by hand.

## 3. Offline-first PWA

- Save to **IndexedDB** on every keystroke; sync later. The app never waits for the network.
- **Service worker** caches the app files; bump `VERSION` in `sw.js` on every change.
- Focus/measure elements only after their screen is shown (hidden elements can't be focused).
- One fixed theme instead of light/dark: simpler and consistent.

## 4. Working with Claude on this

- Brainstorm first, build after decisions are made (repo vs local, design, folders).
- Screenshots of the old app were enough to design a better new one.
- Test in a headless browser against a **fake GitHub API** before touching real data.
- Keep rules where future sessions see them: each repo's `CLAUDE.md` (format, folder rules).
