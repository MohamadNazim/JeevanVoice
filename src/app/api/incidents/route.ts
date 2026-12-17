import { NextRequest, NextResponse } from "next/server";
import {
  listActiveIncidents,
  patchIncident,
} from "@/lib/incidentStore";
import { getFallbackIncidents } from "@/lib/fallbackStore";
import { matchHospitalForIncident } from "@/lib/hospitalMatcher";
import { Incident, IncidentStatus } from "@/types/incident";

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

    if (
      typeof body.latitude === "number" &&
      typeof body.longitude === "number" &&
      !Number.isNaN(body.latitude) &&
      !Number.isNaN(body.longitude)
    ) {
      patch.latitude = body.latitude;
      patch.longitude = body.longitude;
      const { incidents } = await listActiveIncidents();
      const existing = incidents.find((i) => i.id === body.id);
      const match = await matchHospitalForIncident({
        latitude: body.latitude,
        longitude: body.longitude,
        severity: existing?.severity ?? "AMBER",
        injuries: existing?.injuries ?? [],
        clinicalFlags: existing?.clinical_flags,
      });
      patch.recommended_hospital = match.recommended_hospital;
      patch.stabilization_hospital = match.stabilization_hospital;
      patch.hospital_match_reason = match.hospital_match_reason;
      patch.nearest_hospital = match.recommended_hospital?.name ?? null;
      patch.hospital_lat = match.recommended_hospital?.lat ?? null;
      patch.hospital_lng = match.recommended_hospital?.lng ?? null;
      patch.eta_minutes = match.recommended_hospital?.eta_minutes ?? null;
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
  return NextResponse.json({ ok: true });
}
