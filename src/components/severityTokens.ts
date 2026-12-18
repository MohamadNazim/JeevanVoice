import { ErStatus, Severity } from "@/types/incident";

export interface SeverityStyle {
  hex: string;
  solidBg: string;
  softBg: string;
  border: string;
  text: string;
  badgeText: string;
  cardSurface: string;
}

export const SEVERITY_STYLES: Record<Severity, SeverityStyle> = {
  RED: {
    hex: "#EF4444",
    solidBg: "bg-severity-red",
    softBg: "bg-severity-red-soft",
    border: "border-severity-red-border",
    text: "text-severity-red",
    badgeText: "text-white",
    cardSurface: "border-severity-red-border bg-severity-red-soft",
  },
  AMBER: {
    hex: "#F59E0B",
    solidBg: "bg-severity-amber",
    softBg: "bg-severity-amber-soft",
    border: "border-severity-amber-border",
    text: "text-severity-amber",
    badgeText: "text-surface-0",
    cardSurface: "border-severity-amber-border bg-severity-amber-soft",
  },
  GREEN: {
    hex: "#22C55E",
    solidBg: "bg-severity-green",
    softBg: "bg-severity-green-soft",
    border: "border-severity-green-border",
    text: "text-severity-green",
    badgeText: "text-surface-0",
    cardSurface: "border-severity-green-border bg-severity-green-soft",
  },
  NONE: {
    hex: "#64748B",
    solidBg: "bg-severity-none",
    softBg: "bg-severity-none-soft",
    border: "border-severity-none-border",
    text: "text-muted",
    badgeText: "text-white",
    cardSurface: "border-severity-none-border bg-severity-none-soft",
  },
};

export function getSeverityStyle(severity: Severity): SeverityStyle {
  return SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.NONE;
}

export function getErStatusStyle(status: ErStatus): {
  label: string;
  hex: string;
  badgeClass: string;
} {
  switch (status) {
    case "AVAILABLE":
      return {
        label: "AVAILABLE",
        hex: "#22C55E",
        badgeClass:
          "border-severity-green-border bg-severity-green-soft text-severity-green",
      };
    case "LIMITED":
      return {
        label: "BUSY",
        hex: "#F59E0B",
        badgeClass:
          "border-severity-amber-border bg-severity-amber-soft text-severity-amber",
      };
    case "DIVERT":
      return {
        label: "DIVERSION",
        hex: "#EF4444",
        badgeClass:
          "border-severity-red-border bg-severity-red-soft text-severity-red",
      };
  }
}
