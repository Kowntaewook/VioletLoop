<div align="center">
  <img src="public/mark.svg" width="64" alt="VioletLoop mark">
  <h1>VioletLoop</h1>
  <p><strong>Red and Blue. One evidence trail.</strong></p>
  <p>A local prototype for collaborative detection validation.</p>
  <p>
    <a href="#screenshots">Screenshots</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#exercise-loop">Exercise loop</a> ·
    <a href="#validation">Validation</a>
  </p>
</div>

Write an objective and describe a fictional environment. VioletLoop chooses abstract behaviors from a small local library. Red selects behaviors, a synthetic source emits events, a baseline rule evaluates them, and Blue reviews only the visible events. The joint review separates missing telemetry, rule gaps, rule noise, and Blue review gaps. You can add one observed cue to the rule and replay the exact same behavior and events to see whether it closes a gap or creates noise.

**Local and synthetic by design.** VioletLoop does not connect to hosts, networks, or a SIEM, and it does not execute security actions against a target.

## Screenshots

These screens were captured from a brief-driven Baseline demo run with synthetic data. The retest uses the same recorded events and an explicit rule change.

### Run and inspect events

[![VioletLoop Execution view showing a Red action, synthetic events, rule alerts, Blue review, and graph](docs/images/execution.png)](docs/images/execution.png)

| Explore the decision chain | Inspect and retest a gap |
| --- | --- |
| [![Exploration graph with connected Red and Blue turns](docs/images/graph.png)](docs/images/graph.png) | [![Findings view showing an analytic gap and its synthetic evidence](docs/images/findings.png)](docs/images/findings.png) |

[![Detection retest showing the same events before and after an explicit rule change](docs/images/retest.png)](docs/images/retest.png)

## Quick start

Requires **Node.js 22+**. There are no package dependencies to install.

```bash
git clone https://github.com/Kowntaewook/VioletLoop.git
cd VioletLoop
npm start
```

When `npm start` prints the local URL, open `http://127.0.0.1:4173` in your browser. This address points to **your own computer**, not a hosted demo. It works only while the command is running; press `Ctrl+C` in the terminal to stop the server.

Enter an **Objective** and **Environment**, then press **Start simulation**. The example briefs in the sidebar fill these fields; every run uses the current text. The default Baseline demo agents are deterministic and work without a model.

The current synthetic action library covers fictional identity, endpoint, cloud, and SaaS environments. An unsupported brief returns a clear error instead of substituting unrelated actions.

### Use a local model

Start [Ollama](https://ollama.com/) with a model installed, select **Ollama AI** for Red, Blue, or both, and enter that model's name. VioletLoop calls only `127.0.0.1:11434/api/chat`. Model choices are constrained to supplied action IDs or Blue-visible event IDs and checked again by the app. Invalid output is retried once; the run stops if it remains invalid. Baseline decisions are never presented as AI decisions.

## Exercise loop

1. **Write the brief.** Enter the goal and fictional environment. VioletLoop selects a bounded set of abstract behaviors from its local library using the brief. The brief and selected behaviors are saved with the run.
2. **Emulate and observe.** Red chooses from that set. For each behavior, the arena emits a synthetic activity event and a normal event. The baseline rule evaluates only the emitted data.
3. **Review.** Blue independently sees visible events and flags events for investigation. The app keeps the rule's alert decision separate from Blue's review decision, then compares both with synthetic ground truth.
4. **Improve and replay.** In Findings, choose a cue that appears in the recorded telemetry. VioletLoop adds it to the baseline rule and replays the same Red plan and events. Compare rule alerts and false positives before and after. Blue receives no automatic hints from prior misses.

| Result | Meaning |
| --- | --- |
| **Rule alert / rule gap** | The baseline or edited rule matched / missed an observable synthetic activity event. |
| **Rule noise** | The rule matched normal activity. |
| **Review gap / review noise** | Blue missed an observable activity event / flagged normal activity. |
| **No data** | A benchmark fixture's source emitted no events; the rule and Blue review are not evaluated for that turn. |

VioletLoop shows visible telemetry, rule alerts, and open gaps instead of a Red/Blue winner. These are **synthetic exercise measurements**, not production detection coverage. It has no SIEM alert delivery, analyst case, or response workflow, so it cannot measure alerting, triage, or response effectiveness.

Runs are saved as JSON in the local `data/runs/` directory and can be exported from the interface. The directory is ignored by Git.

## Validation

```bash
npm test
npm run evaluate -- <installed-ollama-model>
```

The evaluation holds Red actions, events, observation state, and hidden truth fixed while comparing a local Blue model with the Baseline agent across five fixed benchmark fixtures and two seeds. Those fixtures are retained for repeatable evaluation, separate from the brief-driven UI. The command prints per-case JSON and does not save runs. See the [local validation record](docs/VALIDATION.md) and its [raw evaluation data](docs/evaluation-2026-12-11.json) for an actual model run, results, and limits. The brief-driven Ollama path is covered by protocol tests; it has not yet been measured with a live model.

## Project map

```text
src/scenarios.js      Fictional exercise fixtures
src/brief.js          Brief-to-exercise selection
src/agents.js         Baseline and local Ollama agents
src/arena.js          Synthetic evidence, rule evaluation, review, retest
src/server.js         Local HTTP API and static app
public/               English-only dark workbench
scripts/evaluate.mjs  Fixed-input Blue comparison
```

The [product direction](PRODUCT.md) and [research notes](docs/RESEARCH.md) explain the method and its limits. The action library bounds what Red can choose; free-text briefs do not create commands or live targets. The current keyword matching and single-cue rule are teaching fixtures. A real purple-team workflow also needs a reviewed emulation plan, expected telemetry, detection engineering artifacts, owned gap remediation, and repeatable validation.
