# Security

Figma Bridge executes JavaScript inside your open Figma file on behalf of any local process that can reach the daemon.

## Recommendations

- Keep the daemon bound to `127.0.0.1` (default). Never expose port `3927` publicly.
- Set `FIGMA_BRIDGE_TOKEN` to a random secret and enter the same token in the plugin UI. The token is sent as a Bearer header from CLI/MCP and as a query parameter from the plugin UI.
- Disable arbitrary code execution when you do not need it: `FIGMA_BRIDGE_ALLOW_EVAL=0` (only builtins work).
- Use `FIGMA_BRIDGE_SCREENSHOT_DIR` pointing to a private directory.
- Review scripts before running them; an eval script has the same access as the Figma plugin API in the current file.

## Reporting

Open a private security advisory on GitHub or contact the maintainer directly. Do not open a public issue for exploitable problems.
