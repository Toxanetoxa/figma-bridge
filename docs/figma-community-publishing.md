# Publishing the plugin to Figma Community

## TL;DR

You can submit a Figma plugin to the Figma Community, but **this bridge plugin is unlikely to pass review as-is**. It is a developer utility that requires a local daemon and executes arbitrary JavaScript received from `localhost`. A community plugin should be useful to normal Figma users without a local server, and reviewers are cautious about remote code execution.

## How publishing works

1. You need a Figma account and the Figma Desktop app.
2. Register the plugin in Figma Desktop (the manifest `id` must be the real plugin ID assigned by Figma, not a placeholder).
3. Prepare store assets: name, description, icon (128×128), cover image, category, tags, support contact, privacy policy.
4. Submit a new release for review (Figma Community review can take days to weeks and may include feedback/rejection).
5. Declare network access in `manifest.json`. `devAllowedDomains` only works for local development plugins; published plugins must declare production domains in `networkAccess.allowedDomains` if they call them.

## What is risky in the current plugin

- **Executes arbitrary JS** from the local daemon (`new Function` / eval). Reviewers generally reject plugins that download or execute dynamic remote code. A published version should expose only fixed builtin commands (`whoami`, `pageInfo`, `selection`, `screenshot`, …) and remove `eval`.
- **Requires localhost daemon.** Most Figma Community users will not run a Node process. Reviewers may consider the plugin broken or not useful without it.
- **Network access to localhost** must be declared in `allowedDomains` for production and justified; the UI should make its local connection explicit.
- **Placeholder ID** — replace the manifest `id` with the ID Figma assigns during plugin creation.
- **No minified/obfuscated code** — Figma review requires readable code; this repo builds unminified JS, which helps.
- **Privacy policy/support** — needed for any published plugin.

## Recommended path

1. **Open-source distribution** (this repo): users import `packages/plugin/manifest.json` as a development plugin. No review needed.
2. **Optional Community "lite" plugin**: a separate manifest/bundle with only safe builtins, no eval, a clear localhost connection UI, proper icon/cover/privacy policy. Even then, local-daemon plugins may be rejected; contact Figma support or test with a minimal submission before investing.
3. Keep the full eval bridge as a developer tool (`Figma Bridge Dev`) rather than a consumer Community plugin.

## Before any submission

- Obtain the real plugin `id` from Figma.
- Add `http://localhost:<port>` to `networkAccess.allowedDomains` (not only `devAllowedDomains`).
- Remove `eval`/`file` (`FIGMA_BRIDGE_ALLOW_EVAL=0` is a runtime guard, not a plugin build guard).
- Add icon/cover assets, privacy policy, support contact.
- Test with a fresh Figma account and without any local server running to ensure clear error states.
