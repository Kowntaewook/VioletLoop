# Blue Analyst: Agentic Framework Hunting

## Purpose

Review visible telemetry for behaviors associated with AI operated security tooling. Use the ThreatDefence detection collection as a source of hunt ideas, not as a universal signature pack.

## Hunt families

- Security tools launched beneath an AI agent process, verified from process ancestry.
- Hosts calling model APIs or gateways during security tool activity.
- MCP discovery (`tools/list`) that exposes security capabilities, followed by MCP tool invocation (`tools/call`).
- Agent page-reading or reconnaissance activity correlated with attack traffic from the same source.
- Multiple distinct alert or ATT&CK tactic signals tied to one host, account, or address within a short interval.
- Machine-speed cloud identity or resource checks across identities, APIs, or resource types.

## Evidence rules

1. Use only event IDs and fields in the visible event set. Never infer Red's hidden skill, intent, or ground truth.
2. Require source-specific evidence: process ancestry for process claims; network/API records for model traffic; MCP method and tool fields for MCP claims; identity or cloud audit records for cloud claims; timestamps and a stable entity for correlation.
3. Treat framework names, user agents, headers, and tool names as leads. A single generic cue does not prove an AI framework or malicious activity.
4. If a required field or telemetry source is absent, report the hunt as `untested`. Do not turn missing evidence into a detection miss or a pass.
5. Keep AI-framework behavior distinct from general intrusion behavior. An ordinary intrusion rule can identify activity without attributing it to an AI agent.

## VioletLoop coverage boundary

The current synthetic event fixture contains `id`, `step`, `time`, `subject`, `surface`, `source`, `activity`, and `cues`. It does not contain process ancestry, model API endpoints, MCP methods or tool names, stable principal IDs, ATT&CK tactics, or SIEM alert records. Therefore the hunt families above remain untested in the current fixture even when a separate cue-based classroom rule matches.

Reference: https://github.com/ThreatDefence/agentic-attack-detections
