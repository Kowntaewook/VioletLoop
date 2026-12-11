import test from 'node:test';
import assert from 'node:assert/strict';
import { assessAgenticCoverage } from '../src/blue-skills.js';
import { runEpisode } from '../src/arena.js';

test('agentic framework hunts stay untested when required telemetry is absent', async () => {
  const run = await runEpisode({ scenarioId: 'identity', seed: 2408 });
  for (const turn of run.turns) {
    assert.equal(turn.blue.agenticCoverage.length, 5);
    assert.ok(turn.blue.agenticCoverage.every((item) => item.status === 'untested' && item.tested === false));
    assert.ok(turn.blue.agenticCoverage.every((item) => item.missingFields.length > 0));
  }
});

test('agentic coverage distinguishes evidence availability from a detector result', () => {
  const [processHunt] = assessAgenticCoverage([{ parentProcess: 'agent', processName: 'scanner' }]);
  assert.equal(processHunt.status, 'evidence_available');
  assert.equal(processHunt.tested, false);
  assert.match(processHunt.reason, /no executable analytic/);
});
