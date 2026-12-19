import { NextRequest, NextResponse } from "next/server";
import {
  listActiveIncidents,
  patchIncident,
} from "@/lib/incidentStore";
import { getFallbackIncidents } from "@/lib/fallbackStore";
import { matchHospitalForIncident } from "@/lib/hospitalMatcher";
import { releaseAllUnits, releaseUnitById, releaseUnitByIncidentId } from "@/lib/ambulanceFleet";
import { resetHospitalAvailability } from "@/lib/hospitalAvailability";
import {
  AssignedAmbulanceInfo,
  DriverStatus,
  Incident,
  IncidentStatus,
} from "@/types/incident";

function normalizeDriverStatus(s: string): DriverStatus {
  if (s === "ACCEPTED") return "EN_ROUTE";
  if (s === "ARRIVED_SCENE") return "ARRIVED_ON_SCENE";
  return s as DriverStatus;
}

function computeIncidentRollup(units: AssignedAmbulanceInfo[]): {
  incidentStatus: IncidentStatus;
  statusSummary: string;
} {
  if (units.length === 0) {
    return { incidentStatus: "REPORTED", statusSummary: "Awaiting Unit" };
  }
  const counts = {
    handover: 0,
    transporting: 0,
    arrived: 0,
    enRoute: 0,
    dispatched: 0,
    standby: 0,
  };
  for (const u of units) {
    const st = normalizeDriverStatus(u.driver_status ?? "STANDBY");
    if (st === "HANDOVER_COMPLETE") counts.handover += 1;
    else if (st === "TRANSPORTING") counts.transporting += 1;
    else if (st === "ARRIVED_ON_SCENE") counts.arrived += 1;
    else if (st === "EN_ROUTE") counts.enRoute += 1;
    else if (st === "DISPATCHED") counts.dispatched += 1;
    else counts.standby += 1;
  }

  const total = units.length;
  const parts: string[] = [];
  if (counts.handover > 0) parts.push(`${counts.handover}/${total} Handover`);
  if (counts.transporting > 0) parts.push(`${counts.transporting}/${total} Transporting`);
  if (counts.arrived > 0) parts.push(`${counts.arrived} Arrived`);
  if (counts.enRoute > 0) parts.push(`${counts.enRoute} En Route`);
  if (counts.dispatched > 0) parts.push(`${counts.dispatched} Dispatched`);
  if (counts.standby > 0) parts.push(`${counts.standby} Standby`);

  let incidentStatus: IncidentStatus = "REPORTED";
  if (counts.handover === total) {
    incidentStatus = "RESOLVED";
  } else if (counts.transporting > 0 || counts.arrived > 0 || counts.enRoute > 0) {
    incidentStatus = "EN_ROUTE";
  } else if (counts.dispatched > 0) {
    incidentStatus = "DISPATCHED";
  }

  return {
    incidentStatus,
    statusSummary: parts.join(" · ") || "Standby",
  };
}

export async function GET() {
  const { incidents, storage } = await listActiveIncidents();
  return NextResponse.json({ incidents, storage });
}

export async function PATCH(req: NextRequest) {
  try {
    let body: {
      id?: string;
      action?: "update_unit_status" | "transmit";
      status?: IncidentStatus | DriverStatus;
      latitude?: number | null;
      longitude?: number | null;
      accuracy?: number | null;
      is_manual_pin?: boolean;
      location_name?: string | null;
      transcript?: string;
      spoken_response?: string;
      rematch_hospital?: boolean;
      driver_status?: DriverStatus;
      driver_brief_text?: string | null;
      dispatched_at?: string | null;
      unit_id?: string;
    };

    try {
      body = (await req.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", code: "BAD_JSON", stage: "parse_request" },
        { status: 400 }
      );
    }

    if (!body.id) {
      return NextResponse.json(
        { error: "id is required.", code: "MISSING_ID", stage: "validate_input" },
        { status: 400 }
      );
    }

    const { incidents } = await listActiveIncidents();
    const existing = incidents.find((i) => i.id === body.id);
    if (!existing) {
      return NextResponse.json(
        { error: "Incident not found.", code: "NOT_FOUND", stage: "lookup" },
        { status: 404 }
      );
    }

    const patch: Partial<Incident> = {};
    const nowIso = new Date().toISOString();
    const existingUnits: AssignedAmbulanceInfo[] =
      existing.assigned_units && existing.assigned_units.length > 0
        ? existing.assigned_units
        : existing.assigned_ambulance
        ? [existing.assigned_ambulance]
        : [];

    if (typeof body.transcript === "string") patch.transcript = body.transcript;
    if (typeof body.spoken_response === "string") {
      patch.spoken_response = body.spoken_response;
    }
    if (body.location_name !== undefined) {
      patch.location_name = body.location_name;
    }
    if (body.accuracy !== undefined) {
      patch.accuracy = body.accuracy;
    }
    if (typeof body.is_manual_pin === "boolean") {
      patch.is_manual_pin = body.is_manual_pin;
    }
    if (body.driver_brief_text !== undefined) {
      patch.driver_brief_text = body.driver_brief_text;
    }
    if (body.dispatched_at !== undefined) {
      patch.dispatched_at = body.dispatched_at;
    }

    // 1. Transmit action (single unit or all STANDBY units)
    if (
      body.action === "transmit" ||
      (body.status === "DISPATCHED" && !body.driver_status && !body.action)
    ) {
      const targetUnitId = body.unit_id?.trim() || null;
      const newLogs = [...(existing.unit_audit_log ?? [])];
      const updatedUnits = existingUnits.map((u) => {
        const shouldTransmit = targetUnitId
          ? u.unit_id === targetUnitId
          : (u.driver_status ?? "STANDBY") === "STANDBY";
        if (!shouldTransmit) return u;
        newLogs.push(`${u.unit_id} transmitted to Driver MDT`);
        return {
          ...u,
          driver_status: "DISPATCHED" as DriverStatus,
          transmitted_at: nowIso,
          status_timestamps: {
            ...(u.status_timestamps ?? { updated_at: nowIso }),
            dispatched_at: nowIso,
            updated_at: nowIso,
          },
          unit_timeline: [
            ...(u.unit_timeline ?? []),
            {
              status: "DISPATCHED" as DriverStatus,
              timestamp: nowIso,
              note: `${u.unit_id} transmitted to Driver MDT`,
            },
          ],
        };
      });
      const rollup = computeIncidentRollup(updatedUnits);
      patch.assigned_units = updatedUnits;
      patch.assigned_ambulance = updatedUnits[0] ?? existing.assigned_ambulance;
      patch.status = rollup.incidentStatus;
      patch.status_summary = rollup.statusSummary;
      patch.unit_audit_log = newLogs;
      if (!existing.dispatched_at) patch.dispatched_at = nowIso;
    }

    // 2. Unit-scoped status lifecycle update
    const requestedUnitStatus: DriverStatus | undefined =
      body.action === "update_unit_status" && body.status
        ? normalizeDriverStatus(body.status)
        : body.driver_status
        ? normalizeDriverStatus(body.driver_status)
        : undefined;

    if (requestedUnitStatus) {
      const targetUnitId =
        body.unit_id?.trim() ||
        (existingUnits.length === 1 ? existingUnits[0].unit_id : undefined);

      if (targetUnitId && existingUnits.length > 0) {
        const newLogs = [...(existing.unit_audit_log ?? [])];
        const updatedUnits = existingUnits.map((u) => {
          if (u.unit_id !== targetUnitId) return u;
          const prevTs = u.status_timestamps ?? { updated_at: nowIso };
          const nextTs = {
            ...prevTs,
            updated_at: nowIso,
            ...(requestedUnitStatus === "DISPATCHED" ? { dispatched_at: nowIso } : {}),
            ...(requestedUnitStatus === "EN_ROUTE" ? { en_route_at: nowIso } : {}),
            ...(requestedUnitStatus === "ARRIVED_ON_SCENE" ? { arrived_at: nowIso } : {}),
            ...(requestedUnitStatus === "TRANSPORTING" ? { transporting_at: nowIso } : {}),
            ...(requestedUnitStatus === "HANDOVER_COMPLETE" ? { handover_at: nowIso } : {}),
          };
          const label = requestedUnitStatus.replace(/_/g, " ");
          newLogs.push(`${u.unit_id} marked ${label}`);
          return {
            ...u,
            driver_status: requestedUnitStatus,
            status_timestamps: nextTs,
            unit_timeline: [
              ...(u.unit_timeline ?? []),
              {
                status: requestedUnitStatus,
                timestamp: nowIso,
                note: `${u.unit_id} marked ${label}`,
              },
            ],
          };
        });

        if (requestedUnitStatus === "HANDOVER_COMPLETE") {
          releaseUnitById(targetUnitId);
        }

        const rollup = computeIncidentRollup(updatedUnits);
        patch.assigned_units = updatedUnits;
        patch.assigned_ambulance = updatedUnits[0] ?? existing.assigned_ambulance;
        patch.status = rollup.incidentStatus;
        patch.status_summary = rollup.statusSummary;
        patch.unit_audit_log = newLogs;
        if (updatedUnits.length === 1) {
          patch.driver_status = requestedUnitStatus;
        }
      } else {
        // Fallback when no assigned_units array exists
        patch.driver_status = requestedUnitStatus;
        if (requestedUnitStatus === "HANDOVER_COMPLETE") {
          patch.status = "RESOLVED";
          releaseUnitByIncidentId(body.id);
        }
      }
    } else if (body.status && body.action !== "transmit" && body.status !== "DISPATCHED") {
      patch.status = body.status as IncidentStatus;
      if (body.status === "RESOLVED") {
        releaseUnitByIncidentId(body.id);
      }
    }

    if (
      body.rematch_hospital ||
      (typeof body.latitude === "number" &&
        typeof body.longitude === "number" &&
        !Number.isNaN(body.latitude) &&
        !Number.isNaN(body.longitude))
    ) {
      const targetLat =
        typeof body.latitude === "number" && !Number.isNaN(body.latitude)
          ? body.latitude
          : existing.latitude ?? null;
      const targetLng =
        typeof body.longitude === "number" && !Number.isNaN(body.longitude)
          ? body.longitude
          : existing.longitude ?? null;

      if (typeof body.latitude === "number" && typeof body.longitude === "number") {
        patch.latitude = body.latitude;
        patch.longitude = body.longitude;
      }

      const match = await matchHospitalForIncident({
        incidentId: body.id,
        latitude: targetLat,
        longitude: targetLng,
        severity: existing?.severity ?? "AMBER",
        injuries: existing?.injuries ?? [],
        clinicalFlags: existing?.clinical_flags,
        victimCount: existing?.victim_count ?? 1,
        criticalVictimCount: existing?.critical_victim_count,
        skipAmbulanceAssignment: Boolean(existing?.assigned_ambulance),
      });
      patch.recommended_hospital = match.recommended_hospital;
      patch.stabilization_hospital = match.stabilization_hospital;
      patch.hospital_match_reason = match.hospital_match_reason;
      patch.hospital_audit = match.hospital_audit;
      patch.partial_capability_match = match.partial_capability_match;
      patch.nearest_hospital = match.recommended_hospital?.name ?? null;
      patch.hospital_lat = match.recommended_hospital?.lat ?? null;
      patch.hospital_lng = match.recommended_hospital?.lng ?? null;
      patch.eta_minutes = match.recommended_hospital?.eta_minutes ?? null;
      if (!existing?.assigned_ambulance && match.assigned_ambulance) {
        patch.assigned_ambulance = match.assigned_ambulance;
        patch.ambulance_unit_id = match.ambulance_unit_id;
        patch.ambulance_audit = match.ambulance_audit;
      }
    }

    const { incident, storage } = await patchIncident(body.id, patch);
    if (!incident) {
      return NextResponse.json(
        {
          error: "Incident not found.",
          code: "NOT_FOUND",
          stage: "update_incident",
        },
        { status: 404 }
      );
    }
    return NextResponse.json({ incident, storage });
  } catch (err) {
    console.error("[/api/incidents] PATCH fatal error:", err);
    return NextResponse.json(
      {
        error: "Failed to update incident.",
        code: "PATCH_INTERNAL_ERROR",
        stage: "unhandled",
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const list = getFallbackIncidents();
  list.length = 0;
  releaseAllUnits();
  resetHospitalAvailability();
  return NextResponse.json({ ok: true });
}
