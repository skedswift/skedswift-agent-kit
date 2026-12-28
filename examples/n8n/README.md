# n8n Starter: SkedSwift Updates Review Router

This importable n8n workflow polls SkedSwift events on a 15-minute schedule, filters actionable items (`needs_approval`, `failed`, `auth_needed`), prepares a sanitized review link for the workspace owner, and **checkpoints `since` strictly after handling succeeds — refusing to advance on a full 100-event batch**.

## Safety Defaults

- The workflow ships with `"active": false`.
- The outbound notification node (`Route Review Link to Owner (Disabled by Default)`) ships with `"disabled": true` and a placeholder `https://webhook.example.invalid/replace-with-owner-destination` URL so importing the workflow causes **zero** external sends.
- `"onError": "stopWorkflow"` ensures `skedswift_since` does **not** advance if delivery to the owner's destination fails.
- Fallback dashboard URLs match the hosted app routes:
  - `needs_approval` -> `https://skedswift.com/app#/review`
  - `failed` -> `https://skedswift.com/app#/activity`
  - `auth_needed` -> `https://skedswift.com/app#/accounts`
- The workflow never approves TikTok posts, never calls `retry_post`, and never exposes credentials in payloads.

## Endpoint & Lossless-Cursor Warning

- This starter polls the shipped **`GET /v1/events`** REST endpoint (requires any of `posts:read`, `accounts:read`, or `analytics:read`).
- Query parameters sent:
  - `since`: persisted ISO-8601 timestamp (`skedswift_since`, defaulting to the last 24 hours on first run)
  - `types`: `target.needs_approval,target.failed,post.failed,account.needs_reauth`
  - `limit`: `100` (API supports `1`–`500`)
- Additional optional query parameters supported by `GET /v1/events`: `subject_id` and `include_quiet=true`.
- **Do NOT treat REST `since` as a lossless cursor:** `GET /v1/events` returns the **newest 100 matching events** in this request. Advancing `since` to the newest timestamp on a full 100-event batch can skip overflow or same-timestamp ties. Accordingly, `Filter Actionable Updates` sets `batch_full: true` / `reconcile_required: true` / `checkpoint_ready: false`, and `Checkpoint Cursor After Handling` stops with an error so you can reconcile the full batch before advancing `skedswift_since`.
- **`get_updates`** is the **MCP-only cursor-paginated feed** (`cursor` / `next_cursor`, `has_more`, `counts`, `items`) when you want cursor pagination across updates.

## Setup

1. In n8n, choose **Import from File** and select `skedswift-updates-review-router.json`.
2. Set environment variables in your n8n runtime (never paste secrets into workflow JSON):
   - `SKEDSWIFT_API_KEY`: a scoped read-only key (`posts:read`, `accounts:read`, `analytics:read`).
   - `SKEDSWIFT_BASE_URL`: optional; defaults to `https://skedswift.com`.
3. Replace the placeholder URL inside **Route Review Link to Owner (Disabled by Default)** with your private owner notification webhook (Slack, Discord, internal relay, etc.).
4. Enable that node only after inspecting a dry-run output from **Filter Actionable Updates**.
5. Keep `saveManualExecutions: false` if your team shares n8n execution logs.

## Uninstall / Pause

Toggle the workflow inactive in n8n and revoke the read-only API key in the SkedSwift dashboard under **Agents**.
