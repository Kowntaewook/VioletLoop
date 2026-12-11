import { createHash, randomUUID } from 'node:crypto';

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2_000_000;
const SCOPE_TTL_MS = 10 * 60_000;
const RECENT_AGENT_MS = 5 * 60_000;
const MAX_PROFILE_ACTIONS = 8;
const CORRELATION_TRAIT = 'violetloop.correlation_id';

function cleanText(value, label, max = 300) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is required.`);
  return value.trim();
}

function endpointUrl(value) {
  let url;
  try { url = new URL(cleanText(value, 'Caldera URL', 600)); }
  catch { throw new Error('Caldera URL must be a valid HTTPS endpoint.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!['https:', ...(loopback ? ['http:'] : [])].includes(url.protocol)) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use HTTPS for Caldera. HTTP is allowed only for a loopback development service.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function array(value) { return Array.isArray(value) ? value : []; }
function short(value, max = 240) {
  if (value == null) return null;
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null;
}
function hash(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function platformKey(value) {
  const platform = String(value ?? '').toLowerCase();
  if (platform.startsWith('win')) return 'windows';
  if (platform.startsWith('linux')) return 'linux';
  if (platform.startsWith('darwin') || platform.startsWith('mac')) return 'darwin';
  return null;
}

function unsafeCommand(command) {
  const patterns = [
    /\b(rm\s+-rf|mkfs(?:\.|\s)|dd\s+if=|shutdown|reboot|poweroff|format(?:\.com)?\b)/i,
    /\b(del\s+\/s|rmdir\s+\/s|remove-item\b|stop-computer|restart-computer|clear-eventlog|wevtutil\s+cl)/i,
    /\b(userdel|net\s+user\s+\S+\s+\/delete|iptables\s+-f|ufw\s+disable)\b/i,
    /(?:curl|wget|invoke-webrequest)[^\n|]*\|\s*(?:sh|bash|iex|invoke-expression)/i
  ];
  return patterns.some((pattern) => pattern.test(command));
}

function executorFor(ability, targetPlatform, actionIndex) {
  if (!targetPlatform) return null;
  const matches = array(ability?.executors).filter((executor) => {
    const platforms = Array.isArray(executor?.platform) ? executor.platform : [executor?.platform];
    return platforms.some((item) => platformKey(item) === targetPlatform);
  });
  if (matches.length !== 1) return null;
  const executor = matches[0];
  const variables = typeof executor.command === 'string' ? [...executor.command.matchAll(/#\{([^}]+)\}/g)].map((match) => match[1]) : [];
  const actionTrait = `violetloop.action_${actionIndex + 1}_id`;
  if (typeof executor.command !== 'string' || !executor.command.trim() || executor.command.length > 8192 ||
      !variables.includes(CORRELATION_TRAIT) || !variables.includes(actionTrait) ||
      variables.some((trait) => ![CORRELATION_TRAIT, actionTrait].includes(trait)) || executor.code || array(executor.payloads).length ||
      array(executor.uploads).length || array(executor.cleanup).length || array(executor.variations).length ||
      unsafeCommand(executor.command)) return null;
  return executor;
}

function agentDescriptor(agent) {
  const lastSeen = short(agent?.last_seen, 64);
  const lastSeenMs = Date.parse(lastSeen ?? '');
  const recent = Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs <= RECENT_AGENT_MS && lastSeenMs <= Date.now() + 30_000;
  const status = String(agent?.status ?? '').toLowerCase();
  return {
    paw: short(agent?.paw, 100), host: short(agent?.host, 160), username: short(agent?.username, 100),
    platform: short(agent?.platform, 80), group: short(agent?.group, 100), trusted: agent?.trusted === true,
    status, lastSeen, recent, eligible: Boolean(agent?.trusted === true && status === 'alive' && recent && agent?.paw && agent?.host && agent?.group),
    executors: array(agent?.executors).map((item) => short(item, 60)).filter(Boolean)
  };
}

function operationStatus(operation) {
  return String(operation?.state ?? '').toLowerCase().replaceAll(' ', '_');
}

function operationPaws(operation) {
  const rows = Array.isArray(operation?.host_group) ? operation.host_group
    : Array.isArray(operation?.agents) ? operation.agents : null;
  return rows?.map((item) => String(typeof item === 'string' ? item : item?.paw ?? '')) ?? null;
}

function operationAdversaryId(operation) {
  const adversary = operation?.adversary;
  return String(operation?.adversary_id ?? adversary?.adversary_id ?? adversary?.id ?? adversary ?? '');
}

function validateOperation(operation, { operationId, operationName, group, paw, profileId, sourceId = null }) {
  if (!operation || String(operation.id ?? '') !== operationId || String(operation.name ?? '') !== operationName ||
      String(operation.group ?? '') !== group || operationAdversaryId(operation) !== profileId) {
    throw new Error('Caldera operation identity, group, or reviewed profile does not match the approved scope. Stop and inspect it in Caldera.');
  }
  const actualSourceId = operation?.source?.id ?? operation?.source_id ?? null;
  if (sourceId && actualSourceId && String(actualSourceId) !== sourceId) {
    throw new Error('Caldera operation is not bound to the reviewed run correlation source. Stop and inspect it in Caldera.');
  }
  const paws = operationPaws(operation);
  if (!paws || paws.length !== 1 || paws[0] !== paw) {
    throw new Error('Caldera did not confirm exactly the approved agent in the operation host group. Stop and inspect it in Caldera.');
  }
}

export function createCalderaManager({ fetchImpl = globalThis.fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let config = null;
  let approvedScope = null;
  const startedPlans = new Set();

  const publicStatus = () => config ? {
    status: 'connected', endpoint: config.endpoint, endpointOrigin: new URL(config.endpoint).origin, credentialStored: true,
    scopedTarget: approvedScope ? { paw: approvedScope.paw, host: approvedScope.host, username: approvedScope.username,
      platform: approvedScope.platform, group: approvedScope.group } : null,
    approvedProfiles: approvedScope?.profiles.map(({ id, name, abilityIds }) => ({ id, name, abilityIds })) ?? [],
    scopeExpiresAt: approvedScope?.expiresAt ?? null
  } : { status: 'not_connected', endpointOrigin: null, credentialStored: false, scopedTarget: null, approvedProfiles: [] };

  async function request(path, { method = 'GET', body } = {}) {
    if (!config) throw new Error('Connect to a Caldera instance first.');
    let response;
    try {
      response = await fetchImpl(`${config.endpoint}/api/v2${path}`, {
        method, headers: { KEY: config.token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error('Caldera request timed out.');
      if (error instanceof TypeError) throw new Error('Caldera could not be reached. Check the URL and TLS certificate.');
      throw error;
    }
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('Caldera response exceeded the 2 MB safety limit.');
    if (!response.ok) {
      if ([401, 403].includes(response.status)) throw new Error('Caldera rejected the API key or read permissions.');
      throw new Error(`Caldera API request failed (${response.status}).`);
    }
    try { return text ? JSON.parse(text) : {}; }
    catch { throw new Error('Caldera returned malformed JSON.'); }
  }

  async function inventory() {
    const [agents, adversaries, abilities] = await Promise.all([
      request('/agents'), request('/adversaries'), request('/abilities')
    ]);
    const agentRows = array(agents).map(agentDescriptor).filter((agent) => agent.paw && agent.group);
    const abilityMap = new Map(array(abilities).map((ability) => [String(ability?.ability_id ?? ability?.id ?? ''), ability]));
    const profiles = array(adversaries).map((profile) => {
      const ordered = array(profile?.atomic_ordering).map(String);
      if (!ordered.length || ordered.length > MAX_PROFILE_ACTIONS || new Set(ordered).size !== ordered.length) return null;
      const abilities = ordered.map((abilityId) => abilityMap.get(abilityId));
      if (abilities.some((ability) => !ability || ability.repeatable === true || array(ability.requirements).length > 0)) return null;
      const descriptors = agentRows.filter((agent) => agent.eligible).map((agent) => {
        const actions = abilities.map((ability, index) => {
          const executor = executorFor(ability, platformKey(agent.platform), index);
          if (!executor) return null;
          return { abilityId: ordered[index], abilityName: short(ability.name ?? ability.technique_name, 160) ?? 'Unnamed ability',
            tactic: short(ability.tactic, 80), techniqueId: short(ability.technique_id, 40),
            techniqueName: short(ability.technique_name, 160), executor: short(executor.name, 80),
            language: short(executor.language, 80), timeout: executor.timeout ?? null,
            additionalInfo: executor.additional_info ?? {}, command: executor.command };
        });
        return actions.every(Boolean) ? { agent, actions,
          fingerprint: hash({ id: profile?.adversary_id ?? profile?.id, ordered, abilities, actions }) } : null;
      }).filter(Boolean);
      return {
        id: String(profile?.adversary_id ?? profile?.id ?? ''), name: short(profile?.name, 160) ?? 'Unnamed profile',
        description: short(profile?.description, 300) ?? '', abilityIds: ordered,
        actions: abilities.map((ability, index) => ({ abilityId: ordered[index],
          abilityName: short(ability.name ?? ability.technique_name, 160) ?? 'Unnamed ability',
          tactic: short(ability.tactic, 80), techniqueId: short(ability.technique_id, 40),
          techniqueName: short(ability.technique_name, 160) })),
        executors: descriptors.map(({ agent, actions, fingerprint }) => ({ paw: agent.paw,
          platform: agent.platform, actions, fingerprint }))
      };
    }).filter((profile) => profile?.id && profile.executors.length);
    return { agents: agentRows, profiles };
  }

  function profileFingerprint(profile, paw) {
    const executor = profile.executors.find((item) => item.paw === paw);
    return executor ? executor.fingerprint : null;
  }

  async function validateApprovedScope({ compare = true } = {}) {
    if (!approvedScope) throw new Error('Select one Caldera-enrolled target and approve one or more reviewed action sequences first.');
    if (approvedScope.groupExclusivityConfirmed !== true) throw new Error('Confirm that the selected Caldera group remains exclusive to this test agent.');
    if (Date.parse(approvedScope.expiresAt) <= Date.now()) throw new Error('The Caldera scope expired; review the target and profiles again.');
    const data = await inventory();
    const agent = data.agents.find((item) => item.paw === approvedScope.paw);
    if (!agent?.eligible || agent.host !== approvedScope.host || agent.group !== approvedScope.group) throw new Error('The approved Caldera agent is no longer trusted, active, recent, or unchanged.');
    const groupMembers = data.agents.filter((item) => item.group === agent.group);
    if (groupMembers.length !== 1 || groupMembers[0].paw !== agent.paw) throw new Error('The selected Caldera agent group is not unique. Assign the test agent a dedicated group.');
    const profiles = approvedScope.profiles.map((approved) => {
      const current = data.profiles.find((item) => item.id === approved.id);
      if (!current || JSON.stringify(current.abilityIds) !== JSON.stringify(approved.abilityIds) ||
          profileFingerprint(current, agent.paw) !== approved.fingerprint) {
        throw new Error('An approved Caldera profile or executor changed; review the scope again.');
      }
      return current;
    });
    if (compare && profiles.length !== approvedScope.profiles.length) throw new Error('The approved Caldera profile set changed.');
    return { agent, profiles };
  }

  async function connect(input) {
    const endpoint = endpointUrl(input?.endpoint);
    const token = cleanText(input?.token, 'Caldera API key', 4096);
    if (/[\r\n]/.test(token)) throw new Error('Caldera API key contains unsupported characters.');
    const previous = config;
    config = { endpoint, token };
    try {
      const data = await inventory();
      approvedScope = null;
      return { ...publicStatus(), agents: data.agents, profiles: data.profiles };
    } catch (error) {
      config = previous;
      throw error;
    }
  }

  async function getInventory() {
    const data = await inventory();
    return { agents: data.agents, profiles: data.profiles };
  }

  async function approveScope({ paw, adversaryIds, confirmed, groupExclusivityConfirmed }) {
    if (confirmed !== true) throw new Error('Confirm that these Caldera actions are reviewed for the selected test agent.');
    if (groupExclusivityConfirmed !== true) throw new Error('Confirm that the Caldera group is reserved for this one test agent for the full operation.');
    if (!Array.isArray(adversaryIds) || adversaryIds.length < 1 || adversaryIds.length > 8 || new Set(adversaryIds).size !== adversaryIds.length) {
      throw new Error('Approve between one and eight reviewed Caldera profiles.');
    }
    const data = await inventory();
    const agent = data.agents.find((item) => item.paw === paw);
    if (!agent?.eligible) throw new Error('Choose a trusted, active Caldera agent that checked in within five minutes.');
    const groupMembers = data.agents.filter((item) => item.group === agent.group);
    if (groupMembers.length !== 1) throw new Error('The selected Caldera agent group must contain exactly one registered agent. Assign a dedicated group.');
    const profiles = adversaryIds.map((id) => {
      const profile = data.profiles.find((item) => item.id === id);
      if (!profile || !profile.executors.some((item) => item.paw === agent.paw)) throw new Error('A selected profile is not a supported marker-enabled action sequence for this agent.');
      const executor = profile.executors.find((item) => item.paw === agent.paw);
      return { id: profile.id, name: profile.name, abilityIds: profile.abilityIds,
        actions: executor.actions, fingerprint: profileFingerprint(profile, agent.paw) };
    });
    const createdAt = new Date().toISOString();
    approvedScope = { paw: agent.paw, host: agent.host, username: agent.username, platform: agent.platform, group: agent.group,
      profiles, groupExclusivityConfirmed: true, approvedAt: createdAt, expiresAt: new Date(Date.now() + SCOPE_TTL_MS).toISOString() };
    return { ...publicStatus(), target: { paw: agent.paw, host: agent.host, username: agent.username, platform: agent.platform,
      group: agent.group, lastSeen: agent.lastSeen, trusted: agent.trusted }, profiles: profiles.map(({ fingerprint, ...profile }) => profile) };
  }

  async function planScope() {
    const { agent, profiles } = await validateApprovedScope();
    return { target: { paw: agent.paw, host: agent.host, username: agent.username, platform: agent.platform, group: agent.group,
      trusted: agent.trusted, lastSeen: agent.lastSeen, approvedAt: approvedScope.approvedAt,
      groupExclusivityConfirmed: approvedScope.groupExclusivityConfirmed === true,
      expiresAt: approvedScope.expiresAt }, profiles: profiles.map((profile) => {
      const approved = approvedScope.profiles.find((item) => item.id === profile.id);
      return { id: profile.id, name: profile.name, abilityIds: profile.abilityIds,
        actions: approved?.actions ?? profile.actions, fingerprint: approved?.fingerprint ?? null };
    }) };
  }

  async function startApprovedOperation({ plan, confirmed, onDispatch, onSourceCreated, onCreated, onVerified }) {
    if (confirmed !== true) throw new Error('Confirm the exact Caldera target and reviewed action before execution.');
    if (plan?.scope?.groupExclusivityConfirmed !== true) throw new Error('The Caldera group exclusivity attestation is missing from this plan.');
    if (!plan || plan.kind !== 'caldera' || Date.parse(plan.scope?.expiresAt) <= Date.now()) throw new Error('Review a current Caldera plan before execution.');
    const current = await validateApprovedScope();
    const { agent } = current;
    if (agent.paw !== plan.scope.paw || agent.host !== plan.scope.host || agent.group !== plan.scope.group) throw new Error('The Caldera target changed after plan review.');
    const profile = current.profiles.find((item) => item.id === plan.steps?.[0]?.profileId && item.id === plan.scope.profileId);
    const approved = approvedScope.profiles.find((item) => item.id === profile?.id);
    if (!profile || !approved || profileFingerprint(profile, agent.paw) !== plan.scope.profileFingerprint) throw new Error('The selected Caldera action changed after plan review.');
    if (!Array.isArray(plan.steps) || plan.steps.length !== profile.abilityIds.length ||
        plan.steps.some((step, index) => step.profileId !== profile.id || step.abilityId !== profile.abilityIds[index] ||
          typeof step.actionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(step.actionId)) ||
        plan.steps.some((step, index) => !approved.actions[index]?.command.includes(`#{violetloop.correlation_id}`) ||
          !approved.actions[index]?.command.includes(`#{violetloop.action_${index + 1}_id}`))) {
      throw new Error('The approved ordered behavior sequence or its per-action markers changed after plan review.');
    }
    if (startedPlans.has(plan.id)) throw new Error('This Caldera plan already created an operation. Refresh its saved run instead of executing it again.');

    const startedAt = new Date().toISOString();
    const operationName = `VioletLoop ${plan.id}`;
    startedPlans.add(plan.id);
    const sourceName = operationName;
    if (onDispatch) await onDispatch({ operationName, startedAt, endpointBinding: config.endpoint,
      paw: agent.paw, host: agent.host, group: agent.group, profileId: profile.id,
      abilityIds: profile.abilityIds, correlationId: plan.id, sourceName });
    const immediateScope = await validateApprovedScope();
    const immediateAgent = immediateScope.agent;
    const immediateProfile = immediateScope.profiles.find((item) => item.id === profile.id);
    if (immediateAgent.paw !== agent.paw || immediateAgent.host !== agent.host || immediateAgent.group !== agent.group ||
        !immediateProfile || profileFingerprint(immediateProfile, immediateAgent.paw) !== approved.fingerprint) {
      throw new Error('The Caldera target or reviewed action changed immediately before dispatch. Review the scope again.');
    }
    const source = await request('/sources', { method: 'POST', body: {
      name: sourceName,
      facts: [
        { trait: 'violetloop.correlation_id', value: plan.id, score: 1 },
        ...plan.steps.map((step, index) => ({ trait: `violetloop.action_${index + 1}_id`, value: step.actionId, score: 1 }))
      ], rules: [], relationships: []
    } });
    const sourceId = String(source?.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(sourceId)) throw new Error('Caldera did not return an ID for the run-scoped correlation source.');
    if (onSourceCreated) await onSourceCreated({ sourceId, sourceName, correlationId: plan.id });
    const operation = await request('/operations', { method: 'POST', body: {
      name: operationName,
      adversary: { adversary_id: profile.id }, planner: { id: 'atomic' }, source: { id: sourceId },
      group: agent.group, jitter: '0/0', autonomous: 1, obfuscator: 'plain-text', auto_close: true,
      use_learning_parsers: false, visibility: 100
    } });
    const operationId = String(operation?.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(operationId)) throw new Error('Caldera did not return an operation ID. Check Caldera before retrying to avoid duplicate execution.');
    if (onCreated) await onCreated({ operationId, operationName, startedAt, endpointBinding: config.endpoint,
      paw: agent.paw, host: agent.host, group: agent.group, profileId: profile.id,
      abilityIds: profile.abilityIds, sourceId, correlationId: plan.id });
    validateOperation(operation, { operationId, operationName, group: agent.group, paw: agent.paw, profileId: profile.id, sourceId });
    if (onVerified) await onVerified({ operationId, operationName, startedAt, endpointBinding: config.endpoint,
      paw: agent.paw, host: agent.host, group: agent.group, profileId: profile.id,
      abilityIds: profile.abilityIds, sourceId, correlationId: plan.id });
    const terminalStates = new Set(['finished', 'cleanup', 'out_of_time', 'complete', 'completed']);
    const deadline = Date.now() + 120_000;
    let currentOperation = operation;
    while (!terminalStates.has(operationStatus(currentOperation)) && Date.now() < deadline) {
      await wait(2_000);
      currentOperation = await request(`/operations/${encodeURIComponent(operationId)}`);
      validateOperation(currentOperation, { operationId, operationName, group: agent.group, paw: agent.paw, profileId: profile.id, sourceId });
    }
    if (!terminalStates.has(operationStatus(currentOperation))) {
      return { status: 'pending', operationId, operationState: operationStatus(currentOperation) || 'unknown',
        startedAt, endedAt: new Date().toISOString(), target: { paw: agent.paw, host: agent.host }, profileId: profile.id };
    }
    const links = await request(`/operations/${encodeURIComponent(operationId)}/links`);
    const sanitizedLinks = array(links).map((link) => ({ id: short(link?.id, 100), paw: short(link?.paw, 100),
      abilityId: short(link?.ability?.ability_id ?? link?.ability_id, 100), status: link?.status != null && Number.isFinite(Number(link.status)) ? Number(link.status) : short(link?.status, 80),
      created: short(link?.created, 64), finished: short(link?.finish ?? link?.finished, 64) }));
    const allowedAbilityIds = new Set(profile.abilityIds);
    const matchingLinks = sanitizedLinks.filter((link) => link.paw === agent.paw && allowedAbilityIds.has(link.abilityId));
    if (sanitizedLinks.some((link) => link.paw !== agent.paw || !allowedAbilityIds.has(link.abilityId))) {
      throw new Error('Caldera returned a link outside the approved agent or ability. Stop and inspect the operation in Caldera.');
    }
    const expectedLinks = profile.abilityIds.map((abilityId) => matchingLinks.find((link) => link.abilityId === abilityId) ?? null);
    return { status: 'complete', operationId, operationState: operationStatus(currentOperation), startedAt,
      endedAt: new Date().toISOString(), target: { paw: agent.paw, host: agent.host }, profileId: profile.id,
      abilityIds: profile.abilityIds, sourceId, correlationId: plan.id, links: matchingLinks,
      expectedLinks, receiptHash: hash({ operationId, state: operationStatus(currentOperation), links: matchingLinks }) };
  }

  async function inspectOperation({ operationId, operationName, endpointBinding, planId, paw, host, group, profileId, abilityId, sourceId, startedAt }) {
    if ((!/^[0-9a-f-]{36}$/i.test(String(operationId ?? '')) && typeof operationName !== 'string') ||
        !/^[0-9a-f-]{36}$/i.test(String(planId ?? ''))) {
      throw new Error('Invalid saved Caldera operation reference.');
    }
    if (endpointBinding !== config.endpoint) throw new Error('Reconnect to the exact Caldera endpoint used for this operation before refreshing it.');
    const expectedName = `VioletLoop ${planId}`;
    let operation;
    let resolvedId = operationId;
    if (/^[0-9a-f-]{36}$/i.test(String(operationId ?? ''))) operation = await request(`/operations/${encodeURIComponent(operationId)}`);
    else {
      const listed = await request('/operations');
      const rows = Array.isArray(listed) ? listed : array(listed?.operations ?? listed?.data);
      const matches = rows.filter((item) => item?.name === expectedName);
      if (matches.length !== 1) return { status: 'unknown', operationId: null, operationState: 'dispatch_outcome_unknown',
        startedAt, endedAt: new Date().toISOString(), target: { paw, host }, profileId, operationName: expectedName };
      operation = matches[0];
      resolvedId = String(operation?.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(resolvedId)) throw new Error('Caldera returned a malformed operation ID while recovering a dispatch.');
    }
    validateOperation(operation, { operationId: resolvedId, operationName: expectedName, group, paw, profileId, sourceId });
    if (operation?.id !== resolvedId || operation?.name !== expectedName) {
      throw new Error('The saved Caldera operation no longer matches this VioletLoop plan.');
    }
    const state = operationStatus(operation);
    const terminalStates = new Set(['finished', 'cleanup', 'out_of_time', 'complete', 'completed']);
    if (!terminalStates.has(state)) return { status: 'pending', operationId: resolvedId, operationState: state || 'unknown', startedAt,
      endedAt: new Date().toISOString(), target: { paw, host }, profileId, sourceId, operationName: expectedName };
    const links = await request(`/operations/${encodeURIComponent(resolvedId)}/links`);
    const sanitizedLinks = array(links).map((link) => ({ id: short(link?.id, 100), paw: short(link?.paw, 100),
      abilityId: short(link?.ability?.ability_id ?? link?.ability_id, 100), status: link?.status != null && Number.isFinite(Number(link.status)) ? Number(link.status) : short(link?.status, 80),
      created: short(link?.created, 64), finished: short(link?.finish ?? link?.finished, 64) }));
    const abilityIds = Array.isArray(abilityId) ? abilityId : [abilityId];
    const allowedAbilityIds = new Set(abilityIds);
    const matchingLinks = sanitizedLinks.filter((link) => link.paw === paw && allowedAbilityIds.has(link.abilityId));
    if (sanitizedLinks.some((link) => link.paw !== paw || !allowedAbilityIds.has(link.abilityId))) {
      throw new Error('Caldera returned a link outside the approved agent or ability. Stop and inspect the operation in Caldera.');
    }
    const expectedLinks = abilityIds.map((id) => matchingLinks.find((link) => link.abilityId === id) ?? null);
    return { status: 'complete', operationId: resolvedId, operationState: state, startedAt, endedAt: new Date().toISOString(),
      target: { paw, host }, profileId, sourceId, links: matchingLinks, expectedLinks,
      receiptHash: hash({ operationId, state, links: matchingLinks }) };
  }

  async function deleteCorrelationSource(sourceId) {
    if (typeof sourceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sourceId)) throw new Error('Invalid Caldera correlation source reference.');
    await request(`/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
    return { sourceId, deletedAt: new Date().toISOString() };
  }

  return {
    status: publicStatus,
    connect,
    inventory: getInventory,
    approveScope,
    planScope,
    startApprovedOperation,
    inspectOperation,
    deleteCorrelationSource,
    disconnect() { config = null; approvedScope = null; return publicStatus(); }
  };
}
