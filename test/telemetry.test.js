import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelemetryManager } from '../src/telemetry.js';

const RUN_ID = '9fca22e4-69ac-4fb0-913d-74aefb2640a1';
const startedAt = new Date(Date.now() - 20_000).toISOString();
const endedAt = new Date().toISOString();

function configure(manager, overrides = {}) {
  return manager.configure({
    provider: 'elastic', endpoint: 'https://elastic.example', token: 'secret-token',
    eventIndex: 'logs-violetloop-*', alertIndex: '.alerts-security.alerts-*',
    eventCorrelationField: 'runId', alertCorrelationField: 'kibana.alert.original_event.runId',
    modelDataApproved: true, ...overrides
  });
}

test('Elastic connector returns only bounded, correlated, minimized records and no credential metadata', async () => {
  const requests = [];
  const event = { _id: 'event-1', _source: { runId: RUN_ID, '@timestamp': endedAt,
    event: { id: 'audit-1', action: 'record.read', outcome: 'success' },
    user: { name: 'red-test-user' }, host: { name: 'lab-target' }, file: { path: '/decoy/case.md' },
    message: 'read completed', labels: { violetloop: { action_id: 'read_sensitive_case_file', correlation_id: 'corr-1' } } } };
  const unrelated = { _id: 'event-2', _source: { ...event._source, runId: 'other-run' } };
  const alert = { _id: 'alert-1', _source: { runId: RUN_ID, '@timestamp': endedAt,
    kibana: { alert: { uuid: 'alert-1', severity: 'medium', rule: { name: 'Sensitive record read' },
      original_event: { runId: RUN_ID, action_id: 'read_sensitive_case_file' } } },
    user: { name: 'red-test-user' }, host: { name: 'lab-target' } } };
  const manager = createTelemetryManager({ fetchImpl: async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(JSON.stringify({ hits: { hits: String(url).includes('.alerts-security') ? [alert] : [event, event, unrelated] } }), { status: 200 });
  } });
  const status = configure(manager);
  assert.equal(status.status, 'configured');
  assert.equal('token' in status, false);

  const result = await manager.collect({ runId: RUN_ID, startedAt, endedAt });
  assert.equal(result.status, 'queried');
  assert.equal(result.events.length, 1);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.eventStatus, 'matched');
  assert.equal(result.alertDeliveryStatus, 'received');
  assert.equal(result.events[0].id, 'elastic:event:event-1');
  assert.equal(result.events[0].message, 'read completed');
  assert.equal(result.events[0].raw, undefined);
  assert.equal(JSON.stringify(result).includes('secret-token'), false);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.init.redirect, 'error');
    assert.match(request.init.headers.authorization, /^ApiKey /);
    const body = JSON.parse(request.init.body);
    assert.equal(body.size, 100);
    assert.ok(body.query.bool.filter.some((filter) => filter.range));
    assert.ok(body.query.bool.filter.some((filter) => filter.term));
  }
});

test('Elastic connector reports a successful query with no correlated event or alert without inventing a miss', async () => {
  const manager = createTelemetryManager({ fetchImpl: async () => new Response(JSON.stringify({ hits: { hits: [] } }), { status: 200 }) });
  configure(manager);
  const result = await manager.collect({ runId: RUN_ID, startedAt, endedAt });
  assert.equal(result.eventStatus, 'no_correlated_events');
  assert.equal(result.alertDeliveryStatus, 'no_correlated_alert');
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.alerts, []);
});

test('Splunk connector uses the v2 streaming search endpoint with a fixed bounded search', async () => {
  const calls = [];
  const manager = createTelemetryManager({ fetchImpl: async (url, init) => {
    calls.push({ url: String(url), init });
    const index = new URLSearchParams(init.body).get('search')?.includes('index=alerts') ? 'alert' : 'event';
    const record = index === 'alert'
      ? { _time: endedAt, _cd: 'alert-1', runId: RUN_ID, host: 'lab-target', rule_name: 'Lab alert', severity: 'medium' }
      : { _time: endedAt, _cd: 'event-1', runId: RUN_ID, host: 'lab-target', event_id: 'audit-1', action: 'record.read', outcome: 'success', user: 'red-test-user' };
    return new Response(JSON.stringify({ result: record }), { status: 200 });
  } });
  manager.configure({ provider: 'splunk', endpoint: 'https://splunk.example:8089', token: 'splunk-secret',
    eventIndex: 'violetloop', alertIndex: 'alerts', eventCorrelationField: 'runId', alertCorrelationField: 'runId', modelDataApproved: true });
  const result = await manager.collect({ runId: RUN_ID, startedAt, endedAt });
  assert.equal(result.events.length, 1);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.alertDeliveryStatus, 'received');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, 'https://splunk.example:8089/services/search/v2/jobs/export');
    assert.equal(call.init.headers.authorization, 'Bearer splunk-secret');
    const form = new URLSearchParams(call.init.body);
    const search = form.get('search');
    assert.match(search, /^search index=(violetloop|alerts) runId="[0-9a-f-]{36}" \| head 101$/);
    assert.equal(form.get('output_mode'), 'json');
    assert.equal(form.get('max_time'), '10');
    assert.ok(Date.parse(form.get('earliest_time')) <= Date.parse(startedAt));
    assert.ok(Date.parse(form.get('latest_time')) >= Date.parse(endedAt));
    assert.equal(call.init.redirect, 'error');
  }
  assert.equal(JSON.stringify(result).includes('splunk-secret'), false);
});

test('Elastic action-marker mode rejects host/time lookalikes and returns only exact run plus action records', async () => {
  const runMarker = 'cb2c33f7-5138-4d44-b244-6f15dfb81d10';
  const actionMarker = 'c9cb4746-0f94-44a6-bd20-ddd37f7ef408';
  const otherAction = '1097e31d-27c3-43eb-a8a1-2791e1f6bb5f';
  const requests = [];
  const event = { _id: 'event-exact', _source: { '@timestamp': endedAt,
    process: { command_line: `powershell.exe -File read.ps1 ${runMarker} ${actionMarker}` },
    event: { id: 'src-100', action: 'file_access', outcome: 'success' },
    host: { name: 'agent-01' }, user: { name: 'violet-test' }, file: { path: 'C:/decoy/brief.txt' } } };
  const wrongAction = { _id: 'event-other-action', _source: { ...event._source,
    process: { command_line: `powershell.exe read.ps1 ${runMarker} ${otherAction}` } } };
  const wrongHost = { _id: 'event-other-host', _source: { ...event._source, host: { name: 'other-host' } } };
  const alert = { _id: 'alert-exact', _source: { '@timestamp': endedAt, host: { name: 'agent-01' },
    kibana: { alert: { uuid: 'alert-900', rule: { name: 'Test marker alert' }, severity: 2,
      original_event: { id: 'src-100', process: { command_line: `powershell.exe ${runMarker} ${actionMarker}` } } } } } };
  const manager = createTelemetryManager({ fetchImpl: async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });
    const isAlert = String(url).includes('.alerts-security');
    return Response.json({ hits: { total: { value: isAlert ? 1 : 3 }, hits: isAlert ? [alert] : [event, wrongAction, wrongHost] } });
  } });
  manager.configure({ provider: 'elastic', endpoint: 'https://elastic.example', token: 'read-token',
    eventIndex: 'logs-violetloop-*', alertIndex: '.alerts-security.alerts-*',
    correlationMode: 'action_marker', eventCorrelationField: 'process.command_line',
    eventActionField: 'process.command_line', alertCorrelationField: 'kibana.alert.original_event.process.command_line',
    alertActionField: 'kibana.alert.original_event.process.command_line', modelDataApproved: true });
  const result = await manager.collect({ correlationId: runMarker, actionId: actionMarker, targetHost: 'agent-01', startedAt, endedAt });
  assert.equal(result.events.length, 1);
  assert.equal(result.alerts.length, 1);
  assert.equal(result.events[0].externalId, 'event-exact');
  assert.equal(result.events[0].correlationId, runMarker);
  assert.equal(result.events[0].actionId, actionMarker);
  assert.equal(result.alerts[0].eventReferenceId, 'src-100');
  assert.equal(result.completeness.eventTotal, 3);
  assert.equal(result.completeness.absenceConclusion, 'unmeasured_without_source_ingestion_watermark');
  assert.ok(requests.every(({ body }) => body.query.bool.filter.some((item) => item.wildcard)));
  assert.equal(JSON.stringify(result).includes('read-token'), false);
});

test('action-marker absence remains unmeasured even when same-host records exist in the window', async () => {
  const runMarker = 'cb2c33f7-5138-4d44-b244-6f15dfb81d10';
  const actionMarker = 'c9cb4746-0f94-44a6-bd20-ddd37f7ef408';
  const manager = createTelemetryManager({ fetchImpl: async () => Response.json({ hits: { total: { value: 1 }, hits: [{
    _id: 'unrelated', _source: { '@timestamp': endedAt, host: { name: 'agent-01' },
      process: { command_line: 'powershell.exe read.ps1 unrelated-run unrelated-action' } }
  }] } }) });
  manager.configure({ provider: 'elastic', endpoint: 'https://elastic.example', token: 'read-token',
    eventIndex: 'logs-violetloop-*', alertIndex: '.alerts-security.alerts-*',
    correlationMode: 'action_marker', modelDataApproved: true });
  const result = await manager.collect({ correlationId: runMarker, actionId: actionMarker, targetHost: 'agent-01', startedAt, endedAt });
  assert.equal(result.events.length, 0);
  assert.equal(result.eventStatus, 'marker_event_not_observed');
  assert.equal(result.completeness.absenceConclusion, 'unmeasured_without_source_ingestion_watermark');
});

test('connector refuses unapproved model sharing, remote plaintext, and non-read credential failures', async () => {
  const manager = createTelemetryManager({ fetchImpl: async () => new Response('unauthorized', { status: 403 }) });
  assert.throws(() => manager.configure({ provider: 'elastic', endpoint: 'https://elastic.example', token: 'x',
    eventIndex: 'logs-*', alertIndex: '.alerts-security.alerts-*', modelDataApproved: false }), /Confirm/);
  assert.throws(() => manager.configure({ provider: 'elastic', endpoint: 'http://elastic.example', token: 'x',
    eventIndex: 'logs-*', alertIndex: '.alerts-security.alerts-*', modelDataApproved: true }), /HTTPS/);
  assert.throws(() => manager.configure({ provider: 'elastic', endpoint: 'https://elastic.example', token: 'x',
    eventIndex: 'logs-*', alertIndex: '.alerts-security.alerts-*', modelDataApproved: true,
    eventCorrelationField: 'runId OR *' }), /unsupported characters/);
  configure(manager);
  await assert.rejects(manager.collect({ runId: RUN_ID, startedAt, endedAt }), /rejected its read-only credential/);
});

