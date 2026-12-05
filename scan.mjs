// Builds snapshot.js (the data shown before the first live update) with the GitHub CLI.
// Usage: node scan.mjs owner/repo[,owner/repo2...] [--branches dev] > snapshot.js
import { execFileSync } from 'node:child_process';
import './core.js';
import './monitor.js';

const { Monitor } = globalThis;
const args = process.argv.slice(2);
const bi = args.indexOf('--branches');
const branches = bi >= 0 ? args.splice(bi, 2)[1].split(',').filter(Boolean) : [];
const names = (args[0] || '').split(',').filter(Boolean);

function gh(path, raw) {
  try {
    const a = ['api', path.replace(/^\//, '')];
    if (raw) a.push('-H', 'Accept: application/vnd.github.raw');
    return execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const m = /HTTP (\d{3})/.exec(String(e.stderr));
    throw Object.assign(new Error('GitHub answered ' + (m ? m[1] : '?')), { status: m ? Number(m[1]) : 0 });
  }
}
const api = { json: async (p) => JSON.parse(gh(p)), raw: async (p) => gh(p, true) };

const repos = [];
let events = [];
const now = Date.now();
for (const full of names) {
  try {
    const meta = await api.json('/repos/' + full);
    if (meta.private) continue; // public repositories only
    repos.push({ ...(await Monitor.repoDetail(api, meta, undefined, { branches, now, authed: true })), ok: true });
    try { events.push(...(await api.json('/repos/' + full + '/events?per_page=100')).map(Monitor.describeEvent)); } catch {}
  } catch (e) {
    repos.push({ full_name: full, name: full.split('/')[1], url: 'https://github.com/' + full, ok: false, error: 'not read in this snapshot (read by the live update)' });
  }
}
events.sort((a, b) => String(b.at).localeCompare(String(a.at)));
const owner = names[0] ? names[0].split('/')[0] : '';
const snap = { owner, ownerType: 'User', scannedAt: new Date(now).toISOString(), repos, events };
process.stdout.write('window.SNAPSHOT = ' + JSON.stringify(snap).replace(/</g, '\\u003c') + ';\n');
