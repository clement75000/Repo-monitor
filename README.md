# My repositories

An installable web app (PWA, iPhone included) that watches the **public** GitHub repositories of one account, live:

- **Overview**: "To do now" (failing CI per branch, PRs to review, new issues, a release that may be due), what changed since your last visit, and every repository in a grid (CI on main and dev, PRs, issues, how far dev is ahead of main, health score, last push) or as cards.
- **Activity**: the timeline of pushes, PRs, issues, comments, releases and CI runs, with new items marked. The "By subject" view groups an issue, the PR that fixes it (recognised from its branch name, e.g. `fix/87-…`), the merge and the CI runs that followed. Branch creations and deletions sit under "Other".
- **PRs and issues**: everything open, across all repositories.
- **CI**: the latest GitHub Actions runs, grouped by branch, with their trigger, status and duration.
- **Health**: a checklist per repository (description, README, licence, CI, protected default branch, dependency updates, green CI, waiting PRs, forgotten issues), with a link to fix each point.
- **Stats**: 30 days of history per repository or for all of them: lines of code and test lines, files, commits per day, open issues and PRs, PRs merged, issues opened and closed, stars, then lines by file type and the largest files. A Claude scheduled task gathers them every day into `stats.json` (see below); the **Refresh stats** button gathers them again on demand through the `Stats` GitHub Actions workflow, given a token with Actions: read and write on this repository.
- **Agents and skills**: the Claude Code agents (`.claude/agents/*.md`, plugin `agents/`) and skills (`SKILL.md`) found in the repositories, with their content.

## Install on iPhone

1. Open the repository's GitHub Pages address in **Safari**.
2. **Share** button → **Add to Home Screen**.

The app opens full screen, works offline (last data read), updates when opened and then at the interval you choose, and shows on its icon how many repositories have failing CI or PRs waiting.

## GitHub quota

Without a token, GitHub allows 60 requests/hour. The app only re-reads a repository when it has changed: an update with nothing new costs 2 requests. For many repositories, add a token with no permissions in Settings (5,000 requests/hour); it is kept only on the device.

## Files

`stats.js` (Stats view and its charts) · `collect-stats.mjs` (gathers `stats.json`: `node collect-stats.mjs owner/repo[,owner/repo2] --out stats.json`, needs `git` and the `gh` CLI) · `index.html` · `app.css` · `app.js` (interface) · `monitor.js` (data that is followed, health checks, subjects) · `core.js` (agent and skill detection) · `sw.js` (offline) · `snapshot.js` (data shown before the first update, built with `node scan.mjs owner/repo[,owner/repo2] --branches dev > snapshot.js` and the `gh` CLI).

## Licence

Copyright (C) 2026 clement75000

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, version 3 only (GPL-3.0-only). It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full text.
