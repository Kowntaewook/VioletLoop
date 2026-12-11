import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runEpisode } from './arena.js';
import { publicScenarios } from './scenarios.js';
import { RunStore } from './store.js';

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

export function createAppServer({ store = new RunStore(join(root, 'data', 'runs')) } = {}) {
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
      if (request.method === 'GET' && pathname === '/api/runs') return respond(response, 200, { runs: await store.list() });

      const runMatch = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})$/);
      if (request.method === 'GET' && runMatch) {
        const run = await store.get(runMatch[1]);
        return respond(response, run ? 200 : 404, run ? { run } : { error: 'Run not found.' });
      }
      if (request.method === 'POST' && pathname === '/api/runs') {
        const body = await readJson(request);
        const run = await runEpisode({ scenarioId: body.scenarioId, objective: body.objective, environment: body.environment,
          seed: body.seed, redMode: body.redMode, blueMode: body.blueMode, model: body.model });
        await store.save(run);
        return respond(response, 201, { run });
      }
      const retestMatch = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/retest$/);
      if (request.method === 'POST' && retestMatch) {
        const previousRun = await store.get(retestMatch[1]);
        if (!previousRun) return respond(response, 404, { error: 'Run to retest not found.' });
        const body = await readJson(request);
        const run = await runEpisode({
          scenarioId: previousRun.scenarioId, seed: previousRun.seed, redMode: previousRun.redMode,
          blueMode: body.blueMode ?? previousRun.blueMode,
          model: body.model ?? previousRun.agentModels?.blue ?? previousRun.agentModels?.red ?? previousRun.model ?? '',
          retestOf: previousRun.id, previousRun, detectionRule: body.detectionRule ?? null
        });
        await store.save(run);
        return respond(response, 201, { run });
      }
      respond(response, 404, { error: 'Route not found.' });
    } catch (error) {
      const isModelError = /Ollama|model/.test(error.message);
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
