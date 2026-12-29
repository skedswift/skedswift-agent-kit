import { FIT_UNSUPPORTED_SLUGS, MAX_FIT_BYTES, FIT_PLATFORMS, TIKTOK_NEEDS, UNDER_CONSIDERATION } from '../constants.mjs';
import { safeFetch, validateBaseUrl } from '../http.mjs';

const SUPPORTED_SET = new Set(FIT_PLATFORMS);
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
      throw new Error(`Unknown platform "${p}". Supported platforms: ${FIT_PLATFORMS.join(', ')}.`);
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
  const reasons = [];
  if (fitResp.purchase_status !== 'available') {
    reasons.push(`purchase_status is "${fitResp.purchase_status}"`);
  }
  if (fitResp.checkout_available !== true) {
    reasons.push('checkout_available is false');
  }
  if (fitResp.signup_available !== true) reasons.push('signup_available is false');
  if (fitResp.delivery_ready !== true) {
    reasons.push('delivery_ready is false');
  }
  if (!Array.isArray(fitResp.checkout_blockers)) {
    reasons.push('Checkout status is incomplete.');
  } else if (fitResp.checkout_blockers.length > 0) {
    reasons.push(`${fitResp.checkout_blockers.length} checkout blocker(s) active`);
  }
  if (fitResp.platforms && typeof fitResp.platforms === 'object') {
    for (const [name, p] of Object.entries(fitResp.platforms)) {
      if (p && p.status === 'not_yet') {
        reasons.push(`${name}: not_yet`);
      }
    }
  }
  const stop = reasons.length > 0 || !['fit', 'limited', 'manual_step'].includes(fitResp.verdict)
    || fitResp.can_start_for_request !== true;
  if (stop && reasons.length === 0) {
    reasons.push('Request did not satisfy live launch conditions.');
  }
  return {
    stop,
    action: stop ? 'stop_before_checkout' : 'owner_review_handoff',
    reasons,
  };
}

// Show only the fields needed for one decision. Never follow a URL from a fit response.
function ownerView(body, payload, baseUrl, stopRule) {
  const rec = body.owner_recommendation;
  const expected = {
    instagram: 'instagram.reel', youtube: 'youtube.short', facebook: 'facebook.reel', linkedin: 'linkedin.text',
    tiktok: (payload.tiktok_needs ?? 'inbox_draft') === 'inbox_draft' ? 'tiktok.video.inbox' : 'tiktok.video.direct',
  };
  const ids = payload.platforms.map(p => expected[p]);
  const guard = { requires_owner_approval: true, payment_authorized: false };
  const fallback = {
    action: 'recheck', summary: 'SkedSwift could not verify a recommendation for this request. Hold off on payment and check access again later.',
    next_label: null, next_url: null, mode_ids: [], ...guard,
  };
  const waitlist = baseUrl + '/pricing#early-access';
  // Older deployments can explicitly advertise a waitlist without an owner recommendation.
  if (rec === undefined && body.verdict === 'not_yet' && body.can_start_for_request === false
    && body.purchase_status === 'closed' && body.waitlist?.enabled === true && body.waitlist.url === waitlist
    && !payload.requires_free_plan && !payload.requires_self_hosting && payload.tiktok_needs !== 'public_auto_post') {
    return {
      action: 'join_waitlist', summary: 'SkedSwift checkout is closed. You can request email updates without paying.',
      next_label: 'Get access updates', next_url: waitlist, mode_ids: [], ...guard,
    };
  }
  const paths = new Map([
    ['review_plan', ['/pricing']],
    ['join_waitlist', ['/pricing#early-access']],
    ['compare_alternatives', ['/vs/buffer', '/vs/postiz', '/vs/zernio']],
    ['recheck', ['/pricing#platform-access']],
  ]);
  const plain = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 1500
    && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|:\/\/|www\./u.test(s);
  if (!rec || rec.payment_authorized !== false || rec.requires_owner_approval !== true
    || !plain(rec.summary) || !plain(rec.next_label)
    || !paths.get(rec.action)?.some(path => rec.next_url === baseUrl + path)
    || !Array.isArray(rec.mode_ids) || rec.mode_ids.length !== ids.length
    || !ids.every(id => rec.mode_ids.includes(id))
    || body.profile_comparison?.accounts !== payload.accounts) return fallback;

  if (rec.action === 'review_plan') {
    const price = body.profile_comparison.skedswift;
    if (stopRule.stop || !ids.length || payload.unsupported_platforms?.length || payload.requires_free_plan
      || payload.requires_self_hosting || payload.tiktok_needs === 'public_auto_post'
      || !price?.eligible || price.price_state !== 'live' || !(price.monthly_cents > 0)
      || !(price.max_accounts >= payload.accounts)) return fallback;
    for (const platform of payload.platforms) {
      const p = body.platforms?.[platform];
      const proof = p?.modes?.[expected[platform]];
      if (p?.mode_id !== expected[platform] || !['fit', 'limited', 'manual_step'].includes(p.status)
        || proof?.status !== 'proven' || proof.sellable !== true || proof.available_now !== true
        || !proof.proof_date || p.audience !== proof.audience
        || (platform === 'tiktok' && proof.requires_human_step !== true)
        || (payload.tiktok_needs === 'public_direct' && platform === 'tiktok' && p.audience !== 'public')) return fallback;
    }
  } else if (body.can_start_for_request !== false || body.verdict !== 'not_yet') {
    return fallback;
  }
  if (rec.action === 'join_waitlist' && (body.waitlist?.enabled !== true || body.waitlist.url !== waitlist)) return fallback;
  return { action: rec.action, summary: rec.summary, next_label: rec.next_label, next_url: rec.next_url, mode_ids: ids, ...guard };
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
 * @param {Parameters<typeof buildFitPayload>[0] & { baseUrl?: string, json?: boolean, owner?: boolean }} opts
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
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Fit response unavailable. Stop before checkout.');
  const stop_rule = buildStopRule(body);
  if (opts.owner) {
    const rec = ownerView(body, payload, baseUrl, stop_rule);
    const canReview = rec.action === 'review_plan';
    const data = {
      owner_recommendation: rec,
      can_start_for_request: canReview,
      stop_rule: { stop: !canReview, action: canReview ? 'owner_review_handoff' : 'stop_before_checkout' },
    };
    const text = opts.json ? JSON.stringify(data, null, 2)
      : [rec.summary, rec.next_url && `${rec.next_label}  ${rec.next_url}`].filter(Boolean).join('\n');
    return { exitCode: 0, data, text };
  }
  const data = {
    ...body,
    under_consideration: Array.isArray(body.under_consideration) ? body.under_consideration : [...UNDER_CONSIDERATION],
    stop_rule,
  };
  const text = opts.json ? JSON.stringify(data, null, 2) : formatFitText(data);
  return { exitCode: 0, data, text };
}
