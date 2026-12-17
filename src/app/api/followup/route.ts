import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { FollowupRequest, LanguageCode } from "@/types/incident";
import { updateFallbackIncident } from "@/lib/fallbackStore";
import { getSupabaseClient } from "@/lib/supabase";
import { synthesizeSpeechWav } from "@/lib/tts";

const LANGUAGE_INSTRUCTIONS: Record<LanguageCode, string> = {
  ta: "everyday spoken colloquial Tamil in clean Tamil Unicode script ONLY (no Tanglish, no stage directions, no labels)",
  en: "clear, warm Indian English (no stage directions, no labels)",
  hi: "everyday conversational Hindi in Devanagari script ONLY (no stage directions, no labels)",
};

const FOLLOWUP_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING },
  },
  required: ["reply"],
};

function buildFallbackReply(language: LanguageCode): string {
  if (language === "ta") {
    return "பதட்டப்படாதீங்க, 108 வந்துகிட்டே இருக்கு. காயத்தில் சுத்தமான துணியால் மெதுவா அழுத்துங்க, தண்ணீர் கொடுக்காதீங்க.";
  }
  if (language === "hi") {
    return "घबराइए मत, 108 आ रही है। साफ कपड़े से चोट पर हल्का दबाव रखें, पानी न पिलाएं।";
  }
  return "Stay calm, 108 is on the way. Keep gentle pressure on bleeding and do not give water.";
}

async function updateIncidentReply(
  incidentId: string | undefined,
  reply: string
): Promise<void> {
  if (!incidentId) return;
  updateFallbackIncident(incidentId, { spoken_response: reply });
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase
        .from("incidents")
        .update({ spoken_response: reply })
        .eq("id", incidentId);
    } catch (err) {
      console.error("[/api/followup] Supabase update error:", err);
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: Partial<FollowupRequest>;
    try {
      body = (await req.json()) as Partial<FollowupRequest>;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", code: "BAD_JSON", stage: "parse_request" },
        { status: 400 }
      );
    }

    const question = (body.question ?? "").trim();
    const language: LanguageCode =
      body.language === "ta" || body.language === "hi" ? body.language : "en";
    const modality = body.modality === "text" ? "text" : "voice";
    const context = body.context ?? "";

    if (!question) {
      return NextResponse.json(
        {
          error: "Question is required.",
          code: "MISSING_QUESTION",
          stage: "validate_input",
        },
        { status: 400 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY;
    let reply: string | null = null;

    if (apiKey && !apiKey.includes("your_gemini_api_key")) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `You are JeevanVoice, a calm 108 emergency first-aid assistant.
Incident context: ${context || "Emergency call in progress."}
Caller question: "${question}"
Respond in strictly 1 to 2 short, calm, medically safe everyday sentences (max 18-22 words) in ${LANGUAGE_INSTRUCTIONS[language]}. No stage directions, no labels, no markdown.`;

        const res = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: FOLLOWUP_SCHEMA,
            maxOutputTokens: 2048,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        });

        const rawText = res.text?.trim();
        if (rawText) {
          const parsed = JSON.parse(rawText) as { reply?: unknown };
          if (typeof parsed.reply === "string" && parsed.reply.trim()) {
            reply = parsed.reply.trim();
          }
        }
      } catch (aiErr) {
        console.error("[/api/followup] Gemini generation error:", aiErr);
      }
    }

    if (!reply) {
      reply = buildFallbackReply(language);
    }

    const [, ttsResult] = await Promise.allSettled([
      updateIncidentReply(body.incidentId, reply),
      modality === "voice"
        ? synthesizeSpeechWav(reply, language)
        : Promise.resolve(null),
    ]);

    const wavBuffer =
      ttsResult.status === "fulfilled" ? ttsResult.value : null;
    const audioBase64 = wavBuffer ? wavBuffer.toString("base64") : null;

    return NextResponse.json({
      reply,
      audioBase64,
      ttsOk: modality === "voice" ? Boolean(audioBase64) : true,
    });
  } catch (err) {
    console.error("[/api/followup] Fatal error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to generate first-aid guidance.",
        code: "FOLLOWUP_INTERNAL_ERROR",
        stage: "unhandled",
      },
      { status: 500 }
    );
  }
}
