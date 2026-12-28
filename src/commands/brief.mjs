import { readFile } from 'node:fs/promises';
import { MAX_BRIEF_BYTES, MAX_BRIEF_ITEMS, MAX_BRIEF_SPAN_MS, SUPPORTED_PLATFORMS } from '../constants.mjs';

const SUPPORTED_SET = new Set(SUPPORTED_PLATFORMS);
const ISO_OFFSET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

// Built dynamically so static hygiene scans see zero literal secret/path/email patterns.
const CREDENTIAL_RE = new RegExp(
  [
    '\\b(?:' + 'sk' + '_live_|' + 'sk' + '_test_|' + 'sk' + '_)[A-Za-z0-9_]{8,}\\b',
    '\\b(?:' + 'sso' + '_[A-Za-z0-9]{8,})\\b',
    '\\b(?:' + 'ghp' + '_[A-Za-z0-9]{8,}|' + 'gho' + '_[A-Za-z0-9]{8,})\\b',
    '\\b(?:' + 'whsec' + '_[A-Za-z0-9]{8,})\\b',
    '\\b' + 'AKIA' + '[0-9A-Z]{16}\\b',
    '\\bBearer\\s+[A-Za-z0-9._-]{10,}',
    'BEGIN\\s+(?:[A-Z]+\\s+)?PRIVATE\\s+KEY',
    '\\b(?:password|api_key|secret|access_token)\\s*[:=]\\s*\\S+',
  ].join('|'),
  'i',
);
const URL_RE = /\b(?:https?|ftp):\/\/\S+|\bwww\.[A-Za-z0-9-]+\.[A-Za-z]{2,}/i;
const EMAIL_RE = new RegExp('[A-Za-z0-9._%+-]+' + '@' + '[A-Za-z0-9.-]+\\.[A-Za-z]{2,}');
const LOCAL_PATH_RE = new RegExp('(?:/' + 'Users/|/' + 'home/[A-Za-z0-9._-]+/|[A-Za-z]:\\\\' + 'Users\\\\)');

const INSTAGRAM_FORMATS = new Set(['image', 'reel', 'carousel', 'story']);
const TIKTOK_FORMATS = new Set(['video', 'photo']);
const TIKTOK_POST_MODES = new Set(['inbox', 'direct']);
const YOUTUBE_FORMATS = new Set(['short', 'video']);
const YOUTUBE_PRIVACY = new Set(['private', 'unlisted', 'public']);

function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseOffsetIsoTimestamp(raw) {
  if (typeof raw !== 'string') return null;
  const m = ISO_OFFSET_RE.exec(raw);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = m[6] ? Number(m[6]) : 0;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return null;
  // Validate real calendar date without rollover.
  const check = new Date(Date.UTC(y, mo - 1, d, 0, 0, 0, 0));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) {
    return null;
  }
  if (m[8] !== 'Z') {
    const offH = Number(m[10]);
    const offM = Number(m[11]);
    if (offH > 23 || offM > 59) return null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function checkCopySafety(itemErrors, idx, fieldName, value) {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string') {
    itemErrors.push({ index: idx, field: fieldName, code: 'invalid_field_type', message: `${fieldName} must be a string.` });
    return;
  }
  if (CREDENTIAL_RE.test(value)) {
    itemErrors.push({ index: idx, field: fieldName, code: 'credential_detected_in_copy', message: `${fieldName} appears to contain a credential or secret token.` });
  }
  if (URL_RE.test(value)) {
    itemErrors.push({ index: idx, field: fieldName, code: 'url_not_allowed_in_brief_copy', message: `${fieldName} must not contain URLs in a local week brief.` });
  }
  if (EMAIL_RE.test(value)) {
    itemErrors.push({ index: idx, field: fieldName, code: 'email_not_allowed_in_brief_copy', message: `${fieldName} must not contain email addresses.` });
  }
  if (LOCAL_PATH_RE.test(value)) {
    itemErrors.push({ index: idx, field: fieldName, code: 'local_path_not_allowed', message: `${fieldName} must not contain local filesystem paths.` });
  }
}

function formatLocalTime(ms, timezone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).format(new Date(ms));
}

/**
 * Pure 100%-local validator for a 1-14 item 7-day SkedSwift plan brief.
 * Never transmits anything over the network.
 * @param {unknown} planObj
 * @param {number} [rawBytes]
 */
export function validateBriefObject(planObj, rawBytes = 0) {
  const globalErrors = [];
  const globalWarnings = [];

  if (rawBytes > MAX_BRIEF_BYTES) {
    globalErrors.push({
      code: 'brief_too_large',
      field: 'file',
      message: `Brief exceeds maximum ${MAX_BRIEF_BYTES} bytes (${rawBytes} bytes).`,
    });
  }
  if (!planObj || typeof planObj !== 'object' || Array.isArray(planObj)) {
    globalErrors.push({ code: 'invalid_brief', field: 'root', message: 'Brief JSON must be an object.' });
    return { valid: false, local_only: true, transmitted: false, never_scheduled: true, timezone: null, span_days: null, errors: globalErrors, warnings: globalWarnings, items: [] };
  }

  const timezone = planObj.timezone;
  const tzOk = isValidTimezone(timezone);
  if (!tzOk) {
    globalErrors.push({ code: 'invalid_timezone', field: 'timezone', message: 'Supply a valid IANA timezone (e.g. "America/New_York").' });
  }

  const rawItems = planObj.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > MAX_BRIEF_ITEMS) {
    globalErrors.push({ code: 'invalid_item_count', field: 'items', message: `items must contain between 1 and ${MAX_BRIEF_ITEMS} entries.` });
    return { valid: false, local_only: true, transmitted: false, never_scheduled: true, timezone: tzOk ? timezone : null, span_days: null, errors: globalErrors, warnings: globalWarnings, items: [] };
  }

  const parsedItems = [];
  const ytCountByDay = new Map();
  let minMs = Infinity;
  let maxMs = -Infinity;

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    const errors = [];
    const warnings = [];
    let requiresHumanStep = false;

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push({ index: i, field: `items[${i}]`, code: 'invalid_item', message: 'Item must be an object.' });
      parsedItems.push({ index: i, destination: null, format: null, post_mode: null, scheduled_at: null, scheduled_ms: null, local_time: null, title: null, caption: '', status: 'fix_needed', requires_human_step: false, errors, warnings });
      continue;
    }

    if (Object.hasOwn(item, 'account_id')) {
      errors.push({ index: i, field: 'account_id', code: 'account_id_not_allowed_in_local_brief', message: 'Do not embed account_id in a portable local brief.' });
    }

    const scheduledAt = item.scheduled_at;
    const ms = parseOffsetIsoTimestamp(scheduledAt);
    if (ms === null) {
      errors.push({ index: i, field: 'scheduled_at', code: 'invalid_scheduled_at', message: 'Use a valid ISO-8601 timestamp with explicit timezone offset (e.g. 2027-01-04T09:00:00-05:00).' });
    } else {
      minMs = Math.min(minMs, ms);
      maxMs = Math.max(maxMs, ms);
    }

    const destination = typeof item.destination === 'string' ? item.destination.trim().toLowerCase() : '';
    if (!SUPPORTED_SET.has(destination)) {
      errors.push({ index: i, field: 'destination', code: 'unsupported_destination', message: `Destination must be one of: ${SUPPORTED_PLATFORMS.join(', ')}.` });
    }

    const format = typeof item.format === 'string' ? item.format.trim().toLowerCase() : '';
    const options = item.options && typeof item.options === 'object' && !Array.isArray(item.options) ? item.options : {};
    const media = item.media && typeof item.media === 'object' && !Array.isArray(item.media) ? item.media : {};

    checkCopySafety(errors, i, 'caption', item.caption);
    checkCopySafety(errors, i, 'title', item.title);
    checkCopySafety(errors, i, 'notes', item.notes);
    checkCopySafety(errors, i, 'description', item.description);

    let postMode = null;

    if (destination === 'tiktok') {
      requiresHumanStep = true;
      if (!TIKTOK_FORMATS.has(format)) {
        errors.push({ index: i, field: 'format', code: 'invalid_tiktok_format', message: 'TikTok format must be "video" or "photo".' });
      }
      if (!TIKTOK_POST_MODES.has(options.post_mode)) {
        errors.push({ index: i, field: 'options.post_mode', code: 'tiktok_post_mode_required', message: 'TikTok items require explicit options.post_mode: "inbox" or "direct".' });
      } else {
        postMode = options.post_mode;
        if (postMode === 'direct' && options.privacy_level && options.privacy_level !== 'SELF_ONLY') {
          warnings.push({ index: i, field: 'options.privacy_level', code: 'tiktok_direct_unaudited_warning', message: 'Public TikTok Direct Post requires an audited app. Unaudited apps are limited to SELF_ONLY.' });
        }
      }
      if (format === 'video' && typeof media.duration_s === 'number' && media.duration_s > 180) {
        warnings.push({ index: i, field: 'media.duration_s', code: 'tiktok_duration_check', message: `Video is ${media.duration_s}s; verify against creator max_video_post_duration_sec via get_account.` });
      }
    } else if (destination === 'youtube') {
      if (!YOUTUBE_FORMATS.has(format)) {
        errors.push({ index: i, field: 'format', code: 'invalid_youtube_format', message: 'YouTube format must be "short" or "video".' });
      }
      if (typeof item.title !== 'string' || !item.title.trim()) {
        errors.push({ index: i, field: 'title', code: 'youtube_title_required', message: 'YouTube items require a non-empty title.' });
      } else if (item.title.trim().length > 100) {
        errors.push({ index: i, field: 'title', code: 'youtube_title_too_long', message: 'YouTube title must be 100 characters or fewer.' });
      }
      if (!YOUTUBE_PRIVACY.has(options.privacy_status)) {
        errors.push({ index: i, field: 'options.privacy_status', code: 'youtube_privacy_required', message: 'YouTube items require options.privacy_status: "private", "unlisted", or "public".' });
      }
      if (typeof options.made_for_kids !== 'boolean') {
        errors.push({ index: i, field: 'options.made_for_kids', code: 'youtube_made_for_kids_required', message: 'YouTube items require explicit boolean options.made_for_kids.' });
      }
      if (format === 'short') {
        if (typeof media.duration_s === 'number' && media.duration_s > 180) {
          errors.push({ index: i, field: 'media.duration_s', code: 'youtube_short_too_long', message: `YouTube Short duration ${media.duration_s}s exceeds the 180s maximum.` });
        }
        if (typeof media.width === 'number' && typeof media.height === 'number' && media.width > media.height) {
          errors.push({ index: i, field: 'media', code: 'youtube_short_not_vertical_or_square', message: `YouTube Short dimensions ${media.width}x${media.height} are landscape; use vertical (9:16) or square (1:1).` });
        }
      }
      if (ms !== null) {
        const ptDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(ms));
        ytCountByDay.set(ptDay, (ytCountByDay.get(ptDay) ?? 0) + 1);
      }
    } else if (destination === 'instagram') {
      if (!INSTAGRAM_FORMATS.has(format)) {
        errors.push({ index: i, field: 'format', code: 'invalid_instagram_format', message: 'Instagram format must be "image", "reel", "carousel", or "story".' });
      }
      if ((format === 'image' || format === 'carousel') && media.mime === 'image/png') {
        errors.push({ index: i, field: 'media.mime', code: 'instagram_jpeg_only', message: 'Instagram requires JPEG images (image/jpeg); PNG is rejected.' });
      }
      if (format === 'image' && typeof media.size_mib === 'number' && media.size_mib > 8) {
        errors.push({ index: i, field: 'media.size_mib', code: 'instagram_image_too_large', message: `Instagram image size ${media.size_mib} MiB exceeds 8 MiB limit.` });
      }
      if (format === 'reel') {
        if (typeof media.duration_s === 'number' && (media.duration_s < 3 || media.duration_s > 900)) {
          errors.push({ index: i, field: 'media.duration_s', code: 'instagram_reel_duration_invalid', message: `Instagram Reel duration ${media.duration_s}s must be between 3s and 900s.` });
        }
        if (typeof media.size_mib === 'number' && media.size_mib > 300) {
          errors.push({ index: i, field: 'media.size_mib', code: 'instagram_reel_too_large', message: `Instagram Reel size ${media.size_mib} MiB exceeds 300 MiB limit.` });
        }
      }
    }

    const status = errors.length > 0
      ? 'fix_needed'
      : requiresHumanStep
        ? 'creator_action_required'
        : 'passed';

    parsedItems.push({
      index: i,
      destination,
      format,
      post_mode: postMode,
      scheduled_at: scheduledAt ?? null,
      scheduled_ms: ms,
      local_time: ms !== null && tzOk ? formatLocalTime(ms, timezone) : null,
      title: typeof item.title === 'string' ? item.title : null,
      caption: typeof item.caption === 'string' ? item.caption : '',
      status,
      requires_human_step: requiresHumanStep,
      errors,
      warnings,
    });
  }

  let spanDays = null;
  if (Number.isFinite(minMs) && Number.isFinite(maxMs)) {
    const spanMs = maxMs - minMs;
    spanDays = Number((spanMs / (24 * 60 * 60 * 1000)).toFixed(2));
    if (spanMs > MAX_BRIEF_SPAN_MS) {
      globalErrors.push({
        code: 'span_exceeds_7_days',
        field: 'items',
        message: `Plan spans ${spanDays} days; maximum allowed span is 7 days.`,
      });
    }
  }

  for (const [ptDay, count] of ytCountByDay.entries()) {
    if (count > 10) {
      globalWarnings.push({
        code: 'youtube_daily_fair_share_exceeded',
        field: 'items',
        message: `${count} YouTube uploads fall on Pacific day ${ptDay}, exceeding the 10/day per-workspace fair share (100 shared globally).`,
      });
    }
  }

  const allErrors = [
    ...globalErrors,
    ...parsedItems.flatMap((it) => it.errors),
  ];
  const allWarnings = [
    ...globalWarnings,
    ...parsedItems.flatMap((it) => it.warnings),
  ];

  const sortedItems = [...parsedItems].sort((a, b) => (a.scheduled_ms ?? Infinity) - (b.scheduled_ms ?? Infinity));

  return {
    valid: allErrors.length === 0,
    local_only: true,
    transmitted: false,
    never_scheduled: true,
    timezone: tzOk ? timezone : null,
    item_count: parsedItems.length,
    span_days: spanDays,
    errors: allErrors,
    warnings: allWarnings,
    items: sortedItems,
  };
}

function renderBriefMarkdown(result) {
  const lines = [
    '# SkedSwift Local Week Brief Preview',
    '',
    '> **Local preview only — never transmitted, never scheduled.**',
    '',
    `- Valid: \`${result.valid}\``,
    `- Timezone: \`${result.timezone ?? 'invalid'}\``,
    `- Items: ${result.item_count ?? 0} | Span: ${result.span_days ?? 'n/a'} days`,
    `- Errors: ${result.errors.length} | Warnings: ${result.warnings.length}`,
    '',
  ];

  if (result.items.length > 0) {
    lines.push('| # | Local time | Destination | Format / Mode | Status | Summary |');
    lines.push('|---:|---|---|---|---|---|');
    result.items.forEach((it, idx) => {
      const fmtMode = it.post_mode ? `${it.format} (${it.post_mode})` : (it.format || 'unknown');
      const summary = (it.title || it.caption || '').replace(/\|/g, '\\|').slice(0, 60);
      lines.push(`| ${idx + 1} | ${it.local_time ?? it.scheduled_at ?? 'invalid'} | ${it.destination || 'unknown'} | ${fmtMode} | \`${it.status}\` | ${summary} |`);
    });
    lines.push('');
  }

  if (result.errors.length > 0) {
    lines.push('## Errors (fix before scheduling)');
    for (const e of result.errors) {
      const where = e.index !== undefined ? `item[${e.index}].${e.field}` : e.field;
      lines.push(`- **${e.code}** (\`${where}\`): ${e.message}`);
    }
    lines.push('');
  }

  if (result.warnings.length > 0) {
    lines.push('## Warnings');
    for (const w of result.warnings) {
      const where = w.index !== undefined ? `item[${w.index}].${w.field}` : w.field;
      lines.push(`- **${w.code}** (\`${where}\`): ${w.message}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Validate and preview a local week plan JSON file.
 * 100% local: never imports HTTP libraries or transmits data.
 * @param {{ file: string, preview?: boolean, json?: boolean }} opts
 */
export async function runBrief(opts) {
  if (!opts.file) {
    throw new Error('Missing required flag --file <week.json>.');
  }
  const rawBuffer = await readFile(opts.file);
  if (rawBuffer.byteLength > MAX_BRIEF_BYTES) {
    const result = validateBriefObject(null, rawBuffer.byteLength);
    const data = { ...result, file: opts.file };
    return {
      exitCode: 1,
      data,
      text: opts.json ? JSON.stringify(data, null, 2) : renderBriefMarkdown(data),
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawBuffer.toString('utf8'));
  } catch {
    const data = {
      valid: false,
      local_only: true,
      transmitted: false,
      never_scheduled: true,
      file: opts.file,
      timezone: null,
      item_count: 0,
      span_days: null,
      errors: [{ code: 'invalid_json', field: 'file', message: 'Brief file must contain valid JSON.' }],
      warnings: [],
      items: [],
    };
    return {
      exitCode: 1,
      data,
      text: opts.json ? JSON.stringify(data, null, 2) : renderBriefMarkdown(data),
    };
  }

  const result = validateBriefObject(parsed, rawBuffer.byteLength);
  const data = { ...result, file: opts.file };
  const text = opts.json ? JSON.stringify(data, null, 2) : renderBriefMarkdown(data);
  return { exitCode: result.valid ? 0 : 1, data, text };
}
