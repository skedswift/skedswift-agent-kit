import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCli } from '../src/cli.mjs';

const site = 'https://skedswift.com';
const waitlist = site + '/pricing#early-access';
const args = ['fit', '--owner', '--accounts', '2', '--platforms', 'tiktok', '--tiktok', 'inbox_draft'];
const id = 'tiktok.video.inbox';
const pending = {
  verdict: 'not_yet', can_start_for_request: false, purchase_status: 'closed', checkout_available: false,
  signup_available: true, delivery_ready: false, checkout_blockers: [{ code: 'closed' }],
  profile_comparison: { accounts: 2 }, waitlist: { enabled: true, url: waitlist },
  owner_recommendation: {
    action: 'join_waitlist', summary: 'Subscriptions are closed. You can request updates.',
    next_url: waitlist, next_label: 'Get access updates', mode_ids: [id],
    requires_owner_approval: true, payment_authorized: false,
  },
};
const proof = {
  status: 'proven', sellable: true, available_now: true, audience: 'inbox_draft',
  proof_date: '2026-12-27', requires_human_step: true,
};
const ready = {
  verdict: 'manual_step', can_start_for_request: true, purchase_status: 'available',
  signup_available: true, checkout_available: true, delivery_ready: true, checkout_blockers: [],
  profile_comparison: { accounts: 2, skedswift: { eligible: true, price_state: 'live', monthly_cents: 1500, max_accounts: 15 } },
  platforms: { tiktok: { mode_id: id, status: 'manual_step', audience: 'inbox_draft', modes: { [id]: proof } } },
  owner_recommendation: {
    ...pending.owner_recommendation, action: 'review_plan', next_url: site + '/pricing',
    summary: 'Review monthly billing and finish each draft in TikTok.', next_label: 'Review Creator',
  },
};

async function check(body, json = true) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, opts) => {
    calls++;
    assert.equal(url, site + '/fit.json');
    assert.equal(opts.method, 'POST');
    assert.equal(opts.headers.has('authorization'), false);
    assert.equal(opts.headers.has('cookie'), false);
    assert.deepEqual(JSON.parse(opts.body), { accounts: 2, platforms: ['tiktok'], tiktok_needs: 'inbox_draft' });
    return Response.json(body);
  };
  try {
    const out = await runCli(json ? [...args, '--json'] : args);
    assert.equal(calls, 1);
    assert.equal(out.exitCode, 0, out.stderr);
    return json ? JSON.parse(out.stdout) : out.stdout;
  } finally {
    globalThis.fetch = original;
  }
}

test('one anonymous fit request returns a short answer with a single consent link', async () => {
  const out = await check(pending, false);
  assert.equal(out, pending.owner_recommendation.summary + '\nGet access updates  ' + waitlist + '\n');
  const data = await check(pending);
  assert.deepEqual(data.owner_recommendation, pending.owner_recommendation);
  assert.equal(data.stop_rule.stop, true);
  assert.equal((await runCli(['doctor', '--owner'])).exitCode, 1);
});
test('a matching live offer only permits owner review', async () => {
  const data = await check(ready);
  assert.equal(data.stop_rule.action, 'owner_review_handoff');
  assert.equal(data.owner_recommendation.payment_authorized, false);
  assert.equal(data.owner_recommendation.next_url, site + '/pricing');
});
test('legacy closed servers may advertise their own opt-in form but never a payment path', async () => {
  for (const [body, expected] of [[pending, 'join_waitlist'], [ready, 'recheck']]) {
    const data = await check({ ...body, owner_recommendation: undefined });
    assert.equal(data.stop_rule.stop, true);
    assert.equal(data.owner_recommendation.action, expected);
  }
});
test('missing proof, wrong mode, closed gates and invalid recommendation fields stop safely', async () => {
  for (const overrides of [
    { platforms: {} }, { checkout_available: false }, { signup_available: false },
    { delivery_ready: false }, { checkout_blockers: [{ code: 'closed' }] },
    { profile_comparison: { accounts: 5 } },
    ...[
      { mode_ids: ['tiktok.photo.inbox'] }, { next_url: site + '/start' },
      { next_url: 'https://example.invalid/pricing' }, { summary: 'Details https://example.invalid' },
      { summary: 'hello\nworld' }, { payment_authorized: true }, { requires_owner_approval: false },
    ].map(patch => ({ owner_recommendation: { ...ready.owner_recommendation, ...patch } })),
  ]) {
    const data = await check({ ...ready, ...overrides });
    assert.equal(data.stop_rule.stop, true);
    assert.equal(data.owner_recommendation.action, 'recheck');
    assert.equal(data.owner_recommendation.next_url, null);
  }
});
