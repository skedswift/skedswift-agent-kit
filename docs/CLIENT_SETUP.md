# Client Setup & Verification Status

SkedSwift exposes two remote MCP endpoints and a REST API:

- **Anonymous public demo (read-only, synthetic, 9 tools):** `POST https://skedswift.com/mcp/demo` (`get_performance_brief` and `get_post_timeline` are absent / authenticated-only)
- **Authenticated workspace MCP (Streamable HTTP, OAuth 2.1 + PKCE S256 + DCR or scoped Bearer API key, 31 Creator tools + 2 resources + 2 prompts):** `POST https://skedswift.com/mcp`
- **REST OpenAPI 3.1 (`61` operations; `64` when Brief Link is enabled):** `GET https://skedswift.com/openapi.json`

> **Pre-GA status:** New paid checkout is currently **closed** and general scheduled delivery is **paused** (planned Creator price **$15 USD/month**, up to 15 accounts / 10 GiB workspace storage). Tool presence never implies guaranteed volume, immediate metric collection, or live publishing. Re-check `GET https://skedswift.com/billing/plan` before initiating any owner handoff.

## Dashboard access and agent permissions

As of December 29, 2026, each of these workflows requires confirmation by the account owner in an eligible dashboard.

- **Instagram** supports immediate publishing of one JPEG up to 8 MiB. Live account and quota checks passed. The final publishing step was tested offline. Wider access awaits Meta App Review.
- **TikTok** accepts an approved video draft in Inbox. The handoff worked. The creator decides whether to post in TikTok. Public Direct Post is pending audit.
- **YouTube** supports standard videos and Shorts now or scheduled, with explicit Private, Unlisted or Public visibility. Only Private was tested for each format.
- Analytics sync worked on all three. Report measured data with its coverage. An Inbox receipt does not prove publication, and a private upload does not show public reach.

Agents cannot approve these dashboard actions. When authorized to check online, read [capability_status](https://skedswift.com/.well-known/mcp.json) and the [access guide](https://skedswift.com/docs#capability-status). Check `GET /billing/plan` for public availability and `get_workspace` or `GET /v1/me` for `eligible_live_modes` in an authorized workspace. Keep drafts local when access is missing.

> **Truthfulness standard:** A configuration snippet or Markdown test never implies a client compatibility badge or end-to-end OAuth verification. Always separate a **remote URL recipe (end-to-end OAuth verification pending)** from **verified end-to-end** status. Credentials, billing, and approvals stay strictly with the owner.

## Evaluation-First Sequence (Start Offline)

1. **Offline synthetic rehearsal first (Node >= 22, zero network calls):**
   ```sh
   node ./bin/skedswift.mjs demo --fixture short-too-long --offline
   ```
   Demonstrates the synthetic 190s rejection -> 42s fix while staying unscheduled and unpublished.
2. **Only with explicit separate network authorization — inspect the site's discovery descriptor and 2-profile TikTok Inbox fit:**
   ```sh
   node ./bin/skedswift.mjs doctor
   node ./bin/skedswift.mjs fit --accounts 2 --platforms tiktok --tiktok inbox_draft
   ```
   Note: `doctor` reads the site's own `/.well-known/mcp/server.json` descriptor and **cannot verify an external Official MCP Registry listing**. Stop cleanly when `plan`/`fit` reports closed, unavailable, or unfit.
3. **Optional broader evaluation tests:**
   ```sh
   node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --youtube-per-day 2
   node ./bin/skedswift.mjs fit --accounts 10 --platforms instagram,tiktok,youtube --tiktok inbox_draft --unsupported threads,other
   node ./bin/skedswift.mjs demo --fixture short-too-long
   node ./bin/skedswift.mjs brief --file ./fixtures/sample-week.json --preview
   ```

## Status Matrix

| Client | Configuration Type | Status | Skill File |
|---|---|---|---|
| `skedswift` CLI (`skedswift-agent-kit`) | Local Node >= 22, zero dependencies, read-only public endpoints | No-write evaluation route (tested offline against loopback mocks) | n/a |
| **Claude Code** | `claude mcp add --transport http skedswift https://skedswift.com/mcp` | remote URL recipe (end-to-end OAuth verification pending on clean-profile live launch) | `skills/claude-code/SKILL.md` |
| **Codex** | Remote Streamable HTTP MCP URL + skill copy | remote URL recipe (end-to-end OAuth verification pending on clean-profile live launch) | `skills/codex/SKILL.md` |
| **Orca** | Remote Streamable HTTP MCP URL + skill copy | remote URL recipe (end-to-end OAuth verification pending on clean-profile live launch) | `skills/orca/SKILL.md` |
| **OpenClaw** | Remote Streamable HTTP MCP URL + skill copy | remote URL recipe (end-to-end OAuth verification pending on clean-profile live launch) | `skills/openclaw/SKILL.md` |
| **VS Code** | Remote Streamable HTTP MCP URL (OAuth 2.1 + PKCE S256 or loopback callback) | Local callback evidence recorded; full paid end-to-end owner consent/revocation test pending live launch | Use CLI or `docs/CAPABILITY_MATRIX.md` |
| **Cursor** | Remote URL configuration snippet | **remote URL recipe (end-to-end OAuth verification pending)** | Use CLI fallback until callback test passes |
| **Windsurf** | Remote URL configuration snippet | **remote URL recipe (end-to-end OAuth verification pending)** | Use CLI fallback until callback test passes |
| **Zed** | Remote URL configuration snippet | **remote URL recipe (end-to-end OAuth verification pending)** | Use CLI fallback until callback test passes |
| **ChatGPT / Custom MCP Client** | Remote Streamable HTTP connector | remote URL recipe (marketplace review & end-to-end OAuth verification pending) | `docs/CAPABILITY_MATRIX.md` |

## Remote URL Recipe (Cursor, Windsurf, Zed, Custom MCP)

Cursor, Windsurf, and Zed are documented here strictly as **remote URL recipe (end-to-end OAuth verification pending)**. Do **not** assume custom URI scheme callbacks succeed until tested against a live authorization flow with PKCE S256, state binding, owner consent, and revocation.

Generic JSON shape (replace the placeholder token only inside your client's private local config — never commit real keys):

```json
{
  "mcpServers": {
    "skedswift": {
      "url": "https://skedswift.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_SCOPED_API_KEY"
      }
    }
  }
}
```

## Installing & Uninstalling Skills

| Client | Install Path | Uninstall |
|---|---|---|
| Claude Code | Copy `skills/claude-code/SKILL.md` to `.claude/skills/skedswift/SKILL.md` (or `~/.claude/skills/skedswift/SKILL.md`) | Delete `skedswift/SKILL.md` and run `claude mcp remove skedswift` |
| Codex | Copy `skills/codex/SKILL.md` to `~/.codex/skills/skedswift/SKILL.md` (or reference from `AGENTS.md`) | Delete `skedswift/SKILL.md` and remove MCP entry |
| Orca | Copy `skills/orca/SKILL.md` to `~/.agents/skills/skedswift/SKILL.md` | Delete `skedswift/SKILL.md` and revoke app grant |
| OpenClaw | Copy `skills/openclaw/SKILL.md` into OpenClaw's `skedswift/` skills folder | Delete `skedswift/SKILL.md` and revoke app grant |

## Polling & Diagnostic Notes

- **`get_updates`** is the **MCP-only** cursor-paginated feed (`cursor` / `next_cursor`, `has_more`, `counts`, `items`).
- **`GET /v1/events`** is the REST audit feed returning `{ events }` with an ISO-8601 `since` filter (returns newest matching events; **no cursor pagination** — do not blindly advance `since` on a full 100-event batch).
- **`get_performance_brief`** (`analytics:read`; opt-in `include_excerpts: false` default requiring `posts:read` only when `true`; TikTok Inbox excluded) and **`get_post_timeline`** (`posts:read`, mandatory `evidence_limits` disclaimer) are authenticated-only and absent from `/mcp/demo`.

## Local Media Upload Fallback

When an authorized agent needs to upload a local JPEG or MP4:

1. Call `prepare_media_upload` to receive a single-use 5-minute HTTPS `PUT` URL.
2. Execute `PUT` directly with exact `Content-Type` (`image/jpeg` or `video/mp4`) and exact `Content-Length`. Send **no** `Authorization` or `Cookie` header.
3. Pass the returned `media.id` into `validate_post`.

If your client sandbox cannot execute raw `PUT` uploads from disk, ask the owner to upload the file directly in the SkedSwift dashboard and hand back the `media.id`. **Never** ask the owner to expose a private clip at a public URL as a workaround.
