import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const TS_SOURCE = path.join(ROOT, "src", "data", "tnHospitals.ts");
const JSON_OUT = path.join(ROOT, "src", "data", "tnHospitals.json");

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseTsData() {
  const src = fs.readFileSync(TS_SOURCE, "utf-8");

  const distMatch = src.match(
    /export const DISTRICT_CENTERS[^=]*=\s*(\{[\s\S]*?\n\});/
  );
  const seedsMatch = src.match(
    /export const TN_HOSPITAL_SEEDS[^=]*=\s*(\[[\s\S]*?\n\]);/
  );
  if (!distMatch || !seedsMatch) {
    throw new Error("Could not parse DISTRICT_CENTERS or TN_HOSPITAL_SEEDS");
  }

  const DISTRICT_CENTERS = new Function(`return ${distMatch[1]};`)();

  const TAEI_L1_FULL = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "cardiology", "burns",
    "pediatrics_picu", "general_er",
  ];
  const TAEI_GMC_CAPS = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "general_er",
  ];
  const TAEI_DHQ_CAPS = [
    "icu", "ct_24x7", "blood_bank", "emergency_ot", "orthopaedics", "general_er",
  ];
  const TAEI_TALUK_CAPS = ["orthopaedics", "general_er"];
  const TERTIARY_PRIVATE_CAPS = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "cardiology",
    "pediatrics_picu", "general_er",
  ];
  const SUBURBAN_TRAUMA_CAPS = [
    "trauma_l1", "ct_24x7", "icu", "blood_bank", "emergency_ot",
    "orthopaedics", "general_er",
  ];

  function seed(
    id,
    name,
    shortName,
    district,
    zone,
    searchTerms,
    capabilities,
    capability_source = "verified_taei"
  ) {
    return {
      id,
      name,
      shortName,
      district,
      zone,
      searchTerms,
      capabilities,
      capability_source,
      capability_verified: true,
      icu_beds_available: capabilities.includes("icu") ? 6 : 0,
      specialists_on_call: capabilities.includes("neurosurgery")
        ? ["Trauma Surgeon", "Neurosurgeon", "Intensivist"]
        : capabilities.includes("icu")
        ? ["Emergency Physician", "Orthopaedic Surgeon"]
        : ["Duty Medical Officer"],
    };
  }

  const fn = new Function(
    "TAEI_L1_FULL",
    "TAEI_GMC_CAPS",
    "TAEI_DHQ_CAPS",
    "TAEI_TALUK_CAPS",
    "TERTIARY_PRIVATE_CAPS",
    "SUBURBAN_TRAUMA_CAPS",
    "seed",
    `return ${seedsMatch[1]};`
  );

  const seeds = fn(
    TAEI_L1_FULL,
    TAEI_GMC_CAPS,
    TAEI_DHQ_CAPS,
    TAEI_TALUK_CAPS,
    TERTIARY_PRIVATE_CAPS,
    SUBURBAN_TRAUMA_CAPS,
    seed
  );

  return { DISTRICT_CENTERS, seeds };
}

function passesSanityGuard(lat, lng, district, DISTRICT_CENTERS) {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    Number.isNaN(lat) ||
    Number.isNaN(lng)
  ) {
    return { ok: false, reason: "Non-numeric coordinates" };
  }
  if (lat < 8.0 || lat > 13.6 || lng < 76.2 || lng > 80.4) {
    return { ok: false, reason: `Outside TN bounds (${lat}, ${lng})` };
  }
  const center = DISTRICT_CENTERS[district];
  if (center) {
    const distKm = haversineKm(lat, lng, center[0], center[1]);
    if (distKm > 60) {
      return {
        ok: false,
        reason: `${distKm.toFixed(1)} km from ${district} HQ (>60 km limit)`,
      };
    }
  }
  return { ok: true };
}

async function nominatimResolve(seed, DISTRICT_CENTERS) {
  const center = DISTRICT_CENTERS[seed.district] || [11.1271, 78.6569];
  const [cLat, cLng] = center;
  // Tight ~60km viewbox around district center
  const viewbox = `${(cLng - 0.65).toFixed(2)},${(cLat + 0.65).toFixed(2)},${(
    cLng + 0.65
  ).toFixed(2)},${(cLat - 0.65).toFixed(2)}`;

  for (const term of seed.searchTerms) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        `${term} ${seed.district} Tamil Nadu`
      )}&viewbox=${viewbox}&bounded=1&limit=1`;
      const res = await fetch(url, {
        headers: { "User-Agent": "JeevanVoice-Emergency-Dispatch/1.0" },
      });
      if (res.ok) {
        const arr = await res.json();
        if (arr?.[0]) {
          const lat = Number(arr[0].lat);
          const lng = Number(arr[0].lon);
          const check = passesSanityGuard(lat, lng, seed.district, DISTRICT_CENTERS);
          if (check.ok) {
            return { lat, lng };
          }
          console.warn(`[SanityGuard] Rejected ${seed.shortName}: ${check.reason}`);
        }
      }
      await new Promise((r) => setTimeout(r, 1050));
    } catch {
      // ignore
    }
  }
  return null;
}

async function main() {
  const { DISTRICT_CENTERS, seeds } = parseTsData();
  console.log(`[Seed] Loaded ${seeds.length} curated Tamil Nadu trauma institutions.`);

  const existingMap = new Map();
  if (fs.existsSync(JSON_OUT)) {
    try {
      const prev = JSON.parse(fs.readFileSync(JSON_OUT, "utf-8"));
      for (const h of prev) {
        existingMap.set(h.id, h);
      }
    } catch {
      // ignore
    }
  }

  const verified = [];
  let reusedCount = 0;
  let resolvedCount = 0;
  let rejectedCount = 0;

  for (const s of seeds) {
    const prev = existingMap.get(s.id);
    if (
      prev &&
      passesSanityGuard(prev.lat, prev.lng, s.district, DISTRICT_CENTERS).ok
    ) {
      verified.push({
        id: s.id,
        name: s.name,
        shortName: s.shortName,
        district: s.district,
        zone: s.zone,
        lat: prev.lat,
        lng: prev.lng,
        capabilities: s.capabilities,
        capability_source: s.capability_source,
        capability_verified: true,
        er_status: "AVAILABLE",
        icu_beds_available: s.icu_beds_available ?? 4,
        specialists_on_call: s.specialists_on_call ?? ["Trauma Surgeon"],
        ambulance_bay_available: true,
      });
      reusedCount += 1;
      continue;
    }

    const coords = await nominatimResolve(s, DISTRICT_CENTERS);
    if (coords) {
      verified.push({
        id: s.id,
        name: s.name,
        shortName: s.shortName,
        district: s.district,
        zone: s.zone,
        lat: Number(coords.lat.toFixed(6)),
        lng: Number(coords.lng.toFixed(6)),
        capabilities: s.capabilities,
        capability_source: s.capability_source,
        capability_verified: true,
        er_status: "AVAILABLE",
        icu_beds_available: s.icu_beds_available ?? 4,
        specialists_on_call: s.specialists_on_call ?? ["Trauma Surgeon"],
        ambulance_bay_available: true,
      });
      resolvedCount += 1;
    } else {
      rejectedCount += 1;
      console.warn(`[Seed] Omitted unverified/rejected: ${s.name} (${s.district})`);
    }
  }

  fs.writeFileSync(JSON_OUT, JSON.stringify(verified, null, 2), "utf-8");
  const districts = new Set(verified.map((h) => h.district));
  console.log(
    `[Seed] Done: ${verified.length} verified hospitals across ${districts.size} districts (reused=${reusedCount}, newlyResolved=${resolvedCount}, omitted=${rejectedCount}).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
