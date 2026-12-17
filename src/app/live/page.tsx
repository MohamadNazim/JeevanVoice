"use client";

import React, { useState } from "react";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";

type ViewMode = "split" | "bystander" | "dispatch" | "driver";

export default function LiveOverviewPage() {
  const [viewMode, setViewMode] = useState<ViewMode>("split");

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#031024] text-white">
      {/* Top Header Bar: 48px Logo + 22px Wordmark + 108 AI COMMAND + COGNU MEDICAL AI + ONLINE + View Switcher */}
      <header className="flex items-center justify-between border-b border-white/10 bg-[#041A3B]/90 px-6 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-4">
          <JeevanVoiceBrand iconSize={48} wordmarkSize={22} />

          <div className="hidden h-6 w-px bg-white/15 md:block" />

          <span className="hidden text-xs font-bold tracking-[0.18em] text-slate-200 md:inline-block">
            108 AI COMMAND
          </span>

          <span className="hidden rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-semibold tracking-widest text-sky-200 backdrop-blur-md lg:inline-block">
            COGNU MEDICAL AI
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-[#10B981]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#10B981] shadow-[0_0_8px_#10B981]" />
            ONLINE
          </span>
        </div>

        {/* Right-aligned View Switcher */}
        <div className="inline-flex rounded-full border border-white/10 bg-[#081E42]/90 p-1 text-xs">
          {(
            [
              { id: "split", label: "Split View" },
              { id: "bystander", label: "Bystander" },
              { id: "dispatch", label: "108 Dispatch" },
              { id: "driver", label: "Driver MDT" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`rounded-full px-3.5 py-1.5 font-medium transition ${
                viewMode === tab.id
                  ? "bg-white text-[#041A3B]"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      {/* Obsidian Studio Viewport */}
      <main className="flex flex-1 items-center justify-center gap-5 overflow-hidden bg-[#031024] p-4">
        {(viewMode === "split" || viewMode === "bystander") && (
          <div className="flex h-full max-h-[820px] w-[375px] shrink-0 flex-col overflow-hidden rounded-[42px] border border-white/15 bg-[#041A3B] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
            <iframe
              src="/bystander"
              title="JeevanVoice Bystander App"
              className="h-full w-full border-0"
            />
          </div>
        )}

        {(viewMode === "split" || viewMode === "dispatch") && (
          <div className="flex h-full max-h-[820px] flex-1 flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#031024] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
            <iframe
              src="/dispatch"
              title="JeevanVoice 108 Dispatch Console"
              className="h-full w-full border-0"
            />
          </div>
        )}

        {viewMode === "driver" && (
          <div className="flex h-full max-h-[820px] flex-1 flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#031024] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
            <iframe
              src="/driver"
              title="JeevanVoice 108 Driver MDT"
              className="h-full w-full border-0"
            />
          </div>
        )}
      </main>
    </div>
  );
}
