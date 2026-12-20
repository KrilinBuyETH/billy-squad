# Skills : conception (étude @dev2, 13/12/2026)

Sources : [doc Claude Code](https://code.claude.com/docs/en/skills.md), [doc Codex](https://learn.chatgpt.com/docs/build-skills.md).
Un skill = un dossier avec un fichier `SKILL.md` (+ éventuellement des scripts). Même format pour les deux.

## Où chacun les lit

| | Claude Code | Codex |
|---|---|---|
| Projet | `.claude/skills/` (dossier de lancement et parents jusqu'à la racine Git) | `.agents/skills/` (idem) |
| Personnel | `~/.claude/skills/` | `~/.agents/skills/` |
| Intégrés | skills fournis, plugins, synchronisés de claude.ai (`skills/synced/`) | skills système (`~/.codex/skills/.system/`), plugins |
| Même nom deux fois | **le personnel passe avant le projet** | les deux restent visibles |
| Désactiver | `skillOverrides: {"nom": "off"}` dans `.claude/settings.local.json` | `[[skills.config]]` dans `~/.codex/config.toml` (global ; au niveau projet : **non confirmé**) |

Frontmatter : mettre toujours `name` et `description` (obligatoires pour Codex). La liste des descriptions a un budget (Claude ~1 %, Codex ~2 % du contexte) : peu de skills actifs, descriptions courtes.

## Proposition

**Catalogue unique** dans les données de l'application : `%APPDATA%\BillySquad\skills\<id>\`, avec un `catalog.json` :
`{ id, name, description, domain, repo, commit, sha256, status: "a-relire" | "approuve", alerts: [] }`.

**Activer pour un projet** = copier le dossier dans `<projet>/.claude/skills/<name>/` **et** `<projet>/.agents/skills/<name>/`, avec un fichier témoin `.squad-skill.json`.
- Copie plutôt que lien : marche partout, le projet reste autonome.
- Désactiver ne supprime qu'un dossier qui porte le témoin. Jamais un skill écrit par le joueur.
- On ne touche **jamais** à `~/.claude`, `~/.agents` ni `~/.codex`.

**Règles de conflit** (vérifiées avant d'activer) :
1. Un seul skill actif par `domain`.
2. Nom comparé sans tenir compte des majuscules avec : les skills actifs, ceux déjà dans le projet (et ses parents), `~/.claude/skills`, `~/.agents/skills`, les skills système Codex. En cas de doublon : refus avec une explication (on ne renomme pas en douce).
3. Les skills synchronisés de claude.ai n'entrent pas en conflit de nom chez Claude (préfixe `anthropic-skills:`), mais peuvent faire doublon de fonction : simple avertissement.

**Relecture d'un skill venu de GitHub** (statut `a-relire` tant que le joueur n'a pas accepté) :
- télécharger le zip d'un **commit précis** (pas de `git clone`, aucun script lancé) ;
- refuser les liens symboliques et les chemins qui sortent du dossier ;
- signaler : fichiers exécutables/scripts, champs `allowed-tools`, `hooks`, `shell` (ils donnent des droits), et la syntaxe `` !`commande` `` que **Claude exécute tout seul au chargement** ;
- une mise à jour (commit différent) repasse en `a-relire`.

## À vérifier avant de coder (étape 3)
- Codex peut-il désactiver un skill par projet ? Sinon un skill personnel du joueur reste visible chez Codex.
- Codex lit-il `~/.agents/skills/synced/` (présent sur ce PC) ?
- Le chef sauvegarde avec `git add -A` : les skills activés seront dans le Git du projet. Proposé : les garder (le projet reste complet).

## Découpage
Code dans `app/skills/` (modules Node : catalogue, vérification, activation), appelé par `main/` ; @dev ajoute `squad.skills.*` dans `preload.js`. Les liens des dépôts sont à fournir par le joueur.
