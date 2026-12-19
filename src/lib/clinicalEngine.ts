import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  CallStage,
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

  const numMatch = lower.match(/\b(\d{1,2})\s*(people|persons|victims|injured|hurt|passengers|பேர்|लोग|घायल)/);
  const parsedVictims = numMatch ? Math.max(1, Math.min(30, parseInt(numMatch[1], 10))) : 1;

  return {
    turn_intent,
    needs_clarification: false,
    should_dispatch: true,
    severity: hasRed ? "RED" : params.activeIncident?.severity ?? "AMBER",
    victim_count: params.activeIncident?.victim_count ?? parsedVictims,
    critical_victim_count: hasRed ? parsedVictims : 0,
    accident_signature:
      params.activeIncident?.accident_signature ?? "unspecified_trauma",
    injuries: params.activeIncident?.injuries ?? (hasRed ? ["Severe Trauma"] : ["Trauma"]),
    clinical_flags: flags,
    mentioned_location: null,
    cautions: [],
    first_aid_steps: [],
    guidance_steps: fallbackSteps[params.language],
    next_checkin_prompt: getLocalizedCheckinPrompt(params.language),
    new_advice_keys: [],
    spoken_response: replies[params.language],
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

  const prompt = `You are JeevanVoice, a calm, clinically precise 108 emergency medical triage assistant in Tamil Nadu, India.

CALL_STAGE: ${params.callStage ?? (params.activeIncident ? "DISPATCHED_COACHING" : "GATHERING_DETAILS")}
GATHERING_TURNS_SO_FAR: ${gatheringTurns}

CURRENT_INCIDENT_FACTS:
${currentFacts}

CONVERSATION_HISTORY:
${recentTurnsText}

CALLER_MESSAGE:
"${params.transcript}"

OUTPUT_LANGUAGE: ${LANGUAGE_RULES[params.language]}

STRICT CLINICAL & CONVERSATIONAL RULES:
1. GREETING / NON-EMERGENCY GUARD: If CALLER_MESSAGE is only a greeting, gibberish, or a non-emergency/prank (e.g., "hello", "hi", "order me a pizza") with NO emergency described and CURRENT_INCIDENT_FACTS is NONE, set turn_intent="GREETING_OR_UNCLEAR", needs_clarification=false, should_dispatch=false, severity="NONE", victim_count=0, injuries=[], cautions=[], first_aid_steps=[], guidance_steps=[], new_advice_keys=[], and clarify warmly in 1 sentence that this is the 108 emergency line and ask if anyone needs medical help.
2. SMART EVIDENCE GATHERING (ONLY WHEN CURRENT_INCIDENT_FACTS IS NONE):
   - DISPATCH IMMEDIATELY (needs_clarification=false, should_dispatch=true) if:
     a) The caller reports ANY clear injury or critical flag (unconscious, not breathing, severe bleeding, head injury, chest pain, burns, fracture, trapped, multiple victims), OR
     b) Both incident type AND victim/injury details are clear, OR
     c) GATHERING_TURNS_SO_FAR >= 1 (NEVER delay Golden Hour dispatch beyond 1 quick clarifying question!).
   - ASK 1 CRISP CLARIFYING QUESTION (needs_clarification=true, should_dispatch=false, turn_intent="NEW_PRIMARY_INCIDENT") ONLY when GATHERING_TURNS_SO_FAR == 0 AND the message is genuinely vague (e.g., "there was an accident here", "help please crash on road" with zero injury/victim details):
     Reassure them warmly that their GPS location is locked and ask ONE short, focused question in ${LANGUAGE_RULES[params.language]}: how many people are hurt, and is anyone unconscious or bleeding heavily?
3. MULTI-INCIDENT DETECTION: If CURRENT_INCIDENT_FACTS exists AND the caller explicitly reports a SEPARATE, DISTINCT second accident or asks for a second ambulance for another crash, set turn_intent="NEW_DISTINCT_INCIDENT", needs_clarification=false, should_dispatch=true, and extract mentioned_location if given.
4. ANSWER EXACT QUESTION FIRST: If the caller asks a specific first-aid question (e.g., "Should I remove his helmet?", "Can I give water?"), sentence 1 of spoken_response MUST directly answer that exact question calmly (never diagnose or prescribe medication).
5. ZERO REPETITION & STRICT LANGUAGE LOCK:
   - ALL text fields (spoken_response, guidance_steps, cautions, first_aid_steps, next_checkin_prompt) MUST be in ${LANGUAGE_RULES[params.language]}.
   - Extract accurate victim_count (integer >= 1; e.g., "10 people injured" -> 10) and critical_victim_count (how many are unconscious, severely bleeding, head-injured, or trapped). If mixed injuries without all-critical detail (e.g., "10 people injured with bleeding and fractures"), set critical_victim_count to roughly half (e.g., 5) or 0 if moderate.
   - Mention helmet removal ONLY if helmet_present=true OR caller explicitly mentions a bike/two-wheeler/helmet.
   - Mention water/fluids ONLY if unconscious=true, head_injury=true, severe_bleeding=true, or caller explicitly asks about giving water/food.
   - MINOR INJURY RULE: Isolated minor cuts/scrapes on a conscious, alert, breathing victim (e.g., "minor wrist cut", "small scrape") MUST set severe_bleeding=false and severity="GREEN" (or "AMBER" for moderate fracture) so it routes to BLS — NEVER RED/ALS unless bleeding is explicitly heavy/spurting or paired with red flags.
6. PROACTIVE CALM FIRST-AID GUIDANCE (WHEN should_dispatch=true OR active incident exists):
   - spoken_response MUST be 2-3 calm, reassuring sentences in ${LANGUAGE_RULES[params.language]} confirming help/status AND delivering the #1 most urgent safe action, ending with a gentle conversational prompt (e.g., say "okay" when ready for the next step, or tell me if anything changes).
   - guidance_steps MUST contain 4 progressive, calm, supportive safety/first-aid steps (1-2 short sentences each, in ${LANGUAGE_RULES[params.language]}) tailored to clinical_flags.
   - next_checkin_prompt MUST be a warm 1-sentence check-in question in ${LANGUAGE_RULES[params.language]} asking if the patient is still breathing steadily or if they need any other instruction.`;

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
      };
    } catch (err) {
      console.warn(`[ClinicalEngine] ${attempt.model} failed:`, err);
    }
  }

  return buildFallbackOutput(params);
}
