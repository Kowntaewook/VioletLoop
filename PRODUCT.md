# VioletLoop product direction

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The confirmed starting user is an individual who wants to build and run AI-assisted purple-team exercises. The needs of a multi-person security team are still an open product decision.

## Product Purpose

VioletLoop should help Red and Blue improve detection together. The intended loop is **plan → emulate → observe → investigate → share results → improve detection or response → run the behavior again → record both evidence sets**. Red and Blue are separate roles for observation and measurement, then share evidence in a Purple review. A winner is not the output.

## Positioning

VioletLoop is a local, model-guided purple-team workbench with two execution paths. Its validated path targets a project-owned disposable Docker application: Red performs a registered read against an actual seeded file, Blue reviews independently collected container stdout and local analytic alerts, and Purple reviews evidence and recommends a bounded improvement. Approved local rule updates and lab-only responses trigger fresh Red actions and Blue reviews. The experimental Caldera path runs one operator-approved ordered profile (up to eight individually reviewed abilities) on one selected enrolled agent. Unique run and per-action markers connect each successful Caldera ability link to minimized Elastic/Splunk source events and alerts. Each run preserves provenance. No claim of production coverage or superiority over another tool has been established.

## Operating Context

The user enters an objective and environment context in an English-language browser UI, selects OpenAI API or local Ollama, and explicitly authorizes the chosen target. In the Docker path, the brief guides a model choice from a code-owned skill catalog but does not change the fixed target; Docker metadata verifies isolation properties and the plan binds to the container and lab instance for 30 minutes. In the Caldera path, environment text is context only. The user supplies a Caldera endpoint and API key, selects a trusted recently active enrolled agent, reviews every full command in the ordered profiles, and approves a dedicated agent group and selected profiles for 10 minutes. The model sees profile metadata, not executable commands or connector credentials, and chooses one profile from the approved set; Caldera executes its complete reviewed sequence on that agent. A separate read-only Elastic Security or Splunk connector queries exact run/action markers and requires the selected host and successful matching Caldera link. The user explicitly consents before minimized matching data is shared with the selected model. Credentials remain in server memory and are not saved in run records.

## Capabilities and Constraints

In the container lab, Red reads the selected versioned skill and invokes `execute_lab_behavior`, which maps to one fixed endpoint and one seeded restricted file. VioletLoop independently collects target stdout, evaluates local rules, and preserves raw evidence. Blue receives collected event fields and local alerts without the Red receipt or expected outcome. Purple reviews the receipt, rule output, Blue decision, and evidence. Approved local changes are tested with fresh Red/Blue runs; a lab-only response can disable the seeded test principal and verify a denied read.

In the Caldera path, VioletLoop supports ordered adversary profiles with up to eight distinct abilities and an executor compatible with the selected platform. It requires both run and per-action marker placeholders and excludes unresolved placeholders, nontrivial payload/upload/cleanup/variation/code fields, and known destructive command patterns. The user sees every full command and the complete-definition hash before approving a profile. The plan model receives only profile metadata; a code-owned handler creates a run-scoped Caldera fact source and one operation. Caldera operations are group-scoped rather than atomically bound to a PAW, so the user must reserve a group containing only the selected test agent for the operation. VioletLoop rechecks group uniqueness before dispatch and verifies operation name, group, adversary, host group, and action links. Operation identifiers are checkpointed before polling; after an ambiguous dispatch, refresh searches the deterministic operation name and never resubmits that plan.

Blue receives minimized external Elastic/Splunk records only when the configured fields contain both exact markers, the host equals the selected agent, and a corresponding Caldera ability link succeeded. VioletLoop strips the marker values from Blue's view so the source-to-Red join stays hidden during investigation. Purple reviews the joined evidence with the Red receipt and Blue outcome. After the operator applies an external detection-rule change, the UI records its reference, shares prior Blue/Purple findings, and reruns the same approved profile with fresh markers. It compares source-linked events, Blue reviews, and linked external alerts per action. This is an operator attestation, not API verification; VioletLoop does not deploy external detection changes, execute response actions, or manage cases. Previous review summaries can also influence a later profile choice within the current approved set. If markers or source events are absent, attribution remains unmeasured; there is no source ingestion watermark.

This is an **experimental connector prototype**, not a full enterprise purple-team deployment. The Caldera path can target only an active trusted host already enrolled as a Caldera agent and explicitly selected from that instance; an unregistered host cannot be executed from free-text context. The user must reserve the agent's Caldera group exclusively; Caldera does not provide an atomic exact-agent binding in this integration. External telemetry is read-only and limited to Elastic Security and Splunk. VioletLoop records but does not deploy external detection-rule changes, manage alerts/cases, or execute external response. Causal attribution requires the source pipeline to preserve markers and the selected host consistently. The Caldera, Elastic, and Splunk connectors have not been validated against live services. The validated Docker lab keeps its bounded local analytic, retests, and test-principal response. Agentic hunt families remain `untested` when required fields are absent. Model choices are constrained to supplied IDs and server-owned handlers; provider failure stops the run without deterministic fallback. The deterministic reviewer remains an internal benchmark fixture, not a selectable frontend provider.

## Brand Commitments

The product name is VioletLoop. The user requested an English-only frontend, a black and purple palette, and ARTEX as a reference for the interface's density and material character. The mark is the existing interwoven V in `public/mark.svg`.

## Evidence on Hand

`lab/` contains the disposable application and isolated Compose network. `src/container-lab.js` and `src/lab-arena.js` implement the validated local path. `src/caldera.js` and `src/caldera-arena.js` implement the experimental Caldera and external-telemetry path. `src/telemetry.js` provides bounded read-only Elastic/Splunk queries. `src/scenarios.js` and `src/arena.js` retain the synthetic fixtures. `docs/RESEARCH.md` records the methodology and measurement limits; `docs/VALIDATION.md` distinguishes live-validated lab behavior from the unvalidated Caldera connector.

## Product Principles

1. Plan an observable behavior and expected evidence before judging it.
2. Separate source visibility, analytic matching, Blue review, alert delivery, and response; mark unmeasured stages explicitly.
3. Make every claimed improvement traceable to a recorded change and a replay with fixed inputs.
4. Keep the synthetic demo and actual operational capability clearly labeled.

## Next product milestones

1. Validate the Caldera and Elastic/Splunk adapters, including marker propagation, attributed event collection, and the operator-recorded improvement retest, against an explicitly authorized isolated test agent and read-only telemetry accounts.
2. Add provider-specific change verification and safe detection-rule deployment. The current Caldera retest records operator attestation and immutable before/after evidence, but cannot verify or apply the external change.
3. Add response and alert-management connectors only when each has narrow scopes, explicit approval, independent evidence, and rollback behavior.
4. Produce a gap register with source, evidence, owner, proposed fix, and retest status. Classify visibility, analytic, alerting, triage, and response gaps separately; claim a stage only when the app has evidence for it.

## Research basis

- [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md): collaborative threat-informed planning, one behavior at a time, shared Blue results, detection engineering, and repeated validation.
- [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf): learning goals, transparent Red/Blue collaboration, remediation, and replay.
- [Purple Team Exercise skill supplied by the user](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md): evidence matrix spanning telemetry, detection, analyst action, response, gaps, fixes, and retest.
- [ARTEX architecture](https://www.artex.sh/how-it-works): planner intents, role-bound workers, a guarded tool catalog, skill guidance, and evidence writeback; VioletLoop adapts the workflow with an isolated container executor.
- [Atomic Red Team documentation](https://www.atomicredteam.io/docs/atomic-red-team): structured behavior tests with permission, environment, prerequisites, expected information collection, and cleanup guidance; VioletLoop uses this as a skill-record shape, not as an imported command library.
- [ThreatDefence agentic-attack-detections](https://github.com/ThreatDefence/agentic-attack-detections): Blue hunt families for process ancestry, model API and MCP activity, and fast cross-stage behavior. Current fixture fields do not support those detections, so the app records them as untested.
