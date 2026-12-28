# skedswift-agent-kit (Draft)

> **Status: Draft (`"private": true`).** This repository is a standalone, zero-secret, zero-dependency companion kit for evaluating [SkedSwift](https://skedswift.com) without an account, API key, or live write. Current public status is pre-GA: new paid checkout is **closed**, scheduled delivery is **paused**, and the planned Creator launch price is **$15 USD/month** (up to 15 accounts / 10 GiB workspace storage). The npm package name `skedswift-agent-kit` is not claimed as published yet — run commands locally with `node ./bin/skedswift.mjs` until the package namespace is reserved and released.

## Public Contract Surface

- **31 Creator MCP tools** (plus 2 resources and 2 prompts) on `POST https://skedswift.com/mcp` (OAuth 2.1 + PKCE S256 + DCR, or scoped Bearer API key).
- **60 OpenAPI 3.1 operations** (default Brief Link off; **63** when Brief Link is enabled) at `GET https://skedswift.com/openapi.json`.
- **9 public anonymous demo tools** on `POST https://skedswift.com/mcp/demo` (synthetic fixtures only; `get_performance_brief` and `get_post_timeline` are authenticated-only and absent from `/mcp/demo`).
- **10 allowlisted `unsupported_platforms` slugs** on `POST /fit.json` (`facebook`, `linkedin`, `threads`, `bluesky`, `pinterest`, `x`, `reddit`, `substack`, `mastodon`, plus `other`), all strictly `"under consideration"` with no connection or publishing path and no release-date promises.

## What Is Inside

- **Zero-dependency CLI (`bin/skedswift.mjs`, `src/`):** Node >= 22 built-ins only. Zero third-party packages, zero install scripts, zero telemetry.
- **Installable Agent Skills (`skills/`):** Ready-to-copy `SKILL.md` playbooks for Claude Code, Codex, Orca, and OpenClaw.
- **Three Builder Starters (`examples/`):**
  - `examples/n8n/skedswift-updates-review-router.json` — importable workflow polling REST `GET /v1/events` (`since` filter; outbound sends disabled by default; cursor checkpointed strictly after handling)
  - `examples/vercel-ai-sdk/validate-and-handoff.mjs` — validate, compute deterministic `idempotency_key`, stop cleanly for owner approval
  - `examples/langchain/weekly-experiment-planner.mjs` — aligned to the shipped `get_performance_brief` schema (`include_excerpts: false` default, suppresses comparative claims and alerts when `<5` comparable posts per variant or `<2` distinct weeks, never mutates posts or launches unapproved campaigns)
- **Versioned Synthetic Fixtures (`fixtures/`):** `short-too-long.json`, `sample-week.json`, and `expected-demo-output.json` (all labeled `demo: true, published: false`).
- **Truthful Docs (`docs/`):** capability matrix, client setup verification table, failure recovery playbook, and frozen 8-prompt agent evaluation benchmark.

## Quickstart (Zero Credentials, Zero Writes)

Requires **Node >= 22**. No `npm install` needed.

```sh
# 1. Check live plan state, mode evidence, blockers, and MCP registry identity
node ./bin/skedswift.mjs doctor

# 2. Evaluate a 10-profile setup (all 10 unsupported slugs including "other" are supported)
node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --youtube-per-day 2
node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --unsupported linkedin,other

# 3. Rehearse the 7-step read-only JSON-RPC 2.0 demo (or add --offline for zero network calls)
node ./bin/skedswift.mjs demo --fixture short-too-long
node ./bin/skedswift.mjs demo --fixture short-too-long --offline

# 4. Validate and preview a local 7-day brief (100% local, never transmitted)
node ./bin/skedswift.mjs brief --file ./fixtures/sample-week.json --preview
```

All commands accept `--json`. Networked commands accept `--base-url <url>` (defaults to `https://skedswift.com`; rejects non-HTTPS URLs except literal `http://127.0.0.1` and `http://localhost` for local testing).

## Reproducible Demo Outcome (`short-too-long`)

| Step | Action | Expected Outcome |
|---:|---|---|
| 1 | `initialize` | Connects to stateless `skedswift-demo` (synthetic only, 9 tools) |
| 2 | `notifications/initialized` | Accepted (`202` empty or `200`) |
| 3 | `list_accounts` | Returns `demo_acc_ig`, `demo_acc_tt`, `demo_acc_yt` |
| 4 | `list_media` | Returns `demo_med_vertical_190s`, `demo_med_vertical_42s`, and 3 other fixtures |
| 5 | `validate_post` (190s Short) | `valid: false`, `video_too_long` (> 180s Short limit) |
| 6 | `validate_post` (42s Short) | `valid: true`, `ready_to_schedule: false` (explicit publish intent still required) |
| 7 | `get_top_posts` | Returns synthetic ranked sample (`demo_post_2`, `demo_post_1`, `demo_post_3`) |

## Running Offline Tests & Hygiene Checks

```sh
node --test test/*.test.mjs
```

Runs 100% offline using Node's built-in test runner against ephemeral `127.0.0.1` loopback mock servers:
- `test/cli.test.mjs` — `doctor`, `fit` (including `other` in `--unsupported` and 1–50 profile range), `demo` (including 429 `Retry-After` fallback and `--offline`), `brief --preview`, URL guardrails
- `test/recipes.test.mjs` — n8n JSON structure, Vercel AI SDK and LangChain `get_performance_brief` dry runs, all 4 `SKILL.md` front-matter/stop rules, capability matrix parity, fixture alignment
- `test/hygiene.test.mjs` — zero secrets, zero emails, zero local paths, zero private server references, zero internal release IDs, zero unverified editor badges

## Documentation & Links

- [Capability Matrix](docs/CAPABILITY_MATRIX.md)
- [Client Setup & Verification Status](docs/CLIENT_SETUP.md)
- [Failure Recovery Playbook](docs/FAILURE_RECOVERY.md)
- [Frozen Benchmark Prompts](docs/BENCHMARK_PROMPTS.md)
- [Security Policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- Canonical service: [https://skedswift.com](https://skedswift.com) · [Docs](https://skedswift.com/docs) · [Pricing](https://skedswift.com/pricing) · [OpenAPI](https://skedswift.com/openapi.json)

## License

MIT License — Copyright (c) 2026 Daceflow AI LLC. See [LICENSE](LICENSE).
