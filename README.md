<div align="center">
  <img src="public/mark.svg" width="64" alt="VioletLoop mark">
  <h1>VioletLoop</h1>
  <p><strong>AI Purple Team Exercises with Red, Blue, and Purple Agents</strong></p>
  <p>Run approved behavior. Investigate real telemetry. Improve and retest with evidence.</p>
  <p>
    <a href="#quick-start">Quick start</a> ·
    <a href="#exercise-flow">Exercise flow</a> ·
    <a href="#caldera-and-telemetry">Caldera and telemetry</a> ·
    <a href="#screenshots">Screenshots</a>
  </p>
</div>

VioletLoop plans and records collaborative AI purple-team exercises. Choose a disposable Docker training lab or an enrolled Caldera agent, approve the exercise plan, then review Red actions, Blue investigation, Purple findings, and evidence-linked retests in one workspace.

## Screenshots

The screenshots use a deterministic synthetic exercise and a simulated detection-rule retest. The `DEMO · SIMULATED` badge identifies the sample data; no activity was run against a live target or external SIEM/EDR.

### Red, evidence, Blue, and Purple

[![VioletLoop simulated exercise graph showing Red actions, tool receipts, evidence, Blue reviews, and Purple review](docs/images/graph.png)](docs/images/graph.png)

### Exercise event review

[![VioletLoop simulated event stream with Red and Blue review](docs/images/execution.png)](docs/images/execution.png)

### Findings and evidence

[![VioletLoop simulated findings and evidence record](docs/images/findings.png)](docs/images/findings.png)

### Rule change and retest

[![VioletLoop simulated rule retest comparison](docs/images/retest.png)](docs/images/retest.png)

## Quick start

Requirements: Node.js 22+, Docker Engine or Docker Desktop, and a model provider: OpenAI API or Ollama.

    git clone https://github.com/Kowntaewook/VioletLoop.git
    cd VioletLoop
    npm start

Open http://127.0.0.1:4173 while the server is running. The URL is local to your computer. Stop the server with Ctrl+C.

1. Select **Start lab** to start the isolated VioletLoop Docker target, or connect a Caldera server and choose an enrolled agent.
2. Enter the exercise objective and context, then select OpenAI API or local Ollama.
3. Review the AI plan, target, and approved action profile.
4. Approve and run the exercise.
5. Inspect the evidence graph, observed events, alerts, Blue investigation, Purple review, and findings.
6. Apply a detection improvement, record its reference, and authorize a retest to compare the action-level results.

### OpenAI API

Set OPENAI_API_KEY in the environment where the VioletLoop server runs. Choose **OpenAI API** in the UI and enter the model ID. The browser does not receive the key. Exercise briefs and the selected evidence sent for AI review are processed by the provider you choose.

### Ollama

Start Ollama locally, install a model, and choose **Local model · Ollama**. Enter the installed model ID. VioletLoop connects to the local Ollama API.

## Exercise flow

1. **Set the target and objective.** Choose the isolated Docker lab or a currently enrolled Caldera agent. The exercise brief describes the goal and context; target selection and approval happen in the UI.
2. **Plan the exercise.** The selected AI provider chooses an eligible Red skill in the lab flow or one ordered Caldera profile from the profiles you review and approve.
3. **Run Red.** In the Docker lab, Red performs the selected file behavior and the target writes its audit record to container stdout. In the Caldera flow, Caldera executes the complete approved sequence on the selected agent.
4. **Collect evidence.** VioletLoop gathers Docker output or matching Elastic Security and Splunk telemetry and alerts. The exercise record preserves the evidence used for review.
5. **Investigate with Blue.** Blue analyzes observed events and alerts without seeing Red's hidden correlation markers or expected outcome.
6. **Review with Purple.** Purple compares Red's successful actions, source evidence, detection results, and Blue's decision, then records findings and improvement guidance.
7. **Improve and retest.** In the Docker lab, approve a local rule change or bounded lab response. For an external detection improvement, apply the rule change in the connected system and record its reference. VioletLoop reruns the approved behavior with fresh markers and compares each action's telemetry, alerting, and Blue review with the previous run. Prior Red, Blue, and Purple findings can guide the next AI plan within the approved profile set.

## Caldera and telemetry

Connect a MITRE Caldera server, select a trusted agent from its enrolled agent inventory, and review the available ordered profiles. Profiles contain up to eight distinct actions. Before approval, VioletLoop presents each full command, executor, timeout, language, and execution-definition hash. The AI selects one approved profile; Caldera runs its complete ordered sequence on the selected agent. Reserve the selected agent's Caldera group for the operation.

Connect Elastic Security or Splunk with a read-only credential. Map the source fields that retain VioletLoop's run and per-action UUID markers. VioletLoop queries matching events and alerts, minimizes the returned records, and asks permission before sharing them with the chosen model.

Each exercise and each action receives a unique marker. VioletLoop attributes a source event to a Red action when the event contains the exact run and action markers, identifies the selected agent host, and corresponds to a successful Caldera ability link. Host and time provide context; the action marker and successful link establish the evidence relationship. Blue sees the event content with correlation marker values removed, preserving an independent investigation.

The Caldera retest reuses the approved ordered profile with fresh action markers. VioletLoop connects both runs, carries prior Blue and Purple findings into the review, and compares source events, linked alerts, and Blue decisions action by action. Missing markers remain an evidence-collection result rather than a Red or Blue score.

## Docker lab

The local training target is a VioletLoop-owned container on an internal Docker network. It has a read-only root filesystem, no host mounts or published ports, dropped capabilities, no-new-privileges, and resource limits. VioletLoop inspects the running container before execution and binds the approved plan to that container instance.

Red uses a fixed lab behavior to access seeded records. VioletLoop collects the target's actual stdout with Docker logs and stores the matching event lines with a SHA-256 hash. Blue reviews the collected events and local analytic alerts. A retest runs Red again after an approved local rule or lab-principal change and records the new evidence alongside the original run.

## Model and data controls

- Choose OpenAI API or local Ollama for AI decisions.
- Review and approve the target and behavior profile before Red execution.
- Use read-only credentials for external telemetry queries.
- Confirm before selected exercise evidence is sent to the chosen model provider.
- Preserve run history, evidence references, Blue and Purple reviews, and retest comparisons in the local workspace.

## Project map

    lab/                  Isolated Docker training target
    src/container-lab.js  Docker and fixed lab behavior adapter
    src/lab-arena.js      Local lab planning, agents, evidence, and retest
    src/lab-rules.js      Versioned local detection rules
    src/caldera.js        Caldera inventory and operation adapter
    src/caldera-arena.js  Caldera Red/Blue/Purple orchestration
    src/telemetry.js      Read-only Elastic Security and Splunk connectors
    src/agents.js         OpenAI and Ollama role agents
    src/server.js         Local HTTP API
    public/               English-language workbench interface
    skills/red/           Red behavior methodology
    skills/blue/          Blue hunt methodology
