# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-18

### Added

- Standalone single-file TypeScript provider plugin [`openkodo.ts`](openkodo.ts) targeting CodexBar `v0.87.0`+.
- Read-only quota tracking against `GET https://api.openkodo.ai/api/plugin/usage` with host-injected Bearer authentication (`API_KEY`) and `http-status` error classification.
- Plan-share percentage normalization for 5-hour (`primary`), 7-day (`secondary`), and Plan (`tertiary`) windows with two-decimal truncation, legacy micros fallback, and strict omission of missing/invalid windows (no USD or virtual credit balance output).
- Request guardrail details supporting single `model_window`, `model_windows` deduplication (with 24-row cap), and `requests_5h` / `requests_limit_5h` fallback.
- Offline TypeScript typecheck, sandboxed Node test suite, release invariant checker, and GitHub Actions CI/Release workflows.

### Compatibility Baseline

- CodexBar `v0.87.0` (`types/codexbar-plugin.d.ts`)
- OpenKodo Magpie plugin reference commit `cbdc6b3d3e16028de0c2e04a1707e2d8319419de` (v0.3.6)
- OpenKodo CLI reference commit `fc4245f9af701d6154c34e4150fd151c4f8d3436`
