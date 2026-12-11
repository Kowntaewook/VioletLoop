<div align="center">
  <img src="public/mark.svg" width="64" alt="VioletLoop mark">
  <h1>VioletLoop</h1>
  <p><strong>Red and Blue. One evidence trail.</strong></p>
  <p>A local workbench for synthetic purple-team exercises.</p>
  <p>
    <a href="#screenshots">Screenshots</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#exercise-loop">Exercise loop</a> ·
    <a href="#validation">Validation</a>
  </p>
</div>

VioletLoop separates a Red agent, a Blue agent, and an independent judge. Red picks abstract actions from a scenario. Blue sees only the generated events. The judge records detections, misses, false positives, and unavailable telemetry. A retest holds the Red plan and exact evidence fixed so a change in Blue's decision is visible.

**Local and synthetic by design.** VioletLoop does not connect to hosts, networks, or a SIEM, and it does not execute security actions against a target.

## Screenshots

These screens were captured from the running app with synthetic exercise data.

### Run and inspect events

[![VioletLoop Execution view showing a Red action, Blue investigation, event stream, scores, and graph](docs/images/execution.png)](docs/images/execution.png)

| Explore the decision chain | Review evidence and retest |
| --- | --- |
| [![Exploration graph with connected Red and Blue turns and a selected-turn evidence inspector](docs/images/graph.png)](docs/images/graph.png) | [![Findings view showing a missing telemetry finding and fixed-input retest comparison](docs/images/findings.png)](docs/images/findings.png) |

## Quick start

Requires **Node.js 22+**. There are no package dependencies to install.

```bash
git clone https://github.com/Kowntaewook/VioletLoop.git
cd VioletLoop
npm start
```

When `npm start` prints the local URL, open `http://127.0.0.1:4173` in your browser. This address points to **your own computer**, not a hosted demo. It works only while the command is running; press `Ctrl+C` in the terminal to stop the server.

Choose a scenario and press **Run exercise**. The default Baseline agents are deterministic and work without a model.

### Use a local model

Start [Ollama](https://ollama.com/) with a model installed, select **Ollama AI** for Red, Blue, or both, and enter that model's name. VioletLoop calls only `127.0.0.1:11434/api/chat`. Model choices are constrained to supplied action IDs or Blue-visible event IDs and checked again by the app. Invalid output is retried once; the run stops if it remains invalid. Baseline decisions are never presented as AI decisions.

## Exercise loop

1. **Set the scene.** Choose Identity, Endpoint, Cloud, SaaS, or Telemetry gap and a seed.
2. **Red acts.** Four turns select from fixed, abstract scenario actions. The arena emits a Red event and a normal event from fictional fixtures; the Telemetry gap scenario deliberately withholds one turn's events.
3. **Blue investigates.** Blue receives only visible events and flags event IDs. The judge compares those IDs with hidden truth.
4. **Review and retest.** Inspect each turn in the event stream or graph, open findings, and retest with the same Red plan, events, truth, and observation state. Blue receives review cues from earlier misses.

| Result | Meaning |
| --- | --- |
| **Detected** | Blue flagged the observable Red event. |
| **Missed** | The Red event was observable but not flagged. |
| **False positive** | Blue flagged the normal event. |
| **No data** | The source emitted no events; this turn is excluded from the testable denominator and the outcome is **Incomplete**. |

The Blue score combines recall on testable turns (60%) and precision (40%), then subtracts five points per false positive. Red impact reflects missed observable activity relative to a scenario threshold. These are **exercise scores**, not production detection coverage.

Runs are saved as JSON in the local `data/runs/` directory and can be exported from the interface. The directory is ignored by Git.

## Validation

```bash
npm test
npm run evaluate -- <installed-ollama-model>
```

The evaluation holds Red actions, events, observation state, and hidden truth fixed while comparing a local Blue model with the Baseline agent across five scenarios and two seeds. It prints per-case results as JSON and does not save runs. See the [local validation record](docs/VALIDATION.md) and its [raw evaluation data](docs/evaluation-2026-12-11.json) for an actual model run, results, and limits.

## Project map

```text
src/scenarios.js      Fictional exercise fixtures
src/agents.js         Baseline and local Ollama agents
src/arena.js          Turn loop, hidden truth, scoring, retest
src/server.js         Local HTTP API and static app
public/               English-only dark workbench
scripts/evaluate.mjs  Fixed-input Blue comparison
```

The [research notes](docs/RESEARCH.md) explain the evidence and measurement choices behind the exercise. No real alert feed or analyst response workflow is connected, so VioletLoop does not report detection latency or response effectiveness.
