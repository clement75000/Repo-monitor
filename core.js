/* Shared scanning logic: used by index.html (browser) and scan.mjs (Node). */
(function (root) {
  'use strict';

  const SKILL_RE = /(^|\/)SKILL\.md$/i;
  const CLAUDE_AGENT_RE = /(^|\/)\.claude\/agents\/.+\.md$/i;
  const PLUGIN_AGENT_RE = /(^|\/)agents\/[^/]+\.md$/i;
  const PLUGIN_MANIFEST_RE = /(^|\/)\.claude-plugin\/plugin\.json$/i;
  const SKIP_DIRS = /(^|\/)(node_modules|vendor|dist|build|\.git)\//;

  function dirname(p) {
    const i = p.lastIndexOf('/');
    return i < 0 ? '' : p.slice(0, i);
  }
  function basename(p) {
    return p.slice(p.lastIndexOf('/') + 1);
  }

  /** Paths of the tree worth reading, with plugin roots for context. */
  function candidates(paths) {
    const pluginRoots = paths
      .filter((p) => PLUGIN_MANIFEST_RE.test(p))
      .map((p) => dirname(dirname(p)));
    const list = [];
    for (const p of paths) {
      if (SKIP_DIRS.test(p)) continue;
      if (SKILL_RE.test(p)) list.push({ path: p, kind: 'skill' });
      else if (CLAUDE_AGENT_RE.test(p)) list.push({ path: p, kind: 'agent' });
      else if (PLUGIN_AGENT_RE.test(p) && !/readme\.md$/i.test(p)) list.push({ path: p, kind: 'agent?' });
    }
    return { list, pluginRoots };
  }

  function unquote(v) {
    const t = v.trim();
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1);
    }
    return t;
  }

  /** Minimal YAML front-matter reader: scalars, quoted, folded/literal blocks, lists. */
  function parseFrontmatter(text) {
    const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\s*(\r?\n|$)/.exec(text);
    if (!m) return { data: {}, body: text };
    const lines = m[1].split(/\r?\n/);
    const data = {};
    for (let i = 0; i < lines.length; i++) {
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
      if (!kv) continue;
      const key = kv[1];
      let val = kv[2];
      if (/^[>|][-+]?$/.test(val) || val === '') {
        const block = [];
        const isList = [];
        while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === '')) {
          i++;
          const l = lines[i].trim();
          if (l.startsWith('- ')) isList.push(unquote(l.slice(2)));
          else block.push(l);
        }
        if (isList.length) data[key] = isList;
        else data[key] = val.startsWith('|') ? block.join('\n').trim() : block.join(' ').replace(/\s+/g, ' ').trim();
      } else if (/^\[.*\]$/.test(val.trim())) {
        data[key] = val.trim().slice(1, -1).split(',').map(unquote).filter(Boolean);
      } else {
        data[key] = unquote(val);
      }
    }
    return { data, body: text.slice(m[0].length) };
  }

  function listify(v) {
    if (v == null || v === '') return [];
    return Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean);
  }

  function scopeOf(path, kind, pluginRoots) {
    const plugin = pluginRoots
      .filter((r) => r === '' || path.startsWith(r + '/'))
      .sort((a, b) => b.length - a.length)[0];
    const claudeIdx = path.indexOf('.claude/');
    if (claudeIdx >= 0) {
      const sub = path.slice(0, claudeIdx).replace(/\/$/, '');
      return sub ? 'Projet · ' + sub : 'Projet';
    }
    if (plugin !== undefined) return 'Plugin · ' + (plugin ? basename(plugin) : 'racine');
    return kind === 'skill' ? 'Autre emplacement' : 'Plugin';
  }

  /** Turn a file into a catalogue entry, or null when it is not one. */
  function toItem(c, text, ctx) {
    const { data, body } = parseFrontmatter(text);
    let kind = c.kind;
    if (kind === 'agent?') {
      const inPlugin = ctx.pluginRoots.some((r) => dirname(dirname(c.path)) === r);
      if (!inPlugin && !(data.name && data.description)) return null;
      kind = 'agent';
    }
    const fallback = kind === 'skill' ? basename(dirname(c.path)) || ctx.repo : basename(c.path).replace(/\.md$/i, '');
    return {
      kind,
      name: String(data.name || fallback),
      description: String(data.description || ''),
      model: data.model ? String(data.model) : '',
      tools: listify(kind === 'skill' ? data['allowed-tools'] : data.tools),
      scope: scopeOf(c.path, kind, ctx.pluginRoots),
      repo: ctx.owner + '/' + ctx.repo,
      branch: ctx.branch,
      path: c.path,
      url: 'https://github.com/' + ctx.owner + '/' + ctx.repo + '/blob/' + encodeURIComponent(ctx.branch) + '/' + c.path.split('/').map(encodeURIComponent).join('/'),
      body: body.trim().slice(0, 20000),
    };
  }

  /** Run fn over items with a fixed concurrency. */
  async function pool(items, size, fn) {
    const out = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
    return out;
  }

  /**
   * Scan one repository on the given branches.
   * api.json(path) -> parsed JSON (throws {status}); api.raw(path) -> text.
   */
  async function scanRepo(api, owner, repo, branches, onTree) {
    const items = [];
    const seen = new Map();
    for (const branch of branches) {
      let tree;
      try {
        tree = await api.json('/repos/' + owner + '/' + repo + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1');
      } catch (e) {
        if (e && (e.status === 404 || e.status === 409 || e.status === 422)) continue; // no such branch, or empty repo
        throw e;
      }
      const paths = (tree.tree || []).filter((t) => t.type === 'blob').map((t) => t.path);
      if (onTree) onTree(branch, paths);
      const shas = new Map((tree.tree || []).map((t) => [t.path, t.sha]));
      const { list, pluginRoots } = candidates(paths);
      const ctx = { owner, repo, branch, pluginRoots };
      const fresh = list.filter((c) => {
        const prev = seen.get(c.path);
        if (prev && prev.item) {
          prev.item.branches.push(branch);
          if (prev.sha !== shas.get(c.path)) prev.item.differs = true;
          return false;
        }
        return true;
      });
      const got = await pool(fresh, 4, async (c) => {
        const text = await api.raw('/repos/' + owner + '/' + repo + '/contents/' + c.path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(branch));
        const item = toItem(c, text, ctx);
        if (item) item.branches = [branch];
        seen.set(c.path, { sha: shas.get(c.path), item });
        return item;
      });
      for (const it of got) if (it) items.push(it);
      if (tree.truncated) items.push({ kind: 'warning', repo: owner + '/' + repo, branch, text: 'Arborescence tronquée par GitHub : liste peut-être incomplète.' });
    }
    return items;
  }

  root.RepoScan = { candidates, parseFrontmatter, toItem, scanRepo, pool };
})(typeof globalThis !== 'undefined' ? globalThis : this);
