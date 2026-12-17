import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  GeminiTriageResult,
  Incident,
  LanguageCode,
  TriageRequest,
} from "@/types/incident";
import { findNearestHospital } from "@/lib/hospitals";
import { getSupabaseClient } from "@/lib/supabase";
import { addFallbackIncident } from "@/lib/fallbackStore";
import { synthesizeSpeechWav } from "@/lib/tts";

const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  ta: "everyday spoken colloquial Tamil in clean Tamil Unicode script ONLY (no Tanglish, no stage directions, no labels)",
  en: "clear, warm Indian English (no stage directions, no labels)",
  hi: "everyday conversational Hindi in Devanagari script ONLY (no stage directions, no labels)",
};

const TRIAGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    severity: { type: Type.STRING, enum: ["RED", "AMBER", "GREEN"] },
    victim_count: { type: Type.INTEGER },
    injuries: { type: Type.ARRAY, items: { type: Type.STRING } },
    als_required: { type: Type.BOOLEAN },
    cautions: { type: Type.ARRAY, items: { type: Type.STRING } },
    first_aid_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
    spoken_response: { type: Type.STRING },
  },
  required: [
    "severity",
    "victim_count",
    "injuries",
    "als_required",
    "cautions",
    "first_aid_steps",
    "spoken_response",
  ],
};

function isPureGreeting(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[!.,?]/g, "");
  return [
    "hi",
    "hello",
    "hey",
    "vanakkam",
    "வணக்கம்",
    "ஹலோ",
    "नमस्ते",
    "हेलो",
    "namaste",
  ].includes(normalized);
}

function buildFallbackTriage(
  transcript: string,
  language: LanguageCode
): GeminiTriageResult {
  if (isPureGreeting(transcript)) {
    if (language === "ta") {
      return {
        severity: "GREEN",
        victim_count: 0,
        injuries: [],
        als_required: false,
        cautions: [],
        first_aid_steps: [],
        spoken_response:
          "வணக்கம், நான் 108 அவசர உதவி. என்ன நடந்தது, யாருக்காவது அடிபட்டிருக்கா?",
      };
    }
    if (language === "hi") {
      return {
        severity: "GREEN",
        victim_count: 0,
        injuries: [],
        als_required: false,
        cautions: [],
        first_aid_steps: [],
        spoken_response:
          "नमस्ते, मैं 108 आपातकालीन सहायता हूँ। क्या हुआ है, क्या किसी को चोट लगी है?",
      };
    }
    return {
      severity: "GREEN",
      victim_count: 0,
      injuries: [],
      als_required: false,
      cautions: [],
      first_aid_steps: [],
      spoken_response:
        "Hello, this is 108 emergency care. Please tell me what happened and if anyone is hurt.",
    };
  }

  if (language === "ta") {
    return {
      severity: "RED",
      victim_count: 1,
      injuries: ["Trauma"],
      als_required: true,
      cautions: ["ஹெல்மெட்டை கழற்றாதீர்கள்", "தண்ணீர் கொடுக்காதீர்கள்"],
      first_aid_steps: [
        "சுத்தமான துணியால் காயத்தில் மெதுவாக அழுத்தம் கொடுங்கள்",
      ],
      spoken_response:
        "பயப்படாதீங்க, 108 ஆம்புலன்ஸ் உடனே கிளம்பிடுச்சு. காயத்தில் சுத்தமான துணியால் அழுத்திப் பிடிங்க.",
    };
  }

  if (language === "hi") {
    return {
      severity: "RED",
      victim_count: 1,
      injuries: ["Trauma"],
      als_required: true,
      cautions: ["हेलमेट न उतारें", "पानी न पिलाएं"],
      first_aid_steps: ["साफ कपड़े से घाव पर हल्का दबाव डालें"],
      spoken_response:
        "घबराइए मत, 108 एम्बुलेंस निकल चुकी है। साफ कपड़े से चोट पर हल्का दबाव रखें।",
    };
  }

  return {
    severity: "RED",
    victim_count: 1,
    injuries: ["Trauma"],
    als_required: true,
    cautions: ["Do not remove helmet", "Do not give water"],
    first_aid_steps: ["Apply gentle pressure on bleeding with a clean cloth"],
    spoken_response:
      "Stay calm, 108 ambulance is on the way. Apply gentle pressure on any bleeding and do not give water.",
  };
}

function validateTriage(raw: unknown): GeminiTriageResult | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const severity =
    obj.severity === "RED" || obj.severity === "AMBER" || obj.severity === "GREEN"
      ? obj.severity
      : "AMBER";
  const spoken_response =
    typeof obj.spoken_response === "string" ? obj.spoken_response.trim() : "";
  if (!spoken_response) return null;

  return {
    severity,
    victim_count:
      typeof obj.victim_count === "number" && obj.victim_count >= 0
        ? Math.round(obj.victim_count)
        : 1,
    injuries: Array.isArray(obj.injuries)
      ? obj.injuries.filter((x): x is string => typeof x === "string")
      : [],
    als_required: Boolean(obj.als_required),
    cautions: Array.isArray(obj.cautions)
      ? obj.cautions.filter((x): x is string => typeof x === "string")
      : [],
    first_aid_steps: Array.isArray(obj.first_aid_steps)
      ? obj.first_aid_steps.filter((x): x is string => typeof x === "string")
      : [],
    spoken_response,
  };
}

async function persistIncident(
  newIncident: Incident
): Promise<{ incident: Incident; storage: "supabase" | "memory_fallback" }> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("incidents")
        .insert(newIncident)
        .select()
        .single();

      if (!error && data) {
        return { incident: data as Incident, storage: "supabase" };
      }

      if (error) {
        const {
          location_name: _loc,
          triage_latency_ms: _lat,
          ...coreFields
        } = newIncident;
        const retry = await supabase
          .from("incidents")
          .insert(coreFields)
          .select()
          .single();
        if (!retry.error && retry.data) {
          return {
            incident: {
              ...(retry.data as Incident),
              location_name: newIncident.location_name,
              triage_latency_ms: newIncident.triage_latency_ms,
            },
            storage: "supabase",
          };
        }
        console.error("[/api/triage] Supabase insert error:", error.message);
      }
    } catch (dbErr) {
      console.error("[/api/triage] Supabase exception:", dbErr);
    }
  }

  addFallbackIncident(newIncident);
  return { incident: newIncident, storage: "memory_fallback" };
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  try {
    let body: Partial<TriageRequest>;
    try {
      body = (await req.json()) as Partial<TriageRequest>;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", code: "BAD_JSON", stage: "parse_request" },
        { status: 400 }
      );
    }

    const transcript = (body.transcript ?? "").trim();
    const language: LanguageCode =
      body.language === "ta" || body.language === "hi" ? body.language : "en";
    const modality = body.modality === "text" ? "text" : "voice";

    const hasCoords =
      typeof body.latitude === "number" &&
      !Number.isNaN(body.latitude) &&
      typeof body.longitude === "number" &&
      !Number.isNaN(body.longitude);

    const latitude = hasCoords ? (body.latitude as number) : null;
    const longitude = hasCoords ? (body.longitude as number) : null;
    const location_name =
      typeof body.location_name === "string" && body.location_name.trim()
        ? body.location_name.trim()
        : null;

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

    const apiKey = process.env.GEMINI_API_KEY;
    let triage: GeminiTriageResult | null = null;

    if (apiKey && !apiKey.includes("your_gemini_api_key")) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `You are JeevanVoice, India's 108 emergency medical triage assistant.
Caller message: "${transcript}"
Language for spoken_response, cautions, and first_aid_steps: ${LANGUAGE_LABELS[language]}.

Rules:
- If the caller only gave a pure greeting (e.g. "hello", "hi", "வணக்கம்", "नमस्ते") with NO emergency described yet, set severity="GREEN", victim_count=0, injuries=[], als_required=false, cautions=[], first_aid_steps=[], and respond warmly in spoken_response asking what happened and whether anyone is hurt. Do NOT fabricate a crash or injuries.
- Otherwise, assess severity, victim_count, concise English clinical injury tags, als_required, critical cautions (include helmet/water cautions when relevant), and clear first_aid_steps.
- spoken_response MUST be strictly 1 to 2 short, natural everyday sentences (max 18-22 words), pure ${LANGUAGE_LABELS[language]} with zero stage directions, zero labels like "Voice:" or "Response:", and zero markdown.`;

        const res = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: TRIAGE_SCHEMA,
            maxOutputTokens: 2048,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        });

        const rawText = res.text?.trim();
        if (rawText) {
          triage = validateTriage(JSON.parse(rawText));
        }
      } catch (aiErr) {
        console.error("[/api/triage] Gemini generation error:", aiErr);
      }
    }

    if (!triage) {
      triage = buildFallbackTriage(transcript, language);
    }

    const nearest =
      latitude !== null && longitude !== null
        ? findNearestHospital(latitude, longitude)
        : null;

    const triageLatencyMs = Math.max(1, Date.now() - startedAt);

    const newIncident: Incident = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      transcript,
      language,
      modality,
      latitude,
      longitude,
      location_name,
      severity: triage.severity,
      victim_count: triage.victim_count,
      injuries: triage.injuries,
      als_required: triage.als_required,
      cautions: triage.cautions,
      first_aid_steps: triage.first_aid_steps,
      spoken_response: triage.spoken_response,
      nearest_hospital: nearest ? nearest.hospital.name : null,
      hospital_lat: nearest ? nearest.hospital.lat : null,
      hospital_lng: nearest ? nearest.hospital.lng : null,
      eta_minutes: nearest ? nearest.etaMinutes : null,
      status: "NEW",
      triage_latency_ms: triageLatencyMs,
    };

    const [persistResult, ttsResult] = await Promise.allSettled([
      persistIncident(newIncident),
      modality === "voice" && newIncident.spoken_response
        ? synthesizeSpeechWav(newIncident.spoken_response, language)
        : Promise.resolve(null),
    ]);

    const saved =
      persistResult.status === "fulfilled"
        ? persistResult.value
        : { incident: newIncident, storage: "memory_fallback" as const };

    const wavBuffer =
      ttsResult.status === "fulfilled" ? ttsResult.value : null;
    const audioBase64 = wavBuffer ? wavBuffer.toString("base64") : null;

    return NextResponse.json(
      {
        incident: saved.incident,
        audioBase64,
        storage: saved.storage,
        ttsOk: modality === "voice" ? Boolean(audioBase64) : true,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[/api/triage] Fatal error:", err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to process triage.",
        code: "TRIAGE_INTERNAL_ERROR",
        stage: "unhandled",
      },
      { status: 500 }
    );
  }
}
