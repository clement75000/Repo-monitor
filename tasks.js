/* Scheduled tasks tab: lists and manages the two Remote Cockpit cloud tasks
   through the viewer's "Claude Code Remote" connector (mcp capability). */
window.Tasks = (() => {
  const SERVER = 'Claude Code Remote';
  const TASKS = [
    { id: 'trig_018aZ5FP73nYknfTQe7gZz3u', fallback: 'Remote Cockpit daily issue processing' },
    { id: 'trig_01ARKt5JtuWG9pNg1TUX89oM', fallback: 'Remote Cockpit daily issue report' },
  ];
  const REFRESH_NAME = 'Repo monitor refresh';
  const MODELS = [['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5']];
  const DAYS = [['*', 'Tous les jours'], ['1-5', 'Du lundi au vendredi'], ['0,6', 'Le week-end']];
  const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const validId = (id) => /^trig_[A-Za-z0-9]+$/.test(String(id || ''));
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  function rel(ts) {
    const d = (Date.parse(ts) - Date.now()) / 1000;
    if (!isFinite(d)) return '';
    const a = Math.abs(d);
    if (a < 60) return 'à l’instant';
    if (a < 3600) return rtf.format(Math.round(d / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(d / 3600), 'hour');
    return rtf.format(Math.round(d / 86400), 'day');
  }
  const when = (ts) => {
    const t = Date.parse(ts);
    if (!isFinite(t)) return '';
    return new Date(t).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' (' + rel(ts) + ')';
  };
  const pad = (n) => String(n).padStart(2, '0');
  const modelName = (m) => (MODELS.find(([k]) => k === m) || [m, m || 'par défaut'])[1];

  // ---------- Schedule (cron) ----------
  function parseCron(expr) {
    let tz = null, s = String(expr || '').trim();
    const m = s.match(/^CRON_TZ=(\S+)\s+(.*)$/);
    if (m) { tz = m[1]; s = m[2]; }
    const f = s.split(/\s+/);
    if (f.length !== 5) return null;
    return { tz, min: f[0], hour: f[1], dom: f[2], mon: f[3], dow: f[4] };
  }
  // Simple daily/weekday schedules shown in the viewer's own time zone; null when not simple.
  function simple(expr) {
    const c = parseCron(expr);
    if (!c || !/^\d+$/.test(c.min) || !/^\d+$/.test(c.hour) || c.dom !== '*' || c.mon !== '*') return null;
    const dow = c.dow === '6,0' ? '0,6' : c.dow;
    if (!DAYS.some(([k]) => k === dow)) return null;
    let h = +c.hour, mi = +c.min;
    if (!c.tz || c.tz === 'UTC' || c.tz === 'Etc/UTC') {
      const d = new Date(); d.setUTCHours(h, mi, 0, 0);
      if (dow !== '*' && d.getUTCDate() !== d.getDate()) return null; // the day would shift
      h = d.getHours(); mi = d.getMinutes();
    } else if (c.tz !== LOCAL_TZ) return null;
    return { h, m: mi, dow };
  }
  function describe(expr) {
    const s = simple(expr);
    if (!s) return 'Planification : ' + (expr || 'aucune');
    return DAYS.find(([k]) => k === s.dow)[1] + ' à ' + pad(s.h) + ':' + pad(s.m);
  }

  function runInfo(r) {
    if (!r) return null;
    const st = String(r.status || '').replace('ROUTINE_RUN_STATUS_', '');
    const map = { SUCCEEDED: ['ok', 'Réussie'], FAILED: ['fail', 'Échec'], RUNNING: ['running', 'En cours'], PENDING: ['running', 'En attente'], QUEUED: ['running', 'En attente'], CANCELLED: ['warn', 'Annulée'], TIMED_OUT: ['fail', 'Délai dépassé'] };
    const [cls, label] = map[st] || ['info', st ? st.toLowerCase() : 'inconnue'];
    let dur = '';
    const a = Date.parse(r.fired_at), b = Date.parse(r.finished_at);
    if (isFinite(a) && isFinite(b) && b >= a) { const s = Math.round((b - a) / 1000); dur = s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + pad(s % 60); }
    const reason = String(r.failure_reason || '').replace('ROUTINE_RUN_FAILURE_REASON_', '');
    return { cls, label, dur, at: r.fired_at, reason: reason && reason !== 'UNSPECIFIED' ? reason.toLowerCase().replace(/_/g, ' ') : '' };
  }

  // ---------- Connector ----------
  let mcp, mcpReady = false, tools = null, list = null, fetchedAt = 0, loading = false, pageError = null, timer = 0;
  const notes = {}; // per-task message: {text, err}
  const busy = {};
  async function getMcp() {
    if (mcpReady) return mcp;
    mcp = await (window.claude?.use?.('mcp') ?? null);
    mcpReady = true;
    if (mcp) {
      try {
        const r = await mcp.listTools(SERVER);
        const s = (r.servers || []).find((x) => x.server === SERVER);
        tools = new Set(s ? s.tools.map((t) => t.name) : []);
        if (s && s.authStatus === 'needs_reauth') pageError = { code: 'needs_reauth' };
      } catch { tools = null; }
    }
    return mcp;
  }
  const has = (t) => !tools || tools.size === 0 || tools.has(t); // unknown list: let the call decide

  function errText(e, write) {
    const code = e && e.code;
    switch (code) {
      case 'needs_reauth': return 'Votre connexion à Claude Code Remote a expiré : reconnectez-le dans claude.ai, Réglages → Connecteurs.';
      case 'server_not_connected': case 'server_not_found': return 'Le connecteur Claude Code Remote n’est pas disponible pour ce compte. Ajoutez-le dans claude.ai, Réglages → Connecteurs.';
      case 'selection_required': return 'Plusieurs connecteurs Claude Code Remote existent : choisissez-en un dans la fenêtre que Claude affiche, puis actualisez.';
      case 'not_in_manifest': return 'Vous avez refusé l’accès à vos tâches pour cette page. Rechargez la page pour qu’elle redemande.';
      case 'approval_required': case 'consent_required': return 'Cette action demande votre accord. Cliquez à nouveau et acceptez la demande de Claude.';
      case 'blocked_by_policy': return 'Votre organisation bloque cette action.';
      case 'tool_error': return 'Refusé : ' + String(e.message || 'erreur inconnue').slice(0, 300);
      case 'not_granted': case 'capability_disabled': case 'capability_removed': return 'La gestion des tâches n’est pas disponible dans cet affichage.';
      case 'server_unavailable': case 'upstream_error': return write ? 'Pas de réponse claire : l’action a peut-être été faite. Actualisez avant de réessayer.' : 'Service momentanément injoignable. Réessayez dans un instant.';
      default: return 'Erreur : ' + String((e && e.message) || code || 'inconnue').slice(0, 200);
    }
  }

  function unwrap(res) {
    let p = res && res.payload;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch {} }
    return p;
  }

  async function load(manual) {
    if (loading) return;
    const m = await getMcp();
    if (!m) { render(); return; }
    loading = true; if (manual) pageError = null; render();
    let tried = 0;
    for (;;) {
      try {
        const res = await m.callTool(SERVER, 'list_triggers', { limit: 100 }, { cache: false });
        const p = unwrap(res);
        const data = Array.isArray(p) ? p : (p && (p.data || p.triggers)) || [];
        list = data.filter((t) => t && validId(t.id));
        fetchedAt = Date.now(); pageError = null;
        break;
      } catch (e) {
        if (e && e.retryable && !tried++) { await new Promise((r) => setTimeout(r, Math.min(60000, e.retryAfterMs || 800 + Math.random() * 1200))); continue; }
        pageError = e || { code: 'upstream_error' };
        if (['needs_reauth', 'server_not_connected', 'not_in_manifest', 'blocked_by_policy'].includes(e && e.code)) list = null;
        break;
      }
    }
    loading = false; render();
  }

  async function act(id, tool, input, okText) {
    const m = await getMcp();
    if (!m || busy[id]) return;
    busy[id] = true; notes[id] = { text: 'En cours…' }; render();
    try {
      await m.callTool(SERVER, tool, { trigger_id: id, ...input }, { cache: false });
      notes[id] = { text: okText };
      busy[id] = false;
      await load();
      return true;
    } catch (e) {
      notes[id] = { text: errText(e, true), err: true };
      busy[id] = false; render();
      return false;
    }
  }

  // ---------- Rendering ----------
  let armed = null, armTimer = 0;
  const openPrompt = new Set();
  function card(def) {
    const t = list && list.find((x) => x.id === def.id);
    const n = notes[def.id];
    const note = n ? '<p class="tk-note' + (n.err ? ' err' : '') + '" role="status">' + esc(n.text) + '</p>' : '';
    if (!t) return '<article class="repo"><div class="hd"><h3>' + esc(def.fallback) + '</h3><span class="pill info">Introuvable</span></div><p>Cette tâche n’apparaît plus dans votre compte (supprimée ?).</p>' + note + '</article>';
    const on = t.enabled !== false;
    const ended = t.ended_reason ? 'Arrêtée : ' + String(t.ended_reason).replace(/_/g, ' ') : t.suspension_reason ? 'Suspendue : ' + String(t.suspension_reason).replace(/_/g, ' ') : '';
    const run = runInfo(t.last_run);
    const ds = t.derived_state || {};
    const model = ds.model || t.model || '';
    const prompt = ds.prompt || t.prompt || '';
    const conns = (t.mcp_connections || []).map((c) => c.name).filter(Boolean);
    const b = busy[t.id] ? ' disabled' : '';
    const fireLabel = armed === t.id ? 'Confirmer le lancement' : 'Lancer maintenant';
    return '<article class="repo tk' + (on ? '' : ' off') + '"><div class="hd"><h3>' + esc(t.name || def.fallback) + '</h3>' +
      '<span class="pill ' + (on ? 'ok' : 'warn') + '"><span class="lamp ' + (on ? 'ok' : 'warn') + '" style="margin:0;width:8px;height:8px"></span>' + (on ? 'Active' : 'En pause') + '</span></div>' +
      '<dl class="tk-dl">' +
      '<dt>Horaire</dt><dd>' + (t.cron_expression || !t.run_once_at ? esc(describe(t.cron_expression)) : 'Une seule fois') + (t.run_once_at ? ' · le ' + esc(when(t.run_once_at)) : '') + '</dd>' +
      '<dt>Prochaine</dt><dd>' + (on && t.next_run_at ? esc(when(t.next_run_at)) : '<span class="mute">' + esc(ended || 'aucune, tâche en pause') + '</span>') + '</dd>' +
      '<dt>Dernière</dt><dd>' + (run ? '<span class="pill ' + run.cls + '">' + esc(run.label) + '</span> ' + esc(when(run.at)) + (run.dur ? ' · ' + esc(run.dur) : '') + (run.reason ? ' · ' + esc(run.reason) : '') : '<span class="mute">jamais exécutée</span>') + '</dd>' +
      '</dl>' +
      '<div class="chips"><span class="chip">' + esc(modelName(model)) + '</span>' + conns.map((c) => '<span class="chip">' + esc(c) + '</span>').join('') + '</div>' +
      '<div class="row">' +
      (has('fire_trigger') ? '<button type="button" class="lnk' + (armed === t.id ? ' arm' : '') + '" data-fire="' + esc(t.id) + '"' + b + '>' + fireLabel + '</button>' : '') +
      (has('update_trigger') ? '<button type="button" class="lnk" data-toggle="' + esc(t.id) + '"' + b + '>' + (on ? 'Mettre en pause' : 'Réactiver') + '</button>' +
        '<button type="button" class="lnk" data-edit="' + esc(t.id) + '"' + b + '>Modifier</button>' : '') +
      '<button type="button" class="lnk" data-prompt="' + esc(t.id) + '" aria-expanded="' + openPrompt.has(t.id) + '">' + (openPrompt.has(t.id) ? 'Masquer les instructions' : 'Voir les instructions') + '</button>' +
      '<a class="lnk" href="https://claude.ai/code/routines/' + esc(t.id) + '" target="_blank" rel="noopener">Ouvrir dans Claude</a>' +
      (run ? '<a class="lnk" href="https://claude.ai/code" target="_blank" rel="noopener">Voir les sessions</a>' : '') +
      '</div>' + note +
      (openPrompt.has(t.id) ? '<pre data-pre="' + esc(t.id) + '"></pre>' : '') + '</article>';
  }

  function render() {
    const root = $('tasks');
    if (!root || root.closest('[data-view]').hidden) return;
    let head = '<div class="tk-head"><p class="meta">' + (loading ? 'Lecture de vos tâches…' : fetchedAt ? 'Lu ' + esc(rel(new Date(fetchedAt).toISOString())) + '. Horaires affichés à l’heure de ' + esc(LOCAL_TZ) + '.' : '') + '</p>' +
      '<button type="button" id="tkRefresh"' + (loading || !mcp ? ' disabled' : '') + '>Actualiser</button></div>';
    if (mcpReady && !mcp) {
      root.innerHTML = '<div class="empty">La gestion des tâches planifiées fonctionne quand cette appli est ouverte dans Claude (claude.ai ou l’appli Claude), avec le connecteur Claude Code Remote. Ici, utilisez <a href="https://claude.ai/code" target="_blank" rel="noopener">claude.ai/code</a>.</div>';
      return;
    }
    let body = '';
    if (pageError) body += '<div class="tk-err" role="alert">' + esc(errText(pageError, false)) + '</div>';
    if (list) {
      const defs = TASKS.slice();
      const r = list.find((x) => x.name === REFRESH_NAME);
      if (r && !defs.some((x) => x.id === r.id)) defs.push({ id: r.id, fallback: REFRESH_NAME });
      body += '<div class="repos">' + defs.map(card).join('') + '</div>';
    }
    else if (!pageError) body += '<div class="empty">' + (mcpReady ? 'Lecture de vos tâches…' : 'Connexion à Claude…') + '</div>';
    root.innerHTML = head + body;
    // Prompts are set as text, never as markup.
    root.querySelectorAll('[data-pre]').forEach((p) => {
      const t = list && list.find((x) => x.id === p.dataset.pre);
      p.textContent = (t && ((t.derived_state || {}).prompt || t.prompt)) || '(vide)';
    });
  }

  // ---------- Edit dialog ----------
  let editing = null;
  function openEdit(id) {
    const t = list && list.find((x) => x.id === id);
    if (!t) return;
    editing = t;
    const ds = t.derived_state || {};
    const s = simple(t.cron_expression);
    $('tkName').value = t.name || '';
    const days = $('tkDays');
    days.innerHTML = (s ? '' : '<option value="">Garder l’horaire actuel (' + esc(t.cron_expression || 'aucun') + ')</option>') + DAYS.map(([k, l]) => '<option value="' + k + '">' + l + '</option>').join('');
    days.value = s ? s.dow : '';
    $('tkTime').value = s ? pad(s.h) + ':' + pad(s.m) : '08:00';
    $('tkTime').disabled = !s;
    const model = ds.model || t.model || '';
    $('tkModel').innerHTML = (MODELS.some(([k]) => k === model) ? '' : '<option value="' + esc(model) + '">' + esc(model || 'par défaut') + '</option>') + MODELS.map(([k, l]) => '<option value="' + k + '">' + l + '</option>').join('');
    $('tkModel').value = model;
    $('tkPrompt').value = ds.prompt || t.prompt || '';
    $('tkMsg').textContent = ''; $('tkMsg').className = 'tk-note';
    $('tkSave').disabled = false;
    $('taskDlg').showModal();
  }
  function wire() {
    $('tkDays').addEventListener('change', (e) => { $('tkTime').disabled = !e.target.value; });
    $('tkCancel').addEventListener('click', () => $('taskDlg').close());
    $('tkForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = editing; if (!t) return;
      const ds = t.derived_state || {};
      const input = {};
      const name = $('tkName').value.trim();
      if (name && name !== t.name) input.name = name;
      const s = simple(t.cron_expression);
      const dow = $('tkDays').value, time = $('tkTime').value;
      if (dow && /^\d{2}:\d{2}$/.test(time)) {
        const [h, m] = time.split(':').map(Number);
        if (!s || s.dow !== dow || s.h !== h || s.m !== m) input.cron_expression = 'CRON_TZ=' + LOCAL_TZ + ' ' + m + ' ' + h + ' * * ' + dow;
      }
      const model = $('tkModel').value;
      if (model && model !== (ds.model || t.model || '')) input.model = model;
      const prompt = $('tkPrompt').value;
      if (prompt.trim() && prompt !== (ds.prompt || t.prompt || '')) input.prompt = prompt;
      if (!Object.keys(input).length) { $('taskDlg').close(); return; }
      $('tkSave').disabled = true; $('tkMsg').textContent = 'Enregistrement…'; $('tkMsg').className = 'tk-note';
      const ok = await act(t.id, 'update_trigger', input, 'Modifications enregistrées.');
      if (ok) $('taskDlg').close();
      else { $('tkSave').disabled = false; $('tkMsg').textContent = notes[t.id].text; $('tkMsg').className = 'tk-note err'; }
    });
    $('tasks').addEventListener('click', (e) => {
      const el = e.target.closest('button');
      if (!el) return;
      if (el.id === 'tkRefresh') { load(true); return; }
      const d = el.dataset;
      if (d.fire) {
        if (armed !== d.fire) { armed = d.fire; clearTimeout(armTimer); armTimer = setTimeout(() => { armed = null; render(); }, 5000); render(); return; }
        armed = null; clearTimeout(armTimer);
        act(d.fire, 'fire_trigger', {}, 'Exécution lancée : elle s’ouvre dans Claude Code d’ici quelques secondes.').then((ok) => { if (ok) setTimeout(() => load(), 8000); });
      } else if (d.toggle) {
        const t = list && list.find((x) => x.id === d.toggle);
        if (t) act(t.id, 'update_trigger', { enabled: t.enabled === false }, t.enabled === false ? 'Tâche réactivée.' : 'Tâche mise en pause : elle ne se lancera plus jusqu’à sa réactivation.');
      } else if (d.edit) openEdit(d.edit);
      else if (d.prompt) { openPrompt.has(d.prompt) ? openPrompt.delete(d.prompt) : openPrompt.add(d.prompt); render(); }
    });
  }

  let wired = false;
  function show() {
    if (!wired) { wire(); wired = true; }
    render();
    if (!list || Date.now() - fetchedAt > 60000) load();
    clearInterval(timer);
    timer = setInterval(() => {
      if (document.hidden || $('tasks').closest('[data-view]').hidden) return;
      if (Date.now() - fetchedAt > 120000 && !Object.values(busy).some(Boolean)) load(); else render();
    }, 30000);
  }
  // "Rafraîchir via Claude": runs the refresh task, which republishes snapshot.js.
  async function initRefresh(btn, setStatus) {
    const m = await getMcp();
    if (!m || !btn) return;
    btn.hidden = false;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      setStatus('Recherche de la tâche de relevé…');
      try {
        const p = unwrap(await m.callTool(SERVER, 'list_triggers', { limit: 100 }, { cache: false }));
        const data = Array.isArray(p) ? p : (p && p.data) || [];
        const t = data.find((x) => x && x.name === REFRESH_NAME && validId(x.id));
        if (!t) { setStatus('Tâche « ' + REFRESH_NAME + ' » introuvable dans votre compte.', true); btn.disabled = false; return; }
        await m.callTool(SERVER, 'fire_trigger', { trigger_id: t.id }, { cache: false });
        setStatus('Relevé lancé : les nouvelles données arrivent dans 2 à 5 minutes et la page se recharge d’elle-même.');
        setTimeout(() => { btn.disabled = false; }, 120000);
      } catch (e) { setStatus(errText(e, true), true); btn.disabled = false; }
    });
  }
  return { show, initRefresh };
})();
