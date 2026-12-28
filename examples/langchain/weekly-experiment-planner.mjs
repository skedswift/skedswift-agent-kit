import { pathToFileURL } from 'node:url';
import { safeFetch, validateBaseUrl } from '../../src/http.mjs';

const MIN_POSTS_PER_VARIANT = 5;
const MIN_DISTINCT_WEEKS = 2;
const MIN_VARIANTS = 2;
const ALLOWED_NEXT_ACTION = 'prepare_draft_for_owner_review';
const FORBIDDEN_ACTIONS = Object.freeze(['auto_delete', 'auto_repost', 'auto_publish', 'spend']);
const NEUTRAL_HYPOTHESIS = 'Opening with a question may change median views compared with showing the result first.';

function isoWeekKey(isoString) {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (utc.getUTCDay() + 6) % 7;
  utc.setUTCDate(utc.getUTCDate() - dow + 3);
  const firstThu = new Date(Date.UTC(utc.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((utc.getTime() - firstThu.getTime()) / 86_400_000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Adapt synthetic POST /mcp/demo `get_top_posts` fixtures into a clearly labeled
 * `get_performance_brief`-shaped object (because `get_performance_brief` is
 * authenticated-only and absent from the public `/mcp/demo` server).
 * @param {Array<Record<string, any>>} posts
 */
export function buildSyntheticBriefFromDemoPosts(posts) {
  const safePosts = Array.isArray(posts) ? posts : [];
  const sorted = [...safePosts].sort((a, b) => (b.metrics?.views ?? 0) - (a.metrics?.views ?? 0));
  const views = sorted
    .map((p) => (typeof p?.metrics?.views === 'number' && Number.isFinite(p.metrics.views) ? p.metrics.views : null))
    .filter((v) => v !== null)
    .sort((a, b) => a - b);
  const weeks = new Set(safePosts.map((p) => isoWeekKey(p.published_at)).filter(Boolean));
  const p25 = quantile(views, 0.25);
  const median = quantile(views, 0.5);
  const p75 = quantile(views, 0.75);
  const iqr = p25 !== null && p75 !== null ? p75 - p25 : null;
  const top = sorted[0] ?? null;
  const asOfMs = Date.now();
  const reevaluateAfter = new Date(asOfMs + 14 * 86_400_000 + 26 * 3_600_000).toISOString();

  return {
    coverage: {
      total_targets: safePosts.length,
      measured_targets: views.length,
      unmeasured_targets: Math.max(0, safePosts.length - views.length),
      imported_count: 0,
      scheduled_count: safePosts.length,
      private_or_inbox_count: 0,
      missing_reasons: {},
      as_of: new Date(asOfMs).toISOString(),
      source: 'stored_snapshots',
      checkpoint_requested: 'auto',
      checkpoint_used: '24h',
      checkpoint_tolerance_hours: 2,
      truncated: false,
      max_posts: 100,
      lookback_days: 30,
    },
    simulated: {
      excluded_count: safePosts.length,
      imported_count: 0,
      scheduled_count: safePosts.length,
    },
    baseline: {
      comparison_group: top
        ? {
            brand_id: top.brand_id ?? 'demo_brand_main',
            account_id: top.account_id ?? 'demo_acc_ig',
            platform: top.platform ?? 'instagram',
            format: top.format ?? 'reel',
            source: 'skedswift',
            checkpoint_used: '24h',
          }
        : null,
      checkpoint_used: '24h',
      sample_n: views.length,
      distinct_weeks: weeks.size,
      metric: 'views',
      median,
      p25,
      p75,
      iqr,
      evidence_target_ids: sorted.map((p) => String(p.post_id ?? 'demo_post')),
    },
    observations: sorted.map((p) => ({
      target_id: String(p.post_id ?? 'demo_post'),
      source: 'skedswift',
      brand_id: p.brand_id ?? 'demo_brand_main',
      account_id: p.account_id ?? 'demo_acc_ig',
      platform: p.platform ?? 'instagram',
      format: p.format ?? 'reel',
      published_at: p.published_at ?? new Date(asOfMs).toISOString(),
      captured_at: null,
      age_hours: null,
      views: typeof p?.metrics?.views === 'number' ? p.metrics.views : null,
      missing_reason: null,
    })),
    breakdowns: {
      duration_band: [],
      format: [],
      local_window: [],
      experiment_tag: [],
      hook_tag: [],
    },
    confidence: {
      status: 'insufficient_evidence',
      constraints: {
        duration_band: null,
        local_window: null,
        min_per_variant: MIN_POSTS_PER_VARIANT,
        min_distinct_weeks: MIN_DISTINCT_WEEKS,
        min_variants: MIN_VARIANTS,
      },
      variants: [],
      collection_plan: {
        additional_variants: MIN_VARIANTS,
        per_variant: [],
        new_variant_target: {
          sample_n: MIN_POSTS_PER_VARIANT,
          distinct_weeks: MIN_DISTINCT_WEEKS,
        },
      },
      caveats: ['observational_only', 'views_not_reach', 'explicit_labels_only'],
    },
    alerts: [],
    next_experiment: {
      hypothesis: NEUTRAL_HYPOTHESIS,
      fixed_variables: {
        brand_id: top?.brand_id ?? null,
        account_id: top?.account_id ?? null,
        platform: top?.platform ?? null,
        format: top?.format ?? null,
        local_window: null,
        duration_band: null,
        checkpoint_used: '24h',
      },
      changed_variable: 'hook_tag',
      variants: ['question', 'result_first'],
      primary_metric: 'views',
      reevaluate_after: reevaluateAfter,
      allowed_next_action: ALLOWED_NEXT_ACTION,
      forbidden_actions: [...FORBIDDEN_ACTIONS],
    },
    content_excerpts_omitted: true,
  };
}

/**
 * Fetch a shipped `get_performance_brief` payload via authenticated
 * GET /v1/analytics/performance-brief when `apiToken` is supplied.
 * Defaults `include_excerpts` strictly to `false` (`0`) so `posts:read`
 * is never requested unless explicitly opted in.
 * Without `apiToken`, fetches synthetic `get_top_posts` from public POST /mcp/demo
 * and adapts it into a labeled `demo: true` `get_performance_brief`-shaped object.
 * @param {string} baseUrl
 * @param {{
 *   lookback_days?: number,
 *   max_posts?: number,
 *   brand_id?: string,
 *   account_ids?: string[] | string,
 *   platform?: string,
 *   format?: string,
 *   checkpoint?: 'auto' | '24h' | '7d',
 *   includeExcerpts?: boolean,
 *   include_excerpts?: boolean,
 *   limit?: number,
 *   metric?: string,
 *   apiToken?: string,
 * }} [opts]
 */
export async function fetchPerformanceBrief(baseUrl, opts = {}) {
  const safeBase = validateBaseUrl(baseUrl);
  const includeExcerpts = opts.includeExcerpts === true || opts.include_excerpts === true;

  if (opts.apiToken) {
    const params = new URLSearchParams();
    if (opts.lookback_days !== undefined) params.set('lookback_days', String(opts.lookback_days));
    if (opts.max_posts !== undefined) params.set('max_posts', String(opts.max_posts));
    if (opts.brand_id) params.set('brand_id', String(opts.brand_id));
    if (opts.account_ids) {
      const csv = Array.isArray(opts.account_ids) ? opts.account_ids.join(',') : String(opts.account_ids);
      if (csv) params.set('account_ids', csv);
    }
    if (opts.platform) params.set('platform', String(opts.platform));
    if (opts.format) params.set('format', String(opts.format));
    if (opts.checkpoint) params.set('checkpoint', String(opts.checkpoint));
    params.set('include_excerpts', includeExcerpts ? '1' : '0');

    const url = `${safeBase}/v1/analytics/performance-brief?${params.toString()}`;
    const res = await safeFetch(url, {
      method: 'GET',
      allowAuthHeader: true,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${opts.apiToken}`,
      },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(body?.error?.message ?? `GET /v1/analytics/performance-brief failed with HTTP ${res.status}`);
    }
    return {
      source: 'authenticated_performance_brief',
      demo: false,
      include_excerpts: includeExcerpts,
      brief: body,
    };
  }

  const metric = opts.metric ?? 'views';
  const limit = opts.limit ?? 10;
  const res = await safeFetch(`${safeBase}/mcp/demo`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_top_posts', arguments: { metric, limit } },
    }),
  });
  if (!res.ok) {
    throw new Error(`POST /mcp/demo get_top_posts failed with HTTP ${res.status}`);
  }
  const rpc = await res.json();
  if (rpc.error) {
    throw new Error(`Demo MCP error ${rpc.error.code}: ${rpc.error.message}`);
  }
  const structured = rpc.result?.structuredContent ?? JSON.parse(rpc.result?.content?.[0]?.text ?? '{}');
  const demoPosts = Array.isArray(structured.posts) ? structured.posts : [];
  return {
    source: 'public_mcp_demo_adapted',
    demo: Boolean(structured.demo ?? true),
    include_excerpts: false,
    brief: buildSyntheticBriefFromDemoPosts(demoPosts),
  };
}

/**
 * Parse and guardrail a shipped `get_performance_brief` payload.
 * Suppresses `exploratory_correlation` and outlier alerts whenever fewer than
 * 5 comparable measured posts per variant, fewer than 2 distinct weeks, or
 * fewer than 2 variants exist (or when data comes from synthetic demo fixtures).
 * Never mutates posts, declares winners, or launches unapproved campaigns.
 * @param {Record<string, any>} brief
 * @param {{ demo?: boolean, source?: string, includeExcerpts?: boolean }} [meta]
 */
export function summarizePerformanceBrief(brief, meta = {}) {
  const coverage = brief?.coverage ?? {};
  const baseline = brief?.baseline ?? {};
  const confidence = brief?.confidence ?? {};
  const variants = Array.isArray(confidence.variants) ? confidence.variants : [];
  const sampleN = Number.isFinite(baseline.sample_n) ? baseline.sample_n : 0;
  const distinctWeeks = Number.isFinite(baseline.distinct_weeks) ? baseline.distinct_weeks : 0;
  const includeExcerpts = meta.includeExcerpts === true;

  const qualifyingVariants = variants.length >= MIN_VARIANTS
    && sampleN >= MIN_POSTS_PER_VARIANT
    && distinctWeeks >= MIN_DISTINCT_WEEKS
    && variants.every((v) =>
      Number.isFinite(v?.sample_n)
      && v.sample_n >= MIN_POSTS_PER_VARIANT
      && Number.isFinite(v?.distinct_weeks)
      && v.distinct_weeks >= MIN_DISTINCT_WEEKS,
    );

  const isExploratory = !meta.demo
    && confidence.status === 'exploratory_correlation'
    && qualifyingVariants;
  const confidenceStatus = isExploratory ? 'exploratory_correlation' : 'insufficient_evidence';
  const rawNext = brief?.next_experiment ?? {};
  const nextExperiment = {
    hypothesis: typeof rawNext.hypothesis === 'string' && rawNext.hypothesis.trim() ? rawNext.hypothesis : NEUTRAL_HYPOTHESIS,
    fixed_variables: rawNext.fixed_variables ?? {
      brand_id: baseline.comparison_group?.brand_id ?? null,
      account_id: baseline.comparison_group?.account_id ?? null,
      platform: baseline.comparison_group?.platform ?? null,
      format: baseline.comparison_group?.format ?? null,
      local_window: confidence.constraints?.local_window ?? null,
      duration_band: confidence.constraints?.duration_band ?? null,
      checkpoint_used: baseline.checkpoint_used ?? coverage.checkpoint_used ?? '24h',
    },
    changed_variable: 'hook_tag',
    variants: ['question', 'result_first'],
    primary_metric: 'views',
    reevaluate_after: typeof rawNext.reevaluate_after === 'string'
      ? rawNext.reevaluate_after
      : new Date(Date.now() + 14 * 86_400_000 + 26 * 3_600_000).toISOString(),
    allowed_next_action: ALLOWED_NEXT_ACTION,
    forbidden_actions: [...FORBIDDEN_ACTIONS],
  };

  const out = {
    mutated: false,
    auto_published: false,
    campaign_launched: false,
    owner_approval_required: true,
    winner_declared: false,
    source: meta.source ?? 'performance_brief',
    demo: Boolean(meta.demo),
    include_excerpts: includeExcerpts,
    content_excerpts_omitted: brief?.content_excerpts_omitted !== false,
    coverage: {
      total_targets: coverage.total_targets ?? 0,
      measured_targets: coverage.measured_targets ?? 0,
      unmeasured_targets: coverage.unmeasured_targets ?? 0,
      imported_count: coverage.imported_count ?? 0,
      scheduled_count: coverage.scheduled_count ?? 0,
      private_or_inbox_count: coverage.private_or_inbox_count ?? 0,
      missing_reasons: coverage.missing_reasons ?? {},
      checkpoint_requested: coverage.checkpoint_requested ?? 'auto',
      checkpoint_used: coverage.checkpoint_used ?? baseline.checkpoint_used ?? '24h',
      checkpoint_tolerance_hours: coverage.checkpoint_tolerance_hours ?? 2,
      lookback_days: coverage.lookback_days ?? 30,
      max_posts: coverage.max_posts ?? 100,
      truncated: Boolean(coverage.truncated),
      source: coverage.source ?? 'stored_snapshots',
      as_of: coverage.as_of ?? null,
    },
    baseline: {
      comparison_group: baseline.comparison_group ?? null,
      checkpoint_used: baseline.checkpoint_used ?? coverage.checkpoint_used ?? '24h',
      sample_n: sampleN,
      distinct_weeks: distinctWeeks,
      metric: 'views',
      median: baseline.median ?? null,
      p25: baseline.p25 ?? null,
      p75: baseline.p75 ?? null,
      iqr: baseline.iqr ?? null,
    },
    confidence: {
      status: confidenceStatus,
      constraints: {
        duration_band: confidence.constraints?.duration_band ?? null,
        local_window: confidence.constraints?.local_window ?? null,
        min_per_variant: MIN_POSTS_PER_VARIANT,
        min_distinct_weeks: MIN_DISTINCT_WEEKS,
        min_variants: MIN_VARIANTS,
      },
      variants,
      collection_plan: confidence.collection_plan ?? {
        additional_variants: Math.max(0, MIN_VARIANTS - variants.length),
        per_variant: [],
        new_variant_target: {
          sample_n: MIN_POSTS_PER_VARIANT,
          distinct_weeks: MIN_DISTINCT_WEEKS,
        },
      },
      caveats: Array.isArray(confidence.caveats) ? confidence.caveats : ['observational_only', 'views_not_reach', 'explicit_labels_only'],
      suppression_note: meta.demo
        ? 'Synthetic demo fixtures adapted into get_performance_brief shape — collect live matched snapshots before drawing conclusions.'
        : isExploratory
          ? 'Minimum exploratory threshold met (>=5 measured posts per variant across >=2 distinct weeks). Observational correlation only; never declare a causal winner.'
          : 'Insufficient comparable data (<5 measured posts per variant, <2 distinct weeks, or <2 variants). Alerts and comparative claims are suppressed.',
    },
    alerts: isExploratory && Array.isArray(brief?.alerts) ? brief.alerts : [],
    next_experiment: nextExperiment,
  };

  if (includeExcerpts && brief?.content_excerpts_omitted === false && Array.isArray(brief?.excerpts)) {
    out.excerpts = brief.excerpts.slice(0, 10);
  }
  return out;
}

/**
 * Convenience wrapper accepting either a shipped `get_performance_brief` object
 * or an array of post snapshots.
 * @param {Record<string, any> | Array<Record<string, any>>} input
 * @param {{ demo?: boolean, source?: string, includeExcerpts?: boolean }} [meta]
 */
export function proposeWeeklyExperiment(input, meta = {}) {
  const brief = Array.isArray(input) ? buildSyntheticBriefFromDemoPosts(input) : input;
  return summarizePerformanceBrief(brief, meta);
}

/**
 * Run the read-only weekly experiment planner end to end.
 * @param {Parameters<typeof fetchPerformanceBrief>[1] & { baseUrl?: string }} [opts]
 */
export async function runWeeklyExperimentPlanner(opts = {}) {
  const baseUrl = validateBaseUrl(opts.baseUrl);
  const fetched = await fetchPerformanceBrief(baseUrl, opts);
  return summarizePerformanceBrief(fetched.brief, {
    demo: fetched.demo,
    source: fetched.source,
    includeExcerpts: fetched.include_excerpts,
  });
}

function parseCliBaseUrl(argv) {
  const idx = argv.indexOf('--base-url');
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const baseUrl = parseCliBaseUrl(args);
  const proposal = await runWeeklyExperimentPlanner({ baseUrl });
  process.stdout.write(`${JSON.stringify(proposal, null, 2)}\n`);
}
