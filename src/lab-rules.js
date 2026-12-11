import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

export const BASELINE_LAB_RULE = Object.freeze({
  id: 'local-analytic-v1',
  version: 1,
  kind: 'equals',
  field: 'eventType',
  value: 'identity.role.changed',
  label: 'Identity privilege changes',
  sourceKind: 'container_lab'
});

const RULE_FIELDS = new Set(['eventType', 'operation', 'resourceClassification', 'resourceId', 'outcome']);

export function evaluateLabRule(events, rule) {
  if (!Array.isArray(events) || !rule || rule.kind !== 'equals' || !RULE_FIELDS.has(rule.field) || typeof rule.value !== 'string') {
    throw new Error('Invalid container-lab detection rule or evidence.');
  }
  return events.filter((event) => event[rule.field] === rule.value).map((event) => event.id);
}

export function createLabRuleFromCue({ previousRule, events, cue, redEventId }) {
  if (typeof cue !== 'string' || !cue.trim()) throw new Error('Choose an observed cue for the local rule.');
  const redEvent = events.find((event) => event.id === redEventId);
  const controlEvent = events.find((event) => event.id !== redEventId);
  if (!redEvent?.cues?.includes(cue) || controlEvent?.cues?.includes(cue)) {
    throw new Error('The rule cue must identify the observed Red event without matching the benign control.');
  }
  const field = cue === 'restricted data' ? 'resourceClassification'
    : cue === 'denied access' || cue === 'successful read' ? 'outcome'
      : 'resourceId';
  const value = redEvent[field];
  const rule = {
    id: `local-analytic-v${previousRule.version + 1}`,
    version: previousRule.version + 1,
    kind: 'equals',
    field,
    value,
    label: `Restricted record access · v${previousRule.version + 1}`,
    sourceKind: 'container_lab',
    basedOnCue: cue,
    createdAt: new Date().toISOString()
  };
  const matchedIds = evaluateLabRule(events, rule);
  if (!matchedIds.includes(redEvent.id) || (controlEvent && matchedIds.includes(controlEvent.id))) {
    throw new Error('The proposed rule must match the Red event and leave the benign control unmatched.');
  }
  return rule;
}

export class LabRuleStore {
  constructor(file) { this.file = file; }

  async get() {
    try {
      const rule = JSON.parse(await readFile(this.file, 'utf8'));
      if (rule?.sourceKind !== 'container_lab' || rule?.kind !== 'equals' || !RULE_FIELDS.has(rule.field) ||
          typeof rule.value !== 'string' || !Number.isInteger(rule.version) || rule.version < 1) {
        throw new Error('Saved container-lab rule is invalid.');
      }
      return rule;
    } catch (error) {
      if (error.code === 'ENOENT') return structuredClone(BASELINE_LAB_RULE);
      throw error;
    }
  }

  async save(rule) {
    if (rule?.sourceKind !== 'container_lab' || rule?.kind !== 'equals' || !RULE_FIELDS.has(rule.field) ||
        typeof rule.value !== 'string' || !Number.isInteger(rule.version) || rule.version < 1) {
      throw new Error('Cannot save an invalid container-lab rule.');
    }
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = join(dirname(this.file), `.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(rule, null, 2), { flag: 'wx', mode: 0o600 });
    await rename(temporary, this.file);
    return rule;
  }
}
