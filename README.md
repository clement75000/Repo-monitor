# Monitoring de mes dépôts

Web app installable (PWA, iPhone compris) qui surveille en direct les dépôts GitHub **publics** d’un compte :

- **Aperçu** : chiffres clés, alertes (CI en échec, PR en attente depuis plus de 7 jours, dépôt inactif depuis 90 jours), un panneau par dépôt avec l’état de la CI et l’activité des 14 derniers jours.
- **Activité** : fil chronologique (pushes, PR, issues, commentaires, versions, exécutions de la CI).
- **Issues et PR** : tout ce qui est ouvert, tous dépôts confondus.
- **CI** : dernières exécutions GitHub Actions, statut, branche, durée.
- **Agents et skills** : les agents (`.claude/agents/*.md`, `agents/` des plugins) et skills (`SKILL.md`) Claude Code, avec leur contenu.
- **Tâches planifiées** : les deux tâches cloud Remote Cockpit (traitement des issues, rapport quotidien) : état, prochaine et dernière exécution, lancer maintenant, pause, modifier l’horaire, le modèle et les instructions. Ne fonctionne que dans Claude (connecteur Claude Code Remote) ; ailleurs, l’onglet renvoie vers claude.ai/code.

## Installer sur iPhone

1. Ouvrir l’adresse GitHub Pages du dépôt dans **Safari**.
2. Bouton **Partager** → **Sur l’écran d’accueil**.

L’app s’ouvre en plein écran, fonctionne hors ligne (dernier relevé), se met à jour à l’ouverture puis selon l’intervalle choisi, et affiche sur son icône le nombre de dépôts dont la CI est en échec.

## Quota GitHub

Sans jeton, GitHub autorise 60 requêtes/heure. L’app ne relit un dépôt que s’il a changé : une mise à jour sans nouveauté coûte 2 requêtes. Pour beaucoup de dépôts, ajoutez dans les réglages un jeton sans aucune permission (5 000 requêtes/heure), gardé uniquement sur l’appareil.

## Fichiers

`index.html` · `app.css` · `app.js` (interface) · `monitor.js` (données suivies) · `core.js` (détection des agents et skills) · `tasks.js` (tâches planifiées) · `sw.js` (hors ligne) · `snapshot.js` (relevé affiché avant la première mise à jour, généré par `node scan.mjs owner/repo --branches dev > snapshot.js` avec la CLI `gh`).
