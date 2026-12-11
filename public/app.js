const $ = (id) => document.getElementById(id);
const state = { scenarios: [], runs: [], currentRun: null, selectedTurn: 0, busy: false, view: 'execution' };

function setView(view, updateHash = true) {
  if (!['execution', 'graph', 'findings', 'runs'].includes(view)) view = 'execution';
  state.view = view;
  document.body.dataset.view = view;
  for (const link of document.querySelectorAll('[data-view-link]')) {
    const active = link.dataset.viewLink === view;
    link.classList.toggle(link.closest('.page-tabs') ? 'selected' : 'active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (updateHash) history.replaceState(null, '', `#${view}`);
  window.scrollTo({ top: 0, behavior: 'instant' });
  requestAnimationFrame(updateGraphControls);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

function setNotice(message, type = '') {
  $('notice').hidden = false;
  $('notice-text').textContent = message;
  $('notice').className = `notice ${type}`.trim();
}

function setBusy(busy, label = 'Start simulation') {
  state.busy = busy;
  $('page-status-text').textContent = busy ? 'Running' : state.currentRun ? state.currentRun.score.outcome === 'incomplete' ? 'Incomplete' : 'Complete' : 'Ready';
  $('run-button').disabled = busy;
  $('retest-button').disabled = busy;
  $('run-button').querySelector('span').textContent = busy ? 'Running…' : label;
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function gapCount(run) {
  if (!run) return 0;
  if (Array.isArray(run.findings)) return run.findings.length;
  const score = run.score;
  return (score.missingData ?? 0) + (score.analyticGaps ?? 0) + (score.alertFalsePositives ?? 0) + (score.misses ?? 0) + (score.falsePositives ?? 0);
}
function turnStatus(turn) { return turn.judgment.status ?? (turn.judgment.detected ? 'detected' : 'missed'); }
function statusLabel(value) { return { detected: 'Flagged', missed: 'Not flagged', missing_data: 'No data' }[value] ?? 'Unknown'; }

function updateModelField() {
  $('model-field').hidden = $('red-mode').value !== 'ollama' && $('blue-mode').value !== 'ollama';
  $('run-form').classList.toggle('has-model', !$('model-field').hidden);
}

function enhanceSelect(id) {
  const select = $(id);
  const label = document.querySelector(`label[for="${id}"]`)?.textContent ?? id;
  const control = make('div', 'custom-select');
  const trigger = make('button', 'select-trigger');
  const options = make('div', 'select-options');
  trigger.type = 'button';
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  options.id = `${id}-options`;
  options.setAttribute('role', 'listbox');
  options.setAttribute('aria-label', label);
  options.hidden = true;
  trigger.setAttribute('aria-controls', options.id);
  select.before(control);
  control.append(select, trigger, options);
  select.classList.add('native-select');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const close = () => {
    options.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    control.classList.remove('open');
  };
  const open = () => {
    for (const other of document.querySelectorAll('.custom-select.open')) {
      if (other !== control) other.querySelector('.select-trigger').click();
    }
    options.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    control.classList.add('open');
    options.querySelector('[aria-selected="true"]')?.focus();
  };
  const sync = () => {
    trigger.textContent = select.selectedOptions[0]?.textContent ?? '';
    for (const item of options.children) item.setAttribute('aria-selected', String(item.dataset.value === select.value));
  };
  for (const entry of select.options) {
    const item = make('div', 'select-option', entry.textContent);
    item.dataset.value = entry.value;
    item.id = `${id}-option-${entry.value}`;
    item.setAttribute('role', 'option');
    item.tabIndex = -1;
    item.addEventListener('click', () => {
      const changed = select.value !== entry.value;
      select.value = entry.value;
      if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
      close();
      trigger.focus();
    });
    item.addEventListener('keydown', (event) => {
      const siblings = [...options.children];
      const index = siblings.indexOf(item);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        siblings[(index + (event.key === 'ArrowDown' ? 1 : -1) + siblings.length) % siblings.length].focus();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        item.click();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
        trigger.focus();
      }
    });
    options.append(item);
  }
  trigger.addEventListener('click', () => options.hidden ? open() : close());
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (options.hidden) open();
    } else if (event.key === 'Escape') close();
  });
  select.addEventListener('change', sync);
  select.syncControl = sync;
  document.addEventListener('click', (event) => { if (!control.contains(event.target)) close(); });
  sync();
}

function clearRunView() {
  state.currentRun = null;
  $('page-title').textContent = 'New exercise';
  $('run-identifier').textContent = 'NEW RUN';
  $('event-count').textContent = 'NO EVENTS';
  $('finding-count').textContent = '0 FINDINGS';
  $('graph-detail').hidden = true;
  $('page-status').classList.remove('incomplete');
  $('page-status-text').textContent = 'Ready';
  $('notice').hidden = true;
  $('red-score').textContent = '—';
  $('blue-score').textContent = '—';
  $('outcome').textContent = 'Pending';
  $('rule-editor').hidden = true;
  $('arena-empty').hidden = false;
  $('arena-grid').hidden = true;
  $('turn-nav').hidden = true;
  $('turn-nav').replaceChildren();
  $('retest-button').hidden = true;
  $('download-button').hidden = true;
  renderGraph(null);
  renderFindings(null);
  renderComparison(null);
}

function graphNode(type, title, subtitle, x, y, index = null) {
  const wrapper = make('div', `graph-node-wrap ${type}-wrap`);
  wrapper.style.left = `${x - 80}px`;
  wrapper.style.top = `${y - 21}px`;
  const node = make(index === null ? 'span' : 'button', `graph-node ${type}-node${type === 'blue' && title === 'Not flagged' ? ' missed' : ''}${type === 'blue' && title === 'No telemetry' ? ' missing' : ''}`);
  if (index !== null) {
    node.type = 'button';
    node.dataset.index = String(index);
    node.setAttribute('aria-label', `Turn ${index + 1} ${type === 'red' ? 'Red action' : 'Blue decision'}: ${title}`);
    node.addEventListener('click', () => {
      renderTurn(index);
      if (state.view === 'execution') $('arena-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    wrapper.addEventListener('click', (event) => { if (event.target !== node) node.click(); });
  }
  const symbol = type === 'red' ? index === null ? 'R' : String(index + 1) : type === 'blue' ? title === 'Flagged' ? '✓' : title === 'Not flagged' ? '×' : title === 'No telemetry' ? '?' : 'B' : type === 'review' ? 'V' : 'S';
  node.textContent = symbol;
  const caption = make('span', 'graph-node-caption');
  caption.append(make('span', 'graph-node-type', type === 'red' ? `RED${index === null ? '' : ` / ${String(index + 1).padStart(2, '0')}`}` : type === 'blue' ? `BLUE${index === null ? '' : ` / ${String(index + 1).padStart(2, '0')}`}` : type === 'review' ? 'REVIEW' : 'BRIEF'), make('span', 'graph-node-title', title));
  wrapper.append(node, caption);
  return wrapper;
}

function renderGraph(run) {
  const canvas = $('graph-canvas');
  canvas.replaceChildren();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'graph-lines');
  svg.setAttribute('viewBox', '0 0 1060 290');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = (path, color = '#5d536b') => {
    const edge = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    edge.setAttribute('d', path);
    edge.setAttribute('fill', 'none');
    edge.setAttribute('stroke', color);
    edge.setAttribute('stroke-width', '1.4');
    edge.setAttribute('stroke-linecap', 'round');
    edge.setAttribute('marker-end', 'url(#edge-arrow)');
    svg.append(edge);
  };
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
  marker.setAttribute('id', 'edge-arrow');
  marker.setAttribute('viewBox', '0 0 8 8');
  marker.setAttribute('refX', '7');
  marker.setAttribute('refY', '4');
  marker.setAttribute('markerWidth', '5');
  marker.setAttribute('markerHeight', '5');
  marker.setAttribute('orient', 'auto-start-reverse');
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  arrow.setAttribute('d', 'M1 1 L7 4 L1 7');
  arrow.setAttribute('fill', 'none');
  arrow.setAttribute('stroke', '#736b84');
  arrow.setAttribute('stroke-width', '1.3');
  marker.append(arrow);
  defs.append(marker);
  svg.append(defs);
  if (!run) {
    for (const x of [110, 390, 670]) line(`M${x + 22} 145 H${x + 258}`);
    canvas.append(svg,
      graphNode('scenario', 'Brief', '', 110, 145),
      graphNode('red', 'Red action', '', 390, 145),
      graphNode('blue', 'Blue review', '', 670, 145),
      graphNode('review', 'Judgment', '', 950, 145));
    return;
  }
  const xs = [250, 430, 610, 790];
  line('M112 145 C170 145 170 64 228 64');
  run.turns.forEach((turn, index) => {
    const x = xs[index];
    line(`M${x} 86 V168`, turnStatus(turn) === 'missing_data' ? '#8c849c' : turn.judgment.detected ? '#6487b8' : '#a66880');
    if (index < 3) line(`M${x + 22} 190 C${x + 92} 190 ${xs[index + 1] - 92} 64 ${xs[index + 1] - 22} 64`);
  });
  line('M812 190 C888 190 894 145 968 145');
  canvas.append(svg, graphNode('scenario', run.scenarioName, '', 90, 145));
  run.turns.forEach((turn, index) => {
    canvas.append(graphNode('red', turn.red.label, '', xs[index], 64, index));
    canvas.append(graphNode('blue', turnStatus(turn) === 'missing_data' ? 'No telemetry' : turn.judgment.detected ? 'Flagged' : 'Not flagged', '', xs[index], 190, index));
  });
  canvas.append(graphNode('review', `${gapCount(run)} open gaps`, '', 990, 145));
}

function updateGraphControls() {
  const scroll = document.querySelector('.graph-scroll');
  $('graph-controls').hidden = scroll.scrollWidth <= scroll.clientWidth + 1;
}

function renderTurn(index) {
  const run = state.currentRun;
  if (!run) return;
  state.selectedTurn = index;
  const turn = run.turns[index];
  for (const button of $('turn-nav').children) {
    const active = Number(button.dataset.index) === index;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  for (const button of $('graph-canvas').querySelectorAll('[data-index]')) {
    button.classList.toggle('active', Number(button.dataset.index) === index);
  }
  $('red-step').textContent = `TURN ${turn.step}`;
  $('blue-step').textContent = `TURN ${turn.step}`;
  $('graph-detail-index').textContent = `TURN ${turn.step}`;
  $('graph-detail-title').textContent = turn.red.label;
  $('graph-detail-result').textContent = turnStatus(turn) === 'missing_data' ? 'Telemetry missing' : !turn.detection ? 'Rule not measured' : turn.detection.matchedIds.includes(turn.truth.redEventId) ? 'Rule alerted' : 'Rule missed';
  $('graph-detail-source').textContent = turn.observation?.source ?? turn.events[0]?.source ?? 'Synthetic fixture';
  $('graph-detail-observed').textContent = `${turn.observation?.observedEvents ?? turn.events.length} / ${turn.observation?.expectedEvents ?? turn.events.length} events`;
  $('graph-detail-flagged').textContent = turn.blue.flaggedIds.length ? turn.blue.flaggedIds.join(', ') : 'None';
  $('graph-detail-judgment').textContent = `${statusLabel(turnStatus(turn))}${turn.judgment.falsePositive ? ' · False positive' : ''}`;
  $('red-action').textContent = turn.red.label;
  $('red-reason').textContent = turn.red.reason;
  $('blue-action').textContent = turnStatus(turn) === 'missing_data' ? 'No telemetry available' : turn.blue.flaggedIds.length ? `${turn.blue.flaggedIds.length} event${turn.blue.flaggedIds.length === 1 ? '' : 's'} flagged` : 'No events flagged';
  $('detection-record').textContent = turnStatus(turn) === 'missing_data' ? 'Rule not evaluated' : !turn.detection ? 'Rule not measured in this older run' : `Rule matched ${turn.detection.matchedIds.length} event${turn.detection.matchedIds.length === 1 ? '' : 's'}`;
  $('blue-reason').textContent = turnStatus(turn) === 'missing_data' ? 'The synthetic audit source produced no events.' : turn.blue.reason;
  for (const detail of document.querySelectorAll('.decision-log')) detail.open = false;
  $('telemetry-source').textContent = turn.observation?.source ?? turn.events[0]?.source ?? '';
  const list = $('event-list');
  list.replaceChildren();
  if (!turn.events.length) list.append(make('div', 'telemetry-empty', 'No events observed for this turn'));
  for (const event of turn.events) {
    const flagged = turn.blue.flaggedIds.includes(event.id);
    const alerted = turn.detection?.matchedIds.includes(event.id) ?? false;
    const isRed = event.id === turn.truth.redEventId;
    const card = make('div', `event-card${flagged ? ' flagged' : ''}`);
    const meta = make('div', 'event-meta');
    meta.append(make('span', 'event-time', event.time), make('span', 'event-subject', event.subject));
    const main = make('div', 'event-main');
    main.append(make('strong', 'event-activity', event.activity));
    const cues = make('div', 'event-cues');
    for (const cue of event.cues) cues.append(make('span', '', cue));
    main.append(cues);
    const classification = make('div', 'event-class');
    classification.append(make('span', isRed ? 'red-origin' : 'normal-origin', isRed ? 'RED' : 'NORMAL'));
    if (flagged) classification.append(make('span', 'flagged-label', 'FLAGGED'));
    if (alerted) classification.append(make('span', 'alerted-label', 'RULE ALERT'));
    card.append(meta, main, classification);
    list.append(card);
  }
}

function renderFindingDetail(finding, run) {
  const detail = $('finding-detail');
  detail.replaceChildren();
  detail.hidden = !finding;
  if (!finding) return;
  const turn = run.turns[finding.step - 1];
  const head = make('div', 'finding-detail-head');
  const open = make('button', 'finding-open', 'Open turn ↗');
  open.type = 'button';
  open.addEventListener('click', () => { setView('execution'); renderTurn(finding.step - 1); });
  head.append(make('strong', '', 'Evidence'), open);
  const grid = make('div', 'finding-detail-grid');
  const fields = [
    ['Gap', finding.title],
    ['Source', finding.source ?? 'Synthetic fixture'],
    ['Observed', `${turn.observation?.observedEvents ?? turn.events.length} / ${turn.observation?.expectedEvents ?? turn.events.length} events`],
    ['Event ID', finding.eventId ?? 'No event observed'],
    ['Cues', finding.cues.length ? finding.cues.join(' · ') : 'Unavailable'],
    ['Next action', finding.nextAction ?? 'Review the recorded evidence.']
  ];
  for (const [label, value] of fields) {
    const item = make('div', 'finding-detail-item');
    item.append(make('span', '', label), make('strong', '', value));
    grid.append(item);
  }
  detail.append(head, grid);
}

function renderFindings(run) {
  const list = $('findings-list');
  list.replaceChildren();
  if (!run?.findings.length) {
    list.append(make('p', 'table-empty', run ? 'No gaps found' : 'No findings yet'));
    renderFindingDetail(null, run);
    return;
  }
  for (const [index, finding] of run.findings.entries()) {
    const row = make('button', 'finding-row');
    row.type = 'button';
    row.classList.toggle('active', index === 0);
    row.append(
      make('span', 'finding-step', String(finding.step).padStart(2, '0')),
      make('strong', 'finding-title', finding.title),
      make('span', 'finding-cues', finding.cues.length ? finding.cues.join(' · ') : finding.source),
      make('span', `finding-type${finding.type.includes('false_positive') ? ' false' : ''}${finding.type === 'missing_data' ? ' missing' : ''}`, {
        missing_data: 'NO DATA', analytic_gap: 'RULE GAP', alert_false_positive: 'RULE NOISE',
        miss: 'REVIEW GAP', false_positive: 'REVIEW NOISE'
      }[finding.type] ?? 'GAP')
    );
    row.addEventListener('click', () => {
      for (const other of list.children) other.classList.remove('active');
      row.classList.add('active');
      renderFindingDetail(finding, run);
    });
    list.append(row);
  }
  renderFindingDetail(run.findings[0], run);
}

function signedDelta(value) { return `${value > 0 ? '+' : ''}${value}`; }

async function renderComparison(run) {
  const container = $('compare-content');
  container.replaceChildren();
  if (!run?.retestOf) {
    container.append(make('p', '', 'No retest yet'));
    return;
  }
  container.append(make('p', 'compare-loading', 'Loading comparison…'));
  try {
    const { run: previous } = await api(`/api/runs/${run.retestOf}`);
    if (state.currentRun?.id !== run.id) return;
    container.replaceChildren();
    const sameInputs = JSON.stringify(previous.redPlan) === JSON.stringify(run.redPlan) &&
      JSON.stringify(previous.turns.map((turn) => turn.events)) === JSON.stringify(run.turns.map((turn) => turn.events));
    container.append(make('span', `compare-fixed${sameInputs ? '' : ' changed'}`, sameInputs ? 'FIXED RED PLAN + TELEMETRY' : 'INPUTS DIFFER'));
    if (run.detectionRule) container.append(make('p', 'rule-used', `Rule added: ${run.detectionRule.cue}`));
    const stats = make('div', 'compare-stats');
    for (const [title, oldValue, newValue] of [
      ['Visible', previous.score.testable ?? 4, run.score.testable ?? 4],
      ['Rule alerts', previous.score.alerts ?? null, run.score.alerts ?? null],
      ['Rule noise', previous.score.alertFalsePositives ?? null, run.score.alertFalsePositives ?? null],
      ['Blue flagged', previous.score.hits, run.score.hits]
    ]) {
      const item = make('div');
      const before = oldValue ?? '—';
      const after = newValue ?? '—';
      const delta = Number.isFinite(oldValue) && Number.isFinite(newValue) ? ` (${signedDelta(newValue - oldValue)})` : '';
      item.append(make('span', '', title), make('strong', '', String(after)), make('em', '', `${before} → ${after}${delta}`));
      stats.append(item);
    }
    container.append(stats);
    const matrix = make('div', 'compare-matrix');
    const head = make('div', 'compare-row compare-head');
    head.append(make('span', '', 'TURN'), make('span', '', 'BEFORE'), make('span', '', 'AFTER'));
    matrix.append(head);
    run.turns.forEach((turn, index) => {
      const row = make('div', 'compare-row');
      row.append(make('span', '', String(turn.step).padStart(2, '0')),
        make('span', '', turnStatus(previous.turns[index]) === 'missing_data' ? 'No data' : !previous.turns[index].detection ? 'Not measured' : previous.turns[index].detection.matchedIds.includes(previous.turns[index].truth.redEventId) ? 'Rule alerted' : 'Rule missed'),
        make('span', '', turnStatus(turn) === 'missing_data' ? 'No data' : !turn.detection ? 'Not measured' : turn.detection.matchedIds.includes(turn.truth.redEventId) ? 'Rule alerted' : 'Rule missed'));
      matrix.append(row);
    });
    container.append(matrix);
  } catch {
    if (state.currentRun?.id === run.id) container.replaceChildren(make('p', '', 'Comparison unavailable'));
  }
}

function renderHistory() {
  const container = $('history-list');
  container.replaceChildren();
  $('run-count').textContent = `${state.runs.length} RUN${state.runs.length === 1 ? '' : 'S'}`;
  if (!state.runs.length) {
    container.append(make('p', 'history-empty', 'No runs yet'));
    renderSidebarRuns();
    return;
  }
  for (const run of state.runs.slice(0, 12)) {
    const button = make('button', 'history-item');
    button.type = 'button';
    button.append(
      make('span', 'history-title', `${run.scenarioName}${run.retestOf ? ' · Retest' : ''}`),
      make('span', 'history-date', new Date(run.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })),
      make('span', 'history-detection', run.score.alerts == null ? 'Rule not measured' : `${run.score.alerts}/${run.score.testable ?? 4} alerted`),
      make('span', 'history-result', `${gapCount(run)} gaps`)
    );
    button.addEventListener('click', async () => {
      try { const { run: fullRun } = await api(`/api/runs/${run.id}`); renderRun(fullRun); setView('execution'); }
      catch (error) { setNotice(error.message, 'error'); }
    });
    container.append(button);
  }
  renderSidebarRuns();
}

function renderSidebarScenarios() {
  const container = $('scenario-shortcuts');
  container.replaceChildren();
  for (const scenario of state.scenarios.filter((item) => item.id !== 'telemetry-gap')) {
    const button = make('button', 'sidebar-item', scenario.name);
    button.type = 'button';
    button.addEventListener('click', () => {
      $('objective').value = scenario.objective;
      $('environment').value = `${scenario.subtitle} Synthetic source: ${scenario.source}.`;
      clearRunView();
      setView('execution');
      $('setup-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    container.append(button);
  }
}

function renderSidebarRuns() {
  const container = $('sidebar-runs');
  container.replaceChildren();
  if (!state.runs.length) {
    container.append(make('span', 'sidebar-empty', 'No runs yet'));
    return;
  }
  for (const run of state.runs.slice(0, 5)) {
    const button = make('button', 'sidebar-item sidebar-run');
    button.type = 'button';
    button.append(make('span', '', run.scenarioName), make('span', 'sidebar-run-mark', '↗'));
    button.addEventListener('click', async () => {
      try {
        const { run: fullRun } = await api(`/api/runs/${run.id}`);
        renderRun(fullRun);
        setView('execution');
      } catch (error) { setNotice(error.message, 'error'); }
    });
    container.append(button);
  }
}

function renderRun(run) {
  state.currentRun = run;
  $('page-title').textContent = run.scenarioName;
  $('run-identifier').textContent = run.id.slice(0, 8).toUpperCase();
  $('event-count').textContent = `${run.turns.reduce((total, turn) => total + turn.events.length, 0)} EVENTS`;
  $('finding-count').textContent = `${run.findings.length} FINDING${run.findings.length === 1 ? '' : 'S'}`;
  $('graph-detail').hidden = false;
  $('page-status-text').textContent = run.score.outcome === 'incomplete' ? 'Incomplete' : 'Complete';
  $('page-status').classList.toggle('incomplete', run.score.outcome === 'incomplete');
  const example = state.scenarios.find((item) => item.id === run.scenarioId);
  $('objective').value = run.exercise?.objective ?? example?.objective ?? run.scenarioName;
  $('environment').value = run.exercise?.environment ?? `${example?.subtitle ?? 'Synthetic exercise.'} Synthetic source: ${example?.source ?? 'Audit events'}.`;
  $('seed').value = run.seed;
  $('red-mode').value = run.redMode;
  $('blue-mode').value = run.blueMode;
  for (const id of ['red-mode', 'blue-mode']) $(id).syncControl?.();
  const configuredModel = run.agentModels?.blue ?? run.agentModels?.red ?? run.model;
  if (configuredModel) $('model').value = configuredModel;
  updateModelField();
  $('red-score').textContent = `${run.score.testable}/${run.score.planned}`;
  $('blue-score').textContent = run.score.alerts == null ? '—' : `${run.score.alerts}/${run.score.testable}`;
  $('outcome').textContent = String(gapCount(run));
  $('rule-editor').hidden = false;
  const ruleCue = $('rule-cue');
  const cues = [...new Set(run.turns.flatMap((turn) => turn.events.flatMap((event) => event.cues)))].filter((cue) => cue !== 'routine task').sort();
  ruleCue.replaceChildren(make('option', '', 'Choose a cue'));
  ruleCue.firstChild.value = '';
  for (const cue of cues) { const option = make('option', '', cue); option.value = cue; ruleCue.append(option); }
  ruleCue.value = run.detectionRule?.cue ?? '';
  $('arena-empty').hidden = true;
  $('arena-grid').hidden = false;
  $('turn-nav').hidden = false;
  $('retest-button').hidden = false;
  $('download-button').hidden = false;
  const nav = $('turn-nav');
  nav.replaceChildren();
  run.turns.forEach((turn, index) => {
    const button = make('button', '', `Turn ${turn.step} ${turnStatus(turn) === 'missing_data' ? '?' : turn.judgment.detected ? '✓' : '·'}`);
    button.type = 'button';
    button.dataset.index = String(index);
    button.addEventListener('click', () => renderTurn(index));
    nav.append(button);
  });
  renderGraph(run);
  renderTurn(0);
  renderFindings(run);
  void renderComparison(run);
  setNotice(`Review complete · ${run.score.testable}/${run.score.planned} visible · ${run.score.alerts ?? '—'} rule alerts · ${gapCount(run)} open gaps`, 'success');
}

async function refreshRuns() {
  state.runs = (await api('/api/runs')).runs;
  renderHistory();
}

async function createRun(event) {
  event.preventDefault();
  if (state.busy) return;
  const body = {
    scenarioId: 'custom',
    objective: $('objective').value,
    environment: $('environment').value,
    seed: Number($('seed').value),
    redMode: $('red-mode').value,
    blueMode: $('blue-mode').value,
    model: $('model').value.trim()
  };
  setBusy(true);
  setNotice('Running exercise…');
  try {
    const { run } = await api('/api/runs', { method: 'POST', body: JSON.stringify(body) });
    await refreshRuns();
    renderRun(run);
    setView('execution');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function retest() {
  const current = state.currentRun;
  if (!current || state.busy) return;
  const cue = $('rule-cue').value;
  if (!cue) { setNotice('Choose an observed cue before replaying the rule.', 'error'); setView('findings'); return; }
  setBusy(true);
  setNotice('Running retest…');
  try {
    const { run } = await api(`/api/runs/${current.id}/retest`, { method: 'POST', body: JSON.stringify({ blueMode: $('blue-mode').value, model: $('model').value.trim(), detectionRule: { kind: 'cue', cue } }) });
    await refreshRuns();
    renderRun(run);
    setView('execution');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

function download() {
  if (!state.currentRun) return;
  const file = new Blob([JSON.stringify(state.currentRun, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `violetloop-${state.currentRun.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function init() {
  setView(location.hash.slice(1), false);
  renderGraph(null);
  renderFindings(null);
  renderComparison(null);
  requestAnimationFrame(updateGraphControls);
  window.addEventListener('resize', updateGraphControls);
  $('graph-prev').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: -260, behavior: 'smooth' }));
  $('graph-next').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: 260, behavior: 'smooth' }));
  for (const link of document.querySelectorAll('[data-view-link]')) {
    link.addEventListener('click', (event) => { event.preventDefault(); setView(link.dataset.viewLink); });
  }
  window.addEventListener('hashchange', () => setView(location.hash.slice(1), false));
  $('run-form').addEventListener('submit', createRun);
  $('new-exercise').addEventListener('click', () => {
    clearRunView();
    $('objective').value = '';
    $('environment').value = '';
    setView('execution');
    $('setup-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('retest-button').addEventListener('click', () => setView('findings'));
  $('rule-retest-button').addEventListener('click', retest);
  $('download-button').addEventListener('click', download);
  $('red-mode').addEventListener('change', updateModelField);
  $('blue-mode').addEventListener('change', updateModelField);
  try {
    const [{ scenarios }, { runs }] = await Promise.all([api('/api/scenarios'), api('/api/runs')]);
    state.scenarios = scenarios;
    state.runs = runs;
    for (const id of ['red-mode', 'blue-mode']) enhanceSelect(id);
    renderSidebarScenarios();
    renderHistory();
    if (runs.length) {
      const { run } = await api(`/api/runs/${runs[0].id}`);
      renderRun(run);
    }
  } catch (error) { setNotice(error.message, 'error'); }
}

init();
