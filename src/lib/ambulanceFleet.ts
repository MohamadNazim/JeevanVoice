import {
  AmbulanceAuditEntry,
  AmbulanceTier,
  AmbulanceUnit,
  AssignedAmbulanceInfo,
} from "@/types/incident";
import { haversineKm } from "@/lib/hospitals";

const OSRM_AMBULANCE_TIMEOUT_MS = 1200;

const ALS_EQUIPMENT = [
  "Ventilator",
  "Defibrillator/Monitor",
  "Oxygen",
  "IV Trauma Kit",
  "Cervical Collar & Spine Board",
];

const BLS_EQUIPMENT = [
  "Oxygen",
  "AED",
  "First-Aid & Splint Kit",
  "Stretcher",
];

const INITIAL_FLEET: Omit<AmbulanceUnit, "status" | "assigned_incident_id">[] = [
  // Chennai & Suburban / GST / OMR / ECR
  { unit_id: "108-TN-CHE-ALS-01", base_name: "RGGGH Park Town Base", district: "Chennai", latitude: 13.0815, longitude: 80.2755, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CHE-BLS-01", base_name: "Kilpauk Medical Base", district: "Chennai", latitude: 13.0785, longitude: 80.2425, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CHE-ALS-02", base_name: "Guindy Kathipara Junction", district: "Chennai", latitude: 13.0067, longitude: 80.2036, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CHE-BLS-02", base_name: "OMR Sholinganallur Junction", district: "Chennai", latitude: 12.901, longitude: 80.2279, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CGL-ALS-01", base_name: "Tambaram Sanatorium Base", district: "Chengalpattu", latitude: 12.9249, longitude: 80.127, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CGL-BLS-01", base_name: "Tambaram Bus Terminus", district: "Chengalpattu", latitude: 12.9255, longitude: 80.1165, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CGL-ALS-02", base_name: "Chromepet MIT Flyover", district: "Chengalpattu", latitude: 12.9516, longitude: 80.1415, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CGL-ALS-03", base_name: "Guduvanchery / Kattankulathur NH-45", district: "Chengalpattu", latitude: 12.8435, longitude: 80.0605, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CGL-BLS-02", base_name: "Kattankulathur SRM Junction", district: "Chengalpattu", latitude: 12.8235, longitude: 80.045, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CGL-ALS-04", base_name: "Paranur Toll Plaza / Chengalpattu", district: "Chengalpattu", latitude: 12.712, longitude: 79.992, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CGL-BLS-03", base_name: "Chengalpattu GH Base", district: "Chengalpattu", latitude: 12.6819, longitude: 79.9888, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-KPM-ALS-01", base_name: "Sriperumbudur NH-48 Base", district: "Kancheepuram", latitude: 12.9675, longitude: 79.9419, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-KPM-BLS-01", base_name: "Kancheepuram DHQ Base", district: "Kancheepuram", latitude: 12.8342, longitude: 79.7036, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-TLR-ALS-01", base_name: "Thiruvallur GMC Base", district: "Thiruvallur", latitude: 13.1438, longitude: 79.9089, tier: "ALS", equipment: ALS_EQUIPMENT },

  // Vellore / Villupuram / Cuddalore
  { unit_id: "108-TN-VLR-ALS-01", base_name: "CMC Vellore Base", district: "Vellore", latitude: 12.9245, longitude: 79.1353, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-VLR-BLS-01", base_name: "Vellore Adukkamparai Base", district: "Vellore", latitude: 12.845, longitude: 79.136, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-VPM-ALS-01", base_name: "Tindivanam NH-45 Junction", district: "Villupuram", latitude: 12.2305, longitude: 79.6525, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-VPM-BLS-01", base_name: "Villupuram Mundiyampakkam Base", district: "Villupuram", latitude: 12.012, longitude: 79.512, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CUD-ALS-01", base_name: "Cuddalore DHQ Base", district: "Cuddalore", latitude: 11.748, longitude: 79.7714, tier: "ALS", equipment: ALS_EQUIPMENT },

  // Salem / Hosur / Dharmapuri
  { unit_id: "108-TN-SLM-ALS-01", base_name: "GMKMC Salem Base", district: "Salem", latitude: 11.653, longitude: 78.158, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-SLM-BLS-01", base_name: "Salem Five Roads Junction", district: "Salem", latitude: 11.674, longitude: 78.141, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-KRI-ALS-01", base_name: "Hosur NH-44 Sipcot Base", district: "Krishnagiri", latitude: 12.7409, longitude: 77.8253, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-DPI-BLS-01", base_name: "Dharmapuri GMC Base", district: "Dharmapuri", latitude: 12.1211, longitude: 78.1582, tier: "BLS", equipment: BLS_EQUIPMENT },

  // Coimbatore / Pollachi / Erode / Tiruppur
  { unit_id: "108-TN-CBE-ALS-01", base_name: "CMCH Coimbatore Base", district: "Coimbatore", latitude: 10.996, longitude: 76.97, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CBE-BLS-01", base_name: "Gandhipuram Coimbatore Base", district: "Coimbatore", latitude: 11.0183, longitude: 76.9674, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-CBE-ALS-02", base_name: "Neelambur NH-544 Bypass", district: "Coimbatore", latitude: 11.066, longitude: 77.089, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-CBE-BLS-02", base_name: "Pollachi GH Base", district: "Coimbatore", latitude: 10.6589, longitude: 77.0087, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-ERD-ALS-01", base_name: "Erode Perundurai NH-544 Base", district: "Erode", latitude: 11.2756, longitude: 77.5871, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-TPR-BLS-01", base_name: "Tiruppur GMC Base", district: "Tiruppur", latitude: 11.1085, longitude: 77.3411, tier: "BLS", equipment: BLS_EQUIPMENT },

  // Trichy / Thanjavur / Karur
  { unit_id: "108-TN-TRY-ALS-01", base_name: "MGMGH Trichy Base", district: "Tiruchirappalli", latitude: 10.805, longitude: 78.685, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-TRY-BLS-01", base_name: "Trichy Central Bus Stand", district: "Tiruchirappalli", latitude: 10.798, longitude: 78.681, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-TNJ-ALS-01", base_name: "Thanjavur MC Base", district: "Thanjavur", latitude: 10.758, longitude: 79.108, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-KRR-BLS-01", base_name: "Karur GMC Base", district: "Karur", latitude: 10.9601, longitude: 78.0766, tier: "BLS", equipment: BLS_EQUIPMENT },

  // Madurai / Dindigul / Tirunelveli / Nagercoil
  { unit_id: "108-TN-MDU-ALS-01", base_name: "Govt Rajaji Madurai Base", district: "Madurai", latitude: 9.927, longitude: 78.133, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-MDU-BLS-01", base_name: "Madurai Mattuthavani Junction", district: "Madurai", latitude: 9.946, longitude: 78.156, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-DGL-ALS-01", base_name: "Dindigul GMC NH-44 Base", district: "Dindigul", latitude: 10.3624, longitude: 77.9695, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-TVL-ALS-01", base_name: "Tirunelveli MC Base", district: "Tirunelveli", latitude: 8.7139, longitude: 77.7567, tier: "ALS", equipment: ALS_EQUIPMENT },
  { unit_id: "108-TN-TVL-BLS-01", base_name: "Tirunelveli Junction Base", district: "Tirunelveli", latitude: 8.728, longitude: 77.71, tier: "BLS", equipment: BLS_EQUIPMENT },
  { unit_id: "108-TN-KKM-ALS-01", base_name: "Nagercoil Asaripallam Base", district: "Kanyakumari", latitude: 8.172, longitude: 77.415, tier: "ALS", equipment: ALS_EQUIPMENT },
];

const globalForFleet = globalThis as unknown as {
  __jeevanAmbulanceFleet?: AmbulanceUnit[];
};

export function getAmbulanceFleet(): AmbulanceUnit[] {
  if (!globalForFleet.__jeevanAmbulanceFleet) {
    globalForFleet.__jeevanAmbulanceFleet = INITIAL_FLEET.map((u) => ({
      ...u,
      status: "AVAILABLE",
      assigned_incident_id: null,
    }));
  }
  return globalForFleet.__jeevanAmbulanceFleet;
}

export function releaseUnitByIncidentId(incidentId: string): void {
  const fleet = getAmbulanceFleet();
  for (const unit of fleet) {
    if (unit.assigned_incident_id === incidentId) {
      unit.status = "AVAILABLE";
      unit.assigned_incident_id = null;
    }
  }
}

export function releaseUnitById(unitId: string): void {
  const fleet = getAmbulanceFleet();
  const unit = fleet.find((u) => u.unit_id === unitId);
  if (unit) {
    unit.status = "AVAILABLE";
    unit.assigned_incident_id = null;
  }
}

export function releaseAllUnits(): void {
  const fleet = getAmbulanceFleet();
  for (const unit of fleet) {
    unit.status = "AVAILABLE";
    unit.assigned_incident_id = null;
  }
}

async function fetchPickupEtas(
  accidentLat: number,
  accidentLng: number,
  units: AmbulanceUnit[]
): Promise<number[] | null> {
  if (units.length === 0) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OSRM_AMBULANCE_TIMEOUT_MS);

  try {
    const coords = [
      ...units.map((u) => `${u.longitude},${u.latitude}`),
      `${accidentLng},${accidentLat}`,
    ].join(";");
    const sourceIndices = units.map((_, i) => i).join(";");
    const destIndex = units.length;
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=${sourceIndices}&destinations=${destIndex}&annotations=duration`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const data = (await res.json()) as { durations?: (number | null)[][] };
    if (!data.durations) return null;

    return units.map((u, idx) => {
      const sec = data.durations?.[idx]?.[0];
      if (typeof sec === "number" && sec > 0) {
        return Math.max(2, Math.round(sec / 60));
      }
      const distKm = haversineKm(u.latitude, u.longitude, accidentLat, accidentLng);
      return Math.max(3, Math.round(((distKm * 1.3) / 45) * 60));
    });
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function assignMultipleNearestAvailableAmbulances(params: {
  accidentLat: number;
  accidentLng: number;
  requiredTier: AmbulanceTier;
  count: number;
  incidentId: string;
  allowMciOverflow?: boolean;
}): Promise<{
  assigned_units: AssignedAmbulanceInfo[];
  assigned_unit: AssignedAmbulanceInfo | null;
  pickup_distance_km: number | null;
  pickup_eta_mins: number | null;
  ambulance_audit: AmbulanceAuditEntry[];
}> {
  const fleet = getAmbulanceFleet();
  const targetCount = Math.max(1, Math.min(10, Math.round(params.count)));
  const allowMciOverflow = params.allowMciOverflow ?? targetCount > 1;

  const sorted = [...fleet]
    .map((unit) => ({
      unit,
      distance_km: Number(
        haversineKm(
          unit.latitude,
          unit.longitude,
          params.accidentLat,
          params.accidentLng
        ).toFixed(1)
      ),
    }))
    .sort((a, b) => a.distance_km - b.distance_km);

  // Compute OSRM ETAs for top nearest units
  const osrmCount = Math.min(sorted.length, Math.max(6, targetCount + 4));
  const topUnits = sorted.slice(0, osrmCount).map((x) => x.unit);
  const osrmEtas = await fetchPickupEtas(
    params.accidentLat,
    params.accidentLng,
    topUnits
  );

  const etaFor = (idx: number, distKm: number) =>
    osrmEtas?.[idx] ?? Math.max(3, Math.round(((distKm * 1.3) / 45) * 60));

  const audit: AmbulanceAuditEntry[] = [];
  const selectedEntries: {
    unit: AmbulanceUnit;
    distance_km: number;
    eta_mins: number;
  }[] = [];
  const selectedSet = new Set<string>();

  const nearestAvailBls = sorted.find(
    (x) => x.unit.status === "AVAILABLE" && x.unit.tier === "BLS"
  );
  const nearestAvailAls = sorted.find(
    (x) => x.unit.status === "AVAILABLE" && x.unit.tier === "ALS"
  );

  const allowAlsForBls =
    params.requiredTier === "BLS" &&
    nearestAvailAls &&
    (!nearestAvailBls ||
      nearestAvailBls.distance_km - nearestAvailAls.distance_km > 10);

  // Pass 1: Strict tier preference (ALS first for RED/ALS; BLS first for BLS)
  for (let i = 0; i < sorted.length && selectedEntries.length < targetCount; i++) {
    const { unit, distance_km } = sorted[i];
    const eta_mins = etaFor(i, distance_km);

    if (unit.status !== "AVAILABLE") {
      if (audit.length < 12) {
        audit.push({
          unit_id: unit.unit_id,
          base_name: unit.base_name,
          tier: unit.tier,
          distance_km,
          eta_mins,
          decision: "SKIPPED",
          reason: "Already busy on another call",
        });
      }
      continue;
    }

    if (params.requiredTier === "ALS" && unit.tier === "BLS") {
      if (!allowMciOverflow && audit.length < 12) {
        audit.push({
          unit_id: unit.unit_id,
          base_name: unit.base_name,
          tier: unit.tier,
          distance_km,
          eta_mins,
          decision: "SKIPPED",
          reason: "Lacks ALS ventilator/cardiac paramedic equipment",
        });
      }
      continue;
    }

    if (
      params.requiredTier === "BLS" &&
      unit.tier === "ALS" &&
      !allowAlsForBls &&
      !allowMciOverflow
    ) {
      if (audit.length < 12) {
        audit.push({
          unit_id: unit.unit_id,
          base_name: unit.base_name,
          tier: unit.tier,
          distance_km,
          eta_mins,
          decision: "SKIPPED",
          reason: "Reserved for ALS; closer BLS unit available within 10 km",
        });
      }
      continue;
    }

    selectedEntries.push({ unit, distance_km, eta_mins });
    selectedSet.add(unit.unit_id);
    audit.push({
      unit_id: unit.unit_id,
      base_name: unit.base_name,
      tier: unit.tier,
      distance_km,
      eta_mins,
      decision: "SELECTED",
      reason: `Nearest available ${unit.tier} unit #${selectedEntries.length} (${distance_km} km, ${eta_mins} min pickup ETA)`,
    });
  }

  // Pass 2: MCI overflow backup (if ALS pool exhausted in mass casualty, dispatch nearest available BLS)
  if (allowMciOverflow && selectedEntries.length < targetCount) {
    for (
      let i = 0;
      i < sorted.length && selectedEntries.length < targetCount;
      i++
    ) {
      const { unit, distance_km } = sorted[i];
      if (unit.status !== "AVAILABLE" || selectedSet.has(unit.unit_id)) continue;
      const eta_mins = etaFor(i, distance_km);
      selectedEntries.push({ unit, distance_km, eta_mins });
      selectedSet.add(unit.unit_id);
      audit.push({
        unit_id: unit.unit_id,
        base_name: unit.base_name,
        tier: unit.tier,
        distance_km,
        eta_mins,
        decision: "SELECTED",
        reason: `MCI overflow backup ${unit.tier} unit #${selectedEntries.length} (${distance_km} km, ${eta_mins} min pickup ETA)`,
      });
    }
  }

  if (selectedEntries.length === 0) {
    return {
      assigned_units: [],
      assigned_unit: null,
      pickup_distance_km: null,
      pickup_eta_mins: null,
      ambulance_audit: audit.slice(0, 8),
    };
  }

  const assigned_units: AssignedAmbulanceInfo[] = selectedEntries.map(
    ({ unit, distance_km, eta_mins }) => {
      unit.status = "DISPATCHED";
      unit.assigned_incident_id = params.incidentId;
      return {
        unit_id: unit.unit_id,
        base_name: unit.base_name,
        district: unit.district,
        latitude: unit.latitude,
        longitude: unit.longitude,
        tier: unit.tier,
        pickup_distance_km: distance_km,
        pickup_eta_mins: eta_mins,
      };
    }
  );

  return {
    assigned_units,
    assigned_unit: assigned_units[0],
    pickup_distance_km: assigned_units[0].pickup_distance_km,
    pickup_eta_mins: assigned_units[0].pickup_eta_mins,
    ambulance_audit: audit,
  };
}

export async function assignNearestAvailableAmbulance(params: {
  accidentLat: number;
  accidentLng: number;
  requiredTier: AmbulanceTier;
  incidentId: string;
}): Promise<{
  assigned_unit: AssignedAmbulanceInfo | null;
  pickup_distance_km: number | null;
  pickup_eta_mins: number | null;
  ambulance_audit: AmbulanceAuditEntry[];
}> {
  const res = await assignMultipleNearestAvailableAmbulances({
    ...params,
    count: 1,
    allowMciOverflow: false,
  });
  return {
    assigned_unit: res.assigned_unit,
    pickup_distance_km: res.pickup_distance_km,
    pickup_eta_mins: res.pickup_eta_mins,
    ambulance_audit: res.ambulance_audit,
  };
}
