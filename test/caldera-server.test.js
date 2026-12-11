import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../src/server.js';
import { PlanStore, RunStore } from '../src/store.js';

const runId = 'e3c34613-ec4f-4168-b991-bf02d2c7a019';
const actionIds = ['0b05f2b0-26d7-4fd1-9cae-4ae1615b63ce', '34d85f80-1174-43fa-a26b-53e3292bd81d'];
const abilities = ['ability-1', 'ability-2'];
const endpointBinding = 'https://caldera.example';
const binding = { status: 'configured', provider: 'elastic', endpoint: 'https://elastic.example', endpointOrigin: 'https://elastic.example',
  eventIndex: 'logs-*', alertIndex: '.alerts-*', eventCorrelationField: 'process.command_line',
  alertCorrelationField: 'kibana.alert.original_event.process.command_line', eventActionField: 'process.command_line',
  alertActionField: 'kibana.alert.original_event.process.command_line', correlationMode: 'action_marker',
  modelDataApproved: true, credentialStored: true };

function savedRun() {
  const steps = abilities.map((abilityId, index) => ({ index: index + 1, actionId: actionIds[index],
    profileId: 'profile-1', profileName: 'Two-step profile', abilityId, label: `Action ${index + 1}`, tactic: 'collection' }));
  const plan = { id: runId, kind: 'caldera', provider: 'ollama', model: 'local-model', objective: 'Detect a reviewed endpoint behavior',
    environment: 'Test endpoint enrolled in Caldera', rationale: 'Reviewed profile selected.', strategy: 'Run the same ordered profile.',
    adaptationReason: 'Initial run.', learningHistory: [], telemetryBinding: binding,
    scope: { endpointBinding, endpointOrigin: endpointBinding, paw: 'agent-01', host: 'purple-lab-01', username: 'test-user',
      platform: 'linux', group: 'vl-test', profileId: 'profile-1', profileFingerprint: 'a'.repeat(64), abilityIds: abilities,
      approvedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), groupExclusivityConfirmed: true },
    steps };
  return { id: runId, kind: 'caldera', status: 'complete', createdAt: new Date().toISOString(), scenarioName: plan.objective,
    objective: plan.objective, provider: 'ollama', model: 'local-model', plan, scope: plan.scope,
    score: { planned: 2, testable: 2, verifiedActions: 2, verifiedSourceEvents: 2, hits: 1, misses: 1,
      candidateEvents: 2, candidateFlaggedEvents: 1, externalAlerts: 0, linkedExternalAlerts: 0, outcome: 'attributed_evidence' },
    turns: steps.map((step, index) => ({ step: index + 1, red: { label: step.label, actionReceipt: { status: 'completed' } },
      events: [{ id: `source-event-${index + 1}`, externalId: `source-id-${index + 1}` }], alerts: [],
      blue: { flaggedIds: index === 0 ? [`source-event-${index + 1}`] : [], reason: 'Reviewed linked event.' },
      purple: { summary: 'A rule gap remains.', recommendations: [] },
      judgment: { status: index === 0 ? 'detected' : 'missed', detected: index === 0, attribution: 'verified_to_caldera_link' },
      externalTelemetry: { status: 'queried', alertCount: 0 } })),
    findings: [{ id: 'finding-2', type: 'miss', step: 2, title: 'No alert on linked event', eventId: 'source-event-2' }] };
}

test('Caldera improvement route reruns the complete same profile with fresh action IDs and records a linked comparison', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-caldera-retest-'));
  const store = new RunStore(join(directory, 'runs'));
  const planStore = new PlanStore(join(directory, 'plans'));
  await store.update(savedRun());
  const executed = [];
  const target = { paw: 'agent-01', host: 'purple-lab-01', username: 'test-user', platform: 'linux', group: 'vl-test',
    approvedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
    groupExclusivityConfirmed: true };
  const caldera = {
    status: () => ({ status: 'connected', endpoint: endpointBinding, endpointOrigin: endpointBinding }),
    planScope: async () => ({ target, profiles: [{ id: 'profile-1', name: 'Two-step profile', fingerprint: 'a'.repeat(64), abilityIds: abilities }] }),
    async startApprovedOperation({ plan, onDispatch, onSourceCreated, onCreated, onVerified }) {
      executed.push(structuredClone(plan.steps));
      const startedAt = new Date(Date.now() - 10_000).toISOString(); const endedAt = new Date().toISOString();
      const common = { operationName: `VioletLoop ${plan.id}`, startedAt, endpointBinding, paw: target.paw, host: target.host,
        group: target.group, profileId: 'profile-1', abilityIds: abilities, sourceId: `source-${plan.id}`, correlationId: plan.id };
      await onDispatch?.(common); await onSourceCreated?.(common); await onCreated?.({ ...common, operationId: `operation-${plan.id}` });
      await onVerified?.({ ...common, operationId: `operation-${plan.id}` });
      return { status: 'complete', operationId: `operation-${plan.id}`, operationState: 'finished', target,
        profileId: 'profile-1', sourceId: common.sourceId, startedAt, endedAt, receiptHash: 'receipt-hash',
        links: abilities.map((abilityId, index) => ({ id: `link-${index}`, paw: target.paw, abilityId, status: 0, created: startedAt, finished: endedAt })) };
    },
    async deleteCorrelationSource(sourceId) { return { sourceId, status: 'deleted' }; }
  };
  const telemetry = { status: () => binding, async collect({ correlationId, actionId, targetHost }) {
    const index = actionId === executed.at(-1)?.[0]?.actionId ? 0 : 1;
    const event = { id: `event-${executed.length}-${index}`, externalId: `source-${executed.length}-${index}`,
      host: targetHost, correlationId, actionId, time: new Date().toISOString(), eventType: 'file_access',
      message: 'A reviewed process read a decoy file.', cues: ['file_access'] };
    return { status: 'queried', provider: 'elastic', events: [event],
      alerts: executed.length > 0 && index === 1 ? [{ id: 'linked-alert', externalId: 'alert-id', host: targetHost,
        correlationId, actionId, eventReferenceId: event.externalId, eventType: 'Rule alert' }] : [],
      completeness: { truncated: false, absenceConclusion: 'unmeasured_without_source_ingestion_watermark' },
      provenance: { rawArtifactHash: `hash-${executed.length}-${index}` } };
  } };
  const modelAgentFactory = () => ({
    async chooseBlue({ events, alerts }) { return { flaggedIds: alerts.length ? [events[0].id] : [], reason: 'Reviewed the visible event and alert.' }; },
    async choosePurple({ findings }) { return { summary: 'Purple reviewed the action evidence.', recommendations: findings.map((finding) => ({
      findingId: finding.id, fixType: 'tune_detection_rule', reason: 'Add this source field to the rule.' })) }; }
  });
  const server = createAppServer({ store, planStore, caldera, telemetry, modelAgentFactory });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/caldera/runs/${runId}/retest`;
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      confirmed: true, changeType: 'detection_rule', reference: 'rule-17',
      summary: 'Added source process command line markers to the SIEM detection rule.'
    }) });
    assert.equal(response.status, 201);
    const { run } = await response.json();
    assert.deepEqual(run.plan.steps.map((step) => step.abilityId), abilities);
    assert.notDeepEqual(run.plan.steps.map((step) => step.actionId), actionIds);
    assert.deepEqual(executed[0].map((step) => step.abilityId), abilities);
    assert.equal(run.plan.improvementRecord.appliedByOperator, true);
    assert.equal(run.retest.comparison.actions[1].status, 'alerting_improved');
    assert.equal(run.retest.comparison.outcome, 'improvement_observed');
    assert.equal((await planStore.get(run.plan.id)).steps[0].actionId, run.plan.steps[0].actionId);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
