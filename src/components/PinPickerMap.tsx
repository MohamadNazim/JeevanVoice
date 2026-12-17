"use client";

import React, { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAP_INITIAL_VIEW } from "@/lib/hospitals";

interface PinPickerMapProps {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
}

export default function PinPickerMap({ lat, lng, onChange }: PinPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialLat = lat ?? MAP_INITIAL_VIEW.latitude;
    const initialLng = lng ?? MAP_INITIAL_VIEW.longitude;

    const map = L.map(containerRef.current, {
      center: [initialLat, initialLng],
      zoom: lat !== null ? 15 : 11,
      zoomControl: true,
    });

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 19,
    }).addTo(map);

    const marker = L.circleMarker([initialLat, initialLng], {
      radius: 10,
      fillColor: "#DC2626",
      color: "#FFFFFF",
      weight: 3,
      opacity: 1,
      fillOpacity: 1,
    }).addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      marker.setLatLng(e.latlng);
      onChange(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapRef.current || !markerRef.current) return;
    if (lat !== null && lng !== null) {
      markerRef.current.setLatLng([lat, lng]);
      mapRef.current.setView([lat, lng], Math.max(mapRef.current.getZoom(), 14));
    }
  }, [lat, lng]);

  return <div ref={containerRef} className="h-56 w-full rounded-2xl" />;
}
