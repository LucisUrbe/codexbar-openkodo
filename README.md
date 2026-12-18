# OpenKodo Provider for CodexBar

[简体中文](README.zh-CN.md)

An independent, single-file local provider plugin (`openkodo.ts`) for [CodexBar](https://github.com/steipete/CodexBar) that monitors your [OpenKodo](https://openkodo.ai) plan quota in the menu bar — with zero runtime dependencies and no fork of CodexBar.

> **Unofficial Integration:** This repository is a third-party project and is not affiliated with, endorsed by, or maintained by OpenKodo or CodexBar.
>
> **Verification Status:** Verified against live `https://api.openkodo.ai/api/plugin/usage` in the unmodified macOS CodexBar `v0.87.0` app, plus offline TypeScript typecheck and sandboxed unit tests.

## Compatibility

- **CodexBar:** `v0.87.0` or newer (macOS app and macOS CLI; Linux CLI is not yet verified)
- **Runtime:** Single raw TypeScript file (`openkodo.ts`) compiled directly by CodexBar's built-in Sucrase + QuickJS-NG engine — no Node.js or OpenKodo CLI required for end users

## Features

- **Plan-share quota windows** (never displayed as USD or virtual credit balances):
  - **5 hours** (`primary`, `300` min)
  - **7 days** (`secondary`, `10080` min)
  - **Plan** (`tertiary`, reset timestamp from `period_end`; duration derived only when both `period_start` and `period_end` are provided)
- **5-hour request guardrail** rendered in **Details** with real request counts (`used / limit`) and consumed progress bar (`model_window`, optional `model_windows` array with deduplication and 24-row cap, or `requests_5h` / `requests_limit_5h` fallback)
- **Account context:** displays API-reported email (`identity.email`), login method (`API Key`), and plan name in Details when provided
- **Usage Dashboard shortcut:** opens `https://openkodo.ai/dashboard` in your default browser only when clicked
- **Native CodexBar UX:** works with Merge Icons switcher tabs (`topLevel: true`), Overview, used/remaining display preference, light/dark themes, and native refresh/error handling

## Installation

Install from a versioned [GitHub Release](https://github.com/LucisUrbe/codexbar-openkodo/releases) rather than piping remote scripts:

1. Download `openkodo.ts` and `SHA256SUMS` from a GitHub Release.
2. Verify the checksum and inspect the source file:
   ```bash
   shasum -a 256 -c SHA256SUMS
   ```
3. In CodexBar, open **Settings → Plugins → Install…** and select `openkodo.ts` (or copy it into `~/.config/codexbar/providers/`).
4. Review and approve the permission sheet in CodexBar.
5. Enter your OpenKodo API key (`ok_live_...`) in the plugin settings and enable **OpenKodo**.

### Getting an OpenKodo API Key

Create an API key in the OpenKodo console (**Dashboard → API keys**; keys start with `ok_live_...`).

For CodexBar CLI usage (`codexbar plugins fetch openkodo`), after completing interactive approval in a terminal, you can override the secret via CodexBar's official environment variable:

```bash
CODEXBAR_PLUGIN_OPENKODO_API_KEY="ok_live_..." codexbar plugins fetch openkodo
```

Avoid pasting real keys into shell history, logs, or screenshots.

## Permissions & Security

When installing `openkodo.ts`, CodexBar will prompt you to approve only:

| Permission | Value | Purpose |
| --- | --- | --- |
| Network origin | `https://api.openkodo.ai` | Single read-only `GET /api/plugin/usage` per refresh |
| Authentication | `Bearer` using secure setting `API_KEY` | Injected by CodexBar; plugin code never reads the secret |
| Capability | `http-status` | Classify `401` / `402` / `403` / `429` / `5xx` errors cleanly without echoing raw responses |
| Dashboard URL | `https://openkodo.ai/dashboard` | Optional browser link opened only on manual click |

This plugin does **not** request `browser-cookies`, `persistent-storage`, local file access, or any other domain (including legacy `api.openkodo.dev` or model catalog endpoints). See [SECURITY.md](SECURITY.md) for privacy details and vulnerability reporting.

## Menu Bar Metric Selection

By default, CodexBar's **Auto** menu-bar metric prioritizes the 7-day window (then the first available window). You can change which OpenKodo window appears in the menu bar without refetching:

1. Open **Settings → Plugins → OpenKodo**.
2. Set **Menu bar metric** to **Auto**, **Primary** (`5 hours`), **Secondary** (`7 days`), or **Tertiary** (`Plan`).
3. Toggle **Used / Remaining** in CodexBar's general display preferences; the plugin reports `usedPercent` and lets CodexBar format remaining percentage natively.

## Quota & Reset Semantics

- **Percentages, not dollars:** Following OpenKodo's official Magpie plugin (`v0.3.5+`), every quota window represents a share of the plan (`0–100%`, truncated to two decimal places). Legacy `*_micros` fields are used strictly as a ratio fallback when direct `*_used_pct` fields are absent or invalid, and are never shown as USD or credit balances.
- **Reset timestamps:** Explicit server timestamps (`resets_5h_at`, `resets_7d_at`, `period_end`) are displayed verbatim when valid. Legacy `oldest_5h` / `oldest_7d` block starts fall back to `+ 5 hours` / `+ 7 days` only when explicit reset timestamps are absent or invalid. Missing, zero, negative, or placeholder dates (such as `0001-01-01T00:00:00Z`) are omitted — reset times are never fabricated.
- **Fixed-block vs. rolling note:** OpenKodo's Magpie plugin documents 5h/7d windows as fixed blocks from the plan period start, whereas `openkodo-cli` documents rolling release behavior. This plugin displays server-reported timestamps without guaranteeing a full reset to zero until verified across a live reset boundary.

## Known Limitations

- Local CodexBar plugins do not support macOS WidgetKit widgets or built-in-only CodexBar surfaces.
- Scope is strictly read-only quota monitoring — model catalogs, pricing, inference routing, and multi-key aggregation are intentionally out of scope.
- Updates are manual: download a new release of `openkodo.ts`, inspect it, replace the installed file, and re-approve if permissions change.
- If CodexBar adds a built-in `openkodo` provider in a future release, delete this third-party plugin and migrate to the built-in provider rather than renaming the plugin ID.

## Uninstall

Open **Settings → Plugins**, select **OpenKodo**, and click **Delete…**. CodexBar removes the plugin file, cached TypeScript output, approval record, settings/secrets, and usage history.

## Development & Verification

Node.js (v22+ / LTS 24) is only needed for local development and CI:

```bash
npm ci
npm run check
```

`npm run check` runs:
- `npm run typecheck` — strict `tsc --noEmit` against vendored CodexBar `v0.87.0` types (`types/codexbar-plugin.d.ts`)
- `npm test` — offline sandboxed VM test suite (`tests/usage.test.mjs`) validating business rules and CodexBar snapshot constraints
- `npm run check:release` — static QuickJS/Sucrase compatibility, secret hygiene, and manifest invariant checks

## Acknowledgements & License

- Plugin code is licensed under the [MIT License](LICENSE).
- Type definitions (`types/codexbar-plugin.d.ts`) are vendored from [CodexBar](https://github.com/steipete/CodexBar) (`v0.87.0`, MIT).
- Quota semantics and API migration reference [OpenKodo-magpie-plugin](https://github.com/OpenKodo/OpenKodo-magpie-plugin) and [openkodo-cli](https://github.com/OpenKodo/openkodo-cli) (MIT).
- Full attribution and license texts are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
