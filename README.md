# Billy Squad

**FR** · [English below](#english)

> Projet indépendant, non affilié à smtg-ai/claude-squad ni à Anthropic ni à OpenAI.

**Fais travailler Claude Code et Codex en équipe.** Billy Squad pilote plusieurs agents sur un même projet. Application Mac et Windows, **non signée** (pas de compte développeur Apple/Microsoft) : le système affiche un avertissement au premier lancement, c'est normal.

## Installer

Télécharge le fichier de ta machine dans la page **Releases** du dépôt :

| Système | Fichier | 
|---|---|
| Mac Apple Silicon (M1/M2/M3/M4) | `Billy-Squad-…-mac-arm64.dmg` ou `.zip` |
| Mac Intel | `Billy-Squad-…-mac-x64.dmg` ou `.zip` |
| Windows | `Billy-Squad-…-win-x64-setup.exe` (installeur) ou `…-win-x64.zip` (portable : décompresse et lance `Billy Squad.exe`) |

**Mac.** Ouvre le `.dmg`, glisse l'app dans *Applications*. Au premier lancement : **clic droit sur l'app > Ouvrir > Ouvrir**. Si macOS (version récente) refuse quand même : *Réglages Système > Confidentialité et sécurité*, descends jusqu'à « Billy Squad a été bloquée » et clique **Ouvrir quand même**. Autre méthode, dans le Terminal :
`xattr -dr com.apple.quarantine "/Applications/Billy Squad.app"`

**Windows.** Au lancement, SmartScreen dit « Windows a protégé votre ordinateur » : clique sur **Informations complémentaires**, puis **Exécuter quand même**.

## Prérequis

- **Claude Code** et/ou **Codex** (les programmes en ligne de commande), installés et connectés (`claude`, `codex` dans le Terminal). L'application ne les installe pas.
- **Node.js 22 ou plus** (https://nodejs.org, version LTS) : l'application elle-même n'en a pas besoin pour s'ouvrir, mais les agents Claude s'en servent (petits scripts de reprise après `/clear`), ainsi que les outils de la bibliothèque d'assets. Sans Node, l'app s'ouvre mais ces fonctions échouent.
- Selon les connecteurs choisis : `npx` (livré avec Node) ou `uvx`.
- Internet pour parler aux agents.

Tes réglages, comptes et projets restent sur ta machine (dossier de données de l'application).

## Construire soi-même

```
cd app
npm install
npm run dist:mac     # Mac : arm64 + x64, .zip et .dmg  → app/dist/
npm run dist:win     # Windows : .zip et installeur .exe → app/dist/
```

Publication (mainteneur) : pousser un tag `v0.1.0` lance le workflow `.github/workflows/release.yml`, qui construit Mac + Windows et crée la Release.

## Mise à jour

Télécharge la nouvelle version dans la page **Releases** et installe-la par-dessus : réglages, comptes et projets restent sur ta machine.

## Licence

[Apache-2.0](LICENSE). Voir aussi [NOTICE](NOTICE). Claude est une marque d'Anthropic ; Codex et OpenAI sont des marques d'OpenAI.

Icônes (`app/build/icon.png`, `icon.ico`, `icon.icns`) : créées avec l'aide de Claude par le propriétaire du projet, publiées sous la licence du projet (Apache-2.0).

## Contribuer

Issues et pull requests bienvenues. Garde les changements petits et décris comment tu les as vérifiés.

---

## English

> Independent project, not affiliated with smtg-ai/claude-squad, Anthropic or OpenAI.

**Make Claude Code and Codex work as a team.** Billy Squad drives several agents on the same project. Mac and Windows app, **unsigned** (no Apple/Microsoft developer account): the system shows a warning on first launch, this is expected.

### Install

Download the file for your machine from the repository's **Releases** page: `…-mac-arm64.dmg/.zip` (Apple Silicon), `…-mac-x64.dmg/.zip` (Intel Mac), `…-win-x64-setup.exe` (installer) or `…-win-x64.zip` (portable: unzip and run `Billy Squad.exe`).

**Mac.** Open the `.dmg`, drag the app to *Applications*. First launch: **right-click the app > Open > Open**. If a recent macOS still refuses: *System Settings > Privacy & Security*, find "Billy Squad was blocked" and click **Open Anyway**. Or in Terminal: `xattr -dr com.apple.quarantine "/Applications/Billy Squad.app"`

**Windows.** SmartScreen says "Windows protected your PC": click **More info**, then **Run anyway**.

### Requirements

- **Claude Code** and/or **Codex** command-line tools, installed and signed in (`claude`, `codex` in your terminal). The app does not install them.
- **Node.js 22+** (LTS): the app opens without it, but Claude agents use it for small helper scripts (resume after `/clear`) and so do the asset-library tools. Without Node those features fail.
- Depending on the connectors you enable: `npx` (ships with Node) or `uvx`.
- Internet access to talk to the agents.

### Build it yourself

```
cd app && npm install
npm run dist:mac    # arm64 + x64, .zip and .dmg → app/dist/
npm run dist:win    # .zip and .exe installer → app/dist/
```

Pushing a `v*` tag (e.g. `v0.1.0`) runs `.github/workflows/release.yml`, which builds Mac + Windows and creates the Release.

### Updating

Download the new version from the **Releases** page and install it over the old one: settings, accounts and projects stay on your machine.

### License

[Apache-2.0](LICENSE). See also [NOTICE](NOTICE). Claude is a trademark of Anthropic; Codex and OpenAI are trademarks of OpenAI.

Icons (`app/build/icon.png`, `icon.ico`, `icon.icns`): created with Claude's help by the project owner, released under the project license (Apache-2.0).

### Contributing

Issues and pull requests are welcome. Keep changes small and say how you checked them.
