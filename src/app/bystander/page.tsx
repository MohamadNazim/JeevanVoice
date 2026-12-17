"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Check,
  Copy,
  HeartPulse,
  MapPin,
  MessageSquare,
  Mic,
  PhoneOff,
  Search,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { Incident, LanguageCode, Modality, TtsStatus } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { buildSmsFromIncident, buildSmsPayload } from "@/lib/smsTelemetry";
import { useAccurateLocation } from "@/hooks/useAccurateLocation";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";

const PinPickerMap = dynamic(() => import("@/components/PinPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-56 w-full items-center justify-center rounded-2xl bg-slate-100 text-xs text-slate-500">
      Loading map...
    </div>
  ),
});

type CallState = "IDLE" | "LISTENING" | "THINKING" | "SPEAKING";

interface VoiceTurnApiResponse {
  turn_intent?: string;
  incident?: Incident | null;
  deduplicated?: boolean;
  escalated?: boolean;
  spoken_response?: string;
  reply?: string;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  tts_provider?: string | null;
  ttsOk?: boolean;
  tts_status?: TtsStatus;
}

interface SpeechRecognitionResultItem {
  0: { transcript: string };
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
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
    textPlaceholder: string;
    quickAsks: string[];
  }
> = {
  ta: {
    idleStatus: "என்ன நடந்தது என்று பேசுங்கள். 108 உதவி தயாராக உள்ளது.",
    listeningStatus: "கேட்கிறது... என்ன நடந்தது என்று சொல்லுங்கள்",
    thinkingStatus: "108 அவசர மருத்துவரிடம் இணைக்கிறது...",
    textPlaceholder: "என்ன நடந்தது என்று தட்டச்சு செய்யுங்கள்...",
    quickAsks: ["ரத்தம் நிற்கவில்லை", "மயக்கமாக இருக்கிறார்", "மூச்சு திணறல்"],
  },
  en: {
    idleStatus: "Tap below to speak. Emergency care is ready.",
    listeningStatus: "Listening... tell me what happened",
    thinkingStatus: "Connecting to 108 triage...",
    textPlaceholder: "Describe the emergency or ask first-aid...",
    quickAsks: ["Heavy bleeding", "Unconscious", "Not breathing"],
  },
  hi: {
    idleStatus: "बोलने के लिए नीचे टैप करें। 108 सहायता तैयार है।",
    listeningStatus: "सुन रहे हैं... बताएं क्या हुआ",
    thinkingStatus: "108 ट्राइएज से जुड़ रहे हैं...",
    textPlaceholder: "आपातकाल का वर्णन करें या प्राथमिक उपचार पूछें...",
    quickAsks: ["खून नहीं रुक रहा", "बेहोश है", "सांस लेने में दिक्कत"],
  },
};

export default function BystanderPage() {
  const [language, setLanguage] = useState<LanguageCode>("ta");
  const [modality, setModality] = useState<Modality>("voice");
  const [callState, setCallState] = useState<CallState>("IDLE");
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

  // Refs for unbroken state machine
  const callActiveRef = useRef(false);
  const languageRef = useRef<LanguageCode>(language);
  const callerSessionIdRef = useRef(callerSessionId);
  const activeIncidentIdRef = useRef<string | null>(activeIncidentId);
  const recentTurnsRef = useRef(recentTurns);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const startListeningRef = useRef<() => void>(() => {});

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

  const stopAudioOnly = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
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
    stopAudioOnly();
  }, [stopAudioOnly]);

  const endCall = useCallback(() => {
    callActiveRef.current = false;
    stopAllAudioAndMic();
    setCallState("IDLE");
    setStatusLine("");
    setTtsNotice(null);
  }, [stopAllAudioAndMic]);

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

  const speakResponse = useCallback(
    async (
      text: string,
      lang: LanguageCode,
      audioBase64?: string | null,
      audioMimeType?: string | null,
      ttsStatus?: TtsStatus
    ) => {
      if (!callActiveRef.current) return;
      setCallState("SPEAKING");
      setStatusLine(text);
      setTtsNotice(null);

      // 300ms echo-guard delay before reopening microphone
      const resumeWithEchoGuard = () => {
        setTimeout(() => {
          if (callActiveRef.current) {
            startListeningRef.current();
          } else {
            setCallState("IDLE");
          }
        }, 300);
      };

      if (!audioBase64) {
        if (
          lang === "en" &&
          ttsStatus !== "rate_limited" &&
          typeof window !== "undefined" &&
          "speechSynthesis" in window &&
          callActiveRef.current
        ) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = SPEECH_LANG[lang];
          utterance.rate = 0.96;
          utterance.onend = resumeWithEchoGuard;
          utterance.onerror = resumeWithEchoGuard;
          window.speechSynthesis.speak(utterance);
          return;
        }

        setTtsNotice("Voice quota busy — displaying reply");
        setTimeout(() => {
          if (callActiveRef.current) {
            startListeningRef.current();
          }
        }, 1500);
        return;
      }

      try {
        const mime = audioMimeType || "audio/wav";
        const dataUri = `data:${mime};base64,${audioBase64}`;
        const audio = new Audio(dataUri);
        audioRef.current = audio;

        audio.onended = () => {
          audioRef.current = null;
          resumeWithEchoGuard();
        };

        audio.onerror = () => {
          audioRef.current = null;
          resumeWithEchoGuard();
        };

        await audio.play();
      } catch {
        setTtsNotice("Voice playback blocked — displaying reply");
        setTimeout(() => {
          if (callActiveRef.current) {
            startListeningRef.current();
          }
        }, 1500);
      }
    },
    []
  );

  const processVoiceTurn = useCallback(
    async (transcript: string) => {
      if (!callActiveRef.current) return;
      const activeLang = languageRef.current;
      playAckTone();
      setCallState("THINKING");
      setStatusLine(UI_COPY[activeLang].thinkingStatus);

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
          }),
        });

        const data = (await res.json()) as VoiceTurnApiResponse;
        if (!callActiveRef.current) return;

        const replyText =
          data.spoken_response || data.reply || "108 emergency care is active.";

        setRecentTurns((prev) => [
          ...prev.slice(-6),
          { role: "caller", text: transcript },
          { role: "assistant", text: replyText },
        ]);

        if (data.incident) {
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
      callerSessionId,
      playAckTone,
      speakResponse,
      upsertSessionIncident,
    ]
  );

  const startListening = useCallback(() => {
    if (!callActiveRef.current) return;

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
    setCallState("LISTENING");
    setStatusLine(UI_COPY[activeLang].listeningStatus);

    const recognition = new SpeechRec();
    recognition.lang = SPEECH_LANG[activeLang];
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let capturedTranscript = "";
    let handledFinal = false;

    recognition.onresult = (event) => {
      let combined = "";
      let isFinal = false;
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res?.[0]?.transcript) {
          combined += res[0].transcript;
        }
        if (res?.isFinal) {
          isFinal = true;
        }
      }
      capturedTranscript = combined.trim();
      if (capturedTranscript) {
        setStatusLine(capturedTranscript);
      }
      if (isFinal && capturedTranscript && !handledFinal) {
        handledFinal = true;
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        processVoiceTurn(capturedTranscript);
      }
    };

    recognition.onerror = (event) => {
      if (!callActiveRef.current) return;
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed"
      ) {
        setStatusLine("Microphone permission denied.");
        callActiveRef.current = false;
        setCallState("IDLE");
      }
    };

    recognition.onend = () => {
      if (!callActiveRef.current) return;
      if (!handledFinal) {
        if (capturedTranscript) {
          handledFinal = true;
          processVoiceTurn(capturedTranscript);
        } else {
          setTimeout(() => {
            if (callActiveRef.current) {
              startListeningRef.current();
            }
          }, 150);
        }
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      // ignore
    }
  }, [processVoiceTurn]);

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
    setStatusLine("");
  }, [endCall]);

  const handleToggleCall = () => {
    if (callState !== "IDLE") {
      endCall();
      return;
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
    }
    callActiveRef.current = true;
    startListening();
  };

  // Instant Barge-In when tapping the pulsing white orb while SPEAKING
  const handleOrbTap = () => {
    if (callState === "SPEAKING" && callActiveRef.current) {
      stopAudioOnly();
      startListening();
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
        }),
      });
      const data = (await res.json()) as VoiceTurnApiResponse;
      const replyText = data.spoken_response || data.reply;

      if (replyText) {
        setRecentTurns((prev) => [
          ...prev.slice(-6),
          { role: "caller", text: query },
          { role: "assistant", text: replyText },
        ]);
        if (activeIncident) {
          setFollowupMessages((prev) => [
            ...prev,
            { role: "assistant", text: replyText },
          ]);
        }
      }

      if (data.incident) {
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

  const gpsPill = isManualPin
    ? { label: "Manual Pin", dot: "bg-[#10B981]" }
    : gpsFix
    ? gpsFix.accuracy <= 100
      ? {
          label: `Exact GPS · ±${Math.round(gpsFix.accuracy)}m`,
          dot: "bg-[#10B981]",
        }
      : {
          label: `Approx Wi-Fi · ±${Math.round(gpsFix.accuracy)}m`,
          dot: "bg-amber-400",
        }
    : gpsUnavailable
    ? { label: "Location pending — Tap to Pin", dot: "bg-amber-400" }
    : { label: "Locating GPS...", dot: "bg-white/50 animate-pulse" };

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#041A3B] px-6 py-6 text-white">
      {/* Subtle 4% opacity white medical-cross watermark behind center */}
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 120 120"
          className="h-[340px] w-[340px] text-white opacity-[0.04]"
          fill="currentColor"
        >
          <path d="M44 12h32v32h32v32H76v32H44V76H12V44h32V12z" />
        </svg>
      </div>

      {/* Top Bar + Modality Toggle + Multi-Incident Strip + Status Cards */}
      <div className="relative z-10 mx-auto w-full max-w-md space-y-4">
        <header className="flex items-center justify-between gap-2">
          <JeevanVoiceBrand iconSize={42} wordmarkSize={19} />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={resetForNewCaller}
              title="Simulate a new caller session"
              className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-sky-200 transition hover:bg-white/15"
            >
              New Caller
            </button>
            <div className="flex items-center rounded-full border border-white/10 bg-white/10 p-0.5 text-xs">
            {(
              [
                { code: "ta", label: "தமிழ்" },
                { code: "en", label: "EN" },
                { code: "hi", label: "हिं" },
              ] as const
            ).map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => setLanguage(item.code)}
                className={`rounded-full px-3 py-1 font-medium transition ${
                  language === item.code
                    ? "bg-white text-[#041A3B]"
                    : "text-[#CBD5E1] hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
            </div>
          </div>
        </header>

        {/* Clean minimal Voice | Text toggle */}
        <div className="flex justify-center">
          <div className="inline-flex rounded-full bg-white/10 p-1 text-xs">
            <button
              type="button"
              onClick={() => setModality("voice")}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium transition ${
                modality === "voice"
                  ? "bg-white text-[#041A3B]"
                  : "text-[#CBD5E1] hover:text-white"
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              Voice
            </button>
            <button
              type="button"
              onClick={() => setModality("text")}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium transition ${
                modality === "text"
                  ? "bg-white text-[#041A3B]"
                  : "text-[#CBD5E1] hover:text-white"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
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
                  onClick={() => setActiveIncidentId(inc.id)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    isSelected
                      ? "bg-white text-[#041A3B]"
                      : "bg-white/10 text-[#CBD5E1] hover:bg-white/20"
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
          <div className="rounded-3xl bg-white px-5 py-3.5 text-[#041A3B] shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#10B981]" />
                <span className="text-xs font-semibold">
                  Ambulance Already Assigned
                  {dedupBanner.unitId ? ` · Unit ${dedupBanner.unitId}` : ""}
                  {dedupBanner.eta ? ` · ETA ${dedupBanner.eta} mins` : ""}
                </span>
              </div>
              {dedupBanner.escalated && (
                <span className="rounded-full bg-[#DC2626] px-2 py-0.5 text-[10px] font-bold text-white">
                  Escalated
                </span>
              )}
            </div>
          </div>
        )}

        {/* Floating Pure White Dispatch Status Card */}
        {activeIncident?.status === "DISPATCHED" && (
          <div className="rounded-3xl bg-white px-5 py-3.5 text-[#041A3B] shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#10B981]" />
              <span className="text-sm font-semibold">
                {activeIncident.assigned_ambulance
                  ? `${activeIncident.assigned_ambulance.tier} Unit ${activeIncident.assigned_ambulance.unit_id} dispatched from ${activeIncident.assigned_ambulance.base_name} · ETA ${activeIncident.assigned_ambulance.pickup_eta_mins} mins`
                  : `${activeIncident.ambulance_tier ?? "ALS"} Ambulance En Route${
                      activeIncident.eta_minutes
                        ? ` · ETA ${activeIncident.eta_minutes} mins`
                        : ""
                    }`}
              </span>
            </div>
            {activeIncident.nearest_hospital && (
              <p className="mt-0.5 pl-5 text-xs text-slate-500">
                Receiving: {activeIncident.nearest_hospital}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Centerpiece */}
      {modality === "voice" ? (
        <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-8 text-center">
          <div className="relative flex items-center justify-center">
            {isCallActive && (
              <span className="animate-pulse-ring pointer-events-none absolute h-40 w-40 rounded-full border border-white/40" />
            )}
            <button
              type="button"
              onClick={handleOrbTap}
              aria-label={
                callState === "SPEAKING"
                  ? "Tap to interrupt and speak"
                  : "Voice status orb"
              }
              className={`flex h-32 w-32 items-center justify-center rounded-full transition-all duration-300 ${
                callState === "SPEAKING"
                  ? "scale-105 cursor-pointer bg-white text-[#041A3B] shadow-[0_0_55px_rgba(255,255,255,0.4)]"
                  : callState === "LISTENING"
                  ? "bg-white text-[#041A3B] shadow-[0_0_40px_rgba(255,255,255,0.28)]"
                  : callState === "THINKING"
                  ? "animate-pulse bg-white/95 text-[#041A3B] shadow-[0_0_35px_rgba(225,29,72,0.28)]"
                  : "bg-white text-[#041A3B] shadow-[0_0_32px_rgba(255,255,255,0.16)]"
              }`}
            >
              {/* Navy acoustic bars + Crimson ECG pulse spike */}
              <svg
                viewBox="0 0 80 48"
                className="h-14 w-20"
                fill="none"
                aria-hidden="true"
              >
                <rect x="8" y="18" width="4" height="12" rx="2" fill="#041A3B" opacity="0.55" />
                <rect x="16" y="12" width="4" height="24" rx="2" fill="#041A3B" opacity="0.85" />
                <rect x="24" y="15" width="4" height="18" rx="2" fill="#041A3B" />
                <path
                  d="M31 24h5l3.5-14 4.5 28 4-19 3 5h5"
                  stroke="#E11D48"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <rect x="60" y="14" width="4" height="20" rx="2" fill="#041A3B" />
                <rect x="68" y="19" width="4" height="10" rx="2" fill="#041A3B" opacity="0.55" />
              </svg>
            </button>
          </div>

          <p className="mt-10 max-w-xs text-base font-medium leading-relaxed text-white">
            {statusLine || copy.idleStatus}
          </p>

          {ttsNotice && (
            <p className="mt-3 rounded-full bg-white/10 px-3.5 py-1 text-xs text-amber-200">
              {ttsNotice}
            </p>
          )}
        </main>
      ) : (
        <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col justify-start gap-4 py-6">
          {!activeIncident && followupMessages.length === 0 ? (
            <div className="my-auto text-center">
              <p className="text-sm text-[#CBD5E1]">{copy.idleStatus}</p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto">
              {activeIncident && activeIncident.cautions.length > 0 && (
                <div className="rounded-3xl bg-white p-5 text-[#041A3B] shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#DC2626]">
                    <ShieldAlert className="h-4 w-4" />
                    Do Not Do
                  </div>
                  <ul className="space-y-1.5 text-sm leading-snug">
                    {activeIncident.cautions.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#DC2626]" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeIncident && activeIncident.first_aid_steps.length > 0 && (
                <div className="rounded-3xl bg-white p-5 text-[#041A3B] shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#10B981]">
                    <Check className="h-4 w-4" />
                    Do Now
                  </div>
                  <ul className="space-y-1.5 text-sm leading-snug">
                    {activeIncident.first_aid_steps.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {followupMessages.map((msg, i) => (
                <div
                  key={i}
                  className={`rounded-3xl px-4 py-3 text-sm ${
                    msg.role === "user"
                      ? "ml-8 bg-white/10 text-white"
                      : "mr-4 bg-white text-[#041A3B] shadow-md"
                  }`}
                >
                  {msg.text}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {copy.quickAsks.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleTextSubmit(undefined, q)}
                className="rounded-full bg-white/10 px-3.5 py-1.5 text-xs text-[#CBD5E1] transition hover:bg-white/20 hover:text-white"
              >
                {q}
              </button>
            ))}
          </div>
        </main>
      )}

      {/* Bottom Action Bar + Sleek GPS Pill + 2G SMS */}
      <footer className="relative z-10 mx-auto w-full max-w-md space-y-3 pt-2">
        {modality === "voice" ? (
          <button
            type="button"
            onClick={handleToggleCall}
            className="flex h-14 w-full items-center justify-between rounded-full bg-[#000000] px-2.5 text-white shadow-2xl transition active:scale-[0.99]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#041A3B]">
              {isCallActive ? (
                <PhoneOff className="h-4 w-4 text-[#DC2626]" />
              ) : (
                <HeartPulse className="h-4 w-4" />
              )}
            </span>
            <span className="text-xs font-semibold tracking-widest text-white/80">
              &gt;&gt;&gt;
            </span>
            <span className="pr-3 text-sm font-semibold">
              {isCallActive ? "End Call" : "Start Emergency Call"}
            </span>
          </button>
        ) : (
          <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={copy.textPlaceholder}
              className="h-12 flex-1 rounded-full bg-white/10 px-5 text-sm text-white placeholder-[#CBD5E1]/70 outline-none focus:bg-white/15"
            />
            <button
              type="submit"
              disabled={textProcessing || !textInput.trim()}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#000000] text-white transition disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}

        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[#CBD5E1]/90">
          <button
            type="button"
            onClick={() => {
              setDraftPin(
                gpsFix ? { lat: gpsFix.lat, lng: gpsFix.lng } : null
              );
              setPinModalOpen(true);
            }}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1 text-left transition hover:bg-white/15"
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${gpsPill.dot}`} />
            <MapPin className="h-3 w-3 shrink-0 opacity-80" />
            <span className="truncate">
              {locationName ? `${locationName} · ` : ""}
              {gpsPill.label}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSmsOpen(true)}
            className="shrink-0 underline decoration-white/30 underline-offset-4 hover:text-white"
          >
            2G SMS Fallback
          </button>
        </div>
      </footer>

      {/* Adjust Pin Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 text-[#041A3B] shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Adjust Exact Location</h2>
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
                className="h-10 flex-1 rounded-full border border-slate-200 px-3.5 text-xs outline-none focus:border-[#041A3B]"
              />
              <button
                type="submit"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#041A3B] text-white"
              >
                <Search className="h-4 w-4" />
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="mt-2 max-h-28 space-y-1 overflow-y-auto rounded-2xl border border-slate-100 bg-slate-50 p-1.5">
                {searchResults.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setDraftPin({ lat: r.lat, lng: r.lng });
                      setSearchResults([]);
                    }}
                    className="block w-full truncate rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-white"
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
              <p className="mt-1.5 text-[11px] text-slate-500">
                Tap anywhere on the map to place the exact emergency pin.
              </p>
            </div>

            <button
              type="button"
              onClick={handleConfirmPin}
              disabled={!draftPin}
              className="mt-3 flex h-11 w-full items-center justify-center rounded-full bg-[#000000] text-xs font-semibold text-white disabled:opacity-40"
            >
              Confirm Location
            </button>
          </div>
        </div>
      )}

      {/* 2G SMS Fallback Modal */}
      {smsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-[#041A3B] shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">2G SMS Telemetry</h2>
              <button
                type="button"
                onClick={() => setSmsOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              Compressed 160-char payload for zero-data 2G emergency relay to 108.
            </p>
            <div className="font-mono-telemetry mt-4 break-all rounded-2xl bg-slate-100 p-3.5 text-xs font-medium text-[#041A3B]">
              {smsPayload}
            </div>
            <button
              type="button"
              onClick={handleCopySms}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#000000] text-xs font-semibold text-white"
            >
              {copiedSms ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied Telemetry
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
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
