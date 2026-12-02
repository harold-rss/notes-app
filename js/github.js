// Minimal GitHub REST client using the "git data" endpoints:
// refs -> commits -> trees -> blobs. This lets one sync = one commit.

export class GitHub {
  constructor({ token, repo, apiBase = 'https://api.github.com' }) {
    this.token = token;
    this.repo = repo;
    this.base = `${apiBase.replace(/\/$/, '')}/repos/${repo}`;
  }

  async req(method, path, body) {
    const res = await fetch(this.base + path, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg += ' ' + (await res.json()).message; } catch { /* no body */ }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  repoInfo() { return this.req('GET', ''); }

  async head(branch) {
    const ref = await this.req('GET', `/git/ref/heads/${branch}`);
    const commit = await this.req('GET', `/git/commits/${ref.object.sha}`);
    return { commit: ref.object.sha, tree: commit.tree.sha };
  }

  async tree(treeSha) {
    const t = await this.req('GET', `/git/trees/${treeSha}?recursive=1`);
    if (t.truncated) throw new Error('Repo tree too large to list');
    return t.tree.filter((e) => e.type === 'blob');
  }

  async blobBytes(sha) {
    const b = await this.req('GET', `/git/blobs/${sha}`);
    const bin = atob(b.content.replace(/\n/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async blobText(sha) { return new TextDecoder().decode(await this.blobBytes(sha)); }

  async createBlob(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const b = await this.req('POST', '/git/blobs', { content: btoa(bin), encoding: 'base64' });
    return b.sha;
  }

  // entries: [{path, content}] for text, [{path, sha}] for uploaded blobs,
  // [{path, sha: null}] to delete a file.
  async commit({ baseTree, parent, entries, message }) {
    const tree = await this.req('POST', '/git/trees', {
      base_tree: baseTree,
      tree: entries.map((e) => (e.content !== undefined
        ? { path: e.path, mode: '100644', type: 'blob', content: e.content }
        : { path: e.path, mode: '100644', type: 'blob', sha: e.sha })),
    });
    const commit = await this.req('POST', '/git/commits', { message, tree: tree.sha, parents: [parent] });
    return { commit: commit.sha, tree: tree.sha };
  }

  // Moves the branch to the new commit. Fails (422) if someone else pushed in between.
  updateRef(branch, sha) {
    return this.req('PATCH', `/git/refs/heads/${branch}`, { sha, force: false });
  }
}

// Git's own fingerprint of a file: sha1("blob <size>\0<bytes>").
// Lets the app tell whether its copy matches the repo without downloading.
export async function gitBlobSha(bytes) {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(header.length + bytes.length);
  all.set(header);
  all.set(bytes, header.length);
  const hash = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
