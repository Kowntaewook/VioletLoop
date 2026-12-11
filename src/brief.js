import { scenarios } from './scenarios.js';

const domainTerms = {
  identity: ['identity', 'account', 'login', 'sign in', 'authentication', 'sso', 'iam', 'privilege'],
  endpoint: ['endpoint', 'device', 'workstation', 'laptop', 'endpoint protection'],
  cloud: ['cloud', 'bucket', 'aws', 'azure', 'gcp'],
  saas: ['saas', 'workspace', 'document', 'sharing', 'collaboration', 'tenant']
};

function cleanBrief(value, label, limit) {
  if (typeof value !== 'string') throw new Error(`${label} is required.`);
  const text = value.trim().replace(/\s+/g, ' ');
  if (text.length < 12 || text.length > limit) throw new Error(`${label} must be 12–${limit} characters.`);
  return text;
}

function matches(text, phrase) {
  const normalized = ` ${text.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const term = ` ${phrase.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return normalized.includes(term);
}

export function createBriefExercise({ objective, environment } = {}) {
  const goal = cleanBrief(objective, 'Objective', 240);
  const setting = cleanBrief(environment, 'Environment', 400);
  const brief = `${goal} ${setting}`.toLowerCase();
  const domains = scenarios.filter((scenario) => scenario.id !== 'telemetry-gap');
  const ranked = domains.flatMap((scenario) => {
    const domainScore = domainTerms[scenario.id].reduce((total, term) => total + (matches(brief, term) ? 1 : 0), 0);
    if (!domainScore) return [];
    return scenario.redActions.map((action) => {
      const actionTerms = [action.label.toLowerCase(), ...action.cues];
      const actionScore = actionTerms.reduce((total, term) => total + (matches(brief, term) ? 1 : 0), 0);
      return {
        ...action, id: `${scenario.id}.${action.id}`, surface: scenario.surface,
        source: scenario.source, background: structuredClone(scenario.background),
        relevance: domainScore * 10 + actionScore
      };
    });
  });
  if (!ranked.length) throw new Error('No supported synthetic surface found. Describe a fictional identity, endpoint, cloud, or SaaS environment.');
  const actions = ranked.sort((a, b) => b.relevance - a.relevance || b.impact - a.impact).slice(0, 8);

  return {
    id: 'custom', name: goal.length > 58 ? `${goal.slice(0, 57)}…` : goal,
    objective: goal, environment: setting, surface: 'Mixed', source: 'Synthetic audit events',
    threshold: 5, redActions: actions, background: [], generator: 'brief-v1'
  };
}
