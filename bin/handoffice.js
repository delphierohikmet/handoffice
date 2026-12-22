#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Handoffice needs Node.js 22.13 or newer. This is ${process.versions.node}.`)
  process.exit(1)
}
// node:sqlite still prints an experimental warning on some versions, which would only worry people.
const warn = process.emitWarning
process.emitWarning = (w, ...a) => {
  if (!/SQLite/i.test(String(w?.message ?? w))) warn.call(process, w, ...a)
}

const { main } = await import('../src/cli.js')
main(process.argv.slice(2)).catch((e) => {
  console.error(e.status || e.code?.startsWith?.('ERR_PARSE') || e.constructor === Error ? e.message : e)
  process.exit(1)
})
