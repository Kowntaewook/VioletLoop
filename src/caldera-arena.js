import { createHash, randomUUID } from 'node:crypto';
import { createModelAgent } from './agents.js';

const FINDING_TYPES = new Set(['missing_data', 'analytic_gap', 'alert_false_positive', 'miss', 'false_positive']);

function cleanBrief(value, label, max) {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const result = value.trim().replace(/\s+/g, ' ');
  if (result.length < 12 || result.length > max) throw new Error(`${label} must be between 12 and ${max} characters.`);
  return result;
}
function digest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

export async function createCalderaPlan({ objective, environment, provider, model, caldera, telemetry,
  scopeConfirmed, learningHistory = [], agentFactory = createModelAgent } = {}) {
  if (scopeConfirmed !== true) throw new Error('Confirm that the reviewed Caldera agent is an authorized test target.');
  if (!['openai', 'ollama'].includes(provider)) throw new Error('Choose OpenAI API or local Ollama.');
  const normalizedObjective = cleanBrief(objective, 'Objective', 240);
  const normalizedEnvironment = cleanBrief(environment, 'Environment', 400);
  if (!telemetry || telemetry.status().status !== 'configured' || telemetry.status().correlationMode !== 'action_marker' || telemetry.status().modelDataApproved !== true) {
    throw new Error('Connect a SIEM/EDR source configured to extract VioletLoop run and action markers before planning a Caldera run.');
  }
  if (!Array.isArray(learningHistory) || learningHistory.length > 5) throw new Error('Adaptive planning accepts up to five reviewed runs.');
  const current = await caldera.planScope();
  const allowed = current.profiles.map((profile) => ({ id: profile.id, label: profile.name,
    actions: profile.actions.map(({ abilityId, abilityName, tactic, techniqueId, techniqueName }) =>
      ({ abilityId, abilityName, tactic, techniqueId, techniqueName })) }));
  const history = learningHistory.map((item) => {
    if (!item || typeof item.runId !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.runId) ||
        (item.actionId != null && (typeof item.actionId !== 'string' || item.actionId.length > 120)) ||
        !Array.isArray(item.findingTypes) || item.findingTypes.some((type) => !FINDING_TYPES.has(type))) {
      throw new Error('Prior collaboration evidence is not valid for this Caldera scope.');
    }
    return { runId: item.runId, objective: String(item.objective ?? '').slice(0, 240), actionId: item.actionId ?? null,
      actionLabel: String(item.actionLabel ?? '').slice(0, 120), blueOutcome: String(item.blueOutcome ?? 'not_measured').slice(0, 80),
      blueReason: String(item.blueReason ?? '').slice(0, 240), purpleSummary: String(item.purpleSummary ?? '').slice(0, 240),
      findingTypes: [...new Set(item.findingTypes)], recommendations: Array.isArray(item.recommendations)
        ? item.recommendations.slice(0, 3).map((text) => String(text).slice(0, 180)) : [],
      externalTelemetryStatus: String(item.externalTelemetryStatus ?? 'not_measured').slice(0, 40),
      candidateEvents: Number.isFinite(item.candidateEvents) ? item.candidateEvents : null,
      candidateFlaggedEvents: Number.isFinite(item.candidateFlaggedEvents) ? item.candidateFlaggedEvents : null,
      externalAlerts: Number.isFinite(item.externalAlerts) ? item.externalAlerts : null };
  });
  const scenario = { kind: 'caldera', objective: normalizedObjective, environment: normalizedEnvironment,
    target: `${current.target.host} (${current.target.platform})`, technique: 'Choose only a reviewed profile from the supplied scope.' };
  const agent = agentFactory(provider, model);
  const decision = await agent.chooseCalderaPlan({ scenario, available: allowed, learningHistory: history });
  const profile = current.profiles.find((item) => item.id === decision.profileId);
  if (!profile) throw new Error('The model selected a profile outside the approved Caldera scope.');
  const telemetryBinding = telemetry.status();
  const planId = randomUUID();
  const selectedProfile = current.profiles.find((item) => item.id === profile.id);
  const steps = selectedProfile.actions.map((action, index) => ({
    index: index + 1, actionId: randomUUID(), profileId: selectedProfile.id, profileName: selectedProfile.name,
    abilityId: action.abilityId, label: action.abilityName, tactic: action.tactic,
    techniqueId: action.techniqueId, techniqueName: action.techniqueName,
    markerTrait: `violetloop.action_${index + 1}_id`,
    commandTemplate: current.profiles.find((item) => item.id === profile.id).actions[index].command,
    surface: `Caldera agent · ${current.target.host}`,
    expectedEvents: `A target event containing run ${planId} and action marker ${index + 1}`,
    expectedEventFields: ['source event ID', 'host', 'timestamp', 'process command or extracted run marker', 'action marker']
  }));
  const createdAt = new Date();
  return {
    id: planId, kind: 'caldera', createdAt: createdAt.toISOString(), objective: normalizedObjective,
    environment: normalizedEnvironment, provider, model, rationale: decision.reason, strategy: decision.strategy,
    adaptationReason: decision.adaptationReason, adaptedFromRunId: history.at(-1)?.runId ?? null,
    learningHistory: history, agentMeta: decision.meta, telemetryBinding,
    scope: { provider: 'mitre_caldera', endpointBinding: caldera.status().endpoint,
      endpointOrigin: caldera.status().endpointOrigin,
      paw: current.target.paw, host: current.target.host, username: current.target.username,
      platform: current.target.platform, group: current.target.group, profileId: profile.id,
      profileFingerprint: profile.fingerprint, abilityIds: profile.abilityIds, approvedAt: current.target.approvedAt,
      groupExclusivityConfirmed: current.target.groupExclusivityConfirmed === true,
      authorization: 'operator_reviewed_caldera_agent_scope', expiresAt: current.target.expiresAt,
      correlationMode: 'action_marker' },
    steps,
    exercise: scenario
  };
}

function summary(run) {
  const turns = run.turns ?? [];
  const turn = turns[0];
  const profileId = run.plan?.steps?.[0]?.profileId ?? null;
  const actions = turns.map((item, index) => ({
    abilityId: run.plan?.steps?.[index]?.abilityId ?? null,
    actionLabel: String(item.red?.label ?? '').slice(0, 120),
    attributed: item.judgment?.attribution === 'verified_to_caldera_link',
    blueDetected: item.judgment?.detected === true,
    linkedAlerts: Number.isFinite(item.externalTelemetry?.alertCount) ? item.externalTelemetry.alertCount : 0
  }));
  const findingTypes = Array.isArray(run.findings) ? run.findings.map((finding) => finding.type).filter((type) => FINDING_TYPES.has(type)) : [];
  const recommendations = turns.flatMap((item) => item.purple?.recommendations ?? []).slice(0, 8).map((item) => item.reason);
  return {
    runId: run.id, objective: String(run.objective ?? '').slice(0, 240), actionId: profileId,
    actionLabel: String(run.plan?.steps?.[0]?.profileName ?? '').slice(0, 120),
    blueOutcome: turns.length && turns.every((item) => item.judgment?.status === 'detected') ? 'detected'
      : turns.some((item) => item.judgment?.status === 'detected') ? 'partially_detected'
        : turns.some((item) => item.judgment?.status === 'missed') ? 'missed' : 'not_measured',
    blueReason: turns.map((item, index) => `Action ${index + 1}: ${String(item.blue?.reason ?? 'not reviewed').slice(0, 150)}`).join(' · ').slice(0, 240),
    purpleSummary: turns.map((item, index) => `Action ${index + 1}: ${String(item.purple?.summary ?? 'not reviewed').slice(0, 120)}`).join(' · ').slice(0, 240),
    findingTypes, recommendations, actions,
    externalTelemetryStatus: String(turn?.externalTelemetry?.status ?? 'not_measured').slice(0, 40),
    evidenceSummary: { attributedActions: actions.filter((item) => item.attributed).length,
      detectedActions: actions.filter((item) => item.attributed && item.blueDetected).length,
      verifiedSourceEvents: Number.isFinite(run.score?.verifiedSourceEvents) ? run.score.verifiedSourceEvents : null,
      externalAlerts: actions.reduce((total, item) => total + item.linkedAlerts, 0), actions },
    candidateEvents: Number.isFinite(run.score?.candidateEvents) ? run.score.candidateEvents : null,
    candidateFlaggedEvents: Number.isFinite(run.score?.candidateFlaggedEvents) ? run.score.candidateFlaggedEvents : null,
    externalAlerts: Number.isFinite(run.score?.externalAlerts) ? run.score.externalAlerts : null
  };
}

export function summarizeCalderaRunForPlanner(run) {
  if (!run || run.kind !== 'caldera' || run.status !== 'complete') throw new Error('Adaptive planning needs a completed Caldera review.');
  return summary(run);
}

export async function runCalderaExercise({ plan, provider, model, caldera, telemetry, confirmed,
  agentFactory = createModelAgent, onCheckpoint, existingRun = null } = {}) {
  if (!plan || plan.kind !== 'caldera' || plan.provider !== provider || plan.model !== model) throw new Error('Review a Caldera plan with the selected model before running it.');
  if (confirmed !== true) throw new Error('Confirm the exact Caldera target and reviewed behavior before execution.');
  if (!existingRun && Date.parse(plan.scope?.expiresAt) <= Date.now()) throw new Error('The Caldera plan expired; review a new plan.');
  if (!Array.isArray(plan.steps) || !plan.steps.length || plan.steps.length > 8 ||
      plan.steps.some((step, index) => step.index !== index + 1 ||
        !/^[0-9a-f-]{36}$/i.test(String(step.actionId ?? '')) || !step.abilityId || !step.profileId) ||
      new Set(plan.steps.map((step) => step.actionId)).size !== plan.steps.length ||
      new Set(plan.steps.map((step) => step.abilityId)).size !== plan.steps.length ||
      plan.steps.some((step) => step.profileId !== plan.steps[0].profileId)) {
    throw new Error('A Caldera plan must contain one to eight ordered, individually marked actions.');
  }
  const telemetryStatus = telemetry?.status?.();
  if (!telemetryStatus || telemetryStatus.status !== 'configured' || telemetryStatus.correlationMode !== 'action_marker' || telemetryStatus.modelDataApproved !== true) {
    throw new Error('The marker-aware SIEM/EDR connector is unavailable or changed; review the scope again.');
  }
  if (JSON.stringify(plan.telemetryBinding) !== JSON.stringify(telemetryStatus)) throw new Error('The SIEM/EDR connector changed after plan review; review a new plan.');
  const initialRun = {
    id: randomUUID(), kind: 'caldera', status: 'running', stage: 'approved', createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), scenarioId: 'caldera', scenarioName: plan.objective, objective: plan.objective,
    environment: plan.environment, seed: null, provider, model, redMode: 'mitre_caldera', blueMode: provider, purpleMode: provider,
    agentModels: { plan: model, red: 'MITRE Caldera operation', blue: model, purple: model },
    agentProviders: { plan: 'mitre_caldera', red: 'mitre_caldera', blue: provider, purple: provider },
    plan: structuredClone(plan), scope: structuredClone(plan.scope), iteration: plan.iteration ?? plan.learningHistory.length + 1,
    ...(plan.adaptedFromRunId ? { adaptedFromRunId: plan.adaptedFromRunId } : {}),
    ...(plan.retestOf ? { retestOf: plan.retestOf } : {}),
    ...(plan.improvementRecord ? { improvementRecord: structuredClone(plan.improvementRecord) } : {}),
    checkpoints: [], toolLedger: [], turns: [], findings: [],
    score: { planned: plan.steps.length, testable: 0, missingData: plan.steps.length, hits: 0, misses: 0,
      falsePositives: null, ruleMatches: null, ruleNoise: null, analyticGaps: null, precision: null,
      recall: null, outcome: 'incomplete', alertDelivery: 'unmeasured', response: 'not_measured' },
    alertDelivery: { status: 'pending' }, externalTelemetry: { status: 'pending' },
    response: { status: 'not_proposed', target: plan.scope.host + ' · ' + plan.scope.paw }
  };
  const run = existingRun ? structuredClone(existingRun) : initialRun;
  const reviewNotes = plan.priorReview ? [
    'Prior Blue review (' + (plan.priorReview.blueOutcome ?? 'not measured') + '): ' + String(plan.priorReview.blueReason ?? '').slice(0, 180),
    'Prior Purple review: ' + String(plan.priorReview.purpleSummary ?? '').slice(0, 200),
    'Operator-recorded ' + (plan.improvementRecord?.type ?? 'external') + ' change (' + (plan.improvementRecord?.reference ?? 'reference unavailable') + '): ' + String(plan.improvementRecord?.summary ?? '').slice(0, 220)
  ] : [];
  if (plan.retestOf) run.retest = { retestOf: plan.retestOf, sameApprovedAction: true, freshActionMarkers: true,
    improvement: structuredClone(plan.improvementRecord), sharedReviewNotes: reviewNotes,
    before: structuredClone(plan.priorReview?.evidenceSummary ?? {
      candidateEvents: plan.priorReview?.candidateEvents ?? null,
      candidateFlaggedEvents: plan.priorReview?.candidateFlaggedEvents ?? null,
      externalAlerts: plan.priorReview?.externalAlerts ?? null
    }) };
  run.status = 'running'; run.failure = null;
  async function checkpoint(phase) {
    run.stage = phase; run.updatedAt = new Date().toISOString(); run.checkpoints.push({ phase, at: run.updatedAt });
    if (onCheckpoint) await onCheckpoint(structuredClone(run));
  }
  try {
    await checkpoint('approved');
    const firstStep = plan.steps[0];
    run.turns = plan.steps.map((step) => ({
      step: step.index,
      red: { label: step.label, profileName: step.profileName, reason: plan.rationale,
        techniqueId: step.techniqueId, tactic: step.tactic, toolCalls: [] },
      events: [], alerts: [], externalAlerts: [],
      blue: { flaggedIds: [], reason: 'Not reviewed yet.', agenticCoverage: [] },
      detection: { status: 'not_measured', rule: null, matchedIds: [], sourceKind: 'external_siem_edr' },
      judgment: { status: 'missing_data', detected: false, falsePositive: null, attribution: 'source_marker_required' },
      truth: { redEventId: null, normalEventId: null, sourceKind: 'action_marker' }, delivery: { status: 'pending' }
    }));
    await checkpoint('red_operation');
    const savedOperation = existingRun?.calderaOperation;
    const operation = (savedOperation?.operationId || savedOperation?.dispatchStartedAt)
      ? await caldera.inspectOperation({ operationId: savedOperation.operationId, operationName: savedOperation.operationName,
        endpointBinding: savedOperation.endpointBinding ?? plan.scope.endpointBinding, planId: plan.id,
        paw: plan.scope.paw, host: plan.scope.host, group: plan.scope.group, profileId: firstStep.profileId,
        abilityId: plan.steps.map((step) => step.abilityId), sourceId: savedOperation.sourceId,
        startedAt: savedOperation.startedAt ?? savedOperation.dispatchStartedAt })
      : await caldera.startApprovedOperation({ plan, confirmed: true,
        onDispatch: async (dispatch) => {
          run.calderaOperation = { ...dispatch, status: 'dispatching', operationId: null, dispatchStartedAt: dispatch.startedAt };
          run.status = 'pending'; await checkpoint('caldera_dispatch_started');
        },
        onSourceCreated: async (source) => {
          run.calderaOperation = { ...(run.calderaOperation ?? {}), ...source, status: 'dispatching' };
          await checkpoint('caldera_correlation_source_created');
        },
        onCreated: async (created) => {
          run.calderaOperation = { ...created, status: 'submitted', dispatchStartedAt: created.startedAt };
          run.status = 'pending'; await checkpoint('caldera_operation_created');
        },
        onVerified: async (verified) => {
          run.calderaOperation = { ...verified, status: 'verified', dispatchStartedAt: verified.startedAt };
          run.status = 'pending'; await checkpoint('caldera_operation_verified');
        } });
    if (operation.status === 'unknown') {
      run.calderaOperation = { ...(run.calderaOperation ?? {}), ...operation,
        status: 'dispatch_outcome_unknown', dispatchStartedAt: run.calderaOperation?.dispatchStartedAt ?? operation.startedAt };
      run.status = 'pending';
      run.failure = { phase: 'red_operation', message: 'Caldera did not return a verifiable operation. Inspect it before taking further action; this plan will not be resubmitted.', at: new Date().toISOString() };
      run.completedAt = null; await checkpoint('dispatch_outcome_unknown'); return run;
    }
    run.calderaOperation = { status: operation.status, operationId: operation.operationId,
      operationState: operation.operationState, target: operation.target, profileId: operation.profileId,
      operationName: operation.operationName ?? savedOperation?.operationName ?? ('VioletLoop ' + plan.id),
      endpointBinding: savedOperation?.endpointBinding ?? plan.scope.endpointBinding,
      group: plan.scope.group, abilityIds: plan.steps.map((step) => step.abilityId),
      sourceId: operation.sourceId ?? savedOperation?.sourceId, correlationId: plan.id,
      dispatchStartedAt: savedOperation?.dispatchStartedAt ?? operation.startedAt,
      links: operation.links ?? [], receiptHash: operation.receiptHash ?? null,
      startedAt: operation.startedAt, endedAt: operation.endedAt };
    const successful = (link) => link && (Number(link.status) === 0 || String(link.status ?? '').toLowerCase() === 'success');
    const linksByAction = new Map(plan.steps.map((step) => [step.actionId,
      (operation.links ?? []).find((link) => link.abilityId === step.abilityId) ?? null]));
    const receiptBody = { id: randomUUID(), role: 'red', toolId: 'caldera_create_operation',
      toolVersion: 'caldera-api-v2', skillId: firstStep.profileId, skillVersion: 'reviewed-profile',
      arguments: { profileId: firstStep.profileId, abilityIds: plan.steps.map((step) => step.abilityId),
        actionIds: plan.steps.map((step) => step.actionId), correlationId: plan.id,
        profileFingerprint: plan.scope.profileFingerprint, endpointBinding: plan.scope.endpointBinding,
        paw: plan.scope.paw, group: plan.scope.group },
      inputHash: digest({ planId: plan.id, profileId: firstStep.profileId,
        abilityIds: plan.steps.map((step) => step.abilityId), actionIds: plan.steps.map((step) => step.actionId),
        profileFingerprint: plan.scope.profileFingerprint, endpointBinding: plan.scope.endpointBinding,
        paw: plan.scope.paw, group: plan.scope.group }),
      outputHash: operation.receiptHash ?? digest({ operationId: operation.operationId, status: operation.status }),
      eventIds: (operation.links ?? []).map((link) => link.id).filter(Boolean), sourceKind: 'mitre_caldera',
      status: operation.status === 'complete' ? (plan.steps.every((step) => successful(linksByAction.get(step.actionId))
        ) ? 'completed' : 'incomplete_profile_sequence') : 'pending',
      agentReason: String(plan.rationale).slice(0, 240), createdAt: new Date().toISOString(), previousHash: null };
    receiptBody.recordHash = digest(receiptBody);
    if (existingRun && run.toolLedger.length) run.toolLedger[0] = receiptBody;
    else run.toolLedger.push(receiptBody);
    run.turns.forEach((turn, index) => {
      const step = plan.steps[index]; const link = linksByAction.get(step.actionId);
      turn.red.toolCalls = index === 0 ? [receiptBody] : [];
      turn.red.actionReceipt = { status: successful(link) ? 'completed' : link ? 'failed' : 'not_returned',
        operationId: operation.operationId, linkId: link?.id ?? null, abilityId: step.abilityId,
        correlationId: plan.id, actionId: step.actionId, paw: plan.scope.paw,
        completedAt: link?.finished ?? operation.endedAt, receiptHash: receiptBody.recordHash, sourceKind: 'mitre_caldera' };
    });
    await checkpoint(operation.status === 'complete' ? 'telemetry_collection' : 'operation_pending');
    if (operation.status !== 'complete') {
      run.status = 'pending'; run.failure = { phase: 'red_operation', message: 'The Caldera operation is still running. Refresh this saved operation; no new operation will be started.', at: new Date().toISOString() };
      run.completedAt = null; await checkpoint('operation_pending'); return run;
    }
    if (JSON.stringify(telemetry.status()) !== JSON.stringify(plan.telemetryBinding)) {
      throw new Error('The SIEM/EDR connector changed during the Caldera operation. The Red receipt is saved, but Blue review needs the original source configuration.');
    }
    const agent = agentFactory(provider, model);
    const externalRuns = []; const summaries = [];
    for (const [index, step] of plan.steps.entries()) {
      const turn = run.turns[index]; const link = linksByAction.get(step.actionId);
      let external;
      try {
        external = await telemetry.collect({ targetHost: plan.scope.host, correlationId: plan.id, actionId: step.actionId,
          startedAt: link?.created ?? operation.startedAt, endedAt: link?.finished ?? operation.endedAt });
      } catch (error) {
        external = { status: 'error', provider: telemetryStatus.provider, eventStatus: 'not_measured', alertDeliveryStatus: 'not_measured',
          events: [], alerts: [], completeness: { truncated: null, absenceConclusion: 'unmeasured' },
          error: String(error.message ?? 'SIEM/EDR collection failed.').slice(0, 240) };
      }
      const linkSucceeded = Boolean(successful(link));
      const hostMatches = (record) => typeof record.host === 'string' && record.host.toLowerCase() === plan.scope.host.toLowerCase();
      const events = (external.events ?? []).filter((event) => event.correlationId === plan.id &&
        event.actionId === step.actionId && hostMatches(event));
      const source = telemetryStatus.provider + ' action-marker event';
      const attributed = linkSucceeded && events.length > 0;
      const alerts = (external.alerts ?? []).filter((alert) => alert.correlationId === plan.id &&
        alert.actionId === step.actionId && hostMatches(alert) &&
        events.some((event) => !alert.eventReferenceId || alert.eventReferenceId === event.externalId));
      turn.events = events.map((event) => ({ ...event, step: step.index, source, surface: source,
        cues: [event.eventType, event.outcome, event.severity].filter(Boolean) }));
      turn.alerts = alerts; turn.externalAlerts = alerts;
      turn.observation = { source, sourceKind: 'external_' + telemetryStatus.provider, expectedEvents: 1,
        observedEvents: events.length, status: attributed ? 'source_marker_verified' : 'marker_not_observed',
        correlationStrength: 'run_and_action_marker',
        attribution: attributed ? 'verified_to_caldera_link' : 'unmeasured',
        calderaLinkId: link?.id ?? null, operationId: operation.operationId,
        completeness: external.completeness ?? { truncated: null, absenceConclusion: 'unmeasured' },
        provenance: external.provenance ?? null };
      turn.externalTelemetry = { status: external.status, provider: external.provider ?? telemetryStatus.provider,
        eventStatus: external.eventStatus ?? 'not_measured',
        alertDeliveryStatus: alerts.length ? 'linked_alert_received' : 'unmeasured',
        eventCount: events.length, alertCount: alerts.length,
        correlationStrength: turn.observation.correlationStrength, attribution: turn.observation.attribution,
        completeness: turn.observation.completeness, error: external.error ?? null, provenance: external.provenance ?? null };
      turn.delivery = { status: turn.externalTelemetry.alertDeliveryStatus, sourceKind: 'external_' + telemetryStatus.provider };
      turn.controlReceipt = null;
      const visibleEvents = turn.events;
      await checkpoint('blue_review_' + step.index);
      const scrubValue = (value) => {
        if (typeof value === 'string') return value.replaceAll(plan.id, '[run marker]').replaceAll(step.actionId, '[action marker]');
        if (Array.isArray(value)) return value.map(scrubValue);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
          .filter(([key]) => !['correlationId', 'actionId'].includes(key)).map(([key, item]) => [key, scrubValue(item)]));
        return value;
      };
      const scrubMarkers = (record) => scrubValue(record);
      const blueEvents = visibleEvents.map(scrubMarkers);
      const blueAlerts = alerts.map(scrubMarkers);
      const blue = visibleEvents.length ? await agent.chooseBlue({
        scenario: { kind: 'caldera', surface: source, objective: plan.objective, target: plan.scope.host },
        events: blueEvents, alerts: blueAlerts, learnedCues: [], reviewNotes
      }) : { flaggedIds: [], reason: 'No event carrying this action marker was returned; event absence is unmeasured.' };
      const validEventIds = new Set(visibleEvents.map((event) => event.id));
      turn.blue = { ...blue, flaggedIds: (blue.flaggedIds ?? []).filter((id) => validEventIds.has(id)), reviewNotes, agenticCoverage: [] };
      const blueDetected = turn.blue.flaggedIds.length > 0;
      const findings = [];
      if (!linkSucceeded) findings.push({ id: 'f' + step.index + '-red', type: 'missing_data', step: step.index, eventId: null,
        title: 'Caldera did not return a successful receipt for this action', source: 'MITRE Caldera operation link', cues: [],
        nextAction: 'Review this ordered action in Caldera before judging telemetry or detection.' });
      if (linkSucceeded && !events.length) findings.push({ id: 'f' + step.index + '-telemetry', type: 'missing_data', step: step.index, eventId: null,
        title: 'No SIEM/EDR event with this action marker was observed', source, cues: [],
        nextAction: 'Check endpoint collection and marker extraction; event absence is unmeasured without an ingestion watermark.' });
      if (attributed && !blueDetected) findings.push({ id: 'f' + step.index + '-blue', type: 'miss', step: step.index,
        eventId: visibleEvents[0]?.id ?? null, title: 'Blue did not flag the causally linked action event', source,
        cues: visibleEvents[0]?.cues ?? [], nextAction: 'Tune the hunt using this linked event, then repeat the approved action sequence.' });
      if (attributed && blueDetected && !alerts.length) findings.push({ id: 'f' + step.index + '-alert', type: 'missing_data', step: step.index,
        eventId: visibleEvents[0]?.id ?? null, title: 'No alert linked to the action event was observed', source,
        cues: visibleEvents[0]?.cues ?? [], nextAction: 'Check the active rule and alert-to-event marker mapping; alert absence is unmeasured without an ingestion watermark.' });
      const purple = await agent.choosePurple({ step: { kind: 'caldera', step: step.index }, evidence: {
        sourceKind: 'external_' + telemetryStatus.provider, source, eventIds: visibleEvents.map((event) => event.id),
        rawArtifactHash: external.provenance?.rawArtifactHash ?? null, rawArtifact: null,
        redReceiptHash: receiptBody.recordHash, redLinkId: link?.id ?? null, externalAlerts: alerts,
        externalTelemetry: turn.externalTelemetry, blueFlaggedIds: turn.blue.flaggedIds,
        sharedReviewNotes: reviewNotes, correlationStrength: turn.observation.correlationStrength
      }, findings });
      turn.purple = purple; turn.findings = findings; run.findings.push(...findings);
      turn.judgment = { status: !attributed ? 'missing_data' : blueDetected ? 'detected' : 'missed',
        detected: Boolean(attributed && blueDetected), falsePositive: null,
        attribution: attributed ? 'verified_to_caldera_link' : 'unmeasured', linkedAlertCount: alerts.length };
      turn.detection = { status: alerts.length ? 'linked_alert_received' : 'not_measured', rule: null,
        matchedIds: alerts.map((alert) => alert.id), sourceKind: 'external_' + telemetryStatus.provider,
        note: 'Only action-marker-linked alerts count. Rule revision and complete alert absence are not measured.' };
      externalRuns.push(external);
      summaries.push({ actionId: step.actionId, abilityId: step.abilityId, actionLabel: step.label, linkId: link?.id ?? null,
        attributed: Boolean(attributed), blueDetected: Boolean(attributed && blueDetected),
        linkedAlerts: alerts.length, eventIds: events.map((event) => event.id), alertIds: alerts.map((alert) => alert.id) });
      await checkpoint('purple_review_' + step.index);
    }
    const allEvents = run.turns.flatMap((turn) => turn.events);
    const allAlerts = run.turns.flatMap((turn) => turn.alerts);
    const attributedTurns = run.turns.filter((turn) => turn.judgment.attribution === 'verified_to_caldera_link');
    const hits = attributedTurns.filter((turn) => turn.judgment.detected).length;
    const misses = attributedTurns.filter((turn) => turn.judgment.status === 'missed').length;
    run.externalTelemetry = { status: 'queried', provider: telemetryStatus.provider,
      eventStatus: allEvents.length ? 'marker_events_verified' : 'marker_events_not_observed',
      alertDeliveryStatus: allAlerts.length ? 'linked_alerts_received' : 'unmeasured',
      eventCount: allEvents.length, alertCount: allAlerts.length,
      correlationStrength: 'run_and_action_marker', attribution: attributedTurns.length + '/' + plan.steps.length + '_actions_verified',
      completeness: externalRuns.map((item) => item.completeness ?? null),
      provenance: externalRuns.map((item) => item.provenance ?? null) };
    run.alertDelivery = { status: allAlerts.length ? 'linked_alerts_received' : 'unmeasured',
      sourceKind: 'external_' + telemetryStatus.provider, alertCount: allAlerts.length };
    run.score = { planned: plan.steps.length, testable: attributedTurns.length,
      missingData: plan.steps.length - attributedTurns.length, hits, misses, falsePositives: null,
      candidateEvents: allEvents.length, candidateFlaggedEvents: hits, externalAlerts: allAlerts.length,
      markerMatchedEvents: allEvents.length,
      verifiedSourceEvents: attributedTurns.reduce((total, turn) => total + turn.events.length, 0),
      verifiedActions: attributedTurns.length, blueDetectedActions: hits, linkedExternalAlerts: allAlerts.length,
      ruleMatches: null, ruleNoise: null, analyticGaps: null, precision: null, recall: null,
      outcome: attributedTurns.length === plan.steps.length ? 'attributed_evidence' : 'incomplete',
      alertDelivery: run.alertDelivery.status, response: 'not_measured', correlationStrength: 'run_and_action_marker' };
    if (run.retest) {
      run.retest.after = { actions: summaries, attributedActions: attributedTurns.length,
        detectedActions: hits, candidateEvents: allEvents.length, candidateFlaggedEvents: hits, externalAlerts: allAlerts.length,
        verifiedSourceEvents: attributedTurns.reduce((total, turn) => total + turn.events.length, 0) };
      const beforeByAbility = new Map((run.retest.before?.actions ?? []).map((action) => [action.abilityId, action]));
      const comparisons = summaries.map((after) => {
        const before = beforeByAbility.get(after.abilityId);
        if (!before?.attributed || !after.attributed) return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'unmeasured' };
        if ((before.linkedAlerts ?? 0) === 0 && after.linkedAlerts > 0) return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'alerting_improved' };
        if ((before.linkedAlerts ?? 0) > 0 && after.linkedAlerts === 0) return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'alerting_regressed' };
        if (!before.blueDetected && after.blueDetected) return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'blue_review_improved' };
        if (before.blueDetected && !after.blueDetected) return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'blue_review_regressed' };
        return { abilityId: after.abilityId, actionLabel: after.actionLabel, status: 'no_change_observed' };
      });
      const statuses = new Set(comparisons.map((item) => item.status));
      run.retest.comparison = { actions: comparisons,
        outcome: ['alerting_improved', 'blue_review_improved'].some((status) => statuses.has(status)) ? 'improvement_observed'
          : ['alerting_regressed', 'blue_review_regressed'].some((status) => statuses.has(status)) ? 'regression_observed'
            : statuses.size === 1 && statuses.has('no_change_observed') ? 'no_change_observed' : 'unmeasured',
        conclusion: 'Comparison uses only actions with a successful Caldera link and matching run/action markers in both runs. An operator-applied change is recorded, not independently verified as its cause.' };
    }
    run.evidenceArtifact = { sourceKind: 'external_' + telemetryStatus.provider, correlationId: plan.id,
      rawArtifactHash: digest(externalRuns.map((item) => item.provenance?.rawArtifactHash ?? null)),
      rawArtifact: null, eventIds: allEvents.map((event) => event.id), alertIds: allAlerts.map((alert) => alert.id),
      actionEvidence: summaries, collectedAt: new Date().toISOString(), externalTelemetry: run.externalTelemetry,
      redReceiptHash: receiptBody.recordHash };
    if (run.calderaOperation.sourceId && caldera.deleteCorrelationSource) {
      try { run.calderaOperation.sourceCleanup = await caldera.deleteCorrelationSource(run.calderaOperation.sourceId); }
      catch (error) { run.calderaOperation.sourceCleanup = { status: 'failed', error: String(error.message ?? 'Source cleanup failed.').slice(0, 200) }; }
    }
    run.status = 'complete'; run.completedAt = new Date().toISOString();
    await checkpoint('complete'); return run;
  } catch (error) {
    if (['dispatching', 'submitted', 'verified'].includes(run.calderaOperation?.status)) {
      const canRefresh = run.calderaOperation.status === 'dispatching' || run.calderaOperation.status === 'verified';
      if (canRefresh) {
        run.status = 'pending';
        run.failure = { phase: 'red_operation', message: run.calderaOperation.status === 'dispatching'
          ? 'Caldera dispatch did not return a verifiable receipt. Refresh to search for this exact operation name; this plan will not be resubmitted.'
          : 'The Caldera operation response was interrupted. Refresh the saved operation; no new operation will be started.', at: new Date().toISOString() };
        run.completedAt = null;
        try { await checkpoint(run.calderaOperation.status === 'dispatching' ? 'dispatch_outcome_unknown' : 'operation_refresh_required'); } catch {}
        return run;
      }
    }
    run.status = 'incomplete'; run.failure = { phase: run.stage, message: String(error.message ?? 'Caldera run failed.').slice(0, 400), at: new Date().toISOString() };
    try { await checkpoint('incomplete:' + run.stage); } catch {}
    error.partialRun = structuredClone(run); throw error;
  }
}
