# VioletLoop product direction

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The confirmed starting user is an individual who wants to build and run AI-assisted purple-team exercises. The needs of a multi-person security team are still an open product decision.

## Product Purpose

VioletLoop should help Red and Blue improve detection together. The intended loop is **plan → emulate → observe → investigate → identify the gap → change a detection → replay the same behavior → record evidence**. Red and Blue are separate roles for observation and measurement, then share evidence in a Purple review. A winner is not the output.

## Positioning

The intended mechanism is a local, brief-driven workspace that records Red behavior, telemetry, rule matches, and Blue review separately, then compares a fixed-input retest. Red uses versioned behavior skills through a role-bound tool registry; the planner's approved sequence is enforced by the arena and every tool result is recorded as evidence. Its current synthetic implementation demonstrates only one slice of that workflow. No claim of production coverage or superiority over another tool has been established.

## Operating Context

The user writes a goal and describes a fictional environment in an English-language browser UI, then selects either OpenAI API or local Ollama and a model. A local Node.js server runs the exercise and saves JSON records on the user's machine. For OpenAI, the API key is read from the server environment and is never included in browser requests or saved records. The current keyword matcher chooses a supported synthetic surface. The AI planner selects four ordered behaviors; the Red worker reads the versioned skill and invokes the local simulator. It does not understand arbitrary environments or generate a production-ready threat emulation plan. Unsupported briefs return an explicit error.

## Capabilities and Constraints

The app runs a four-step synthetic fixture. The Red agent calls `read_skill` and then `simulate_behavior` from a code-owned allowlist. The local handler generates one activity event and one normal event. Receipts record skill/tool versions, bounded arguments, expected observable, hashes, event IDs, and a chained record hash. Blue independently reviews visible events and uses a reference skill for agentic-framework hunting. A separate baseline analytic matches events with two non-routine cues. The review records telemetry visibility, analytic matches, Blue's event selections, and known synthetic ground truth. Findings distinguish absent telemetry, an analytic miss, an analytic false positive, a Blue review miss, and a Blue review false positive. A user can add one observed cue to the analytic and replay the exact Red plan and telemetry. The comparison shows both improvement and new noise.

This is an **offline prototype of one detection-validation slice**, not a full purple-team operation. The Red tools generate local synthetic fixtures; they do not act on a host, service, account, network, or cloud tenant. It has no real telemetry ingestion, SIEM alert, analyst case, response action, ATT&CK-grounded emulation plan, or detection rule deployment. The imported agentic hunt families are explicitly marked `untested` because the fixture lacks their required process, model API, MCP, principal, and alert fields. The run must never claim production coverage, detection latency, or response effectiveness. OpenAI and Ollama model decisions are constrained to supplied IDs and server-owned tool schemas; a provider failure stops the run without a deterministic agent fallback. The deterministic reviewer remains an internal benchmark fixture, not a selectable frontend provider.

## Brand Commitments

The product name is VioletLoop. The user requested an English-only frontend, a black and purple palette, and ARTEX as a reference for the interface's density and material character. The mark is the existing interwoven V in `public/mark.svg`.

## Evidence on Hand

`src/scenarios.js` contains fictional Identity, Endpoint, Cloud, SaaS, and telemetry-gap fixtures. `docs/images/` contains screenshots captured from historical synthetic runs and retests. `docs/RESEARCH.md` records the methodology and measurement limits; `docs/VALIDATION.md` records local tests and a historical Ollama comparison. There is no production telemetry or evidence of real-world detection coverage.

## Product Principles

1. Plan an observable behavior and expected evidence before judging it.
2. Separate source visibility, analytic matching, Blue review, alert delivery, and response; mark unmeasured stages explicitly.
3. Make every claimed improvement traceable to a recorded change and a replay with fixed inputs.
4. Keep the synthetic demo and actual operational capability clearly labeled.

## Next product milestones

1. Replace keyword surface matching with a threat-informed skill catalog: curated behavior mappings, source-specific expected fields, preconditions, stop conditions, benign controls, and cleanup instructions. Preserve plan approval and exact sequence enforcement.
2. Add evidence adapters for explicitly authorized lab environments and telemetry sources. Keep each adapter code-owned, narrow, auditable, and separate from skill guidance; do not give the model a general shell or arbitrary network tool.
3. Execute and review one behavior at a time. Record what Red intended, what the source emitted, what the analytic matched, what Blue investigated, and what remains unmeasured. Preserve the separation between observed telemetry and hidden truth until the joint review.
4. Make detection changes first-class artifacts with rule logic, source requirements, benign controls, version history, and regression replay. A cue rule is a temporary teaching example, not a production detection.
5. Produce a gap register with source, evidence, owner, proposed fix, and retest status. Classify visibility, analytic, alerting, triage, and response gaps separately. Only claim a stage was tested when the app has evidence for it.

## Research basis

- [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md): collaborative threat-informed planning, one behavior at a time, shared Blue results, detection engineering, and repeated validation.
- [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf): learning goals, transparent Red/Blue collaboration, remediation, and replay.
- [Purple Team Exercise skill supplied by the user](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md): evidence matrix spanning telemetry, detection, analyst action, response, gaps, fixes, and retest.
- [ARTEX architecture](https://www.artex.sh/how-it-works): planner intents, role-bound workers, a guarded tool catalog, skill guidance, and evidence writeback; VioletLoop adapts the workflow while keeping its current executor synthetic.
- [Atomic Red Team documentation](https://www.atomicredteam.io/docs/atomic-red-team): structured behavior tests with permission, environment, prerequisites, expected information collection, and cleanup guidance; VioletLoop uses this as a skill-record shape, not as an imported command library.
- [ThreatDefence agentic-attack-detections](https://github.com/ThreatDefence/agentic-attack-detections): Blue hunt families for process ancestry, model API and MCP activity, and fast cross-stage behavior. Current fixture fields do not support those detections, so the app records them as untested.
