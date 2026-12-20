# Assets, sources en ligne et connecteurs : inventaire de l'ancien (@dev2, 13/12/2026)

Ancien code : `reference/ancien/` (lecture seule).

**13/12 : services à clé abandonnés pour l'instant** (choix du joueur, protection des clés gardée). Les lignes sur les clés ci-dessous ne sont pas faites.

| Élément | Fichier ancien | Décision |
|---|---|---|
| Modèle de bibliothèque (guide, sources gratuites) | `assets-modele/` | **Tel quel** |
| Outils des agents : polyhaven, icones, freesound, jamendo, image-codex, telecharger, lib | `modeles/_commun/outils-assets/` | **Quasi tel quel** (corrections ci-dessous) |
| Scan, index, recherche, import, dossiers liés | `app/assets.js` | **Reprendre la logique** ; réécrire le branchement (config, IPC) |
| Recherche en ligne avec aperçu (+ packs Kenney) | `app/online.js` | **Reprendre presque tel quel** |
| Catalogue des connecteurs MCP (Blender, shadcn, Magic UI, Epidemic, Lucide) | `app/main.js` (`MCP_CATALOG`) | **Garder la liste**, réécrire l'activation |
| Écrans Assets et Outils | `app/renderer/` | **Réécrire** dans la nouvelle interface |

## À corriger en reprenant
1. **Dossiers liés perdus** : la bibliothèque `_Assets` est partagée avec l'ancienne application, mais la liste des dossiers liés est dans la config de chacune. Si la nouvelle régénère `INDEX.md` avec une liste vide, les dossiers liés disparaissent de l'index. → au premier lancement, **lire** `assetSources` et `projectsRoot` dans `%APPDATA%\Claude Squad\config.json` (sans l'écrire).
2. **Connecteurs** : l'ancien écrit `.mcp.json` dans le projet, lu par Claude seulement. Codex n'y a rien. → l'application garde la liste des connecteurs actifs par projet et les passe **au lancement** des deux assistants (comme `squad` dans `main/launch.js` : `--mcp-config` pour Claude, `-c mcp_servers.<nom>...` pour Codex). Besoin côté @dev.
3. `lib.mjs` `extraire()` : chemin collé dans une commande PowerShell entre apostrophes → un dossier avec une apostrophe casse la commande. Doubler les apostrophes.
4. Messages d'erreur des outils : « Lance l'application Claude Squad » → nouveau nom.
5. Clés (Freesound, Jamendo, Epidemic) : les outils les lisent dans `%APPDATA%\ClaudeSquad\`. Garder cet emplacement (clés déjà saisies réutilisées, jamais dans un projet).
6. Index : `indexer()` ajoute à la fin de `bibliotheque.txt` ; le rescan complet le refait, rien à changer.

## Ce qu'il faudra côté principal (@dev)
- Définir `SQUAD_ASSETS` (et `SQUAD_BRAIN`) dans l'environnement des agents, et donner accès à ces dossiers et aux dossiers liés (`--add-dir`).
- Copier `outils-assets/` dans le projet à sa préparation.
- Brancher les modules de `app/assets/` et exposer `squad.assets.*`, `squad.online.*`, `squad.connectors.*`.
