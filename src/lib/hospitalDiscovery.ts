import { HospitalRecord } from "@/types/incident";
import { haversineKm, TN_VERIFIED_HOSPITALS } from "@/lib/hospitals";
import { applyAvailabilityOverride } from "@/lib/hospitalAvailability";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const OVERPASS_TIMEOUT_MS = 3500;
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry {
  expiresAt: number;
  hospitals: HospitalRecord[];
}

const discoveryCache = new Map<string, CacheEntry>();

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(hospital|medical|college|centre|center|govt|government|clinic|speciality)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function isDuplicateOfVerified(
  osmLat: number,
  osmLng: number,
  osmName: string,
  verifiedList: HospitalRecord[]
): boolean {
  const normOsm = normalizeName(osmName);
  return verifiedList.some((v) => {
    const distM = haversineKm(osmLat, osmLng, v.lat, v.lng) * 1000;
    if (distM > 450) return false;
    const normVer = normalizeName(v.name);
    return (
      distM <= 150 ||
      (normOsm.length >= 4 &&
        (normVer.includes(normOsm) || normOsm.includes(normVer)))
    );
  });
}

async function queryOverpassRadius(
  lat: number,
  lng: number,
  radiusMeters: number
): Promise<HospitalRecord[]> {
  const query = `[out:json][timeout:5];(node["amenity"="hospital"](around:${radiusMeters},${lat},${lng});way["amenity"="hospital"](around:${radiusMeters},${lat},${lng}););out center 25;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "JeevanVoice-Emergency-Dispatch/1.0",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) continue;

      const data = (await res.json()) as {
        elements?: {
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }[];
      };

      const results: HospitalRecord[] = [];
      for (const el of data.elements ?? []) {
        const elLat = el.lat ?? el.center?.lat;
        const elLng = el.lon ?? el.center?.lon;
        const name = el.tags?.name || el.tags?.["name:en"];
        if (typeof elLat !== "number" || typeof elLng !== "number" || !name) {
          continue;
        }
        results.push({
          id: `osm-${el.id}`,
          name,
          shortName: name.slice(0, 28),
          district: el.tags?.["addr:district"] || el.tags?.["addr:city"] || "Tamil Nadu",
          zone: "OSM-Live",
          lat: elLat,
          lng: elLng,
          capabilities: ["general_er"],
          capability_source: "unverified_osm",
          capability_verified: false,
          er_status: "AVAILABLE",
          icu_beds_available: 0,
          specialists_on_call: [],
          ambulance_bay_available: true,
        });
      }
      return results;
    } catch {
      clearTimeout(timer);
    }
  }

  return [];
}

export async function discoverNearbyHospitals(
  lat: number,
  lng: number
): Promise<HospitalRecord[]> {
  const verifiedNearby = TN_VERIFIED_HOSPITALS.filter(
    (h) => haversineKm(lat, lng, h.lat, h.lng) <= 120
  ).map(applyAvailabilityOverride);

  // Fast path: if >= 4 verified hospitals exist within 25km, return immediately without blocking on Overpass
  const verifiedClose = verifiedNearby.filter(
    (h) => haversineKm(lat, lng, h.lat, h.lng) <= 25
  );
  if (verifiedClose.length >= 4) {
    return verifiedNearby;
  }

  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return [...verifiedNearby, ...cached.hospitals.map(applyAvailabilityOverride)];
  }

  let osmHits = await queryOverpassRadius(lat, lng, 10000);
  if (osmHits.length < 3) {
    const wider = await queryOverpassRadius(lat, lng, 25000);
    if (wider.length > osmHits.length) {
      osmHits = wider;
    }
  }

  const dedupedOsm = osmHits.filter(
    (osm) => !isDuplicateOfVerified(osm.lat, osm.lng, osm.name, TN_VERIFIED_HOSPITALS)
  );

  discoveryCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    hospitals: dedupedOsm,
  });

  const pool =
    verifiedNearby.length > 0
      ? verifiedNearby
      : TN_VERIFIED_HOSPITALS.map(applyAvailabilityOverride);
  return [...pool, ...dedupedOsm.map(applyAvailabilityOverride)];
}
