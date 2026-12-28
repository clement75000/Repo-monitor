/* Stats view: 30 days of figures from stats.json (written daily by collect-stats.mjs), drawn as SVG.
   Browser only. render() returns HTML; attach() wires the chart tooltips once. */
(function (root) {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https:\/\//.test(String(u || '')) ? esc(u) : '#');
  const nf = new Intl.NumberFormat('en-GB');
  const num = (v) => (v == null ? '—' : nf.format(v));
  const short = (v) => {
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (a >= 1e4) return Math.round(v / 1e3) + 'k';
    if (a >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(v * 10) / 10);
  };
  const signed = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + nf.format(Math.abs(v));
  const dayDate = (d) => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x); };
  const dayLabel = (d) => dayDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const dayLong = (d) => dayDate(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

  const FIELDS = ['commits', 'commitsDay', 'files', 'bytes', 'lines', 'testFiles', 'testLines', 'prsOpened', 'merged', 'issuesOpened', 'issuesClosed', 'openIssues', 'openPRs', 'stars'];

  /** Days of one repository, or of all of them added up (a day counts the repositories that existed then). */
  function series(data, repo) {
    const list = Object.entries(data.repos || {}).filter(([n, r]) => (!repo || n === repo) && Array.isArray(r.days));
    if (!list.length) return [];
    const days = list[0][1].days.map((p) => p.d);
    return days.map((d, i) => {
      const out = { d };
      for (const k of FIELDS) {
        const vals = list.map(([, r]) => r.days[i] && r.days[i].d === d ? r.days[i][k] : null).filter((v) => v != null);
        out[k] = vals.length ? vals.reduce((a, b) => a + b, 0) : null;
      }
      return out;
    });
  }
  const col = (days, k) => days.map((p) => p[k]);
  const first = (vals) => vals.find((v) => v != null);
  const last = (vals) => { for (let i = vals.length - 1; i >= 0; i--) if (vals[i] != null) return vals[i]; return null; };
  const sum = (vals) => vals.reduce((a, v) => a + (v || 0), 0);

  // ---------- Charts ----------
  function niceStep(span) {
    const raw = span / 3 || 1, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  }
  /**
   * A line or bar chart over the days.
   *   o: { w, h, days, kind: 'line' | 'bar', series: [{ name, cls, values }], label }
   */
  function chart(o) {
    const W = Math.max(240, Math.round(o.w)), H = o.h || 150;
    const n = o.days.length;
    const all = o.series.flatMap((s) => s.values).filter((v) => v != null);
    if (!all.length) return '<p class="st-none">No figures for these days.</p>';
    let lo = o.kind === 'bar' ? 0 : Math.min(...all), hi = Math.max(...all, o.kind === 'bar' ? 1 : -Infinity);
    if (o.kind !== 'bar') { const pad = (hi - lo) * 0.15 || Math.max(1, Math.abs(hi) * 0.05); lo = Math.max(0, lo - pad); hi += pad; }
    const step = Math.max(1, niceStep(hi - lo)); // every figure is a count
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    if (hi === lo) hi = lo + step;
    const ticks = [];
    for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
    const padL = Math.max(...ticks.map((t) => short(t).length)) * 7 + 12, padR = 8, padT = 8, padB = 22;
    const iw = W - padL - padR, ih = H - padT - padB;
    const y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;
    const band = iw / n;
    const xc = (i) => (o.kind === 'bar' ? padL + band * (i + 0.5) : padL + (n > 1 ? (i * iw) / (n - 1) : iw / 2));
    let svg = ticks.map((t) => '<line class="st-gl" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '"/>' +
      '<text class="st-tick" x="' + (padL - 6) + '" y="' + (y(t) + 4).toFixed(1) + '" text-anchor="end">' + esc(short(t)) + '</text>').join('');
    [[0, 'start'], [Math.floor((n - 1) / 2), 'middle'], [n - 1, 'end']].forEach(([i, anchor]) => {
      const x = anchor === 'start' ? padL : anchor === 'end' ? W - padR : xc(i);
      svg += '<text class="st-tick" x="' + x.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '">' + esc(dayLabel(o.days[i])) + '</text>';
    });
    if (o.kind === 'bar') {
      const bw = Math.max(1, (band * 0.78) / o.series.length);
      o.series.forEach((s, k) => s.values.forEach((v, i) => {
        if (!v) return;
        const x = padL + band * i + band * 0.11 + bw * k, top = Math.min(y(v), y(lo) - 1.5);
        svg += '<rect class="st-bar ' + s.cls + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (y(lo) - top).toFixed(1) + '" rx="1"/>';
      }));
    } else {
      o.series.forEach((s) => {
        let d = '', pen = false;
        s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += (pen ? 'L' : 'M') + xc(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; });
        svg += '<path class="st-line ' + s.cls + '" d="' + d + '"/>';
        const li = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v != null);
        if (li < s.values.length) svg += '<circle class="st-dot ' + s.cls + '" cx="' + xc(li).toFixed(1) + '" cy="' + y(s.values[li]).toFixed(1) + '" r="3"/>';
      });
    }
    // One hover zone per day, carrying its values.
    svg += o.days.map((d, i) => '<rect class="st-hit" x="' + (padL + band * i - (o.kind === 'bar' ? 0 : band / 2)).toFixed(1) + '" y="' + padT + '" width="' + band.toFixed(1) + '" height="' + ih + '" data-tip="' +
      esc(dayLong(d) + '\n' + o.series.map((s) => s.name + ': ' + num(s.values[i])).join('\n')) + '"/>').join('');
    const summary = o.series.map((s) => s.name + ' ' + num(first(s.values)) + ' to ' + num(last(s.values))).join(', ');
    return '<svg class="st-svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(o.label + ' over ' + n + ' days: ' + summary) + '">' + svg + '</svg>';
  }
  const legend = (list) => '<div class="st-legend">' + list.map(([cls, name]) => '<span><i class="st-key ' + cls + '"></i>' + esc(name) + '</span>').join('') + '</div>';
  function card(title, note, body, keys, span) {
    return '<section class="st-card"' + (span > 1 ? ' style="grid-column:span ' + span + '"' : '') + '><header><h3>' + esc(title) + '</h3>' + (note ? '<small>' + esc(note) + '</small>' : '') + '</header>' + (keys ? legend(keys) : '') + '<div class="st-plot">' + body + '<div class="st-tip" hidden></div></div></section>';
  }

  // ---------- The view ----------
  function kpi(label, value, sub, cls) {
    return '<div class="st-kpi"><span>' + esc(label) + '</span><b>' + esc(value) + '</b><small class="' + (cls || '') + '">' + esc(sub) + '</small></div>';
  }
  function change(vals, unit) {
    const a = first(vals), b = last(vals);
    if (a == null || b == null) return 'no history yet';
    return signed(b - a) + (unit ? ' ' + unit : '');
  }

  /**
   * HTML of the Stats view.
   *   data: stats.json; opts: { repo: '' for all, width, ago(ts) }
   */
  function render(data, opts) {
    const o = opts || {};
    if (!data || !data.repos || !Object.keys(data.repos).length) {
      return '<div class="empty">No statistics yet. They are gathered once a day by the Claude scheduled task and saved in <code>stats.json</code> next to the app.</div>';
    }
    const names = Object.keys(data.repos);
    const repo = o.repo && data.repos[o.repo] ? o.repo : '';
    const days = series(data, repo);
    if (!days.length) return '<div class="empty">No statistics for this repository yet: it is not in the list the scheduled task gathers.</div>';
    const keys = days.map((p) => p.d);
    const age = Date.now() - Date.parse(data.generatedAt);
    const stale = age > 36 * 3600 * 1000;
    const errors = names.filter((n) => (!repo || n === repo) && data.repos[n].error);

    const lines = col(days, 'lines'), tests = col(days, 'testLines'), files = col(days, 'files'), commits = col(days, 'commits');
    const L = last(lines), T = last(tests);
    const head = '<p class="st-meta' + (stale ? ' stale' : '') + '">' + (stale ? '<b>Not updated since ' + esc(o.ago ? o.ago(data.generatedAt) : data.generatedAt) + '.</b> ' : 'Gathered ' + esc(o.ago ? o.ago(data.generatedAt) : data.generatedAt) + ' by the daily scheduled task. ') +
      'Days end at midnight, ' + esc(data.timeZone || 'UTC') + ' time. Lock files, minified and binary files are left out of the lines.' +
      (errors.length ? ' <span class="st-err">Not read this time, older figures kept: ' + errors.map((n) => esc(n.split('/')[1]) + ' (' + esc(data.repos[n].error) + ')').join(', ') + '.</span>' : '') + '</p>';

    const kpis = '<div class="sechead"><h2 class="sec">Today <small class="secnote">and the change over 30 days</small></h2></div><div class="st-kpis">' +
      kpi('Lines of code', L == null ? '—' : short(L), change(lines)) +
      kpi('Tests', L ? Math.round((100 * T) / L) + ' %' : '—', T == null ? '' : short(T) + ' lines') +
      kpi('Files', num(last(files)), change(files)) +
      kpi('Commits', num(last(commits)), signed(sum(col(days, 'commitsDay')))) +
      kpi('PRs merged', num(sum(col(days, 'merged'))), 'in 30 days') +
      kpi('Open issues', num(last(col(days, 'openIssues'))), change(col(days, 'openIssues'))) +
      kpi('Open PRs', num(last(col(days, 'openPRs'))), change(col(days, 'openPRs'))) +
      kpi('Stars', num(last(col(days, 'stars'))), change(col(days, 'stars'))) + '</div>';

    // As many chart columns as fit, up to four.
    const W = o.width || 800, cols = W >= 1500 ? 4 : W >= 1000 ? 3 : W >= 620 ? 2 : 1;
    const w = (W - (cols - 1) * 12) / cols - 30;
    const C = (kind, label, s, extra) => chart({ w, days: keys, kind, label, series: s, ...extra });
    // The first chart takes the cells the others would leave empty in its row.
    const others = sum(col(days, 'stars')) ? 6 : 5, span = cols - (others % cols);
    const charts = '<div class="st-grid" style="--cols:' + cols + '">' +
      card('Lines of code', 'all text files at the end of each day', C('line', 'Lines of code', [{ name: 'All lines', cls: 's1', values: lines }, { name: 'Tests', cls: 's2', values: tests }], { w: w * span + (span - 1) * 42 }), [['s1', 'All lines'], ['s2', 'Tests']], span) +
      card('Commits per day', 'on the default branch', C('bar', 'Commits per day', [{ name: 'Commits', cls: 's1', values: col(days, 'commitsDay') }])) +
      card('Open issues and pull requests', 'at the end of each day', C('line', 'Open issues and pull requests', [{ name: 'Issues', cls: 'si', values: col(days, 'openIssues') }, { name: 'Pull requests', cls: 'sp', values: col(days, 'openPRs') }]), [['si', 'Issues'], ['sp', 'Pull requests']]) +
      card('Pull requests merged per day', '', C('bar', 'Pull requests merged per day', [{ name: 'Merged', cls: 'sm', values: col(days, 'merged') }])) +
      card('Issues opened and closed per day', '', C('bar', 'Issues opened and closed per day', [{ name: 'Opened', cls: 'si', values: col(days, 'issuesOpened') }, { name: 'Closed', cls: 'sm', values: col(days, 'issuesClosed') }]), [['si', 'Opened'], ['sm', 'Closed']]) +
      card('Files', 'tracked files, vendored folders left out', C('line', 'Files', [{ name: 'Files', cls: 's1', values: files }])) +
      (sum(col(days, 'stars')) ? card('Stars', '', C('line', 'Stars', [{ name: 'Stars', cls: 's1', values: col(days, 'stars') }])) : '') +
      '</div>';

    // Old or partly read figures are said first; otherwise the method is a footnote.
    const warn = stale || errors.length;
    return (warn ? head : '') + kpis + charts + (repo ? details(data.repos[repo]) : table(data, names)) + (warn ? '' : head);
  }

  /** Lines by file type and the largest files of one repository. */
  function details(r) {
    const now = r.now || {};
    const langs = now.languages || [], big = now.largest || [];
    if (!langs.length) return '';
    const max = Math.max(...langs.map((l) => l.lines), 1);
    const gh = (r.url || '') + '/blob/' + encodeURIComponent(now.head || r.default_branch || 'main') + '/';
    return '<div class="st-grid two">' +
      '<section class="st-card"><header><h3>Lines by file type</h3><small>today</small></header><ul class="st-hbars">' + langs.map((l) =>
        '<li><span class="nm">' + esc(l.ext) + '</span><span class="tr"><i style="width:' + Math.max(1, (100 * l.lines) / max).toFixed(1) + '%"></i></span><span class="v">' + num(l.lines) + '</span></li>').join('') + '</ul></section>' +
      '<section class="st-card"><header><h3>Largest files</h3><small>lines</small></header><ol class="st-files">' + big.map((f) =>
        '<li><a href="' + safeUrl(gh + f.path.split('/').map(encodeURIComponent).join('/')) + '" target="_blank" rel="noopener">' + esc(f.path) + '</a><span class="v">' + num(f.lines) + '</span></li>').join('') + '</ol></section></div>';
  }

  /** One row per repository, for "All repositories". */
  function table(data, names) {
    const rows = names.map((n) => {
      const d = data.repos[n].days || [];
      const v = (k) => last(col(d, k)), dl = first(col(d, 'lines'));
      const L = v('lines'), T = v('testLines');
      return { n, L, delta: L != null && dl != null ? L - dl : null, files: v('files'), tests: L ? Math.round((100 * T) / L) : null, c30: sum(col(d, 'commitsDay')), iss: v('openIssues'), prs: v('openPRs'), stars: v('stars') };
    }).sort((a, b) => (b.L || 0) - (a.L || 0));
    return '<section class="st-card st-table"><header><h3>By repository</h3><small>today, and change over 30 days</small></header><div class="gridwrap"><table class="grid"><thead><tr><th scope="col">Repository</th><th scope="col" class="num">Lines</th><th scope="col" class="num">30 days</th><th scope="col" class="num">Files</th><th scope="col" class="num">Tests</th><th scope="col" class="num">Commits, 30 days</th><th scope="col" class="num">Open issues</th><th scope="col" class="num">Open PRs</th><th scope="col" class="num">Stars</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><th scope="row"><button type="button" class="lnk" data-focus="' + esc(r.n) + '" data-go="stats">' + esc(r.n.split('/')[1]) + '</button></th><td class="num">' + num(r.L) + '</td><td class="num mute">' + (r.delta == null ? '—' : signed(r.delta)) + '</td><td class="num">' + num(r.files) +
        '</td><td class="num">' + (r.tests == null ? '—' : r.tests + ' %') + '</td><td class="num">' + num(r.c30) + '</td><td class="num">' + num(r.iss) + '</td><td class="num">' + num(r.prs) + '</td><td class="num">' + num(r.stars) + '</td></tr>').join('') +
      '</tbody></table></div></section>';
  }

  /** Tooltips: one listener on the view's container, for every chart drawn in it. */
  function attach(el) {
    const hide = (plot) => { const t = plot && plot.querySelector('.st-tip'); if (t) t.hidden = true; el.querySelectorAll('.st-hit.on').forEach((r) => r.classList.remove('on')); };
    const show = (e) => {
      const hit = e.target.closest && e.target.closest('.st-hit');
      const plot = e.target.closest && e.target.closest('.st-plot');
      if (!hit || !plot) { el.querySelectorAll('.st-plot').forEach(hide); return; }
      const tip = plot.querySelector('.st-tip');
      el.querySelectorAll('.st-hit.on').forEach((r) => { if (r !== hit) r.classList.remove('on'); });
      hit.classList.add('on');
      const lines = hit.getAttribute('data-tip').split('\n');
      tip.replaceChildren(...lines.map((l, i) => { const d = document.createElement(i ? 'div' : 'b'); d.textContent = l; return d; }));
      tip.hidden = false;
      const pr = plot.getBoundingClientRect(), hr = hit.getBoundingClientRect();
      const x = hr.left - pr.left + hr.width / 2;
      tip.style.left = Math.min(Math.max(0, x - tip.offsetWidth / 2), pr.width - tip.offsetWidth) + 'px';
      tip.style.top = '-4px';
      tip.style.transform = 'translateY(-100%)';
    };
    el.addEventListener('pointermove', show);
    el.addEventListener('pointerdown', show); // a tap shows the day's figures too
    el.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && el.querySelectorAll('.st-plot').forEach(hide));
  }

  root.StatsView = { render, attach, series, chart };
})(typeof globalThis !== 'undefined' ? globalThis : this);
