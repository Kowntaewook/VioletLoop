import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runEpisode } from './arena.js';
import { AGENTIC_DETECTION_SOURCE, AGENTIC_HUNT_FAMILIES, BLUE_SKILL_GUIDE, BLUE_SKILL_VERSION } from './blue-skills.js';
import { createContainerLabAdapter } from './container-lab.js';
import { createContainerLabPlan, improveAndRetestContainerLabRun, runContainerLabExercise, summarizeLabRunForPlanner } from './lab-arena.js';
import { LabRuleStore } from './lab-rules.js';
import { createExercisePlan } from './plan.js';
import { listRedSkills } from './red-tools.js';
import { getScenario, publicScenarios } from './scenarios.js';
import { PlanStore, RunStore } from './store.js';
import { createTelemetryManager } from './telemetry.js';
import { createCalderaManager } from './caldera.js';
import { createCalderaPlan, runCalderaExercise, summarizeCalderaRunForPlanner } from './caldera-arena.js';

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
  planStore = new PlanStore(join(root, 'data', 'plans')),
  labRuleStore = new LabRuleStore(join(root, 'data', 'lab-rule.json')),
  lab = createContainerLabAdapter(), modelAgentFactory = undefined,
  telemetry = createTelemetryManager(), caldera = createCalderaManager(), allowBaselineForTests = false } = {}) {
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
      if (request.method === 'GET' && pathname === '/api/lab/status') return respond(response, 200, await lab.status());
      if (request.method === 'GET' && pathname === '/api/telemetry/status') return respond(response, 200, telemetry.status());
      if (request.method === 'POST' && pathname === '/api/telemetry/configure') {
        const body = await readJson(request);
        return respond(response, 200, telemetry.configure(body));
      }
      if (request.method === 'POST' && pathname === '/api/telemetry/test') return respond(response, 200, await telemetry.test());
      if (request.method === 'POST' && pathname === '/api/telemetry/disconnect') return respond(response, 200, telemetry.disconnect());
      if (request.method === 'GET' && pathname === '/api/caldera/status') return respond(response, 200, caldera.status());
      if (request.method === 'POST' && pathname === '/api/caldera/connect') {
        const body = await readJson(request);
        return respond(response, 200, await caldera.connect(body));
      }
      if (request.method === 'GET' && pathname === '/api/caldera/inventory') return respond(response, 200, await caldera.inventory());
      if (request.method === 'POST' && pathname === '/api/caldera/scope') {
        const body = await readJson(request);
        return respond(response, 200, await caldera.approveScope(body));
      }
      if (request.method === 'POST' && pathname === '/api/caldera/disconnect') return respond(response, 200, caldera.disconnect());
      if (request.method === 'POST' && pathname === '/api/caldera/plans') {
        const body = await readJson(request);
        const activeScope = await caldera.planScope();
        const activeEndpoint = caldera.status().endpoint;
        const activeTelemetry = telemetry.status();
        const activeProfileFingerprints = new Map(activeScope.profiles.map((profile) => [profile.id, profile.fingerprint]));
        const learningHistory = [];
        if (body.previousRunId != null) {
          if (typeof body.previousRunId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.previousRunId)) {
            return respond(response, 400, { error: 'Choose a valid previous run for adaptive planning.' });
          }
          let cursor = await store.get(body.previousRunId);
          if (!cursor || cursor.kind !== 'caldera' || cursor.status !== 'complete') {
            return respond(response, 400, { error: 'Adaptive planning needs a completed Caldera review.' });
          }
          const seen = new Set();
          while (cursor && learningHistory.length < 5 && !seen.has(cursor.id)) {
            seen.add(cursor.id);
            const priorScope = cursor.scope ?? cursor.plan?.scope;
            if (priorScope?.endpointBinding !== activeEndpoint || priorScope?.paw !== activeScope.target.paw ||
                priorScope?.host !== activeScope.target.host || priorScope?.group !== activeScope.target.group ||
                activeProfileFingerprints.get(priorScope?.profileId) !== priorScope?.profileFingerprint ||
                JSON.stringify(cursor.plan?.telemetryBinding) !== JSON.stringify(activeTelemetry)) break;
            learningHistory.unshift(summarizeCalderaRunForPlanner(cursor));
            const parentId = cursor.adaptedFromRunId ?? cursor.retestOf ?? cursor.plan?.adaptedFromRunId ?? null;
            cursor = parentId ? await store.get(parentId) : null;
          }
        }
        const plan = await createCalderaPlan({ objective: body.objective, environment: body.environment,
          provider: body.provider, model: body.model, caldera, telemetry, scopeConfirmed: body.scopeConfirmed,
          learningHistory, ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        await planStore.save(plan);
        return respond(response, 201, { plan });
      }
      if (request.method === 'POST' && pathname === '/api/caldera/runs') {
        const body = await readJson(request);
        const plan = await planStore.get(body.planId);
        if (!plan || plan.kind !== 'caldera') return respond(response, 400, { error: 'Review a Caldera plan before running.' });
        const prior = await store.findByPlanId(plan.id);
        if (prior) return respond(response, prior.status === 'complete' ? 200 : 202, { run: prior,
          error: 'This plan already created a Caldera operation; refresh the saved run instead of executing again.' });
        let run;
        try {
          run = await runCalderaExercise({ plan, provider: body.provider, model: body.model, caldera, telemetry,
            confirmed: body.confirmed, onCheckpoint: (checkpoint) => store.update(checkpoint),
            ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        } catch (error) {
          if (error.partialRun) await store.update(error.partialRun);
          return respond(response, 502, { error: String(error.message ?? 'Caldera exercise failed.'), ...(error.partialRun ? { run: error.partialRun } : {}) });
        }
        await store.update(run);
        return respond(response, run.status === 'pending' ? 202 : 201, { run });
      }
      const calderaRefreshMatch = pathname.match(/^\/api\/caldera\/runs\/([0-9a-f-]{36})\/refresh$/);
      if (request.method === 'POST' && calderaRefreshMatch) {
        const previousRun = await store.get(calderaRefreshMatch[1]);
        if (!previousRun || previousRun.kind !== 'caldera' || previousRun.status !== 'pending') return respond(response, 400, { error: 'A pending Caldera run is required.' });
        const run = await runCalderaExercise({ plan: previousRun.plan, provider: previousRun.provider, model: previousRun.model,
          caldera, telemetry, confirmed: true, existingRun: previousRun,
          onCheckpoint: (checkpoint) => store.update(checkpoint),
          ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        await store.update(run);
        return respond(response, run.status === 'pending' ? 202 : 200, { run });
      }
      const calderaRetestMatch = pathname.match(/^\/api\/caldera\/runs\/([0-9a-f-]{36})\/retest$/);
      if (request.method === 'POST' && calderaRetestMatch) {
        const previousRun = await store.get(calderaRetestMatch[1]);
        if (!previousRun || previousRun.kind !== 'caldera' || previousRun.status !== 'complete') {
          return respond(response, 400, { error: 'A completed Caldera review is required before recording an external change.' });
        }
        const body = await readJson(request);
        if (body.confirmed !== true || body.changeType !== 'detection_rule') {
          return respond(response, 400, { error: 'Confirm that the external detection-rule change has been applied.' });
        }
        const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
        const summary = typeof body.summary === 'string' ? body.summary.trim().replace(/\s+/g, ' ') : '';
        if (reference.length < 2 || reference.length > 160 || summary.length < 20 || summary.length > 1000) {
          return respond(response, 400, { error: 'Enter a change reference and a 20–1000 character summary.' });
        }
        const priorRetest = (await store.list()).find((item) => item.kind === 'caldera' && item.retestOf === previousRun.id);
        if (priorRetest) return respond(response, 409, { error: 'This run already has a retest. Continue from the latest run to record another change.' });
        const activeScope = await caldera.planScope();
        const activeProfile = activeScope.profiles.find((item) => item.id === previousRun.plan?.scope?.profileId);
        const previousAbilityIds = (previousRun.plan?.steps ?? []).map((step) => step.abilityId);
        const activeTelemetry = telemetry.status();
        if (!activeProfile || activeProfile.fingerprint !== previousRun.plan.scope.profileFingerprint ||
            JSON.stringify(activeProfile.abilityIds) !== JSON.stringify(previousAbilityIds) ||
            activeScope.target.paw !== previousRun.plan.scope.paw || activeScope.target.host !== previousRun.plan.scope.host ||
            activeScope.target.group !== previousRun.plan.scope.group || caldera.status().endpoint !== previousRun.plan.scope.endpointBinding) {
          return respond(response, 409, { error: 'Reapprove the exact Caldera agent, exclusive group, and same reviewed profile before retesting.' });
        }
        if (JSON.stringify(activeTelemetry) !== JSON.stringify(previousRun.plan.telemetryBinding)) {
          return respond(response, 409, { error: 'Restore the same Elastic/Splunk endpoint, indexes, and action-marker fields before retesting.' });
        }
        const priorReview = summarizeCalderaRunForPlanner(previousRun);
        const plan = structuredClone(previousRun.plan);
        const now = new Date().toISOString();
        const improvementRecord = { type: body.changeType, reference, summary, appliedByOperator: true, attestedAt: now };
        plan.id = randomUUID();
        plan.createdAt = now;
        plan.retestOf = previousRun.id;
        plan.adaptedFromRunId = previousRun.id;
        plan.iteration = (previousRun.iteration ?? 1) + 1;
        plan.steps = plan.steps.map((step) => ({ ...step, actionId: randomUUID() }));
        plan.improvementRecord = improvementRecord;
        plan.priorReview = priorReview;
        plan.learningHistory = [...(previousRun.plan.learningHistory ?? []), priorReview].slice(-5);
        plan.rationale = `Repeat the approved ${plan.steps[0].profileName} sequence after the operator-recorded detection-rule change (${reference}).`;
        plan.strategy = 'Replay every reviewed action in the same order with fresh per-run markers, then compare linked events, Blue reviews, and SIEM/EDR alerts.';
        plan.adaptationReason = 'The same ordered Red profile is repeated after the operator documented a detection-rule change; all run and action markers are fresh.';
        plan.telemetryBinding = activeTelemetry;
        plan.scope = { ...previousRun.plan.scope, endpointBinding: caldera.status().endpoint,
          endpointOrigin: caldera.status().endpointOrigin, paw: activeScope.target.paw, host: activeScope.target.host,
          username: activeScope.target.username, platform: activeScope.target.platform, group: activeScope.target.group,
          profileId: activeProfile.id, profileFingerprint: activeProfile.fingerprint, abilityIds: activeProfile.abilityIds,
          approvedAt: activeScope.target.approvedAt, expiresAt: activeScope.target.expiresAt,
          groupExclusivityConfirmed: activeScope.target.groupExclusivityConfirmed === true };
        await planStore.save(plan);
        let run;
        try {
          run = await runCalderaExercise({ plan, provider: plan.provider, model: plan.model, caldera, telemetry,
            confirmed: true, onCheckpoint: (checkpoint) => store.update(checkpoint),
            ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        } catch (error) {
          if (error.partialRun) await store.update(error.partialRun);
          return respond(response, 502, { error: String(error.message ?? 'Caldera retest failed.'), ...(error.partialRun ? { run: error.partialRun } : {}) });
        }
        await store.update(run);
        return respond(response, run.status === 'pending' ? 202 : 201, { run });
      }
      if (request.method === 'POST' && pathname === '/api/lab/start') return respond(response, 200, await lab.start());
      if (request.method === 'POST' && pathname === '/api/lab/stop') return respond(response, 200, await lab.stop());
      if (request.method === 'POST' && pathname === '/api/lab/reset') {
        const body = await readJson(request);
        if (body.confirmed !== true) return respond(response, 400, { error: 'Confirm reset of the disposable lab.' });
        return respond(response, 200, await lab.reset());
      }
      if (request.method === 'POST' && pathname === '/api/lab/plans') {
        const body = await readJson(request);
        const learningHistory = [];
        if (body.previousRunId != null) {
          if (typeof body.previousRunId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.previousRunId)) {
            return respond(response, 400, { error: 'Choose a valid previous run for adaptive planning.' });
          }
          let cursor = await store.get(body.previousRunId);
          if (!cursor || cursor.kind !== 'container_lab' || cursor.status !== 'complete') {
            return respond(response, 400, { error: 'Adaptive planning needs a completed container-lab review.' });
          }
          const seen = new Set();
          while (cursor && learningHistory.length < 5 && !seen.has(cursor.id)) {
            seen.add(cursor.id);
            learningHistory.unshift(summarizeLabRunForPlanner(cursor));
            const parentId = cursor.adaptedFromRunId ?? cursor.retestOf ?? cursor.plan?.adaptedFromRunId ?? null;
            cursor = parentId ? await store.get(parentId) : null;
          }
        }
        const plan = await createContainerLabPlan({ objective: body.objective, environment: body.environment,
          provider: body.provider, model: body.model, lab, scopeConfirmed: body.scopeConfirmed,
          learningHistory, telemetryBinding: telemetry.status(),
          ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        await planStore.save(plan);
        return respond(response, 201, { plan });
      }
      if (request.method === 'POST' && pathname === '/api/lab/runs') {
        const body = await readJson(request);
        const plan = await planStore.get(body.planId);
        if (!plan || plan.kind !== 'container_lab') return respond(response, 400, { error: 'Review a local-container plan before running.' });
        if (body.scopeConfirmed !== true) return respond(response, 400, { error: 'Confirm that Red may act only inside the disposable lab.' });
        const run = await runContainerLabExercise({ plan, provider: body.provider, model: body.model,
          lab, telemetry, ruleStore: labRuleStore, onCheckpoint: (checkpoint) => store.update(checkpoint),
          ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        await store.update(run);
        return respond(response, 201, { run });
      }
      const improveRetestMatch = pathname.match(/^\/api\/lab\/runs\/([0-9a-f-]{36})\/improve-and-retest$/);
      if (request.method === 'POST' && improveRetestMatch) {
        const previousRun = await store.get(improveRetestMatch[1]);
        if (!previousRun || previousRun.kind !== 'container_lab') return respond(response, 404, { error: 'Container-lab run not found.' });
        const body = await readJson(request);
        const hasCue = typeof body.cue === 'string' && body.cue.trim().length > 0;
        const hasResponse = body.responseAction === 'contain_test_principal';
        if (body.confirmed !== true) return respond(response, 400, { error: 'Confirm the selected lab improvement and actual Red retest.' });
        if (hasCue === hasResponse) return respond(response, 400, { error: 'Choose exactly one analytic update or Purple-approved response.' });
        const run = await improveAndRetestContainerLabRun({ previousRun, cue: hasCue ? body.cue : null,
          responseAction: hasResponse ? body.responseAction : null, confirmed: body.confirmed,
          lab, telemetry, ruleStore: labRuleStore, onCheckpoint: (checkpoint) => store.update(checkpoint),
          ...(modelAgentFactory ? { agentFactory: modelAgentFactory } : {}) });
        await store.update(run);
        return respond(response, 201, { run });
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
      if (error.partialRun) {
        try { await store.update(error.partialRun); } catch {}
        return respond(response, 502, { error: error.message, runId: error.partialRun.id, status: 'incomplete' });
      }
      const isModelError = /Ollama|OpenAI|API|model/.test(error.message);
      const isLabUnavailable = /^Could not (?:up|down|start|stop) the local container lab|^Container lab is unavailable|^Container lab request failed|^Container lab returned|^Container lab scope does not match|^The lab instance changed|^The target does not satisfy/i.test(error.message);
      const isScopeConflict = /^The lab instance changed|^The approved lab scope expired/i.test(error.message);
      respond(response, isModelError ? 502 : isScopeConflict ? 409 : isLabUnavailable ? 503 : 400, { error: error.message });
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
