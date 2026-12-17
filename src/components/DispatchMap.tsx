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
    stabilizationName?: string | null;
  } | null>(null);

  // Initialize Leaflet map + static TN verified hospital pins once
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
        radius: 5,
        fillColor: "#10B981",
        color: "#FFFFFF",
        weight: 1.5,
        opacity: 0.9,
        fillOpacity: 0.9,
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

  // Update incident pin, accuracy ring, and OSRM route without flickering on polling ticks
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
    const accuracy = selectedIncident.accuracy ?? 0;
    const routeKey = `${selectedIncident.id}:${incLat.toFixed(5)}:${incLng.toFixed(
      5
    )}:${hospLat.toFixed(5)}:${hospLng.toFixed(5)}:${Math.round(accuracy)}`;

    if (lastRouteKeyRef.current === routeKey) {
      return;
    }
    lastRouteKeyRef.current = routeKey;
    group.clearLayers();

    // Translucent GPS accuracy ring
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

    // Incident pin
    const incidentMarker = L.circleMarker([incLat, incLng], {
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
    incidentMarker.bindTooltip(
      `${selectedIncident.incident_label ?? "Incident"} · ${
        selectedIncident.severity
      } (${selectedIncident.victim_count} victims)`,
      { direction: "top" }
    );
    incidentMarker.addTo(group);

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

    const drawRoute = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${incLng},${incLat};${hospLng},${hospLat}?overview=full&geometries=geojson`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error("OSRM failed");
        const data = (await res.json()) as {
          routes?: {
            duration: number;
            distance: number;
            geometry: { coordinates: [number, number][] };
          }[];
        };

        const route = data.routes?.[0];
        if (!route || cancelled) throw new Error("No route");

        const latLngs: [number, number][] = route.geometry.coordinates.map(
          ([lng, lat]) => [lat, lng]
        );
        const polyline = L.polyline(latLngs, {
          color: "#FFFFFF",
          weight: 4,
          opacity: 0.9,
        }).addTo(group);

        map.fitBounds(polyline.getBounds(), { padding: [60, 60] });
        setRouteInfo({
          hospitalName: hospName,
          provenance,
          etaMinutes: Math.max(3, Math.round(route.duration / 60)),
          distanceKm: Number((route.distance / 1000).toFixed(1)),
          stabilizationName: stabName,
        });
      } catch {
        clearTimeout(timer);
        if (cancelled) return;
        const fallbackLine = L.polyline(
          [
            [incLat, incLng],
            [hospLat, hospLng],
          ],
          {
            color: "#FFFFFF",
            weight: 3,
            dashArray: "6 6",
            opacity: 0.85,
          }
        ).addTo(group);
        map.fitBounds(fallbackLine.getBounds(), { padding: [60, 60] });
        setRouteInfo({
          hospitalName: hospName,
          provenance,
          etaMinutes: fallbackEta,
          distanceKm: fallbackDist,
          stabilizationName: stabName,
        });
      }
    };

    drawRoute();

    return () => {
      cancelled = true;
    };
  }, [selectedIncident]);

  return (
    <div className="relative h-full w-full bg-[#041A3B]">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Floating Pure White Hospital ETA Card */}
      {routeInfo && (
        <div className="absolute right-5 bottom-5 z-[500] w-80 rounded-3xl bg-white p-4 text-[#041A3B] shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">
              {routeInfo.provenance}
            </span>
            <span className="font-mono-telemetry text-xs font-semibold text-[#041A3B]">
              ETA {routeInfo.etaMinutes} min
            </span>
          </div>
          <p className="mt-1.5 text-sm font-semibold leading-snug">
            {routeInfo.hospitalName}
          </p>
          {routeInfo.distanceKm > 0 && (
            <p className="font-mono-telemetry mt-0.5 text-xs text-slate-500">
              {routeInfo.distanceKm} km driving route
            </p>
          )}
          {routeInfo.stabilizationName && (
            <p className="mt-1.5 rounded-xl bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
              Stabilization ER: {routeInfo.stabilizationName}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
