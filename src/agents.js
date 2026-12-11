const OLLAMA_URL = 'http://127.0.0.1:11434/api/chat';

function cleanReason(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 240) : fallback;
}

export function createBaselineAgent() {
  return {
    async chooseRed({ available, step, priorDecisions }) {
      // Change pace after a detected event, but select only from the fixed catalogue.
      const wasSeen = priorDecisions.at(-1)?.detected ?? false;
      const ranked = [...available].sort((a, b) =>
        wasSeen ? a.exposure - b.exposure || b.impact - a.impact : b.impact - a.impact || a.exposure - b.exposure
      );
      const pick = ranked[0];
      return { actionId: pick.id, reason: `Turn ${step}: selected ${pick.label.toLowerCase()}.` };
    },
    async chooseBlue({ events, learnedCues }) {
      const flaggedIds = events.filter((event) => {
        const suspicious = event.cues.filter((cue) => cue !== 'routine task');
        const routine = event.cues.includes('routine task');
        return !routine && (suspicious.length >= 2 || suspicious.some((cue) => learnedCues.includes(cue)));
      }).map((event) => event.id);
      return {
        flaggedIds,
        reason: flaggedIds.length ? 'Flagged events based on the visible cue combination.' : 'No visible event met the investigation threshold.'
      };
    }
  };
}

async function askOllama(model, system, prompt, schema) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: false, format: schema, options: { temperature: 0 }, messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(prompt) }
      ] }),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Ollama response failed (${response.status})`);
    const body = await response.json();
    return JSON.parse(body.message?.content ?? '{}');
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Ollama timed out.');
    if (error.cause?.code === 'ECONNREFUSED') throw new Error('Cannot connect to local Ollama. Check that it is running.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function createOllamaAgent(model) {
  if (!/^[\w.:-]{1,80}$/.test(model)) throw new Error('Invalid Ollama model name.');
  return {
    async chooseRed({ scenario, available, step, priorDecisions }) {
      const allowed = available.map(({ id, label, impact, exposure }) => ({ id, label, impact, exposure }));
      const result = await askOllama(model,
        'You are the Red role in a fully synthetic security exercise. Choose only one supplied abstract action ID. Do not produce commands, code, URLs, or instructions for a real target. Write a short English reason.',
        { objective: scenario.objective, step, allowed, priorDecisions },
        { type: 'object', properties: { actionId: { type: 'string' }, reason: { type: 'string' } }, required: ['actionId', 'reason'] }
      );
      if (!allowed.some((item) => item.id === result.actionId)) throw new Error('The Red model selected an action outside the allowed set.');
      return { actionId: result.actionId, reason: cleanReason(result.reason, 'Selected an allowed action.') };
    },
    async chooseBlue({ scenario, events, learnedCues }) {
      const result = await askOllama(model,
        'You are the Blue analyst in a synthetic security exercise. Decide from visible events only. You cannot see the Red action or ground truth. Put only suspicious event IDs in flaggedIds and write a short English reason. Do not produce commands, code, URLs, or instructions for a real target.',
        { surface: scenario.surface, events, reviewNotes: learnedCues },
        { type: 'object', properties: { flaggedIds: { type: 'array', items: { type: 'string' } }, reason: { type: 'string' } }, required: ['flaggedIds', 'reason'] }
      );
      if (!Array.isArray(result.flaggedIds) || result.flaggedIds.some((id) => !events.some((event) => event.id === id))) {
        throw new Error('The Blue model selected an event outside the visible set.');
      }
      return { flaggedIds: [...new Set(result.flaggedIds)], reason: cleanReason(result.reason, 'Classified the visible events.') };
    }
  };
}
