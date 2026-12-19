import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  ClinicalEngineOutput,
  ClinicalFlags,
  Incident,
  LanguageCode,
  TurnIntent,
} from "@/types/incident";

const LANGUAGE_RULES: Record<LanguageCode, string> = {
  ta: "warm, natural everyday spoken colloquial Tamil in pure Tamil Unicode script ONLY (no formal literary Tamil, no Tanglish, no English labels or stage directions)",
  en: "calm, warm, direct Indian English (no labels or stage directions)",
  hi: "warm, natural everyday conversational Hindi in Devanagari script ONLY (no labels or stage directions)",
};

const CLINICAL_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    turn_intent: {
      type: Type.STRING,
      enum: [
        "GREETING_OR_UNCLEAR",
        "NEW_PRIMARY_INCIDENT",
        "NEW_DISTINCT_INCIDENT",
        "UPDATE_CURRENT_INCIDENT",
        "FOLLOWUP_QUESTION",
        "STATUS_CHECK",
      ],
    },
    severity: {
      type: Type.STRING,
      enum: ["RED", "AMBER", "GREEN", "NONE"],
    },
    victim_count: { type: Type.INTEGER },
    accident_signature: { type: Type.STRING },
    injuries: { type: Type.ARRAY, items: { type: Type.STRING } },
    clinical_flags: {
      type: Type.OBJECT,
      properties: {
        unconscious: { type: Type.BOOLEAN },
        breathing_issue: { type: Type.BOOLEAN },
        severe_bleeding: { type: Type.BOOLEAN },
        head_injury: { type: Type.BOOLEAN },
        spine_risk: { type: Type.BOOLEAN },
        chest_trauma: { type: Type.BOOLEAN },
        burns: { type: Type.BOOLEAN },
        helmet_present: { type: Type.BOOLEAN },
        pediatric: { type: Type.BOOLEAN },
      },
      required: [
        "unconscious",
        "breathing_issue",
        "severe_bleeding",
        "head_injury",
        "spine_risk",
        "chest_trauma",
        "burns",
        "helmet_present",
        "pediatric",
      ],
    },
    mentioned_location: { type: Type.STRING, nullable: true },
    cautions: { type: Type.ARRAY, items: { type: Type.STRING } },
    first_aid_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
    guidance_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
    new_advice_keys: { type: Type.ARRAY, items: { type: Type.STRING } },
    spoken_response: { type: Type.STRING },
  },
  required: [
    "turn_intent",
    "severity",
    "victim_count",
    "accident_signature",
    "injuries",
    "clinical_flags",
    "mentioned_location",
    "cautions",
    "first_aid_steps",
    "guidance_steps",
    "new_advice_keys",
    "spoken_response",
  ],
};

function defaultFlags(): ClinicalFlags {
  return {
    unconscious: false,
    breathing_issue: false,
    severe_bleeding: false,
    head_injury: false,
    spine_risk: false,
    chest_trauma: false,
    burns: false,
    helmet_present: false,
    pediatric: false,
  };
}

function isPureGreeting(text: string): boolean {
  const norm = text.trim().toLowerCase().replace(/[!.,?]/g, "");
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
  ].includes(norm);
}

function buildFallbackOutput(params: {
  transcript: string;
  language: LanguageCode;
  activeIncident: Incident | null;
}): ClinicalEngineOutput {
  if (isPureGreeting(params.transcript) && !params.activeIncident) {
    const greetings: Record<LanguageCode, string> = {
      ta: "வணக்கம், நான் 108 அவசர உதவி. என்ன நடந்தது, யாருக்காவது அடிபட்டிருக்கா?",
      hi: "नमस्ते, मैं 108 आपातकालीन सहायता हूँ। क्या हुआ है, क्या किसी को चोट लगी है?",
      en: "Hello, this is 108 emergency care. Please tell me what happened and if anyone is hurt.",
    };
    return {
      turn_intent: "GREETING_OR_UNCLEAR",
      severity: "NONE",
      victim_count: 0,
      accident_signature: "none",
      injuries: [],
      clinical_flags: defaultFlags(),
      mentioned_location: null,
      cautions: [],
      first_aid_steps: [],
      guidance_steps: [],
      new_advice_keys: [],
      spoken_response: greetings[params.language],
    };
  }

  const lower = params.transcript.toLowerCase();
  const isDistinctSecond =
    Boolean(params.activeIncident) &&
    /(another|second|separate|separately|different).*(crash|accident|car|bike|ambulance)/.test(
      lower
    );

  const turn_intent: TurnIntent = isDistinctSecond
    ? "NEW_DISTINCT_INCIDENT"
    : params.activeIncident
    ? "FOLLOWUP_QUESTION"
    : "NEW_PRIMARY_INCIDENT";

  const flags = defaultFlags();
  flags.unconscious = /unconscious|fainted|not waking/.test(lower);
  flags.head_injury = /head|ear|skull|brain/.test(lower);
  const isMinor = /minor|small scrape|superficial/.test(lower) && !/heavy|spurting|severe/.test(lower);
  flags.severe_bleeding = !isMinor && /bleed|blood|hemorrhage|polytrauma|crush/.test(lower);
  flags.breathing_issue = /breath|choking|not breathing/.test(lower);
  flags.spine_risk = /spine|neck|back/.test(lower);
  flags.chest_trauma = /chest/.test(lower);
  flags.burns = /burn|fire|electrocut/.test(lower);
  flags.helmet_present = /helmet|bike|motorcycle|two.?wheeler/.test(lower);

  const hasRed =
    flags.unconscious ||
    flags.head_injury ||
    flags.severe_bleeding ||
    flags.breathing_issue ||
    flags.spine_risk ||
    flags.chest_trauma ||
    flags.burns;

  const replies: Record<LanguageCode, string> = {
    ta: "பதட்டப்படாதீங்க, 108 உதவி வந்து கொண்டிருக்கிறது. காயத்தில் சுத்தமான துணியால் மெதுவாக அழுத்தம் கொடுங்கள்.",
    hi: "घबराइए मत, 108 एम्बुलेंस रास्ते में है। साफ कपड़े से चोट पर हल्का दबाव बनाए रखें।",
    en: "Take a steady breath, you're doing the right thing. 108 help is on the way — apply firm, gentle pressure on any bleeding with a clean cloth.",
  };

  const fallbackSteps: Record<LanguageCode, string[]> = {
    ta: [
      "அடிபட்டவரின் தலை மற்றும் கழுத்தை அசைக்காமல் நிலையாக வைத்திருங்கள்.",
      "சுத்தமான துணியால் ரத்தம் வரும் இடத்தில் மெதுவாக அழுத்திப் பிடியுங்கள்.",
      "மூச்சு சீராக இருக்கிறதா என்று கவனியுங்கள், தண்ணீர் கொடுக்காதீர்கள்.",
      "போக்குவரத்தில் இருந்து பாதுகாப்பான தூரத்தில் நின்று 108 வரும் வரை இணைப்பில் இருங்கள்.",
    ],
    hi: [
      "घायल व्यक्ति के सिर और गर्दन को बिल्कुल न हिलाएं और उन्हें शांत रखें।",
      "साफ कपड़े से घाव पर लगातार हल्का दबाव बनाए रखें, कपड़ा हटाएं नहीं।",
      "सांस की जांच करें, तंग कपड़े ढीले करें और पानी या कुछ खाने को न दें।",
      "तेज ट्रैफिक से दूर सुरक्षित रहें और 108 पहुंचने तक लाइन पर बने रहें।",
    ],
    en: [
      "Keep the injured person completely still and do not move their head or neck.",
      "Apply firm, steady pressure on any bleeding with a clean cloth without lifting it.",
      "Check that their chest is rising steadily, loosen tight clothing, and do not give water.",
      "Keep everyone clear of moving traffic and stay on the line until 108 arrives.",
    ],
  };

  return {
    turn_intent,
    severity: hasRed ? "RED" : params.activeIncident?.severity ?? "AMBER",
    victim_count: params.activeIncident?.victim_count ?? 1,
    accident_signature:
      params.activeIncident?.accident_signature ?? "unspecified_trauma",
    injuries: params.activeIncident?.injuries ?? (hasRed ? ["Severe Trauma"] : ["Trauma"]),
    clinical_flags: flags,
    mentioned_location: null,
    cautions: [],
    first_aid_steps: [],
    guidance_steps: fallbackSteps[params.language],
    new_advice_keys: [],
    spoken_response: replies[params.language],
  };
}

export async function runClinicalEngine(params: {
  transcript: string;
  language: LanguageCode;
  activeIncident: Incident | null;
  recentTurns?: { role: "caller" | "assistant"; text: string }[];
}): Promise<ClinicalEngineOutput> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    return buildFallbackOutput(params);
  }

  const ai = new GoogleGenAI({ apiKey });

  const currentFacts = params.activeIncident
    ? JSON.stringify({
        incident_id: params.activeIncident.id,
        incident_label: params.activeIncident.incident_label ?? "Incident #1",
        severity: params.activeIncident.severity,
        victim_count: params.activeIncident.victim_count,
        accident_signature: params.activeIncident.accident_signature,
        injuries: params.activeIncident.injuries,
        clinical_flags: params.activeIncident.clinical_flags,
        already_advised: params.activeIncident.already_advised ?? [],
      })
    : "NONE (no active incident in this call yet)";

  const recentTurnsText =
    params.recentTurns && params.recentTurns.length > 0
      ? params.recentTurns
          .slice(-6)
          .map((t) => `${t.role}: ${t.text}`)
          .join("\n")
      : "None";

  const prompt = `You are JeevanVoice, a calm, clinically precise 108 emergency medical triage assistant in Tamil Nadu, India.

CURRENT_INCIDENT_FACTS:
${currentFacts}

RECENT_TURNS:
${recentTurnsText}

CALLER_MESSAGE:
"${params.transcript}"

OUTPUT_LANGUAGE: ${LANGUAGE_RULES[params.language]}

STRICT CLINICAL & STATE-DELTA RULES:
1. GREETING GUARD: If CALLER_MESSAGE is only a greeting or unclear (e.g., "hello", "hi", "வணக்கம்", "नमस्ते") with NO emergency described and CURRENT_INCIDENT_FACTS is NONE, set turn_intent="GREETING_OR_UNCLEAR", severity="NONE", victim_count=0, injuries=[], cautions=[], first_aid_steps=[], new_advice_keys=[], and ask warmly in 1 sentence what happened and if anyone is hurt.
2. MULTI-INCIDENT DETECTION: If CURRENT_INCIDENT_FACTS exists AND the caller explicitly reports a SEPARATE, DISTINCT second accident or asks for a second ambulance for another crash (e.g., "another car hit someone down the road, send another ambulance"), set turn_intent="NEW_DISTINCT_INCIDENT" and extract mentioned_location if given.
3. ANSWER EXACT QUESTION FIRST: If the caller asks a specific question (e.g., "Can I wipe blood inside his ear?", "He wants to sit up and drink juice, should I let him?"), sentence 1 of spoken_response MUST directly answer that exact question.
4. ZERO REPETITION: NEVER repeat advice whose canonical key is already in already_advised (unless the caller asks again or the symptom acutely worsens). Put ONLY 0-2 NEW cautions and 0-2 NEW first_aid_steps in this turn's arrays (empty arrays [] are allowed and preferred when no new actions are needed). Add canonical snake_case tokens for any new advice in new_advice_keys (e.g., "ear_drain_not_plug", "no_oral_fluids", "stay_lying_flat", "direct_pressure_bleed").
5. STRICT MECHANISM & SEVERITY GATING:
   - Mention helmet removal ONLY if helmet_present=true OR caller explicitly mentions a bike/two-wheeler/helmet.
   - Mention water/fluids ONLY if unconscious=true, head_injury=true, severe_bleeding=true, or caller explicitly asks about giving water/juice/food.
   - MINOR INJURY RULE: Isolated minor cuts or scrapes on a conscious, alert, breathing victim (e.g., "minor wrist cut", "small scrape") MUST set severe_bleeding=false and severity="GREEN" (or "AMBER" for moderate fracture) so it routes to BLS — NEVER set RED or severe_bleeding=true unless bleeding is explicitly heavy/spurting or paired with red flags.
6. PROACTIVE CALM FIRST-AID GUIDANCE:
   - spoken_response MUST be a calm, warm, reassuring 2-3 concise sentences in ${LANGUAGE_RULES[params.language]} that confirms help/status AND immediately delivers the #1 most urgent safe action based on what the witness described. Never leave the caller with only "Ambulance dispatched."
   - guidance_steps MUST contain 3 to 4 progressive, calm, supportive safety/first-aid steps (1-2 short sentences each, in ${LANGUAGE_RULES[params.language]}) tailored to clinical_flags:
     * head_injury / spine_risk: Keep the person completely still, do NOT move their head or neck or pull off a tight helmet unless they cannot breathe, speak softly to keep them calm.
     * severe_bleeding: Apply firm, steady pressure on the wound using a clean cloth; if soaked, add another cloth on top without lifting the first.
     * unconscious / breathing_issue: Check if the chest is rising steadily, loosen tight collar or clothing, keep the airway clear; do not give water or food.
     * General crash safety: Keep yourself and others clear of moving traffic, turn on vehicle hazard lights or place a visible marker, stay on the line until 108 arrives.
   - Non-diagnostic basic first-aid & scene safety only — never diagnose or prescribe medication.
   - If the caller reports a new symptom or change (e.g., "he stopped breathing", "bleeding got worse"), immediately replace guidance_steps with adapted instructions for the new situation.`;

  const attempts = [
    {
      model: "gemini-3.5-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1500,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    },
    {
      model: "gemini-2.5-flash",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1500,
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
  ];

  for (const attempt of attempts) {
    try {
      const res = await ai.models.generateContent({
        model: attempt.model,
        contents: prompt,
        config: attempt.config,
      });

      const raw = res.text?.trim();
      if (!raw) {
        throw new Error(`Empty response from ${attempt.model}`);
      }

      const parsed = JSON.parse(raw) as Partial<ClinicalEngineOutput>;
      if (!parsed.spoken_response || typeof parsed.spoken_response !== "string") {
        throw new Error("Missing spoken_response in parsed JSON");
      }

      return {
        turn_intent: parsed.turn_intent ?? "NEW_PRIMARY_INCIDENT",
        severity: parsed.severity ?? "AMBER",
        victim_count:
          typeof parsed.victim_count === "number" ? parsed.victim_count : 1,
        accident_signature:
          parsed.accident_signature || "unspecified_trauma",
        injuries: Array.isArray(parsed.injuries) ? parsed.injuries : [],
        clinical_flags: { ...defaultFlags(), ...(parsed.clinical_flags ?? {}) },
        mentioned_location:
          typeof parsed.mentioned_location === "string" &&
          parsed.mentioned_location.trim()
            ? parsed.mentioned_location.trim()
            : null,
        cautions: Array.isArray(parsed.cautions) ? parsed.cautions : [],
        first_aid_steps: Array.isArray(parsed.first_aid_steps)
          ? parsed.first_aid_steps
          : [],
        guidance_steps:
          Array.isArray(parsed.guidance_steps) && parsed.guidance_steps.length > 0
            ? parsed.guidance_steps
            : buildFallbackOutput(params).guidance_steps,
        new_advice_keys: Array.isArray(parsed.new_advice_keys)
          ? parsed.new_advice_keys
          : [],
        spoken_response: parsed.spoken_response.trim(),
      };
    } catch (err) {
      console.warn(`[ClinicalEngine] ${attempt.model} failed:`, err);
    }
  }

  return buildFallbackOutput(params);
}
