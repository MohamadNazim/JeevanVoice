import { NextRequest, NextResponse } from "next/server";
import { getSupabaseClient } from "@/lib/supabase";
import {
  getFallbackIncidents,
  updateFallbackIncident,
} from "@/lib/fallbackStore";
import { findNearestHospital } from "@/lib/hospitals";
import { Incident, IncidentStatus } from "@/types/incident";

export async function GET() {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("incidents")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(30);

      if (!error && data) {
        return NextResponse.json({ incidents: data, storage: "supabase" });
      }
      if (error) {
        console.error("[/api/incidents] GET Supabase error:", error.message);
      }
    } catch (err) {
      console.error("[/api/incidents] GET Supabase exception:", err);
    }
  }

  return NextResponse.json({
    incidents: getFallbackIncidents(),
    storage: "memory_fallback",
  });
}

export async function PATCH(req: NextRequest) {
  try {
    let body: {
      id?: string;
      status?: IncidentStatus;
      latitude?: number | null;
      longitude?: number | null;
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

    if (
      typeof body.latitude === "number" &&
      typeof body.longitude === "number" &&
      !Number.isNaN(body.latitude) &&
      !Number.isNaN(body.longitude)
    ) {
      patch.latitude = body.latitude;
      patch.longitude = body.longitude;
      const { hospital, etaMinutes } = findNearestHospital(
        body.latitude,
        body.longitude
      );
      patch.nearest_hospital = hospital.name;
      patch.hospital_lat = hospital.lat;
      patch.hospital_lng = hospital.lng;
      patch.eta_minutes = etaMinutes;
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from("incidents")
          .update(patch)
          .eq("id", body.id)
          .select()
          .single();

        if (!error && data) {
          return NextResponse.json({ incident: data, storage: "supabase" });
        }

        if (error && "location_name" in patch) {
          const { location_name: locName, ...withoutLocName } = patch;
          const retry = await supabase
            .from("incidents")
            .update(withoutLocName)
            .eq("id", body.id)
            .select()
            .single();
          if (!retry.error && retry.data) {
            return NextResponse.json({
              incident: { ...retry.data, location_name: locName ?? null },
              storage: "supabase",
            });
          }
        }
      } catch (err) {
        console.error("[/api/incidents] PATCH Supabase exception:", err);
      }
    }

    const updated = updateFallbackIncident(body.id, patch);
    if (!updated) {
      return NextResponse.json(
        {
          error: "Incident not found.",
          code: "NOT_FOUND",
          stage: "update_incident",
        },
        { status: 404 }
      );
    }
    return NextResponse.json({ incident: updated, storage: "memory_fallback" });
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
