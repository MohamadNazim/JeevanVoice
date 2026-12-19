"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Layers } from "lucide-react";
import { DriverStatus, HospitalRecord, Incident } from "@/types/incident";
import { MAP_INITIAL_VIEW, TN_VERIFIED_HOSPITALS } from "@/lib/hospitals";
import { getErStatusStyle, getSeverityStyle } from "@/components/severityTokens";

interface DispatchMapProps {
  selectedIncident: Incident | null;
  hospitals?: HospitalRecord[];
  focusedUnitId?: string | null;
}

function getUnitColorHex(status?: DriverStatus | null): string {
  if (status === "HANDOVER_COMPLETE") return "#10B981";
  if (status === "TRANSPORTING") return "#A855F7";
  if (status === "ARRIVED_ON_SCENE" || status === "ARRIVED_SCENE") return "#F59E0B";
  if (status === "EN_ROUTE" || status === "ACCEPTED" || status === "DISPATCHED")
    return "#38BDF8";
  return "#94A3B8";
}

// Tamil Nadu bounding box (southwest Kanyakumari to northeast Tiruvallur/Chennai)
const TAMIL_NADU_BOUNDS: L.LatLngBoundsExpression = [
  [8.08, 76.23],
  [13.56, 80.35],
];

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function createHospitalDivIcon(
  hospital: HospitalRecord,
  isTarget = false
): L.DivIcon {
  const status = getErStatusStyle(hospital.er_status);
  const size = isTarget ? 28 : 22;
  const ring = isTarget
    ? `box-shadow: 0 0 0 3px rgba(34,197,94,0.35), 0 4px 12px rgba(0,0,0,0.6);`
    : `box-shadow: 0 2px 8px rgba(0,0,0,0.55);`;

  return L.divIcon({
    className: "jv-hospital-marker",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:7px;background:#071426;border:2px solid ${status.hex};display:flex;align-items:center;justify-content:center;${ring}color:${status.hex};font-weight:800;font-size:${
      isTarget ? 13 : 11
    }px;font-family:'Plus Jakarta Sans',sans-serif;line-height:1;">H</div>`,
  });
}

function createClusterDivIcon(count: number, hasDivert: boolean): L.DivIcon {
  const borderColor = hasDivert ? "#F59E0B" : "#22D3EE";
  return L.divIcon({
    className: "jv-cluster-marker",
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div style="width:34px;height:34px;border-radius:9999px;background:rgba(12,30,56,0.94);border:2px solid ${borderColor};box-shadow:0 0 14px rgba(34,211,238,0.28);display:flex;align-items:center;justify-content:center;color:#F8FAFC;font-weight:700;font-size:12px;font-family:'JetBrains Mono',monospace;">${count}</div>`,
  });
}

function createAmbulanceDivIcon(colorHex = "#22D3EE"): L.DivIcon {
  return L.divIcon({
    className: "jv-ambulance-marker",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    html: `<div style="width:32px;height:32px;border-radius:10px;background:#071426;border:2px solid ${colorHex};box-shadow:0 0 14px ${colorHex}66;display:flex;align-items:center;justify-content:center;">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${colorHex}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 17h4V5H2v12h3"/>
        <path d="M14 9h4l4 4v4h-3"/>
        <circle cx="7" cy="17" r="2"/>
        <circle cx="17" cy="17" r="2"/>
        <path d="M6 9v4M4 11h4" stroke="#EF4444" stroke-width="2.2"/>
      </svg>
    </div>`,
  });
}

function createSceneDivIcon(severityColor: string): L.DivIcon {
  return L.divIcon({
    className: "jv-scene-marker",
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
      <span class="jv-scene-pulse" style="position:absolute;inset:2px;border-radius:9999px;background:${severityColor};opacity:0.45;"></span>
      <span style="position:relative;width:18px;height:18px;border-radius:9999px;background:${severityColor};border:2.5px solid #F8FAFC;box-shadow:0 0 14px ${severityColor};"></span>
    </div>`,
  });
}

function buildHospitalPopupHtml(h: HospitalRecord): string {
  const status = getErStatusStyle(h.er_status);
  return `<div style="min-width:190px;font-family:'Plus Jakarta Sans',sans-serif;">
    <div style="font-weight:700;font-size:13px;color:#F8FAFC;margin-bottom:4px;">${h.shortName}</div>
    <div style="font-size:12px;color:#CBD5E1;margin-bottom:6px;">${h.district} · ${h.capability_source.replace("_", " ")}</div>
    <div style="display:flex;gap:6px;align-items:center;font-size:12px;">
      <span style="padding:2px 8px;border-radius:9999px;background:rgba(255,255,255,0.08);border:1px solid ${status.hex};color:${status.hex};font-weight:700;">${status.label}</span>
      <span style="color:#CBD5E1;">ICU: <strong style="color:#F8FAFC;">${h.icu_beds_available}</strong></span>
    </div>
  </div>`;
}

export default function DispatchMap({
  selectedIncident,
  hospitals,
  focusedUnitId,
}: DispatchMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const hospitalLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const lastRouteKeyRef = useRef<string>("");
  const hospitalsDataRef = useRef<HospitalRecord[]>(
    hospitals && hospitals.length > 0 ? hospitals : TN_VERIFIED_HOSPITALS
  );

  const [legendOpen, setLegendOpen] = useState(true);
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

  const renderHospitalMarkers = useCallback(() => {
    const map = mapRef.current;
    const hospGroup = hospitalLayerRef.current;
    if (!map || !hospGroup) return;

    hospGroup.clearLayers();
    const list = hospitalsDataRef.current;
    const zoom = map.getZoom();

    // Unclustered at zoom >= 11; lightweight screen-pixel clustering when zoomed out
    if (zoom >= 11) {
      list.forEach((h) => {
        const marker = L.marker([h.lat, h.lng], {
          icon: createHospitalDivIcon(h, false),
        });
        marker.bindTooltip(
          `${h.shortName} · ${getErStatusStyle(h.er_status).label} (ICU ${h.icu_beds_available})`,
          { direction: "top" }
        );
        marker.bindPopup(buildHospitalPopupHtml(h));
        marker.addTo(hospGroup);
      });
      return;
    }

    const clusters: {
      centerLat: number;
      centerLng: number;
      px: number;
      py: number;
      items: HospitalRecord[];
    }[] = [];

    const CLUSTER_RADIUS_PX = 44;

    list.forEach((h) => {
      const pt = map.latLngToLayerPoint([h.lat, h.lng]);
      let matched: (typeof clusters)[number] | null = null;

      for (const c of clusters) {
        const dx = c.px - pt.x;
        const dy = c.py - pt.y;
        if (dx * dx + dy * dy <= CLUSTER_RADIUS_PX * CLUSTER_RADIUS_PX) {
          matched = c;
          break;
        }
      }

      if (matched) {
        matched.items.push(h);
        const n = matched.items.length;
        matched.centerLat =
          matched.items.reduce((s, x) => s + x.lat, 0) / n;
        matched.centerLng =
          matched.items.reduce((s, x) => s + x.lng, 0) / n;
      } else {
        clusters.push({
          centerLat: h.lat,
          centerLng: h.lng,
          px: pt.x,
          py: pt.y,
          items: [h],
        });
      }
    });

    clusters.forEach((cluster) => {
      if (cluster.items.length === 1) {
        const h = cluster.items[0];
        const marker = L.marker([h.lat, h.lng], {
          icon: createHospitalDivIcon(h, false),
        });
        marker.bindTooltip(
          `${h.shortName} · ${getErStatusStyle(h.er_status).label} (ICU ${h.icu_beds_available})`,
          { direction: "top" }
        );
        marker.bindPopup(buildHospitalPopupHtml(h));
        marker.addTo(hospGroup);
      } else {
        const hasDivert = cluster.items.some((x) => x.er_status !== "AVAILABLE");
        const clusterMarker = L.marker([cluster.centerLat, cluster.centerLng], {
          icon: createClusterDivIcon(cluster.items.length, hasDivert),
        });
        clusterMarker.bindTooltip(
          `${cluster.items.length} Tamil Nadu Hospitals — Click to zoom`,
          { direction: "top" }
        );
        clusterMarker.on("click", () => {
          const bounds = L.latLngBounds(
            cluster.items.map((x) => [x.lat, x.lng] as [number, number])
          );
          map.fitBounds(bounds, { padding: [50, 50], maxZoom: 12 });
        });
        clusterMarker.addTo(hospGroup);
      }
    });
  }, []);

  useEffect(() => {
    if (hospitals && hospitals.length > 0) {
      hospitalsDataRef.current = hospitals;
      renderHospitalMarkers();
    }
  }, [hospitals, renderHospitalMarkers]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [MAP_INITIAL_VIEW.latitude, MAP_INITIAL_VIEW.longitude],
      zoom: MAP_INITIAL_VIEW.zoom,
      zoomControl: false,
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    L.control.zoom({ position: "topright" }).addTo(map);

    const hospGroup = L.layerGroup().addTo(map);
    hospitalLayerRef.current = hospGroup;
    routeLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    // Default view: fit bounds strictly to Tamil Nadu
    map.fitBounds(TAMIL_NADU_BOUNDS, { padding: [24, 24] });

    renderHospitalMarkers();

    const onZoomOrMove = () => renderHospitalMarkers();
    map.on("zoomend", onZoomOrMove);

    return () => {
      map.off("zoomend", onZoomOrMove);
      map.remove();
      mapRef.current = null;
      hospitalLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, [renderHospitalMarkers]);

  const handleResetView = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.fitBounds(TAMIL_NADU_BOUNDS, { padding: [24, 24] });
  }, []);

  // Plot 3 custom markers + 2 routes (Ambulance Base -> Scene, Scene -> Receiving Hospital)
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
        map.fitBounds(TAMIL_NADU_BOUNDS, { padding: [24, 24] });
      }
      return;
    }

    const incLat = selectedIncident.latitude;
    const incLng = selectedIncident.longitude;
    const amb = selectedIncident.assigned_ambulance;
    const accuracy = selectedIncident.accuracy ?? 0;

    const allUnits =
      selectedIncident.assigned_units && selectedIncident.assigned_units.length > 0
        ? selectedIncident.assigned_units
        : amb
        ? [amb]
        : [];

    const unitsToRender = focusedUnitId
      ? allUnits.filter((u) => u.unit_id === focusedUnitId)
      : allUnits;
    const effectiveUnits =
      unitsToRender.length > 0 ? unitsToRender : allUnits.slice(0, 1);
    const primaryUnit = effectiveUnits[0] ?? amb ?? null;

    const hospLat =
      (focusedUnitId ? primaryUnit?.assigned_hospital_lat : undefined) ??
      selectedIncident.hospital_lat;
    const hospLng =
      (focusedUnitId ? primaryUnit?.assigned_hospital_lng : undefined) ??
      selectedIncident.hospital_lng;
    const hospName =
      (focusedUnitId ? primaryUnit?.assigned_hospital_name : undefined) ??
      selectedIncident.nearest_hospital;

    const unitSig = effectiveUnits
      .map((u) => `${u.unit_id}:${u.driver_status ?? "STANDBY"}`)
      .join(",");

    const routeKey = `${selectedIncident.id}:${incLat.toFixed(5)}:${incLng.toFixed(
      5
    )}:${hospLat.toFixed(5)}:${hospLng.toFixed(5)}:${focusedUnitId ?? "all"}:${unitSig}:${Math.round(
      accuracy
    )}:${selectedIncident.severity}`;

    if (lastRouteKeyRef.current === routeKey) {
      return;
    }
    lastRouteKeyRef.current = routeKey;
    group.clearLayers();

    // Accuracy ring around scene
    if (accuracy > 0) {
      L.circle([incLat, incLng], {
        radius: Math.min(Math.max(accuracy, 20), 800),
        color: "#22D3EE",
        weight: 1,
        opacity: 0.4,
        fillColor: "#22D3EE",
        fillOpacity: 0.08,
      }).addTo(group);
    }

    // Marker 1: Lead / Focused Ambulance + additional MCI units (when not focused)
    effectiveUnits.forEach((unit, uIdx) => {
      const unitHex = getUnitColorHex(unit.driver_status);
      const unitStatusLabel = (unit.driver_status ?? "STANDBY").replace(/_/g, " ");
      const ambMarker = L.marker([unit.latitude, unit.longitude], {
        icon: createAmbulanceDivIcon(unitHex),
        zIndexOffset: 500 - uIdx,
      });
      ambMarker.bindTooltip(
        `${unit.unit_id} · ${unit.tier} · ${unitStatusLabel} · ${unit.pickup_eta_mins}m ETA`,
        { direction: "top" }
      );
      ambMarker.bindPopup(
        `<div style="font-family:'Plus Jakarta Sans',sans-serif;">
          <div style="font-weight:700;font-size:13px;color:${unitHex};">#${uIdx + 1} ${unit.unit_id} (${unit.tier})</div>
          <div style="font-size:11px;color:#94A3B8;font-weight:700;">Status: ${unitStatusLabel}</div>
          <div style="font-size:12px;color:#CBD5E1;margin-top:2px;">${unit.base_name}</div>
          <div style="font-size:12px;color:#F8FAFC;margin-top:4px;">Pickup: ${unit.pickup_distance_km} km · ${unit.pickup_eta_mins} min</div>
          ${
            unit.assigned_hospital_name
              ? `<div style="font-size:11px;color:#10B981;margin-top:3px;">Hospital: ${unit.assigned_hospital_name}</div>`
              : ""
          }
        </div>`
      );
      ambMarker.addTo(group);

      if (uIdx > 0) {
        L.polyline(
          [
            [unit.latitude, unit.longitude],
            [incLat, incLng],
          ],
          { color: unitHex, weight: 2, dashArray: "6,6", opacity: 0.7 }
        ).addTo(group);
      }

      if (
        !focusedUnitId &&
        unit.assigned_hospital_lat != null &&
        unit.assigned_hospital_lng != null &&
        (Math.abs(unit.assigned_hospital_lat - hospLat) > 0.001 ||
          Math.abs(unit.assigned_hospital_lng - hospLng) > 0.001)
      ) {
        L.polyline(
          [
            [incLat, incLng],
            [unit.assigned_hospital_lat, unit.assigned_hospital_lng],
          ],
          { color: "#34D399", weight: 2.5, dashArray: "5,5", opacity: 0.7 }
        ).addTo(group);
      }
    });

    // Marker 2: Accident Scene (pulsing severity marker)
    const sevStyle = getSeverityStyle(selectedIncident.severity);
    const sceneMarker = L.marker([incLat, incLng], {
      icon: createSceneDivIcon(sevStyle.hex),
      zIndexOffset: 650,
    });
    sceneMarker.bindTooltip(
      `${selectedIncident.incident_label ?? "Scene"} · ${
        selectedIncident.severity
      } (${selectedIncident.victim_count} victims)`,
      { direction: "top" }
    );
    sceneMarker.bindPopup(
      `<div style="font-family:'Plus Jakarta Sans',sans-serif;">
        <div style="font-weight:700;font-size:13px;color:${sevStyle.hex};">${selectedIncident.severity} INCIDENT SCENE</div>
        <div style="font-size:12px;color:#F8FAFC;margin-top:2px;">${selectedIncident.location_name ?? "GPS Scene"}</div>
        <div style="font-size:12px;color:#CBD5E1;margin-top:2px;">Victims: ${selectedIncident.victim_count}</div>
      </div>`
    );
    sceneMarker.addTo(group);

    // Marker 3: Receiving Hospital
    const targetHospitalRecord =
      selectedIncident.recommended_hospital ??
      hospitalsDataRef.current.find(
        (h) => h.name === selectedIncident.nearest_hospital
      ) ?? {
        id: "target-hospital",
        name: selectedIncident.nearest_hospital,
        shortName: selectedIncident.nearest_hospital,
        district: "",
        zone: "",
        lat: hospLat,
        lng: hospLng,
        capabilities: [],
        capability_source: "verified_taei",
        capability_verified: true,
        er_status: "AVAILABLE",
        icu_beds_available: 6,
        specialists_on_call: [],
        ambulance_bay_available: true,
      };

    const hospMarker = L.marker([hospLat, hospLng], {
      icon: createHospitalDivIcon(targetHospitalRecord, true),
      zIndexOffset: 600,
    });
    hospMarker.bindTooltip(`Receiving: ${selectedIncident.nearest_hospital}`, {
      direction: "top",
    });
    hospMarker.bindPopup(buildHospitalPopupHtml(targetHospitalRecord));
    hospMarker.addTo(group);

    const provenance =
      selectedIncident.recommended_hospital?.capability_source === "verified_taei"
        ? "Verified TAEI"
        : selectedIncident.recommended_hospital?.capability_source ===
          "verified_registry"
        ? "Verified Registry"
        : "OSM Unverified";
    const fallbackEta =
      (focusedUnitId ? primaryUnit?.transfer_eta_mins : undefined) ??
      selectedIncident.eta_minutes ??
      10;
    const fallbackDist =
      (focusedUnitId ? primaryUnit?.transfer_distance_km : undefined) ??
      selectedIncident.recommended_hospital?.distance_km ??
      0;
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

      // Leg 1: Primary / Focused Ambulance Base -> Scene (dashed cyan)
      if (primaryUnit) {
        boundsPoints.push([primaryUnit.latitude, primaryUnit.longitude]);
        const leg1 = await fetchOsrmLine(
          primaryUnit.latitude,
          primaryUnit.longitude,
          incLat,
          incLng
        );
        if (cancelled) return;
        const leg1Coords = leg1?.coords ?? [
          [primaryUnit.latitude, primaryUnit.longitude],
          [incLat, incLng],
        ];
        L.polyline(leg1Coords, {
          color: "#22D3EE",
          weight: 3.5,
          dashArray: "7 6",
          opacity: 0.95,
        }).addTo(group);
      }

      // Leg 2: Scene -> Receiving Hospital (solid crisp white)
      const leg2 = await fetchOsrmLine(incLat, incLng, hospLat, hospLng);
      if (cancelled) return;
      const leg2Coords = leg2?.coords ?? [
        [incLat, incLng],
        [hospLat, hospLng],
      ];
      L.polyline(leg2Coords, {
        color: "#F8FAFC",
        weight: 4,
        dashArray: leg2 ? undefined : "6 6",
        opacity: 0.92,
      }).addTo(group);

      map.fitBounds(L.latLngBounds(boundsPoints), {
        padding: [56, 56],
        maxZoom: 14,
      });
      setRouteInfo({
        hospitalName: hospName,
        provenance,
        etaMinutes: leg2?.durationMin ?? fallbackEta,
        distanceKm: leg2?.distKm ?? fallbackDist,
        pickupUnitId: primaryUnit?.unit_id ?? null,
        pickupBase: primaryUnit?.base_name ?? null,
        pickupEta: primaryUnit?.pickup_eta_mins ?? null,
        stabilizationName: stabName,
      });
    };

    drawTwoLegRoutes();

    return () => {
      cancelled = true;
    };
  }, [selectedIncident, focusedUnitId]);

  return (
    <div className="relative h-full w-full bg-surface-0">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top-Left Compact Map Legend + Reset View Control */}
      <div className="absolute top-3 left-3 z-[500] flex flex-col items-start gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Reset map view to Tamil Nadu"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-1/90 px-3 py-1.5 text-xs font-semibold text-primary shadow-lg backdrop-blur-md transition hover:border-info-border hover:text-info"
          >
            <LocateFixed className="h-3.5 w-3.5 text-info" />
            Reset view
          </button>

          <button
            type="button"
            aria-expanded={legendOpen}
            aria-label="Toggle map legend"
            onClick={() => setLegendOpen((v) => !v)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-1/90 px-2.5 py-1.5 text-xs font-medium text-secondary shadow-lg backdrop-blur-md transition hover:border-border-strong hover:text-primary"
          >
            <Layers className="h-3.5 w-3.5 text-info" />
            <span className="hidden sm:inline">Legend</span>
          </button>
        </div>

        {legendOpen && (
          <div className="rounded-2xl border border-border-subtle bg-surface-1/90 px-3 py-2.5 text-xs text-secondary shadow-xl backdrop-blur-md">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded border border-severity-green bg-surface-1 text-[10px] font-bold text-severity-green">
                  H
                </span>
                <span>ER Available</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded border border-severity-amber bg-surface-1 text-[10px] font-bold text-severity-amber">
                  H
                </span>
                <span>ER Busy</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded border border-severity-red bg-surface-1 text-[10px] font-bold text-severity-red">
                  H
                </span>
                <span>ER Diversion</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full border-2 border-white bg-severity-red" />
                <span>Scene</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded border border-info bg-surface-1" />
                <span>108 Unit</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-info" />
                <span>Pickup / Transfer</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating Dark-Glass Two-Leg Route ETA Card */}
      {routeInfo && (
        <div className="absolute right-4 bottom-4 z-[500] w-72 sm:w-80 rounded-2xl border border-border-subtle bg-surface-1/92 p-4 text-primary shadow-2xl backdrop-blur-md">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-full border border-severity-green-border bg-severity-green-soft px-2.5 py-0.5 text-xs font-semibold text-severity-green">
              {routeInfo.provenance}
            </span>
            <span className="font-mono-telemetry text-xs font-bold text-primary">
              Transfer {routeInfo.etaMinutes}m
            </span>
          </div>
          <p className="mt-2 text-sm font-semibold leading-snug text-primary">
            {routeInfo.hospitalName}
          </p>
          {routeInfo.distanceKm > 0 && (
            <p className="font-mono-telemetry mt-0.5 text-xs text-secondary">
              {routeInfo.distanceKm} km scene → hospital
            </p>
          )}
          {routeInfo.pickupUnitId && (
            <p className="mt-2 rounded-xl border border-info-border bg-info-soft px-2.5 py-1.5 text-xs font-medium text-info">
              Pickup: {routeInfo.pickupUnitId} ({routeInfo.pickupBase} ·{" "}
              {routeInfo.pickupEta}m)
            </p>
          )}
          {routeInfo.stabilizationName && (
            <p className="mt-1.5 rounded-xl border border-severity-amber-border bg-severity-amber-soft px-2.5 py-1.5 text-xs font-medium text-severity-amber">
              Stabilization ER: {routeInfo.stabilizationName}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
