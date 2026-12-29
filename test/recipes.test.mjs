import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { MODE_IDS } from '../src/constants.mjs';
import { runValidateAndHandoff } from '../examples/vercel-ai-sdk/validate-and-handoff.mjs';
import {
  fetchPerformanceBrief,
  proposeWeeklyExperiment,
  runWeeklyExperimentPlanner,
  summarizePerformanceBrief,
} from '../examples/langchain/weekly-experiment-planner.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

async function startRecipeMock() {
  const state = {
    lastBriefQuery: null,
    briefPayload: null,
    planPayload: {
      purchase_status: 'closed',
      checkout_available: false,
      signup_available: true,
      delivery_ready: false,
      configured_delivery_mode: 'paused',
      mode: 'live',
      checkout_blockers: [{ code: 'delivery_paused', message: 'Paused', hint: 'Wait', retryable: true }],
      mode_evidence: {},
    },
    fitPayload: {
      verdict: 'not_yet',
      can_start_for_request: false,
      platforms: {},
      owner_must_do: ['Wait until live checkout opens.'],
    },
    restValidationPayload: null,
  };
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const sendJson = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const readBody = async () => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      return Buffer.concat(chunks).toString('utf8');
    };

    if (req.method === 'GET' && reqUrl.pathname === '/billing/plan') {
      return sendJson(200, { plan: state.planPayload });
    }
    if (req.method === 'POST' && reqUrl.pathname === '/fit.json') {
      await readBody();
      return sendJson(200, state.fitPayload);
    }
    if (req.method === 'POST' && reqUrl.pathname === '/v1/posts/validate') {
      await readBody();
      return sendJson(200, state.restValidationPayload ?? {
        valid: true,
        ready_to_schedule: false,
        scheduled_at: null,
        targets: [],
        errors: [],
        warnings: [{ code: 'publish_intent_required' }],
      });
    }
    if (req.method === 'GET' && reqUrl.pathname === '/v1/analytics/performance-brief') {
      state.lastBriefQuery = Object.fromEntries(reqUrl.searchParams.entries());
      return sendJson(200, state.briefPayload ?? {
        coverage: {
          total_targets: 4,
          measured_targets: 4,
          unmeasured_targets: 0,
          imported_count: 0,
          scheduled_count: 4,
          private_or_inbox_count: 0,
          missing_reasons: {},
          as_of: '2026-12-28T10:00:00.000Z',
          source: 'stored_snapshots',
          checkpoint_requested: 'auto',
          checkpoint_used: '24h',
          checkpoint_tolerance_hours: 2,
          truncated: false,
          max_posts: 100,
          lookback_days: 30,
        },
        simulated: { excluded_count: 0, imported_count: 0, scheduled_count: 4 },
        baseline: {
          comparison_group: {
            brand_id: 'brand_main',
            account_id: 'acc_ig',
            platform: 'instagram',
            format: 'reel',
            source: 'skedswift',
            checkpoint_used: '24h',
          },
          checkpoint_used: '24h',
          sample_n: 4,
          distinct_weeks: 1,
          metric: 'views',
          median: 3200,
          p25: 2500,
          p75: 4100,
          iqr: 1600,
          evidence_target_ids: ['t1', 't2', 't3', 't4'],
        },
        observations: [],
        breakdowns: { duration_band: [], format: [], local_window: [], experiment_tag: [], hook_tag: [] },
        confidence: {
          status: 'insufficient_evidence',
          constraints: { duration_band: '15to29s', local_window: '12-18', min_per_variant: 5, min_distinct_weeks: 2, min_variants: 2 },
          variants: [
            { experiment_bucket_id: 'experiment_1', hook_bucket_id: 'hook_1', sample_n: 2, distinct_weeks: 1, median: 3000, evidence_target_ids: ['t1', 't2'] },
            { experiment_bucket_id: 'experiment_1', hook_bucket_id: 'hook_2', sample_n: 2, distinct_weeks: 1, median: 3400, evidence_target_ids: ['t3', 't4'] },
          ],
          collection_plan: {
            additional_variants: 0,
            per_variant: [
              { hook_bucket_id: 'hook_1', posts_needed: 3, weeks_needed: 1 },
              { hook_bucket_id: 'hook_2', posts_needed: 3, weeks_needed: 1 },
            ],
            new_variant_target: { sample_n: 5, distinct_weeks: 2 },
          },
          caveats: ['observational_only', 'views_not_reach', 'explicit_labels_only'],
        },
        alerts: [{ kind: 'high_outlier', target_id: 't4', views: 9999 }],
        next_experiment: {
          hypothesis: 'Opening with a question may change median views compared with showing the result first.',
          fixed_variables: {
            brand_id: 'brand_main',
            account_id: 'acc_ig',
            platform: 'instagram',
            format: 'reel',
            local_window: '12-18',
            duration_band: '15to29s',
            checkpoint_used: '24h',
          },
          changed_variable: 'hook_tag',
          variants: ['question', 'result_first'],
          primary_metric: 'views',
          reevaluate_after: '2027-01-12T12:00:00.000Z',
          allowed_next_action: 'prepare_draft_for_owner_review',
          forbidden_actions: ['auto_delete', 'auto_repost', 'auto_publish', 'spend'],
        },
        content_excerpts_omitted: reqUrl.searchParams.get('include_excerpts') !== '1',
        ...(reqUrl.searchParams.get('include_excerpts') === '1'
          ? { excerpts: [{ target_id: 't1', caption: 'Redacted excerpt' }] }
          : {}),
      });
    }
    if (req.method === 'POST' && reqUrl.pathname === '/mcp/demo') {
      const msg = JSON.parse(await readBody());
      if (msg.params?.name === 'validate_post') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            structuredContent: {
              demo: true,
              published: false,
              valid: true,
              ready_to_schedule: false,
              errors: [],
              warnings: [{ code: 'publish_intent_required' }],
            },
          },
        });
      }
      if (msg.params?.name === 'get_top_posts') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            structuredContent: {
              demo: true,
              published: false,
              posts: [
                { post_id: 'demo_post_2', platform: 'tiktok', format: 'video', published_at: '2026-12-21T20:00:00.000Z', tags: ['hook:demo'], metrics: { views: 8900 } },
                { post_id: 'demo_post_1', platform: 'instagram', format: 'reel', published_at: '2026-12-20T18:00:00.000Z', tags: ['hook:question'], metrics: { views: 4200 } },
              ],
            },
          },
        });
      }
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}`, state };
}

describe('n8n starter workflow', () => {
  it('validates structure, disabled outbound sends, and post-handling cursor checkpoint', async () => {
    const raw = await readFile(join(ROOT, 'examples/n8n/skedswift-updates-review-router.json'), 'utf8');
    const wf = JSON.parse(raw);
    assert.equal(wf.active, false);
    assert.equal(wf.meta?.external_sends_disabled_by_default, true);
    assert.ok(Array.isArray(wf.nodes) && wf.nodes.length >= 6);

    const byName = new Map(wf.nodes.map((n) => [n.name, n]));
    const trigger = byName.get('Schedule Trigger');
    const fetchNode = byName.get('Fetch SkedSwift Events');
    const filterNode = byName.get('Filter Actionable Updates');
    const routeNode = byName.get('Route Review Link to Owner (Disabled by Default)');
    const checkpointNode = byName.get('Checkpoint Cursor After Handling');

    assert.ok(trigger && trigger.type.includes('scheduleTrigger'));
    assert.ok(fetchNode && String(fetchNode.parameters.url).includes('/v1/events'));
    assert.ok(!String(fetchNode.parameters.url).includes('/v1/' + 'updates'));
    const qParams = Object.fromEntries(
      (fetchNode.parameters.queryParameters?.parameters ?? []).map((p) => [p.name, String(p.value)]),
    );
    assert.ok('since' in qParams, 'Expected "since" query parameter on GET /v1/events');
    assert.equal(qParams.limit, '100');
    for (const evType of ['target.needs_approval', 'target.failed', 'post.failed', 'account.needs_reauth']) {
      assert.ok(qParams.types?.includes(evType), `Expected event type "${evType}" in types query param`);
    }
    assert.ok(filterNode && filterNode.parameters.jsCode.includes('body.events'));
    assert.ok(filterNode.parameters.jsCode.includes('needs_approval'));
    assert.ok(filterNode.parameters.jsCode.includes('failed'));
    assert.ok(filterNode.parameters.jsCode.includes('auth_needed'));
    assert.ok(filterNode.parameters.jsCode.includes('#/review'), 'Expected #/review fallback for approvals');
    assert.ok(filterNode.parameters.jsCode.includes('#/activity'), 'Expected #/activity fallback for failures');
    assert.ok(filterNode.parameters.jsCode.includes('#/accounts'), 'Expected #/accounts fallback for reauth');
    assert.ok(!raw.includes('#/approvals'), 'Nonexistent #/approvals fallback must be removed');
    assert.ok(filterNode.parameters.jsCode.includes('events.length >= 100'));
    assert.ok(filterNode.parameters.jsCode.includes('reconcile_required: batchFull'));
    assert.ok(filterNode.parameters.jsCode.includes('checkpoint_ready: !batchFull'));
    assert.equal(routeNode.disabled, true);
    assert.equal(routeNode.onError, 'stopWorkflow');
    assert.ok(checkpointNode && checkpointNode.parameters.jsCode.includes('skedswift_since'));
    assert.ok(checkpointNode.parameters.jsCode.includes('reconcile_required === true'));

    // Ensure checkpoint node is wired strictly AFTER the outbound route node.
    const loadTargets = (wf.connections['Load Saved Cursor']?.main?.[0] ?? []).map((e) => e.node);
    const fetchTargets = (wf.connections['Fetch SkedSwift Events']?.main?.[0] ?? []).map((e) => e.node);
    const filterTargets = (wf.connections['Filter Actionable Updates']?.main?.[0] ?? []).map((e) => e.node);
    const routeTargets = (wf.connections['Route Review Link to Owner (Disabled by Default)']?.main?.[0] ?? []).map((e) => e.node);
    assert.deepEqual(loadTargets, ['Fetch SkedSwift Events']);
    assert.deepEqual(fetchTargets, ['Filter Actionable Updates']);
    assert.deepEqual(filterTargets, ['Route Review Link to Owner (Disabled by Default)']);
    assert.deepEqual(routeTargets, ['Checkpoint Cursor After Handling']);

    const readme = await readFile(join(ROOT, 'examples/n8n/README.md'), 'utf8');
    assert.ok(readme.includes('GET /v1/events'));
    assert.ok(readme.includes('get_updates'));
    assert.ok(readme.includes('#/review'));
    assert.ok(readme.includes('#/activity'));
    assert.ok(readme.includes('newest 100 matching events'));
    assert.ok(!readme.includes('/v1/' + 'updates'));
  });
});

describe('Vercel AI SDK & LangChain starters', () => {
  it('validate-and-handoff stops cleanly with idempotency_key on closed plans, synthetic demos, missing intent, and unmatched target modes', async () => {
    const { server, baseUrl, state } = await startRecipeMock();
    try {
      const closed = await runValidateAndHandoff({ baseUrl });
      assert.equal(closed.status, 'stopped_not_yet');
      assert.equal(closed.owner_approval_required, true);
      assert.equal(closed.created_post, false);
      assert.equal(closed.published, false);
      assert.equal(closed.checkout_opened, false);
      assert.match(closed.idempotency_key, /^ss_idem_[0-9a-f]{24}$/);
      assert.equal(closed.validation_surface, 'public_mcp_demo');
      assert.equal(closed.demo, true);
      assert.ok(closed.stop_reasons.includes('synthetic_demo_cannot_authorize_handoff'));
      assert.ok(closed.stop_reasons.includes('publish_intent_required'));

      // Regression: open Inbox-only GA + TikTok Inbox fit MUST STILL STOP on synthetic demo / YouTube Short proposal
      const inboxMode = { status: 'proven', sellable: true, available_now: true, audience: 'inbox_draft', requires_human_step: true };
      const unprovenMode = { status: 'testing', sellable: false, available_now: false, audience: 'private_only', requires_human_step: false };
      state.planPayload = {
        purchase_status: 'available',
        checkout_available: true,
        signup_available: true,
        delivery_ready: true,
        configured_delivery_mode: 'full',
        mode: 'live',
        checkout_blockers: [],
        mode_evidence: {
          'tiktok.video.inbox': inboxMode,
          'youtube.short': unprovenMode,
        },
      };
      state.fitPayload = {
        verdict: 'manual_step',
        can_start_for_request: true,
        platforms: {
          tiktok: {
            status: 'manual_step',
            mode_id: 'tiktok.video.inbox',
            modes: { 'tiktok.video.inbox': inboxMode },
          },
        },
        owner_must_do: ['Approve in SkedSwift and finish in TikTok.'],
      };

      const demoOnOpen = await runValidateAndHandoff({ baseUrl });
      assert.equal(demoOnOpen.status, 'stopped_not_yet');
      assert.ok(demoOnOpen.stop_reasons.includes('synthetic_demo_cannot_authorize_handoff'));
      assert.ok(demoOnOpen.stop_reasons.includes('publish_intent_required'));
      assert.ok(demoOnOpen.stop_reasons.includes('target_mode_unresolved'));

      // Authenticated YouTube Short proposal against Inbox-only GA + TikTok fit -> stopped_not_yet
      const fakeToken = 'fake_loopback_only_token';
      state.restValidationPayload = {
        valid: true,
        ready_to_schedule: true,
        scheduled_at: '2027-01-12T18:00:00-05:00',
        targets: [{ account_id: 'acc_yt', platform: 'youtube', format: 'short', options: { privacy_status: 'private', made_for_kids: false } }],
        errors: [],
        warnings: [],
      };
      const unmatched = await runValidateAndHandoff({
        baseUrl,
        apiToken: fakeToken,
        proposal: {
          title: 'Short',
          caption: 'Unmatched mode proposal',
          targets: [{ account_id: 'acc_yt', format: 'short', options: { privacy_status: 'private', made_for_kids: false } }],
          scheduled_at: '2027-01-12T18:00:00-05:00',
        },
      });
      assert.equal(unmatched.status, 'stopped_not_yet');
      assert.ok(unmatched.stop_reasons.includes('target_platform_not_approved_by_fit:youtube'));
      assert.ok(unmatched.stop_reasons.includes('target_mode_not_ready:youtube.short'));

      // Authenticated TikTok Inbox proposal missing publish intent (ready_to_schedule: false) -> stopped_not_yet
      state.restValidationPayload = {
        valid: true,
        ready_to_schedule: false,
        scheduled_at: null,
        targets: [{ account_id: 'acc_tt', platform: 'tiktok', format: 'video', options: { post_mode: 'inbox' } }],
        errors: [],
        warnings: [{ code: 'publish_intent_required' }],
      };
      const noIntent = await runValidateAndHandoff({
        baseUrl,
        apiToken: fakeToken,
        proposal: {
          caption: 'Draft without schedule time',
          targets: [{ account_id: 'acc_tt', format: 'video', options: { post_mode: 'inbox' } }],
        },
      });
      assert.equal(noIntent.status, 'stopped_not_yet');
      assert.ok(noIntent.stop_reasons.includes('publish_intent_required'));

      // Authenticated matching TikTok Inbox proposal with ready_to_schedule: true -> awaiting_owner_approval
      state.restValidationPayload = {
        valid: true,
        ready_to_schedule: true,
        scheduled_at: '2027-01-12T18:00:00-05:00',
        targets: [{ account_id: 'acc_tt', platform: 'tiktok', format: 'video', options: { post_mode: 'inbox' } }],
        errors: [],
        warnings: [],
      };
      const matched = await runValidateAndHandoff({
        baseUrl,
        apiToken: fakeToken,
        proposal: {
          caption: 'Ready TikTok Inbox proposal',
          scheduled_at: '2027-01-12T18:00:00-05:00',
          targets: [{ account_id: 'acc_tt', format: 'video', options: { post_mode: 'inbox' } }],
        },
      });
      assert.equal(matched.status, 'awaiting_owner_approval');
      assert.deepEqual(matched.stop_reasons, []);
      assert.equal(matched.demo, false);
      assert.equal(matched.created_post, false);
      assert.equal(matched.published, false);
      assert.equal(matched.checkout_opened, false);
    } finally {
      server.close();
    }
  });

  it('weekly-experiment-planner aligns to get_performance_brief with default include_excerpts=false and anti-hallucination gates', async () => {
    const { server, baseUrl, state } = await startRecipeMock();
    try {
      // Zero-auth demo fallback adapts into labeled get_performance_brief shape
      const demoOut = await runWeeklyExperimentPlanner({ baseUrl });
      assert.equal(demoOut.mutated, false);
      assert.equal(demoOut.auto_published, false);
      assert.equal(demoOut.campaign_launched, false);
      assert.equal(demoOut.owner_approval_required, true);
      assert.equal(demoOut.winner_declared, false);
      assert.equal(demoOut.include_excerpts, false);
      assert.equal(demoOut.content_excerpts_omitted, true);
      assert.equal(demoOut.confidence.status, 'insufficient_evidence');
      assert.equal(demoOut.baseline.sample_n, 2);
      assert.equal(demoOut.baseline.distinct_weeks, 2);
      assert.deepEqual(demoOut.alerts, []);
      assert.equal(demoOut.next_experiment.allowed_next_action, 'prepare_draft_for_owner_review');
      assert.deepEqual(demoOut.next_experiment.forbidden_actions, ['auto_delete', 'auto_repost', 'auto_publish', 'spend']);
      assert.deepEqual(demoOut.next_experiment.variants, ['question', 'result_first']);

      // Authenticated call defaults include_excerpts=0 and suppresses alerts on <5 posts / <2 weeks
      const fakeToken = 'fake_loopback_only_token';
      const authSmall = await runWeeklyExperimentPlanner({ baseUrl, apiToken: fakeToken, checkpoint: '7d' });
      assert.equal(state.lastBriefQuery.include_excerpts, '0');
      assert.equal(state.lastBriefQuery.checkpoint, '7d');
      assert.equal(authSmall.confidence.status, 'insufficient_evidence');
      assert.deepEqual(authSmall.alerts, []);
      assert.equal(authSmall.content_excerpts_omitted, true);
      assert.equal(authSmall.excerpts, undefined);

      // Opt-in include_excerpts=true sends include_excerpts=1 and surfaces excerpts
      const fetchedOptIn = await fetchPerformanceBrief(baseUrl, { apiToken: fakeToken, includeExcerpts: true });
      assert.equal(state.lastBriefQuery.include_excerpts, '1');
      assert.equal(fetchedOptIn.include_excerpts, true);
      const optInSummary = summarizePerformanceBrief(fetchedOptIn.brief, { includeExcerpts: true, demo: false });
      assert.equal(optInSummary.content_excerpts_omitted, false);
      assert.equal(optInSummary.excerpts.length, 1);

      // Qualifying exploratory_correlation (>=5 posts per variant, >=2 distinct weeks, >=2 variants) passes alerts through
      state.briefPayload = {
        ...fetchedOptIn.brief,
        baseline: { ...fetchedOptIn.brief.baseline, sample_n: 12, distinct_weeks: 3 },
        confidence: {
          ...fetchedOptIn.brief.confidence,
          status: 'exploratory_correlation',
          variants: [
            { experiment_bucket_id: 'experiment_1', hook_bucket_id: 'hook_1', sample_n: 6, distinct_weeks: 3, median: 4100, evidence_target_ids: [] },
            { experiment_bucket_id: 'experiment_1', hook_bucket_id: 'hook_2', sample_n: 6, distinct_weeks: 2, median: 3500, evidence_target_ids: [] },
          ],
        },
        alerts: [{ kind: 'high_outlier', target_id: 't_hi', views: 14000 }],
      };
      const authQual = await runWeeklyExperimentPlanner({ baseUrl, apiToken: fakeToken });
      assert.equal(authQual.confidence.status, 'exploratory_correlation');
      assert.equal(authQual.alerts.length, 1);
      assert.equal(authQual.winner_declared, false);
      assert.equal(authQual.mutated, false);
      assert.equal(authQual.campaign_launched, false);

      // Direct convenience wrapper still works on a posts array
      const liveSmall = proposeWeeklyExperiment([
        { published_at: '2026-12-01T12:00:00Z', tags: ['hook:a'], platform: 'tiktok', format: 'video', metrics: { views: 100 } },
        { published_at: '2026-12-10T12:00:00Z', tags: ['hook:a'], platform: 'tiktok', format: 'video', metrics: { views: 200 } },
      ], { demo: false, source: 'authenticated_analytics' });
      assert.equal(liveSmall.confidence.status, 'insufficient_evidence');
      assert.equal(liveSmall.winner_declared, false);
    } finally {
      server.close();
    }
  });
});

describe('Agent SKILL.md files & fixtures', () => {
  for (const client of ['claude-code', 'codex', 'orca', 'openclaw']) {
    it(`skills/${client}/SKILL.md has valid front matter and required stop rules`, async () => {
      const content = await readFile(join(ROOT, 'skills', client, 'SKILL.md'), 'utf8');
      const fmMatch = /^---\n([\s\S]+?)\n---/.exec(content);
      assert.ok(fmMatch, `Missing YAML front matter in skills/${client}/SKILL.md`);
      assert.match(fmMatch[1], /^name:\s*skedswift$/m);
      assert.match(fmMatch[1], /^description:\s*\S+/m);
      assert.match(fmMatch[1], new RegExp(`^client:\\s*${client}$`, 'm'));
      for (const requiredPhrase of [
        '/billing/plan',
        '/fit.json',
        '/mcp/demo',
        'post_mode',
        'prepare_media_upload',
        'validate_post',
        'create_post',
        'idempotency_key',
        'get_updates',
        'GET /v1/events',
        '31',
        'get_performance_brief',
        'get_post_timeline',
        'evidence_limits',
        'other',
        'ambiguous timeout',
        '--offline',
        '--accounts 2 --platforms tiktok --tiktok inbox_draft',
        'cannot verify an external Official MCP Registry listing',
      ]) {
        assert.ok(content.includes(requiredPhrase), `skills/${client}/SKILL.md missing "${requiredPhrase}"`);
      }
    });
  }

  it('docs/CAPABILITY_MATRIX.md matches live 31-tool / 61-op / 9-demo / 8-slug / J2 analytics contract', async () => {
    const matrix = await readFile(join(ROOT, 'docs/CAPABILITY_MATRIX.md'), 'utf8');
    for (const requiredPhrase of [
      '31',
      '61',
      '64',
      'one JPEG',
      'tested offline',
      'live Inbox handoff',
      'private upload tests',
      'eligible_live_modes',
      'controlled_dashboard_and_internal_milestones',
      '9',
      'get_performance_brief',
      'get_post_timeline',
      'evidence_limits',
      'GET /v1/events',
      'get_updates',
      'other',
      'under consideration',
      'listMedia',
      'source=imported',
      'post_id=null',
      'legacy YouTube zeros',
    ]) {
      assert.ok(matrix.includes(requiredPhrase), `docs/CAPABILITY_MATRIX.md missing "${requiredPhrase}"`);
    }
  });

  it('fixtures match synthetic labeling, J2 validatePostPure shape, and contract constants', async () => {
    const shortFixture = JSON.parse(await readFile(join(ROOT, 'fixtures/short-too-long.json'), 'utf8'));
    const sampleWeek = JSON.parse(await readFile(join(ROOT, 'fixtures/sample-week.json'), 'utf8'));
    const expectedDemo = JSON.parse(await readFile(join(ROOT, 'fixtures/expected-demo-output.json'), 'utf8'));

    for (const fx of [shortFixture, sampleWeek, expectedDemo]) {
      assert.equal(fx.demo, true);
      assert.equal(fx.published, false);
    }
    assert.equal(expectedDemo.simulated_offline_transcript, true);
    assert.equal(expectedDemo.steps.length, 7);
    assert.equal(expectedDemo.steps[4].response.scheduled_at, null);
    assert.equal(expectedDemo.steps[4].response.errors[0].field, 'media[0]');
    assert.equal(expectedDemo.steps[4].response.targets[0].account_id, 'demo_acc_yt');
    assert.equal(expectedDemo.steps[5].response.scheduled_at, null);
    assert.equal(expectedDemo.steps[5].response.ready_to_schedule, false);
    assert.equal(expectedDemo.steps[5].response.targets[0].account_id, 'demo_acc_yt');
    assert.equal(MODE_IDS.length, 17);
  });
});
