import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const TS_SOURCE = path.join(ROOT, "src", "data", "tnHospitals.ts");
const JSON_OUT = path.join(ROOT, "src", "data", "tnHospitals.json");

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// 3 regional Tamil Nadu bounding boxes (South, Central, North) for batched Overpass queries
const REGIONAL_BOXES = [
  { name: "North TN", bbox: [11.8, 77.8, 13.5, 80.4] },
  { name: "Central & West TN", bbox: [10.2, 76.5, 11.9, 79.9] },
  { name: "South TN", bbox: [8.0, 77.0, 10.4, 79.4] },
];

function extractSeedsFromTs() {
  const src = fs.readFileSync(TS_SOURCE, "utf-8");
  // Parse the array literal from TN_HOSPITAL_SEEDS using a quick TS-to-JSON transform
  const match = src.match(/export const TN_HOSPITAL_SEEDS[^=]*=\s*(\[[\s\S]*?\n\]);/);
  if (!match) {
    throw new Error("Could not parse TN_HOSPITAL_SEEDS from tnHospitals.ts");
  }
  const TAEI_L1_FULL = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "cardiology", "burns",
    "pediatrics_picu", "general_er",
  ];
  const TAEI_GMC_CAPS = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "general_er",
  ];
  const TERTIARY_PRIVATE_CAPS = [
    "trauma_l1", "neurosurgery", "ct_24x7", "icu", "blood_bank",
    "emergency_ot", "orthopaedics", "spine", "cardiology",
    "pediatrics_picu", "general_er",
  ];

  const fn = new Function(
    "TAEI_L1_FULL",
    "TAEI_GMC_CAPS",
    "TERTIARY_PRIVATE_CAPS",
    `return ${match[1]};`
  );
  return fn(TAEI_L1_FULL, TAEI_GMC_CAPS, TERTIARY_PRIVATE_CAPS);
}

async function queryOverpassRegion(region) {
  const [s, w, n, e] = region.bbox;
  const query = `[out:json][timeout:30];(node["amenity"="hospital"](${s},${w},${n},${e});way["amenity"="hospital"](${s},${w},${n},${e});relation["amenity"="hospital"](${s},${w},${n},${e}););out center tags;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 32000);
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

      if (!res.ok) {
        console.warn(`[Seed] Overpass ${endpoint} (${region.name}) HTTP ${res.status}`);
        continue;
      }

      const data = await res.json();
      const elements = (data.elements || [])
        .map((el) => {
          const lat = el.lat ?? el.center?.lat;
          const lng = el.lon ?? el.center?.lon;
          const name = el.tags?.name || el.tags?.["name:en"] || "";
          if (typeof lat !== "number" || typeof lng !== "number" || !name) {
            return null;
          }
          return { lat, lng, name: name.toLowerCase(), rawName: name };
        })
        .filter(Boolean);

      console.log(`[Seed] ${region.name}: ${elements.length} OSM hospitals fetched`);
      return elements;
    } catch (err) {
      console.warn(`[Seed] Overpass ${endpoint} (${region.name}) error:`, err.message);
    }
  }
  return [];
}

function insideBox(lat, lng, bbox) {
  const [s, w, n, e] = bbox;
  return lat >= s - 0.05 && lat <= n + 0.05 && lng >= w - 0.05 && lng <= e + 0.05;
}

async function nominatimFallback(seed) {
  const [s, w, n, e] = seed.bbox;
  for (const term of seed.searchTerms) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        `${term} ${seed.district} Tamil Nadu`
      )}&viewbox=${w},${n},${e},${s}&bounded=1&limit=1`;
      const res = await fetch(url, {
        headers: { "User-Agent": "JeevanVoice-Emergency-Dispatch/1.0" },
      });
      if (res.ok) {
        const arr = await res.json();
        if (arr?.[0]) {
          return {
            lat: Number(arr[0].lat),
            lng: Number(arr[0].lon),
          };
        }
      }
      await new Promise((r) => setTimeout(r, 1100));
    } catch {
      // ignore
    }
  }
  return null;
}

async function main() {
  const seeds = extractSeedsFromTs();
  console.log(`[Seed] Loaded ${seeds.length} curated Tamil Nadu trauma institutions.`);

  const osmPool = [];
  for (const region of REGIONAL_BOXES) {
    const items = await queryOverpassRegion(region);
    osmPool.push(...items);
  }

  const verified = [];
  const unresolved = [];

  for (const seed of seeds) {
    const match = osmPool.find(
      (el) =>
        insideBox(el.lat, el.lng, seed.bbox) &&
        seed.searchTerms.some((t) => el.name.includes(t.toLowerCase()))
    );

    if (match) {
      verified.push({
        id: seed.id,
        name: seed.name,
        shortName: seed.shortName,
        district: seed.district,
        zone: seed.zone,
        lat: Number(match.lat.toFixed(6)),
        lng: Number(match.lng.toFixed(6)),
        capabilities: seed.capabilities,
        capability_source: seed.capability_source,
        capability_verified: true,
        phone: seed.phone,
      });
    } else {
      unresolved.push(seed);
    }
  }

  if (unresolved.length > 0) {
    console.log(
      `[Seed] Resolving ${unresolved.length} remaining institutions via polite Nominatim lookup...`
    );
    for (const seed of unresolved) {
      const coords = await nominatimFallback(seed);
      if (coords) {
        verified.push({
          id: seed.id,
          name: seed.name,
          shortName: seed.shortName,
          district: seed.district,
          zone: seed.zone,
          lat: Number(coords.lat.toFixed(6)),
          lng: Number(coords.lng.toFixed(6)),
          capabilities: seed.capabilities,
          capability_source: seed.capability_source,
          capability_verified: true,
          phone: seed.phone,
        });
      } else {
        console.warn(`[Seed] Omitted unverified institution: ${seed.name}`);
      }
    }
  }

  fs.writeFileSync(JSON_OUT, JSON.stringify(verified, null, 2), "utf-8");
  const districts = new Set(verified.map((h) => h.district));
  console.log(
    `[Seed] Wrote ${verified.length} verified hospitals across ${districts.size} districts to ${JSON_OUT}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
