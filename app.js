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
  try { const s = JSON.parse(store.get('rm.state') || 'null'); if (s && s.repos && !(window.SNAPSHOT && String(window.SNAPSHOT.scannedAt) > String(s.scannedAt))) { state = s; source = 'local'; } } catch {}
  const settings = { owner: 'clement75000', branches: '', every: '15', token: '', forks: false, archived: false };
  try { Object.assign(settings, JSON.parse(store.get('rm.settings') || '{}')); } catch {}
  settings.token = store.get('rm.token') || '';
  const ui = { tab: 'apercu', repo: '', q: '', seg: { activite: 'all', travaux: 'pr', ci: 'all', skills: 'all' } };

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
      if (run.status !== 'completed' && run.status) ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, at: run.updated_at, text: 'CI « ' + run.name + ' » en cours', detail: run.title, url: run.url, actor: run.actor, lamp: 'running' });
      else ev.push({ id: 'run' + run.id, kind: 'run', repo: run.repo, at: run.updated_at, text: 'CI « ' + run.name + ' » ' + (run.conclusion === 'success' ? 'réussie' : run.conclusion === 'failure' ? 'en échec' : run.conclusion === 'cancelled' ? 'annulée' : run.conclusion || 'terminée') + ' sur ' + run.branch, detail: run.title, url: run.url, actor: run.actor, lamp: run.conclusion === 'success' ? 'ok' : run.conclusion === 'failure' ? 'bad' : 'warn' });
    }
    return ev.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  // ---------- Rendering ----------
  const SEGS = {
    apercu: [],
    activite: [['all', 'Tout'], ['push', 'Commits'], ['pr', 'PR'], ['issue', 'Issues'], ['run', 'CI'], ['release', 'Versions']],
    travaux: [['pr', 'Pull requests'], ['issue', 'Issues']],
    ci: [['all', 'Tous'], ['fail', 'En échec']],
    skills: [['all', 'Tous'], ['agent', 'Agents'], ['skill', 'Skills']],
    taches: [],
  };
  function renderSeg() {
    const segs = SEGS[ui.tab];
    $('seg').innerHTML = segs.map(([k, l]) => '<button type="button" data-seg="' + k + '" aria-pressed="' + (ui.seg[ui.tab] === k) + '">' + esc(l) + '</button>').join('');
    $('q').hidden = ui.tab === 'ci';
    document.querySelector('.filters').hidden = ui.tab === 'taches';
  }

  function renderHeader() {
    $('ownerName').textContent = state.owner ? '· ' + state.owner : '';
    const when = state.scannedAt ? fullDate(state.scannedAt) + ' (' + ago(state.scannedAt) + ')' : '';
    const label = source === 'none' ? 'Aucun relevé pour l’instant.' : source === 'snapshot' ? 'Relevé enregistré dans l’appli, ' + when + '.' : source === 'live' ? 'Mis à jour ' + when + '.' : 'Dernier relevé de cet appareil, ' + when + '.';
    $('meta').textContent = label + (state.rate && state.rate.remaining != null ? ' Quota GitHub : ' + state.rate.remaining + '/' + state.rate.limit + '.' : '');
    const sel = $('repoSel');
    const names = repos().map((r) => r.full_name).sort((a, b) => a.localeCompare(b));
    if (ui.repo && !names.includes(ui.repo)) ui.repo = '';
    sel.innerHTML = '<option value="">Tous les dépôts (' + names.length + ')</option>' + names.map((n) => '<option' + (n === ui.repo ? ' selected' : '') + ' value="' + esc(n) + '">' + esc(n.split('/')[1] || n) + '</option>').join('');
  }

  function renderApercu() {
    const rs = repos().filter((r) => inRepo(r.full_name));
    const issues = rs.flatMap((r) => r.issues || []);
    const failing = rs.filter((r) => r.ci && r.ci.state === 'fail').length;
    const items = rs.flatMap((r) => (r.items || []).filter((i) => i.kind === 'agent' || i.kind === 'skill'));
    const k = [
      ['Dépôts', rs.length, '', '#apercu'],
      ['CI en échec', failing, failing ? 'bad' : 'ok', '#ci'],
      ['PR ouvertes', issues.filter((i) => i.pr).length, '', '#travaux'],
      ['Issues ouvertes', issues.filter((i) => !i.pr).length, '', '#travaux'],
      ['Étoiles', rs.reduce((s, r) => s + (r.stars || 0), 0), '', '#apercu'],
      ['Agents, skills', items.length, '', '#skills'],
    ];
    $('kpis').innerHTML = k.map(([l, n, c, h]) => '<a class="kpi ' + c + '" href="' + h + '"><b>' + n + '</b><span>' + esc(l) + '</span></a>').join('');

    const al = Monitor.alerts(rs, Date.now());
    $('alerts').innerHTML = al.length ? al.slice(0, 12).map((a) => '<li><span class="lamp ' + a.level + '" aria-hidden="true"></span><div><a href="' + safeUrl(a.url) + '" target="_blank" rel="noopener">' + esc(a.text) + '</a><small>' + esc(a.repo.split('/')[1]) + (a.detail ? ' · ' + esc(a.detail) : '') + (a.at ? ' · ' + esc(ago(a.at)) : '') + '</small></div></li>').join('')
      : '<li class="none"><span class="lamp ok" aria-hidden="true"></span>Rien à signaler : CI au vert, aucune PR en attente depuis plus de 7 jours.</li>';

    const ev = activity();
    const now = Date.now();
    const sorted = rs.slice().sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)));
    $('repos').innerHTML = sorted.length ? sorted.map((r) => {
      if (r.ok === false && r.stars == null) return '<article class="repo"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3><span class="pill info">Non lu</span></div><p>' + esc(r.error || 'Pas encore lu.') + '</p></article>';
      const strip = Monitor.activityStrip(ev, r.full_name, 14, now);
      const max = Math.max(1, ...strip);
      const its = (r.items || []).filter((i) => i.kind === 'agent' || i.kind === 'skill');
      const prs = (r.issues || []).filter((i) => i.pr).length, iss = (r.issues || []).length - prs;
      const ciRun = r.ci && r.ci.runs && r.ci.runs[0];
      return '<article class="repo"><div class="hd"><h3><a href="' + safeUrl(r.url) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h3>' +
        '<a class="pill ' + esc(r.ci ? r.ci.state : 'unknown') + '" href="' + (ciRun ? safeUrl(ciRun.url) : safeUrl(r.url + '/actions')) + '" target="_blank" rel="noopener"><span class="lamp ' + esc(r.ci ? r.ci.state : 'unknown') + '" style="margin:0;width:8px;height:8px"></span>' + esc(r.ci ? r.ci.label : 'CI inconnue') + '</a></div>' +
        (r.description ? '<p>' + esc(r.description) + '</p>' : '') +
        '<div class="strip" role="img" aria-label="Activité des 14 derniers jours : ' + strip.reduce((a, b) => a + b, 0) + ' évènements">' + strip.map((n) => '<i class="' + (n ? '' : 'z') + '" style="height:' + (n ? Math.max(12, (100 * n) / max) : 6) + '%" title="' + n + '"></i>').join('') + '</div>' +
        '<div class="striplab"><span>il y a 14 j</span><span>aujourd’hui</span></div>' +
        '<div class="stats"><span>Dernier push <b>' + esc(ago(r.pushed_at)) + '</b></span><span><b>' + prs + '</b> PR</span><span><b>' + iss + '</b> issue' + (iss > 1 ? 's' : '') + '</span><span>★ <b>' + r.stars + '</b></span><span>Forks <b>' + r.forks + '</b></span></div>' +
        '<div class="chips">' + [r.language, r.license, r.archived && 'archivé', r.fork && 'fork', its.length && plural(its.filter((i) => i.kind === 'agent').length, 'agent') + ' · ' + plural(its.filter((i) => i.kind === 'skill').length, 'skill')].filter(Boolean).map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div>' +
        '<div class="row"><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="activite">Activité</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="travaux">Issues et PR</button><button type="button" class="lnk" data-focus="' + esc(r.full_name) + '" data-go="ci">CI</button></div></article>';
    }).join('') : '<div class="empty">Aucun dépôt public suivi. Vérifiez le compte dans les réglages.</div>';
  }

  function renderActivite() {
    const seg = ui.seg.activite;
    const list = activity().filter((e) => inRepo(e.repo) && (seg === 'all' || e.kind === seg || (seg === 'pr' && e.kind === 'merge')) && match(e.text, e.detail, e.repo, e.actor));
    if (!list.length) { $('feed').innerHTML = '<div class="empty">Aucune activité publique récente' + (ui.q || seg !== 'all' ? ' pour ces filtres' : '') + '. GitHub conserve les 90 derniers jours.</div>'; return; }
    const days = new Map();
    for (const e of list.slice(0, 300)) {
      const d = new Date(e.at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(e);
    }
    $('feed').innerHTML = [...days].map(([d, evs]) => '<h2 class="day">' + esc(d) + '</h2><ul class="feed">' + evs.map((e) =>
      '<li><span class="lamp ' + esc(e.lamp || e.kind) + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(e.url) + '" target="_blank" rel="noopener">' + esc(e.text) + '</a>' +
      '<time datetime="' + esc(e.at) + '" title="' + esc(fullDate(e.at)) + '">' + esc(new Date(e.at).toLocaleTimeString('fr-FR', { timeStyle: 'short' })) + '</time>' +
      '<div class="d">' + esc((e.repo || '').split('/')[1]) + (e.actor ? ' · ' + esc(e.actor) : '') + (e.detail ? ' · ' + esc(e.detail) : '') + '</div></li>').join('') + '</ul>').join('');
  }

  function renderTravaux() {
    const pr = ui.seg.travaux === 'pr';
    const list = allIssues().filter((i) => i.pr === pr && inRepo(i.repo) && match(i.title, i.repo, i.user, ...(i.labels || []), '#' + i.number))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    if (!list.length) { $('work').innerHTML = '<div class="empty">' + (pr ? 'Aucune pull request ouverte' : 'Aucune issue ouverte') + (ui.q ? ' pour cette recherche' : '') + '.</div>'; return; }
    $('work').innerHTML = '<ul class="feed">' + list.map((i) => {
      const old = Date.now() - Date.parse(i.created_at) > 7 * DAY;
      const lamp = pr ? (i.draft ? 'info' : old ? 'warn' : 'ok') : 'issue';
      return '<li><span class="lamp ' + lamp + '" aria-hidden="true"></span><a class="t" href="' + safeUrl(i.url) + '" target="_blank" rel="noopener">#' + i.number + ' ' + esc(i.title) + '</a>' +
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
  function renderCi() {
    const onlyFail = ui.seg.ci === 'fail';
    const rs = repos().filter((r) => inRepo(r.full_name) && (!onlyFail || (r.ci && r.ci.state === 'fail')));
    if (!rs.length) { $('cilist').innerHTML = '<div class="empty">' + (onlyFail ? 'Aucun dépôt avec une CI en échec.' : 'Aucun dépôt.') + '</div>'; return; }
    $('cilist').innerHTML = rs.map((r) => {
      const runs = (r.runs || []).slice(0, 10);
      return '<section class="drawer"><header><h2><a href="' + safeUrl(r.url + '/actions') + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></h2><span class="pill ' + esc(r.ci ? r.ci.state : 'unknown') + '">' + esc(r.ci ? r.ci.label : 'CI inconnue') + '</span></header>' +
        (runs.length ? '<table class="runs"><thead><tr><th>Statut</th><th>Workflow</th><th>Branche</th><th class="num">Durée</th><th class="num">Quand</th></tr></thead><tbody>' + runs.map((x) => {
          const [c, l] = runLabel(x);
          return '<tr><td><span class="pill ' + c + '">' + esc(l) + '</span></td><td><a href="' + safeUrl(x.url) + '" target="_blank" rel="noopener">' + esc(x.name) + '</a><br><span class="when">' + esc(x.title) + '</span></td><td>' + esc(x.branch) + ' <span class="when">· ' + esc(x.event) + ' · ' + esc(x.sha) + '</span></td><td class="num">' + esc(duration(x)) + '</td><td class="num"><span title="' + esc(fullDate(x.updated_at)) + '">' + esc(ago(x.updated_at)) + '</span></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="empty">' + (r.runs ? 'Aucun workflow GitHub Actions.' : 'État de la CI non lu.') + '</div>') + '</section>';
    }).join('');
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
    const bad = repos().filter((r) => r.ok === false);
    $('side').innerHTML = bad.length ? '<p><b>Non lus :</b> ' + bad.map((r) => esc(r.full_name) + ' (' + esc(r.error) + ')').join(', ') + '</p>' : '';
  }

  const VIEWS = { apercu: renderApercu, activite: renderActivite, travaux: renderTravaux, ci: renderCi, skills: renderSkills, taches: () => window.Tasks && Tasks.show() };
  function render() {
    renderHeader(); renderSeg();
    document.querySelectorAll('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== ui.tab; });
    document.querySelectorAll('[data-tab]').forEach((a) => { if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    VIEWS[ui.tab]();
    renderSide();
    const fails = repos().filter((r) => r.ci && r.ci.state === 'fail').length;
    if (navigator.setAppBadge) (fails ? navigator.setAppBadge(fails) : navigator.clearAppBadge()).catch(() => {});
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
    for (const f of ['core.js', 'monitor.js', 'tasks.js', 'app.js']) {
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
  (async () => {
    try { const r = await fetch('https://api.github.com/rate_limit', { cache: 'no-store' }); live = r.ok || r.status === 403 || r.status === 429; }
    catch { live = false; }
    $('go').disabled = !live;
    if (live) {
      const every = Number(settings.every);
      if (source !== 'live' || !every || Date.now() - Date.parse(state.scannedAt || 0) > 2 * MIN) update();
      schedule();
    } else { $('banner').hidden = false; offerDownload(); if (window.Tasks) Tasks.initRefresh($('viaClaude'), setStatus); }
  })();
}
