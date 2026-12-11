import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBriefExercise } from '../src/brief.js';
import { createExercisePlan } from '../src/plan.js';
import { PlanStore } from '../src/store.js';

const BRIEF = {
  objective: 'Detect unusual account sign-ins and privilege changes',
  environment: 'A fictional identity service with SSO and authentication audit events'
};

test('baseline plan preserves four ordered actions and expected synthetic evidence', async () => {
  const plan = await createExercisePlan({ ...BRIEF, mode: 'baseline' });
  assert.equal(plan.kind, 'synthetic');
  assert.equal(plan.objective, BRIEF.objective);
  assert.equal(plan.environment, BRIEF.environment);
  assert.equal(plan.model, null);
  assert.equal(plan.agentMeta.mode, 'baseline');
  assert.equal(plan.steps.length, 4);
  assert.equal(new Set(plan.steps.map((step) => step.actionId)).size, 4);
  assert.deepEqual(plan.exercise.redActions.map((action) => action.id), plan.steps.map((step) => step.actionId));
  for (const step of plan.steps) {
    assert.ok(step.actionId.startsWith('identity.'));
    assert.equal(step.source, 'Identity audit log');
    assert.equal(step.expectedEvents, 2);
    assert.deepEqual(step.expectedEventFields, ['id', 'step', 'time', 'subject', 'surface', 'source', 'activity', 'cues']);
    assert.ok(Array.isArray(step.expectedCues));
    assert.equal(step.analytic, 'two non-routine cues');
  }
});

test('plan generation rejects an unsupported synthetic environment', async () => {
  await assert.rejects(createExercisePlan({
    objective: 'Detect abnormal PLC command sequences',
    environment: 'A fictional industrial control network with sensors and actuators',
    mode: 'baseline'
  }), /No supported synthetic surface/);
});

test('valid Ollama plan records the model and preserves AI-selected order', async () => {
  const allowed = createBriefExercise(BRIEF).redActions.map((action) => action.id);
  const actionIds = [allowed[3], allowed[1], allowed[0], allowed[2]];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ message: { content: JSON.stringify({
    actionIds, reason: 'Review identity signals in this sequence.'
  }) } });
  try {
    const plan = await createExercisePlan({ ...BRIEF, mode: 'ollama', model: 'local-model' });
    assert.deepEqual(plan.steps.map((step) => step.actionId), actionIds);
    assert.equal(plan.model, 'local-model');
    assert.equal(plan.agentMeta.mode, 'ollama');
    assert.equal(plan.agentMeta.model, 'local-model');
    assert.equal(plan.agentMeta.attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Ollama plan cannot select duplicate or out-of-pool action IDs', async () => {
  const allowed = createBriefExercise(BRIEF).redActions.map((action) => action.id);
  const originalFetch = globalThis.fetch;
  try {
    for (const actionIds of [
      [allowed[0], allowed[0], allowed[1], allowed[2]],
      [allowed[0], allowed[1], allowed[2], 'outside.allowed.pool']
    ]) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return Response.json({ message: { content: JSON.stringify({ actionIds, reason: 'Choose these abstract behaviors.' }) } });
      };
      await assert.rejects(createExercisePlan({ ...BRIEF, mode: 'ollama', model: 'local-model' }), /invalid|Plan|outside|unique/i);
      assert.equal(calls, 2);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PlanStore saves plans immutably and rejects malformed IDs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'violetloop-plans-'));
  try {
    const store = new PlanStore(directory);
    const plan = await createExercisePlan({ ...BRIEF, mode: 'baseline' });
    await store.save(plan);
    assert.deepEqual(await store.get(plan.id), plan);
    await assert.rejects(store.save(plan), { code: 'EEXIST' });
    assert.equal(await store.get('../../etc/passwd'), null);
    assert.equal(await store.get('invalid'), null);
    await assert.rejects(store.save({ ...plan, id: '../other' }), /Invalid plan ID/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
