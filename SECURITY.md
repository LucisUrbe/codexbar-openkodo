# Security Policy

## Scope & Privacy Model

`openkodo.ts` is a read-only local provider plugin for CodexBar:

- **No telemetry or third-party backend:** the plugin sends a single read-only `GET` request directly to `https://api.openkodo.ai/api/plugin/usage` on each refresh.
- **Host-managed credentials:** the API key (`API_KEY`) is stored as a CodexBar `secure` setting and attached as a `Bearer` token by CodexBar itself. The plugin never calls `ctx.settings.getSecret`, never logs credentials, and never echoes raw response bodies in error messages.
- **Minimal permissions:** only `https://api.openkodo.ai` and the `http-status` capability are declared. No browser cookies, no persistent storage, and no local file access are requested.
- **CodexBar sharing features:** if you enable CodexBar's own web dashboard or sharing features, those are governed by CodexBar's disclosure settings rather than this plugin.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for credential leaks, authorization bypasses, or other security vulnerabilities.

Instead, report privately via [GitHub Security Advisories](https://github.com/LucisUrbe/codexbar-openkodo/security/advisories/new) on this repository.

When reporting an issue (public or private):

- **Never include** real OpenKodo API keys (`ok_live_...`), `Authorization` headers, personal email addresses, account IDs, or unredacted API responses.
- **Do include** the plugin version/commit, CodexBar version, classified error kind (if applicable), and a minimal **synthetic** JSON payload that reproduces the behavior.
