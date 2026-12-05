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
        return { ...base, kind: merged ? 'merge' : 'pr', number: n, branch: head || undefined, text: 'PR #' + n + ' ' + act + (p.action === 'labeled' && p.label ? ' « ' + p.label.name + ' »' : ''),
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
    if (pushedSame && prev.items && prev.branchKey === branchKey && prev.files) { out.items = prev.items; out.files = prev.files; }
    else if (repo.size === 0) { out.items = []; out.files = filesOf([]); }
    else {
      try {
        out.items = await root.RepoScan.scanRepo(api, repo.owner, repo.name, branches, (b, paths) => { if (b === repo.default_branch) out.files = filesOf(paths); });
        out.fetched.items = now;
      }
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

    // Is the default branch protected? Settings don't move pushed_at, so re-read once a day.
    if (prev && typeof prev.protected === 'boolean' && now - (prev.fetched.protection || 0) < 24 * 60 * MIN) out.protected = prev.protected;
    else if (repo.size === 0) out.protected = null;
    else {
      try { out.protected = !!(await api.json(base + '/branches/' + enc(repo.default_branch))).protected; out.fetched.protection = now; }
      catch (e) { if (e.fatal) throw e; out.protected = prev && typeof prev.protected === 'boolean' ? prev.protected : null; }
    }

    // How far the work branch is ahead of the release branch (dev vs main): only changes with a push.
    const pair = releasePair(repo.default_branch, out.runs, opts.branches);
    if (!pair) out.release = null;
    else if (pushedSame && prev.release !== undefined && prev.releaseKey === pair.join('...')) out.release = prev.release;
    else {
      try {
        const c = await api.json(base + '/compare/' + enc(pair[0]) + '...' + enc(pair[1]));
        const prs = [];
        for (const m of c.commits || []) {
          const first = String((m.commit && m.commit.message) || '').split('\n')[0];
          const n = (first.match(/^Merge pull request #(\d+)/) || first.match(/\(#(\d+)\)\s*$/) || [])[1];
          if (n && !prs.includes(Number(n))) prs.push(Number(n));
        }
        const oldest = (c.commits || [])[0];
        out.release = { base: pair[0], head: pair[1], ahead: c.ahead_by || 0, behind: c.behind_by || 0, prs, url: c.html_url || 'https://github.com/' + repo.full_name + '/compare/' + pair[0] + '...' + pair[1],
          since: oldest && oldest.commit && oldest.commit.committer ? oldest.commit.committer.date : null };
      } catch (e) { if (e.fatal) throw e; out.release = e.status === 404 ? null : (prev && prev.release) || null; }
    }
    out.releaseKey = pair ? pair.join('...') : '';
    return out;
  }

  /** Release branch and work branch to compare, or null: main ← dev when the repo uses both. */
  function releasePair(def, runs, extra) {
    const seen = new Set([...(runs || []).map((r) => r.branch), ...(extra || [])]);
    const work = ['dev', 'develop'].find((b) => b === def || seen.has(b));
    if (!work) return null;
    const rel = ['main', 'master'].find((b) => b !== work && (b === def || seen.has(b))) || (def !== work ? def : 'main');
    return rel === work ? null : [rel, work];
  }

  /** What the default branch contains, for the health checks. */
  function filesOf(paths) {
    const has = (re) => paths.some((p) => re.test(p));
    return {
      readme: has(/^readme(\.[a-z]+)?$/i), license: has(/^(licen[cs]e|copying)(\.[a-z]+)?$/i),
      workflows: paths.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(p)).length,
      deps: has(/^\.github\/dependabot\.ya?ml$/i) || has(/^(\.github\/)?renovate\.json5?$/i) || has(/^\.renovaterc(\.json)?$/i),
      contributing: has(/^(\.github\/)?contributing(\.[a-z]+)?$/i), gitignore: has(/^\.gitignore$/),
    };
  }

  /**
   * Health checklist of one repository: each check is { id, label, ok (true / false / null = not read),
   * detail, fix: { label, url } }.
   */
  function health(r, now) {
    const day = 24 * 60 * MIN;
    const f = r.files || null;
    const gh = 'https://github.com/' + r.full_name;
    const groups = (ciByBranch(r, r.runs) || []).filter((g) => !g.pr);
    const failing = groups.flatMap((g) => g.failing);
    const oldFail = failing.filter((x) => now - Date.parse(x.updated_at) > 7 * day);
    const prs = (r.issues || []).filter((i) => i.pr && !i.draft);
    const oldPRs = prs.filter((i) => now - Date.parse(i.created_at) > 7 * day);
    const quiet = (r.issues || []).filter((i) => !i.pr && now - Date.parse(i.updated_at) > 30 * day);
    const plural = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');
    return [
      { id: 'desc', label: 'Description du dépôt', ok: !!r.description, detail: r.description ? '' : 'Une phrase qui dit à quoi sert le dépôt.', fix: { label: 'Ajouter', url: gh } },
      { id: 'readme', label: 'README', ok: f ? f.readme : null, detail: f && !f.readme ? 'Page d’accueil du dépôt : installation, utilisation.' : '', fix: { label: 'Créer', url: gh + '/new/' + r.default_branch + '?filename=README.md' } },
      { id: 'license', label: 'Licence', ok: !!r.license || (f ? f.license : null), detail: !r.license && f && !f.license ? 'Sans licence, personne n’a le droit de réutiliser le code.' : '', fix: { label: 'Choisir', url: gh + '/community/license/new?branch=' + r.default_branch } },
      { id: 'ci', label: 'CI configurée', ok: f ? f.workflows > 0 : r.runs ? r.runs.some((x) => x.event !== 'dynamic') : null, detail: f && !f.workflows ? 'Aucun workflow GitHub Actions pour tester chaque changement.' : '', fix: { label: 'Configurer', url: gh + '/actions/new' } },
      { id: 'protected', label: 'Branche ' + r.default_branch + ' protégée', ok: typeof r.protected === 'boolean' ? r.protected : null, detail: r.protected === false ? 'Rien n’empêche un push direct ou une fusion avec la CI en échec.' : '', fix: { label: 'Protéger', url: gh + '/settings/branches' } },
      { id: 'deps', label: 'Mises à jour des dépendances', ok: f ? f.deps : null, detail: f && !f.deps ? 'Pas de Dependabot ni Renovate : les failles connues restent.' : '', fix: { label: 'Activer', url: gh + '/new/' + r.default_branch + '?filename=.github/dependabot.yml' } },
      { id: 'green', label: 'CI au vert', ok: r.runs ? !failing.length : null, detail: failing.length ? (oldFail.length ? 'En échec depuis plus de 7 jours : ' : 'En échec : ') + failing.map((x) => x.name + ' (' + x.branch + ')').join(', ') : '', fix: failing[0] ? { label: 'Voir l’erreur', url: failing[0].url } : null },
      { id: 'prs', label: 'Aucune PR qui attend', ok: r.issues ? !oldPRs.length : null, detail: oldPRs.length ? plural(oldPRs.length, 'PR') + ' ouverte' + (oldPRs.length > 1 ? 's' : '') + ' depuis plus de 7 jours' : '', fix: oldPRs[0] ? { label: 'Relire', url: oldPRs[0].url } : null },
      { id: 'issues', label: 'Aucune issue oubliée', ok: r.issues ? !quiet.length : null, detail: quiet.length ? plural(quiet.length, 'issue') + ' sans activité depuis 30 jours' : '', fix: quiet[0] ? { label: 'Voir', url: gh + '/issues?q=is%3Aopen+sort%3Aupdated-asc' } : null },
    ];
  }

  /**
   * Group activity by work item: an issue, the PR that fixes it (found from its branch name,
   * e.g. fix/87-…), the merge and the CI runs that followed. Returns
   * [{ key, repo, issue, pr, title, events (newest first), at }] newest first, plus loose events.
   */
  function threads(events, issues) {
    const branchIssue = (b) => { const m = String(b || '').match(/(?:^|\/)(\d+)(?:[-_]|$)/); return m ? Number(m[1]) : null; };
    const branchOf = (e) => e.branch || (String(e.detail || '').match(/^(\S+) → \S+$/) || [])[1] || (String(e.text || '').match(/^Push sur (\S+)/) || [])[1] || null;
    const prKey = new Map(), branchKey = new Map();
    const key = (repo, n) => repo + '#' + n;
    // First pass: PRs tell which issue (if any) they belong to.
    for (const e of events) {
      if ((e.kind === 'pr' || e.kind === 'merge') && e.number) {
        const b = branchOf(e), i = branchIssue(b);
        const k = key(e.repo, i || e.number);
        prKey.set(key(e.repo, e.number), { k, issue: i, pr: e.number });
        if (b) branchKey.set(e.repo + '@' + b, k);
      }
    }
    const map = new Map(), loose = [];
    const titles = new Map((issues || []).map((i) => [key(i.repo, i.number), i]));
    const add = (k, e, extra) => {
      if (!map.has(k)) map.set(k, { key: k, repo: e.repo, issue: null, pr: null, events: [], at: e.at });
      const t = map.get(k);
      t.events.push(e);
      if (String(e.at) > String(t.at)) t.at = e.at;
      if (extra) { if (extra.issue && !t.issue) t.issue = extra.issue; if (extra.pr && !t.pr) t.pr = extra.pr; }
    };
    for (const e of events) {
      let k = null, extra = null;
      const num = e.number || Number((String(e.text).match(/#(\d+)/) || [])[1]) || null;
      if (e.kind === 'issue' && num) { k = key(e.repo, num); extra = { issue: num }; }
      else if ((e.kind === 'pr' || e.kind === 'merge') && num) { const p = prKey.get(key(e.repo, num)); k = p.k; extra = p; }
      else if (e.kind === 'comment' && num) { const p = prKey.get(key(e.repo, num)); k = p ? p.k : key(e.repo, num); }
      else if (e.kind === 'run') {
        const m = String(e.detail || '').match(/^Fusion de la PR #(\d+)/);
        if (m) { const p = prKey.get(key(e.repo, Number(m[1]))); k = p ? p.k : key(e.repo, Number(m[1])); extra = p || { pr: Number(m[1]) }; }
        else { const b = e.branch; k = branchKey.get(e.repo + '@' + b) || (branchIssue(b) ? key(e.repo, branchIssue(b)) : null); }
      } else if (e.kind === 'push' || e.kind === 'branch') {
        const b = branchOf(e) || (String(e.text).match(/^Branche (\S+) (créée|supprimée)/) || [])[1];
        k = (b && (branchKey.get(e.repo + '@' + b) || (branchIssue(b) ? key(e.repo, branchIssue(b)) : null))) || null;
      }
      if (k) add(k, e, extra); else loose.push(e);
    }
    const list = [...map.values()].map((t) => {
      const n = Number(t.key.split('#')[1]);
      const known = titles.get(t.key);
      const titled = t.events.find((e) => (e.kind === 'issue' || e.kind === 'pr' || e.kind === 'merge') && e.detail && !/ → /.test(e.detail));
      if (!t.issue && !t.pr) { if (t.events.some((e) => e.kind === 'issue')) t.issue = n; else t.pr = n; }
      return { ...t, title: (known && known.title) || (titled && titled.detail) || '', open: known ? (known.pr ? 'pr' : 'issue') : null };
    }).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return { list, loose };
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
      if (r.release && r.release.prs.length >= 3) list.push({ level: 'info', repo: r.full_name, kind: 'release', text: 'Une version est peut-être due', action: 'Comparer', url: r.release.url, at: r.release.since, detail: r.release.head + ' a ' + r.release.prs.length + ' PR fusionnées de plus que ' + r.release.base });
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

  root.Monitor = { pickRepo, repoDetail, describeEvent, ciState, ciByBranch, alerts, friendly, activityStrip, health, threads, releasePair };
})(typeof globalThis !== 'undefined' ? globalThis : this);
