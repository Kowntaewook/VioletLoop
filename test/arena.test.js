import test from 'node:test';
import assert from 'node:assert/strict';
import { runEpisode } from '../src/arena.js';

test('a round records four decisions and scores against hidden truth', async () => {
  const run = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  assert.equal(run.turns.length, 4);
  assert.equal(run.score.hits + run.score.misses, 4);
  for (const turn of run.turns) {
    assert.equal(turn.events.length, 2);
    assert.ok(turn.events.some((event) => event.id === turn.truth.redEventId));
    assert.ok(turn.blue.flaggedIds.every((id) => turn.events.some((event) => event.id === id)));
    assert.equal(turn.judgment.detected, turn.blue.flaggedIds.includes(turn.truth.redEventId));
  }
});

test('retest keeps Red plan and telemetry fixed while reviewing missed cues', async () => {
  const original = await runEpisode({ scenarioId: 'endpoint', seed: 8302 });
  const retest = await runEpisode({ scenarioId: 'endpoint', seed: 8302, previousRun: original, retestOf: original.id });
  assert.deepEqual(retest.redPlan, original.redPlan);
  assert.deepEqual(retest.turns.map((turn) => turn.events), original.turns.map((turn) => turn.events));
  assert.equal(retest.retestOf, original.id);
  assert.ok(retest.score.hits >= original.score.hits);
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
  assert.deepEqual(baselineRetest.agentModels, { red: 'model-A', blue: null });
  assert.equal(baselineRetest.model, 'model-A');

  delete original.agentModels; // Older saved runs have only per-turn model metadata.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ message: { content: JSON.stringify({ flaggedIds: [], reason: 'No visible event selected.' }) } });
  try {
    const mixedRetest = await runEpisode({
      scenarioId: 'identity', seed: 8302, previousRun: original,
      redMode: 'ollama', blueMode: 'ollama', model: 'model-B'
    });
    assert.deepEqual(mixedRetest.agentModels, { red: 'model-A', blue: 'model-B' });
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
