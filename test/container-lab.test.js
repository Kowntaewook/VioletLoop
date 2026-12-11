import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContainerLabAdapter } from '../src/container-lab.js';
import { createContainerLabPlan, improveAndRetestContainerLabRun, runContainerLabExercise } from '../src/lab-arena.js';
import { BASELINE_LAB_RULE, createLabRuleFromCue, evaluateLabRule, LabRuleStore } from '../src/lab-rules.js';
import { createLabTargetServer } from '../lab/server.mjs';
import { createAppServer } from '../src/server.js';
import { PlanStore, RunStore } from '../src/store.js';

const RECORD_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'lab', 'records');

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}

function createTarget() {
  const lines = [];
  const server = createLabTargetServer({ recordRoot: RECORD_ROOT, writeAudit: (line) => lines.push(line) });
  return { server, readLogs: () => lines.join('') };
}

function fakeAgentFactory(selectedActionId = null, responseAction = 'none') {
  const trace = { blueEvents: null, blueAlerts: null, blueReviewNotes: null };
  const agent = {
    async chooseLabPlan({ available }) {
      return { actionId: selectedActionId ?? available[0].id, reason: 'Read one approved decoy file in the lab.' };
    },
    async chooseRed({ available, loadedSkill }) {
      const skillId = loadedSkill?.id ?? available[0].id;
      return { toolCall: { name: loadedSkill ? 'execute_lab_behavior' : 'read_skill', arguments: { skillId } },
        reason: loadedSkill ? 'Execute the reviewed file-read skill once.' : 'Inspect the approved skill.' };
    },
    async chooseBlue({ events, alerts = [], reviewNotes = [] }) {
      trace.blueEvents = structuredClone(events);
      trace.blueAlerts = structuredClone(alerts);
      trace.blueReviewNotes = structuredClone(reviewNotes);
      return { flaggedIds: events.filter((event) => event.resourceClassification === 'restricted').map((event) => event.id),
        reason: 'Flag the restricted-resource audit record using its visible fields.' };
    },
    async choosePurple({ findings }) {
      const fixes = { analytic_gap: 'tune_rule', alert_false_positive: 'reduce_rule_noise', miss: 'review_triage',
        false_positive: 'reduce_review_noise', missing_data: 'restore_source' };
      return { summary: 'Review recorded evidence and the remaining coverage gaps.', responseAction,
        recommendations: findings.map((finding) => ({ findingId: finding.id, fixType: fixes[finding.type], reason: 'Use the captured lab evidence.' })) };
    }
  };
  return { trace, agentFactory: () => agent };
}

test('Red reads a real seeded file and the adapter independently collects container stdout', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const calls = [];
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs, readinessTimeoutMs: 1_000, wait: async () => {},
    execFileImpl: async (command, args) => { calls.push([command, args]); return { stdout: '', stderr: '' }; } });
  try {
    const status = await adapter.start();
    assert.equal(status.status, 'ready');
    assert.equal(calls[0][0], 'docker');
    assert.deepEqual(calls[0][1].slice(-2), ['--build', '--detach']);
    const scope = await adapter.scope();
    assert.equal(scope.isolation.internalNetwork, true);
    assert.equal(scope.isolation.hostMounts, false);
    const runId = randomUUID();
    const correlationId = randomUUID();
    await assert.rejects(adapter.executeBehavior({ actionId: 'run_arbitrary_command', runId, correlationId,
      instanceId: scope.instanceId, containerId: scope.containerId }), /outside the registered/);
    const action = await adapter.executeBehavior({ actionId: 'read_restricted_record', runId, correlationId,
      instanceId: scope.instanceId, containerId: scope.containerId });
    assert.equal(action.status, 'completed');
    assert.equal(action.actionId, 'read_restricted_record');
    assert.equal(action.resourceId, 'restricted-report-001');
    assert.ok(action.bytesRead > 0);
    assert.match(action.contentHash, /^[0-9a-f]{64}$/);
    await adapter.runControl({ runId, correlationId: randomUUID(), instanceId: scope.instanceId, containerId: scope.containerId });
    const collected = await adapter.collectAudit(runId, scope.instanceId, scope.containerId);
    assert.equal(collected.sourceKind, 'docker_container_stdout');
    assert.equal(collected.events.length, 2);
    assert.match(collected.rawArtifact, /"recordType":"audit"/);
    assert.equal(collected.rawArtifactHash, createHash('sha256').update(collected.rawArtifact).digest('hex'));
    assert.equal(collected.events.find((event) => event.id === action.eventId).contentHash, action.contentHash);
    const hiddenAuditEndpoint = await fetch(`${baseUrl}/v1/audit?runId=${runId}`);
    assert.equal(hiddenAuditEndpoint.status, 404);
  } finally { await close(server); }
});

test('The AI plan selects the exact second skill and the target log proves that file was read', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const { agentFactory } = fakeAgentFactory('read_sensitive_case_file');
  try {
    const scope = await adapter.scope();
    const plan = await createContainerLabPlan({ objective: 'Inspect access monitoring for sensitive case files',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const run = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter,
      ruleStore: new LabRuleStore(join(tmpdir(), `violetloop-rule-${randomUUID()}.json`)), agentFactory });
    assert.equal(run.status, 'complete');
    assert.equal(run.scope.containerId, scope.containerId);
    assert.equal(run.toolLedger[1].skillId, 'read_sensitive_case_file');
    assert.equal(run.turns[0].truth.redEventId, run.turns[0].events.find((event) => event.actionId === 'read_sensitive_case_file')?.id);
    assert.equal(run.turns[0].events.find((event) => event.actionId === 'read_sensitive_case_file')?.resourceId, 'sensitive-case-001');
    assert.equal(run.evidenceArtifact.sourceKind, 'docker_container_stdout');
    assert.equal(run.evidenceArtifact.rawArtifactHash, createHash('sha256').update(run.evidenceArtifact.rawArtifact).digest('hex'));
  } finally { await close(server); }
});

test('AI Red, stdout telemetry, local alerts, Blue comparison and Purple evidence record connect end to end', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-lab-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory, trace } = fakeAgentFactory();
  try {
    const plan = await createContainerLabPlan({ objective: 'Validate restricted document access monitoring',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    assert.equal(plan.kind, 'container_lab');
    assert.equal(plan.steps.length, 1);
    assert.equal(plan.scope.allowedActionIds.length, 1);

    const checkpoints = [];
    const run = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore,
      agentFactory, onCheckpoint: (checkpoint) => checkpoints.push(checkpoint.stage) });
    assert.equal(run.status, 'complete');
    assert.equal(run.turns[0].observation.sourceKind, 'container_lab');
    assert.equal(run.turns[0].observation.provenance.collector, 'docker_container_stdout');
    assert.equal(run.turns[0].observation.observedEvents, 2);
    assert.deepEqual(run.toolLedger[1].eventIds, [run.turns[0].truth.redEventId]);
    assert.ok(checkpoints.includes('red_action'));
    assert.ok(checkpoints.includes('audit_collection'));
    assert.ok(checkpoints.includes('blue_review'));
    assert.ok(checkpoints.includes('purple_review'));
    assert.equal(trace.blueEvents.length, 2);
    assert.equal(trace.blueAlerts.length, 0);
    assert.equal('truth' in trace.blueEvents[0], false);
    assert.equal('skill' in trace.blueEvents[0], false);
    assert.equal(run.turns[0].alerts.length, 0);
    assert.equal(run.score.ruleMatches, 0);
    assert.equal(run.score.alertDelivery, 'not_measured');
    assert.equal(run.response.status, 'not_proposed');
    assert.equal(run.retest, undefined);
    assert.equal(run.turns[0].purple.responseAction, 'none');
    assert.equal(run.evidenceArtifact.rawArtifactHash, createHash('sha256').update(run.evidenceArtifact.rawArtifact).digest('hex'));
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('Rule improvement triggers a fresh Red file read and a new Blue review, preserving the original evidence', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-improve-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory, trace } = fakeAgentFactory();
  try {
    const plan = await createContainerLabPlan({ objective: 'Detect access to restricted training reports',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const original = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore, agentFactory });
    const originalEvents = structuredClone(original.turns[0].events);
    const updated = await improveAndRetestContainerLabRun({ previousRun: original, cue: 'restricted data', confirmed: true,
      lab: adapter, ruleStore, agentFactory });
    assert.equal(updated.retest.kind, 'actual_red_blue_retest');
    assert.equal(updated.retest.sameApprovedAction, true);
    assert.equal(updated.retest.previousRunId, original.id);
    assert.notEqual(updated.retest.previousEvidenceHash, updated.retest.currentEvidenceHash);
    assert.deepEqual(original.turns[0].events, originalEvents);
    assert.equal(updated.turns[0].detection.matchedIds.includes(updated.turns[0].truth.redEventId), true);
    assert.equal(updated.score.ruleMatches, 1);
    assert.ok(trace.blueEvents.length === 2);
    assert.ok(trace.blueAlerts.length === 1);
    assert.equal(updated.improvement.activationStatus, 'active_after_verified_retest');
    assert.ok(trace.blueReviewNotes.some((note) => note.startsWith('Prior Blue result:')));
    assert.ok(trace.blueReviewNotes.some((note) => note.startsWith('Prior Purple review:')));
    assert.deepEqual(updated.retest.sharedReviewNotes, trace.blueReviewNotes);
    assert.equal(updated.retest.improvement.activationStatus, updated.improvement.activationStatus);
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('A failed Red or Blue retest leaves the unverified candidate rule inactive', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-rule-failure-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory } = fakeAgentFactory();
  try {
    const plan = await createContainerLabPlan({ objective: 'Detect access to restricted training reports',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const original = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore, agentFactory });
    const baseline = await ruleStore.get();
    const failingRedAgentFactory = () => {
      const agent = agentFactory();
      return { ...agent, async chooseRed(input) {
        if (input.loadedSkill) throw new Error('Injected Red failure before the fresh file read.');
        return agent.chooseRed(input);
      } };
    };
    await assert.rejects(improveAndRetestContainerLabRun({ previousRun: original, cue: 'restricted data', confirmed: true,
      lab: adapter, ruleStore, agentFactory: failingRedAgentFactory }), /Injected Red failure/);
    assert.deepEqual(await ruleStore.get(), baseline);
    const failingAgentFactory = () => ({
      ...agentFactory(),
      async chooseBlue() { throw new Error('Injected Blue failure after the fresh Red action.'); }
    });
    await assert.rejects(improveAndRetestContainerLabRun({ previousRun: original, cue: 'restricted data', confirmed: true,
      lab: adapter, ruleStore, agentFactory: failingAgentFactory }), /Injected Blue failure/);
    assert.deepEqual(await ruleStore.get(), baseline);
    assert.equal(baseline.id, BASELINE_LAB_RULE.id);
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('A completed retest with missing Red evidence records failure and keeps the candidate rule inactive', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-missing-retest-evidence-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory } = fakeAgentFactory();
  try {
    const plan = await createContainerLabPlan({ objective: 'Validate detection of restricted training report access',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const original = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore, agentFactory });
    const baseline = await ruleStore.get();
    const collectAudit = adapter.collectAudit.bind(adapter);
    adapter.collectAudit = async (...args) => {
      const collected = await collectAudit(...args);
      const events = collected.events.filter((event) => event.resourceClassification !== 'restricted');
      const lines = collected.rawArtifact.split(/\r?\n/).filter(Boolean).filter((line) => {
        try { return JSON.parse(line).resourceClassification !== 'restricted'; } catch { return false; }
      });
      const rawArtifact = lines.length ? `${lines.join('\n')}\n` : '';
      return { ...collected, events, rawArtifact, rawArtifactHash: createHash('sha256').update(rawArtifact).digest('hex') };
    };
    const retest = await improveAndRetestContainerLabRun({ previousRun: original, cue: 'restricted data', confirmed: true,
      lab: adapter, ruleStore, agentFactory });
    assert.equal(retest.retest.passed, false);
    assert.equal(retest.improvement.activationStatus, 'kept_inactive_retest_failed');
    assert.equal(retest.retest.improvement.activationStatus, retest.improvement.activationStatus);
    assert.equal(retest.turns[0].observation.status, 'missing_data');
    assert.deepEqual(await ruleStore.get(), baseline);
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('Purple-approved lab response is applied before Red repeats and denial is evidenced in new stdout logs', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-response-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory, trace } = fakeAgentFactory(null, 'contain_test_principal');
  try {
    const plan = await createContainerLabPlan({ objective: 'Verify response to restricted record access',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const original = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore, agentFactory });
    const updated = await improveAndRetestContainerLabRun({ previousRun: original, responseAction: 'contain_test_principal',
      confirmed: true, lab: adapter, ruleStore, agentFactory });
    assert.equal(updated.improvement.type, 'contain_test_principal');
    assert.equal(updated.response.status, 'contained_and_verified');
    assert.equal(updated.turns[0].red.actionReceipt.status, 'denied');
    assert.equal(updated.turns[0].events.length, 3);
    assert.equal(updated.turns[0].events.find((event) => event.outcome === 'denied')?.resourceId, 'restricted-report-001');
    assert.equal(updated.responseEvidence.eventIds.length, 2);
    assert.equal(updated.turns[0].alerts.length, 0);
    assert.equal(trace.blueEvents.length, 3);
    assert.ok(trace.blueReviewNotes.some((note) => note.startsWith('Approved response:')));
    const denied = updated.turns[0].events.find((event) => event.outcome === 'denied');
    const rule = createLabRuleFromCue({ previousRule: BASELINE_LAB_RULE, events: updated.turns[0].events,
      cue: 'denied access', redEventId: denied.id });
    assert.equal(rule.field, 'outcome');
    assert.equal(rule.value, 'denied');
    assert.deepEqual(evaluateLabRule(updated.turns[0].events, rule), [denied.id]);
    assert.ok(updated.turns[0].events.find((event) => event.operation === 'contain').cues.includes('identity response'));
    assert.equal(updated.turns[0].events.find((event) => event.operation === 'contain').cues.includes('successful read'), false);
    assert.equal((await adapter.scope()).principalEnabled, false);
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('Sensitive-file cues compile to a resource-specific rule that excludes benign control activity', async () => {
  const { server, readLogs } = createTarget();
  const baseUrl = await listen(server);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-sensitive-cue-'));
  const adapter = createContainerLabAdapter({ baseUrl, readLogsImpl: readLogs });
  const ruleStore = new LabRuleStore(join(directory, 'rule.json'));
  const { agentFactory } = fakeAgentFactory('read_sensitive_case_file');
  try {
    const plan = await createContainerLabPlan({ objective: 'Review access controls for sensitive case files',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model',
      lab: adapter, scopeConfirmed: true, agentFactory });
    const original = await runContainerLabExercise({ plan, provider: 'ollama', model: 'test-model', lab: adapter, ruleStore, agentFactory });
    const red = original.turns[0].events.find((event) => event.actionId === 'read_sensitive_case_file');
    assert.ok(red.cues.includes('sensitive case file'));
    const rule = createLabRuleFromCue({ previousRule: BASELINE_LAB_RULE, events: original.turns[0].events,
      cue: 'sensitive case file', redEventId: red.id });
    assert.equal(rule.field, 'resourceId');
    assert.equal(rule.value, 'sensitive-case-001');
    assert.deepEqual(evaluateLabRule(original.turns[0].events, rule), [red.id]);
  } finally {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  }
});

test('The HTTP workflow requires scope approval and runs an actual authorized improvement retest', async () => {
  const { server: target, readLogs } = createTarget();
  const targetUrl = await listen(target);
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-api-lab-'));
  const app = createAppServer({
    store: new RunStore(join(directory, 'runs')),
    planStore: new PlanStore(join(directory, 'plans')),
    labRuleStore: new LabRuleStore(join(directory, 'rule.json')),
    lab: createContainerLabAdapter({ baseUrl: targetUrl, readLogsImpl: readLogs }),
    modelAgentFactory: fakeAgentFactory().agentFactory
  });
  const appUrl = await listen(app);
  const post = (path, body) => fetch(`${appUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await (await fetch(`${appUrl}/api/lab/status`)).json()).status, 'ready');
    const denied = await post('/api/lab/plans', { objective: 'Review protected record access',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model', scopeConfirmed: false });
    assert.equal(denied.status, 400);

    const planResponse = await post('/api/lab/plans', { objective: 'Review protected record access',
      environment: 'Only the isolated VioletLoop disposable container lab is in scope', provider: 'ollama', model: 'test-model', scopeConfirmed: true });
    assert.equal(planResponse.status, 201);
    const { plan } = await planResponse.json();
    const unapprovedRun = await post('/api/lab/runs', { planId: plan.id, provider: 'ollama', model: 'test-model', scopeConfirmed: false });
    assert.equal(unapprovedRun.status, 400);

    const runResponse = await post('/api/lab/runs', { planId: plan.id, provider: 'ollama', model: 'test-model', scopeConfirmed: true });
    assert.equal(runResponse.status, 201);
    const { run } = await runResponse.json();
    assert.equal(run.kind, 'container_lab');
    assert.equal(run.turns[0].observation.observedEvents, 2);
    assert.equal(run.evidenceArtifact.rawArtifactHash, createHash('sha256').update(run.evidenceArtifact.rawArtifact).digest('hex'));
    assert.equal((await post(`/api/lab/runs/${run.id}/improve-and-retest`, { cue: 'restricted data', confirmed: false })).status, 400);
    const retestResponse = await post(`/api/lab/runs/${run.id}/improve-and-retest`, { cue: 'restricted data', confirmed: true });
    assert.equal(retestResponse.status, 201);
    const retest = (await retestResponse.json()).run;
    assert.equal(retest.retest.kind, 'actual_red_blue_retest');
    assert.equal((await post(`/api/lab/runs/${run.id}/respond`, { confirmed: true })).status, 404);
    assert.equal((await post('/api/lab/reset', { confirmed: false })).status, 400);
    assert.equal((await post('/api/lab/reset', { confirmed: true })).status, 200);
  } finally {
    await close(app);
    await close(target);
    await rm(directory, { recursive: true, force: true });
  }
});
