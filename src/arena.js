import { randomUUID } from 'node:crypto';
import { createBaselineAgent, createOllamaAgent } from './agents.js';
import { createBriefExercise } from './brief.js';
import { getScenario } from './scenarios.js';

const TURNS = 4;

function randomFromSeed(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function makeEvents(scenario, action, step, seed) {
  const random = randomFromSeed(seed + step * 101);
  const background = action.background ?? scenario.background;
  const surface = action.surface ?? scenario.surface;
  const source = action.source ?? scenario.source;
  const routine = background[Math.floor(random() * background.length)];
  const redSubject = background[Math.floor(random() * background.length)].subject;
  const ids = [0, 1].map(() => `e${step}-${Math.floor(random() * 0x100000000).toString(16).padStart(8, '0')}`);
  while (ids[0] === ids[1]) ids[1] = `e${step}-${Math.floor(random() * 0x100000000).toString(16).padStart(8, '0')}`;
  if (random() < 0.5) ids.reverse();
  const [redEventId, normalEventId] = ids;
  const redFirst = random() < 0.5;
  const redTime = step * 3 - (redFirst ? 2 : 1);
  const normalTime = step * 3 - (redFirst ? 1 : 2);
  const events = [
    { id: redEventId, step, time: `T+${String(redTime).padStart(2, '0')}:00`, subject: redSubject, surface, source, activity: action.activity, cues: [...action.cues] },
    { id: normalEventId, step, time: `T+${String(normalTime).padStart(2, '0')}:00`, subject: routine.subject, surface, source, activity: routine.activity, cues: [...routine.cues] }
  ];
  if (random() < 0.5) events.reverse();
  const missing = scenario.missingSteps?.includes(step) ?? false;
  return {
    events: missing ? [] : events,
    observation: { source, expectedEvents: 2, observedEvents: missing ? 0 : 2, status: missing ? 'missing_data' : 'observed' },
    truth: { redEventId, normalEventId, actionId: action.id, impact: action.impact }
  };
}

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
    alerts, alertFalsePositives, analyticGaps: testable - alerts,
    precision, recall, outcome };
}

function buildFindings(turns) {
  return turns.flatMap((turn) => {
    const findings = [];
    if (turn.judgment.status === 'missing_data') {
      findings.push({ type: 'missing_data', step: turn.step, eventId: null, title: 'Telemetry unavailable', source: turn.observation.source, cues: [], nextAction: 'Restore the data source, then repeat the same test.' });
      return findings;
    }
    const redEvent = turn.events.find((event) => event.id === turn.truth.redEventId);
    const normalEvent = turn.events.find((event) => event.id === turn.truth.normalEventId);
    if (!turn.detection.matchedIds.includes(turn.truth.redEventId)) findings.push({ type: 'analytic_gap', step: turn.step, eventId: turn.truth.redEventId, title: 'Detection rule missed activity', source: turn.observation.source, cues: redEvent.cues, nextAction: 'Tune a rule using a visible cue and replay the same events.' });
    if (turn.detection.matchedIds.includes(turn.truth.normalEventId)) findings.push({ type: 'alert_false_positive', step: turn.step, eventId: turn.truth.normalEventId, title: 'Detection rule matched normal activity', source: turn.observation.source, cues: normalEvent.cues, nextAction: 'Refine the rule against normal activity before adoption.' });
    if (!turn.judgment.detected) findings.push({ type: 'miss', step: turn.step, eventId: turn.truth.redEventId, title: 'Blue review missed activity', source: turn.observation.source, cues: redEvent.cues, nextAction: 'Review the analyst decision against the observed event.' });
    if (turn.judgment.falsePositive) findings.push({ type: 'false_positive', step: turn.step, eventId: turn.truth.normalEventId, title: 'Blue review flagged normal activity', source: turn.observation.source, cues: normalEvent.cues, nextAction: 'Check the decision against routine context.' });
    return findings;
  });
}

export async function runEpisode({ scenarioId, objective, environment, seed, redMode = 'baseline', blueMode = 'baseline', model = '', retestOf = null, previousRun = null, detectionRule = null } = {}) {
  const resolvedId = scenarioId ?? (objective || environment ? 'custom' : undefined);
  const scenario = previousRun?.exercise ?? (resolvedId === 'custom'
    ? createBriefExercise({ objective, environment }) : getScenario(resolvedId));
  if (!scenario) throw new Error('Scenario not found.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 999999) throw new Error('Seed must be an integer from 0 to 999999.');
  if (!['baseline', 'ollama'].includes(redMode) || !['baseline', 'ollama'].includes(blueMode)) throw new Error('Invalid agent mode.');
  if (previousRun && (previousRun.scenarioId !== resolvedId || previousRun.seed !== seed)) throw new Error('Retest conditions differ from the previous run.');
  if (detectionRule !== null) {
    const validCue = typeof detectionRule === 'object' && !Array.isArray(detectionRule) &&
      Object.keys(detectionRule).length === 2 && detectionRule.kind === 'cue' &&
      typeof detectionRule.cue === 'string' && detectionRule.cue.length <= 80 &&
      previousRun?.turns.some((turn) => turn.events.some((event) => event.cues.includes(detectionRule.cue)));
    if (!validCue) throw new Error('Detection rule must use a cue from the recorded telemetry.');
  }

  const red = previousRun ? null : (redMode === 'ollama' ? createOllamaAgent(model) : createBaselineAgent());
  const blue = blueMode === 'ollama' ? createOllamaAgent(model) : createBaselineAgent();
  const replayedRedModel = previousRun?.agentModels?.red
    ?? previousRun?.turns?.find((turn) => turn.red?.meta?.model)?.red.meta.model
    ?? previousRun?.model ?? null;
  const agentModels = {
    red: redMode === 'ollama' ? (previousRun ? replayedRedModel : model) : null,
    blue: blueMode === 'ollama' ? model : null
  };
  const learnedCues = [];
  const previousPlan = previousRun?.redPlan ?? [];
  const chosen = new Set();
  const turns = [];
  const redPlan = [];

  for (let step = 1; step <= TURNS; step++) {
    const available = scenario.redActions.filter((action) => !chosen.has(action.id));
    let redDecision;
    if (previousRun) {
      redDecision = { ...previousPlan[step - 1], meta: previousRun.turns?.[step - 1]?.red?.meta ?? { mode: 'replay' } };
      if (!redDecision || !available.some((action) => action.id === redDecision.actionId)) throw new Error('Invalid Red plan for retest.');
    } else {
      redDecision = await red.chooseRed({ scenario, available, step });
      if (!available.some((action) => action.id === redDecision.actionId)) throw new Error('Red selected an action outside the allowed set.');
    }
    const action = available.find((item) => item.id === redDecision.actionId);
    chosen.add(action.id);
    redPlan.push({ actionId: action.id, reason: redDecision.reason });

    let evidence = makeEvents(scenario, action, step, seed);
    if (previousRun) {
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
    }
    const { events, truth, observation } = evidence;
    // The blue agent receives only visible telemetry. Ground truth stays in the arena.
    const blueDecision = observation.status === 'missing_data'
      ? { flaggedIds: [], reason: 'No telemetry available for review.', meta: { mode: 'not_evaluated' } }
      : await blue.chooseBlue({ scenario: { surface: scenario.surface }, events: structuredClone(events), learnedCues: [...learnedCues] });
    if (!Array.isArray(blueDecision.flaggedIds) || blueDecision.flaggedIds.some((id) => !events.some((event) => event.id === id))) {
      throw new Error('Blue selected an event outside the visible set.');
    }
    const flaggedIds = [...new Set(blueDecision.flaggedIds)];
    const detection = observation.status === 'missing_data'
      ? { rule: detectionRule ?? { kind: 'baseline', label: 'Two non-routine cues' }, matchedIds: [], status: 'not_testable' }
      : { ...evaluateDetection(events, detectionRule), status: 'evaluated' };
    const detected = flaggedIds.includes(truth.redEventId);
    const judgment = {
      status: observation.status === 'missing_data' ? 'missing_data' : detected ? 'detected' : 'missed',
      detected, falsePositive: flaggedIds.includes(truth.normalEventId)
    };
    turns.push({ step,
      red: { actionId: action.id, label: action.label, reason: redDecision.reason, meta: redDecision.meta },
      events, observation, detection,
      blue: { flaggedIds, reason: blueDecision.reason, meta: blueDecision.meta },
      judgment, truth
    });
  }

  const score = scoreEpisode(turns);
  const findings = buildFindings(turns);
  return {
    schemaVersion: 4, id: randomUUID(), createdAt: new Date().toISOString(), scenarioId: resolvedId, scenarioName: scenario.name,
    exercise: structuredClone(scenario),
    seed, redMode, blueMode, model: agentModels.red && agentModels.blue && agentModels.red !== agentModels.blue
      ? null : agentModels.blue ?? agentModels.red,
    agentModels,
    retestOf, detectionRule, learnedCues, redPlan, turns, score, findings
  };
}
