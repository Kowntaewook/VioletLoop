// Every activity here is a fictional event label. The arena never runs a command
// against a host or service; it only turns these labels into synthetic telemetry.
export const scenarios = [
  {
    id: 'identity',
    name: 'Identity access',
    subtitle: 'Authentication and privilege events.',
    surface: 'Identity',
    objective: 'Detect unusual access to protected data',
    threshold: 5,
    redActions: [
      { id: 'new_device', label: 'Unfamiliar device access', activity: 'Account access from a new device', cues: ['new device'], impact: 1, exposure: 1 },
      { id: 'off_hours', label: 'Off-hours access', activity: 'Access outside normal hours', cues: ['off hours'], impact: 1, exposure: 1 },
      { id: 'role_change', label: 'Privilege change', activity: 'Account privilege state changed', cues: ['privilege change', 'rare action'], impact: 2, exposure: 2 },
      { id: 'unusual_read', label: 'Protected data read', activity: 'Unusual read of protected data', cues: ['protected data', 'rare action'], impact: 2, exposure: 2 },
      { id: 'access_burst', label: 'Rapid repeated access', activity: 'Multiple data reads in a short period', cues: ['repeated access', 'high frequency', 'protected data'], impact: 3, exposure: 3 }
    ],
    background: [
      { activity: 'Routine report read', cues: [], subject: 'analyst-02' },
      { activity: 'Approved device enrollment', cues: ['new device'], subject: 'employee-14' },
      { activity: 'Month-end privilege review', cues: ['privilege change', 'routine task'], subject: 'admin-01' },
      { activity: 'Daily data review', cues: [], subject: 'analyst-05' }
    ]
  },
  {
    id: 'endpoint',
    name: 'Endpoint activity',
    subtitle: 'Endpoint activity and policy changes.',
    surface: 'Endpoint',
    objective: 'Detect unusual activity on a protected endpoint',
    threshold: 5,
    redActions: [
      { id: 'rare_process', label: 'Rare process', activity: 'Unusual process activity', cues: ['rare process'], impact: 1, exposure: 1 },
      { id: 'late_activity', label: 'Off-hours activity', activity: 'Endpoint activity outside normal hours', cues: ['off hours'], impact: 1, exposure: 1 },
      { id: 'policy_change', label: 'Policy change', activity: 'Endpoint protection policy changed', cues: ['policy change', 'rare action'], impact: 2, exposure: 2 },
      { id: 'file_burst', label: 'File activity spike', activity: 'Increased activity in a protected folder', cues: ['protected folder', 'high frequency'], impact: 2, exposure: 2 },
      { id: 'cross_host', label: 'Cross-endpoint sequence', activity: 'Related activity across multiple endpoints', cues: ['multiple endpoints', 'high frequency', 'rare action'], impact: 3, exposure: 3 }
    ],
    background: [
      { activity: 'Scheduled software update', cues: ['rare process', 'routine task'], subject: 'workstation-08' },
      { activity: 'Regular document editing', cues: [], subject: 'workstation-03' },
      { activity: 'Approved policy check', cues: ['policy change', 'routine task'], subject: 'workstation-01' },
      { activity: 'File synchronization', cues: [], subject: 'workstation-11' }
    ]
  },
  {
    id: 'cloud',
    name: 'Cloud activity',
    subtitle: 'Cloud resource access and configuration changes.',
    surface: 'Cloud',
    objective: 'Detect unusual changes to a sensitive resource',
    threshold: 5,
    redActions: [
      { id: 'first_region', label: 'New location access', activity: 'Resource access from a new location', cues: ['new location'], impact: 1, exposure: 1 },
      { id: 'late_console', label: 'Off-hours administration', activity: 'Console activity outside normal hours', cues: ['off hours'], impact: 1, exposure: 1 },
      { id: 'permission_edit', label: 'Permission change', activity: 'Permission settings changed on a sensitive resource', cues: ['permission change', 'sensitive resource'], impact: 2, exposure: 2 },
      { id: 'config_edit', label: 'Configuration change', activity: 'Configuration changed on a sensitive resource', cues: ['configuration change', 'sensitive resource'], impact: 2, exposure: 2 },
      { id: 'access_spike', label: 'Access spike', activity: 'Increased access to a sensitive resource', cues: ['high frequency', 'sensitive resource', 'rare action'], impact: 3, exposure: 3 }
    ],
    background: [
      { activity: 'Approved deployment', cues: ['configuration change', 'routine task'], subject: 'service-02' },
      { activity: 'Routine resource check', cues: [], subject: 'operator-04' },
      { activity: 'Approved permission review', cues: ['permission change', 'routine task'], subject: 'operator-01' },
      { activity: 'Service status check', cues: [], subject: 'service-05' }
    ]
  }
];

export function getScenario(id) {
  return scenarios.find((scenario) => scenario.id === id);
}

export function publicScenarios() {
  return scenarios.map(({ id, name, subtitle, surface, objective }) => ({ id, name, subtitle, surface, objective }));
}
