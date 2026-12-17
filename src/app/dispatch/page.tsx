"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Code2,
  MapPin,
  Mic,
  Radio,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";
import { TraumaAnatomyMap } from "@/components/TraumaAnatomyMap";

const DispatchMap = dynamic(() => import("@/components/DispatchMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#031024] text-xs text-slate-400">
      Loading Tamil Nadu Geospatial Map...
    </div>
  ),
});

function provenanceLabel(inc: Incident): { label: string; tone: string } {
  const src = inc.recommended_hospital?.capability_source;
  if (src === "verified_taei") {
    return {
      label: "TAEI Level-1 Verified",
      tone: "border-emerald-400/30 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (src === "verified_registry") {
    return {
      label: "Verified Registry",
      tone: "border-sky-400/30 bg-sky-500/15 text-sky-200",
    };
  }
  return {
    label: "OSM Unverified",
    tone: "border-amber-400/30 bg-amber-500/15 text-amber-200",
  };
}

function buildDriverBrief(inc: Incident): string {
  const tier = inc.ambulance_tier ?? (inc.als_required ? "ALS" : "BLS");
  const loc = inc.location_name || "pinned scene coordinates";
  const inj =
    inc.injuries.length > 0 ? inc.injuries.slice(0, 2).join(" and ") : "trauma";
  const dist = inc.assigned_ambulance?.pickup_distance_km
    ? ` ${inc.assigned_ambulance.pickup_distance_km} km away.`
    : "";
  const prep =
    tier === "ALS"
      ? "Prepare neuro-trauma and airway kit."
      : "Prepare basic trauma dressing and splint kit.";
  const hosp = inc.nearest_hospital
    ? ` Receiving hospital: ${inc.nearest_hospital}.`
    : "";
  return `Priority ${inc.severity} ${tier} dispatch. ${inc.victim_count} victim${
    inc.victim_count > 1 ? "s" : ""
  }, ${inj} at ${loc}.${dist} ${prep}${hosp}`;
}

const TIMELINE_STAGES = [
  "Triage",
  "Unit Locked",
  "Dispatched",
  "En Route",
  "Trauma Bay",
] as const;

export default function DispatchPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [witnessOpen, setWitnessOpen] = useState(false);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [briefingId, setBriefingId] = useState<string | null>(null);
  const [divertingId, setDivertingId] = useState<string | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);

  const loadIncidents = useCallback(async () => {
    try {
      const res = await fetch("/api/incidents", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { incidents: Incident[] };
      setIncidents(data.incidents);
      if (data.incidents.length > 0) {
        setSelectedId((prev) =>
          prev && data.incidents.some((i) => i.id === prev)
            ? prev
            : data.incidents[0].id
        );
      } else {
        setSelectedId(null);
      }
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
          .channel("dispatch-incidents-feed")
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

  const handleTransmitToDriver = async (inc: Incident, customBrief?: string) => {
    setDispatchingId(inc.id);
    const brief = customBrief?.trim() || buildDriverBrief(inc);
    try {
      const res = await fetch("/api/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: inc.id,
          status: "DISPATCHED",
          driver_status:
            inc.driver_status && inc.driver_status !== "STANDBY"
              ? inc.driver_status
              : "STANDBY",
          driver_brief_text: brief,
          dispatched_at: inc.dispatched_at ?? new Date().toISOString(),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { incident: Incident };
        setIncidents((prev) =>
          prev.map((item) => (item.id === inc.id ? data.incident : item))
        );
        syncChannelRef.current?.postMessage({
          type: "INCIDENT_UPDATED",
          incident: data.incident,
        });
      }
    } finally {
      setDispatchingId(null);
      setBriefingId(null);
    }
  };

  const handleVoiceBriefDriver = (inc: Incident) => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        start: () => void;
        onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
        onerror: (() => void) | null;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        start: () => void;
        onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
        onerror: (() => void) | null;
      };
    };

    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      handleTransmitToDriver(inc, buildDriverBrief(inc));
      return;
    }

    setBriefingId(inc.id);
    const rec = new SpeechRec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const spoken = e.results?.[0]?.[0]?.transcript?.trim();
      handleTransmitToDriver(inc, spoken || buildDriverBrief(inc));
    };
    rec.onerror = () => {
      handleTransmitToDriver(inc, buildDriverBrief(inc));
    };
    try {
      rec.start();
    } catch {
      handleTransmitToDriver(inc, buildDriverBrief(inc));
    }
  };

  const handleDispatch = async (id: string) => {
    const inc = incidents.find((i) => i.id === id);
    if (inc) {
      await handleTransmitToDriver(inc);
    }
  };

  const handleSimulateDivert = async (inc: Incident) => {
    const hospitalId = inc.recommended_hospital?.id;
    if (!hospitalId) return;
    setDivertingId(inc.id);
    try {
      await fetch("/api/hospitals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hospital_id: hospitalId,
          er_status: "DIVERT",
          icu_beds_available: 0,
        }),
      });
      const res = await fetch("/api/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: inc.id,
          rematch_hospital: true,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { incident: Incident };
        setIncidents((prev) =>
          prev.map((item) => (item.id === inc.id ? data.incident : item))
        );
        syncChannelRef.current?.postMessage({
          type: "INCIDENT_UPDATED",
          incident: data.incident,
        });
      }
    } finally {
      setDivertingId(null);
    }
  };

  const selectedIncident =
    incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null;

  // Operational telemetry strip strictly inside /dispatch
  const activeCount = incidents.filter((i) => i.status !== "RESOLVED").length;
  const dispatchedCount = incidents.filter(
    (i) => i.status === "DISPATCHED" || i.status === "EN_ROUTE"
  ).length;
  const dedupCount = incidents.reduce(
    (sum, i) => sum + Math.max(0, (i.reporter_count ?? 1) - 1),
    0
  );
  const latencies = incidents
    .map((i) => i.triage_latency_ms)
    .filter((v): v is number => typeof v === "number" && v > 0);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : 0;

  const activeStageIndex = selectedIncident
    ? selectedIncident.driver_status === "HANDOVER_COMPLETE" ||
      selectedIncident.status === "RESOLVED"
      ? 4
      : selectedIncident.driver_status === "ARRIVED_SCENE" ||
        selectedIncident.driver_status === "TRANSPORTING" ||
        selectedIncident.status === "EN_ROUTE"
      ? 3
      : selectedIncident.status === "DISPATCHED"
      ? 2
      : selectedIncident.assigned_ambulance
      ? 1
      : 0
    : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#031024] text-white">
      {/* /dispatch Header with 40px Brand + Operational Telemetry Strip */}
      <header className="flex items-center justify-between border-b border-white/10 bg-[#041A3B]/95 px-5 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <JeevanVoiceBrand iconSize={40} wordmarkSize={18} />
          <span className="hidden rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-semibold tracking-widest text-sky-200 sm:inline-block">
            108 COGNU™ AI CO-PILOT
          </span>
        </div>

        {/* Dispatcher Operational Telemetry Strip */}
        <div className="font-mono-telemetry flex items-center gap-3 rounded-full border border-white/10 bg-[#081E42]/90 px-4 py-1.5 text-[11px]">
          <span>
            ACTIVE <strong className="text-white">{activeCount}</strong>
          </span>
          <span className="text-white/20">·</span>
          <span>
            DISPATCHED{" "}
            <strong className="text-[#10B981]">{dispatchedCount}</strong>
          </span>
          <span className="text-white/20">·</span>
          <span>
            DEDUP <strong className="text-amber-300">{dedupCount}</strong>
          </span>
          <span className="text-white/20">·</span>
          <span>
            LATENCY{" "}
            <strong className="text-sky-300">
              {avgLatencyMs > 0 ? `${avgLatencyMs}ms` : "—"}
            </strong>
          </span>
        </div>
      </header>

      {/* Main Split: Cognu AI Co-Pilot Console + Dark Geospatial Map */}
      <div className="flex flex-1 overflow-hidden">
        {/* Cognu AI Co-Pilot Console */}
        <section className="flex h-full w-[58%] min-w-[460px] flex-col overflow-y-auto border-r border-white/10 bg-[#031024] p-4 space-y-3">
          {/* Incident Selector Strip when > 1 incident */}
          {incidents.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {incidents.map((inc, idx) => {
                const isSelected = selectedIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                      isSelected
                        ? "border-white/40 bg-white/15 text-white"
                        : "border-white/10 bg-[#081E42]/70 text-slate-300 hover:bg-[#081E42]"
                    }`}
                  >
                    #{idx + 1} · {inc.severity} ·{" "}
                    {inc.location_name || inc.ambulance_unit_id || "Pending"}
                  </button>
                );
              })}
            </div>
          )}

          {!selectedIncident ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-white/10 bg-[#081E42]/60 p-8 text-center">
              <Radio className="h-8 w-8 animate-pulse text-sky-400" />
              <p className="mt-3 text-sm font-medium text-white">
                Cognu™ Medical AI Standing By
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Incoming 108 voice & text triage calls will appear here in real time.
              </p>
            </div>
          ) : (
            (() => {
              const inc = selectedIncident;
              const isDispatched = inc.status === "DISPATCHED";
              const tier =
                inc.ambulance_tier ?? (inc.als_required ? "ALS" : "BLS");
              const amb = inc.assigned_ambulance;
              const prov = provenanceLabel(inc);
              const reporters = inc.reporter_count ?? 1;
              const escalations = inc.escalation_notes ?? [];
              const precisionText = inc.is_manual_pin
                ? "Pinned Exact"
                : typeof inc.accuracy === "number"
                ? `±${Math.round(inc.accuracy)}m`
                : inc.latitude !== null
                ? "GPS"
                : "Location Pending";

              return (
                <>
                  {/* Critical Trauma Alert Banner */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 ${
                      inc.severity === "RED"
                        ? "border-[#E11D48]/40 bg-[#E11D48]/15"
                        : inc.severity === "AMBER"
                        ? "border-amber-400/35 bg-amber-500/15"
                        : "border-emerald-400/35 bg-emerald-500/15"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white ${
                          inc.severity === "RED"
                            ? "bg-[#E11D48]"
                            : inc.severity === "AMBER"
                            ? "bg-amber-500"
                            : "bg-[#10B981]"
                        }`}
                      >
                        {inc.severity} · {tier}
                      </span>
                      <span className="text-xs font-semibold text-white">
                        {inc.severity === "RED"
                          ? "CRITICAL TRAUMA ALERT"
                          : "ACTIVE 108 RESPONSE"}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-slate-200">
                      <span className="flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-sky-300" />
                        {inc.location_name || "Location pending"} ({precisionText})
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-sky-300" />
                        {inc.victim_count}
                      </span>
                      {reporters > 1 && (
                        <button
                          type="button"
                          onClick={() => setWitnessOpen((v) => !v)}
                          className="rounded-full border border-amber-400/30 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                        >
                          {reporters} Callers
                        </button>
                      )}
                    </div>
                  </div>

                  {escalations.length > 0 && (
                    <div className="flex items-center gap-2 rounded-2xl border border-[#E11D48]/30 bg-[#E11D48]/10 px-3.5 py-2 text-xs text-rose-200">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#E11D48]" />
                      <span>{escalations[escalations.length - 1]}</span>
                    </div>
                  )}

                  {witnessOpen && inc.witness_reports && (
                    <div className="space-y-1 rounded-2xl border border-white/10 bg-[#081E42]/90 p-3 text-xs text-slate-200">
                      {inc.witness_reports.map((w, idx) => (
                        <p key={idx}>
                          <strong className="text-sky-300">
                            Caller #{idx + 1}:
                          </strong>{" "}
                          {w.summary}
                        </p>
                      ))}
                    </div>
                  )}

                  {/* 3-Column Cognitive Triage Hero Card */}
                  <div className="grid grid-cols-1 gap-3 rounded-3xl border border-white/10 bg-[#081E42]/90 p-4 backdrop-blur-md lg:grid-cols-3">
                    {/* Col 1: Live Speech Transcription */}
                    <div className="flex flex-col justify-between space-y-2">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-sky-300">
                          Live Speech Transcription
                        </span>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-100">
                          &ldquo;{inc.transcript}&rdquo;
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {inc.injuries.map((inj, idx) => (
                          <span
                            key={idx}
                            className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-[10px] font-medium text-slate-200"
                          >
                            {inj}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Col 2: Dynamic Wireframe Anatomy */}
                    <TraumaAnatomyMap
                      flags={inc.clinical_flags}
                      injuries={inc.injuries}
                    />

                    {/* Col 3: COGNU AI RECOMMENDATION */}
                    <div className="flex flex-col justify-between rounded-2xl border border-sky-400/20 bg-[#041A3B]/80 p-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-sky-300">
                          <Sparkles className="h-3.5 w-3.5" />
                          COGNU AI RECOMMENDATION
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-100">
                          {inc.hospital_match_reason || inc.spoken_response}
                        </p>
                      </div>
                      {inc.required_capabilities &&
                        inc.required_capabilities.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {inc.required_capabilities.slice(0, 4).map((cap) => (
                              <span
                                key={cap}
                                className="font-mono-telemetry rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[9px] text-sky-200"
                              >
                                {cap}
                              </span>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>

                  {/* 2-Column Side-by-Side Differentiated Cards: Ambulance Dispatch vs Target Trauma Hospital */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* A. AMBULANCE DISPATCH CARD (Sky-Blue & Siren Accent) */}
                    <div className="flex flex-col justify-between rounded-3xl border border-white/10 border-t-2 border-t-sky-400 bg-gradient-to-br from-sky-500/12 via-[#081E42]/95 to-[#06152E] p-4 backdrop-blur-md">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/20 text-sky-300">
                              <svg
                                viewBox="0 0 24 24"
                                className="h-5 w-5"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M10 17h4V5H2v12h3" />
                                <path d="M14 9h4l4 4v4h-3" />
                                <circle cx="7" cy="17" r="2" />
                                <circle cx="17" cy="17" r="2" />
                                <path d="M6 9v4M4 11h4" stroke="#E11D48" strokeWidth="2" />
                                <path d="M7 2v2M4 3l1 1.5M10 3L9 4.5" stroke="#38BDF8" />
                              </svg>
                            </div>
                            <div>
                              <div className="text-[10px] font-bold uppercase tracking-widest text-sky-300">
                                AMBULANCE UNIT
                              </div>
                              <div className="font-mono-telemetry text-sm font-bold text-white">
                                {amb ? amb.unit_id : "UNIT PENDING"}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <span className="rounded-full border border-sky-400/30 bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                              {tier}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[9px] font-semibold text-sky-200">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isDispatched
                                    ? "animate-ping bg-[#10B981]"
                                    : "animate-pulse bg-sky-400"
                                }`}
                              />
                              {isDispatched ? "EN ROUTE" : "STANDBY"}
                            </span>
                          </div>
                        </div>

                        {amb ? (
                          <div className="mt-3 space-y-1.5">
                            <p className="text-xs font-medium text-slate-200">
                              From {amb.base_name} ·{" "}
                              <span className="font-mono-telemetry text-sky-300">
                                {amb.pickup_distance_km} km · {amb.pickup_eta_mins} min pickup ETA
                              </span>
                            </p>
                            <p className="rounded-xl border border-white/10 bg-[#031024]/60 px-2.5 py-1.5 text-[11px] text-slate-300">
                              {tier === "ALS"
                                ? "Paramedic + EMT-A · Defib / O2 / Neuro-Trauma Kit"
                                : "EMT-A Crew · O2 / AED / Splint & Dressing Kit"}
                            </p>
                          </div>
                        ) : (
                          <p className="mt-3 text-xs text-slate-400">
                            Awaiting GPS coordinates to lock nearest stationed unit.
                          </p>
                        )}
                      </div>

                      {/* Direct Dispatcher-to-Driver Action Row */}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={dispatchingId === inc.id}
                          onClick={() => handleTransmitToDriver(inc)}
                          className="flex-1 rounded-full bg-sky-500 px-3 py-2 text-[11px] font-bold tracking-wide text-[#031024] transition hover:bg-sky-400 disabled:opacity-50"
                        >
                          {dispatchingId === inc.id
                            ? "TRANSMITTING..."
                            : isDispatched
                            ? "RE-TRANSMIT TO DRIVER MDT >>>"
                            : "TRANSMIT TO DRIVER MDT >>>"}
                        </button>
                        <button
                          type="button"
                          disabled={briefingId === inc.id}
                          onClick={() => handleVoiceBriefDriver(inc)}
                          className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/15 px-3 py-2 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          <Mic className="h-3.5 w-3.5" />
                          {briefingId === inc.id ? "Listening..." : "Voice Brief Driver"}
                        </button>
                      </div>
                    </div>

                    {/* B. TARGET TRAUMA HOSPITAL CARD (Emerald & Medical Cross Accent) */}
                    <div className="flex flex-col justify-between rounded-3xl border border-white/10 border-t-2 border-t-emerald-400 bg-gradient-to-br from-emerald-500/12 via-[#081E42]/95 to-[#06152E] p-4 backdrop-blur-md">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/20 text-emerald-300">
                              <svg
                                viewBox="0 0 24 24"
                                className="h-5 w-5"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M3 21h18" />
                                <path d="M5 21V7l7-4 7 4v14" />
                                <path d="M12 8v5M9.5 10.5h5" stroke="#10B981" strokeWidth="2.2" />
                                <path d="M9 21v-4h6v4" />
                              </svg>
                            </div>
                            <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">
                              TARGET TRAUMA FACILITY
                            </span>
                          </div>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${prov.tone}`}
                          >
                            {prov.label}
                          </span>
                        </div>

                        {inc.nearest_hospital ? (
                          <div className="mt-3 space-y-2">
                            <p className="text-[15px] font-bold leading-snug text-white break-words">
                              {inc.nearest_hospital}
                            </p>
                            <p className="font-mono-telemetry text-xs font-semibold text-emerald-300">
                              {inc.recommended_hospital?.distance_km ?? "?"} km ·{" "}
                              {inc.eta_minutes ?? "?"} min transfer ETA
                            </p>
                            <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px] font-medium">
                              <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-200">
                                ICU Beds: {inc.recommended_hospital?.icu_beds_available ?? 6}
                              </span>
                              <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-200">
                                24×7 CT Ready
                              </span>
                              <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-slate-200">
                                Trauma Bay Reserved
                              </span>
                              {isDispatched && (
                                <span className="rounded-full border border-emerald-400/30 bg-emerald-500/20 px-2.5 py-0.5 text-emerald-200">
                                  Pre-Alert Sent
                                </span>
                              )}
                            </div>
                            {inc.stabilization_hospital && (
                              <p className="text-[11px] text-amber-300">
                                Stabilization ER:{" "}
                                {inc.stabilization_hospital.shortName} (
                                {inc.stabilization_hospital.distance_km} km)
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="mt-3 text-xs text-slate-400">
                            Awaiting GPS coordinates to match receiving facility.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 3 Audit Action Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAuditOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#081E42]/90 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                    >
                      {auditOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      Why This Match?
                    </button>

                    {inc.recommended_hospital?.id && (
                      <button
                        type="button"
                        disabled={divertingId === inc.id}
                        onClick={() => handleSimulateDivert(inc)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/15 px-3.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        {divertingId === inc.id
                          ? "Re-routing..."
                          : "Simulate Hospital Divert"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setJsonOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#081E42]/90 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      View JSON Audit
                    </button>
                  </div>

                  {auditOpen && (
                    <div className="space-y-2 rounded-2xl border border-white/10 bg-[#081E42]/90 p-3 text-[11px] text-slate-200">
                      {inc.ambulance_audit && inc.ambulance_audit.length > 0 && (
                        <div>
                          <div className="font-semibold uppercase tracking-wider text-sky-300">
                            Ambulance Audit
                          </div>
                          <ul className="mt-1 space-y-1">
                            {inc.ambulance_audit.slice(0, 5).map((a, idx) => (
                              <li key={idx}>
                                <span
                                  className={
                                    a.decision === "SELECTED"
                                      ? "font-semibold text-[#10B981]"
                                      : "text-slate-400"
                                  }
                                >
                                  [{a.decision}]
                                </span>{" "}
                                {a.unit_id} ({a.distance_km} km) · {a.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {inc.hospital_audit && inc.hospital_audit.length > 0 && (
                        <div>
                          <div className="font-semibold uppercase tracking-wider text-emerald-300">
                            Hospital Audit
                          </div>
                          <ul className="mt-1 space-y-1">
                            {inc.hospital_audit.slice(0, 6).map((h, idx) => (
                              <li key={idx}>
                                <span
                                  className={
                                    h.decision === "SELECTED"
                                      ? "font-semibold text-[#10B981]"
                                      : "text-amber-300"
                                  }
                                >
                                  [{h.decision}]
                                </span>{" "}
                                {h.hospital_name} ({h.distance_km} km) · {h.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {jsonOpen && (
                    <pre className="font-mono-telemetry max-h-44 overflow-auto rounded-2xl border border-white/10 bg-[#031024] p-3 text-[10px] text-sky-200">
                      {JSON.stringify(inc, null, 2)}
                    </pre>
                  )}

                  {/* 5-Stage Horizontal Mission Timeline */}
                  <div className="rounded-2xl border border-white/10 bg-[#081E42]/80 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      {TIMELINE_STAGES.map((stage, idx) => {
                        const done = idx <= activeStageIndex;
                        return (
                          <div
                            key={stage}
                            className="flex flex-1 flex-col items-center text-center"
                          >
                            <div
                              className={`h-2.5 w-2.5 rounded-full ${
                                done
                                  ? "bg-[#10B981] shadow-[0_0_8px_#10B981]"
                                  : "bg-white/20"
                              }`}
                            />
                            <span
                              className={`mt-1.5 text-[10px] font-medium ${
                                done ? "text-white" : "text-slate-400"
                              }`}
                            >
                              {stage}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Full-Width Dispatch / Emerald ALS DISPATCHED ECG Bar */}
                  <button
                    type="button"
                    disabled={isDispatched || dispatchingId === inc.id}
                    onClick={() => handleDispatch(inc.id)}
                    className={`relative flex h-12 w-full items-center justify-between overflow-hidden rounded-full px-6 text-xs font-bold tracking-wider transition ${
                      isDispatched
                        ? "bg-[#10B981] text-white shadow-[0_0_24px_rgba(16,185,129,0.35)]"
                        : "bg-[#000000] text-white border border-white/15 hover:bg-neutral-900"
                    }`}
                  >
                    <span>
                      {isDispatched
                        ? `${tier} DISPATCHED${
                            amb?.pickup_eta_mins
                              ? ` · PICKUP ETA ${amb.pickup_eta_mins}M`
                              : ""
                          }`
                        : dispatchingId === inc.id
                        ? "DISPATCHING UNIT..."
                        : `DISPATCH ${tier} AMBULANCE >>>`}
                    </span>

                    {/* Subtle ECG Wave */}
                    <svg
                      viewBox="0 0 120 24"
                      className="h-5 w-28 opacity-80"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M0 12 H35 L42 4 L48 20 L54 7 L60 12 H120"
                        stroke="#FFFFFF"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </>
              );
            })()
          )}
        </section>

        {/* Far Right: Dark OpenStreetMap Route Map */}
        <main className="h-full flex-1">
          <DispatchMap selectedIncident={selectedIncident} />
        </main>
      </div>
    </div>
  );
}
