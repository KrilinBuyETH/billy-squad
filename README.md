# Billy Squad

**FR** · [English below](#english)

> Projet indépendant, non affilié à smtg-ai/claude-squad ni à Anthropic ni à OpenAI.

**Fais travailler Claude Code et Codex en équipe, avec plusieurs comptes.** Une app Mac et Windows : plusieurs agents sur un même projet, qui se parlent entre eux.

- Équipe d'agents (chef, dev, testeur, tes rôles) qui s'envoient des messages
- Plusieurs comptes Claude et Codex, un par projet ou par agent
- Quotas 5 heures et semaine, pause, reprise, vidage automatique
- Tout reste sur ta machine

Liste complète : [docs/fonctionnalites.md](docs/fonctionnalites.md).

## Installer

Télécharge le fichier de ta machine dans la page **Releases** :

| Système | Fichier |
|---|---|
| Mac Apple Silicon (M1 à M4) | `Billy-Squad-…-mac-arm64.dmg` ou `.zip` |
| Mac Intel | `Billy-Squad-…-mac-x64.dmg` ou `.zip` |
| Windows | `Billy-Squad-…-win-x64-setup.exe` (installeur), ou `…-win-x64.zip` (portable : lance `Billy Squad.exe`) |

**Mac.** Ouvre le `.dmg`, glisse l'app dans *Applications*. Au premier lancement : **clic droit > Ouvrir > Ouvrir**. Si macOS refuse : *Réglages Système > Confidentialité et sécurité*, puis **Ouvrir quand même**. Ou dans le Terminal :
`xattr -dr com.apple.quarantine "/Applications/Billy Squad.app"`

**Windows.** SmartScreen affiche « Windows a protégé votre ordinateur » : clique sur **Informations complémentaires**, puis **Exécuter quand même**.

L'app n'est **pas signée** (pas de compte développeur Apple ou Microsoft). L'avertissement au premier lancement est normal.

## Prérequis

- **Claude Code** et/ou **Codex**, installés et connectés (`claude`, `codex` dans le Terminal). L'app ne les installe pas toute seule : elle te propose de le faire au premier lancement, après ton clic.
- **Node.js 22 ou plus** (LTS, https://nodejs.org). L'app s'ouvre sans lui, mais les petits scripts de reprise et la bibliothèque d'assets en ont besoin.
- Selon les connecteurs : `npx` (livré avec Node) ou `uvx`.
- Internet, pour que les agents puissent travailler.

Tes réglages, comptes et projets restent dans le dossier de données de l'app, sur ta machine.

## Mise à jour

Télécharge la nouvelle version dans **Releases** et installe-la par-dessus. Réglages, comptes et projets sont conservés.

## Construire soi-même

```
cd app
npm install
npm run dist:mac     # Mac : arm64 + x64 → app/dist/
npm run dist:win     # Windows : zip et installeur .exe → app/dist/
```

Un tag `v*` lance `.github/workflows/release.yml`, qui construit Mac et Windows et crée la Release.

## Licence

[Apache-2.0](LICENSE). Voir aussi [NOTICE](NOTICE). Claude est une marque d'Anthropic ; Codex et OpenAI sont des marques d'OpenAI.

Icônes (`app/build/`) : créées avec l'aide de Claude par le propriétaire du projet, publiées sous la licence du projet.

## Contribuer

Issues et pull requests bienvenues. Garde les changements petits et décris comment tu les as vérifiés.

---

## English

> Independent project, not affiliated with smtg-ai/claude-squad, Anthropic or OpenAI.

**Make Claude Code and Codex work as a team, with multiple accounts.** A Mac and Windows app: several agents on the same project, messaging each other.

- Agent team (lead, dev, tester, your own roles) that sends messages to each other
- Several Claude and Codex accounts, one per project or per agent
- 5-hour and weekly quotas, pause, resume, automatic clear
- Everything stays on your machine

Full list: [docs/features.md](docs/features.md).

### Install

Download the file for your machine from **Releases**: `…-mac-arm64.dmg` (Apple Silicon), `…-mac-x64.dmg` (Intel), `…-win-x64-setup.exe` (Windows installer) or `…-win-x64.zip` (portable).

The app is **unsigned**, so the system shows a warning on first launch. On Mac: right-click the app > Open > Open. On Windows: **More info** > **Run anyway**.

### Requirements

- **Claude Code** and/or **Codex**, installed and signed in. The app offers to install what is missing on first launch, after your confirmation.
- **Node.js 22+** (LTS). The app opens without it, but helper scripts and the asset library need it.
- Depending on connectors: `npx` or `uvx`. Internet access.

### Updating

Download the new version from **Releases** and install it over the old one. Settings, accounts and projects are kept.

### Build it yourself

```
cd app && npm install
npm run dist:mac    # arm64 + x64 → app/dist/
npm run dist:win    # zip and .exe installer → app/dist/
```

### License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE). Claude is a trademark of Anthropic; Codex and OpenAI are trademarks of OpenAI.

### Contributing

Issues and pull requests are welcome. Keep changes small and say how you checked them.
