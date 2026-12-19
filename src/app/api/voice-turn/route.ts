import { NextRequest, NextResponse } from "next/server";
import {
  CallStage,
  Incident,
  LanguageCode,
  Modality,
  VoiceTurnRequest,
} from "@/types/incident";
import {
  getLocalizedCheckinPrompt,
  isStepConfirmation,
  runClinicalEngine,
} from "@/lib/clinicalEngine";
import {
  computeRequiredAmbulances,
  matchHospitalForIncident,
} from "@/lib/hospitalMatcher";
import { checkCrossCallerDeduplication } from "@/lib/deduplication";
import {
  getIncidentById,
  listActiveIncidents,
  patchIncident,
  saveNewIncident,
} from "@/lib/incidentStore";
import { synthesizeSpeechCascade } from "@/lib/tts";

// In-flight per-cell spatial mutex (~1.1 km grid cell) to serialize concurrent POSTs
const cellLocks = new Map<string, Promise<unknown>>();

async function withCellLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = cellLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  const chained = prev.then(() => gate);
  cellLocks.set(key, chained);
  try {
    await prev;
    return await fn();
  } finally {
    release();
    if (cellLocks.get(key) === chained) {
      cellLocks.delete(key);
    }
  }
}

function formatStepAdvanceReply(
  language: LanguageCode,
  stepText: string,
  hasMore: boolean
): string {
  if (language === "ta") {
    return hasMore
      ? `நல்லது. அடுத்ததாக: ${stepText} முடிந்ததும் 'சரி' என்று சொல்லுங்கள், அல்லது ஏதாவது மாற்றம் இருந்தால் சொல்லுங்கள்.`
      : `நல்லது. அடுத்ததாக: ${stepText} 108 ஆம்புலன்ஸ் வந்து கொண்டிருக்கிறது. ஏதாவது உதவி தேவைப்பட்டால் சொல்லுங்கள்.`;
  }
  if (language === "hi") {
    return hasMore
      ? `बहुत अच्छा। अगला कदम: ${stepText} हो जाए तो 'ठीक है' बोलें, या कोई बदलाव हो तो बताएं।`
      : `बहुत अच्छा। अगला कदम: ${stepText} 108 एम्बुलेंस रास्ते में है। कोई भी मदद चाहिए तो बताएं।`;
  }
  return hasMore
    ? `Good job. Next, ${stepText} Say "okay" when you're ready for the next step, or tell me if anything changes.`
    : `Good job. Next, ${stepText} Ambulance 108 is on the way — let me know if you need anything else.`;
}

function localizedDoNowFallback(language: LanguageCode): string[] {
  if (language === "ta") {
    return [
      "அடிபட்டவரின் தலை மற்றும் கழுத்தை அசைக்காமல் நிலையாக வைத்திருங்கள்.",
      "சுத்தமான துணியால் ரத்தம் வரும் இடத்தில் மெதுவாக அழுத்திப் பிடியுங்கள்.",
    ];
  }
  if (language === "hi") {
    return [
      "घायल व्यक्ति के सिर और गर्दन को स्थिर रखें और उन्हें शांत रखें।",
      "साफ कपड़े से घाव पर हल्का और लगातार दबाव बनाए रखें।",
    ];
  }
  return [
    "Keep the injured person still and support their head and neck.",
    "Apply firm, steady pressure on any bleeding using a clean cloth.",
  ];
}

function localizedDoNotDoFallback(language: LanguageCode): string[] {
  if (language === "ta") {
    return [
      "மயக்கத்தில் உள்ளவருக்கு தண்ணீர் அல்லது உணவு கொடுக்காதீர்கள்.",
      "அவசரமாக கழுத்து அல்லது முதுகை அசைக்காதீர்கள்.",
    ];
  }
  if (language === "hi") {
    return [
      "बेहोश या घायल व्यक्ति को पानी या खाने को कुछ न दें।",
      "सिर, गर्दन या पीठ को अचानक न हिलाएं।",
    ];
  }
  return [
    "Do not give water, juice, or food to an injured or drowsy person.",
    "Do not move their head, neck, or spine unnecessarily.",
  ];
}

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

    // 0. FAST-PATH STEP CONFIRMATION ("okay" / "yes" / "done" / "சரி" / "ठीक है")
    if (activeIncident && isStepConfirmation(transcript)) {
      const steps =
        activeIncident.guidance_steps && activeIncident.guidance_steps.length > 0
          ? activeIncident.guidance_steps
          : localizedDoNowFallback(language);
      const currIdx = Math.max(0, body.current_step_index ?? 0);
      const nextIdx = currIdx + 1;
      const allDone = nextIdx >= steps.length;
      const nextStage: CallStage = allDone
        ? "HOLDING_LINE"
        : "DISPATCHED_COACHING";
      const spokenReply = allDone
        ? getLocalizedCheckinPrompt(language)
        : formatStepAdvanceReply(
            language,
            steps[nextIdx],
            nextIdx < steps.length - 1
          );

      const tts =
        modality === "voice"
          ? await synthesizeSpeechCascade(spokenReply, language)
          : {
              audioBase64: null,
              mimeType: null,
              provider: null,
              tts_status: "ok" as const,
            };

      return NextResponse.json({
        turn_intent: "STEP_CONFIRMATION",
        call_stage: nextStage,
        needs_clarification: false,
        should_dispatch: false,
        next_step_index: allDone ? steps.length - 1 : nextIdx,
        incident: activeIncident,
        deduplicated: false,
        escalated: false,
        spoken_response: spokenReply,
        reply: spokenReply,
        guidance_steps: steps,
        do_now: localizedDoNowFallback(language),
        do_not_do: localizedDoNotDoFallback(language),
        next_checkin_prompt: getLocalizedCheckinPrompt(language),
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        triage_source: "deterministic_fallback",
        latency_ms: Date.now() - startedAt,
      });
    }

    const clinical = await runClinicalEngine({
      transcript,
      language,
      activeIncident,
      recentTurns: body.recent_turns,
      conversationHistory: body.conversation_history,
      callStage: body.call_stage,
      gatheringTurns: body.gathering_turns,
      currentStepIndex: body.current_step_index,
      lastAiUtterance: body.last_ai_utterance,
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
        call_stage: "GATHERING_DETAILS" as CallStage,
        needs_clarification: false,
        should_dispatch: false,
        incident: null,
        deduplicated: false,
        escalated: false,
        spoken_response: clinical.spoken_response,
        reply: clinical.spoken_response,
        guidance_steps: [],
        do_now: [],
        do_not_do: [],
        next_checkin_prompt: getLocalizedCheckinPrompt(language),
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        triage_source: clinical.triage_source ?? "gemini",
        latency_ms: Date.now() - startedAt,
      });
    }

    // 1B. GATHERING_DETAILS CLARIFICATION GATE (turn 1 vague report, no dispatch yet)
    if (
      !activeIncident &&
      clinical.needs_clarification &&
      !clinical.should_dispatch &&
      (body.gathering_turns ?? 0) < 1
    ) {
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
        call_stage: "GATHERING_DETAILS" as CallStage,
        needs_clarification: true,
        should_dispatch: false,
        incident: null,
        deduplicated: false,
        escalated: false,
        spoken_response: clinical.spoken_response,
        reply: clinical.spoken_response,
        guidance_steps: [],
        do_now: [],
        do_not_do: [],
        next_checkin_prompt: getLocalizedCheckinPrompt(language),
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        triage_source: clinical.triage_source ?? "gemini",
        latency_ms: Date.now() - startedAt,
      });
    }

    // 2. Active Incident Mid-Call Routing (Q&A, Symptom Update, Escalation — NEVER re-dispatch unless NEW_DISTINCT_INCIDENT)
    if (activeIncident && clinical.turn_intent !== "NEW_DISTINCT_INCIDENT") {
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

      const isUpdate = clinical.turn_intent === "UPDATE_CURRENT_INCIDENT";
      const nextVictims = isUpdate
        ? Math.max(activeIncident.victim_count, clinical.victim_count)
        : activeIncident.victim_count;
      const escalatedToRed =
        isUpdate &&
        clinical.severity === "RED" &&
        activeIncident.severity !== "RED";
      const finalSeverity = escalatedToRed ? "RED" : activeIncident.severity;

      const patch: Partial<Incident> = {
        already_advised: mergedAdvised,
        injuries: mergedInjuries,
        cautions: mergedCautions,
        first_aid_steps: mergedSteps,
        guidance_steps:
          isUpdate && clinical.guidance_steps.length > 0
            ? clinical.guidance_steps
            : activeIncident.guidance_steps ?? clinical.guidance_steps,
        spoken_response: clinical.spoken_response,
        ...(isUpdate ? { victim_count: nextVictims } : {}),
        ...(escalatedToRed
          ? {
              severity: "RED",
              als_required: true,
              ambulance_tier: "ALS",
            }
          : {}),
      };

      // If caller updated victim count or severity requiring more ambulances, allocate deficit
      if (isUpdate && activeIncident.latitude !== null && activeIncident.longitude !== null) {
        const existingUnits =
          activeIncident.assigned_units && activeIncident.assigned_units.length > 0
            ? activeIncident.assigned_units
            : activeIncident.assigned_ambulance
            ? [activeIncident.assigned_ambulance]
            : [];
        const capInfo = computeRequiredAmbulances({
          victimCount: nextVictims,
          criticalVictimCount: clinical.critical_victim_count,
          severity: finalSeverity,
        });
        const deficit = Math.max(0, capInfo.required_ambulances - existingUnits.length);
        if (deficit > 0) {
          const extra = await matchHospitalForIncident({
            incidentId: activeIncident.id,
            latitude: activeIncident.latitude,
            longitude: activeIncident.longitude,
            severity: finalSeverity,
            injuries: mergedInjuries,
            clinicalFlags: {
              ...(activeIncident.clinical_flags ?? {}),
              ...clinical.clinical_flags,
            },
            victimCount: nextVictims,
            criticalVictimCount: clinical.critical_victim_count,
            additionalUnitsNeeded: deficit,
          });
          if (extra.assigned_units && extra.assigned_units.length > 0) {
            const seen = new Set(existingUnits.map((u) => u.unit_id));
            const combined = [
              ...existingUnits,
              ...extra.assigned_units.filter((u) => !seen.has(u.unit_id)),
            ];
            patch.assigned_units = combined;
            patch.required_ambulances = combined.length;
            patch.is_mci = capInfo.is_mci || combined.length >= 3;
          }
        }
      }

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

      const callerDoNow =
        clinical.first_aid_steps.length > 0
          ? clinical.first_aid_steps
          : localizedDoNowFallback(language);
      const callerDoNotDo =
        clinical.cautions.length > 0
          ? clinical.cautions
          : localizedDoNotDoFallback(language);

      return NextResponse.json({
        turn_intent: clinical.turn_intent,
        call_stage: "DISPATCHED_COACHING" as CallStage,
        needs_clarification: false,
        should_dispatch: false,
        incident: updatedIncident,
        deduplicated: false,
        escalated: escalatedToRed,
        spoken_response: clinical.spoken_response,
        reply: clinical.spoken_response,
        guidance_steps: clinical.guidance_steps,
        do_now: callerDoNow,
        do_not_do: callerDoNotDo,
        next_checkin_prompt:
          clinical.next_checkin_prompt ?? getLocalizedCheckinPrompt(language),
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        triage_source: clinical.triage_source ?? "gemini",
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

    // 3. Serialize Cross-Caller Deduplication + Incident Creation per spatial cell
    const cellKey =
      lat !== null && lng !== null
        ? `${lat.toFixed(2)},${lng.toFixed(2)}`
        : "no_gps";

    const lockedResult = await withCellLock(cellKey, async () => {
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
          return { kind: "dedup" as const, dedup };
        }
      }

      const incidentId = crypto.randomUUID();
      const { incidents: existingList } = await listActiveIncidents();
      const sessionCount = existingList.filter(
        (i) => i.caller_session_id === callerSessionId && i.status !== "RESOLVED"
      ).length;
      const incidentLabel = `Incident #${sessionCount + 1}`;

      const victimCount = Math.max(1, clinical.victim_count);
      const match = await matchHospitalForIncident({
        incidentId,
        latitude: lat,
        longitude: lng,
        severity: clinical.severity === "NONE" ? "AMBER" : clinical.severity,
        injuries: clinical.injuries,
        clinicalFlags: clinical.clinical_flags,
        victimCount,
        criticalVictimCount: clinical.critical_victim_count,
      });

      const unitCount = match.assigned_units?.length ?? (match.assigned_ambulance ? 1 : 0);
      const firstEta = match.assigned_ambulance?.pickup_eta_mins ?? match.recommended_hospital?.eta_minutes ?? 6;
      let finalSpoken = clinical.spoken_response;
      if (unitCount > 1 && !new RegExp(`\\b${unitCount}\\b`).test(finalSpoken)) {
        const mciPrefix: Record<LanguageCode, string> = {
          ta: `${victimCount} பேருக்கு காயம் என்பதால் அவசர பெருவிபத்து நடவடிக்கையாக ${unitCount} ஆம்புலன்ஸ்கள் உடனே அனுப்பப்பட்டுள்ளன — முதல் ஆம்புலன்ஸ் சுமார் ${firstEta} நிமிடங்களில் வந்துவிடும். `,
          hi: `${victimCount} लोगों के घायल होने के कारण हमने मास कैजुअल्टी रिस्पॉन्स में ${unitCount} एम्बुलेंस तुरंत भेज दी हैं — पहली एम्बुलेंस लगभग ${firstEta} मिनट में पहुंच जाएगी। `,
          en: `Because ${victimCount} people are injured, we have triggered a Mass Casualty response and dispatched ${unitCount} ambulances — the first unit will arrive in about ${firstEta} minutes. `,
        };
        finalSpoken = `${mciPrefix[language]}${finalSpoken}`;
      }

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
        victim_count: victimCount,
        critical_victim_count: clinical.critical_victim_count,
        required_ambulances: match.required_ambulances ?? Math.max(1, unitCount),
        is_mci: Boolean(match.is_mci),
        accident_signature: clinical.accident_signature,
        injuries: clinical.injuries,
        clinical_flags: clinical.clinical_flags,
        als_required: match.ambulance_tier === "ALS",
        ambulance_tier: match.ambulance_tier,
        ambulance_unit_id: match.ambulance_unit_id,
        assigned_ambulance: match.assigned_ambulance,
        assigned_units: match.assigned_units ?? (match.assigned_ambulance ? [match.assigned_ambulance] : []),
        ambulance_audit: match.ambulance_audit,
        hospital_audit: match.hospital_audit,
        partial_capability_match: match.partial_capability_match,
        dispatch_mode: match.dispatch_mode,
        required_capabilities: match.required_capabilities,
        cautions: clinical.cautions,
        first_aid_steps: clinical.first_aid_steps,
        guidance_steps: clinical.guidance_steps,
        already_advised: clinical.new_advice_keys,
        spoken_response: finalSpoken,
        nearest_hospital: match.recommended_hospital?.name ?? null,
        hospital_lat: match.recommended_hospital?.lat ?? null,
        hospital_lng: match.recommended_hospital?.lng ?? null,
        eta_minutes: match.recommended_hospital?.eta_minutes ?? null,
        recommended_hospital: match.recommended_hospital,
        stabilization_hospital: match.stabilization_hospital,
        target_hospitals: match.target_hospitals,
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

      const saved = await saveNewIncident(newIncident);
      return { kind: "created" as const, saved, newIncident };
    });

    if (lockedResult.kind === "dedup") {
      const { dedup } = lockedResult;
      const callerDoNow =
        clinical.first_aid_steps.length > 0
          ? clinical.first_aid_steps
          : localizedDoNowFallback(language);
      const callerDoNotDo =
        clinical.cautions.length > 0
          ? clinical.cautions
          : localizedDoNotDoFallback(language);
      const callerGuidance =
        clinical.guidance_steps.length > 0
          ? clinical.guidance_steps
          : localizedDoNowFallback(language);

      const tts =
        modality === "voice"
          ? await synthesizeSpeechCascade(dedup.spoken_response!, language)
          : {
              audioBase64: null,
              mimeType: null,
              provider: null,
              tts_status: "ok" as const,
            };

      return NextResponse.json({
        turn_intent: clinical.turn_intent,
        call_stage: "DISPATCHED_COACHING" as CallStage,
        needs_clarification: false,
        should_dispatch: false,
        incident: dedup.incident,
        deduplicated: true,
        escalated: dedup.escalated,
        reporter_count: dedup.incident!.reporter_count ?? 2,
        assigned_unit_id:
          dedup.incident!.assigned_ambulance?.unit_id ??
          dedup.incident!.ambulance_unit_id ??
          null,
        eta_mins:
          dedup.incident!.assigned_ambulance?.pickup_eta_mins ??
          dedup.incident!.eta_minutes ??
          null,
        spoken_response: dedup.spoken_response,
        reply: dedup.spoken_response,
        guidance_steps: callerGuidance,
        do_now: callerDoNow,
        do_not_do: callerDoNotDo,
        next_checkin_prompt:
          clinical.next_checkin_prompt ?? getLocalizedCheckinPrompt(language),
        audioBase64: tts.audioBase64,
        audioMimeType: tts.mimeType,
        tts_provider: tts.provider,
        ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
        tts_status: tts.tts_status,
        triage_source: clinical.triage_source ?? "gemini",
        latency_ms: Date.now() - startedAt,
      });
    }

    const { saved, newIncident } = lockedResult;
    const spokenForNew = newIncident.spoken_response;
    const tts =
      modality === "voice"
        ? await synthesizeSpeechCascade(spokenForNew, language)
        : {
            audioBase64: null,
            mimeType: null,
            provider: null,
            tts_status: "ok" as const,
          };

    const callerDoNow =
      clinical.first_aid_steps.length > 0
        ? clinical.first_aid_steps
        : localizedDoNowFallback(language);
    const callerDoNotDo =
      clinical.cautions.length > 0
        ? clinical.cautions
        : localizedDoNotDoFallback(language);

    return NextResponse.json({
      turn_intent: clinical.turn_intent,
      call_stage: "DISPATCHED_COACHING" as CallStage,
      needs_clarification: false,
      should_dispatch: true,
      incident: saved.incident,
      storage: saved.storage,
      deduplicated: false,
      escalated: false,
      spoken_response: spokenForNew,
      reply: spokenForNew,
      guidance_steps: clinical.guidance_steps,
      do_now: callerDoNow,
      do_not_do: callerDoNotDo,
      next_checkin_prompt:
        clinical.next_checkin_prompt ?? getLocalizedCheckinPrompt(language),
      audioBase64: tts.audioBase64,
      audioMimeType: tts.mimeType,
      tts_provider: tts.provider,
      ttsOk: modality === "voice" ? Boolean(tts.audioBase64) : true,
      tts_status: tts.tts_status,
      triage_source: clinical.triage_source ?? "gemini",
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
