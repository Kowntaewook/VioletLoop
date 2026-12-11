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

Choose **OpenAI API** or **local Ollama**, then write an objective and describe a fictional environment. The model proposes four behavior skills for review. For each turn, Red reads the selected skill and calls the registered `simulate_behavior` tool; the local fixture source emits events and records a versioned, hash-chained tool receipt. A reference rule evaluates those events, while Blue reviews only the visible telemetry. The Graph follows each Red tool call through observed events, rule matches, Blue's reasoning, and Purple's recommended fix. The joint review separates missing telemetry, rule gaps, rule noise, and Blue review gaps. You can add one observed cue to the rule and replay the exact same behavior and events.

**Local and synthetic by design.** VioletLoop does not connect to hosts, networks, or a SIEM, and it does not execute security actions against a target.

## Screenshots

These screens show a historical synthetic fixture run. The event and retest records remain useful for understanding the evidence flow; new exercises use a connected model provider.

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

Enter an **Objective** and **Environment**, choose a provider and model, then review the proposed plan before running it. Every run uses the brief you enter. Plan, Red, Blue, and Purple decisions use the selected model provider. The OpenAI API key is read only by the local server and is not sent from the browser or stored with runs.

The current synthetic action library covers fictional identity, endpoint, cloud, and SaaS environments. An unsupported brief returns a clear error instead of substituting unrelated actions.

### Use a local model

Start [Ollama](https://ollama.com/) with a model installed, select **Local model · Ollama**, and enter that model's name. VioletLoop calls only `127.0.0.1:11434/api/chat`. Red can request only registered skill IDs and the role-bound `read_skill` and `simulate_behavior` tools; Blue can flag only visible event IDs. The server validates every response and tool argument. Invalid model output is retried once; the run stops if it remains invalid.

### Use the OpenAI API

Set `OPENAI_API_KEY` in the environment where the local server runs, then start VioletLoop:

```bash
export OPENAI_API_KEY="your-api-key"
npm start
```

Select **OpenAI API** and enter an available model name. Requests use the OpenAI Responses API with JSON output; the local server validates each decision and keeps the key out of browser requests, saved plans, and run records. The brief, synthetic exercise data, and model decisions are sent to the selected provider.

## Exercise loop

1. **Write the brief.** Enter the goal and fictional environment. VioletLoop selects a bounded set of abstract behaviors from its local library using the brief. The brief and selected behaviors are saved with the run.
2. **Emulate and observe.** Red reads the skill procedure and uses `simulate_behavior` for the same approved skill. The local simulator emits a synthetic activity event and a normal event, then stores the input/output hashes and event IDs. The reference rule evaluates only the emitted data.
3. **Review.** Blue independently sees visible events and flags events for investigation. Its agentic-framework hunting skill checks whether process, model API, MCP, and cross-stage telemetry fields exist; absent fields are marked `untested`. The app keeps the rule's alert decision separate from Blue's review decision, then compares both with synthetic ground truth.
4. **Improve and replay.** In Findings, choose a cue that appears in the recorded telemetry. VioletLoop adds it to the reference rule and replays the same Red plan and events. Compare rule matches and false positives before and after. Blue receives no automatic hints from prior misses.

| Result | Meaning |
| --- | --- |
| **Rule match / rule gap** | The reference or edited rule matched / missed an observable synthetic activity event. |
| **Rule noise** | The rule matched normal activity. |
| **Review gap / review noise** | Blue missed an observable activity event / flagged normal activity. |
| **No data** | A benchmark fixture's source emitted no events; the rule and Blue review are not evaluated for that turn. |

VioletLoop shows visible telemetry, rule alerts, and open gaps instead of a Red/Blue winner. These are **synthetic exercise measurements**, not production detection coverage. The agentic hunt reference is informed by [ThreatDefence's detection collection](https://github.com/ThreatDefence/agentic-attack-detections), but the current fixture lacks the process ancestry, model API, MCP, stable principal, and alert fields those hunts require, so they remain untested. The app has no SIEM alert delivery, analyst case, or response workflow, so it cannot measure alerting, triage, or response effectiveness.

Runs are saved as JSON in the local `data/runs/` directory and can be exported from the interface. The directory is ignored by Git.

## Validation

```bash
npm test
  npm run evaluate -- <installed-ollama-model>
```

The evaluation holds Red actions, events, observation state, and hidden truth fixed while comparing a local Blue model with the deterministic reference reviewer across five fixed benchmark fixtures and two seeds. Those fixtures are retained for repeatable evaluation, separate from the brief-driven UI. The command prints per-case JSON and does not save runs. See the [local validation record](docs/VALIDATION.md) and its [raw evaluation data](docs/evaluation-2026-12-11.json) for an actual model run, results, and limits. Both provider protocols are covered by mocked tests; this does not replace a live-provider smoke run.

## Project map

```text
src/scenarios.js      Fictional exercise fixtures
src/brief.js          Brief-to-exercise selection
src/agents.js         OpenAI and local Ollama model agents
src/red-tools.js      Versioned Red skills, tool handlers, and evidence receipts
src/blue-skills.js    Blue hunt guidance and telemetry coverage checks
skills/red/           Red worker methodology loaded into the model prompt
skills/blue/          Agentic-framework hunt guidance for Blue
src/arena.js          Tool orchestration, synthetic evidence, review, retest
src/server.js         Local HTTP API and static app
public/               English-only dark workbench
scripts/evaluate.mjs  Fixed-input Blue comparison
```

The [product direction](PRODUCT.md) and [research notes](docs/RESEARCH.md) explain the method and its limits. The action library bounds what Red can choose; free-text briefs do not create commands or live targets. The current keyword matching and single-cue rule are teaching fixtures. A real purple-team workflow also needs a reviewed emulation plan, expected telemetry, detection engineering artifacts, owned gap remediation, and repeatable validation.
