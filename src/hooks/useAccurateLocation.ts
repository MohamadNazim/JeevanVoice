"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { haversineKm } from "@/lib/hospitals";

export interface AccurateGpsFix {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
}

export function useAccurateLocation(
  onSyncLocation?: (params: {
    lat: number;
    lng: number;
    accuracy: number;
    isManualPin: boolean;
    locationName: string | null;
  }) => Promise<void> | void
) {
  const [gpsFix, setGpsFix] = useState<AccurateGpsFix | null>(null);
  const [locationName, setLocationName] = useState<string | null>(null);
  const [gpsUnavailable, setGpsUnavailable] = useState(false);
  const [isManualPin, setIsManualPin] = useState(false);

  const gpsFixRef = useRef<AccurateGpsFix | null>(null);
  const isManualPinRef = useRef(false);
  const locationNameRef = useRef<string | null>(null);
  const lastSyncAtRef = useRef<number>(0);
  const lastSyncedFixRef = useRef<AccurateGpsFix | null>(null);
  const onSyncRef = useRef(onSyncLocation);

  useEffect(() => {
    onSyncRef.current = onSyncLocation;
  }, [onSyncLocation]);

  useEffect(() => {
    gpsFixRef.current = gpsFix;
  }, [gpsFix]);

  useEffect(() => {
    isManualPinRef.current = isManualPin;
  }, [isManualPin]);

  useEffect(() => {
    locationNameRef.current = locationName;
  }, [locationName]);

  const syncWithThrottle = useCallback(
    async (fix: AccurateGpsFix, manual: boolean, force = false) => {
      const now = Date.now();
      const prev = lastSyncedFixRef.current;
      const movedMeters = prev
        ? haversineKm(prev.lat, prev.lng, fix.lat, fix.lng) * 1000
        : Infinity;
      const accuracyImproved30Pct =
        prev && fix.accuracy <= prev.accuracy * 0.7;

      if (
        !force &&
        prev &&
        now - lastSyncAtRef.current < 5000 &&
        !accuracyImproved30Pct
      ) {
        return;
      }

      if (!force && prev && movedMeters < 20 && !accuracyImproved30Pct) {
        return;
      }

      lastSyncAtRef.current = now;
      lastSyncedFixRef.current = fix;

      let resolvedName = locationNameRef.current;
      try {
        const res = await fetch(`/api/geocode?lat=${fix.lat}&lon=${fix.lng}`);
        if (res.ok) {
          const data = (await res.json()) as { location_name?: string | null };
          if (data.location_name) {
            resolvedName = data.location_name;
            setLocationName(data.location_name);
          }
        }
      } catch {
        // keep existing or null
      }

      if (onSyncRef.current) {
        await onSyncRef.current({
          lat: fix.lat,
          lng: fix.lng,
          accuracy: fix.accuracy,
          isManualPin: manual,
          locationName: resolvedName,
        });
      }
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      setGpsUnavailable(true);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (isManualPinRef.current) return;

        const { latitude, longitude, accuracy } = pos.coords;
        const ts = pos.timestamp || Date.now();
        const prev = gpsFixRef.current;

        // Discard coarse jumps (>500m) once a better fix exists
        if (prev && accuracy > 500 && prev.accuracy < accuracy) {
          return;
        }

        if (prev) {
          const distMeters =
            haversineKm(prev.lat, prev.lng, latitude, longitude) * 1000;
          const dtSec = Math.max(0.5, (ts - prev.timestamp) / 1000);
          const speedMps = distMeters / dtSec;

          // Discard impossible speed spikes (>50 m/s)
          if (speedMps > 50 && accuracy >= prev.accuracy) {
            return;
          }

          const improvesAccuracy = accuracy < prev.accuracy;
          const preciseAndMoved = accuracy <= 100 && distMeters >= 15;
          if (!improvesAccuracy && !preciseAndMoved) {
            return;
          }
        }

        const nextFix: AccurateGpsFix = {
          lat: latitude,
          lng: longitude,
          accuracy,
          timestamp: ts,
        };
        setGpsFix(nextFix);
        setGpsUnavailable(false);
        syncWithThrottle(nextFix, false, !prev);
      },
      () => {
        if (!gpsFixRef.current && !isManualPinRef.current) {
          setGpsUnavailable(true);
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [syncWithThrottle]);

  const setManualPin = useCallback(
    async (lat: number, lng: number) => {
      const manualFix: AccurateGpsFix = {
        lat,
        lng,
        accuracy: 5,
        timestamp: Date.now(),
      };
      setIsManualPin(true);
      setGpsUnavailable(false);
      setGpsFix(manualFix);
      await syncWithThrottle(manualFix, true, true);
    },
    [syncWithThrottle]
  );

  return {
    gpsFix,
    locationName,
    gpsUnavailable,
    isManualPin,
    setManualPin,
  };
}
