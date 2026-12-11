import test from 'node:test';
import assert from 'node:assert/strict';
import { createBaselineAgent, createOllamaAgent, createOpenAIAgent } from '../src/agents.js';

function reply(value) {
  return Response.json({ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } });
}

const available = ['a', 'b', 'c', 'd', 'e'].map((id, index) => ({ id, label: `Synthetic action ${id}`, surface: 'Identity', relevance: 5 - index }));

test('a baseline plan selects four distinct allowed actions in order', async () => {
  const agent = createBaselineAgent();
  const plan = await agent.choosePlan({ scenario: { objective: 'Fictional exercise' }, available });
  assert.deepEqual(plan.actionIds, ['a', 'b', 'c', 'd']);
  assert.equal(plan.meta.mode, 'baseline');
  await assert.rejects(agent.choosePlan({ available: available.slice(0, 3) }), /at least four/);
});

test('an Ollama plan validates allowed IDs, uniqueness, and model provenance', async () => {
  const requests = [];
  const answers = [
    reply({ actionIds: ['a', 'a', 'b', 'c'], reason: 'Repeated ID.' }),
    reply({ actionIds: ['e', 'c', 'a', 'd'], reason: 'Chosen from the fictional exercise library.' })
  ];
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return answers.shift();
  } });
  const plan = await agent.choosePlan({
    scenario: { objective: 'Review synthetic access', environment: 'Fictional identity audit source' }, available
  });
  assert.deepEqual(plan.actionIds, ['e', 'c', 'a', 'd']);
  assert.deepEqual(plan.meta, { mode: 'ollama', provider: 'ollama', model: 'local-model', attempts: 2, durationMs: plan.meta.durationMs });
  assert.equal(requests[0].format.properties.actionIds.minItems, 4);
  assert.equal(requests[0].format.properties.actionIds.maxItems, 4);
  assert.equal(requests[0].format.properties.actionIds.uniqueItems, true);
  assert.deepEqual(requests[0].format.properties.actionIds.items.enum, ['a', 'b', 'c', 'd', 'e']);
  const prompt = JSON.parse(requests[0].messages[1].content);
  assert.deepEqual(Object.keys(prompt), ['objective', 'environment', 'allowed']);
});

test('OpenAI Responses adapter handles every role and keeps the API key out of request data', async () => {
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-secret-key';
  const requests = [];
  const answers = [
    { actionIds: ['a', 'b', 'c', 'd'], reason: 'Review the supplied synthetic behaviors.' },
    { toolCall: { name: 'read_skill', arguments: { skillId: 'allowed' } }, reason: 'Inspect the approved skill first.' },
    { toolCall: { name: 'simulate_behavior', arguments: { skillId: 'allowed' } }, reason: 'Run the inspected synthetic skill.' },
    { flaggedIds: ['visible'], reason: 'The visible cue warrants investigation.' },
    { summary: 'No gaps are recorded.', recommendations: [] }
  ];
  const agent = createOpenAIAgent('gpt-6.1-sol', { fetchImpl: async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return Response.json({ status: 'completed', output_text: JSON.stringify(answers.shift()) });
  } });
  try {
    const plan = await agent.choosePlan({ scenario: { objective: 'Synthetic review', environment: 'Fictional audit source' }, available });
    assert.deepEqual(plan.actionIds, ['a', 'b', 'c', 'd']);
    const read = await agent.chooseRed({ scenario: { objective: 'Review signal' }, available: [{ id: 'allowed', label: 'Allowed action' }], step: 1 });
    const execute = await agent.chooseRed({ scenario: { objective: 'Review signal' }, available: [{ id: 'allowed', label: 'Allowed action' }], step: 1,
      loadedSkill: { id: 'allowed', name: 'Allowed action' } });
    assert.equal(read.toolCall.name, 'read_skill');
    assert.equal(execute.toolCall.name, 'simulate_behavior');
    const blue = await agent.chooseBlue({ scenario: { surface: 'Identity' }, events: [{ id: 'visible', cues: ['new device'] }], learnedCues: [] });
    assert.deepEqual(blue.flaggedIds, ['visible']);
    const purple = await agent.choosePurple({ step: 1, evidence: {}, findings: [] });
    assert.equal(purple.summary, 'No gaps are recorded.');
    assert.equal(requests.length, 5);
    assert.ok(requests.every(({ url }) => url === 'https://api.openai.com/v1/responses'));
    assert.ok(requests.every(({ options }) => options.headers.authorization === 'Bearer test-secret-key'));
    assert.ok(requests.every(({ body }) => body.text.format.type === 'json_object' && !JSON.stringify(body).includes('test-secret-key')));
    assert.deepEqual(plan.meta.provider, 'openai');
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  }
});

test('OpenAI agent stops clearly when no server-side API key is configured', async () => {
  const originalKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const agent = createOpenAIAgent('gpt-6.1-sol', { fetchImpl: async () => { throw new Error('Should not make a request'); } });
    await assert.rejects(agent.choosePlan({ scenario: { objective: 'Synthetic review' }, available }), /OPENAI_API_KEY/);
  } finally {
    if (originalKey !== undefined) process.env.OPENAI_API_KEY = originalKey;
  }
});

test('an Ollama plan does not accept an action outside the supplied set', async () => {
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => reply({
    actionIds: ['a', 'b', 'c', 'outside'], reason: 'Unsupported ID.'
  }) });
  await assert.rejects(agent.choosePlan({ scenario: { objective: 'Fictional exercise' }, available }), /invalid after two attempts/);
});

test('Red retries an invalid skill selection and records model provenance', async () => {
  const requests = [];
  const answers = [
    reply({ toolCall: { name: 'read_skill', arguments: { skillId: 'outside' } }, reason: 'Invalid choice.' }),
    reply({ toolCall: { name: 'read_skill', arguments: { skillId: 'allowed' } }, reason: 'Visible objective supports this choice.' })
  ];
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return answers.shift();
  } });
  const decision = await agent.chooseRed({
    scenario: { objective: 'Review a synthetic signal' },
    available: [{ id: 'allowed', label: 'Allowed action', impact: 1, exposure: 1 }],
    step: 1, skillCatalog: [{ id: 'allowed', name: 'Allowed action' }]
  });
  assert.deepEqual(decision.toolCall, { name: 'read_skill', arguments: { skillId: 'allowed' } });
  assert.deepEqual(decision.meta.mode, 'ollama');
  assert.equal(decision.meta.attempts, 2);
  assert.deepEqual(requests[0].format.properties.toolCall.properties.arguments.properties.skillId.enum, ['allowed']);
  assert.equal(requests[0].think, false);
  assert.equal(requests.length, 2);
});

test('Red can call simulate_behavior only for the skill it just inspected', async () => {
  let request;
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    request = JSON.parse(options.body);
    return reply({ toolCall: { name: 'simulate_behavior', arguments: { skillId: 'identity.off_hours' } },
      reason: 'Run the reviewed synthetic behavior.' });
  } });
  const decision = await agent.chooseRed({
    scenario: { objective: 'Review identity access', environment: 'Fictional identity audit source' }, step: 1,
    available: [{ id: 'identity.off_hours', label: 'Off-hours access' }],
    loadedSkill: { id: 'identity.off_hours', name: 'Off-hours access', version: '1.0.0' }
  });
  assert.deepEqual(decision.toolCall, { name: 'simulate_behavior', arguments: { skillId: 'identity.off_hours' } });
  assert.deepEqual(request.format.properties.toolCall.properties.name.enum, ['simulate_behavior']);
  assert.deepEqual(request.format.properties.toolCall.properties.arguments.properties.skillId.enum, ['identity.off_hours']);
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
  let prompt;
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    prompt = JSON.parse(JSON.parse(options.body).messages[1].content);
    return reply({ flaggedIds: ['visible'], reason: 'The new device cue is visible.' });
  } });
  const decision = await agent.chooseBlue({ scenario: { surface: 'Identity' }, events: [{ id: 'visible', cues: ['new device'] }], learnedCues: [] });
  assert.deepEqual(decision.flaggedIds, ['visible']);
  assert.equal(decision.reason, 'The new device cue is visible.');
  assert.equal(decision.meta.attempts, 1);
  assert.deepEqual(Object.keys(prompt), ['surface', 'events', 'alerts', 'reviewNotes']);
});

test('baseline Blue uses contextual cues independently of a two-cue rule', async () => {
  const decision = await createBaselineAgent().chooseBlue({ events: [
    { id: 'single-context', cues: ['off hours'] },
    { id: 'two-other', cues: ['policy change', 'rare action'] },
    { id: 'routine', cues: ['external share', 'routine task'] }
  ], learnedCues: [] });
  assert.deepEqual(decision.flaggedIds, ['single-context']);
});

const findings = [
  { id: 'gap-1', type: 'analytic_gap', title: 'Rule missed activity', source: 'Synthetic audit log', eventId: 'e1', cues: ['off hours'] },
  { id: 'gap-2', type: 'false_positive', title: 'Normal activity flagged', source: 'Synthetic audit log', eventId: 'e2', cues: ['routine task'] }
];

test('baseline Purple maps every finding to one supported fix type', async () => {
  const allTypes = ['missing_data', 'analytic_gap', 'alert_false_positive', 'miss', 'false_positive'];
  const review = await createBaselineAgent().choosePurple({ step: 1, evidence: {},
    findings: allTypes.map((type, index) => ({ id: `gap-${index}`, type })) });
  assert.deepEqual(review.recommendations.map(({ fixType }) => fixType),
    ['restore_source', 'tune_rule', 'reduce_rule_noise', 'review_triage', 'reduce_review_noise']);
  assert.equal(new Set(review.recommendations.map(({ findingId }) => findingId)).size, 5);
  assert.equal(review.meta.mode, 'baseline');
});

test('Ollama Purple only accepts one recommendation per finding with the required fix type', async () => {
  const requests = [];
  const answer = reply({ summary: 'Two recorded gaps need review.', recommendations: [
    { findingId: 'gap-2', fixType: 'reduce_review_noise', reason: 'Review the normal event context.' },
    { findingId: 'gap-1', fixType: 'tune_rule', reason: 'Check the visible cue against normal events.' }
  ] });
  const agent = createOllamaAgent('local-model', { fetchImpl: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return answer;
  } });
  const review = await agent.choosePurple({ step: 1, evidence: { observedEvents: 2 }, findings });
  assert.equal(review.recommendations.length, 2);
  assert.deepEqual(review.recommendations.map(({ findingId }) => findingId), ['gap-2', 'gap-1']);
  assert.equal(review.meta.mode, 'ollama');
  const prompt = JSON.parse(requests[0].messages[1].content);
  assert.deepEqual(Object.keys(prompt), ['step', 'evidence', 'findings']);
  assert.deepEqual(prompt.findings.map(({ requiredFixType }) => requiredFixType), ['tune_rule', 'reduce_review_noise']);
});

test('Ollama Purple rejects duplicate IDs and mismatched fix types without fallback', async () => {
  const answers = [
    reply({ summary: 'Recorded gaps.', recommendations: [
      { findingId: 'gap-1', fixType: 'tune_rule', reason: 'Check the rule.' },
      { findingId: 'gap-1', fixType: 'tune_rule', reason: 'Check the rule.' }
    ] }),
    reply({ summary: 'Recorded gaps.', recommendations: [
      { findingId: 'gap-1', fixType: 'tune_rule', reason: 'Check the rule.' },
      { findingId: 'gap-2', fixType: 'restore_source', reason: 'Wrong fix type.' }
    ] })
  ];
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => answers.shift() });
  await assert.rejects(agent.choosePurple({ step: 1, evidence: {}, findings }), /invalid after two attempts/);
});

test('Ollama Purple cannot override the judge and supports a turn without findings', async () => {
  const invalid = createOllamaAgent('local-model', { fetchImpl: async () => reply({
    summary: 'No gap.', recommendations: [], score: 100
  }) });
  await assert.rejects(invalid.choosePurple({ step: 1, evidence: { observedEvents: 2 }, findings: [] }), /invalid after two attempts/);
  const valid = createOllamaAgent('local-model', { fetchImpl: async () => reply({
    summary: 'No recorded evidence gap.', recommendations: []
  }) });
  const review = await valid.choosePurple({ step: 1, evidence: { observedEvents: 2 }, findings: [] });
  assert.deepEqual(review.recommendations, []);
  assert.equal(review.meta.mode, 'ollama');
});

test('connection failure remains an actionable model error', async () => {
  const agent = createOllamaAgent('local-model', { fetchImpl: async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); } });
  await assert.rejects(agent.chooseRed({ scenario: { objective: 'Synthetic review' }, available: [{ id: 'a', label: 'A', impact: 1, exposure: 1 }], step: 1 }), /Cannot connect to local Ollama/);
});
