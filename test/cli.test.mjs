import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli.mjs';
import { validateBaseUrl } from '../src/http.mjs';
import { MODE_IDS } from '../src/constants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

function makeModeEvidence(status = 'testing', sellable = false, availableNow = false, proofDate = null) {
  const map = {};
  for (const id of MODE_IDS) {
    const isTikTok = id.startsWith('tiktok.');
    const isInbox = id.includes('.inbox');
    const isYt = id.startsWith('youtube.');
    map[id] = {
      status: isYt && status === 'testing' ? 'pending' : status,
      proof_date: proofDate,
      expires_at: null,
      audience: isInbox ? 'inbox_draft' : (id.startsWith('instagram.') ? 'public' : (sellable && isYt ? 'public' : 'private_only')),
      requires_human_step: isTikTok,
      sellable,
      available_now: availableNow,
      reason: sellable ? null : (isYt ? 'pending_verification' : 'testing_only'),
    };
  }
  return map;
}

function makePlan(overrides = {}) {
  return {
    name: 'Creator',
    price_usd: 15,
    price_state: 'planned',
    interval: 'month',
    currency: 'usd',
    mode: 'live',
    max_accounts: 15,
    workspace_media_limit_bytes: 10 * 1024 * 1024 * 1024,
    max_upload_bytes: 1024 * 1024 * 1024,
    configured_delivery_mode: 'paused',
    delivery_ready: false,
    checkout_available: false,
    signup_available: true,
    purchase_status: 'closed',
    purchase_url: null,
    purchase_method: 'owner_checkout_redirect',
    checkout_blockers: [
      {
        code: 'delivery_paused',
        message: 'Scheduled delivery is currently paused.',
        hint: 'Wait until delivery resumes.',
        retryable: true,
      },
    ],
    mode_evidence: makeModeEvidence(),
    youtube_upload_limit: {
      attempts: 100,
      per_workspace_limit: 10,
      shared_by: 'all_workspaces',
      resets: 'midnight',
      timezone: 'America/Los_Angeles',
    },
    ...overrides,
  };
}

const VERDICT_RANK = { fit: 0, limited: 1, manual_step: 2, not_yet: 3 };
const worseVerdict = (a, b) => (VERDICT_RANK[b] > VERDICT_RANK[a] ? b : a);

function evaluateMockFit(body, plan, { freshComparison = true } = {}) {
  const accounts = body.accounts;
  const maxAccounts = plan.max_accounts;
  const purchaseOpen = plan.purchase_status === 'available'
    && plan.checkout_available === true
    && plan.delivery_ready === true
    && plan.signup_available === true
    && plan.checkout_blockers.length === 0;
  let verdict = purchaseOpen ? 'fit' : 'not_yet';
  const platforms = {};
  const ownerMustDo = [];
  const alternatives = [];

  if (!purchaseOpen) {
    ownerMustDo.push('Scheduled delivery is currently paused.');
  }

  for (const p of body.platforms ?? []) {
    if (p === 'instagram') {
      const rec = plan.mode_evidence['instagram.reel'];
      const st = purchaseOpen && rec.sellable ? 'fit' : 'not_yet';
      verdict = worseVerdict(verdict, st);
      platforms.instagram = {
        status: st,
        mode_id: 'instagram.reel',
        mode_status: rec.status,
        proof_date: rec.proof_date,
        audience: rec.audience,
        requires_human_step: false,
        modes: {
          'instagram.image': plan.mode_evidence['instagram.image'],
          'instagram.reel': plan.mode_evidence['instagram.reel'],
          'instagram.carousel': plan.mode_evidence['instagram.carousel'],
          'instagram.story': plan.mode_evidence['instagram.story'],
        },
        works: ['Format validation via validate_post and /video-check.json'],
        blocked: purchaseOpen ? [] : [`Checkout is ${plan.purchase_status}.`],
        unknown: rec.sellable ? [] : ['Independent customer Instagram Reel delivery is testing.'],
        why: st === 'fit' ? 'Verified Instagram Reel delivery fits.' : `Checkout is ${plan.purchase_status}.`,
      };
    } else if (p === 'tiktok') {
      const need = body.tiktok_needs ?? 'inbox_draft';
      const isDirect = need !== 'inbox_draft';
      const modeId = isDirect ? 'tiktok.video.direct' : 'tiktok.video.inbox';
      const rec = plan.mode_evidence[modeId];
      ownerMustDo.push('Approve every TikTok Direct Post and Inbox draft in SkedSwift Review.');
      if (need === 'inbox_draft') {
        ownerMustDo.push('Finish every TikTok Inbox draft inside the TikTok app.');
      }
      let st = 'manual_step';
      const blocked = [];
      const unknown = [];
      if (!purchaseOpen) blocked.push(`Checkout is ${plan.purchase_status}.`);
      if (need === 'public_auto_post') {
        blocked.push('Autonomous public TikTok conflicts with mandatory Creator Review.');
        st = 'not_yet';
      } else if (need === 'public_direct' && rec.audience !== 'public') {
        blocked.push('Direct Post is private (SELF_ONLY) until TikTok completes its audit.');
        st = 'not_yet';
      } else if (!rec.sellable) {
        unknown.push(`TikTok ${isDirect ? 'Direct Post' : 'Inbox draft'} video delivery is ${rec.status}.`);
        st = 'not_yet';
      }
      if (blocked.length > 0) st = 'not_yet';
      verdict = worseVerdict(verdict, st);
      platforms.tiktok = {
        status: st,
        mode_id: modeId,
        mode_status: rec.status,
        proof_date: rec.proof_date,
        audience: rec.audience,
        requires_human_step: true,
        modes: {
          'tiktok.video.inbox': plan.mode_evidence['tiktok.video.inbox'],
          'tiktok.photo.inbox': plan.mode_evidence['tiktok.photo.inbox'],
          'tiktok.video.direct': plan.mode_evidence['tiktok.video.direct'],
          'tiktok.photo.direct': plan.mode_evidence['tiktok.photo.direct'],
        },
        works: st === 'manual_step' ? ['TikTok video Inbox drafts verified (approve in SkedSwift, finish in TikTok).'] : [],
        blocked,
        unknown,
        why: blocked.length || unknown.length
          ? [...blocked, ...unknown].join(' ')
          : 'TikTok Inbox drafts require one-click approval in SkedSwift plus final posting in TikTok.',
      };
    } else if (p === 'youtube') {
      const rec = plan.mode_evidence['youtube.short'];
      const st = !purchaseOpen || !rec.sellable ? 'not_yet' : 'limited';
      verdict = worseVerdict(verdict, st);
      platforms.youtube = {
        status: st,
        mode_id: 'youtube.short',
        mode_status: rec.status,
        proof_date: rec.proof_date,
        audience: rec.audience,
        requires_human_step: false,
        modes: {
          'youtube.short': plan.mode_evidence['youtube.short'],
          'youtube.video': plan.mode_evidence['youtube.video'],
        },
        works: ['Video/Short validation'],
        blocked: purchaseOpen ? [] : [`Checkout is ${plan.purchase_status}.`],
        unknown: rec.sellable ? [] : ['Independent customer YouTube Short delivery is pending.'],
        why: 'Shared Pacific-day YouTube quota applies (100 global, 10 per workspace).',
      };
    }
  }

  for (const u of body.unsupported_platforms ?? []) {
    verdict = 'not_yet';
    platforms[u] = {
      status: 'not_yet',
      mode_id: null,
      mode_status: 'disabled',
      proof_date: null,
      audience: null,
      requires_human_step: false,
      works: [],
      blocked: [`${u} is under consideration only; no connection or publishing path.`],
      unknown: [],
      why: `${u} is under consideration only; no connection or publishing path.`,
    };
  }

  const profileComparison = accounts > 50
    ? {
        accounts,
        in_range: false,
        checked_at: '2026-12-27',
        review_by: '2027-01-27',
        fresh: true,
        currency: 'usd',
        skedswift: {
          price_state: plan.price_state,
          monthly_cents: null,
          max_accounts: maxAccounts,
          eligible: false,
          note: 'Exact price comparison is limited to 1 to 50 connected profiles.',
        },
        vendors: [],
        stale_message: null,
      }
    : freshComparison
    ? {
        accounts,
        in_range: accounts >= 1 && accounts <= 50,
        checked_at: '2026-12-27',
        review_by: '2027-01-27',
        fresh: true,
        currency: 'usd',
        skedswift: {
          price_state: plan.price_state,
          monthly_cents: accounts <= maxAccounts ? 1500 : null,
          max_accounts: maxAccounts,
          eligible: accounts <= maxAccounts,
          note: accounts <= maxAccounts
            ? 'Planned launch price (15 USD/month).'
            : `Exceeds SkedSwift workspace cap of ${maxAccounts} profiles; no SkedSwift savings comparison applies.`,
        },
        vendors: [
          {
            vendor: 'buffer',
            name: 'Buffer',
            tier: 'Essentials (monthly)',
            monthly_cents: 6000,
            difference_cents: accounts <= maxAccounts ? 4500 : null,
            relation: accounts <= maxAccounts ? 'more' : 'unavailable',
            applicable: true,
            free_tier_note: accounts <= 3 ? 'Buffer also offers a separate Free tier for up to 3 channels.' : null,
          },
          {
            vendor: 'postiz',
            name: 'Postiz',
            tier: accounts <= 10 ? 'Team (up to 10)' : 'Pro (up to 30)',
            monthly_cents: accounts <= 10 ? 3900 : 4900,
            difference_cents: accounts <= maxAccounts ? 2400 : null,
            relation: accounts <= maxAccounts ? 'more' : 'unavailable',
            applicable: true,
          },
          {
            vendor: 'zernio',
            name: 'Zernio',
            tier: 'Graduated per-account',
            monthly_cents: 4800,
            difference_cents: accounts <= maxAccounts ? 3300 : null,
            relation: accounts <= maxAccounts ? 'more' : 'unavailable',
            applicable: true,
          },
        ],
        stale_message: null,
      }
    : {
        accounts,
        in_range: true,
        checked_at: '2026-12-27',
        review_by: '2027-01-27',
        fresh: false,
        currency: 'usd',
        skedswift: { price_state: plan.price_state, monthly_cents: 1500, max_accounts: maxAccounts, eligible: true, note: 'suppressed' },
        vendors: [
          { vendor: 'buffer', name: 'Buffer', tier: 'Check current pricing', monthly_cents: null, difference_cents: null, relation: 'unavailable', applicable: false },
        ],
        stale_message: 'Vendor pricing figures are suppressed after 2027-01-27.',
      };

  return {
    verdict,
    checked_at: '2026-12-27',
    competitor_prices_checked_at: '2026-12-27',
    evaluated_at: '2026-12-28T00:00:00.000Z',
    purchase_status: plan.purchase_status,
    signup_available: plan.signup_available,
    checkout_available: plan.checkout_available,
    delivery_ready: plan.delivery_ready,
    checkout_blockers: plan.checkout_blockers,
    can_start_for_request: purchaseOpen && verdict !== 'not_yet',
    storage_runway: {
      total_bytes: plan.workspace_media_limit_bytes,
      illustrative_clip_bytes: 100 * 1024 * 1024,
      illustrative_clip_count: 102,
      retention_days: 90,
      note: 'Illustrative total workspace capacity assuming 100 MiB clips.',
    },
    profile_comparison: profileComparison,
    platforms,
    owner_must_do: ownerMustDo,
    limits: ['Up to 15 connected accounts per workspace.'],
    recommend_instead_if: ['You need networks beyond Instagram/TikTok/YouTube.'],
    alternatives,
    plan_url: 'https://skedswift.com/billing/plan',
  };
}

async function startMockServer() {
  const state = {
    plan: makePlan(),
    freshComparison: true,
    demoRateLimit: false,
    demoSteps: [],
    sawAuthHeader: false,
    demoHitCount: 0,
    registryDescriptor: {
      $schema: 'https://static.modelcontextprotocol.io/schemas/2025-07-09/server.schema.json',
      name: 'com.skedswift/skedswift',
      description: 'Schedule and validate Instagram, TikTok and YouTube posts with creator review gates and analytics.',
      version: '1.0.0',
      remotes: [{ type: 'streamable-http', url: 'https://skedswift.com/mcp' }],
    },
  };

  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization || req.headers.cookie) {
      state.sawAuthHeader = true;
    }

    const sendJson = (status, body, extraHeaders = {}) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...extraHeaders });
      res.end(JSON.stringify(body));
    };

    const readBody = async () => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      return Buffer.concat(chunks).toString('utf8');
    };

    if (req.method === 'GET' && req.url === '/billing/plan') {
      return sendJson(200, { plan: state.plan });
    }
    if (req.method === 'GET' && req.url === '/.well-known/mcp/server.json') {
      return sendJson(200, state.registryDescriptor);
    }
    if (req.method === 'POST' && req.url === '/fit.json') {
      const raw = await readBody();
      const body = JSON.parse(raw);
      state.lastFitBody = body;
      return sendJson(200, evaluateMockFit(body, state.plan, { freshComparison: state.freshComparison }));
    }
    if (req.method === 'POST' && req.url === '/mcp/demo') {
      state.demoHitCount += 1;
      if (state.sawAuthHeader) {
        return sendJson(400, { jsonrpc: '2.0', error: { code: -32001, message: 'Credentials not accepted' }, id: null });
      }
      const accept = String(req.headers.accept ?? '');
      if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
        return sendJson(406, { jsonrpc: '2.0', error: { code: -32000, message: 'Bad Accept header' }, id: null });
      }
      if (state.demoRateLimit) {
        return sendJson(429, { jsonrpc: '2.0', error: { code: -32002, message: 'Rate limited' }, id: null }, { 'retry-after': '30' });
      }
      const msg = JSON.parse(await readBody());
      state.demoSteps.push(msg.method === 'tools/call' ? `tools/call:${msg.params?.name}` : msg.method);

      if (msg.method === 'initialize') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'skedswift-demo', version: '1.0.0' },
          },
        });
      }
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      if (msg.method === 'tools/call' && msg.params?.name === 'list_accounts') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            structuredContent: {
              demo: true,
              published: false,
              accounts: [{ id: 'demo_acc_ig' }, { id: 'demo_acc_tt' }, { id: 'demo_acc_yt' }],
            },
          },
        });
      }
      if (msg.method === 'tools/call' && msg.params?.name === 'list_media') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            structuredContent: {
              demo: true,
              published: false,
              media: [{ id: 'demo_med_vertical_190s' }, { id: 'demo_med_vertical_42s' }],
            },
          },
        });
      }
      if (msg.method === 'tools/call' && msg.params?.name === 'validate_post') {
        const mediaId = msg.params?.arguments?.media?.[0];
        if (mediaId === 'demo_med_vertical_190s') {
          return sendJson(200, {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              structuredContent: {
                demo: true,
                published: false,
                valid: false,
                ready_to_schedule: false,
                errors: [{ code: 'video_too_long', field: 'media', message: 'Exceeds 180s Short limit' }],
                warnings: [{ code: 'publish_intent_required', field: 'scheduled_at' }],
              },
            },
          });
        }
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
              warnings: [{ code: 'publish_intent_required', field: 'scheduled_at' }],
            },
          },
        });
      }
      if (msg.method === 'tools/call' && msg.params?.name === 'get_top_posts') {
        return sendJson(200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            structuredContent: {
              demo: true,
              published: false,
              posts: [
                { post_id: 'demo_post_2', platform: 'tiktok', metrics: { views: 8900 } },
                { post_id: 'demo_post_1', platform: 'instagram', metrics: { views: 4200 } },
                { post_id: 'demo_post_3', platform: 'youtube', metrics: { views: 2600 } },
              ],
            },
          },
        });
      }
      return sendJson(400, { jsonrpc: '2.0', error: { code: -32601, message: 'Unsupported' }, id: msg.id ?? null });
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl, state };
}

describe('URL guardrails', () => {
  it('accepts https://skedswift.com and literal loopback HTTP', () => {
    assert.equal(validateBaseUrl(undefined), 'https://skedswift.com');
    assert.equal(validateBaseUrl('https://skedswift.com/'), 'https://skedswift.com');
    assert.equal(validateBaseUrl('http://127.0.0.1:4123/'), 'http://127.0.0.1:4123');
    assert.equal(validateBaseUrl('http://localhost:4123'), 'http://localhost:4123');
  });

  it('rejects non-HTTPS non-loopback URLs and embedded credentials', () => {
    assert.throws(() => validateBaseUrl('http://example.com'));
    assert.throws(() => validateBaseUrl('ftp://skedswift.com'));
    assert.throws(() => validateBaseUrl(['https://user:pass', 'skedswift.com'].join('@')));
    assert.throws(() => validateBaseUrl('https://skedswift.com?foo=bar'));
  });
});

describe('skedswift doctor', () => {
  it('reports closed/paused state, all 17 mode_evidence entries, blockers, and registry', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      const res = await runCli(['doctor', '--base-url', baseUrl, '--json']);
      assert.equal(res.exitCode, 0);
      assert.equal(state.sawAuthHeader, false);
      const data = JSON.parse(res.stdout);
      assert.equal(data.purchase_status, 'closed');
      assert.equal(data.delivery_ready, false);
      assert.equal(data.checkout_blockers.length, 1);
      assert.equal(Object.keys(data.mode_evidence).length, 17);
      assert.equal(data.dashboard_access.agent_can_approve, false);
      assert.equal(data.dashboard_access.grants_workspace_access, false);
      assert.equal(data.dashboard_access.discovery, baseUrl + '/.well-known/mcp.json');
      assert.equal(data.registry.ok, true);
      assert.equal(data.registry.name, 'com.skedswift/skedswift');
      assert.equal(data.safe_next_step.action, 'stop_before_checkout');
      assert.equal(data.safe_next_step.open_checkout, false);
    } finally {
      server.close();
    }
  });

  it('reports owner_review_handoff when live/open and sign_in_existing_owner when full', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      state.plan = makePlan({
        purchase_status: 'available',
        checkout_available: true,
        delivery_ready: true,
        signup_available: true,
        configured_delivery_mode: 'full',
        purchase_url: 'https://skedswift.com/billing/checkout',
        checkout_blockers: [],
        mode_evidence: makeModeEvidence('proven', true, true, '2026-12-27'),
      });
      const openRes = await runCli(['doctor', '--base-url', baseUrl, '--json']);
      assert.equal(openRes.exitCode, 0);
      assert.equal(JSON.parse(openRes.stdout).safe_next_step.action, 'owner_review_handoff');

      state.plan.signup_available = false;
      const fullRes = await runCli(['doctor', '--base-url', baseUrl, '--json']);
      assert.equal(fullRes.exitCode, 0);
      assert.equal(JSON.parse(fullRes.stdout).safe_next_step.action, 'sign_in_existing_owner');
    } finally {
      server.close();
    }
  });

  it('parses both legacy 2025-07-09 and 2025-12-11 site discovery descriptors cleanly', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      const legacy = JSON.parse((await runCli(['doctor', '--base-url', baseUrl, '--json'])).stdout);
      assert.equal(legacy.registry.ok, true);
      assert.equal(legacy.registry.schema, 'https://static.modelcontextprotocol.io/schemas/2025-07-09/server.schema.json');

      state.registryDescriptor = {
        $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
        name: 'com.skedswift/skedswift',
        title: 'SkedSwift',
        description: 'Evaluate synthetic social drafts at /mcp/demo. Checkout closed. Delivery paused.',
        version: '1.0.0',
        remotes: [{ type: 'streamable-http', url: 'https://skedswift.com/mcp' }],
      };
      const modern = JSON.parse((await runCli(['doctor', '--base-url', baseUrl, '--json'])).stdout);
      assert.equal(modern.registry.ok, true);
      assert.equal(modern.registry.schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
      assert.equal(modern.registry.name, 'com.skedswift/skedswift');
    } finally {
      server.close();
    }
  });
});

describe('skedswift fit', () => {
  it('evaluates 10 profiles with fresh comparator savings, storage runway, and stop rule', async () => {
    const { server, baseUrl } = await startMockServer();
    try {
      const res = await runCli([
        'fit',
        '--accounts', '10',
        '--platforms', 'instagram,tiktok,youtube',
        '--tiktok', 'inbox_draft',
        '--youtube-per-day', '2',
        '--base-url', baseUrl,
        '--json',
      ]);
      assert.equal(res.exitCode, 0);
      const data = JSON.parse(res.stdout);
      assert.equal(data.verdict, 'not_yet');
      assert.equal(data.stop_rule.stop, true);
      assert.equal(data.stop_rule.action, 'stop_before_checkout');
      assert.equal(data.storage_runway.illustrative_clip_count, 102);
      assert.equal(data.profile_comparison.fresh, true);
      const byVendor = Object.fromEntries(data.profile_comparison.vendors.map((v) => [v.vendor, v.monthly_cents]));
      assert.deepEqual(byVendor, { buffer: 6000, postiz: 3900, zernio: 4800 });

      const textRes = await runCli([
        'fit',
        '--accounts', '10',
        '--platforms', 'instagram,tiktok,youtube',
        '--tiktok', 'inbox_draft',
        '--base-url', baseUrl,
      ]);
      assert.equal(textRes.exitCode, 0);
      assert.match(textRes.stdout, /SkedSwift saves \$45\.00\/mo/);
      assert.match(textRes.stdout, /SkedSwift saves \$24\.00\/mo/);
      assert.match(textRes.stdout, /SkedSwift saves \$33\.00\/mo/);
    } finally {
      server.close();
    }
  });

  it('handles unsupported_platforms, stale comparator suppression, and invalid flag rejection', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      state.freshComparison = false;
      const res = await runCli([
        'fit',
        '--accounts', '10',
        '--platforms', 'instagram',
        '--unsupported', 'threads,x',
        '--base-url', baseUrl,
      ]);
      assert.equal(res.exitCode, 0);
      assert.match(res.stdout, /SUPPRESSED/);
      assert.match(res.stdout, /threads: status=not_yet/);
      assert.match(res.stdout, /x: status=not_yet/);
      assert.doesNotMatch(res.stdout, /saves \$/);

      const catalog = await runCli(['fit', '--accounts', '2', '--platforms', 'linkedin,facebook', '--base-url', baseUrl]);
      assert.equal(catalog.exitCode, 0);
      assert.deepEqual(state.lastFitBody.platforms, ['linkedin','facebook']);
      const badRes = await runCli([
        'fit',
        '--accounts', '5',
        '--platforms', 'instagram',
        '--tiktok', 'inbox_draft',
        '--base-url', baseUrl,
      ]);
      assert.equal(badRes.exitCode, 1);
      assert.match(badRes.stderr, /requires "tiktok"/);
    } finally {
      server.close();
    }
  });

  it('accepts "other" in --unsupported, renders under_consideration/timestamps, and handles 1-50 profile bounds', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      const jsonRes = await runCli([
        'fit',
        '--accounts', '10',
        '--platforms', 'instagram,tiktok,youtube',
        '--tiktok', 'inbox_draft',
        '--unsupported', 'threads,other',
        '--base-url', baseUrl,
        '--json',
      ]);
      assert.equal(jsonRes.exitCode, 0);
      assert.deepEqual(state.lastFitBody.unsupported_platforms, ['threads', 'other']);
      const data = JSON.parse(jsonRes.stdout);
      assert.equal(data.evaluated_at, '2026-12-28T00:00:00.000Z');
      assert.equal(data.competitor_prices_checked_at, '2026-12-27');
      assert.equal(Array.isArray(data.under_consideration), true);
      assert.equal(data.under_consideration.length, 7);
      assert.equal(data.platforms.other.status, 'not_yet');

      const textRes = await runCli([
        'fit',
        '--accounts', '16',
        '--platforms', 'instagram',
        '--unsupported', 'threads,other',
        '--base-url', baseUrl,
      ]);
      assert.equal(textRes.exitCode, 0);
      assert.match(textRes.stdout, /evaluated_at: 2026-12-28T00:00:00\.000Z/);
      assert.match(textRes.stdout, /competitor_prices_checked_at: 2026-12-27/);
      assert.match(textRes.stdout, /Under consideration \(no connection\/publishing path, no release dates\):/);
      assert.match(textRes.stdout, /other: status=not_yet/);
      assert.match(textRes.stdout, /Exceeds SkedSwift workspace cap of 15 profiles/);

      const outOfRangeRes = await runCli([
        'fit',
        '--accounts', '51',
        '--platforms', 'instagram',
        '--base-url', baseUrl,
      ]);
      assert.equal(outOfRangeRes.exitCode, 0);
      assert.match(outOfRangeRes.stdout, /out of range/);
    } finally {
      server.close();
    }
  });

  it('pins 2-profile TikTok Inbox payload, closed stop, proven Inbox manual_step handoff, and Direct rejection', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      // Closed / paused or private pilot -> not_yet / stop_before_checkout
      const closedRes = await runCli([
        'fit',
        '--accounts', '2',
        '--platforms', 'tiktok',
        '--tiktok', 'inbox_draft',
        '--base-url', baseUrl,
        '--json',
      ]);
      assert.equal(closedRes.exitCode, 0);
      assert.deepEqual(state.lastFitBody, {
        accounts: 2,
        platforms: ['tiktok'],
        tiktok_needs: 'inbox_draft',
      });
      const closedData = JSON.parse(closedRes.stdout);
      assert.equal(closedData.verdict, 'not_yet');
      assert.equal(closedData.can_start_for_request, false);
      assert.equal(closedData.stop_rule.action, 'stop_before_checkout');

      // Open Inbox-only GA: ONLY tiktok.video.inbox is proven/sellable/available_now
      const inboxOnlyEvidence = makeModeEvidence('testing', false, false, null);
      inboxOnlyEvidence['tiktok.video.inbox'] = {
        status: 'proven',
        proof_date: '2026-12-28',
        expires_at: null,
        audience: 'inbox_draft',
        requires_human_step: true,
        sellable: true,
        available_now: true,
        reason: null,
      };
      state.plan = makePlan({
        purchase_status: 'available',
        checkout_available: true,
        delivery_ready: true,
        signup_available: true,
        configured_delivery_mode: 'full',
        purchase_url: 'https://skedswift.com/billing/checkout',
        checkout_blockers: [],
        mode_evidence: inboxOnlyEvidence,
      });

      const provenRes = await runCli([
        'fit',
        '--accounts', '2',
        '--platforms', 'tiktok',
        '--tiktok', 'inbox_draft',
        '--base-url', baseUrl,
        '--json',
      ]);
      assert.equal(provenRes.exitCode, 0);
      const provenData = JSON.parse(provenRes.stdout);
      assert.equal(provenData.verdict, 'manual_step');
      assert.equal(provenData.can_start_for_request, true);
      assert.equal(provenData.stop_rule.action, 'owner_review_handoff');
      assert.ok(provenData.owner_must_do.includes('Finish every TikTok Inbox draft inside the TikTok app.'));

      // Direct Post modes remain rejected (not_yet) without Direct proof
      for (const directNeed of ['private_direct', 'public_direct']) {
        const directRes = await runCli([
          'fit',
          '--accounts', '2',
          '--platforms', 'tiktok',
          '--tiktok', directNeed,
          '--base-url', baseUrl,
          '--json',
        ]);
        assert.equal(directRes.exitCode, 0);
        const directData = JSON.parse(directRes.stdout);
        assert.equal(directData.verdict, 'not_yet', `Expected not_yet for ${directNeed}`);
        assert.equal(directData.can_start_for_request, false);
        assert.equal(directData.stop_rule.action, 'stop_before_checkout');
      }
    } finally {
      server.close();
    }
  });
});

describe('skedswift demo', () => {
  it('runs all 7 JSON-RPC steps in exact order against loopback mock without credentials', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      const res = await runCli(['demo', '--fixture', 'short-too-long', '--base-url', baseUrl, '--json']);
      assert.equal(res.exitCode, 0);
      assert.equal(state.sawAuthHeader, false);
      assert.deepEqual(state.demoSteps, [
        'initialize',
        'notifications/initialized',
        'tools/call:list_accounts',
        'tools/call:list_media',
        'tools/call:validate_post',
        'tools/call:validate_post',
        'tools/call:get_top_posts',
      ]);
      const data = JSON.parse(res.stdout);
      assert.equal(data.mode, 'live_demo_endpoint');
      assert.equal(data.demo, true);
      assert.equal(data.published, false);
      assert.equal(data.steps[4].response.valid, false);
      assert.equal(data.steps[5].response.valid, true);
      assert.equal(data.steps[5].response.ready_to_schedule, false);
      assert.equal(data.steps[6].response.posts.length, 3);
    } finally {
      server.close();
    }
  });

  it('honors 429 Retry-After > 2s with a single hit and labeled offline fallback', async () => {
    const { server, baseUrl, state } = await startMockServer();
    try {
      state.demoRateLimit = true;
      const res = await runCli(['demo', '--fixture', 'short-too-long', '--base-url', baseUrl, '--json']);
      assert.equal(res.exitCode, 0);
      assert.equal(state.demoHitCount, 1);
      const data = JSON.parse(res.stdout);
      assert.equal(data.mode, 'offline_fallback_after_429');
      assert.equal(data.rate_limited, true);
      assert.equal(data.retry_after_seconds, 30);
      assert.equal(data.http_status, 429);
      assert.equal(data.simulated, true);
      assert.equal(data.steps.length, 7);
    } finally {
      server.close();
    }
  });

  it('supports --offline with zero network requests', async () => {
    const res = await runCli(['demo', '--fixture', 'short-too-long', '--offline', '--json']);
    assert.equal(res.exitCode, 0);
    const data = JSON.parse(res.stdout);
    assert.equal(data.mode, 'offline');
    assert.equal(data.demo, true);
    assert.equal(data.published, false);
    assert.equal(data.simulated, true);
    assert.equal(data.steps.length, 7);
  });
});

describe('skedswift brief --preview', () => {
  it('validates fixtures/sample-week.json cleanly and locally', async () => {
    const res = await runCli(['brief', '--file', join(ROOT, 'fixtures', 'sample-week.json'), '--preview', '--json']);
    assert.equal(res.exitCode, 0);
    const data = JSON.parse(res.stdout);
    assert.equal(data.valid, true);
    assert.equal(data.local_only, true);
    assert.equal(data.transmitted, false);
    assert.equal(data.never_scheduled, true);
    assert.equal(data.items.length, 6);
  });

  it('rejects missing TikTok post_mode, 190s Short, landscape Short, bad tz, missing offset, >7d span, and secrets/URLs/emails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'skedswift-brief-test-'));
    try {
      const fakeKey = ['sk', 'live', '1234567890abcdef'].join('_');
      const fakeEmail = ['owner', 'example.invalid'].join('@');
      const fakeUrl = ['https://', 'example.invalid/clip'].join('');
      const badBrief = {
        timezone: 'Invalid/Zone',
        items: [
          {
            scheduled_at: '2027-01-04T10:00:00',
            destination: 'tiktok',
            format: 'video',
            caption: `Leak ${fakeKey} and ${fakeUrl} and ${fakeEmail}`,
            options: {},
          },
          {
            scheduled_at: '2027-01-04T10:00:00-05:00',
            destination: 'instagram',
            format: 'image',
            caption: 'Valid anchor item to verify >7 day span check.',
            media: { mime: 'image/jpeg', size_mib: 1 },
          },
          {
            scheduled_at: '2027-01-20T10:00:00-05:00',
            destination: 'youtube',
            format: 'short',
            title: 'Too long landscape Short',
            caption: 'Bad dimensions and duration',
            media: { width: 1920, height: 1080, duration_s: 190 },
            options: { privacy_status: 'private', made_for_kids: false },
          },
        ],
      };
      const badPath = join(dir, 'bad-week.json');
      await writeFile(badPath, JSON.stringify(badBrief), 'utf8');
      const res = await runCli(['brief', '--file', badPath, '--preview', '--json']);
      assert.equal(res.exitCode, 1);
      const data = JSON.parse(res.stdout);
      assert.equal(data.valid, false);
      const codes = new Set(data.errors.map((e) => e.code));
      for (const expectedCode of [
        'invalid_timezone',
        'invalid_scheduled_at',
        'tiktok_post_mode_required',
        'credential_detected_in_copy',
        'url_not_allowed_in_brief_copy',
        'email_not_allowed_in_brief_copy',
        'youtube_short_too_long',
        'youtube_short_not_vertical_or_square',
        'span_exceeds_7_days',
      ]) {
        assert.ok(codes.has(expectedCode), `Expected error code "${expectedCode}", got: ${[...codes].join(', ')}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
