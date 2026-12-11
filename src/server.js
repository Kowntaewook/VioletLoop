import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runEpisode } from './arena.js';
import { AGENTIC_DETECTION_SOURCE, AGENTIC_HUNT_FAMILIES, BLUE_SKILL_GUIDE, BLUE_SKILL_VERSION } from './blue-skills.js';
import { createExercisePlan } from './plan.js';
import { listRedSkills } from './red-tools.js';
import { getScenario, publicScenarios } from './scenarios.js';
import { PlanStore, RunStore } from './store.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]
]);
const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'"
};

function respond(response, status, data) {
  response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk.toString('utf8');
    if (raw.length > 16_384) throw new Error('Request body is too large.');
  }
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw new Error('Invalid JSON request.'); }
}

export function createAppServer({ store = new RunStore(join(root, 'data', 'runs')),
  planStore = new PlanStore(join(root, 'data', 'plans')), allowBaselineForTests = false } = {}) {
  return createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      if (request.method === 'GET' && publicFiles.has(pathname)) {
        const [name, type] = publicFiles.get(pathname);
        const content = await readFile(join(root, 'public', name));
        response.writeHead(200, { ...headers, 'content-type': type });
        response.end(content);
        return;
      }
      if (request.method === 'GET' && pathname === '/api/scenarios') return respond(response, 200, { scenarios: publicScenarios() });
      const skillsMatch = pathname.match(/^\/api\/red\/skills\/([a-z-]+)$/);
      if (request.method === 'GET' && skillsMatch) {
        const scenario = getScenario(skillsMatch[1]);
        return respond(response, scenario ? 200 : 404, scenario
          ? { role: 'red', tools: ['read_skill', 'simulate_behavior'], skills: listRedSkills(scenario) }
          : { error: 'Skill catalog not found.' });
      }
      if (request.method === 'GET' && pathname === '/api/blue/skills/agentic-framework-review') {
        return respond(response, 200, { id: 'agentic-framework-review', version: BLUE_SKILL_VERSION,
          source: AGENTIC_DETECTION_SOURCE, guide: BLUE_SKILL_GUIDE, huntFamilies: AGENTIC_HUNT_FAMILIES });
      }
      if (request.method === 'GET' && pathname === '/api/runs') return respond(response, 200, { runs: await store.list() });
      if (request.method === 'POST' && pathname === '/api/plans') {
        const body = await readJson(request);
        const selectedProvider = body.provider ?? body.mode;
        if (!['openai', 'ollama'].includes(selectedProvider) && !(allowBaselineForTests && selectedProvider === 'baseline')) {
          return respond(response, 400, { error: 'Choose OpenAI API or local Ollama.' });
        }
        const plan = await createExercisePlan({ objective: body.objective, environment: body.environment,
          provider: selectedProvider, model: body.model });
        await planStore.save(plan);
        return respond(response, 201, { plan });
      }
      const planMatch = pathname.match(/^\/api\/plans\/([0-9a-f-]{36})$/);
      if (request.method === 'GET' && planMatch) {
        const plan = await planStore.get(planMatch[1]);
        return respond(response, plan ? 200 : 404, plan ? { plan } : { error: 'Plan not found.' });
      }

      const runMatch = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})$/);
      if (request.method === 'GET' && runMatch) {
        const run = await store.get(runMatch[1]);
        return respond(response, run ? 200 : 404, run ? { run } : { error: 'Run not found.' });
      }
      if (request.method === 'POST' && pathname === '/api/runs') {
        const body = await readJson(request);
        const custom = body.scenarioId === 'custom' || body.planId != null;
        const plan = custom ? await planStore.get(body.planId) : null;
        if (custom && !plan) return respond(response, 400, { error: 'Review and save an exercise plan before running.' });
        if (plan && plan.kind !== 'synthetic') return respond(response, 400, { error: 'Unsupported plan type.' });
        const selectedProvider = body.provider ?? plan?.provider ?? (allowBaselineForTests ? 'baseline' : null);
        if (!['openai', 'ollama'].includes(selectedProvider) && !(allowBaselineForTests && selectedProvider === 'baseline')) {
          return respond(response, 400, { error: 'Choose OpenAI API or local Ollama.' });
        }
        const model = body.model ?? plan?.model ?? '';
        const internalProvider = selectedProvider === 'baseline' ? null : selectedProvider;
        const run = await runEpisode({ scenarioId: custom ? 'custom' : body.scenarioId,
          objective: plan?.objective ?? body.objective, environment: plan?.environment ?? body.environment,
          plan, seed: body.seed, provider: internalProvider,
          ...(selectedProvider === 'baseline' ? { redMode: 'baseline', blueMode: 'baseline', purpleMode: 'baseline' } : {}),
          model, purpleModel: model });
        await store.save(run);
        return respond(response, 201, { run });
      }
      const retestMatch = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/retest$/);
      if (request.method === 'POST' && retestMatch) {
        const previousRun = await store.get(retestMatch[1]);
        if (!previousRun) return respond(response, 404, { error: 'Run to retest not found.' });
        const body = await readJson(request);
        const selectedProvider = body.provider ?? previousRun.provider ??
          (allowBaselineForTests && previousRun.redMode === 'baseline' ? 'baseline' : null);
        if (!['openai', 'ollama'].includes(selectedProvider) &&
            !(allowBaselineForTests && selectedProvider === 'baseline')) {
          return respond(response, 400, { error: 'Choose OpenAI API or local Ollama before retesting.' });
        }
        const internalProvider = selectedProvider === 'baseline' ? null : selectedProvider;
        const run = await runEpisode({
          scenarioId: previousRun.scenarioId, seed: previousRun.seed, provider: internalProvider,
          redMode: previousRun.redMode, blueMode: selectedProvider === 'baseline' ? 'baseline' : selectedProvider,
          model: body.model ?? previousRun.agentModels?.blue ?? previousRun.agentModels?.red ?? previousRun.model ?? '',
          purpleMode: selectedProvider === 'baseline' ? 'baseline' : selectedProvider,
          purpleModel: body.model ?? previousRun.agentModels?.purple ?? previousRun.model ?? '',
          retestOf: previousRun.id, previousRun, detectionRule: body.detectionRule ?? null
        });
        await store.save(run);
        return respond(response, 201, { run });
      }
      respond(response, 404, { error: 'Route not found.' });
    } catch (error) {
      const isModelError = /Ollama|OpenAI|API|model/.test(error.message);
      respond(response, isModelError ? 502 : 400, { error: error.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  createAppServer().listen(port, '127.0.0.1', () => {
    console.log(`VioletLoop: http://127.0.0.1:${port}`);
  });
}
