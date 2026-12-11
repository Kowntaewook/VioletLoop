import { randomUUID } from 'node:crypto';
import { createBaselineAgent, createModelAgent } from './agents.js';
import { createBriefExercise } from './brief.js';

const EXPECTED_EVENT_FIELDS = ['id', 'step', 'time', 'subject', 'surface', 'source', 'activity', 'cues'];
const PLAN_STEPS = 4;

export async function createExercisePlan({ objective, environment, provider, mode, model = '' } = {}) {
  const scenario = createBriefExercise({ objective, environment });
  const selectedProvider = provider ?? mode;
  if (!['openai', 'ollama', 'baseline'].includes(selectedProvider)) throw new Error('Choose OpenAI API or local Ollama.');

  const agent = selectedProvider === 'baseline' ? createBaselineAgent() : createModelAgent(selectedProvider, model);
  const decision = await agent.choosePlan({ scenario, available: scenario.redActions });
  const allowed = new Map(scenario.redActions.map((action) => [action.id, action]));
  const ids = decision?.actionIds;
  if (!Array.isArray(ids) || ids.length !== PLAN_STEPS || new Set(ids).size !== PLAN_STEPS ||
      ids.some((id) => typeof id !== 'string' || !allowed.has(id))) {
    throw new Error('Plan must select exactly four unique actions from the allowed set.');
  }
  if (typeof decision.reason !== 'string' || !decision.reason.trim() || decision.reason.length > 240) {
    throw new Error('Plan needs a short rationale.');
  }

  const actions = ids.map((id) => structuredClone(allowed.get(id)));
  return {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    kind: 'synthetic',
    objective: scenario.objective,
    environment: scenario.environment,
    mode: selectedProvider,
    provider: selectedProvider === 'baseline' ? null : selectedProvider,
    model: selectedProvider === 'baseline' ? null : model,
    rationale: decision.reason.trim().replace(/\s+/g, ' '),
    agentMeta: structuredClone(decision.meta ?? { mode: selectedProvider, provider: selectedProvider }),
    steps: actions.map((action) => ({
      actionId: action.id,
      label: action.label,
      surface: action.surface,
      source: action.source,
      activity: action.activity,
      expectedCues: [...action.cues],
      expectedEventFields: [...EXPECTED_EVENT_FIELDS],
      expectedEvents: 2,
      analytic: 'two non-routine cues'
    })),
    exercise: { ...scenario, redActions: actions }
  };
}
