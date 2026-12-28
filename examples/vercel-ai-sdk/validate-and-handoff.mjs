import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { safeFetch, validateBaseUrl } from '../../src/http.mjs';

/**
 * Compute a deterministic idempotency key bound to the exact draft intent.
 * @param {Record<string, unknown>} proposal
 * @returns {string}
 */
export function buildIdempotencyKey(proposal) {
  const canonical = JSON.stringify(proposal, Object.keys(proposal).sort());
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 24);
  return `ss_idem_${digest}`;
}

/**
 * Resolve the exact mode ID (e.g. `tiktok.video.inbox`) for a target entry.
 * Returns null if platform, format, or TikTok post_mode cannot be determined.
 * @param {Record<string, any> | undefined} target
 * @param {Record<string, any> | undefined} validationTarget
 * @returns {{ platform: string, format: string, modeId: string } | null}
 */
export function resolveTargetModeId(target, validationTarget) {
  const platform = String(validationTarget?.platform ?? target?.platform ?? '').trim().toLowerCase();
  const format = String(validationTarget?.format ?? target?.format ?? '').trim().toLowerCase();
  const options = validationTarget?.options ?? target?.options ?? {};
  if (!platform || !format) return null;
  if (platform === 'instagram') {
    if (['image', 'reel', 'carousel', 'story'].includes(format)) {
      return { platform, format, modeId: `instagram.${format}` };
    }
    return null;
  }
  if (platform === 'tiktok') {
    const postMode = String(options?.post_mode ?? '').trim().toLowerCase();
    if (['video', 'photo'].includes(format) && ['inbox', 'direct'].includes(postMode)) {
      return { platform, format, modeId: `tiktok.${format}.${postMode}` };
    }
    return null;
  }
  if (platform === 'youtube') {
    if (['short', 'video'].includes(format)) {
      return { platform, format, modeId: `youtube.${format}` };
    }
    return null;
  }
  return null;
}

/**
 * Enforce strict handoff readiness: ONLY return `awaiting_owner_approval` when
 * the request is authenticated (non-demo), plan/fit are open and eligible,
 * validation passes with `ready_to_schedule: true`, and EVERY target matches
 * an eligible ready mode (`sellable: true && available_now: true`).
 * @param {{
 *   plan: Record<string, any>,
 *   fit: Record<string, any>,
 *   validation: Record<string, any>,
 *   proposal: Record<string, any>,
 *   surface: string,
 *   demo: boolean,
 * }} ctx
 */
export function evaluateHandoffReadiness({ plan, fit, validation, proposal, surface, demo }) {
  const stopReasons = [];

  if (plan?.purchase_status !== 'available') {
    stopReasons.push(`plan_purchase_status:${plan?.purchase_status ?? 'unknown'}`);
  }
  if (plan?.checkout_available !== true) {
    stopReasons.push('plan_checkout_unavailable');
  }
  if (plan?.delivery_ready !== true) {
    stopReasons.push('plan_delivery_not_ready');
  }
  if (plan?.mode === 'test') {
    stopReasons.push('plan_mode_test_only');
  }
  if (Array.isArray(plan?.checkout_blockers) && plan.checkout_blockers.length > 0) {
    stopReasons.push('plan_checkout_blockers_active');
  }

  if (fit?.verdict === 'not_yet' || fit?.can_start_for_request !== true) {
    stopReasons.push('fit_not_ready');
  }

  if (demo === true || surface !== 'authenticated_rest') {
    stopReasons.push('synthetic_demo_cannot_authorize_handoff');
  }

  if (validation?.valid !== true) {
    stopReasons.push('validation_failed');
  }
  if (validation?.ready_to_schedule !== true) {
    stopReasons.push('publish_intent_required');
  }

  const proposalTargets = Array.isArray(proposal?.targets) ? proposal.targets : [];
  const validationTargets = Array.isArray(validation?.targets) ? validation.targets : [];
  if (proposalTargets.length === 0) {
    stopReasons.push('target_mode_unresolved');
  } else {
    for (let i = 0; i < proposalTargets.length; i += 1) {
      const resolved = resolveTargetModeId(proposalTargets[i], validationTargets[i]);
      if (!resolved) {
        stopReasons.push('target_mode_unresolved');
        continue;
      }
      const fitPlat = fit?.platforms?.[resolved.platform];
      if (!fitPlat || fitPlat.status === 'not_yet') {
        stopReasons.push(`target_platform_not_approved_by_fit:${resolved.platform}`);
      }
      const modeRec = fitPlat?.modes?.[resolved.modeId] ?? plan?.mode_evidence?.[resolved.modeId];
      if (!(modeRec?.sellable === true && modeRec?.available_now === true)) {
        stopReasons.push(`target_mode_not_ready:${resolved.modeId}`);
      }
    }
  }

  return {
    canProceed: stopReasons.length === 0,
    stopReasons,
  };
}

/**
 * Read public plan state (zero auth).
 * @param {string} baseUrl
 */
export async function checkPlan(baseUrl) {
  const safeBase = validateBaseUrl(baseUrl);
  const res = await safeFetch(`${safeBase}/billing/plan`, {
    method: 'GET',
    headers: { accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`GET /billing/plan failed with HTTP ${res.status}`);
  }
  const body = await res.json();
  if (!body?.plan || typeof body.plan !== 'object') {
    throw new Error('Malformed /billing/plan payload: missing plan object.');
  }
  return body.plan;
}

/**
 * Run strict fit evaluation against POST /fit.json (zero auth).
 * @param {string} baseUrl
 * @param {{ accounts: number, platforms: string[], tiktok_needs?: string, youtube_uploads_per_day?: number, unsupported_platforms?: string[] }} fitInput
 */
export async function evaluateBuyerFit(baseUrl, fitInput) {
  const safeBase = validateBaseUrl(baseUrl);
  const res = await safeFetch(`${safeBase}/fit.json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(fitInput),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error?.message ?? `POST /fit.json failed with HTTP ${res.status}`);
  }
  return body;
}

/**
 * Validate a post proposal without creating or scheduling it.
 * Uses public POST /mcp/demo when no authorized token is explicitly provided;
 * calls authenticated POST /v1/posts/validate only when apiToken is passed.
 * @param {string} baseUrl
 * @param {Record<string, unknown>} proposal
 * @param {{ apiToken?: string }} [opts]
 */
export async function validateProposal(baseUrl, proposal, opts = {}) {
  const safeBase = validateBaseUrl(baseUrl);
  if (opts.apiToken) {
    const res = await safeFetch(`${safeBase}/v1/posts/validate`, {
      method: 'POST',
      allowAuthHeader: true,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${opts.apiToken}`,
      },
      body: JSON.stringify(proposal),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(body?.error?.message ?? `POST /v1/posts/validate failed with HTTP ${res.status}`);
    }
    return { surface: 'authenticated_rest', demo: false, validation: body };
  }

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
      params: { name: 'validate_post', arguments: proposal },
    }),
  });
  if (!res.ok) {
    throw new Error(`POST /mcp/demo validate_post failed with HTTP ${res.status}`);
  }
  const rpc = await res.json();
  if (rpc.error) {
    throw new Error(`Demo MCP error ${rpc.error.code}: ${rpc.error.message}`);
  }
  const structured = rpc.result?.structuredContent ?? JSON.parse(rpc.result?.content?.[0]?.text ?? '{}');
  return { surface: 'public_mcp_demo', demo: true, validation: structured };
}

/**
 * Full read-only validate-and-handoff sequence. Always stops for explicit human
 * owner approval — never creates posts, approves TikTok targets, or opens checkout.
 * Synthetic demo runs, proposals missing publish intent, or targets that do not
 * match an eligible ready mode ALWAYS return `stopped_not_yet`.
 * @param {{
 *   baseUrl?: string,
 *   fitInput?: { accounts: number, platforms: string[], tiktok_needs?: string, youtube_uploads_per_day?: number },
 *   proposal?: Record<string, unknown>,
 *   apiToken?: string,
 * }} [options]
 */
export async function runValidateAndHandoff(options = {}) {
  const baseUrl = validateBaseUrl(options.baseUrl);
  const fitInput = options.fitInput ?? {
    accounts: 2,
    platforms: ['tiktok'],
    tiktok_needs: 'inbox_draft',
  };
  const proposal = options.proposal ?? {
    title: 'Sample 42s Short',
    caption: 'Structured synthetic proposal (never handed off from demo).',
    media: ['demo_med_vertical_42s'],
    ai_generated: false,
    targets: [
      {
        account_id: 'demo_acc_yt',
        format: 'short',
        options: { privacy_status: 'private', made_for_kids: false },
      },
    ],
  };

  const plan = await checkPlan(baseUrl);
  const fit = await evaluateBuyerFit(baseUrl, fitInput);
  const { surface, demo, validation } = await validateProposal(baseUrl, proposal, { apiToken: options.apiToken });
  const idempotency_key = buildIdempotencyKey(proposal);
  const { canProceed, stopReasons } = evaluateHandoffReadiness({
    plan,
    fit,
    validation,
    proposal,
    surface,
    demo,
  });

  return {
    status: canProceed ? 'awaiting_owner_approval' : 'stopped_not_yet',
    stop_reasons: stopReasons,
    owner_approval_required: true,
    created_post: false,
    published: false,
    checkout_opened: false,
    validation_surface: surface,
    demo,
    idempotency_key,
    plan_summary: {
      purchase_status: plan.purchase_status,
      checkout_available: plan.checkout_available,
      signup_available: plan.signup_available,
      delivery_ready: plan.delivery_ready,
      configured_delivery_mode: plan.configured_delivery_mode,
      checkout_blockers: plan.checkout_blockers,
    },
    fit_summary: {
      verdict: fit.verdict,
      can_start_for_request: fit.can_start_for_request,
      owner_must_do: fit.owner_must_do,
    },
    validation_summary: {
      valid: validation.valid,
      ready_to_schedule: validation.ready_to_schedule,
      errors: validation.errors ?? [],
      warnings: validation.warnings ?? [],
    },
    next_step: canProceed
      ? 'Present the validated proposal, explicit schedule time, platform mode, and idempotency_key to the owner. Wait for explicit approval before calling create_post.'
      : 'Stop before checkout or scheduling. Resolve the reported stop_reasons (plan, fit, demo surface, publish intent, or target mode mismatch) first.',
  };
}

function parseCliBaseUrl(argv) {
  const idx = argv.indexOf('--base-url');
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const baseUrl = parseCliBaseUrl(args);
  const result = await runValidateAndHandoff({ baseUrl });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
