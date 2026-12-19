import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  ClinicalEngineOutput,
  Incident,
  LanguageCode,
  Severity,
  WitnessReport,
} from "@/types/incident";
import { haversineKm } from "@/lib/hospitals";
import {
  computeRequiredAmbulances,
  deriveRequiredCapabilities,
  determineAmbulanceTier,
  matchHospitalForIncident,
} from "@/lib/hospitalMatcher";
import { listActiveIncidents, patchIncident } from "@/lib/incidentStore";

const DEDUP_WINDOW_MS = 45 * 60 * 1000;

export interface DeduplicationOutcome {
  deduplicated: boolean;
  escalated: boolean;
  incident?: Incident;
  spoken_response?: string;
  guidance_steps?: string[];
}

function severityRank(s: Severity): number {
  if (s === "RED") return 3;
  if (s === "AMBER") return 2;
  if (s === "GREEN") return 1;
  return 0;
}

function signaturesCompatible(
  a: string | undefined,
  b: string,
  transcriptA: string,
  transcriptB: string
): boolean {
  if (!a || !b) return true;
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (na === nb) return true;
  const tokensA = new Set(na.split(/[_\s-]+/).filter(Boolean));
  const tokensB = new Set(nb.split(/[_\s-]+/).filter(Boolean));
  for (const t of tokensA) {
    if (tokensB.has(t)) return true;
  }
  // Road-accident / trauma context compatibility fallback
  const roadRe = /bike|car|lorry|truck|bus|auto|crash|accident|hit|collision|road|fell|bleed|head|unconscious|விபத்து|பைக்|ஆக்சிடென்ட்|हादसा|बाइक|एक्सीडेंट/i;
  return roadRe.test(transcriptA) && roadRe.test(transcriptB);
}

function locationsOverlap(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const clean = (s: string) =>
    s
      .toLowerCase()
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
  const partsA = clean(a);
  const partsB = clean(b);
  return partsA.some((pa) =>
    partsB.some((pb) => pa.includes(pb) || pb.includes(pa))
  );
}

async function semanticSameIncidentCheck(
  existing: Incident,
  incomingTranscript: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey && !apiKey.includes("your_gemini_api_key")) {
    try {
      const ai = new GoogleGenAI({ apiKey });
      const res = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: `Are these two 108 emergency reports describing the SAME accident?
Existing: "${existing.transcript}" (signature: ${existing.accident_signature ?? "unknown"})
New caller: "${incomingTranscript}"
Return JSON { "same_incident": boolean }.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: { same_incident: { type: Type.BOOLEAN } },
            required: ["same_incident"],
          },
          maxOutputTokens: 128,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      const parsed = JSON.parse(res.text?.trim() || "{}") as {
        same_incident?: boolean;
      };
      return Boolean(parsed.same_incident);
    } catch {
      // fall through to keyword overlap fallback
    }
  }

  return signaturesCompatible(
    existing.accident_signature,
    "road_accident",
    existing.transcript,
    incomingTranscript
  );
}

function formatDedupReply(params: {
  language: LanguageCode;
  escalated: boolean;
  incident: Incident;
  addedUnits?: number;
}): string {
  const eta =
    params.incident.assigned_ambulance?.pickup_eta_mins ??
    params.incident.eta_minutes ??
    6;
  const loc = params.incident.location_name || "your location";
  const totalUnits =
    params.incident.assigned_units?.length ??
    params.incident.required_ambulances ??
    1;
  const added = params.addedUnits ?? 0;

  if (added > 0) {
    if (params.language === "ta") {
      return `இதை அவசர பெருவிபத்து நடவடிக்கையாக உயர்த்தி மேலும் ${added} ஆம்புலன்ஸ்கள் அனுப்பப்பட்டுள்ளன — மொத்தம் ${totalUnits} ஆம்புலன்ஸ்கள் வந்து கொண்டிருக்கின்றன (முதல் ஆம்புலன்ஸ் ${eta} நிமிடங்கள்).`;
    }
    if (params.language === "hi") {
      return `हमने इसे मास कैजुअल्टी रिस्पॉन्स में अपग्रेड करके ${added} अतिरिक्त एम्बुलेंस भेज दी हैं — अब कुल ${totalUnits} एम्बुलेंस रास्ते में हैं (पहली यूनिट ${eta} मिनट में)।`;
    }
    return `We have upgraded this to a Mass Casualty response and dispatched ${added} additional ambulances — ${totalUnits} units are now on the way (first unit ETA ${eta} minutes).`;
  }

  if (params.language === "ta") {
    if (params.escalated) {
      return `இந்த விபத்திற்கு ஆம்புலன்ஸ் ஏற்கனவே வந்து கொண்டிருக்கிறது (${eta} நிமிடங்கள்). நீங்கள் சொன்ன அவசர தகவல் உடனடியாக மருத்துவக் குழுவிற்கு அனுப்பப்பட்டு விட்டது.`;
    }
    return `இந்த விபத்திற்கு ஏற்கனவே 108 ஆம்புலன்ஸ் அனுப்பப்பட்டு விட்டது, சுமார் ${eta} நிமிடங்களில் வந்துவிடும். உங்கள் தகவல் இணைக்கப்பட்டு விட்டது. யாருக்காவது நிலைமை மோசமானால் மட்டும் சொல்லுங்கள்.`;
  }

  if (params.language === "hi") {
    if (params.escalated) {
      return `इस दुर्घटना के लिए एम्बुलेंस पहले ही रास्ते में है (${eta} मिनट), और आपकी गंभीर जानकारी तुरंत मेडिकल टीम को भेज दी गई है।`;
    }
    return `इस दुर्घटना के लिए 108 एम्बुलेंस पहले ही भेजी जा चुकी है और लगभग ${eta} मिनट में पहुंच जाएगी। आपकी जानकारी जोड़ दी गई है, किसी की हालत बिगड़ने पर ही दोबारा बताएं।`;
  }

  if (params.escalated) {
    return `An ambulance is already on the way to this accident (ETA ${eta} minutes), and we have immediately escalated your critical update to the responding ALS team.`;
  }

  return `An ambulance is already assigned and on the way to this accident near ${loc} — ETA about ${eta} minutes. Your report has been linked, so you don't need to report it again unless someone's condition worsens.`;
}

export async function checkCrossCallerDeduplication(params: {
  callerSessionId: string;
  transcript: string;
  language: LanguageCode;
  latitude: number | null;
  longitude: number | null;
  accuracy?: number | null;
  locationName?: string | null;
  clinical: ClinicalEngineOutput;
}): Promise<DeduplicationOutcome> {
  if (params.latitude === null || params.longitude === null) {
    return { deduplicated: false, escalated: false };
  }

  const { incidents } = await listActiveIncidents();
  const now = Date.now();

  const activeCandidates = incidents.filter((inc) => {
    if (inc.status === "RESOLVED") return false;
    if (inc.caller_session_id === params.callerSessionId) return false;
    if (inc.latitude === null || inc.longitude === null) return false;
    const ageMs = now - new Date(inc.created_at).getTime();
    return ageMs <= DEDUP_WINDOW_MS;
  });

  let matched: Incident | null = null;
  for (const cand of activeCandidates) {
    const distMeters =
      haversineKm(
        params.latitude,
        params.longitude,
        cand.latitude as number,
        cand.longitude as number
      ) * 1000;

    const isCoarseGps =
      (params.accuracy ?? 0) > 150 || (cand.accuracy ?? 0) > 150;
    const autoMatchRadius = isCoarseGps ? 1000 : 500;

    const compat = signaturesCompatible(
      cand.accident_signature,
      params.clinical.accident_signature,
      cand.transcript,
      params.transcript
    );

    if (distMeters <= autoMatchRadius && compat) {
      matched = cand;
      break;
    }

    const nameOverlap =
      ((params.accuracy ?? 0) > 100 || (cand.accuracy ?? 0) > 100) &&
      locationsOverlap(params.locationName ?? null, cand.location_name);

    if (distMeters <= 1500 || nameOverlap) {
      const same = await semanticSameIncidentCheck(cand, params.transcript);
      if (same) {
        matched = cand;
        break;
      }
    }
  }

  if (!matched) {
    return { deduplicated: false, escalated: false };
  }

  const witnessReport: WitnessReport = {
    caller_session_id: params.callerSessionId,
    timestamp: new Date().toISOString(),
    summary: params.transcript,
    victim_count: params.clinical.victim_count,
  };

  const nextReporterCount = (matched.reporter_count ?? 1) + 1;
  const nextWitnessReports = [...(matched.witness_reports ?? []), witnessReport];

  const incomingTier = determineAmbulanceTier(
    params.clinical.severity,
    params.clinical.clinical_flags,
    params.clinical.injuries
  );
  const existingTier =
    matched.ambulance_tier ?? (matched.als_required ? "ALS" : "BLS");

  const mergedVictims = Math.max(
    matched.victim_count,
    params.clinical.victim_count
  );
  const mergedInjuries = Array.from(
    new Set([...matched.injuries, ...params.clinical.injuries])
  );
  const mergedCaps = deriveRequiredCapabilities(
    mergedInjuries,
    params.clinical.clinical_flags
  );
  const existingCaps = matched.required_capabilities ?? [];
  const capsExpanded = mergedCaps.some((c) => !existingCaps.includes(c));

  const needsEscalation =
    severityRank(params.clinical.severity) > severityRank(matched.severity) ||
    mergedVictims > matched.victim_count ||
    (existingTier === "BLS" && incomingTier === "ALS") ||
    (params.clinical.clinical_flags.unconscious &&
      !matched.clinical_flags?.unconscious) ||
    (params.clinical.clinical_flags.breathing_issue &&
      !matched.clinical_flags?.breathing_issue) ||
    (params.clinical.clinical_flags.severe_bleeding &&
      !matched.clinical_flags?.severe_bleeding);

  const patch: Partial<Incident> = {
    reporter_count: nextReporterCount,
    witness_reports: nextWitnessReports,
  };

  let addedUnitsCount = 0;

  if (needsEscalation) {
    const escalatedSeverity: Severity =
      severityRank(params.clinical.severity) > severityRank(matched.severity)
        ? params.clinical.severity
        : "RED";
    const finalTier =
      existingTier === "ALS" || incomingTier === "ALS" ? "ALS" : "BLS";
    const note = `Escalated by caller #${nextReporterCount}: ${params.transcript.slice(0, 120)}`;

    const existingUnits =
      matched.assigned_units && matched.assigned_units.length > 0
        ? matched.assigned_units
        : matched.assigned_ambulance
        ? [matched.assigned_ambulance]
        : [];
    const capInfo = computeRequiredAmbulances({
      victimCount: mergedVictims,
      criticalVictimCount: params.clinical.critical_victim_count,
      severity: escalatedSeverity,
    });
    const deficit = Math.max(0, capInfo.required_ambulances - existingUnits.length);

    patch.severity = escalatedSeverity;
    patch.victim_count = mergedVictims;
    patch.critical_victim_count = params.clinical.critical_victim_count ?? matched.critical_victim_count;
    patch.injuries = mergedInjuries;
    patch.als_required = finalTier === "ALS";
    patch.ambulance_tier = finalTier;
    patch.required_capabilities = Array.from(
      new Set([...existingCaps, ...mergedCaps])
    );
    patch.escalation_notes = [...(matched.escalation_notes ?? []), note];

    if ((capsExpanded || deficit > 0) && matched.latitude !== null && matched.longitude !== null) {
      const rematched = await matchHospitalForIncident({
        incidentId: matched.id,
        latitude: matched.latitude,
        longitude: matched.longitude,
        severity: escalatedSeverity,
        injuries: mergedInjuries,
        clinicalFlags: params.clinical.clinical_flags,
        victimCount: mergedVictims,
        criticalVictimCount: params.clinical.critical_victim_count,
        additionalUnitsNeeded: deficit,
        skipAmbulanceAssignment: deficit === 0,
      });

      if (deficit > 0 && rematched.assigned_units && rematched.assigned_units.length > 0) {
        const seenIds = new Set(existingUnits.map((u) => u.unit_id));
        const newUnits = rematched.assigned_units.filter((u) => !seenIds.has(u.unit_id));
        addedUnitsCount = newUnits.length;
        const combined = [...existingUnits, ...newUnits];
        patch.assigned_units = combined;
        patch.required_ambulances = combined.length;
        patch.is_mci = capInfo.is_mci || combined.length >= 3;
        patch.ambulance_audit = [
          ...(matched.ambulance_audit ?? []),
          ...rematched.ambulance_audit,
        ].slice(0, 12);
      }

      if (rematched.recommended_hospital) {
        patch.recommended_hospital = rematched.recommended_hospital;
        patch.stabilization_hospital = rematched.stabilization_hospital;
        patch.target_hospitals = rematched.target_hospitals;
        patch.hospital_match_reason = rematched.hospital_match_reason;
        patch.hospital_audit = rematched.hospital_audit;
        patch.partial_capability_match = rematched.partial_capability_match;
        patch.nearest_hospital = rematched.recommended_hospital.name;
        patch.hospital_lat = rematched.recommended_hospital.lat;
        patch.hospital_lng = rematched.recommended_hospital.lng;
        patch.eta_minutes = rematched.recommended_hospital.eta_minutes;
      }
    }
  }

  const { incident: updated } = await patchIncident(matched.id, patch);
  const finalIncident = updated ?? { ...matched, ...patch };

  return {
    deduplicated: true,
    escalated: needsEscalation,
    incident: finalIncident,
    spoken_response: formatDedupReply({
      language: params.language,
      escalated: needsEscalation,
      incident: finalIncident,
      addedUnits: addedUnitsCount,
    }),
    guidance_steps:
      params.clinical.guidance_steps.length > 0
        ? params.clinical.guidance_steps
        : finalIncident.guidance_steps ?? [],
  };
}
