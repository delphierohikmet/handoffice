<h1 align="center">Handoffice</h1>
<p align="center"><b>A live office for your coding agents, where work changes hands without losing the rules.</b></p>

![A working day in an isometric office. Agents sit at their desks and walk folders to each other, labelled "1 rule carried".](docs/office.gif)

Claude Code, Codex, Antigravity, Gemini CLI, OpenCode and the others each keep their own notes and their own memory. When you move a task from one to another, things get lost. Usually the first thing lost is the one you cared about most: *"never touch the billing table."*

Handoffice shows all your agents in one room, lets you give them work and check the result, and gives them a proper way to hand work over.

## Try it

You need Node.js 22.13 or newer and git. There is nothing else to install.

```bash
git clone https://github.com/delphierohikmet/handoffice
cd handoffice
node bin/handoffice.js --demo   # a made-up team, to look around
node bin/handoffice.js          # your own agents, straight from the sessions you already have
```

To type just `handoffice` anywhere, run `npm link` once in that folder. The commands below assume that.

## What it does

**You see who is doing what.** Every session and sub-agent gets a desk. You can tell at a glance who is working, who finished, and who is waiting for you. Handoffice only reads the session files your agents already write; it never changes them.

**You give out work and approve the result.** Write what you want, pick an agent. In a git project it works in its own copy, runs your check command, and waits for you. You read the changes line by line, then approve, ask for changes or throw them away. Approving can be undone. [How tasks work](docs/tasks.md)

**You can talk to them.** An agent that needs a decision asks you, and carries on with your answer. You can also send it a message while it works.

**A limit does not stop the work.** When an agent runs into its usage limit, another one can continue in the same copy with the same rules. The usage page shows tokens, active time and the limits your agents report.

**Work is handed over in a folder.** The folder says what is done, what is left, what was decided and which rules apply. You watch it being carried to the next desk. Any connected agent can create or pick one up, and you can start an agent on it with one click.

**Rules survive.** A rule travels word for word through every later handoff, whoever writes it. Agents have no way to edit, shorten or drop one. Only a person can lift a rule, and the record of who did it and why stays on the card.

**One memory for all of them.** Shared notes are plain Markdown files in a folder you own. Search works in any language, including those written without spaces, and there is no embedding model to download.

**Replay the day.** Turn any day into a 20 second video, made in your browser. Project and task names are hidden unless you choose to show them.

![Handoff cards in a chain, with the same rule carried from one to the next](docs/handoffs.png)

## Connect your agents

Watching works right away. To let agents create handoffs and use the shared memory, connect them once:

```bash
handoffice connect claude --run
handoffice connect codex --run
```

`handoffice connect` lists the command or settings for every supported agent. Then just say it:

> Hand this over to Codex. It must not run migrations against production.

| | See it live | Handoffs and memory | Start it from the office |
|---|:-:|:-:|:-:|
| Claude Code | yes | yes | yes |
| Codex | yes | yes | yes |
| Antigravity CLI | yes | yes | yes |
| Gemini CLI | yes | yes | yes |
| OpenCode | yes | yes | yes |
| Copilot CLI | yes | yes | yes |
| Cursor CLI | | yes | yes |
| Aider | yes | | yes |

Cursor, Copilot and Aider were built from their documentation and tested with made-up sessions, not yet with the real programs. Reports are welcome.

Any other agent that speaks MCP can use handoffs and memory too. Antigravity cannot run shell commands when it is started from the office, because nobody is there to approve them; it can still read and write files.

## On your phone

```bash
handoffice --lan
```

Choose **Pair phone** in the top bar and scan the code with a phone on the same network. The code contains a secret, so treat it like a password. Traffic on your network is not encrypted; use `--lan` only on networks you trust.

## As a desktop app

`desktop` holds a small native app (Rust and GPUI, no browser inside). It starts the office, stays in the tray and tells you when an agent has a question or a task is ready. Build it with [Rust](https://rustup.rs) and `desktop/package.ps1` on Windows or `desktop/package.sh` on macOS and Linux; it still needs Node.js. So far it has only been run on Windows.

## With other people and computers

Invite someone to look, or to work with you. Link a second computer and its agents sit in the same office. See [people and computers](docs/team.md).

[Plugins](docs/plugins.md) can add another agent or react when a task is ready. The app speaks English and Turkish; a language is one JSON file in `web/lang`.

## Privacy and safety

- Everything stays on your computer. There is no account and no telemetry. The only requests it makes are to a notification address or a second computer, if you set one up.
- It listens on `127.0.0.1` only, unless you pass `--lan`.
- Things that look like keys and passwords are masked before they reach the page. This is a safety net, not a guarantee.
- Agents started from the office run in their normal restricted modes. Handoffice never passes a flag that skips permissions.
- A check or setup command runs on your computer as you. Only an owner can set one.

What rules can and cannot do: Handoffice guarantees that the next agent *receives* every rule exactly as written. It cannot force a model to obey. For things that must never happen, also use real permissions.

## Your data

Everything lives in `~/.handoffice` (or `HANDOFFICE_HOME`) as Markdown you can read, edit, back up or keep in git. See [how handoffs work](docs/handoffs.md) for the format.

## Contributing

What is still missing is in the [roadmap](ROADMAP.md); take what you like.

There are no dependencies and no build step: clone, run `npm test`, start with `npm run demo`. Support for another agent is one file in `src/adapters`. See [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licensed.
