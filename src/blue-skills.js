import { readFileSync } from 'node:fs';

export const BLUE_SKILL_GUIDE = readFileSync(new URL('../skills/blue/agentic-framework-hunting.md', import.meta.url), 'utf8').trim();
export const BLUE_SKILL_VERSION = '1.0.0';
export const AGENTIC_DETECTION_SOURCE = 'https://github.com/ThreatDefence/agentic-attack-detections';

export const AGENTIC_HUNT_FAMILIES = [
  { id: 'process-ancestry', title: 'Security tool under an AI agent process', requiredFields: ['parentProcess', 'processName'] },
  { id: 'model-api-traffic', title: 'Model API traffic correlated with security activity', requiredFields: ['destinationHost', 'protocol', 'userAgent'] },
  { id: 'mcp-tool-chain', title: 'MCP tool discovery followed by tool invocation', requiredFields: ['protocol', 'method', 'toolName'] },
  { id: 'agent-stage-correlation', title: 'Fast multi-stage activity tied to one entity', requiredFields: ['principalId', 'attackTactic', 'time'] },
  { id: 'cloud-machine-speed', title: 'Machine-speed cloud identity or resource checks', requiredFields: ['principalId', 'operation', 'resourceType', 'time'] }
];

export function assessAgenticCoverage(events = []) {
  const fields = new Set(events.flatMap((event) => Object.keys(event ?? {})));
  return AGENTIC_HUNT_FAMILIES.map((family) => {
    const missingFields = family.requiredFields.filter((field) => !fields.has(field));
    return {
      id: family.id,
      title: family.title,
      source: AGENTIC_DETECTION_SOURCE,
      requiredFields: [...family.requiredFields],
      missingFields,
      status: missingFields.length ? 'untested' : 'evidence_available',
      tested: false,
      reason: missingFields.length
        ? `Required telemetry fields are absent: ${missingFields.join(', ')}.`
        : 'Required fields are present, but this prototype has no executable analytic for this hunt.'
    };
  });
}
