import { NextRequest, NextResponse } from "next/server";
import {
  Incident,
  LanguageCode,
  Modality,
  VoiceTurnRequest,
} from "@/types/incident";
import { runClinicalEngine } from "@/lib/clinicalEngine";
import { matchHospitalForIncident } from "@/lib/hospitalMatcher";
import { checkCrossCallerDeduplication } from "@/lib/deduplication";
import {
  getIncidentById,
  listActiveIncidents,
  patchIncident,
  saveNewIncident,
} from "@/lib/incidentStore";
import { synthesizeSpeechCascade } from "@/lib/tts";

async function geocodeTamilNaduLocation(
  place: string
): Promise<{ lat: number; lng: number; location_name: string } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
      `${place}, Tamil Nadu, India`
    )}&viewbox=76.2,8.0,80.4,13.6&bounded=1&limit=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": "JeevanVoice-Emergency-Dispatch/1.0" },
    });
    if (!res.ok) return null;
    const arr = (await res.json()) as {
      lat: string;
      lon: string;
      display_name: string;
    }[];
    if (!arr?.[0]) return null;
    return {
      lat: Number(arr[0].lat),
      lng: Number(arr[0].lon),
      location_name: arr[0].display_name.split(",").slice(0, 2).join(",").trim(),
    };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  try {
    let body: Partial<VoiceTurnRequest>;
    try {
      body = (await req.json()) as Partial<VoiceTurnRequest>;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", code: "BAD_JSON", stage: "parse_request" },
        { status: 400 }
      );
    }

    const transcript = (body.transcript ?? "").trim();
    if (!transcript) {
      return NextResponse.json(
        {
          error: "Transcript is required.",
          code: "MISSING_TRANSCRIPT",
          stage: "validate_input",
        },
        { status: 400 }
      );
    }

    const language: LanguageCode =
      body.language === "ta" || body.language === "hi" ? body.language : "en";
    const modality: Modality = body.modality === "text" ? "text" : "voice";
    const callerSessionId =
      body.caller_session_id?.trim() || `sess-${crypto.randomUUID().slice(0, 8)}`;

    const hasCoords =
      typeof body.latitude === "number" &&
      !Number.isNaN(body.latitude) &&
      typeof body.longitude === "number" &&
      !Number.isNaN(body.longitude);

    let lat: number | null = hasCoords ? (body.latitude as number) : null;
    let lng: number | null = hasCoords ? (body.longitude as number) : null;
    let locName: string | null =
      typeof body.location_name === "string" && body.location_name.trim()
        ? body.location_name.trim()
        : null;

    const activeIncident = body.active_incident_id
      ? await getIncidentById(body.active_incident_id)
      : null;

    const clinical = await runClinicalEngine({
      transcript,
      language,
      activeIncident,
      recentTurns: body.recent_turns,
    });

    // 1. GREETING_OR_UNCLEAR -> No incident created
    if (clinical.turn_intent === "GREETING_OR_UNCLEAR" && !activeIncident) {
      const tts =
        modality === "voice"
          ? await synthesizeSpeechCascade(clinical.spoken_response, language)
          : {
              audioBase64: null,
              mimeType: null,
              provider: null,
              tts_status: "ok" as const,
            };
      return NextResponse.json({
        turn_intent: clinical.turn_intent,
        incident: null,
        deduplicated: false,
        escalated: false,
        spoken_response: clinical.spoken_response,
        reply: clinical.spoken_response,
        guidance_steps: [],
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        latency_ms: Date.now() - startedAt,
      });
    }

    // 2. FOLLOWUP_QUESTION / UPDATE_CURRENT_INCIDENT / STATUS_CHECK on active incident
    if (
      activeIncident &&
      (clinical.turn_intent === "FOLLOWUP_QUESTION" ||
        clinical.turn_intent === "UPDATE_CURRENT_INCIDENT" ||
        clinical.turn_intent === "STATUS_CHECK")
    ) {
      const mergedAdvised = Array.from(
        new Set([
          ...(activeIncident.already_advised ?? []),
          ...clinical.new_advice_keys,
        ])
      );
      const mergedInjuries = Array.from(
        new Set([...activeIncident.injuries, ...clinical.injuries])
      );
      const mergedCautions = Array.from(
        new Set([...activeIncident.cautions, ...clinical.cautions])
      );
      const mergedSteps = Array.from(
        new Set([...activeIncident.first_aid_steps, ...clinical.first_aid_steps])
      );

      const patch: Partial<Incident> = {
        already_advised: mergedAdvised,
        injuries: mergedInjuries,
        cautions: mergedCautions,
        first_aid_steps: mergedSteps,
        guidance_steps: clinical.guidance_steps,
        spoken_response: clinical.spoken_response,
      };

      const [patchRes, ttsRes] = await Promise.allSettled([
        patchIncident(activeIncident.id, patch),
        modality === "voice"
          ? synthesizeSpeechCascade(clinical.spoken_response, language)
          : Promise.resolve({
              audioBase64: null,
              mimeType: null,
              provider: null,
              tts_status: "ok" as const,
            }),
      ]);

      const updatedIncident =
        patchRes.status === "fulfilled" && patchRes.value.incident
          ? patchRes.value.incident
          : { ...activeIncident, ...patch };
      const tts =
        ttsRes.status === "fulfilled"
          ? ttsRes.value
          : {
              audioBase64: null,
              mimeType: null,
              provider: null,
              tts_status: "failed" as const,
            };

      return NextResponse.json({
        turn_intent: clinical.turn_intent,
        incident: updatedIncident,
        deduplicated: false,
        escalated: false,
        spoken_response: clinical.spoken_response,
        reply: clinical.spoken_response,
        guidance_steps: clinical.guidance_steps,
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        latency_ms: Date.now() - startedAt,
      });
    }

    // 3. NEW_PRIMARY_INCIDENT vs NEW_DISTINCT_INCIDENT
    const isDistinctSecond =
      clinical.turn_intent === "NEW_DISTINCT_INCIDENT" && Boolean(activeIncident);

    // If mentioned_location was provided (especially on 2nd crash), geocode it in TN
    let needsLocConfirm = false;
    if (isDistinctSecond && clinical.mentioned_location) {
      const geo = await geocodeTamilNaduLocation(clinical.mentioned_location);
      if (geo) {
        lat = geo.lat;
        lng = geo.lng;
        locName = geo.location_name;
      }
    } else if (isDistinctSecond && !clinical.mentioned_location) {
      needsLocConfirm = true;
    } else if (lat === null && lng === null && clinical.mentioned_location) {
      const geo = await geocodeTamilNaduLocation(clinical.mentioned_location);
      if (geo) {
        lat = geo.lat;
        lng = geo.lng;
        locName = geo.location_name;
      }
    }

    // Run Cross-Caller Deduplication for any report unless explicitly NEW_DISTINCT_INCIDENT
    if (!isDistinctSecond) {
      const dedup = await checkCrossCallerDeduplication({
        callerSessionId,
        transcript,
        language,
        latitude: lat,
        longitude: lng,
        accuracy:
          typeof body.accuracy === "number" && !Number.isNaN(body.accuracy)
            ? body.accuracy
            : null,
        locationName: locName,
        clinical,
      });

      if (dedup.deduplicated && dedup.incident && dedup.spoken_response) {
        const tts =
          modality === "voice"
            ? await synthesizeSpeechCascade(dedup.spoken_response, language)
            : {
                audioBase64: null,
                mimeType: null,
                provider: null,
                tts_status: "ok" as const,
              };
        return NextResponse.json({
          turn_intent: clinical.turn_intent,
          incident: dedup.incident,
          deduplicated: true,
          escalated: dedup.escalated,
          reporter_count: dedup.incident.reporter_count ?? 2,
          assigned_unit_id:
            dedup.incident.assigned_ambulance?.unit_id ??
            dedup.incident.ambulance_unit_id ??
            null,
          eta_mins:
            dedup.incident.assigned_ambulance?.pickup_eta_mins ??
            dedup.incident.eta_minutes ??
            null,
          spoken_response: dedup.spoken_response,
          reply: dedup.spoken_response,
          guidance_steps: dedup.guidance_steps ?? [],
          audioBase64: tts.audioBase64,
          audioMimeType: tts.mimeType,
          tts_provider: tts.provider,
          ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
          tts_status: tts.tts_status,
          latency_ms: Date.now() - startedAt,
        });
      }
    }

    // Create new incident (Primary or Distinct #2+)
    const incidentId = crypto.randomUUID();
    const { incidents: existingList } = await listActiveIncidents();
    const sessionCount = existingList.filter(
      (i) => i.caller_session_id === callerSessionId && i.status !== "RESOLVED"
    ).length;
    const incidentLabel = `Incident #${sessionCount + 1}`;

    const match = await matchHospitalForIncident({
      incidentId,
      latitude: lat,
      longitude: lng,
      severity: clinical.severity === "NONE" ? "AMBER" : clinical.severity,
      injuries: clinical.injuries,
      clinicalFlags: clinical.clinical_flags,
    });

    const newIncident: Incident = {
      id: incidentId,
      created_at: new Date().toISOString(),
      caller_session_id: callerSessionId,
      parent_incident_id: isDistinctSecond ? activeIncident?.id ?? null : null,
      incident_label: incidentLabel,
      transcript,
      language,
      modality,
      latitude: lat,
      longitude: lng,
      accuracy:
        typeof body.accuracy === "number" && !Number.isNaN(body.accuracy)
          ? body.accuracy
          : null,
      is_manual_pin: Boolean(body.is_manual_pin),
      location_name: locName,
      needs_location_confirmation: needsLocConfirm,
      severity: clinical.severity === "NONE" ? "AMBER" : clinical.severity,
      victim_count: Math.max(1, clinical.victim_count),
      accident_signature: clinical.accident_signature,
      injuries: clinical.injuries,
      clinical_flags: clinical.clinical_flags,
      als_required: match.ambulance_tier === "ALS",
      ambulance_tier: match.ambulance_tier,
      ambulance_unit_id: match.ambulance_unit_id,
      assigned_ambulance: match.assigned_ambulance,
      ambulance_audit: match.ambulance_audit,
      hospital_audit: match.hospital_audit,
      partial_capability_match: match.partial_capability_match,
      dispatch_mode: match.dispatch_mode,
      required_capabilities: match.required_capabilities,
      cautions: clinical.cautions,
      first_aid_steps: clinical.first_aid_steps,
      guidance_steps: clinical.guidance_steps,
      already_advised: clinical.new_advice_keys,
      spoken_response: clinical.spoken_response,
      nearest_hospital: match.recommended_hospital?.name ?? null,
      hospital_lat: match.recommended_hospital?.lat ?? null,
      hospital_lng: match.recommended_hospital?.lng ?? null,
      eta_minutes: match.recommended_hospital?.eta_minutes ?? null,
      recommended_hospital: match.recommended_hospital,
      stabilization_hospital: match.stabilization_hospital,
      hospital_match_reason: match.hospital_match_reason,
      reporter_count: 1,
      witness_reports: [
        {
          caller_session_id: callerSessionId,
          timestamp: new Date().toISOString(),
          summary: transcript,
          victim_count: Math.max(1, clinical.victim_count),
        },
      ],
      escalation_notes: [],
      status: "REPORTED",
      triage_latency_ms: Math.max(1, Date.now() - startedAt),
    };

    const [saveRes, ttsRes] = await Promise.allSettled([
      saveNewIncident(newIncident),
      modality === "voice"
        ? synthesizeSpeechCascade(clinical.spoken_response, language)
        : Promise.resolve({
            audioBase64: null,
            mimeType: null,
            provider: null,
            tts_status: "ok" as const,
          }),
    ]);

    const saved =
      saveRes.status === "fulfilled"
        ? saveRes.value
        : { incident: newIncident, storage: "memory_fallback" as const };
    const tts =
      ttsRes.status === "fulfilled"
        ? ttsRes.value
        : {
            audioBase64: null,
            mimeType: null,
            provider: null,
            tts_status: "failed" as const,
          };

    return NextResponse.json({
      turn_intent: clinical.turn_intent,
      incident: saved.incident,
      storage: saved.storage,
      deduplicated: false,
      escalated: false,
      spoken_response: clinical.spoken_response,
      reply: clinical.spoken_response,
      guidance_steps: clinical.guidance_steps,
      audioBase64: tts.audioBase64,
      audioMimeType: tts.mimeType,
      tts_provider: tts.provider,
      ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
      tts_status: tts.tts_status,
      latency_ms: Date.now() - startedAt,
    });
  } catch (err) {
    console.error("[/api/voice-turn] Fatal error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to process voice turn.",
        code: "VOICE_TURN_ERROR",
        stage: "unhandled",
      },
      { status: 500 }
    );
  }
}
