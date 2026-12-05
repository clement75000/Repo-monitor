/* Repository monitoring: fetches and normalises what the dashboard shows.
   Shared by app.js (browser) and scan.mjs (Node). Depends on core.js (RepoScan). */
(function (root) {
  'use strict';

  const MIN = 60 * 1000;
  const enc = encodeURIComponent;

  function pickRepo(r) {
    return {
      full_name: r.full_name, name: r.name, owner: r.owner && r.owner.login, url: r.html_url,
      description: r.description || '', language: r.language || '', topics: r.topics || [],
      stars: r.stargazers_count || 0, forks: r.forks_count || 0, watchers: r.subscribers_count || r.watchers_count || 0,
      open_issues_total: r.open_issues_count || 0, default_branch: r.default_branch,
      pushed_at: r.pushed_at, updated_at: r.updated_at, created_at: r.created_at,
      fork: !!r.fork, archived: !!r.archived, private: !!r.private, size: r.size || 0,
      license: r.license && r.license.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : '',
      homepage: r.homepage || '',
    };
  }

  function pickIssue(i, repo) {
    return {
      repo, number: i.number, title: i.title, url: i.html_url, user: i.user && i.user.login,
      created_at: i.created_at, updated_at: i.updated_at, comments: i.comments || 0,
      labels: (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).filter(Boolean),
      pr: !!i.pull_request, draft: !!i.draft,
    };
  }

  function pickRun(w, repo) {
    return {
      repo, id: w.id, name: w.name || (w.path || '').split('/').pop() || 'Workflow', title: w.display_title || '',
      url: w.html_url, branch: w.head_branch, event: w.event, status: w.status, conclusion: w.conclusion,
      created_at: w.created_at, updated_at: w.updated_at, run_started_at: w.run_started_at || w.created_at,
      sha: (w.head_sha || '').slice(0, 7), actor: w.actor && w.actor.login,
    };
  }

  /** CI state of a repository: latest run per workflow on the default branch. */
  function ciState(repo, runs) {
    if (!runs) return { state: 'unknown', label: 'CI inconnue' };
    if (!runs.length) return { state: 'none', label: 'Pas de CI', runs: [] };
    // Latest run of each workflow triggered by pushes, schedules or by hand (not by PRs),
    // on the default branch when it has one, else on whichever branch ran last.
    const base = runs.filter((r) => r.event !== 'pull_request' && r.event !== 'pull_request_target');
    const latest = new Map();
    for (const r of base.filter((x) => x.branch === repo.default_branch)) if (!latest.has(r.name)) latest.set(r.name, r);
    for (const r of base) if (!latest.has(r.name)) latest.set(r.name, r);
    const list = [...latest.values()];
    if (!list.length) return { state: 'none', label: 'CI seulement sur les PR', runs: [] };
    if (list.some((r) => r.status !== 'completed')) return { state: 'running', label: 'CI en cours', runs: list };
    const bad = list.filter((r) => ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion));
    if (bad.length) return { state: 'fail', label: 'CI en échec', runs: list, failing: bad };
    if (list.some((r) => r.conclusion === 'cancelled')) return { state: 'warn', label: 'CI annulée', runs: list };
    return { state: 'ok', label: 'CI OK', runs: list };
  }

  const ACTIONS = { opened: 'ouverte', closed: 'fermée', reopened: 'rouverte', labeled: 'étiquetée', unlabeled: 'désétiquetée', assigned: 'assignée', unassigned: 'désassignée', edited: 'modifiée', synchronize: 'mise à jour', ready_for_review: 'prête pour revue', converted_to_draft: 'repassée en brouillon' };

  /** One line per public event, in French. */
  function describeEvent(e) {
    const p = e.payload || {};
    const repo = e.repo && e.repo.name;
    const base = { id: e.id, type: e.type, repo, actor: e.actor && (e.actor.display_login || e.actor.login), at: e.created_at, url: 'https://github.com/' + repo, detail: '' };
    const ref = (p.ref || '').replace(/^refs\/(heads|tags)\//, '');
    switch (e.type) {
      case 'PushEvent': {
        const commits = p.commits || [];
        const n = p.size || p.distinct_size || commits.length;
        return { ...base, kind: 'push', text: n ? n + ' commit' + (n > 1 ? 's' : '') + ' poussé' + (n > 1 ? 's' : '') + ' sur ' + ref : 'Push sur ' + ref,
          detail: commits.slice(-3).reverse().map((c) => (c.message || '').split('\n')[0]).join(' · '),
          url: p.before && p.head && !/^0+$/.test(p.before) ? 'https://github.com/' + repo + '/compare/' + p.before.slice(0, 12) + '...' + p.head.slice(0, 12) : p.head ? 'https://github.com/' + repo + '/commit/' + p.head : base.url + '/commits/' + ref };
      }
      case 'PullRequestEvent': {
        const pr = p.pull_request || {};
        const merged = p.action === 'merged' || (p.action === 'closed' && pr.merged);
        const act = merged ? 'fusionnée' : ACTIONS[p.action] || p.action;
        const n = pr.number || p.number;
        const head = pr.head && pr.head.ref, into = pr.base && pr.base.ref;
        return { ...base, kind: merged ? 'merge' : 'pr', number: n, text: 'PR #' + n + ' ' + act + (p.action === 'labeled' && p.label ? ' « ' + p.label.name + ' »' : ''),
          detail: pr.title || (head ? head + (into ? ' → ' + into : '') : ''), url: pr.html_url || 'https://github.com/' + repo + '/pull/' + n };
      }
      case 'PullRequestReviewEvent': {
        const pr = p.pull_request || {};
        return { ...base, kind: 'pr', text: 'Revue sur la PR #' + pr.number, detail: pr.title || '', url: (p.review && p.review.html_url) || pr.html_url || base.url };
      }
      case 'PullRequestReviewCommentEvent':
      case 'IssueCommentEvent': {
        const it = p.issue || p.pull_request || {};
        return { ...base, kind: 'comment', text: 'Commentaire sur #' + it.number, detail: it.title || '', url: (p.comment && p.comment.html_url) || it.html_url || base.url };
      }
      case 'IssuesEvent': {
        const it = p.issue || {};
        const act = ACTIONS[p.action] || p.action;
        return { ...base, kind: 'issue', number: it.number, text: 'Issue #' + it.number + ' ' + act + (p.action === 'labeled' && p.label ? ' « ' + p.label.name + ' »' : ''), detail: it.title || '', url: it.html_url || 'https://github.com/' + repo + '/issues/' + it.number };
      }
      case 'CreateEvent':
        return { ...base, kind: 'branch', text: p.ref_type === 'repository' ? 'Dépôt créé' : (p.ref_type === 'tag' ? 'Tag ' : 'Branche ') + ref + ' créée', url: base.url };
      case 'DeleteEvent':
        return { ...base, kind: 'branch', text: (p.ref_type === 'tag' ? 'Tag ' : 'Branche ') + ref + ' supprimée' };
      case 'ReleaseEvent': {
        const rel = p.release || {};
        return { ...base, kind: 'release', text: 'Version ' + (rel.tag_name || '') + ' publiée', detail: rel.name || '', url: rel.html_url || base.url + '/releases' };
      }
      case 'WatchEvent':
        return { ...base, kind: 'star', text: 'Nouvelle étoile' };
      case 'ForkEvent':
        return { ...base, kind: 'star', text: 'Dépôt forké', detail: (p.forkee && p.forkee.full_name) || '', url: (p.forkee && p.forkee.html_url) || base.url };
      case 'PublicEvent':
        return { ...base, kind: 'branch', text: 'Dépôt rendu public' };
      default:
        return { ...base, kind: 'other', text: e.type.replace(/Event$/, '') };
    }
  }

  /**
   * Details of one repository, re-using the previous result whenever GitHub has nothing new,
   * so that a quiet repository costs no request at all.
   *   prev: the previous detail for this repo (or undefined)
   *   opts: { branches: string[], now: number }
   */
  async function repoDetail(api, meta, prev, opts) {
    const repo = pickRepo(meta);
    const now = opts.now || Date.now();
    const out = { ...repo, fetched: { ...(prev && prev.fetched) }, errors: [] };
    const pushedSame = prev && prev.pushed_at === repo.pushed_at;
    const base = '/repos/' + enc(repo.owner) + '/' + enc(repo.name);
    const branches = [repo.default_branch, ...(opts.branches || []).filter((b) => b && b !== repo.default_branch)];

    // Agents and skills only change with a push (or a change of branches to read).
    const branchKey = branches.join(',');
    if (pushedSame && prev.items && prev.branchKey === branchKey) out.items = prev.items;
    else if (repo.size === 0) out.items = [];
    else {
      try { out.items = await root.RepoScan.scanRepo(api, repo.owner, repo.name, branches); out.fetched.items = now; }
      catch (e) { if (e.fatal) throw e; out.items = (prev && prev.items) || []; out.errors.push('agents et skills : ' + e.message); }
    }
    out.branchKey = branchKey;

    // Open issues and pull requests (one call returns both).
    const issuesFresh = prev && prev.issues && prev.open_issues_total === repo.open_issues_total && now - (prev.fetched.issues || 0) < 60 * MIN;
    if (issuesFresh) out.issues = prev.issues;
    else if (repo.open_issues_total === 0) { out.issues = []; out.fetched.issues = now; }
    else {
      try {
        const list = await api.json(base + '/issues?state=open&per_page=100&sort=updated');
        out.issues = list.map((i) => pickIssue(i, repo.full_name)); out.fetched.issues = now;
      } catch (e) { if (e.fatal) throw e; out.issues = (prev && prev.issues) || []; out.errors.push('issues : ' + e.message); }
    }

    // GitHub Actions: runs follow pushes and PRs; refresh while something is running.
    const running = prev && prev.runs && prev.runs.some((r) => r.status !== 'completed');
    const runsFresh = pushedSame && prev.runs && !running && now - (prev.fetched.runs || 0) < 30 * MIN;
    if (runsFresh) out.runs = prev.runs;
    else if (repo.archived && prev && prev.runs) out.runs = prev.runs;
    else {
      try {
        const res = await api.json(base + '/actions/runs?per_page=20');
        out.runs = (res.workflow_runs || []).map((w) => pickRun(w, repo.full_name)); out.fetched.runs = now;
      } catch (e) {
        if (e.fatal) throw e;
        out.runs = (prev && prev.runs) || (e.status === 404 ? [] : null);
        if (e.status !== 404) out.errors.push('CI : ' + e.message);
      }
    }
    out.ci = ciState(repo, out.runs);
    return out;
  }

  const BAD = ['failure', 'timed_out', 'startup_failure'];
  const isPR = (r) => r.event === 'pull_request' || r.event === 'pull_request_target';
  function runsState(list) {
    if (!list.length) return 'none';
    if (list.some((r) => r.status !== 'completed')) return 'running';
    if (list.some((r) => BAD.includes(r.conclusion))) return 'fail';
    if (list.some((r) => r.conclusion === 'cancelled')) return 'warn';
    return 'ok';
  }

  /**
   * CI state per branch: the default branch, the extra branches asked for (and dev/develop
   * when they have runs), then one group for the runs of open pull requests.
   * Each group: { branch, pr, state, runs (latest per workflow), failing, count }.
   */
  const rankBranch = (b) => ({ main: 0, master: 0, dev: 1, develop: 1 }[b] ?? 2);
  function ciByBranch(repo, runs, extra) {
    if (!runs) return null;
    // 'dynamic' runs are GitHub's own jobs (Dependabot updates, CodeQL setup), not the project's CI.
    const pushes = runs.filter((r) => !isPR(r) && r.event !== 'dynamic');
    const seen = new Set(pushes.map((r) => r.branch));
    const wanted = [repo.default_branch, ...(extra || []), ...['main', 'master', 'dev', 'develop'].filter((b) => seen.has(b))]
      .filter((b, i, a) => b && a.indexOf(b) === i)
      .sort((x, y) => rankBranch(x) - rankBranch(y));
    const out = wanted.map((b) => {
      const latest = new Map();
      for (const r of pushes) if (r.branch === b && !latest.has(r.name)) latest.set(r.name, r);
      const list = [...latest.values()];
      return { branch: b, pr: false, state: runsState(list), runs: list, failing: list.filter((r) => BAD.includes(r.conclusion)) };
    });
    const openPRs = (repo.issues || []).filter((i) => i.pr).length;
    if (openPRs) {
      const latest = new Map();
      for (const r of runs.filter(isPR)) { const k = r.branch + '\u0000' + r.name; if (!latest.has(k)) latest.set(k, r); }
      const list = [...latest.values()];
      if (list.length) out.push({ branch: 'PR', pr: true, state: runsState(list), runs: list, failing: list.filter((r) => BAD.includes(r.conclusion)), count: new Set(list.map((r) => r.branch)).size });
    }
    return out;
  }

  /**
   * What needs the owner, most urgent first: red CI on a tracked branch, pull requests
   * waiting for review (whatever their age), red CI on a PR, new issues, quiet repos.
   * level: bad | warn | act | info.  opts: { seenAt, branches }
   */
  function alerts(repos, now, opts) {
    const o = opts || {};
    const list = [];
    const day = 24 * 60 * MIN;
    const days = (t) => Math.floor((now - Date.parse(t)) / day);
    for (const r of repos) {
      if (r.ok === false && !r.runs) continue;
      for (const g of ciByBranch(r, r.runs, o.branches) || []) {
        if (!g.failing.length) continue;
        const run = g.failing[0], names = g.failing.map((x) => '« ' + x.name + ' »').join(', ');
        list.push(g.pr
          ? { level: 'warn', repo: r.full_name, text: 'CI en échec sur une PR (branche ' + run.branch + ')', action: 'Voir l’erreur', url: run.url, at: run.updated_at, detail: names }
          : { level: 'bad', repo: r.full_name, text: 'CI en échec sur ' + g.branch, action: 'Voir l’erreur', url: run.url, at: run.updated_at, detail: (g.failing.length > 1 ? 'workflows ' : 'workflow ') + names });
      }
      for (const i of r.issues || []) {
        if (i.pr && !i.draft) {
          const d = days(i.created_at);
          list.push({ level: d >= 7 ? 'bad' : d >= 3 ? 'warn' : 'act', repo: r.full_name, kind: 'pr', number: i.number,
            text: 'PR #' + i.number + ' à relire' + (d >= 1 ? ', ouverte depuis ' + d + ' jour' + (d > 1 ? 's' : '') : ''), action: 'Relire', url: i.url, at: i.created_at, detail: i.title });
        } else if (!i.pr && !(i.labels || []).includes('fixed-on-dev') && (o.seenAt ? i.created_at > o.seenAt : now - Date.parse(i.created_at) < 2 * day)) {
          list.push({ level: 'info', repo: r.full_name, kind: 'issue', number: i.number, text: 'Nouvelle issue #' + i.number, action: 'Ouvrir', url: i.url, at: i.created_at, detail: i.title });
        }
      }
      if (!r.archived && r.pushed_at && now - Date.parse(r.pushed_at) > 90 * day) list.push({ level: 'info', repo: r.full_name, text: 'Aucun push depuis ' + days(r.pushed_at) + ' jours', url: r.url, at: r.pushed_at });
      if (r.errors && r.errors.length) list.push({ level: 'info', repo: r.full_name, text: 'Lecture partielle : ' + r.errors.join(' ; '), url: r.url });
    }
    const rank = { bad: 0, warn: 1, act: 2, info: 3 };
    return list.sort((a, b) => rank[a.level] - rank[b.level] || String(b.at || '').localeCompare(String(a.at || '')));
  }

  /** "Merge pull request #88 from owner/branch" → "Fusion de la PR #88 (branch)". */
  function friendly(text) {
    return String(text || '').replace(/^Merge pull request #(\d+) from [^/\s]+\/(\S+)/, 'Fusion de la PR #$1 ($2)').replace(/^Merge branch '([^']+)'/, 'Fusion de la branche $1');
  }

  /** Events per day over the last `days` days, for one repository's activity strip. */
  function activityStrip(events, repo, days, now) {
    const out = new Array(days).fill(0);
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const t0 = start.getTime() - (days - 1) * 24 * 60 * MIN;
    for (const e of events) {
      if (e.repo !== repo) continue;
      const i = Math.floor((Date.parse(e.at) - t0) / (24 * 60 * MIN));
      if (i >= 0 && i < days) out[i]++;
    }
    return out;
  }

  root.Monitor = { pickRepo, repoDetail, describeEvent, ciState, ciByBranch, alerts, friendly, activityStrip };
})(typeof globalThis !== 'undefined' ? globalThis : this);
