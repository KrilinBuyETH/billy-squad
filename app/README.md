# Billy Squad

Lancer : `cd app`, `npm install` (la première fois), puis `npm start`.

## Contrat `window.squad` (preload.js → interface)

```js
// Projet
squad.project.current()            // Promise<string|null> : dernier dossier choisi
squad.project.choose()             // Promise<string|null> : ouvre la boîte « choisir un dossier »

// Listes pour les menus
squad.roles()                      // Promise<[{ id, label, color, description }]>   (chef, dev, dev2, testeur)
squad.engines()                    // Promise<[{ id:"claude"|"codex", label, color, installed }]>

// Agents (une fenêtre = un agent)
squad.agents.open({ role, engine, projectDir, team, cols, rows })  // team facultatif   // Promise<agent>, rejette avec un message en français
squad.agents.list()                // Promise<agent[]>
squad.agents.onChange(cb)          // cb(agent[]) à chaque ouverture, fermeture, changement d'état
// agent = { id, name, role, engine, color, projectDir, team, status }
// Équipes isolées : un agent ne voit que sa team (par défaut : le dossier du projet).
// status : "starting" (démarre) | "ready" (messagerie connectée) | "exited" (terminé)

// Terminal
squad.term.onData(cb)              // cb(id, data)
squad.term.onExit(cb)              // cb(id, exitCode)
squad.term.write(id, data)         // ce que le joueur tape
squad.term.resize(id, cols, rows)
squad.term.kill(id)                // ferme l'agent et le retire de la liste

// Messages entre agents (pour afficher l'activité, facultatif)
squad.messages.onMessage(cb)       // cb({ from, to, text, time })
```

Les `on...` rendent une fonction pour se désabonner.

```js
// Skills (module app/skills/, projectDir = dossier du projet)
squad.skills.sources()  squad.skills.list()  squad.skills.download(sourceId)  squad.skills.read(id)
squad.skills.approve(id, oui)  squad.skills.active(projectDir, role)  squad.skills.setActive(projectDir, role, id, oui)
// Un changement de skills vaut pour les fenêtres ouvertes APRÈS.

// Consommation : à redemander de temps en temps (ex. toutes les 5 s)
squad.usage.get()  // Promise<[{ id, name, engine, input, output, cacheRead, total,
                   //            context, contextMax|null, quota: { percent, resetsAt }|null }]>
// Nombres de jetons depuis l'ouverture. context = taille actuelle de la conversation.
// quota (part du forfait utilisée, resetsAt en millisecondes) et contextMax : Codex seulement.
```

**Important :** abonne `onData` / `onExit` une seule fois au chargement, et crée le terminal
xterm **tout de suite** après `await squad.agents.open(...)` (sans autre `await` entre les deux),
sinon les premières lignes sont perdues.

## Dictée vocale (locale)

Barre sous chaque terminal : champ de texte, micro, Envoyer. Le texte dicté arrive dans le champ ; rien n'est envoyé à l'agent sans « Envoyer » (Ctrl+Entrée).
- Moteur : whisper.cpp (`vendor/whisper/win-x64`, livré dans l'installeur Windows, empreintes dans `SHA256SUMS` vérifiées avant chaque première dictée). Mac : pas de programme livré, dictée indisponible (message affiché).
- Modèle : Whisper large-v3-turbo fp16 (~1,6 Go), **jamais** dans l'installeur. Téléchargé seulement après un « oui » dans une fenêtre native (taille, origine, licence, SHA256, dossier), depuis huggingface.co uniquement, reprise possible, SHA256 vérifié (sinon fichier supprimé). Dossier : `<données>/dictation`.
- Accélération NVIDIA (optionnelle, Windows x64) : whisper.cpp compilé CUDA 12.4 (b5907, zip 735 Mo, github.com/ggml-org uniquement), téléchargé seulement après un « oui » (taille, origine, licences MIT + NVIDIA CUDA EULA, SHA256) dans `<données>/dictation/cuda-b5907`. Utilisée seulement si carte NVIDIA détectée (nvidia-smi, pilote ≥ 551, ≥ 4 Go VRAM) et pas « forcer CPU » ; sinon, ou en cas d échec (repli automatique sur le même audio, message affiché, mémorisé pour ce pilote), version CPU embarquée. Extraction maison : liste blanche (`whisper-cli.exe`, `.dll`), anti zip-slip, plafond 2 Go ; SHA256SUMS local vérifié avant la première dictée de chaque session. API : `cudaDownload() | cudaRemove() | forceCpu(bool) | onCudaProgress(cb) | onNotice(cb)`. Test vitesse réelle : `DICT_MODEL=… DICT_CUDA_DIR=<dossier cuda-b5907> node --test test/dictation.test.js`.
- Audio : 16 kHz mono capté dans l'interface, envoyé par IPC à `main/dictation.js`, passé à whisper-cli par l'entrée standard (jamais écrit sur disque). Max 2 minutes. Seul `download()` fait du réseau.
- `squad.dictation.status() | download() | cancel() | remove() | transcribe(pcm16, langue) | onProgress(cb)`.
- Micro : seule la page de l'app, audio seul, peut l'obtenir (`setPermissionRequestHandler`).
- Tests : `node test/dictation.test.js` (voir l'en-tête du fichier).

## Projets et reprise

```js
squad.projects.list()      // Promise<[{ dir, name, lastUsed, exists, openAgents,
                           //            members: [{ name, role, engine, resumable }] }]>  (le plus récent en premier)
squad.projects.create()    // boîte « choisir un dossier » ; Promise<projet|null>
squad.projects.resume(dir, { cols, rows })  // rouvre l'équipe mémorisée ; Promise<{ agents, errors: [texte] }>
// list() contient aussi les projets de Documents\\ClaudeSquad (lecture seule), avec { type, label, icone }
squad.projects.forget(dir) // retire de la liste (ne supprime aucun fichier)
squad.projects.onChange(cb) // cb(liste) quand la liste ou les agents ouverts changent
squad.agents.restart(id, { cols, rows })    // « Relancer » : même conversation ; Promise<agent>
```

- L'équipe est mémorisée toute seule à chaque `agents.open`. ✕ (`term.kill`) retire l'agent de l'équipe ;
  fermer l'application la garde.
- `agents.open` avec un rôle + assistant déjà mémorisé (et pas ouvert) reprend sa conversation.
- `resume`, `restart` : créer la case dès que `onChange` des agents arrive (déjà le cas), puis `resize`.
- `resumable: false` = l'agent n'a encore rien échangé, il repartira de zéro.

## Pause et arrêt

```js
squad.agents.pause(id)                  // Promise<agent> : processus fermé, status "paused", la case reste
squad.agents.resume(id, { cols, rows }) // Promise<agent> : MÊME id, "starting" puis "ready". Faire term.reset() avant.
squad.agents.stop(id)                   // ferme la case, garde l'agent dans l'équipe (✕ = term.kill le retire)
squad.projects.pause(dir)               // toute l'équipe du projet
squad.projects.resume(dir, taille)      // reprend les agents en pause ET rouvre les agents arrêtés
squad.projects.stop(dir)                // ferme toutes ses cases ; le projet reste dans le menu
```

`projects.list()` donne aussi `pausedAgents`. La confirmation avant arrêt est à faire par l'interface.
Une réponse en cours au moment de la pause est perdue. Un message vers un agent en pause est refusé.

## Consommation, modèles et vidage

```js
squad.usage.get()        // [{ id, name, engine, fresh, cacheWrite, cacheRead, output, calls, total, context, contextMax, alert, limit, quota }]
squad.usage.getLimit()   // seuil d'alerte du contexte (150000 par défaut)
squad.usage.setLimit(n)  // Promise<n>
squad.models.list()      // { role: { claude, codex } }
squad.models.set(role, "claude" | "codex", modele)  // "" = modèle par défaut ; vaut au prochain lancement
```

`total` = `fresh` (jetons neufs) + `cacheWrite` + `cacheRead` + `output`, sur toutes les conversations de la case depuis son ouverture
(après une reprise : la conversation reprise est comptée en entier). `context` = taille relue au dernier appel. `alert` = `context >= limit`.

Vidage entre deux tâches : l'agent appelle l'outil squad `task_done` ; l'application vérifie le journal et le verrou UEFN.
Au repos, elle tape `/clear` **seulement si** le contexte atteint le seuil (`usage.setLimit`) ou si le dernier appel date de
60 minutes (cache perdu) ; un vidage réécrit environ 40 000 jetons. Sinon la demande attend ; elle tombe si un message arrive
ou si le joueur tape. Le chef n'est jamais vidé. La nouvelle conversation est suivie (reprise et compteur).

## Rôles

```js
squad.roles()                 // [{ id, label, color, description, custom, instructions, tools, model: { claude, codex }, folder, skills, missing }]
squad.roleEditor.save({ id?, label, instructions, color, model: { claude, codex }, tools: [idConnecteur] }) // Promise<rôle>
squad.roleEditor.remove(id)   // rôles créés par le joueur seulement
squad.roleEditor.tools()      // [{ id, label }]
```

`model` = défaut du rôle ; le choix du joueur (`squad.models`) passe devant. `tools` = connecteurs donnés au rôle, parmi ceux
activés pour le projet (`null` = tous, rôles de base). `skills` = dépôts de skills conseillés (rien n'est activé tout seul).
`missing` = ce qui n'est pas branché : à montrer au joueur.

## Connecteurs

```js
squad.connectors.list(projectDir)                 // Promise<[{ id, label, desc, url, on, needsKey, hasKey }]>
squad.connectors.toggle(projectDir, id, oui)      // rend la liste ; vaut pour les fenêtres ouvertes APRÈS
```

Seulement des connecteurs et des sources sans clé : un réglage de protection bloque les fichiers de clés.
`squad.assets.*` et `squad.online.search|add` : module `app/assets/`.

## Services par API

```js
squad.services.list(projectDir)   // [{ id, name, baseUrl, authType, authName, hasKey, on }] : jamais la clé
squad.services.save({ id?, name, baseUrl, authType, authName, key, description })  // rend id ; key vide = garder
                                  // (adresse ou authentification changée : clé obligatoire)
squad.services.toggle(projectDir, id, oui)   squad.services.remove(id)
squad.services.test(id)           // { ok, status, message }
```

`authType` : `bearer`, `header`, `query` ou `none`. Agents : outils `list_services` et `call_service`.
HTTPS seulement (http accepté pour un service d'essai sur ce PC), aucune redirection suivie,
confirmation pour tout appel autre que GET/HEAD.
Une adresse finissant par `/mcp` est traitée comme un serveur d'outils MCP (confirmation sauf outil en lecture seule).
`description` est donnée aux agents.

## Charger xterm dans `renderer/index.html`

Pas de bundle, pas de `require` (contextIsolation, nodeIntegration désactivée) :

```html
<meta http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:">
<link rel="stylesheet" href="../node_modules/@xterm/xterm/css/xterm.css">
<script src="../node_modules/@xterm/xterm/lib/xterm.js"></script>
<script src="../node_modules/@xterm/addon-fit/lib/addon-fit.js"></script>
<script src="app.js"></script>
```

```js
const term = new Terminal({ fontFamily: "Cascadia Mono, Consolas, monospace" });
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
```

Pas de script écrit dans la page (la CSP le bloque) : tout dans des fichiers `.js`.

## Messagerie « squad »

L'application ouvre un serveur MCP sur `127.0.0.1` (port au hasard, un jeton secret par agent).
Claude Code et Codex y ont les mêmes outils : `send_message`, `inbox`, `list_agents`.
Un message envoyé est tapé par l'application dans la fenêtre du destinataire.
