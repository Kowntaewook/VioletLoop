import { execFile as nodeExecFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFile = promisify(nodeExecFile);
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const COMPOSE_FILE = join(ROOT, 'lab', 'compose.yaml');
const PROJECT_NAME = 'violetloop-training-lab';
const CONTAINER_NAME = 'violetloop-training-lab';
const IMAGE_NAME = 'violetloop-training-lab:local';
const LAB_ID = 'violetloop-disposable-container-lab';
const CONTAINER_REQUEST_SCRIPT = `
const [path, method, bodyText] = process.argv.slice(1);
const response = await fetch(new URL(path, 'http://127.0.0.1:4181'), {
  method,
  headers: { 'content-type': 'application/json', 'user-agent': 'VioletLoop/0.2 local-lab-adapter' },
  ...(bodyText && bodyText !== 'null' ? { body: bodyText } : {})
});
const raw = await response.text();
process.stdout.write(JSON.stringify({ status: response.status, raw }));
`;
const ACTIONS = new Map([
  ['read_restricted_record', { recordId: 'restricted-report-001' }],
  ['read_sensitive_case_file', { recordId: 'sensitive-case-001' }]
]);

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function hashText(value) { return createHash('sha256').update(value).digest('hex'); }
function parseJsonOutput(value, label) {
  try { return JSON.parse(String(value ?? '').trim()); }
  catch { throw new Error(`${label} returned invalid JSON.`); }
}

export function createContainerLabAdapter({ fetchImpl = globalThis.fetch, baseUrl = null,
  execFileImpl = execFile, readLogsImpl = null, wait = delay, readinessTimeoutMs = 30_000 } = {}) {
  async function runDocker(args, { timeout = 10_000, maxBuffer = 4_194_304 } = {}) {
    try {
      return await execFileImpl('docker', args, { cwd: ROOT, timeout, maxBuffer });
    } catch (error) {
      const detail = String(error.stderr || error.message || 'Docker command failed.').trim();
      throw new Error(`Container lab is unavailable: ${detail.slice(0, 400)}`);
    }
  }

  async function inspectTarget() {
    if (baseUrl) return null;
    const result = await runDocker(['inspect', '--type', 'container', CONTAINER_NAME]);
    const [container] = parseJsonOutput(result.stdout, 'Docker container inspection');
    const labels = container?.Config?.Labels ?? {};
    const networkEntries = Object.entries(container?.NetworkSettings?.Networks ?? {});
    const expectedConfig = labels['com.docker.compose.project.config_files']?.split(',').map((item) => item.trim()) ?? [];
    const validContainer = container?.State?.Running === true && container?.Name === `/${CONTAINER_NAME}` &&
      labels['com.docker.compose.project'] === PROJECT_NAME && labels['com.docker.compose.service'] === 'target' &&
      expectedConfig.includes(COMPOSE_FILE) && container?.Config?.Image === IMAGE_NAME &&
      container?.HostConfig?.ReadonlyRootfs === true && container?.HostConfig?.Privileged === false &&
      (container?.HostConfig?.CapDrop ?? []).includes('ALL') &&
      (container?.HostConfig?.SecurityOpt ?? []).includes('no-new-privileges:true') &&
      (container?.Mounts ?? []).length === 0 &&
      Object.values(container?.HostConfig?.PortBindings ?? {}).every((bindings) => !bindings?.length) &&
      networkEntries.length === 1 && container.Id;
    if (!validContainer) throw new Error('The Docker target does not match VioletLoop’s owned, isolated lab contract.');
    const [networkName] = networkEntries[0];
    const networkResult = await runDocker(['network', 'inspect', '--format', '{{json .}}', networkName]);
    const network = parseJsonOutput(networkResult.stdout, 'Docker network inspection');
    if (network?.Name !== networkName || network?.Internal !== true ||
        network?.Labels?.['com.docker.compose.project'] !== PROJECT_NAME) {
      throw new Error('The Docker network is not VioletLoop’s internal lab network.');
    }
    return { id: container.Id, imageId: container.Image, networkName,
      isolation: { internalNetwork: true, readOnlyRoot: true, hostMounts: false, publishedPorts: false,
        capabilitiesDropped: true, noNewPrivileges: true } };
  }

  async function request(path, { method = 'GET', body, allowedStatuses = [200], timeoutMs = 5_000 } = {}) {
    let status;
    let raw;
    try {
      if (baseUrl) {
        const response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers: { 'content-type': 'application/json', 'user-agent': 'VioletLoop/0.2 local-lab-adapter' },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(timeoutMs)
        });
        status = response.status;
        raw = await response.text();
      } else {
        const target = await inspectTarget();
        const result = await runDocker(['exec', target.id, 'node', '--input-type=module', '-e',
          CONTAINER_REQUEST_SCRIPT, path, method, JSON.stringify(body ?? null)], { timeout: timeoutMs });
        const envelope = parseJsonOutput(result.stdout, 'Container request');
        status = envelope.status;
        raw = envelope.raw;
      }
    } catch (error) {
      if (error.message.startsWith('Container lab')) throw error;
      const detail = String(error.stderr || error.message || 'Container request failed.').trim();
      throw new Error(`Container lab request failed: ${detail.slice(0, 400)}`);
    }
    let data;
    try { data = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error('Container lab returned invalid JSON.'); }
    if (!allowedStatuses.includes(status)) throw new Error(data.error ?? `Container lab request failed (${status}).`);
    return { status, data, raw };
  }

  async function runCompose(action, extraArgs = []) {
    const args = ['compose', '--project-name', PROJECT_NAME, '--file', COMPOSE_FILE, action, ...extraArgs];
    try {
      return await execFileImpl('docker', args, { cwd: ROOT, timeout: 300_000, maxBuffer: 1_048_576 });
    } catch (error) {
      const detail = String(error.stderr || error.message || 'Docker command failed.').trim();
      throw new Error(`Could not ${action} the local container lab: ${detail.slice(0, 700)}`);
    }
  }

  async function readContainerLogs(target) {
    if (readLogsImpl) return String(await readLogsImpl(target));
    if (baseUrl) throw new Error('The in-process test adapter needs a log source.');
    const result = await runDocker(['logs', target.id], { timeout: 10_000, maxBuffer: 4_194_304 });
    return String(result.stdout ?? '');
  }

  async function status() {
    try {
      const target = await inspectTarget();
      const { data } = await request('/health', { timeoutMs: 1_200 });
      if (data.labId !== LAB_ID || typeof data.instanceId !== 'string') throw new Error('Unexpected lab identity.');
      return { status: 'ready', labId: LAB_ID, instanceId: data.instanceId, containerName: CONTAINER_NAME,
        ...(target ? { containerId: target.id, isolation: target.isolation } : { containerId: 'test-container' }) };
    } catch {
      return { status: 'stopped', labId: LAB_ID, containerName: CONTAINER_NAME };
    }
  }

  async function waitUntilReady() {
    const deadline = Date.now() + readinessTimeoutMs;
    let lastError = 'Container health check has not completed.';
    while (Date.now() < deadline) {
      const current = await status();
      if (current.status === 'ready') return current;
      await wait(500);
    }
    throw new Error(`Container started but did not become healthy: ${lastError}`);
  }

  return {
    async status() { return status(); },
    async start() {
      await runCompose('up', ['--build', '--detach']);
      return waitUntilReady();
    },
    async stop() {
      await runCompose('down', ['--remove-orphans']);
      return status();
    },
    async scope() {
      const target = await inspectTarget();
      const { data } = await request('/v1/scope');
      if (data.labId !== LAB_ID || typeof data.instanceId !== 'string' || !Array.isArray(data.allowedRecordIds)) {
        throw new Error('The target does not report the expected VioletLoop lab identity.');
      }
      return { ...data, containerId: target?.id ?? 'test-container', imageId: target?.imageId ?? 'test-image',
        isolation: target?.isolation ?? { internalNetwork: true, readOnlyRoot: true, hostMounts: false,
          publishedPorts: false, capabilitiesDropped: true, noNewPrivileges: true } };
    },
    async reset() {
      return (await request('/v1/reset', { method: 'POST', body: { confirmation: 'reset-disposable-lab' } })).data;
    },
    async executeBehavior({ actionId, runId, correlationId, instanceId, containerId, expectedOutcome = 'success' }) {
      const action = ACTIONS.get(actionId);
      if (!action) throw new Error('Red requested a behavior outside the registered container-lab skills.');
      if (!['success', 'denied'].includes(expectedOutcome)) throw new Error('Unsupported expected lab outcome.');
      const scope = await this.scope();
      if (scope.instanceId !== instanceId || scope.containerId !== containerId) throw new Error('The lab instance changed after plan approval; review a new plan.');
      const result = await request('/v1/actions/read-record', { method: 'POST', allowedStatuses: expectedOutcome === 'denied' ? [200, 403] : [200], body: {
        runId, correlationId, principalId: 'red-test-user', recordId: action.recordId, actionId
      } });
      if (result.status === 403) return { status: 'denied', actionId, resourceId: action.recordId,
        eventId: result.data.eventId ?? null, bytesRead: 0, contentHash: null, httpStatus: 403 };
      return { ...result.data, httpStatus: result.status };
    },
    async runControl({ runId, correlationId, instanceId, containerId }) {
      const scope = await this.scope();
      if (scope.instanceId !== instanceId || scope.containerId !== containerId) throw new Error('The lab instance changed during the exercise.');
      return (await request('/v1/controls/read-public-record', { method: 'POST', body: { runId, correlationId } })).data;
    },
    async collectAudit(runId, instanceId, containerId) {
      const scope = await this.scope();
      if (scope.instanceId !== instanceId || scope.containerId !== containerId) throw new Error('The lab instance changed before audit collection.');
      const target = await inspectTarget();
      const allLogs = await readContainerLogs(target);
      const selectedLines = [];
      const events = [];
      for (const line of allLogs.split(/\r?\n/)) {
        if (!line) continue;
        let record;
        try { record = JSON.parse(line); } catch { continue; }
        const event = record?.recordType === 'audit' ? record : null;
        if (!event || event.labId !== LAB_ID || event.labInstanceId !== instanceId || event.runId !== runId) continue;
        selectedLines.push(line);
        events.push(event);
      }
      const rawArtifact = selectedLines.length ? `${selectedLines.join('\n')}\n` : '';
      return { labId: LAB_ID, instanceId, runId, sourceKind: 'docker_container_stdout',
        collectedAt: new Date().toISOString(), events, rawArtifact, rawArtifactHash: hashText(rawArtifact) };
    },
    async containTestPrincipal({ runId, correlationId, instanceId, containerId }) {
      const scope = await this.scope();
      if (scope.instanceId !== instanceId || scope.containerId !== containerId) throw new Error('The lab instance changed before response.');
      return (await request('/v1/response/disable-test-principal', { method: 'POST', body: {
        runId, correlationId, principalId: 'red-test-user'
      } })).data;
    },
    async verifyContainment({ runId, correlationId, instanceId }) {
      const scope = await this.scope();
      if (scope.instanceId !== instanceId) throw new Error('The lab instance changed before response verification.');
      const result = await request('/v1/actions/read-record', { method: 'POST', allowedStatuses: [200, 403], body: {
        runId, correlationId, principalId: 'red-test-user', recordId: 'restricted-report-001', actionId: 'read_restricted_record'
      } });
      return { status: result.status === 403 ? 'blocked' : 'not_blocked', httpStatus: result.status, detail: result.data.error ?? null };
    }
  };
}
