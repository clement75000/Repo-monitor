# Monitoring de mes dépôts

Web app installable (PWA, iPhone compris) qui surveille en direct les dépôts GitHub **publics** d’un compte :

- **Aperçu** : « À faire maintenant » (CI en échec par branche, PR à relire, nouvelles issues), ce qui a changé depuis votre dernière visite, et un panneau par dépôt avec la CI de chaque branche (main, dev, PR), la prochaine étape et l’activité des 14 derniers jours. Une grille compare tous les dépôts d’un coup d’œil, y compris l’avance de dev sur main (« une version est peut-être due »).
- **Activité** : fil chronologique (pushes, PR, issues, commentaires, versions, exécutions de la CI), nouveautés marquées, vue « Par sujet » qui regroupe une issue, sa PR, la fusion et la CI ; les créations et suppressions de branches sont sous « Autres ».
- **PR et issues** : tout ce qui est ouvert, tous dépôts confondus.
- **CI** : dernières exécutions GitHub Actions groupées par branche, avec leur déclencheur, statut et durée.
- **Santé** : une liste de contrôle par dépôt (description, README, licence, CI, branche principale protégée, mises à jour des dépendances, CI au vert, PR et issues en attente), avec un lien pour corriger chaque point.
- **Agents et skills** : les agents (`.claude/agents/*.md`, `agents/` des plugins) et skills (`SKILL.md`) Claude Code, avec leur contenu.

## Installer sur iPhone

1. Ouvrir l’adresse GitHub Pages du dépôt dans **Safari**.
2. Bouton **Partager** → **Sur l’écran d’accueil**.

L’app s’ouvre en plein écran, fonctionne hors ligne (dernier relevé), se met à jour à l’ouverture puis selon l’intervalle choisi, et affiche sur son icône le nombre de dépôts dont la CI est en échec.

## Quota GitHub

Sans jeton, GitHub autorise 60 requêtes/heure. L’app ne relit un dépôt que s’il a changé : une mise à jour sans nouveauté coûte 2 requêtes. Pour beaucoup de dépôts, ajoutez dans les réglages un jeton sans aucune permission (5 000 requêtes/heure), gardé uniquement sur l’appareil.

## Fichiers

`index.html` · `app.css` · `app.js` (interface) · `monitor.js` (données suivies) · `core.js` (détection des agents et skills) · `sw.js` (hors ligne) · `snapshot.js` (relevé affiché avant la première mise à jour, généré par `node scan.mjs owner/repo --branches dev > snapshot.js` avec la CLI `gh`).
