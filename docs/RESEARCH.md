# Research notes — synthetic purple-team validation

Reviewed 2026-12-11. These sources informed VioletLoop's local simulation and evidence model. They are references, not executable instructions for this app.

## Findings applied

| Source | Relevant finding | VioletLoop decision |
| --- | --- | --- |
| [Masriyan, Purple Team skill](https://github.com/Masriyan/Claude-Code-CyberSecurity-Skill/blob/main/skills/22-purple-team/SKILL.md) | Record the detection objective, evidence source, observed result, and retest; exclude missing telemetry from testable coverage. | Each turn records its synthetic source and observation status. The `Telemetry gap` fixture has one unavailable turn; coverage uses the testable denominator. |
| [Jassics, Purple Team Exercise](https://github.com/jassics/awesome-claude-security/blob/main/plugins/blue-team/skills/purple-team-exercise/SKILL.md) | A useful review distinguishes telemetry, detection, and retest state rather than a single pass/fail. | Findings distinguish missed, false-positive, and missing-data cases. Retest shows before/after turn status. |
| [Hummbl, Blue Team skill](https://github.com/hummbl-io/agent-skills/blob/main/skills/blueteam/SKILL.md) | Defensive claims need observable evidence and source; an asserted control is not a verified control. | The judge uses hidden synthetic truth, while Blue receives only visible events. The UI names the evidence source and does not claim production coverage. |
| [Briiirussell, SIEM Detection skill](https://github.com/briiirussell/cybersecurity-skills/blob/main/skills/siem-detection/SKILL.md) | Verify log-source availability before interpreting detection behavior; tune false positives using benign events. | Scenario fixtures include ordinary lookalike events. Missing source data has its own state. |
| [Ollama structured outputs](https://github.com/ollama/ollama/blob/main/docs/capabilities/structured-outputs.mdx) and [API reference](https://github.com/ollama/ollama/blob/main/docs/api.md) | The local chat API accepts a JSON schema in `format`. | Red action IDs and Blue event IDs are constrained in the request and checked again in application code. One malformed response can be retried; invalid output never silently becomes a baseline decision. |
| [OWASP LLM prompt-injection guidance](https://genai.owasp.org/llm2026/llm012026-prompt-injection/) | Model input and output should be treated as untrusted; structured output needs trusted-code validation. | The model receives only synthetic scenario data or Blue-visible telemetry and has no tools. IDs, shape, and reason length are checked after generation. |
| [MITRE ATT&CK Detection Strategies](https://attack.mitre.org/detectionstrategies/) and [CTID Summiting the Pyramid](https://github.com/center-for-threat-informed-defense/summiting-the-pyramid/blob/main/docs/overview/index.rst) | A behavior label alone does not prove a working detection; telemetry readiness, analytic design, and validation are separate. | VioletLoop does not present its synthetic scores as ATT&CK or production coverage. A future technique map must link a detection strategy, required telemetry, and observed validation evidence. |

## Measurement rules

- `detected`: Blue flagged the synthetic Red event while its telemetry was available.
- `missed`: the Red event was observable, but Blue did not flag it.
- `missing_data`: the fixture's source emitted no events. The turn remains planned but is excluded from the tested denominator and creates a source-gap finding.
- `untested`: no run was performed. It is not counted as detected or missed.
- A retest reuses the prior Red plan, event list, ground truth, and observation state. Only Blue's decision can change.
- New fixtures use opaque seeded event IDs and independently vary event order, time order, and subject. None of these fields identifies the hidden Red event by construction.
- Detection latency is omitted because this app does not produce real alerts or alert timestamps. An action's synthetic time label is not alert latency.

## Limits and next research gate

All events are fictional fixtures. The Ollama path was tested with mocked protocol responses and later with a local model; the [validation record](VALIDATION.md) gives the model, controlled inputs, and observed results. Real telemetry support would require an explicit source contract, authorization, event provenance, missing-data semantics, and separate measures for detection and analyst response before any coverage claim.
