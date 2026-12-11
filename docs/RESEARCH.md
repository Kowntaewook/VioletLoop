# Purple-team workflow research

Reviewed 2026-12-11. VioletLoop's first implementation treated Red and Blue as competitors in a four-turn event classification game. That missed the collaborative purpose of purple teaming. This note records the corrected method and what the prototype can actually measure.

## Method

| Stage | What a purple team records | VioletLoop today |
| --- | --- | --- |
| Plan | Threat-informed objective, scope, agreed behavior, expected telemetry, detection and response goals, and exercise constraints. | A user brief is mapped by keywords to a small fictional behavior library. No threat-informed plan or explicit expected detection is generated. |
| Emulate | Red demonstrates one agreed behavior and records what was done. | Red chooses an abstract action ID; the arena creates synthetic events. No host or network operation occurs. |
| Observe | Blue confirms the expected source and fields actually arrived. | Each step records its synthetic source, expected event count, and observed count. Missing data is a separate state. |
| Detect and investigate | Check analytic match, alert delivery, analyst investigation, and response as separate stages. | A deterministic cue rule and a separate Blue event review are recorded. Alert delivery, cases, and response are not implemented or measured. |
| Improve | Classify the gap and change logging, a detection rule, an investigation process, or a response playbook. | Findings classify telemetry, analytic, and Blue review gaps. A single observed cue can be added to the synthetic rule. |
| Retest | Repeat the same behavior and compare evidence, including benign controls and regression risk. | The Red plan and events are replayed exactly. Rule alerts and normal-event matches are compared. |

The central principle is collaborative improvement. The [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md) describes threat-informed planning, tabletop expectations, one behavior at a time, shared Blue results, detection changes, repetition, and lessons learned. The [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf) explicitly prioritizes collaboration and learning goals, followed by remediation and replay. The [user-supplied Purple Team Exercise skill](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md) recommends an evidence matrix covering telemetry, detection, response, gaps, fixes, and retest. The [user-supplied Masriyan skill](https://github.com/Masriyan/Claude-Code-CyberSecurity-Skill/blob/main/skills/22-purple-team/SKILL.md) likewise separates detection objectives, evidence, and untested steps when telemetry is absent.

## Measurement rules in the prototype

- `testable`: the synthetic source emitted events. Missing telemetry is not counted as a rule miss or a Blue review miss.
- `alerts`: the synthetic rule matched the activity event. This is a local rule match, not a delivered SIEM alert.
- `alertFalsePositives`: the rule also matched a normal event.
- `hits` and `misses`: Blue's independent event review selected or did not select an observable activity event. These are review decisions, not alerting or response measurements.
- `findings`: source gaps, analytic misses, analytic noise, review misses, and review noise are separate records.
- Retest reuses the prior Red plan, exact events, ground truth, and observation state. An explicit cue change can alter rule matches; previous misses are not fed to Blue as automatic hints.
- A run with absent telemetry is marked incomplete. No run is untested. Neither state is presented as a defensive success.

## Limits

All events and controls are fictional. The current cue rule is a teaching fixture, not a production detection. The app has no telemetry ingestion, detection-rule deployment, alert-delivery timestamp, analyst case, or response action. It therefore cannot substantiate production coverage, detection latency, or response effectiveness. The next meaningful product step is a reviewable exercise plan with expected data and detection criteria before execution, followed by a versioned detection artifact and owned gap register.

The local Ollama path uses structured responses and server-side ID validation. [Ollama structured outputs](https://github.com/ollama/ollama/blob/main/docs/capabilities/structured-outputs.mdx) supports the constrained JSON response; the app still validates each decision in code. See [historical local validation](VALIDATION.md) for an earlier Blue-review comparison. Its results do not validate the new analytic rule.
