import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const RED_SKILL_VERSION = '1.0.0';
export const RED_TOOL_VERSION = '1.0.0';
export const FIXTURE_GENERATOR_VERSION = 'fixture-v2';
export const RED_SKILL_GUIDE = readFileSync(new URL('../skills/red/behavior-emulation.md', import.meta.url), 'utf8').trim();

const EVENT_FIELDS = ['id', 'step', 'time', 'subject', 'surface', 'source', 'activity', 'cues'];
const SKILL_REFERENCES = [
  'https://www.atomicredteam.io/docs/atomic-red-team',
  'https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md'
];

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function stableRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function exactObject(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error(`${label} arguments do not match the registered tool schema.`);
  }
}

function skillFor(scenario, action) {
  const id = action.id;
  return {
    id,
    version: RED_SKILL_VERSION,
    name: action.label,
    surface: action.surface ?? scenario.surface,
    objective: `Validate whether the ${action.label.toLowerCase()} behavior is observable in the approved synthetic exercise.`,
    applicability: `Use only for the ${scenario.name} exercise and its reviewed objective.`,
    prerequisites: ['A saved exercise plan includes this skill.', 'The exercise fixture source is available.'],
    procedure: [
      'Read the expected source, activity, and cues before execution.',
      'Invoke simulate_behavior with this skill ID exactly once for the turn.',
      'Compare the returned event fields with the expected observable.'
    ],
    expectedObservable: {
      source: action.source ?? scenario.source,
      activity: action.activity,
      cues: [...action.cues],
      fields: [...EVENT_FIELDS],
      eventCount: 2
    },
    control: { purpose: 'Pair the behavior fixture with one routine event to expose rule noise.' },
    cleanup: 'None. The tool creates in-memory synthetic events and changes no host or service state.',
    stopConditions: ['The skill ID is not in the approved plan.', 'The fixture source is marked missing.', 'The tool returns an invalid evidence shape.'],
    executionMode: 'synthetic_fixture',
    references: [...SKILL_REFERENCES]
  };
}

export function listRedSkills(scenario, actions = scenario?.redActions ?? []) {
  if (!scenario || !Array.isArray(actions)) throw new Error('A scenario and approved action list are required.');
  return actions.map((action) => skillFor(scenario, action));
}

function makeSyntheticEvidence(scenario, action, step, seed) {
  const random = stableRandom(seed + step * 101);
  const background = action.background ?? scenario.background;
  const surface = action.surface ?? scenario.surface;
  const source = action.source ?? scenario.source;
  const routine = background[Math.floor(random() * background.length)];
  const redSubject = background[Math.floor(random() * background.length)].subject;
  const ids = [0, 1].map(() => `e${step}-${Math.floor(random() * 0x100000000).toString(16).padStart(8, '0')}`);
  while (ids[0] === ids[1]) ids[1] = `e${step}-${Math.floor(random() * 0x100000000).toString(16).padStart(8, '0')}`;
  if (random() < 0.5) ids.reverse();
  const [redEventId, normalEventId] = ids;
  const redFirst = random() < 0.5;
  const redTime = step * 3 - (redFirst ? 2 : 1);
  const normalTime = step * 3 - (redFirst ? 1 : 2);
  const events = [
    { id: redEventId, step, time: `T+${String(redTime).padStart(2, '0')}:00`, subject: redSubject,
      surface, source, activity: action.activity, cues: [...action.cues] },
    { id: normalEventId, step, time: `T+${String(normalTime).padStart(2, '0')}:00`, subject: routine.subject,
      surface, source, activity: routine.activity, cues: [...routine.cues] }
  ];
  if (random() < 0.5) events.reverse();
  const missing = scenario.missingSteps?.includes(step) ?? false;
  return {
    visible: {
      events: missing ? [] : events,
      observation: {
        source,
        expectedEvents: 2,
        observedEvents: missing ? 0 : 2,
        status: missing ? 'missing_data' : 'observed',
        provenance: { sourceKind: 'synthetic', generator: FIXTURE_GENERATOR_VERSION, seed, step }
      }
    },
    oracle: { redEventId, normalEventId, actionId: action.id, impact: action.impact }
  };
}

export function createRedToolbox({ scenario, actions, seed, step, previousHash = null }) {
  const skills = listRedSkills(scenario, actions);
  const skillById = new Map(skills.map((skill, index) => [skill.id, { skill, action: actions[index] }]));
  let loadedSkillId = null;
  let chainHead = previousHash;

  function receipt(toolId, args, visibleResult, skill, agentReason = '') {
    const action = skillById.get(skill.id)?.action;
    const input = { toolId, arguments: structuredClone(args), seed, step };
    const events = visibleResult?.events ?? [];
    const body = {
      id: randomUUID(), role: 'red', toolId, toolVersion: RED_TOOL_VERSION,
      skillId: skill.id, skillVersion: skill.version, step,
      arguments: structuredClone(args), inputHash: hash(input), outputHash: hash(visibleResult),
      sourceKind: 'synthetic', generatorVersion: FIXTURE_GENERATOR_VERSION,
      expectedObservable: action ? structuredClone(skill.expectedObservable) : null,
      eventIds: events.map((event) => event.id), status: 'completed',
      agentReason: agentReason.slice(0, 240), createdAt: new Date().toISOString(), previousHash: chainHead
    };
    body.recordHash = hash(body);
    chainHead = body.recordHash;
    return body;
  }

  return {
    catalog: skills.map(({ id, version, name, surface, objective, executionMode }) =>
      ({ id, version, name, surface, objective, executionMode })),
    invoke(toolId, args, { agentReason = '' } = {}) {
      if (toolId === 'read_skill') {
        exactObject(args, ['skillId'], 'read_skill');
        const entry = skillById.get(args.skillId);
        if (!entry) throw new Error('Red requested a skill outside the approved plan.');
        loadedSkillId = entry.skill.id;
        const result = structuredClone(entry.skill);
        return { result, oracle: null, receipt: receipt(toolId, args, result, entry.skill, agentReason) };
      }
      if (toolId === 'simulate_behavior') {
        exactObject(args, ['skillId'], 'simulate_behavior');
        if (!loadedSkillId || args.skillId !== loadedSkillId) throw new Error('Red must execute the skill it just inspected.');
        const entry = skillById.get(args.skillId);
        if (!entry) throw new Error('Red requested a skill outside the approved plan.');
        const { visible, oracle } = makeSyntheticEvidence(scenario, entry.action, step, seed);
        return { result: structuredClone(visible), oracle,
          receipt: receipt(toolId, args, visible, entry.skill, agentReason) };
      }
      throw new Error('Red requested a tool that is not registered for this role.');
    },
    get chainHead() { return chainHead; }
  };
}

export function verifyToolLedger(ledger = []) {
  let previousHash = null;
  for (const entry of ledger) {
    const { recordHash, ...body } = entry;
    if (entry.previousHash !== previousHash || hash(body) !== recordHash) return false;
    previousHash = recordHash;
  }
  return true;
}
