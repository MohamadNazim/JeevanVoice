"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Code2, MapPin, Users } from "lucide-react";
import { Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";

const DispatchMap = dynamic(() => import("@/components/DispatchMap"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[#041A3B] text-xs text-[#CBD5E1]">
      Loading NH-45 Trauma Map...
    </div>
  ),
});

export default function DispatchPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jsonOpenId, setJsonOpenId] = useState<string | null>(null);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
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

    // Instant <100ms sync via BroadcastChannel across /live iframes & tabs
    let ch: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      ch = new BroadcastChannel("jeevanvoice-sync");
      syncChannelRef.current = ch;
      ch.onmessage = (
        event: MessageEvent<{ type?: string; incident?: Incident }>
      ) => {
        if (event.data?.type === "INCIDENT_UPDATED") {
          loadIncidents();
        }
      };
    }

    // Supabase Realtime subscription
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

    // Lightweight 2-second polling fallback so queue and map never freeze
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

  const handleDispatch = async (id: string) => {
    setDispatchingId(id);
    try {
      const res = await fetch("/api/incidents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: "DISPATCHED" }),
      });
      if (res.ok) {
        const data = (await res.json()) as { incident: Incident };
        setIncidents((prev) =>
          prev.map((item) => (item.id === id ? data.incident : item))
        );
        syncChannelRef.current?.postMessage({
          type: "INCIDENT_UPDATED",
          incident: data.incident,
        });
      }
    } finally {
      setDispatchingId(null);
    }
  };

  const selectedIncident =
    incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#041A3B] text-white">
      {/* Left Column: 380px Incident Queue */}
      <aside className="flex h-full w-[380px] shrink-0 flex-col border-r border-white/[0.08] bg-[#041A3B]">
        <header className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#041A3B]">
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5 fill-current"
                aria-hidden="true"
              >
                <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3z" />
              </svg>
            </div>
            <h1 className="text-sm font-semibold tracking-tight">
              JeevanVoice · 108 Dispatch
            </h1>
          </div>
          <span className="font-mono-telemetry text-xs text-[#CBD5E1]">
            {incidents.length} LIVE
          </span>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {incidents.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-center text-xs text-[#CBD5E1]">
              Waiting for incoming 108 SOS triage...
            </div>
          ) : (
            incidents.map((inc) => {
              const isSelected = selectedIncident?.id === inc.id;
              const isDispatched = inc.status === "DISPATCHED";
              return (
                <div
                  key={inc.id}
                  onClick={() => setSelectedId(inc.id)}
                  className={`cursor-pointer rounded-3xl bg-white p-4 text-[#041A3B] shadow-lg transition ${
                    isSelected ? "ring-2 ring-white/80" : "opacity-95 hover:opacity-100"
                  }`}
                >
                  {/* Top Row: Severity + ALS + Victims */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold text-white ${
                          inc.severity === "RED"
                            ? "bg-[#DC2626]"
                            : inc.severity === "AMBER"
                            ? "bg-amber-500"
                            : "bg-[#10B981]"
                        }`}
                      >
                        {inc.severity}
                      </span>
                      {inc.als_required && (
                        <span className="rounded-full bg-[#041A3B] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                          ALS
                        </span>
                      )}
                    </div>
                    <span className="flex items-center gap-1 text-xs font-medium text-slate-600">
                      <Users className="h-3.5 w-3.5" />
                      {inc.victim_count}
                    </span>
                  </div>

                  {/* Injuries */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {inc.injuries.map((inj, idx) => (
                      <span
                        key={idx}
                        className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-[#041A3B]"
                      >
                        {inj}
                      </span>
                    ))}
                  </div>

                  {/* Human-readable Location + GPS + View JSON toggle */}
                  <div className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-[#041A3B]">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="truncate">
                      {inc.location_name
                        ? inc.location_name
                        : inc.latitude !== null
                        ? "Resolving street address..."
                        : "Location pending"}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-mono-telemetry">
                      {inc.latitude !== null && inc.longitude !== null
                        ? `${inc.latitude.toFixed(4)}, ${inc.longitude.toFixed(4)}`
                        : "Awaiting GPS pin"}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setJsonOpenId(jsonOpenId === inc.id ? null : inc.id);
                      }}
                      className="flex items-center gap-1 font-medium text-slate-600 hover:text-[#041A3B]"
                    >
                      <Code2 className="h-3 w-3" />
                      View JSON
                    </button>
                  </div>

                  {jsonOpenId === inc.id && (
                    <pre className="font-mono-telemetry mt-2 max-h-36 overflow-auto rounded-2xl bg-slate-100 p-2.5 text-[10px] text-slate-700">
                      {JSON.stringify(inc, null, 2)}
                    </pre>
                  )}

                  {/* Dispatch Button */}
                  <button
                    type="button"
                    disabled={isDispatched || dispatchingId === inc.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDispatch(inc.id);
                    }}
                    className={`mt-3.5 flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold transition ${
                      isDispatched
                        ? "bg-[#10B981] text-white"
                        : "bg-[#000000] text-white hover:bg-neutral-900"
                    }`}
                  >
                    {isDispatched
                      ? `ALS DISPATCHED${
                          inc.eta_minutes ? ` · ETA ${inc.eta_minutes}m` : ""
                        }`
                      : dispatchingId === inc.id
                      ? "DISPATCHING..."
                      : "DISPATCH ALS AMBULANCE >>>"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Column: Full-bleed Leaflet Map */}
      <main className="h-full flex-1">
        <DispatchMap selectedIncident={selectedIncident} />
      </main>
    </div>
  );
}
