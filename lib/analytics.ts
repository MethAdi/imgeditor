export type AnalyticsEvent = {      // defines what thwe event looks like 
  tool: string;
  action: string;
  ts: number;
  durationMs?: number;
};

const ANALYTICS_STORAGE_KEY = "imgeditor.analytics.v1";
const MAX_EVENTS = 5000;        //max number of  events

export function trackEvent(     //records new events and saves into browserrs memory
  tool: string,
  action: string,
  durationMs?: number,
): void {
  try {
    const raw = localStorage.getItem(ANALYTICS_STORAGE_KEY);
    const events: AnalyticsEvent[] = raw ? JSON.parse(raw) : [];

    events.push({    // add new events
      tool,
      action,
      ts: Date.now(),
      durationMs:
        typeof durationMs === "number" && Number.isFinite(durationMs)
          ? Math.max(0, Math.round(durationMs))  // no negative duration
          : undefined,
    });

    const trimmed =
      events.length > MAX_EVENTS ? events.slice(-MAX_EVENTS) : events;
    localStorage.setItem(ANALYTICS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch (error) {
    console.error("Failed to store analytics event", error);
  }
}

export function getEvents(): AnalyticsEvent[] {
  try {
    const raw = localStorage.getItem(ANALYTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AnalyticsEvent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearEvents(): void {
  localStorage.removeItem(ANALYTICS_STORAGE_KEY);
}
