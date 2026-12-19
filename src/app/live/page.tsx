"use client";

import React, { useState } from "react";
import { Columns2 } from "lucide-react";
import { JeevanVoiceBrand } from "@/components/JeevanVoiceBrand";

type ViewMode = "bystander" | "dispatch" | "driver" | "split";

export default function LiveOverviewPage() {
  const [viewMode, setViewMode] = useState<ViewMode>("bystander");

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-surface-0 text-primary">
      {/* Top Command Bar — Only place with full JeevanVoice wordmark lockup */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-1/95 px-4 py-2.5 backdrop-blur-md sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
          <JeevanVoiceBrand
            iconSize={54}
            iconClassName="h-10 w-10 sm:h-[52px] sm:w-[52px] lg:h-[54px] lg:w-[54px]"
            wordmarkClassName="text-[22px] sm:text-[26px] lg:text-[30px] xl:text-[32px]"
            showWordmark
          />

          <div className="hidden h-7 w-px bg-border-subtle md:block" />

          <span className="hidden whitespace-nowrap text-[13px] font-semibold tracking-[0.09em] text-primary/90 md:inline-block lg:text-sm">
            108 AI COMMAND
          </span>

          <span className="hidden whitespace-nowrap rounded-full border border-info-border bg-info-soft px-3 py-1 text-xs font-semibold text-info xl:inline-block">
            Cognu™ Medical AI
          </span>

          <span className="inline-flex items-center gap-2 rounded-full border border-severity-green-border bg-severity-green-soft px-3 py-1 text-xs font-semibold text-severity-green">
            <span className="h-2 w-2 animate-pulse rounded-full bg-severity-green shadow-[0_0_8px_#22C55E]" />
            ONLINE
          </span>
        </div>

        {/* Right-aligned Chronological View Switcher + Split Demo */}
        <div className="flex items-center gap-2.5">
          <nav
            aria-label="Workspace view switcher"
            className="inline-flex rounded-full border border-border-subtle bg-surface-2 p-1 text-xs"
          >
            {(
              [
                { id: "bystander", label: "Bystander" },
                { id: "dispatch", label: "108 Dispatch" },
                { id: "driver", label: "Driver MDT" },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setViewMode(tab.id)}
                  className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-info-solid text-surface-0 shadow-[0_0_16px_rgba(6,182,212,0.35)]"
                      : "text-secondary hover:text-primary"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Subtle hairline divider + Split Demo pill (desktop >= 1024px only) */}
          <div className="hidden h-6 w-px bg-border-subtle lg:block" />
          <button
            type="button"
            aria-pressed={viewMode === "split"}
            onClick={() =>
              setViewMode((prev) => (prev === "split" ? "bystander" : "split"))
            }
            className={`hidden min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition lg:inline-flex ${
              viewMode === "split"
                ? "border-info-border bg-info-solid text-surface-0 shadow-[0_0_16px_rgba(6,182,212,0.35)]"
                : "border-border-subtle bg-surface-2 text-secondary hover:text-primary"
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            Split Demo
          </button>
        </div>
      </header>

      {/* Mission Control Viewport */}
      <main className="flex flex-1 items-center justify-center gap-4 overflow-hidden bg-surface-0 p-3 xl:p-4">
        {(viewMode === "split" || viewMode === "bystander") && (
          <div
            className={`flex h-full max-h-[840px] shrink-0 flex-col overflow-hidden rounded-[38px] border border-border-strong bg-surface-1 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ${
              viewMode === "bystander"
                ? "w-full max-w-[420px]"
                : "w-[355px] xl:w-[380px]"
            }`}
          >
            <iframe
              src="/bystander"
              title="JeevanVoice Bystander App"
              className="h-full w-full border-0"
            />
          </div>
        )}

        {(viewMode === "split" || viewMode === "dispatch") && (
          <div
            className={`h-full max-h-[840px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface-1 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ${
              viewMode === "split" ? "hidden lg:flex" : "flex"
            }`}
          >
            <iframe
              src="/dispatch"
              title="JeevanVoice 108 Dispatch Console"
              className="h-full w-full border-0"
            />
          </div>
        )}

        {viewMode === "driver" && (
          <div className="flex h-full max-h-[840px] min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface-1 shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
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
