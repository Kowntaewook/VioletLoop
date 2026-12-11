import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../src/server.js';
import { PlanStore, RunStore } from '../src/store.js';

test('local API saves a round and serves its retest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-'));
  const server = createAppServer({ store: new RunStore(join(directory, 'runs')), planStore: new PlanStore(join(directory, 'plans')), allowBaselineForTests: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const scenarios = await (await fetch(`${base}/api/scenarios`)).json();
    assert.equal(scenarios.scenarios.length, 5);
    const skills = await (await fetch(`${base}/api/red/skills/identity`)).json();
    assert.equal(skills.role, 'red');
    assert.deepEqual(skills.tools, ['read_skill', 'simulate_behavior']);
    assert.equal(skills.skills.length, 5);
    const blueSkill = await (await fetch(`${base}/api/blue/skills/agentic-framework-review`)).json();
    assert.equal(blueSkill.id, 'agentic-framework-review');
    assert.equal(blueSkill.huntFamilies.length, 5);
    const created = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenarioId: 'cloud', seed: 12 }) });
    assert.equal(created.status, 201);
    const { run } = await created.json();
    const retested = await fetch(`${base}/api/runs/${run.id}/retest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(retested.status, 201);
    const { run: replay } = await retested.json();
    assert.equal(replay.retestOf, run.id);
    const cue = run.turns.flatMap((turn) => turn.events.flatMap((event) => event.cues)).find((value) => value !== 'routine task');
    const tuned = await fetch(`${base}/api/runs/${run.id}/retest`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ detectionRule: { kind: 'cue', cue } }) });
    assert.equal(tuned.status, 201);
    assert.deepEqual((await tuned.json()).run.detectionRule, { kind: 'cue', cue });
    const list = await (await fetch(`${base}/api/runs`)).json();
    assert.equal(list.runs.length, 3);
    assert.deepEqual(replay.turns.map((turn) => turn.events), run.turns.map((turn) => turn.events));
    const reviewedPlan = await fetch(`${base}/api/plans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      objective: 'Review unusual access to protected records',
      environment: 'A fictional internal workspace with account and audit events', mode: 'baseline'
    }) });
    assert.equal(reviewedPlan.status, 201);
    const { plan } = await reviewedPlan.json();
    const custom = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      scenarioId: 'custom', planId: plan.id, seed: 18
    }) });
    assert.equal(custom.status, 201);
    const { run: customRun } = await custom.json();
    assert.equal(customRun.exercise.objective, 'Review unusual access to protected records');
    assert.equal(customRun.scenarioId, 'custom');
    const customReplay = await fetch(`${base}/api/runs/${customRun.id}/retest`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    });
    assert.equal(customReplay.status, 201);
    assert.deepEqual((await customReplay.json()).run.exercise, customRun.exercise);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('user API requires an explicit AI model provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-provider-'));
  const server = createAppServer({ store: new RunStore(join(directory, 'runs')), planStore: new PlanStore(join(directory, 'plans')) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/api/plans`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ objective: 'Review unusual identity activity', environment: 'Fictional identity audit source' }) });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /OpenAI API or local Ollama/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
