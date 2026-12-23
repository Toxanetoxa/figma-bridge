# Contributing

Thanks for improving Figma Bridge!

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
```

Guidelines:

- Keep the bridge daemon dependency-free (Node built-ins only) unless there is a strong reason.
- Plugin `code.js`/`ui.html` are built by `pnpm --filter @figma-bridge/plugin build`; edit files in `packages/plugin/src/` and commit the built output so users can import the manifest directly.
- Do not commit tokens, screenshots, or `.env` files.
- Describe user-facing changes in the PR and update README if flags/env/behavior change.
- By contributing you agree your changes are licensed under MIT.
