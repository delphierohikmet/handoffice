# How tasks work

A task is a piece of work you give to an agent. You write what to do, pick a folder and an agent, and look at the result when it is ready.

## Where the agent works

If the folder is in a git repository with at least one commit, the agent gets a **separate copy**: a git worktree in `~/.handoffice/worktrees/<task>` on a branch called `handoffice/<task>`. Your own checkout is not touched, and work you have not committed is not part of the copy. Several agents can work on one project at the same time.

A separate copy has no `node_modules` or other ignored files. Set a **setup command** for the project in Settings, for example `npm ci`.

In any other folder the agent works directly on your files. Handoffice says so on the task, because there is nothing to undo.

## What happens to the result

1. The agent ends its turn. Handoffice commits the copy.
2. The **check command** runs, if you set one (`npm test`, `cargo test`…). When it fails, the output goes back to the agent, once by default.
3. Handoffice compares the changed files with your protected files and with file names in backticks in your rules, and shows a warning when they meet. You can also ask a second agent to look at the changes.
4. The task waits for you. **Approve** merges it into the branch you started from. **Ask for changes** sends your words back to the same agent. **Discard** deletes the copy.

Approving needs a checkout without uncommitted changes to tracked files. **Undo** after approving makes a revert commit.

A warning means "look here". No warning does not mean every rule was obeyed.

*Approve automatically* only acts when a check command ran, it passed, and there is no warning.

## Talking to an agent

A message is delivered when the agent ends its current step, or at once if you interrupt it. An agent can ask you a question with the `ask_person` tool; the task then waits for you and continues with your answer.

## Limits

List other agents under *if the limit is reached*. When the first one runs into its usage limit, the next continues in the same copy with the rules, the task and a summary of the changes. Without another agent the task waits until the limit resets.

## Order and time

Tasks can start after other tasks, and can repeat daily, weekly or every few hours. The office has to be open. A run missed by less than a day happens once when you open it again.

## Who may do what

Agents can propose a task; it waits in the backlog until a person starts it. Commands that run on your computer (check and setup), protected files and automatic approval can only be set by an owner.
