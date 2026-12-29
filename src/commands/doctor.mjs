import { MODE_IDS } from '../constants.mjs';
import { safeFetch, validateBaseUrl } from '../http.mjs';

const REQUIRED_PLAN_FIELDS = [
  'purchase_status',
  'signup_available',
  'checkout_available',
  'delivery_ready',
  'configured_delivery_mode',
  'mode',
  'checkout_blockers',
  'mode_evidence',
];

function summarizeModeEvidence(rawMap) {
  const summary = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return summary;
  for (const id of MODE_IDS) {
    const rec = rawMap[id];
    if (!rec || typeof rec !== 'object') {
      summary[id] = { status: 'missing', proof_date: null, audience: null, requires_human_step: null, sellable: false, available_now: false, reason: 'missing_from_plan' };
      continue;
    }
    summary[id] = {
      status: rec.status ?? 'unknown',
      proof_date: rec.proof_date ?? null,
      expires_at: rec.expires_at ?? null,
      audience: rec.audience ?? null,
      requires_human_step: Boolean(rec.requires_human_step),
      sellable: Boolean(rec.sellable),
      available_now: Boolean(rec.available_now),
      reason: rec.reason ?? null,
    };
  }
  return summary;
}

function computeSafeNextStep(plan) {
  const blockers = Array.isArray(plan.checkout_blockers) ? plan.checkout_blockers : [];
  const purchaseOpen = plan.purchase_status === 'available'
    && plan.checkout_available === true
    && plan.delivery_ready === true
    && plan.mode === 'live'
    && blockers.length === 0
    && typeof plan.purchase_url === 'string'
    && plan.purchase_url.startsWith('https://');

  if (!purchaseOpen) {
    return {
      action: 'stop_before_checkout',
      open_checkout: false,
      summary: 'Stop before checkout. Run `skedswift fit`, `skedswift demo --fixture short-too-long`, or local `skedswift brief --file <week.json> --preview`.',
    };
  }
  if (plan.signup_available !== true) {
    return {
      action: 'sign_in_existing_owner',
      open_checkout: false,
      summary: 'New signups are full. Existing owners can sign in to manage billing.',
    };
  }
  return {
    action: 'owner_review_handoff',
    open_checkout: false,
    summary: 'Checkout is open. Send an Owner Approval Brief and let the signed-in owner explicitly open checkout themselves.',
  };
}

function formatDoctorText(data) {
  const lines = [
    `SkedSwift Doctor (${data.base_url})`,
    `checked_at: ${data.checked_at}`,
    `purchase_status: ${data.purchase_status}`,
    `signup_available: ${data.signup_available}`,
    `checkout_available: ${data.checkout_available}`,
    `delivery_ready: ${data.delivery_ready}`,
    `configured_delivery_mode: ${data.configured_delivery_mode}`,
    `mode: ${data.mode}`,
  ];
  if (data.price_usd !== null && data.price_usd !== undefined) {
    lines.push(`price: $${data.price_usd} USD / ${data.interval ?? 'month'} (${data.price_state ?? 'unknown'})`);
  }
  lines.push('');
  lines.push(`checkout_blockers (${data.checkout_blockers.length}):`);
  if (data.checkout_blockers.length === 0) {
    lines.push('  - none');
  } else {
    for (const b of data.checkout_blockers) {
      lines.push(`  - [${b.code}] ${b.message}${b.hint ? ` (${b.hint})` : ''}`);
    }
  }
  lines.push('');
  lines.push('Public API and MCP mode status. Restricted dashboard access requires owner confirmation.');
  lines.push('Instagram photos, TikTok Inbox drafts and YouTube uploads: ' + data.dashboard_access.documentation);
  lines.push('mode_evidence:');
  for (const id of MODE_IDS) {
    const m = data.mode_evidence[id];
    const proof = m?.proof_date ?? 'none';
    const extra = m?.reason ? ` reason=${m.reason}` : '';
    lines.push(`  - ${id}: status=${m?.status} sellable=${m?.sellable} available_now=${m?.available_now} audience=${m?.audience} human_step=${m?.requires_human_step} proof_date=${proof}${extra}`);
  }
  lines.push('');
  if (data.registry.ok) {
    lines.push(`mcp_registry: ${data.registry.name} v${data.registry.version} (${data.registry.schema ?? 'schema unknown'})`);
    for (const r of data.registry.remotes) {
      lines.push(`  - remote: ${r.type} -> ${r.url}`);
    }
  } else {
    lines.push(`mcp_registry: unavailable (${data.registry.error})`);
  }
  lines.push('');
  lines.push(`SAFE NEXT STEP [${data.safe_next_step.action}] (open_checkout=false):`);
  lines.push(`  ${data.safe_next_step.summary}`);
  return lines.join('\n');
}

/**
 * Inspect public SkedSwift readiness via GET /billing/plan and
 * GET /.well-known/mcp/server.json. Never sends credentials or opens checkout.
 * @param {{ baseUrl?: string, json?: boolean }} [opts]
 */
export async function runDoctor(opts = {}) {
  const baseUrl = validateBaseUrl(opts.baseUrl);
  const planUrl = `${baseUrl}/billing/plan`;
  const registryUrl = `${baseUrl}/.well-known/mcp/server.json`;

  const planRes = await safeFetch(planUrl, {
    method: 'GET',
    headers: { accept: 'application/json' },
  });
  if (!planRes.ok) {
    throw new Error(`GET /billing/plan failed with HTTP ${planRes.status}. Stop before checkout and retry later.`);
  }
  const planBody = await planRes.json();
  const plan = planBody && typeof planBody === 'object' ? planBody.plan : null;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new Error('Malformed GET /billing/plan response: missing "plan" object. Stop before checkout.');
  }
  const missing = REQUIRED_PLAN_FIELDS.filter((f) => !(f in plan));
  if (missing.length > 0) {
    throw new Error(`Malformed GET /billing/plan response: missing fields (${missing.join(', ')}). Stop before checkout.`);
  }

  let registry;
  try {
    const regRes = await safeFetch(registryUrl, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    if (!regRes.ok) {
      registry = { ok: false, error: `HTTP ${regRes.status}`, name: null, version: null, schema: null, remotes: [] };
    } else {
      const regBody = await regRes.json();
      registry = {
        ok: true,
        error: null,
        name: regBody.name ?? null,
        version: regBody.version ?? null,
        schema: regBody.$schema ?? null,
        remotes: Array.isArray(regBody.remotes)
          ? regBody.remotes.map((r) => ({ type: r.type, url: r.url }))
          : [],
      };
    }
  } catch (err) {
    registry = { ok: false, error: err instanceof Error ? err.message : String(err), name: null, version: null, schema: null, remotes: [] };
  }

  const data = {
    base_url: baseUrl,
    checked_at: new Date().toISOString(),
    credentials_sent: false,
    purchase_status: plan.purchase_status,
    signup_available: Boolean(plan.signup_available),
    checkout_available: Boolean(plan.checkout_available),
    delivery_ready: Boolean(plan.delivery_ready),
    configured_delivery_mode: plan.configured_delivery_mode,
    mode: plan.mode,
    price_usd: plan.price_usd ?? null,
    price_state: plan.price_state ?? null,
    interval: plan.interval ?? null,
    max_accounts: plan.max_accounts ?? null,
    checkout_blockers: Array.isArray(plan.checkout_blockers) ? plan.checkout_blockers : [],
    dashboard_access: {
      documentation: baseUrl + '/docs#capability-status',
      discovery: baseUrl + '/.well-known/mcp.json',
      agent_can_approve: false,
      grants_workspace_access: false,
    },
    mode_evidence: summarizeModeEvidence(plan.mode_evidence),
    registry,
    safe_next_step: computeSafeNextStep(plan),
  };

  const text = opts.json ? JSON.stringify(data, null, 2) : formatDoctorText(data);
  return { exitCode: 0, data, text };
}
