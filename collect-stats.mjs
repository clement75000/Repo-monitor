// Gathers 30 days of statistics for public GitHub repositories and writes stats.json, which the Stats page
// charts. Run daily by a Claude scheduled task; needs git and an authenticated `gh` CLI.
//
//   node collect-stats.mjs owner/repo[,owner/repo2...] [--out stats.json] [--tz Europe/Paris]
//
// The repositories are named, not listed from the account: cloud sessions may only call the API of the
// repositories attached to them. Private repositories are skipped.
// For each repository it clones the default branch (bare, in a temporary folder) and, for each of the last
// 30 days, reads the code as it was at the end of that day: files, lines, test lines. Issues, pull requests
// and stars come from the GitHub API. Everything is recomputed on each run, so a missed day fills itself in;
// a repository that fails keeps the figures of the previous file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DAYS = 30;
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const out = opt('--out', 'stats.json');
const tz = opt('--tz', 'Europe/Paris');
const names = (args[0] || '').split(',').map((s) => s.trim()).filter(Boolean);
if (!names.length) { console.error('Usage: node collect-stats.mjs owner/repo[,owner/repo2...] [--out stats.json] [--tz Europe/Paris]'); process.exit(2); }

// ---------- Helpers ----------
const run = (cmd, a, o) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 512 << 20, stdio: ['pipe', 'pipe', 'pipe'], ...o });
function gh(path) {
  try { return JSON.parse(run('gh', ['api', '-H', 'Accept: application/vnd.github+json', path.replace(/^\//, '')])); }
  catch (e) { const m = /HTTP (\d{3})/.exec(String(e.stderr)); throw Object.assign(new Error('GitHub answered ' + (m ? m[1] : String(e.stderr).trim().split('\n')[0])), { status: m ? Number(m[1]) : 0 }); }
}
function ghPages(path, max = 20) {
  const list = [];
  for (let p = 1; p <= max; p++) {
    const page = gh(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + p);
    if (!Array.isArray(page)) break;
    list.push(...page);
    if (page.length < 100) break;
  }
  return list;
}
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKey = (t) => dayFmt.format(new Date(t));
function lastDays(now) {
  const keys = [];
  for (let i = DAYS - 1; i >= 0; i--) keys.push(dayKey(now - i * 864e5));
  return [...new Set(keys)];
}

// ---------- What counts ----------
const TEXT_EXT = /\.(c|h|cc|cpp|cxx|hpp|cs|fs|vb|go|rs|java|kt|kts|scala|groovy|swift|m|mm|py|pyi|rb|php|pl|lua|r|jl|dart|ex|exs|erl|hs|clj|elm|zig|nim|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|astro|html?|css|scss|sass|less|styl|json|jsonc|json5|webmanifest|ya?ml|toml|ini|cfg|conf|xml|svg|md|mdx|rst|txt|adoc|tex|sql|graphql|gql|proto|sh|bash|zsh|fish|ps1|psm1|bat|cmd|tf|hcl|gradle|cmake|mk|nix|csv|tsv)$/i;
const TEXT_NAME = /(^|\/)(Dockerfile[^/]*|Containerfile|Makefile|GNUmakefile|Gemfile|Rakefile|Procfile|Justfile|\.gitignore|\.gitattributes|\.editorconfig|\.npmrc|\.nvmrc|\.prettierrc|\.prettierignore|\.eslintrc|\.dockerignore|LICEN[CS]E|COPYING|NOTICE|README|CHANGELOG|AUTHORS)$/i;
// Generated files that would swamp the count; they still count as files.
const GENERATED = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|npm-shrinkwrap\.json|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|go\.sum|packages\.lock\.json|flake\.lock|snapshot\.js|stats\.json)$|\.min\.(js|css)$|\.map$/i;
const VENDORED = /(^|\/)(node_modules|vendor|third_party|dist|build)\//;
const TEST = /(^|\/)(tests?|__tests__|__mocks__|e2e|spec)\/|\.(test|spec)\.[a-z0-9]+$|_test\.(go|py|rb|exs)$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|java|kt|swift)$/;
const MAX_SIZE = 1 << 20;
const countable = (b) => b.size <= MAX_SIZE && !GENERATED.test(b.path) && (TEXT_EXT.test(b.path) || TEXT_NAME.test(b.path));
const extOf = (p) => { const n = p.split('/').pop(); const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : n; };

/** Lines like `wc -l`, plus a last line with no newline. null for a binary file. */
function countLines(buf) {
  if (buf.includes(0)) return null;
  if (!buf.length) return 0;
  let n = 0;
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
  return buf[buf.length - 1] === 10 ? n : n + 1;
}

// ---------- Code at one commit ----------
function codeAt(git, sha, cache) {
  const blobs = run('git', [...git, 'ls-tree', '-r', '-l', '-z', sha]).split('\0').filter(Boolean).map((l) => {
    const [meta, path] = l.split('\t');
    const [, type, blob, size] = meta.split(/\s+/);
    return { type, blob, size: Number(size) || 0, path };
  }).filter((b) => b.type === 'blob' && !VENDORED.test(b.path));
  const want = [...new Set(blobs.filter(countable).map((b) => b.blob).filter((s) => !(s in cache)))];
  if (want.length) {
    // One `git cat-file --batch` for every file not counted yet: "<sha> blob <size>\n<content>\n" each.
    const buf = execFileSync('git', [...git, 'cat-file', '--batch'], { input: want.join('\n') + '\n', maxBuffer: 1 << 30 });
    let at = 0;
    while (at < buf.length) {
      const nl = buf.indexOf(10, at);
      const [s, type, size] = buf.subarray(at, nl).toString().split(' ');
      if (type === 'missing') { cache[s] = null; at = nl + 1; continue; }
      const len = Number(size);
      cache[s] = countLines(buf.subarray(nl + 1, nl + 1 + len));
      at = nl + 1 + len + 1;
    }
  }
  const c = { files: blobs.length, bytes: 0, lines: 0, testFiles: 0, testLines: 0 };
  const byExt = new Map(), sized = [];
  for (const b of blobs) {
    c.bytes += b.size;
    const test = TEST.test(b.path);
    if (test) c.testFiles++;
    const n = countable(b) ? cache[b.blob] : null;
    if (n == null) continue;
    c.lines += n;
    if (test) c.testLines += n;
    const e = byExt.get(extOf(b.path)) || { ext: extOf(b.path), files: 0, lines: 0 };
    e.files++; e.lines += n; byExt.set(e.ext, e);
    sized.push({ path: b.path, lines: n });
  }
  c.languages = [...byExt.values()].sort((a, b) => b.lines - a.lines).slice(0, 10);
  c.largest = sized.sort((a, b) => b.lines - a.lines).slice(0, 10);
  return c;
}

// ---------- One repository ----------
function collect(meta, now) {
  const full = meta.full_name, branch = meta.default_branch;
  const days = lastDays(now);
  const day = new Map(days.map((d) => [d, { d, commits: null, commitsDay: 0, files: null, bytes: null, lines: null, testFiles: null, testLines: null, prsOpened: 0, merged: 0, issuesOpened: 0, issuesClosed: 0, openIssues: 0, openPRs: 0, stars: 0 }]));
  const list = [...day.values()];
  const result = { default_branch: branch, url: meta.html_url, days: list, now: {} };

  // Code: clone the default branch, then the last commit of each day (first-parent history).
  const dir = mkdtempSync(join(tmpdir(), 'rm-stats-'));
  try {
    if (meta.size > 0) {
      run('git', ['clone', '--quiet', '--bare', '--single-branch', '--branch', branch, 'https://github.com/' + full + '.git', dir]);
      const git = ['--git-dir', dir];
      const log = run('git', [...git, 'log', '--first-parent', '--format=%H %cI', branch]).trim().split('\n').filter(Boolean).map((l) => { const [h, at] = l.split(' '); return { h, d: dayKey(at) }; });
      for (const c of log) { const p = day.get(c.d); if (p) p.commitsDay++; }
      const cache = {};
      let last = null;
      for (const p of list) {
        const c = log.find((x) => x.d <= p.d); // newest commit on or before that day
        if (!c) continue;
        if (!last || last.sha !== c.h) last = { sha: c.h, code: codeAt(git, c.h, cache), count: Number(run('git', [...git, 'rev-list', '--count', c.h]).trim()) };
        Object.assign(p, { commits: last.count, files: last.code.files, bytes: last.code.bytes, lines: last.code.lines, testFiles: last.code.testFiles, testLines: last.code.testLines });
      }
      if (last) result.now = { languages: last.code.languages, largest: last.code.largest, head: last.sha };
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }

  // Issues and pull requests: those touched in the window, plus every open one.
  const since = new Date(now - (DAYS + 1) * 864e5).toISOString();
  const items = new Map();
  for (const i of [...ghPages('/repos/' + full + '/issues?state=all&since=' + since), ...ghPages('/repos/' + full + '/issues?state=open')]) {
    items.set(i.number, { pr: !!i.pull_request, created: dayKey(i.created_at), closed: i.closed_at ? dayKey(i.closed_at) : null, merged: i.pull_request && i.pull_request.merged_at ? dayKey(i.pull_request.merged_at) : null });
  }
  for (const it of items.values()) {
    const c = day.get(it.created);
    if (c) { if (it.pr) c.prsOpened++; else c.issuesOpened++; }
    if (it.merged && day.get(it.merged)) day.get(it.merged).merged++;
    if (!it.pr && it.closed && day.get(it.closed)) day.get(it.closed).issuesClosed++;
    for (const p of list) if (it.created <= p.d && (!it.closed || it.closed > p.d)) { if (it.pr) p.openPRs++; else p.openIssues++; }
  }

  // Stars, with the day each was given (an unstar is not dated: today's total is GitHub's own).
  if (meta.stargazers_count > 0) {
    try {
      const stars = JSON.parse(run('gh', ['api', '-H', 'Accept: application/vnd.github.star+json', '--paginate', 'repos/' + full + '/stargazers?per_page=100'])
        .replace(/\]\s*\[/g, ','));
      for (const p of list) p.stars = stars.filter((s) => dayKey(s.starred_at) <= p.d).length;
    } catch { for (const p of list) p.stars = null; }
  }
  list[list.length - 1].stars = meta.stargazers_count;

  // Days before the repository existed have no figures.
  const born = dayKey(meta.created_at);
  for (const p of list) if (p.d < born) for (const k of Object.keys(p)) if (k !== 'd') p[k] = null;

  try { const c = ghPages('/repos/' + full + '/contributors?anon=1', 5); result.now.contributors = c.length; } catch {}
  result.now.forks = meta.forks_count;
  return result;
}

// ---------- All repositories ----------
const now = Date.now();
let previous = { repos: {} };
try { if (existsSync(out)) previous = JSON.parse(readFileSync(out, 'utf8')); } catch {}
const repos = {};
let failed = 0;
for (const name of names) {
  try {
    const meta = gh('/repos/' + name);
    if (meta.private) { process.stderr.write(name + ': private, skipped\n'); continue; }
    repos[meta.full_name] = collect(meta, now);
    process.stderr.write(meta.full_name + ': ok\n');
  } catch (e) {
    failed++;
    process.stderr.write(name + ': ' + e.message + '\n');
    const old = previous.repos && Object.entries(previous.repos).find(([k]) => k.toLowerCase() === name.toLowerCase());
    repos[old ? old[0] : name] = { ...(old && old[1]), error: e.message };
  }
}
const data = { generatedAt: new Date(now).toISOString(), owner: names[0].split('/')[0], timeZone: tz, days: DAYS, repos };
writeFileSync(out, JSON.stringify(data) + '\n');
process.stderr.write('Wrote ' + out + ' (' + Object.keys(repos).length + ' repositories, ' + failed + ' failed)\n');
if (failed) process.exitCode = 1;
