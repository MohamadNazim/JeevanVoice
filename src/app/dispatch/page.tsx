"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Activity,
  AlertTriangle,
  Ambulance,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  ExternalLink,
  MapPin,
  Mic,
  Play,
  Radio,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { DriverStatus, HospitalRecord, Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import { TN_VERIFIED_HOSPITALS } from "@/lib/hospitals";
import { getAmbulanceFleet } from "@/lib/ambulanceFleet";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";
import { TraumaAnatomyMap } from "@/components/TraumaAnatomyMap";
import { getSeverityStyle } from "@/components/severityTokens";

const DispatchMap = dynamic(() => import("@/components/DispatchMap"), {
  ssr: false,
  loading: () => (
    <div className="animate-shimmer flex h-full w-full items-center justify-center bg-surface-0 text-xs text-secondary">
      Loading Tamil Nadu Geospatial Map...
    </div>
  ),
});

function getFleetUnitPillStyle(status?: DriverStatus | null): {
  label: string;
  classes: string;
} {
  const s =
    status === "ACCEPTED"
      ? "EN_ROUTE"
      : status === "ARRIVED_SCENE"
      ? "ARRIVED_ON_SCENE"
      : status ?? "STANDBY";
  if (s === "HANDOVER_COMPLETE")
    return {
      label: "HANDOVER COMPLETE",
      classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    };
  if (s === "TRANSPORTING")
    return {
      label: "TRANSPORTING",
      classes: "border-purple-500/40 bg-purple-500/15 text-purple-300",
    };
  if (s === "ARRIVED_ON_SCENE")
    return {
      label: "ARRIVED ON SCENE",
      classes: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    };
  if (s === "EN_ROUTE")
    return {
      label: "EN ROUTE",
      classes: "border-sky-500/40 bg-sky-500/15 text-sky-300",
    };
  if (s === "DISPATCHED")
    return {
      label: "DISPATCHED",
      classes: "border-cyan-500/40 bg-cyan-500/15 text-cyan-300",
    };
  return {
    label: "STANDBY",
    classes: "border-slate-500/40 bg-slate-500/15 text-slate-300",
  };
}

function provenanceLabel(inc: Incident): { label: string; tone: string } {
  const src = inc.recommended_hospital?.capability_source;
  if (src === "verified_taei") {
    return {
      label: "TAEI Level-1 Verified",
      tone: "border-severity-green-border bg-severity-green-soft text-severity-green",
    };
  }
  if (src === "verified_registry") {
    return {
      label: "Verified Registry",
      tone: "border-info-border bg-info-soft text-info",
    };
  }
  return {
    label: "OSM Unverified",
    tone: "border-severity-amber-border bg-severity-amber-soft text-severity-amber",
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

function getStageIndex(inc: Incident): number {
  if (
    inc.driver_status === "HANDOVER_COMPLETE" ||
    inc.status === "RESOLVED"
  ) {
    return 4;
  }
  if (
    inc.driver_status === "ARRIVED_SCENE" ||
    inc.driver_status === "TRANSPORTING" ||
    inc.status === "EN_ROUTE"
  ) {
    return 3;
  }
  if (inc.status === "DISPATCHED") {
    return 2;
  }
  if (inc.assigned_ambulance) {
    return 1;
  }
  return 0;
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
  const [hospitals, setHospitals] = useState<HospitalRecord[]>(
    TN_VERIFIED_HOSPITALS
  );
  const [initialLoading, setInitialLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [witnessOpen, setWitnessOpen] = useState(false);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [briefingId, setBriefingId] = useState<string | null>(null);
  const [divertingId, setDivertingId] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);

  const loadHospitals = useCallback(async () => {
    try {
      const res = await fetch("/api/hospitals", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { hospitals?: HospitalRecord[] };
      if (data.hospitals && data.hospitals.length > 0) {
        setHospitals(data.hospitals);
      }
    } catch {
      // keep fallback TN_VERIFIED_HOSPITALS
    }
  }, []);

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
    } finally {
      setInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIncidents();
    loadHospitals();

    let ch: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      ch = new BroadcastChannel("jeevanvoice-sync");
      syncChannelRef.current = ch;
      ch.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (event.data?.type === "INCIDENT_UPDATED") {
          loadIncidents();
          loadHospitals();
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

    const timer = setInterval(() => {
      loadIncidents();
    }, 2000);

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
  }, [loadHospitals, loadIncidents]);

  const handleTransmitToDriver = async (
    inc: Incident,
    customBrief?: string,
    unitId?: string
  ) => {
    setDispatchingId(inc.id);
    const brief = customBrief?.trim() || buildDriverBrief(inc);
    try {
      const res = await fetch("/api/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: inc.id,
          action: "transmit",
          unit_id: unitId,
          driver_brief_text: brief,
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
      await loadHospitals();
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

  const handleSimulateIncident = async () => {
    if (process.env.NODE_ENV === "production" || simulating) return;
    setSimulating(true);
    try {
      const res = await fetch("/api/voice-turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caller_session_id: `sim-${Date.now().toString(36)}`,
          transcript:
            "Two-wheeler collision near Chengalpattu NH-45 toll plaza, one victim unconscious with head injury and bleeding",
          language: "en",
          modality: "text",
          latitude: 12.6939,
          longitude: 79.9757,
          accuracy: 15,
          location_name: "NH-45 Chengalpattu Toll",
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { incident?: Incident };
        await loadIncidents();
        if (data.incident) {
          syncChannelRef.current?.postMessage({
            type: "INCIDENT_UPDATED",
            incident: data.incident,
          });
        }
      }
    } finally {
      setSimulating(false);
    }
  };

  const selectedIncident =
    incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null;

  // Operational telemetry calculations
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

  // Fleet & Hospital readiness derived from existing fleet data + /api/hospitals + incidents
  const fleetSummary = useMemo(() => {
    const totalUnits = getAmbulanceFleet().length;
    const busyUnitIds = new Set<string>();
    let enRoute = 0;
    let atHospital = 0;

    for (const inc of incidents) {
      if (inc.status === "RESOLVED") continue;
      const uid = inc.assigned_ambulance?.unit_id ?? inc.ambulance_unit_id;
      if (uid) busyUnitIds.add(uid);

      if (inc.driver_status === "TRANSPORTING") {
        atHospital += 1;
      } else if (
        inc.status === "DISPATCHED" ||
        inc.status === "EN_ROUTE" ||
        inc.driver_status === "ACCEPTED" ||
        inc.driver_status === "ARRIVED_SCENE"
      ) {
        enRoute += 1;
      }
    }

    const available = Math.max(0, totalUnits - busyUnitIds.size);
    return { totalUnits, available, enRoute, atHospital };
  }, [incidents]);

  const hospitalReadiness = useMemo(() => {
    let available = 0;
    let busy = 0;
    let diversion = 0;
    let withIcu = 0;

    for (const h of hospitals) {
      if (h.er_status === "AVAILABLE") available += 1;
      else if (h.er_status === "LIMITED") busy += 1;
      else if (h.er_status === "DIVERT") diversion += 1;
      if (h.icu_beds_available > 0) withIcu += 1;
    }
    return {
      total: hospitals.length,
      available,
      busy,
      diversion,
      withIcu,
    };
  }, [hospitals]);

  const activeStageIndex = selectedIncident
    ? getStageIndex(selectedIncident)
    : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-surface-0 text-primary">
      {/* Header: Icon-only brand mark + 4 Stat Cards */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-1/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex shrink-0 items-center gap-2.5">
          <JeevanVoiceBrand iconSize={34} showWordmark={false} />
          <div>
            <div className="text-sm font-bold leading-tight text-primary">
              108 AI Co-Pilot
            </div>
            <div className="text-xs text-muted">
              Tamil Nadu Emergency Dispatch
            </div>
          </div>
        </div>

        {/* Four Stat Cards */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="flex items-center gap-3 rounded-xl border border-border-subtle border-l-2 border-l-info bg-surface-2 px-3 py-1.5">
            <div>
              <div className="font-mono-telemetry text-2xl font-bold leading-none text-primary">
                {activeCount}
              </div>
              <div className="mt-1 text-xs font-medium text-muted">Active</div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-border-subtle border-l-2 border-l-severity-green bg-surface-2 px-3 py-1.5">
            <div>
              <div className="font-mono-telemetry text-2xl font-bold leading-none text-severity-green">
                {dispatchedCount}
              </div>
              <div className="mt-1 text-xs font-medium text-muted">
                Dispatched
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-border-subtle border-l-2 border-l-severity-amber bg-surface-2 px-3 py-1.5">
            <div>
              <div className="font-mono-telemetry text-2xl font-bold leading-none text-severity-amber">
                {dedupCount}
              </div>
              <div className="mt-1 text-xs font-medium text-muted">Dedup</div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-border-subtle border-l-2 border-l-info bg-surface-2 px-3 py-1.5">
            <div>
              {initialLoading ? (
                <div className="animate-shimmer h-6 w-12 rounded bg-surface-1" />
              ) : (
                <div className="font-mono-telemetry text-2xl font-bold leading-none text-info">
                  {avgLatencyMs > 0 ? `${avgLatencyMs}ms` : "-"}
                </div>
              )}
              <div className="mt-1 text-xs font-medium text-muted">Latency</div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      {!selectedIncident ? (
        /* Standby Mode: Compact Standby Dashboard + Larger Central/Right Map */
        <div className="flex flex-1 flex-col overflow-hidden min-[900px]:flex-row">
          <aside className="flex w-full shrink-0 flex-col justify-between gap-4 overflow-y-auto border-b border-border-subtle bg-surface-1 p-4 min-[900px]:w-[360px] min-[900px]:border-r min-[900px]:border-b-0 xl:w-[400px]">
            {initialLoading ? (
              <div className="space-y-3">
                <div className="animate-shimmer h-28 rounded-2xl border border-border-subtle bg-surface-2" />
                <div className="animate-shimmer h-32 rounded-2xl border border-border-subtle bg-surface-2" />
                <div className="animate-shimmer h-24 rounded-2xl border border-border-subtle bg-surface-2" />
              </div>
            ) : (
              <div className="space-y-3">
                {/* Live Feed Listening Banner */}
                <div className="flex items-center gap-3 rounded-2xl border border-info-border bg-info-soft p-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-info-border bg-surface-2">
                    <Radio className="h-5 w-5 animate-pulse text-info" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-primary">
                      Cognu AI Standby Monitor
                    </div>
                    <p className="text-xs leading-snug text-secondary">
                      Incoming 108 voice &amp; text triage calls will appear
                      here in real time.
                    </p>
                  </div>
                </div>

                {/* Fleet Summary Card */}
                <section className="rounded-2xl border border-border-subtle bg-surface-2 p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-xs font-bold text-primary">
                      <Ambulance className="h-4 w-4 text-info" />
                      108 Fleet Readiness
                    </h2>
                    <span className="font-mono-telemetry text-xs font-semibold text-info">
                      {fleetSummary.totalUnits} Total
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-severity-green-border bg-severity-green-soft p-2.5 text-center">
                      <div className="font-mono-telemetry text-xl font-bold text-severity-green">
                        {fleetSummary.available}
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-secondary">
                        Available
                      </div>
                    </div>
                    <div className="rounded-xl border border-info-border bg-info-soft p-2.5 text-center">
                      <div className="font-mono-telemetry text-xl font-bold text-info">
                        {fleetSummary.enRoute}
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-secondary">
                        En Route
                      </div>
                    </div>
                    <div className="rounded-xl border border-severity-amber-border bg-severity-amber-soft p-2.5 text-center">
                      <div className="font-mono-telemetry text-xl font-bold text-severity-amber">
                        {fleetSummary.atHospital}
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-secondary">
                        At Hospital
                      </div>
                    </div>
                  </div>
                </section>

                {/* Hospital Readiness Card */}
                <section className="rounded-2xl border border-border-subtle bg-surface-2 p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-xs font-bold text-primary">
                      <Building2 className="h-4 w-4 text-severity-green" />
                      Tamil Nadu Trauma Network
                    </h2>
                    <span className="font-mono-telemetry text-xs font-semibold text-secondary">
                      {hospitalReadiness.total} Hospitals
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface-1 px-3 py-2">
                      <span className="text-xs text-secondary">Available</span>
                      <span className="font-mono-telemetry text-sm font-bold text-severity-green">
                        {hospitalReadiness.available}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface-1 px-3 py-2">
                      <span className="text-xs text-secondary">Busy</span>
                      <span className="font-mono-telemetry text-sm font-bold text-severity-amber">
                        {hospitalReadiness.busy}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface-1 px-3 py-2">
                      <span className="text-xs text-secondary">Diversion</span>
                      <span className="font-mono-telemetry text-sm font-bold text-severity-red">
                        {hospitalReadiness.diversion}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface-1 px-3 py-2">
                      <span className="text-xs text-secondary">With ICU</span>
                      <span className="font-mono-telemetry text-sm font-bold text-info">
                        {hospitalReadiness.withIcu}
                      </span>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {process.env.NODE_ENV !== "production" && (
              <button
                type="button"
                disabled={simulating}
                onClick={handleSimulateIncident}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-info-border bg-info-soft px-4 py-2.5 text-xs font-bold text-info transition hover:bg-info-solid hover:text-surface-0 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {simulating ? "Simulating 108 Call..." : "Simulate incident"}
              </button>
            )}
          </aside>

          <main className="min-h-[260px] flex-1">
            <DispatchMap selectedIncident={null} hospitals={hospitals} />
          </main>
        </div>
      ) : (
        /* Active Incident Mission Control: Left Incident Queue + Large Central Map + Right Detail Panel */
        <div className="flex flex-1 flex-col overflow-hidden min-[960px]:flex-row">
          {/* 1. Left Incident Queue Sidebar */}
          <aside
            aria-label="Incident queue"
            className="flex shrink-0 flex-row gap-2 overflow-x-auto border-b border-border-subtle bg-surface-1 p-3 min-[960px]:w-[240px] min-[960px]:flex-col min-[960px]:overflow-y-auto min-[960px]:overflow-x-hidden min-[960px]:border-r min-[960px]:border-b-0 xl:w-[270px]"
          >
            <div className="hidden items-center justify-between px-1 pb-1 min-[960px]:flex">
              <span className="text-xs font-bold text-secondary">
                Incident Queue ({incidents.length})
              </span>
              <Activity className="h-3.5 w-3.5 text-info" />
            </div>

            {incidents.map((inc, idx) => {
              const isSelected = selectedIncident.id === inc.id;
              const sev = getSeverityStyle(inc.severity);
              const reporters = inc.reporter_count ?? 1;
              const stageIdx = getStageIndex(inc);

              return (
                <button
                  key={inc.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedId(inc.id)}
                  className={`min-w-[230px] shrink-0 rounded-2xl border p-3 text-left transition min-[960px]:min-w-0 min-[960px]:w-full ${
                    isSelected
                      ? `border-info-border bg-surface-2 shadow-[0_0_20px_rgba(6,182,212,0.16)]`
                      : "border-border-subtle bg-surface-2/60 hover:border-border-strong hover:bg-surface-2"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs font-bold ${sev.softBg} ${sev.border} ${sev.text}`}
                    >
                      {inc.severity}
                    </span>
                    <span className="font-mono-telemetry text-xs font-semibold text-muted">
                      #{idx + 1} ·{" "}
                      {inc.ambulance_tier ?? (inc.als_required ? "ALS" : "BLS")}
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-1 text-sm font-semibold text-primary">
                    {inc.location_name || inc.ambulance_unit_id || "GPS Pending"}
                  </p>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-info" />
                      {reporters} {reporters === 1 ? "witness" : "witnesses"}
                    </span>
                    <span className="font-mono-telemetry inline-flex items-center gap-1 text-muted">
                      <Clock className="h-3 w-3" />
                      {inc.triage_latency_ms
                        ? `${inc.triage_latency_ms}ms`
                        : "-"}
                    </span>
                  </div>

                  {/* Compact Stage Progress Bar */}
                  <div
                    className="mt-2.5 flex items-center gap-1"
                    aria-label={`Stage: ${TIMELINE_STAGES[stageIdx]}`}
                  >
                    {TIMELINE_STAGES.map((stage, sIdx) => (
                      <span
                        key={stage}
                        title={stage}
                        className={`h-1.5 flex-1 rounded-full ${
                          sIdx < stageIdx
                            ? "bg-severity-green"
                            : sIdx === stageIdx
                            ? "bg-info"
                            : "bg-border-subtle"
                        }`}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </aside>

          {/* 2. Large Central Map */}
          <main className="min-h-[250px] flex-1 min-w-0 min-[960px]:min-h-0">
            <DispatchMap
              selectedIncident={selectedIncident}
              hospitals={hospitals}
            />
          </main>

          {/* 3. Right Incident Detail Panel */}
          <section
            aria-label="Incident details"
            className="flex w-full shrink-0 flex-col space-y-3 overflow-y-auto border-t border-border-subtle bg-surface-1 p-3.5 min-[960px]:w-[370px] min-[960px]:border-t-0 min-[960px]:border-l xl:w-[430px]"
          >
            {(() => {
              const inc = selectedIncident;
              const isDispatched =
                inc.status === "DISPATCHED" || inc.status === "EN_ROUTE";
              const tier =
                inc.ambulance_tier ?? (inc.als_required ? "ALS" : "BLS");
              const amb = inc.assigned_ambulance;
              const prov = provenanceLabel(inc);
              const sev = getSeverityStyle(inc.severity);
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
                  {/* Severity Alert Banner */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 ${sev.cardSurface}`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${sev.solidBg} ${sev.badgeText}`}
                      >
                        {inc.severity} · {tier}
                      </span>
                      <span className="text-xs font-bold text-primary">
                        {inc.severity === "RED"
                          ? "Critical Trauma Alert"
                          : "Active 108 Response"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-xs text-secondary">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-info" />
                        {inc.victim_count} victim
                        {inc.victim_count > 1 ? "s" : ""}
                      </span>
                      <span className="font-mono-telemetry text-xs text-secondary">
                        {inc.triage_latency_ms
                          ? `${inc.triage_latency_ms}ms`
                          : "-"}
                      </span>
                      {reporters > 1 && (
                        <button
                          type="button"
                          onClick={() => setWitnessOpen((v) => !v)}
                          className="rounded-full border border-severity-amber-border bg-severity-amber-soft px-2.5 py-0.5 text-xs font-semibold text-severity-amber"
                        >
                          {reporters} Witnesses
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Location Meta Line */}
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-2 px-3 py-2 text-xs text-secondary">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-info" />
                      <span className="truncate font-medium text-primary">
                        {inc.location_name || "Location pending"}
                      </span>
                    </span>
                    <span className="font-mono-telemetry shrink-0 text-xs text-muted">
                      {precisionText}
                    </span>
                  </div>

                  {escalations.length > 0 && (
                    <div className="flex items-center gap-2 rounded-2xl border border-severity-red-border bg-severity-red-soft px-3.5 py-2 text-xs text-primary">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-severity-red" />
                      <span>{escalations[escalations.length - 1]}</span>
                    </div>
                  )}

                  {witnessOpen && inc.witness_reports && (
                    <div className="space-y-1.5 rounded-2xl border border-border-subtle bg-surface-2 p-3 text-xs text-secondary">
                      {inc.witness_reports.map((w, idx) => (
                        <p key={idx}>
                          <strong className="text-info">
                            Witness #{idx + 1}:
                          </strong>{" "}
                          {w.summary}
                        </p>
                      ))}
                    </div>
                  )}

                  {/* 5-Stage Horizontal Mission Timeline (Completed / Current / Upcoming) */}
                  <div className="rounded-2xl border border-border-subtle bg-surface-2 px-3 py-3">
                    <div className="flex items-start justify-between gap-1">
                      {TIMELINE_STAGES.map((stage, idx) => {
                        const completed = idx < activeStageIndex;
                        const current = idx === activeStageIndex;
                        return (
                          <div
                            key={stage}
                            className="relative flex flex-1 flex-col items-center text-center"
                          >
                            {idx < TIMELINE_STAGES.length - 1 && (
                              <div
                                aria-hidden="true"
                                className={`absolute top-2.5 left-1/2 h-0.5 w-full ${
                                  completed
                                    ? "bg-severity-green"
                                    : "bg-border-subtle"
                                }`}
                              />
                            )}
                            <div
                              className={`relative z-10 flex h-5 w-5 items-center justify-center rounded-full border text-xs font-bold ${
                                completed
                                  ? "border-severity-green bg-severity-green text-surface-0"
                                  : current
                                  ? "border-info bg-info-soft text-info shadow-[0_0_10px_rgba(34,211,238,0.45)]"
                                  : "border-border-strong bg-surface-1 text-muted"
                              }`}
                            >
                              {completed ? (
                                <Check className="h-3 w-3 stroke-[3]" />
                              ) : (
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    current ? "bg-info" : "bg-muted"
                                  }`}
                                />
                              )}
                            </div>
                            <span
                              className={`mt-1.5 text-xs leading-tight ${
                                completed
                                  ? "font-semibold text-severity-green"
                                  : current
                                  ? "font-bold text-info"
                                  : "font-medium text-muted"
                              }`}
                            >
                              {stage}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    {(inc.unit_audit_log?.length ?? 0) > 0 && (
                      <div className="mt-2.5 border-t border-border-subtle pt-2">
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-info">
                          Unit Activity Log
                        </div>
                        <div className="space-y-0.5">
                          {[...inc.unit_audit_log!]
                            .slice(-4)
                            .reverse()
                            .map((entry, eIdx) => (
                              <div
                                key={`${eIdx}-${entry.slice(0, 24)}`}
                                className="truncate text-[11px] text-secondary"
                              >
                                {entry}
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cognitive Triage Summary + Anatomy + AI Recommendation */}
                  <div className="space-y-3 rounded-2xl border border-border-subtle bg-surface-2 p-3.5">
                    <div>
                      <div className="text-xs font-semibold text-info">
                        Live Speech Transcription
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-primary">
                        &ldquo;{inc.transcript}&rdquo;
                      </p>
                      {inc.injuries.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {inc.injuries.map((inj, idx) => (
                            <span
                              key={idx}
                              className="rounded-full border border-border-subtle bg-surface-1 px-2.5 py-0.5 text-xs font-medium text-secondary"
                            >
                              {inj}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TraumaAnatomyMap
                        flags={inc.clinical_flags}
                        injuries={inc.injuries}
                      />

                      <div className="flex flex-col justify-between rounded-2xl border border-info-border bg-surface-1 p-3">
                        <div>
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-info">
                            <Sparkles className="h-3.5 w-3.5" />
                            Cognu AI Match
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                            {inc.hospital_match_reason || inc.spoken_response}
                          </p>
                        </div>
                        {inc.required_capabilities &&
                          inc.required_capabilities.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {inc.required_capabilities
                                .slice(0, 4)
                                .map((cap) => (
                                  <span
                                    key={cap}
                                    className="font-mono-telemetry rounded-md border border-info-border bg-info-soft px-1.5 py-0.5 text-xs text-info"
                                  >
                                    {cap}
                                  </span>
                                ))}
                            </div>
                          )}
                      </div>
                    </div>
                  </div>

                  {/* Ambulance Dispatch Card */}
                  <div className="rounded-2xl border border-border-subtle border-t-2 border-t-info bg-surface-2 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-info-border bg-info-soft text-info">
                          <Ambulance className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-info">
                            Ambulance Unit
                          </div>
                          <div className="font-mono-telemetry text-sm font-bold text-primary">
                            {amb ? amb.unit_id : "UNIT PENDING"}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(inc.assigned_units?.length ?? 0) > 1 && (
                          <span className="font-mono-telemetry rounded-full border border-emergency-border bg-emergency-soft px-2 py-0.5 text-[11px] font-bold text-severity-red">
                            MCI · {inc.assigned_units!.length} UNITS DISPATCHED
                          </span>
                        )}
                        <span className="font-mono-telemetry rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-xs font-bold text-info">
                          {tier}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${
                            isDispatched
                              ? "border-severity-green-border bg-severity-green-soft text-severity-green"
                              : "border-border-subtle bg-surface-1 text-secondary"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isDispatched
                                ? "animate-ping bg-severity-green"
                                : "animate-pulse bg-info"
                            }`}
                          />
                          {isDispatched ? "EN ROUTE" : "STANDBY"}
                        </span>
                      </div>
                    </div>

                    {amb ? (
                      <div className="mt-2.5 space-y-1.5">
                        <p className="text-xs font-medium text-secondary">
                          From {amb.base_name} ·{" "}
                          <span className="font-mono-telemetry text-info">
                            {amb.pickup_distance_km} km · {amb.pickup_eta_mins}{" "}
                            min ETA
                          </span>
                        </p>
                        <p className="rounded-xl border border-border-subtle bg-surface-1 px-2.5 py-1.5 text-xs text-secondary">
                          {tier === "ALS"
                            ? "Paramedic + EMT-A · Defib / O2 / Neuro-Trauma Kit"
                            : "EMT-A Crew · O2 / AED / Splint & Dressing Kit"}
                        </p>
                        {(inc.assigned_units?.length ?? 0) >= 1 && (
                          <div className="mt-2 space-y-1.5 rounded-xl border border-border-subtle bg-surface-1 p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-info">
                                Per-Unit Fleet Tracker ({inc.assigned_units!.length}{" "}
                                {inc.assigned_units!.length > 1 ? "Units" : "Unit"})
                              </div>
                              {inc.status_summary && (
                                <span className="font-mono-telemetry rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-[10px] font-semibold text-info">
                                  {inc.status_summary}
                                </span>
                              )}
                            </div>
                            <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto pr-0.5">
                              {inc.assigned_units!.map((u, uIdx) => {
                                const pill = getFleetUnitPillStyle(u.driver_status);
                                const isStandby =
                                  !u.driver_status || u.driver_status === "STANDBY";
                                return (
                                  <div
                                    key={u.unit_id}
                                    className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-border-subtle bg-surface-2/80 px-2 py-1.5 text-[11px]"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-mono-telemetry font-bold text-primary">
                                          #{uIdx + 1} {u.unit_id} ({u.tier})
                                        </span>
                                        <span
                                          className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${pill.classes}`}
                                        >
                                          {pill.label}
                                        </span>
                                      </div>
                                      <div className="font-mono-telemetry truncate text-[10px] text-secondary">
                                        {u.pickup_eta_mins}m pickup
                                        {u.assigned_hospital_name
                                          ? ` → ${u.assigned_hospital_name}`
                                          : ""}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      {isStandby && (
                                        <button
                                          type="button"
                                          disabled={dispatchingId === inc.id}
                                          onClick={() =>
                                            handleTransmitToDriver(
                                              inc,
                                              undefined,
                                              u.unit_id
                                            )
                                          }
                                          className="rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-[10px] font-bold text-info transition hover:bg-info-solid hover:text-surface-0 disabled:opacity-50"
                                        >
                                          Transmit
                                        </button>
                                      )}
                                      <a
                                        href={`/driver?unit=${encodeURIComponent(u.unit_id)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 rounded-full border border-border-subtle bg-surface-1 px-2 py-0.5 text-[10px] font-semibold text-primary transition hover:border-info-border hover:text-info"
                                      >
                                        Open MDT
                                        <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-muted">
                        Awaiting GPS coordinates to lock nearest stationed unit.
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={dispatchingId === inc.id}
                        onClick={() => handleTransmitToDriver(inc)}
                        className="min-h-[40px] flex-1 rounded-full bg-info-solid px-3 py-2 text-xs font-bold text-surface-0 transition hover:brightness-110 disabled:opacity-50"
                      >
                        {dispatchingId === inc.id
                          ? "TRANSMITTING..."
                          : (inc.assigned_units?.length ?? 0) > 1
                          ? isDispatched
                            ? "RE-TRANSMIT ALL UNITS >>>"
                            : "TRANSMIT ALL UNITS >>>"
                          : isDispatched
                          ? "RE-TRANSMIT TO DRIVER MDT >>>"
                          : "TRANSMIT TO DRIVER MDT >>>"}
                      </button>
                      <button
                        type="button"
                        disabled={briefingId === inc.id}
                        onClick={() => handleVoiceBriefDriver(inc)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-info-border bg-info-soft px-3 py-2 text-xs font-semibold text-info transition hover:bg-info-solid hover:text-surface-0 disabled:opacity-50"
                      >
                        <Mic className="h-3.5 w-3.5" />
                        {briefingId === inc.id
                          ? "Listening..."
                          : "Voice Brief"}
                      </button>
                    </div>
                  </div>

                  {/* Target Trauma Hospital Card */}
                  <div className="rounded-2xl border border-border-subtle border-t-2 border-t-severity-green bg-surface-2 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-severity-green" />
                        <span className="text-xs font-semibold text-severity-green">
                          Target Trauma Facility
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${prov.tone}`}
                      >
                        {prov.label}
                      </span>
                    </div>

                    {inc.nearest_hospital ? (
                      <div className="mt-2.5 space-y-2">
                        <p className="text-sm font-bold leading-snug text-primary break-words">
                          {inc.nearest_hospital}
                        </p>
                        <p className="font-mono-telemetry text-xs font-semibold text-severity-green">
                          {inc.recommended_hospital?.distance_km ?? "?"} km ·{" "}
                          {inc.eta_minutes ?? "?"} min transfer ETA
                        </p>
                        <div className="flex flex-wrap gap-1.5 text-xs font-medium">
                          <span className="rounded-full border border-severity-green-border bg-severity-green-soft px-2.5 py-0.5 text-severity-green">
                            ICU Beds:{" "}
                            {inc.recommended_hospital?.icu_beds_available ?? 6}
                          </span>
                          <span className="rounded-full border border-border-subtle bg-surface-1 px-2.5 py-0.5 text-secondary">
                            24×7 CT Ready
                          </span>
                          {isDispatched && (
                            <span className="rounded-full border border-severity-green-border bg-severity-green-soft px-2.5 py-0.5 text-severity-green">
                              Pre-Alert Sent
                            </span>
                          )}
                        </div>
                        {inc.stabilization_hospital && (
                          <p className="text-xs text-severity-amber">
                            Stabilization ER:{" "}
                            {inc.stabilization_hospital.shortName} (
                            {inc.stabilization_hospital.distance_km} km)
                          </p>
                        )}
                        {(inc.target_hospitals?.length ?? 0) > 1 && (
                          <div className="rounded-xl border border-severity-green-border bg-severity-green-soft/40 p-2 text-[11px] text-secondary">
                            <span className="font-bold text-severity-green">
                              MCI Split ({inc.target_hospitals!.length} Hospitals):{" "}
                            </span>
                            {inc.target_hospitals!
                              .map((h) => `${h.shortName} (${h.eta_minutes}m)`)
                              .join(" · ")}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-muted">
                        Awaiting GPS coordinates to match receiving facility.
                      </p>
                    )}
                  </div>

                  {/* 3 Audit Action Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAuditOpen((v) => !v)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border-subtle bg-surface-2 px-3 py-1.5 text-xs font-medium text-secondary transition hover:border-border-strong hover:text-primary"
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
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-severity-amber-border bg-severity-amber-soft px-3 py-1.5 text-xs font-medium text-severity-amber transition hover:brightness-110 disabled:opacity-50"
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
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border-subtle bg-surface-2 px-3 py-1.5 text-xs font-medium text-secondary transition hover:border-border-strong hover:text-primary"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      View JSON Audit
                    </button>
                  </div>

                  {auditOpen && (
                    <div className="space-y-2 rounded-2xl border border-border-subtle bg-surface-2 p-3 text-xs text-secondary">
                      {inc.ambulance_audit &&
                        inc.ambulance_audit.length > 0 && (
                          <div>
                            <div className="font-semibold text-info">
                              Ambulance Audit
                            </div>
                            <ul className="mt-1 space-y-1">
                              {inc.ambulance_audit.slice(0, 5).map((a, idx) => (
                                <li key={idx}>
                                  <span
                                    className={
                                      a.decision === "SELECTED"
                                        ? "font-semibold text-severity-green"
                                        : "text-muted"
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
                          <div className="font-semibold text-severity-green">
                            Hospital Audit
                          </div>
                          <ul className="mt-1 space-y-1">
                            {inc.hospital_audit.slice(0, 6).map((h, idx) => (
                              <li key={idx}>
                                <span
                                  className={
                                    h.decision === "SELECTED"
                                      ? "font-semibold text-severity-green"
                                      : "text-severity-amber"
                                  }
                                >
                                  [{h.decision}]
                                </span>{" "}
                                {h.hospital_name} ({h.distance_km} km) ·{" "}
                                {h.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {jsonOpen && (
                    <pre className="font-mono-telemetry max-h-44 overflow-auto rounded-2xl border border-border-subtle bg-surface-0 p-3 text-xs text-info">
                      {JSON.stringify(inc, null, 2)}
                    </pre>
                  )}

                  {/* Full-Width Primary Dispatch Action */}
                  <button
                    type="button"
                    disabled={isDispatched || dispatchingId === inc.id}
                    onClick={() => handleDispatch(inc.id)}
                    className={`relative flex min-h-[48px] w-full items-center justify-between overflow-hidden rounded-full px-5 text-xs font-bold tracking-wide transition ${
                      isDispatched
                        ? "bg-severity-green text-surface-0 shadow-[0_0_20px_rgba(34,197,94,0.35)]"
                        : "bg-gradient-to-r from-[#EF4444] to-[#EA580C] text-white shadow-[0_8px_24px_rgba(239,68,68,0.32)] hover:brightness-110"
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

                    <svg
                      viewBox="0 0 120 24"
                      className="h-5 w-24 opacity-85"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M0 12 H35 L42 4 L48 20 L54 7 L60 12 H120"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </>
              );
            })()}
          </section>
        </div>
      )}
    </div>
  );
}
