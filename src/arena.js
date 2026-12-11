import { randomUUID } from 'node:crypto';
import { createBaselineAgent, createOllamaAgent } from './agents.js';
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
  const routine = scenario.background[Math.floor(random() * scenario.background.length)];
  const redSubject = { Identity: 'employee-09', Endpoint: 'workstation-06', Cloud: 'operator-03' }[scenario.surface];
  const events = [
    { id: `e${step}-a`, step, time: `T+${String(step * 3 - 2).padStart(2, '0')}:00`, subject: redSubject, surface: scenario.surface, activity: action.activity, cues: [...action.cues] },
    { id: `e${step}-b`, step, time: `T+${String(step * 3 - 1).padStart(2, '0')}:00`, subject: routine.subject, surface: scenario.surface, activity: routine.activity, cues: [...routine.cues] }
  ];
  if (random() < 0.5) events.reverse();
  return { events, truth: { redEventId: `e${step}-a`, normalEventId: `e${step}-b`, actionId: action.id, impact: action.impact } };
}

function scoreEpisode(scenario, turns) {
  const hits = turns.filter((turn) => turn.judgment.detected).length;
  const misses = turns.length - hits;
  const falsePositives = turns.filter((turn) => turn.judgment.falsePositive).length;
  const missedImpact = turns.reduce((total, turn) => total + (turn.judgment.detected ? 0 : turn.truth.impact), 0);
  const precision = hits + falsePositives ? hits / (hits + falsePositives) : 0;
  const recall = hits / turns.length;
  const blueScore = Math.max(0, Math.round(100 * (0.6 * recall + 0.4 * precision) - 5 * falsePositives));
  const redScore = Math.min(100, Math.round(100 * missedImpact / scenario.threshold));
  const outcome = missedImpact >= scenario.threshold ? 'red' : hits >= 3 && falsePositives <= 1 ? 'blue' : 'draw';
  return { hits, misses, falsePositives, missedImpact, precision, recall, blueScore, redScore, outcome };
}

function buildFindings(turns) {
  return turns.flatMap((turn) => {
    const findings = [];
    if (!turn.judgment.detected) findings.push({ type: 'miss', step: turn.step, eventId: turn.truth.redEventId, title: 'Activity missed', cues: turn.events.find((event) => event.id === turn.truth.redEventId).cues });
    if (turn.judgment.falsePositive) findings.push({ type: 'false_positive', step: turn.step, eventId: turn.truth.normalEventId, title: 'Normal activity flagged', cues: turn.events.find((event) => event.id === turn.truth.normalEventId).cues });
    return findings;
  });
}

export async function runEpisode({ scenarioId, seed, redMode = 'baseline', blueMode = 'baseline', model = '', retestOf = null, previousRun = null } = {}) {
  const scenario = getScenario(scenarioId);
  if (!scenario) throw new Error('Scenario not found.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 999999) throw new Error('Seed must be an integer from 0 to 999999.');
  if (!['baseline', 'ollama'].includes(redMode) || !['baseline', 'ollama'].includes(blueMode)) throw new Error('Invalid agent mode.');
  if (previousRun && (previousRun.scenarioId !== scenarioId || previousRun.seed !== seed)) throw new Error('Retest conditions differ from the previous run.');

  const red = redMode === 'ollama' ? createOllamaAgent(model) : createBaselineAgent();
  const blue = blueMode === 'ollama' ? createOllamaAgent(model) : createBaselineAgent();
  const learnedCues = previousRun ? [...new Set(previousRun.findings.filter((finding) => finding.type === 'miss').flatMap((finding) => finding.cues))] : [];
  const previousPlan = previousRun?.redPlan ?? [];
  const chosen = new Set();
  const priorDecisions = [];
  const turns = [];
  const redPlan = [];

  for (let step = 1; step <= TURNS; step++) {
    const available = scenario.redActions.filter((action) => !chosen.has(action.id));
    let redDecision;
    if (previousRun) {
      redDecision = previousPlan[step - 1];
      if (!redDecision || !available.some((action) => action.id === redDecision.actionId)) throw new Error('Invalid Red plan for retest.');
    } else {
      redDecision = await red.chooseRed({ scenario, available, step, priorDecisions: [...priorDecisions] });
      if (!available.some((action) => action.id === redDecision.actionId)) throw new Error('Red selected an action outside the allowed set.');
    }
    const action = available.find((item) => item.id === redDecision.actionId);
    chosen.add(action.id);
    redPlan.push({ actionId: action.id, reason: redDecision.reason });

    const { events, truth } = makeEvents(scenario, action, step, seed);
    // The blue agent receives only visible telemetry. Ground truth stays in the arena.
    const blueDecision = await blue.chooseBlue({ scenario: { surface: scenario.surface }, events: structuredClone(events), learnedCues: [...learnedCues] });
    if (!Array.isArray(blueDecision.flaggedIds) || blueDecision.flaggedIds.some((id) => !events.some((event) => event.id === id))) {
      throw new Error('Blue selected an event outside the visible set.');
    }
    const flaggedIds = [...new Set(blueDecision.flaggedIds)];
    const judgment = { detected: flaggedIds.includes(truth.redEventId), falsePositive: flaggedIds.includes(truth.normalEventId) };
    priorDecisions.push({ step, detected: judgment.detected });
    turns.push({ step, red: { actionId: action.id, label: action.label, reason: redDecision.reason }, events, blue: { flaggedIds, reason: blueDecision.reason }, judgment, truth });
  }

  const score = scoreEpisode(scenario, turns);
  const findings = buildFindings(turns);
  return {
    id: randomUUID(), createdAt: new Date().toISOString(), scenarioId, scenarioName: scenario.name,
    seed, redMode, blueMode, model: redMode === 'ollama' || blueMode === 'ollama' ? model : null,
    retestOf, learnedCues, redPlan, turns, score, findings
  };
}
