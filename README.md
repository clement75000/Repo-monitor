# Agents et skills GitHub

Web app installable (PWA) qui liste en direct les **agents** (`.claude/agents/*.md`, `agents/` des plugins) et les **skills** (`SKILL.md`) Claude Code des dépôts **publics** d’un compte GitHub.

## Installer sur iPhone

1. Ouvrir l’adresse GitHub Pages du dépôt dans **Safari**.
2. Bouton **Partager** → **Sur l’écran d’accueil**.

L’app s’ouvre en plein écran, fonctionne hors ligne (dernier relevé) et se met à jour au lancement puis toutes les 10 minutes.

## Fonctionnement

- Aucune connexion ni jeton : seule l’API publique de GitHub est utilisée (60 requêtes/heure ; les données inchangées sont revalidées sans consommer ce quota).
- `index.html` : l’interface · `core.js` : détection et lecture des fichiers · `sw.js` : mode hors ligne · `snapshot.js` : relevé affiché avant la première mise à jour.
- `scan.mjs` : régénère `snapshot.js` avec la CLI `gh` (`node scan.mjs owner/repo,owner/repo2 --branches dev > snapshot.js`).
