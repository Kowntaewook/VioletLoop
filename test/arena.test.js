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

test('invalid actions and mismatched replay conditions are rejected', async () => {
  await assert.rejects(runEpisode({ scenarioId: 'missing', seed: 1 }), /Scenario/);
  await assert.rejects(runEpisode({ scenarioId: 'identity', seed: -1 }), /Seed/);
  const run = await runEpisode({ scenarioId: 'identity', seed: 17 });
  await assert.rejects(runEpisode({ scenarioId: 'identity', seed: 18, previousRun: run }), /Retest conditions/);
});
