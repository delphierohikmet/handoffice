# Plugins

A plugin can add an agent to watch, an agent to start, or react to what happens. It runs inside Handoffice with all its rights, so install only what you trust. An owner enables it at the computer itself, and has to enable it again whenever one of its files changes.

A plugin is a folder in `~/.handoffice/plugins` with two files.

`plugins/bell/plugin.json`

```json
{ "name": "bell", "title": "Bell", "version": "1.0.0", "main": "index.js" }
```

`plugins/bell/index.js`

```js
export default ({ on, log }) => {
  on('review', ({ task }) => log('Ready to review:', task.title))
}
```

- `on(type, fn)`: `question`, `review`, `done`, `failed` or `limited`.
- `addAdapter({ vendor, found, scan })`: shows the sessions of another agent. See `src/adapters`.
- `addRunner(id, { command, canResume, build, parse }, { label })`: starts another agent. See `src/runners.js`.
- `log(...)`: writes to the terminal, with secrets masked.

A plugin that throws is switched off until Handoffice starts again, and Settings shows the error.
