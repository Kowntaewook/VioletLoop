import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalderaManager } from '../src/caldera.js';

const AGENT_PAW = 'agent-01';
const SOURCE_ID = 'c70fd513-8178-4784-94d2-df66a8ad0539';
const OPERATION_ID = 'b755d893-9bb1-495e-b798-50cb9b8e2db4';
const ACTION_IDS = ['0b05f2b0-26d7-4fd1-9cae-4ae1615b63ce', '34d85f80-1174-43fa-a26b-53e3292bd81d'];

const agent = () => ({ paw: AGENT_PAW, host: 'purple-lab-01', username: 'test-user', platform: 'linux',
  group: 'violetloop-dedicated', trusted: true, status: 'alive', last_seen: new Date().toISOString() });
const abilities = () => [
  { ability_id: 'ability-1', name: 'Read decoy record', tactic: 'discovery', technique_id: 'T1083',
    executors: [{ platform: 'linux', name: 'sh', language: 'bash', command: `cat /tmp/decoy.txt && printf '%s %s' '#{violetloop.correlation_id}' '#{violetloop.action_1_id}'`, timeout: 30 }] },
  { ability_id: 'ability-2', name: 'Read second decoy', tactic: 'collection', technique_id: 'T1005',
    executors: [{ platform: 'linux', name: 'sh', language: 'bash', command: `cat /tmp/second.txt && printf '%s %s' '#{violetloop.correlation_id}' '#{violetloop.action_2_id}'`, timeout: 30 }] }
];

function fixture({ markerMissing = false } = {}) {
  const requests = [];
  const profileAbilities = abilities();
  if (markerMissing) profileAbilities[1].executors[0].command = 'cat /tmp/second.txt';
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname.replace('/api/v2', '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ path, method, body });
    if (method === 'GET' && path === '/agents') return Response.json([agent()]);
    if (method === 'GET' && path === '/adversaries') return Response.json([{ adversary_id: 'profile-1', name: 'Ordered test profile',
      description: 'Two bounded reviewed steps', atomic_ordering: ['ability-1', 'ability-2'] }]);
    if (method === 'GET' && path === '/abilities') return Response.json(profileAbilities);
    if (method === 'POST' && path === '/sources') return Response.json({ id: SOURCE_ID });
    if (method === 'POST' && path === '/operations') return Response.json({ id: OPERATION_ID, name: body.name,
      group: body.group, adversary: body.adversary, host_group: [AGENT_PAW], state: 'finished' });
    if (method === 'GET' && path === `/operations/${OPERATION_ID}/links`) return Response.json([
      { id: 'link-1', paw: AGENT_PAW, ability: { ability_id: 'ability-1' }, status: 0, created: new Date().toISOString(), finish: new Date().toISOString() },
      { id: 'link-2', paw: AGENT_PAW, ability: { ability_id: 'ability-2' }, status: 0, created: new Date().toISOString(), finish: new Date().toISOString() }
    ]);
    if (method === 'DELETE' && path === `/sources/${SOURCE_ID}`) return new Response(null, { status: 204 });
    throw new Error(`Unexpected Caldera request ${method} ${path}`);
  };
  return { manager: createCalderaManager({ fetchImpl, wait: async () => {} }), requests };
}

async function approvedPlan(manager) {
  await manager.connect({ endpoint: 'https://caldera.example', token: 'caldera-key' });
  await manager.approveScope({ paw: AGENT_PAW, adversaryIds: ['profile-1'], confirmed: true, groupExclusivityConfirmed: true });
  const current = await manager.planScope();
  const profile = current.profiles[0];
  return { id: 'd99a9dd9-8637-4caa-b3c6-0ab44a3bed8d', kind: 'caldera',
    scope: { ...current.target, endpointBinding: manager.status().endpoint, profileId: profile.id, profileFingerprint: profile.fingerprint,
      expiresAt: current.target.expiresAt, groupExclusivityConfirmed: true },
    steps: profile.actions.map((action, index) => ({ index: index + 1, actionId: ACTION_IDS[index],
      profileId: profile.id, abilityId: action.abilityId })) };
}

test('Caldera exposes full ordered commands and executes one approved multi-action sequence with per-action source markers', async () => {
  const { manager, requests } = fixture();
  const plan = await approvedPlan(manager);
  assert.deepEqual(plan.steps.map((step) => step.abilityId), ['ability-1', 'ability-2']);
  const inventory = await manager.inventory();
  const profile = inventory.profiles[0];
  assert.equal(profile.executors[0].actions.length, 2);
  assert.match(profile.executors[0].actions[1].command, /violetloop\.action_2_id/);
  const operation = await manager.startApprovedOperation({ plan, confirmed: true });
  assert.equal(operation.status, 'complete');
  assert.equal(operation.expectedLinks.length, 2);
  assert.deepEqual(operation.abilityIds, ['ability-1', 'ability-2']);
  assert.equal(requests.filter((request) => request.method === 'POST' && request.path === '/operations').length, 1);
  const source = requests.find((request) => request.method === 'POST' && request.path === '/sources');
  assert.equal(source.body.facts[0].value, plan.id);
  assert.deepEqual(source.body.facts.slice(1).map((fact) => fact.value), ACTION_IDS);
  const submitted = requests.find((request) => request.method === 'POST' && request.path === '/operations');
  assert.equal(submitted.body.source.id, SOURCE_ID);
  assert.equal(submitted.body.adversary.adversary_id, 'profile-1');
});

test('Caldera excludes a profile when any ordered action cannot carry both correlation markers', async () => {
  const { manager } = fixture({ markerMissing: true });
  await manager.connect({ endpoint: 'https://caldera.example', token: 'caldera-key' });
  await assert.rejects(manager.approveScope({ paw: AGENT_PAW, adversaryIds: ['profile-1'], confirmed: true,
    groupExclusivityConfirmed: true }), /supported marker-enabled action sequence/);
});
