import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(path, 'utf8');
const w07 = JSON.parse(read('workers/W07-subscription-commerce/wrangler.jsonc'));
const w10 = JSON.parse(read('workers/W10-async/wrangler.jsonc'));
const w07Entry = read('workers/W07-subscription-commerce/src/index.ts');
const w10Entry = read('workers/W10-async/src/index.ts');
const workflowRuntime = read('workers/W10-async/src/membership-renewal-workflow-runtime.ts');
const groupSeatExpiryRuntime = read('workers/W10-async/src/paid-group-seat-expiry-workflow-runtime.ts');
const workflowEntry = read('workers/W10-async/src/membership-renewal-workflow.ts');
const transport = JSON.parse(read('contracts/transport/W10-W07-membership-renewal-workflow.v1.json'));

test('paid Group Workspace seat assignment remains disabled by default and W07-owned', () => {
  const assignment = read('workers/W07-subscription-commerce/src/group-seat-assignment-postgres.ts');
  assert.notEqual(w07.vars?.PAID_GROUP_SEAT_ASSIGNMENT_ENABLED, 'true', 'seat assignment must not be enabled in production config');
  assert.equal(w07Entry.includes("runtimeEnv.PAID_GROUP_SEAT_ASSIGNMENT_ENABLED !== 'true'"), true);
  assert.equal(w07Entry.includes("requireTransport(request, 'W01')"), true);
  assert.equal(w07Entry.includes("request.headers.has('Authorization') || request.headers.has('Cookie')"), true);
  assert.equal(w07Entry.includes("'/internal/group-seat-pools/w01/assign'"), true);
  assert.equal(w07Entry.includes("'/internal/group-seat-pools/w01/reclaim'"), true);
  assert.equal(w07Entry.includes("'/internal/group-seat-pools/w01/transfer'"), true);
  assert.equal(assignment.includes('transferPaidGroupSeat'), true);
  assert.equal(w07Entry.includes('replayOnly'), true);
  assert.equal(w07Entry.includes('(transfer && !replayOnly)'), true);
  assert.equal(assignment.includes("'SEAT_TRANSFERRED'"), true);
  assert.equal(assignment.includes('BEGIN'), true);
  assert.equal(assignment.includes('membership_entitlement_grant_events'), true);
  assert.equal(assignment.includes("state='ASSIGNED'"), true);
  assert.equal(assignment.includes("state='AVAILABLE'"), true);
  assert.equal(assignment.includes('GROUP_SEAT_SOURCE'), true);
  assert.deepEqual(w07.services?.map(binding => binding.binding), ['W06_GOVERNANCE'], 'seat assignment must reuse existing W07 topology');
});

test('renewal scheduling runs only through the existing W10 durable Workflow', () => {
  assert.equal(w07.name, 'luckread-w07');
  assert.equal(w07.main, 'src/index.ts');
  assert.equal(w07.triggers?.crons, undefined, 'W07 must not own a direct Cron trigger');
  assert.equal(w07.queues, undefined, 'W07 must not bind a new or unrelated Queue');
  assert.equal(w07.vars?.MEMBERSHIP_RENEWAL_ENABLED, 'false', 'W07 activation must default off');
  assert.equal(w07.vars?.MEMBERSHIP_GIFT_ENABLED ?? 'false', 'false', 'an absent gift rollout flag must keep checkout and redemption disabled');
  assert.equal(w07Entry.includes('scheduled(controller:'), false, 'W07 must not expose a scheduled handler');
  assert.equal(w07Entry.includes('/internal/renewals/w10/scheduled-batch'), true);
  assert.equal(w07Entry.includes("requireTransport(request, 'W10')"), true);
  assert.equal(w07Entry.includes("runtimeEnv.MEMBERSHIP_RENEWAL_ENABLED !== 'true'"), true);
  assert.equal(w07Entry.includes('runRenewalScheduledBatch(runtimeEnv'), true);

  assert.equal(w10.name, 'luckread-w10', 'reuse the already-provisioned W10 Worker');
  assert.equal(w10.queues, undefined, 'the Workflow path must not create or reuse a Queue');
  assert.equal(w10.vars?.MEMBERSHIP_RENEWAL_ENABLED, 'false', 'W10 activation must default off');
  assert.equal(w10.services?.some((binding) =>
    binding.binding === 'W07_COMMERCE' && binding.service === 'luckread-w07'), true);
  assert.equal(w10.workflows?.length, 1, 'reuse the existing scheduled Workflow; do not add another per-minute schedule');
  assert.equal(w10.workflows?.[0]?.class_name, 'MembershipRenewalWorkflow');
  assert.deepEqual(w10.workflows?.[0]?.schedules, ['* * * * *']);
  assert.equal(w10.vars?.MEMBERSHIP_GIFT_GRANT_ENABLED, 'false', 'gift Grant drain must default off');
  assert.notEqual(w10.vars?.PAID_GROUP_SEAT_EXPIRY_ENABLED, 'true', 'paid group-seat expiry must remain disabled unless explicitly enabled');
  assert.equal(w10.workflows?.length, 1, 'paid group-seat expiry must reuse the existing W10 Workflow');
  assert.equal(workflowEntry.includes('runPaidGroupSeatExpiryWorkflow'), true);
  assert.equal(groupSeatExpiryRuntime.includes('https://luckread-w07.internal/internal/group-seat-pools/w10/expire-due'), true);
  assert.equal(groupSeatExpiryRuntime.includes('limit: 3'), true);
  assert.equal(w07Entry.includes('/internal/group-seat-pools/w10/expire-due'), true);
  assert.equal(w07Entry.includes("runtimeEnv.PAID_GROUP_SEAT_EXPIRY_ENABLED !== 'true'"), true);
  assert.equal(transport.producer.logicalWorker, 'W10');
  assert.equal(transport.consumer.logicalWorker, 'W07');
  assert.equal(transport.transport.queue, false);
  assert.equal(transport.activationGuards['W10.MEMBERSHIP_RENEWAL_ENABLED'], 'false');
  assert.equal(transport.activationGuards['W07.MEMBERSHIP_RENEWAL_ENABLED'], 'false');
  assert.deepEqual(transport.transport.topologyDelta, {
    workers: 0, databases: 0, queues: 0, serviceBindings: 1, workflows: 1,
  });
  assert.equal(w10Entry.includes('MembershipRenewalWorkflow'), true);
  assert.equal(workflowEntry.includes('runMembershipGiftGrantWorkflow'), true);
  assert.equal(workflowRuntime.includes("backoff: 'exponential'"), true);
  assert.equal(workflowRuntime.includes('limit: 3'), true);
});

test('W07 internal renewal entrypoint remains non-public and sandbox/demo-only', () => {
  assert.equal(w07.workers_dev, false);
  assert.equal(w07Entry.includes('HYPERSWITCH_ENVIRONMENT'), true);
  assert.equal(w07Entry.includes('isDemoPricingEnabled(runtimeEnv.COMMERCE_PRICING_MODE, runtimeEnv.HYPERSWITCH_ENVIRONMENT)'), true);
  assert.equal(w07Entry.includes('taxjar-sandbox'), true);
  assert.equal(w07Entry.includes('synthetic'), true);
  assert.equal(workflowRuntime.includes('https://luckread-w07.internal/internal/renewals/w10/scheduled-batch'), true);
});

test('no direct-W07 Cron deployment workflow is allowed', () => {
  assert.equal(
    existsSync('.github/workflows/w07-subscription-cron-only-deploy.yml'),
    false,
    'renewal schedule belongs to W10 Workflows, never a direct-W07 Cron deployment',
  );
});
