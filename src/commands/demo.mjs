import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../constants.mjs';
import { parseRetryAfterSeconds, safeFetch, validateBaseUrl } from '../http.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(HERE, '..', '..', 'fixtures');

async function loadJsonFixture(filename) {
  const raw = await readFile(join(FIXTURES_DIR, filename), 'utf8');
  return JSON.parse(raw);
}

function parseRpcResponse(rawText, contentType) {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (contentType && contentType.includes('text/event-stream')) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length === 0) return null;
    return JSON.parse(dataLines[dataLines.length - 1]);
  }
  return JSON.parse(trimmed);
}

function unwrapToolContent(rpcResult) {
  if (!rpcResult || typeof rpcResult !== 'object') return null;
  if (rpcResult.result?.structuredContent) return rpcResult.result.structuredContent;
  const firstText = rpcResult.result?.content?.[0]?.text;
  if (typeof firstText === 'string') {
    try {
      return JSON.parse(firstText);
    } catch {
      return { raw_text: firstText };
    }
  }
  return rpcResult.result ?? rpcResult.error ?? null;
}

function buildSteps(fixture) {
  return [
    {
      step: 1,
      label: 'initialize',
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
        },
      },
      isNotification: false,
    },
    {
      step: 2,
      label: 'notifications/initialized',
      payload: {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      },
      isNotification: true,
    },
    {
      step: 3,
      label: 'list_accounts',
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'list_accounts', arguments: {} },
      },
      isNotification: false,
    },
    {
      step: 4,
      label: 'list_media',
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_media', arguments: {} },
      },
      isNotification: false,
    },
    {
      step: 5,
      label: 'validate_post_190s_error',
      payload: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'validate_post', arguments: fixture.invalid_validate_post_args },
      },
      isNotification: false,
    },
    {
      step: 6,
      label: 'validate_post_42s_fix',
      payload: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'validate_post', arguments: fixture.fixed_validate_post_args },
      },
      isNotification: false,
    },
    {
      step: 7,
      label: 'get_top_posts',
      payload: {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'get_top_posts', arguments: fixture.top_posts_args },
      },
      isNotification: false,
    },
  ];
}

function summarizeStep(label, payload) {
  if (!payload || typeof payload !== 'object') return 'ok';
  if (label === 'initialize') return `server=${payload.serverInfo?.name ?? 'unknown'}`;
  if (label === 'notifications/initialized') return 'notification accepted';
  if (label === 'list_accounts') {
    const ids = (payload.accounts ?? []).map((a) => a.id).join(', ');
    return `accounts=[${ids}]`;
  }
  if (label === 'list_media') {
    const ids = (payload.media ?? []).map((m) => m.id).join(', ');
    return `media=[${ids}]`;
  }
  if (label === 'validate_post_190s_error') {
    const errCodes = (payload.errors ?? []).map((e) => e.code).join(', ');
    return `valid=${payload.valid} ready_to_schedule=${payload.ready_to_schedule} errors=[${errCodes}]`;
  }
  if (label === 'validate_post_42s_fix') {
    const warnCodes = (payload.warnings ?? []).map((w) => w.code).join(', ');
    return `valid=${payload.valid} ready_to_schedule=${payload.ready_to_schedule} warnings=[${warnCodes}]`;
  }
  if (label === 'get_top_posts') {
    const top = payload.posts?.[0];
    return top ? `count=${payload.posts.length} top=${top.post_id} (${top.metrics?.views ?? 0} views)` : 'count=0';
  }
  return 'ok';
}

function formatDemoText(data) {
  const lines = [
    `SkedSwift Public MCP Demo — fixture "${data.fixture}"`,
    `mode: ${data.mode} | demo: ${data.demo} | published: ${data.published} | simulated: ${data.simulated}`,
    `endpoint: ${data.endpoint ?? 'none (offline fixture)'}`,
  ];
  if (data.rate_limited) {
    lines.push(`NOTICE: Rate limited (HTTP ${data.http_status}, Retry-After: ${data.retry_after_seconds}s). Showing labeled offline fallback transcript.`);
  } else if (data.mode === 'offline') {
    lines.push('NOTICE: Offline simulated fixture transcript. Zero network requests performed.');
  }
  lines.push('');
  for (const s of data.steps) {
    lines.push(`  ${s.step}. ${s.label}: ${summarizeStep(s.label, s.response)}`);
  }
  lines.push('');
  lines.push('Synthetic demo only. No credentials sent, no workspace accessed, nothing scheduled or published.');
  return lines.join('\n');
}

function buildOfflineTranscript(expected, mode, extra = {}) {
  return {
    fixture: expected.fixture,
    mode,
    demo: true,
    published: false,
    simulated: true,
    credentials_sent: false,
    endpoint: null,
    rate_limited: false,
    retry_after_seconds: null,
    http_status: null,
    steps: expected.steps,
    notice: expected.notice,
    ...extra,
  };
}

/**
 * Drive the 7-step read-only JSON-RPC 2.0 rehearsal against POST /mcp/demo,
 * honoring Retry-After and providing a clearly labeled --offline transcript.
 * @param {{ fixture?: string, baseUrl?: string, offline?: boolean, json?: boolean, maxRetryWaitSec?: number }} [opts]
 */
export async function runDemo(opts = {}) {
  const fixtureName = opts.fixture ?? 'short-too-long';
  if (fixtureName !== 'short-too-long') {
    throw new Error(`Unknown fixture "${fixtureName}". Available fixtures: short-too-long.`);
  }
  const expected = await loadJsonFixture('expected-demo-output.json');

  if (opts.offline === true) {
    const data = buildOfflineTranscript(expected, 'offline');
    const text = opts.json ? JSON.stringify(data, null, 2) : formatDemoText(data);
    return { exitCode: 0, data, text };
  }

  const baseUrl = validateBaseUrl(opts.baseUrl);
  const endpoint = `${baseUrl}/mcp/demo`;
  const fixture = await loadJsonFixture('short-too-long.json');
  const maxRetryWaitSec = opts.maxRetryWaitSec ?? 2;
  const planSteps = buildSteps(fixture);
  const completedSteps = [];

  for (const def of planSteps) {
    let attempt = 0;
    while (true) {
      attempt += 1;
      const res = await safeFetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(def.payload),
      });

      if (res.status === 429 || res.status === 503) {
        const retryAfter = parseRetryAfterSeconds(res.headers.get('retry-after'));
        if (attempt === 1 && retryAfter <= maxRetryWaitSec) {
          await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
          continue;
        }
        const data = buildOfflineTranscript(expected, 'offline_fallback_after_429', {
          endpoint,
          rate_limited: true,
          retry_after_seconds: retryAfter,
          http_status: res.status,
        });
        const text = opts.json ? JSON.stringify(data, null, 2) : formatDemoText(data);
        return { exitCode: 0, data, text };
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw new Error(`Demo step ${def.step} (${def.label}) failed with HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
      }

      if (def.isNotification) {
        completedSteps.push({
          step: def.step,
          label: def.label,
          http_status: res.status,
          response: { accepted: true },
        });
        break;
      }

      const rawText = await res.text();
      const rpc = parseRpcResponse(rawText, res.headers.get('content-type') ?? '');
      if (!rpc) {
        throw new Error(`Demo step ${def.step} (${def.label}) returned an empty JSON-RPC response.`);
      }
      if (rpc.error) {
        throw new Error(`Demo step ${def.step} (${def.label}) returned JSON-RPC error ${rpc.error.code}: ${rpc.error.message}`);
      }
      const response = def.label === 'initialize' ? rpc.result : unwrapToolContent(rpc);
      completedSteps.push({
        step: def.step,
        label: def.label,
        http_status: res.status,
        response,
      });
      break;
    }
  }

  const data = {
    fixture: fixtureName,
    mode: 'live_demo_endpoint',
    demo: true,
    published: false,
    simulated: true,
    credentials_sent: false,
    endpoint,
    rate_limited: false,
    retry_after_seconds: null,
    http_status: null,
    steps: completedSteps,
    notice: 'Synthetic demonstration data only. No live workspace, credentials, or publishing.',
  };
  const text = opts.json ? JSON.stringify(data, null, 2) : formatDemoText(data);
  return { exitCode: 0, data, text };
}
