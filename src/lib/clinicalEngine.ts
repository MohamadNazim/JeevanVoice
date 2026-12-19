import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  CallStage,
  ClinicalEngineOutput,
  ClinicalFlags,
  Incident,
  LanguageCode,
  TurnIntent,
} from "@/types/incident";

const MODEL_COOLDOWN_MS = 60_000;
const modelCooldownUntil = new Map<string, number>();

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  "ஒரு": 1, "இரண்டு": 2, "மூன்று": 3, "நான்கு": 4, "ஐந்து": 5, "பத்து": 10,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "दस": 10,
};

function extractVictimCountMultilingual(text: string): number {
  const lower = text.toLowerCase();
  const digitMatch = lower.match(
    /\b(\d{1,2})\s*(?:people|persons|victims|injured|hurt|passengers|பேர்|பயணிகள்|लोग|घायल|यात्री)?/
  );
  if (digitMatch) {
    const n = parseInt(digitMatch[1], 10);
    if (n >= 1 && n <= 30) return n;
  }
  for (const [word, val] of Object.entries(WORD_NUMBERS)) {
    if (lower.includes(word)) return val;
  }
  return 1;
}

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
        "STEP_CONFIRMATION",
      ],
    },
    needs_clarification: { type: Type.BOOLEAN },
    should_dispatch: { type: Type.BOOLEAN },
    severity: {
      type: Type.STRING,
      enum: ["RED", "AMBER", "GREEN", "NONE"],
    },
    victim_count: { type: Type.INTEGER },
    critical_victim_count: { type: Type.INTEGER },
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
    next_checkin_prompt: { type: Type.STRING },
    new_advice_keys: { type: Type.ARRAY, items: { type: Type.STRING } },
    spoken_response: { type: Type.STRING },
  },
  required: [
    "turn_intent",
    "needs_clarification",
    "should_dispatch",
    "severity",
    "victim_count",
    "accident_signature",
    "injuries",
    "clinical_flags",
    "mentioned_location",
    "cautions",
    "first_aid_steps",
    "guidance_steps",
    "next_checkin_prompt",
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

export function isStepConfirmation(text: string): boolean {
  const norm = text
    .trim()
    .toLowerCase()
    .replace(/[!.,?।]/g, "")
    .trim();
  if (!norm || norm.length > 32) return false;
  return [
    "ok",
    "okay",
    "yes",
    "yeah",
    "yep",
    "done",
    "next",
    "ready",
    "okay next",
    "ok next",
    "yes done",
    "next step",
    "சரி",
    "ஆமா",
    "ஆம்",
    "பண்ணிட்டேன்",
    "அடுத்தது",
    "முடிஞ்சது",
    "हाँ",
    "हां",
    "ठीक है",
    "जी",
    "हो गया",
    "अगला",
  ].includes(norm);
}

export function getLocalizedCheckinPrompt(language: LanguageCode): string {
  const prompts: Record<LanguageCode, string> = {
    ta: "நீங்க ரொம்ப நல்லா உதவி செய்றீங்க — 108 ஆம்புலன்ஸ் வந்து கொண்டிருக்கு. நோயாளி இன்னும் சீராக மூச்சு விடுறாங்களா, இல்லை வேற ஏதாவது உதவி தேவையா?",
    hi: "आप बहुत अच्छा कर रहे हैं — 108 एम्बुलेंस रास्ते में है। क्या घायल व्यक्ति अभी भी ठीक से सांस ले रहा है, या आपको कोई और मदद चाहिए?",
    en: "You're doing great — ambulance 108 is on the way. Is the patient still breathing steadily, or do you need any other instruction?",
  };
  return prompts[language];
}

function isPureGreetingOrPrank(text: string): boolean {
  const norm = text.trim().toLowerCase().replace(/[!.,?]/g, "");
  if (
    [
      "hi",
      "hello",
      "hey",
      "vanakkam",
      "வணக்கம்",
      "ஹலோ",
      "नमस्ते",
      "हेलो",
      "namaste",
    ].includes(norm)
  ) {
    return true;
  }
  if (/(pizza|burger|coffee|biryani|song|joke|weather|movie)/.test(norm) && !/(accident|crash|bleed|hurt|pain|unconscious|ambulance|hospital|108)/.test(norm)) {
    return true;
  }
  return false;
}

function isVagueReport(text: string): boolean {
  const lower = text.toLowerCase();
  const hasDetail =
    /(unconscious|fainted|bleed|blood|head|spine|neck|chest|burn|breath|fracture|broken|trapped|dead|serious|severe|critical|minor|cut|scrape|two|three|four|five|\d+|பலத்த|ரத்தம்|தலை|மயக்கம்|மூச்சு|இரண்டு|மூன்று|गंभीर|खून|बेहोश|सिर|सांस|दो|तीन)/.test(
      lower
    );
  const mentionsEmergency =
    /(accident|crash|collision|hit|fell|emergency|help|விபத்து|உதவி|दुर्घटना|मदद|एक्सीडेंट)/.test(
      lower
    );
  return mentionsEmergency && !hasDetail && text.trim().length < 75;
}

function buildFallbackOutput(params: {
  transcript: string;
  language: LanguageCode;
  activeIncident: Incident | null;
  gatheringTurns?: number;
}): ClinicalEngineOutput {
  if (isPureGreetingOrPrank(params.transcript) && !params.activeIncident) {
    const greetings: Record<LanguageCode, string> = {
      ta: "வணக்கம், நான் ஜீவன்வாய்ஸ் 108 அவசர உதவி. என்ன நடந்தது, யாருக்காவது காயமா?",
      hi: "नमस्ते, मैं जीवनवॉइस 108 आपातकालीन सहायता हूँ। क्या हुआ है, क्या किसी को चोट लगी है?",
      en: "Hello, this is JeevanVoice 108 emergency care. Please tell me what happened and if anyone is hurt.",
    };
    return {
      turn_intent: "GREETING_OR_UNCLEAR",
      needs_clarification: false,
      should_dispatch: false,
      severity: "NONE",
      victim_count: 0,
      accident_signature: "none",
      injuries: [],
      clinical_flags: defaultFlags(),
      mentioned_location: null,
      cautions: [],
      first_aid_steps: [],
      guidance_steps: [],
      next_checkin_prompt: getLocalizedCheckinPrompt(params.language),
      new_advice_keys: [],
      spoken_response: greetings[params.language],
    };
  }

  if (
    !params.activeIncident &&
    (params.gatheringTurns ?? 0) === 0 &&
    isVagueReport(params.transcript)
  ) {
    const clarify: Record<LanguageCode, string> = {
      ta: "உங்கள் இடம் பதிவாகிவிட்டது. எத்தனை பேருக்கு காயம், யாராவது மயக்கத்தில் இருக்காங்களா அல்லது ரத்தம் அதிகமாகப் போகுதா?",
      hi: "आपकी लोकेशन मिल गई है। कितने लोग घायल हैं, और क्या कोई बेहोश है या किसी को ज़्यादा खून बह रहा है?",
      en: "I have your exact location. How many people are hurt, and is anyone unconscious or bleeding heavily?",
    };
    return {
      turn_intent: "NEW_PRIMARY_INCIDENT",
      needs_clarification: true,
      should_dispatch: false,
      severity: "AMBER",
      victim_count: 1,
      accident_signature: "pending_clarification",
      injuries: [],
      clinical_flags: defaultFlags(),
      mentioned_location: null,
      cautions: [],
      first_aid_steps: [],
      guidance_steps: [],
      next_checkin_prompt: getLocalizedCheckinPrompt(params.language),
      new_advice_keys: [],
      spoken_response: clarify[params.language],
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
  flags.unconscious = /unconscious|fainted|not waking|மயக்கம்|மயக்க|சுயநினைவு|बेहोश/.test(lower);
  flags.head_injury = /head|ear|skull|brain|தலை|तले|सिर/.test(lower);
  const isMinor =
    /minor|small scrape|superficial|சிறிய/.test(lower) &&
    !/heavy|spurting|severe|அதிக|ज्यादा|गंभीर/.test(lower);
  flags.severe_bleeding =
    !isMinor &&
    /bleed|blood|hemorrhage|polytrauma|crush|ரத்தம்|இரத்தம்|खून|रक्त/.test(lower);
  flags.breathing_issue =
    /breath|choking|not breathing|மூச்சு|திணறல்|सांस/.test(lower);
  flags.spine_risk = /spine|neck|back|கழுத்து|முதுகு|गर्दन|रीढ़/.test(lower);
  flags.chest_trauma = /chest|நெஞ்சு|மார்பு|सीने|छाती/.test(lower);
  flags.burns = /burn|fire|electrocut|தீக்காயம்|जल|आग/.test(lower);
  flags.helmet_present = /helmet|bike|motorcycle|two.?wheeler|பைக்|ஹெல்மெட்|बाइक|हेलमेट/.test(lower);
  flags.pediatric = /child|infant|baby|kid|குழந்தை|बच्च/.test(lower);

  const hasFracture = /fracture|broken|bone|எலும்பு|முறிவு|हड्डी|टूट/.test(lower);
  const hasTrapped = /trapped|stuck|சிக்கி|फंस/.test(lower);

  const detectedInjuries: string[] = [];
  if (flags.head_injury) detectedInjuries.push("Head Injury");
  if (flags.severe_bleeding) detectedInjuries.push("Severe Bleeding");
  if (flags.unconscious) detectedInjuries.push("Unconscious");
  if (flags.breathing_issue) detectedInjuries.push("Breathing Difficulty");
  if (flags.spine_risk) detectedInjuries.push("Spine Risk");
  if (flags.chest_trauma) detectedInjuries.push("Chest Trauma");
  if (flags.burns) detectedInjuries.push("Burns");
  if (hasFracture) detectedInjuries.push("Fracture");
  if (hasTrapped) detectedInjuries.push("Trapped Victim");
  if (detectedInjuries.length === 0) {
    detectedInjuries.push(isMinor ? "Minor Cut" : "Trauma");
  }

  const hasRed =
    flags.unconscious ||
    flags.head_injury ||
    flags.severe_bleeding ||
    flags.breathing_issue ||
    flags.spine_risk ||
    flags.chest_trauma ||
    flags.burns ||
    hasTrapped;

  const severity = isMinor && !hasRed
    ? "GREEN"
    : hasRed
    ? "RED"
    : params.activeIncident?.severity ?? "AMBER";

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

  const fallbackCautions: Record<LanguageCode, string[]> = {
    ta: ["மயக்கத்தில் உள்ளவருக்கு தண்ணீர் அல்லது உணவு கொடுக்காதீர்கள்.", "கழுத்து அல்லது முதுகை அசைக்காதீர்கள்."],
    hi: ["बेहोश व्यक्ति को पानी या कुछ खाने को न दें।", "सिर या गर्दन को अचानक न हिलाएं।"],
    en: ["Do not give water or food to an injured person.", "Do not move their head or neck unnecessarily."],
  };

  const parsedVictims = extractVictimCountMultilingual(params.transcript);

  return {
    turn_intent,
    needs_clarification: false,
    should_dispatch: true,
    severity,
    victim_count: params.activeIncident?.victim_count ?? parsedVictims,
    critical_victim_count: hasRed ? parsedVictims : 0,
    accident_signature:
      params.activeIncident?.accident_signature ?? "road_trauma",
    injuries: params.activeIncident?.injuries ?? detectedInjuries,
    clinical_flags: flags,
    mentioned_location: null,
    cautions: fallbackCautions[params.language],
    first_aid_steps: fallbackSteps[params.language].slice(0, 2),
    guidance_steps: fallbackSteps[params.language],
    next_checkin_prompt: getLocalizedCheckinPrompt(params.language),
    new_advice_keys: [],
    spoken_response: replies[params.language],
    triage_source: "deterministic_fallback",
  };
}

export async function runClinicalEngine(params: {
  transcript: string;
  language: LanguageCode;
  activeIncident: Incident | null;
  recentTurns?: { role: "caller" | "assistant"; text: string }[];
  conversationHistory?: { role: "assistant" | "user"; text: string }[];
  callStage?: CallStage;
  gatheringTurns?: number;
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

  const historyList =
    params.conversationHistory && params.conversationHistory.length > 0
      ? params.conversationHistory
      : (params.recentTurns ?? []).map((t) => ({
          role: t.role === "caller" ? "user" : "assistant",
          text: t.text,
        }));

  const recentTurnsText =
    historyList.length > 0
      ? historyList
          .slice(-8)
          .map((t) => `${t.role}: ${t.text}`)
          .join("\n")
      : "None";

  const gatheringTurns = params.gatheringTurns ?? 0;

  const prompt = `JeevanVoice 108 TN emergency triage.
STAGE=${params.callStage ?? (params.activeIncident ? "DISPATCHED_COACHING" : "GATHERING_DETAILS")} GATHER_TURNS=${gatheringTurns}
FACTS=${currentFacts}
HISTORY=${recentTurnsText}
CALLER="${params.transcript}"
LANG=${LANGUAGE_RULES[params.language]}

RULES:
1. GREETING/PRANK (FACTS=NONE, no emergency): turn_intent="GREETING_OR_UNCLEAR", needs_clarification=false, should_dispatch=false, severity="NONE", victim_count=0, injuries=[], cautions=[], first_aid_steps=[], guidance_steps=[], new_advice_keys=[], 1-sentence clarification.
2. VAGUE TURN 1 (FACTS=NONE, GATHER_TURNS=0, no injury/victim details): needs_clarification=true, should_dispatch=false, turn_intent="NEW_PRIMARY_INCIDENT", confirm GPS locked & ask victim count + unconscious/bleeding.
3. DISPATCH IMMEDIATELY (needs_clarification=false, should_dispatch=true) if ANY injury/red flag OR victim details OR GATHER_TURNS>=1. Extract accurate victim_count and critical_victim_count.
4. DISTINCT 2ND CRASH (FACTS exists + separate crash): turn_intent="NEW_DISTINCT_INCIDENT", should_dispatch=true, extract mentioned_location.
5. ANSWER QUESTION FIRST: If caller asks a first-aid question, answer directly in sentence 1 (non-diagnostic). Minor cut/scrape on alert victim => severe_bleeding=false, severity="GREEN".
6. STRICT LANG & NO REPEAT: All text in ${LANGUAGE_RULES[params.language]}. Skip advice in already_advised. Helmet only if bike/helmet; water only if unconscious/head/bleed/asked.
7. OUTPUT: spoken_response = 2 calm sentences + prompt to say "okay" when ready; guidance_steps = 4 short calm safety/first-aid steps; next_checkin_prompt = 1 warm check-in question.`;

  const attempts = [
    {
      model: "gemini-3.5-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    },
    {
      model: "gemini-3.1-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    },
    {
      model: "gemini-3.8-flash",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1200,
      },
    },
    {
      model: "gemini-2.5-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
  ];

  const now = Date.now();
  for (const attempt of attempts) {
    const cooldown = modelCooldownUntil.get(attempt.model) ?? 0;
    if (now < cooldown) {
      continue;
    }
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
        needs_clarification:
          gatheringTurns >= 1 ? false : Boolean(parsed.needs_clarification),
        should_dispatch:
          gatheringTurns >= 1
            ? parsed.turn_intent !== "GREETING_OR_UNCLEAR"
            : parsed.should_dispatch ?? !parsed.needs_clarification,
        severity: parsed.severity ?? "AMBER",
        victim_count:
          typeof parsed.victim_count === "number" ? parsed.victim_count : 1,
        critical_victim_count:
          typeof parsed.critical_victim_count === "number"
            ? parsed.critical_victim_count
            : undefined,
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
        next_checkin_prompt:
          typeof parsed.next_checkin_prompt === "string" &&
          parsed.next_checkin_prompt.trim()
            ? parsed.next_checkin_prompt.trim()
            : getLocalizedCheckinPrompt(params.language),
        new_advice_keys: Array.isArray(parsed.new_advice_keys)
          ? parsed.new_advice_keys
          : [],
        spoken_response: parsed.spoken_response.trim(),
        triage_source: "gemini",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|503|UNAVAILABLE/i.test(msg)) {
        modelCooldownUntil.set(attempt.model, Date.now() + MODEL_COOLDOWN_MS);
      }
      console.warn(`[ClinicalEngine] ${attempt.model} failed:`, msg.slice(0, 180));
    }
  }

  return buildFallbackOutput(params);
}
