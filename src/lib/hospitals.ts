import { TraumaHospital } from "@/types/incident";

export const MAP_INITIAL_VIEW = {
  latitude: 12.8231,
  longitude: 80.0444,
  zoom: 11,
};

export const NH45_HOSPITALS: TraumaHospital[] = [
  {
    id: "srm-medical",
    name: "SRM Medical College Hospital",
    shortName: "SRM Medical College",
    lat: 12.8231,
    lng: 80.0444,
    traumaLevel: "Level 1 Trauma",
    phone: "044-47432300",
  },
  {
    id: "chengalpattu-govt",
    name: "Chengalpattu Govt Medical College",
    shortName: "Chengalpattu Govt",
    lat: 12.6819,
    lng: 79.9888,
    traumaLevel: "Level 1 Trauma",
    phone: "044-27428301",
  },
  {
    id: "hindu-mission",
    name: "Hindu Mission Hospital Tambaram",
    shortName: "Hindu Mission",
    lat: 12.9249,
    lng: 80.1165,
    traumaLevel: "Level 2 Trauma",
    phone: "044-22262244",
  },
  {
    id: "rela-chromepet",
    name: "Rela Hospital Chromepet",
    shortName: "Rela Hospital",
    lat: 12.9516,
    lng: 80.1462,
    traumaLevel: "Level 1 Trauma",
    phone: "044-66667777",
  },
  {
    id: "miot-international",
    name: "MIOT International",
    shortName: "MIOT International",
    lat: 13.0213,
    lng: 80.1852,
    traumaLevel: "Level 1 Trauma",
    phone: "044-42002288",
  },
];

export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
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

export function findNearestHospital(lat: number, lng: number): {
  hospital: TraumaHospital;
  distanceKm: number;
  etaMinutes: number;
} {
  let nearest = NH45_HOSPITALS[0];
  let minDistance = haversineKm(lat, lng, nearest.lat, nearest.lng);

  for (let i = 1; i < NH45_HOSPITALS.length; i++) {
    const candidate = NH45_HOSPITALS[i];
    const dist = haversineKm(lat, lng, candidate.lat, candidate.lng);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = candidate;
    }
  }

  // Approximate highway ambulance speed ~45 km/h with minimum 4 mins
  const etaMinutes = Math.max(4, Math.round((minDistance / 45) * 60));
  return { hospital: nearest, distanceKm: minDistance, etaMinutes };
}
