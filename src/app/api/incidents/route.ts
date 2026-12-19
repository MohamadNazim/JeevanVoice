import { NextRequest, NextResponse } from "next/server";
import {
  listActiveIncidents,
  patchIncident,
} from "@/lib/incidentStore";
import { getFallbackIncidents } from "@/lib/fallbackStore";
import { matchHospitalForIncident } from "@/lib/hospitalMatcher";
import { releaseAllUnits, releaseUnitById, releaseUnitByIncidentId } from "@/lib/ambulanceFleet";
import { resetHospitalAvailability } from "@/lib/hospitalAvailability";
import { DriverStatus, Incident, IncidentStatus } from "@/types/incident";

export async function GET() {
  const { incidents, storage } = await listActiveIncidents();
  return NextResponse.json({ incidents, storage });
}

export async function PATCH(req: NextRequest) {
  try {
    let body: {
      id?: string;
      status?: IncidentStatus;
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

    const patch: Partial<Incident> = {};
    if (body.status) patch.status = body.status;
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

    if (body.driver_status) {
      patch.driver_status = body.driver_status;
      if (body.driver_status === "ACCEPTED" || body.driver_status === "ARRIVED_SCENE") {
        patch.status = "DISPATCHED";
      } else if (body.driver_status === "TRANSPORTING") {
        patch.status = "EN_ROUTE";
      } else if (body.driver_status === "HANDOVER_COMPLETE") {
        if (typeof body.unit_id === "string" && body.unit_id.trim()) {
          releaseUnitById(body.unit_id.trim());
        } else {
          patch.status = "RESOLVED";
          releaseUnitByIncidentId(body.id);
        }
      }
    }
    if (body.driver_brief_text !== undefined) {
      patch.driver_brief_text = body.driver_brief_text;
    }
    if (body.dispatched_at !== undefined) {
      patch.dispatched_at = body.dispatched_at;
    }

    if (body.status === "RESOLVED") {
      releaseUnitByIncidentId(body.id);
    }

    if (
      body.rematch_hospital ||
      (typeof body.latitude === "number" &&
        typeof body.longitude === "number" &&
        !Number.isNaN(body.latitude) &&
        !Number.isNaN(body.longitude))
    ) {
      const { incidents } = await listActiveIncidents();
      const existing = incidents.find((i) => i.id === body.id);
      const targetLat =
        typeof body.latitude === "number" && !Number.isNaN(body.latitude)
          ? body.latitude
          : existing?.latitude ?? null;
      const targetLng =
        typeof body.longitude === "number" && !Number.isNaN(body.longitude)
          ? body.longitude
          : existing?.longitude ?? null;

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
