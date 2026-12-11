const $ = (id) => document.getElementById(id);
const state = { scenarios: [], runs: [], currentRun: null, plan: null, selectedFinding: null,
  selectedTurn: 0, busy: false, view: 'execution', labStatus: { status: 'stopped' },
  calderaInventory: null, calderaScope: null, calderaStatus: { status: 'not_connected' } };

function setView(view, updateHash = true) {
  if (!['execution', 'graph', 'findings', 'runs'].includes(view)) view = 'execution';
  state.view = view;
  document.body.dataset.view = view;
  document.querySelector('.page-heading').hidden = view === 'runs';
  for (const link of document.querySelectorAll('[data-view-link]')) {
    const active = link.dataset.viewLink === view;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (updateHash) history.replaceState(null, '', `#${view}`);
  window.scrollTo({ top: 0, behavior: 'instant' });
  requestAnimationFrame(() => {
    if (view === 'graph' && state.currentRun) {
      renderGraph(state.currentRun);
      renderTurn(Math.min(state.selectedTurn, state.currentRun.turns.length - 1));
    }
    updateGraphControls();
  });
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

function updateRunButton() {
  const reviewedPlanMatches = state.plan?.provider === $('provider').value && state.plan?.model === $('model').value.trim();
  $('run-button').querySelector('span').textContent = reviewedPlanMatches
    ? state.plan.kind === 'container_lab' ? 'Run approved lab action' : state.plan.kind === 'caldera' ? 'Run approved Caldera action' : 'Run reviewed plan'
    : 'Review AI plan';
  const calderaReady = state.calderaStatus.status === 'connected' && state.calderaScope?.scopedTarget?.paw;
  $('run-button').disabled = state.busy || ($('execution-target').value === 'caldera' && !calderaReady);
}

function setBusy(busy) {
  state.busy = busy;
  $('page-status-text').textContent = busy ? 'Running' : state.currentRun ? state.currentRun.score.outcome === 'incomplete' ? 'Incomplete' : 'Complete' : 'Ready';
  $('run-button').disabled = busy;
  $('lab-start-button').disabled = busy;
  $('lab-reset-button').disabled = busy;
  $('lab-stop-button').disabled = busy;
  $('caldera-connect').disabled = busy;
  $('caldera-approve-scope').disabled = busy;
  $('caldera-refresh-button').disabled = busy;
  $('caldera-improve-retest-button').disabled = busy;
  if (busy) $('run-button').querySelector('span').textContent = 'Working…';
  else updateRunButton();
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
  const score = run.score ?? {};
  return (score.missingData ?? 0) + (score.analyticGaps ?? 0) + (score.alertFalsePositives ?? 0) + (score.misses ?? 0) + (score.falsePositives ?? 0);
}
function turnStatus(turn) { return turn.judgment.status ?? (turn.judgment.detected ? 'detected' : 'missed'); }
function statusLabel(value) { return { detected: 'Flagged', missed: 'Not flagged', missing_data: 'No data', candidate_flagged: 'Candidate flagged · unattributed', candidate_not_flagged: 'Candidate not flagged · unattributed' }[value] ?? 'Unknown'; }

function updateModelField() {
  $('model-field').hidden = false;
  $('model-field').querySelector('label').textContent = $('provider').value === 'openai' ? 'OpenAI model' : 'Ollama model';
  $('run-form').classList.add('has-model');
}

function renderPlan(plan) {
  state.plan = plan;
  $('plan-panel').hidden = !plan;
  if (!plan) { updateRunButton(); return; }
  $('plan-mode-tag').textContent = ['container_lab', 'caldera'].includes(plan.kind) ? 'SCOPE APPROVED' : plan.provider || ['ollama', 'openai'].includes(plan.mode) ? 'AI PROPOSAL' : 'LEGACY RECORD';
  $('plan-rationale').textContent = plan.rationale;
  const adaptation = $('plan-adaptation');
  adaptation.hidden = !plan.learningHistory?.length;
  if (!adaptation.hidden) {
    $('plan-strategy').textContent = plan.strategy ?? 'Plan strategy recorded.';
    $('plan-adaptation-reason').textContent = plan.adaptationReason ?? 'Prior review informed this plan.';
  }
  $('plan-identifier').textContent = plan.id.slice(0, 8).toUpperCase();
  const list = $('plan-steps');
  list.replaceChildren();
  for (const [index, step] of plan.steps.entries()) {
    const row = make('div', 'plan-step');
    const behavior = make('div', 'plan-behavior');
    behavior.append(make('span', 'plan-index', String(index + 1).padStart(2, '0')), make('strong', '', step.label));
    row.append(behavior, make('span', '', step.source ?? (plan.kind === 'caldera' ? 'Caldera link + exact run/action-marked source event' : '')), make('span', '', (step.expectedCues ?? []).join(' · ') || step.techniqueId || step.expectedEvents || 'No cue'));
    list.append(row);
  }
  const scopePanel = $('plan-scope');
  const hasBoundScope = ['container_lab', 'caldera'].includes(plan.kind) && plan.scope;
  scopePanel.hidden = !hasBoundScope;
  if (hasBoundScope) {
    $('plan-scope-target').textContent = plan.kind === 'caldera'
      ? `${plan.scope.host} · ${plan.scope.username ?? 'User unavailable'} · ${plan.scope.paw}`
      : plan.scope.target ?? 'VioletLoop disposable application container';
    $('plan-scope-container-label').textContent = plan.kind === 'caldera' ? 'CALDERA GROUP' : 'CONTAINER ID';
    $('plan-scope-instance-label').textContent = plan.kind === 'caldera' ? 'APPROVED PROFILE' : 'LAB INSTANCE';
    $('plan-scope-container').textContent = plan.kind === 'caldera' ? plan.scope.group : plan.scope.containerId ?? 'Unavailable';
    $('plan-scope-instance').textContent = plan.kind === 'caldera'
      ? `${plan.steps[0].profileName} · ${plan.steps.length} ordered actions`
      : plan.scope.instanceId ?? 'Unavailable';
    $('plan-scope-expiry').textContent = plan.scope.expiresAt
      ? new Date(plan.scope.expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
      : 'Unavailable';
  }
  const footer = $('plan-panel').querySelector('.plan-footer');
  if (footer) {
    footer.children[0].textContent = plan.kind === 'container_lab'
      ? 'ONE APPROVED ACTION · CONTAINER AUDIT · NO HOST MOUNTS'
      : plan.kind === 'caldera' ? 'ONE APPROVED ORDERED PROFILE · SELECTED CALDERA AGENT · ACTION-MARKER EVIDENCE'
        : 'LOCAL SYNTHETIC EVENTS · 2 PER BEHAVIOR · NO HOST ACTION';
    footer.children[1].textContent = ['container_lab', 'caldera'].includes(plan.kind) ? plan.scope?.target ?? plan.scope?.host ?? 'Reviewed target' : 'REVIEW BEFORE RUNNING';
  }
  updateRunButton();
}

function invalidatePlan() { renderPlan(null); }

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
    trigger.disabled = select.disabled;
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
  state.selectedFinding = null;
  renderPlan(null);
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
  $('evidence-stages').hidden = true;
  $('purple-review').hidden = true;
  $('caldera-improvement').hidden = true;
  $('arena-empty').hidden = false;
  $('arena-grid').hidden = true;
  $('turn-nav').hidden = true;
  $('turn-nav').replaceChildren();
  $('download-button').hidden = true;
  renderGraph(null);
  renderFindings(null);
  renderEvidenceRecord(null);
  renderComparison(null);
}

function graphShape(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const paths = {
    tool: ['M5 5h14v14H5z', 'M8 9l2 3-2 3', 'M12 15h4'],
    event: ['M3 12h4l2-5 4 10 2-5h6'],
    rule: ['M5 5h14v14H5z', 'M8 12l2.5 2.5L16 9'],
    detected: ['M5 12.5l4.5 4L19 7'],
    missed: ['M7 7l10 10', 'M17 7L7 17'],
    unknown: ['M12 3v18', 'M3 12h18']
  }[kind] ?? [];
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', d.includes('z') ? 'rect' : 'path');
    if (path.tagName === 'rect') {
      path.setAttribute('x', '5'); path.setAttribute('y', '5'); path.setAttribute('width', '14'); path.setAttribute('height', '14');
    } else path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
  }
  return svg;
}

function graphEntity({ index = null, role, heading, title, detail = '', left, top, mark, status = '', compact = false }) {
  const node = make(index === null ? 'div' : 'button', `graph-entity graph-${role}${status ? ` ${status}` : ''}${compact ? ' compact' : ''}`);
  if (index !== null) {
    node.type = 'button';
    node.dataset.index = String(index);
    node.setAttribute('aria-label', `Turn ${index + 1} ${heading}: ${title}`);
    node.addEventListener('click', () => renderTurn(index));
  }
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  if (mark instanceof SVGElement) {
    const orb = make('span', 'graph-orb');
    orb.append(mark);
    node.append(orb);
  } else node.append(mark instanceof Node ? mark : make('span', 'graph-orb', mark));
  const caption = make('span', 'graph-entity-caption');
  caption.append(make('span', 'graph-entity-heading', heading), make('strong', 'graph-entity-title', title));
  if (detail) caption.append(make('span', 'graph-entity-detail', detail));
  node.append(caption);
  return node;
}

function graphSignal({ index, role, heading, title, detail, left, top, mark }) {
  const orb = make('span', 'graph-orb');
  orb.append(graphShape(mark));
  return graphEntity({ index, role, heading, title, detail, left, top, mark: orb, compact: true });
}

function renderGraph(run) {
  const canvas = $('graph-canvas');
  const context = $('graph-context');
  canvas.replaceChildren();
  context.replaceChildren();
  context.hidden = true;
  $('graph-detail').hidden = !run;
  if (!run) {
    canvas.className = 'graph-canvas graph-empty';
    canvas.style.width = '';
    canvas.style.height = '';
    canvas.append(make('div', '', 'Run an exercise to inspect its connected Red, evidence, Blue, and Purple trace.'));
    return;
  }
  canvas.className = 'graph-canvas graph-workspace';
  const width = Math.max(1180, canvas.parentElement.clientWidth);
  const height = 560;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('graph-lines');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  for (const [id, color] of [['edge-neutral', '#777182'], ['edge-red', '#c16f89'], ['edge-blue', '#759bd1'], ['edge-purple', '#a77cdb'], ['edge-tool', '#c4a56c']]) {
    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
    marker.setAttribute('id', id);
    marker.setAttribute('viewBox', '0 0 8 8');
    marker.setAttribute('refX', '7');
    marker.setAttribute('refY', '4');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arrow.setAttribute('d', 'M1 1 L7 4 L1 7');
    arrow.setAttribute('fill', 'none');
    arrow.setAttribute('stroke', color);
    arrow.setAttribute('stroke-width', '1.25');
    marker.append(arrow);
    defs.append(marker);
  }
  svg.append(defs);
  const edge = (x1, y1, x2, y2, color = '#777182', bendRatio = .45) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const dx = x2 - x1;
    if (Math.abs(dx) < 2) {
      const bend = Math.max(18, Math.abs(y2 - y1) * .35);
      path.setAttribute('d', `M${x1} ${y1} C${x1 + bend} ${y1 + (y2 > y1 ? bend : -bend)}, ${x2 + bend} ${y2 - (y2 > y1 ? bend : -bend)}, ${x2} ${y2}`);
    } else {
      const bend = Math.max(24, Math.abs(dx) * bendRatio);
      const sign = Math.sign(dx);
      path.setAttribute('d', `M${x1} ${y1} C${x1 + bend * sign} ${y1}, ${x2 - bend * sign} ${y2}, ${x2} ${y2}`);
    }
    path.setAttribute('class', 'graph-edge');
    path.setAttribute('stroke', color);
    const marker = color === '#c16f89' ? 'edge-red' : color === '#759bd1' ? 'edge-blue' : color === '#a77cdb' ? 'edge-purple' : color === '#c4a56c' ? 'edge-tool' : 'edge-neutral';
    path.setAttribute('marker-end', `url(#${marker})`);
    svg.append(path);
  };
  const turns = run.turns;
  const startX = 96;
  const purpleX = width - 90;
  const redTop = 34;
  const redCenterY = 61;
  const toolCenterY = 177;
  const eventCenterY = 254;
  const ruleCenterY = 363;
  const blueCenterY = 451;
  const redXs = turns.map((_, index) => 275 + index * (Math.min(width - 300, 880) - 275) / Math.max(1, turns.length - 1));
  const eventSummary = (turn) => {
    const events = turn.events ?? [];
    const activity = events.find((event) => event.id === turn.truth?.redEventId) ?? events[0];
    const source = turn.observation?.source ?? activity?.source ?? 'source unavailable';
    const observed = turn.observation?.observedEvents ?? events.length;
    const expected = turn.observation?.expectedEvents ?? turn.expectation?.expectedEvents ?? events.length;
    const cues = activity?.cues?.filter((cue) => cue !== 'routine task').slice(0, 2).join(' · ') ?? '';
    return { activity, source, observed, expected, cues };
  };
  const purpleHead = make('span', 'graph-orb graph-orb-purple', 'P');
  const briefHead = make('span', 'graph-orb graph-orb-brief', 'S');
  const paths = [];
  const addPath = (fromX, fromY, toX, toY, color, ratio) => paths.push([fromX, fromY, toX, toY, color, ratio]);
  if (turns.length) {
      addPath(startX + 30, 250, redXs[0] - 27, redCenterY, '#777182', .48);
    turns.forEach((turn, index) => {
      const redX = redXs[index];
      addPath(redX, redCenterY + 28, redX, toolCenterY - 13, '#c16f89');
      addPath(redX, toolCenterY + 13, redX, eventCenterY - 21, '#c4a56c');
      addPath(redX, eventCenterY + 22, redX, ruleCenterY - 16, '#c4a56c');
      addPath(redX, ruleCenterY + 17, redX, blueCenterY - 28, '#759bd1');
      if (index < turns.length - 1) {
        addPath(redX + 28, redCenterY, redXs[index + 1] - 28, redCenterY, '#c16f89', .4);
      }
      const fanOffset = (index - (turns.length - 1) / 2) * 10;
      addPath(redX + 28, blueCenterY, purpleX - 35, blueCenterY + fanOffset, '#a77cdb', .42);
    });
  }
  for (const [x1, y1, x2, y2, color, bendRatio] of paths) edge(x1, y1, x2, y2, color, bendRatio);

  turns.forEach((turn, index) => {
    const x = redXs[index];
    const receipts = turn.red?.toolCalls ?? [];
    const events = turn.events ?? [];
    const coverage = turn.blue?.agenticCoverage ?? [];
    const findings = (run.findings ?? []).filter((finding) => finding.step === turn.step);
    const recommendations = (turn.purple?.recommendations ?? []).filter((item) => findings.some((finding) => finding.id === item.findingId));
    const skill = turn.red?.skill;
    const redTitle = skill?.name ?? turn.red?.label ?? 'Skill record unavailable';
    const redDetail = skill ? `${skill.id} · v${skill.version}` : turn.red?.actionId ?? 'Skill not recorded';
    const toolTitle = receipts.map((item) => item.toolId).join(' · ') || 'No receipt';
    const toolDetail = receipts.map((item) => String(item.outputHash ?? '').slice(0, 10)).filter(Boolean).join(' · ') || 'No hash';
    const observed = eventSummary(turn);
    const eventTitle = `${observed.observed}/${observed.expected} events · ${observed.source}`;
    const eventDetail = `${observed.activity?.activity ?? 'No activity observed'}${observed.cues ? ` · ${observed.cues}` : ''}`;
    const matchedIds = turn.detection?.matchedIds ?? [];
    const ruleTitle = turn.detection?.status === 'not_testable' ? 'No data' : turn.detection ? `${matchedIds.length} matched` : 'Not measured';
    const ruleDetail = matchedIds.length ? matchedIds.join(' · ') : turn.detection?.rule?.cue ?? 'No event matched';
    const untested = coverage.filter((item) => item.status === 'untested').length;
    const ready = coverage.length - untested;
    const flagged = turn.blue?.flaggedIds ?? [];
    const blueTitle = flagged.length ? `${flagged.length} event${flagged.length === 1 ? '' : 's'} flagged` : turnStatus(turn) === 'missing_data' ? 'No telemetry' : 'No event flagged';
    const blueDetail = `${statusLabel(turnStatus(turn))} · ${ready}/${coverage.length} hunt field sets present`;
    canvas.append(
      graphEntity({ index, role: 'red', heading: `RED · ${String(turn.step).padStart(2, '0')}`, title: redTitle, detail: redDetail, left: x, top: redTop, mark: String(turn.step).padStart(2, '0'), status: turnStatus(turn) === 'missing_data' ? 'missing' : '' }),
      graphSignal({ index, role: 'tool', heading: `TOOL · ${receipts.length}`, title: toolTitle, detail: toolDetail, left: x, top: toolCenterY - 12, mark: 'tool' }),
      graphEntity({ index, role: 'event', heading: `OBSERVED · ${events.length}`, title: eventTitle, detail: eventDetail, left: x, top: eventCenterY - 20, mark: String(events.length), status: turnStatus(turn) === 'missing_data' ? 'missing' : '' }),
      graphSignal({ index, role: 'rule', heading: 'REFERENCE RULE', title: ruleTitle, detail: ruleDetail, left: x, top: ruleCenterY - 14, mark: 'rule', status: turn.detection?.status === 'not_testable' ? 'missing' : '' }),
      graphEntity({ index, role: 'blue', heading: 'BLUE REVIEW', title: blueTitle, detail: blueDetail, left: x, top: blueCenterY - 27, mark: graphShape(['detected', 'candidate_flagged'].includes(turnStatus(turn)) ? 'detected' : ['missed', 'candidate_not_flagged'].includes(turnStatus(turn)) ? 'missed' : 'unknown'), status: turn.judgment?.detected ? 'positive' : turnStatus(turn) === 'missing_data' ? 'missing' : '' })
    );
  });
  canvas.prepend(svg);
  canvas.append(
    graphEntity({ role: 'brief', heading: 'EXERCISE BRIEF', title: run.exercise?.objective ?? run.scenarioName, detail: `${turns.length} approved turns`, left: startX, top: 220, mark: briefHead }),
    graphEntity({ role: 'purple', heading: 'PURPLE REVIEW', title: `${gapCount(run)} open gap${gapCount(run) === 1 ? '' : 's'}`, detail: run.kind === 'caldera'
      ? `${run.score.verifiedSourceEvents ?? 0} linked source events · ${run.score.verifiedActions ?? 0}/${run.score.planned} actions attributed` : `${run.score.testable}/${run.score.planned} turns observed`, left: purpleX, top: 416, mark: purpleHead })
  );
  for (const node of canvas.querySelectorAll('[data-index]')) node.classList.toggle('active', Number(node.dataset.index) === state.selectedTurn);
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
  const receipts = turn.red.toolCalls ?? [];
  const coverage = turn.blue.agenticCoverage ?? [];
  const findingIds = (state.currentRun.findings ?? []).filter((finding) => finding.step === turn.step);
  const graphRecommendations = (turn.purple?.recommendations ?? []).filter((item) => findingIds.some((finding) => finding.id === item.findingId));
  $('graph-detail-result').textContent = `${turnStatus(turn) === 'missing_data' ? 'Telemetry missing' : turn.detection?.status === 'not_testable' ? 'Rule not testable' : turn.detection?.status === 'not_measured' ? 'Rule not measured' : turn.detection ? 'Rule evaluated' : 'Rule not measured'} · delivery ${turn.delivery?.status ?? 'not measured'}`;
  $('graph-detail-red').textContent = `${turn.red.skill?.id ?? turn.red.actionId ?? 'Skill not recorded'}${turn.red.skill?.version ? ` · v${turn.red.skill.version}` : ''} — ${turn.red.reason ?? 'No rationale recorded'}`;
  $('graph-detail-tools').textContent = receipts.length ? receipts.map((item) => `${item.toolId} · output ${String(item.outputHash ?? '').slice(0, 16)} · record ${String(item.recordHash ?? '').slice(0, 16)} · events ${(item.eventIds ?? []).join(', ') || 'none'}`).join(' | ') : 'No tool receipt recorded';
  $('graph-detail-source').textContent = `${turn.observation?.source ?? turn.events[0]?.source ?? 'Source not recorded'} · ${turn.observation?.observedEvents ?? turn.events.length}/${turn.observation?.expectedEvents ?? turn.expectation?.expectedEvents ?? turn.events.length} events · ${turn.events.map((event) => `${event.id} [${event.cues.join(', ')}]`).join(' · ') || 'No event IDs'}`;
  $('graph-detail-rule').textContent = turn.detection?.status === 'not_testable' ? 'Not testable: telemetry missing'
    : turn.detection?.status === 'not_measured' ? turn.detection.note ?? 'No local rule was measured for this target'
      : turn.detection ? `${turn.detection.rule?.label ?? turn.detection.rule?.cue ?? 'Rule'} · matched ${turn.detection.matchedIds.length ? turn.detection.matchedIds.join(', ') : 'no event IDs'}` : 'Not measured in this saved run';
  $('graph-detail-flagged').textContent = `${turn.blue.flaggedIds.length ? turn.blue.flaggedIds.join(', ') : 'No event IDs flagged'} · ${turn.blue.reason ?? 'No rationale recorded'}`;
  $('graph-detail-hunts').textContent = coverage.length ? `${coverage.filter((item) => item.status !== 'untested').length} evidence-ready · ${coverage.filter((item) => item.status === 'untested').length} untested · ${coverage.map((item) => item.title).join(', ')}` : 'Not recorded';
  $('graph-detail-purple').textContent = `${turn.purple?.summary ?? 'No Purple review recorded'}${graphRecommendations.length ? ` · ${graphRecommendations.map((item) => `${item.fixType}: ${item.reason}`).join(' | ')}` : ''}`;
  $('graph-detail-judgment').textContent = `Blue: ${statusLabel(turnStatus(turn))}${turn.judgment.falsePositive ? ' · false positive' : ''} · alert delivery: ${turn.delivery?.status === 'not_measured' || !turn.delivery ? 'not measured' : turn.delivery.status} · response: ${turn.response?.status === 'not_measured' || !turn.response ? 'not measured' : turn.response.status}`;
  $('red-action').textContent = turn.red.label;
  $('red-reason').textContent = turn.red.reason;
  $('red-skill-record').hidden = !turn.red.skill;
  const skillTrace = $('red-tool-trace');
  skillTrace.replaceChildren();
  if (turn.red.skill) {
    skillTrace.append(make('div', 'skill-trace-title', `${turn.red.skill.id} · v${turn.red.skill.version}`));
    skillTrace.append(make('p', 'skill-trace-objective', turn.red.skill.objective));
    const procedure = make('ol', 'skill-procedure');
    for (const item of turn.red.skill.procedure ?? []) procedure.append(make('li', '', item));
    skillTrace.append(procedure);
    const calls = make('div', 'tool-receipts');
    for (const call of turn.red.toolCalls ?? []) {
      const receipt = make('div', 'tool-receipt');
      receipt.append(make('strong', '', call.toolId), make('span', '', `SHA-256 ${call.outputHash.slice(0, 12)}`));
      calls.append(receipt);
    }
    skillTrace.append(calls);
  }
  $('blue-action').textContent = turnStatus(turn) === 'missing_data' ? 'No telemetry available' : turn.blue.flaggedIds.length ? `${turn.blue.flaggedIds.length} event${turn.blue.flaggedIds.length === 1 ? '' : 's'} flagged` : 'No events flagged';
  $('detection-record').textContent = turnStatus(turn) === 'missing_data' ? 'Rule not evaluated'
    : turn.detection?.status === 'not_measured' ? 'No local rule configured for this target' : !turn.detection ? 'Rule not measured in this older run'
      : `Rule matched ${turn.detection.matchedIds.length} event${turn.detection.matchedIds.length === 1 ? '' : 's'}`;
  $('blue-reason').textContent = turnStatus(turn) === 'missing_data'
    ? state.currentRun.kind === 'caldera' ? 'No event with this run marker and per-action marker was returned from the selected agent host; attribution is unmeasured.'
      : state.currentRun.kind === 'container_lab' ? 'The container audit source produced no events.' : 'The synthetic audit source produced no events.'
    : turn.blue.reason;
  const blueCoverage = turn.blue.agenticCoverage ?? [];
  const blueCoverageCount = blueCoverage.filter((item) => item.status === 'untested').length;
  $('blue-coverage-record').hidden = state.currentRun.kind === 'caldera';
  $('blue-coverage-count').textContent = `${blueCoverageCount} untested`;
  const blueCoverageList = $('blue-coverage-list');
  blueCoverageList.replaceChildren();
  for (const item of blueCoverage) {
    const row = make('div', 'blue-coverage-item');
    row.append(make('strong', '', item.title), make('span', item.status === 'untested' ? 'coverage-status untested' : 'coverage-status', item.status.replaceAll('_', ' ')));
    row.append(make('p', '', item.reason));
    blueCoverageList.append(row);
  }
  for (const detail of document.querySelectorAll('.decision-log')) detail.open = false;
  $('telemetry-source').textContent = turn.observation?.source ?? turn.events[0]?.source ?? '';
  const list = $('event-list');
  list.replaceChildren();
  if (!turn.events.length) list.append(make('div', 'telemetry-empty', 'No events observed for this turn'));
  for (const event of turn.events) {
    const flagged = turn.blue.flaggedIds.includes(event.id);
    const alerted = turn.detection?.matchedIds.includes(event.id) ?? false;
    const isRed = event.id === turn.truth.redEventId;
    const calderaLinked = state.currentRun.kind === 'caldera' && turn.observation?.attribution === 'verified_to_caldera_link';
    const card = make('div', `event-card${flagged ? ' flagged' : ''}`);
    const meta = make('div', 'event-meta');
    meta.append(make('span', 'event-time', event.time ?? 'Time unavailable'), make('span', 'event-subject', event.subject ?? event.principalId ?? event.host ?? 'Unknown subject'));
    const main = make('div', 'event-main');
    main.append(make('strong', 'event-activity', event.activity ?? event.eventType ?? event.message ?? 'Observed event'));
    const cues = make('div', 'event-cues');
    for (const cue of event.cues) cues.append(make('span', '', cue));
    main.append(cues);
    const classification = make('div', 'event-class');
    classification.append(make('span', isRed || calderaLinked ? 'red-origin' : state.currentRun.kind === 'caldera' ? 'candidate-origin' : 'normal-origin', isRed ? 'RED' : calderaLinked ? 'RED · LINKED' : state.currentRun.kind === 'caldera' ? 'MARKER MATCH' : 'NORMAL'));
    if (flagged) classification.append(make('span', 'flagged-label', 'FLAGGED'));
    if (alerted) classification.append(make('span', 'alerted-label', 'RULE MATCH'));
    card.append(meta, main, classification);
    list.append(card);
  }
  const alertList = $('local-alert-list');
  alertList.replaceChildren();
  $('local-alerts').querySelector('h4').textContent = state.currentRun.kind === 'caldera' ? 'External SIEM / EDR alerts' : 'Local analytic alerts';
  $('local-alert-count').textContent = `${(turn.alerts ?? []).length} ALERT${(turn.alerts ?? []).length === 1 ? '' : 'S'}`;
  if (!(turn.alerts ?? []).length) alertList.append(make('div', 'telemetry-empty', state.currentRun.kind === 'caldera'
    ? 'No external alert carrying this action marker was returned' : 'No local analytic alert was generated for these records'));
  for (const alert of turn.alerts ?? []) {
    const item = make('div', 'local-alert-item');
    item.append(make('span', 'local-alert-severity', String(alert.severity ?? 'severity unavailable').toUpperCase()),
      make('strong', '', alert.title ?? alert.eventType ?? 'External alert'),
      make('span', '', [alert.analyticId ?? alert.externalId ?? alert.id ?? 'Alert reference unavailable', alert.eventId ? `event ${alert.eventId}` : null].filter(Boolean).join(' · ')));
    alertList.append(item);
  }
  $('evidence-stages').hidden = false;
  $('stage-plan').textContent = turn.expectation ? `${turn.expectation.source} · ${turn.expectation.expectedEvents} events` : 'Plan not recorded';
  $('stage-observed').textContent = state.currentRun.kind === 'caldera'
    ? `${turn.observation?.observedEvents ?? turn.events.length} marker-matched events · ${turn.observation?.attribution === 'verified_to_caldera_link' ? 'Caldera link verified' : 'attribution unmeasured'}`
    : `${turn.observation?.observedEvents ?? turn.events.length} / ${turn.expectation?.expectedEvents ?? turn.observation?.expectedEvents ?? turn.events.length} events`;
  $('stage-rule').textContent = turn.detection?.status === 'not_testable' ? 'Not testable'
    : turn.detection?.status === 'not_measured' ? 'Not measured' : turn.detection ? `${turn.detection.matchedIds.length} events` : 'Not recorded';
  $('stage-blue').textContent = turnStatus(turn) === 'missing_data' ? 'Not testable' : `${turn.blue.flaggedIds.length} flagged`;
  $('stage-delivery').textContent = turn.delivery?.status === 'not_measured' || !turn.delivery ? 'Not measured' : turn.delivery.status;
  $('stage-response').textContent = !turn.response || ['not_measured', 'not_proposed'].includes(turn.response.status) ? 'Not proposed' : turn.response.status.replaceAll('_', ' ');
  const canContain = state.currentRun.kind === 'container_lab' && turn.purple?.responseAction === 'contain_test_principal' &&
    !['contained_and_verified', 'containment_unverified'].includes(state.currentRun.response?.status);
  $('lab-response-button').hidden = !canContain;
  $('lab-response-button').disabled = state.busy;
  $('purple-review').hidden = !turn.purple;
  $('purple-summary').textContent = turn.purple?.summary ?? '';
  const recommendations = $('purple-recommendations');
  recommendations.replaceChildren();
  for (const item of turn.purple?.recommendations ?? []) recommendations.append(make('span', 'purple-recommendation', `${item.fixType.replaceAll('_', ' ')} · ${item.reason}`));
}

function renderFindingDetail(finding, run) {
  state.selectedFinding = finding;
  updateRetestControls(finding, run);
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
  const turnRecommendation = turn.purple?.recommendations?.find((item) => item.findingId === finding.id);
  const fields = [
    ['Gap', finding.title],
    ['Source', finding.source ?? 'Synthetic fixture'],
    ['Observed', `${turn.observation?.observedEvents ?? turn.events.length} / ${turn.observation?.expectedEvents ?? turn.events.length} events`],
    ['Event ID', finding.eventId ?? 'No event observed'],
    ['Cues', finding.cues.length ? finding.cues.join(' · ') : 'Unavailable'],
    ['Proposed fix', turnRecommendation?.reason ?? finding.nextAction ?? 'Review the recorded evidence.'],
    ['Owner', 'Unassigned'],
    ['Status', 'Open']
  ];
  for (const [label, value] of fields) {
    const item = make('div', 'finding-detail-item');
    item.append(make('span', '', label), make('strong', '', value));
    grid.append(item);
  }
  detail.append(head, grid);
}

function updateRetestControls(finding, run) {
  const ruleGap = finding && ['analytic_gap', 'alert_false_positive'].includes(finding.type);
  const canTune = run?.kind === 'container_lab' && ruleGap && !run.retest?.improvement?.type?.includes('contain');
  $('rule-editor').hidden = !canTune;
  if (!canTune) return;
  $('rule-cue').hidden = false;
  document.querySelector('label[for="rule-cue"]').hidden = false;
  $('rule-retest-button').disabled = !run.scope?.containerId;
  $('rule-retest-button').textContent = 'Update rule & re-run Red ↗';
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

function renderEvidenceRecord(run) {
  const container = $('evidence-record-content');
  container.replaceChildren();
  if (!run) {
    container.append(make('p', 'evidence-empty', 'The captured log snapshot and run record will appear here.'));
    return;
  }
  const provenance = run.turns?.[0]?.observation?.provenance ?? {};
  const artifact = run.evidenceArtifact ?? {};
  const fields = [
    ['Collector', provenance.collector ?? artifact.sourceKind ?? 'Unavailable'],
    [run.kind === 'caldera' ? 'Caldera target' : 'Container', run.kind === 'caldera'
      ? `${run.scope?.host ?? 'Host unavailable'} · ${run.scope?.paw ?? 'PAW unavailable'}`
      : run.scope?.containerId ?? 'Unavailable'],
    ...(run.kind === 'caldera' ? [['Operation ID', run.calderaOperation?.operationId ?? 'Unavailable']] : []),
    ['Audit events', String(artifact.eventIds?.length ?? 0)],
    ['Snapshot SHA-256', artifact.rawArtifactHash ?? 'Unavailable'],
    ['Original snapshot', artifact.rawArtifact ? 'Retained in run export' : 'Unavailable']
  ];
  const grid = make('div', 'evidence-record-grid');
  for (const [label, value] of fields) {
    const item = make('div', 'evidence-record-item');
    item.append(make('span', '', label), make('strong', '', value));
    grid.append(item);
  }
  container.append(grid);
}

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
    if (run.kind === 'container_lab') {
      const sameAction = run.retest?.sameApprovedAction === true;
      container.append(make('span', `compare-fixed${sameAction ? '' : ' changed'}`,
        sameAction ? 'SAME APPROVED RED ACTION · NEW CONTAINER LOGS' : 'RED ACTION CHANGED · NEW CONTAINER LOGS'));
      const previousHash = previous.evidenceArtifact?.rawArtifactHash;
      const currentHash = run.evidenceArtifact?.rawArtifactHash;
      if (previousHash && currentHash) {
        const snapshots = make('p', 'compare-snapshots', `Docker log SHA-256 · ${previousHash.slice(0, 12)} → ${currentHash.slice(0, 12)}`);
        snapshots.title = `Before: ${previousHash}\nAfter: ${currentHash}`;
        container.append(snapshots);
      }
      const notes = run.retest?.sharedReviewNotes ?? [];
      if (notes.length) {
        const feedback = make('details', 'compare-feedback');
        feedback.append(make('summary', '', `Shared review passed to Blue · ${notes.length}`));
        const list = make('ul');
        for (const note of notes) list.append(make('li', '', note));
        feedback.append(list);
        container.append(feedback);
      }
      if (run.improvement?.type === 'tune_local_analytic') {
        const active = run.improvement.activationStatus === 'active_after_verified_retest';
        container.append(make('p', `rule-used${active ? '' : ' rule-pending'}`, active
          ? `Rule ${run.improvement.toRule} activated after verified retest`
          : `Candidate rule kept inactive · ${run.improvement.activationReason ?? 'retest did not pass'}`));
      }
    } else if (run.kind === 'caldera') {
      const comparison = run.retest;
      container.append(make('span', 'compare-fixed', 'SAME APPROVED CALDERA PROFILE · NEW OPERATION'));
      if (comparison?.improvement) {
        container.append(make('p', 'rule-used', `Operator-recorded ${comparison.improvement.type.replaceAll('_', ' ')} change · ${comparison.improvement.reference}`),
          make('p', 'compare-snapshots', comparison.improvement.summary));
      }
      if (comparison?.before && comparison?.after) {
        const stats = make('div', 'compare-stats');
        for (const [label, key] of [['Verified source events', 'verifiedSourceEvents'], ['Blue detected actions', 'detectedActions'], ['Linked external alerts', 'externalAlerts']]) {
          const before = comparison.before[key];
          const after = comparison.after[key];
          const item = make('div');
          item.append(make('span', '', label), make('strong', '', after == null ? '—' : String(after)),
            make('em', '', `${before == null ? '—' : before} → ${after == null ? '—' : after} · action-marker evidence`));
          stats.append(item);
        }
        container.append(stats);
        if (comparison.comparison) {
          container.append(make('p', 'compare-snapshots', `Retest result: ${comparison.comparison.outcome.replaceAll('_', ' ')}. ${comparison.comparison.conclusion}`));
          const actionResults = make('div', 'compare-actions');
          for (const action of comparison.comparison.actions ?? []) {
            actionResults.append(make('p', '', `${action.actionLabel ?? action.abilityId} · ${action.status.replaceAll('_', ' ')}`));
          }
          container.append(actionResults);
        }
      }
      if (comparison?.sharedReviewNotes?.length) {
        const feedback = make('details', 'compare-feedback');
        feedback.append(make('summary', '', `Prior Blue/Purple review shared · ${comparison.sharedReviewNotes.length}`));
        const list = make('ul');
        for (const note of comparison.sharedReviewNotes) list.append(make('li', '', note));
        feedback.append(list);
        container.append(feedback);
      }
      return;
    } else {
      const sameInputs = JSON.stringify(previous.redPlan) === JSON.stringify(run.redPlan) &&
        JSON.stringify(previous.turns.map((turn) => turn.events)) === JSON.stringify(run.turns.map((turn) => turn.events));
      container.append(make('span', `compare-fixed${sameInputs ? '' : ' changed'}`, sameInputs ? 'FIXED RED PLAN + TELEMETRY' : 'INPUTS DIFFER'));
      if (run.detectionRule) container.append(make('p', 'rule-used', `Rule added: ${run.detectionRule.cue}`));
    }
    const stats = make('div', 'compare-stats');
    for (const [title, oldValue, newValue] of [
      ['Visible', previous.score.testable ?? 4, run.score.testable ?? 4],
      ['Rule matches', previous.score.ruleMatches ?? previous.score.alerts ?? null, run.score.ruleMatches ?? run.score.alerts ?? null],
      ['Rule noise', previous.score.ruleNoise ?? previous.score.alertFalsePositives ?? null, run.score.ruleNoise ?? run.score.alertFalsePositives ?? null],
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
        make('span', '', turnStatus(previous.turns[index]) === 'missing_data' ? 'No data' : !previous.turns[index].detection ? 'Not measured' : previous.turns[index].detection.matchedIds.includes(previous.turns[index].truth.redEventId) ? 'Rule matched' : 'Rule missed'),
        make('span', '', turnStatus(turn) === 'missing_data' ? 'No data' : !turn.detection ? 'Not measured' : turn.detection.matchedIds.includes(turn.truth.redEventId) ? 'Rule matched' : 'Rule missed'));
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
      make('span', 'history-detection', (run.score?.ruleMatches ?? run.score?.alerts) == null ? 'Rule not measured' : `${run.score.ruleMatches ?? run.score.alerts}/${run.score.testable ?? 4} matched`),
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
  if (state.currentRun?.id !== run.id) {
    $('caldera-change-reference').value = '';
    $('caldera-change-summary').value = '';
    $('caldera-change-confirmed').checked = false;
  }
  state.currentRun = run;
  renderPlan(run.plan ?? null);
  $('execution-target').value = run.kind === 'caldera' ? 'caldera' : 'container_lab';
  updateExecutionTargetUi();
  $('caldera-refresh-button').hidden = run.kind !== 'caldera' || run.status !== 'pending';
  $('caldera-improvement').hidden = run.kind !== 'caldera' || run.status !== 'complete';
  $('page-title').textContent = run.scenarioName;
  $('run-identifier').textContent = run.id.slice(0, 8).toUpperCase();
  $('event-count').textContent = `${run.turns.reduce((total, turn) => total + turn.events.length, 0)} EVENTS`;
  $('finding-count').textContent = `${run.findings.length} FINDING${run.findings.length === 1 ? '' : 'S'}`;
  $('graph-detail').hidden = false;
  $('page-status-text').textContent = run.status === 'pending' ? 'Pending' : run.score.outcome === 'incomplete' ? 'Incomplete' : 'Complete';
  $('page-status').classList.toggle('incomplete', run.score.outcome === 'incomplete');
  $('page-status').classList.toggle('pending', run.status === 'pending');
  const example = state.scenarios.find((item) => item.id === run.scenarioId);
  $('objective').value = run.exercise?.objective ?? run.objective ?? example?.objective ?? run.scenarioName;
  $('environment').value = run.exercise?.environment ?? run.environment ?? `${example?.subtitle ?? 'Synthetic exercise.'} Synthetic source: ${example?.source ?? 'Audit events'}.`;
  $('seed').value = run.seed ?? '';
  if (['openai', 'ollama'].includes(run.provider)) $('provider').value = run.provider;
  $('provider').syncControl?.();
  const configuredModel = run.agentModels?.blue ?? run.agentModels?.red ?? run.model;
  if (configuredModel) $('model').value = configuredModel;
  updateModelField();
  $('red-score-label').textContent = run.kind === 'caldera' ? 'VERIFIED ACTIONS' : 'TELEMETRY VISIBLE';
  $('red-score').textContent = run.kind === 'caldera' ? `${run.score.verifiedActions ?? run.score.testable ?? 0}/${run.score.planned}` : `${run.score.testable}/${run.score.planned}`;
  $('blue-score').textContent = run.kind === 'caldera' ? String(run.score.externalAlerts ?? 0)
    : (run.score.ruleMatches ?? run.score.alerts) == null ? '—' : `${run.score.ruleMatches ?? run.score.alerts}/${run.score.testable}`;
  $('blue-score-label').textContent = run.kind === 'caldera' ? 'EXTERNAL ALERTS' : 'RULE MATCHES';
  $('outcome').textContent = String(gapCount(run));
  $('rule-editor').hidden = true;
  const ruleCue = $('rule-cue');
  const cues = [...new Set(run.turns.flatMap((turn) => turn.events.flatMap((event) => event.cues)))].filter((cue) => cue !== 'routine task').sort();
  ruleCue.replaceChildren(make('option', '', 'Choose a cue'));
  ruleCue.firstChild.value = '';
  for (const cue of cues) { const option = make('option', '', cue); option.value = cue; ruleCue.append(option); }
  ruleCue.value = run.detectionRule?.cue ?? '';
  const hasTurns = run.turns.length > 0;
  $('arena-empty').hidden = hasTurns;
  $('arena-grid').hidden = !hasTurns;
  $('turn-nav').hidden = !hasTurns;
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
  if (hasTurns) renderTurn(0);
  renderFindings(run);
  renderEvidenceRecord(run);
  void renderComparison(run);
  if (run.status === 'pending') setNotice(run.failure?.message ?? 'Caldera operation is pending review. Refresh the saved operation to continue.');
  else if (run.kind === 'caldera') setNotice(`Review complete · ${run.score.verifiedActions ?? 0}/${run.score.planned} actions attributed · ${run.score.linkedExternalAlerts ?? 0} linked alerts · ${gapCount(run)} open gaps`, 'success');
  else setNotice(`Review complete · ${run.score.testable}/${run.score.planned} visible · ${run.score.ruleMatches ?? run.score.alerts ?? '—'} rule matches · ${gapCount(run)} open gaps`, 'success');
}

async function refreshRuns() {
  state.runs = (await api('/api/runs')).runs;
  renderHistory();
  const select = $('adaptive-run');
  const previous = select.value;
  select.replaceChildren(new Option('New plan', ''));
  for (const run of state.runs.filter((item) => ['container_lab', 'caldera'].includes(item.kind) && item.status === 'complete')) {
    const label = `${run.kind === 'caldera' ? 'Caldera · ' : ''}${String(run.scenarioName ?? 'Lab run').slice(0, 70)} · ${new Date(run.createdAt).toLocaleString('en-US')}`;
    select.append(new Option(label, run.id));
  }
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

async function refreshTelemetryStatus() {
  const status = await api('/api/telemetry/status');
  $('telemetry-config-status').textContent = status.status === 'configured' ? `${status.provider} · ready` : 'Not connected';
  if (status.status === 'configured') {
    $('telemetry-provider').value = status.provider;
    $('telemetry-endpoint').value = status.endpoint ?? status.endpointOrigin ?? '';
    $('telemetry-event-index').value = status.eventIndex ?? $('telemetry-event-index').value;
    $('telemetry-alert-index').value = status.alertIndex ?? $('telemetry-alert-index').value;
    $('telemetry-event-field').value = status.eventCorrelationField ?? $('telemetry-event-field').value;
    $('telemetry-alert-field').value = status.alertCorrelationField ?? $('telemetry-alert-field').value;
    $('telemetry-event-action-field').value = status.eventActionField ?? $('telemetry-event-action-field').value;
    $('telemetry-alert-action-field').value = status.alertActionField ?? $('telemetry-alert-action-field').value;
    $('telemetry-correlation-mode').value = status.correlationMode ?? 'run_id';
    $('telemetry-consent').checked = status.modelDataApproved === true;
  }
  return status;
}

async function configureTelemetryFromForm() {
  const provider = $('telemetry-provider').value;
  const status = await api('/api/telemetry/status');
  if (provider === 'none') {
    if (status.status === 'configured') await api('/api/telemetry/disconnect', { method: 'POST', body: '{}' });
    $('telemetry-config-status').textContent = 'Not connected';
    return { status: 'not_configured' };
  }
  const token = $('telemetry-token').value.trim();
  const endpoint = $('telemetry-endpoint').value.trim();
  if (!token && status.status === 'configured' && status.provider === provider &&
      endpoint === (status.endpoint ?? status.endpointOrigin) && $('telemetry-event-index').value.trim() === status.eventIndex &&
      $('telemetry-alert-index').value.trim() === status.alertIndex && $('telemetry-event-field').value.trim() === status.eventCorrelationField &&
      $('telemetry-alert-field').value.trim() === status.alertCorrelationField &&
      $('telemetry-event-action-field').value.trim() === status.eventActionField &&
      $('telemetry-alert-action-field').value.trim() === status.alertActionField && $('telemetry-correlation-mode').value === status.correlationMode &&
      $('telemetry-consent').checked && status.modelDataApproved === true) return status;
  const configured = await api('/api/telemetry/configure', { method: 'POST', body: JSON.stringify({
    provider, endpoint, token,
    eventIndex: $('telemetry-event-index').value.trim(), alertIndex: $('telemetry-alert-index').value.trim(),
    eventCorrelationField: $('telemetry-event-field').value.trim(), alertCorrelationField: $('telemetry-alert-field').value.trim(),
    eventActionField: $('telemetry-event-action-field').value.trim(), alertActionField: $('telemetry-alert-action-field').value.trim(),
    correlationMode: $('telemetry-correlation-mode').value, modelDataApproved: $('telemetry-consent').checked
  }) });
  $('telemetry-token').value = '';
  $('telemetry-config-status').textContent = `${configured.provider} · ready`;
  return configured;
}

function updateExecutionTargetUi() {
  const calderaTarget = $('execution-target').value === 'caldera';
  $('target-mode-tag').textContent = calderaTarget ? 'MITRE CALDERA · OPERATOR-APPROVED' : 'ISOLATED CONTAINER LAB';
  $('scope-confirmation-copy').textContent = calderaTarget
    ? 'I am authorized to run the reviewed ordered profile on this selected Caldera-enrolled host.'
    : 'I authorize the reviewed action only inside the disposable VioletLoop container lab.';
  $('caldera-target-note').hidden = !calderaTarget;
  if (calderaTarget && state.calderaStatus.status !== 'connected') $('caldera-config').open = true;
  $('lab-status-text').textContent = calderaTarget
    ? state.calderaStatus.status === 'connected' ? 'CALDERA CONNECTED' : 'CALDERA NOT CONNECTED'
    : state.labStatus.status === 'ready' ? 'CONTAINER LAB READY' : 'CONTAINER LAB STOPPED';
  $('lab-status').classList.toggle('ready', calderaTarget ? state.calderaStatus.status === 'connected' : state.labStatus.status === 'ready');
  $('lab-status').classList.toggle('stopped', calderaTarget ? state.calderaStatus.status !== 'connected' : state.labStatus.status !== 'ready');
  $('lab-start-button').hidden = calderaTarget || state.labStatus.status === 'ready';
  $('lab-reset-button').hidden = calderaTarget || state.labStatus.status !== 'ready';
  $('lab-stop-button').hidden = calderaTarget || state.labStatus.status !== 'ready';
  const elastic = $('telemetry-provider').value === 'elastic';
  $('telemetry-correlation-mode').disabled = calderaTarget;
  $('telemetry-correlation-mode').syncControl?.();
  if (calderaTarget) {
    $('telemetry-correlation-mode').value = 'action_marker';
    if (['runId', 'host', 'host.name'].includes($('telemetry-event-field').value)) $('telemetry-event-field').value = elastic ? 'process.command_line' : 'process_command_line';
    if (['runId', 'host', 'host.name'].includes($('telemetry-event-action-field').value)) $('telemetry-event-action-field').value = elastic ? 'process.command_line' : 'process_command_line';
    if (['runId', 'host', 'host.name', 'kibana.alert.original_event.runId'].includes($('telemetry-alert-field').value)) {
      $('telemetry-alert-field').value = elastic ? 'kibana.alert.original_event.process.command_line' : 'process_command_line';
    }
    if (['runId', 'action_id', 'kibana.alert.original_event.action_id'].includes($('telemetry-alert-action-field').value)) {
      $('telemetry-alert-action-field').value = elastic ? 'kibana.alert.original_event.process.command_line' : 'process_command_line';
    }
  } else {
    $('telemetry-correlation-mode').value = 'run_id';
    if (['process.command_line', 'process_command_line', 'host', 'host.name'].includes($('telemetry-event-field').value)) $('telemetry-event-field').value = 'runId';
    if (['process.command_line', 'process_command_line', 'host', 'host.name'].includes($('telemetry-event-action-field').value)) $('telemetry-event-action-field').value = elastic ? 'labels.violetloop.action_id' : 'action_id';
    if (['process.command_line', 'process_command_line', 'host', 'host.name'].includes($('telemetry-alert-field').value)) $('telemetry-alert-field').value = elastic ? 'kibana.alert.original_event.runId' : 'runId';
    if (['process.command_line', 'process_command_line', 'kibana.alert.original_event.process.command_line'].includes($('telemetry-alert-action-field').value)) $('telemetry-alert-action-field').value = elastic ? 'kibana.alert.original_event.action_id' : 'action_id';
  }
  updateRunButton();
}

function renderCalderaInventory(inventory) {
  state.calderaInventory = inventory;
  const agentSelect = $('caldera-agent');
  const priorAgent = agentSelect.value || state.calderaStatus.scopedTarget?.paw || '';
  agentSelect.replaceChildren(new Option(inventory.agents.length ? 'Choose an agent' : 'No agents found', ''));
  for (const agent of inventory.agents) {
    const suffix = agent.eligible ? `${agent.host} · ${agent.platform} · ${agent.group}` : `${agent.host} · ${agent.status || 'inactive'} · ${agent.trusted ? 'trusted' : 'untrusted'}`;
    const option = new Option(`${agent.paw} · ${suffix}`, agent.paw);
    option.disabled = !agent.eligible;
    agentSelect.append(option);
  }
  if ([...agentSelect.options].some((option) => option.value === priorAgent && !option.disabled)) agentSelect.value = priorAgent;
  renderCalderaProfiles();
}

function renderCalderaProfiles() {
  const host = $('caldera-profiles');
  host.replaceChildren();
  const paw = $('caldera-agent').value;
  const agent = state.calderaInventory?.agents.find((item) => item.paw === paw);
  $('caldera-agent-summary').hidden = !agent;
  $('caldera-agent-summary').textContent = agent
    ? `${agent.host} · ${agent.username} · ${agent.platform} · group ${agent.group} · last seen ${agent.lastSeen ?? 'unknown'} · ${agent.trusted ? 'trusted' : 'untrusted'} · ${agent.status}`
    : '';
  const profiles = (state.calderaInventory?.profiles ?? []).filter((profile) => profile.executors.some((executor) => executor.paw === paw));
  if (!profiles.length) { host.append(make('div', 'telemetry-empty', agent ? 'No marker-enabled, reviewable action sequence supports this host.' : 'Choose an eligible Caldera-enrolled host.')); return; }
  for (const profile of profiles) {
    const item = profile.executors.find((executor) => executor.paw === paw);
    const row = make('div', 'caldera-profile-row');
    const label = make('label', 'caldera-profile');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox'; checkbox.value = profile.id; checkbox.dataset.profile = 'true';
    checkbox.checked = state.calderaStatus.approvedProfiles?.some((approved) => approved.id === profile.id) === true &&
      state.calderaStatus.scopedTarget?.paw === paw;
    const text = make('span', 'caldera-profile-copy');
    text.append(make('strong', '', `${profile.name} · ${item.actions.length} ordered actions`),
      make('span', '', item.actions.map((action) => `${action.techniqueId ?? ''} ${action.abilityName}`.trim()).join(' → ')));
    const disclosures = item.actions.map((action, index) => {
      const disclosure = document.createElement('details');
      disclosure.className = 'caldera-command-review';
      const summary = document.createElement('summary');
      summary.textContent = `Action ${index + 1} · ${action.abilityName} · ${action.abilityId}`;
      const definition = make('span', 'caldera-definition-hash', `Profile execution SHA-256 · ${item.fingerprint ?? 'Unavailable'} · ${action.language ?? 'language unspecified'} · timeout ${action.timeout ?? 'default'}`);
      const command = document.createElement('pre');
      command.textContent = action.command ?? 'Command unavailable';
      const info = make('pre', 'caldera-additional-info', typeof action.additionalInfo === 'string' ? action.additionalInfo : JSON.stringify(action.additionalInfo ?? {}, null, 2));
      disclosure.append(summary, definition, command, info);
      return disclosure;
    });
    label.append(checkbox, text);
    row.append(label, ...disclosures);
    host.append(row);
  }
}

async function refreshCalderaStatus() {
  state.calderaStatus = await api('/api/caldera/status');
  $('caldera-config-status').textContent = state.calderaStatus.status === 'connected' ? 'Connected' : 'Not connected';
  if (state.calderaStatus.status === 'connected') {
    $('caldera-endpoint').value = state.calderaStatus.endpoint ?? state.calderaStatus.endpointOrigin ?? '';
    state.calderaInventory = await api('/api/caldera/inventory');
    renderCalderaInventory(state.calderaInventory);
    state.calderaScope = state.calderaStatus.scopedTarget ? state.calderaStatus : null;
  }
  updateExecutionTargetUi();
  return state.calderaStatus;
}

async function connectCaldera() {
  if (state.busy) return;
  setBusy(true);
  try {
    const result = await api('/api/caldera/connect', { method: 'POST', body: JSON.stringify({
      endpoint: $('caldera-endpoint').value.trim(), token: $('caldera-token').value.trim()
    }) });
    $('caldera-token').value = '';
    state.calderaScope = null;
    $('caldera-scope-consent').checked = false;
    $('caldera-group-consent').checked = false;
    state.calderaStatus = result;
    renderCalderaInventory(result);
    $('caldera-config-status').textContent = 'Connected · inventory loaded';
    invalidatePlan();
    setNotice(`Caldera connected · ${result.agents.length} registered agents · ${result.profiles.length} reviewable ordered profiles`, 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function approveCalderaScope() {
  if (state.busy) return;
  const profileIds = [...document.querySelectorAll('[data-profile]:checked')].map((input) => input.value);
  if (!$('caldera-scope-consent').checked) { setNotice('Review and approve the selected profile commands first.', 'error'); return; }
  if (!$('caldera-group-consent').checked) { setNotice('Confirm that this Caldera group is reserved for one test agent during the operation.', 'error'); return; }
  setBusy(true);
  try {
    const result = await api('/api/caldera/scope', { method: 'POST', body: JSON.stringify({
      paw: $('caldera-agent').value, adversaryIds: profileIds, confirmed: true, groupExclusivityConfirmed: true
    }) });
    state.calderaScope = result;
    state.calderaStatus = result;
    $('caldera-config-status').textContent = `${result.target.host} · ${result.profiles.length} profiles approved`;
    $('scope-confirmed').checked = false;
    invalidatePlan();
  setNotice(`Approved ${result.profiles.length} sequence${result.profiles.length === 1 ? '' : 's'} for ${result.target.host}.`, 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); updateExecutionTargetUi(); }
}

async function testTelemetryConnector() {
  if (state.busy) return;
  setBusy(true);
  try {
    await configureTelemetryFromForm();
    const result = await api('/api/telemetry/test', { method: 'POST', body: '{}' });
    $('telemetry-config-status').textContent = `${result.provider} · reachable`;
    setNotice(`${result.provider} read-only connector responded.`, 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function refreshCalderaRun() {
  const run = state.currentRun;
  if (!run || run.kind !== 'caldera' || run.status !== 'pending' || state.busy) return;
  setBusy(true);
  setNotice('Checking the existing Caldera operation and collecting its result…');
  try {
    const result = await api(`/api/caldera/runs/${run.id}/refresh`, { method: 'POST', body: '{}' });
    await refreshRuns();
    renderRun(result.run);
    setNotice(result.run.status === 'pending' ? result.run.failure?.message ?? 'The same Caldera operation is still running. Refresh again when it finishes.'
      : 'Caldera operation reviewed against external SIEM/EDR evidence.', result.run.status === 'pending' ? '' : 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function recordCalderaChangeAndRetest() {
  const run = state.currentRun;
  if (!run || run.kind !== 'caldera' || run.status !== 'complete' || state.busy) return;
  const reference = $('caldera-change-reference').value.trim();
  const summary = $('caldera-change-summary').value.trim();
  if (reference.length < 2 || summary.length < 20) {
    setNotice('Enter the changed rule reference and describe what you applied.', 'error');
    return;
  }
  if (!$('caldera-change-confirmed').checked) {
    setNotice('Confirm that the change is already saved in the external system before rerunning Red.', 'error');
    return;
  }
  setBusy(true);
  setNotice('Recording your rule-change attestation, then rerunning the same ordered Caldera profile…');
  try {
    const { run: retestRun } = await api(`/api/caldera/runs/${run.id}/retest`, { method: 'POST', body: JSON.stringify({
      changeType: $('caldera-change-type').value, reference, summary, confirmed: true
    }) });
    $('caldera-change-reference').value = '';
    $('caldera-change-summary').value = '';
    $('caldera-change-confirmed').checked = false;
    await refreshRuns();
    renderRun(retestRun);
    setView('execution');
    setNotice(retestRun.status === 'pending' ? retestRun.failure?.message ?? 'The same Caldera operation is still running.'
      : `Retest complete · same ordered Red profile · ${retestRun.score.verifiedActions ?? 0}/${retestRun.score.planned} actions attributed · ${retestRun.retest?.comparison?.outcome?.replaceAll('_', ' ') ?? 'comparison unmeasured'}`,
    retestRun.status === 'pending' ? '' : 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function refreshLabStatus() {
  try { state.labStatus = await api('/api/lab/status'); }
  catch { state.labStatus = { status: 'stopped' }; }
  const ready = state.labStatus.status === 'ready';
  $('lab-status').classList.toggle('ready', ready);
  $('lab-status').classList.toggle('stopped', !ready);
  $('lab-status-text').textContent = ready ? 'CONTAINER LAB READY' : 'CONTAINER LAB STOPPED';
  $('lab-start-button').hidden = ready;
  $('lab-reset-button').hidden = !ready;
  $('lab-stop-button').hidden = !ready;
  $('lab-start-button').disabled = state.busy;
  $('lab-reset-button').disabled = state.busy;
  $('lab-stop-button').disabled = state.busy;
  updateExecutionTargetUi();
}

async function manageLab(path, successMessage, body = {}) {
  if (state.busy) return;
  setBusy(true);
  setNotice('Updating the disposable container lab…');
  try {
    await api(path, { method: 'POST', body: JSON.stringify(body) });
    await refreshLabStatus();
    setNotice(successMessage, 'success');
    invalidatePlan();
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function applyLabResponse() {
  const current = state.currentRun;
  if (!current || current.kind !== 'container_lab' || state.busy) return;
  if (!window.confirm('Disable the seeded Red test user in the disposable lab, then run Red again to verify that access is blocked?')) return;
  setBusy(true);
  setNotice('Applying the Purple-approved response, then running Red and Blue again…');
  try {
    const { run } = await api(`/api/lab/runs/${current.id}/improve-and-retest`, {
      method: 'POST', body: JSON.stringify({ responseAction: 'contain_test_principal', confirmed: true })
    });
    await refreshRuns();
    renderRun(run);
    setView('execution');
    setNotice(`Response and actual Red retest ${run.response.status.replaceAll('_', ' ')} · new evidence saved`, 'success');
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function createRun(event) {
  event.preventDefault();
  if (state.busy) return;
  const model = $('model').value.trim();
  const objective = $('objective').value.trim().replace(/\s+/g, ' ');
  const environment = $('environment').value.trim().replace(/\s+/g, ' ');
  const target = $('execution-target').value;
  if (!$('scope-confirmed').checked) { setNotice(target === 'caldera' ? 'Confirm that the reviewed action is authorized for the selected Caldera agent.' : 'Confirm the approved action is limited to the disposable container lab.', 'error'); return; }
  if (state.plan && (state.plan.objective !== $('objective').value.trim().replace(/\s+/g, ' ') ||
      state.plan.environment !== $('environment').value.trim().replace(/\s+/g, ' ') ||
      state.plan.provider !== $('provider').value || state.plan.model !== model ||
      state.plan.kind !== (target === 'caldera' ? 'caldera' : 'container_lab') ||
      state.plan.adaptedFromRunId !== ($('adaptive-run').value || null) ||
      (state.plan.kind === 'container_lab' && state.plan.scope?.instanceId !== state.labStatus.instanceId))) {
    invalidatePlan();
  }
  setBusy(true);
  try {
    await configureTelemetryFromForm();
    if (!state.plan) {
      setNotice('Preparing exercise plan…');
      const planPath = target === 'caldera' ? '/api/caldera/plans' : '/api/lab/plans';
      const { plan } = await api(planPath, { method: 'POST', body: JSON.stringify({
        objective, environment, provider: $('provider').value, model, scopeConfirmed: true,
        previousRunId: $('adaptive-run').value || null
      }) });
      renderPlan(plan);
      setNotice(target === 'caldera' ? 'Review the registered Caldera agent, each ordered command, and marker-aware SIEM evidence scope.' : 'Review the one approved lab behavior and its expected audit evidence.', 'success');
      $('plan-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      setNotice(target === 'caldera' ? 'Starting the approved ordered Caldera sequence…' : 'Running the reviewed behavior inside the disposable lab…');
      const endpoint = state.plan.kind === 'caldera' ? '/api/caldera/runs' : state.plan.kind === 'container_lab' ? '/api/lab/runs' : '/api/runs';
      const payload = state.plan.kind === 'caldera'
        ? { planId: state.plan.id, provider: $('provider').value, model, confirmed: true }
        : state.plan.kind === 'container_lab'
          ? { planId: state.plan.id, provider: $('provider').value, model, scopeConfirmed: true }
          : { scenarioId: 'custom', planId: state.plan.id, seed: Number($('seed').value), provider: $('provider').value, model };
      const { run } = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      await refreshRuns();
      renderRun(run);
      setView('execution');
    }
  } catch (error) { setNotice(error.message, 'error'); }
  finally { setBusy(false); }
}

async function retest() {
  const current = state.currentRun;
  if (!current || state.busy) return;
  const finding = state.selectedFinding;
  if (!finding) { setNotice('Select a gap to retest.', 'error'); return; }
  if (finding.type === 'missing_data') { setNotice('Missing telemetry needs a new observation after restoring the source.', 'error'); return; }
  const ruleGap = finding.type === 'analytic_gap' || finding.type === 'alert_false_positive';
  if (current.kind === 'container_lab' && !ruleGap) {
    setNotice('This finding needs a new Red observation; fixed-evidence rule replay cannot change Blue’s decision.', 'error');
    return;
  }
  const cue = $('rule-cue').value;
  if (ruleGap && !cue) { setNotice('Choose an observed cue before replaying the rule.', 'error'); setView('findings'); return; }
  if (current.kind === 'container_lab' && !$('scope-confirmed').checked) {
    setNotice('Confirm the local lab scope before changing the rule and running Red again.', 'error');
    setView('findings'); return;
  }
  setBusy(true);
  if (current.kind === 'container_lab' && !window.confirm('Update the local detection rule and run the same Red behavior again inside the disposable lab?')) {
    setBusy(false);
    return;
  }
  setNotice('Updating the analytic, then running Red and Blue again…');
  try {
    const containerLab = current.kind === 'container_lab';
    const endpoint = containerLab ? `/api/lab/runs/${current.id}/improve-and-retest` : `/api/runs/${current.id}/retest`;
    const payload = containerLab ? { cue, confirmed: true } : {
      provider: $('provider').value, model: $('model').value.trim(), ...(ruleGap ? { detectionRule: { kind: 'cue', cue } } : {})
    };
    const { run } = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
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
  renderEvidenceRecord(null);
  renderComparison(null);
  requestAnimationFrame(updateGraphControls);
  window.addEventListener('resize', () => {
    if (state.currentRun) renderGraph(state.currentRun);
    updateGraphControls();
  });
  $('graph-prev').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: -260, behavior: 'smooth' }));
  $('graph-next').addEventListener('click', () => document.querySelector('.graph-scroll').scrollBy({ left: 260, behavior: 'smooth' }));
  for (const link of document.querySelectorAll('[data-view-link]')) {
    link.addEventListener('click', (event) => { event.preventDefault(); setView(link.dataset.viewLink); });
  }
  window.addEventListener('hashchange', () => setView(location.hash.slice(1), false));
  $('run-form').addEventListener('submit', createRun);
  $('telemetry-test').addEventListener('click', testTelemetryConnector);
  $('execution-target').addEventListener('change', () => {
    updateExecutionTargetUi();
    $('scope-confirmed').checked = false;
    invalidatePlan();
  });
  $('caldera-connect').addEventListener('click', connectCaldera);
  $('caldera-approve-scope').addEventListener('click', approveCalderaScope);
  $('caldera-refresh-button').addEventListener('click', refreshCalderaRun);
  $('caldera-improve-retest-button').addEventListener('click', recordCalderaChangeAndRetest);
  $('caldera-agent').addEventListener('change', () => {
    const selectedPaw = $('caldera-agent').value;
    if (state.calderaScope?.scopedTarget?.paw !== selectedPaw) {
      state.calderaScope = null;
      state.calderaStatus.scopedTarget = null;
      state.calderaStatus.approvedProfiles = [];
      $('caldera-scope-consent').checked = false;
      $('caldera-group-consent').checked = false;
      $('caldera-config-status').textContent = 'Review profiles for selected agent';
    }
    renderCalderaProfiles();
    invalidatePlan();
    updateRunButton();
  });
  $('caldera-profiles').addEventListener('change', (event) => {
    if (!event.target.matches('[data-profile]')) return;
    state.calderaScope = null;
    state.calderaStatus.scopedTarget = null;
    state.calderaStatus.approvedProfiles = [];
    $('caldera-scope-consent').checked = false;
    $('caldera-config-status').textContent = 'Review and approve selected profiles';
    invalidatePlan();
    updateRunButton();
  });
  $('caldera-disconnect').addEventListener('click', async () => {
    if (state.busy) return;
    try {
      state.calderaStatus = await api('/api/caldera/disconnect', { method: 'POST', body: '{}' });
      state.calderaScope = null;
      state.calderaInventory = null;
      $('caldera-token').value = '';
      $('caldera-scope-consent').checked = false;
      $('caldera-group-consent').checked = false;
      $('caldera-agent').replaceChildren(new Option('Connect Caldera first', ''));
      $('caldera-profiles').replaceChildren(make('div', 'telemetry-empty', 'Connect Caldera to review eligible profiles.'));
      $('caldera-config-status').textContent = 'Not connected';
      invalidatePlan();
      updateExecutionTargetUi();
      setNotice('Caldera connection removed from memory.', 'success');
    } catch (error) { setNotice(error.message, 'error'); }
  });
  $('telemetry-disconnect').addEventListener('click', async () => {
    if (state.busy) return;
    try {
      await api('/api/telemetry/disconnect', { method: 'POST', body: '{}' });
      $('telemetry-provider').value = 'none';
      $('telemetry-token').value = '';
      $('telemetry-config-status').textContent = 'Not connected';
      invalidatePlan();
      setNotice('External telemetry connector disconnected.', 'success');
    } catch (error) { setNotice(error.message, 'error'); }
  });
  $('lab-start-button').addEventListener('click', () => manageLab('/api/lab/start', 'Disposable container lab is ready.'));
  $('lab-stop-button').addEventListener('click', () => manageLab('/api/lab/stop', 'Disposable container lab stopped.'));
  $('lab-reset-button').addEventListener('click', () => {
      if (window.confirm('Restore the seeded Red user and rotate the disposable lab instance? Existing Docker logs remain stored, but new exercises will use the new instance ID.')) {
      manageLab('/api/lab/reset', 'Disposable lab reset; the old scope and plan are no longer valid.', { confirmed: true });
    }
  });
  $('lab-response-button').addEventListener('click', applyLabResponse);
  for (const id of ['objective', 'environment', 'model']) $(id).addEventListener('input', invalidatePlan);
  $('adaptive-run').addEventListener('change', invalidatePlan);
  for (const id of ['telemetry-provider', 'telemetry-endpoint', 'telemetry-event-index', 'telemetry-alert-index',
    'telemetry-event-field', 'telemetry-alert-field', 'telemetry-event-action-field', 'telemetry-alert-action-field',
    'telemetry-correlation-mode', 'telemetry-consent']) {
    $(id).addEventListener('change', invalidatePlan);
  }
  $('provider').addEventListener('change', () => {
    $('model').value = $('provider').value === 'openai' ? 'gpt-6.1-sol' : 'llama3.2';
    invalidatePlan();
    updateModelField();
  });
  $('new-exercise').addEventListener('click', () => {
    clearRunView();
    $('objective').value = '';
    $('environment').value = '';
    $('scope-confirmed').checked = false;
    setView('execution');
    $('setup-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('rule-retest-button').addEventListener('click', retest);
  $('download-button').addEventListener('click', download);
  try {
    const [{ scenarios }, { runs }] = await Promise.all([api('/api/scenarios'), api('/api/runs')]);
    state.scenarios = scenarios;
    state.runs = runs;
    await refreshRuns();
    enhanceSelect('provider');
    await refreshTelemetryStatus();
    await refreshCalderaStatus();
    await refreshLabStatus();
    updateModelField();
    updateRunButton();
    renderHistory();
    const latestRun = runs.find((item) => ['container_lab', 'caldera'].includes(item.kind));
    if (latestRun) {
      const { run } = await api(`/api/runs/${latestRun.id}`);
      renderRun(run);
    }
  } catch (error) { setNotice(error.message, 'error'); }
}

init();
