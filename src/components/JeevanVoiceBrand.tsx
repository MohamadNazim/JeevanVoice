import React from "react";

interface JeevanVoiceBrandProps {
  iconSize?: number;
  wordmarkSize?: number;
  showWordmark?: boolean;
  iconClassName?: string;
  wordmarkClassName?: string;
}

export function JeevanVoiceBrand({
  iconSize = 44,
  wordmarkSize = 20,
  showWordmark = true,
  iconClassName,
  wordmarkClassName,
}: JeevanVoiceBrandProps) {
  return (
    <div
      className={`inline-flex shrink-0 items-center whitespace-nowrap select-none ${
        showWordmark ? "gap-3.5" : "gap-2.5"
      }`}
    >
      {/* Speech-Bubble + Curved Highway Road + Ambulance + Voice Waves */}
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${
          showWordmark
            ? "drop-shadow-[0_0_12px_rgba(34,211,238,0.35)]"
            : "drop-shadow-[0_4px_12px_rgba(34,211,238,0.16)]"
        }${iconClassName ? ` ${iconClassName}` : ""}`}
        aria-hidden="true"
      >
        <path
          d="M11 9h34c5.5 0 10 4.5 10 10v20c0 5.5-4.5 10-10 10H25l-10 8v-8h-4c-5.5 0-10-4.5-10-10V19c0-5.5 4.5-10 10-10z"
          fill="#F8FAFC"
        />
        <path
          d="M9 45c8-10 18-15 34-16"
          stroke="#071426"
          strokeWidth="9.5"
          strokeLinecap="round"
        />
        <path
          d="M11 44c7-8 16-13 28-14"
          stroke="#F8FAFC"
          strokeWidth="1.6"
          strokeDasharray="3 3"
          strokeLinecap="round"
        />
        <rect x="26" y="17" width="18" height="11" rx="2.5" fill="#071426" />
        <path d="M44 20h4l3 4v4h-7v-8z" fill="#071426" />
        <circle
          cx="31"
          cy="29"
          r="2.2"
          fill="#071426"
          stroke="#F8FAFC"
          strokeWidth="1"
        />
        <circle
          cx="46"
          cy="29"
          r="2.2"
          fill="#071426"
          stroke="#F8FAFC"
          strokeWidth="1"
        />
        <path
          d="M34 19.5h2.4v2.1h2.1V24h-2.1v2.1H34V24h-2.1v-2.4H34v-2.1z"
          fill="#EF4444"
        />
        <path
          d="M50 14.5c2 2 2 5.4 0 7.4"
          stroke="#EF4444"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M53.2 12c3.2 3.2 3.2 8.8 0 12"
          stroke="#071426"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>

      {showWordmark && (
        <div
          className={`relative inline-flex shrink-0 items-baseline whitespace-nowrap tracking-[-0.03em]${
            wordmarkClassName ? ` ${wordmarkClassName}` : ""
          }`}
          style={{
            fontSize: wordmarkClassName ? undefined : `${wordmarkSize}px`,
            lineHeight: 1.05,
          }}
        >
          <span className="font-extrabold text-primary">Jeevan</span>
          <span className="relative font-semibold text-info">
            Vo
            <span className="relative inline-block">
              ı
              <span
                className="absolute left-1/2 -translate-x-1/2 rounded-full bg-severity-red"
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
                  <stop offset="0%" stopColor="#EF4444" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.45" />
                </linearGradient>
              </defs>
            </svg>
          </span>
        </div>
      )}
    </div>
  );
}
