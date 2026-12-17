"use client";

import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Incident } from "@/types/incident";
import { MAP_INITIAL_VIEW, TN_VERIFIED_HOSPITALS } from "@/lib/hospitals";

interface DispatchMapProps {
  selectedIncident: Incident | null;
}

export default function DispatchMap({ selectedIncident }: DispatchMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const hospitalLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const lastRouteKeyRef = useRef<string>("");

  const [routeInfo, setRouteInfo] = useState<{
    hospitalName: string;
    provenance: string;
    etaMinutes: number;
    distanceKm: number;
    pickupUnitId?: string | null;
    pickupBase?: string | null;
    pickupEta?: number | null;
    stabilizationName?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [MAP_INITIAL_VIEW.latitude, MAP_INITIAL_VIEW.longitude],
      zoom: MAP_INITIAL_VIEW.zoom,
      zoomControl: false,
    });

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    L.control.zoom({ position: "topright" }).addTo(map);

    const hospGroup = L.layerGroup().addTo(map);
    TN_VERIFIED_HOSPITALS.forEach((h) => {
      const marker = L.circleMarker([h.lat, h.lng], {
        radius: 4.5,
        fillColor: "#10B981",
        color: "#FFFFFF",
        weight: 1.5,
        opacity: 0.85,
        fillOpacity: 0.85,
      });
      marker.bindTooltip(`${h.shortName} (${h.capability_source})`, {
        direction: "top",
      });
      marker.addTo(hospGroup);
    });

    hospitalLayerRef.current = hospGroup;
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      hospitalLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Plot 3 markers + 2 routes (Ambulance Base -> Scene, Scene -> Receiving Hospital)
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!map || !group) return;

    if (
      !selectedIncident ||
      selectedIncident.latitude === null ||
      selectedIncident.longitude === null ||
      selectedIncident.hospital_lat === null ||
      selectedIncident.hospital_lng === null ||
      !selectedIncident.nearest_hospital
    ) {
      if (lastRouteKeyRef.current !== "") {
        group.clearLayers();
        lastRouteKeyRef.current = "";
        setRouteInfo(null);
      }
      return;
    }

    const incLat = selectedIncident.latitude;
    const incLng = selectedIncident.longitude;
    const hospLat = selectedIncident.hospital_lat;
    const hospLng = selectedIncident.hospital_lng;
    const amb = selectedIncident.assigned_ambulance;
    const accuracy = selectedIncident.accuracy ?? 0;

    const routeKey = `${selectedIncident.id}:${incLat.toFixed(5)}:${incLng.toFixed(
      5
    )}:${hospLat.toFixed(5)}:${hospLng.toFixed(5)}:${amb?.unit_id ?? "none"}:${Math.round(
      accuracy
    )}`;

    if (lastRouteKeyRef.current === routeKey) {
      return;
    }
    lastRouteKeyRef.current = routeKey;
    group.clearLayers();

    // Accuracy ring around scene
    if (accuracy > 0) {
      L.circle([incLat, incLng], {
        radius: Math.min(Math.max(accuracy, 20), 800),
        color: "#FFFFFF",
        weight: 1,
        opacity: 0.35,
        fillColor: "#FFFFFF",
        fillOpacity: 0.1,
      }).addTo(group);
    }

    // Marker 1: Ambulance Base (if assigned)
    if (amb) {
      const ambMarker = L.circleMarker([amb.latitude, amb.longitude], {
        radius: 8,
        fillColor: "#38BDF8",
        color: "#FFFFFF",
        weight: 2.5,
        opacity: 1,
        fillOpacity: 1,
      });
      ambMarker.bindTooltip(
        `${amb.unit_id} (${amb.tier}) · ${amb.base_name}`,
        { direction: "top" }
      );
      ambMarker.addTo(group);
    }

    // Marker 2: Accident Scene
    const sceneMarker = L.circleMarker([incLat, incLng], {
      radius: 10,
      fillColor:
        selectedIncident.severity === "RED"
          ? "#DC2626"
          : selectedIncident.severity === "AMBER"
          ? "#F59E0B"
          : "#10B981",
      color: "#FFFFFF",
      weight: 3,
      opacity: 1,
      fillOpacity: 1,
    });
    sceneMarker.bindTooltip(
      `${selectedIncident.incident_label ?? "Scene"} · ${
        selectedIncident.severity
      } (${selectedIncident.victim_count} victims)`,
      { direction: "top" }
    );
    sceneMarker.addTo(group);

    // Marker 3: Receiving Hospital
    const hospMarker = L.circleMarker([hospLat, hospLng], {
      radius: 9,
      fillColor: "#10B981",
      color: "#FFFFFF",
      weight: 3,
      opacity: 1,
      fillOpacity: 1,
    });
    hospMarker.bindTooltip(`Receiving: ${selectedIncident.nearest_hospital}`, {
      direction: "top",
    });
    hospMarker.addTo(group);

    const hospName = selectedIncident.nearest_hospital;
    const provenance =
      selectedIncident.recommended_hospital?.capability_source === "verified_taei"
        ? "Verified TAEI"
        : selectedIncident.recommended_hospital?.capability_source ===
          "verified_registry"
        ? "Verified Registry"
        : "OSM Unverified";
    const fallbackEta = selectedIncident.eta_minutes ?? 10;
    const fallbackDist = selectedIncident.recommended_hospital?.distance_km ?? 0;
    const stabName = selectedIncident.stabilization_hospital?.shortName ?? null;

    let cancelled = false;

    const fetchOsrmLine = async (
      fromLat: number,
      fromLng: number,
      toLat: number,
      toLng: number
    ): Promise<{
      coords: [number, number][];
      durationMin: number;
      distKm: number;
    } | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2200);
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        const data = (await res.json()) as {
          routes?: {
            duration: number;
            distance: number;
            geometry: { coordinates: [number, number][] };
          }[];
        };
        const route = data.routes?.[0];
        if (!route) return null;
        return {
          coords: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
          durationMin: Math.max(2, Math.round(route.duration / 60)),
          distKm: Number((route.distance / 1000).toFixed(1)),
        };
      } catch {
        clearTimeout(timer);
        return null;
      }
    };

    const drawTwoLegRoutes = async () => {
      const boundsPoints: [number, number][] = [
        [incLat, incLng],
        [hospLat, hospLng],
      ];

      // Leg 1: Ambulance Base -> Scene (dashed sky-blue)
      if (amb) {
        boundsPoints.push([amb.latitude, amb.longitude]);
        const leg1 = await fetchOsrmLine(
          amb.latitude,
          amb.longitude,
          incLat,
          incLng
        );
        if (cancelled) return;
        const leg1Coords = leg1?.coords ?? [
          [amb.latitude, amb.longitude],
          [incLat, incLng],
        ];
        L.polyline(leg1Coords, {
          color: "#38BDF8",
          weight: 3.5,
          dashArray: "7 6",
          opacity: 0.95,
        }).addTo(group);
      }

      // Leg 2: Scene -> Receiving Hospital (solid white)
      const leg2 = await fetchOsrmLine(incLat, incLng, hospLat, hospLng);
      if (cancelled) return;
      const leg2Coords = leg2?.coords ?? [
        [incLat, incLng],
        [hospLat, hospLng],
      ];
      L.polyline(leg2Coords, {
        color: "#FFFFFF",
        weight: 4,
        dashArray: leg2 ? undefined : "6 6",
        opacity: 0.92,
      }).addTo(group);

      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [60, 60] });
      setRouteInfo({
        hospitalName: hospName,
        provenance,
        etaMinutes: leg2?.durationMin ?? fallbackEta,
        distanceKm: leg2?.distKm ?? fallbackDist,
        pickupUnitId: amb?.unit_id ?? null,
        pickupBase: amb?.base_name ?? null,
        pickupEta: amb?.pickup_eta_mins ?? null,
        stabilizationName: stabName,
      });
    };

    drawTwoLegRoutes();

    return () => {
      cancelled = true;
    };
  }, [selectedIncident]);

  return (
    <div className="relative h-full w-full bg-[#041A3B]">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Floating Dark-Glass Two-Leg Route ETA Card */}
      {routeInfo && (
        <div className="absolute right-5 bottom-5 z-[500] w-80 rounded-3xl border border-white/15 bg-[#081E42]/90 p-4 text-white shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
              {routeInfo.provenance}
            </span>
            <span className="font-mono-telemetry text-xs font-semibold text-white">
              Transfer {routeInfo.etaMinutes}m
            </span>
          </div>
          <p className="mt-1.5 text-sm font-semibold leading-snug text-white">
            {routeInfo.hospitalName}
          </p>
          {routeInfo.distanceKm > 0 && (
            <p className="font-mono-telemetry mt-0.5 text-xs text-slate-300">
              {routeInfo.distanceKm} km scene → hospital
            </p>
          )}
          {routeInfo.pickupUnitId && (
            <p className="mt-1.5 rounded-xl border border-sky-400/20 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200">
              Pickup: {routeInfo.pickupUnitId} ({routeInfo.pickupBase} ·{" "}
              {routeInfo.pickupEta}m)
            </p>
          )}
          {routeInfo.stabilizationName && (
            <p className="mt-1.5 rounded-xl border border-amber-400/25 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200">
              Stabilization ER: {routeInfo.stabilizationName}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
