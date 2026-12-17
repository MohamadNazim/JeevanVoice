"use client";

import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Incident } from "@/types/incident";
import { MAP_INITIAL_VIEW, NH45_HOSPITALS } from "@/lib/hospitals";

interface DispatchMapProps {
  selectedIncident: Incident | null;
}

export default function DispatchMap({ selectedIncident }: DispatchMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [routeInfo, setRouteInfo] = useState<{
    hospitalName: string;
    etaMinutes: number;
    distanceKm: number;
  } | null>(null);

  // Initialize Leaflet map once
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

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Plot hospitals, incident pin, and OSRM route
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Plot all 5 NH-45 trauma hospitals
    NH45_HOSPITALS.forEach((h) => {
      const marker = L.circleMarker([h.lat, h.lng], {
        radius: 7,
        fillColor: "#10B981",
        color: "#FFFFFF",
        weight: 2,
        opacity: 1,
        fillOpacity: 0.95,
      });
      marker.bindTooltip(`${h.shortName} (${h.traumaLevel})`, {
        direction: "top",
      });
      marker.addTo(group);
    });

    if (
      !selectedIncident ||
      selectedIncident.latitude === null ||
      selectedIncident.longitude === null ||
      selectedIncident.hospital_lat === null ||
      selectedIncident.hospital_lng === null ||
      !selectedIncident.nearest_hospital
    ) {
      setRouteInfo(null);
      return;
    }

    const incLat = selectedIncident.latitude;
    const incLng = selectedIncident.longitude;
    const hospLat = selectedIncident.hospital_lat;
    const hospLng = selectedIncident.hospital_lng;
    const hospName = selectedIncident.nearest_hospital;
    const fallbackEta = selectedIncident.eta_minutes ?? 10;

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
      `Incident · ${selectedIncident.severity} (${selectedIncident.victim_count} victims)`,
      { direction: "top" }
    );
    incidentMarker.addTo(group);

    let cancelled = false;

    const drawRoute = async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${incLng},${incLat};${hospLng},${hospLat}?overview=full&geometries=geojson`;
        const res = await fetch(url);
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
          etaMinutes: Math.max(3, Math.round(route.duration / 60)),
          distanceKm: Number((route.distance / 1000).toFixed(1)),
        });
      } catch {
        if (cancelled) return;
        // Straight-line fallback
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
          etaMinutes: fallbackEta,
          distanceKm: 0,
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
        <div className="absolute right-5 bottom-5 z-[500] w-72 rounded-3xl bg-white p-4 text-[#041A3B] shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
              Nearest Trauma Center
            </span>
            <span className="font-mono-telemetry text-xs font-semibold text-[#041A3B]">
              ETA {routeInfo.etaMinutes} min
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold leading-snug">
            {routeInfo.hospitalName}
          </p>
          {routeInfo.distanceKm > 0 && (
            <p className="font-mono-telemetry mt-1 text-xs text-slate-500">
              {routeInfo.distanceKm} km via NH-45
            </p>
          )}
        </div>
      )}
    </div>
  );
}
