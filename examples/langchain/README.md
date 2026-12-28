# LangChain Starter: Weekly Experiment Planner (`get_performance_brief`)

Zero-dependency ES module aligned to the shipped SkedSwift **`get_performance_brief`** schema (`GET /v1/analytics/performance-brief` and MCP tool `get_performance_brief`). Returns **one draft-only experiment proposal** without mutating posts or launching unapproved campaigns.

## Surface Note (Authenticated vs Demo)

- `get_performance_brief` is **authenticated-only** (`analytics:read`, plus `posts:read` only when `include_excerpts: true`) and is **not** exposed on the anonymous `POST /mcp/demo` server (which serves 9 read-only synthetic tools).
- When `apiToken` is supplied, this starter calls `GET /v1/analytics/performance-brief` with `include_excerpts=0` by default (`include_excerpts: false`).
- When `apiToken` is omitted (zero-auth default), this starter fetches synthetic `get_top_posts` fixtures from `POST /mcp/demo` and adapts them into a clearly labeled `demo: true` `get_performance_brief`-shaped payload.

## Shipped Schema & Anti-Hallucination Guardrails

Reads and normalizes:
- `coverage` (`total_targets`, `measured_targets`, `unmeasured_targets`, `missing_reasons`, `checkpoint_requested`, `checkpoint_used`, `lookback_days`, `max_posts`, `truncated`)
- `baseline` (`comparison_group`, `checkpoint_used`, `sample_n`, `distinct_weeks`, `metric: "views"`, `median`, `p25`, `p75`, `iqr`)
- `confidence` (`status`, `constraints`, `variants`, `collection_plan`, `caveats`)
- `alerts` (passed through only when `confidence.status === "exploratory_correlation"` and sample gates hold)
- `next_experiment` (`hypothesis`, `fixed_variables`, `changed_variable: "hook_tag"`, `variants: ["question", "result_first"]`, `primary_metric: "views"`, `reevaluate_after`, `allowed_next_action: "prepare_draft_for_owner_review"`, `forbidden_actions: ["auto_delete", "auto_repost", "auto_publish", "spend"]`)
- `content_excerpts_omitted` (default `true`; opt-in `include_excerpts: false` by default)

Safety invariants enforced locally:
- Suppresses `exploratory_correlation` and `alerts` whenever data is synthetic (`demo: true`) or fewer than **5 comparable measured posts per variant**, fewer than **2 distinct posting weeks**, or fewer than **2 variants** exist.
- Always sets `winner_declared: false`, `mutated: false`, `auto_published: false`, `campaign_launched: false`, and `owner_approval_required: true`.

## Run Directly (Zero Dependencies)

```sh
node examples/langchain/weekly-experiment-planner.mjs --base-url https://skedswift.com --json
```

Against a local mock server:

```sh
node examples/langchain/weekly-experiment-planner.mjs --base-url http://127.0.0.1:<port> --json
```

## Wrapping with LangChain JS `DynamicStructuredTool`

When integrating into an app that already has `@langchain/core` and `zod` installed:

```js
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { runWeeklyExperimentPlanner } from './weekly-experiment-planner.mjs';

export const skedSwiftExperimentTool = new DynamicStructuredTool({
  name: 'summarize_skedswift_performance_brief',
  description: 'Read a SkedSwift get_performance_brief payload (include_excerpts defaults to false) and return one draft-only experiment proposal without mutating posts or launching campaigns.',
  schema: z.object({
    lookback_days: z.number().int().min(7).max(90).optional(),
    checkpoint: z.enum(['auto', '24h', '7d']).optional(),
    platform: z.enum(['instagram', 'tiktok', 'youtube']).optional(),
    format: z.enum(['image', 'reel', 'carousel', 'story', 'video', 'photo', 'short']).optional(),
    include_excerpts: z.boolean().default(false),
  }),
  func: async ({ lookback_days, checkpoint, platform, format, include_excerpts }) =>
    JSON.stringify(
      await runWeeklyExperimentPlanner({
        lookback_days,
        checkpoint,
        platform,
        format,
        includeExcerpts: include_excerpts,
      }),
    ),
});
```
