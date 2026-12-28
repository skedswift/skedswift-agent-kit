import { FIT_UNSUPPORTED_SLUGS, MAX_FIT_BYTES, SUPPORTED_PLATFORMS, TIKTOK_NEEDS, UNDER_CONSIDERATION } from '../constants.mjs';
import { safeFetch, validateBaseUrl } from '../http.mjs';

const SUPPORTED_SET = new Set(SUPPORTED_PLATFORMS);
const UNSUPPORTED_SET = new Set(FIT_UNSUPPORTED_SLUGS);
const TIKTOK_SET = new Set(TIKTOK_NEEDS);

function parseCsvList(raw) {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function assertUnique(arr, field) {
  if (new Set(arr).size !== arr.length) {
    throw new Error(`${field} must contain unique entries.`);
  }
}

/**
 * Build and strictly validate a POST /fit.json payload matching SkedSwift's fitInputSchema.
 * @param {{
 *   accounts: number | string,
 *   platforms?: string | string[],
 *   unsupported?: string | string[],
 *   tiktok?: string,
 *   youtubePerDay?: number | string,
 *   requiresSelfHosting?: boolean,
 *   requiresFreePlan?: boolean,
 * }} opts
 */
export function buildFitPayload(opts) {
  if (opts.accounts === undefined || opts.accounts === null || opts.accounts === '') {
    throw new Error('Missing required flag --accounts <n> (integer 1..1000).');
  }
  const accountsNum = Number(opts.accounts);
  if (!Number.isSafeInteger(accountsNum) || accountsNum < 1 || accountsNum > 1000) {
    throw new Error(`Invalid --accounts "${opts.accounts}". Expected an integer between 1 and 1000.`);
  }

  const platforms = Array.isArray(opts.platforms)
    ? opts.platforms.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
    : parseCsvList(opts.platforms);
  assertUnique(platforms, 'platforms');
  for (const p of platforms) {
    if (!SUPPORTED_SET.has(p)) {
      if (UNSUPPORTED_SET.has(p)) {
        throw new Error(`"${p}" is not supported by SkedSwift. Pass it with --unsupported ${p} instead of --platforms.`);
      }
      throw new Error(`Unknown platform "${p}". Supported platforms: ${SUPPORTED_PLATFORMS.join(', ')}.`);
    }
  }

  const unsupported = Array.isArray(opts.unsupported)
    ? opts.unsupported.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
    : parseCsvList(opts.unsupported);
  assertUnique(unsupported, 'unsupported_platforms');
  for (const u of unsupported) {
    if (!UNSUPPORTED_SET.has(u)) {
      throw new Error(`Unknown unsupported platform "${u}". Allowed values: ${FIT_UNSUPPORTED_SLUGS.join(', ')}.`);
    }
  }

  if (platforms.length === 0 && unsupported.length === 0) {
    throw new Error('Supply at least one platform via --platforms or --unsupported.');
  }

  const payload = {
    platforms,
    accounts: accountsNum,
  };
  if (unsupported.length > 0) {
    payload.unsupported_platforms = unsupported;
  }

  if (opts.tiktok !== undefined && opts.tiktok !== null && opts.tiktok !== '') {
    const tt = String(opts.tiktok).trim();
    if (!TIKTOK_SET.has(tt)) {
      throw new Error(`Invalid --tiktok value "${tt}". Allowed: ${TIKTOK_NEEDS.join(', ')}.`);
    }
    if (!platforms.includes('tiktok')) {
      throw new Error('--tiktok requires "tiktok" to be included in --platforms.');
    }
    payload.tiktok_needs = tt;
  }

  if (opts.youtubePerDay !== undefined && opts.youtubePerDay !== null && opts.youtubePerDay !== '') {
    const ytNum = Number(opts.youtubePerDay);
    if (!Number.isSafeInteger(ytNum) || ytNum < 0 || ytNum > 10000) {
      throw new Error(`Invalid --youtube-per-day "${opts.youtubePerDay}". Expected integer 0..10000.`);
    }
    if (ytNum > 0 && !platforms.includes('youtube')) {
      throw new Error('--youtube-per-day > 0 requires "youtube" to be included in --platforms.');
    }
    payload.youtube_uploads_per_day = ytNum;
  }

  if (opts.requiresSelfHosting === true) {
    payload.requires_self_hosting = true;
  }
  if (opts.requiresFreePlan === true) {
    payload.requires_free_plan = true;
  }

  const serialized = JSON.stringify(payload);
  const byteLen = Buffer.byteLength(serialized, 'utf8');
  if (byteLen > MAX_FIT_BYTES) {
    throw new Error(`Fit request exceeds ${MAX_FIT_BYTES} bytes (${byteLen} bytes).`);
  }
  return payload;
}

function buildStopRule(fitResp) {
  const stop = fitResp.verdict === 'not_yet' || fitResp.can_start_for_request !== true;
  const reasons = [];
  if (fitResp.purchase_status !== 'available') {
    reasons.push(`purchase_status is "${fitResp.purchase_status}"`);
  }
  if (fitResp.checkout_available !== true) {
    reasons.push('checkout_available is false');
  }
  if (fitResp.delivery_ready !== true) {
    reasons.push('delivery_ready is false');
  }
  if (Array.isArray(fitResp.checkout_blockers) && fitResp.checkout_blockers.length > 0) {
    reasons.push(`${fitResp.checkout_blockers.length} checkout blocker(s) active`);
  }
  if (fitResp.platforms && typeof fitResp.platforms === 'object') {
    for (const [name, p] of Object.entries(fitResp.platforms)) {
      if (p && p.status === 'not_yet') {
        reasons.push(`${name}: not_yet`);
      }
    }
  }
  if (stop && reasons.length === 0) {
    reasons.push('Request did not satisfy live launch conditions.');
  }
  return {
    stop,
    action: stop ? 'stop_before_checkout' : 'owner_review_handoff',
    reasons,
  };
}

function formatCents(cents) {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return 'n/a';
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

function formatFitText(result) {
  const { stop_rule: stopRule } = result;
  const lines = [
    `SkedSwift Fit Evaluation`,
    `verdict: ${result.verdict}`,
    `can_start_for_request: ${result.can_start_for_request}`,
    `purchase_status: ${result.purchase_status} | signup_available: ${result.signup_available} | checkout_available: ${result.checkout_available} | delivery_ready: ${result.delivery_ready}`,
    `evaluated_at: ${result.evaluated_at ?? 'n/a'}`,
    `competitor_prices_checked_at: ${result.competitor_prices_checked_at ?? result.checked_at ?? 'n/a'}`,
  ];
  if (result.selected_tier) {
    lines.push(`selected_tier: ${result.selected_tier}`);
  }
  lines.push('');
  lines.push(`STOP RULE: ${stopRule.stop ? 'STOP BEFORE CHECKOUT' : 'ELIGIBLE FOR OWNER REVIEW HANDOFF'}`);
  if (stopRule.reasons.length > 0) {
    for (const r of stopRule.reasons) lines.push(`  - ${r}`);
  }

  if (Array.isArray(result.checkout_blockers) && result.checkout_blockers.length > 0) {
    lines.push('');
    lines.push('Checkout blockers:');
    for (const b of result.checkout_blockers) {
      lines.push(`  - [${b.code}] ${b.message}`);
    }
  }

  lines.push('');
  lines.push('Platforms:');
  for (const [name, p] of Object.entries(result.platforms ?? {})) {
    lines.push(`  - ${name}: status=${p.status} mode=${p.mode_id ?? 'none'} mode_status=${p.mode_status} proof_date=${p.proof_date ?? 'none'} audience=${p.audience ?? 'none'} human_step=${p.requires_human_step}`);
    if (p.why) lines.push(`      ${p.why}`);
  }
  lines.push(`Under consideration (no connection/publishing path, no release dates): ${(result.under_consideration ?? UNDER_CONSIDERATION).join(', ')}`);

  const cmp = result.profile_comparison;
  lines.push('');
  if (cmp && cmp.in_range === false) {
    lines.push(`Dated price comparison (1-50 profile range): out of range (${cmp.skedswift?.note ?? `${cmp.accounts} profiles`})`);
  } else if (cmp && cmp.fresh === false && cmp.stale_message) {
    lines.push(`Dated price comparison: SUPPRESSED (${cmp.stale_message})`);
  } else if (cmp && cmp.fresh === true && Array.isArray(cmp.vendors) && cmp.vendors.length > 0) {
    lines.push(`Dated price comparison (${cmp.accounts} profiles, 1-50 range, checked ${cmp.checked_at}, review by ${cmp.review_by}):`);
    if (cmp.skedswift?.monthly_cents != null) {
      const tierLabel = cmp.skedswift.selected_tier ? `${cmp.skedswift.selected_tier}, ${cmp.skedswift.price_state}` : cmp.skedswift.price_state;
      lines.push(`  - SkedSwift (${tierLabel}): ${formatCents(cmp.skedswift.monthly_cents)}/mo (cap ${cmp.skedswift.max_accounts}, eligible=${cmp.skedswift.eligible})`);
    } else {
      lines.push(`  - SkedSwift: ${cmp.skedswift?.note ?? 'unavailable'} (cap ${cmp.skedswift?.max_accounts ?? 'n/a'}, eligible=${cmp.skedswift?.eligible ?? false})`);
    }
    for (const v of cmp.vendors) {
      let diffNote = 'comparison unavailable';
      if (v.difference_cents !== null && v.relation === 'more') {
        diffNote = `SkedSwift saves ${formatCents(v.difference_cents)}/mo`;
      } else if (v.difference_cents !== null && v.relation === 'less') {
        diffNote = `SkedSwift costs ${formatCents(Math.abs(v.difference_cents))}/mo more`;
      } else if (v.difference_cents === 0) {
        diffNote = 'same price';
      }
      const freeNote = v.free_tier_note ? ` [${v.free_tier_note}]` : '';
      lines.push(`  - ${v.name} (${v.tier}): ${formatCents(v.monthly_cents)}/mo — ${diffNote}${freeNote}`);
    }
  } else if (cmp) {
    lines.push(`Dated price comparison: unavailable (${cmp.skedswift?.note ?? 'out of range'})`);
  }

  if (result.storage_runway) {
    const sr = result.storage_runway;
    const totalGiB = Math.round(sr.total_bytes / 1073741824);
    lines.push('');
    lines.push(`Storage runway: ${totalGiB} GiB workspace (~${sr.illustrative_clip_count} illustrative 100 MiB clips, ${sr.retention_days}-day baseline retention)`);
    if (sr.note) lines.push(`  ${sr.note}`);
  }

  if (Array.isArray(result.owner_must_do) && result.owner_must_do.length > 0) {
    lines.push('');
    lines.push('Owner must do:');
    for (const item of result.owner_must_do) lines.push(`  - ${item}`);
  }

  if (Array.isArray(result.alternatives) && result.alternatives.length > 0) {
    lines.push('');
    lines.push('Alternatives:');
    for (const alt of result.alternatives) {
      lines.push(`  - ${alt.name}: ${alt.reason} (${alt.fresh ? `checked ${alt.checked_at}` : 'evidence stale'})`);
    }
  }

  return lines.join('\n');
}

/**
 * Call POST /fit.json with strict schema and zero credentials.
 * @param {Parameters<typeof buildFitPayload>[0] & { baseUrl?: string, json?: boolean }} opts
 */
export async function runFit(opts) {
  const baseUrl = validateBaseUrl(opts.baseUrl);
  const payload = buildFitPayload(opts);

  const res = await safeFetch(`${baseUrl}/fit.json`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = body?.error?.message ?? `POST /fit.json failed with HTTP ${res.status}.`;
    throw new Error(msg);
  }
  const stop_rule = buildStopRule(body);
  const data = {
    ...body,
    under_consideration: Array.isArray(body.under_consideration) ? body.under_consideration : [...UNDER_CONSIDERATION],
    stop_rule,
  };
  const text = opts.json ? JSON.stringify(data, null, 2) : formatFitText(data);
  return { exitCode: 0, data, text };
}
