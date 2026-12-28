/* Monitoring app: state, GitHub fetching, rendering of the five views. */
{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https:\/\//.test(String(u || '')) ? esc(u) : '#');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } },
  };
  const MIN = 60000, DAY = 24 * 60 * MIN;
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  function ago(ts) {
    const d = (Date.parse(ts) - Date.now()) / 1000;
    if (!isFinite(d)) return '';
    const a = Math.abs(d);
    if (a < 60) return 'just now';
    if (a < 3600) return rtf.format(Math.round(d / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(d / 3600), 'hour');
    if (a < 30 * 86400) return rtf.format(Math.round(d / 86400), 'day');
    if (a < 365 * 86400) return rtf.format(Math.round(d / (30 * 86400)), 'month');
    return rtf.format(Math.round(d / (365 * 86400)), 'year');
  }
  const fullDate = (ts) => new Date(ts).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });
  const plural = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');

  // ---------- State ----------
  let state = window.SNAPSHOT && window.SNAPSHOT.repos ? window.SNAPSHOT : { repos: [], events: [] };
  let source = window.SNAPSHOT ? 'snapshot' : 'none';
  try { const s = JSON.parse(store.get('rm.state') || 'null'); if (s && s.repos) { state = s; source = 'local'; } } catch {}
  const settings = { owner: 'clement75000', branches: '', every: '15', token: '', forks: false, archived: false };
  try { Object.assign(settings, JSON.parse(store.get('rm.settings') || '{}')); } catch {}
  settings.token = store.get('rm.token') || '';
  // Statistics gathered daily by the scheduled task (collect-stats.mjs), kept for offline use.
  let statsData = window.STATS || null;
  try { const s = JSON.parse(store.get('rm.stats') || 'null'); if (s && s.repos && (!statsData || s.generatedAt > statsData.generatedAt)) statsData = s; } catch {}
  let shownAlerts = [];
  let lastCalls = 0; // GitHub requests made by the last update, shown with the quota
  const ui = { snzOpen: '', showSlept: false, allAlerts: false, tab: 'apercu', repo: '', q: '', seg: { activite: 'subject', travaux: 'all', ci: 'all', skills: 'all', sante: 'all' }, layout: store.get('rm.layout') || 'grid', open: new Set(), shown: { subject: 30, feed: 150 } };
  const AF0 = { period: 'all', who: 'all', status: 'all', fresh: false };
  ui.af = { ...AF0 };
  try { Object.assign(ui.af, JSON.parse(store.get('rm.actfilters') || '{}')); } catch {}
  const resetShown = () => { ui.shown.subject = 30; ui.shown.feed = 150; };
  // "New since your last visit": the data time the owner last looked at.
  const seenAt = store.get('rm.seen') || '';
  function markSeen() { if (state.scannedAt && state.scannedAt > (store.get('rm.seen') || '')) store.set('rm.seen', state.scannedAt); }
  const extraBranches = () => settings.branches.split(',').map((b) => b.trim()).filter(Boolean);
  const todo = (rs) => Monitor.alerts(rs, Date.now(), { seenAt, branches: extraBranches() });

  // ---------- Snoozed "To do now" items ----------
  // rm.snooze: { key: { until: ms } | { sig: string } | { resolved: true } }
  //   until    = hidden until that time ("For a day")
  //   sig      = hidden while the item stays exactly the same ("Until it changes": new run, new commit or comment on the PR…)
  //   resolved = hidden until the problem goes away; if it comes back later, it shows again
  let snoozes = {};
  try { snoozes = JSON.parse(store.get('rm.snooze') || '{}') || {}; } catch {}
  const saveSnoozes = () => store.set('rm.snooze', Object.keys(snoozes).length ? JSON.stringify(snoozes) : null);
  // Stable name of an item: the same PR, the same red branch… (digits that change, like "for 3 days", are ignored).
  const alertKey = (a) => a.repo + '|' + (a.kind ? a.kind + '#' + (a.number || '') : a.text.replace(/\d+/g, '#'));
  function alertSig(a) {
    const i = a.number ? (repos().find((r) => r.full_name === a.repo)?.issues || []).find((x) => x.number === a.number) : null;
    return String(a.url || '') + '|' + (i ? i.updated_at : a.at || '');
  }
  function isSnoozed(a) {
    const s = snoozes[alertKey(a)];
    if (!s) return false;
    if (s.until) return Date.now() < s.until;
    if (s.sig) return s.sig === alertSig(a);
    return !!s.resolved;
  }
  const active = (list) => list.filter((a) => !isSnoozed(a));
  function snooze(a, how) {
    snoozes[alertKey(a)] = how === 'day' ? { until: Date.now() + DAY } : how === 'change' ? { sig: alertSig(a) } : { resolved: true };
    saveSnoozes();
  }
  function snoozeLabel(a) {
    const s = snoozes[alertKey(a)] || {};
    return s.until ? 'until ' + new Date(s.until).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : s.sig ? 'until it changes' : 'until it’s resolved';
  }
  // After a full live read: forget snoozes whose item is gone, has changed or whose time is over, so a problem that comes back shows again.
  function pruneSnoozes() {
    const now = new Map(todo(repos()).map((a) => [alertKey(a), a]));
    for (const [k, s] of Object.entries(snoozes)) {
      const a = now.get(k);
      if (!a || (s.until && Date.now() >= s.until) || (s.sig && s.sig !== alertSig(a))) delete snoozes[k];
    }
    saveSnoozes();
  }
  const CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7.5v5l3 2"/></svg>';
  const CI_MARK = { ok: '✓', fail: '✗', running: '…', warn: '!', none: '–' };
  const CI_WORD = { ok: 'OK', fail: 'failing', running: 'running', warn: 'cancelled', none: 'no recent run' };

  // ---------- Derived data ----------
  const repos = () => state.repos || [];
  const inRepo = (name) => !ui.repo || name === ui.repo;
  const match = (...fields) => !ui.q || fields.join(' ').toLowerCase().includes(ui.q);
  const allItems = () => repos().flatMap((r) => (r.items || []).filter((i) => i.kind === 'agent' || i.kind === 'skill'));
  const allIssues = () => repos().flatMap((r) => r.issues || []);
  const allRuns = () => repos().flatMap((r) => r.runs || []);
  function activity() {
    const ev = (state.events || []).slice();
    for (const run of allRuns()) {
      if (run.event === 'dynamic') continue; // Dependabot / CodeQL housekeeping, not the project's CI
      const detail = Monitor.friendly(run.title);
      if (run.status !== 'completed' && run.status) ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, branch: run.branch, at: run.updated_at, text: 'CI “' + run.name + '” running on ' + run.branch, detail, url: run.url, actor: run.actor, lamp: 'running' });
      else ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, branch: run.branch, at: run.updated_at, text: 'CI “' + run.name + '” ' + (run.conclusion === 'success' ? 'passed' : run.conclusion === 'failure' ? 'failed' : run.conclusion === 'cancelled' ? 'cancelled' : run.conclusion || 'finished') + ' on ' + run.branch, detail, url: run.url, actor: run.actor, lamp: run.conclusion === 'success' ? 'ok' : run.conclusion === 'failure' ? 'bad' : 'warn' });
    }
    return ev.map((e) => (e.detail ? { ...e, detail: Monitor.friendly(e.detail) } : e)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  // ---------- Rendering ----------
  const SEGS = {
    apercu: [],
    activite: [['subject', 'By subject'], ['all', 'All'], ['push', 'Commits'], ['pr', 'PRs'], ['issue', 'Issues'], ['run', 'CI'], ['other', 'Other']],
    travaux: [['all', 'All'], ['pr', 'Pull requests'], ['issue', 'Issues']],
    ci: [['all', 'All'], ['fail', 'Failing']],
    skills: [['all', 'All'], ['agent', 'Agents'], ['skill', 'Skills']],
    sante: [['all', 'All checks'], ['bad', 'To fix']],
  };
  function renderSeg() {
    $('filters').hidden = ui.tab === 'settings';
    const segs = SEGS[ui.tab] || [];
    const rs = repos().filter((r) => inRepo(r.full_name));
    // How many items a filter holds, so an empty one is known before it is opened.
    const n = ui.tab === 'travaux' ? { pr: rs.flatMap((r) => r.issues || []).filter((i) => i.pr).length, issue: rs.flatMap((r) => r.issues || []).filter((i) => !i.pr).length }
      : ui.tab === 'ci' ? { fail: rs.filter((r) => worstCi(r) === 'fail').length }
      : ui.tab === 'sante' ? { bad: rs.filter((r) => !(r.ok === false && r.stars == null)).reduce((t, r) => t + healthScore(r).bad.length, 0) } : {};
    $('seg').innerHTML = segs.map(([k, l]) => '<button type="button" data-seg="' + k + '" aria-pressed="' + (ui.seg[ui.tab] === k) + '">' + esc(l) + (n[k] != null ? ' <span class="n">' + n[k] + '</span>' : '') + '</button>').join('');
    $('q').hidden = ui.tab === 'ci' || ui.tab === 'apercu' || ui.tab === 'sante' || ui.tab === 'stats';
  }

  function renderHeader() {
    $('ownerName').textContent = state.owner || settings.owner || '';
    const when = state.scannedAt ? fullDate(state.scannedAt) + ' (' + ago(state.scannedAt) + ')' : '';
    const label = source === 'none' ? 'No data yet.' : source === 'snapshot' ? 'Data saved in the app, ' + when + '.' : source === 'live' ? 'Updated ' + when + '.' : 'Last read on this device, ' + when + '.';
    const old = state.scannedAt && Date.now() - Date.parse(state.scannedAt) > DAY;
    $('fresh').textContent = source === 'none' || !state.scannedAt ? 'No data yet' : old ? '⚠ Data from ' + ago(state.scannedAt) : 'Updated ' + ago(state.scannedAt);
    $('fresh').className = 'fresh' + (old ? ' old' : '');
    $('fresh').title = when;
    $('meta').textContent = $('metaCfg').textContent = label + (state.rate && state.rate.remaining != null ? ' GitHub quota: ' + state.rate.remaining + '/' + state.rate.limit + (lastCalls ? ', ' + lastCalls + ' used by the last update' : '') + '.' : '');
    const sel = $('repoSel');
    const names = repos().map((r) => r.full_name).sort((a, b) => a.localeCompare(b));
    if (ui.repo && !names.includes(ui.repo)) ui.repo = '';
    sel.innerHTML = '<option value="">All repos (' + names.length + ')</option>' + names.map((n) => '<option' + (n === ui.repo ? ' selected' : '') + ' value="' + esc(n) + '">' + esc(n.split('/')[1] || n) + '</option>').join('');
  }

  function ciLine(r) {
    const groups = Monitor.ciByBranch(r, r.runs, extraBranches());
    if (!groups) return '<span class="cib unknown">CI not read</span>';
    if (!groups.some((g) => g.runs.length)) return '<span class="cib none">No CI</span>';
    return groups.slice().sort((x, y) => (x.runs.length ? 0 : 1) - (y.runs.length ? 0 : 1)).map((g) => {
      const run = g.failing[0] || g.runs[0];
      const label = (g.pr ? (g.count > 1 ? g.count + ' PRs' : 'PR') : g.branch) + ' ' + CI_MARK[g.state];
      const title = (g.pr ? 'CI of open PRs' : 'CI on ' + g.branch) + ': ' + CI_WORD[g.state];
      return run ? '<a class="cib ' + g.state + '" href="' + safeUrl(run.url) + '" target="_blank" rel="noopener" title="' + esc(title) + '">' + esc(label) + '</a>'
        : '<span class="cib none" title="No recent run on ' + esc(g.branch) + ' among the last 20">' + esc(g.branch) + ': not tested recently</span>';
    }).join('');
  }
  function worstCi(r) {
    const groups = (Monitor.ciByBranch(r, r.runs, extraBranches()) || []).filter((g) => !g.pr);
    for (const st of ['fail', 'running', 'warn', 'ok']) if (groups.some((g) => g.state === st)) return st;
    return r.runs ? 'none' : 'unknown';
  }
  function sinceLastVisit(rs) {
    if (!seenAt) return '';
    const names = new Set(rs.map((r) => r.full_name));
    const ev = (state.events || []).filter((e) => e.at > seenAt && names.has(e.repo));
    const when = new Date(seenAt).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (!ev.length) return '<p class="since">Nothing new since your last visit (' + esc(when) + ').</p>';
    const n = (f) => ev.filter(f).length;
    const commits = ev.filter((e) => e.kind === 'push').reduce((t, e) => t + (Number((e.text.match(/^(\d+) commit/) || [])[1]) || 1), 0);
    const parts = [[n((e) => e.kind === 'merge'), 'PR merged', 'PRs merged'], [n((e) => e.kind === 'pr' && (e.act === 'opened' || / (opened|ouverte)$/.test(e.text))), 'PR opened', 'PRs opened'],
      [n((e) => e.kind === 'issue' && (e.act === 'opened' || / (opened|ouverte)$/.test(e.text))), 'issue opened', 'issues opened'], [n((e) => e.kind === 'issue' && (e.act === 'closed' || / (closed|fermée)$/.test(e.text))), 'issue closed', 'issues closed'],
      [commits, 'commit', 'commits'], [n((e) => e.kind === 'release'), 'release published', 'releases published']].filter(([k]) => k > 0);
    return '<p class="since"><b>Since your last visit</b> (' + esc(when) + '): ' + (parts.length ? parts.map(([k, one, many]) => k + ' ' + (k > 1 ? many : one)).join(' · ') : ev.length + ' event' + (ev.length > 1 ? 's' : '')) +
      ' <a href="#activite">See</a></p>';
  }

  const healthOf = (r) => Monitor.health(r, Date.now());
  function healthScore(r) {
    const h = healthOf(r).filter((c) => c.ok !== null);
    return { ok: h.filter((c) => c.ok).length, n: h.length, bad: h.filter((c) => !c.ok) };
  }
  // Inner HTML of one grid value, shared by the table (wide screens) and the accordions (phones). null = nothing to show.
  function ciBadge(r, names) {
    const g = (Monitor.ciByBranch(r, r.runs, extraBranches()) || []).find((x) => !x.pr && names.includes(x.branch));
    if (!g) return null;
    const run = g.failing[0] || g.runs[0];
    const txt = CI_MARK[g.state] + ' ' + (g.state === 'none' ? 'nothing recent' : CI_WORD[g.state]);
    return { state: g.state, html: '<' + (run ? 'a href="' + safeUrl(run.url) + '" target="_blank" rel="noopener"' : 'span') + ' class="cib ' + g.state + '">' + esc(txt) + '</' + (run ? 'a' : 'span') + '>' };
  }
  function releaseText(rel) {
    if (!rel) return '';
    if (!rel.ahead) return rel.head + ' is up to date with ' + rel.base;
    return rel.head + ' is ' + plural(rel.ahead, 'commit') + ' ahead of ' + rel.base + (rel.prs.length ? ', including ' + plural(rel.prs.length, 'merged PR') : '') + (rel.since ? ', the oldest ' + ago(rel.since) : '');
  }
  function gridCells(r) {
    const prs = (r.issues || []).filter((i) => i.pr && !i.draft).length, iss = (r.issues || []).filter((i) => !i.pr).length;
    const rel = r.release, hs = healthScore(r), fn = esc(r.full_name);
    const due = !!(rel && rel.ahead && rel.prs.length >= 3);
    return {
      prs, iss, due, hs,
      main: ciBadge(r, ['main', 'master']), dev: ciBadge(r, ['dev', 'develop']),
      prsBtn: '<button type="button" class="cnum' + (prs ? ' act' : '') + '" data-focus="' + fn + '" data-go="travaux" data-seg-go="pr">' + prs + '</button>',
      issBtn: '<button type="button" class="cnum" data-focus="' + fn + '" data-go="travaux" data-seg-go="issue">' + iss + '</button>',
      rel: !rel ? null : !rel.ahead ? '<span class="cib ok">up to date</span>'
        : '<a class="cib ' + (due ? 'due' : 'none') + '" href="' + safeUrl(rel.url) + '" target="_blank" rel="noopener" title="' + esc(releaseText(rel)) + '">+' + rel.ahead + ' commits' + (rel.prs.length ? ' · ' + rel.prs.length + ' PR' + (rel.prs.length > 1 ? 's' : '') : '') + '</a>',
      relText: releaseText(rel),
      healthCls: !hs.n ? 'none' : hs.bad.length ? 'warn' : 'ok',
      healthTxt: hs.n ? hs.ok + '/' + hs.n : '—',
      healthBtn: '<button type="button" class="cib ' + (!hs.n ? 'none' : hs.bad.length ? 'warn' : 'ok') + '" data-focus="' + fn + '" data-go="sante" title="' + esc(hs.bad.map((c) => c.label).join(', ') || 'All in order') + '">' + (hs.n ? hs.ok + '/' + hs.n : '—') + '</button>',
    };
  }
  const td = (x) => x ? '<td>' + (x.html || x) + '</td>' : '<td class="mute">—</td>';
  function renderGrid(rs) {
    const unread = (r) => r.ok === false && r.stars == null;
    const link = (r) => '<a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a>';
    const rows = rs.map((r) => {
      if (unread(r)) return '<tr><th scope="row">' + link(r) + '</th><td colspan="7" class="mute">Not read yet: it will be at the next online update.</td></tr>';
      const c = gridCells(r);
      return '<tr><th scope="row">' + link(r) + '</th>' + td(c.main) + td(c.dev) + '<td>' + c.prsBtn + '</td><td>' + c.issBtn + '</td>' + td(c.rel) +
        '<td>' + c.healthBtn + '</td><td class="mute num">' + esc(ago(r.pushed_at)) + '</td></tr>';
    }).join('');
    const table = '<div class="gridwrap"><table class="grid"><thead><tr><th scope="col">Repository</th><th scope="col">CI main</th><th scope="col">CI dev</th><th scope="col">PRs to review</th><th scope="col">Issues</th><th scope="col">dev → main</th><th scope="col">Health</th><th scope="col" class="num">Last push</th></tr></thead><tbody>' + rows + '</tbody></table></div>';

    // Phones: one accordion per repo. The summary carries what needs attention; the rest opens on tap.
    const acc = rs.map((r) => {
      const key = 'repo:' + r.full_name, open = ui.open.has(key) ? ' open' : '';
      if (unread(r)) return '<details class="racc" data-key="' + esc(key) + '"' + open + '><summary><span class="lamp info" aria-hidden="true"></span><span class="nm">' + esc(r.name) + '</span><span class="hints"><span class="pill info">Not read yet</span></span></summary>' +
        '<div class="bd"><p class="mute">It will be read at the next online update.</p><div class="ft">' + link(r).replace('>' + esc(r.name) + '<', '>Open on GitHub<') + '</div></div></details>';
      const c = gridCells(r);
      const ciFail = [c.main, c.dev].some((x) => x && x.state === 'fail');
      const ciRun = [c.main, c.dev].some((x) => x && x.state === 'running');
      const lamp = ciFail ? 'bad' : c.prs ? 'act' : c.due ? 'act' : ciRun ? 'running' : c.healthCls === 'warn' ? 'warn' : 'ok';
      const hints = (ciFail ? '<span class="pill bad">✗ CI</span>' : '') + (c.prs ? '<span class="pill act">' + plural(c.prs, 'PR') + '</span>' : '') + (c.due ? '<span class="pill act">release due</span>' : '');
      const line = (label, val) => val ? '<dt>' + esc(label) + '</dt><dd>' + (val.html || val) + '</dd>' : '';
      const sick = c.hs.bad.length ? '<span class="pill warn">' + plural(c.hs.bad.length, 'check') + ' to fix</span>' : '';
      return '<details class="racc" data-key="' + esc(key) + '"' + open + '><summary>' +
        '<span class="lamp ' + lamp + '" aria-hidden="true"></span><span class="nm">' + esc(r.name) + '</span><span class="hints">' + hints + sick + '</span>' +
        '<span class="ago">' + esc(ago(r.pushed_at)) + '</span></summary>' +
        '<div class="bd"><dl>' + line('CI main', c.main) + line('CI dev', c.dev) + line('PRs to review', c.prsBtn) + line('Issues', c.issBtn) +
        line('dev → main', c.rel && c.relText ? c.rel + '<small>' + esc(c.relText) + '</small>' : c.rel) + line('Health', c.healthBtn) + '</dl>' +
        '<div class="ft"><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">Open on GitHub</a>' +
        '<button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="activite">Activity</button>' +
        '<button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="ci">CI</button></div></div></details>';
    }).join('');
    return table + '<div class="raccs">' + acc + '</div>';
  }

  // Order of the repository list: what needs you first, then the most recently pushed.
  // 0 red CI on a followed branch · 1 PR waiting for days · 2 PR to review · 3 release may be due or other info
  // 4 CI running · 5 health checks to fix · 6 all calm · 9 not read yet. Items hidden for later don't count.
  const ATTN = { bad: 0, warn: 1, act: 2 };
  function attention(r) {
    if (r.ok === false && r.stars == null) return 9;
    const levels = active(todo([r])).filter((a) => a.kind !== 'issue' && !/^(No push for|Partly read)/.test(a.text)).map((a) => a.level);
    const best = Math.min(...levels.map((l) => ATTN[l] ?? 3), 99);
    if (best < 99) return best;
    if (worstCi(r) === 'running') return 4;
    if (healthScore(r).bad.length) return 5;
    return 6;
  }
  function renderApercu() {
    const rs = repos().filter((r) => inRepo(r.full_name));
    const issues = rs.flatMap((r) => r.issues || []);
    const todoAll = todo(rs);
    const issCount = issues.filter((i) => !i.pr).length;
    function moreIssues(shown) {
      const rest = issCount - shown;
      if (rest <= 0) return '';
      return '<li class="more-issues"><a href="#travaux" data-seg-go="issue">' + (shown ? '+ ' + rest + ' other open issue' + (rest > 1 ? 's' : '')
        : rest + ' open issue' + (rest > 1 ? 's' : '') + ', nothing new') + ' →</a></li>';
    }
    const ciBad = rs.filter((r) => worstCi(r) === 'fail').length;
    const prs = issues.filter((i) => i.pr && !i.draft).length;
    const iss = issues.filter((i) => !i.pr).length;
    const toFix = rs.filter((r) => !(r.ok === false && r.stars == null)).reduce((n, r) => n + healthScore(r).bad.length, 0);
    const k = [
      ['CI failing', ciBad, ciBad ? 'bad' : rs.length ? 'ok' : '', '#ci', !rs.length ? 'nothing read yet' : ciBad ? plural(ciBad, 'repository').replace('repositorys', 'repositories') + ' to fix' : 'all green'],
      ['PRs to review', prs, prs ? 'act' : '', '#travaux', prs ? 'waiting for you' : 'none waiting'],
      ['Open issues', iss, '', '#travaux', 'in ' + plural(rs.length, 'repository').replace('repositorys', 'repositories')],
      ['Checks to fix', toFix, toFix ? 'warn' : rs.length ? 'ok' : '', '#sante', !rs.length ? 'nothing read yet' : toFix ? 'in repository health' : 'health in order'],
    ];
    $('kpis').innerHTML = k.map(([l, n, c, h, sub]) => '<a class="kpi ' + c + '" href="' + h + '"' + (h === '#travaux' ? ' data-seg-go="' + (l === 'PRs to review' ? 'pr' : 'issue') + '"' : '') + '><b>' + n + '</b><span>' + esc(l) + '</span><small>' + esc(sub) + '</small></a>').join('');
    $('since').innerHTML = sinceLastVisit(rs);

    shownAlerts = todoAll;
    const now0 = todoAll.filter((a) => !isSnoozed(a)), later = todoAll.filter(isSnoozed);
    const alertRow = (a, sleeping) => {
      const i = shownAlerts.indexOf(a), key = alertKey(a);
      const menu = ui.snzOpen === key ? '<div class="snzmenu" role="group" aria-label="Snooze"><span>Hide</span>' +
        '<button type="button" data-ai="' + i + '" data-how="day" title="It comes back tomorrow at this time">for a day</button>' +
        '<button type="button" data-ai="' + i + '" data-how="change" title="It comes back as soon as something new happens on it: a new CI run, a new commit or comment on the PR">until it changes</button>' +
        '<button type="button" data-ai="' + i + '" data-how="resolved" title="It comes back only if the problem goes away and then happens again">until it’s resolved</button>' +
        '<button type="button" class="linkbtn" data-snz="' + i + '">Cancel</button></div>' : '';
      return '<li class="' + (sleeping ? 'slept' : a.level) + '" data-key="' + esc(key) + '"><span class="lamp ' + (sleeping ? 'info' : a.level) + '" aria-hidden="true"></span><div class="tx"><b>' + esc(a.text) + '</b>' +
        '<small>' + esc(a.repo.split('/')[1]) + (a.detail ? ' · ' + esc(a.detail.replace(/^\[In-app report\]\s*/, '')) : '') + (a.at ? ' · ' + esc(ago(a.at)) : '') + (sleeping ? ' · hidden ' + esc(snoozeLabel(a)) : '') + '</small></div>' +
        '<a class="lnk act" href="' + safeUrl(a.url) + '" target="_blank" rel="noopener"><span>' + esc(a.action || 'Open') + '</span></a>' +
        (sleeping ? '<button type="button" class="lnk" data-wake="' + i + '">Show again</button>'
          : '<button type="button" class="lnk snzbtn" data-snz="' + i + '" aria-expanded="' + (ui.snzOpen === key) + '" title="Hide it for a while (s)">' + CLOCK + '<span>Later</span></button>') + menu + '</li>';
    };
    const extra = now0.length > 12 ? '<li class="more-issues"><button type="button" class="linkbtn" data-allalerts>' + (ui.allAlerts ? 'Show fewer' : '+ ' + (now0.length - 12) + ' more to do') + '</button></li>' : '';
    const sleepers = later.length ? '<li class="more-issues"><button type="button" class="linkbtn" data-showslept aria-expanded="' + !!ui.showSlept + '">' + (ui.showSlept ? 'Hide' : 'Show') + ' ' + later.length + ' hidden for later</button></li>' + (ui.showSlept ? later.map((a) => alertRow(a, true)).join('') : '') : '';
    $('alerts').innerHTML = (now0.length ? now0.slice(0, ui.allAlerts ? now0.length : 12).map((a) => alertRow(a, false)).join('') + extra + moreIssues(now0.filter((a) => a.kind === 'issue').length)
      : !rs.length ? '<li class="none"><span class="lamp info" aria-hidden="true"></span><div class="tx"><b>No data yet.</b><small>It fills in at the next online update.</small></div></li>'
      : '<li class="none"><span class="lamp ok" aria-hidden="true"></span><div class="tx"><b>Nothing to do.</b><small>' + (later.length ? 'Everything left is hidden for later. ' : 'CI green, no PR waiting. ') + 'Data from ' + esc(ago(state.scannedAt)) + '.</small></div></li>' + moreIssues(0)) + sleepers;

    const ev = activity();
    const now = Date.now();
    const sorted = rs.slice().sort((a, b) => attention(a) - attention(b) || String(b.pushed_at).localeCompare(String(a.pushed_at)));
    const t0 = new Date(now); t0.setHours(0, 0, 0, 0);
    const dayLabel = (i) => new Date(t0.getTime() - (13 - i) * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    document.querySelectorAll('[data-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === ui.layout)));
    $('repos').className = ui.layout === 'grid' ? 'repos-grid' : 'repos';
    if (ui.layout === 'grid') { $('repos').innerHTML = sorted.length ? renderGrid(sorted) : '<div class="empty">No public repository followed. Check the account in Settings.</div>'; return; }
    $('repos').innerHTML = sorted.length ? sorted.map((r) => {
      if (r.ok === false && r.stars == null) return '<article class="repo slim"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3><span class="pill info">Not read yet</span></div><p>It will be read at the next online update.</p></article>';
      const strip = Monitor.activityStrip(ev, r.full_name, 14, now);
      const max = Math.max(1, ...strip);
      const mine = ev.filter((e) => e.repo === r.full_name && e.kind !== 'run');
      const oldest = mine.length ? mine[mine.length - 1].at : null;
      const firstDay = oldest && (state.events || []).length >= 100 ? Math.max(0, 13 - Math.floor((t0.getTime() + DAY - Date.parse(oldest)) / DAY)) : 0;
      const its = (r.items || []).filter((i) => i.kind === 'agent' || i.kind === 'skill');
      const nAg = its.filter((i) => i.kind === 'agent').length, nSk = its.length - nAg;
      const prs = (r.issues || []).filter((i) => i.pr && !i.draft).length, iss = (r.issues || []).filter((i) => !i.pr).length;
      const next = active(todo([r])).find((a) => a.level !== 'info');
      const w = worstCi(r);
      return '<article class="repo"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3>' +
        (w === 'none' || w === 'unknown' ? '<span class="pill none">' + (w === 'none' ? 'No CI' : 'CI not read') + '</span>' : '') + '</div>' +
        (r.description ? '<p>' + esc(r.description) + '</p>' : '') +
        (w !== 'none' && w !== 'unknown' ? '<div class="cil" aria-label="CI by branch">' + ciLine(r) + '</div>' : '') +
        (r.release && r.release.ahead ? '<p class="rel' + (r.release.prs.length >= 3 ? ' due' : '') + '"><a href="' + safeUrl(r.release.url) + '" target="_blank" rel="noopener">' + esc(releaseText(r.release)) + '</a>' + (r.release.prs.length >= 3 ? ': a release may be due.' : '') + '</p>' : '') +
        (next ? '<p class="next"><span class="lamp ' + next.level + '" aria-hidden="true"></span>Next step: <a href="' + safeUrl(next.url) + '" target="_blank" rel="noopener">' + esc(/^[A-Z][a-z ]/.test(next.text) ? next.text.charAt(0).toLowerCase() + next.text.slice(1) : next.text) + '</a></p>' : '') +
        (strip.some((n) => n) ? '<div class="strip" role="img" aria-label="Activity over the last 14 days: ' + strip.reduce((x, y) => x + y, 0) + ' events">' + strip.map((n, i) => i < firstDay ? '<i class="na" style="height:6%" title="' + esc(dayLabel(i)) + ': not read"></i>' : '<i class="' + (n ? '' : 'z') + '" style="height:' + (n ? Math.max(12, (100 * n) / max) : 6) + '%" title="' + plural(n, 'event') + ' on ' + esc(dayLabel(i)) + '"></i>').join('') + '</div>' +
          '<div class="striplab"><span>' + (firstDay ? 'read since ' + esc(dayLabel(firstDay)) : '14 days ago') + '</span><span>today</span></div>'
          : '<p class="quiet">No public activity read over 14 days (GitHub can take a few hours to publish it).</p>') +
        '<div class="stats"><span>Last push <b>' + esc(ago(r.pushed_at)) + '</b></span><span><b>' + prs + '</b> PR' + (prs > 1 ? 's' : '') + ' to review · <b>' + iss + '</b> issue' + (iss > 1 ? 's' : '') + '</span>' +
        (its.length ? '<span><b>' + (nAg ? plural(nAg, 'agent') + (nSk ? ', ' : '') : '') + (nSk ? plural(nSk, 'skill') : '') + '</b></span>' : '') + '</div>' +
        '<details class="more"><summary>Details</summary><div class="chips">' + [r.language, r.license && 'licence ' + r.license, '★ ' + r.stars, plural(r.forks, 'fork'), r.archived && 'archived', r.fork && 'fork'].filter(Boolean).map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div></details>' +
        '<div class="row"><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="activite">Activity</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="travaux">PRs and issues</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="ci">CI</button></div></article>';
    }).join('') : '<div class="empty">No public repository followed. Check the account in Settings.</div>';
  }

  const KIND_LABEL = { issue: 'Issue', pr: 'PR', merge: 'Merge', run: 'CI', push: 'Push', comment: 'Comment', branch: 'Branch', release: 'Release', star: 'Star', other: 'Other' };
  function renderSubjects() {
    const evs = activity().filter((e) => inRepo(e.repo) && match(e.text, e.detail, e.repo, e.actor));
    const { list: all, loose } = Monitor.threads(evs, allIssues());
    const cut = periodStart();
    const list = all.filter((t) => {
      if (cut && t.at < cut) return false;
      if (ui.af.fresh && !(seenAt && t.at > seenAt)) return false;
      if (ui.af.who !== 'all' && !t.events.some((e) => isBot(e.actor) === (ui.af.who === 'bots'))) return false;
      const g = subjectStatus(t)[3];
      return ui.af.status === 'all' || ui.af.status === g;
    });
    const top = actTop(all.length - list.length);
    if (!list.length) { $('feed').innerHTML = top + '<div class="empty">No subject' + (ui.q || afActive() ? ' for these filters' : ' in the last 90 days (GitHub keeps no more)') + '.' + (afActive() ? ' <button type="button" class="linkbtn" data-afreset>Reset filters</button>' : '') + '</div>'; return; }
    // What is still open gets a full card; finished subjects are one line each, opened on demand.
    const isDone = (t) => subjectStatus(t)[3] === 'done';
    const open = list.filter((t) => !isDone(t)), done = list.filter(isDone);
    const shownOpen = open.slice(0, ui.shown.subject), shownDone = done.slice(0, Math.max(0, ui.shown.subject - open.length));
    $('feed').innerHTML = top +
      '<h2 class="sec">Open <span class="n">' + open.length + '</span></h2>' +
      (open.length ? '<div class="threads">' + shownOpen.map(subjectCard).join('') + '</div>' : '<p class="calm"><span class="lamp ok" aria-hidden="true"></span>Nothing in progress.</p>') +
      (shownDone.length ? '<h2 class="sec">Done <span class="n">' + done.length + '</span></h2><div class="trows">' + shownDone.map(subjectRow).join('') + '</div>' : '') +
      moreBtn(list.length, ui.shown.subject, 'subject', 'subject') +
      (loose.length ? '<p class="note">' + plural(loose.length, 'event') + ' with no subject: see “All”.</p>' : '');
  }

  // ---------- Subject card ----------
  // Short times for dense lists: "now", "12 min", "19 h", "3 d", then a date.
  function shortAgo(at) {
    const s = (Date.now() - Date.parse(at)) / 1000;
    if (!isFinite(s)) return '';
    if (s < 60) return 'now';
    if (s < 3600) return Math.round(s / 60) + ' min';
    if (s < 86400) return Math.round(s / 3600) + ' h';
    if (s < 7 * 86400) return Math.round(s / 86400) + ' d';
    return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  // The merge of a subject's PR. GitHub's event list only holds the last 100 events; when the merge has left it,
  // the CI run of the merge commit ("Merge of PR #…") still tells that it happened.
  function mergeOf(t) {
    const m = t.events.find((e) => e.kind === 'merge');
    if (m) return m;
    const run = t.open === 'pr' ? null : t.events.filter((e) => e.kind === 'run' && /^Merge of PR #/.test(e.detail || '')).pop(); // the oldest: closest to the merge
    return run ? { at: run.at, detail: ((run.detail.match(/\(([^)]+)\)/) || [])[1] || 'PR') + ' → ' + run.branch } : null;
  }
  // Where a subject stands, as four steps: [{ label, state: done | now | todo | bad | skip, at, note }]
  function subjectTrack(t) {
    const ev = t.events.slice().reverse(); // oldest first
    const find = (f) => ev.find(f);
    const merge = mergeOf(t);
    const prOpen = find((e) => e.kind === 'pr' && (e.act === 'opened' || / opened$/.test(e.text)));
    const prClosed = !merge && find((e) => e.kind === 'pr' && (e.act === 'closed' || / closed$/.test(e.text)));
    const base = merge && / → /.test(merge.detail || '') ? merge.detail.split(' → ')[1] : 'dev';
    const runs = ev.filter((e) => e.kind === 'run');
    const lastOf = (list) => list[list.length - 1];
    const prRuns = runs.filter((e) => (!merge || e.at <= merge.at) && !/^Merge of PR/.test(e.detail || '') && e.branch !== base && e.branch !== 'main');
    const afterRuns = merge ? runs.filter((e) => e.at >= merge.at && (e.branch === base || /^Merge of PR/.test(e.detail || ''))) : [];
    const runStep = (list, label) => {
      const r = lastOf(list.filter((e) => e.lamp !== 'warn')) || lastOf(list);
      if (!r) return { label, state: merge ? 'na' : 'todo' };
      return { label, state: r.lamp === 'bad' ? 'bad' : r.lamp === 'running' ? 'now' : 'done', at: r.at, note: r.text };
    };
    if (t.issue) {
      const issueOpen = find((e) => e.kind === 'issue' && (e.act === 'opened' || / opened$/.test(e.text)));
      const closed = lastOf(ev.filter((e) => e.kind === 'issue' && (e.act === 'closed' || / closed$/.test(e.text))));
      const reopened = closed && ev.some((e) => e.kind === 'issue' && e.act === 'reopened' && e.at > closed.at);
      const isClosed = (closed && !reopened) || (t.open !== 'issue' && !!closed);
      const fixBad = prRuns.length && lastOf(prRuns).lamp === 'bad';
      return [
        { label: 'Reported', state: 'done', at: issueOpen && issueOpen.at },
        { label: 'Fix PR', state: t.pr ? (fixBad ? 'bad' : 'done') : isClosed ? 'skip' : 'now', at: prOpen && prOpen.at, note: fixBad ? lastOf(prRuns).text : '' },
        { label: 'Merged', state: merge ? 'done' : prClosed ? 'skip' : t.pr && !isClosed ? 'now' : isClosed ? 'skip' : 'todo', at: merge && merge.at },
        { label: isClosed ? 'Closed' : merge ? 'Closes at release' : 'Closed', state: isClosed ? 'done' : merge ? 'now' : 'todo', at: closed && closed.at },
      ];
    }
    return [
      { label: 'Opened', state: 'done', at: prOpen && prOpen.at },
      runStep(prRuns, 'Checks'),
      { label: prClosed ? 'Closed' : 'Merged', state: merge ? 'done' : prClosed ? 'skip' : 'now', at: (merge || prClosed || {}).at },
      merge ? runStep(afterRuns, 'CI after merge') : { label: 'CI after merge', state: prClosed ? 'skip' : 'todo' },
    ];
  }
  // Back-to-back CI runs with the same result on the same branch become one row.
  function compactEvents(events) {
    const out = [];
    for (const e of events) {
      const last = out[out.length - 1];
      if (e.kind === 'run' && last && last.kind === 'run' && last.lamp === e.lamp && last.branch === e.branch) {
        last.names.push((e.text.match(/“([^”]+)”/) || [])[1] || '');
        last.first = e.at;
        continue;
      }
      out.push(e.kind === 'run' ? { ...e, names: [(e.text.match(/“([^”]+)”/) || [])[1] || ''], first: e.at } : { ...e });
    }
    return out.map((e) => {
      if (e.kind !== 'run') return e;
      const verb = e.lamp === 'ok' ? 'passed' : e.lamp === 'bad' ? 'failed' : e.lamp === 'running' ? 'running' : 'cancelled';
      const names = [...new Set(e.names)].filter(Boolean);
      return { ...e, text: 'CI ' + verb + ' on ' + e.branch, sub: names.length === 1 && names[0] === 'CI' ? '' : names.join(', ') };
    });
  }
  const TRACK_TIP = { done: 'done', now: 'in progress', todo: 'not yet', bad: 'failed', skip: 'skipped', na: 'no longer in GitHub’s recent history' };
  function subjectParts(t, limit, key, open) {
    const rows = compactEvents(t.events);
    let prevTime = '';
    const steps = rows.slice(0, open ? rows.length : limit).map((e) => {
      const tm = shortAgo(e.at), show = tm !== prevTime;
      prevTime = tm;
      return '<li><span class="lamp ' + esc(e.lamp || e.kind) + '" aria-hidden="true"></span><div class="ev"><a href="' + safeUrl(e.url) + '" target="_blank" rel="noopener">' + esc(e.text) + '</a>' +
        (e.sub ? '<span class="sub">' + esc(e.sub) + '</span>' : '') + '</div>' +
        '<time datetime="' + esc(e.at) + '" title="' + esc(fullDate(e.at)) + '"' + (show ? '' : ' class="same"') + '>' + esc(tm) + '</time></li>';
    }).join('');
    const route = (t.events.find((e) => (e.kind === 'pr' || e.kind === 'merge') && / → /.test(e.detail || '')) || mergeOf(t) || {}).detail;
    // A PR's check runs carry its title, even when the PR itself has left GitHub's recent events.
    const named = (t.events.find((e) => e.kind === 'run' && e.detail && !/^Merge /.test(e.detail) && !/ → /.test(e.detail) && e.branch !== (route || '').split(' → ')[1]) || {}).detail;
    const gh = 'https://github.com/' + t.repo;
    return {
      rows: rows.length,
      steps: '<ol class="steps">' + steps + '</ol>',
      title: t.title ? t.title.replace(/^\[In-app report\]\s*/, '') : named ? named : t.pr ? (/ → /.test(route || '') ? 'Merge ' + route.replace(' → ', ' into ') : 'PR #' + t.pr) : 'Subject #' + (t.issue || t.pr),
      links: (t.issue ? '<a class="ref" href="' + safeUrl(gh + '/issues/' + t.issue) + '" target="_blank" rel="noopener">Issue #' + t.issue + '</a>' : '') +
        (t.pr ? '<a class="ref" href="' + safeUrl(gh + '/pull/' + t.pr) + '" target="_blank" rel="noopener">PR #' + t.pr + '</a>' : ''),
      track: (track) => '<ol class="track" aria-label="Progress">' + track.map((st) => '<li class="' + st.state + '" title="' + esc(st.label + ': ' + TRACK_TIP[st.state] + (st.at ? ', ' + fullDate(st.at) : '') + (st.note ? ' (' + st.note + ')' : '')) + '"><i aria-hidden="true"></i><span>' + esc(st.label) + '</span></li>').join('') + '</ol>',
      isNew: !!(seenAt && t.at > seenAt),
    };
  }
  const NEW_TAG = '<span class="newdot" title="New since your last visit">New</span>';
  function subjectCard(t) {
    const status = subjectStatus(t);
    const key = t.repo + '#' + (t.issue || t.pr), open = ui.open.has(key);
    const LIMIT = 4;
    const p = subjectParts(t, LIMIT, key, open);
    const more = p.rows > LIMIT ? '<button type="button" class="linkbtn moreev" data-expand="' + esc(key) + '" aria-expanded="' + open + '">' + (open ? 'Show fewer' : 'Show ' + plural(p.rows - LIMIT, 'older event')) + '</button>' : '';
    return '<article class="thread" data-key="' + esc(key) + '">' +
      '<header class="hd"><div class="who"><span class="trepo">' + esc(t.repo.split('/')[1]) + '</span>' + (p.isNew ? NEW_TAG : '') + '</div>' +
      '<span class="pill ' + status[0] + '"' + (status[2] ? ' title="' + esc(status[2]) + '"' : '') + '>' + esc(status[1]) + '</span></header>' +
      '<h3>' + esc(p.title) + '</h3>' + p.track(subjectTrack(t)) +
      '<div class="stepsbox">' + p.steps + more + '</div>' +
      '<footer>' + p.links + '<span class="last" title="' + esc(fullDate(t.at)) + '">' + esc(ago(t.at)) + '</span></footer></article>';
  }
  // A finished subject: one line, opened to show its steps. A failed step still shows on the closed line.
  function subjectRow(t) {
    const status = subjectStatus(t), track = subjectTrack(t);
    const key = t.repo + '#' + (t.issue || t.pr), open = ui.open.has(key);
    const p = subjectParts(t, 0, key, open);
    const bad = track.find((st) => st.state === 'bad');
    return '<article class="trow' + (open ? ' open' : '') + '" data-key="' + esc(key) + '"><h3><button type="button" class="tsum" data-expand="' + esc(key) + '" aria-expanded="' + open + '">' +
      '<span class="tt">' + esc(p.title) + '</span><span class="tm"><b>' + esc(t.repo.split('/')[1]) + '</b><time datetime="' + esc(t.at) + '" title="' + esc(fullDate(t.at)) + '">' + esc(shortAgo(t.at)) + '</time>' + (p.isNew ? NEW_TAG : '') + '</span>' +
      '<span class="ts">' + (bad ? '<span class="pill bad">✗ ' + esc(bad.label) + '</span>' : '') + '<span class="pill ' + status[0] + '">' + esc(status[1]) + '</span></span></button></h3>' +
      (open ? '<div class="tbody">' + p.track(track) + p.steps + '<footer>' + p.links + '</footer></div>' : '') + '</article>';
  }


  // ---------- Activity: colour key and filters ----------
  const isBot = (a) => !!a && (/\[bot\]$|-bot$/i.test(a) || a === 'github-actions');
  const afActive = () => ui.af.period !== 'all' || ui.af.who !== 'all' || ui.af.fresh || (ui.seg.activite === 'subject' && ui.af.status !== 'all');
  function periodStart() {
    if (ui.af.period === 'all') return '';
    const d = new Date();
    if (ui.af.period === 'today') d.setHours(0, 0, 0, 0); else d.setDate(d.getDate() - Number(ui.af.period));
    return d.toISOString();
  }
  // [pill class, label, tooltip, filter group]
  function subjectStatus(t) {
    const merge = mergeOf(t), merged = !!merge;
    if (t.open === 'issue') {
      if (!t.pr) return ['warn', 'Issue open', '', 'open'];
      if (merged) return ['ok', 'Fixed on ' + ((/ → /.test(merge.detail || '') && merge.detail) || ' → dev').split(' → ')[1], 'The fix is merged; the issue stays open until the next release.', 'done'];
      return ['act', 'Fix proposed', '', 'open'];
    }
    if (t.open === 'pr') return ['act', 'PR to review', '', 'open'];
    if (merged) return ['ok', 'Merged', '', 'done'];
    if (t.events.some((e) => e.act === 'closed' || / (closed|fermée)$/.test(e.text))) return ['none', 'Closed', '', 'done'];
    return ['none', 'In progress', '', 'open'];
  }
  const dot = (c, l) => '<li><span class="lamp ' + c + '" aria-hidden="true"></span>' + l + '</li>';
  const LEGEND = '<details class="legend"' + (store.get('rm.legend') === 'open' ? ' open' : '') + '><summary>Colour key</summary><div class="lgrid">' +
    '<div><h4>CI runs</h4><ul>' + dot('ok', 'Passed') + dot('bad', 'Failed') + dot('warn', 'Cancelled or skipped') + dot('running', 'Running') + '</ul></div>' +
    '<div><h4>Other events</h4><ul>' + dot('merge', 'PR merged') + dot('pr', 'PR opened or closed') + dot('issue', 'Issue opened, closed or labelled') + dot('push', 'Commits pushed') + dot('release', 'Release published') + dot('star', 'Repository starred') + dot('comment', 'Comment, branch, other') + '</ul></div>' +
    '<div><h4>Subject status</h4><ul class="pills">' +
      '<li><span class="pill warn">Issue open</span>no fix yet</li><li><span class="pill act">PR to review</span>waiting on you</li>' +
      '<li><span class="pill ok">Merged</span>done; “Fixed on dev”: merged, issue open until the next release</li><li><span class="pill">Closed</span>nothing to do</li></ul>' +
      '<p><span class="newtag">New</span> since your last visit</p>' +
      '<p>A subject is an issue, the PR that fixes it (found by its branch name, e.g. fix/87-…), its merge and the CI runs that followed.</p></div>' +
    '</div></details>';
  function actTop(hiddenN) {
    const sel = (k, label, opts) => '<select aria-label="' + label + '" data-af="' + k + '"' + (ui.af[k] !== 'all' ? ' class="on"' : '') + '>' + opts.map(([v, l]) => '<option value="' + v + '"' + (String(ui.af[k]) === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
    return '<div class="afbar" role="group" aria-label="Activity filters">' +
      sel('period', 'When', [['all', 'Any time'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']]) +
      sel('who', 'Who', [['all', 'Everyone'], ['people', 'People'], ['bots', 'Bots']]) +
      (ui.seg.activite === 'subject' ? sel('status', 'Status', [['all', 'Any status'], ['open', 'Open'], ['done', 'Done']]) : '') +
      (seenAt ? '<label class="af chk"><input type="checkbox" data-af="fresh"' + (ui.af.fresh ? ' checked' : '') + '> New only</label>' : '') +
      (afActive() ? '<button type="button" class="linkbtn" data-afreset>Reset' + (hiddenN ? ' (' + hiddenN + ' hidden)' : '') + '</button>' : '') + LEGEND +
      '</div>';
  }
  const dayKey = (at) => new Date(at).toDateString();
  function dayLabel(at) {
    const d = new Date(at), today = new Date(), y = new Date(); y.setDate(y.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }
  const moreBtn = (total, shown, k, word) => total > shown ? '<div class="morewrap"><button type="button" data-showmore="' + k + '">Show ' + plural(Math.min(total - shown, k === 'feed' ? 150 : 30), 'more ' + word) + '</button><span>' + shown + ' of ' + total + ' shown</span></div>' : '';
  function renderActivite() {
    const seg = ui.seg.activite;
    if (seg === 'subject') { renderSubjects(); return; }
    const OTHER = ['branch', 'release', 'star', 'comment', 'other'];
    const cut = periodStart();
    const base = activity().filter((e) => inRepo(e.repo) && (seg === 'all' ? e.kind !== 'branch' : seg === 'other' ? OTHER.includes(e.kind) : e.kind === seg || (seg === 'pr' && e.kind === 'merge')) && match(e.text, e.detail, e.repo, e.actor));
    const list = base.filter((e) => (!cut || e.at >= cut) && (!ui.af.fresh || (seenAt && e.at > seenAt)) && (ui.af.who === 'all' || isBot(e.actor) === (ui.af.who === 'bots')));
    const top = actTop(base.length - list.length);
    if (!list.length) { $('feed').innerHTML = top + '<div class="empty">No public activity' + (ui.q || seg !== 'all' || afActive() ? ' for these filters' : ' in the last 90 days (GitHub keeps no more)') + '.' + (afActive() ? ' <button type="button" class="linkbtn" data-afreset>Reset filters</button>' : '') + '</div>'; return; }
    // Back-to-back identical events (three comments on #94, the same CI passing twice) become one row with a count.
    const rows = [];
    for (const e of list.slice(0, ui.shown.feed)) {
      const last = rows[rows.length - 1], isNew = !!(seenAt && e.at > seenAt);
      if (last && last.e.repo === e.repo && last.e.text === e.text && last.isNew === isNew && dayKey(last.e.at) === dayKey(e.at)) { last.n++; last.first = e.at; continue; }
      rows.push({ e, n: 1, isNew, first: e.at });
    }
    const days = new Map();
    for (const r of rows) { const d = dayLabel(r.e.at); if (!days.has(d)) days.set(d, []); days.get(d).push(r); }
    let divided = !seenAt;
    const hidden = seg === 'all' ? activity().filter((e) => inRepo(e.repo) && e.kind === 'branch').length : 0;
    const hm = (at) => new Date(at).toLocaleTimeString('en-GB', { timeStyle: 'short' });
    $('feed').innerHTML = top + (hidden ? '<p class="note">' + (hidden > 1 ? hidden + ' branch creations or deletions hidden' : '1 branch creation or deletion hidden') + ': see “Other”.</p>' : '') +
      [...days].map(([d, rs]) => '<h2 class="day">' + esc(d) + '<span>' + plural(rs.reduce((k, r) => k + r.n, 0), 'event') + '</span></h2><ul class="feed">' + rs.map(({ e, n, isNew, first }) => {
      let sep = '';
      if (!isNew && !divided) { divided = true; sep = '<li class="seen">Already seen</li>'; }
      const span = n > 1 && hm(first) !== hm(e.at) ? hm(first) + '–' + hm(e.at) : hm(e.at);
      return sep + '<li' + (isNew ? ' class="new"' : '') + '><span class="lamp ' + esc(e.lamp || e.kind) + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(e.url) + '" target="_blank" rel="noopener">' + esc(e.text) + (n > 1 ? ' <span class="times">×' + n + '</span>' : '') + '</a>' +
      '<time datetime="' + esc(e.at) + '" title="' + esc(fullDate(e.at)) + '">' + esc(span) + '</time>' +
      '<div class="d">' + (isNew ? '<span class="newtag">New</span> ' : '') + esc((e.repo || '').split('/')[1]) + (e.actor ? ' · ' + esc(e.actor) : '') + (e.detail ? ' · ' + esc(e.detail) : '') + '</div></li>';
    }).join('') + '</ul>').join('') + moreBtn(list.length, ui.shown.feed, 'feed', 'event');
  }

  function workList(pr) {
    const list = allIssues().filter((i) => i.pr === pr && inRepo(i.repo) && match(i.title, i.repo, i.user, ...(i.labels || []), '#' + i.number))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    const q = encodeURIComponent((ui.repo ? 'repo:' + ui.repo : 'user:' + (state.owner || settings.owner)) + (pr ? ' is:pr' : ' is:issue') + ' is:closed');
    const closed = '<a class="closedlnk" href="https://github.com/search?type=' + (pr ? 'pullrequests' : 'issues') + '&q=' + q + '" target="_blank" rel="noopener">Closed on GitHub</a>';
    const head = '<header class="sechead"><h2 class="sec">' + (pr ? 'Pull requests' : 'Issues') + ' <span class="n">' + list.length + '</span></h2>' + closed + '</header>';
    if (!list.length) return head + '<p class="calm"><span class="lamp ok" aria-hidden="true"></span>' + (pr ? 'No PR waiting' : 'No open issue') + (ui.q ? ' for this search' : '') + '.</p>';
    return head + '<ul class="feed">' + list.map((i) => {
      const old = Date.now() - Date.parse(i.created_at) > 7 * DAY;
      const lamp = pr ? (i.draft ? 'info' : old ? 'warn' : 'ok') : 'issue';
      const tag = pr ? (i.draft ? '<span class="tag">Draft</span>' : '<span class="tag act">To review</span>') : (i.labels || []).includes('fixed-on-dev') ? '<span class="tag ok">Fixed on dev</span>' : '';
      const labels = (i.labels || []).filter((l) => l !== 'fixed-on-dev');
      return '<li><span class="lamp ' + lamp + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(i.url) + '" target="_blank" rel="noopener">' + esc(i.title.replace(/^\[In-app report\]\s*/, '')) + ' <span class="mute">#' + i.number + '</span></a>' +
        '<time datetime="' + esc(i.updated_at) + '" title="' + esc(fullDate(i.updated_at)) + '">' + esc(ago(i.updated_at)) + '</time>' +
        '<div class="d"><b>' + esc(i.repo.split('/')[1]) + '</b> · opened ' + esc(ago(i.created_at)) + ' by ' + esc(i.user) + (i.comments ? ' · ' + plural(i.comments, 'comment') : '') + '</div>' +
        (tag || labels.length ? '<div class="chips">' + tag + labels.map((l) => '<span class="chip">' + esc(l) + '</span>').join('') + '</div>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function renderTravaux() {
    const seg = ui.seg.travaux;
    $('work').className = seg === 'all' ? 'work two' : 'work';
    $('work').innerHTML = (seg === 'all' ? [true, false] : [seg === 'pr']).map((pr) => '<section>' + workList(pr) + '</section>').join('');
  }

  function duration(r) {
    if (r.status !== 'completed') return 'running';
    const s = Math.max(0, Math.round((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 1000));
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0');
  }
  function runLabel(r) {
    if (r.status !== 'completed') return ['running', 'Running'];
    return { success: ['ok', 'Passed'], failure: ['fail', 'Failed'], cancelled: ['warn', 'Cancelled'], timed_out: ['fail', 'Timed out'], skipped: ['none', 'Skipped'], startup_failure: ['fail', 'Failed to start'] }[r.conclusion] || ['none', r.conclusion || '—'];
  }
  const TRIGGER = { push: 'after push', pull_request: 'PR check', pull_request_target: 'PR check', schedule: 'scheduled', workflow_dispatch: 'started by hand', release: 'release', repository_dispatch: 'started by another repo', dynamic: 'GitHub job' };
  const RUN_GLYPH = { ok: '✓', fail: '✗', running: '…', warn: '!', none: '–' };
  /** One workflow on one branch: its latest run, and its earlier runs behind the history button. */
  function runRow(runs, key, withBranch) {
    const line = (x) => esc(ago(x.updated_at)) + (x.status === 'completed' ? ' · ' + esc(duration(x)) : '') + ' · ' + esc(TRIGGER[x.event] || x.event);
    const x = runs[0], [c, l] = runLabel(x), open = ui.open.has(key);
    const count = {};
    for (const r of runs) { const w = runLabel(r)[1].toLowerCase(); count[w] = (count[w] || 0) + 1; }
    const said = 'Last ' + runs.length + ' runs: ' + Object.entries(count).map(([w, n]) => n + ' ' + w).join(', ');
    const hist = runs.length < 2 ? '' : '<button type="button" class="hist" data-ciopen="' + esc(key) + '" aria-expanded="' + open + '" aria-label="' + esc(said) + '" title="' + esc(said) + '">' +
      runs.slice(0, 8).reverse().map((r) => '<i class="' + runLabel(r)[0] + '"></i>').join('') + '</button>';
    return '<li class="run"><span class="mark ' + c + '" title="' + esc(l) + '"><span class="sr">' + esc(l) + '</span><span aria-hidden="true">' + RUN_GLYPH[c] + '</span></span>' +
      '<div class="rt"><a class="t" href="' + safeUrl(x.url) + '" target="_blank" rel="noopener">' + esc(x.name) + '</a>' + (c === 'ok' ? '' : ' <span class="pill ' + c + '">' + esc(l) + '</span>') +
      '<div class="d">' + (withBranch ? esc(x.branch) + ' · ' : '') + esc(Monitor.friendly(x.title)) + '</div><div class="d" title="' + esc(fullDate(x.updated_at)) + '">' + line(x) + '</div></div>' + hist +
      (open && runs.length > 1 ? '<ul class="older">' + runs.slice(1).map((r) => { const [rc, rl] = runLabel(r); return '<li><span class="lamp ' + rc + '" aria-hidden="true"></span><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(rl) + ' · ' + esc(Monitor.friendly(r.title)) + '</a><span class="d">' + line(r) + '</span></li>'; }).join('') + '</ul>' : '') + '</li>';
  }
  /** Stack the CI cards in columns: each goes to the shortest one, so a short card leaves no hole under it. */
  const ciPack = { key: '', cols: [] };
  function packCi() {
    const grid = $('cilist').querySelector('.cigrid');
    if (!grid || !grid.clientWidth) return;
    const GAP = 12, MIN = 400, cards = [...grid.children];
    const n = Math.max(1, Math.floor((grid.clientWidth + GAP) / (MIN + GAP)));
    const heights = cards.map((c) => Math.ceil(c.getBoundingClientRect().height) + GAP);
    // Same cards, same number of columns: each card keeps its column, so opening one never moves another sideways.
    const key = n + '|' + cards.map((c) => c.dataset.repo).join('|'), keep = key === ciPack.key;
    if (!keep) { ciPack.key = key; ciPack.cols = []; }
    const ends = Array(n).fill(0);
    cards.forEach((c, i) => {
      const col = keep ? ciPack.cols[i] : (ciPack.cols[i] = ends.indexOf(Math.min(...ends)));
      c.style.gridArea = (ends[col] + 1) + ' / ' + (col + 1) + ' / span ' + heights[i];
      ends[col] += heights[i];
    });
    grid.style.gridTemplateColumns = 'repeat(' + n + ',minmax(0,1fr))';
    grid.classList.add('packed');
  }
  const ciSizes = new ResizeObserver(packCi);
  function renderCi() {
    const onlyFail = ui.seg.ci === 'fail';
    const rs = repos().filter((r) => inRepo(r.full_name) && (!onlyFail || worstCi(r) === 'fail'));
    if (!rs.length) { $('cilist').innerHTML = '<div class="empty">' + (onlyFail ? '<span class="lamp ok" aria-hidden="true"></span> No repository with failing CI.' : 'No repository.') + '</div>'; return; }
    const rank = { fail: 0, running: 1, warn: 2, ok: 3, none: 4, unknown: 5 };
    const own = (r) => (r.runs || []).filter((x) => x.event !== 'dynamic');
    const sorted = rs.slice().sort((a, b) => rank[worstCi(a)] - rank[worstCi(b)] || String((own(b)[0] || {}).updated_at || '').localeCompare(String((own(a)[0] || {}).updated_at || '')));
    const quiet = sorted.filter((r) => !own(r).length);
    // Runs of the same workflow (on the same branch) make one row, newest first.
    const rowsOf = (runs, prefix, byBranch) => {
      const m = new Map();
      for (const x of runs) { const k = x.name + (byBranch ? '\u0000' + x.branch : ''); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
      return [...m].map(([k, list]) => runRow(list, prefix + k.replace('\u0000', '@'), byBranch)).join('');
    };
    $('cilist').innerHTML = '<div class="cigrid">' + sorted.filter((r) => own(r).length).map((r) => {
      const groups = Monitor.ciByBranch(r, r.runs, extraBranches()) || [];
      const at = (x) => groups.findIndex((g) => (g.pr ? x.event === 'pull_request' || x.event === 'pull_request_target' : g.branch === x.branch && !/^pull_request/.test(x.event)));
      const runs = own(r).sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)));
      const w = worstCi(r), pre = 'ci:' + r.full_name + ':';
      const body = groups.map((g, i) => {
        const mine = runs.filter((x) => at(x) === i);
        return '<h3 class="grp">' + (g.pr ? 'Open pull requests' : esc(g.branch)) + '</h3>' + (mine.length ? '<ul class="runs">' + rowsOf(mine, pre + g.branch + ':', g.pr) + '</ul>' : '<p class="norun">Not tested recently: no run among the last 20.</p>');
      }).join('');
      const others = runs.filter((x) => at(x) < 0), ok = pre + '*', open = ui.open.has(ok);
      const nb = new Set(others.map((x) => x.branch)).size, nf = others.filter((x) => runLabel(x)[0] === 'fail').length;
      return '<section class="drawer" data-repo="' + esc(r.full_name) + '"><header><h2><a href="' + safeUrl(r.url + '/actions') + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h2><span class="pill ' + w + '">' + esc(CI_MARK[w] || '') + ' ' + esc(CI_WORD[w] || '') + '</span></header>' + body +
        (others.length ? '<button type="button" class="others" data-ciopen="' + esc(ok) + '" aria-expanded="' + open + '">' + plural(others.length, 'run') + ' on ' + nb + ' other branch' + (nb > 1 ? 'es' : '') + (nf ? ' · ' + nf + ' failed' : '') + '</button>' +
          (open ? '<ul class="runs">' + rowsOf(others, pre + '*:', true) + '</ul>' : '') : '') + '</section>';
    }).join('') + '</div>' +
      (quiet.length ? '<p class="note">No GitHub Actions run: ' + quiet.map((r) => '<a href="' + safeUrl(r.url + '/actions') + '" target="_blank" rel="noopener">' + esc(r.name) + '</a>' + (r.runs ? '' : ' (not read yet)')).join(', ') + '.</p>' : '');
    packCi();
    ciSizes.disconnect();
    const grid = $('cilist').querySelector('.cigrid');
    for (const el of [grid, ...grid.children]) ciSizes.observe(el);
  }

  function renderSante() {
    const onlyBad = ui.seg.sante === 'bad';
    const rs = repos().filter((r) => inRepo(r.full_name) && !(r.ok === false && r.stars == null));
    if (!rs.length) { $('health').innerHTML = '<div class="empty">No repository read.</div>'; return; }
    const cards = rs.slice().sort((a, b) => healthScore(b).bad.length - healthScore(a).bad.length || a.name.localeCompare(b.name)).map((r) => {
      const hs = healthScore(r), all = healthOf(r);
      if (onlyBad && !hs.bad.length) return '';
      const pct = hs.n ? Math.round((100 * hs.ok) / hs.n) : 0;
      const calm = !hs.bad.length;
      const good = onlyBad ? [] : all.filter((c) => c.ok === true), rest = onlyBad ? [] : all.filter((c) => c.ok !== true && c.ok !== false);
      const nNa = rest.filter((c) => c.na).length, nUnk = rest.length - nNa;
      const key = 'health:' + r.full_name;
      const met = good.length ? '<ul class="passed" aria-label="Checks met">' + good.map((c) => '<li><span aria-hidden="true">✓</span>' + esc(c.label) + '</li>').join('') + '</ul>' : '';
      return '<section class="hcard"><header><div><h2><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h2><small>' + (hs.bad.length ? plural(hs.bad.length, 'check') + ' to fix' : 'All in order') + '</small></div>' +
        '<div class="score ' + (hs.bad.length ? 'warn' : 'ok') + '" role="img" aria-label="' + hs.ok + ' checks out of ' + hs.n + '"><b>' + hs.ok + '</b>/' + hs.n + '<i style="--p:' + pct + '%"></i></div></header>' +
        (hs.bad.length ? '<ul class="checks-list">' + hs.bad.map((c) => '<li class="bad fixrow"><span class="mark" aria-hidden="true">✗</span><div><b>' + esc(c.label) + '</b>' + (c.detail ? '<small>' + esc(c.detail) + '</small>' : '') + '</div>' +
          (c.fix ? '<a class="lnk" href="' + safeUrl(c.fix.url) + '" target="_blank" rel="noopener">' + esc(c.fix.label) + '</a>' : '') + '</li>').join('') + '</ul>' : '') +
        (calm ? '' : met) +
        (rest.length || (calm && good.length) ? '<details class="more" data-key="' + esc(key) + '"' + (ui.open.has(key) ? ' open' : '') + '><summary>' + [calm && good.length + ' met', nUnk && nUnk + ' not read', nNa && nNa + ' not needed'].filter(Boolean).join(' · ') + '</summary>' + (calm ? met : '') + (rest.length ? '<ul class="checks-list">' +
          rest.map((c) => '<li class="na"><span class="mark" aria-hidden="true">' + (c.na ? '–' : '?') + '</span><div><b>' + esc(c.label) + '</b><small>' + esc(c.na || c.note || 'Not read yet.') + '</small></div></li>').join('') + '</ul>' : '') + '</details>' : '') + '</section>';
    }).join('');
    $('health').innerHTML = cards || '<div class="empty">Nothing to fix in ' + (ui.repo ? 'this repository' : 'your repositories') + '.</div>';
  }

  function highlight(text) {
    const t = esc(text);
    if (!ui.q) return t;
    return t.replace(new RegExp('(' + esc(ui.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>');
  }
  // ---------- Markdown → readable HTML (agents and skills content) ----------
  // A small, safe subset: headings, paragraphs, lists (nested, numbered, task boxes), code blocks and spans,
  // quotes, tables, rules, bold / italic / strikethrough, links. Everything is escaped first; raw HTML is shown
  // as text. Relative links are resolved against the file on GitHub; only https links are kept.
  const MD = {
    fence: /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/,
    heading: /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/,
    hr: /^ {0,3}([-*_])( *\1){2,} *$/,
    quote: /^ {0,3}> ?/,
    item: /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/,
    tsep: /^ {0,3}\|? *:?-{2,}:? *(\| *:?-{2,}:? *)*\|? *$/,
  };
  const startsBlock = (l) => MD.fence.test(l) || MD.heading.test(l) || MD.hr.test(l) || MD.quote.test(l) || MD.item.test(l);
  function mdInline(text, base) {
    const keep = [];
    const put = (html) => '\u0000' + (keep.push(html) - 1) + '\u0000';
    let s = String(text)
      .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, c) => put('<code>' + esc(c.trim()) + '</code>'))
      .replace(/!?\[([^\]]*)\]\(\s*<?((?:[^()\s<>]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\s*\)/g, (_, label, href) => {
        let url = '';
        if (/^https:\/\//i.test(href)) url = href;
        else if (!/^[a-z][a-z0-9+.-]*:|^#|^\/\//i.test(href) && base) { try { url = new URL(href, base).href; } catch {} }
        const inner = mdInline(label || href, '');
        return put(url ? '<a href="' + safeUrl(url) + '" target="_blank" rel="noopener">' + inner + '</a>' : inner);
      })
      .replace(/<(https:\/\/[^>\s]+)>/g, (_, u) => put('<a href="' + safeUrl(u) + '" target="_blank" rel="noopener">' + esc(u) + '</a>'));
    s = esc(s)
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*]*?[^\s*])?\*(?![\w*])/g, (m, a, b) => b === undefined ? m : a + '<em>' + b + '</em>')
      .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])?_(?!\w)/g, (m, a, b) => b === undefined ? m : a + '<em>' + b + '</em>')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[Number(n)]);
  }
  const indentOf = (l) => l.match(/^ */)[0].length;
  function mdBlocks(lines, base) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = line.match(MD.fence))) {
        const close = new RegExp('^ {0,3}' + m[1][0] + '{' + m[1].length + ',}\\s*$');
        const pad = indentOf(line), code = [];
        for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i].slice(Math.min(pad, indentOf(lines[i]))));
        i++;
        out.push('<pre class="mdcode"' + (m[2] ? ' data-lang="' + esc(m[2]) + '"' : '') + '><code>' + esc(code.join('\n')) + '</code></pre>');
      } else if ((m = line.match(MD.heading))) {
        out.push('<p class="mdh h' + m[1].length + '" role="heading" aria-level="' + Math.min(6, m[1].length + 3) + '">' + mdInline(m[2], base) + '</p>');
        i++;
      } else if (MD.hr.test(line)) {
        out.push('<hr>'); i++;
      } else if (MD.quote.test(line)) {
        const q = [];
        for (; i < lines.length && MD.quote.test(lines[i]); i++) q.push(lines[i].replace(MD.quote, ''));
        out.push('<blockquote>' + mdBlocks(q, base) + '</blockquote>');
      } else if (line.includes('|') && i + 1 < lines.length && MD.tsep.test(lines[i + 1])) {
        const cells = (l) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
        const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
        const td = (tag, c, k) => '<' + tag + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>' + mdInline(c, base) + '</' + tag + '>';
        const head = cells(line);
        const body = [];
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) body.push(cells(lines[i]));
        out.push('<div class="mdtable"><table><thead><tr>' + head.map((c, k) => td('th', c, k)).join('') + '</tr></thead><tbody>' +
          body.map((r) => '<tr>' + head.map((_, k) => td('td', r[k] || '', k)).join('') + '</tr>').join('') + '</tbody></table></div>');
      } else if ((m = line.match(MD.item))) {
        const ordered = /\d/.test(m[2]);
        const start = ordered ? parseInt(m[2], 10) : 1;
        const items = [];
        let loose = false;
        while (i < lines.length) {
          const mm = lines[i].match(MD.item);
          if (!mm || /\d/.test(mm[2]) !== ordered) break;
          const col = mm[1].length + mm[2].length + (mm[3].length > 4 || !mm[3] ? 1 : mm[3].length);
          const body = [mm[4]];
          for (i++; i < lines.length; i++) {
            const l = lines[i];
            if (!l.trim()) {
              let j = i + 1;
              while (j < lines.length && !lines[j].trim()) j++;
              if (j < lines.length && indentOf(lines[j]) >= col) { body.push(''); continue; }
              break;
            }
            if (indentOf(l) >= col) body.push(l.slice(col));
            else if (body[body.length - 1] !== '' && !startsBlock(l)) body.push(l.trim()); // lazy continuation of the same paragraph
            else break;
          }
          items.push(body);
          // Blank lines between two items make the list "loose" (each item is a paragraph).
          let j = i;
          while (j < lines.length && !lines[j].trim()) j++;
          const next = j < lines.length && lines[j].match(MD.item);
          if (j > i && next && /\d/.test(next[2]) === ordered) { loose = true; i = j; }
          else if (j > i) break;
        }
        const lis = items.map((body) => {
          let first = body[0], box = '';
          const t = first.match(/^\[([ xX])\]\s+(.*)$/);
          if (t) { box = '<span class="mdbox' + (t[1] === ' ' ? '' : ' on') + '" aria-label="' + (t[1] === ' ' ? 'to do' : 'done') + '">' + (t[1] === ' ' ? '' : '✓') + '</span>'; first = t[2]; }
          let html = mdBlocks([first, ...body.slice(1)], base);
          if (!loose) html = html.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
          return '<li' + (box ? ' class="task"' : '') + '>' + box + html + '</li>';
        }).join('');
        out.push(ordered ? '<ol' + (start !== 1 ? ' start="' + start + '"' : '') + '>' + lis + '</ol>' : '<ul>' + lis + '</ul>');
      } else {
        const p = [];
        for (; i < lines.length && lines[i].trim() && !(p.length && startsBlock(lines[i])) && !(lines[i].includes('|') && i + 1 < lines.length && MD.tsep.test(lines[i + 1])); i++) p.push(lines[i]);
        if (!p.length) { p.push(lines[i]); i++; }
        // Two trailing spaces or a backslash at the end of a line keep the line break.
        out.push('<p>' + p.map((l, k) => mdInline(l.trim(), base) + (k < p.length - 1 ? (/( {2,}|\\)$/.test(l) ? '<br>' : ' ') : '')).join('') + '</p>');
      }
    }
    return out.join('');
  }
  const markdown = (text, base) => mdBlocks(String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), base);
  // Expanded content: the formatted text, with a switch to the Markdown source (for copying).
  function cardContent(i, key) {
    const raw = ui.open.has('raw:' + key);
    return '<div class="mdview"><div class="mdbar"><span>' + (raw ? 'Markdown source' : 'Content') + '</span>' +
      '<button type="button" class="linkbtn" data-raw="' + esc(key) + '">' + (raw ? 'Show formatted' : 'Show Markdown source') + '</button></div>' +
      (raw ? '<pre>' + esc(i.body || '(empty)') + '</pre>' : '<div class="md">' + (i.body ? markdown(i.body, i.url) : '<p class="mute">(empty)</p>') + '</div>') + '</div>';
  }
  let shownItems = [];
  function skillsFiltered() {
    const k = ui.seg.skills;
    return allItems().filter((i) => (k === 'all' || i.kind === k) && inRepo(i.repo) && match(i.name, i.description, i.path, i.scope, i.model, ...(i.tools || [])));
  }
  function renderSkills() {
    shownItems = skillsFiltered();
    document.querySelector('.copyrow').hidden = !shownItems.length;
    if (!shownItems.length) { $('cat').innerHTML = '<div class="empty">' + (allItems().length ? 'No result for these filters.' : 'No agent or skill found in the repositories followed.') + '</div>'; return; }
    const groups = new Map();
    shownItems.forEach((i, n) => { if (!groups.has(i.repo)) groups.set(i.repo, []); groups.get(i.repo).push([i, n]); });
    $('cat').innerHTML = [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([repo, list]) => {
      const a = list.filter(([i]) => i.kind === 'agent').length;
      list.sort((x, y) => x[0].kind.localeCompare(y[0].kind) || x[0].name.localeCompare(y[0].name));
      return '<section class="skgroup"><header><h2><a href="https://github.com/' + esc(repo) + '" target="_blank" rel="noopener">' + esc(repo.split('/')[1]) + '</a></h2><span class="n">' + [a && plural(a, 'agent'), list.length - a && plural(list.length - a, 'skill')].filter(Boolean).join(' · ') + '</span></header><div class="cards">' +
        list.map(([i, n]) => {
          const br = i.branches || [i.branch];
          const chips = [i.scope, br.length > 1 ? 'branches ' + br.join(', ') + (i.differs ? ' (versions differ)' : '') : 'branch ' + br[0], i.model && 'model ' + i.model, ...(i.tools || []).slice(0, 8)].filter(Boolean);
          const key = 'card:' + i.repo + ':' + i.path, open = ui.open.has(key);
          return '<article class="card' + (open ? ' full' : '') + '" id="c' + n + '" data-key="' + esc(key) + '"><div class="hd"><h3>' + highlight(i.name) + '</h3><span class="pill ' + i.kind + '">' + (i.kind === 'agent' ? 'Agent' : 'Skill') + '</span></div>' +
            '<p class="desc">' + (i.description ? highlight(i.description) : 'No description.') + '</p>' +
            '<div class="chips">' + chips.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div>' + (open ? cardContent(i, key) : '') + '<div class="path">' + esc(i.path) + '</div>' +
            '<div class="row"><a class="lnk" href="' + safeUrl(i.url) + '" target="_blank" rel="noopener">Open on GitHub</a><button type="button" class="lnk" data-more="' + esc(key) + '" aria-expanded="' + open + '">' + (open ? 'Hide content' : 'Show content') + '</button></div></article>';
        }).join('') + '</div></section>';
    }).join('');
  }

  function renderSide() {
    const bad = ui.tab === 'apercu' || ui.tab === 'settings' ? [] : repos().filter((r) => r.ok === false);
    $('side').innerHTML = bad.length ? '<p><b>Not read:</b> ' + bad.map((r) => esc(r.full_name) + ' (' + esc(r.error) + ')').join(', ') + '</p>' : '';
  }

  let statsWidth = 0;
  function renderStats() {
    const el = $('stats');
    statsWidth = el.clientWidth;
    el.innerHTML = StatsView.render(statsData, { repo: ui.repo, width: statsWidth, ago });
  }
  async function loadStats() {
    try {
      const res = await fetch('stats.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const s = await res.json();
      if (!s || !s.repos || (statsData && statsData.generatedAt >= s.generatedAt)) return;
      statsData = s;
      store.set('rm.stats', JSON.stringify(s));
      if (ui.tab === 'stats') renderStats();
    } catch {}
  }

  const VIEWS = { apercu: renderApercu, activite: renderActivite, travaux: renderTravaux, ci: renderCi, skills: renderSkills, sante: renderSante, stats: renderStats, settings: () => {} };
  const TITLES = { apercu: 'Overview', activite: 'Activity', travaux: 'PRs and issues', ci: 'Continuous integration', skills: 'Agents and skills', sante: 'Repository health', stats: 'Statistics', settings: 'Settings' };
  function renderCounts() {
    const all = repos();
    const set = (k, n, cls) => { const el = document.querySelector('[data-count="' + k + '"]'); if (!el) return; el.hidden = !n; el.textContent = n; el.className = 'count ' + (cls || ''); };
    const t = active(todo(all)).filter((a) => a.level !== 'info');
    set('apercu', t.length, t.some((a) => a.level === 'bad') ? 'bad' : t.some((a) => a.level === 'warn') ? 'warn' : 'act');
    set('travaux', all.flatMap((r) => r.issues || []).filter((i) => i.pr && !i.draft).length, 'act');
    set('ci', all.filter((r) => worstCi(r) === 'fail').length, 'bad');
    set('sante', all.filter((r) => !(r.ok === false && r.stars == null)).reduce((n, r) => n + healthScore(r).bad.length, 0), 'warn');
  }
  function render() {
    renderHeader(); renderSeg(); renderCounts();
    $('pageTitle').textContent = TITLES[ui.tab];
    document.title = TITLES[ui.tab] + ' · My repositories';
    document.querySelectorAll('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== ui.tab; });
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.setAttribute('href', hashFor(a.dataset.tab, ui.repo)); // switching section keeps the chosen repository
    });
    VIEWS[ui.tab]();
    renderSide();
    kbdRestore();
    // Icon badge: what still needs you (red CI, PRs to review), minus what you hid for later.
    const need = active(todo(repos())).filter((a) => a.level !== 'info').length;
    if (navigator.setAppBadge) (need ? navigator.setAppBadge(need) : navigator.clearAppBadge()).catch(() => {});
  }

  // ---------- Navigation and interactions ----------
  // Address of a view: "#ci", or "#ci?repo=Remote-Cockpit" when one repository is chosen,
  // so a reload, a bookmark or the Back button brings the same view and the same repository back.
  function hashFor(tab, repo) {
    if (!repo || tab === 'settings') return '#' + tab;
    const short = repo.split('/')[1] || repo;
    const name = repos().filter((r) => r.name.toLowerCase() === short.toLowerCase()).length > 1 ? repo : short;
    return '#' + tab + '?repo=' + encodeURIComponent(name);
  }
  function parseHash() {
    const [tab, query = ''] = location.hash.slice(1).split('?');
    const want = (new URLSearchParams(query).get('repo') || '').toLowerCase();
    const r = want && (repos().find((x) => x.full_name.toLowerCase() === want) || repos().find((x) => x.name.toLowerCase() === want));
    return { tab, repo: r ? r.full_name : '' };
  }
  function route() {
    const h = parseHash();
    const prev = ui.tab;
    ui.tab = VIEWS[h.tab] ? h.tab : 'apercu';
    // Settings has no repository filter: keep the current choice for when you come back.
    if (ui.tab !== 'settings' && h.repo !== ui.repo) { ui.repo = h.repo; resetShown(); }
    if (ui.tab !== prev) kbdKey = '';
    // Fill the form only on arrival, so a background refresh never overwrites what is being typed.
    if (ui.tab === 'settings' && prev !== 'settings') { fillSettings(); $('saved').textContent = ''; }
    render();
  }
  window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
  $('repoSel').addEventListener('change', (e) => { location.hash = hashFor(ui.tab, e.target.value); });
  // In-page links such as "#travaux" keep the chosen repository too.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || !ui.repo) return;
    const h = a.getAttribute('href').slice(1);
    if (!h || h.includes('?') || !VIEWS[h]) return;
    e.preventDefault();
    location.hash = hashFor(h, ui.repo);
  });
  $('q').addEventListener('input', (e) => { ui.q = e.target.value.trim().toLowerCase(); VIEWS[ui.tab](); });
  $('seg').addEventListener('click', (e) => { const b = e.target.closest('[data-seg]'); if (!b) return; ui.seg[ui.tab] = b.dataset.seg; resetShown(); render(); });
  // ---------- Keyboard ----------
  const TAB_KEYS = ['apercu', 'activite', 'travaux', 'ci', 'skills', 'stats', 'sante']; // same order as the menu
  // What j / k move through in each view (only what is visible: the grid table on wide screens, the accordions on phones).
  const ITEMS = {
    apercu: '#alerts > li:not(.more-issues):not(.none), #repos tbody tr, #repos .racc, #repos .repo',
    activite: '#feed .thread, #feed .trow, #feed .feed > li:not(.seen)',
    travaux: '#work .feed > li',
    ci: '#cilist .run',
    skills: '#cat .card',
    sante: '#health .fixrow, #health .hcard:not(:has(.fixrow))',
  };
  let kbdKey = ''; // which item is selected, kept across re-renders when it can be found again
  const itemId = (el) => el.dataset.key || el.querySelector('a[href]')?.getAttribute('href') || el.id || el.textContent.slice(0, 60);
  function kbdItems() {
    const sel = ITEMS[ui.tab];
    return sel ? [...document.querySelectorAll(sel)].filter((el) => el.offsetParent !== null) : [];
  }
  function kbdCurrent(items) { return items.find((el) => el.classList.contains('kbd-sel')) || items.find((el) => itemId(el) === kbdKey); }
  function kbdSelect(el) {
    document.querySelectorAll('.kbd-sel').forEach((x) => x.classList.remove('kbd-sel'));
    if (!el) { kbdKey = ''; return; }
    el.classList.add('kbd-sel');
    kbdKey = itemId(el);
    el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function kbdOpen(el) {
    if (!el) return;
    if (el.tagName === 'DETAILS') { el.open = !el.open; return; }
    // The main action first: "Review" / "See the error" in To do now, then the item's own link.
    const target = el.querySelector('a.lnk.act, a.t, h3 a, th a, td a, a[href]:not([href="#"]), button[data-more]');
    if (target) target.click();
  }
  // After a re-render (a refresh, a filter), put the selection back on the same item if it is still there.
  function kbdRestore() {
    if (!kbdKey) return;
    const el = kbdItems().find((x) => itemId(x) === kbdKey);
    if (el) el.classList.add('kbd-sel');
  }
  function showKeys() { const d = $('keys'); if (!d.open) d.showModal(); }
  $('keysClose').addEventListener('click', () => $('keys').close());
  $('keysBtn').addEventListener('click', showKeys);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const el = document.activeElement;
    const typing = el && (/INPUT|SELECT|TEXTAREA/.test(el.tagName) || el.isContentEditable);
    if (e.key === 'Escape') {
      if (el === $('q')) { $('q').blur(); return; }
      $('toasts').innerHTML = '';
      if (ui.snzOpen) { ui.snzOpen = ''; renderApercu(); }
      kbdSelect(null);
      return;
    }
    if (typing || $('keys').open) return;
    const k = e.key;
    let done = true;
    if (k === '/' && !$('q').hidden) $('q').focus();
    else if (k === '?') showKeys();
    else if (/^[1-7]$/.test(k)) location.hash = hashFor(TAB_KEYS[Number(k) - 1], ui.repo);
    else if (k === 'r') { if (live && !busy) update(); }
    else if (k === 'j' || k === 'k' || k === 'ArrowDown' && kbdKey || k === 'ArrowUp' && kbdKey) {
      const items = kbdItems();
      if (!items.length) return;
      const i = items.indexOf(kbdCurrent(items));
      const down = k === 'j' || k === 'ArrowDown';
      kbdSelect(items[i < 0 ? (down ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + (down ? 1 : -1)))]);
    } else if ((k === 'Enter' || k === 'o') && kbdKey && !/^(A|BUTTON|SUMMARY)$/.test(el?.tagName)) kbdOpen(kbdCurrent(kbdItems()));
    else if (k === 's' && ui.tab === 'apercu') {
      const cur = kbdCurrent(kbdItems());
      const btn = cur && cur.querySelector('[data-snz]');
      if (btn) btn.click(); else done = false;
    } else if (k === 'f') {
      // Focus on the selected item's repository, or back to all of them.
      const cur = kbdCurrent(kbdItems());
      const links = cur ? [...cur.querySelectorAll('a[href]'), ...(cur.closest('.drawer, .hcard')?.querySelectorAll('header a[href]') || [])].map((a) => a.href) : [];
      const r = cur && repos().find((x) => (cur.dataset.key || '').startsWith(x.full_name + '|') || links.some((h) => h === x.url || h.startsWith(x.url + '/')));
      location.hash = hashFor(ui.tab, ui.repo ? '' : r ? r.full_name : '');
    } else done = false;
    if (done) e.preventDefault();
  });
  $('feed').addEventListener('change', (e) => {
    const f = e.target.closest('[data-af]');
    if (!f) return;
    ui.af[f.dataset.af] = f.type === 'checkbox' ? f.checked : f.value;
    store.set('rm.actfilters', JSON.stringify(ui.af)); resetShown(); renderActivite();
  });
  for (const id of ['repos', 'health']) $(id).addEventListener('toggle', (e) => { const k = e.target.dataset && e.target.dataset.key; if (!k) return; if (e.target.open) ui.open.add(k); else ui.open.delete(k); }, true);
  $('feed').addEventListener('toggle', (e) => { if (e.target.classList.contains('legend')) store.set('rm.legend', e.target.open ? 'open' : null); }, true);
  document.querySelector('main').addEventListener('click', (e) => {
    const how = e.target.closest('[data-how]');
    if (how) { const a = shownAlerts[Number(how.dataset.ai)]; if (a) { snooze(a, how.dataset.how); ui.snzOpen = ''; render(); } return; }
    const sz = e.target.closest('[data-snz]');
    if (sz) { const a = shownAlerts[Number(sz.dataset.snz)]; const k = a ? alertKey(a) : ''; ui.snzOpen = ui.snzOpen === k ? '' : k; renderApercu(); if (ui.snzOpen) $('alerts').querySelector('[data-how]')?.focus(); return; }
    const wk = e.target.closest('[data-wake]');
    if (wk) { const a = shownAlerts[Number(wk.dataset.wake)]; if (a) { delete snoozes[alertKey(a)]; saveSnoozes(); render(); } return; }
    if (e.target.closest('[data-showslept]')) { ui.showSlept = !ui.showSlept; renderApercu(); return; }
    if (e.target.closest('[data-allalerts]')) { ui.allAlerts = !ui.allAlerts; renderApercu(); return; }
    if (e.target.closest('[data-afreset]')) { ui.af = { ...AF0 }; store.set('rm.actfilters', null); resetShown(); renderActivite(); return; }
    const ex = e.target.closest('[data-expand]');
    if (ex) { const k = ex.dataset.expand; if (ui.open.has(k)) ui.open.delete(k); else ui.open.add(k); renderActivite(); $('feed').querySelector('[data-expand="' + CSS.escape(k) + '"]')?.focus({ preventScroll: true }); return; }
    const co = e.target.closest('[data-ciopen]');
    if (co) { const k = co.dataset.ciopen; if (ui.open.has(k)) ui.open.delete(k); else ui.open.add(k); renderCi(); $('cilist').querySelector('[data-ciopen="' + CSS.escape(k) + '"]')?.focus({ preventScroll: true }); return; }
    const sm = e.target.closest('[data-showmore]');
    if (sm) { const k = sm.dataset.showmore; ui.shown[k] += k === 'feed' ? 150 : 30; renderActivite(); return; }
    const lay = e.target.closest('[data-layout]');
    if (lay) { ui.layout = lay.dataset.layout; store.set('rm.layout', ui.layout); renderApercu(); return; }
    const k = e.target.closest('[data-seg-go]');
    if (k) ui.seg.travaux = k.dataset.segGo;
    const f = e.target.closest('[data-focus]');
    if (f) { const h = hashFor(f.dataset.go, f.dataset.focus); if (location.hash === h) { render(); window.scrollTo(0, 0); } else location.hash = h; return; }
    // Show / hide a card's content, or switch it between formatted and Markdown source. Kept across refreshes.
    const tg = e.target.closest('[data-more], [data-raw]');
    if (!tg) return;
    const ok = tg.dataset.more ? tg.dataset.more : 'raw:' + tg.dataset.raw;
    if (ui.open.has(ok)) ui.open.delete(ok); else ui.open.add(ok);
    const id = tg.closest('.card')?.id;
    renderSkills();
    if (id) $(id)?.querySelector(tg.dataset.more ? '[data-more]' : '[data-raw]')?.focus();
  });
  async function copy(btn, text) {
    const label = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; } catch { btn.textContent = 'Copy refused'; }
    setTimeout(() => { btn.textContent = label; }, 1600);
  }
  $('cpJson').addEventListener('click', (e) => copy(e.currentTarget, JSON.stringify(skillsFiltered().map(({ body, ...rest }) => rest), null, 2)));
  $('cpMd').addEventListener('click', (e) => copy(e.currentTarget, '| Type | Name | Repository | Description |\n|---|---|---|---|\n' + skillsFiltered().map((i) => '| ' + [i.kind === 'agent' ? 'Agent' : 'Skill', '[' + i.name + '](' + i.url + ')', i.repo, (i.description || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ')].join(' | ') + ' |').join('\n')));

  // ---------- Settings ----------
  function fillSettings() {
    for (const k of ['owner', 'branches', 'every', 'token']) $(k).value = settings[k];
    $('forks').checked = settings.forks; $('archived').checked = settings.archived;
  }
  $('cfgForm').addEventListener('reset', (e) => { e.preventDefault(); fillSettings(); $('saved').textContent = ''; });
  $('cfgForm').addEventListener('input', () => { $('saved').textContent = ''; });
  $('cfgForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const ownerChanged = $('owner').value.trim().toLowerCase() !== String(settings.owner).toLowerCase();
    Object.assign(settings, { owner: $('owner').value.trim(), branches: $('branches').value.trim(), every: $('every').value, forks: $('forks').checked, archived: $('archived').checked, token: $('token').value.trim() });
    store.set('rm.token', settings.token || null);
    const { token, ...rest } = settings;
    store.set('rm.settings', JSON.stringify(rest));
    if (ownerChanged) { state = { repos: [], events: [] }; ui.repo = ''; render(); }
    schedule();
    $('saved').textContent = live ? 'Saved. Updating…' : 'Saved.';
    if (live) update();
  });
  // Clearing removes the token and the settings too, so it takes a second tap within a few seconds.
  let clearArmed = 0;
  $('clear').addEventListener('click', () => {
    const b = $('clear');
    if (!clearArmed) {
      b.textContent = 'Tap again: token and settings go too'; b.classList.add('danger');
      clearArmed = setTimeout(() => { clearArmed = 0; b.textContent = 'Clear local data'; b.classList.remove('danger'); }, 5000);
      return;
    }
    clearTimeout(clearArmed);
    for (const k of ['rm.state', 'rm.etags', 'rm.token', 'rm.settings', 'rm.stats']) store.set(k, null);
    location.reload();
  });

  // ---------- What changed with the last update (short messages in a corner) ----------
  // Compares two readings: CI turning red or green again on a followed branch, new PRs and issues, PRs that went away.
  function changesBetween(before, after) {
    const out = [];
    const old = new Map((before.repos || []).map((r) => [r.full_name, r]));
    const branchStates = (r) => new Map((Monitor.ciByBranch(r, r.runs, extraBranches()) || []).filter((g) => !g.pr).map((g) => [g.branch, g]));
    for (const r of after.repos || []) {
      const o = old.get(r.full_name);
      if (!o || o.stars == null || r.ok === false) continue; // new or unread repository: nothing to compare with
      const was = branchStates(o);
      for (const [b, g] of branchStates(r)) {
        const p = was.get(b);
        if (!p) continue;
        if (g.state === 'fail' && p.state !== 'fail') out.push({ level: 'bad', text: 'CI failing on ' + b, repo: r.name, url: (g.failing[0] || g.runs[0] || {}).url });
        else if (g.state === 'ok' && p.state === 'fail') out.push({ level: 'ok', text: 'CI green again on ' + b, repo: r.name, url: (g.runs[0] || {}).url });
      }
      if (!o.issues || !r.issues) continue;
      const had = new Set(o.issues.map((i) => i.number)), has = new Set(r.issues.map((i) => i.number));
      for (const i of r.issues) if (!had.has(i.number)) out.push({ level: i.pr ? 'act' : 'info', text: (i.pr ? (i.draft ? 'New draft PR #' : 'New PR #') : 'New issue #') + i.number, detail: i.title, repo: r.name, url: i.url });
      for (const i of o.issues) if (!has.has(i.number)) out.push({ level: 'ok', text: (i.pr ? 'PR #' + i.number + ' merged or closed' : 'Issue #' + i.number + ' closed'), detail: i.title, repo: r.name, url: i.url });
    }
    const rank = { bad: 0, act: 1, ok: 2, info: 3 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }
  const TOAST_MS = 10000;
  function showChanges(list) {
    const box = $('toasts');
    if (!list.length) return;
    const MAX = 4;
    const html = list.slice(0, MAX).map((c) => '<div class="toast ' + c.level + '"><span class="lamp ' + c.level + '" aria-hidden="true"></span>' +
      '<a href="' + safeUrl(c.url) + '" target="_blank" rel="noopener"><b>' + esc(c.text) + '</b><small>' + esc(c.repo) + (c.detail ? ' · ' + esc(c.detail.replace(/^\[In-app report\]\s*/, '')) : '') + '</small></a>' +
      '<button type="button" class="x" aria-label="Close">×</button></div>').join('') +
      (list.length > MAX ? '<div class="toast info"><span class="lamp info" aria-hidden="true"></span><a href="#activite"><b>+ ' + plural(list.length - MAX, 'other change') + '</b><small>See Activity</small></a><button type="button" class="x" aria-label="Close">×</button></div>' : '');
    box.insertAdjacentHTML('afterbegin', html);
    // Keep at most 6 on screen; each leaves by itself unless the pointer is on the stack.
    [...box.children].slice(6).forEach((t) => t.remove());
    [...box.children].forEach((t) => { if (!t.dataset.t) t.dataset.t = String(Date.now() + TOAST_MS); });
  }
  setInterval(() => {
    const box = $('toasts');
    if (box.matches(':hover') || box.contains(document.activeElement)) return;
    for (const t of [...box.children]) if (Number(t.dataset.t) < Date.now()) t.remove();
  }, 1000);
  $('toasts').addEventListener('click', (e) => {
    const t = e.target.closest('.toast');
    if (t && (e.target.closest('.x') || e.target.closest('a'))) t.remove();
  });

  // ---------- GitHub API ----------
  function setStatus(t, err) { $('status').textContent = t; $('status').className = 'status' + (err ? ' err' : ''); }
  let etags = {};
  try { etags = JSON.parse(store.get('rm.etags') || '{}'); } catch {}
  let stopFlag = false;
  function makeApi(token) {
    const rate = {};
    let calls = 0;
    async function call(path, accept) {
      if (stopFlag) throw Object.assign(new Error('Update stopped.'), { status: -1, fatal: true });
      const key = (accept.includes('raw') ? 'r:' : 'j:') + path, cached = etags[key];
      const headers = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (cached) headers['If-None-Match'] = cached.e;
      let res;
      try { res = await fetch('https://api.github.com' + path, { headers, cache: 'no-store' }); }
      catch { throw Object.assign(new Error('Cannot connect to api.github.com.'), { status: 0, fatal: true }); }
      calls++;
      const rem = res.headers.get('x-ratelimit-remaining');
      if (rem != null) Object.assign(rate, { remaining: Number(rem), limit: Number(res.headers.get('x-ratelimit-limit')), reset: Number(res.headers.get('x-ratelimit-reset')) * 1000 });
      if (res.status === 304 && cached) return cached.b;
      if (res.ok) {
        const body = accept.includes('raw') ? await res.text() : await res.json();
        const e = res.headers.get('etag');
        if (e && JSON.stringify(body).length < 200000) etags[key] = { e, b: body };
        return body;
      }
      if ((res.status === 403 || res.status === 429) && rate.remaining === 0) {
        throw Object.assign(new Error('GitHub quota used up (' + rate.limit + ' requests/hour), resumes at ' + new Date(rate.reset).toLocaleTimeString('en-GB', { timeStyle: 'short' }) + '. A token in Settings raises the limit.'), { status: 429, fatal: true });
      }
      if (res.status === 401) throw Object.assign(new Error('GitHub refused the token: fix or remove it in Settings.'), { status: 401, fatal: true });
      if (res.status === 404 && /^\/users\/[^/]+$/.test(path)) throw Object.assign(new Error('GitHub account “' + path.split('/')[2] + '” not found.'), { status: 404, fatal: true });
      throw Object.assign(new Error('GitHub answered ' + res.status), { status: res.status });
    }
    return { json: (p) => call(p, 'application/vnd.github+json'), raw: (p) => call(p, 'application/vnd.github.raw'), rate, calls: () => calls };
  }

  function persist() {
    if (store.set('rm.state', JSON.stringify(state))) {
      if (!store.set('rm.etags', JSON.stringify(etags))) { etags = {}; store.set('rm.etags', null); }
    } else {
      // Storage full: drop the request cache and file bodies, keep the dashboard.
      etags = {}; store.set('rm.etags', null);
      const slim = { ...state, repos: state.repos.map((r) => ({ ...r, items: (r.items || []).map((i) => ({ ...i, body: '' })) })) };
      store.set('rm.state', JSON.stringify(slim));
    }
  }

  let busy = false, live = false, timer = 0;
  async function update() {
    if (busy || !live) return;
    const owner = settings.owner;
    if (!owner) { setStatus('Enter a GitHub account in Settings.', true); return; }
    busy = true; stopFlag = false; $('go').disabled = true; $('stop').hidden = false; $('prog').style.width = '4%';
    const api = makeApi(settings.token);
    const prev = new Map((state.owner && state.owner.toLowerCase() === owner.toLowerCase() ? state.repos : []).map((r) => [r.full_name, r]));
    try {
      setStatus('Reading public repositories…');
      let type = state.owner && state.owner.toLowerCase() === owner.toLowerCase() ? state.ownerType : null;
      if (!type) type = (await api.json('/users/' + encodeURIComponent(owner))).type;
      const o = encodeURIComponent(owner);
      const listPath = type === 'Organization' ? '/orgs/' + o + '/repos?type=public&per_page=100' : '/users/' + o + '/repos?type=owner&sort=pushed&per_page=100';
      let metas = [];
      for (let page = 1; page < 20; page++) {
        const batch = await api.json(listPath + '&page=' + page);
        metas.push(...batch);
        if (batch.length < 100) break;
      }
      metas = metas.filter((r) => !r.private && r.visibility !== 'private' && (settings.forks || !r.fork) && (settings.archived || !r.archived));
      const names = new Set(metas.map((r) => r.full_name));
      let events = state.events || [];
      try {
        const raw = await api.json((type === 'Organization' ? '/orgs/' : '/users/') + o + '/events' + (type === 'Organization' ? '' : '/public') + '?per_page=100');
        events = raw.filter((e) => e.repo && names.has(e.repo.name)).map(Monitor.describeEvent);
      } catch (e) { if (e.fatal) throw e; }
      const branches = settings.branches.split(',').map((s) => s.trim()).filter(Boolean);
      let done = 0;
      const now = Date.now();
      const details = await RepoScan.pool(metas, 3, async (m) => {
        let d;
        try { d = { ...(await Monitor.repoDetail(api, m, prev.get(m.full_name), { branches, now, authed: !!settings.token })), ok: true }; }
        catch (e) {
          if (e.fatal) throw e;
          d = { ...(prev.get(m.full_name) || Monitor.pickRepo(m)), ok: false, error: e.message };
        }
        done++;
        $('prog').style.width = (4 + (96 * done) / metas.length) + '%';
        setStatus('Repositories read: ' + done + ' / ' + metas.length);
        return d;
      });
      // Compare with what was on screen (this session's last update, or the last reading saved on this device), not with the bundled snapshot.
      const before = (source === 'live' || source === 'local') && state.owner && state.owner.toLowerCase() === owner.toLowerCase() ? state : null;
      state = { owner, ownerType: type, scannedAt: new Date().toISOString(), repos: details, events, rate: { ...api.rate } };
      if (before) showChanges(changesBetween(before, state));
      source = 'live';
      persist();
      pruneSnoozes();
      $('prog').style.width = '100%';
      lastCalls = api.calls();
      setStatus('');
      render();
      loadStats();
    } catch (err) {
      setStatus(err.message, true);
      if (api.rate.remaining != null) { state.rate = { ...api.rate }; renderHeader(); }
    } finally {
      busy = false; $('go').disabled = !live; $('stop').hidden = true;
      setTimeout(() => { $('prog').style.width = '0'; }, 800);
    }
  }
  function schedule() {
    clearInterval(timer);
    const every = Number(settings.every);
    if (live && every > 0) timer = setInterval(() => { if (!document.hidden) update(); }, every * MIN);
  }
  $('go').addEventListener('click', update);
  $('stop').addEventListener('click', () => { stopFlag = true; });
  document.addEventListener('visibilitychange', () => {
    const every = Number(settings.every);
    if (live && !document.hidden && every > 0 && Date.now() - Date.parse(state.scannedAt || 0) > every * MIN) update();
  });
  setInterval(() => { if (!document.hidden) renderHeader(); }, MIN); // keep "… ago" current

  // ---------- Offline copy (for viewers that block the network, e.g. claude.ai) ----------
  async function standalone() {
    const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.text(); });
    let html = await get('index.html');
    // The copy inlines its scripts, which the page's CSP (script-src 'self') would block.
    html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '');
    for (const f of ['core.js', 'monitor.js', 'stats.js', 'app.js']) {
      const code = (await get(f)).replace(/<\/script/gi, '<\\/script');
      html = html.replace(new RegExp('<script src="' + f.replace('.', '\\.') + '(\\?[^"]*)?"><\\/script>'), () => '<script>' + code + '<\/script>');
    }
    html = html.replace(/<script src="snapshot\.js(\?[^"]*)?"><\/script>/, () => '<script>window.SNAPSHOT = ' + JSON.stringify(state).replace(/</g, '\\u003c') + ';window.STATS = ' + JSON.stringify(statsData).replace(/</g, '\\u003c') + ';<\/script>');
    const css = await get('app.css');
    return html.replace(/<link rel="stylesheet" href="app\.css(\?[^"]*)?">/, () => '<style>' + css + '</style>');
  }
  async function offerDownload() {
    const dl = await (window.claude?.use?.('downloads') ?? null);
    if (!dl) return;
    $('dl').hidden = false;
    $('dl').addEventListener('click', async (e) => {
      const b = e.currentTarget, label = b.textContent;
      try { await dl.save({ filename: 'repo-monitor.html', data: await standalone() }); b.textContent = 'Downloaded'; }
      catch { b.textContent = 'Download cancelled'; }
      setTimeout(() => { b.textContent = label; }, 2000);
    });
  }

  // ---------- Start ----------
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !/claude|anthropic/.test(location.hostname)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const standaloneMode = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (standaloneMode) document.documentElement.style.setProperty('--st', '1');
  if (!standaloneMode && /iPhone|iPad|iPod/.test(navigator.userAgent) && location.protocol === 'https:') $('install').hidden = false;

  StatsView.attach($('stats'));
  window.addEventListener('resize', () => {
    clearTimeout(renderStats.t);
    renderStats.t = setTimeout(() => { if (ui.tab === 'stats' && $('stats').clientWidth !== statsWidth) renderStats(); }, 150);
  });
  route();
  loadStats();
  setTimeout(markSeen, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) markSeen(); });
  (async () => {
    try { const r = await fetch('https://api.github.com/rate_limit', { cache: 'no-store' }); live = r.ok || r.status === 403 || r.status === 429; }
    catch { live = false; }
    $('go').disabled = !live; $('go').hidden = !live;
    if (live) {
      const every = Number(settings.every);
      if (source !== 'live' || !every || Date.now() - Date.parse(state.scannedAt || 0) > 2 * MIN) update();
      schedule();
    } else { $('banner').hidden = false; offerDownload(); }
  })();
}
