import { HospitalRecord } from "@/types/incident";
import tnHospitalsJson from "@/data/tnHospitals.json";

export const MAP_INITIAL_VIEW = {
  latitude: 11.1271,
  longitude: 78.6569,
  zoom: 7,
};

export const TN_VERIFIED_HOSPITALS: HospitalRecord[] =
  tnHospitalsJson as HospitalRecord[];

// Keep NH45_HOSPITALS export for existing DispatchMap until UI pass
export const NH45_HOSPITALS: HospitalRecord[] = TN_VERIFIED_HOSPITALS;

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
  hospital: HospitalRecord;
  distanceKm: number;
  etaMinutes: number;
} {
  let nearest = TN_VERIFIED_HOSPITALS[0];
  let minDistance = haversineKm(lat, lng, nearest.lat, nearest.lng);

  for (let i = 1; i < TN_VERIFIED_HOSPITALS.length; i++) {
    const candidate = TN_VERIFIED_HOSPITALS[i];
    const dist = haversineKm(lat, lng, candidate.lat, candidate.lng);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = candidate;
    }
  }

  const etaMinutes = Math.max(4, Math.round(((minDistance * 1.3) / 45) * 60));
  return { hospital: nearest, distanceKm: minDistance, etaMinutes };
}
