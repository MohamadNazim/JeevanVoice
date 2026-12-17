"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Incident } from "@/types/incident";

type ViewMode = "split" | "bystander" | "dispatch";

export default function LiveOverviewPage() {
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [incidents, setIncidents] = useState<Incident[]>([]);

  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch("/api/incidents", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { incidents: Incident[] };
      setIncidents(data.incidents);
    } catch {
      // ignore telemetry poll error
    }
  }, []);

  useEffect(() => {
    fetchTelemetry();

    let ch: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      ch = new BroadcastChannel("jeevanvoice-sync");
      ch.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (event.data?.type === "INCIDENT_UPDATED") {
          fetchTelemetry();
        }
      };
    }

    const timer = setInterval(fetchTelemetry, 2500);
    return () => {
      clearInterval(timer);
      if (ch) ch.close();
    };
  }, [fetchTelemetry]);

  const activeIncidents = incidents.filter((i) => i.status !== "RESOLVED").length;
  const duplicateCallsLinked = incidents.reduce(
    (sum, i) => sum + Math.max(0, (i.reporter_count ?? 1) - 1),
    0
  );
  const unitsDispatched = incidents.filter(
    (i) => i.status === "DISPATCHED"
  ).length;
  const latencies = incidents
    .map((i) => i.triage_latency_ms)
    .filter((v): v is number => typeof v === "number" && v > 0);
  const avgTurnLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#041A3B] text-white">
      {/* Production System Telemetry Header */}
      <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#041A3B] px-6 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#041A3B]">
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5 fill-current"
              aria-hidden="true"
            >
              <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3z" />
            </svg>
          </div>
          <span className="text-sm font-semibold tracking-tight text-white">
            JeevanVoice · Live Operations
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] font-medium text-[#10B981]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#10B981]" />
            ONLINE
          </span>
        </div>

        <div className="flex items-center gap-5">
          {/* Live Telemetry Counters */}
          <div className="hidden items-center gap-4 text-xs lg:flex">
            <div className="flex items-center gap-1.5">
              <span className="text-[#CBD5E1]">Active Incidents</span>
              <span className="font-mono-telemetry font-semibold text-white">
                {activeIncidents}
              </span>
            </div>
            <div className="h-3.5 w-px bg-white/10" />
            <div className="flex items-center gap-1.5">
              <span className="text-[#CBD5E1]">Duplicate Calls Linked</span>
              <span className="font-mono-telemetry font-semibold text-amber-300">
                {duplicateCallsLinked}
              </span>
            </div>
            <div className="h-3.5 w-px bg-white/10" />
            <div className="flex items-center gap-1.5">
              <span className="text-[#CBD5E1]">Units Dispatched</span>
              <span className="font-mono-telemetry font-semibold text-[#10B981]">
                {unitsDispatched}
              </span>
            </div>
            <div className="h-3.5 w-px bg-white/10" />
            <div className="flex items-center gap-1.5">
              <span className="text-[#CBD5E1]">Avg Turn Latency</span>
              <span className="font-mono-telemetry font-semibold text-white">
                {avgTurnLatencyMs > 0 ? `${avgTurnLatencyMs} ms` : "—"}
              </span>
            </div>
          </div>

          {/* Clean View Switcher */}
          <div className="inline-flex rounded-full bg-white/[0.08] p-0.5 text-xs">
            {(
              [
                { id: "split", label: "Split View" },
                { id: "bystander", label: "Bystander" },
                { id: "dispatch", label: "108 Dispatch" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`rounded-full px-3.5 py-1 font-medium transition ${
                  viewMode === tab.id
                    ? "bg-white text-[#041A3B]"
                    : "text-[#CBD5E1] hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Studio Viewport */}
      <main className="flex flex-1 items-center justify-center gap-6 overflow-hidden bg-[#F1F5F9] p-5">
        {(viewMode === "split" || viewMode === "bystander") && (
          <div className="flex h-full max-h-[780px] w-[375px] shrink-0 flex-col overflow-hidden rounded-[44px] border-[10px] border-white bg-[#041A3B] shadow-2xl">
            <iframe
              src="/bystander"
              title="JeevanVoice Bystander App"
              className="h-full w-full border-0"
            />
          </div>
        )}

        {(viewMode === "split" || viewMode === "dispatch") && (
          <div className="flex h-full max-h-[780px] flex-1 flex-col overflow-hidden rounded-3xl border-[6px] border-white bg-[#041A3B] shadow-2xl">
            <iframe
              src="/dispatch"
              title="JeevanVoice 108 Dispatch Console"
              className="h-full w-full border-0"
            />
          </div>
        )}
      </main>
    </div>
  );
}
