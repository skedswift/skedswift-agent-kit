# SkedSwift Agent Kit

Check a social publishing workflow before asking someone to subscribe. Give the account owner a short answer with the formats you checked and one next step. **No login, API key or dependencies required.**

[Plan a week](https://skedswift.com/) · [Try a short video check](https://skedswift.com/short-video-checker) · [Read current availability](https://skedswift.com/pricing#platform-access) · [MCP and REST docs](https://skedswift.com/docs)

SkedSwift is in limited rollout. General scheduling and new paid checkout are closed. The planned Creator price is USD 15 a month for up to 15 accounts and 10 GiB per workspace. The [live plan](https://skedswift.com/billing/plan) is authoritative.

## Give the owner one decision

> Can my assistant prepare Instagram Reels, hand videos to my TikTok Inbox and check one YouTube Short per day for three profiles? Tell me what I would need to do and whether I should pay. Do not sign me up or post anything.

Use Node 22 or later. Clone once, then run the last line in the kit directory with permission to check public availability. The npm package is private.

```sh
git clone https://github.com/skedswift/skedswift-agent-kit.git
cd skedswift-agent-kit
node ./bin/skedswift.mjs fit --owner --accounts 3 --platforms instagram,tiktok,youtube --tiktok inbox_draft --youtube-per-day 1
```

The command makes one anonymous request and prints a short answer with at most one link. Add `--json` for `owner_recommendation` and `stop_rule`. Omit `--owner` for detailed evidence. The CLI never opens a link, joins a list or initiates a payment.

| Returned action | What to tell the owner |
| --- | --- |
| `join_waitlist` | The requested setup is unavailable. The owner can choose whether to request updates. |
| `compare_alternatives` | Explain the requirement that rules out SkedSwift and check current alternatives. |
| `recheck` | Stop before payment. Recheck access or clarify the requirement. |
| `review_plan` | Confirm the exact formats and audience. Refresh the public plan before requesting recurring billing consent. The signed-in owner handles checkout. |

Older servers can return a link for updates while checkout is closed. The CLI otherwise reports `recheck` when it cannot verify the recommendation. A successful CLI exit means the check ran. It grants no permission to publish or pay.

## What the account owner can confirm

SkedSwift rolled out three dashboard workflows to a limited set of connected accounts. Each item needs owner confirmation. These results were checked on December 29, 2026.

| Destination | What the owner can do | What the tests established |
|---|---|---|
| Instagram professional account | Review one JPEG up to 8 MiB, its caption and the destination, then publish immediately. | Live profile, quota and analytics checks passed. The final publish step was tested offline. Meta App Review is pending for wider access. |
| TikTok Inbox | Approve one video draft for transfer. The creator finishes editing and chooses whether to post in TikTok. | The live Inbox handoff and analytics sync worked. The separate public Direct Post audit is pending. |
| YouTube | Upload a standard video or Short now or schedule it. Choose Private, Unlisted or Public for each item. | Both formats passed private upload tests. Public and unlisted delivery remain untested. Channel and video analytics sync worked. |

Agents can help prepare drafts and check media. They cannot approve these dashboard actions. Check [current access](https://skedswift.com/docs#capability-status) and [machine-readable status](https://skedswift.com/.well-known/mcp.json). Read `capability_status.controlled_dashboard_and_internal_milestones` separately from the public plan. An owner’s dashboard access grants no API permissions.

## Evaluation-First Quickstart (Node >= 22, Zero Dependencies)

No `npm install` needed. Start offline first:

```sh
# 1. Offline synthetic rehearsal first (zero network calls; 190s rejection -> 42s fix, still unscheduled/unpublished)
node ./bin/skedswift.mjs demo --fixture short-too-long --offline

# 2. Only with explicit separate network authorization — check public descriptor and 2-profile TikTok Inbox fit
# Note: `doctor` reads the site's discovery descriptor and cannot verify an external Official MCP Registry listing.
node ./bin/skedswift.mjs doctor
node ./bin/skedswift.mjs fit --accounts 2 --platforms tiktok --tiktok inbox_draft

# 3. Stop cleanly whenever plan/fit reports closed, unavailable, or unfit.
# Optional broader evaluation tests:
node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --youtube-per-day 2
node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --unsupported threads,other
node ./bin/skedswift.mjs demo --fixture short-too-long
node ./bin/skedswift.mjs brief --file ./fixtures/sample-week.json --preview
```

All commands accept `--json`. Networked commands accept `--base-url <url>` (defaults to `https://skedswift.com`; rejects non-HTTPS URLs except literal `http://127.0.0.1` and `http://localhost` for local testing).

## Public Contract Surface

- **31 Creator MCP tools** (plus 2 resources and 2 prompts) on `POST https://skedswift.com/mcp` (OAuth 2.1 + PKCE S256 + DCR, or scoped Bearer API key). Tool presence never implies guaranteed creator volume, immediate metric collection, or live publishing availability — every operation is gated by permissions, entitlement, and mode availability.
- **61 OpenAPI 3.1 operations** (default Brief Link off; **64** when Brief Link is enabled) at `GET https://skedswift.com/openapi.json`.
- **9 public anonymous demo tools** on `POST https://skedswift.com/mcp/demo` (synthetic fixtures only; `get_performance_brief` and `get_post_timeline` are authenticated-only and absent from `/mcp/demo`).
- The public catalog covers 17 modes on five platforms. `fit` also recognizes LinkedIn member profiles and Facebook Pages for evaluation. The local brief preview covers Instagram, TikTok and YouTube.
- **8 allowlisted `unsupported_platforms` slugs** on `POST /fit.json` (`threads`, `bluesky`, `pinterest`, `x`, `reddit`, `substack`, `mastodon`, plus `other`), all strictly `"under consideration"` with no connection or publishing path and no release-date promises.
- **Synced analytics & YouTube import boundaries:** `get_post_analytics` normalizes unverified legacy YouTube zeros to `null` (verified measured zero stays `0`); `refresh_post_analytics` queues eligible refreshes on a 5-min cooldown (queue ack during pause does not promise immediate collection); `get_account_analytics` and `query_analytics` expose applicable YouTube sync coverage/availability; `get_top_posts` ranks eligible stored published or public imported rows excluding null selected metrics. YouTube `listMedia` reads the uploads playlist (up to 50 raw entries requested by the worker; public dated videos imported as `video` incl. Shorts; restricted/unavailable excluded; optional Analytics v2 reports). `source=imported` (`post_id=null`) stays separate from SkedSwift publications, and TikTok Inbox is excluded from `get_performance_brief`.

## What Is Inside

- **Zero-dependency CLI (`bin/skedswift.mjs`, `src/`):** Node >= 22 built-ins only. Zero third-party packages, zero install scripts, zero telemetry.
- **Installable Agent Skills (`skills/`):** Ready-to-copy `SKILL.md` playbooks for Claude Code, Codex, Orca, and OpenClaw. (No client compatibility badge is implied by a Markdown test.)
- **Three Builder Starters (`examples/`):**
  - `examples/n8n/skedswift-updates-review-router.json` — importable workflow polling REST `GET /v1/events` (outbound sends disabled by default; `#/review` / `#/activity` / `#/accounts` fallbacks; stops without advancing `since` on a full 100-event batch)
  - `examples/vercel-ai-sdk/validate-and-handoff.mjs` — validate, compute deterministic `idempotency_key`, stop cleanly on synthetic demo, missing publish intent, closed/unfit plan, or unmatched target mode
  - `examples/langchain/weekly-experiment-planner.mjs` — aligned to the shipped `get_performance_brief` schema (`include_excerpts: false` default, suppresses comparative claims and alerts when `<5` comparable posts per variant or `<2` distinct weeks, never mutates posts or launches campaigns)
- **Versioned Synthetic Fixtures (`fixtures/`):** `short-too-long.json`, `sample-week.json`, and `expected-demo-output.json` (all labeled `demo: true, published: false`).
- **Truthful Docs (`docs/`):** capability matrix, client setup verification table, failure recovery playbook, and frozen 8-prompt agent evaluation benchmark.

## Reproducible Demo Outcome (`short-too-long`)

| Step | Action | Expected Outcome |
|---:|---|---|
| 1 | `initialize` | Connects to stateless `skedswift-demo` (synthetic only, 9 tools) |
| 2 | `notifications/initialized` | Accepted (`202` empty or `200`) |
| 3 | `list_accounts` | Returns `demo_acc_ig`, `demo_acc_tt`, `demo_acc_yt` |
| 4 | `list_media` | Returns `demo_med_vertical_42s`, `demo_med_vertical_190s`, and 3 other fixtures |
| 5 | `validate_post` (190s Short) | `valid: false`, `video_too_long` on `media[0]` (> 180s Short limit), `scheduled_at: null` |
| 6 | `validate_post` (42s Short) | `valid: true`, `ready_to_schedule: false`, `scheduled_at: null` (`publish_intent_required`) |
| 7 | `get_top_posts` | Returns synthetic ranked sample (`demo_post_2`, `demo_post_1`, `demo_post_3`) |

## Running Offline Tests & Hygiene Checks

```sh
node --test test/*.test.mjs
```

Runs 100% offline using Node's built-in test runner against ephemeral `127.0.0.1` loopback mock servers:
- `test/cli.test.mjs` — `doctor` (`2025-07-09` and `2025-12-11` descriptors), `fit` (2-profile TikTok Inbox closed/proven/Direct-rejection cases, `other` in `--unsupported`, 1–50 profile range), `demo` (including 429 `Retry-After` fallback and `--offline`), `brief --preview`, URL guardrails
- `test/recipes.test.mjs` — n8n JSON structure (`#/review`, `#/activity`, `#/accounts`, full-batch guard), Vercel AI SDK demo/intent/mode-match stop regressions, LangChain `get_performance_brief` dry runs, all 4 `SKILL.md` front-matter/stop rules, capability matrix parity, fixture alignment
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
