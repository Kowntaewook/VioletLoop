import { createHash, randomUUID } from 'node:crypto';

const MAX_RESULTS = 100;
const MAX_RESPONSE_BYTES = 2_000_000;
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_FIELDS = {
  timestamp: '@timestamp',
  id: 'event.id',
  eventType: 'event.action',
  outcome: 'event.outcome',
  principal: 'user.name',
  host: 'host.name',
  resource: 'file.path',
  message: 'message',
  severity: 'event.severity',
  actionId: 'labels.violetloop.action_id',
  correlationId: 'labels.violetloop.correlation_id',
  commandLine: 'process.command_line'
};
const DEFAULT_ALERT_FIELDS = {
  ...DEFAULT_FIELDS,
  id: 'kibana.alert.uuid',
  eventType: 'kibana.alert.rule.name',
  severity: 'kibana.alert.severity',
  correlationId: 'kibana.alert.original_event.correlation_id',
  actionId: 'kibana.alert.original_event.action_id'
};

function validText(value, name, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${name} is required.`);
  return value.trim();
}

function validEndpoint(value) {
  let url;
  try { url = new URL(validText(value, 'Connector URL', 500)); }
  catch { throw new Error('Connector URL must be a valid HTTPS endpoint.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!['https:', ...(loopback ? ['http:'] : [])].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use HTTPS for the connector URL. HTTP is allowed only for a loopback development service.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function validIndex(value, name, provider) {
  const result = validText(value, name, 200);
  const pattern = provider === 'splunk' ? /^[A-Za-z0-9_]{1,100}$/ : /^[A-Za-z0-9_.*,-]{1,200}$/;
  if (!pattern.test(result) || result.includes('..')) throw new Error(`${name} contains unsupported characters.`);
  return result;
}

function validField(value, fallback) {
  if (value == null || value === '') return fallback;
  const field = validText(value, 'Correlation field', 128);
  if (!/^[A-Za-z_][A-Za-z0-9_.]{0,127}$/.test(field)) throw new Error('Correlation field contains unsupported characters.');
  return field;
}

function pathValue(record, path) {
  if (!record || typeof record !== 'object') return undefined;
  if (Object.hasOwn(record, path)) return record[path];
  return path.split('.').reduce((value, key) => value && typeof value === 'object' ? value[key] : undefined, record);
}

function clipped(value, max = 240) {
  if (value == null) return null;
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null;
}

function normalizedTime(value) {
  const numeric = typeof value === 'number' ? value
    : typeof value === 'string' && /^(?:\d{10}(?:\.\d+)?|\d{13})$/.test(value.trim()) ? Number(value) : null;
  if (Number.isFinite(numeric)) {
    const milliseconds = numeric < 100_000_000_000 ? numeric * 1000 : numeric;
    if (milliseconds > 0 && milliseconds <= 8_640_000_000_000_000) return new Date(milliseconds).toISOString();
  }
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function normalizeRecord(hit, { provider, kind, correlationField, actionField, correlationMode, correlationValue, actionValue, runId, window }) {
  const source = hit?._source ?? hit?.result ?? hit;
  if (!source || typeof source !== 'object') return null;
  const observedCorrelation = pathValue(source, correlationField) ?? (correlationMode === 'run_id'
    ? source.runId ?? source.run_id : source.host?.name ?? source.host);
  const correlationText = String(observedCorrelation ?? '');
  if (correlationMode === 'action_marker' ? !correlationText.includes(String(correlationValue ?? ''))
    : correlationText !== String(correlationValue ?? '')) return null;
  const observedAction = pathValue(source, actionField ?? (kind === 'alert' ? DEFAULT_ALERT_FIELDS.actionId : DEFAULT_FIELDS.actionId)) ?? source.actionId ?? source.action_id;
  if (correlationMode === 'action_marker' && !String(observedAction ?? '').includes(String(actionValue ?? ''))) return null;
  const map = kind === 'alert' ? DEFAULT_ALERT_FIELDS : DEFAULT_FIELDS;
  const docId = clipped(hit?._id ?? source._id ?? source._cd ?? source.event_id ?? source._key ?? pathValue(source, map.id), 180) ??
    createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0, 32);
  const timestamp = normalizedTime(pathValue(source, map.timestamp) ?? source._time ?? source.time ?? source.timestamp);
  if (!timestamp) return null;
  const timestampMs = Date.parse(timestamp);
  if (window && (timestampMs < Date.parse(window.from) || timestampMs > Date.parse(window.to))) return null;
  return {
    id: `${provider}:${kind}:${docId}`,
    sourceKind: `external_${provider}_${kind}`,
    externalId: docId,
    runId: correlationMode === 'run_id' ? runId : null,
    time: timestamp,
    eventType: clipped(pathValue(source, map.eventType) ?? source.action ?? source.event_name ?? source.rule_name, 120),
    outcome: clipped(pathValue(source, map.outcome) ?? source.result, 80),
    principalId: clipped(pathValue(source, map.principal) ?? source.user ?? source.user_name, 120),
    host: clipped(pathValue(source, map.host) ?? source.host, 120) ??
      (correlationMode === 'host_time' ? clipped(observedCorrelation, 120) : null),
    resource: clipped(pathValue(source, map.resource) ?? source.file_path ?? source.resource, 180),
    message: clipped(pathValue(source, map.message) ?? source._raw, 320),
    severity: clipped(pathValue(source, map.severity) ?? source.severity, 80),
    actionId: correlationMode === 'action_marker' ? actionValue : clipped(observedAction ?? pathValue(source, map.actionId), 120),
    correlationId: correlationMode === 'action_marker' ? correlationValue
      : clipped(pathValue(source, map.correlationId) ?? source.correlationId ?? source.correlation_id, 120),
    eventReferenceId: kind === 'alert' ? clipped(source.eventId ?? source.event_id ?? source.kibana?.alert?.original_event?.id, 180) : null
  };
}

function parseSplunkResults(text) {
  try {
    const body = JSON.parse(text);
    if (Array.isArray(body)) return body.map((row) => row?.result ?? row).filter(Boolean);
    if (Array.isArray(body?.results)) return body.results;
    if (Array.isArray(body?.rows) && Array.isArray(body?.fields)) {
      return body.rows.map((row) => Object.fromEntries(body.fields.map((field, index) => [field.name ?? field, row[index]])));
    }
    if (body?.result && typeof body.result === 'object') return [body.result];
    return [];
  } catch {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let item;
      try { item = JSON.parse(line); } catch { throw new Error('Splunk returned malformed search results.'); }
      if (item?.result && typeof item.result === 'object') rows.push(item.result);
    }
    return rows;
  }
}

async function responseText(response) {
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw new Error('The telemetry connector rejected its read-only credential.');
    throw new Error(`The telemetry connector request failed (${response.status}).`);
  }
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new Error('The telemetry response exceeded the 2 MB safety limit.');
  return text;
}

function safeWindow(startedAt, endedAt) {
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  const now = Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 30 * 60_000) {
    throw new Error('External telemetry queries are limited to a valid 30-minute exercise window.');
  }
  return { from: new Date(Math.max(start - 120_000, end - 30 * 60_000)).toISOString(),
    to: new Date(Math.min(now + 5_000, end + 120_000)).toISOString() };
}

export function createTelemetryManager({ fetchImpl = globalThis.fetch } = {}) {
  let config = null;

  function publicStatus() {
    return config ? { status: 'configured', provider: config.provider,
      endpoint: config.endpoint, endpointOrigin: new URL(config.endpoint).origin, eventIndex: config.eventIndex, alertIndex: config.alertIndex,
      eventCorrelationField: config.eventCorrelationField, alertCorrelationField: config.alertCorrelationField,
      eventActionField: config.eventActionField, alertActionField: config.alertActionField,
      correlationMode: config.correlationMode,
      modelDataApproved: config.modelDataApproved, credentialStored: true }
      : { status: 'not_configured', provider: null, credentialStored: false };
  }

  function configure(input) {
    if (!input || !['elastic', 'splunk'].includes(input.provider)) throw new Error('Choose Elastic Security or Splunk.');
    if (input.modelDataApproved !== true) throw new Error('Confirm that minimized external telemetry may be reviewed by the selected model provider.');
    const provider = input.provider;
    const endpoint = validEndpoint(input.endpoint);
    const eventIndex = validIndex(input.eventIndex, 'Event index', provider);
    const alertIndex = validIndex(input.alertIndex, 'Alert index', provider);
    const priorToken = config && config.provider === provider && config.endpoint === endpoint &&
      config.eventIndex === eventIndex && config.alertIndex === alertIndex ? config.token : null;
    const token = typeof input.token === 'string' && input.token.trim() ? input.token.trim() : priorToken;
    if (!token || token.length > 4096 || /[\r\n]/.test(token)) throw new Error('Enter a read-only connector token.');
    const correlationMode = input.correlationMode ?? 'run_id';
    if (!['run_id', 'host_time', 'action_marker'].includes(correlationMode)) throw new Error('Choose a supported correlation mode.');
    config = { provider, endpoint, eventIndex, alertIndex, token, correlationMode,
      eventCorrelationField: validField(input.eventCorrelationField, correlationMode === 'host_time'
        ? provider === 'elastic' ? 'host.name' : 'host'
        : correlationMode === 'action_marker' ? 'process.command_line' : 'runId'),
      alertCorrelationField: validField(input.alertCorrelationField, correlationMode === 'host_time'
        ? provider === 'elastic' ? 'host.name' : 'host'
        : correlationMode === 'action_marker' ? provider === 'elastic' ? 'kibana.alert.original_event.process.command_line' : 'process_command_line'
          : provider === 'elastic' ? 'kibana.alert.original_event.runId' : 'runId'),
      eventActionField: validField(input.eventActionField, correlationMode === 'action_marker' ? 'process.command_line' : 'labels.violetloop.action_id'),
      alertActionField: validField(input.alertActionField, correlationMode === 'action_marker'
        ? provider === 'elastic' ? 'kibana.alert.original_event.process.command_line' : 'process_command_line'
        : provider === 'elastic' ? 'kibana.alert.original_event.action_id' : 'action_id'),
      modelDataApproved: true };
    return publicStatus();
  }

  async function request(url, init) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error('The telemetry connector timed out.');
      if (error instanceof TypeError) throw new Error('The telemetry connector could not be reached. Check its URL and TLS certificate.');
      throw error;
    }
    return responseText(response);
  }

async function elasticSearch(index, field, correlationValue, window, { correlationMode = 'run_id', actionField, actionValue } = {}) {
    const url = `${config.endpoint}/${index}/_search`;
    const body = {
      size: MAX_RESULTS,
      track_total_hits: true,
      sort: [{ '@timestamp': { order: 'asc' } }],
      _source: ['@timestamp', 'event.*', 'user.name', 'user.id', 'host.name', 'host.hostname', 'file.path', 'file.name',
        'message', 'rule.*', 'kibana.alert.*', 'labels.violetloop.*', 'runId', 'run_id', 'actionId', 'correlationId', 'severity',
        'process.command_line'],
      query: { bool: { filter: [
        { range: { '@timestamp': { gte: window.from, lte: window.to } } },
        ...(correlationMode === 'action_marker'
          ? [{ wildcard: { [field]: { value: `*${correlationValue}*`, case_insensitive: false } } },
            { wildcard: { [actionField]: { value: `*${actionValue}*`, case_insensitive: false } } }]
          : [{ term: { [field]: correlationValue } }])
      ] } }
    };
    const text = await request(url, { method: 'POST', headers: { authorization: `ApiKey ${config.token}`,
      'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
    let result;
    try { result = JSON.parse(text); } catch { throw new Error('Elastic returned malformed search results.'); }
    const rows = result?.hits?.hits ?? [];
    const totalCount = Number.isFinite(result?.hits?.total) ? result.hits.total
      : Number.isFinite(result?.hits?.total?.value) ? result.hits.total.value : rows.length;
    return { text, rows, totalCount, truncated: totalCount > rows.length };
  }

  async function splunkSearch(index, field, correlationValue, window, { correlationMode = 'run_id', actionField, actionValue } = {}) {
    const url = `${config.endpoint}/services/search/v2/jobs/export`;
    const markerTerms = correlationMode === 'action_marker'
      ? ` ${field}="*${correlationValue}*" ${actionField}="*${actionValue}*"` : ` ${field}="${correlationValue}"`;
    const search = `search index=${index}${markerTerms} | head ${MAX_RESULTS + 1}`;
    const body = new URLSearchParams({ search, output_mode: 'json', earliest_time: window.from, latest_time: window.to,
      max_time: '10', count: String(MAX_RESULTS + 1) });
    const text = await request(url, { method: 'POST', headers: { authorization: `Bearer ${config.token}`,
      'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body });
    const rows = parseSplunkResults(text);
    return { text, rows: rows.slice(0, MAX_RESULTS), totalCount: rows.length, truncated: rows.length > MAX_RESULTS };
  }

  async function collect({ runId = null, targetHost = null, correlationId = null, actionId = null, startedAt, endedAt }) {
    if (!config) return { status: 'not_configured', events: [], alerts: [], eventStatus: 'not_measured', alertDeliveryStatus: 'not_measured' };
    const correlationValue = config.correlationMode === 'host_time' ? targetHost
      : config.correlationMode === 'action_marker' ? correlationId : runId;
    const actionValue = config.correlationMode === 'action_marker' ? actionId : null;
    if (config.correlationMode === 'run_id' && (typeof correlationValue !== 'string' || !/^[0-9a-f-]{36}$/i.test(correlationValue))) {
      throw new Error('Invalid exercise correlation ID.');
    }
    if (config.correlationMode === 'action_marker' &&
        (!/^[0-9a-f-]{36}$/i.test(String(correlationValue ?? '')) || !/^[0-9a-f-]{36}$/i.test(String(actionValue ?? '')))) {
      throw new Error('Invalid Caldera run or action marker.');
    }
    if (config.correlationMode === 'action_marker' &&
        (typeof targetHost !== 'string' || !targetHost.trim() || targetHost.length > 253 || /[\u0000-\u0020\u007f]/.test(targetHost))) {
      throw new Error('The selected Caldera agent host is required for action-marker evidence.');
    }
    if (config.correlationMode === 'host_time' && (typeof correlationValue !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(correlationValue))) {
      throw new Error('Invalid scoped target host for telemetry correlation.');
    }
    const window = safeWindow(startedAt, endedAt);
    const search = config.provider === 'elastic' ? elasticSearch : splunkSearch;
    const [eventResult, alertResult] = await Promise.all([
      search(config.eventIndex, config.eventCorrelationField, correlationValue, window,
        { correlationMode: config.correlationMode, actionField: config.eventActionField, actionValue }),
      search(config.alertIndex, config.alertCorrelationField, correlationValue, window,
        { correlationMode: config.correlationMode, actionField: config.alertActionField, actionValue })
    ]);
    const events = [...new Map(eventResult.rows.map((row) => normalizeRecord(row, { provider: config.provider,
      kind: 'event', correlationField: config.eventCorrelationField, actionField: config.eventActionField,
      correlationMode: config.correlationMode, correlationValue, actionValue, runId, window }))
      .filter((row) => row && (config.correlationMode === 'run_id' ? row.runId === runId
        : config.correlationMode === 'action_marker' ? row.correlationId === correlationValue && row.actionId === actionValue && row.host?.toLowerCase() === targetHost.toLowerCase()
          : row.host === targetHost))
      .map((row) => [row.id, row])).values()].slice(0, MAX_RESULTS);
    const alerts = [...new Map(alertResult.rows.map((row) => normalizeRecord(row, { provider: config.provider,
      kind: 'alert', correlationField: config.alertCorrelationField, actionField: config.alertActionField,
      correlationMode: config.correlationMode, correlationValue, actionValue, runId, window }))
      .filter((row) => row && (config.correlationMode === 'run_id' ? row.runId === runId
        : config.correlationMode === 'action_marker' ? row.correlationId === correlationValue && row.actionId === actionValue && row.host?.toLowerCase() === targetHost.toLowerCase()
          : row.host === targetHost))
      .map((row) => [row.id, row])).values()].slice(0, MAX_RESULTS);
    const rawArtifactHash = createHash('sha256').update(eventResult.text).update('\0').update(alertResult.text).digest('hex');
    return {
      status: 'queried',
      provider: config.provider,
      eventStatus: events.length ? 'matched' : config.correlationMode === 'host_time' ? 'no_host_events_in_window'
        : config.correlationMode === 'action_marker' ? 'marker_event_not_observed' : 'no_correlated_events',
      alertDeliveryStatus: alerts.length ? 'received' : config.correlationMode === 'host_time' ? 'no_host_alert_in_window'
        : config.correlationMode === 'action_marker' ? 'linked_marker_alert_not_observed' : 'no_correlated_alert',
      events,
      alerts,
      completeness: { eventCount: events.length, alertCount: alerts.length,
        eventTotal: eventResult.totalCount, alertTotal: alertResult.totalCount,
        truncated: eventResult.truncated === true || alertResult.truncated === true,
        absenceConclusion: 'unmeasured_without_source_ingestion_watermark' },
      provenance: { provider: config.provider, collector: config.provider === 'elastic' ? 'elasticsearch_read_api' : 'splunk_search_v2',
        eventIndex: config.eventIndex, alertIndex: config.alertIndex, correlationMode: config.correlationMode,
        correlationValue, actionValue, queryWindow: window,
        eventCount: events.length, alertCount: alerts.length, eventIds: events.map((event) => event.id),
        alertIds: alerts.map((alert) => alert.id), collectedAt: new Date().toISOString(), rawArtifactHash }
    };
  }

  return {
    status: publicStatus,
    configure,
    disconnect() { config = null; return publicStatus(); },
    async test() {
      if (!config) throw new Error('Configure a read-only telemetry connector first.');
      const now = new Date();
      const probe = await collect({ ...(config.correlationMode === 'host_time' ? { targetHost: 'violetloop-probe.invalid' }
        : config.correlationMode === 'action_marker' ? { correlationId: randomUUID(), actionId: randomUUID(), targetHost: 'violetloop-probe.invalid' } : { runId: randomUUID() }),
        startedAt: new Date(now.getTime() - 60_000).toISOString(), endedAt: now.toISOString() });
      return { status: 'reachable', provider: probe.provider, eventIndex: config.eventIndex, alertIndex: config.alertIndex,
        checkedAt: new Date().toISOString() };
    },
    collect
  };
}
