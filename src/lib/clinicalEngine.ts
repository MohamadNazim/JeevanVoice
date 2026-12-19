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
  "ஒரு": 1, "இரண்டு": 2, "ரெண்டு": 2, "மூன்று": 3, "மூணு": 3,
  "நான்கு": 4, "நாலு": 4, "ஐந்து": 5, "அஞ்சு": 5, "ஆறு": 6,
  "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "பத்து": 10,
  rendu: 2, moonu: 3, naalu: 4, anju: 5, paththu: 10,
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
    ta: "நீங்க நல்லா ஹெல்ப் பண்றீங்க — ஆம்புலன்ஸ் வந்துட்டே இருக்கு. இப்போ நிலைமை எப்படி இருக்கு, வேற ஏதாவது உதவி வேணுமா?",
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
    /(unconscious|fainted|bleed|blood|head|spine|neck|chest|burn|breath|fracture|broken|trapped|dead|serious|severe|critical|heavy|minor|cut|scrape|two|three|four|five|ten|\d+|பலத்த|ரத்தம்|தலை|தலையில|ஹெட்|ஹெவி|மயக்கம்|மூச்சு|இரண்டு|ரெண்டு|மூன்று|மூணு|நாலு|பத்து|அடிபட்டு|காயம்|गंभीर|खून|बेहोश|सिर|सांस|दो|तीन|दस)/.test(
      lower
    );
  const mentionsEmergency =
    /(accident|crash|collision|hit|fell|emergency|help|விபத்து|ஆக்சிடென்ட்|உதவி|दुर्घटना|मदद|एक्सीडेंट)/.test(
      lower
    );
  return mentionsEmergency && !hasDetail && text.trim().length < 75;
}

function answerDeterministicQuestion(
  transcript: string,
  language: LanguageCode,
  activeIncident: Incident
): string | null {
  const lower = transcript.toLowerCase();
  const eta =
    activeIncident.assigned_ambulance?.pickup_eta_mins ??
    activeIncident.eta_minutes ??
    6;
  const units =
    activeIncident.assigned_units?.length ??
    activeIncident.required_ambulances ??
    1;

  // Water / drinking / food
  if (/(water|drink|juice|thirsty|தண்ணி|தண்ணீர்|குடிக்க|पानी|पीने)/.test(lower)) {
    if (language === "ta") {
      return "மயக்கத்துலயோ தலையில அடிபட்டு இருக்கும்போதோ தண்ணி கொடுத்தா புரையேறி மூச்சு திணறலாம். அப்புறம் ஹாஸ்பிடல் ட்ரீட்மென்ட்டுக்கும் சிக்கலாகும். வேணும்னா ஈரத்துணியால உதட்டை மட்டும் லேசா துடைச்சு விடுங்க.";
    }
    if (language === "hi") {
      return "सिर में चोट या बेहोशी के दौरान पानी देने से फेफड़ों में पानी जा सकता है और सांस रुकने या इलाज में दिक्कत हो सकती है। आप चाहें तो गीले कपड़े से सिर्फ होंठ पोंछ सकते हैं। कोई और सवाल है या अगला कदम बताऊं?";
    }
    return "Giving water during a head injury or drowsiness can cause choking into the lungs and complicate emergency treatment. You can gently moisten their lips with a damp cloth instead. Any other question, or should I give the next step?";
  }

  // Helmet removal
  if (/(helmet|ஹெல்மெட்|हेलमेट)/.test(lower)) {
    if (language === "ta") {
      return "ஹெல்மெட்டை அவசரப்பட்டு கழட்டாதீங்க, கழுத்துல இன்னும் அடிபடலாம். அவங்களுக்கு மூச்சு விட ரொம்ப சிரமமா இருந்தா மட்டும் மெதுவா கிளாஸை (visor) திறந்து விடுங்க.";
    }
    if (language === "hi") {
      return "अगर वे ठीक से सांस ले रहे हैं तो हेलमेट न उतारें, क्योंकि इससे गर्दन और रीढ़ को नुकसान हो सकता है। सिर्फ सांस रुकने पर ही सिर-गर्दन को सहारा देकर सावधानी से उतारें।";
    }
    return "Do not remove the helmet if they are breathing steadily, as pulling it off can twist an injured neck or spine. Only remove it while supporting the head and neck if their airway is blocked or they stop breathing.";
  }

  // Moving / lifting victim
  if (/(move|lift|sit|carry|நகர்த்த|தூக்க|உட்கார|हिला|उठा|बैठा)/.test(lower)) {
    if (language === "ta") {
      return "ரொம்ப ஆபத்தான டிராஃபிக் இல்ல தீ மாதிரி பிரச்சனை இல்லன்னா அவங்களை அசைக்காதீங்க. நகர்த்துனா முதுகு இல்ல கழுத்துல அடி அதிகமாகலாம்.";
    }
    if (language === "hi") {
      return "जब तक आग या ट्रैफिक का सीधा खतरा न हो, उन्हें उठाएं या बिठाएं नहीं। सिर और गर्दन को बिल्कुल सीधा और स्थिर रखें।";
    }
    return "Do not lift or sit them up unless there is immediate danger like fire or oncoming traffic; keep their head and neck completely still and aligned.";
  }

  // Bleeding control
  if (/(bleed|blood|cloth|bandage|ரத்தம்|இரத்தம்|துணி|खून|कपड़ा)/.test(lower)) {
    if (language === "ta") {
      return "ரத்தம் வர்ற இடத்துல சுத்தமான துணி வச்சு நல்லா அழுத்திப் பிடிங்க. துணி நனைஞ்சா அதை எடுக்காம, அதுக்கு மேல இன்னொரு துணி வைங்க.";
    }
    if (language === "hi") {
      return "साफ कपड़े से घाव पर लगातार सीधा दबाव बनाए रखें; अगर कपड़ा भीग जाए तो उसे हटाए बिना ऊपर से दूसरा कपड़ा रखकर दबाएं।";
    }
    return "Keep firm, direct pressure on the wound with a clean cloth; if it soaks through, place another cloth on top without lifting the first one.";
  }

  // Breathing / shaking / CPR
  if (/(breath|shaking|shiver|cpr|மூச்சு|நடுங்கு|सांस|कांप)/.test(lower)) {
    if (language === "ta") {
      return "அவங்க நெஞ்சு ஏறி இறங்கி மூச்சு வருதான்னு பாருங்க. காலர், பெல்ட் மாதிரி டைட்டா இருக்குறதை லூஸ் பண்ணி விடுங்க.";
    }
    if (language === "hi") {
      return "देखें कि छाती नियमित रूप से ऊपर-नीचे हो रही है या नहीं; तंग कॉलर या कपड़े ढीले करें और वायुमार्ग खुला रखें।";
    }
    return "Watch their chest to confirm steady breathing, loosen tight collars or clothing, and keep the airway clear without tilting the neck.";
  }

  // Ambulance ETA / status
  if (/(eta|when|how long|where|ambulance|arriving|எப்ப|எவ்வளவு|ஆம்புலன்ஸ்|कब|कितनी देर|एम्बुलेंस)/.test(lower)) {
    if (language === "ta") {
      return `ஆம்புலன்ஸ் வந்துட்டே இருக்கு, இன்னும் சுமார் ${eta} நிமிஷத்துல அங்க வந்துரும். நீங்க லைன்லயே இருங்க.`;
    }
    if (language === "hi") {
      return `${units} एम्बुलेंस पहले ही निकल चुकी हैं और पहली यूनिट लगभग ${eta} मिनट में आपके पास पहुंच जाएगी।`;
    }
    return `${units} ambulance${units > 1 ? "s are" : " is"} already en route — the first unit should reach you in about ${eta} minutes.`;
  }

  return null;
}

function buildFallbackOutput(params: {
  transcript: string;
  language: LanguageCode;
  activeIncident: Incident | null;
  gatheringTurns?: number;
}): ClinicalEngineOutput {
  if (isPureGreetingOrPrank(params.transcript) && !params.activeIncident) {
    const greetings: Record<LanguageCode, string> = {
      ta: "ஹலோ, இது ஜீவன்வாய்ஸ் 108 உதவி. என்ன ஆச்சு, யாருக்காவது அடிபட்டுருக்கா?",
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
      ta: "உங்க லொகேஷன் கிடைச்சுருச்சு. எத்தனை பேருக்கு அடிபட்டுருக்கு? யாராவது மயக்கமா இருக்காங்களா இல்ல ரத்தம் அதிகமா போகுதா?",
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

  if (params.activeIncident && !isDistinctSecond) {
    const qaReply = answerDeterministicQuestion(
      params.transcript,
      params.language,
      params.activeIncident
    );
    if (qaReply) {
      return {
        turn_intent: "FOLLOWUP_QUESTION",
        needs_clarification: false,
        should_dispatch: false,
        severity: params.activeIncident.severity,
        victim_count: params.activeIncident.victim_count,
        accident_signature:
          params.activeIncident.accident_signature ?? "road_trauma",
        injuries: params.activeIncident.injuries,
        clinical_flags: {
          ...defaultFlags(),
          ...(params.activeIncident.clinical_flags ?? {}),
        },
        mentioned_location: null,
        cautions: [],
        first_aid_steps: [],
        guidance_steps: params.activeIncident.guidance_steps ?? [],
        next_checkin_prompt: getLocalizedCheckinPrompt(params.language),
        new_advice_keys: [],
        spoken_response: qaReply,
        triage_source: "deterministic_fallback",
      };
    }
  }

  const flags = defaultFlags();
  flags.unconscious = /unconscious|fainted|not waking|மயக்கம்|மயக்க|சுயநினைவு|बेहोश/.test(lower);
  flags.head_injury = /head|ear|skull|brain|தலை|தலையில|ஹெட்|सिर/.test(lower);
  const isMinor =
    /minor|small scrape|superficial|சிறிய/.test(lower) &&
    !/heavy|spurting|severe|ஹெவி|அதிக|ज्यादा|गंभीर/.test(lower);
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

  const hasHeavyImpact = /heavy|ஹெவியான|பலத்த|गंभीर/.test(lower);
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
    hasHeavyImpact ||
    hasTrapped;

  const severity = isMinor && !hasRed
    ? "GREEN"
    : hasRed
    ? "RED"
    : params.activeIncident?.severity ?? "AMBER";

  const replies: Record<LanguageCode, string> = {
    ta: "ஆம்புலன்ஸ் உடனே கிளம்பிடுச்சு, இன்னும் கொஞ்ச நேரத்துல வந்துரும். இப்போ அடிபட்டவங்க தலையையும் கழுத்தையும் அசைக்காதீங்க, ரத்தம் வந்தா சுத்தமான துணி வச்சு அழுத்திப் பிடிங்க. முடிச்சதும் 'ஓகே' சொல்லுங்க.",
    hi: "घबराइए मत, 108 एम्बुलेंस रास्ते में है। साफ कपड़े से चोट पर हल्का दबाव बनाए रखें।",
    en: "Take a steady breath, you're doing the right thing. 108 help is on the way — apply firm, gentle pressure on any bleeding with a clean cloth.",
  };

  const fallbackSteps: Record<LanguageCode, string[]> = {
    ta: [
      "அடிபட்டவங்க தலையையும் கழுத்தையும் சுத்தமா அசைக்காதீங்க, அப்படியே படுக்க வச்சிருங்க.",
      "ரத்தம் வர்ற இடத்துல சுத்தமான துணி வச்சு நல்லா அழுத்திப் பிடிங்க. துணி நனைஞ்சா அதை எடுக்காம, அதுக்கு மேல இன்னொரு துணி வைங்க.",
      "அவங்க நெஞ்சு ஏறி இறங்கி மூச்சு வருதான்னு பாருங்க. காலர், பெல்ட் மாதிரி டைட்டா இருக்குறதை லூஸ் பண்ணி விடுங்க.",
      "வண்டிங்க வர்ற பக்கம் நிக்காதீங்க. பார்க்கிங் லைட் ஆன் பண்ணி, மத்த வண்டிகளுக்குத் தெரியுற மாதிரி சிக்னல் காட்டுங்க.",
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
    ta: [
      "மயக்கமா இருக்குறவங்களுக்கு தண்ணியோ சாப்பாடோ எதுவும் குடிக்கக் கொடுக்காதீங்க.",
      "அடிபட்டவங்க தலையையும் கழுத்தையும் சுத்தமா அசைக்காதீங்க.",
    ],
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
  currentStepIndex?: number;
  lastAiUtterance?: string;
}): Promise<ClinicalEngineOutput> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    return buildFallbackOutput(params);
  }

  const ai = new GoogleGenAI({ apiKey });

  const currentFacts = params.activeIncident
    ? JSON.stringify({
        incident_id: params.activeIncident.id,
        severity: params.activeIncident.severity,
        victim_count: params.activeIncident.victim_count,
        injuries: params.activeIncident.injuries,
        clinical_flags: params.activeIncident.clinical_flags,
        assigned_units: params.activeIncident.assigned_units?.length ?? 1,
        eta_mins:
          params.activeIncident.assigned_ambulance?.pickup_eta_mins ??
          params.activeIncident.eta_minutes ??
          null,
        target_hospital: params.activeIncident.nearest_hospital,
        current_guidance_steps: params.activeIncident.guidance_steps ?? [],
        current_step_index: params.currentStepIndex ?? 0,
        last_ai_utterance: params.lastAiUtterance ?? null,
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
          .slice(-12)
          .map((t) => `${t.role}: ${t.text}`)
          .join("\n")
      : "None";

  const gatheringTurns = params.gatheringTurns ?? 0;

  const tamilStyleBlock =
    params.language === "ta"
      ? `
NATIVE SPOKEN TAMIL GRAMMAR RULES (STRICT):
- THINK DIRECTLY IN TAMIL — NEVER literally translate English sentences ("dubbed movie" Tamil is forbidden).
- Sound like a calm, confident, respectful Chennai / Tamil Nadu 108 coordinator speaking naturally on the phone today.
- GRAMMAR CONSISTENCY: Always use polite, consistent everyday spoken Tamil (நீங்க, பண்ணுங்க, பாருங்க, சொல்லுங்க, கொடுக்காதீங்க, அசைக்காதீங்க). NEVER mix formal/informal verbs in the same sentence (e.g., never "நீங்கள் அசைக்காதே" or "பண்ணிடுங்கள்").
- STRICTLY BANNED "DUBBED MOVIE" / LITERARY PHRASES -> NATURAL REPLACEMENTS:
  * BANNED: "நீங்கள் சிறப்பாக செய்கிறீர்கள்" -> USE: "பரவாயில்லை, நல்லா ஹெல்ப் பண்றீங்க"
  * BANNED: "நான் உங்களுக்காக இங்கே இருக்கிறேன்" -> USE: "பயப்படாதீங்க, நான் லைன்லயே இருக்கேன்"
  * BANNED: "அவரது மார்பு உயர்கிறதா என்று சரிபார்க்கவும்" -> USE: "அவங்க ஒழுங்கா மூச்சு விடுறாங்களான்னு பாருங்க"
  * BANNED: "உடனடியாக சுத்தமான துணியால் அழுத்தம் கொடுக்கவும்" -> USE: "சுத்தமான துணி வச்சு ரத்தம் வர்ற இடத்துல நல்லா அழுத்திப் பிடிங்க"
  * BANNED: "எனது அடுத்த அறிவுறுத்தலுக்கு தயாராக இருந்தால்" -> USE: "இதைப் பண்ணிட்டு 'ஓகே' சொல்லுங்க, அடுத்த ஸ்டெப் சொல்றேன்"
  * BANNED: "அவசர ஊர்தி விரைவில் வந்து சேரும்" -> USE: "ஆம்புலன்ஸ் கிளம்பிடுச்சு, இன்னும் சில நிமிஷத்துல அங்க வந்துரும்"
  * BANNED: "தயவுசெய்து அவர்களின் கழுத்தை நிலைப்படுத்தவும்" -> USE: "அவங்க தலையையும் கழுத்தையும் சுத்தமா அசைக்காதீங்க"`
      : "";

  const prompt = `You are JeevanVoice, a live, sharp, empathetic 108 emergency medical co-pilot in Tamil Nadu.
STAGE=${params.callStage ?? (params.activeIncident ? "DISPATCHED_COACHING" : "GATHERING_DETAILS")} GATHER_TURNS=${gatheringTurns}
FACTS=${currentFacts}
HISTORY=${recentTurnsText}
CALLER="${params.transcript}"
LANG=${LANGUAGE_RULES[params.language]}${tamilStyleBlock}

RULES:
1. GREETING/PRANK ONLY WHEN FACTS=NONE: If FACTS=NONE and no emergency, set turn_intent="GREETING_OR_UNCLEAR", needs_clarification=false, should_dispatch=false, severity="NONE", victim_count=0.
2. ACTIVE CALL GUARD (FACTS != NONE): NEVER return GREETING_OR_UNCLEAR when FACTS exists! Classify into:
   - FOLLOWUP_QUESTION (any caller question/concern like "Why no water?", "Can I remove helmet?", "When will ambulance arrive?", "He is shaking"): DIRECTLY answer their exact question in 2-3 clear, natural, empathetic sentences in ${LANGUAGE_RULES[params.language]} + 1 short check-in ("Any other question, or ready for the next step?").
   - UPDATE_CURRENT_INCIDENT (worsening symptom, bleeding worse, stopped breathing, or more victims): update clinical_flags/victim_count/severity and give immediate updated actions.
   - NEW_DISTINCT_INCIDENT: only if caller explicitly reports a separate 2nd crash elsewhere.
3. ANTI-REPETITION (TURN 2+): STRICTLY FORBIDDEN to start spoken_response with canned templates like "Don't worry, I'm here with you" / "Take a deep breath" / "பயப்பட வேண்டாம்" / "கவலைப்படாதீங்க, நான் உங்க கூட இருக்கேன்". Answer the caller's actual words in Sentence 1!
4. VAGUE TURN 1 (FACTS=NONE, GATHER_TURNS=0, no injury/victim details): needs_clarification=true, should_dispatch=false, confirm GPS locked & ask victim count + unconscious/bleeding.
5. DISPATCH IMMEDIATELY (FACTS=NONE, should_dispatch=true) if ANY injury/red flag OR victim details OR GATHER_TURNS>=1. Extract accurate victim_count (including Tamil/Tanglish like "ரெண்டு"=2, "மூணு"=3) and critical_victim_count. Minor cut/scrape on alert victim => severe_bleeding=false, severity="GREEN".
6. STRICT LANG: All text in ${LANGUAGE_RULES[params.language]}. Non-diagnostic first-aid/safety only.
7. OUTPUT: spoken_response = 2 short, crisp, natural sentences (~18-32 words total); guidance_steps = 4 calm safety/first-aid steps; next_checkin_prompt = 1 warm check-in.`;

  const attempts = [
    {
      model: "gemini-3.5-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    },
    {
      model: "gemini-3.1-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    },
    {
      model: "gemini-3.8-flash",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 1200,
      },
    },
    {
      model: "gemini-2.5-flash-lite",
      config: {
        responseMimeType: "application/json",
        responseSchema: CLINICAL_SCHEMA,
        temperature: 0.3,
        maxOutputTokens: 1200,
        thinkingConfig: { thinkingBudget: 0 },
      },
    },
  ];

  const cascadeStart = Date.now();
  const PER_MODEL_TIMEOUT_MS = 3500;
  const TOTAL_CASCADE_CAP_MS = 6000;

  for (const attempt of attempts) {
    if (Date.now() - cascadeStart >= TOTAL_CASCADE_CAP_MS) {
      console.warn("[ClinicalEngine] Total 6s cascade budget exceeded — using deterministic fallback.");
      break;
    }
    const cooldown = modelCooldownUntil.get(attempt.model) ?? 0;
    if (Date.now() < cooldown) {
      continue;
    }
    const remaining = Math.max(500, TOTAL_CASCADE_CAP_MS - (Date.now() - cascadeStart));
    const timeoutMs = Math.min(PER_MODEL_TIMEOUT_MS, remaining);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
      const res = await Promise.race([
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: { ...attempt.config, abortSignal: controller.signal },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(`Timeout after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
      if (timer) clearTimeout(timer);

      const raw = res.text?.trim();
      if (!raw) {
        throw new Error(`Empty response from ${attempt.model}`);
      }

      const parsed = JSON.parse(raw) as Partial<ClinicalEngineOutput>;
      if (!parsed.spoken_response || typeof parsed.spoken_response !== "string") {
        throw new Error("Missing spoken_response in parsed JSON");
      }

      const resolvedIntent =
        params.activeIncident && parsed.turn_intent === "GREETING_OR_UNCLEAR"
          ? "FOLLOWUP_QUESTION"
          : parsed.turn_intent ?? (params.activeIncident ? "FOLLOWUP_QUESTION" : "NEW_PRIMARY_INCIDENT");

      return {
        turn_intent: resolvedIntent,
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
