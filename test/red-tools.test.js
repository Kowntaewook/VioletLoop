import test from 'node:test';
import assert from 'node:assert/strict';
import { createRedToolbox, listRedSkills, verifyToolLedger } from '../src/red-tools.js';
import { getScenario } from '../src/scenarios.js';

test('Red skills describe scope, evidence, prerequisites, and cleanup', () => {
  const scenario = getScenario('identity');
  const skills = listRedSkills(scenario);
  assert.equal(skills.length, scenario.redActions.length);
  for (const skill of skills) {
    assert.equal(skill.executionMode, 'synthetic_fixture');
    assert.ok(skill.prerequisites.length);
    assert.ok(skill.expectedObservable.fields.includes('source'));
    assert.match(skill.cleanup, /changes no host or service state/);
  }
});

test('Red tool calls are allowlisted, versioned, replayable, and hash chained', () => {
  const scenario = getScenario('identity');
  const action = scenario.redActions[0];
  const toolbox = createRedToolbox({ scenario, actions: [action], seed: 2408, step: 1 });
  assert.deepEqual(toolbox.catalog.map(({ id }) => id), [action.id]);
  assert.throws(() => toolbox.invoke('run_shell', {}), /not registered/);
  assert.throws(() => toolbox.invoke('read_skill', { skillId: 'outside' }), /outside the approved plan/);
  assert.throws(() => toolbox.invoke('read_skill', { skillId: action.id, command: 'extra' }), /schema/);

  const read = toolbox.invoke('read_skill', { skillId: action.id }, { agentReason: 'Inspect the relevant telemetry contract.' });
  assert.equal(read.result.id, action.id);
  assert.equal(read.receipt.toolId, 'read_skill');
  assert.throws(() => toolbox.invoke('simulate_behavior', { skillId: 'outside' }), /just inspected/);
  const simulation = toolbox.invoke('simulate_behavior', { skillId: action.id }, { agentReason: 'Run the reviewed fixture.' });
  assert.equal(simulation.result.events.length, 2);
  assert.deepEqual(simulation.receipt.eventIds, simulation.result.events.map((event) => event.id));
  assert.equal(simulation.receipt.sourceKind, 'synthetic');
  assert.equal(simulation.receipt.outputHash.length, 64);
  assert.equal(verifyToolLedger([read.receipt, simulation.receipt]), true);
  assert.equal(verifyToolLedger([read.receipt, { ...simulation.receipt, eventIds: ['tampered'] }]), false);

  const replayToolbox = createRedToolbox({ scenario, actions: [action], seed: 2408, step: 1 });
  replayToolbox.invoke('read_skill', { skillId: action.id });
  const replay = replayToolbox.invoke('simulate_behavior', { skillId: action.id });
  assert.deepEqual(replay.result, simulation.result);
  assert.equal(replay.receipt.outputHash, simulation.receipt.outputHash);
});
