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
  deriveRequiredCapabilities,
  determineAmbulanceTier,
  matchHospitalForIncident,
} from "@/lib/hospitalMatcher";
import {
  listActiveIncidents,
  patchIncident,
} from "@/lib/incidentStore";

const DEDUP_WINDOW_MS = 45 * 60 * 1000;

export interface DeduplicationOutcome {
  deduplicated: boolean;
  escalated: boolean;
  incident?: Incident;
  spoken_response?: string;
}

function severityRank(s: Severity): number {
  if (s === "RED") return 3;
  if (s === "AMBER") return 2;
  if (s === "GREEN") return 1;
  return 0;
}

function signaturesCompatible(a: string | undefined, b: string): boolean {
  if (!a || !b) return true;
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (na === nb) return true;
  const tokensA = new Set(na.split(/[_\s-]+/).filter(Boolean));
  const tokensB = new Set(nb.split(/[_\s-]+/).filter(Boolean));
  for (const t of tokensA) {
    if (tokensB.has(t)) return true;
  }
  return false;
}

async function semanticSameIncidentCheck(
  existing: Incident,
  incomingTranscript: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) return false;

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
    return false;
  }
}

function formatDedupReply(params: {
  language: LanguageCode;
  escalated: boolean;
  incident: Incident;
}): string {
  const tier = params.incident.ambulance_tier ?? (params.incident.als_required ? "ALS" : "BLS");
  const eta = params.incident.eta_minutes;
  const loc = params.incident.location_name || "your area";

  if (params.language === "ta") {
    if (params.escalated) {
      return eta
        ? `இந்த விபத்துக்கு ஏற்கனவே ஆம்புலன்ஸ் கிளம்பியுள்ளது (${eta} நிமிடம்). உங்கள் புதிய அவசரத் தகவல் உடனே மேம்படுத்தப்பட்டு மருத்துவக் குழுவுக்கு அனுப்பப்பட்டது.`
        : `இந்த விபத்துக்கு ஏற்கனவே ஆம்புலன்ஸ் அனுப்பப்பட்டுள்ளது. உங்கள் புதிய அவசரத் தகவல் உடனே மருத்துவக் குழுவுக்கு அனுப்பப்பட்டது.`;
    }
    return eta
      ? `கவலைப்படாதீங்க, ${loc} அருகே இந்த விபத்துக்கு ${tier} ஆம்புலன்ஸ் ஏற்கனவே அனுப்பப்பட்டுள்ளது (ETA ${eta} நிமிடம்). நிலைமை மோசமானால் மட்டுமே மீண்டும் அழைக்கவும்.`
      : `கவலைப்படாதீங்க, இந்த விபத்துக்கு ${tier} ஆம்புலன்ஸ் ஏற்கனவே அனுப்பப்பட்டுள்ளது.`;
  }

  if (params.language === "hi") {
    if (params.escalated) {
      return eta
        ? `इस दुर्घटना के लिए एम्बुलेंस पहले से भेजी जा चुकी है (ETA ${eta} मिनट)। आपकी नई गंभीर जानकारी तुरंत टीम को भेज दी गई है।`
        : `इस दुर्घटना के लिए एम्बुलेंस पहले से भेजी जा चुकी है। आपकी नई गंभीर जानकारी तुरंत टीम को भेज दी गई है।`;
    }
    return eta
      ? `चिंता न करें, ${loc} के पास इस दुर्घटना के लिए ${tier} एम्बुलेंस पहले से भेजी जा चुकी है (ETA ${eta} मिनट)।`
      : `चिंता न करें, इस दुर्घटना के लिए ${tier} एम्बुलेंस पहले से भेजी जा चुकी है।`;
  }

  if (params.escalated) {
    return eta
      ? `An ambulance is already responding (${eta} mins ETA), and your critical update has been escalated to the team immediately.`
      : `An ambulance is already responding, and your critical update has been escalated to the team immediately.`;
  }

  return eta
    ? `A ${tier} ambulance is already assigned to this accident near ${loc} with an ETA of ${eta} minutes.`
    : `A ${tier} ambulance is already assigned to this accident near ${loc}.`;
}

export async function checkCrossCallerDeduplication(params: {
  callerSessionId: string;
  transcript: string;
  language: LanguageCode;
  latitude: number | null;
  longitude: number | null;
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

    if (
      distMeters <= 250 &&
      signaturesCompatible(cand.accident_signature, params.clinical.accident_signature)
    ) {
      matched = cand;
      break;
    }

    if (distMeters <= 500) {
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
    params.clinical.clinical_flags.unconscious ||
    params.clinical.clinical_flags.breathing_issue ||
    params.clinical.clinical_flags.severe_bleeding;

  const patch: Partial<Incident> = {
    reporter_count: nextReporterCount,
    witness_reports: nextWitnessReports,
  };

  if (needsEscalation) {
    const escalatedSeverity =
      severityRank(params.clinical.severity) > severityRank(matched.severity)
        ? params.clinical.severity
        : matched.severity;
    const finalTier =
      existingTier === "ALS" || incomingTier === "ALS" ? "ALS" : "BLS";
    const note = `Escalated by caller #${nextReporterCount}: ${params.transcript.slice(0, 120)}`;

    patch.severity = escalatedSeverity;
    patch.victim_count = mergedVictims;
    patch.injuries = mergedInjuries;
    patch.als_required = finalTier === "ALS";
    patch.ambulance_tier = finalTier;
    patch.required_capabilities = Array.from(
      new Set([...existingCaps, ...mergedCaps])
    );
    patch.escalation_notes = [...(matched.escalation_notes ?? []), note];

    if (capsExpanded && matched.latitude !== null && matched.longitude !== null) {
      const rematched = await matchHospitalForIncident({
        incidentId: matched.id,
        latitude: matched.latitude,
        longitude: matched.longitude,
        severity: escalatedSeverity,
        injuries: mergedInjuries,
        clinicalFlags: params.clinical.clinical_flags,
        skipAmbulanceAssignment: true,
      });
      if (rematched.recommended_hospital) {
        patch.recommended_hospital = rematched.recommended_hospital;
        patch.stabilization_hospital = rematched.stabilization_hospital;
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
    }),
  };
}
