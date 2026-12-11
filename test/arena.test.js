import test from 'node:test';
import assert from 'node:assert/strict';
import { runEpisode } from '../src/arena.js';
import { verifyToolLedger } from '../src/red-tools.js';
import { createExercisePlan } from '../src/plan.js';

test('a run keeps telemetry, rule alerts, Blue review, and hidden truth distinct', async () => {
  const run = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  assert.equal(run.turns.length, 4);
  assert.equal(run.score.hits + run.score.misses, 4);
  for (const turn of run.turns) {
    assert.equal(turn.events.length, 2);
    assert.ok(turn.events.some((event) => event.id === turn.truth.redEventId));
    assert.ok(turn.blue.flaggedIds.every((id) => turn.events.some((event) => event.id === id)));
    assert.ok(turn.detection.matchedIds.every((id) => turn.events.some((event) => event.id === id)));
    assert.equal(turn.judgment.detected, turn.blue.flaggedIds.includes(turn.truth.redEventId));
  }
  assert.equal(run.score.outcome, 'reviewed');
  assert.equal(run.score.alerts + run.score.analyticGaps, run.score.testable);
  assert.equal('redScore' in run.score, false);
  assert.equal('blueScore' in run.score, false);
  assert.equal(run.toolLedger.length, 8);
  assert.equal(verifyToolLedger(run.toolLedger), true);
  for (const turn of run.turns) {
    assert.equal(turn.red.toolCalls.length, 2);
    assert.deepEqual(turn.red.toolCalls.map((call) => call.toolId), ['read_skill', 'simulate_behavior']);
    assert.ok(turn.red.toolCalls.every((call) => call.skillId === turn.red.skill.id));
    assert.ok(turn.red.toolCalls.every((call) => call.sourceKind === 'synthetic'));
  }
});

test('an approved plan executes its exact skill order through the Red tool registry', async () => {
  const plan = await createExercisePlan({
    objective: 'Detect unusual account sign-ins and privilege changes',
    environment: 'A fictional identity service with SSO and authentication audit events', mode: 'baseline'
  });
  const run = await runEpisode({ scenarioId: 'custom', seed: 2408, plan });
  assert.deepEqual(run.redPlan.map((step) => step.actionId), plan.steps.map((step) => step.actionId));
  assert.deepEqual(run.turns.map((turn) => turn.red.skill.id), plan.steps.map((step) => step.actionId));
});

test('a user brief changes the exercise action pool and is frozen for retest', async () => {
  const identity = await runEpisode({
    scenarioId: 'custom', objective: 'Detect unusual account sign-ins and privilege changes',
    environment: 'A fictional identity service with SSO and authentication audit events', seed: 2408
  });
  const cloud = await runEpisode({
    scenarioId: 'custom', objective: 'Detect cloud resource permission changes',
    environment: 'A fictional AWS cloud environment with resource audit events', seed: 2408
  });
  assert.equal(identity.scenarioId, 'custom');
  assert.equal(identity.exercise.environment, 'A fictional identity service with SSO and authentication audit events');
  assert.ok(identity.exercise.redActions.every((action) => action.id.startsWith('identity.')));
  assert.ok(cloud.exercise.redActions.every((action) => action.id.startsWith('cloud.')));
  assert.notDeepEqual(identity.exercise.redActions.map((action) => action.id), cloud.exercise.redActions.map((action) => action.id));
  assert.equal(identity.turns.length, 4);
  assert.ok(identity.turns.every((turn) => turn.events.every((event) => event.source === turn.observation.source)));

  const replay = await runEpisode({ scenarioId: 'custom', seed: 2408, previousRun: identity, retestOf: identity.id });
  assert.deepEqual(replay.exercise, identity.exercise);
  assert.deepEqual(replay.redPlan, identity.redPlan);
  assert.deepEqual(replay.turns.map((turn) => turn.events), identity.turns.map((turn) => turn.events));
});

test('a custom exercise requires a bounded objective and environment', async () => {
  await assert.rejects(runEpisode({ scenarioId: 'custom', objective: 'short', environment: 'Fictional identity lab', seed: 1 }), /Objective/);
  await assert.rejects(runEpisode({ scenarioId: 'custom', objective: 'Review access decisions', environment: 'short', seed: 1 }), /Environment/);
  await assert.rejects(runEpisode({ scenarioId: 'custom',
    objective: 'Detect abnormal PLC command sequences',
    environment: 'A fictional industrial control network with sensors and actuators', seed: 1
  }), /No supported synthetic surface/);
});

test('custom Red AI receives the brief while Blue AI receives only visible events', async () => {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    const prompt = JSON.parse(request.messages[1].content);
    requests.push(prompt);
    const decision = prompt.events
      ? { flaggedIds: [], reason: 'No visible event selected.' }
      : prompt.loadedSkill
        ? { toolCall: { name: 'simulate_behavior', arguments: { skillId: prompt.loadedSkill.id } }, reason: 'Run the inspected behavior skill.' }
        : { toolCall: { name: 'read_skill', arguments: { skillId: prompt.availableSkills[0].id } }, reason: 'Inspect a planned behavior skill.' };
    return Response.json({ message: { content: JSON.stringify(decision) } });
  };
  try {
    const run = await runEpisode({
      scenarioId: 'custom', objective: 'Review unusual access to protected documents',
      environment: 'A fictional workspace with sign-ins and document audit events',
      seed: 17, redMode: 'ollama', blueMode: 'ollama', model: 'local-model'
    });
    assert.equal(run.turns.length, 4);
    assert.ok(run.turns.every((turn) => turn.red.meta.mode === 'ollama' && turn.blue.meta.mode === 'ollama'));
    assert.equal(requests.filter((prompt) => prompt.availableSkills).length, 8);
    assert.equal(requests.filter((prompt) => prompt.events).length, 4);
    assert.ok(requests.filter((prompt) => prompt.availableSkills).every((prompt) => prompt.environment === run.exercise.environment));
    assert.ok(requests.filter((prompt) => prompt.availableSkills).every((prompt) => !('priorDecisions' in prompt)));
    assert.ok(requests.filter((prompt) => prompt.events).every((prompt) => !('objective' in prompt) && !('environment' in prompt) && !('truth' in prompt)));
    assert.ok(requests.filter((prompt) => prompt.events).every((prompt) => !('availableSkills' in prompt) && !('loadedSkill' in prompt)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a replay changes rule evidence only after an explicit cue change', async () => {
  const original = await runEpisode({ scenarioId: 'endpoint', seed: 8302 });
  const retest = await runEpisode({ scenarioId: 'endpoint', seed: 8302, previousRun: original, retestOf: original.id });
  assert.deepEqual(retest.redPlan, original.redPlan);
  assert.deepEqual(retest.turns.map((turn) => turn.events), original.turns.map((turn) => turn.events));
  assert.equal(retest.retestOf, original.id);
  assert.deepEqual(retest.turns.map((turn) => turn.detection.matchedIds), original.turns.map((turn) => turn.detection.matchedIds));
  assert.deepEqual(retest.turns.map((turn) => turn.blue.flaggedIds), original.turns.map((turn) => turn.blue.flaggedIds));
  assert.deepEqual(retest.learnedCues, []);
});

test('rule replay can close an analytic gap or create normal-activity noise', async () => {
  const original = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  const improved = await runEpisode({ scenarioId: 'identity', seed: 2408, previousRun: original,
    detectionRule: { kind: 'cue', cue: 'off hours' } });
  assert.equal(original.score.alerts, 3);
  assert.equal(improved.score.alerts, 4);
  assert.equal(improved.score.alertFalsePositives, 0);
  assert.deepEqual(improved.turns.map((turn) => turn.events), original.turns.map((turn) => turn.events));
  assert.deepEqual(improved.turns.map((turn) => turn.blue.flaggedIds), original.turns.map((turn) => turn.blue.flaggedIds));

  const noisy = await runEpisode({ scenarioId: 'identity', seed: 2408, previousRun: original,
    detectionRule: { kind: 'cue', cue: 'new device' } });
  assert.equal(noisy.score.alerts, original.score.alerts);
  assert.equal(noisy.score.alertFalsePositives, 1);
  assert.ok(noisy.findings.some((finding) => finding.type === 'alert_false_positive'));
  await assert.rejects(runEpisode({ scenarioId: 'identity', seed: 2408, previousRun: original,
    detectionRule: { kind: 'cue', cue: 'unobserved cue' } }), /recorded telemetry/);
});

test('retest preserves each agent model and does not initialize replayed Red', async () => {
  const original = await runEpisode({ scenarioId: 'identity', seed: 8302 });
  original.redMode = 'ollama';
  original.model = 'model-A';
  original.agentModels.red = 'model-A';
  for (const turn of original.turns) turn.red.meta = { mode: 'ollama', model: 'model-A' };

  const baselineRetest = await runEpisode({
    scenarioId: 'identity', seed: 8302, previousRun: original,
    redMode: 'ollama', blueMode: 'baseline', model: ''
  });
  assert.deepEqual(baselineRetest.agentModels, { plan: null, red: 'model-A', blue: null, purple: null });
  assert.equal(baselineRetest.model, 'model-A');

  delete original.agentModels; // Older saved runs have only per-turn model metadata.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ message: { content: JSON.stringify({ flaggedIds: [], reason: 'No visible event selected.' }) } });
  try {
    const mixedRetest = await runEpisode({
      scenarioId: 'identity', seed: 8302, previousRun: original,
      redMode: 'ollama', blueMode: 'ollama', model: 'model-B'
    });
    assert.deepEqual(mixedRetest.agentModels, { plan: null, red: 'model-A', blue: 'model-B', purple: null });
    assert.equal(mixedRetest.model, null);
    assert.ok(mixedRetest.turns.every((turn) => turn.red.meta.model === 'model-A' && turn.blue.meta.model === 'model-B'));
    assert.deepEqual(mixedRetest.turns.map((turn) => turn.events), original.turns.map((turn) => turn.events));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('invalid actions and mismatched replay conditions are rejected', async () => {
  await assert.rejects(runEpisode({ scenarioId: 'missing', seed: 1 }), /Scenario/);
  await assert.rejects(runEpisode({ scenarioId: 'identity', seed: -1 }), /Seed/);
  const run = await runEpisode({ scenarioId: 'identity', seed: 17 });
  await assert.rejects(runEpisode({ scenarioId: 'identity', seed: 18, previousRun: run }), /Retest conditions/);
});

test('missing synthetic telemetry is excluded from detection coverage and preserved in retest', async () => {
  const original = await runEpisode({ scenarioId: 'telemetry-gap', seed: 2408 });
  const gap = original.turns[1];
  assert.equal(gap.events.length, 0);
  assert.equal(gap.observation.source, 'Identity audit log');
  assert.equal(gap.judgment.status, 'missing_data');
  assert.equal(gap.judgment.detected, false);
  assert.equal(gap.blue.meta.mode, 'not_evaluated');
  assert.equal(original.score.testable, 3);
  assert.equal(original.score.missingData, 1);
  assert.equal(original.score.hits + original.score.misses, 3);
  assert.equal(original.score.outcome, 'incomplete');
  assert.ok(original.findings.some((finding) => finding.type === 'missing_data' && finding.step === 2));
  const replay = await runEpisode({ scenarioId: 'telemetry-gap', seed: 2408, previousRun: original, retestOf: original.id });
  assert.deepEqual(replay.turns.map((turn) => turn.events), original.turns.map((turn) => turn.events));
  assert.equal(replay.score.missingData, 1);
});

test('SaaS scenario uses its own synthetic audit source', async () => {
  const run = await runEpisode({ scenarioId: 'saas', seed: 14 });
  assert.equal(run.turns.length, 4);
  assert.ok(run.turns.flatMap((turn) => turn.events).every((event) => event.source === 'SaaS audit log'));
});

test('visible event identifiers and ordering do not encode ground truth', async () => {
  const positions = new Set();
  const timePositions = new Set();
  for (let seed = 0; seed < 24; seed++) {
    const run = await runEpisode({ scenarioId: 'identity', seed });
    for (const turn of run.turns) {
      const redIndex = turn.events.findIndex((event) => event.id === turn.truth.redEventId);
      positions.add(redIndex);
      timePositions.add(turn.events.find((event) => event.id === turn.truth.redEventId).time < turn.events.find((event) => event.id === turn.truth.normalEventId).time);
      assert.ok(turn.events.every((event) => !/-[ab]$/.test(event.id)));
    }
  }
  assert.deepEqual([...positions].sort(), [0, 1]);
  assert.deepEqual([...timePositions].sort(), [false, true]);
  const first = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  const second = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  assert.deepEqual(first.turns.map((turn) => turn.events), second.turns.map((turn) => turn.events));
});
