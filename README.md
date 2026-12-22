<h1 align="center">Handoffice</h1>
<p align="center"><b>A live office for your coding agents, where work changes hands without losing the rules.</b></p>

![A working day in an isometric office. Agents sit at their desks and walk folders to each other, labelled "1 rule carried".](docs/office.gif)

Claude Code, Codex, Antigravity, Gemini CLI and OpenCode each keep their own notes and their own memory. When you move a task from one to another, things get lost. Usually the first thing lost is the one you cared about most: *"never touch the billing table."*

Handoffice shows all your agents in one room and gives them a proper way to hand work over.

## Try it

You need Node.js 22.13 or newer. There is nothing else to install.

```bash
npx handoffice --demo   # a made-up team, to look around
npx handoffice          # your own agents, straight from the sessions you already have
```

## What it does

**You see who is doing what.** Every session and sub-agent gets a desk. You can tell at a glance who is working, who finished, and who is waiting for you. Handoffice only reads the session files your agents already write; it never changes them.

**Work is handed over in a folder.** The folder says what is done, what is left, what was decided and which rules apply. You watch it being carried to the next desk. Any connected agent can create or pick one up, and you can start Codex, Claude Code or Antigravity on it with one click.

**Rules survive.** A rule travels word for word through every later handoff, whoever writes it. Agents have no way to edit, shorten or drop one. Only a person can lift a rule, and the record of who did it and why stays on the card.

**One memory for all of them.** Shared notes are plain Markdown files in a folder you own. Search works in any language, including those written without spaces, and there is no embedding model to download.

**Replay the day.** Turn any day into a 20 second video, made in your browser. Project and task names are hidden unless you choose to show them.

![Handoff cards in a chain, with the same rule carried from one to the next](docs/handoffs.png)

## Connect your agents

Watching works right away. To let agents create handoffs and use the shared memory, connect them once:

```bash
npx handoffice connect claude --run
npx handoffice connect codex --run
```

`npx handoffice connect` lists the command or settings for every supported agent. Then just say it:

> Hand this over to Codex. It must not run migrations against production.

| | See it live | Handoffs and memory | Start it from the office |
|---|:-:|:-:|:-:|
| Claude Code | yes | yes | yes |
| Codex | yes | yes | yes |
| Antigravity CLI | yes | yes | yes |
| Gemini CLI | yes | yes | |
| OpenCode | yes | yes | |

Any other agent that speaks MCP can use handoffs and memory too. Antigravity cannot run shell commands when it is started from the office, because nobody is there to approve them; it can still read and write files.

## On your phone

```bash
npx handoffice --lan
```

Choose **Pair phone** in the top bar and scan the code with a phone on the same network. The code contains a secret, so treat it like a password. Traffic on your network is not encrypted; use `--lan` only on networks you trust.

## Privacy and safety

- Everything stays on your computer. There is no account, no telemetry and no outside request.
- It listens on `127.0.0.1` only, unless you pass `--lan`.
- Things that look like keys and passwords are masked before they reach the page. This is a safety net, not a guarantee.
- Agents started from the office run in their normal restricted modes. Handoffice never passes a flag that skips permissions.

What rules can and cannot do: Handoffice guarantees that the next agent *receives* every rule exactly as written. It cannot force a model to obey. For things that must never happen, also use real permissions.

## Your data

Everything lives in `~/.handoffice` (or `HANDOFFICE_HOME`) as Markdown you can read, edit, back up or keep in git. See [how handoffs work](docs/handoffs.md) for the format.

## Contributing

There are no dependencies and no build step: clone, run `npm test`, start with `npm run demo`. Support for another agent is one file in `src/adapters`. See [CONTRIBUTING.md](CONTRIBUTING.md).

MIT licensed.
