# VioletLoop product direction

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The confirmed starting user is an individual who wants to build and run AI-assisted purple-team exercises. The needs of a multi-person security team are still an open product decision.

## Product Purpose

VioletLoop should help Red and Blue improve detection together. The intended loop is **plan → emulate → observe → investigate → identify the gap → change a detection → replay the same behavior → record evidence**. Red and Blue are separate roles for observation and measurement, then share evidence in a Purple review. A winner is not the output.

## Positioning

The intended mechanism is a local, brief-driven workspace that records Red behavior, telemetry, rule matches, and Blue review separately, then compares a fixed-input retest. Its current synthetic implementation demonstrates only one slice of that workflow. No claim of production coverage or superiority over another tool has been established.

## Operating Context

The user writes a goal and describes a fictional environment in an English-language browser UI. A local Node.js server runs the exercise, saves JSON records on the user's machine, and can call a local Ollama model when selected. The current keyword matcher chooses from a small local behavior library; it does not understand an arbitrary environment or generate a threat-informed emulation plan. Four example briefs populate the form. Unsupported briefs return an explicit error.

## Capabilities and Constraints

The app runs a four-step synthetic fixture. Red selects an abstract action; the arena generates one activity event and one normal event. Blue independently reviews visible events. A separate baseline analytic matches events with two non-routine cues. The review records telemetry visibility, analytic matches, Blue's event selections, and known synthetic ground truth. Findings distinguish absent telemetry, an analytic miss, an analytic false positive, a Blue review miss, and a Blue review false positive. A user can add one observed cue to the analytic and replay the exact Red plan and telemetry. The comparison shows both improvement and new noise.

This is an **offline prototype of one detection-validation slice**, not a full purple-team operation. It has no real telemetry ingestion, SIEM alert, analyst case, response action, ATT&CK-grounded emulation plan, or detection rule deployment. The run must never claim production coverage, detection latency, or response effectiveness. The optional Ollama Red and Blue decisions are constrained to local IDs. Baseline modes are deterministic demos.

## Brand Commitments

The product name is VioletLoop. The user requested an English-only frontend, a black and purple palette, and ARTEX as a reference for the interface's density and material character. The mark is the existing interwoven V in `public/mark.svg`.

## Evidence on Hand

`src/scenarios.js` contains fictional Identity, Endpoint, Cloud, SaaS, and telemetry-gap fixtures. `docs/images/` contains screenshots captured from an actual local Baseline run and retest. `docs/RESEARCH.md` records the methodology and measurement limits; `docs/VALIDATION.md` records local tests and a historical Ollama comparison. There is no production telemetry or evidence of real-world detection coverage.

## Product Principles

1. Plan an observable behavior and expected evidence before judging it.
2. Separate source visibility, analytic matching, Blue review, alert delivery, and response; mark unmeasured stages explicitly.
3. Make every claimed improvement traceable to a recorded change and a replay with fixed inputs.
4. Keep the synthetic demo and actual operational capability clearly labeled.

## Next product milestones

1. Plan an exercise from a user goal and environment: chosen behavior, scope, expected event source and fields, expected analytic, and evidence checklist. Show the proposed plan for review before execution. Keep unsupported environments explicit.
2. Execute and review one behavior at a time. Record what Red intended, what the synthetic source emitted, what the analytic matched, what Blue investigated, and what remains unmeasured. Preserve the separation between observed telemetry and hidden truth until the joint review.
3. Make detection changes first-class artifacts with rule logic, source requirements, benign controls, version history, and regression replay. A cue rule is a temporary teaching example, not a production detection.
4. Produce a gap register with source, evidence, owner, proposed fix, and retest status. Classify visibility, analytic, alerting, triage, and response gaps separately. Only claim a stage was tested when the app has evidence for it.

## Research basis

- [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md): collaborative threat-informed planning, one behavior at a time, shared Blue results, detection engineering, and repeated validation.
- [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf): learning goals, transparent Red/Blue collaboration, remediation, and replay.
- [Purple Team Exercise skill supplied by the user](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md): evidence matrix spanning telemetry, detection, analyst action, response, gaps, fixes, and retest.
