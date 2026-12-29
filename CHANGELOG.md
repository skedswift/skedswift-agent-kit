# Changelog

## 2026-12-29 · Owner recommendations

- Added `fit --owner` and `fit --owner --json` for one scoped decision without credentials.
- Added the same example to the Codex, Claude Code, OpenClaw and Orca instructions.
- Only the signed-in owner can approve a subscription. The kit never initiates checkout.

## Unreleased · December 29, 2026

- Documented owner confirmation and the live and offline checks for Instagram photos, TikTok Inbox and YouTube, including all four agent skills.
- Updated read-only discovery and fit examples for 17 modes and 61 default OpenAPI operations. Local draft previews still cover three destinations.

## 0.1.0-draft.2 — 2026-12-28 (Public Contract Sync: 31 Creator MCP Tools)

- **Tool & API parity:** updated all docs, capability matrix, benchmark prompts, n8n README, and all 4 `SKILL.md` files to reflect **31 Creator MCP tools** (+ 2 resources, 2 prompts), **60 OpenAPI 3.1 operations** (default Brief Link off; **63** when Brief Link is enabled), and **9 public anonymous demo tools** on `POST /mcp/demo` (`get_performance_brief` and `get_post_timeline` are authenticated-only and absent from `/mcp/demo`).
- **`get_updates` vs `GET /v1/events` clarity:** explicitly documented that `get_updates` is the MCP-only cursor-paginated feed while REST `GET /v1/events` returns `{ events }` with an ISO-8601 `since` filter (no cursor pagination).
- **CLI `fit` alignment (`src/commands/fit.mjs`, `src/constants.mjs`, `src/cli.mjs`):** added `other` to `--unsupported` (`FIT_UNSUPPORTED_SLUGS`, 10 slugs total), rendered `under_consideration`, `evaluated_at`, `competitor_prices_checked_at`, `checkout_blockers`, `selected_tier`, and clear `1–50` profile comparison output (including out-of-range and free-tier notes).
- **LangChain starter (`examples/langchain/`):** aligned `weekly-experiment-planner.mjs` and its README to the shipped `get_performance_brief` schema (`coverage`, `baseline.sample_n`, `baseline.distinct_weeks`, `confidence`, `alerts`, `next_experiment`, opt-in `include_excerpts: false` default, suppression when `<5` comparable posts per variant or `<2` distinct weeks, never mutating posts or launching unapproved campaigns).
- **Truthful roadmap & status wording:** standardized `"under consideration"` wording (no ETA promises) and explicit pre-GA closed-checkout / paused-delivery status (`planned $15 USD/month`, up to 15 accounts / 10 GiB).
- **Tests:** expanded `test/cli.test.mjs`, `test/recipes.test.mjs`, and `test/hygiene.test.mjs` to lock the 31-tool contract, `other` slug handling, `1–50` profile ranges, and `get_performance_brief` starter behavior.

## 0.1.0-draft.1 — 2026-12-28 (Public Contract Snapshot: 2026-12-27)

Initial publication-ready draft (`"private": true` until npm namespace is reserved):

- **CLI (`bin/skedswift.mjs`, `src/`):**
  - `doctor` — inspects `GET /billing/plan` and `GET /.well-known/mcp/server.json`, summarizes all 10 `mode_evidence` entries and `checkout_blockers`, and prints safe next step without opening checkout.
  - `fit` — calls `POST /fit.json` with strict schema (`<= 4 KiB`), explicit `tiktok_needs`, optional `unsupported_platforms`, dated comparator savings (suppressed when stale), storage runway, and stop rule.
  - `demo` — executes the 7-step stateless JSON-RPC 2.0 sequence against `POST /mcp/demo`, honors `Retry-After` on `429`/`503`, and provides a labeled `--offline` simulated fixture transcript.
  - `brief --preview` — 100% local validator and Markdown preview for 1–14 item, <= 7-day briefs (checks IANA timezone, offset-bearing ISO timestamps, explicit TikTok `post_mode`, YouTube Shorts `<= 180s` and vertical/square hints, Instagram JPEG/Reel bounds, and rejects accidental credentials, URLs, emails, or local paths).
- **Skills (`skills/`):** tailored `SKILL.md` workflows for Claude Code, Codex, Orca, and OpenClaw.
- **Builder Starters (`examples/`):** importable n8n review-router workflow (external sends disabled by default), zero-dependency Vercel AI SDK validate-and-handoff starter, and zero-dependency LangChain weekly experiment planner.
- **Fixtures (`fixtures/`):** `short-too-long.json`, `sample-week.json`, and `expected-demo-output.json`.
- **Docs (`docs/`):** `CAPABILITY_MATRIX.md`, `CLIENT_SETUP.md` (explicitly labeling Cursor, Windsurf, and Zed as remote URL recipes pending end-to-end OAuth verification), `FAILURE_RECOVERY.md`, and `BENCHMARK_PROMPTS.md`.
- **Tests (`test/`):** offline CLI, recipe, skill, fixture, and hygiene test suite (`node --test test/*.test.mjs`).
