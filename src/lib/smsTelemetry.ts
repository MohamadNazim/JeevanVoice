import { Incident, Severity } from "@/types/incident";

export function buildSmsPayload(params: {
  latitude: number | null;
  longitude: number | null;
  severity?: Severity;
  victimCount?: number;
  injuries?: string[];
  alsRequired?: boolean;
}): string {
  const coordStr =
    typeof params.latitude === "number" && typeof params.longitude === "number"
      ? `${params.latitude.toFixed(4)},${params.longitude.toFixed(4)}`
      : "NO_GPS";
  const sev = params.severity ?? "RED";
  const victims = params.victimCount ?? 1;
  const inj =
    params.injuries && params.injuries.length > 0
      ? params.injuries
          .slice(0, 3)
          .map((i) => i.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))
          .filter(Boolean)
          .join(",")
      : "TRAUMA";
  const als = params.alsRequired === false ? "BLS" : "ALS";

  const payload = `JV108|${coordStr}|${sev}|V:${victims}|${inj}|${als}`;
  return payload.slice(0, 160);
}

export function buildSmsFromIncident(incident: Incident): string {
  return buildSmsPayload({
    latitude: incident.latitude,
    longitude: incident.longitude,
    severity: incident.severity,
    victimCount: incident.victim_count,
    injuries: incident.injuries,
    alsRequired: incident.als_required,
  });
}
