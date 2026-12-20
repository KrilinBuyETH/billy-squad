# Billy Squad features

Back to the [project home](../README.md).

## Multiple accounts

- **Several accounts**: add as many Claude and Codex accounts as you want (for example a personal and a work one). Give each a name, then sign each one in once.
- **One account per project, or per agent**: the top bar sets the project's account. Each agent window can have its own account.
- **Switching accounts**: changing an agent's account restarts it. It resumes its conversation. The first message after the switch is slower and costs more, because the cache is not shared. Avoid switching in the middle of a task. If Claude offers "Resume from summary", choose it: fewer tokens.
- **Quotas per account**: the 5-hour and weekly bars are shown for each account, with the reset time.
- **Main account untouched**: the account already on your computer (`~/.claude`, `~/.codex`) is never modified. Each added account has its own configuration folder.
- **No credentials read**: sign-in happens in the official tool (`claude`, `codex`). The app only asks the tool whether the account is signed in. It never reads or copies your credentials.

## Agent team

- **Roles**: a lead, a developer, a tester, and your own roles. Each agent gets its own window, terminal and instructions.
- **Assistant, model, effort**: for each role, choose Claude Code or Codex, plus the model and effort.
- **Messaging**: `send_message`, `inbox` and `list_agents`. A message appears in the recipient's window. Claude Code and Codex get the same tools.
- **Per-project teams**: each project has its own team, isolated from the others. The team is remembered and reopens in one click, with the same conversations.
- **Pause and stop**: pause an agent, resume it, or stop a whole project. The panel stays in place.
- **Automatic clear**: when the context gets too full or the cache has expired, the app clears the conversation between two tasks. The lead is never cleared.
- **Role editor**: create, edit or delete your roles: instructions, colour, model and connectors.

## Tracking and tools

- **Usage tracking**: tokens per agent, context size, and 5-hour and weekly quota bars for Claude and Codex. These are the latest local measurements.
- **Connectors**: ready-made sources (Blender, shadcn/ui, Magic UI, Lucide…), enabled per project.
- **API services**: connect a service with an address and a key. The key is never shown to the agents. Every call other than a read asks for your confirmation.
- **Skills**: recommended skill repositories. Nothing is enabled automatically.
- **Asset library**: search and copy images, sounds, models and fonts into the project, with the licence recorded.
- **Brain graph**: a view of your Markdown notes and their `[[...]]` links. Read-only, with preview and search.

## App

- **Tool check**: on first launch, the app checks Node.js, Claude Code and Codex. It offers to install what is missing, only after your click and confirmation. No administrator rights needed.
- **Updates**: the app checks for new versions on GitHub. You install them yourself.
- **French and English**. Your data stays on your machine.
