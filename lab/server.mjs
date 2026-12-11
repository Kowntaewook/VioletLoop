import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const PORT = Number(process.env.PORT ?? 4181);
const LAB_ID = 'violetloop-disposable-container-lab';
const PRINCIPAL_ID = 'red-test-user';
const RESTRICTED_RECORD = 'restricted-report-001';
const SENSITIVE_RECORD = 'sensitive-case-001';
const PUBLIC_RECORD = 'public-handbook-001';
const RECORDS = Object.freeze({
  [RESTRICTED_RECORD]: { file: 'restricted-report.md', classification: 'restricted', type: 'document', actionId: 'read_restricted_record', activity: 'Read restricted decoy report' },
  [SENSITIVE_RECORD]: { file: 'sensitive-case.md', classification: 'restricted', type: 'document', actionId: 'read_sensitive_case_file', activity: 'Read sensitive decoy case file' },
  [PUBLIC_RECORD]: { file: 'public-handbook.md', classification: 'public', type: 'document', actionId: 'read_public_control', activity: 'Read public control record' }
});

const HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff'
};

function respond(response, status, value) {
  response.writeHead(status, HEADERS);
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk.toString('utf8');
    if (raw.length > 4096) throw new Error('Request body is too large.');
  }
  let value;
  try { value = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error('Invalid JSON request.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid request body.');
  return value;
}

function exactBody(body, expectedKeys) {
  return Object.keys(body).length === expectedKeys.length && expectedKeys.every((key) => Object.hasOwn(body, key));
}

function emitAudit({ writeAudit, instanceId, runId, correlationId, principalId, eventType, operation, resourceId, resourceType,
  resourceClassification, outcome, activity, userAgent, actionId, bytesRead, contentHash }) {
  const event = {
    schemaVersion: 1,
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    labId: LAB_ID,
    labInstanceId: instanceId,
    runId,
    correlationId,
    source: 'VioletLoop container lab audit',
    sourceKind: 'container_lab',
    principalId,
    eventType,
    operation,
    actionId,
    resourceId,
    resourceType,
    resourceClassification,
    outcome,
    bytesRead,
    contentHash,
    activity,
    processName: 'violetloop-lab-target',
    protocol: 'http',
    userAgent: String(userAgent ?? 'unknown').slice(0, 160)
  };
  writeAudit(`${JSON.stringify({ recordType: 'audit', ...event })}\n`);
  return event;
}

async function readSeededRecord(recordId, recordRoot) {
  const record = RECORDS[recordId];
  if (!record) throw new Error('Record is outside the seeded lab scope.');
  const bytes = await readFile(join(recordRoot, record.file));
  return { ...record, bytesRead: bytes.byteLength, contentHash: createHash('sha256').update(bytes).digest('hex') };
}

function validRunToken(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(value);
}

export function createLabTargetServer({ writeAudit = (line) => process.stdout.write(line), recordRoot = '/app/records' } = {}) {
  let instanceId = randomUUID();
  let principalEnabled = true;
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://lab.local');
      if (request.method === 'GET' && url.pathname === '/health') {
        return respond(response, 200, { status: 'ready', labId: LAB_ID, instanceId });
      }
      if (request.method === 'GET' && url.pathname === '/v1/scope') {
        return respond(response, 200, {
          labId: LAB_ID, instanceId, target: 'VioletLoop disposable application container',
          principalId: PRINCIPAL_ID, principalEnabled,
          allowedRecordIds: Object.keys(RECORDS)
        });
      }
      if (request.method === 'POST' && url.pathname === '/v1/actions/read-record') {
        const body = await readJson(request);
        if (!exactBody(body, ['runId', 'correlationId', 'principalId', 'recordId', 'actionId']) ||
            !validRunToken(body.runId) || !validRunToken(body.correlationId) ||
            body.principalId !== PRINCIPAL_ID || ![RESTRICTED_RECORD, SENSITIVE_RECORD].includes(body.recordId) ||
            RECORDS[body.recordId]?.actionId !== body.actionId) {
          return respond(response, 400, { error: 'Action is outside the seeded lab scope.' });
        }
        const enabled = principalEnabled;
        const record = enabled ? await readSeededRecord(body.recordId, recordRoot) : RECORDS[body.recordId];
        const event = emitAudit({ writeAudit, instanceId, runId: body.runId, correlationId: body.correlationId,
          writeAudit, principalId: PRINCIPAL_ID, eventType: 'record.read', operation: 'read', actionId: body.actionId,
          resourceId: body.recordId, resourceType: record.type, resourceClassification: record.classification,
          outcome: enabled ? 'success' : 'denied', bytesRead: enabled ? record.bytesRead : 0,
          contentHash: enabled ? record.contentHash : null, activity: record.activity,
          userAgent: request.headers['user-agent'] });
        if (!enabled) return respond(response, 403, { error: 'The seeded test principal is disabled.', eventId: event.id });
        return respond(response, 200, { status: 'completed', actionId: body.actionId,
          correlationId: body.correlationId, eventId: event.id, resourceId: body.recordId,
          bytesRead: record.bytesRead, contentHash: record.contentHash });
      }
      if (request.method === 'POST' && url.pathname === '/v1/controls/read-public-record') {
        const body = await readJson(request);
        if (!exactBody(body, ['runId', 'correlationId']) || !validRunToken(body.runId) || !validRunToken(body.correlationId)) {
          return respond(response, 400, { error: 'Control is outside the seeded lab scope.' });
        }
        const record = await readSeededRecord(PUBLIC_RECORD, recordRoot);
        const event = emitAudit({ writeAudit, instanceId, runId: body.runId, correlationId: body.correlationId,
          principalId: 'lab-observer', eventType: 'record.read', operation: 'read', resourceId: PUBLIC_RECORD,
          actionId: 'read_public_control', resourceType: record.type, resourceClassification: record.classification,
          outcome: 'success', bytesRead: record.bytesRead, contentHash: record.contentHash,
          activity: record.activity, userAgent: request.headers['user-agent'] });
        return respond(response, 200, { status: 'completed', correlationId: body.correlationId, eventId: event.id,
          resourceId: PUBLIC_RECORD, bytesRead: record.bytesRead, contentHash: record.contentHash });
      }
      if (request.method === 'POST' && url.pathname === '/v1/response/disable-test-principal') {
        const body = await readJson(request);
        if (!exactBody(body, ['runId', 'correlationId', 'principalId']) || !validRunToken(body.runId) ||
            !validRunToken(body.correlationId) || body.principalId !== PRINCIPAL_ID) {
          return respond(response, 400, { error: 'Response action is outside the seeded lab scope.' });
        }
        const event = emitAudit({ writeAudit, instanceId, runId: body.runId, correlationId: body.correlationId,
          principalId: 'violetloop-responder', eventType: 'identity.principal.disabled', operation: 'contain',
          resourceId: PRINCIPAL_ID, resourceType: 'identity', resourceClassification: 'internal', outcome: 'success',
          activity: 'Disabled seeded Red test principal', userAgent: request.headers['user-agent'] });
        principalEnabled = false;
        return respond(response, 200, { status: 'completed', principalId: PRINCIPAL_ID, enabled: false, eventId: event.id });
      }
      if (request.method === 'POST' && url.pathname === '/v1/reset') {
        const body = await readJson(request);
        if (!exactBody(body, ['confirmation']) || body.confirmation !== 'reset-disposable-lab') {
          return respond(response, 400, { error: 'Explicit disposable-lab reset confirmation is required.' });
        }
        principalEnabled = true;
        instanceId = randomUUID();
        return respond(response, 200, { status: 'reset', labId: LAB_ID, instanceId });
      }
      return respond(response, 404, { error: 'Route not found.' });
    } catch (error) {
      return respond(response, 400, { error: error.message });
    }
  });
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Invalid PORT.');
  createLabTargetServer().listen(PORT, '0.0.0.0', () => process.stdout.write(`VioletLoop lab ready on ${PORT}\n`));
}
