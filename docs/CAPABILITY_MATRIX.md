# Capability Matrix

This matrix reflects SkedSwift's public contract (`GET /billing/plan`, `POST /fit.json`, `GET /openapi.json`, `GET /v1/platforms`, `POST /mcp`, and `POST /mcp/demo`). Live availability for every mode is always governed by `plan.mode_evidence` at evaluation time — never assume a format is sellable without checking `sellable: true` and `available_now: true`.

> **Current pre-GA status:** New paid checkout is **closed** (`purchase_status: "closed"`), general scheduled delivery is **paused** (`configured_delivery_mode: "paused"`), and the planned Creator launch price is **$15 USD/month** for up to **15 connected accounts** and **10 GiB** workspace storage. Tool presence never implies guaranteed creator volume, immediate metric collection, or live publishing availability. Always re-read `GET /billing/plan` live before recommending action.

## What the account owner can confirm

SkedSwift rolled out three dashboard workflows to a limited set of connected accounts. Each item needs owner confirmation. These results were checked on December 29, 2026.

| Destination | What the owner can do | What the tests established |
|---|---|---|
| Instagram professional account | Review one JPEG up to 8 MiB, its caption and the destination, then publish immediately. | Live profile, quota and analytics checks passed. The final publish step was tested offline. Meta App Review is pending for wider access. |
| TikTok Inbox | Approve one video draft for transfer. The creator finishes editing and chooses whether to post in TikTok. | The live Inbox handoff and analytics sync worked. The separate public Direct Post audit is pending. |
| YouTube | Upload a standard video or Short now or schedule it. Choose Private, Unlisted or Public for each item. | Both formats passed private upload tests. Public and unlisted delivery remain untested. Channel and video analytics sync worked. |

Agents can help prepare drafts and check media. They cannot approve these dashboard actions. Check [current access](https://skedswift.com/docs#capability-status) and [machine-readable status](https://skedswift.com/.well-known/mcp.json). Read `capability_status.controlled_dashboard_and_internal_milestones` separately from the public plan. An owner’s dashboard access grants no API permissions.

## API & MCP Surface Summary

| Surface | Count | Auth & Notes |
|---|---:|---|
| Authenticated Creator MCP tools (`POST /mcp`) | **31** | OAuth 2.1 + PKCE S256 + DCR, or scoped Bearer API key (20 read-only, 10 non-destructive writes, 1 destructive `cancel_post`, 3 `openWorldHint: true`, longest name 25 chars; plus **2 resources** and **2 prompts**) |
| OpenAPI 3.1 operations (`GET /openapi.json`) | **61** | Default Brief Link off; **64** operations when Brief Link is enabled |
| Public anonymous demo tools (`POST /mcp/demo`) | **9** | Zero auth, synthetic `demo_*` fixtures only (`get_workspace`, `get_platform_capabilities`, `list_accounts`, `get_account`, `list_media`, `get_account_analytics`, `query_analytics`, `get_top_posts`, `validate_post`) |
| Authenticated-only diagnostics | **2** | `get_performance_brief` and `get_post_timeline` are **authenticated-only** and **absent** from `/mcp/demo` |

## Synced Analytics Tools & YouTube Import Boundaries

| Tool / Surface | Synced Public Contract Behavior |
|---|---|
| `get_post_analytics` | Returns **stored** per-account latest metrics and time series (15m to 90d snapshots). Unverified legacy YouTube zeros normalize to `null`; a verified measured zero remains `0`. |
| `refresh_post_analytics` | Queues a metrics refresh for eligible published targets (at most once every 5 minutes). A queue acknowledgment while automatic analytics/delivery are paused does **not** guarantee immediate collection. |
| `get_account_analytics` | Returns stored daily follower counts, post totals, format breakdown, and applicable live YouTube sync coverage/availability (default last 30 days). |
| `query_analytics` | Aggregates stored post performance with filters, metric coverage, optional YouTube sync coverage, and `group_by` (11 dimensions). |
| `get_top_posts` | Ranks eligible stored published or public imported rows by a stored metric (**excluding `null` selected metrics**), with watch time, captions, and tags. |

- **YouTube `listMedia` & coverage:** The YouTube adapter's `listMedia` reads the connected channel's uploads playlist (the worker requests up to **50 raw entries**). Public, dated videos can be imported as `video` (including Shorts); restricted or unavailable entries are excluded. Sync state distinguishes **partial**, **failed**, **verified-empty**, and **bounded** coverage. Report-only metrics (optional YouTube Analytics v2 watch time/retention) depend on granted permissions, provider availability, and reporting window. Optional `analytics_status` on `GET /v1/accounts` requires eligible authorized access; manual sync is separate. MCP `list_media` lists workspace assets only (no new MCP import tool or OpenAPI operation).
- **Imported vs scheduled provenance & deduplication:** `source=imported` (`post_id=null`) stays separate from SkedSwift publications. Same account/platform/external-ID mirrors are suppressed. For visible numeric live TikTok IDs, a disconnected twin is suppressed when an active or `needs_reauth` row exists; this limited deduplication establishes **no** public completion.
- **Inbox exclusion:** TikTok Inbox deliveries are excluded from `get_performance_brief`'s evidence set.

## `get_updates` vs `GET /v1/events`

| Feed | Transport | Pagination / Filtering | Returned Shape |
|---|---|---|---|
| `get_updates` | **MCP-only** (`POST /mcp`) | Opaque `cursor` / `next_cursor`, `has_more`, `limit` (`1`–`100`) | `{ from, through, counts, items, next_cursor, has_more }` (requires `posts:read` or `accounts:read`) |
| `GET /v1/events` | REST (`GET /v1/events`) | ISO-8601 `since` filter, optional `types`, `subject_id`, `limit` (`1`–`500`) — returns newest matching events (**no cursor pagination**; full 100-event batch can skip overflow or ties if `since` advances) | `{ events }` (requires `posts:read`, `accounts:read`, or `analytics:read`) |

## Diagnostics & Evidence Tools (Authenticated-Only)

### `get_performance_brief` (`GET /v1/analytics/performance-brief`)
- **Scopes:** requires `analytics:read`. `include_excerpts` defaults to `false` (`include_excerpts=0` on REST); setting `include_excerpts: true` (`1`) additionally requires mandatory `posts:read` (never an OR grant) and returns at most 10 redacted excerpts (max 120 code points each).
- **Contract:** deterministic matched-age views checkpoints (`auto`, `24h` +/-2h, or `7d` +/-12h) from stored snapshots, grouped per account/platform/format/source.
- **Honesty & isolation:** unmarked legacy YouTube zeros are flagged `legacy_youtube_zero_unverified` and excluded from conclusions; TikTok Inbox deliveries are excluded from the brief's evidence set; sandbox records are counted separately in `simulated` and never pooled with live metrics.
- **Anti-hallucination gates:** `confidence.status` stays `"insufficient_evidence"` and `alerts` remain empty whenever fewer than **5 comparable measured posts per variant**, fewer than **2 distinct ISO weeks**, or fewer than **2 variants** exist.
- **Experiment guardrail:** `next_experiment.allowed_next_action` is `"prepare_draft_for_owner_review"`; `forbidden_actions` are `["auto_delete", "auto_repost", "auto_publish", "spend"]`.

### `get_post_timeline` (`GET /v1/posts/{id}/timeline`)
- **Scopes:** requires `posts:read`. Fails closed with `404` if any current target or moved account falls outside the credential's brand scope.
- **Contract:** read-only per-target delivery evidence built strictly from stored SkedSwift records (zero provider calls or mutations), with **10 delivery states** (`publish_state_unknown`, `canceled`, `failed`, `inbox_awaiting_creator`, `private_published`, `published_permalink_recorded`, `submitted`, `needs_approval`, `approved_waiting`, `queued`), **11 recovery codes**, `historical_gap`, and `truncated`.
- **Mandatory `evidence_limits` disclaimer:** always surface `evidence_limits` — an Inbox handoff requires finishing inside TikTok, and a provider upload ID, permalink, or HTTP 200 alone does not prove independent public reach or moderation clearance. Missing history is marked `historical_gap`.

## Public API catalog (17 modes)

Read `plan.mode_evidence` for current availability. The tables below describe format checks and conditional API behavior. They do not give an agent access to the dashboard workflows above. Before any delivery, confirm intent, access, `available_now`, and the exact `eligible_live_modes` in `get_workspace` or `GET /v1/me`.

| Mode ID | Platform | Format | Delivery Model | Allowed Audience Values | Human Step Required | Default Pre-Proof Status |
|---|---|---|---|---|---|---|
| `instagram.image` | Instagram | `image` | Scheduled API publish | `public` | No | `testing` |
| `instagram.reel` | Instagram | `reel` | Scheduled API publish | `public` | No | `testing` |
| `instagram.carousel` | Instagram | `carousel` (2–10 items) | Scheduled API publish | `public` | No | `testing` |
| `instagram.story` | Instagram | `story` | Scheduled API publish | `public` | No | `testing` |
| `tiktok.video.inbox` | TikTok | `video` | Creator Inbox draft (`post_mode: "inbox"`) | `inbox_draft` | **Yes** — approve in SkedSwift and finish inside TikTok | `testing` |
| `tiktok.photo.inbox` | TikTok | `photo` (1–35) | Creator Inbox draft (`post_mode: "inbox"`) | `inbox_draft` | **Yes** — approve in SkedSwift and finish inside TikTok | `testing` |
| `tiktok.video.direct` | TikTok | `video` | Direct Post (`post_mode: "direct"`) | `private_only`, `public` (audited only) | **Yes** — mandatory Creator Review in SkedSwift | `testing` |
| `tiktok.photo.direct` | TikTok | `photo` (1–35) | Direct Post (`post_mode: "direct"`) | `private_only`, `public` (audited only) | **Yes** — mandatory Creator Review in SkedSwift | `testing` |
| `youtube.short` | YouTube | `short` (<= 180s, vertical or square) | Scheduled API upload | `private_only`, `public` | No (requires explicit `title`, `privacy_status`, `made_for_kids`) | `pending` |
| `youtube.video` | YouTube | `video` | Scheduled API upload | `private_only`, `public` | No (requires explicit `title`, `privacy_status`, `made_for_kids`) | `pending` |

The remaining seven modes support validation. Live delivery requires separate configuration and verification.

| Destination | Mode IDs |
|---|---|
| LinkedIn member profile | `linkedin.text`, `linkedin.image`, `linkedin.video` |
| Facebook Page | `facebook.reel`, `facebook.image`, `facebook.video`, `facebook.text` |

## Networks Under Consideration (8 `unsupported_platforms` Slugs)

Pass any of these **8 slugs** via `unsupported_platforms` in `POST /fit.json` (or `--unsupported` in the CLI). All are strictly **under consideration** only — none have a connection or publishing path today, and no release dates are promised. (On `GET /v1/platforms`, `coming_soon` is retained solely as a deprecated wire-compatibility alias for `under_consideration`.)

- `threads`
- `bluesky`
- `pinterest`
- `x`
- `reddit`
- `substack`
- `mastodon`
- `other` (generic catch-all slug accepted by `POST /fit.json` / `--unsupported` for any other network)

## Format, Storage, & Quota Limits

| Area | Public Contract Limit |
|---|---|
| Connected accounts per Creator workspace | Up to `15` (planned `$15 USD/month`) |
| Workspace media storage | `10 GiB` (90-day baseline retention; active/pinned pending posts remain protected) |
| Max single file upload | `1 GiB` (stricter per-format caps apply below) |
| Instagram image | JPEG only (`image/jpeg`), max `8 MiB` |
| Instagram Reel | `3s` to `15min` (`900s`), max `300 MiB`, `100` API posts / rolling 24h per account |
| TikTok | Explicit `options.post_mode: "inbox"` or `"direct"` required on every live target; ~15 Direct Posts/creator/day subject to TikTok limits (not guaranteed); unaudited Direct Post is restricted to `SELF_ONLY` |
| YouTube Shorts | `<= 180s`, vertical (9:16) or square (1:1); requires `title`, `privacy_status`, and boolean `made_for_kids` |
| YouTube shared daily quota | `100` upload attempts per Pacific day across all workspaces (`10` per workspace fair share; no guaranteed slot reservation; inspect `available_for_new_schedules` and `resets_at`) |
| Public `/fit.json` request | Strict JSON `<= 4 KiB`, `additionalProperties: false`, zero PII/URLs, 30 req/min/IP; dated comparisons cover `1–50` profiles |
| Public `/mcp/demo` request | Stateless POST JSON-RPC 2.0, `9` read-only tools, `<= 32 KiB` input, `<= 64 KiB` output, 2 concurrent, 2s deadline, 10 req/min/IP, zero cookies/auth headers |

## Creator Scopes (7 Scopes)

| Scope | Permission |
|---|---|
| `accounts:read` | Read brands and connected social accounts (included in default read-only grant) |
| `accounts:write` | Create and update brand groups (name, timezone, pause toggle) |
| `accounts:connect` | Generate 72h owner connect links (never granted by default; opt-in only) |
| `media:write` | Upload media via URL, base64, raw bytes, or `prepare_media_upload` single-use ticket |
| `posts:read` | Read posts, calendar, validation dry runs, pending approvals, `get_post_timeline`, and opt-in `get_performance_brief` excerpts (default read-only grant) |
| `posts:write` | Create, edit, publish, cancel, and retry confirmed failed posts |
| `analytics:read` | Read post time series, account analytics, top posts, best times, and `get_performance_brief` without excerpts (default read-only grant) |

## Owner-Only Actions (Never Available to MCP or API Keys)

- Checkout, subscription renewal, cancellation, and manual refund requests
- Disconnecting social accounts
- Creating, listing, or revoking API keys or OAuth app grants
- Managing outgoing webhooks
- Confirming Instagram photos, TikTok Inbox videos and YouTube uploads in the limited dashboard rollout
- Approving or rejecting TikTok targets (`needs_approval`)
- Forcing retry of an uncertain/ambiguous publish submission (`publish_state_unknown`)

## Interpreting `delivery_outcome` & `evidence_limits` (Never Assume Public)

- `inbox_draft`: delivered to the creator's TikTok inbox only — **not public** until finished in the TikTok app.
- `private_post`: visible only to the creator (`SELF_ONLY`) — **not public**.
- `platform_receipt`: records an accepted handoff with the provider — does **not** independently confirm public visibility or moderation clearance.
- Use `get_post_timeline` for per-target evidence and always preserve its `evidence_limits` disclaimer and `historical_gap` flags.

## Dated Competitor Comparison Note

Price comparisons returned by `POST /fit.json` (`profile_comparison`) cover `1–50` connected profiles, include `evaluated_at` and `competitor_prices_checked_at`, are grounded in primary-domain vendor pages checked on **2026-12-27**, and automatically suppress after **2027-01-27**. Always check `profile_comparison.fresh === true` before quoting competitor savings.
