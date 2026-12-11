# Purple-team workflow research

Reviewed 2026-12-11. VioletLoop's first implementation treated Red and Blue as competitors in a four-turn event classification game. That missed the collaborative purpose of purple teaming. This note records the corrected method and what the prototype can actually measure.

## Method

| Stage | What a purple team records | VioletLoop today |
| --- | --- | --- |
| Plan | Threat-informed objective, scope, agreed behavior, expected telemetry, detection and response goals, and exercise constraints. | The planner selects four ordered behaviors from a small fictional skill catalog. The brief-to-surface matcher is still keyword based; the plan is not ATT&CK-grounded. |
| Emulate | Red demonstrates one agreed behavior and records what was done. | The Red worker reads a versioned skill and invokes the allowlisted `simulate_behavior` fixture tool. No host or network operation occurs. Each call leaves a versioned, hash-chained receipt. |
| Observe | Blue confirms the expected source and fields actually arrived. | Each step records its synthetic source, expected event count, and observed count. Missing data is a separate state. |
| Detect and investigate | Check analytic match, alert delivery, analyst investigation, and response as separate stages. | A deterministic cue rule and a separate Blue event review are recorded. Alert delivery, cases, and response are not implemented or measured. |
| Improve | Classify the gap and change logging, a detection rule, an investigation process, or a response playbook. | Findings classify telemetry, analytic, and Blue review gaps. A single observed cue can be added to the synthetic rule. |
| Retest | Repeat the same behavior and compare evidence, including benign controls and regression risk. | The Red plan and events are replayed exactly. Rule alerts and normal-event matches are compared. |

The central principle is collaborative improvement. The [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md) describes threat-informed planning, tabletop expectations, one behavior at a time, shared Blue results, detection changes, repetition, and lessons learned. The [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf) prioritizes collaboration and learning goals, followed by remediation and replay. The [user-supplied Purple Team Exercise skill](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md) recommends an evidence matrix covering telemetry, detection, response, gaps, fixes, and retest. The [user-supplied Masriyan skill](https://github.com/Masriyan/Claude-Code-CyberSecurity-Skill/blob/main/skills/22-purple-team/SKILL.md) likewise separates detection objectives, evidence, and untested steps when telemetry is absent.

## Red worker: reusable skills and tools

[ARTEX's architecture](https://www.artex.sh/how-it-works) uses a planner to create small intents, workers to claim them and use role-bound tools, and evidence writes to wake the next planning cycle. ARTEX is an offensive web pentesting framework, not a purple-team product; VioletLoop borrows the orchestration pattern, not its shell, HTTP, browser, or exploit-tool access. The [BaaRai architecture notes](https://github.com/BaaRai/ARTEX/blob/main/docs/ARCHITECTURE.md) and [tool catalog](https://github.com/BaaRai/ARTEX/blob/main/agent/toolcatalog.go) make the separation between skill instructions and code-owned handlers explicit.

[Atomic Red Team's documentation](https://www.atomicredteam.io/docs/atomic-red-team) provides a useful test-record shape: permission and environment, prerequisites, expected data collection, inputs, and cleanup. VioletLoop's `skills/red/behavior-emulation.md` and `src/red-tools.js` use those fields for simulated behaviors. The model-backed Red worker must call `read_skill` and then `simulate_behavior` with the same approved skill ID. OpenAI Responses and Ollama chat use a shared role contract; the host validates every output, tool name, ID, and argument schema. Handlers do not evaluate model-generated code or parameters outside that schema. OpenAI credentials are read server-side from `OPENAI_API_KEY` and never enter run records.

Each receipt stores the tool and skill versions, bounded arguments, expected observable, deterministic fixture seed/step, source kind, output hash, event IDs, previous receipt hash, and record hash. The skill specifies the activity event, normal control, prerequisites, stop conditions, and cleanup. Replays preserve the original receipt and event snapshot. Blue receives only the emitted event list, not the Red skill, tool call history, or hidden truth.

## Blue worker: agentic-framework hunts

The user-supplied [ThreatDefence agentic-attack-detections repository](https://github.com/ThreatDefence/agentic-attack-detections) is a multi-format defensive hunt and rule collection, not an agent runtime. Its documented AI-agent behavior families include security tools beneath an AI agent process tree, model API traffic, MCP `tools/list` followed by `tools/call`, page-reader and attack-traffic correlation, and fast multi-stage correlation (three or more rules from three or more ATT&CK tactics on one entity within 15 minutes). It separately labels general intrusion behavior so a general rule hit is not treated as proof of AI-agent attribution.

VioletLoop now loads a Blue hunting guide based on those families and records their evidence prerequisites per turn. The current event schema has only `id`, `step`, `time`, `subject`, `surface`, `source`, `activity`, and `cues`; it lacks process ancestry, destination/API fields, MCP methods and tool names, stable principal IDs, ATT&CK tactics, and SIEM alert records. These five hunt families therefore appear as `untested` in current runs. This is an evidence-availability status, not a detection result, and it does not affect run scoring. The API exposes the guide at `/api/blue/skills/agentic-framework-review`.

The collection's actual rules target several SIEM/network products and should not be imported as if their event schemas were interchangeable. VioletLoop records the method and required fields only. A future adapter must map an agreed telemetry source into those fields and validate normal controls before claiming that a hunt is tested.

The supplied [AI-Purple-Ops project](https://github.com/Kennyslaboratory/AI-Purple-Ops) is an archived LLM/adversarial prompt-testing project; its current [successor](https://github.com/tyrianinstitute/AI-Purple-Ops) is likewise an AI-system security test harness. Those projects can inform model robustness work, but they are a different test domain from enterprise behavior-to-SIEM purple teaming.

## Measurement rules in the prototype

- `testable`: the synthetic source emitted events. Missing telemetry is not counted as a rule miss or a Blue review miss.
- `alerts`: the synthetic rule matched the activity event. This is a local rule match, not a delivered SIEM alert.
- `alertFalsePositives`: the rule also matched a normal event.
- `hits` and `misses`: Blue's independent event review selected or did not select an observable activity event. These are review decisions, not alerting or response measurements.
- `findings`: source gaps, analytic misses, analytic noise, review misses, and review noise are separate records.
- Retest reuses the prior Red plan, exact events, ground truth, and observation state. An explicit cue change can alter rule matches; previous misses are not fed to Blue as automatic hints.
- A run with absent telemetry is marked incomplete. No run is untested. Neither state is presented as a defensive success.

## Limits

All events and controls are fictional. The current cue rule is a teaching fixture, not a production detection. The app has no telemetry ingestion, detection-rule deployment, alert-delivery timestamp, analyst case, or response action. It therefore cannot substantiate production coverage, detection latency, or response effectiveness. The next meaningful step is a narrowly scoped adapter for an isolated, explicitly authorized lab and its telemetry, followed by versioned detection artifacts and owned gap remediation. That adapter must preserve source provenance and benign controls; this implementation does not contain one.

The OpenAI path uses the Responses API's JSON object output mode and Ollama uses its structured-output interface; both share server-side validation for plan actions, skill calls, event IDs, and Purple findings. See [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) and [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs). See [historical local validation](VALIDATION.md) for an earlier Blue-review comparison. Its results do not validate the new analytic rule or the agentic hunt families.
