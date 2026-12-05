# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An installable PWA ("My repositories") that watches the **public** GitHub repositories of one account: CI, PRs, issues, activity, repository health, and the Claude Code agents and skills found in the repos. It is plain static HTML/CSS/JS: no framework, no `package.json`, no build step, no dependencies, no test suite. GitHub Pages serves it straight from `main` (`.nojekyll`), so **pushing to `main` is the deployment**.

## Commands

```bash
# Syntax check (the only "lint" there is)
node --check app.js && node --check core.js && node --check monitor.js && node --check sw.js

# Rebuild the bundled data shown before the first live update (needs an authenticated `gh` CLI)
node scan.mjs owner/repo[,owner/repo2] --branches dev > snapshot.js
```

To see the app, open `index.html` from disk (`file://` works, and is the easiest way to drive it with Playwright) or serve the folder over `localhost`. The service worker only registers on `https:` or `localhost`.

## Releasing a change

Every change to a shipped file needs the cache version bumped, or installed copies keep serving the old files:

- `index.html`: every `?v=N` on the CSS and script tags.
- `sw.js`: `CACHE = 'repos-vN'` and `V = '?v=N'`, with the same N.

The user also keeps a copy of the app as a claude.ai artifact titled "My repositories". When asked to update it, republish `index.html`, `app.js` and `app.css`, plus `core.js` / `monitor.js` if they changed. Inside claude.ai the page cannot reach GitHub and shows the bundled snapshot.

## Architecture

**Script load order** (`index.html`): `core.js` → `monitor.js` → `snapshot.js` → `app.js`.

- `core.js` and `monitor.js` attach `RepoScan` and `Monitor` to `globalThis`, so they run both in the browser and in Node (`scan.mjs` imports them). Keep them free of DOM code.
  - `core.js` (`RepoScan`): finds agents (`.claude/agents/*.md`, plugin `agents/*.md`) and skills (`SKILL.md`) in a repo tree and parses their YAML front matter.
  - `monitor.js` (`Monitor`): normalises GitHub API data (`pickRepo`/`pickIssue`/`pickRun`), builds the per-repo detail (`repoDetail`), turns public events into timeline lines (`describeEvent`), and computes `alerts` ("To do now"), `health` checks (a check that doesn't apply to a repo, e.g. dependency updates with no manifest, gets `ok: null` plus an `na` reason and is left out of the score, never reported as missing), `threads` (the "By subject" grouping) and `releasePair` (main ← dev gap).
  - Both take an injected `api` object (`api.json(path)`, `api.raw(path)`). The browser builds it in `makeApi` (`app.js`, `fetch` with ETags). `scan.mjs` builds it on `gh api`.
- `snapshot.js` is generated, a single line setting `window.SNAPSHOT`. Don't edit it by hand.
- `app.js` is one block-scoped script holding all UI state and rendering:
  - **Routing:** by hash. View ids are French while the UI text is English: `apercu` (Overview), `activite` (Activity), `travaux` (PRs and issues), `ci`, `skills`, `sante` (Health), `settings`. A new view needs an entry in `VIEWS`, `TITLES`, and `SEGS` if it has segment filters, plus a `<section data-view>` and a nav link in `index.html`.
  - **Rendering:** builds HTML strings into `innerHTML`. Always pass dynamic values through `esc()` and URLs through `safeUrl()`.
  - **Re-renders:** `render()` re-runs on every data change, including mid-scan, so don't fill form fields there. The Settings form, for example, is filled only when you navigate to it, in `route()`.
- **Data flow:** at start, `state` comes from `localStorage` (`rm.state`) or else `window.SNAPSHOT`. The app probes `api.github.com/rate_limit`:
  - **Reachable:** `update()` refreshes, and `schedule()` repeats it at the chosen interval. `repoDetail` reuses the previous result when `pushed_at` is unchanged. ETag'd responses are cached in `rm.etags`, so a quiet update costs about 2 requests.
  - **Not reachable** (e.g. inside claude.ai): it shows the offline banner and offers a self-contained HTML download (`standalone()`).
- **Persistence:** everything lives in `localStorage` under `rm.*` keys:
  - `rm.state`, `rm.etags`: cached data.
  - `rm.settings`: settings without the token.
  - `rm.token`: the GitHub token, stored separately.
  - `rm.seen`: time of your last visit, used for the "New" marks.
  - `rm.layout`, `rm.actfilters`, `rm.legend`: UI preferences.

  `rm.seen` is updated by `markSeen()` when the page is hidden. In a Playwright test that reloads the page, set it with `addInitScript`, or the reload marks everything as seen.
- `sw.js` serves the app's own files network-first (with `cache: 'no-cache'`) and falls back to the cache offline. It never touches GitHub API calls.
- `app.css`: theme variables at the top (`light-dark()` colours); the phone layout is the `@media(max-width:600px)` block (bottom tab bar, header icon buttons).
