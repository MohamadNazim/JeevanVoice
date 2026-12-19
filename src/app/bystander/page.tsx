"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Check,
  Copy,
  HeartPulse,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  PhoneOff,
  Search,
  Send,
  ShieldAlert,
  Volume2,
  X,
} from "lucide-react";
import {
  CallStage,
  Incident,
  LanguageCode,
  Modality,
  TtsStatus,
} from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { buildSmsFromIncident, buildSmsPayload } from "@/lib/smsTelemetry";
import { useAccurateLocation } from "@/hooks/useAccurateLocation";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";

const PinPickerMap = dynamic(() => import("@/components/PinPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="animate-shimmer flex h-56 w-full items-center justify-center rounded-2xl border border-border-subtle bg-surface-2 text-xs text-secondary">
      Loading Tamil Nadu map...
    </div>
  ),
});

function isMobileBrowser(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  );
}

const VALID_SHORT_CONFIRMATIONS = new Set([
  "ok",
  "no",
  "hi",
  "yes",
  "சரி",
  "ஓகே",
  "ஆம்",
  "இல்ல",
  "हाँ",
  "जी",
]);

const TAP_INTERRUPT_CUE: Record<LanguageCode, string> = {
  ta: "பேச இதைத் தட்டுங்க",
  en: "Tap to Interrupt & Speak",
  hi: "बोलने के लिए टैप करें",
};

type CallState = "IDLE" | "LISTENING" | "THINKING" | "SPEAKING";
type CallUiState =
  | "IDLE"
  | "SPEAKING_GREETING"
  | "LISTENING"
  | "ANALYZING"
  | "SPEAKING_REPLY";

const UI_PILL_LABELS: Record<CallUiState, Record<LanguageCode, string>> = {
  IDLE: {
    ta: "ரெடி",
    en: "Ready",
    hi: "तैयार",
  },
  SPEAKING_GREETING: {
    ta: "ஜீவன்வாய்ஸ் பேசுது...",
    en: "JeevanVoice Speaking...",
    hi: "जीवनवॉइस बोल रहा है...",
  },
  LISTENING: {
    ta: "சொல்லுங்க, கேட்டுட்டு இருக்கேன்...",
    en: "Listening to you... Speak now",
    hi: "आपको सुन रहा हूँ... बोलिए",
  },
  ANALYZING: {
    ta: "108 ஆம்புலன்ஸ் ஏற்பாடு பண்றேன்...",
    en: "Coordinating 108 Dispatch...",
    hi: "108 एम्बुलेंस समन्वय हो रहा है...",
  },
  SPEAKING_REPLY: {
    ta: "நான் பேசுறேன் (நடுவுல நீங்க பேசலாம்)",
    en: "108 Assistant Speaking (Interrupt anytime)",
    hi: "108 सहायक बोल रहा है (कभी भी बोलें)",
  },
};

interface VoiceTurnApiResponse {
  turn_intent?: string;
  call_stage?: CallStage;
  needs_clarification?: boolean;
  should_dispatch?: boolean;
  next_step_index?: number;
  incident?: Incident | null;
  deduplicated?: boolean;
  escalated?: boolean;
  spoken_response?: string;
  reply?: string;
  guidance_steps?: string[];
  do_now?: string[];
  do_not_do?: string[];
  next_checkin_prompt?: string;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  tts_provider?: string | null;
  ttsOk?: boolean;
  tts_status?: TtsStatus;
}

const WELCOME_GREETING: Record<LanguageCode, string> = {
  en: "Hello, I am JeevanVoice, your 108 Emergency Assistant. Don't panic, I am here with you. Tell me what happened and how many people are hurt.",
  ta: "ஹலோ, இது ஜீவன்வாய்ஸ் 108 உதவி. பயப்படாதீங்க, நான் உங்க கூடவே இருக்கேன். என்ன ஆச்சு, எத்தனை பேருக்கு அடிபட்டுருக்குன்னு சொல்லுங்க.",
  hi: "नमस्ते, मैं जीवनवॉइस 108 इमरजेंसी असिस्टेंट हूँ। घबराइए मत, मैं आपके साथ हूँ। बताइए क्या हुआ और कितने लोग घायल हैं?",
};

const LISTEN_PILL: Record<LanguageCode, string> = {
  ta: "சொல்லுங்க, கேட்டுட்டு இருக்கேன்...",
  en: "Listening to you... Speak now",
  hi: "आपको सुन रहा हूँ... बोलिए",
};

const QUICK_VOICE_CHIPS: Record<
  LanguageCode,
  { next: string; worse: string; help: string; stageGathering: string; stageHolding: string }
> = {
  en: {
    next: "Okay, next step",
    worse: "Condition worsened",
    help: "Need another instruction",
    stageGathering: "Gathering Details",
    stageHolding: "Holding Line · Unit En Route",
  },
  ta: {
    next: "ஓகே, அடுத்த ஸ்டெப்",
    worse: "நிலைமை மோசமாகுது",
    help: "வேற உதவி வேணும்",
    stageGathering: "விவரம் கேட்குது",
    stageHolding: "லைன்ல இருக்கு · ஆம்புலன்ஸ் வருது",
  },
  hi: {
    next: "ठीक है, अगला कदम",
    worse: "हालत बिगड़ रही है",
    help: "एक और निर्देश चाहिए",
    stageGathering: "विवरण लिया जा रहा है",
    stageHolding: "लाइन पर · एम्बुलेंस आ रही है",
  },
};

interface SpeechRecognitionResultItem {
  0: { transcript: string };
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultItem;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onspeechstart?: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const SPEECH_LANG: Record<LanguageCode, string> = {
  ta: "ta-IN",
  en: "en-IN",
  hi: "hi-IN",
};

const UI_COPY: Record<
  LanguageCode,
  {
    idleStatus: string;
    listeningStatus: string;
    thinkingStatus: string;
    stateLabels: Record<CallState, string>;
    textPlaceholder: string;
    quickAsks: string[];
  }
> = {
  ta: {
    idleStatus: "பேச கீழ தட்டுங்க. 108 உதவி ரெடியா இருக்கு.",
    listeningStatus: "சொல்லுங்க, கேட்டுட்டு இருக்கேன்...",
    thinkingStatus: "108 ஆம்புலன்ஸ் ஏற்பாடு பண்றேன்...",
    stateLabels: {
      IDLE: "ரெடி",
      LISTENING: "சொல்லுங்க, கேட்டுட்டு இருக்கேன்...",
      THINKING: "108 ஆம்புலன்ஸ் ஏற்பாடு பண்றேன்...",
      SPEAKING: "நான் பேசுறேன் (நடுவுல நீங்க பேசலாம்)",
    },
    textPlaceholder: "என்ன ஆச்சுன்னு டைப் பண்ணுங்க...",
    quickAsks: ["ரத்தம் நிற்கல", "மயக்கமா இருக்காங்க", "மூச்சு விட சிரமம்"],
  },
  en: {
    idleStatus: "Tap below to speak. Emergency care is ready.",
    listeningStatus: "Listening... tell me what happened",
    thinkingStatus: "Connecting to 108 triage...",
    stateLabels: {
      IDLE: "Ready",
      LISTENING: "Listening",
      THINKING: "Processing",
      SPEAKING: "Speaking · Tap to interrupt",
    },
    textPlaceholder: "Describe the emergency or ask first-aid...",
    quickAsks: ["Heavy bleeding", "Unconscious", "Not breathing"],
  },
  hi: {
    idleStatus: "बोलने के लिए नीचे टैप करें। 108 सहायता तैयार है।",
    listeningStatus: "सुन रहे हैं... बताएं क्या हुआ",
    thinkingStatus: "108 ट्राइएज से जुड़ रहे हैं...",
    stateLabels: {
      IDLE: "तैयार",
      LISTENING: "सुन रहे हैं",
      THINKING: "जांच हो रही है",
      SPEAKING: "बोल रहा है · टोकने के लिए टैप करें",
    },
    textPlaceholder: "आपातकाल का वर्णन करें या प्राथमिक उपचार पूछें...",
    quickAsks: ["खून नहीं रुक रहा", "बेहोश है", "सांस लेने में दिक्कत"],
  },
};

export default function BystanderPage() {
  const [language, setLanguage] = useState<LanguageCode>("ta");
  const [modality, setModality] = useState<Modality>("voice");
  const [callState, setCallState] = useState<CallState>("IDLE");
  const [callUiState, setCallUiState] = useState<CallUiState>("IDLE");
  const [statusLine, setStatusLine] = useState<string>("");
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  const [callerSessionId, setCallerSessionId] = useState<string>(
    () => `sess-${Math.random().toString(36).slice(2, 10)}`
  );
  const [sessionIncidents, setSessionIncidents] = useState<Incident[]>([]);
  const [activeIncidentId, setActiveIncidentId] = useState<string | null>(null);
  const [dedupBanner, setDedupBanner] = useState<{
    unitId: string | null;
    eta: number | null;
    escalated: boolean;
  } | null>(null);

  const [recentTurns, setRecentTurns] = useState<
    { role: "caller" | "assistant"; text: string }[]
  >([]);
  const [activeGuidanceSteps, setActiveGuidanceSteps] = useState<string[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);
  const [callStage, setCallStage] = useState<CallStage>("GREETING");
  const [localizedDoNow, setLocalizedDoNow] = useState<string[]>([]);
  const [localizedDoNotDo, setLocalizedDoNotDo] = useState<string[]>([]);
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const [micErrorNotice, setMicErrorNotice] = useState<string | null>(null);
  const [voicePillText, setVoicePillText] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState<string>("");
  const [micLevel, setMicLevel] = useState<number>(0);

  // Adjust Pin Modal state
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [draftPin, setDraftPin] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    { lat: number; lng: number; label: string }[]
  >([]);

  const [textInput, setTextInput] = useState("");
  const [textProcessing, setTextProcessing] = useState(false);
  const [followupMessages, setFollowupMessages] = useState<
    { role: "user" | "assistant"; text: string }[]
  >([]);

  const [smsOpen, setSmsOpen] = useState(false);
  const [copiedSms, setCopiedSms] = useState(false);

  // Refs for unbroken state machine, barge-in, and auto-paced coaching
  const callActiveRef = useRef(false);
  const callStateRef = useRef<CallState>(callState);
  const languageRef = useRef<LanguageCode>(language);
  const callerSessionIdRef = useRef(callerSessionId);
  const activeIncidentIdRef = useRef<string | null>(activeIncidentId);
  const recentTurnsRef = useRef(recentTurns);
  const guidanceStepsRef = useRef<string[]>([]);
  const stepIndexRef = useRef<number>(0);
  const callStageRef = useRef<CallStage>("GREETING");
  const gatheringTurnsRef = useRef<number>(0);
  const gatheringPromptedRef = useRef<boolean>(false);
  const nextCheckinPromptRef = useRef<string | null>(null);
  const greetingAudioCacheRef = useRef<
    Partial<Record<LanguageCode, { audioBase64: string; mimeType: string }>>
  >({});
  const greetingBlobUrlsRef = useRef<Partial<Record<LanguageCode, string>>>({});
  const sharedAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeIncidentRef = useRef<Incident | null>(null);
  const activeSpeechResolveRef = useRef<(() => void) | null>(null);
  const speechWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAiUtteranceRef = useRef<string>("");
  const turnIdRef = useRef<number>(0);
  const speakingStartedAtRef = useRef<number>(0);
  const speakerBaselineRmsRef = useRef<number>(0.02);
  const accumulatedFinalRef = useRef<string>("");
  const latestInterimRef = useRef<string>("");
  const commitTurnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionActiveRef = useRef<boolean>(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coachingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micMonitorRafRef = useRef<number | null>(null);
  const speechAboveSinceRef = useRef<number | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const startListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    callerSessionIdRef.current = callerSessionId;
  }, [callerSessionId]);

  useEffect(() => {
    activeIncidentIdRef.current = activeIncidentId;
  }, [activeIncidentId]);

  useEffect(() => {
    recentTurnsRef.current = recentTurns;
  }, [recentTurns]);

  useEffect(() => {
    callStageRef.current = callStage;
  }, [callStage]);

  // Pre-load welcome greeting audio Blob URL for active language (<300ms synchronous playback)
  useEffect(() => {
    if (greetingBlobUrlsRef.current[language]) return;
    const controller = new AbortController();
    fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        text: WELCOME_GREETING[language],
        language,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const mime = res.headers.get("content-type") || "audio/mpeg";
        const buf = await res.arrayBuffer();
        const blob = new Blob([buf], { type: mime });
        greetingBlobUrlsRef.current[language] = URL.createObjectURL(blob);
        const bytes = new Uint8Array(buf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        greetingAudioCacheRef.current[language] = {
          audioBase64: btoa(binary),
          mimeType: mime,
        };
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [language]);

  const broadcastSync = useCallback((updatedIncident?: Incident) => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    if (!syncChannelRef.current) {
      syncChannelRef.current = new BroadcastChannel("jeevanvoice-sync");
    }
    syncChannelRef.current.postMessage({
      type: "INCIDENT_UPDATED",
      incident: updatedIncident,
    });
  }, []);

  const upsertSessionIncident = useCallback((inc: Incident) => {
    setSessionIncidents((prev) => {
      const idx = prev.findIndex((i) => i.id === inc.id);
      if (idx === -1) return [...prev, inc];
      const next = [...prev];
      next[idx] = inc;
      return next;
    });
    setActiveIncidentId(inc.id);
  }, []);

  const handleLocationSync = useCallback(
    async (loc: {
      lat: number;
      lng: number;
      accuracy: number;
      isManualPin: boolean;
      locationName: string | null;
    }) => {
      const currentId = activeIncidentIdRef.current;
      if (!currentId) return;
      try {
        const res = await fetch("/api/incidents", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: currentId,
            latitude: loc.lat,
            longitude: loc.lng,
            accuracy: loc.accuracy,
            is_manual_pin: loc.isManualPin,
            location_name: loc.locationName,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { incident?: Incident };
          if (data.incident) {
            upsertSessionIncident(data.incident);
            broadcastSync(data.incident);
          }
        }
      } catch {
        // ignore live patch error
      }
    },
    [broadcastSync, upsertSessionIncident]
  );

  const {
    gpsFix,
    locationName,
    gpsUnavailable,
    isManualPin,
    setManualPin,
  } = useAccurateLocation(handleLocationSync);

  const gpsFixRef = useRef(gpsFix);
  const locationNameRef = useRef(locationName);
  const isManualPinRef = useRef(isManualPin);

  useEffect(() => {
    gpsFixRef.current = gpsFix;
  }, [gpsFix]);

  useEffect(() => {
    locationNameRef.current = locationName;
  }, [locationName]);

  useEffect(() => {
    isManualPinRef.current = isManualPin;
  }, [isManualPin]);

  const activeIncident =
    sessionIncidents.find((i) => i.id === activeIncidentId) ??
    sessionIncidents[sessionIncidents.length - 1] ??
    null;

  useEffect(() => {
    activeIncidentRef.current = activeIncident;
  }, [activeIncident]);

  // BroadcastChannel listener for instant dispatch updates
  useEffect(() => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    const ch = new BroadcastChannel("jeevanvoice-sync");
    syncChannelRef.current = ch;
    ch.onmessage = (
      event: MessageEvent<{ type?: string; incident?: Incident }>
    ) => {
      const updated = event.data?.incident;
      if (event.data?.type === "INCIDENT_UPDATED" && updated) {
        setSessionIncidents((prev) => {
          if (!prev.some((i) => i.id === updated.id)) return prev;
          return prev.map((i) => (i.id === updated.id ? updated : i));
        });
      }
    };
    return () => {
      ch.close();
      syncChannelRef.current = null;
    };
  }, []);

  // Supabase Realtime + polling fallback for active incident
  useEffect(() => {
    if (!activeIncident?.id) return;
    const supabase = getSupabaseClient();

    if (supabase) {
      const channel = supabase
        .channel(`bystander-incident-${activeIncident.id}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "incidents",
            filter: `id=eq.${activeIncident.id}`,
          },
          (payload) => {
            upsertSessionIncident(payload.new as Incident);
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/incidents", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { incidents: Incident[] };
        const match = data.incidents.find((i) => i.id === activeIncident.id);
        if (match && match.status !== activeIncident.status) {
          upsertSessionIncident(match);
        }
      } catch {
        // ignore
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [activeIncident?.id, activeIncident?.status, upsertSessionIncident]);

  const stopAllAiSpeech = useCallback(() => {
    if (sharedAudioRef.current) {
      sharedAudioRef.current.pause();
      try {
        sharedAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      sharedAudioRef.current.onended = null;
      sharedAudioRef.current.onerror = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      try {
        audioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (coachingTimerRef.current) {
      clearTimeout(coachingTimerRef.current);
      coachingTimerRef.current = null;
    }
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (speechWatchdogRef.current) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    if (commitTurnTimerRef.current) {
      clearTimeout(commitTurnTimerRef.current);
      commitTurnTimerRef.current = null;
    }
    if (activeSpeechResolveRef.current) {
      const resolve = activeSpeechResolveRef.current;
      activeSpeechResolveRef.current = null;
      resolve();
    }
  }, []);

  const stopMicEnergyMonitor = useCallback(() => {
    if (micMonitorRafRef.current !== null) {
      cancelAnimationFrame(micMonitorRafRef.current);
      micMonitorRafRef.current = null;
    }
    speechAboveSinceRef.current = null;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micAudioCtxRef.current) {
      micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
    }
  }, []);

  const stopAllAudioAndMic = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    stopAllAiSpeech();
    stopMicEnergyMonitor();
  }, [stopAllAiSpeech, stopMicEnergyMonitor]);

  const endCall = useCallback(() => {
    turnIdRef.current += 1;
    callActiveRef.current = false;
    accumulatedFinalRef.current = "";
    latestInterimRef.current = "";
    stopAllAudioAndMic();
    setCallState("IDLE");
    setCallUiState("IDLE");
    setVoicePillText(null);
    setMicErrorNotice(null);
    setInterimTranscript("");
    setStatusLine("");
    setTtsNotice(null);
  }, [stopAllAudioAndMic]);

  const startMicEnergyMonitor = useCallback(async () => {
    // ANDROID MOBILE STRICT RULE: NEVER call getUserMedia() during voice call
    if (isMobileBrowser()) return;
    if (
      typeof window === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      micStreamRef.current
    ) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!callActiveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      micAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);

      const checkEnergy = () => {
        if (!callActiveRef.current) return;
        const myTurnId = turnIdRef.current;
        if (callStateRef.current === "SPEAKING") {
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const elapsed = performance.now() - speakingStartedAtRef.current;
          // Ignore first 700ms to settle speaker baseline
          if (elapsed < 700) {
            speakerBaselineRmsRef.current = Math.max(
              speakerBaselineRmsRef.current * 0.8 + rms * 0.2,
              0.02
            );
            speechAboveSinceRef.current = null;
          } else {
            const threshold = Math.max(0.09, speakerBaselineRmsRef.current * 2.1);
            if (rms > threshold) {
              const now = performance.now();
              if (speechAboveSinceRef.current === null) {
                speechAboveSinceRef.current = now;
              } else if (now - speechAboveSinceRef.current >= 450) {
                if (myTurnId !== turnIdRef.current) return;
                turnIdRef.current += 1;
                speechAboveSinceRef.current = null;
                stopAllAiSpeech();
                stopMicEnergyMonitor();
                callStateRef.current = "LISTENING";
                setCallState("LISTENING");
                setCallUiState("LISTENING");
                setVoicePillText(UI_PILL_LABELS.LISTENING[languageRef.current]);
                setStatusLine("");
                startListeningRef.current();
                return;
              }
            } else {
              speechAboveSinceRef.current = null;
            }
          }
        } else {
          speechAboveSinceRef.current = null;
        }
        micMonitorRafRef.current = requestAnimationFrame(checkEnergy);
      };
      micMonitorRafRef.current = requestAnimationFrame(checkEnergy);
    } catch {
      // Ignore if mic stream unavailable (e.g. headless test)
    }
  }, [stopAllAiSpeech, stopMicEnergyMonitor]);

  useEffect(() => {
    if (modality === "text" && callActiveRef.current) {
      endCall();
    }
  }, [modality, endCall]);

  useEffect(() => {
    return () => {
      callActiveRef.current = false;
      stopAllAudioAndMic();
    };
  }, [stopAllAudioAndMic]);

  const playAckTone = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
      osc.onended = () => {
        ctx.close().catch(() => {});
      };
    } catch {
      // ignore
    }
  }, []);

  const scheduleNextCoachingStep = useCallback(
    (
      speakFn: (
        text: string,
        lang: LanguageCode,
        audioBase64?: string | null,
        audioMimeType?: string | null,
        ttsStatus?: TtsStatus
      ) => Promise<void>
    ) => {
      if (coachingTimerRef.current) {
        clearTimeout(coachingTimerRef.current);
        coachingTimerRef.current = null;
      }
      if (!callActiveRef.current) return;

      const stage = callStageRef.current;
      const steps = guidanceStepsRef.current;
      const idx = stepIndexRef.current;

      // Helper to fetch TTS + speak a proactive prompt cleanly
      const speakProactive = async (promptText: string) => {
        if (!callActiveRef.current || callStateRef.current !== "LISTENING") {
          return;
        }
        if (recognitionRef.current) {
          try {
            recognitionRef.current.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
          recognitionActiveRef.current = false;
        }

        const controller = new AbortController();
        ttsAbortRef.current = controller;
        try {
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              text: promptText,
              language: languageRef.current,
            }),
          });
          if (!callActiveRef.current) return;
          if (res.ok) {
            const mime = res.headers.get("content-type") || "audio/mpeg";
            const buf = await res.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let binary = "";
            for (let i = 0; i < bytes.length; i++) {
              binary += String.fromCharCode(bytes[i]);
            }
            await speakFn(promptText, languageRef.current, btoa(binary), mime, "ok");
            return;
          }
        } catch {
          // aborted or failed
        } finally {
          if (ttsAbortRef.current === controller) {
            ttsAbortRef.current = null;
          }
        }
        if (callActiveRef.current) {
          await speakFn(promptText, languageRef.current);
        }
      };

      // Case 1: Gathering details (no incident yet) -> gentle 7s prompt once
      if (stage === "GREETING" || stage === "GATHERING_DETAILS") {
        if (gatheringPromptedRef.current) return;
        coachingTimerRef.current = setTimeout(async () => {
          if (!callActiveRef.current || callStateRef.current !== "LISTENING") return;
          gatheringPromptedRef.current = true;
          const gentleAsk: Record<LanguageCode, string> = {
            ta: "நான் லைன்லயே இருக்கேன் — என்ன ஆச்சு, எத்தனை பேருக்கு அடிபட்டுருக்குன்னு சொல்லுங்க.",
            hi: "मैं अभी भी आपके साथ हूँ — बताइए क्या हुआ और कितने लोग घायल हैं, या चाहें तो Text मोड इस्तेमाल करें।",
            en: "I'm still here with you — tell me what happened and how many people are injured, or tap Text to type.",
          };
          await speakProactive(gentleAsk[languageRef.current]);
        }, 7000);
        return;
      }

      // Case 2: Holding line after all steps delivered -> 20s reassuring check-in loop
      if (stage === "HOLDING_LINE" || steps.length === 0 || idx >= steps.length) {
        callStageRef.current = "HOLDING_LINE";
        setCallStage("HOLDING_LINE");
        setVoicePillText("Holding Line · Checking in every 20s");
        coachingTimerRef.current = setTimeout(async () => {
          if (!callActiveRef.current || callStateRef.current !== "LISTENING") return;
          const inc = activeIncidentRef.current;
          const unitCount = inc?.assigned_units?.length ?? inc?.required_ambulances ?? 1;
          const eta = inc?.assigned_ambulance?.pickup_eta_mins ?? inc?.eta_minutes ?? 6;
          const checkin =
            languageRef.current === "ta"
              ? `நீங்க நல்லா ஹெல்ப் பண்றீங்க. ஆம்புலன்ஸ் இன்னும் ${eta} நிமிஷத்துல வந்துரும். இப்போ நிலைமை எப்படி இருக்கு, வேற ஏதாவது உதவி வேணுமா?`
              : languageRef.current === "hi"
              ? `${unitCount} एम्बुलेंस रास्ते में हैं, पहली यूनिट लगभग ${eta} मिनट में पहुंचेगी। क्या किसी की हालत बदल रही है या कोई मदद चाहिए?`
              : `${unitCount} ambulance${unitCount > 1 ? "s are" : " is"} on the way, first unit in about ${eta} minutes. Is anyone's condition changing, or do you need any other instruction?`;
          await speakProactive(checkin);
        }, 20000);
        return;
      }

      // Case 3: Dispatched coaching -> single 10s auto-paced next instruction
      const delayMs = 10000;
      const myTurnId = turnIdRef.current;
      setVoicePillText(`Next instruction in 10s...`);
      coachingTimerRef.current = setTimeout(async () => {
        if (
          myTurnId !== turnIdRef.current ||
          !callActiveRef.current ||
          callStateRef.current !== "LISTENING"
        ) {
          return;
        }
        const nextText = guidanceStepsRef.current[idx];
        if (!nextText) return;

        const nextStepIdx = idx + 1;
        stepIndexRef.current = nextStepIdx;
        setCurrentStepIndex(nextStepIdx);
        setVoicePillText(`Giving Step ${nextStepIdx} of ${guidanceStepsRef.current.length}...`);
        if (nextStepIdx >= guidanceStepsRef.current.length) {
          callStageRef.current = "HOLDING_LINE";
          setCallStage("HOLDING_LINE");
        }

        const prefixed: Record<LanguageCode, string> = {
          ta: `நான் லைன்லயே இருக்கேன். அடுத்து, ${nextText}`,
          hi: `मैं यहीं आपके साथ हूँ। अगला कदम: ${nextText}`,
          en: `I'm still right here with you. Next, ${nextText}`,
        };
        await speakProactive(prefixed[languageRef.current]);
      }, delayMs);
    },
    []
  );

  const speakResponse = useCallback(
    async (
      text: string,
      lang: LanguageCode,
      audioBase64?: string | null,
      audioMimeType?: string | null,
      ttsStatus?: TtsStatus
    ) => {
      if (!callActiveRef.current) return;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
        recognitionActiveRef.current = false;
      }
      if (coachingTimerRef.current) {
        clearTimeout(coachingTimerRef.current);
        coachingTimerRef.current = null;
      }
      const myTurnId = ++turnIdRef.current;
      speakingStartedAtRef.current = performance.now();
      speakerBaselineRmsRef.current = 0.02;
      lastAiUtteranceRef.current = text;
      callStateRef.current = "SPEAKING";
      setCallState("SPEAKING");
      setCallUiState("SPEAKING_REPLY");
      setVoicePillText(UI_PILL_LABELS.SPEAKING_REPLY[lang]);
      setStatusLine(text);
      setTtsNotice(null);
      setAudioBlocked(false);

      // If /api/voice-turn deferred TTS for <4.5s turn latency, fetch /api/tts now (with 1 clean retry)
      let resolvedAudioB64 = audioBase64 ?? null;
      let resolvedMime = audioMimeType ?? "audio/mpeg";
      if (!resolvedAudioB64 && callActiveRef.current && myTurnId === turnIdRef.current) {
        for (let attempt = 0; attempt < 2 && !resolvedAudioB64 && callActiveRef.current && myTurnId === turnIdRef.current; attempt++) {
          const controller = new AbortController();
          ttsAbortRef.current = controller;
          try {
            const ttsRes = await fetch("/api/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({ text, language: lang }),
            });
            if (ttsRes.ok) {
              resolvedMime = ttsRes.headers.get("content-type") || "audio/mpeg";
              const buf = await ttsRes.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let binary = "";
              for (let i = 0; i < bytes.length; i++) {
                binary += String.fromCharCode(bytes[i]);
              }
              resolvedAudioB64 = btoa(binary);
            }
          } catch {
            // aborted or transient failure
          } finally {
            if (ttsAbortRef.current === controller) {
              ttsAbortRef.current = null;
            }
          }
        }
      }
      if (!callActiveRef.current || myTurnId !== turnIdRef.current) return;

      // Abortable speech promise + hard watchdog timeout so barge-in or missed onended NEVER hangs
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (speechWatchdogRef.current) {
            clearTimeout(speechWatchdogRef.current);
            speechWatchdogRef.current = null;
          }
          if (activeSpeechResolveRef.current === finish) {
            activeSpeechResolveRef.current = null;
          }
          resolve();
        };
        activeSpeechResolveRef.current = finish;

        const maxMs = Math.min(18000, Math.max(5000, text.length * 140));
        speechWatchdogRef.current = setTimeout(finish, maxMs);

        const resumeWithEchoGuard = () => {
          finish();
          setTimeout(() => {
            if (myTurnId !== turnIdRef.current) return;
            if (callActiveRef.current) {
              turnIdRef.current += 1;
              callStateRef.current = "LISTENING";
              setCallState("LISTENING");
              setCallUiState("LISTENING");
              setVoicePillText(UI_PILL_LABELS.LISTENING[languageRef.current]);
              startListeningRef.current();
              scheduleNextCoachingStep(speakResponse);
            } else {
              callStateRef.current = "IDLE";
              setCallState("IDLE");
              setCallUiState("IDLE");
              setVoicePillText(null);
            }
          }, 350);
        };

        if (!resolvedAudioB64) {
          // Session Voice Lock: NEVER use browser speechSynthesis for Tamil or Hindi
          if (
            lang === "en" &&
            typeof window !== "undefined" &&
            "speechSynthesis" in window &&
            callActiveRef.current
          ) {
            const voices = window.speechSynthesis.getVoices?.() ?? [];
            const hasMatchingVoice = voices.some((v) =>
              v.lang.toLowerCase().startsWith("en")
            );
            if (hasMatchingVoice) {
              window.speechSynthesis.cancel();
              const utterance = new SpeechSynthesisUtterance(text);
              utterance.lang = SPEECH_LANG[lang];
              utterance.rate = 0.96;
              utterance.onend = resumeWithEchoGuard;
              utterance.onerror = resumeWithEchoGuard;
              window.speechSynthesis.speak(utterance);
              return;
            }
          }
          setTimeout(resumeWithEchoGuard, 1500);
          return;
        }

        const dataUri = `data:${resolvedMime};base64,${resolvedAudioB64}`;
        const audio = sharedAudioRef.current ?? new Audio();
        audio.src = dataUri;
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
          resumeWithEchoGuard();
        };
        audio.onerror = () => {
          audioRef.current = null;
          resumeWithEchoGuard();
        };
        audio.play().catch(() => {
          setAudioBlocked(true);
          setTtsNotice("Voice playback blocked — tap Unmute");
          setTimeout(resumeWithEchoGuard, 1200);
        });
      });
    },
    []
  );

  const processVoiceTurn = useCallback(
    async (transcript: string) => {
      if (!callActiveRef.current) return;
      const myTurnId = ++turnIdRef.current;
      const activeLang = languageRef.current;
      stopAllAiSpeech();
      playAckTone();
      callStateRef.current = "THINKING";
      setCallState("THINKING");
      setCallUiState("ANALYZING");
      setVoicePillText(UI_PILL_LABELS.ANALYZING[activeLang]);
      setStatusLine(UI_PILL_LABELS.ANALYZING[activeLang]);

      try {
        const res = await fetch("/api/voice-turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            caller_session_id: callerSessionIdRef.current,
            active_incident_id: activeIncidentIdRef.current,
            transcript,
            language: activeLang,
            modality: "voice",
            latitude: gpsFixRef.current?.lat ?? null,
            longitude: gpsFixRef.current?.lng ?? null,
            accuracy: gpsFixRef.current?.accuracy ?? null,
            is_manual_pin: isManualPinRef.current,
            location_name: locationNameRef.current,
            recent_turns: recentTurnsRef.current.slice(-6),
            conversation_history: recentTurnsRef.current
              .slice(-12)
              .map((t) => ({
                role: t.role === "caller" ? "user" : "assistant",
                text: t.text,
              })),
            call_stage: callStageRef.current,
            gathering_turns: gatheringTurnsRef.current,
            current_step_index: stepIndexRef.current,
            last_ai_utterance: lastAiUtteranceRef.current,
          }),
        });

        const data = (await res.json()) as VoiceTurnApiResponse;
        if (!callActiveRef.current || myTurnId !== turnIdRef.current) return;

        const replyText =
          data.spoken_response || data.reply || "108 emergency care is active.";

        setRecentTurns((prev) => [
          ...prev.slice(-8),
          { role: "caller", text: transcript },
          { role: "assistant", text: replyText },
        ]);

        if (data.needs_clarification) {
          gatheringTurnsRef.current += 1;
          gatheringPromptedRef.current = false;
          callStageRef.current = "GATHERING_DETAILS";
          setCallStage("GATHERING_DETAILS");
        }

        if (data.do_now) setLocalizedDoNow(data.do_now);
        if (data.do_not_do) setLocalizedDoNotDo(data.do_not_do);
        if (data.next_checkin_prompt) {
          nextCheckinPromptRef.current = data.next_checkin_prompt;
        }

        if (data.incident) {
          gatheringTurnsRef.current = 0;
          const nextStage = data.call_stage ?? "DISPATCHED_COACHING";
          callStageRef.current = nextStage;
          setCallStage(nextStage);
          upsertSessionIncident(data.incident);
          broadcastSync(data.incident);
          if (data.deduplicated) {
            setDedupBanner({
              unitId:
                data.incident.assigned_ambulance?.unit_id ??
                data.incident.ambulance_unit_id ??
                null,
              eta:
                data.incident.assigned_ambulance?.pickup_eta_mins ??
                data.incident.eta_minutes ??
                null,
              escalated: Boolean(data.escalated),
            });
          } else {
            setDedupBanner(null);
          }
        }

        if (data.guidance_steps && data.guidance_steps.length > 0) {
          guidanceStepsRef.current = data.guidance_steps;
          setActiveGuidanceSteps(data.guidance_steps);
          const nextIdx =
            typeof data.next_step_index === "number" ? data.next_step_index : 0;
          stepIndexRef.current = nextIdx;
          setCurrentStepIndex(nextIdx);
        }

        await speakResponse(
          replyText,
          activeLang,
          data.audioBase64,
          data.audioMimeType,
          data.tts_status
        );
        return;
      } catch (err) {
        console.error("[Bystander] Voice turn error:", err);
      }

      if (callActiveRef.current) {
        startListeningRef.current();
      }
    },
    [
      broadcastSync,
      playAckTone,
      speakResponse,
      stopAllAiSpeech,
      upsertSessionIncident,
    ]
  );

  const startListening = useCallback(() => {
    if (!callActiveRef.current) return;
    if (
      recognitionActiveRef.current ||
      callStateRef.current === "SPEAKING" ||
      callStateRef.current === "THINKING"
    ) {
      return;
    }

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setStatusLine("Voice recognition is not supported in this browser.");
      callActiveRef.current = false;
      setCallState("IDLE");
      return;
    }

    const activeLang = languageRef.current;
    // Update UI state only when transitioning into LISTENING (silent keep-alive restarts skip state toggle)
    if (callStateRef.current !== "LISTENING") {
      callStateRef.current = "LISTENING";
      setCallState("LISTENING");
      setCallUiState("LISTENING");
      setVoicePillText(UI_PILL_LABELS.LISTENING[activeLang]);
    }
    setMicErrorNotice(null);

    const launchRecognition = () => {
      if (!callActiveRef.current || callStateRef.current !== "LISTENING") return;
      const recognition = new SpeechRec();
      recognition.lang = SPEECH_LANG[activeLang];
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      let turnSubmitted = false;

      const commitAccumulatedTurn = () => {
        if (turnSubmitted || !callActiveRef.current) return;
        const fullPayload = [
          accumulatedFinalRef.current,
          latestInterimRef.current,
        ]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (!fullPayload) return;

        // Micro-noise filter: ignore <3 char noise unless valid short confirmation
        const normShort = fullPayload.toLowerCase().replace(/[!.,?।]/g, "").trim();
        if (normShort.length < 3 && !VALID_SHORT_CONFIRMATIONS.has(normShort)) {
          accumulatedFinalRef.current = "";
          latestInterimRef.current = "";
          setInterimTranscript("");
          return;
        }

        turnSubmitted = true;
        accumulatedFinalRef.current = "";
        latestInterimRef.current = "";
        setInterimTranscript("");
        recognitionActiveRef.current = false;
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        processVoiceTurn(fullPayload);
      };

      recognition.onspeechstart = () => {
        if (callStateRef.current === "SPEAKING") {
          turnIdRef.current += 1;
          stopAllAiSpeech();
          callStateRef.current = "LISTENING";
          setCallState("LISTENING");
          setCallUiState("LISTENING");
          setVoicePillText(UI_PILL_LABELS.LISTENING[languageRef.current]);
          setStatusLine("");
        }
      };

      recognition.onresult = (event) => {
        const startIdx = event.resultIndex ?? 0;
        let currentInterim = "";
        for (let i = startIdx; i < event.results.length; i++) {
          const res = event.results[i];
          const chunk = res?.[0]?.transcript?.trim() ?? "";
          if (!chunk) continue;
          if (res.isFinal) {
            const prev = accumulatedFinalRef.current.trim();
            if (!prev) {
              accumulatedFinalRef.current = chunk;
            } else if (chunk.startsWith(prev)) {
              // Android cumulative duplicate guard: replace instead of doubling
              accumulatedFinalRef.current = chunk;
            } else if (!prev.endsWith(chunk)) {
              accumulatedFinalRef.current = `${prev} ${chunk}`;
            }
            latestInterimRef.current = "";
          } else {
            currentInterim = currentInterim ? `${currentInterim} ${chunk}` : chunk;
          }
        }
        if (currentInterim) {
          latestInterimRef.current = currentInterim;
        }

        const fullLive = [accumulatedFinalRef.current, latestInterimRef.current]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (fullLive) {
          setInterimTranscript(fullLive);
          if (commitTurnTimerRef.current) {
            clearTimeout(commitTurnTimerRef.current);
          }
          // 1,600ms speech-completion debounce: sends full multi-chunk utterance on natural pause
          commitTurnTimerRef.current = setTimeout(commitAccumulatedTurn, 1600);
        }
      };

      recognition.onerror = (event) => {
        recognitionActiveRef.current = false;
        if (!callActiveRef.current) return;
        if (
          event.error === "audio-capture" ||
          event.error === "not-allowed" ||
          event.error === "service-not-allowed"
        ) {
          // Stop auto-restart loop cleanly on Android/Chrome mic-lock or permission error
          setMicErrorNotice(
            event.error === "audio-capture"
              ? "Mic busy on device — tap Retry Mic or switch to Text mode."
              : "Microphone permission needed — tap Retry Mic or use Text mode."
          );
          return;
        }
        if (
          (event.error === "no-speech" || event.error === "aborted") &&
          callStateRef.current === "LISTENING"
        ) {
          restartTimerRef.current = setTimeout(() => {
            if (
              callActiveRef.current &&
              callStateRef.current === "LISTENING" &&
              !recognitionActiveRef.current
            ) {
              startListeningRef.current();
            }
          }, 300);
        }
      };

      recognition.onend = () => {
        recognitionActiveRef.current = false;
        if (!callActiveRef.current || turnSubmitted) return;
        if (latestInterimRef.current.trim()) {
          const prev = accumulatedFinalRef.current.trim();
          const chunk = latestInterimRef.current.trim();
          accumulatedFinalRef.current = chunk.startsWith(prev)
            ? chunk
            : prev && !prev.endsWith(chunk)
            ? `${prev} ${chunk}`
            : prev || chunk;
          latestInterimRef.current = "";
        }
        if (callStateRef.current === "LISTENING") {
          // Silent mic keep-alive after 300ms without toggling React state
          restartTimerRef.current = setTimeout(() => {
            if (
              callActiveRef.current &&
              callStateRef.current === "LISTENING" &&
              !recognitionActiveRef.current
            ) {
              startListeningRef.current();
            }
          }, 300);
        }
      };

      recognitionRef.current = recognition;
      try {
        recognitionActiveRef.current = true;
        recognition.start();
      } catch {
        recognitionActiveRef.current = false;
      }
    };

    // Strict Desktop Mic Mutex: release any getUserMedia stream & wait 150ms before SpeechRecognition
    if (!isMobileBrowser() && micStreamRef.current) {
      stopMicEnergyMonitor();
      restartTimerRef.current = setTimeout(launchRecognition, 150);
    } else {
      launchRecognition();
    }
  }, [processVoiceTurn, stopAllAiSpeech, stopMicEnergyMonitor]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  const resetForNewCaller = useCallback(() => {
    if (callActiveRef.current) {
      endCall();
    }
    const fresh = `sess-${Math.random().toString(36).slice(2, 10)}`;
    setCallerSessionId(fresh);
    callerSessionIdRef.current = fresh;
    setSessionIncidents([]);
    setActiveIncidentId(null);
    activeIncidentIdRef.current = null;
    setDedupBanner(null);
    setRecentTurns([]);
    setFollowupMessages([]);
    setActiveGuidanceSteps([]);
    setCurrentStepIndex(0);
    setCallStage("GREETING");
    setLocalizedDoNow([]);
    setLocalizedDoNotDo([]);
    guidanceStepsRef.current = [];
    stepIndexRef.current = 0;
    callStageRef.current = "GREETING";
    gatheringTurnsRef.current = 0;
    gatheringPromptedRef.current = false;
    nextCheckinPromptRef.current = null;
    setStatusLine("");
  }, [endCall]);

  const handleToggleCall = () => {
    if (callState !== "IDLE") {
      recognitionActiveRef.current = false;
      setVoicePillText(null);
      setAudioBlocked(false);
      endCall();
      return;
    }

    // 1. SYNCHRONOUS AudioContext + <audio> unlock inside user click gesture
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") ctx.resume().catch(() => {});
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
        setTimeout(() => ctx.close().catch(() => {}), 200);
      }
    } catch {
      // ignore
    }

    // Start each new call with a fresh caller session so Caller B can test dedup cleanly
    if (activeIncidentIdRef.current) {
      const fresh = `sess-${Math.random().toString(36).slice(2, 10)}`;
      setCallerSessionId(fresh);
      callerSessionIdRef.current = fresh;
      setSessionIncidents([]);
      setActiveIncidentId(null);
      activeIncidentIdRef.current = null;
      setDedupBanner(null);
      setRecentTurns([]);
      setActiveGuidanceSteps([]);
      setCurrentStepIndex(0);
      setLocalizedDoNow([]);
      setLocalizedDoNotDo([]);
      guidanceStepsRef.current = [];
      stepIndexRef.current = 0;
    }

    const activeLang = languageRef.current;
    const myTurnId = ++turnIdRef.current;
    callActiveRef.current = true;
    callStageRef.current = "GATHERING_DETAILS";
    setCallStage("GATHERING_DETAILS");
    gatheringTurnsRef.current = 0;
    gatheringPromptedRef.current = false;
    setMicErrorNotice(null);
    startMicEnergyMonitor();

    const greetingText = WELCOME_GREETING[activeLang];
    speakingStartedAtRef.current = performance.now();
    speakerBaselineRmsRef.current = 0.02;
    lastAiUtteranceRef.current = greetingText;
    accumulatedFinalRef.current = "";
    latestInterimRef.current = "";
    callStateRef.current = "SPEAKING";
    setCallState("SPEAKING");
    setCallUiState("SPEAKING_GREETING");
    setStatusLine(greetingText);
    setVoicePillText(UI_PILL_LABELS.SPEAKING_GREETING[activeLang]);
    setAudioBlocked(false);
    setInterimTranscript("");
    setRecentTurns([{ role: "assistant", text: greetingText }]);

    let greetingDone = false;
    const onGreetingDone = () => {
      if (greetingDone) return;
      greetingDone = true;
      if (speechWatchdogRef.current) {
        clearTimeout(speechWatchdogRef.current);
        speechWatchdogRef.current = null;
      }
      if (activeSpeechResolveRef.current === onGreetingDone) {
        activeSpeechResolveRef.current = null;
      }
      setTimeout(() => {
        if (myTurnId !== turnIdRef.current) return;
        if (callActiveRef.current) {
          turnIdRef.current += 1;
          callStateRef.current = "LISTENING";
          setCallState("LISTENING");
          setCallUiState("LISTENING");
          setVoicePillText(UI_PILL_LABELS.LISTENING[languageRef.current]);
          startListeningRef.current();
          scheduleNextCoachingStep(speakResponse);
        } else {
          callStateRef.current = "IDLE";
          setCallState("IDLE");
          setCallUiState("IDLE");
          setVoicePillText(null);
        }
      }, 350);
    };
    activeSpeechResolveRef.current = onGreetingDone;
    speechWatchdogRef.current = setTimeout(
      onGreetingDone,
      Math.min(18000, Math.max(5000, greetingText.length * 140))
    );

    const speakWithBrowserFallback = () => {
      if (
        activeLang === "en" &&
        typeof window !== "undefined" &&
        "speechSynthesis" in window
      ) {
        const voices = window.speechSynthesis.getVoices?.() ?? [];
        const hasMatchingVoice = voices.some((v) =>
          v.lang.toLowerCase().startsWith("en")
        );
        if (hasMatchingVoice) {
          try {
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(greetingText);
            utterance.lang = SPEECH_LANG[activeLang];
            utterance.rate = 0.96;
            utterance.onend = onGreetingDone;
            utterance.onerror = onGreetingDone;
            window.speechSynthesis.speak(utterance);
            return;
          } catch {
            // ignore
          }
        }
      }
      onGreetingDone();
    };

    // 2. SYNCHRONOUS Greeting Playback right inside the click handler (<300ms)
    const preloadedUrl = greetingBlobUrlsRef.current[activeLang];
    const el = sharedAudioRef.current;
    if (preloadedUrl && el) {
      el.src = preloadedUrl;
      el.onended = onGreetingDone;
      el.onerror = speakWithBrowserFallback;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          setAudioBlocked(true);
          speakWithBrowserFallback();
        });
      }
      return;
    }

    // If pre-loaded Blob isn't ready yet, immediately speak via browser speechSynthesis synchronously
    speakWithBrowserFallback();
  };

  // Instant Barge-In (<150ms) when tapping the orb while SPEAKING (or start when IDLE)
  const handleOrbTap = () => {
    if (callStateRef.current === "SPEAKING" && callActiveRef.current) {
      turnIdRef.current += 1;
      stopAllAiSpeech();
      stopMicEnergyMonitor();
      callStateRef.current = "LISTENING";
      setCallState("LISTENING");
      setCallUiState("LISTENING");
      setVoicePillText(UI_PILL_LABELS.LISTENING[languageRef.current]);
      setStatusLine("");
      startListening();
    } else if (callStateRef.current === "IDLE") {
      handleToggleCall();
    }
  };

  const handleTextSubmit = async (
    e?: React.FormEvent,
    overrideText?: string
  ) => {
    if (e) e.preventDefault();
    const query = (overrideText ?? textInput).trim();
    if (!query) return;
    if (!overrideText) setTextInput("");

    if (activeIncident) {
      setFollowupMessages((prev) => [...prev, { role: "user", text: query }]);
    }

    setTextProcessing(true);
    try {
      const res = await fetch("/api/voice-turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caller_session_id: callerSessionId,
          active_incident_id: activeIncident?.id ?? null,
          transcript: query,
          language,
          modality: "text",
          latitude: gpsFix?.lat ?? null,
          longitude: gpsFix?.lng ?? null,
          accuracy: gpsFix?.accuracy ?? null,
          is_manual_pin: isManualPin,
          location_name: locationName,
          recent_turns: recentTurns.slice(-6),
          conversation_history: recentTurns.slice(-10).map((t) => ({
            role: t.role === "caller" ? "user" : "assistant",
            text: t.text,
          })),
          call_stage: callStage,
          gathering_turns: gatheringTurnsRef.current,
          current_step_index: currentStepIndex,
        }),
      });
      const data = (await res.json()) as VoiceTurnApiResponse;
      const replyText = data.spoken_response || data.reply;

      if (replyText) {
        setRecentTurns((prev) => [
          ...prev.slice(-8),
          { role: "caller", text: query },
          { role: "assistant", text: replyText },
        ]);
        if (activeIncident || data.needs_clarification) {
          setFollowupMessages((prev) => [
            ...prev,
            { role: "assistant", text: replyText },
          ]);
        }
      }

      if (data.needs_clarification) {
        gatheringTurnsRef.current += 1;
        setCallStage("GATHERING_DETAILS");
      }
      if (data.do_now) setLocalizedDoNow(data.do_now);
      if (data.do_not_do) setLocalizedDoNotDo(data.do_not_do);
      if (data.guidance_steps && data.guidance_steps.length > 0) {
        setActiveGuidanceSteps(data.guidance_steps);
      }

      if (data.incident) {
        gatheringTurnsRef.current = 0;
        setCallStage(data.call_stage ?? "DISPATCHED_COACHING");
        upsertSessionIncident(data.incident);
        broadcastSync(data.incident);
        if (data.deduplicated) {
          setDedupBanner({
            unitId: data.incident.ambulance_unit_id ?? null,
            eta: data.incident.eta_minutes ?? null,
            escalated: Boolean(data.escalated),
          });
        }
      }
    } catch (err) {
      console.error("Text submission failed:", err);
    } finally {
      setTextProcessing(false);
    }
  };

  const handleSearchPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    try {
      const res = await fetch(
        `/api/geocode?q=${encodeURIComponent(searchQuery.trim())}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results: { lat: number; lng: number; label: string }[];
        };
        setSearchResults(data.results || []);
      }
    } catch {
      // ignore
    }
  };

  const handleConfirmPin = async () => {
    if (!draftPin) {
      setPinModalOpen(false);
      return;
    }
    setPinModalOpen(false);
    await setManualPin(draftPin.lat, draftPin.lng);
  };

  const smsPayload = activeIncident
    ? buildSmsFromIncident(activeIncident)
    : buildSmsPayload({
        latitude: gpsFix?.lat ?? null,
        longitude: gpsFix?.lng ?? null,
      });

  const handleCopySms = async () => {
    try {
      await navigator.clipboard.writeText(smsPayload);
      setCopiedSms(true);
      setTimeout(() => setCopiedSms(false), 1800);
    } catch {
      // ignore
    }
  };

  const copy = UI_COPY[language];
  const isCallActive = callState !== "IDLE";
  const isIndicLang = language === "ta" || language === "hi";

  const gpsPill = isManualPin
    ? { label: "Manual Pin", dot: "bg-severity-green" }
    : gpsFix
    ? gpsFix.accuracy <= 100
      ? {
          label: `Exact GPS · ±${Math.round(gpsFix.accuracy)}m`,
          dot: "bg-severity-green",
        }
      : {
          label: `Approx Wi-Fi · ±${Math.round(gpsFix.accuracy)}m`,
          dot: "bg-severity-amber",
        }
    : gpsUnavailable
    ? { label: "Location pending — Tap to Pin", dot: "bg-severity-amber" }
    : { label: "Locating GPS...", dot: "bg-info animate-pulse" };

  const fullLocationText = locationName
    ? `${locationName} · ${gpsPill.label}`
    : gpsPill.label;

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-x-hidden bg-surface-1 px-4 py-4 text-primary sm:px-5 sm:py-5">
      {/* Subtle medical-cross watermark behind center */}
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 120 120"
          className="h-[320px] w-[320px] text-primary opacity-[0.035]"
          fill="currentColor"
        >
          <path d="M44 12h32v32h32v32H76v32H44V76H12V44h32V12z" />
        </svg>
      </div>

      {/* Top Bar + Modality Toggle + Multi-Incident Strip + Status Cards */}
      <div className="relative z-10 mx-auto w-full max-w-md space-y-3">
        {/* Header: Icon-only brand mark so wordmark never wraps, plus non-compressing controls */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex shrink-0 items-center gap-2" aria-label="JeevanVoice 108 Emergency">
            <JeevanVoiceBrand iconSize={36} showWordmark={false} />
            <span className="font-mono-telemetry rounded-md border border-emergency-border bg-emergency-soft px-2 py-0.5 text-xs font-bold text-severity-red">
              108
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetForNewCaller}
              title="Simulate a new caller session"
              className="min-h-[44px] shrink-0 rounded-full border border-border-subtle bg-surface-2 px-3 py-1.5 text-xs font-semibold text-secondary transition hover:border-border-strong hover:text-primary"
            >
              New Caller
            </button>
            <div
              role="group"
              aria-label="Language selector"
              className="flex items-center rounded-full border border-border-subtle bg-surface-2 p-1"
            >
              {(
                [
                  { code: "ta", label: "தமிழ்", name: "Tamil" },
                  { code: "en", label: "EN", name: "English" },
                  { code: "hi", label: "हिं", name: "Hindi" },
                ] as const
              ).map((item) => {
                const isSelected = language === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    aria-pressed={isSelected}
                    title={item.name}
                    onClick={() => setLanguage(item.code)}
                    className={`min-h-[36px] min-w-[42px] rounded-full px-2.5 py-1 text-sm font-semibold leading-normal transition ${
                      isSelected
                        ? "bg-info-solid text-surface-0 shadow-[0_0_12px_rgba(6,182,212,0.35)]"
                        : "text-secondary hover:text-primary"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        {/* Clean Voice | Text toggle */}
        <div className="flex justify-center">
          <div
            role="group"
            aria-label="Input modality"
            className="inline-flex rounded-full border border-border-subtle bg-surface-2 p-1"
          >
            <button
              type="button"
              aria-pressed={modality === "voice"}
              onClick={() => setModality("voice")}
              className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-5 py-1.5 text-xs font-semibold transition ${
                modality === "voice"
                  ? "bg-primary text-surface-0"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <Mic className="h-4 w-4" />
              Voice
            </button>
            <button
              type="button"
              aria-pressed={modality === "text"}
              onClick={() => setModality("text")}
              className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-5 py-1.5 text-xs font-semibold transition ${
                modality === "text"
                  ? "bg-primary text-surface-0"
                  : "text-secondary hover:text-primary"
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              Text
            </button>
          </div>
        </div>

        {/* Multi-Incident Pill Strip when >1 incident active in same call */}
        {sessionIncidents.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {sessionIncidents.map((inc, idx) => {
              const tier = inc.ambulance_tier ?? (inc.als_required ? "ALS" : "BLS");
              const isSelected = inc.id === activeIncident?.id;
              return (
                <button
                  key={inc.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveIncidentId(inc.id)}
                  className={`min-h-[44px] shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                    isSelected
                      ? "border-info-border bg-info-solid text-surface-0"
                      : "border-border-subtle bg-surface-2 text-secondary hover:text-primary"
                  }`}
                >
                  #{idx + 1} · {tier}{" "}
                  {inc.status === "DISPATCHED" ? "En Route" : "Assigned"}
                </button>
              );
            })}
          </div>
        )}

        {/* Deduplicated Existing Response Card */}
        {dedupBanner && (
          <div className="rounded-2xl border border-severity-green-border bg-white px-4 py-3 text-surface-1 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-severity-green" />
                <span className="text-xs font-semibold">
                  Ambulance Already Assigned
                  {dedupBanner.unitId ? ` · Unit ${dedupBanner.unitId}` : ""}
                  {dedupBanner.eta ? ` · ETA ${dedupBanner.eta} mins` : ""}
                </span>
              </div>
              {dedupBanner.escalated && (
                <span className="rounded-full bg-severity-red px-2.5 py-0.5 text-xs font-bold text-white">
                  Escalated
                </span>
              )}
            </div>
          </div>
        )}

        {/* Floating Pure White Dispatch Status Card */}
        {(activeIncident?.status === "DISPATCHED" ||
          (activeIncident?.assigned_units?.length ?? 0) > 1) && (
          <div className="rounded-2xl border border-severity-green-border bg-white px-4 py-3 text-surface-1 shadow-xl">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-severity-green" />
              <span className="text-sm font-semibold leading-snug">
                {(activeIncident.assigned_units?.length ?? 0) > 1
                  ? `${activeIncident.assigned_units!.length} Ambulances Dispatched · First ETA ${
                      activeIncident.assigned_ambulance?.pickup_eta_mins ??
                      activeIncident.eta_minutes ??
                      6
                    } mins`
                  : activeIncident.assigned_ambulance
                  ? `${activeIncident.assigned_ambulance.tier} Unit ${activeIncident.assigned_ambulance.unit_id} dispatched from ${activeIncident.assigned_ambulance.base_name} · ETA ${activeIncident.assigned_ambulance.pickup_eta_mins} mins`
                  : `${activeIncident.ambulance_tier ?? "ALS"} Ambulance En Route${
                      activeIncident.eta_minutes
                        ? ` · ETA ${activeIncident.eta_minutes} mins`
                        : ""
                    }`}
              </span>
            </div>
            {activeIncident.nearest_hospital && (
              <p className="mt-1 pl-5 text-xs font-medium text-slate-600">
                Receiving: {activeIncident.nearest_hospital}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Centerpiece */}
      {modality === "voice" ? (
        <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-6 text-center">
          {/* Voice Orb with 4 Clear States */}
          <div className="relative flex items-center justify-center">
            {callState === "LISTENING" && (
              <>
                <span
                  className="pointer-events-none absolute h-44 w-44 rounded-full border border-info/50 transition-transform duration-100"
                  style={{ transform: `scale(${1 + micLevel * 0.18})` }}
                />
                <span
                  className="animate-pulse-ring pointer-events-none absolute h-36 w-36 rounded-full border border-info/35"
                  style={{ animationDelay: "0.6s" }}
                />
              </>
            )}
            {callState === "SPEAKING" && (
              <span className="animate-pulse-ring pointer-events-none absolute h-40 w-40 rounded-full border border-primary/45" />
            )}

            <button
              type="button"
              onClick={handleOrbTap}
              aria-label={
                callState === "SPEAKING"
                  ? "Tap to interrupt and speak"
                  : callState === "LISTENING"
                  ? "Listening to emergency caller"
                  : callState === "THINKING"
                  ? "Processing emergency triage"
                  : "Start voice triage"
              }
              className={`relative flex h-32 w-32 items-center justify-center rounded-full border transition-all duration-300 ${
                callState === "SPEAKING"
                  ? "scale-105 cursor-pointer border-white bg-white text-surface-1 shadow-[0_0_52px_rgba(248,250,252,0.42)]"
                  : callState === "LISTENING"
                  ? "border-info-border bg-surface-2 text-info shadow-[0_0_40px_rgba(34,211,238,0.32)]"
                  : callState === "THINKING"
                  ? "animate-shimmer border-emergency-border bg-surface-2 text-severity-red shadow-[0_0_32px_rgba(239,68,68,0.28)]"
                  : "border-border-strong bg-surface-2 text-primary shadow-[0_0_28px_rgba(34,211,238,0.12)] hover:border-info-border"
              }`}
            >
              {callState === "IDLE" && (
                <div className="flex flex-col items-center gap-1.5">
                  <Mic className="h-9 w-9 text-info" />
                  <span className="font-mono-telemetry text-xs font-bold tracking-wider text-secondary">
                    108
                  </span>
                </div>
              )}

              {callState === "LISTENING" && (
                <div
                  className="flex h-12 items-center justify-center gap-1.5"
                  aria-hidden="true"
                >
                  {[
                    { h: "h-5", delay: "0s" },
                    { h: "h-9", delay: "0.15s" },
                    { h: "h-12", delay: "0.3s" },
                    { h: "h-8", delay: "0.45s" },
                    { h: "h-5", delay: "0.6s" },
                  ].map((bar, i) => (
                    <span
                      key={i}
                      style={{ animationDelay: bar.delay }}
                      className={`animate-wave-bar w-1.5 rounded-full bg-info ${bar.h}`}
                    />
                  ))}
                </div>
              )}

              {callState === "THINKING" && (
                <Loader2 className="h-10 w-10 animate-spin text-severity-red" />
              )}

              {callState === "SPEAKING" && (
                <div className="flex flex-col items-center gap-1">
                  <Volume2 className="h-9 w-9 text-surface-1" />
                  <div className="flex items-center gap-1" aria-hidden="true">
                    <span className="animate-wave-bar h-3 w-1 rounded-full bg-severity-red" />
                    <span
                      className="animate-wave-bar h-5 w-1 rounded-full bg-severity-red"
                      style={{ animationDelay: "0.15s" }}
                    />
                    <span
                      className="animate-wave-bar h-3 w-1 rounded-full bg-severity-red"
                      style={{ animationDelay: "0.3s" }}
                    />
                  </div>
                </div>
              )}
            </button>
          </div>

          {/* Short State Label in Active Language */}
          <span
            className={`mt-5 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
              isIndicLang ? "lang-indic" : "leading-normal"
            } ${
              callState === "LISTENING"
                ? "border-info-border bg-info-soft text-info"
                : callState === "THINKING"
                ? "border-emergency-border bg-emergency-soft text-severity-red"
                : callState === "SPEAKING"
                ? "border-border-strong bg-white/10 text-primary"
                : "border-border-subtle bg-surface-2 text-secondary"
            }`}
          >
            {isCallActive ? UI_PILL_LABELS[callUiState][language] : UI_PILL_LABELS.IDLE[language]}
          </span>

          {isCallActive && callState === "SPEAKING" && (
            <button
              type="button"
              onClick={handleOrbTap}
              className="mt-2 rounded-full border border-info-border bg-info-soft/50 px-3.5 py-1 text-xs font-semibold text-info transition hover:bg-info-soft"
            >
              {TAP_INTERRUPT_CUE[language]}
            </button>
          )}

          {micErrorNotice && isCallActive && (
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-severity-amber-border bg-severity-amber-soft px-3.5 py-2 text-xs text-severity-amber">
              <span>{micErrorNotice}</span>
              <button
                type="button"
                onClick={() => {
                  setMicErrorNotice(null);
                  startListening();
                }}
                className="rounded-full bg-surface-1 px-2.5 py-1 font-bold text-primary"
              >
                Retry Mic
              </button>
              <button
                type="button"
                onClick={() => setModality("text")}
                className="rounded-full bg-info-solid px-2.5 py-1 font-bold text-surface-0"
              >
                Text Mode
              </button>
            </div>
          )}

          {audioBlocked && isCallActive && (
            <button
              type="button"
              onClick={() => {
                setAudioBlocked(false);
                sharedAudioRef.current?.play().catch(() => {});
              }}
              className="mt-2 rounded-full border border-severity-amber-border bg-severity-amber-soft px-3.5 py-1 text-xs font-bold text-severity-amber"
            >
              Tap to Unmute Voice
            </button>
          )}

          {/* Reusable audio element unlocked inside click gesture */}
          <audio ref={sharedAudioRef} playsInline className="hidden" />

          {/* Live User Speech Box (streams interimTranscript while speaking) */}
          {isCallActive && interimTranscript && (
            <div className="mt-3 w-full max-w-sm rounded-2xl border border-info-border bg-info-soft/40 px-3.5 py-2 text-left">
              <div className="text-[10px] font-bold uppercase tracking-wider text-info">
                {language === "ta"
                  ? "நீங்க சொல்றது:"
                  : language === "hi"
                  ? "आप बोल रहे हैं:"
                  : "You (Live)"}
              </div>
              <p className="mt-0.5 text-sm font-medium text-primary">
                {interimTranscript}
              </p>
            </div>
          )}

          {/* Triage Response / Status Region (hidden while LISTENING with live transcript so words never appear twice) */}
          {!(callState === "LISTENING" && interimTranscript) && (
            <div aria-live="polite" className="mt-4 w-full max-w-sm">
              <p
                className={`text-base font-medium text-primary ${
                  isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                }`}
              >
                {statusLine || copy.idleStatus}
              </p>
            </div>
          )}

          {ttsNotice && (
            <p className="mt-3 rounded-full border border-severity-amber-border bg-severity-amber-soft px-3.5 py-1 text-xs font-medium text-severity-amber">
              {ttsNotice}
            </p>
          )}

          {/* Mini Live Conversation Feed (latest user utterance + latest AI reply) */}
          {isCallActive && recentTurns.length > 0 && (
            <div className="mt-3 w-full max-w-sm space-y-1.5 rounded-2xl border border-border-subtle bg-surface-2/70 p-3 text-left text-xs">
              {recentTurns.slice(-2).map((turn, tIdx) => (
                <div key={tIdx} className="leading-relaxed">
                  <span
                    className={`font-bold ${
                      turn.role === "caller" ? "text-info" : "text-severity-green"
                    }`}
                  >
                    {turn.role === "caller" ? "You: " : "108 AI: "}
                  </span>
                  <span className="text-secondary">{turn.text}</span>
                </div>
              ))}
            </div>
          )}

          {/* Clean Live Guidance Card beneath Voice Orb */}
          {activeIncident && activeGuidanceSteps.length > 0 && (
            <div className="mt-5 w-full max-w-sm rounded-2xl border border-border-subtle bg-surface-2/90 p-3.5 text-left backdrop-blur-md">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-info">
                  Live Guidance
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono-telemetry text-[10px] text-secondary">
                    {callStage === "HOLDING_LINE"
                      ? QUICK_VOICE_CHIPS[language].stageHolding
                      : `Step ${Math.min(
                          currentStepIndex + 1,
                          activeGuidanceSteps.length
                        )} of ${activeGuidanceSteps.length}`}
                  </span>
                  <div className="flex items-center gap-1">
                    {activeGuidanceSteps.map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1.5 w-1.5 rounded-full transition ${
                          idx <= currentStepIndex ? "bg-info" : "bg-white/20"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <p
                className={`mt-2 text-xs font-medium text-primary ${
                  isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                }`}
              >
                {
                  activeGuidanceSteps[
                    Math.min(currentStepIndex, activeGuidanceSteps.length - 1)
                  ]
                }
              </p>
              {isCallActive && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[
                    QUICK_VOICE_CHIPS[language].next,
                    QUICK_VOICE_CHIPS[language].worse,
                    QUICK_VOICE_CHIPS[language].help,
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => processVoiceTurn(chip)}
                      className="rounded-full border border-border-subtle bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-secondary transition hover:border-info-border hover:text-primary"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      ) : (
        <main
          aria-live="polite"
          className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col justify-start gap-3 py-4"
        >
          {!activeIncident && followupMessages.length === 0 ? (
            <div className="my-auto text-center">
              <p
                className={`text-sm text-secondary ${
                  isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                }`}
              >
                {copy.idleStatus}
              </p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto">
              {activeIncident &&
                (localizedDoNotDo.length > 0 || activeIncident.cautions.length > 0) && (
                <div className="rounded-2xl border border-severity-red-border bg-white p-4 text-surface-1 shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold tracking-wider text-severity-red">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    DO NOT DO
                  </div>
                  <ul
                    className={`space-y-1.5 text-sm ${
                      isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                    }`}
                  >
                    {(localizedDoNotDo.length > 0
                      ? localizedDoNotDo
                      : activeIncident.cautions
                    ).map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-severity-red" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeIncident &&
                (localizedDoNow.length > 0 || activeIncident.first_aid_steps.length > 0) && (
                <div className="rounded-2xl border border-severity-green-border bg-white p-4 text-surface-1 shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-bold tracking-wider text-[#15803D]">
                    <Check className="h-4 w-4 shrink-0" />
                    DO NOW
                  </div>
                  <ul
                    className={`space-y-1.5 text-sm ${
                      isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                    }`}
                  >
                    {(localizedDoNow.length > 0
                      ? localizedDoNow
                      : activeIncident.first_aid_steps
                    ).map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-severity-green" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {followupMessages.map((msg, i) => (
                <div
                  key={i}
                  className={`rounded-2xl px-4 py-3 text-sm ${
                    isIndicLang ? "leading-[1.6]" : "leading-relaxed"
                  } ${
                    msg.role === "user"
                      ? "ml-8 border border-border-subtle bg-surface-2 text-primary"
                      : "mr-4 bg-white text-surface-1 shadow-md"
                  }`}
                >
                  {msg.text}
                </div>
              ))}

              {textProcessing && (
                <div className="animate-shimmer h-14 w-full rounded-2xl border border-border-subtle bg-surface-2" />
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {copy.quickAsks.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleTextSubmit(undefined, q)}
                className={`min-h-[44px] rounded-full border border-border-subtle bg-surface-2 px-3.5 py-2 text-xs font-medium text-secondary transition hover:border-info-border hover:text-primary ${
                  isIndicLang ? "leading-[1.5]" : "leading-normal"
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </main>
      )}

      {/* Bottom Action Bar + Non-Truncated Location Chip + 2G SMS */}
      <footer className="relative z-10 mx-auto w-full max-w-md space-y-3 pt-2">
        {modality === "voice" ? (
          <div className="relative">
            {!isCallActive && (
              <span
                aria-hidden="true"
                className="animate-pulse-ring pointer-events-none absolute inset-0 rounded-full border-2 border-severity-red/50"
              />
            )}
            <button
              type="button"
              onClick={handleToggleCall}
              className={`relative flex min-h-[64px] w-full items-center justify-between gap-3 rounded-full px-3.5 py-2.5 text-white shadow-[0_12px_36px_rgba(239,68,68,0.35)] transition active:scale-[0.99] ${
                isCallActive
                  ? "border border-emergency-border bg-surface-2 hover:bg-surface-0"
                  : "bg-gradient-to-r from-[#EF4444] to-[#EA580C] hover:brightness-110"
              }`}
            >
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                  isCallActive
                    ? "bg-severity-red text-white"
                    : "bg-white text-[#DC2626]"
                }`}
              >
                {isCallActive ? (
                  <PhoneOff className="h-5 w-5" />
                ) : (
                  <HeartPulse className="h-5 w-5" />
                )}
              </span>

              <span className="text-base font-bold tracking-tight text-white">
                {isCallActive ? "End Call" : "Start Emergency Call"}
              </span>

              <span
                aria-hidden="true"
                className="pr-2 text-xs font-bold tracking-widest text-white/85"
              >
                &gt;&gt;&gt;
              </span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={copy.textPlaceholder}
              aria-label="Describe the emergency"
              className={`min-h-[48px] flex-1 rounded-full border border-border-subtle bg-surface-2 px-4 text-sm text-primary placeholder:text-muted focus:border-info-border focus:outline-none ${
                isIndicLang ? "leading-[1.5]" : ""
              }`}
            />
            <button
              type="submit"
              aria-label="Send emergency message"
              disabled={textProcessing || !textInput.trim()}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-info-solid text-surface-0 transition hover:brightness-110 disabled:opacity-45"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}

        {/* Separated Location Chip (2-line capable + full title) & 2G SMS Fallback */}
        <div className="space-y-1.5">
          <button
            type="button"
            title={fullLocationText}
            onClick={() => {
              setDraftPin(
                gpsFix ? { lat: gpsFix.lat, lng: gpsFix.lng } : null
              );
              setPinModalOpen(true);
            }}
            className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-2xl border border-border-subtle bg-surface-2/90 px-3.5 py-2 text-left text-xs text-secondary transition hover:border-info-border hover:text-primary"
          >
            <span className="flex min-w-0 items-start gap-2">
              <span
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${gpsPill.dot}`}
              />
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />
              <span className="line-clamp-2 leading-snug break-words">
                {fullLocationText}
              </span>
            </span>
            <span className="shrink-0 rounded-full border border-border-subtle bg-surface-1 px-2 py-0.5 text-xs font-medium text-info">
              Pin
            </span>
          </button>

          <div className="flex items-center justify-between gap-3 px-1">
            <span className="text-xs text-muted">
              Tamil Nadu 108 Emergency Relay
            </span>
            <button
              type="button"
              onClick={() => setSmsOpen(true)}
              className="min-h-[44px] shrink-0 text-xs font-semibold text-info underline decoration-info/40 underline-offset-4 transition hover:text-primary"
            >
              2G SMS Fallback
            </button>
          </div>
        </div>
      </footer>

      {/* Adjust Pin Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl border border-border-subtle bg-surface-1 p-5 text-primary shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Adjust Exact Location</h2>
              <button
                type="button"
                aria-label="Close location modal"
                onClick={() => setPinModalOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full text-secondary hover:bg-surface-2 hover:text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSearchPin} className="mt-3 flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Tamil Nadu road, area, or town..."
                aria-label="Search Tamil Nadu location"
                className="h-11 flex-1 rounded-full border border-border-subtle bg-surface-2 px-3.5 text-xs text-primary placeholder:text-muted outline-none focus:border-info-border"
              />
              <button
                type="submit"
                aria-label="Search location"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-info-solid text-surface-0"
              >
                <Search className="h-4 w-4" />
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="mt-2 max-h-28 space-y-1 overflow-y-auto rounded-2xl border border-border-subtle bg-surface-2 p-1.5">
                {searchResults.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setDraftPin({ lat: r.lat, lng: r.lng });
                      setSearchResults([]);
                    }}
                    className="block min-h-[40px] w-full truncate rounded-xl px-2.5 py-1.5 text-left text-xs text-secondary hover:bg-surface-1 hover:text-primary"
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3">
              <PinPickerMap
                lat={draftPin?.lat ?? gpsFix?.lat ?? null}
                lng={draftPin?.lng ?? gpsFix?.lng ?? null}
                onChange={(lat, lng) => setDraftPin({ lat, lng })}
              />
              <p className="mt-2 text-xs text-muted">
                Tap anywhere on the map to place the exact emergency pin.
              </p>
            </div>

            <button
              type="button"
              onClick={handleConfirmPin}
              disabled={!draftPin}
              className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-full bg-info-solid text-sm font-bold text-surface-0 transition hover:brightness-110 disabled:opacity-40"
            >
              Confirm Location
            </button>
          </div>
        </div>
      )}

      {/* 2G SMS Fallback Modal */}
      {smsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl border border-border-subtle bg-surface-1 p-5 text-primary shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">2G SMS Telemetry</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSmsOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full text-secondary hover:bg-surface-2 hover:text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-muted">
              Compressed 160-char payload for zero-data 2G emergency relay to 108.
            </p>
            <div className="font-mono-telemetry mt-4 break-all rounded-2xl border border-border-subtle bg-surface-0 p-3.5 text-xs font-medium text-info">
              {smsPayload}
            </div>
            <button
              type="button"
              onClick={handleCopySms}
              className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-info-solid text-sm font-bold text-surface-0 transition hover:brightness-110"
            >
              {copiedSms ? (
                <>
                  <Check className="h-4 w-4" />
                  Copied Telemetry
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy 160-Char SMS
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
