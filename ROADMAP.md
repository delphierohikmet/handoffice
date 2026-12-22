# Roadmap

What Handoffice does not do yet. Nothing here has a date or an owner: take what you like. Open an issue first for anything marked **large**, so that two people do not build the same thing.

Ground rules are in [CONTRIBUTING.md](CONTRIBUTING.md): no dependencies in the Node part, light native code instead of web views on the desktop, and rules always travel word for word.

## Needs trying out

Written, but never run by us on the real thing. A report is as useful as a fix.

- [ ] Desktop app on macOS and Linux
- [ ] The office on a real phone, and with a real second computer
- [ ] Cursor, Copilot CLI and Aider: built from their documentation and made-up sessions
- [ ] OpenCode doing a whole task
- [ ] Desktop: tray menu, clicking a notification, the question before phone access is switched

## Desktop app

The code is in [`desktop`](desktop) (Rust, GPUI). Today it has questions, tasks and a list of agents; everything else opens in the browser.

- [ ] **Installer.** One per system: Windows (per user, no administrator), macOS `.dmg`, Linux `.tar.gz` with an install script. Bring Node.js along, so nothing has to be installed first. *Start at `desktop/package.ps1`, `desktop/package.sh`, `desktop/src/office.rs`.*
- [ ] **Release workflow.** A tag builds all systems and makes a draft release with checksums.
- [ ] **Automatic updates.** Look once a day, download only when the person agrees, check the hash, keep the old version working if anything fails, ask before stopping running agents. Can be switched off. *Needs the installer and the release workflow.*
- [ ] **First start.** Language, which agents were found, connecting them with one click, a first project and task. The same for the web version. *The connect commands are in `src/cli.js`; the office needs a route for them.*
- [ ] **Tray icon on Linux.** Without GTK, for example with `ksni`. Desktops without a tray must keep today's behaviour. *Start at `desktop/src/tray.rs`.*
- [ ] **The whole app in the window** (**large**, can be split by page):
  - [ ] the live office scene (*`web/scene`*)
  - [ ] handoffs (*`web/ui/handoffs.js`*)
  - [ ] memory (*`web/ui/memory.js`*)
  - [ ] usage (*`web/ui/usage.js`*)
  - [ ] settings, people, computers, plugins and schedules (*`web/ui/settings.js`*)
- [ ] **Signed programs.** Without a certificate Windows and macOS warn on the first start.

## Office

- [ ] Publish the npm package, so that `npx handoffice` works
- [ ] Undo for folders without git. Agents work directly on the files there, and the app says so
- [ ] More languages: one JSON file like `web/lang/tr.json`
- [ ] More agents: one file in `src/adapters`, or a [plugin](docs/plugins.md)

## Not planned

- An account, a cloud service or telemetry
- Electron or another bundled browser
- A way for agents to lift or edit rules
- Flags that skip an agent's permission checks
