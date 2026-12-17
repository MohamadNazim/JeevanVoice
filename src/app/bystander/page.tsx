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
import { Incident, LanguageCode, Modality } from "@/types/incident";
import { haversineKm } from "@/lib/hospitals";
import { getSupabaseClient } from "@/lib/supabase";
import { buildSmsFromIncident, buildSmsPayload } from "@/lib/smsTelemetry";

const PinPickerMap = dynamic(() => import("@/components/PinPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-56 w-full items-center justify-center rounded-2xl bg-slate-100 text-xs text-slate-500">
      Loading map...
    </div>
  ),
});

type CallState = "IDLE" | "LISTENING" | "THINKING" | "SPEAKING";

interface GpsFix {
  lat: number;
  lng: number;
  accuracy: number;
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

  // Real GPS state — starts null, never hardcoded
  const [gpsFix, setGpsFix] = useState<GpsFix | null>(null);
  const [gpsUnavailable, setGpsUnavailable] = useState(false);
  const [isManualPin, setIsManualPin] = useState(false);
  const [locationName, setLocationName] = useState<string | null>(null);

  // Adjust Pin Modal state
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [draftPin, setDraftPin] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    { lat: number; lng: number; label: string }[]
  >([]);

  const [incident, setIncident] = useState<Incident | null>(null);
  const [textInput, setTextInput] = useState("");
  const [textProcessing, setTextProcessing] = useState(false);
  const [followupMessages, setFollowupMessages] = useState<
    { role: "user" | "assistant"; text: string }[]
  >([]);

  const [smsOpen, setSmsOpen] = useState(false);
  const [copiedSms, setCopiedSms] = useState(false);

  // Refs for hands-free voice loop & GPS throttling
  const callActiveRef = useRef(false);
  const languageRef = useRef<LanguageCode>(language);
  const incidentRef = useRef<Incident | null>(incident);
  const gpsFixRef = useRef<GpsFix | null>(gpsFix);
  const isManualPinRef = useRef(isManualPin);
  const locationNameRef = useRef<string | null>(locationName);
  const lastGeocodeAtRef = useRef<number>(0);
  const lastGeocodeFixRef = useRef<GpsFix | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const startListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    incidentRef.current = incident;
  }, [incident]);

  useEffect(() => {
    gpsFixRef.current = gpsFix;
  }, [gpsFix]);

  useEffect(() => {
    isManualPinRef.current = isManualPin;
  }, [isManualPin]);

  useEffect(() => {
    locationNameRef.current = locationName;
  }, [locationName]);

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

  useEffect(() => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    const ch = new BroadcastChannel("jeevanvoice-sync");
    syncChannelRef.current = ch;
    ch.onmessage = (
      event: MessageEvent<{ type?: string; incident?: Incident }>
    ) => {
      if (
        event.data?.type === "INCIDENT_UPDATED" &&
        event.data.incident &&
        incidentRef.current?.id === event.data.incident.id
      ) {
        setIncident(event.data.incident);
      }
    };
    return () => {
      ch.close();
      syncChannelRef.current = null;
    };
  }, []);

  const syncLocationToBackend = useCallback(
    async (lat: number, lng: number, forceGeocode = false) => {
      const now = Date.now();
      const prevGeo = lastGeocodeFixRef.current;
      const movedMeters = prevGeo
        ? haversineKm(prevGeo.lat, prevGeo.lng, lat, lng) * 1000
        : Infinity;

      let resolvedName = locationNameRef.current;

      if (
        forceGeocode ||
        !prevGeo ||
        (movedMeters >= 20 && now - lastGeocodeAtRef.current >= 5000)
      ) {
        lastGeocodeAtRef.current = now;
        lastGeocodeFixRef.current = { lat, lng, accuracy: 0 };
        try {
          const res = await fetch(`/api/geocode?lat=${lat}&lon=${lng}`);
          if (res.ok) {
            const data = (await res.json()) as { location_name?: string | null };
            if (data.location_name) {
              resolvedName = data.location_name;
              setLocationName(data.location_name);
            }
          }
        } catch {
          // keep null or existing name
        }
      }

      if (incidentRef.current?.id) {
        try {
          const res = await fetch("/api/incidents", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: incidentRef.current.id,
              latitude: lat,
              longitude: lng,
              location_name: resolvedName,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { incident?: Incident };
            if (data.incident) {
              setIncident(data.incident);
              broadcastSync(data.incident);
            }
          }
        } catch {
          // ignore live patch error
        }
      }
    },
    [broadcastSync]
  );

  // Real GPS watchPosition (no fake fallback)
  useEffect(() => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsUnavailable(true);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (isManualPinRef.current) return;
        const { latitude, longitude, accuracy } = pos.coords;
        const prev = gpsFixRef.current;

        // Reject coarse jumps once a better fix exists
        if (prev && accuracy > 500 && prev.accuracy < accuracy) {
          return;
        }

        const movedMeters = prev
          ? haversineKm(prev.lat, prev.lng, latitude, longitude) * 1000
          : Infinity;
        const accuracyImproved =
          prev && accuracy <= prev.accuracy * 0.7;

        if (!prev || movedMeters >= 20 || accuracyImproved) {
          const nextFix: GpsFix = { lat: latitude, lng: longitude, accuracy };
          setGpsFix(nextFix);
          setGpsUnavailable(false);
          syncLocationToBackend(latitude, longitude);
        }
      },
      () => {
        if (!gpsFixRef.current && !isManualPinRef.current) {
          setGpsUnavailable(true);
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [syncLocationToBackend]);

  // Subscribe to Supabase Realtime for dispatch updates
  useEffect(() => {
    if (!incident?.id) return;
    const supabase = getSupabaseClient();

    if (supabase) {
      const channel = supabase
        .channel(`bystander-incident-${incident.id}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "incidents",
            filter: `id=eq.${incident.id}`,
          },
          (payload) => {
            setIncident(payload.new as Incident);
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/incidents");
        if (!res.ok) return;
        const data = (await res.json()) as { incidents: Incident[] };
        const match = data.incidents.find((i) => i.id === incident.id);
        if (match && match.status !== incident.status) {
          setIncident(match);
        }
      } catch {
        // ignore polling error
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [incident?.id, incident?.status]);

  const stopAllAudioAndMic = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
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
      // ignore Web Audio errors
    }
  }, []);

  const speakResponse = useCallback(
    async (text: string, lang: LanguageCode, audioBase64?: string | null) => {
      if (!callActiveRef.current) return;
      setCallState("SPEAKING");
      setStatusLine(text);
      setTtsNotice(null);

      const resumeListeningIfActive = () => {
        if (callActiveRef.current) {
          startListeningRef.current();
        } else {
          setCallState("IDLE");
        }
      };

      try {
        let blob: Blob;
        if (audioBase64) {
          const binary = atob(audioBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          blob = new Blob([bytes], { type: "audio/wav" });
        } else {
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text, language: lang }),
          });
          if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
          blob = await res.blob();
        }

        if (!callActiveRef.current) return;

        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;

        audio.onended = () => {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
          audioRef.current = null;
          resumeListeningIfActive();
        };

        audio.onerror = () => {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
          audioRef.current = null;
          resumeListeningIfActive();
        };

        await audio.play();
      } catch (ttsErr) {
        console.error("[Bystander] Voice playback failed:", ttsErr);
        // NEVER fall back to English browser speechSynthesis when language is Tamil or Hindi
        if (
          lang === "en" &&
          typeof window !== "undefined" &&
          "speechSynthesis" in window &&
          callActiveRef.current
        ) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = SPEECH_LANG[lang];
          utterance.rate = 0.96;
          utterance.onend = resumeListeningIfActive;
          utterance.onerror = resumeListeningIfActive;
          window.speechSynthesis.speak(utterance);
        } else {
          setTtsNotice("Voice audio unavailable — read guidance above");
          setTimeout(resumeListeningIfActive, 1800);
        }
      }
    },
    []
  );

  const processVoiceTurn = useCallback(
    async (transcript: string) => {
      if (!callActiveRef.current) return;
      const activeLang = languageRef.current;
      const currentIncident = incidentRef.current;
      playAckTone();
      setCallState("THINKING");
      setStatusLine(UI_COPY[activeLang].thinkingStatus);

      try {
        if (!currentIncident) {
          const res = await fetch("/api/triage", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transcript,
              language: activeLang,
              modality: "voice",
              latitude: gpsFixRef.current?.lat ?? null,
              longitude: gpsFixRef.current?.lng ?? null,
              location_name: locationNameRef.current,
            }),
          });
          const data = (await res.json()) as {
            incident?: Incident;
            audioBase64?: string | null;
          };
          if (data.incident && callActiveRef.current) {
            setIncident(data.incident);
            incidentRef.current = data.incident;
            broadcastSync(data.incident);
            await speakResponse(
              data.incident.spoken_response,
              activeLang,
              data.audioBase64
            );
            return;
          }
        } else {
          const res = await fetch("/api/followup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              incidentId: currentIncident.id,
              question: transcript,
              language: activeLang,
              modality: "voice",
              context: currentIncident.transcript,
            }),
          });
          const data = (await res.json()) as {
            reply?: string;
            audioBase64?: string | null;
          };
          if (data.reply && callActiveRef.current) {
            broadcastSync({ ...currentIncident, spoken_response: data.reply });
            await speakResponse(data.reply, activeLang, data.audioBase64);
            return;
          }
        }
      } catch (err) {
        console.error("Voice turn error:", err);
      }

      if (callActiveRef.current) {
        startListeningRef.current();
      }
    },
    [broadcastSync, playAckTone, speakResponse]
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
      // ignore if already started
    }
  }, [processVoiceTurn]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  const handleToggleCall = () => {
    if (callState !== "IDLE") {
      endCall();
      return;
    }
    callActiveRef.current = true;
    startListening();
  };

  const handleTextSubmit = async (
    e?: React.FormEvent,
    overrideText?: string
  ) => {
    if (e) e.preventDefault();
    const query = (overrideText ?? textInput).trim();
    if (!query) return;
    if (!overrideText) setTextInput("");

    setTextProcessing(true);
    try {
      if (!incident) {
        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transcript: query,
            language,
            modality: "text",
            latitude: gpsFix?.lat ?? null,
            longitude: gpsFix?.lng ?? null,
            location_name: locationName,
          }),
        });
        const data = (await res.json()) as { incident?: Incident };
        if (data.incident) {
          setIncident(data.incident);
          broadcastSync(data.incident);
        }
      } else {
        setFollowupMessages((prev) => [...prev, { role: "user", text: query }]);
        const res = await fetch("/api/followup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            incidentId: incident.id,
            question: query,
            language,
            modality: "text",
            context: incident.transcript,
          }),
        });
        const data = (await res.json()) as { reply?: string };
        if (data.reply) {
          setFollowupMessages((prev) => [
            ...prev,
            { role: "assistant", text: data.reply! },
          ]);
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
    setIsManualPin(true);
    setGpsUnavailable(false);
    setGpsFix({ lat: draftPin.lat, lng: draftPin.lng, accuracy: 5 });
    setPinModalOpen(false);
    await syncLocationToBackend(draftPin.lat, draftPin.lng, true);
  };

  const smsPayload = incident
    ? buildSmsFromIncident(incident)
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

  const accuracyBadge = isManualPin
    ? "Manual Pin"
    : gpsFix
    ? gpsFix.accuracy <= 100
      ? `Exact GPS · ±${Math.round(gpsFix.accuracy)}m`
      : `Approx Wi-Fi · ±${Math.round(gpsFix.accuracy)}m`
    : gpsUnavailable
    ? "Location unavailable — tap Adjust Pin"
    : "Locating GPS...";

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

      {/* Top Bar + Modality Toggle + Dispatched Status */}
      <div className="relative z-10 mx-auto w-full max-w-md space-y-5">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#041A3B]">
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 fill-current"
                aria-hidden="true"
              >
                <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3z" />
              </svg>
            </div>
            <span className="text-base font-semibold tracking-tight text-white">
              JeevanVoice
            </span>
          </div>

          <div className="flex items-center rounded-full bg-white/10 p-0.5 text-xs">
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

        {/* Floating Pure White Dispatch Status Card */}
        {incident?.status === "DISPATCHED" && (
          <div className="rounded-3xl bg-white px-5 py-3.5 text-[#041A3B] shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#10B981]" />
              <span className="text-sm font-semibold">
                ALS Ambulance En Route
                {incident.eta_minutes ? ` · ETA ${incident.eta_minutes} mins` : ""}
              </span>
            </div>
            {incident.nearest_hospital && (
              <p className="mt-0.5 pl-5 text-xs text-slate-500">
                {incident.nearest_hospital}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Centerpiece */}
      {modality === "voice" ? (
        <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-10 text-center">
          <div className="relative flex items-center justify-center">
            {isCallActive && (
              <span className="animate-pulse-ring absolute h-40 w-40 rounded-full border border-white/40" />
            )}
            <div
              className={`flex h-28 w-28 items-center justify-center rounded-full transition-all duration-300 ${
                callState === "SPEAKING"
                  ? "scale-105 bg-white text-[#041A3B] shadow-[0_0_50px_rgba(255,255,255,0.35)]"
                  : callState === "LISTENING"
                  ? "bg-white text-[#041A3B] shadow-[0_0_35px_rgba(255,255,255,0.22)]"
                  : callState === "THINKING"
                  ? "animate-pulse bg-white/90 text-[#041A3B]"
                  : "bg-white text-[#041A3B] shadow-[0_0_30px_rgba(255,255,255,0.12)]"
              }`}
            >
              <HeartPulse className="h-12 w-12" />
            </div>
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
          {!incident ? (
            <div className="my-auto text-center">
              <p className="text-sm text-[#CBD5E1]">{copy.idleStatus}</p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto">
              {incident.cautions.length > 0 && (
                <div className="rounded-3xl bg-white p-5 text-[#041A3B] shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#DC2626]">
                    <ShieldAlert className="h-4 w-4" />
                    Do Not Do
                  </div>
                  <ul className="space-y-1.5 text-sm leading-snug">
                    {incident.cautions.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#DC2626]" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {incident.first_aid_steps.length > 0 && (
                <div className="rounded-3xl bg-white p-5 text-[#041A3B] shadow-lg">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#10B981]">
                    <Check className="h-4 w-4" />
                    Do Now
                  </div>
                  <ul className="space-y-1.5 text-sm leading-snug">
                    {incident.first_aid_steps.map((step, idx) => (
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

      {/* Bottom Action Bar + Honest Location Row */}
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

        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[#CBD5E1]/85">
          <button
            type="button"
            onClick={() => {
              setDraftPin(
                gpsFix ? { lat: gpsFix.lat, lng: gpsFix.lng } : null
              );
              setPinModalOpen(true);
            }}
            className="flex min-w-0 items-center gap-1.5 text-left hover:text-white"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
            <span className="truncate">
              {locationName ? `${locationName} · ` : ""}
              {accuracyBadge}
            </span>
            <span className="shrink-0 underline decoration-white/30 underline-offset-2">
              Adjust Pin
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
                placeholder="Search street, landmark, or area..."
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
