"use client";

import React from "react";
import { ClinicalFlags } from "@/types/incident";

interface TraumaAnatomyMapProps {
  flags?: Partial<ClinicalFlags>;
  injuries?: string[];
}

export function TraumaAnatomyMap({ flags, injuries = [] }: TraumaAnatomyMapProps) {
  const joined = injuries.join(" ").toLowerCase();

  const headActive = Boolean(
    flags?.head_injury ||
      flags?.unconscious ||
      /head|brain|ear|nose|unconscious/.test(joined)
  );
  const chestActive = Boolean(
    flags?.chest_trauma ||
      flags?.breathing_issue ||
      /chest|rib|breath|cardiac/.test(joined)
  );
  const spineActive = Boolean(
    flags?.spine_risk || /spine|neck|back/.test(joined)
  );
  const vascularActive = Boolean(
    flags?.severe_bleeding ||
      flags?.burns ||
      /bleed|hemorrhage|limb|arm|leg|wrist|fracture|burn/.test(joined)
  );

  return (
    <div className="relative flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#031024]/70 p-2">
      <svg
        viewBox="0 0 120 200"
        className="h-36 w-24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Trauma Anatomy Wireframe"
      >
        {/* Subtle medical grid */}
        <line x1="60" y1="8" x2="60" y2="192" stroke="#38BDF8" strokeOpacity="0.14" strokeDasharray="2 3" />
        <line x1="20" y1="68" x2="100" y2="68" stroke="#38BDF8" strokeOpacity="0.14" strokeDasharray="2 3" />

        {/* Head */}
        <circle
          cx="60"
          cy="26"
          r="13"
          stroke={headActive ? "#E11D48" : "#7DD3FC"}
          strokeWidth="1.6"
          strokeOpacity={headActive ? 1 : 0.6}
        />
        {/* Neck / Spine */}
        <line
          x1="60"
          y1="39"
          x2="60"
          y2="104"
          stroke={spineActive ? "#E11D48" : "#7DD3FC"}
          strokeWidth={spineActive ? "2.4" : "1.2"}
          strokeOpacity={spineActive ? 1 : 0.5}
          strokeDasharray="3 2"
        />
        {/* Torso */}
        <path
          d="M38 52 C38 45, 82 45, 82 52 L77 106 C76 112, 44 112, 43 106 Z"
          stroke={chestActive ? "#E11D48" : "#7DD3FC"}
          strokeWidth="1.5"
          strokeOpacity={chestActive ? 0.95 : 0.55}
        />
        {/* Arms */}
        <path
          d="M38 52 L22 92 L18 118"
          stroke="#7DD3FC"
          strokeWidth="1.4"
          strokeOpacity="0.5"
          strokeLinecap="round"
        />
        <path
          d="M82 52 L98 92 L102 118"
          stroke="#7DD3FC"
          strokeWidth="1.4"
          strokeOpacity="0.5"
          strokeLinecap="round"
        />
        {/* Legs */}
        <path
          d="M47 110 L42 152 L39 188"
          stroke="#7DD3FC"
          strokeWidth="1.5"
          strokeOpacity="0.55"
          strokeLinecap="round"
        />
        <path
          d="M73 110 L78 152 L81 188"
          stroke="#7DD3FC"
          strokeWidth="1.5"
          strokeOpacity="0.55"
          strokeLinecap="round"
        />

        {/* Crimson Trauma Hotspots */}
        {headActive && (
          <g>
            <circle cx="60" cy="24" r="9" fill="#E11D48" fillOpacity="0.28" />
            <circle cx="60" cy="24" r="4" fill="#E11D48" />
          </g>
        )}
        {chestActive && (
          <g>
            <circle cx="60" cy="70" r="10" fill="#E11D48" fillOpacity="0.25" />
            <circle cx="60" cy="70" r="4" fill="#E11D48" />
          </g>
        )}
        {spineActive && (
          <g>
            <circle cx="60" cy="48" r="7" fill="#E11D48" fillOpacity="0.28" />
            <circle cx="60" cy="48" r="3" fill="#E11D48" />
          </g>
        )}
        {vascularActive && (
          <g>
            <circle cx="30" cy="86" r="8" fill="#E11D48" fillOpacity="0.28" />
            <circle cx="30" cy="86" r="3.5" fill="#E11D48" />
            <circle cx="76" cy="144" r="8" fill="#E11D48" fillOpacity="0.25" />
            <circle cx="76" cy="144" r="3.5" fill="#E11D48" />
          </g>
        )}
      </svg>
      <span className="font-mono-telemetry mt-1 text-[9px] uppercase tracking-widest text-sky-300/80">
        {headActive || chestActive || spineActive || vascularActive
          ? "Trauma Focus Active"
          : "Anatomy Scan Clear"}
      </span>
    </div>
  );
}
