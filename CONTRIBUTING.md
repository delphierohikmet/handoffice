# Contributing

```bash
npm test          # everything, no setup
npm run demo      # the office with a made-up team
```

- Node.js 22.13+, plain JavaScript, no dependencies and no build step. Please keep it that way.
- Support for a new agent is one file in `src/adapters` plus a made-up session file in `test/fixtures`. Never commit a real session: they contain private code and prompts.
- Anything that touches rules needs a test showing that a rule still arrives word for word.
- For user-facing text, use short, plain English.
