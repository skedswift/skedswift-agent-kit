# Vercel AI SDK Starter: Validate and Handoff

Zero-dependency ES module demonstrating the safe pre-schedule flow:

1. `GET /billing/plan`
2. `POST /fit.json`
3. `validate_post` (via public `POST /mcp/demo` with zero auth by default, or authenticated `POST /v1/posts/validate` when you explicitly pass `apiToken`)
4. Deterministic `idempotency_key` generation (`ss_idem_<sha256>`)
5. **Hard stop** returning `awaiting_owner_approval` or `stopped_not_yet` (never creates posts, approves TikTok targets, or opens Stripe Checkout).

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
  description: 'Check SkedSwift plan/fit, dry-run validate a draft, generate an idempotency key, and stop for explicit human owner approval.',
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
