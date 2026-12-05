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
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  function ago(ts) {
    const d = (Date.parse(ts) - Date.now()) / 1000;
    if (!isFinite(d)) return '';
    const a = Math.abs(d);
    if (a < 60) return 'à l’instant';
    if (a < 3600) return rtf.format(Math.round(d / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(d / 3600), 'hour');
    if (a < 30 * 86400) return rtf.format(Math.round(d / 86400), 'day');
    if (a < 365 * 86400) return rtf.format(Math.round(d / (30 * 86400)), 'month');
    return rtf.format(Math.round(d / (365 * 86400)), 'year');
  }
  const fullDate = (ts) => new Date(ts).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
  const plural = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');

  // ---------- State ----------
  let state = window.SNAPSHOT && window.SNAPSHOT.repos ? window.SNAPSHOT : { repos: [], events: [] };
  let source = window.SNAPSHOT ? 'snapshot' : 'none';
  try { const s = JSON.parse(store.get('rm.state') || 'null'); if (s && s.repos) { state = s; source = 'local'; } } catch {}
  const settings = { owner: 'clement75000', branches: '', every: '15', token: '', forks: false, archived: false };
  try { Object.assign(settings, JSON.parse(store.get('rm.settings') || '{}')); } catch {}
  settings.token = store.get('rm.token') || '';
  const ui = { tab: 'apercu', repo: '', q: '', seg: { activite: 'subject', travaux: 'pr', ci: 'all', skills: 'all', sante: 'all' }, layout: store.get('rm.layout') || 'grid' };
  // "Nouveau depuis votre dernière visite": the data time the owner last looked at.
  const seenAt = store.get('rm.seen') || '';
  function markSeen() { if (state.scannedAt && state.scannedAt > (store.get('rm.seen') || '')) store.set('rm.seen', state.scannedAt); }
  const extraBranches = () => settings.branches.split(',').map((b) => b.trim()).filter(Boolean);
  const todo = (rs) => Monitor.alerts(rs, Date.now(), { seenAt, branches: extraBranches() });
  const CI_MARK = { ok: '✓', fail: '✗', running: '…', warn: '!', none: '–' };
  const CI_WORD = { ok: 'OK', fail: 'en échec', running: 'en cours', warn: 'annulée', none: 'pas de run récent' };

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
      if (run.status !== 'completed' && run.status) ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, branch: run.branch, at: run.updated_at, text: 'CI « ' + run.name + ' » en cours sur ' + run.branch, detail, url: run.url, actor: run.actor, lamp: 'running' });
      else ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, branch: run.branch, at: run.updated_at, text: 'CI « ' + run.name + ' » ' + (run.conclusion === 'success' ? 'réussie' : run.conclusion === 'failure' ? 'en échec' : run.conclusion === 'cancelled' ? 'annulée' : run.conclusion || 'terminée') + ' sur ' + run.branch, detail, url: run.url, actor: run.actor, lamp: run.conclusion === 'success' ? 'ok' : run.conclusion === 'failure' ? 'bad' : 'warn' });
    }
    return ev.map((e) => (e.detail ? { ...e, detail: Monitor.friendly(e.detail) } : e)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  // ---------- Rendering ----------
  const SEGS = {
    apercu: [],
    activite: [['subject', 'Par sujet'], ['all', 'Tout'], ['push', 'Commits'], ['pr', 'PR'], ['issue', 'Issues'], ['run', 'CI'], ['other', 'Autres']],
    travaux: [['pr', 'Pull requests'], ['issue', 'Issues']],
    ci: [['all', 'Tous'], ['fail', 'En échec']],
    skills: [['all', 'Tous'], ['agent', 'Agents'], ['skill', 'Skills']],
    sante: [['all', 'Tous les points'], ['bad', 'À corriger']],
  };
  function renderSeg() {
    const segs = SEGS[ui.tab];
    $('seg').innerHTML = segs.map(([k, l]) => '<button type="button" data-seg="' + k + '" aria-pressed="' + (ui.seg[ui.tab] === k) + '">' + esc(l) + '</button>').join('');
    $('q').hidden = ui.tab === 'ci' || ui.tab === 'apercu' || ui.tab === 'sante';
  }

  function renderHeader() {
    $('ownerName').textContent = state.owner || settings.owner || '';
    const when = state.scannedAt ? fullDate(state.scannedAt) + ' (' + ago(state.scannedAt) + ')' : '';
    const label = source === 'none' ? 'Aucun relevé pour l’instant.' : source === 'snapshot' ? 'Relevé enregistré dans l’appli, ' + when + '.' : source === 'live' ? 'Mis à jour ' + when + '.' : 'Dernier relevé de cet appareil, ' + when + '.';
    $('meta').textContent = label + (state.rate && state.rate.remaining != null ? ' Quota GitHub : ' + state.rate.remaining + '/' + state.rate.limit + '.' : '');
    const sel = $('repoSel');
    const names = repos().map((r) => r.full_name).sort((a, b) => a.localeCompare(b));
    if (ui.repo && !names.includes(ui.repo)) ui.repo = '';
    sel.innerHTML = '<option value="">Tous les dépôts (' + names.length + ')</option>' + names.map((n) => '<option' + (n === ui.repo ? ' selected' : '') + ' value="' + esc(n) + '">' + esc(n.split('/')[1] || n) + '</option>').join('');
  }

  function ciLine(r) {
    const groups = Monitor.ciByBranch(r, r.runs, extraBranches());
    if (!groups) return '<span class="cib unknown">CI non lue</span>';
    if (!groups.some((g) => g.runs.length)) return '<span class="cib none">Pas de CI</span>';
    return groups.slice().sort((x, y) => (x.runs.length ? 0 : 1) - (y.runs.length ? 0 : 1)).map((g) => {
      const run = g.failing[0] || g.runs[0];
      const label = (g.pr ? (g.count > 1 ? g.count + ' PR' : 'PR') : g.branch) + ' ' + CI_MARK[g.state];
      const title = (g.pr ? 'CI des PR ouvertes' : 'CI de ' + g.branch) + ' : ' + CI_WORD[g.state];
      return run ? '<a class="cib ' + g.state + '" href="' + safeUrl(run.url) + '" target="_blank" rel="noopener" title="' + esc(title) + '">' + esc(label) + '</a>'
        : '<span class="cib none" title="Aucun run récent sur ' + esc(g.branch) + ' parmi les 20 derniers">' + esc(g.branch) + ' : pas testée récemment</span>';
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
    const when = new Date(seenAt).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    if (!ev.length) return '<p class="since">Rien de neuf depuis votre dernière visite (relevé du ' + esc(when) + ').</p>';
    const n = (f) => ev.filter(f).length;
    const commits = ev.filter((e) => e.kind === 'push').reduce((t, e) => t + (Number((e.text.match(/^(\d+) commit/) || [])[1]) || 1), 0);
    const parts = [[n((e) => e.kind === 'merge'), 'PR fusionnée', 'PR fusionnées'], [n((e) => e.kind === 'pr' && / ouverte$/.test(e.text)), 'PR proposée', 'PR proposées'],
      [n((e) => e.kind === 'issue' && / ouverte$/.test(e.text)), 'issue ouverte', 'issues ouvertes'], [n((e) => e.kind === 'issue' && / fermée$/.test(e.text)), 'issue fermée', 'issues fermées'],
      [commits, 'commit', 'commits'], [n((e) => e.kind === 'release'), 'version publiée', 'versions publiées']].filter(([k]) => k > 0);
    return '<p class="since"><b>Depuis votre dernière visite</b> (relevé du ' + esc(when) + ') : ' + (parts.length ? parts.map(([k, one, many]) => k + ' ' + (k > 1 ? many : one)).join(' · ') : ev.length + ' évènement' + (ev.length > 1 ? 's' : '')) +
      ' <a href="#activite">Voir</a></p>';
  }

  const healthOf = (r) => Monitor.health(r, Date.now());
  function healthScore(r) {
    const h = healthOf(r).filter((c) => c.ok !== null);
    return { ok: h.filter((c) => c.ok).length, n: h.length, bad: h.filter((c) => !c.ok) };
  }
  function ciCell(r, names) {
    const g = (Monitor.ciByBranch(r, r.runs, extraBranches()) || []).find((x) => !x.pr && names.includes(x.branch));
    if (!g) return '<td class="mute">—</td>';
    const run = g.failing[0] || g.runs[0];
    const txt = CI_MARK[g.state] + ' ' + (g.state === 'none' ? 'rien de récent' : CI_WORD[g.state]);
    return '<td><' + (run ? 'a href="' + safeUrl(run.url) + '" target="_blank" rel="noopener"' : 'span') + ' class="cib ' + g.state + '">' + esc(txt) + '</' + (run ? 'a' : 'span') + '></td>';
  }
  function releaseText(rel) {
    if (!rel) return '';
    if (!rel.ahead) return rel.head + ' est à jour avec ' + rel.base;
    return rel.head + ' a ' + plural(rel.ahead, 'commit') + ' d’avance sur ' + rel.base + (rel.prs.length ? ', dont ' + plural(rel.prs.length, 'PR fusionnée').replace('PR fusionnées', 'PR fusionnées') : '') + (rel.since ? ' depuis ' + ago(rel.since).replace(/^il y a /, '') : '');
  }
  function renderGrid(rs) {
    const rows = rs.map((r) => {
      if (r.ok === false && r.stars == null) return '<tr><th scope="row"><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></th><td colspan="7" class="mute">Pas encore lu : il le sera à la prochaine mise à jour en ligne.</td></tr>';
      const prs = (r.issues || []).filter((i) => i.pr && !i.draft).length, iss = (r.issues || []).filter((i) => !i.pr).length;
      const rel = r.release, hs = healthScore(r);
      const relCell = !rel ? '<td class="mute">—</td>' : !rel.ahead ? '<td><span class="cib ok">à jour</span></td>'
        : '<td><a class="cib ' + (rel.prs.length >= 3 ? 'due' : 'none') + '" href="' + safeUrl(rel.url) + '" target="_blank" rel="noopener" title="' + esc(releaseText(rel)) + '">+' + rel.ahead + ' commits' + (rel.prs.length ? ' · ' + rel.prs.length + ' PR' : '') + '</a></td>';
      return '<tr><th scope="row"><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></th>' +
        ciCell(r, ['main', 'master']) + ciCell(r, ['dev', 'develop']) +
        '<td><button type="button" class="cnum' + (prs ? ' act' : '') + '" data-focus="' + esc(r.full_name) + '" data-go="travaux" data-seg-go="pr">' + prs + '</button></td>' +
        '<td><button type="button" class="cnum" data-focus="' + esc(r.full_name) + '" data-go="travaux" data-seg-go="issue">' + iss + '</button></td>' + relCell +
        '<td><button type="button" class="cib ' + (!hs.n ? 'none' : hs.bad.length ? 'warn' : 'ok') + '" data-focus="' + esc(r.full_name) + '" data-go="sante" title="' + esc(hs.bad.map((c) => c.label).join(', ') || 'Tout est en ordre') + '">' + (hs.n ? hs.ok + '/' + hs.n : '—') + '</button></td>' +
        '<td class="mute num">' + esc(ago(r.pushed_at)) + '</td></tr>';
    }).join('');
    return '<div class="gridwrap"><table class="grid"><thead><tr><th scope="col">Dépôt</th><th scope="col">CI main</th><th scope="col">CI dev</th><th scope="col">PR à relire</th><th scope="col">Issues</th><th scope="col">dev → main</th><th scope="col">Santé</th><th scope="col" class="num">Dernier push</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function renderApercu() {
    const rs = repos().filter((r) => inRepo(r.full_name));
    const issues = rs.flatMap((r) => r.issues || []);
    const todoAll = todo(rs);
    const issCount = issues.filter((i) => !i.pr).length;
    function moreIssues(shown) {
      const rest = issCount - shown;
      if (rest <= 0) return '';
      return '<li class="more-issues"><a href="#travaux" data-seg-go="issue">' + (shown ? '+ ' + rest + ' autre' + (rest > 1 ? 's' : '') + ' issue' + (rest > 1 ? 's' : '') + ' ouverte' + (rest > 1 ? 's' : '')
        : rest + ' issue' + (rest > 1 ? 's' : '') + ' ouverte' + (rest > 1 ? 's' : '') + ', sans nouveauté') + ' →</a></li>';
    }
    const ciBad = rs.filter((r) => worstCi(r) === 'fail').length;
    const prs = issues.filter((i) => i.pr && !i.draft).length;
    const iss = issues.filter((i) => !i.pr).length;
    const k = [
      ['CI en échec', ciBad, ciBad ? 'bad' : 'ok', '#ci', ciBad ? plural(ciBad, 'dépôt') + ' à réparer' : 'tout est vert'],
      ['PR à relire', prs, prs ? 'act' : '', '#travaux', prs ? 'en attente de vous' : 'aucune en attente'],
      ['Issues ouvertes', iss, '', '#travaux', plural(rs.length, 'dépôt') + ' suivi' + (rs.length > 1 ? 's' : '')],
    ];
    $('kpis').innerHTML = k.map(([l, n, c, h, sub]) => '<a class="kpi ' + c + '" href="' + h + '"' + (h === '#travaux' ? ' data-seg-go="' + (l === 'PR à relire' ? 'pr' : 'issue') + '"' : '') + '><b>' + n + '</b><span>' + esc(l) + '</span><small>' + esc(sub) + '</small></a>').join('');
    $('since').innerHTML = sinceLastVisit(rs);

    $('alerts').innerHTML = todoAll.length ? todoAll.slice(0, 12).map((a) => '<li class="' + a.level + '"><span class="lamp ' + a.level + '" aria-hidden="true"></span><div class="tx"><b>' + esc(a.text) + '</b>' +
      '<small>' + esc(a.repo.split('/')[1]) + (a.detail ? ' · ' + esc(a.detail.replace(/^\[In-app report\]\s*/, '')) : '') + (a.at ? ' · ' + esc(ago(a.at)) : '') + '</small></div>' +
      '<a class="lnk act" href="' + safeUrl(a.url) + '" target="_blank" rel="noopener">' + esc(a.action || 'Ouvrir') + '</a></li>').join('') + moreIssues(todoAll.filter((a) => a.kind === 'issue').length)
      : '<li class="none"><span class="lamp ok" aria-hidden="true"></span><div class="tx"><b>Rien à faire.</b><small>CI au vert, aucune PR en attente. Données ' + esc(ago(state.scannedAt)) + '.</small></div></li>' + moreIssues(0);

    const ev = activity();
    const now = Date.now();
    const sorted = rs.slice().sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)));
    const t0 = new Date(now); t0.setHours(0, 0, 0, 0);
    const dayLabel = (i) => new Date(t0.getTime() - (13 - i) * DAY).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    document.querySelectorAll('[data-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layout === ui.layout)));
    $('repos').className = ui.layout === 'grid' ? 'repos-grid' : 'repos';
    if (ui.layout === 'grid') { $('repos').innerHTML = sorted.length ? renderGrid(sorted) : '<div class="empty">Aucun dépôt public suivi. Vérifiez le compte dans les réglages.</div>'; return; }
    $('repos').innerHTML = sorted.length ? sorted.map((r) => {
      if (r.ok === false && r.stars == null) return '<article class="repo slim"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3><span class="pill info">Pas encore lu</span></div><p>Il sera lu à la prochaine mise à jour en ligne.</p></article>';
      const strip = Monitor.activityStrip(ev, r.full_name, 14, now);
      const max = Math.max(1, ...strip);
      const mine = ev.filter((e) => e.repo === r.full_name && e.kind !== 'run');
      const oldest = mine.length ? mine[mine.length - 1].at : null;
      const firstDay = oldest && (state.events || []).length >= 100 ? Math.max(0, 13 - Math.floor((t0.getTime() + DAY - Date.parse(oldest)) / DAY)) : 0;
      const its = (r.items || []).filter((i) => i.kind === 'agent' || i.kind === 'skill');
      const nAg = its.filter((i) => i.kind === 'agent').length, nSk = its.length - nAg;
      const prs = (r.issues || []).filter((i) => i.pr && !i.draft).length, iss = (r.issues || []).filter((i) => !i.pr).length;
      const next = todo([r]).find((a) => a.level !== 'info');
      const w = worstCi(r);
      return '<article class="repo"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3>' +
        (w === 'none' || w === 'unknown' ? '<span class="pill none">' + (w === 'none' ? 'Pas de CI' : 'CI non lue') + '</span>' : '') + '</div>' +
        (r.description ? '<p>' + esc(r.description) + '</p>' : '') +
        (w !== 'none' && w !== 'unknown' ? '<div class="cil" aria-label="CI par branche">' + ciLine(r) + '</div>' : '') +
        (r.release && r.release.ahead ? '<p class="rel' + (r.release.prs.length >= 3 ? ' due' : '') + '"><a href="' + safeUrl(r.release.url) + '" target="_blank" rel="noopener">' + esc(releaseText(r.release)) + '</a>' + (r.release.prs.length >= 3 ? ' : une version est peut-être due.' : '') + '</p>' : '') +
        (next ? '<p class="next"><span class="lamp ' + next.level + '" aria-hidden="true"></span>Prochaine étape : <a href="' + safeUrl(next.url) + '" target="_blank" rel="noopener">' + esc(next.text.charAt(0).toLowerCase() + next.text.slice(1)) + '</a></p>' : '') +
        (strip.some((n) => n) ? '<div class="strip" role="img" aria-label="Activité des 14 derniers jours : ' + strip.reduce((x, y) => x + y, 0) + ' évènements">' + strip.map((n, i) => i < firstDay ? '<i class="na" style="height:6%" title="' + esc(dayLabel(i)) + ' : non lu"></i>' : '<i class="' + (n ? '' : 'z') + '" style="height:' + (n ? Math.max(12, (100 * n) / max) : 6) + '%" title="' + plural(n, 'évènement') + ' le ' + esc(dayLabel(i)) + '"></i>').join('') + '</div>' +
          '<div class="striplab"><span>' + (firstDay ? 'lu depuis le ' + esc(dayLabel(firstDay)) : 'il y a 14 j') + '</span><span>aujourd’hui</span></div>'
          : '<p class="quiet">Pas d’activité publique lue sur 14 jours (GitHub peut mettre quelques heures à la publier).</p>') +
        '<div class="stats"><span>Dernier push <b>' + esc(ago(r.pushed_at)) + '</b></span><span><b>' + prs + '</b> PR à relire · <b>' + iss + '</b> issue' + (iss > 1 ? 's' : '') + '</span>' +
        (its.length ? '<span><b>' + (nAg ? plural(nAg, 'agent') + (nSk ? ', ' : '') : '') + (nSk ? plural(nSk, 'skill') : '') + '</b></span>' : '') + '</div>' +
        '<details class="more"><summary>Détails</summary><div class="chips">' + [r.language, r.license && 'licence ' + r.license, '★ ' + r.stars, plural(r.forks, 'fork'), r.archived && 'archivé', r.fork && 'fork'].filter(Boolean).map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div></details>' +
        '<div class="row"><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="activite">Activité</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="travaux">PR et issues</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="ci">CI</button></div></article>';
    }).join('') : '<div class="empty">Aucun dépôt public suivi. Vérifiez le compte dans les réglages.</div>';
  }

  const KIND_LABEL = { issue: 'Issue', pr: 'PR', merge: 'Fusion', run: 'CI', push: 'Push', comment: 'Commentaire', branch: 'Branche', release: 'Version', star: 'Étoile', other: 'Autre' };
  function renderSubjects() {
    const evs = activity().filter((e) => inRepo(e.repo) && match(e.text, e.detail, e.repo, e.actor));
    const { list, loose } = Monitor.threads(evs, allIssues());
    if (!list.length) { $('feed').innerHTML = '<div class="empty">Aucun sujet récent' + (ui.q ? ' pour cette recherche' : '') + '. GitHub conserve les 90 derniers jours.</div>'; return; }
    $('feed').innerHTML = '<p class="note">Chaque sujet regroupe une issue, la PR qui la corrige (reconnue au nom de sa branche, ex. fix/87-…), sa fusion et la CI qui a suivi. ' + plural(loose.length, 'évènement') + ' sans sujet restent dans « Tout ».</p><div class="threads">' +
      list.slice(0, 40).map((t) => {
        const n = (t.issue || t.pr);
        const merged = t.events.some((e) => e.kind === 'merge');
        const ciBad = t.events.find((e) => e.kind === 'run' && e.lamp === 'bad');
        const status = t.open === 'issue' ? (!t.pr ? ['warn', 'Issue ouverte'] : merged ? ['ok', 'Corrigé sur ' + ((t.events.find((e) => e.kind === 'merge' && / → /.test(e.detail || '')) || {}).detail || ' → dev').split(' → ')[1], 'Le correctif est fusionné ; l’issue reste ouverte jusqu’à la prochaine version.'] : ['act', 'Correctif proposé'])
          : t.open === 'pr' ? ['act', 'PR à relire'] : merged ? ['ok', 'Fusionné'] : t.events.some((e) => / fermée$/.test(e.text)) ? ['none', 'Fermé'] : ['none', 'En cours'];
        const isNew = seenAt && t.at > seenAt;
        const steps = t.events.slice(0, 6).map((e) => '<li><span class="lamp ' + esc(e.lamp || e.kind) + '" aria-hidden="true"></span><a href="' + safeUrl(e.url) + '" target="_blank" rel="noopener">' + esc(e.text) + '</a><time datetime="' + esc(e.at) + '" title="' + esc(fullDate(e.at)) + '">' + esc(ago(e.at)) + '</time></li>').join('');
        const more = t.events.length > 6 ? '<li class="more-ev">+ ' + plural(t.events.length - 6, 'évènement plus ancien').replace('évènement plus anciens', 'évènements plus anciens') + '</li>' : '';
        const route = (t.events.find((e) => (e.kind === 'pr' || e.kind === 'merge') && / → /.test(e.detail || '')) || {}).detail;
        const title = t.title ? t.title.replace(/^\[In-app report\]\s*/, '') : t.pr ? 'PR #' + t.pr + (route ? ' : ' + route : '') : 'Sujet #' + n;
        return '<article class="thread' + (isNew ? ' new' : '') + '"><div class="hd"><div><small>' + esc(t.repo.split('/')[1]) + ' · ' + (t.issue ? 'issue #' + t.issue : '') + (t.issue && t.pr ? ' → ' : '') + (t.pr ? 'PR #' + t.pr : '') + '</small><h3>' + (isNew ? '<span class="newtag">Nouveau</span>' : '') + esc(title) + '</h3></div>' +
          '<span class="pill ' + status[0] + '"' + (status[2] ? ' title="' + esc(status[2]) + '"' : '') + '>' + esc(status[1]) + '</span></div>' +
          (ciBad ? '<p class="warnline"><span class="lamp bad" aria-hidden="true"></span>' + esc(ciBad.text) + '</p>' : '') +
          '<ol class="steps">' + steps + more + '</ol></article>';
      }).join('') + '</div>';
  }

  function renderActivite() {
    const seg = ui.seg.activite;
    if (seg === 'subject') { renderSubjects(); return; }
    const OTHER = ['branch', 'release', 'star', 'comment', 'other'];
    const list = activity().filter((e) => inRepo(e.repo) && (seg === 'all' ? e.kind !== 'branch' : seg === 'other' ? OTHER.includes(e.kind) : e.kind === seg || (seg === 'pr' && e.kind === 'merge')) && match(e.text, e.detail, e.repo, e.actor));
    if (!list.length) { $('feed').innerHTML = '<div class="empty">Aucune activité publique récente' + (ui.q || seg !== 'all' ? ' pour ces filtres' : '') + '. GitHub conserve les 90 derniers jours.</div>'; return; }
    const days = new Map();
    for (const e of list.slice(0, 300)) {
      const d = new Date(e.at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(e);
    }
    let divided = !seenAt;
    const hidden = seg === 'all' ? activity().filter((e) => inRepo(e.repo) && e.kind === 'branch').length : 0;
    $('feed').innerHTML = (hidden ? '<p class="note">' + (hidden > 1 ? hidden + ' créations ou suppressions de branches masquées' : '1 création ou suppression de branche masquée') + ' : voir « Autres ».</p>' : '') +
      [...days].map(([d, evs]) => '<h2 class="day">' + esc(d) + '</h2><ul class="feed">' + evs.map((e) => {
      const isNew = seenAt && e.at > seenAt;
      let sep = '';
      if (!isNew && !divided) { divided = true; sep = '<li class="seen">Déjà vu</li>'; }
      return sep + '<li' + (isNew ? ' class="new"' : '') + '><span class="lamp ' + esc(e.lamp || e.kind) + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(e.url) + '" target="_blank" rel="noopener">' + esc(e.text) + '</a>' +
      '<time datetime="' + esc(e.at) + '" title="' + esc(fullDate(e.at)) + '">' + esc(new Date(e.at).toLocaleTimeString('fr-FR', { timeStyle: 'short' })) + '</time>' +
      '<div class="d">' + (isNew ? '<span class="newtag">Nouveau</span> ' : '') + esc((e.repo || '').split('/')[1]) + (e.actor ? ' · ' + esc(e.actor) : '') + (e.detail ? ' · ' + esc(e.detail) : '') + '</div></li>';
    }).join('') + '</ul>').join('');
  }

  function renderTravaux() {
    const pr = ui.seg.travaux === 'pr';
    const list = allIssues().filter((i) => i.pr === pr && inRepo(i.repo) && match(i.title, i.repo, i.user, ...(i.labels || []), '#' + i.number))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    if (!list.length) {
      const q = encodeURIComponent((ui.repo ? 'repo:' + ui.repo : 'user:' + (state.owner || settings.owner)) + (pr ? ' is:pr' : ' is:issue') + ' is:closed');
      $('work').innerHTML = '<div class="empty">' + (pr ? 'Aucune PR en attente' : 'Aucune issue ouverte') + (ui.q ? ' pour cette recherche' : '') + '.' +
        '<br><a href="https://github.com/search?type=' + (pr ? 'pullrequests' : 'issues') + '&q=' + q + '" target="_blank" rel="noopener">Voir les ' + (pr ? 'PR' : 'issues') + ' fermées sur GitHub</a></div>';
      return;
    }
    $('work').innerHTML = '<ul class="feed">' + list.map((i) => {
      const old = Date.now() - Date.parse(i.created_at) > 7 * DAY;
      const lamp = pr ? (i.draft ? 'info' : old ? 'warn' : 'ok') : 'issue';
      const tag = pr ? (i.draft ? '<span class="tag">brouillon</span>' : '<span class="tag act">à relire</span>') : (i.labels || []).includes('fixed-on-dev') ? '<span class="tag ok">corrigée sur dev</span>' : '';
      return '<li><span class="lamp ' + lamp + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(i.url) + '" target="_blank" rel="noopener">#' + i.number + ' ' + esc(i.title.replace(/^\[In-app report\]\s*/, '')) + '</a>' + tag +
        '<time datetime="' + esc(i.updated_at) + '">' + esc(ago(i.updated_at)) + '</time>' +
        '<div class="d">' + esc(i.repo.split('/')[1]) + ' · ouverte ' + esc(ago(i.created_at)) + ' par ' + esc(i.user) + (i.comments ? ' · ' + plural(i.comments, 'commentaire') : '') + (i.draft ? ' · brouillon' : '') +
        (i.labels.length ? ' · ' + i.labels.map(esc).join(', ') : '') + '</div></li>';
    }).join('') + '</ul>';
  }

  function duration(r) {
    if (r.status !== 'completed') return 'en cours';
    const s = Math.max(0, Math.round((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 1000));
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0');
  }
  function runLabel(r) {
    if (r.status !== 'completed') return ['running', 'En cours'];
    return { success: ['ok', 'Réussi'], failure: ['fail', 'Échec'], cancelled: ['warn', 'Annulé'], timed_out: ['fail', 'Délai dépassé'], skipped: ['none', 'Ignoré'], startup_failure: ['fail', 'Échec au démarrage'] }[r.conclusion] || ['none', r.conclusion || '—'];
  }
  const TRIGGER = { push: 'après envoi', pull_request: 'test de PR', pull_request_target: 'test de PR', schedule: 'planifié', workflow_dispatch: 'lancé à la main', release: 'version', repository_dispatch: 'déclenché par un autre dépôt', dynamic: 'tâche GitHub' };
  function renderCi() {
    const onlyFail = ui.seg.ci === 'fail';
    const rs = repos().filter((r) => inRepo(r.full_name) && (!onlyFail || worstCi(r) === 'fail'));
    if (!rs.length) { $('cilist').innerHTML = '<div class="empty">' + (onlyFail ? 'Aucun dépôt avec une CI en échec.' : 'Aucun dépôt.') + '</div>'; return; }
    $('cilist').innerHTML = rs.map((r) => {
      const groups = Monitor.ciByBranch(r, r.runs, extraBranches()) || [];
      const order = (x) => { const i = groups.findIndex((g) => (g.pr ? x.event === 'pull_request' || x.event === 'pull_request_target' : g.branch === x.branch)); return i < 0 ? 99 : i; };
      const runs = (r.runs || []).filter((x) => x.event !== 'dynamic').slice(0, 12).sort((x, y) => order(x) - order(y) || String(y.updated_at).localeCompare(String(x.updated_at)));
      let cur = null;
      const rows = runs.map((x) => {
        const [c, l] = runLabel(x);
        const g = order(x) < 99 ? groups[order(x)] : null;
        const head = g ? (g.pr ? 'Pull requests' : 'Branche ' + g.branch) : 'Autres branches';
        const sep = head !== cur ? '<tr class="grp"><th colspan="5">' + esc(head) + '</th></tr>' : '';
        cur = head;
        return sep + '<tr><td><span class="pill ' + c + '">' + esc(l) + '</span></td><td><a href="' + safeUrl(x.url) + '" target="_blank" rel="noopener">' + esc(x.name) + '</a><br><span class="when">' + esc(Monitor.friendly(x.title)) + '</span></td><td>' + esc(x.branch) + ' <span class="when">· ' + esc(TRIGGER[x.event] || x.event) + '</span></td><td class="num">' + esc(duration(x)) + '</td><td class="num"><span title="' + esc(fullDate(x.updated_at)) + '">' + esc(ago(x.updated_at)) + '</span></td></tr>';
      }).join('');
      return '<section class="drawer"><header><h2><a href="' + safeUrl(r.url + '/actions') + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h2><div class="cil">' + ciLine(r) + '</div></header>' +
        (runs.length ? '<table class="runs"><thead><tr><th>Statut</th><th>Workflow</th><th>Branche</th><th class="num">Durée</th><th class="num">Quand</th></tr></thead><tbody>' + rows + '</tbody></table>'
          : '<div class="empty">' + (r.runs ? 'Aucun workflow GitHub Actions.' : 'État de la CI pas encore lu.') + '</div>') + '</section>';
    }).join('');
  }

  function renderSante() {
    const onlyBad = ui.seg.sante === 'bad';
    const rs = repos().filter((r) => inRepo(r.full_name) && !(r.ok === false && r.stars == null));
    if (!rs.length) { $('health').innerHTML = '<div class="empty">Aucun dépôt lu.</div>'; return; }
    const cards = rs.map((r) => {
      const hs = healthScore(r);
      const checks = healthOf(r).filter((c) => !onlyBad || c.ok === false);
      if (onlyBad && !checks.length) return '';
      const pct = hs.n ? Math.round((100 * hs.ok) / hs.n) : 0;
      return '<section class="hcard"><header><div><h2><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h2><small>' + (hs.bad.length ? plural(hs.bad.length, 'point') + ' à corriger' : 'Tout est en ordre') + '</small></div>' +
        '<div class="score ' + (hs.bad.length ? 'warn' : 'ok') + '" role="img" aria-label="' + hs.ok + ' points sur ' + hs.n + '"><b>' + hs.ok + '</b>/' + hs.n + '<i style="--p:' + pct + '%"></i></div></header><ul class="checks-list">' +
        checks.map((c) => '<li class="' + (c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'unk') + '"><span class="mark" aria-hidden="true">' + (c.ok === true ? '✓' : c.ok === false ? '✗' : '?') + '</span><div><b>' + esc(c.label) + '</b>' +
          (c.ok === null ? '<small>Pas encore lu.</small>' : c.detail ? '<small>' + esc(c.detail) + '</small>' : '') + '</div>' +
          (c.ok === false && c.fix ? '<a class="lnk" href="' + safeUrl(c.fix.url) + '" target="_blank" rel="noopener">' + esc(c.fix.label) + '</a>' : '') + '</li>').join('') + '</ul></section>';
    }).join('');
    $('health').innerHTML = cards || '<div class="empty">Rien à corriger dans ' + (ui.repo ? 'ce dépôt' : 'vos dépôts') + '.</div>';
  }

  function highlight(text) {
    const t = esc(text);
    if (!ui.q) return t;
    return t.replace(new RegExp('(' + esc(ui.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>');
  }
  let shownItems = [];
  function skillsFiltered() {
    const k = ui.seg.skills;
    return allItems().filter((i) => (k === 'all' || i.kind === k) && inRepo(i.repo) && match(i.name, i.description, i.path, i.scope, i.model, ...(i.tools || [])));
  }
  function renderSkills() {
    shownItems = skillsFiltered();
    if (!shownItems.length) { $('cat').innerHTML = '<div class="empty">' + (allItems().length ? 'Aucun résultat pour ces filtres.' : 'Aucun agent ni skill trouvé dans les dépôts suivis.') + '</div>'; return; }
    const groups = new Map();
    shownItems.forEach((i, n) => { if (!groups.has(i.repo)) groups.set(i.repo, []); groups.get(i.repo).push([i, n]); });
    $('cat').innerHTML = [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([repo, list]) => {
      const a = list.filter(([i]) => i.kind === 'agent').length;
      list.sort((x, y) => x[0].kind.localeCompare(y[0].kind) || x[0].name.localeCompare(y[0].name));
      return '<section class="drawer"><header><h2><a href="https://github.com/' + esc(repo) + '" target="_blank" rel="noopener">' + esc(repo.split('/')[1]) + '</a></h2><span class="n">' + plural(a, 'agent') + ' · ' + plural(list.length - a, 'skill') + '</span></header><div class="cards">' +
        list.map(([i, n]) => {
          const br = i.branches || [i.branch];
          const chips = [i.scope, br.length > 1 ? 'branches ' + br.join(', ') + (i.differs ? ' (versions différentes)' : '') : 'branche ' + br[0], i.model && 'modèle ' + i.model, ...(i.tools || []).slice(0, 8)].filter(Boolean);
          return '<article class="card" id="c' + n + '"><div class="hd"><h3>' + highlight(i.name) + '</h3><span class="pill ' + i.kind + '">' + (i.kind === 'agent' ? 'Agent' : 'Skill') + '</span></div>' +
            '<p class="desc">' + (i.description ? highlight(i.description) : 'Pas de description.') + '</p>' +
            '<div class="chips">' + chips.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div><div class="path">' + esc(i.path) + '</div>' +
            '<div class="row"><a class="lnk" href="' + safeUrl(i.url) + '" target="_blank" rel="noopener">Ouvrir sur GitHub</a><button type="button" class="lnk" data-more="' + n + '" aria-expanded="false">Voir le contenu</button></div></article>';
        }).join('') + '</div></section>';
    }).join('');
  }

  function renderSide() {
    const bad = ui.tab === 'apercu' ? [] : repos().filter((r) => r.ok === false);
    $('side').innerHTML = bad.length ? '<p><b>Non lus :</b> ' + bad.map((r) => esc(r.full_name) + ' (' + esc(r.error) + ')').join(', ') + '</p>' : '';
  }

  const VIEWS = { apercu: renderApercu, activite: renderActivite, travaux: renderTravaux, ci: renderCi, skills: renderSkills, sante: renderSante };
  const TITLES = { apercu: 'Aperçu', activite: 'Activité', travaux: 'PR et issues', ci: 'Intégration continue', skills: 'Agents et skills', sante: 'Santé des dépôts' };
  function renderCounts() {
    const all = repos();
    const set = (k, n, cls) => { const el = document.querySelector('[data-count="' + k + '"]'); if (!el) return; el.hidden = !n; el.textContent = n; el.className = 'count ' + (cls || ''); };
    const t = todo(all).filter((a) => a.level !== 'info');
    set('apercu', t.length, t.some((a) => a.level === 'bad') ? 'bad' : t.some((a) => a.level === 'warn') ? 'warn' : 'act');
    set('travaux', all.flatMap((r) => r.issues || []).filter((i) => i.pr && !i.draft).length, 'act');
    set('ci', all.filter((r) => worstCi(r) === 'fail').length, 'bad');
    set('sante', all.filter((r) => !(r.ok === false && r.stars == null)).reduce((n, r) => n + healthScore(r).bad.length, 0), 'warn');
  }
  function render() {
    renderHeader(); renderSeg(); renderCounts();
    $('pageTitle').textContent = TITLES[ui.tab];
    document.title = TITLES[ui.tab] + ' · Mes dépôts';
    document.querySelectorAll('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== ui.tab; });
    document.querySelectorAll('[data-tab]').forEach((a) => { if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    VIEWS[ui.tab]();
    renderSide();
    const need = repos().filter((r) => worstCi(r) === 'fail').length + repos().flatMap((r) => r.issues || []).filter((i) => i.pr && !i.draft).length;
    if (navigator.setAppBadge) (need ? navigator.setAppBadge(need) : navigator.clearAppBadge()).catch(() => {});
  }

  // ---------- Navigation and interactions ----------
  function route() {
    const h = location.hash.slice(1);
    ui.tab = VIEWS[h] ? h : 'apercu';
    render();
  }
  window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
  $('repoSel').addEventListener('change', (e) => { ui.repo = e.target.value; render(); });
  $('q').addEventListener('input', (e) => { ui.q = e.target.value.trim().toLowerCase(); VIEWS[ui.tab](); });
  $('seg').addEventListener('click', (e) => { const b = e.target.closest('[data-seg]'); if (!b) return; ui.seg[ui.tab] = b.dataset.seg; render(); });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && !$('q').hidden) { e.preventDefault(); $('q').focus(); } });
  document.querySelector('main').addEventListener('click', (e) => {
    const lay = e.target.closest('[data-layout]');
    if (lay) { ui.layout = lay.dataset.layout; store.set('rm.layout', ui.layout); renderApercu(); return; }
    const k = e.target.closest('[data-seg-go]');
    if (k) ui.seg.travaux = k.dataset.segGo;
    const f = e.target.closest('[data-focus]');
    if (f) { ui.repo = f.dataset.focus; location.hash = f.dataset.go; return; }
    const b = e.target.closest('[data-more]');
    if (!b) return;
    const c = $('c' + b.dataset.more), open = b.getAttribute('aria-expanded') === 'true';
    b.setAttribute('aria-expanded', String(!open));
    b.textContent = open ? 'Voir le contenu' : 'Masquer le contenu';
    c.classList.toggle('full', !open);
    if (open) c.querySelector('pre')?.remove();
    else { const p = document.createElement('pre'); p.textContent = shownItems[Number(b.dataset.more)].body || '(vide)'; c.insertBefore(p, c.querySelector('.path')); }
  });
  async function copy(btn, text) {
    const label = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copié'; } catch { btn.textContent = 'Copie refusée'; }
    setTimeout(() => { btn.textContent = label; }, 1600);
  }
  $('cpJson').addEventListener('click', (e) => copy(e.currentTarget, JSON.stringify(skillsFiltered().map(({ body, ...rest }) => rest), null, 2)));
  $('cpMd').addEventListener('click', (e) => copy(e.currentTarget, '| Type | Nom | Dépôt | Description |\n|---|---|---|---|\n' + skillsFiltered().map((i) => '| ' + [i.kind === 'agent' ? 'Agent' : 'Skill', '[' + i.name + '](' + i.url + ')', i.repo, (i.description || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ')].join(' | ') + ' |').join('\n')));

  // ---------- Settings ----------
  function fillSettings() {
    for (const k of ['owner', 'branches', 'every', 'token']) $(k).value = settings[k];
    $('forks').checked = settings.forks; $('archived').checked = settings.archived;
  }
  $('openCfg').addEventListener('click', () => { fillSettings(); $('cfg').showModal(); });
  $('openCfg2').addEventListener('click', () => { fillSettings(); $('cfg').showModal(); });
  $('cfg').addEventListener('close', () => {
    if ($('cfg').returnValue !== 'save') return;
    const ownerChanged = $('owner').value.trim().toLowerCase() !== String(settings.owner).toLowerCase();
    Object.assign(settings, { owner: $('owner').value.trim(), branches: $('branches').value.trim(), every: $('every').value, forks: $('forks').checked, archived: $('archived').checked, token: $('token').value.trim() });
    store.set('rm.token', settings.token || null);
    const { token, ...rest } = settings;
    store.set('rm.settings', JSON.stringify(rest));
    if (ownerChanged) { state = { repos: [], events: [] }; ui.repo = ''; render(); }
    schedule();
    if (live) update();
  });
  $('clear').addEventListener('click', () => {
    for (const k of ['rm.state', 'rm.etags', 'rm.token', 'rm.settings']) store.set(k, null);
    location.reload();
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
      if (stopFlag) throw Object.assign(new Error('Mise à jour arrêtée.'), { status: -1, fatal: true });
      const key = (accept.includes('raw') ? 'r:' : 'j:') + path, cached = etags[key];
      const headers = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (cached) headers['If-None-Match'] = cached.e;
      let res;
      try { res = await fetch('https://api.github.com' + path, { headers, cache: 'no-store' }); }
      catch { throw Object.assign(new Error('Connexion à api.github.com impossible.'), { status: 0, fatal: true }); }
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
        throw Object.assign(new Error('Quota GitHub épuisé (' + rate.limit + ' requêtes/heure), reprise à ' + new Date(rate.reset).toLocaleTimeString('fr-FR', { timeStyle: 'short' }) + '. Un jeton dans les réglages relève la limite.'), { status: 429, fatal: true });
      }
      if (res.status === 401) throw Object.assign(new Error('Jeton refusé par GitHub : corrigez-le ou retirez-le dans les réglages.'), { status: 401, fatal: true });
      if (res.status === 404 && /^\/users\/[^/]+$/.test(path)) throw Object.assign(new Error('Compte GitHub « ' + path.split('/')[2] + ' » introuvable.'), { status: 404, fatal: true });
      throw Object.assign(new Error('GitHub a répondu ' + res.status), { status: res.status });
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
    if (!owner) { setStatus('Indiquez un compte GitHub dans les réglages.', true); return; }
    busy = true; stopFlag = false; $('go').disabled = true; $('stop').hidden = false; $('prog').style.width = '4%';
    const api = makeApi(settings.token);
    const prev = new Map((state.owner && state.owner.toLowerCase() === owner.toLowerCase() ? state.repos : []).map((r) => [r.full_name, r]));
    try {
      setStatus('Lecture des dépôts publics…');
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
        try { d = { ...(await Monitor.repoDetail(api, m, prev.get(m.full_name), { branches, now })), ok: true }; }
        catch (e) {
          if (e.fatal) throw e;
          d = { ...(prev.get(m.full_name) || Monitor.pickRepo(m)), ok: false, error: e.message };
        }
        done++;
        $('prog').style.width = (4 + (96 * done) / metas.length) + '%';
        setStatus('Dépôts lus : ' + done + ' / ' + metas.length);
        return d;
      });
      state = { owner, ownerType: type, scannedAt: new Date().toISOString(), repos: details, events, rate: { ...api.rate } };
      source = 'live';
      persist();
      $('prog').style.width = '100%';
      setStatus(api.calls() + ' requête' + (api.calls() > 1 ? 's' : '') + ' GitHub pour cette mise à jour.');
      render();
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
  setInterval(() => { if (!document.hidden) renderHeader(); }, MIN); // keep "il y a…" current

  // ---------- Offline copy (for viewers that block the network, e.g. claude.ai) ----------
  async function standalone() {
    const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(f); return r.text(); });
    let html = await get('index.html');
    // The copy inlines its scripts, which the page's CSP (script-src 'self') would block.
    html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '');
    for (const f of ['core.js', 'monitor.js', 'app.js']) {
      const code = (await get(f)).replace(/<\/script/gi, '<\\/script');
      html = html.replace(new RegExp('<script src="' + f.replace('.', '\\.') + '(\\?[^"]*)?"><\\/script>'), () => '<script>' + code + '<\/script>');
    }
    html = html.replace(/<script src="snapshot\.js(\?[^"]*)?"><\/script>/, () => '<script>window.SNAPSHOT = ' + JSON.stringify(state).replace(/</g, '\\u003c') + ';<\/script>');
    const css = await get('app.css');
    return html.replace(/<link rel="stylesheet" href="app\.css(\?[^"]*)?">/, () => '<style>' + css + '</style>');
  }
  async function offerDownload() {
    const dl = await (window.claude?.use?.('downloads') ?? null);
    if (!dl) return;
    $('dl').hidden = false;
    $('dl').addEventListener('click', async (e) => {
      const b = e.currentTarget, label = b.textContent;
      try { await dl.save({ filename: 'monitoring-depots.html', data: await standalone() }); b.textContent = 'Téléchargé'; }
      catch { b.textContent = 'Téléchargement annulé'; }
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

  route();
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
