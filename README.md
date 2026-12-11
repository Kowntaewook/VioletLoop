# VioletLoop

VioletLoop is a local workspace for synthetic Red and Blue exercises. Red chooses from a fixed set of abstract actions. Blue sees only the generated events and chooses which ones to investigate. An independent judge records detections, misses, and false positives. A retest holds the Red plan and seed constant so the results can be compared.

The app does not connect to hosts, networks, or a SIEM and does not execute external security actions.

## Run

Requires Node.js 22 or later. No package installation is needed.

```bash
npm start
```

Open `http://127.0.0.1:4173`. The baseline Red and Blue modes are deterministic and work without a model. They are rule based demos, not AI models.

### Optional local AI

Run Ollama with a model installed, then select **Ollama AI** for Red or Blue and enter the installed model name. The app calls only the local Ollama `127.0.0.1:11434/api/chat` endpoint. Requests constrain outputs to allowed abstract action IDs or Blue-visible event IDs; application code validates the result again. The request asks thinking-capable models for non-thinking output; each model call still has a 45-second timeout. A malformed decision gets one retry, then the run stops with an error. The app never presents a baseline decision as an AI result. Each turn records the agent mode, and AI turns record the model, attempt count, and duration. Runs also record `agentModels.red` and `agentModels.blue` separately because a retest can replay an earlier Red model while using a different Blue model. The request format follows the [Ollama API documentation](https://github.com/ollama/ollama/blob/main/docs/api.md).

## Exercise

1. Select an Identity, Endpoint, Cloud, SaaS, or Telemetry gap scenario and a seed.
2. Red chooses one abstract action per turn.
3. The arena creates one Red event and one normal event from synthetic fixtures. The Telemetry gap scenario withholds one turn's events to represent an unavailable source.
4. Blue sees the available events, without ground truth, and selects investigation targets. New fixtures use opaque seeded IDs and vary event and time ordering so those fields do not reveal the answer.
5. The judge saves the turn result. The graph connects the Red decision, Blue decision, and review.
6. **Retest** reuses the exact Red plan, events, truth, and observation state while giving Blue cues from previous misses. Findings show a turn-by-turn before/after comparison.

The score is an exercise aid. Red impact reflects missed observable activity relative to the scenario threshold. The Blue score combines recall on testable turns (60%) and precision (40%) and subtracts five points per false positive. A missing-data turn is excluded from the detection denominator and makes the outcome **Incomplete**. None of these numbers claim real-world detection coverage.

Runs are stored as JSON under `data/runs/` on the local machine and can be exported from the interface. This directory is excluded from Git.

## Development

```bash
npm test
```

To compare a local Blue model with the baseline on identical synthetic inputs across five scenarios and two fixed seeds:

```bash
npm run evaluate -- <installed-ollama-model>
```

The evaluation prints JSON with per-case detection, false positives, retries, and model time. It does not save runs or measure production detection coverage.

[Local validation results](docs/VALIDATION.md) record a real Ollama run, fixed-input retests, and a ten-case synthetic Blue comparison.

The project uses no external packages. `src/scenarios.js` defines synthetic fixtures, `src/agents.js` contains baseline and Ollama agents, `src/arena.js` manages the simulation and judging, `src/server.js` serves the local API, and `public/` contains the interface.

## Research and limits

[Research notes](docs/RESEARCH.md) records the supplied skill references, additional sources, measurement rules, and remaining gates. This version has no real alert feed or response workflow, so it does not report detection latency or response effectiveness.
