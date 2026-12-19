"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Navigation,
  Radio,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AssignedAmbulanceInfo, DriverStatus, Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";
import { getSeverityStyle } from "@/components/severityTokens";

const DispatchMap = dynamic(() => import("@/components/DispatchMap"), {
  ssr: false,
  loading: () => (
    <div className="animate-shimmer flex h-full w-full items-center justify-center bg-surface-0 text-xs text-secondary">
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

const DRIVER_STATUS_STEPS: {
  status: DriverStatus;
  label: string;
  ctaLabel: string;
  shortLabel: string;
}[] = [
  {
    status: "EN_ROUTE",
    label: "Accept & En Route",
    ctaLabel: "Accept Mission & Depart",
    shortLabel: "EN ROUTE",
  },
  {
    status: "ARRIVED_ON_SCENE",
    label: "Arrived on Scene",
    ctaLabel: "Confirm Arrived on Scene",
    shortLabel: "ON SCENE",
  },
  {
    status: "TRANSPORTING",
    label: "Transporting",
    ctaLabel: "Start Transport to Hospital",
    shortLabel: "TRANSPORT",
  },
  {
    status: "HANDOVER_COMPLETE",
    label: "Handover Complete",
    ctaLabel: "Complete Trauma Handover",
    shortLabel: "HANDOVER",
  },
];

function normalizeUnitStatus(status?: DriverStatus | null): DriverStatus {
  if (status === "ACCEPTED") return "EN_ROUTE";
  if (status === "ARRIVED_SCENE") return "ARRIVED_ON_SCENE";
  return status ?? "STANDBY";
}

function getUnitStatusBadgeClasses(status: DriverStatus): string {
  const s = normalizeUnitStatus(status);
  if (s === "HANDOVER_COMPLETE")
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  if (s === "TRANSPORTING")
    return "bg-purple-500/20 text-purple-300 border-purple-500/40";
  if (s === "ARRIVED_ON_SCENE")
    return "bg-amber-500/20 text-amber-300 border-amber-500/40";
  if (s === "EN_ROUTE")
    return "bg-sky-500/20 text-sky-300 border-sky-500/40";
  if (s === "DISPATCHED")
    return "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";
  return "bg-slate-500/20 text-slate-300 border-slate-500/40";
}

function getNextDriverStep(
  current: DriverStatus
): (typeof DRIVER_STATUS_STEPS)[number] | null {
  const s = normalizeUnitStatus(current);
  if (s === "STANDBY" || s === "DISPATCHED") return DRIVER_STATUS_STEPS[0];
  if (s === "EN_ROUTE") return DRIVER_STATUS_STEPS[1];
  if (s === "ARRIVED_ON_SCENE") return DRIVER_STATUS_STEPS[2];
  if (s === "TRANSPORTING") return DRIVER_STATUS_STEPS[3];
  return null;
}

function DriverMdtContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const lockedUnitId = searchParams.get("unit")?.trim() || null;

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [autoRead, setAutoRead] = useState(true);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [selectedUnitIdx, setSelectedUnitIdx] = useState(0);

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
    } finally {
      setInitialLoading(false);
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

  // Active mission: when ?unit= is locked, bind strictly to that unit across active/recent incidents
  let activeMission: Incident | null = null;
  let mciUnits: AssignedAmbulanceInfo[] = [];
  let selectedUnit: AssignedAmbulanceInfo | null = null;

  if (lockedUnitId) {
    activeMission =
      incidents.find(
        (i) =>
          i.status !== "RESOLVED" &&
          (i.assigned_units?.some((u) => u.unit_id === lockedUnitId) ||
            i.assigned_ambulance?.unit_id === lockedUnitId)
      ) ??
      incidents.find(
        (i) =>
          i.assigned_units?.some((u) => u.unit_id === lockedUnitId) ||
          i.assigned_ambulance?.unit_id === lockedUnitId
      ) ??
      null;
    if (activeMission) {
      mciUnits =
        activeMission.assigned_units && activeMission.assigned_units.length > 0
          ? activeMission.assigned_units
          : activeMission.assigned_ambulance
          ? [activeMission.assigned_ambulance]
          : [];
      selectedUnit =
        mciUnits.find((u) => u.unit_id === lockedUnitId) ?? null;
    }
  } else {
    activeMission =
      incidents.find(
        (i) => i.status === "DISPATCHED" || i.status === "EN_ROUTE"
      ) ??
      incidents.find((i) => i.status !== "RESOLVED") ??
      null;
    mciUnits =
      activeMission?.assigned_units && activeMission.assigned_units.length > 0
        ? activeMission.assigned_units
        : activeMission?.assigned_ambulance
        ? [activeMission.assigned_ambulance]
        : [];
    selectedUnit = mciUnits[selectedUnitIdx] ?? mciUnits[0] ?? null;
  }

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
          action: "update_unit_status",
          unit_id: selectedUnit?.unit_id,
          status: nextStatus,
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
    lockedUnitId ??
    selectedUnit?.unit_id ??
    activeMission?.ambulance_unit_id ??
    "108-TN-STANDBY";

  const currentDriverStatus: DriverStatus = normalizeUnitStatus(
    selectedUnit?.driver_status ?? activeMission?.driver_status ?? "STANDBY"
  );

  const nextStep = getNextDriverStep(currentDriverStatus);

  const briefText = activeMission
    ? activeMission.driver_brief_text ||
      `Priority ${activeMission.severity} ${
        activeMission.ambulance_tier ?? "ALS"
      } dispatch. ${activeMission.victim_count} victim${
        activeMission.victim_count > 1 ? "s" : ""
      } at ${activeMission.location_name || "pinned location"}.`
    : "";

  return (
    <div className="flex min-h-screen w-full flex-col bg-surface-0 text-primary lg:h-screen lg:overflow-hidden">
      {/* Driver MDT Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-1/95 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2.5">
          <JeevanVoiceBrand iconSize={36} showWordmark={false} />
          <div>
            <div className="text-sm font-bold leading-tight text-primary">
              108 Driver MDT
            </div>
            <div className="font-mono-telemetry text-xs font-semibold text-info">
              {lockedUnitId ? `UNIT TERMINAL · ${unitId}` : `UNIT ${unitId}`}
            </div>
          </div>
          {lockedUnitId && (
            <button
              type="button"
              onClick={() => router.push("/driver")}
              className="rounded-full border border-border-subtle bg-surface-2 px-3 py-1 text-[11px] font-semibold text-secondary transition hover:border-border-strong hover:text-primary"
            >
              Switch Unit
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!lockedUnitId && mciUnits.length > 1 && (
            <div className="flex flex-wrap items-center gap-1 rounded-full border border-border-subtle bg-surface-2 p-1">
              {mciUnits.map((u, idx) => {
                const uStatus = normalizeUnitStatus(u.driver_status);
                return (
                  <button
                    key={u.unit_id}
                    type="button"
                    onClick={() => setSelectedUnitIdx(idx)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono-telemetry text-[11px] font-bold transition ${
                      idx === selectedUnitIdx
                        ? "bg-info-solid text-surface-0"
                        : "text-secondary hover:text-primary"
                    }`}
                  >
                    <span>
                      #{idx + 1} {u.unit_id.split("-").slice(-2).join("-")}
                    </span>
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${
                        idx === selectedUnitIdx
                          ? "border-surface-0/30 bg-surface-0/20 text-surface-0"
                          : getUnitStatusBadgeClasses(uStatus)
                      }`}
                    >
                      {uStatus.replace(/_/g, " ")}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            aria-pressed={autoRead}
            onClick={() => setAutoRead((v) => !v)}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
              autoRead
                ? "border-severity-green-border bg-severity-green-soft text-severity-green"
                : "border-border-subtle bg-surface-2 text-secondary hover:text-primary"
            }`}
          >
            {autoRead ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4" />
            )}
            Auto-Read Brief {autoRead ? "ON" : "OFF"}
          </button>

          {activeMission && (
            <button
              type="button"
              onClick={() => speakDriverBrief(briefText)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-info-solid px-4 py-2 text-xs font-bold text-surface-0 transition hover:brightness-110"
            >
              <Volume2 className="h-4 w-4" />
              Replay Voice Brief
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      {initialLoading ? (
        <main className="flex-1 space-y-4 p-4">
          <div className="animate-shimmer h-36 rounded-2xl border border-border-subtle bg-surface-2" />
          <div className="animate-shimmer h-44 rounded-2xl border border-border-subtle bg-surface-2" />
        </main>
      ) : !activeMission ? (
        <main className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-info-border bg-info-soft">
            <Radio className="h-8 w-8 animate-pulse text-info" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-primary">
            Unit Standing By for 108 Dispatch
          </h2>
          <p className="mt-2 max-w-md text-xs leading-relaxed text-secondary">
            When the 108 Dispatcher clicks &ldquo;TRANSMIT TO DRIVER MDT&rdquo;,
            the mission packet, voice brief, equipment checklist, and navigation
            route will appear here immediately.
          </p>
        </main>
      ) : (
        <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
          {/* Left Mission Panel */}
          <section className="flex w-full flex-col justify-between space-y-4 border-b border-border-subtle bg-surface-1 p-4 lg:h-full lg:w-[52%] lg:min-w-[440px] lg:overflow-y-auto lg:border-r lg:border-b-0">
            <div className="space-y-3">
              {/* Priority Mission Banner */}
              {(() => {
                const sev = getSeverityStyle(activeMission.severity);
                const flags = activeFlagLabels(activeMission);
                return (
                  <div className={`rounded-2xl border p-4 ${sev.cardSurface}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-extrabold ${sev.solidBg} ${sev.badgeText}`}
                        >
                          {activeMission.severity} ·{" "}
                          {activeMission.ambulance_tier ?? "ALS"} PRIORITY
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                          <Users className="h-4 w-4 text-info" />
                          {activeMission.victim_count} Victim
                          {activeMission.victim_count > 1 ? "s" : ""}
                        </span>
                      </div>
                      <span className="font-mono-telemetry rounded-full border border-border-subtle bg-surface-0/80 px-2.5 py-1 text-xs font-semibold text-info">
                        {currentDriverStatus}
                      </span>
                    </div>

                    {/* Red-Flag Clinical List with Severity Tokens */}
                    {flags.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {flags.map((flag) => (
                          <span
                            key={flag}
                            className="inline-flex items-center gap-1 rounded-full border border-severity-red-border bg-severity-red-soft px-2.5 py-1 text-xs font-bold text-severity-red"
                          >
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            {flag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Dispatcher Voice Instruction Box */}
                    <div className="mt-3 rounded-2xl border border-border-subtle bg-surface-0/85 p-3.5">
                      <div className="text-xs font-bold text-info">
                        Dispatcher Voice Instruction
                      </div>
                      <p className="mt-1 text-sm font-medium leading-relaxed text-primary">
                        {briefText}
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Two-Leg Navigation Strip */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Leg 1: Pickup Scene */}
                <div className="flex flex-col justify-between rounded-2xl border border-border-subtle border-t-2 border-t-info bg-surface-2 p-4">
                  <div>
                    <div className="text-xs font-bold text-info">
                      Leg 1 · Pickup Scene
                    </div>
                    <p className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-primary">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-info" />
                      <span>
                        {selectedUnit?.base_name
                          ? `${selectedUnit.base_name} -> `
                          : ""}
                        {activeMission.location_name || "Awaiting GPS pin"}
                      </span>
                    </p>
                    <p className="font-mono-telemetry mt-1 text-xs text-secondary">
                      {selectedUnit
                        ? `${selectedUnit.pickup_distance_km} km · ${selectedUnit.pickup_eta_mins} min ETA`
                        : activeMission.assigned_ambulance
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
                        className="mt-3 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-info-solid px-4 py-2 text-xs font-bold text-surface-0 transition hover:brightness-110"
                      >
                        <Navigation className="h-4 w-4" />
                        Open Scene in Google Maps
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                </div>

                {/* Leg 2: Drop-Off Trauma Hospital */}
                <div className="flex flex-col justify-between rounded-2xl border border-border-subtle border-t-2 border-t-severity-green bg-surface-2 p-4">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-severity-green">
                        Leg 2 · Receiving Hospital
                      </span>
                      <span className="rounded-full border border-severity-green-border bg-severity-green-soft px-2 py-0.5 text-xs font-bold text-severity-green">
                        Pre-Alerted
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold leading-snug text-primary break-words">
                      {selectedUnit?.assigned_hospital_name ||
                        activeMission.nearest_hospital ||
                        "Matching hospital..."}
                    </p>
                    <p className="font-mono-telemetry mt-1 text-xs text-severity-green">
                      {selectedUnit?.transfer_distance_km ??
                        activeMission.recommended_hospital?.distance_km ??
                        "?"}{" "}
                      km ·{" "}
                      {selectedUnit?.transfer_eta_mins ??
                        activeMission.eta_minutes ??
                        "?"}{" "}
                      min transfer ETA
                    </p>
                  </div>
                  {(selectedUnit?.assigned_hospital_lat ??
                    activeMission.hospital_lat) !== null &&
                    (selectedUnit?.assigned_hospital_lng ??
                      activeMission.hospital_lng) !== null && (
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${
                          selectedUnit?.assigned_hospital_lat ??
                          activeMission.hospital_lat
                        },${
                          selectedUnit?.assigned_hospital_lng ??
                          activeMission.hospital_lng
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-severity-green px-4 py-2 text-xs font-bold text-surface-0 transition hover:brightness-110"
                      >
                        <Navigation className="h-4 w-4" />
                        Open Hospital Route
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                </div>
              </div>

              {/* In-Cab Equipment Prep Checklist */}
              <div className="rounded-2xl border border-border-subtle bg-surface-2 p-4">
                <div className="text-xs font-bold text-secondary">
                  In-Cab Equipment Prep Checklist
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {buildEquipmentChecklist(activeMission).map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-1 px-3 py-1.5 text-xs font-medium text-primary"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-severity-green" />
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Glove-Friendly Status Controls: Single Large Full-Width Next Action + >=56px Stage Buttons */}
            <div className="space-y-2.5 pt-1">
              {nextStep ? (
                <button
                  type="button"
                  disabled={updatingStatus}
                  onClick={() => handleDriverStatus(nextStep.status)}
                  className="flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#06B6D4] to-[#22C55E] px-5 py-3 text-left text-base font-extrabold text-surface-0 shadow-[0_10px_28px_rgba(34,197,94,0.3)] transition hover:brightness-110 disabled:opacity-50"
                >
                  <span>
                    {updatingStatus ? "Updating status..." : nextStep.ctaLabel}
                  </span>
                  <ArrowRight className="h-5 w-5 shrink-0" />
                </button>
              ) : (
                <div className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl border border-severity-green-border bg-severity-green-soft px-4 text-sm font-bold text-severity-green">
                  <CheckCircle2 className="h-5 w-5" />
                  Trauma Handover Complete
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {DRIVER_STATUS_STEPS.map((btn) => {
                  const isActive = currentDriverStatus === btn.status;
                  return (
                    <button
                      key={btn.status}
                      type="button"
                      aria-pressed={isActive}
                      disabled={updatingStatus}
                      onClick={() => handleDriverStatus(btn.status)}
                      className={`flex min-h-[56px] items-center justify-center rounded-2xl px-2.5 py-2 text-center text-xs font-bold leading-snug transition ${
                        isActive
                          ? "bg-severity-green text-surface-0 shadow-[0_0_18px_rgba(34,197,94,0.35)]"
                          : "border border-border-subtle bg-surface-2 text-primary hover:border-border-strong"
                      }`}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Right Embedded Live Route Map */}
          <main className="h-[340px] w-full lg:h-full lg:flex-1">
            <DispatchMap
              selectedIncident={activeMission}
              focusedUnitId={selectedUnit?.unit_id ?? null}
            />
          </main>
        </div>
      )}
    </div>
  );
}

export default function DriverMdtPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface-0 text-xs text-secondary">
          Loading 108 Driver MDT...
        </div>
      }
    >
      <DriverMdtContent />
    </Suspense>
  );
}
