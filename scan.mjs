// Usage: node scan.mjs owner/repo[,...] [--branches dev,main] > snapshot.js
// Uses the GitHub CLI (`gh api`) for authentication. Writes window.SNAPSHOT = {...}.
import { execFileSync } from 'node:child_process';
import './core.js';

const { scanRepo } = globalThis.RepoScan;
const args = process.argv.slice(2);
const bi = args.indexOf('--branches');
const extra = bi >= 0 ? args.splice(bi, 2)[1].split(',').filter(Boolean) : [];
const repos = (args[0] || '').split(',').filter(Boolean);

function gh(path, raw) {
  try {
    const a = ['api', path.replace(/^\//, '')];
    if (raw) a.push('-H', 'Accept: application/vnd.github.raw');
    return execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const m = /HTTP (\d{3})/.exec(String(e.stderr));
    throw Object.assign(new Error(String(e.stderr)), { status: m ? Number(m[1]) : 0 });
  }
}
const api = { json: async (p) => JSON.parse(gh(p)), raw: async (p) => gh(p, true) };

const result = { scannedAt: new Date().toISOString(), repos: [], items: [] };
for (const full of repos) {
  const [owner, repo] = full.split('/');
  try {
    const meta = await api.json(`/repos/${owner}/${repo}`);
    if (meta.private) continue; // public repositories only
    const branches = [meta.default_branch, ...extra.filter((b) => b !== meta.default_branch)];
    const items = await scanRepo(api, owner, repo, branches);
    result.repos.push({ repo: full, private: false, branches, ok: true });
    result.items.push(...items);
  } catch (e) {
    result.repos.push({ repo: full, ok: false, error: e.status === 403 || e.status === 404 ? 'Accès refusé' : 'Erreur ' + e.status });
  }
}
process.stdout.write('window.SNAPSHOT = ' + JSON.stringify(result).replace(/</g, '\\u003c') + ';\n');
