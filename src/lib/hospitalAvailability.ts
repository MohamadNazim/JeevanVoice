import { ErStatus, HospitalRecord } from "@/types/incident";

interface AvailabilityOverride {
  er_status: ErStatus;
  icu_beds_available: number;
}

const globalForAvail = globalThis as unknown as {
  __jeevanHospitalOverrides?: Map<string, AvailabilityOverride>;
};

function getOverrideMap(): Map<string, AvailabilityOverride> {
  if (!globalForAvail.__jeevanHospitalOverrides) {
    globalForAvail.__jeevanHospitalOverrides = new Map();
  }
  return globalForAvail.__jeevanHospitalOverrides;
}

export function applyAvailabilityOverride(h: HospitalRecord): HospitalRecord {
  const override = getOverrideMap().get(h.id);
  if (!override) return h;
  return {
    ...h,
    er_status: override.er_status,
    icu_beds_available: override.icu_beds_available,
  };
}

export function setHospitalAvailability(
  hospitalId: string,
  erStatus: ErStatus,
  icuBeds?: number
): AvailabilityOverride {
  const entry: AvailabilityOverride = {
    er_status: erStatus,
    icu_beds_available:
      typeof icuBeds === "number"
        ? icuBeds
        : erStatus === "DIVERT"
        ? 0
        : erStatus === "LIMITED"
        ? 1
        : 6,
  };
  getOverrideMap().set(hospitalId, entry);
  return entry;
}

export function resetHospitalAvailability(): void {
  getOverrideMap().clear();
}
