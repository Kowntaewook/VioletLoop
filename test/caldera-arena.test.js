import test from 'node:test';
import assert from 'node:assert/strict';
import { runCalderaExercise, summarizeCalderaRunForPlanner } from '../src/caldera-arena.js';

const telemetryBinding = { status: 'configured', provider: 'elastic', endpoint: 'https://elastic.example',
  eventIndex: 'logs-*', alertIndex: '.alerts-*', eventCorrelationField: 'process.command_line',
  alertCorrelationField: 'kibana.alert.original_event.process.command_line', eventActionField: 'process.command_line',
  alertActionField: 'kibana.alert.original_event.process.command_line', correlationMode: 'action_marker',
  modelDataApproved: true, credentialStored: true };
const host = 'purple-lab-01';
const profileId = 'profile-1';
const FIRST_ACTION = '0b05f2b0-26d7-4fd1-9cae-4ae1615b63ce';
const SECOND_ACTION = '34d85f80-1174-43fa-a26b-53e3292bd81d';
const RETEST_ACTIONS = ['8f019e1c-14b1-41cd-a0b5-d451a24e9c71', 'b65f51ac-8128-48ae-ae79-3d967dcbd2af'];

function plan(id, actionIds, overrides = {}) {
  return { id, kind: 'caldera', provider: 'ollama', model: 'local-model', objective: 'Detect a reviewed endpoint behavior',
    environment: 'An isolated Linux test endpoint enrolled in the Caldera server', rationale: 'Review the selected approved sequence.',
    strategy: 'Run the complete ordered sequence and review each source event.', adaptationReason: 'Initial exercise.',
    learningHistory: [], telemetryBinding, exercise: { objective: 'Detect a reviewed endpoint behavior' },
    scope: { endpointBinding: 'https://caldera.example', paw: 'agent-01', host, group: 'violetloop-dedicated',
      profileId, profileFingerprint: 'f'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString(),
      groupExclusivityConfirmed: true },
    steps: actionIds.map((actionId, index) => ({ index: index + 1, actionId, profileId, profileName: 'Reviewed ordered profile',
      abilityId: `ability-${index + 1}`, label: `Action ${index + 1}`, techniqueId: 'T1005', tactic: 'collection' })),
    ...overrides };
}

function harness({ after = false } = {}) {
  const blueInputs = [];
  const purpleInputs = [];
  let operationCount = 0;
  const caldera = {
    async startApprovedOperation({ plan: submitted, onDispatch, onSourceCreated, onCreated, onVerified }) {
      operationCount++;
      const operationId = `operation-${operationCount}`;
      const startedAt = new Date(Date.now() - 10_000).toISOString();
      const sourceId = `source-${operationCount}`;
      await onDispatch?.({ operationName: `VioletLoop ${submitted.id}`, startedAt, endpointBinding: submitted.scope.endpointBinding,
        paw: submitted.scope.paw, host, group: submitted.scope.group, profileId, abilityIds: submitted.steps.map((step) => step.abilityId) });
      await onSourceCreated?.({ sourceId, sourceName: `VioletLoop ${submitted.id}`, correlationId: submitted.id });
      await onCreated?.({ operationId, operationName: `VioletLoop ${submitted.id}`, startedAt,
        endpointBinding: submitted.scope.endpointBinding, paw: submitted.scope.paw, host, group: submitted.scope.group,
        profileId, abilityIds: submitted.steps.map((step) => step.abilityId), sourceId, correlationId: submitted.id });
      await onVerified?.({ operationId, operationName: `VioletLoop ${submitted.id}`, startedAt,
        endpointBinding: submitted.scope.endpointBinding, paw: submitted.scope.paw, host, group: submitted.scope.group,
        profileId, abilityIds: submitted.steps.map((step) => step.abilityId), sourceId, correlationId: submitted.id });
      const endedAt = new Date().toISOString();
      return { status: 'complete', operationId, operationState: 'finished', target: { paw: submitted.scope.paw, host }, profileId,
        sourceId, correlationId: submitted.id, startedAt, endedAt,
        links: submitted.steps.map((step, index) => ({ id: `link-${operationCount}-${index + 1}`, paw: submitted.scope.paw,
          abilityId: step.abilityId, status: 0, created: startedAt, finished: endedAt })),
        receiptHash: `receipt-${operationCount}` };
    },
    async deleteCorrelationSource(sourceId) { return { sourceId, status: 'deleted' }; }
  };
  const telemetry = {
    status: () => structuredClone(telemetryBinding),
    async collect({ correlationId, actionId }) {
      const actionIndex = [FIRST_ACTION, RETEST_ACTIONS[0]].includes(actionId) ? 0 : 1;
      const markerEvent = { id: `elastic:event:source-event-${operationCount}-${actionIndex}`, externalId: `source-event-${operationCount}-${actionIndex}`,
        correlationId, actionId, host, time: new Date().toISOString(), eventType: 'file_access', outcome: 'success',
        message: 'The reviewed process read a decoy file.', cues: ['file_access'] };
      const unrelatedEvent = { ...markerEvent, id: `elastic:event:wrong-${operationCount}-${actionIndex}`,
        externalId: `wrong-${actionId}`, actionId: '00000000-0000-4000-8000-000000000000' };
      const hasAlert = actionIndex === 0 || after;
      const alerts = hasAlert ? [{ id: `elastic:alert:alert-source-${operationCount}-${actionIndex}`, externalId: `alert-${operationCount}-${actionIndex}`,
        correlationId, actionId, host, eventReferenceId: markerEvent.externalId, severity: 'medium', eventType: 'Rule matched' }] : [];
      return { status: 'queried', provider: 'elastic', eventStatus: 'matched', alertDeliveryStatus: hasAlert ? 'received' : 'not_received',
        events: [markerEvent, unrelatedEvent], alerts, completeness: { truncated: false, absenceConclusion: 'unmeasured_without_source_ingestion_watermark' },
        provenance: { rawArtifactHash: `hash-${correlationId}-${actionIndex}`, eventIds: [markerEvent.id], alertIds: alerts.map((alert) => alert.id) } };
    }
  };
  const agentFactory = () => ({
    async chooseBlue({ events, alerts }) {
      blueInputs.push({ events, alerts, eventIds: events.map((event) => event.id), alertIds: alerts.map((alert) => alert.id) });
      return { flaggedIds: alerts.length ? [events[0].id] : [], reason: alerts.length ? 'Flagged the event and its linked alert.' : 'No alert supported a flag.' };
    },
    async choosePurple({ evidence, findings }) {
      purpleInputs.push(evidence);
      return { summary: findings.length ? `${findings.length} evidence gaps recorded.` : 'No evidence gaps recorded.',
        recommendations: findings.map((finding) => ({ findingId: finding.id, fixType: 'tune_detection_rule', reason: 'Review the linked process event and tune the rule.' })) };
    }
  });
  return { caldera, telemetry, agentFactory, blueInputs, purpleInputs };
}

test('Blue and Purple review only exact action-marker events linked to successful Caldera ability receipts', async () => {
  const first = plan('99a99361-c5e2-470c-a2df-19c108261666', [FIRST_ACTION, SECOND_ACTION]);
  const h = harness();
  const collect = h.telemetry.collect;
  h.telemetry.collect = async (input) => {
    const result = await collect(input);
    if (result.alerts.length) result.alerts.push({ ...result.alerts[0], id: 'elastic:alert:wrong-source',
      eventReferenceId: 'different-source-event' });
    return result;
  };
  const run = await runCalderaExercise({ plan: first, provider: first.provider, model: first.model,
    caldera: h.caldera, telemetry: h.telemetry, confirmed: true, agentFactory: h.agentFactory });
  assert.equal(run.status, 'complete');
  assert.equal(run.turns.length, 2);
  assert.equal(run.turns[0].observation.attribution, 'verified_to_caldera_link');
  assert.equal(run.turns[1].observation.attribution, 'verified_to_caldera_link');
  assert.equal(run.turns[0].events.length, 1);
  assert.equal(run.turns[1].events.length, 1);
  assert.equal(run.turns[0].alerts.length, 1);
  assert.equal(run.turns[1].alerts.length, 0);
  assert.deepEqual(h.blueInputs[1].eventIds, [run.turns[1].events[0].id]);
  assert.equal('correlationId' in h.blueInputs[0].events[0], false);
  assert.equal('actionId' in h.blueInputs[0].events[0], false);
  assert.equal(JSON.stringify(h.blueInputs).includes(first.id), false);
  assert.equal(JSON.stringify(h.blueInputs).includes(FIRST_ACTION), false);
  assert.equal(JSON.stringify(h.blueInputs).includes(SECOND_ACTION), false);
  assert.equal(h.purpleInputs.length, 2);
  assert.equal(run.turns[0].judgment.status, 'detected');
  assert.equal(run.turns[1].judgment.status, 'missed');
  assert.equal(run.score.verifiedActions, 2);
  assert.equal(run.score.verifiedSourceEvents, 2);
  assert.equal(run.score.linkedExternalAlerts, 1);
  assert.equal(run.findings.some((finding) => finding.eventId === run.turns[1].events[0].id && finding.type === 'miss'), true);
});

test('Purple review feeds an immutable before/after retest using fresh action markers', async () => {
  const first = plan('99a99361-c5e2-470c-a2df-19c108261666', [FIRST_ACTION, SECOND_ACTION]);
  const h1 = harness();
  const original = await runCalderaExercise({ plan: first, provider: first.provider, model: first.model,
    caldera: h1.caldera, telemetry: h1.telemetry, confirmed: true, agentFactory: h1.agentFactory });
  const priorReview = summarizeCalderaRunForPlanner(original);
  const second = plan('aa9a9361-c5e2-470c-a2df-19c108261666', RETEST_ACTIONS, {
    retestOf: original.id, adaptedFromRunId: original.id, iteration: 2, priorReview,
    improvementRecord: { type: 'detection_rule', reference: 'rule-17', summary: 'Added exact process marker and host fields to the rule.' }
  });
  const h2 = harness({ after: true });
  const retest = await runCalderaExercise({ plan: second, provider: second.provider, model: second.model,
    caldera: h2.caldera, telemetry: h2.telemetry, confirmed: true, agentFactory: h2.agentFactory });
  assert.notDeepEqual(second.steps.map((step) => step.actionId), first.steps.map((step) => step.actionId));
  assert.equal(retest.retest.sameApprovedAction, true);
  assert.equal(retest.retest.freshActionMarkers, true);
  assert.deepEqual(retest.retest.sharedReviewNotes.map((item) => item.split(':')[0]), [
    'Prior Blue review (partially_detected)', 'Prior Purple review', 'Operator-recorded detection_rule change (rule-17)'
  ]);
  assert.equal(retest.retest.comparison.outcome, 'improvement_observed');
  assert.equal(retest.retest.comparison.actions[1].status, 'alerting_improved');
  assert.equal(original.turns[1].alerts.length, 0);
  assert.equal(retest.turns[1].alerts.length, 1);
});
