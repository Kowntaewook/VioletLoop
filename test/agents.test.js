import test from 'node:test';
import assert from 'node:assert/strict';
import { createOllamaAgent } from '../src/agents.js';

function reply(value) {
  return Response.json({ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } });
}

test('Red retries an invalid structured response and records model provenance', async () => {
  const requests = [];
  const answers = [reply({ actionId: 'outside', reason: 'Invalid choice.' }), reply({ actionId: 'allowed', reason: 'Visible objective supports this choice.' })];
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return answers.shift();
  } });
  const decision = await agent.chooseRed({
    scenario: { objective: 'Review a synthetic signal' },
    available: [{ id: 'allowed', label: 'Allowed action', impact: 1, exposure: 1 }],
    step: 1, priorDecisions: []
  });
  assert.equal(decision.actionId, 'allowed');
  assert.deepEqual(decision.meta.mode, 'ollama');
  assert.equal(decision.meta.attempts, 2);
  assert.deepEqual(requests[0].format.properties.actionId.enum, ['allowed']);
  assert.equal(requests[0].think, false);
  assert.equal(requests.length, 2);
});

test('Blue rejects unsupported event IDs without falling back to baseline', async () => {
  let calls = 0;
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => {
    calls++;
    return reply({ flaggedIds: ['hidden'], reason: 'Unsupported event.' });
  } });
  await assert.rejects(agent.chooseBlue({ scenario: { surface: 'Identity' }, events: [{ id: 'visible', cues: ['new device'] }], learnedCues: [] }), /invalid after two attempts/);
  assert.equal(calls, 2);
});

test('Blue decision only uses visible IDs and preserves a short reason', async () => {
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => reply({ flaggedIds: ['visible'], reason: 'The new device cue is visible.' }) });
  const decision = await agent.chooseBlue({ scenario: { surface: 'Identity' }, events: [{ id: 'visible', cues: ['new device'] }], learnedCues: [] });
  assert.deepEqual(decision.flaggedIds, ['visible']);
  assert.equal(decision.reason, 'The new device cue is visible.');
  assert.equal(decision.meta.attempts, 1);
});

test('connection failure remains an actionable model error', async () => {
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); } });
  await assert.rejects(agent.chooseRed({ scenario: { objective: 'Synthetic review' }, available: [{ id: 'a', label: 'A', impact: 1, exposure: 1 }], step: 1, priorDecisions: [] }), /Cannot connect to local Ollama/);
});
