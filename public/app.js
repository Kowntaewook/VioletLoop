const $ = (id) => document.getElementById(id);
const state = { scenarios: [], runs: [], currentRun: null, selectedTurn: 0, busy: false };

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

function setBusy(busy, label = 'Run exercise') {
  state.busy = busy;
  $('page-status-text').textContent = busy ? 'Running' : state.currentRun ? 'Complete' : 'Ready';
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

function outcomeLabel(value) { return { red: 'Red lead', blue: 'Blue lead', draw: 'Balanced' }[value] ?? 'Pending'; }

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
  $('page-status-text').textContent = 'Ready';
  $('notice').hidden = true;
  $('red-score').textContent = '—';
  $('blue-score').textContent = '—';
  $('outcome').textContent = 'Pending';
  $('arena-empty').hidden = false;
  $('arena-grid').hidden = true;
  $('analysis-grid').hidden = true;
  $('turn-nav').hidden = true;
  $('turn-nav').replaceChildren();
  $('retest-button').hidden = true;
  $('download-button').hidden = true;
  renderGraph(null);
}

function graphNode(type, title, subtitle, x, y, index = null) {
  const button = make('button', `graph-node ${type}-node`);
  button.type = 'button';
  button.title = title;
  button.style.left = `${x - 62}px`;
  button.style.top = `${y - 33}px`;
  button.append(make('span', 'graph-node-type', type === 'red' ? 'RED AGENT' : type === 'blue' ? 'BLUE AGENT' : type === 'review' ? 'PURPLE REVIEW' : 'SCENARIO'), make('span', 'graph-node-title', title));
  if (index === null) button.disabled = true;
  else {
    button.dataset.index = String(index);
    button.setAttribute('aria-label', `Turn ${index + 1} ${type === 'red' ? 'Red action' : 'Blue decision'}: ${title}`);
    button.addEventListener('click', () => {
      renderTurn(index);
      $('arena-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  return button;
}

function renderGraph(run) {
  const canvas = $('graph-canvas');
  canvas.replaceChildren();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'graph-lines');
  svg.setAttribute('viewBox', '0 0 840 212');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const line = (path, color = '#5d536b') => {
    const edge = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    edge.setAttribute('d', path);
    edge.setAttribute('fill', 'none');
    edge.setAttribute('stroke', color);
    edge.setAttribute('stroke-width', '1.5');
    edge.setAttribute('stroke-linecap', 'round');
    svg.append(edge);
  };
  if (!run) {
    for (const x of [105, 315, 525]) line(`M${x + 62} 106 H${x + 148}`);
    canvas.append(svg,
      graphNode('scenario', 'Scenario', '', 105, 106),
      graphNode('red', 'Red action', '', 315, 106),
      graphNode('blue', 'Blue review', '', 525, 106),
      graphNode('review', 'Judgment', '', 735, 106));
    return;
  }
  const xs = [206, 345, 484, 623];
  line('M129 106 C137 106 136 60 144 60');
  run.turns.forEach((turn, index) => {
    const x = xs[index];
    line(`M${x} 93 V118`, turn.judgment.detected ? '#6487b8' : '#a66880');
    if (index < 3) line(`M${x + 62} 151 C${x + 74} 151 ${xs[index + 1] - 74} 60 ${xs[index + 1] - 62} 60`);
  });
  line('M685 151 C692 151 692 106 700 106');
  canvas.append(svg, graphNode('scenario', run.scenarioName, '', 67, 106));
  run.turns.forEach((turn, index) => {
    canvas.append(graphNode('red', turn.red.label, '', xs[index], 60, index));
    canvas.append(graphNode('blue', turn.judgment.detected ? 'Detected' : 'Missed', '', xs[index], 151, index));
  });
  canvas.append(graphNode('review', outcomeLabel(run.score.outcome), '', 762, 106));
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
  $('red-action').textContent = turn.red.label;
  $('red-reason').textContent = turn.red.reason;
  $('blue-action').textContent = turn.blue.flaggedIds.length ? `${turn.blue.flaggedIds.length} event${turn.blue.flaggedIds.length === 1 ? '' : 's'} flagged` : 'No events flagged';
  $('blue-reason').textContent = turn.blue.reason;
  const list = $('event-list');
  list.replaceChildren();
  for (const event of turn.events) {
    const flagged = turn.blue.flaggedIds.includes(event.id);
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
    card.append(meta, main, classification);
    list.append(card);
  }
}

function renderFindings(run) {
  const list = $('findings-list');
  list.replaceChildren();
  if (!run.findings.length) {
    list.append(make('p', '', 'No gaps found'));
    return;
  }
  for (const finding of run.findings) {
    const row = make('div', 'finding-row');
    const left = make('div');
    left.append(make('strong', '', `Turn ${finding.step} · ${finding.title}`));
    row.append(left, make('span', `finding-type${finding.type === 'false_positive' ? ' false' : ''}`, finding.type === 'miss' ? 'MISS' : 'FALSE POSITIVE'));
    list.append(row);
  }
}

function signedDelta(value) { return `${value > 0 ? '+' : ''}${value}`; }

function renderComparison(run) {
  const container = $('compare-content');
  container.replaceChildren();
  if (!run.retestOf) {
    container.append(make('p', '', 'No retest yet'));
    return;
  }
  const previous = state.runs.find((item) => item.id === run.retestOf);
  if (!previous) {
    container.append(make('p', '', 'Previous run unavailable'));
    return;
  }
  const stats = make('div', 'compare-stats');
  for (const [title, oldValue, newValue] of [
    ['Detected', previous.score.hits, run.score.hits],
    ['False positives', previous.score.falsePositives, run.score.falsePositives],
    ['Blue score', previous.score.blueScore, run.score.blueScore]
  ]) {
    const item = make('div');
    item.append(make('span', '', title), make('strong', '', String(newValue)), make('em', '', `${oldValue} → ${newValue} (${signedDelta(newValue - oldValue)})`));
    stats.append(item);
  }
  container.append(stats);
}

function renderHistory() {
  const container = $('history-list');
  container.replaceChildren();
  if (!state.runs.length) {
    container.append(make('p', 'history-empty', 'No runs yet'));
    renderSidebarRuns();
    return;
  }
  for (const run of state.runs.slice(0, 12)) {
    const button = make('button', 'history-item');
    button.type = 'button';
    const left = make('div');
    left.append(make('span', 'history-title', `${run.scenarioName}${run.retestOf ? ' · Retest' : ''}`));
    button.append(left, make('span', 'history-result', outcomeLabel(run.score.outcome)));
    button.addEventListener('click', async () => {
      try { const { run: fullRun } = await api(`/api/runs/${run.id}`); renderRun(fullRun); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      catch (error) { setNotice(error.message, 'error'); }
    });
    container.append(button);
  }
  renderSidebarRuns();
}

function renderSidebarScenarios() {
  const container = $('scenario-shortcuts');
  container.replaceChildren();
  for (const scenario of state.scenarios) {
    const button = make('button', 'sidebar-item', scenario.name);
    button.type = 'button';
    button.dataset.scenario = scenario.id;
    button.addEventListener('click', () => {
      if ($('scenario').value !== scenario.id) {
        $('scenario').value = scenario.id;
        $('scenario').dispatchEvent(new Event('change', { bubbles: true }));
      }
      $('setup-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    container.append(button);
  }
  updateSidebarScenario();
}

function updateSidebarScenario() {
  for (const button of $('scenario-shortcuts').children) {
    button.classList.toggle('active', button.dataset.scenario === $('scenario').value);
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
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (error) { setNotice(error.message, 'error'); }
    });
    container.append(button);
  }
}

function renderRun(run) {
  state.currentRun = run;
  $('page-status-text').textContent = 'Complete';
  $('scenario').value = run.scenarioId;
  updateSidebarScenario();
  $('seed').value = run.seed;
  $('red-mode').value = run.redMode;
  $('blue-mode').value = run.blueMode;
  for (const id of ['scenario', 'red-mode', 'blue-mode']) $(id).syncControl?.();
  if (run.model) $('model').value = run.model;
  updateModelField();
  $('red-score').textContent = `${run.score.redScore}`;
  $('blue-score').textContent = `${run.score.blueScore}`;
  $('outcome').textContent = outcomeLabel(run.score.outcome);
  $('arena-empty').hidden = true;
  $('arena-grid').hidden = false;
  $('analysis-grid').hidden = false;
  $('turn-nav').hidden = false;
  $('retest-button').hidden = false;
  $('download-button').hidden = false;
  const nav = $('turn-nav');
  nav.replaceChildren();
  run.turns.forEach((turn, index) => {
    const button = make('button', '', `Turn ${turn.step} ${turn.judgment.detected ? '✓' : '·'}`);
    button.type = 'button';
    button.dataset.index = String(index);
    button.addEventListener('click', () => renderTurn(index));
    nav.append(button);
  });
  renderGraph(run);
  renderTurn(0);
  renderFindings(run);
  renderComparison(run);
  setNotice(`Run complete · ${run.score.hits}/4 detected · ${run.score.falsePositives} false positives`, 'success');
}

async function refreshRuns() {
  state.runs = (await api('/api/runs')).runs;
  renderHistory();
}

async function createRun(event) {
  event.preventDefault();
  if (state.busy) return;
  const body = {
    scenarioId: $('scenario').value,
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
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function retest() {
  const current = state.currentRun;
  if (!current || state.busy) return;
  setBusy(true);
  setNotice('Running retest…');
  try {
    const { run } = await api(`/api/runs/${current.id}/retest`, { method: 'POST', body: JSON.stringify({ blueMode: $('blue-mode').value, model: $('model').value.trim() }) });
    await refreshRuns();
    renderRun(run);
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
  renderGraph(null);
  requestAnimationFrame(updateGraphControls);
  window.addEventListener('resize', updateGraphControls);
  $('graph-prev').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: -260, behavior: 'smooth' }));
  $('graph-next').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: 260, behavior: 'smooth' }));
  for (const link of document.querySelectorAll('.page-tabs a, .nav-list a')) {
    link.addEventListener('click', () => {
      const group = link.closest('.page-tabs, .nav-list');
      for (const item of group.querySelectorAll('a')) item.classList.toggle(group.classList.contains('page-tabs') ? 'selected' : 'active', item === link);
    });
  }
  $('run-form').addEventListener('submit', createRun);
  $('retest-button').addEventListener('click', retest);
  $('download-button').addEventListener('click', download);
  $('red-mode').addEventListener('change', updateModelField);
  $('blue-mode').addEventListener('change', updateModelField);
  $('scenario').addEventListener('change', () => { updateSidebarScenario(); clearRunView(); });
  try {
    const [{ scenarios }, { runs }] = await Promise.all([api('/api/scenarios'), api('/api/runs')]);
    state.scenarios = scenarios;
    state.runs = runs;
    for (const scenario of scenarios) $('scenario').append(new Option(scenario.name, scenario.id));
    for (const id of ['scenario', 'red-mode', 'blue-mode']) enhanceSelect(id);
    renderSidebarScenarios();
    renderHistory();
    if (runs.length) {
      const { run } = await api(`/api/runs/${runs[0].id}`);
      renderRun(run);
    }
  } catch (error) { setNotice(error.message, 'error'); }
}

init();
