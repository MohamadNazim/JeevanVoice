import { Incident } from "@/types/incident";

// In-memory store used only when Supabase environment variables are absent.
const globalForStore = globalThis as unknown as {
  __jeevanVoiceIncidents?: Incident[];
};

export function getFallbackIncidents(): Incident[] {
  if (!globalForStore.__jeevanVoiceIncidents) {
    globalForStore.__jeevanVoiceIncidents = [];
  }
  return globalForStore.__jeevanVoiceIncidents;
}

export function addFallbackIncident(incident: Incident): void {
  const list = getFallbackIncidents();
  list.unshift(incident);
  if (list.length > 50) {
    list.pop();
  }
}

export function updateFallbackIncident(
  id: string,
  patch: Partial<Incident>
): Incident | null {
  const list = getFallbackIncidents();
  const idx = list.findIndex((item) => item.id === id);
  if (idx === -1) return null;
  list[idx] = { ...list[idx], ...patch };
  return list[idx];
}
