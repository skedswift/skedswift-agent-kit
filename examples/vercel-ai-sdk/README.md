# Vercel AI SDK Starter: Validate and Handoff

Zero-dependency ES module demonstrating the safe pre-schedule flow:

1. `GET /billing/plan`
2. `POST /fit.json`
3. `validate_post` (via public `POST /mcp/demo` with zero auth by default, or authenticated `POST /v1/posts/validate` when you explicitly pass `apiToken`)
4. Deterministic `idempotency_key` generation (`ss_idem_<sha256>`)
5. **Hard stop** returning `awaiting_owner_approval` **only** for an authenticated, matching, ready proposal — and `stopped_not_yet` (with explicit `stop_reasons`) for every synthetic demo run, missing publish intent, closed/paused plan, or unmatched target mode. Never creates posts, approves TikTok targets, or opens Stripe Checkout.

## Safety Gate (`evaluateHandoffReadiness`)

`status: "awaiting_owner_approval"` is returned **only** when ALL of the following hold:
- `plan.purchase_status === "available"`, `plan.checkout_available === true`, `plan.delivery_ready === true`, `plan.mode !== "test"`, and `plan.checkout_blockers` is empty.
- `fit.verdict !== "not_yet"` and `fit.can_start_for_request === true`.
- `demo === false` and `validation_surface === "authenticated_rest"` (a synthetic `/mcp/demo` validation NEVER produces `awaiting_owner_approval`).
- `validation.valid === true` and `validation.ready_to_schedule === true` (missing `scheduled_at` / `publish_now: true` stops cleanly with `publish_intent_required`).
- Every target resolves to an exact mode ID (e.g. `tiktok.video.inbox`) whose platform is approved in `fit.platforms` (`status !== "not_yet"`) and whose mode evidence record satisfies `sellable === true && available_now === true`.

## Run Directly (Zero Dependencies)

```sh
node examples/vercel-ai-sdk/validate-and-handoff.mjs --base-url https://skedswift.com --json
```

Against a local mock server:

```sh
node examples/vercel-ai-sdk/validate-and-handoff.mjs --base-url http://127.0.0.1:<port> --json
```

## Wrapping with Vercel AI SDK `tool()`

When integrating into an app that already has `ai` and `zod` installed:

```js
import { tool } from 'ai';
import { z } from 'zod';
import { runValidateAndHandoff } from './validate-and-handoff.mjs';

export const validateSkedSwiftProposal = tool({
  description: 'Check SkedSwift plan/fit, dry-run validate a draft, enforce demo/publish-intent/mode-match gates, generate an idempotency key, and stop cleanly for explicit human owner approval.',
  inputSchema: z.object({
    accounts: z.number().int().min(1).max(1000),
    platforms: z.array(z.enum(['instagram', 'tiktok', 'youtube'])).min(1),
    tiktok_needs: z.enum(['inbox_draft', 'private_direct', 'public_direct', 'public_auto_post']).optional(),
  }),
  execute: async ({ accounts, platforms, tiktok_needs }) =>
    runValidateAndHandoff({
      fitInput: { accounts, platforms, ...(tiktok_needs ? { tiktok_needs } : {}) },
    }),
});
```

Never expose `create_post` or payment URLs without a human confirmation step that verifies the exact account, caption, time offset, and explicit TikTok `options.post_mode`.
