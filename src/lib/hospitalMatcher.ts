import {
  AmbulanceTier,
  CapabilityTag,
  ClinicalFlags,
  HospitalMatchResult,
  HospitalRecord,
  MatchedHospital,
  Severity,
} from "@/types/incident";
import { haversineKm } from "@/lib/hospitals";
import { discoverNearbyHospitals } from "@/lib/hospitalDiscovery";

const OSRM_TIMEOUT_MS = 2000;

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

export function generateSimulatedUnitId(
  district: string,
  tier: AmbulanceTier,
  usedUnitIds: Set<string>
): string {
  const code =
    district
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 3) || "TN";
  for (let n = 1; n <= 99; n++) {
    const suffix = String(n).padStart(2, "0");
    const unitId = `108-TN-${code}-${tier}-${suffix}`;
    if (!usedUnitIds.has(unitId)) {
      return unitId;
    }
  }
  return `108-TN-${code}-${tier}-${Date.now().toString().slice(-3)}`;
}

export async function matchHospitalForIncident(params: {
  latitude: number | null;
  longitude: number | null;
  severity: Severity;
  injuries: string[];
  clinicalFlags?: Partial<ClinicalFlags>;
  usedUnitIds?: Set<string>;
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

  if (params.latitude === null || params.longitude === null) {
    return {
      recommended_hospital: null,
      stabilization_hospital: null,
      hospital_match_reason: "Awaiting GPS or pinned location",
      required_capabilities,
      ambulance_tier,
      ambulance_unit_id: null,
      dispatch_mode: "simulated_108_unit",
    };
  }

  const lat = params.latitude;
  const lng = params.longitude;
  const pool = await discoverNearbyHospitals(lat, lng);

  // Hard Clinical Safety Filter for RED / ALS
  const isCritical = params.severity === "RED" || ambulance_tier === "ALS";
  const verifiedWithin80km = pool.filter(
    (h) => h.capability_verified && haversineKm(lat, lng, h.lat, h.lng) <= 80
  );

  let eligible =
    isCritical && verifiedWithin80km.length > 0
      ? verifiedWithin80km
      : pool;

  if (eligible.length === 0) {
    eligible = pool;
  }

  // Shortlist top 6 by distance + capability overlap before calling OSRM
  const shortlisted = [...eligible]
    .map((h) => {
      const distKm = haversineKm(lat, lng, h.lat, h.lng);
      const matchedCount = required_capabilities.filter((c) =>
        h.capabilities.includes(c)
      ).length;
      const cov = matchedCount / required_capabilities.length;
      return { h, distKm, cov };
    })
    .sort((a, b) => a.distKm - b.distKm - (a.cov - b.cov) * 15)
    .slice(0, 6)
    .map((x) => x.h);

  const osrmEtas = await fetchOsrmEtas(lat, lng, shortlisted);

  const capWeight = isCritical ? 0.65 : 0.35;
  const etaWeight = isCritical ? 0.35 : 0.65;

  const scored: MatchedHospital[] = shortlisted
    .map((h, idx) => {
      const distance_km = Number(haversineKm(lat, lng, h.lat, h.lng).toFixed(1));
      const eta_minutes =
        osrmEtas?.[idx] ??
        Math.max(4, Math.round(((distance_km * 1.3) / 45) * 60));

      const matchedCount = required_capabilities.filter((c) =>
        h.capabilities.includes(c)
      ).length;
      const coverage_score = Number(
        (matchedCount / required_capabilities.length).toFixed(2)
      );
      const verifiedBonus = h.capability_verified ? 0.2 : 0;
      const etaPenalty = Math.min(1, eta_minutes / 90);
      const total_score = Number(
        (
          coverage_score * capWeight +
          verifiedBonus -
          etaPenalty * etaWeight
        ).toFixed(3)
      );

      return {
        ...h,
        distance_km,
        eta_minutes,
        coverage_score,
        total_score,
      };
    })
    .sort((a, b) => b.total_score - a.total_score);

  const recommended = scored[0] ?? null;

  // Hub-and-Spoke Golden Hour Support
  let stabilization: MatchedHospital | null = null;
  if (
    recommended &&
    (recommended.distance_km > 20 || recommended.eta_minutes > 25)
  ) {
    const closerCandidates = pool
      .filter((h) => h.id !== recommended.id)
      .map((h) => ({
        h,
        dist: haversineKm(lat, lng, h.lat, h.lng),
      }))
      .filter((x) => x.dist <= 10)
      .sort((a, b) => a.dist - b.dist);

    if (closerCandidates[0]) {
      const c = closerCandidates[0].h;
      const distKm = Number(closerCandidates[0].dist.toFixed(1));
      stabilization = {
        ...c,
        distance_km: distKm,
        eta_minutes: Math.max(3, Math.round(((distKm * 1.3) / 45) * 60)),
        coverage_score: 0.25,
        total_score: 0,
      };
    }
  }

  let reason = "No hospitals found in range.";
  if (recommended) {
    const capList = required_capabilities.slice(0, 3).join(", ");
    reason = stabilization
      ? `Selected ${recommended.shortName} (${recommended.capability_source}) for ${capList} (${recommended.eta_minutes} min ETA); closer ${stabilization.shortName} (${stabilization.distance_km} km) flagged for Golden Hour stabilization.`
      : `Selected ${recommended.shortName} (${recommended.capability_source}) as nearest verified match for ${capList} (${recommended.distance_km} km, ${recommended.eta_minutes} min ETA).`;
  }

  const unitId = recommended
    ? generateSimulatedUnitId(
        recommended.district,
        ambulance_tier,
        params.usedUnitIds ?? new Set()
      )
    : null;

  return {
    recommended_hospital: recommended,
    stabilization_hospital: stabilization,
    hospital_match_reason: reason,
    required_capabilities,
    ambulance_tier,
    ambulance_unit_id: unitId,
    dispatch_mode: "simulated_108_unit",
  };
}
