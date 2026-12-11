# VioletLoop product direction

VioletLoop should help a Red and Blue team improve detection together. The desired loop is **plan → emulate → observe → investigate → identify the gap → change a detection → replay the same behavior → record evidence**. Red and Blue are separate roles for observation and measurement, then share evidence in a Purple review. A winner is not the output.

The user enters a goal and a fictional environment. The exercise coordinator must turn that brief into explicit, reviewable test objectives: agreed behavior, scope, expected telemetry source, expected detection, and a criterion for a useful retest. A brief alone is not an emulation plan. The current keyword matcher only chooses from a small local library; it does not understand an arbitrary environment or generate a threat-informed plan. The UI and README must say so.

## Current implementation

The app runs a four-step synthetic fixture. Red selects an abstract action; the arena generates one activity event and one normal event. Blue independently reviews visible events. A separate baseline analytic matches events with two non-routine cues. The review records telemetry visibility, analytic matches, Blue's event selections, and known synthetic ground truth. The findings distinguish absent telemetry, an analytic miss, an analytic false positive, a Blue review miss, and a Blue review false positive. A user can add one observed cue to the analytic and replay the exact Red plan and telemetry. The comparison shows both improvement and new noise.

This is an **offline prototype of one detection-validation slice**, not a full purple-team operation. It has no real telemetry ingestion, SIEM alert, analyst case, response action, ATT&CK-grounded emulation plan, or detection rule deployment. The run must never claim production coverage, detection latency, or response effectiveness. The optional Ollama Red and Blue decisions are constrained to local IDs. Baseline modes are deterministic demos.

## Next product milestones

1. Plan an exercise from a user goal and environment: chosen behavior, scope, expected event source and fields, expected analytic, and evidence checklist. Show the proposed plan for review before execution. Keep unsupported environments explicit.
2. Execute and review one behavior at a time. Record what Red intended, what the synthetic source emitted, what the analytic matched, what Blue investigated, and what remains unmeasured. Preserve the separation between observed telemetry and hidden truth until the joint review.
3. Make detection changes first-class artifacts with rule logic, source requirements, benign controls, version history, and regression replay. A cue rule is a temporary teaching example, not a production detection.
4. Produce a gap register with source, evidence, owner, proposed fix, and retest status. Classify visibility, analytic, alerting, triage, and response gaps separately. Only claim a stage was tested when the app has evidence for it.

## Research basis

- [Purple Team Exercise Framework v4](https://github.com/scythe-io/purple-team-exercise-framework/blob/master/PTEFv4.md): collaborative threat-informed planning, one behavior at a time, shared Blue results, detection engineering, and repeated validation.
- [DNB ART Purple Team Guide](https://www.dnb.nl/media/xqvduvqx/dnb-art-purple-team-guide-march-2026.pdf): learning goals, transparent Red/Blue collaboration, remediation, and replay.
- [Purple Team Exercise skill supplied by the user](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md): evidence matrix spanning telemetry, detection, analyst action, response, gaps, fixes, and retest.
