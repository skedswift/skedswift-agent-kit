# Failure Recovery Playbook

**Golden rule: Never blindly retry an ambiguous write or publish timeout.** Every failure category below maps to a deterministic, safe recovery step.

## 1. Closed Plan or Paused Delivery

- **Symptom:** `purchase_status` is `"closed"` or `"test_only"`, `checkout_available` is `false`, `delivery_ready` is `false`, `configured_delivery_mode` is `"paused"`, or `checkout_blockers` is non-empty. (Current pre-GA baseline: closed checkout, paused general delivery, planned Creator launch price `$15 USD/month`, up to 15 accounts / 10 GiB workspace storage.)
- **Recovery:**
  1. Stop immediately before checkout or promising a posting time, creator volume, immediate metric collection, or live publishing.
  2. Report exact `checkout_blockers` and `mode_evidence` status.
  3. Offer offline synthetic rehearsal (`skedswift demo --fixture short-too-long --offline`) or local planning (`skedswift brief --file <week.json> --preview`).
  4. Never construct a checkout URL or retry checkout endpoints in a loop.

## 2. Scope Denial, Missing Subscription, or Owner-Only Action (`402` / `403` / `404`)

- **Symptom:** HTTP `402` (subscription required), HTTP `403` (missing scope or owner-session-only action), or HTTP `404` on scoped reads (`get_post_timeline`).
- **Recovery:**
  1. Do not retry with broader guessed parameters or ask for passwords/cards.
  2. For `402`: re-read `GET /billing/plan`; follow the Stop Rule or hand off to the signed-in owner via an Owner Approval Brief only if live checkout is open and the requested mode is eligible.
  3. For `403`: inspect `get_workspace` scopes. Request only the minimum required scope from the owner (e.g., `posts:read` for validation or `get_post_timeline`, `analytics:read` for `get_performance_brief` with `include_excerpts: false`, `posts:read` in addition to `analytics:read` only when `include_excerpts: true`, `accounts:connect` explicitly for connect links). Route owner-only actions (TikTok approvals, disconnects, webhooks, key revocation, billing) to the dashboard.
  4. For `get_post_timeline` returning `404`: the endpoint fails closed when any current target or moved account falls outside the credential's authorized brand scope — ask the owner to check the post in the dashboard or grant the required brand scope.

If an owner sees an Instagram photo, TikTok Inbox or YouTube action while general delivery is paused, read the [dashboard access guide](https://skedswift.com/docs#capability-status). A restricted dashboard action requires per-item owner confirmation. Leave the item as a draft and never retry through another destination.

## 3. Missing or Unsupported Platform

- **Symptom:** Request includes any of the **8 allowlisted `unsupported_platforms` slugs**: `threads`, `bluesky`, `pinterest`, `x`, `reddit`, `substack`, `mastodon`, or `other`.
- **Recovery:**
  1. Pass those slugs in `unsupported_platforms` (`--unsupported`) on `POST /fit.json`.
  2. Do **not** silently drop an unsupported network to report a partial `"fit"`.
  3. Pass LinkedIn and Facebook under `platforms` for evaluation. Their catalog entries cover member profiles and Pages. Check exact availability for every mode. Surface returned alternatives only when `fresh === true`.

## 4. Upload, Format, or Storage Failure (`409` / `410` / `413` / `415`)

- **Symptom:** `prepare_media_upload` ticket expired (`410`), storage full (`409`), file too large (`413`), PNG rejected by Instagram (`415`), or YouTube Short > 180s / landscape.
- **Recovery:**
  1. On `410` (expired/used ticket): call `prepare_media_upload` once to mint a fresh single-use ticket and send exact `Content-Type` + `Content-Length` with **no** `Authorization` or `Cookie` header.
  2. On `415` or validation error: convert PNG to JPEG for Instagram, trim YouTube Shorts to `<= 180s`, or crop to 9:16 / 1:1. Re-run `validate_post`.
  3. On `409` (workspace storage full): inform the owner which unreferenced assets can be deleted after checking pinned pending posts; never auto-delete scheduled media.
  4. If the agent host cannot `PUT` bytes directly, switch to owner dashboard upload and resume with `media.id`.

## 5. Analytics Gaps, Paused Refreshes, & Imported Provenance

- **Symptom:** `null` metrics on YouTube posts, queued refresh producing no new snapshot, partial/failed/bounded YouTube sync coverage, or duplicate-looking TikTok imported entries.
- **Recovery:**
  1. **`get_post_analytics`:** unverified legacy YouTube zeros normalize to `null`; a verified measured zero remains `0`. Never invent or zero-fill `null` metrics.
  2. **`refresh_post_analytics`:** enforces a 5-minute cooldown on eligible published targets. A queue acknowledgment during paused delivery does **not** guarantee immediate collection.
  3. **`get_account_analytics` / `query_analytics` / YouTube `listMedia`:** inspect reported YouTube sync coverage/availability (`partial`, `failed`, `verified_empty`, `bounded`; uploads playlist up to 50 raw entries requested by worker; optional Analytics v2 reports).
  4. **`get_top_posts` & `get_performance_brief`:** `get_top_posts` ranks eligible stored published or public imported rows excluding `null` selected metrics. `source=imported` (`post_id=null`) remains separate from SkedSwift publications. Limited live numeric TikTok disconnected-twin deduplication establishes **no** public completion, and TikTok Inbox is excluded from `get_performance_brief`.

## 6. Quota Delay or Rate Limiting (`429` / `503` / YouTube Pacific Cap)

- **Symptom:** HTTP `429` or `503` with `Retry-After`, or YouTube `available_for_new_schedules === 0`.
- **Recovery:**
  1. Read `Retry-After` integer seconds. Do not hammer the endpoint.
  2. On `/mcp/demo`: `skedswift demo` waits at most once when `Retry-After <= 2s`; otherwise it stops cleanly and prints the labeled offline fallback transcript (`mode: "offline_fallback_after_429"`).
  3. On YouTube quota exhaustion: show `available_for_new_schedules` and `resets_at` (midnight Pacific). Offer a later Pacific day with explicit owner confirmation. Never promise `effective_uploads_left_today` reserves a future slot.

## 7. Ambiguous Publish Timeout (`publish_state_unknown`)

- **Symptom:** Network timeout, connection reset, or HTTP `5xx` during `create_post` / `publish_post_now` / `retry_post`, or target returns `publish_state_unknown`.
- **Recovery (ZERO BLIND RETRIES):**
  1. If `create_post` timed out with a known `idempotency_key`, query `get_post`, `list_posts`, or feed endpoints first — remember `get_updates` is the **MCP-only cursor-paginated feed**, while REST `GET /v1/events` returns `{ events }` filtered by ISO-8601 `since` (newest matching events, no cursor pagination; do not advance `since` blindly on a full 100-event batch).
  2. Call **`get_post_timeline`** (`posts:read`, authenticated-only) to inspect per-target `state`, `recovery`, `historical_gap`, `truncated`, and the mandatory `evidence_limits` disclaimer.
  3. Only retry `create_post` if you confirm the request was never accepted — and reuse the **exact same `idempotency_key` and payload** (48h replay window).
  4. If a target shows `publish_state_unknown` after submission began, **STOP**. Do not create a duplicate post and do not send `force: true`.
  5. Ask the workspace owner to inspect the target platform profile directly, check `delivery_outcome` and `evidence_limits` (Inbox handoffs finish inside TikTok; provider IDs, permalinks, or HTTP 200 alone do not prove independent public reach or moderation clearance), and resolve via the SkedSwift dashboard.
