# How handoffs work

## The card

A handoff is one Markdown file in `~/.handoffice/handoffs`. It holds a title, what is done, what comes next, decisions, files and rules. Its status is `open`, `accepted`, `done` or `declined`.

## The life of a rule

1. Someone adds a rule: you, or the agent writing the handoff.
2. When the work is handed on, every rule still in force is copied to the new card with the same id and the same text. This happens in code. The agent writing the card is not asked to repeat the rules, so it cannot forget or reword them.
3. If an agent creates a new handoff without saying what it continues, or names the wrong one, it still passes on the rules of the handoff it accepted in the same folder, or finished there in the last 12 hours.
4. A person can lift a rule, with a reason. The rule stays visible on that card, crossed out, and stops travelling.

Each rule is stored with a checksum. If its text is changed in the file, the card shows a warning. The checksum catches accidents and careless edits; it is not a signature, so it does not protect against someone who rewrites both.

An agent that can run commands on your computer can also edit these files. Handoffice gives agents no tool to lift a rule, and the command line asks for a real terminal, but this is not a security boundary.

## What the next agent reads

Rules come first, before the task:

```
RULES (carried word for word; only a human can lift them)
1. Never run migrations against the production database.
```

Print exactly what an agent would get with `npx handoffice brief <id>`.

## MCP tools

| Tool | Use |
|---|---|
| `list_handoffs`, `get_handoff` | Find work and read it in full |
| `create_handoff` | Pass work on |
| `accept_handoff`, `complete_handoff`, `decline_handoff` | Take it, finish it, or send it back |
| `add_rule` | Add a rule. There is no tool to change or lift one |
| `search_memory`, `get_note`, `save_note` | Shared notes |

## Sharing with a team

Set `HANDOFFICE_HOME` to a folder in a private git repository. Files are small and separate, so merges are rarely a problem. Keep the `token` file and the `jobs` folder out of git.
