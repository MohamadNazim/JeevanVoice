import {
  AmbulanceTier,
  CapabilityTag,
  ClinicalFlags,
  HospitalAuditEntry,
  HospitalMatchResult,
  HospitalRecord,
  MatchedHospital,
  Severity,
} from "@/types/incident";
import { haversineKm } from "@/lib/hospitals";
import { discoverNearbyHospitals } from "@/lib/hospitalDiscovery";
import { assignMultipleNearestAvailableAmbulances } from "@/lib/ambulanceFleet";

const OSRM_TIMEOUT_MS = 1200;

export function deriveRequiredCapabilities(
  injuries: string[],
  flags?: Partial<ClinicalFlags>
): CapabilityTag[] {
  const caps = new Set<CapabilityTag>();
  const joined = injuries.join(" ").toLowerCase();

  if (
    flags?.head_injury ||
    flags?.unconscious ||
    /head|brain|ear|nose|altered|unconscious|seizure/.test(joined)
  ) {
    caps.add("neurosurgery");
    caps.add("ct_24x7");
    caps.add("icu");
  }

  if (
    flags?.severe_bleeding ||
    /bleed|hemorrhage|polytrauma|crush|amputat|high.?speed/.test(joined)
  ) {
    caps.add("trauma_l1");
    caps.add("blood_bank");
    caps.add("emergency_ot");
    caps.add("icu");
  }

  if (flags?.spine_risk || /spine|neck|back|paralysis|numb/.test(joined)) {
    caps.add("spine");
    caps.add("neurosurgery");
    caps.add("ct_24x7");
  }

  if (
    flags?.chest_trauma ||
    flags?.breathing_issue ||
    /chest|rib|breath|cardiac|heart/.test(joined)
  ) {
    caps.add("cardiology");
    caps.add("icu");
    caps.add("ct_24x7");
  }

  if (flags?.burns || /burn|electrocut/.test(joined)) {
    caps.add("burns");
    caps.add("icu");
  }

  if (/fracture|dislocation|limb|wrist|ankle|arm|leg/.test(joined)) {
    caps.add("orthopaedics");
    caps.add("general_er");
  }

  if (flags?.pediatric || /child|infant|baby|kid/.test(joined)) {
    caps.add("pediatrics_picu");
  }

  if (caps.size === 0) {
    caps.add("general_er");
  }

  return Array.from(caps);
}

export function determineAmbulanceTier(
  severity: Severity,
  flags?: Partial<ClinicalFlags>,
  injuries: string[] = []
): AmbulanceTier {
  const joined = injuries.join(" ").toLowerCase();
  const hasRedFlag =
    severity === "RED" ||
    Boolean(flags?.unconscious) ||
    Boolean(flags?.breathing_issue) ||
    Boolean(flags?.head_injury) ||
    Boolean(flags?.spine_risk) ||
    Boolean(flags?.severe_bleeding) ||
    Boolean(flags?.chest_trauma) ||
    Boolean(flags?.burns) ||
    /unconscious|head|spine|neck|chest|breath|heavy bleed|severe bleed|polytrauma|burn/.test(
      joined
    );

  return hasRedFlag ? "ALS" : "BLS";
}

export function computeRequiredAmbulances(params: {
  victimCount: number;
  criticalVictimCount?: number;
  severity: Severity;
}): { required_ambulances: number; is_mci: boolean } {
  const v = Math.max(1, Math.round(params.victimCount || 1));
  if (v <= 1) {
    return { required_ambulances: 1, is_mci: false };
  }

  let required = 1;
  if (typeof params.criticalVictimCount === "number" && params.criticalVictimCount >= 0) {
    const crit = Math.min(v, Math.round(params.criticalVictimCount));
    const nonCrit = Math.max(0, v - crit);
    required = Math.min(10, crit + Math.ceil(nonCrit / 2));
  } else if (params.severity === "RED") {
    required = v >= 4 ? Math.min(10, Math.ceil(v / 2)) : Math.min(10, v);
  } else {
    required = Math.min(10, Math.ceil(v / 2));
  }

  required = Math.max(1, required);
  const is_mci = v >= 4 || required >= 3;
  return { required_ambulances: required, is_mci };
}

async function fetchOsrmEtas(
  originLat: number,
  originLng: number,
  candidates: HospitalRecord[]
): Promise<number[] | null> {
  if (candidates.length === 0) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

  try {
    const coords = [
      `${originLng},${originLat}`,
      ...candidates.map((c) => `${c.lng},${c.lat}`),
    ].join(";");
    const destIndices = candidates.map((_, idx) => idx + 1).join(";");
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&destinations=${destIndices}&annotations=duration`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = (await res.json()) as { durations?: (number | null)[][] };
    const row = data.durations?.[0];
    if (!row) return null;

    return row.map((sec, idx) => {
      if (typeof sec === "number" && sec > 0) {
        return Math.max(3, Math.round(sec / 60));
      }
      const distKm = haversineKm(
        originLat,
        originLng,
        candidates[idx].lat,
        candidates[idx].lng
      );
      return Math.max(4, Math.round(((distKm * 1.3) / 45) * 60));
    });
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function matchHospitalForIncident(params: {
  incidentId?: string;
  latitude: number | null;
  longitude: number | null;
  severity: Severity;
  injuries: string[];
  clinicalFlags?: Partial<ClinicalFlags>;
  victimCount?: number;
  criticalVictimCount?: number;
  additionalUnitsNeeded?: number;
  skipAmbulanceAssignment?: boolean;
}): Promise<HospitalMatchResult> {
  const required_capabilities = deriveRequiredCapabilities(
    params.injuries,
    params.clinicalFlags
  );
  const ambulance_tier = determineAmbulanceTier(
    params.severity,
    params.clinicalFlags,
    params.injuries
  );
  const victimCount = Math.max(1, params.victimCount ?? 1);
  const { required_ambulances, is_mci } = computeRequiredAmbulances({
    victimCount,
    criticalVictimCount: params.criticalVictimCount,
    severity: params.severity,
  });
  const unitsToAllocate = params.additionalUnitsNeeded ?? required_ambulances;

  if (params.latitude === null || params.longitude === null) {
    return {
      recommended_hospital: null,
      stabilization_hospital: null,
      target_hospitals: [],
      hospital_match_reason: "Awaiting GPS or pinned location",
      required_capabilities,
      ambulance_tier,
      ambulance_unit_id: null,
      assigned_ambulance: null,
      assigned_units: [],
      required_ambulances,
      is_mci,
      ambulance_audit: [],
      hospital_audit: [],
      dispatch_mode: "simulated_108_unit",
    };
  }

  const lat = params.latitude;
  const lng = params.longitude;

  // Run hospital discovery & nearest-first multi-unit ambulance assignment in parallel
  const [pool, ambResult] = await Promise.all([
    discoverNearbyHospitals(lat, lng),
    !params.skipAmbulanceAssignment && params.incidentId && unitsToAllocate > 0
      ? assignMultipleNearestAvailableAmbulances({
          accidentLat: lat,
          accidentLng: lng,
          requiredTier: ambulance_tier,
          count: unitsToAllocate,
          incidentId: params.incidentId,
          allowMciOverflow: is_mci || unitsToAllocate > 1,
        })
      : Promise.resolve({
          assigned_units: [],
          assigned_unit: null,
          pickup_distance_km: null,
          pickup_eta_mins: null,
          ambulance_audit: [],
        }),
  ]);

  // Sort ALL candidate hospitals strictly by Haversine distance ascending (nearest first)
  const sortedByDist = [...pool]
    .filter((h) => h.lat >= 8.0 && h.lat <= 13.6 && h.lng >= 76.2 && h.lng <= 80.4)
    .map((h) => ({
      hospital: h,
      distance_km: Number(haversineKm(lat, lng, h.lat, h.lng).toFixed(1)),
    }))
    .sort((a, b) => a.distance_km - b.distance_km);

  // Compute OSRM driving ETAs for top 8 nearest candidates
  const top8 = sortedByDist.slice(0, 8).map((x) => x.hospital);
  const osrmEtas = await fetchOsrmEtas(lat, lng, top8);

  const etaFor = (idx: number, distKm: number) =>
    osrmEtas?.[idx] ?? Math.max(4, Math.round(((distKm * 1.3) / 45) * 60));

  const needsIcu = required_capabilities.includes("icu");
  const isCritical = params.severity === "RED" || ambulance_tier === "ALS";

  const hospital_audit: HospitalAuditEntry[] = [];
  let selected: MatchedHospital | null = null;
  const target_hospitals: MatchedHospital[] = [];
  const maxTargetHospitals = victimCount > 4 ? 3 : 1;
  let partial_capability_match = false;

  // Waterfall: walk strictly nearest-to-farthest evaluating Gate 1 & Gate 2
  for (let i = 0; i < sortedByDist.length; i++) {
    const { hospital: h, distance_km } = sortedByDist[i];
    const eta_minutes = etaFor(i, distance_km);

    // Gate 1: Clinical Requirement Match
    const missingCaps = required_capabilities.filter(
      (c) => !h.capabilities.includes(c)
    );
    const gate1Pass =
      missingCaps.length === 0 &&
      (!isCritical || h.capability_verified);

    if (!gate1Pass) {
      if (hospital_audit.length < 8) {
        hospital_audit.push({
          hospital_id: h.id,
          hospital_name: h.shortName,
          distance_km,
          eta_mins: eta_minutes,
          capability_source: h.capability_source,
          er_status: h.er_status,
          decision: "SKIPPED",
          reason:
            isCritical && !h.capability_verified
              ? "Unverified OSM clinic for RED/ALS emergency"
              : `Missing ${missingCaps.slice(0, 3).join(", ")}`,
        });
      }
      continue;
    }

    // Gate 2: Service Availability
    const erOk = h.er_status === "AVAILABLE";
    const icuOk = !needsIcu || h.icu_beds_available > 0;
    if (!erOk || !icuOk) {
      if (hospital_audit.length < 8) {
        hospital_audit.push({
          hospital_id: h.id,
          hospital_name: h.shortName,
          distance_km,
          eta_mins: eta_minutes,
          capability_source: h.capability_source,
          er_status: h.er_status,
          decision: "SKIPPED",
          reason:
            h.er_status === "DIVERT"
              ? "ER currently on DIVERT"
              : !icuOk
              ? "ICU currently at capacity (0 beds)"
              : `ER status ${h.er_status}`,
        });
      }
      continue;
    }

    const matchedHosp: MatchedHospital = {
      ...h,
      distance_km,
      eta_minutes,
      coverage_score: 1,
      total_score: 1,
    };
    if (!selected) {
      selected = matchedHosp;
    }
    target_hospitals.push(matchedHosp);
    hospital_audit.push({
      hospital_id: h.id,
      hospital_name: h.shortName,
      distance_km,
      eta_mins: eta_minutes,
      capability_source: h.capability_source,
      er_status: h.er_status,
      decision: "SELECTED",
      reason:
        target_hospitals.length > 1
          ? `MCI Load-Balance #${target_hospitals.length}: ${required_capabilities.slice(0, 2).join(" + ")} & Available`
          : `Meets ${required_capabilities.slice(0, 3).join(" + ")} & Available`,
    });
    if (target_hospitals.length >= maxTargetHospitals) {
      break;
    }
  }

  // Fallback if NO hospital within 60km met 100% of capabilities
  if (!selected) {
    const within60 = sortedByDist
      .filter((x) => x.distance_km <= 60 && x.hospital.er_status !== "DIVERT")
      .map((x, idx) => {
        const matched = required_capabilities.filter((c) =>
          x.hospital.capabilities.includes(c)
        ).length;
        const cov = matched / required_capabilities.length;
        return {
          ...x,
          cov,
          eta_minutes: etaFor(idx, x.distance_km),
        };
      })
      .sort((a, b) => {
        if (b.cov !== a.cov) return b.cov - a.cov;
        if (a.hospital.capability_verified !== b.hospital.capability_verified) {
          return a.hospital.capability_verified ? -1 : 1;
        }
        return a.distance_km - b.distance_km;
      });

    const bestFallback = within60[0] ?? sortedByDist[0];
    if (bestFallback) {
      partial_capability_match = true;
      const fallbackEta =
        "eta_minutes" in bestFallback
          ? bestFallback.eta_minutes
          : etaFor(0, (bestFallback as { distance_km: number }).distance_km);
      selected = {
        ...bestFallback.hospital,
        distance_km: bestFallback.distance_km,
        eta_minutes: fallbackEta,
        coverage_score: Number(
          (
            required_capabilities.filter((c) =>
              bestFallback.hospital.capabilities.includes(c)
            ).length / required_capabilities.length
          ).toFixed(2)
        ),
        total_score: 0.5,
      };
      hospital_audit.push({
        hospital_id: selected.id,
        hospital_name: selected.shortName,
        distance_km: selected.distance_km,
        eta_mins: selected.eta_minutes,
        capability_source: selected.capability_source,
        er_status: selected.er_status,
        decision: "SELECTED",
        reason: "Partial capability match (nearest available within 60 km)",
      });
    }
  }

  // Hub-and-Spoke Safety: if selected > 20km away, find closer AVAILABLE hospital within 10km
  const chosenHospital = selected as MatchedHospital | null;
  let stabilization: MatchedHospital | null = null;
  if (chosenHospital && chosenHospital.distance_km > 20) {
    const closerAvail = sortedByDist.find(
      (x) =>
        x.hospital.id !== chosenHospital.id &&
        x.distance_km <= 10 &&
        x.hospital.er_status === "AVAILABLE"
    );
    if (closerAvail) {
      stabilization = {
        ...closerAvail.hospital,
        distance_km: closerAvail.distance_km,
        eta_minutes: Math.max(
          3,
          Math.round(((closerAvail.distance_km * 1.3) / 45) * 60)
        ),
        coverage_score: 0.25,
        total_score: 0,
      };
    }
  }

  // Distribute assigned units round-robin across target_hospitals for MCI load balancing
  const hospitalsForSplit =
    target_hospitals.length > 0
      ? target_hospitals
      : chosenHospital
      ? [chosenHospital]
      : [];

  const nowIso = new Date().toISOString();
  const assigned_units = ambResult.assigned_units.map((u, idx) => {
    const dest =
      hospitalsForSplit.length > 0
        ? hospitalsForSplit[idx % hospitalsForSplit.length]
        : null;
    const transferDist = dest
      ? Number(haversineKm(lat, lng, dest.lat, dest.lng).toFixed(1))
      : null;
    const transferEta = dest ? dest.eta_minutes : null;
    return {
      ...u,
      assigned_hospital_id: dest?.id ?? null,
      assigned_hospital_name: dest?.shortName ?? null,
      assigned_hospital_lat: dest?.lat ?? null,
      assigned_hospital_lng: dest?.lng ?? null,
      transfer_distance_km: transferDist,
      transfer_eta_mins: transferEta,
      driver_status: "STANDBY" as const,
      transmitted_at: null,
      status_timestamps: { updated_at: nowIso },
      unit_timeline: [
        {
          status: "STANDBY" as const,
          timestamp: nowIso,
          note: `${u.unit_id} assigned on standby from ${u.base_name}`,
        },
      ],
    };
  });

  const leadUnit = assigned_units[0] ?? ambResult.assigned_unit;

  const skippedCount = hospital_audit.filter((a) => a.decision === "SKIPPED").length;
  const hospital_match_reason = selected
    ? target_hospitals.length > 1
      ? `MCI Load-Balanced across ${target_hospitals.length} trauma centers (${target_hospitals
          .map((h) => h.shortName)
          .join(", ")}) for ${victimCount} victims.`
      : `Selected ${selected.shortName} (${selected.capability_source}) at ${selected.distance_km} km (${selected.eta_minutes} min ETA)${
          skippedCount > 0 ? ` after skipping ${skippedCount} closer under-equipped/busy facility` : ""
        }.`
    : "No hospitals found in range.";

  return {
    recommended_hospital: selected,
    stabilization_hospital: stabilization,
    target_hospitals: hospitalsForSplit,
    hospital_match_reason,
    partial_capability_match,
    required_capabilities,
    ambulance_tier,
    ambulance_unit_id: leadUnit?.unit_id ?? null,
    assigned_ambulance: leadUnit ?? null,
    assigned_units,
    required_ambulances,
    is_mci,
    ambulance_audit: ambResult.ambulance_audit,
    hospital_audit,
    dispatch_mode: "simulated_108_unit",
  };
}
