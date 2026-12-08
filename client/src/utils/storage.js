export const STORAGE_KEY = 'gasguard_console_state_v1';
export const MAX_HISTORY_POINTS = 60;
export const MAX_AUDIT_LOGS = 50;

export function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function saveConsoleState(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...state,
        history: Array.isArray(state.history)
          ? state.history.slice(-MAX_HISTORY_POINTS)
          : [],
        auditLogs: Array.isArray(state.auditLogs)
          ? state.auditLogs.slice(0, MAX_AUDIT_LOGS)
          : [],
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getEventKey(event, fallbackIdx = 0) {
  if (!event) return `ev-${fallbackIdx}`;
  if (event.id !== undefined && event.id !== null) return `id-${event.id}`;
  const state = event.valve_state || event.valveState || '';
  const trigger = event.trigger_source || event.trigger || '';
  const ts = event.created_at || event.timestamp || '';
  const val = event.ppm ?? event.sensor_ppm ?? '';
  return `${state}|${trigger}|${ts}|${val}`;
}

export function mergeEvents(incoming, existing) {
  const map = new Map();
  [
    ...(Array.isArray(incoming) ? incoming : []),
    ...(Array.isArray(existing) ? existing : []),
  ].forEach((item, idx) => {
    if (!item) return;
    const key = getEventKey(item, idx);
    if (!map.has(key)) {
      map.set(key, item);
    }
  });
  return Array.from(map.values()).slice(0, MAX_AUDIT_LOGS);
}

export function createDangerLogEntry(deviceId, ppm, triggeredAt = new Date()) {
  return {
    id: `danger-${triggeredAt.getTime()}`,
    valve_state: 'DANGER',
    trigger_source: 'MQ2_LEAK_ALARM',
    ppm,
    description: `DANGER alarm triggered on ${deviceId} at ${ppm} PPM.`,
    created_at: triggeredAt.toISOString(),
  };
}