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

Run Ollama with a model installed, then select **Ollama AI** for Red or Blue and enter the installed model name. The app calls only the local Ollama `127.0.0.1:11434/api/chat` endpoint. Model output is validated against the allowed abstract action IDs or visible event IDs. A missing Ollama service or invalid model response stops that run with an error. The request format follows the [Ollama API documentation](https://github.com/ollama/ollama/blob/main/docs/api.md).

## Exercise

1. Select an Identity, Endpoint, or Cloud scenario and a seed.
2. Red chooses one abstract action per turn.
3. The arena creates one Red event and one normal event from synthetic fixtures.
4. Blue sees the two events, without ground truth, and selects investigation targets.
5. The judge saves the turn result. The graph connects the Red decision, Blue decision, and review.
6. **Retest** reuses the Red plan, seed, and normal activity while giving Blue cues from previous misses.

The score is an exercise aid. Red impact reflects missed activity relative to the scenario threshold. The Blue score combines recall (60%) and precision (40%) and subtracts five points per false positive. The outcome uses the scenario threshold plus detection and false-positive counts. None of these numbers claim real-world detection coverage.

Runs are stored as JSON under `data/runs/` on the local machine and can be exported from the interface. This directory is excluded from Git.

## Development

```bash
npm test
```

The project uses no external packages. `src/scenarios.js` defines synthetic fixtures, `src/agents.js` contains baseline and Ollama agents, `src/arena.js` manages the simulation and judging, `src/server.js` serves the local API, and `public/` contains the interface.

## Next steps

Before real telemetry could be supported, the data model must distinguish **detected**, **missed**, **missing data**, and **untested**. A check would need its evidence and source, detection and response results, fix owner, and retest status. Detection latency should be reported only where an alert was observed. These principles are informed by [offline purple-team checks](https://github.com/Masriyan/Claude-Code-CyberSecurity-Skill/blob/main/skills/22-purple-team/SKILL.md), [collaborative purple-team exercises](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md), and [evidence-based Blue review](https://github.com/hummbl-io/agent-skills/blob/main/skills/blueteam/SKILL.md).
