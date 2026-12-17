"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  CheckCircle2,
  ExternalLink,
  MapPin,
  Navigation,
  Radio,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { DriverStatus, Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";

const DispatchMap = dynamic(() => import("@/components/DispatchMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#031024] text-xs text-slate-400">
      Loading In-Cab Route Map...
    </div>
  ),
});

function buildEquipmentChecklist(inc: Incident): string[] {
  const items = new Set<string>();
  const f = inc.clinical_flags;
  if (f?.head_injury || f?.spine_risk || f?.unconscious) {
    items.add("Cervical Collar & Spine Board");
  }
  if (f?.severe_bleeding) {
    items.add("IV Line + Hemostatic Dressing");
  }
  if (f?.breathing_issue || f?.unconscious) {
    items.add("Airway / Suction & Oxygen Ready");
  }
  if (f?.chest_trauma) {
    items.add("12-Lead Cardiac Monitor & Defib");
  }
  if (f?.burns) {
    items.add("Sterile Burn Dressings & Fluid Resus");
  }
  if (f?.pediatric) {
    items.add("Pediatric Broselow Resuscitation Kit");
  }
  if (items.size === 0) {
    items.add("Trauma Dressing & Splint Kit");
    items.add("Pulse Oximeter & Oxygen Ready");
  }
  return Array.from(items);
}

function activeFlagLabels(inc: Incident): string[] {
  const labels: string[] = [];
  const f = inc.clinical_flags;
  if (f?.head_injury) labels.push("HEAD INJURY");
  if (f?.unconscious) labels.push("UNCONSCIOUS");
  if (f?.severe_bleeding) labels.push("HEAVY BLEEDING");
  if (f?.breathing_issue) labels.push("AIRWAY / BREATHING");
  if (f?.spine_risk) labels.push("SPINE PRECAUTION");
  if (f?.chest_trauma) labels.push("CHEST TRAUMA");
  if (f?.burns) labels.push("BURNS");
  if (f?.pediatric) labels.push("PEDIATRIC");
  if (labels.length === 0 && inc.injuries.length > 0) {
    return inc.injuries.slice(0, 3).map((x) => x.toUpperCase());
  }
  return labels;
}

export default function DriverMdtPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [autoRead, setAutoRead] = useState(true);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const lastSpokenBriefKeyRef = useRef<string>("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoReadRef = useRef(autoRead);

  useEffect(() => {
    autoReadRef.current = autoRead;
  }, [autoRead]);

  const playAlertChime = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.12, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.13);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.13);
      });
      setTimeout(() => ctx.close().catch(() => {}), 500);
    } catch {
      // ignore audio context errors
    }
  }, []);

  const speakDriverBrief = useCallback(async (briefText: string) => {
    if (!briefText.trim()) return;
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: briefText, language: "en" }),
      });
      if (!res.ok) return;
      const mime = res.headers.get("content-type") || "audio/mpeg";
      const buf = await res.arrayBuffer();
      const blob = new Blob([buf], { type: mime });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      // ignore autoplay block in background tab
    }
  }, []);

  const loadIncidents = useCallback(async () => {
    try {
      const res = await fetch("/api/incidents", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { incidents: Incident[] };
      setIncidents(data.incidents);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadIncidents();

    let ch: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      ch = new BroadcastChannel("jeevanvoice-sync");
      syncChannelRef.current = ch;
      ch.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (event.data?.type === "INCIDENT_UPDATED") {
          loadIncidents();
        }
      };
    }

    const supabase = getSupabaseClient();
    const channel = supabase
      ? supabase
          .channel("driver-mdt-feed")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "incidents" },
            () => {
              loadIncidents();
            }
          )
          .subscribe()
      : null;

    const timer = setInterval(loadIncidents, 2000);

    return () => {
      clearInterval(timer);
      if (ch) {
        ch.close();
        syncChannelRef.current = null;
      }
      if (supabase && channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [loadIncidents]);

  // Active mission: prefer DISPATCHED/EN_ROUTE incident, else newest non-resolved incident
  const activeMission =
    incidents.find(
      (i) => i.status === "DISPATCHED" || i.status === "EN_ROUTE"
    ) ??
    incidents.find((i) => i.status !== "RESOLVED") ??
    null;

  // Trigger 2-tone chime + TTS brief when a dispatched packet arrives or brief updates
  useEffect(() => {
    if (!activeMission) return;
    if (
      activeMission.status !== "DISPATCHED" &&
      activeMission.status !== "EN_ROUTE" &&
      !activeMission.driver_brief_text
    ) {
      return;
    }

    const brief =
      activeMission.driver_brief_text ||
      `Priority ${activeMission.severity} ${
        activeMission.ambulance_tier ?? "ALS"
      } dispatch. ${activeMission.victim_count} victims at ${
        activeMission.location_name || "pinned scene"
      }.`;

    const key = `${activeMission.id}:${brief}`;
    if (lastSpokenBriefKeyRef.current !== key) {
      lastSpokenBriefKeyRef.current = key;
      playAlertChime();
      if (autoReadRef.current) {
        speakDriverBrief(brief);
      }
    }
  }, [activeMission, playAlertChime, speakDriverBrief]);

  const handleDriverStatus = async (nextStatus: DriverStatus) => {
    if (!activeMission) return;
    setUpdatingStatus(true);
    try {
      const res = await fetch("/api/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: activeMission.id,
          driver_status: nextStatus,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { incident: Incident };
        setIncidents((prev) =>
          prev.map((i) => (i.id === activeMission.id ? data.incident : i))
        );
        syncChannelRef.current?.postMessage({
          type: "INCIDENT_UPDATED",
          incident: data.incident,
        });
      }
    } finally {
      setUpdatingStatus(false);
    }
  };

  const unitId =
    activeMission?.assigned_ambulance?.unit_id ??
    activeMission?.ambulance_unit_id ??
    "108-TN-STANDBY";

  const currentDriverStatus: DriverStatus =
    activeMission?.driver_status ?? "STANDBY";

  const briefText = activeMission
    ? activeMission.driver_brief_text ||
      `Priority ${activeMission.severity} ${
        activeMission.ambulance_tier ?? "ALS"
      } dispatch. ${activeMission.victim_count} victim${
        activeMission.victim_count > 1 ? "s" : ""
      } at ${activeMission.location_name || "pinned location"}.`
    : "";

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#031024] text-white">
      {/* Driver MDT Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#041A3B]/95 px-5 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <JeevanVoiceBrand iconSize={40} wordmarkSize={18} />
          <span className="font-mono-telemetry rounded-full border border-sky-400/30 bg-sky-500/15 px-3 py-1 text-[11px] font-bold text-sky-200">
            108 DRIVER MDT · UNIT {unitId}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRead((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              autoRead
                ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                : "border-white/15 bg-white/5 text-slate-300"
            }`}
          >
            {autoRead ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            Auto-Read Brief {autoRead ? "ON" : "OFF"}
          </button>

          {activeMission && (
            <button
              type="button"
              onClick={() => speakDriverBrief(briefText)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#041A3B] transition hover:bg-slate-200"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Replay Voice Brief
            </button>
          )}
        </div>
      </header>

      {/* Main Split: In-Cab Mission Controls + Embedded Live Route Map */}
      {!activeMission ? (
        <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <Radio className="h-10 w-10 animate-pulse text-sky-400" />
          <h2 className="mt-4 text-lg font-semibold text-white">
            Unit Standing By for 108 Dispatch
          </h2>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            When the 108 Dispatcher clicks &ldquo;TRANSMIT TO DRIVER MDT&rdquo;,
            the mission packet, voice brief, equipment checklist, and Google Maps
            navigation will appear here immediately.
          </p>
        </main>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Left Mission Panel */}
          <section className="flex h-full w-[52%] min-w-[420px] flex-col justify-between overflow-y-auto border-r border-white/10 p-4 space-y-3">
            <div className="space-y-3">
              {/* Priority Mission Banner */}
              <div
                className={`rounded-3xl border p-4 ${
                  activeMission.severity === "RED"
                    ? "border-[#E11D48]/50 bg-[#E11D48]/15"
                    : "border-amber-400/40 bg-amber-500/15"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-3 py-0.5 text-xs font-extrabold tracking-wider text-white ${
                        activeMission.severity === "RED"
                          ? "bg-[#E11D48]"
                          : activeMission.severity === "AMBER"
                          ? "bg-amber-500"
                          : "bg-[#10B981]"
                      }`}
                    >
                      {activeMission.severity} ·{" "}
                      {activeMission.ambulance_tier ?? "ALS"} PRIORITY
                    </span>
                    <span className="flex items-center gap-1 text-xs font-semibold text-white">
                      <Users className="h-3.5 w-3.5" />
                      {activeMission.victim_count} Victim
                      {activeMission.victim_count > 1 ? "s" : ""}
                    </span>
                  </div>
                  <span className="font-mono-telemetry rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200">
                    STATUS: {currentDriverStatus}
                  </span>
                </div>

                {/* Key Clinical Flags */}
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {activeFlagLabels(activeMission).map((flag) => (
                    <span
                      key={flag}
                      className="rounded-full border border-white/15 bg-[#031024]/70 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-rose-200"
                    >
                      {flag}
                    </span>
                  ))}
                </div>

                {/* Dispatcher Voice Instruction Box */}
                <div className="mt-3 rounded-2xl border border-white/15 bg-[#031024]/80 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
                    Dispatcher Voice Instruction
                  </div>
                  <p className="mt-1 text-sm font-medium leading-snug text-white">
                    {briefText}
                  </p>
                </div>
              </div>

              {/* Two-Leg Navigation Strip */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {/* Leg 1: Pickup Scene */}
                <div className="flex flex-col justify-between rounded-3xl border border-white/10 border-t-2 border-t-sky-400 bg-[#081E42]/90 p-4">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
                      Leg 1 · Pickup Scene
                    </div>
                    <p className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-white">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                      <span>
                        {activeMission.location_name || "Awaiting GPS pin"}
                      </span>
                    </p>
                    <p className="font-mono-telemetry mt-1 text-xs text-slate-300">
                      {activeMission.assigned_ambulance
                        ? `${activeMission.assigned_ambulance.pickup_distance_km} km · ${activeMission.assigned_ambulance.pickup_eta_mins} min ETA`
                        : "Distance calculating"}
                    </p>
                  </div>
                  {activeMission.latitude !== null &&
                    activeMission.longitude !== null && (
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${activeMission.latitude},${activeMission.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-sky-500 px-4 text-xs font-bold text-[#031024] transition hover:bg-sky-400"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        Open Scene in Google Maps
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                </div>

                {/* Leg 2: Drop-Off Trauma Hospital */}
                <div className="flex flex-col justify-between rounded-3xl border border-white/10 border-t-2 border-t-emerald-400 bg-[#081E42]/90 p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">
                        Leg 2 · Receiving Hospital
                      </span>
                      <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-200">
                        Trauma Bay Pre-Alerted
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold leading-snug text-white break-words">
                      {activeMission.nearest_hospital || "Matching hospital..."}
                    </p>
                    <p className="font-mono-telemetry mt-1 text-xs text-emerald-300">
                      {activeMission.recommended_hospital?.distance_km ?? "?"} km ·{" "}
                      {activeMission.eta_minutes ?? "?"} min transfer ETA
                    </p>
                  </div>
                  {activeMission.hospital_lat !== null &&
                    activeMission.hospital_lng !== null && (
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${activeMission.hospital_lat},${activeMission.hospital_lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-emerald-500 px-4 text-xs font-bold text-[#031024] transition hover:bg-emerald-400"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        Open Hospital Route
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                </div>
              </div>

              {/* In-Cab Equipment Prep Checklist */}
              <div className="rounded-3xl border border-white/10 bg-[#081E42]/90 p-4">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-300">
                  In-Cab Equipment Prep Checklist
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {buildEquipmentChecklist(activeMission).map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#031024]/70 px-3 py-1 text-xs font-medium text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* One-Tap Glove-Friendly Driver Status Progression Buttons */}
            <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
              {(
                [
                  { status: "ACCEPTED", label: "ACCEPT & EN ROUTE" },
                  { status: "ARRIVED_SCENE", label: "ARRIVED ON SCENE" },
                  { status: "TRANSPORTING", label: "TRANSPORTING TO HOSPITAL" },
                  { status: "HANDOVER_COMPLETE", label: "HANDOVER COMPLETE" },
                ] as const
              ).map((btn) => {
                const isActive = currentDriverStatus === btn.status;
                return (
                  <button
                    key={btn.status}
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => handleDriverStatus(btn.status)}
                    className={`flex h-12 items-center justify-center rounded-2xl px-2 text-center text-[11px] font-bold tracking-wide transition ${
                      isActive
                        ? "bg-[#10B981] text-[#031024] shadow-[0_0_20px_rgba(16,185,129,0.4)]"
                        : "border border-white/15 bg-[#081E42] text-white hover:bg-white/10"
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right Embedded Live Route Map */}
          <main className="h-full flex-1">
            <DispatchMap selectedIncident={activeMission} />
          </main>
        </div>
      )}
    </div>
  );
}
