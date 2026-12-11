import { randomUUID } from 'node:crypto';
import { createBaselineAgent, createModelAgent } from './agents.js';
import { createBriefExercise } from './brief.js';
import { assessAgenticCoverage } from './blue-skills.js';
import { createRedToolbox, RED_SKILL_VERSION, RED_TOOL_VERSION } from './red-tools.js';
import { getScenario } from './scenarios.js';

const TURNS = 4;

function evaluateDetection(events, rule) {
  const matchedIds = events.filter((event) => {
    const baselineMatch = !event.cues.includes('routine task') && event.cues.filter((cue) => cue !== 'routine task').length >= 2;
    return baselineMatch || (rule && event.cues.includes(rule.cue));
  }).map((event) => event.id);
  return { rule: rule ?? { kind: 'baseline', label: 'Two non-routine cues' }, matchedIds };
}

function scoreEpisode(turns) {
  const testable = turns.filter((turn) => turn.judgment.status !== 'missing_data').length;
  const missingData = turns.length - testable;
  const hits = turns.filter((turn) => turn.judgment.detected).length;
  const misses = testable - hits;
  const falsePositives = turns.filter((turn) => turn.judgment.falsePositive).length;
  const precision = hits + falsePositives ? hits / (hits + falsePositives) : 0;
  const recall = testable ? hits / testable : null;
  const outcome = missingData ? 'incomplete' : 'reviewed';
  const alerts = turns.filter((turn) => turn.detection?.matchedIds.includes(turn.truth.redEventId)).length;
  const alertFalsePositives = turns.filter((turn) => turn.detection?.matchedIds.includes(turn.truth.normalEventId)).length;
  return { planned: turns.length, testable, missingData, hits, misses, falsePositives,
    ruleMatches: alerts, ruleNoise: alertFalsePositives,
    alerts, alertFalsePositives, analyticGaps: testable - alerts,
    precision, recall, outcome };
}

function buildFindings(turns) {
  return turns.flatMap((turn) => {
    const findings = [];
    if (turn.judgment.status === 'missing_data') {
      findings.push({ type: 'missing_data', step: turn.step, eventId: null, title: 'Telemetry unavailable', source: turn.observation.source, cues: [], nextAction: 'Restore the data source, then start a new observation. Fixed-input replay cannot restore missing events.' });
      findings[0].id = `f${turn.step}-missing_data`;
      return findings;
    }
    const redEvent = turn.events.find((event) => event.id === turn.truth.redEventId);
    const normalEvent = turn.events.find((event) => event.id === turn.truth.normalEventId);
    if (!turn.detection.matchedIds.includes(turn.truth.redEventId)) findings.push({ type: 'analytic_gap', step: turn.step, eventId: turn.truth.redEventId, title: 'Detection rule missed activity', source: turn.observation.source, cues: redEvent.cues, nextAction: 'Tune a rule using a visible cue and replay the same events.' });
    if (turn.detection.matchedIds.includes(turn.truth.normalEventId)) findings.push({ type: 'alert_false_positive', step: turn.step, eventId: turn.truth.normalEventId, title: 'Detection rule matched normal activity', source: turn.observation.source, cues: normalEvent.cues, nextAction: 'Refine the rule against normal activity before adoption.' });
    if (!turn.judgment.detected) findings.push({ type: 'miss', step: turn.step, eventId: turn.truth.redEventId, title: 'Blue review missed activity', source: turn.observation.source, cues: redEvent.cues, nextAction: 'Review the analyst decision against the observed event.' });
    if (turn.judgment.falsePositive) findings.push({ type: 'false_positive', step: turn.step, eventId: turn.truth.normalEventId, title: 'Blue review flagged normal activity', source: turn.observation.source, cues: normalEvent.cues, nextAction: 'Check the decision against routine context.' });
    for (const finding of findings) finding.id = `f${turn.step}-${finding.type}`;
    return findings;
  });
}

export async function runEpisode({ scenarioId, objective, environment, seed, provider = null, redMode = 'baseline', blueMode = 'baseline', purpleMode = 'baseline',
  model = '', purpleModel = model, plan = null, retestOf = null, previousRun = null, detectionRule = null } = {}) {
  const resolvedId = scenarioId ?? (objective || environment ? 'custom' : undefined);
  const approvedPlan = previousRun?.plan ?? plan;
  const scenario = previousRun?.exercise ?? approvedPlan?.exercise ?? (resolvedId === 'custom'
    ? createBriefExercise({ objective, environment }) : getScenario(resolvedId));
  if (!scenario) throw new Error('Scenario not found.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 999999) throw new Error('Seed must be an integer from 0 to 999999.');
  if (provider !== null && !['openai', 'ollama'].includes(provider)) throw new Error('Choose OpenAI API or local Ollama.');
  const resolvedRedMode = previousRun?.redMode ?? provider ?? redMode;
  const resolvedBlueMode = provider ?? blueMode;
  const resolvedPurpleMode = provider ?? purpleMode;
  if (!['baseline', 'ollama', 'openai'].includes(resolvedRedMode) ||
      !['baseline', 'ollama', 'openai'].includes(resolvedBlueMode) ||
      !['baseline', 'ollama', 'openai'].includes(resolvedPurpleMode)) throw new Error('Invalid agent provider.');
  if (previousRun && (previousRun.scenarioId !== resolvedId || previousRun.seed !== seed)) throw new Error('Retest conditions differ from the previous run.');
  if (detectionRule !== null) {
    const validCue = typeof detectionRule === 'object' && !Array.isArray(detectionRule) &&
      Object.keys(detectionRule).length === 2 && detectionRule.kind === 'cue' &&
      typeof detectionRule.cue === 'string' && detectionRule.cue.length <= 80 &&
      previousRun?.turns.some((turn) => turn.events.some((event) => event.cues.includes(detectionRule.cue)));
    if (!validCue) throw new Error('Detection rule must use a cue from the recorded telemetry.');
  }

  const createAgent = (mode, selectedModel = model) => mode === 'baseline'
    ? createBaselineAgent() : createModelAgent(mode, selectedModel);
  const red = previousRun ? null : createAgent(resolvedRedMode);
  const blue = createAgent(resolvedBlueMode);
  const purple = createAgent(resolvedPurpleMode, purpleModel);
  const replayedRedModel = previousRun?.agentModels?.red
    ?? previousRun?.turns?.find((turn) => turn.red?.meta?.model)?.red.meta.model
    ?? previousRun?.model ?? null;
  const agentModels = {
    plan: approvedPlan?.model ?? null,
    red: resolvedRedMode !== 'baseline' ? (previousRun ? replayedRedModel : model) : null,
    blue: resolvedBlueMode !== 'baseline' ? model : null,
    purple: resolvedPurpleMode !== 'baseline' ? purpleModel : null
  };
  const agentProviders = {
    plan: approvedPlan?.provider ?? (approvedPlan?.mode === 'baseline' ? null : approvedPlan?.mode) ?? null,
    red: resolvedRedMode === 'baseline' ? null : resolvedRedMode,
    blue: resolvedBlueMode === 'baseline' ? null : resolvedBlueMode,
    purple: resolvedPurpleMode === 'baseline' ? null : resolvedPurpleMode
  };
  const learnedCues = [];
  const previousPlan = previousRun?.redPlan ?? [];
  const chosen = new Set();
  const turns = [];
  const redPlan = [];
  const priorRedObservations = [];
  const toolLedger = previousRun ? structuredClone(previousRun.toolLedger ?? []) : [];

  for (let step = 1; step <= TURNS; step++) {
    let available = scenario.redActions.filter((action) => !chosen.has(action.id));
    if (approvedPlan) {
      const plannedStep = approvedPlan.steps?.[step - 1];
      available = scenario.redActions.filter((action) => action.id === plannedStep?.actionId);
      if (available.length !== 1) throw new Error('Approved plan does not match the exercise sequence.');
    }
    let redDecision;
    let action;
    let evidence;
    let skill = null;
    let toolCalls = [];
    if (previousRun) {
      redDecision = { ...previousPlan[step - 1], meta: previousRun.turns?.[step - 1]?.red?.meta ?? { mode: 'replay' } };
      if (!redDecision || !available.some((action) => action.id === redDecision.actionId)) throw new Error('Invalid Red plan for retest.');
      action = available.find((item) => item.id === redDecision.actionId);
      const previousTurn = previousRun.turns?.[step - 1];
      if (!previousTurn || previousTurn.truth?.actionId !== action.id || !Array.isArray(previousTurn.events)) {
        throw new Error('Retest evidence is invalid.');
      }
      evidence = {
        events: structuredClone(previousTurn.events),
        truth: structuredClone(previousTurn.truth),
        observation: structuredClone(previousTurn.observation ?? {
          source: action.source ?? scenario.source, expectedEvents: previousTurn.events.length,
          observedEvents: previousTurn.events.length, status: 'observed'
        })
      };
      skill = previousTurn.red?.skill ?? null;
      toolCalls = structuredClone(previousTurn.red?.toolCalls ?? []);
    } else {
      const toolbox = createRedToolbox({ scenario, actions: available, seed, step,
        previousHash: toolLedger.at(-1)?.recordHash ?? null });
      const readDecision = await red.chooseRed({ scenario, available, step,
        skillCatalog: toolbox.catalog, priorObservations: priorRedObservations });
      if (readDecision.toolCall?.name !== 'read_skill') throw new Error('Red must inspect a registered skill before execution.');
      const loaded = toolbox.invoke(readDecision.toolCall.name, readDecision.toolCall.arguments,
        { agentReason: readDecision.reason });
      skill = loaded.result;
      toolCalls.push(loaded.receipt);
      toolLedger.push(loaded.receipt);

      redDecision = await red.chooseRed({ scenario, available, step, loadedSkill: skill,
        skillCatalog: toolbox.catalog, priorObservations: priorRedObservations });
      if (redDecision.toolCall?.name !== 'simulate_behavior' ||
          redDecision.toolCall.arguments?.skillId !== skill.id) {
        throw new Error('Red must execute the skill it just inspected.');
      }
      const executed = toolbox.invoke(redDecision.toolCall.name, redDecision.toolCall.arguments,
        { agentReason: redDecision.reason });
      toolCalls.push(executed.receipt);
      toolLedger.push(executed.receipt);
      action = available.find((item) => item.id === skill.id);
      if (!action) throw new Error('Red executed a skill outside the approved plan.');
      evidence = { ...executed.result, truth: executed.oracle };
    }
    chosen.add(action.id);
    redPlan.push({ actionId: action.id, reason: redDecision.reason });
    const { events, truth, observation } = evidence;
    priorRedObservations.push({ step, events: structuredClone(events), observation: structuredClone(observation) });
    // The blue agent receives only visible telemetry. Ground truth stays in the arena.
    const blueDecision = observation.status === 'missing_data'
      ? { flaggedIds: [], reason: 'No telemetry available for review.', meta: { mode: 'not_evaluated' } }
      : await blue.chooseBlue({ scenario: { surface: scenario.surface }, events: structuredClone(events), learnedCues: [...learnedCues] });
    if (!Array.isArray(blueDecision.flaggedIds) || blueDecision.flaggedIds.some((id) => !events.some((event) => event.id === id))) {
      throw new Error('Blue selected an event outside the visible set.');
    }
    const flaggedIds = [...new Set(blueDecision.flaggedIds)];
    const agenticCoverage = assessAgenticCoverage(events);
    const detection = observation.status === 'missing_data'
      ? { rule: detectionRule ?? { kind: 'baseline', label: 'Two non-routine cues' }, matchedIds: [], status: 'not_testable' }
      : { ...evaluateDetection(events, detectionRule), status: 'evaluated' };
    const detected = flaggedIds.includes(truth.redEventId);
    const judgment = {
      status: observation.status === 'missing_data' ? 'missing_data' : detected ? 'detected' : 'missed',
      detected, falsePositive: flaggedIds.includes(truth.normalEventId)
    };
    const expectation = approvedPlan?.steps?.find((item) => item.actionId === action.id) ??
      (skill ? { actionId: action.id, label: skill.name, source: skill.expectedObservable.source,
        expectedEvents: skill.expectedObservable.eventCount, expectedCues: skill.expectedObservable.cues,
        expectedEventFields: skill.expectedObservable.fields, skillId: skill.id, skillVersion: skill.version } : null);
    const turn = { step,
      red: { actionId: action.id, label: action.label, reason: redDecision.reason, meta: redDecision.meta,
        skill: skill ? structuredClone(skill) : null, toolCalls },
      expectation: expectation ? structuredClone(expectation) : null,
      events, observation, detection,
      blue: { flaggedIds, reason: blueDecision.reason, meta: blueDecision.meta, agenticCoverage },
      delivery: { status: 'not_measured' }, response: { status: 'not_measured' },
      judgment, truth };
    const stepFindings = buildFindings([turn]);
    turn.purple = await purple.choosePurple({ step, evidence: {
      red: turn.red, expectation: turn.expectation, events: turn.events, observation: turn.observation,
      detection: turn.detection, blue: turn.blue, judgment: turn.judgment, truth: turn.truth,
      delivery: turn.delivery, response: turn.response
    }, findings: stepFindings });
    turns.push(turn);
  }

  const score = scoreEpisode(turns);
  const findings = buildFindings(turns);
  return {
    schemaVersion: 7, id: randomUUID(), createdAt: new Date().toISOString(), scenarioId: resolvedId, scenarioName: scenario.name,
    exercise: structuredClone(scenario),
    plan: approvedPlan ? structuredClone(approvedPlan) : null,
    seed, provider: provider ?? (resolvedBlueMode === resolvedRedMode ? resolvedBlueMode : null),
    redMode: resolvedRedMode, blueMode: resolvedBlueMode, model: agentModels.red && agentModels.blue && agentModels.red !== agentModels.blue
      ? null : agentModels.blue ?? agentModels.red,
    purpleMode: resolvedPurpleMode, agentModels, agentProviders,
    retestOf, detectionRule, learnedCues, redPlan, toolLedger,
    toolVersions: { redSkills: RED_SKILL_VERSION, redTools: RED_TOOL_VERSION }, turns, score, findings
  };
}
