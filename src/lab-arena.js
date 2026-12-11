import { createHash, randomUUID } from 'node:crypto';
import { assessAgenticCoverage } from './blue-skills.js';
import { createModelAgent } from './agents.js';
import { createLabRuleFromCue, evaluateLabRule } from './lab-rules.js';

const LAB_ID = 'violetloop-disposable-container-lab';
const SCOPE_TTL_MS = 30 * 60 * 1000;

const LAB_ACTIONS = [
  { id: 'read_restricted_record', label: 'Read restricted decoy report', surface: 'Container stdout audit log',
    resourceId: 'restricted-report-001', expectedCues: ['restricted record', 'restricted data'], risk: 'Read-only' },
  { id: 'read_sensitive_case_file', label: 'Read sensitive decoy case file', surface: 'Container stdout audit log',
    resourceId: 'sensitive-case-001', expectedCues: ['sensitive case file', 'restricted data'], risk: 'Read-only' }
];

function cleanBrief(value, label, maxLength) {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const result = value.trim().replace(/\s+/g, ' ');
  if (result.length < 12 || result.length > maxLength) throw new Error(`${label} must be between 12 and ${maxLength} characters.`);
  return result;
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function hashRecord(record, ledger) {
  const body = {
    id: randomUUID(),
    role: 'red',
    toolId: record.toolId,
    toolVersion: 'container-lab-tool-1.0.0',
    skillId: record.skillId,
    skillVersion: '1.0.0',
    arguments: record.arguments,
    inputHash: digest(record.input),
    outputHash: digest(record.output),
    eventIds: record.eventIds ?? [],
    sourceKind: 'container_lab',
    status: 'completed',
    agentReason: record.reason.slice(0, 240),
    createdAt: new Date().toISOString(),
    previousHash: ledger.at(-1)?.recordHash ?? null
  };
  body.recordHash = digest(body);
  ledger.push(body);
  return body;
}

function buildSkill(action) {
  return {
    id: action.id,
    version: '1.0.0',
    name: action.label,
    surface: action.surface,
    objective: `Create one auditable read of the seeded ${action.label.toLowerCase()} inside the disposable lab.`,
    applicability: `Only the VioletLoop container instance approved in the exercise plan.`,
    prerequisites: ['The plan is approved for the current disposable lab instance.', 'The lab contains the seeded test principal and decoy record.'],
    procedure: ['Read the approved skill before execution.', 'Use execute_lab_behavior once with this skill ID.', 'Let the independent observer collect the container audit log.'],
    expectedObservable: { source: 'Docker container stdout audit log', eventType: 'record.read', operation: 'read', resourceClassification: 'restricted', eventCount: 1 },
    control: { purpose: 'Compare with one separately generated public-record access event.' },
    cleanup: 'No record is modified. Stop or reset the disposable container to clear its in-memory state.',
    stopConditions: ['The lab instance differs from the reviewed scope.', 'The seeded record or principal is unavailable.', 'The action ID is not in the approved plan.'],
    executionMode: 'container_lab'
  };
}

function normalizeAuditEvent(event, index) {
  if (!event || typeof event.id !== 'string' || typeof event.timestamp !== 'string' ||
      event.sourceKind !== 'container_lab' || typeof event.runId !== 'string' ||
      typeof event.correlationId !== 'string' || typeof event.eventType !== 'string' ||
      typeof event.resourceClassification !== 'string') throw new Error('Audit source returned an invalid event.');
  const isRestricted = event.resourceClassification === 'restricted';
  const resourceCue = event.resourceId === 'sensitive-case-001' ? 'sensitive case file'
    : isRestricted ? 'restricted record' : 'public record';
  const cues = event.eventType === 'record.read'
    ? isRestricted
      ? [resourceCue, 'restricted data', event.outcome === 'success' ? 'successful read' : 'denied access']
      : [resourceCue, 'routine access', event.outcome === 'success' ? 'successful read' : 'denied access']
    : ['identity response', event.outcome === 'success' ? 'completed response' : 'failed response'];
  return {
    id: event.id,
    step: 1,
    time: event.timestamp,
    subject: event.principalId,
    principalId: event.principalId,
    surface: 'Container stdout audit log',
    source: event.source,
    sourceKind: event.sourceKind,
    activity: event.activity,
    cues,
    eventType: event.eventType,
    operation: event.operation,
    actionId: event.actionId,
    resourceId: event.resourceId,
    resourceType: event.resourceType,
    resourceClassification: event.resourceClassification,
    outcome: event.outcome,
    bytesRead: event.bytesRead,
    contentHash: event.contentHash,
    correlationId: event.correlationId,
    userAgent: event.userAgent,
    labInstanceId: event.labInstanceId
  };
}

function makeFindings({ redEvent, controlEvent, detectionIds, blueIds, redBlueMatched = null, controlBlueMatched = null, source }) {
  const findings = [];
  if (!redEvent) {
    findings.push({ id: 'f1-missing_data', type: 'missing_data', step: 1, eventId: null,
      title: 'Red behavior was not observed in the container audit log', source, cues: [],
      nextAction: 'Check the action receipt and audit source before judging detection.' });
    return findings;
  }
  if (!detectionIds.includes(redEvent.id)) findings.push({ id: 'f1-analytic_gap', type: 'analytic_gap', step: 1,
    eventId: redEvent.id, title: 'Restricted record access did not match the active analytic', source,
    cues: redEvent.cues, nextAction: 'Review the logged resource classification against the local analytic.' });
  if (controlEvent && detectionIds.includes(controlEvent.id)) findings.push({ id: 'f1-alert_false_positive', type: 'alert_false_positive', step: 1,
    eventId: controlEvent.id, title: 'The analytic also matched the public control event', source,
    cues: controlEvent.cues, nextAction: 'Keep the detection specific to restricted resources.' });
  if (!(redBlueMatched ?? blueIds.includes(redEvent.id))) findings.push({ id: 'f1-miss', type: 'miss', step: 1,
    eventId: redEvent.id, title: 'Blue did not flag the restricted access event', source,
    cues: redEvent.cues, nextAction: 'Review the observed event against the Blue decision.' });
  if (controlEvent && (controlBlueMatched ?? blueIds.includes(controlEvent.id))) findings.push({ id: 'f1-false_positive', type: 'false_positive', step: 1,
    eventId: controlEvent.id, title: 'Blue flagged the public control event', source,
    cues: controlEvent.cues, nextAction: 'Review whether the public event provides enough context to close it as routine.' });
  return findings;
}

function scoreLab({ redEvent, controlEvent, detectionIds, blueIds, redBlueMatched = null, controlBlueMatched = null }) {
  const testable = redEvent ? 1 : 0;
  const hit = redEvent && (redBlueMatched ?? blueIds.includes(redEvent.id)) ? 1 : 0;
  const falsePositive = controlEvent && (controlBlueMatched ?? blueIds.includes(controlEvent.id)) ? 1 : 0;
  const alert = redEvent && detectionIds.includes(redEvent.id) ? 1 : 0;
  const alertNoise = controlEvent && detectionIds.includes(controlEvent.id) ? 1 : 0;
  const count = hit + falsePositive;
  return {
    planned: 1,
    testable,
    missingData: 1 - testable,
    hits: hit,
    misses: testable - hit,
    falsePositives: falsePositive,
    ruleMatches: alert,
    ruleNoise: alertNoise,
    analyticGaps: testable - alert,
    precision: count ? hit / count : 0,
    recall: testable ? hit / testable : null,
    outcome: testable ? 'reviewed' : 'incomplete',
    alertDelivery: 'not_measured',
    response: 'not_measured'
  };
}

function makeLocalAlerts(events, matchedIds, rule) {
  const matched = new Set(matchedIds);
  return events.filter((event) => matched.has(event.id)).map((event) => ({
    id: randomUUID(),
    sourceKind: 'violetloop_local_analytic',
    analyticId: rule.id,
    analyticVersion: rule.version,
    eventId: event.id,
    eventTime: event.time,
    createdAt: new Date().toISOString(),
    severity: event.resourceClassification === 'restricted' ? 'medium' : 'low',
    title: rule.label,
    principalId: event.principalId,
    resourceId: event.resourceId,
    outcome: event.outcome
  }));
}

async function saveCheckpoint(run, phase, onCheckpoint) {
  run.stage = phase;
  run.updatedAt = new Date().toISOString();
  run.checkpoints.push({ phase, at: run.updatedAt });
  if (onCheckpoint) await onCheckpoint(structuredClone(run));
}

export async function createContainerLabPlan({ objective, environment, provider, model, lab, scopeConfirmed,
  learningHistory = [], telemetryBinding = null, agentFactory = createModelAgent } = {}) {
  if (scopeConfirmed !== true) throw new Error('Confirm that this plan may act only inside the disposable VioletLoop container lab.');
  if (!['openai', 'ollama'].includes(provider)) throw new Error('Choose OpenAI API or local Ollama.');
  const normalizedObjective = cleanBrief(objective, 'Objective', 240);
  const normalizedEnvironment = cleanBrief(environment, 'Environment', 400);
  const scope = await lab.scope();
  if (scope.labId !== LAB_ID || !scope.containerId || scope.isolation?.internalNetwork !== true ||
      scope.isolation?.readOnlyRoot !== true || scope.isolation?.hostMounts !== false ||
      scope.isolation?.publishedPorts !== false || scope.isolation?.capabilitiesDropped !== true ||
      scope.isolation?.noNewPrivileges !== true) throw new Error('The target does not satisfy the approved isolated-lab scope.');
  if (scope.principalEnabled !== true) throw new Error('Reset the disposable lab before planning another Red behavior.');
  const scenario = { kind: 'container_lab', name: 'VioletLoop disposable container lab', surface: 'Container stdout audit log',
    objective: normalizedObjective, environment: normalizedEnvironment };
  if (!Array.isArray(learningHistory) || learningHistory.length > 5) throw new Error('Adaptive planning accepts up to five reviewed runs.');
  const safeHistory = learningHistory.map((item) => {
    if (!item || typeof item.runId !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.runId) ||
        (item.actionId && !LAB_ACTIONS.some((action) => action.id === item.actionId)) ||
        !Array.isArray(item.findingTypes) || item.findingTypes.some((type) =>
          !['missing_data', 'analytic_gap', 'alert_false_positive', 'miss', 'false_positive'].includes(type))) {
      throw new Error('Prior collaboration evidence is not valid for adaptive planning.');
    }
    return {
      runId: item.runId,
      objective: typeof item.objective === 'string' ? item.objective.slice(0, 240) : '',
      actionId: item.actionId ?? null,
      actionLabel: typeof item.actionLabel === 'string' ? item.actionLabel.slice(0, 120) : '',
      blueOutcome: typeof item.blueOutcome === 'string' ? item.blueOutcome.slice(0, 80) : 'not_measured',
      blueReason: typeof item.blueReason === 'string' ? item.blueReason.slice(0, 240) : '',
      purpleSummary: typeof item.purpleSummary === 'string' ? item.purpleSummary.slice(0, 240) : '',
      findingTypes: [...new Set(item.findingTypes)],
      recommendations: Array.isArray(item.recommendations) ? item.recommendations.slice(0, 3)
        .map((reason) => String(reason).slice(0, 180)) : [],
      externalTelemetryStatus: typeof item.externalTelemetryStatus === 'string' ? item.externalTelemetryStatus.slice(0, 40) : 'not_measured'
    };
  });
  const agent = agentFactory(provider, model);
  const decision = await agent.chooseLabPlan({ scenario, available: LAB_ACTIONS, learningHistory: safeHistory });
  const action = LAB_ACTIONS.find((item) => item.id === decision.actionId);
  if (!action) throw new Error('The model selected an action outside the container-lab registry.');
  const approvedAt = new Date();
  return {
    id: randomUUID(),
    kind: 'container_lab',
    createdAt: approvedAt.toISOString(),
    objective: normalizedObjective,
    environment: normalizedEnvironment,
    provider,
    model,
    rationale: decision.reason,
    strategy: decision.strategy ?? 'Use the reviewed scope to gather the expected audit evidence.',
    adaptationReason: decision.adaptationReason ?? (safeHistory.length
      ? 'Prior Blue and Purple review summaries informed this plan.' : 'Initial plan; no prior collaboration review was supplied.'),
    adaptedFromRunId: safeHistory.at(-1)?.runId ?? null,
    learningHistory: safeHistory,
    telemetryBinding: telemetryBinding?.status === 'configured' ? structuredClone(telemetryBinding) : null,
    agentMeta: decision.meta,
    scope: {
      labId: scope.labId,
      instanceId: scope.instanceId,
      containerId: scope.containerId,
      imageId: scope.imageId,
      principalEnabled: scope.principalEnabled,
      target: scope.target,
      authorization: 'user_confirmed_disposable_local_lab',
      approvedAt: approvedAt.toISOString(),
      expiresAt: new Date(approvedAt.getTime() + SCOPE_TTL_MS).toISOString(),
      allowedActionIds: [action.id],
      restrictions: ['No host mounts', 'No published host ports', 'Internal network only', 'No arbitrary command or URL tools']
    },
    steps: [{ actionId: action.id, label: action.label, surface: action.surface,
      source: 'Docker container stdout audit log', activity: action.label,
      expectedCues: [...action.expectedCues], expectedEventFields: ['eventType', 'principalId', 'resourceId', 'resourceClassification', 'outcome', 'time'],
      expectedEvents: 1, analytic: 'versioned local rule' }],
    expectedOutcome: 'success',
    exercise: scenario
  };
}

export async function runContainerLabExercise({ plan, provider, model, lab, ruleStore, onCheckpoint,
  agentFactory = createModelAgent, telemetry = null, runId = randomUUID(), sharedReviewNotes = [], ruleOverride = null,
  preActivity = null, beforeRedAction = null, previousRun = null, improvement = null } = {}) {
  if (!plan || plan.kind !== 'container_lab' || plan.provider !== provider || plan.model !== model) throw new Error('Review a container-lab plan with the selected model before running it.');
  if (Date.parse(plan.scope?.expiresAt) <= Date.now()) throw new Error('The approved lab scope expired; review a new plan.');
  if (plan.scope?.labId !== LAB_ID || !Array.isArray(plan.scope.allowedActionIds) || plan.scope.allowedActionIds.length !== 1) throw new Error('The approved scope is invalid.');
  const action = LAB_ACTIONS.find((item) => item.id === plan.steps?.[0]?.actionId && item.id === plan.scope.allowedActionIds[0]);
  if (!action) throw new Error('The plan includes a behavior outside the container-lab registry.');
  const currentTelemetryBinding = telemetry?.status?.() ?? { status: 'not_configured' };
  if (JSON.stringify(plan.telemetryBinding ?? { status: 'not_configured' }) !==
      JSON.stringify(plan.telemetryBinding ? currentTelemetryBinding : { status: 'not_configured' })) {
    throw new Error('The telemetry connector changed after plan review; review a new plan.');
  }
  const activeTelemetry = plan.telemetryBinding ? telemetry : null;
  const currentScope = await lab.scope();
  if (currentScope.instanceId !== plan.scope.instanceId || currentScope.containerId !== plan.scope.containerId) throw new Error('The lab instance changed after plan approval; review a new plan.');
  if (currentScope.principalEnabled !== true) throw new Error('Reset the disposable lab before running another Red behavior.');

  const createdAt = new Date().toISOString();
  const run = {
    id: runId,
    kind: 'container_lab',
    status: 'running',
    stage: 'approved',
    createdAt,
    updatedAt: createdAt,
    scenarioId: 'container_lab',
    scenarioName: plan.objective,
    objective: plan.objective,
    environment: plan.environment,
    seed: null,
    provider,
    model,
    redMode: provider,
    blueMode: provider,
    purpleMode: provider,
    agentModels: { plan: model, red: model, blue: model, purple: model },
    agentProviders: { plan: provider, red: provider, blue: provider, purple: provider },
    plan: structuredClone(plan),
    scope: structuredClone(plan.scope),
    ...(previousRun ? { retestOf: previousRun.id, iteration: (previousRun.iteration ?? 1) + 1,
      improvement: structuredClone(improvement), sharedReviewNotes: [...sharedReviewNotes] }
      : plan.adaptedFromRunId ? { adaptedFromRunId: plan.adaptedFromRunId, iteration: plan.learningHistory.length + 1 } : { iteration: 1 }),
    checkpoints: [],
    toolLedger: [],
    turns: [],
    findings: [],
    score: scoreLab({ redEvent: null, controlEvent: null, detectionIds: [], blueIds: [] }),
    rule: structuredClone(ruleOverride ?? await ruleStore.get()),
    localCase: null,
    alertDelivery: { status: 'not_measured' },
    externalTelemetry: { status: activeTelemetry ? 'pending' : 'not_configured' },
    response: { status: (preActivity || beforeRedAction) ? 'in_progress' : 'not_proposed', target: 'seeded test principal in disposable lab' }
  };
  let phase = 'approved';
  const checkpoint = async (nextPhase = phase) => saveCheckpoint(run, nextPhase, onCheckpoint);
  try {
    await checkpoint('approved');
    phase = 'red_skill_review';
    const agent = agentFactory(provider, model);
    const red = agent;
    const skill = buildSkill(action);
    const scenario = plan.exercise;
    const redDecision = await red.chooseRed({ scenario, available: [action], step: 1, skillCatalog: [skill] });
    if (redDecision.toolCall?.name !== 'read_skill' || redDecision.toolCall.arguments?.skillId !== action.id) throw new Error('Red did not inspect the approved lab skill.');
    hashRecord({ toolId: 'read_skill', skillId: action.id, arguments: redDecision.toolCall.arguments,
      input: { actionId: action.id, scopeInstanceId: plan.scope.instanceId }, output: skill, reason: redDecision.reason }, run.toolLedger);
    run.turns.push({ step: 1, red: { label: action.label, reason: redDecision.reason, skill, toolCalls: [run.toolLedger.at(-1)] }, events: [],
      observation: null, detection: null, blue: { flaggedIds: [], reason: 'Not reviewed yet.', agenticCoverage: [] },
      judgment: { status: 'missing_data', detected: false, falsePositive: false }, truth: { redEventId: null, normalEventId: null },
      delivery: { status: 'not_measured' }, response: { status: (preActivity || beforeRedAction) ? 'in_progress' : 'not_proposed' } });
    run.turns[0].expectation = {
      source: 'Docker container stdout audit log', expectedEvents: 2 + ((preActivity || beforeRedAction) ? 1 : 0),
      expectedEventFields: ['eventType', 'principalId', 'resourceId', 'resourceClassification', 'outcome', 'time']
    };
    const turn = run.turns[0];
    await checkpoint(phase);

    phase = 'red_action';
    const execution = await red.chooseRed({ scenario, available: [action], step: 1, loadedSkill: skill, skillCatalog: [skill] });
    if (execution.toolCall?.name !== 'execute_lab_behavior' || execution.toolCall.arguments?.skillId !== action.id) throw new Error('Red requested a tool outside the approved lab action.');
    let activityBeforeRed = preActivity;
    if (beforeRedAction) {
      phase = 'response_action';
      await checkpoint(phase);
      activityBeforeRed = await beforeRedAction({ runId, instanceId: plan.scope.instanceId, containerId: plan.scope.containerId });
      turn.response = { status: 'applied', eventId: activityBeforeRed?.eventId ?? null };
      run.response = { status: 'applied', target: 'red-test-user in disposable lab', eventId: activityBeforeRed?.eventId ?? null };
      if (run.improvement?.type === 'contain_test_principal') run.improvement.actionEventId = activityBeforeRed?.eventId ?? null;
      await checkpoint(phase);
    }
    phase = 'red_action';
    const redCorrelationId = randomUUID();
    const expectedOutcome = plan.expectedOutcome ?? 'success';
    const actionResult = await lab.executeBehavior({ actionId: action.id, runId, correlationId: redCorrelationId,
      instanceId: plan.scope.instanceId, containerId: plan.scope.containerId, expectedOutcome });
    const completedRead = expectedOutcome === 'success' && actionResult.status === 'completed' &&
      Number.isInteger(actionResult.bytesRead) && actionResult.bytesRead > 0 && /^[0-9a-f]{64}$/.test(actionResult.contentHash ?? '');
    const deniedRead = expectedOutcome === 'denied' && actionResult.status === 'denied' && actionResult.httpStatus === 403 &&
      actionResult.bytesRead === 0 && actionResult.contentHash === null;
    if (!(completedRead || deniedRead) || actionResult.actionId !== action.id || actionResult.resourceId !== action.resourceId) {
      throw new Error('The target did not confirm the exact approved file read.');
    }
    const redReceipt = hashRecord({ toolId: 'execute_lab_behavior', skillId: action.id, arguments: execution.toolCall.arguments,
      input: { actionId: action.id, runId, correlationId: redCorrelationId, labInstanceId: plan.scope.instanceId },
      output: actionResult, eventIds: actionResult.eventId ? [actionResult.eventId] : [], reason: execution.reason }, run.toolLedger);
    turn.red.reason = execution.reason;
    turn.red.toolCalls.push(redReceipt);
    turn.red.actionReceipt = { status: actionResult.status, correlationId: redCorrelationId, completedAt: new Date().toISOString(),
      receiptHash: redReceipt.recordHash, sourceKind: 'container_lab' };
    await checkpoint(phase);

    phase = 'benign_control';
    const controlCorrelationId = randomUUID();
    await lab.runControl({ runId, correlationId: controlCorrelationId, instanceId: plan.scope.instanceId, containerId: plan.scope.containerId });
    turn.controlReceipt = { correlationId: controlCorrelationId, sourceKind: 'container_lab', status: 'completed' };
    await checkpoint(phase);

    phase = 'audit_collection';
    const collected = await lab.collectAudit(runId, plan.scope.instanceId, plan.scope.containerId);
    const allowedCorrelations = new Set([redCorrelationId, controlCorrelationId, ...(activityBeforeRed ? [activityBeforeRed.correlationId] : [])]);
    if (collected.events.some((event) => event.runId !== runId || event.labInstanceId !== plan.scope.instanceId || !allowedCorrelations.has(event.correlationId))) {
      throw new Error('Audit source returned events outside the approved run and lab scope.');
    }
    const localEvents = collected.events.map(normalizeAuditEvent);
    const redEvent = localEvents.find((event) => event.correlationId === redCorrelationId && event.actionId === action.id &&
      event.resourceId === action.resourceId && event.outcome === expectedOutcome &&
      (expectedOutcome === 'denied' ? event.bytesRead === 0 && event.contentHash === null
        : event.bytesRead > 0 && event.contentHash === actionResult.contentHash)) ?? null;
    const controlEvent = localEvents.find((event) => event.correlationId === controlCorrelationId) ?? null;
    const responseEvent = activityBeforeRed ? localEvents.find((event) => event.correlationId === activityBeforeRed.correlationId) ?? null : null;
    if (activityBeforeRed && (!responseEvent || responseEvent.id !== activityBeforeRed.eventId || responseEvent.eventType !== 'identity.principal.disabled' ||
        responseEvent.principalId !== 'violetloop-responder' || responseEvent.outcome !== 'success' ||
        !redEvent || redEvent.outcome !== 'denied')) {
      throw new Error('The lab response did not create a verifiable denied-access retest event.');
    }
    const observedAt = collected.collectedAt ?? new Date().toISOString();
    let externalTelemetry;
    try {
      externalTelemetry = activeTelemetry?.collect
        ? await activeTelemetry.collect({ runId, startedAt: run.createdAt, endedAt: observedAt })
        : { status: 'not_configured', eventStatus: 'not_measured', alertDeliveryStatus: 'not_measured', events: [], alerts: [] };
    } catch (error) {
      externalTelemetry = { status: 'error', provider: activeTelemetry?.status?.().provider ?? null,
        eventStatus: 'not_measured', alertDeliveryStatus: 'not_measured', events: [], alerts: [],
        error: String(error.message ?? 'External telemetry collection failed.').slice(0, 240) };
    }
    const externalEvents = externalTelemetry.events ?? [];
    const externalAlerts = externalTelemetry.alerts ?? [];
    const events = [...localEvents, ...externalEvents];
    turn.events = events;
    turn.externalTelemetry = { status: externalTelemetry.status, provider: externalTelemetry.provider ?? null,
      eventStatus: externalTelemetry.eventStatus ?? 'not_measured', alertDeliveryStatus: externalTelemetry.alertDeliveryStatus ?? 'not_measured',
      eventCount: externalEvents.length, alertCount: externalAlerts.length, error: externalTelemetry.error ?? null,
      provenance: externalTelemetry.provenance ?? null };
    turn.truth = { redEventId: redEvent?.id ?? null, normalEventId: controlEvent?.id ?? null, sourceKind: 'correlation_join' };
    turn.observation = {
      source: 'Docker container stdout audit log',
      sourceKind: 'container_lab',
      expectedEvents: 2,
      observedEvents: localEvents.length,
      status: redEvent ? 'observed' : 'missing_data',
      provenance: { labId: collected.labId, instanceId: collected.instanceId, containerId: plan.scope.containerId,
        collector: collected.sourceKind, runId,
        collectedAt: observedAt, rawArtifactHash: collected.rawArtifactHash, eventIds: localEvents.map((event) => event.id) }
    };
    const activeRule = run.rule;
    const matchedIds = evaluateLabRule(localEvents, activeRule);
    const alerts = makeLocalAlerts(localEvents, matchedIds, activeRule);
    turn.alerts = alerts;
    turn.externalAlerts = externalAlerts;
    turn.detection = { status: redEvent ? 'evaluated' : 'not_testable', rule: activeRule,
      matchedIds, sourceKind: 'violetloop_local_analytic', alertIds: alerts.map((alert) => alert.id) };
    await checkpoint(phase);

    phase = 'blue_review';
    if (events.length) {
      const blueScenario = { kind: 'container_lab', surface: 'Docker stdout and configured external SIEM/EDR telemetry', objective: plan.objective };
      const blue = await agent.chooseBlue({ scenario: blueScenario, events, alerts: [...alerts, ...externalAlerts], learnedCues: [], reviewNotes: sharedReviewNotes });
      turn.blue = { ...blue, reviewNotes: [...sharedReviewNotes], agenticCoverage: assessAgenticCoverage(events) };
    } else {
      turn.blue = { flaggedIds: [], reason: 'No audit events were collected; Blue review is not testable.', agenticCoverage: assessAgenticCoverage([]) };
    }
    const externalRedIds = externalEvents.filter((event) => event.actionId === action.id && event.outcome === expectedOutcome &&
      (event.principalId === 'red-test-user' || event.correlationId === redCorrelationId)).map((event) => event.id);
    const externalControlIds = externalEvents.filter((event) => event.principalId === 'lab-observer' || event.correlationId === controlCorrelationId).map((event) => event.id);
    const redBlueMatched = Boolean(redEvent && [redEvent.id, ...externalRedIds].some((id) => turn.blue.flaggedIds.includes(id)));
    const controlBlueMatched = Boolean(controlEvent && [controlEvent.id, ...externalControlIds].some((id) => turn.blue.flaggedIds.includes(id)));
    turn.truth.externalRedEventIds = externalRedIds;
    turn.truth.externalControlEventIds = externalControlIds;
    const findings = makeFindings({ redEvent, controlEvent, detectionIds: matchedIds, blueIds: turn.blue.flaggedIds,
      redBlueMatched, controlBlueMatched, source: turn.observation.source });
    turn.judgment = {
      status: !redEvent ? 'missing_data' : redBlueMatched ? 'detected' : 'missed',
      detected: Boolean(redEvent && redBlueMatched),
      falsePositive: Boolean(controlEvent && controlBlueMatched)
    };
    run.findings = findings;
    await checkpoint(phase);

    phase = 'purple_review';
    const purple = await agent.choosePurple({ step: { kind: 'container_lab', step: 1 },
      evidence: { sourceKind: 'container_lab', source: turn.observation.source, eventIds: events.map((event) => event.id),
        rawArtifactHash: collected.rawArtifactHash, rawArtifact: collected.rawArtifact, redReceiptHash: redReceipt.recordHash,
        rule: activeRule, ruleMatches: matchedIds, localAlerts: alerts, externalAlerts,
        externalTelemetry: turn.externalTelemetry, blueFlaggedIds: turn.blue.flaggedIds,
        sharedReviewNotes,
        responseVerified: Boolean(activityBeforeRed && responseEvent && redEvent?.outcome === 'denied') }, findings });
    turn.purple = purple;
    turn.response = { status: activityBeforeRed ? 'contained_and_verified' : 'not_proposed', eventId: responseEvent?.id ?? null };
    run.response = { status: turn.response.status, target: 'red-test-user in disposable lab' };
    run.findings = findings;
    run.evidenceArtifact = { sourceKind: collected.sourceKind, rawArtifactHash: collected.rawArtifactHash,
      rawArtifact: collected.rawArtifact, eventIds: events.map((event) => event.id), collectedAt: observedAt,
      externalTelemetry: turn.externalTelemetry };
    run.externalTelemetry = turn.externalTelemetry;
    run.alertDelivery = { status: turn.externalTelemetry.alertDeliveryStatus,
      sourceKind: externalTelemetry.provider ? `external_${externalTelemetry.provider}` : 'not_configured',
      alertCount: externalAlerts.length, ...(turn.externalTelemetry.provenance ? { provenance: turn.externalTelemetry.provenance } : {}),
      ...(turn.externalTelemetry.error ? { error: turn.externalTelemetry.error } : {}) };
    run.score = scoreLab({ redEvent, controlEvent, detectionIds: matchedIds, blueIds: turn.blue.flaggedIds, redBlueMatched, controlBlueMatched });
    run.score.alertDelivery = turn.externalTelemetry.alertDeliveryStatus;
    run.score.response = activityBeforeRed ? turn.response.status : 'not_measured';
    if (activityBeforeRed) run.responseEvidence = { sourceKind: collected.sourceKind, eventIds: [responseEvent.id, redEvent.id],
      rawArtifactHash: collected.rawArtifactHash, collectedAt: observedAt };
    run.status = 'complete';
    run.completedAt = new Date().toISOString();
    await checkpoint(phase);
    return run;
  } catch (error) {
    run.status = 'incomplete';
    run.failure = { phase, message: String(error.message).slice(0, 400), at: new Date().toISOString() };
    try { await checkpoint(`incomplete:${phase}`); } catch {}
    error.partialRun = structuredClone(run);
    throw error;
  }
}

export async function improveAndRetestContainerLabRun({ previousRun, cue, responseAction, confirmed,
  lab, ruleStore, telemetry = null, onCheckpoint, agentFactory = createModelAgent } = {}) {
  if (confirmed !== true) throw new Error('Confirm the selected improvement and actual Red retest.');
  if (!previousRun || previousRun.kind !== 'container_lab' || previousRun.status !== 'complete') {
    throw new Error('A completed container-lab run is required before an improvement retest.');
  }
  if (Date.parse(previousRun.scope?.expiresAt) <= Date.now()) throw new Error('The approved lab scope expired; review a new plan.');
  const previousTurn = previousRun.turns?.[0];
  if (!previousTurn?.truth?.redEventId || previousTurn.observation?.status !== 'observed') {
    throw new Error('A captured Red action and audit record are required before retesting.');
  }
  const currentScope = await lab.scope();
  if (currentScope.instanceId !== previousRun.scope.instanceId || currentScope.containerId !== previousRun.scope.containerId) {
    throw new Error('The lab instance changed; review a new plan before retesting.');
  }
  const retestRunId = randomUUID();
  let beforeRedAction = null;
  let plan = structuredClone(previousRun.plan);
  let improvement;
  let candidateRule = null;
  if (typeof cue === 'string' && cue.trim()) {
    const previousRule = await ruleStore.get();
    candidateRule = createLabRuleFromCue({ previousRule, events: previousTurn.events, cue: cue.trim(), redEventId: previousTurn.truth.redEventId });
    plan.expectedOutcome = 'success';
    plan.scope.principalEnabled = true;
    improvement = { type: 'tune_local_analytic', cue: cue.trim(), fromRule: previousRule.id, toRule: candidateRule.id,
      activationStatus: 'pending_retest' };
  } else if (responseAction === 'contain_test_principal') {
    if (previousTurn.purple?.responseAction !== 'contain_test_principal') {
      throw new Error('Purple did not recommend this bounded lab response.');
    }
    if (currentScope.principalEnabled !== true) throw new Error('The seeded lab principal is already disabled; reset the lab before another response test.');
    const correlationId = randomUUID();
    plan.expectedOutcome = 'denied';
    beforeRedAction = async ({ runId, instanceId, containerId }) => {
      const result = await lab.containTestPrincipal({ runId, correlationId, instanceId, containerId });
      if (result.status !== 'completed' || result.enabled !== false || result.principalId !== 'red-test-user') {
        throw new Error('The lab did not verify the approved response action.');
      }
      improvement.actionEventId = result.eventId;
      return { correlationId, eventId: result.eventId };
    };
    improvement = { type: 'contain_test_principal', actionEventId: null };
  } else {
    throw new Error('Choose a supported local rule update or Purple-approved lab response.');
  }
  const sharedReviewNotes = [
    previousTurn.blue?.reason ? `Prior Blue result: ${previousTurn.blue.reason}` : null,
    previousTurn.purple?.summary ? `Prior Purple review: ${previousTurn.purple.summary}` : null,
    ...(previousTurn.purple?.recommendations ?? []).slice(0, 3).map((item) => `Purple recommendation: ${item.reason}`),
    candidateRule ? `Approved analytic change: match the observed “${cue.trim()}” cue and keep the benign control unmatched.`
      : 'Approved response: the seeded test principal was disabled; review the new access outcome.'
  ].filter(Boolean).map((note) => note.slice(0, 240)).slice(0, 5);
  const run = await runContainerLabExercise({ plan, provider: previousRun.provider, model: previousRun.model, lab,
    ruleStore, telemetry, onCheckpoint, agentFactory, runId: retestRunId, sharedReviewNotes,
    ...(candidateRule ? { ruleOverride: candidateRule } : {}), beforeRedAction, previousRun, improvement });
  let candidateRuleVerified = null;
  if (candidateRule) {
    const redEventId = run.turns[0]?.truth?.redEventId;
    const controlEventId = run.turns[0]?.truth?.normalEventId;
    candidateRuleVerified = Boolean(redEventId && run.turns[0].detection?.matchedIds.includes(redEventId) &&
      !(controlEventId && run.turns[0].detection.matchedIds.includes(controlEventId)));
    if (candidateRuleVerified) {
      await ruleStore.save(candidateRule);
      run.improvement.activationStatus = 'active_after_verified_retest';
    } else {
      run.improvement.activationStatus = 'kept_inactive_retest_failed';
      run.improvement.activationReason = !redEventId ? 'Red event not observed' : 'Candidate did not match Red or also matched the benign control';
    }
  }
  run.retest = {
    kind: 'actual_red_blue_retest',
    improvement: structuredClone(run.improvement),
    passed: candidateRule ? candidateRuleVerified : run.response?.status === 'contained_and_verified',
    sameApprovedAction: plan.steps[0].actionId === previousRun.plan.steps[0].actionId,
    previousRunId: previousRun.id,
    previousEvidenceHash: previousRun.evidenceArtifact.rawArtifactHash,
    currentEvidenceHash: run.evidenceArtifact.rawArtifactHash,
    sharedReviewNotes: [...sharedReviewNotes],
    previousEventIds: [...previousRun.evidenceArtifact.eventIds],
    currentEventIds: [...run.evidenceArtifact.eventIds],
    before: { ruleMatches: previousRun.score.ruleMatches, blueHits: previousRun.score.hits, blueMisses: previousRun.score.misses },
    after: { ruleMatches: run.score.ruleMatches, blueHits: run.score.hits, blueMisses: run.score.misses },
    completedAt: run.completedAt
  };
  await saveCheckpoint(run, 'retest_comparison', onCheckpoint);
  return run;
}

export function summarizeLabRunForPlanner(run) {
  if (!run || run.kind !== 'container_lab' || run.status !== 'complete') throw new Error('Adaptive planning needs a completed container-lab review.');
  const turn = run.turns?.[0];
  const actionId = run.plan?.steps?.[0]?.actionId;
  if (!turn || !LAB_ACTIONS.some((action) => action.id === actionId)) throw new Error('The prior run has no registered Red behavior to learn from.');
  return {
    runId: run.id,
    objective: run.objective ?? '',
    actionId,
    actionLabel: turn.red?.label ?? '',
    blueOutcome: turn.judgment?.status ?? 'not_measured',
    blueReason: turn.blue?.reason ?? '',
    purpleSummary: turn.purple?.summary ?? '',
    findingTypes: [...new Set((run.findings ?? []).map((finding) => finding.type))],
    recommendations: (turn.purple?.recommendations ?? []).slice(0, 3).map((item) => item.reason),
    externalTelemetryStatus: run.externalTelemetry?.status ?? 'not_measured'
  };
}

export function listContainerLabActions() { return structuredClone(LAB_ACTIONS); }
