import React from "react";

interface JeevanVoiceBrandProps {
  iconSize?: number;
  wordmarkSize?: number;
  showWordmark?: boolean;
}

export function JeevanVoiceBrand({
  iconSize = 44,
  wordmarkSize = 20,
  showWordmark = true,
}: JeevanVoiceBrandProps) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      {/* Speech-Bubble + Curved Highway Road + Ambulance + Voice Waves */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_4px_14px_rgba(255,255,255,0.16)]"
        aria-hidden="true"
      >
        <path
          d="M11 9h34c5.5 0 10 4.5 10 10v20c0 5.5-4.5 10-10 10H25l-10 8v-8h-4c-5.5 0-10-4.5-10-10V19c0-5.5 4.5-10 10-10z"
          fill="#FFFFFF"
        />
        <path
          d="M9 45c8-10 18-15 34-16"
          stroke="#041A3B"
          strokeWidth="9.5"
          strokeLinecap="round"
        />
        <path
          d="M11 44c7-8 16-13 28-14"
          stroke="#FFFFFF"
          strokeWidth="1.6"
          strokeDasharray="3 3"
          strokeLinecap="round"
        />
        <rect x="26" y="17" width="18" height="11" rx="2.5" fill="#041A3B" />
        <path d="M44 20h4l3 4v4h-7v-8z" fill="#041A3B" />
        <circle
          cx="31"
          cy="29"
          r="2.2"
          fill="#041A3B"
          stroke="#FFFFFF"
          strokeWidth="1"
        />
        <circle
          cx="46"
          cy="29"
          r="2.2"
          fill="#041A3B"
          stroke="#FFFFFF"
          strokeWidth="1"
        />
        <path
          d="M34 19.5h2.4v2.1h2.1V24h-2.1v2.1H34V24h-2.1v-2.4H34v-2.1z"
          fill="#E11D48"
        />
        <path
          d="M50 14.5c2 2 2 5.4 0 7.4"
          stroke="#E11D48"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M53.2 12c3.2 3.2 3.2 8.8 0 12"
          stroke="#041A3B"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>

      {showWordmark && (
        <div
          className="relative inline-flex items-baseline tracking-tight"
          style={{ fontSize: `${wordmarkSize}px`, lineHeight: 1.1 }}
        >
          <span className="font-extrabold text-white">Jeevan</span>
          <span className="relative font-light text-slate-100">
            Vo
            <span className="relative inline-block">
              ı
              <span
                className="absolute left-1/2 -translate-x-1/2 rounded-full bg-[#E11D48]"
                style={{
                  top: "0.08em",
                  width: "0.22em",
                  height: "0.22em",
                }}
              />
            </span>
            ce
            {/* Tapered underline beneath Voice */}
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="mt-0.5 block h-[3px] w-full"
              aria-hidden="true"
            >
              <path
                d="M0 3 Q50 0.5 100 3 Q50 5.5 0 3 Z"
                fill="url(#voiceUnderline)"
              />
              <defs>
                <linearGradient id="voiceUnderline" x1="0" x2="1" y1="0" y2="0">
                  <stop offset="0%" stopColor="#E11D48" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.35" />
                </linearGradient>
              </defs>
            </svg>
          </span>
        </div>
      )}
    </div>
  );
}
