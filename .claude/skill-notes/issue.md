# Issue notes: Repo-monitor

For the `issues:issue` and `issues:issue-reviewer` skills (clement75000/Claude-Skills).

## Branches

No `dev` branch: fix PRs go straight to `main`, and GitHub closes an issue itself when the PR
merges. There is no fixed-on-dev state. **Pushing to `main` is the deployment** (GitHub Pages
serves it), so a reviewed PR is the only way in.

## Triage

- Small feature: fits an existing view or the Settings page. Large: a new view, a new data source,
  a change to the data model.
- Always-valid won't-fix reasons: it needs a server or backend, or watching private repositories
  through a shared service (the app reads the public GitHub API from the browser, with an optional
  token kept on the device). Anything that needs a framework, a build step or a dependency is a
  decision for the user: list it in the report instead of closing.
- Ask the reporter for: steps, which view, browser and device, installed as an app or not, whether
  a token is set (never the token itself), and a screenshot.
- A large-feature design comment says which of `core.js`, `monitor.js`, `stats.js`, `app.js`,
  `app.css` and `index.html` it touches, the GitHub API calls it adds and what they cost in rate
  limit, what goes in `localStorage`, and how it looks on a phone.

## Code map

GitHub API through `makeApi` (`app.js`) → normalising and analysis in `monitor.js` (`pickRepo`,
`pickIssue`, `pickRun`, `repoDetail`, `describeEvent`, `alerts`, `health`, `threads`,
`releasePair`) and agent/skill discovery in `core.js` → the view rendered in `app.js` (routing by
hash, `render()`), styled in `app.css`; the Stats page in `stats.js` from `stats.json`. `core.js` and
`monitor.js` also run in Node (`scan.mjs`): keep them free of DOM code. A root cause is "suspected"
when only the live GitHub API, a token or the installed app on a phone can confirm it.

## Tests and fix rules

- There is no test suite, and none is to be added. Reproduce instead: open `index.html` from disk
  (`file://`) in Playwright (Chromium is pre-installed in cloud sessions), go to the view, and see
  the problem; it shows the bundled `snapshot.js` data when the API can't be reached. For logic in
  `monitor.js` or `core.js`, a short Node script that loads them (as `scan.mjs` does) with a fake
  `api` object reproduces it without the network. Keep these scripts out of the repository.
- Plain HTML/CSS/JS, no framework, no dependency, no build step; dynamic values through `esc()` and
  URLs through `safeUrl()`; don't fill form fields in `render()`; a new view needs `VIEWS`,
  `TITLES`, `SEGS`, a `<section data-view>` and a nav link; the phone layout is the
  `@media(max-width:600px)` block. Never edit `snapshot.js` or `stats.json` by hand.
- **Every change to a shipped file bumps the cache version**: every `?v=N` in `index.html`, and
  `CACHE = 'repos-vN'` and `V = '?v=N'` in `sw.js`, all with the same new N.
- Behaviour or architecture changed → update `CLAUDE.md` and `README.md`.

## Verify

```sh
node --check app.js && node --check core.js && node --check monitor.js && node --check stats.js && node --check sw.js
```

Then drive the fixed view in Playwright from `file://`: at a desktop size and at 360 px wide, in
light and dark colour schemes when the look changed, with no console errors. Take screenshots at
deviceScaleFactor 1 and look at them. In a test that reloads the page, set `rm.seen` with
`addInitScript`. Check the `?v=` bump matches in `index.html` and `sw.js`.

## Not verifiable here

The live API, a token, or the installed app on a phone. Merging deploys it; installed copies update
on their next load thanks to the cache bump.

## Review

- Allowed read-only checks: `node --check`, and Playwright or Node scripts that only read the app,
  written in a scratch folder outside the repository. Open `index.html` from `file://` and look at
  the fixed view at desktop size and at 360 px wide; check the console for errors.
- Correctness: no data, API unreachable, rate limited, empty repositories, a token or not; the
  snapshot fallback, ETag caching, `repoDetail` reuse when `pushed_at` is unchanged, re-renders
  mid-scan, `localStorage` keys (`rm.*`) and data saved by older versions.
- Security: every dynamic value through `esc()`, every URL through `safeUrl()`; the token never
  leaves `rm.token` and the `Authorization` header to `api.github.com`; the Content-Security-Policy
  in `index.html` still holds without loosening. A missing `esc()`/`safeUrl()` is a blocker.
- Release rules: every `?v=N` in `index.html`, `CACHE` and `V` in `sw.js` bumped to the same new N
  (missing or mismatched: blocker); `snapshot.js` and `stats.json` not edited by hand; `core.js` and
  `monitor.js` free of DOM code; `sw.js` still leaves GitHub API calls alone.
- Look and access: the phone layout, light and dark themes (`light-dark()` variables), keyboard and
  screen-reader access. A new framework, build step or dependency is out of scope.

## Commits and PR

Scopes like `activity`, `stats`, `skills`, `health`. In the PR, say what must be re-tested on the
live app.
