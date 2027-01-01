"use client";

import { useEffect, useRef } from "react";
import type { Map as LeafletMap, LayerGroup } from "leaflet";
import type { CorridorNode, CorridorResponse, IncidentResponse } from "@/lib/types";

interface CorridorMapProps {
  data: CorridorResponse | null;
  incident: IncidentResponse | null;
  showCoverageLinks: boolean;
  showVans: boolean;
  showCranes: boolean;
  showAmbulances: boolean;
  showStaticBaseline: boolean;
  onSimulateNode: (node: CorridorNode) => void;
  simulating: boolean;
}

function riskColor(score: number): string {
  if (score >= 80) return "#ef4444";
  if (score >= 50) return "#f59e0b";
  return "#22c55e";
}

function fmtVis(vis: number | null): string {
  if (vis === null || vis === undefined) return "OFFLINE";
  if (vis >= 1000) return `${(vis / 1000).toFixed(1)} km`;
  return `${Math.round(vis)} m`;
}

export default function CorridorMap({
  data,
  incident,
  showCoverageLinks,
  showVans,
  showCranes,
  showAmbulances,
  showStaticBaseline,
  onSimulateNode,
  simulating,
}: CorridorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const incidentLayerRef = useRef<LayerGroup | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const hasFittedRef = useRef(false);
  const onSimRef = useRef(onSimulateNode);

  onSimRef.current = onSimulateNode;

  // Initialize Leaflet map once on client
  useEffect(() => {
    let mounted = true;

    async function init() {
      if (!containerRef.current || mapRef.current) return;
      const L = await import("leaflet");
      if (!mounted || !containerRef.current) return;
      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        center: [21.5, 77.2],
        zoom: 5,
        minZoom: 4,
        maxZoom: 13,
        zoomControl: true,
        preferCanvas: true,
      });

      L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        {
          attribution: "&copy; OpenStreetMap &copy; CARTO",
          subdomains: "abcd",
          maxZoom: 19,
        }
      ).addTo(map);

      layerRef.current = L.layerGroup().addTo(map);
      incidentLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
    }

    init();

    return () => {
      mounted = false;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerRef.current = null;
        incidentLayerRef.current = null;
        hasFittedRef.current = false;
      }
    };
  }, []);

  // Re-render NH-44 corridor layers when data or toggles change
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerRef.current;
    if (!L || !map || !group || !data) return;

    group.clearLayers();

    const routeCoords: [number, number][] = data.nodes.map((n) => [n.lat, n.lon]);

    // Fit bounds once on initial data load
    if (!hasFittedRef.current && routeCoords.length > 0) {
      map.fitBounds(routeCoords, { padding: [28, 28] });
      hasFittedRef.current = true;
    }

    // Main NH-44 polyline (glow underlay + crisp centerline)
    L.polyline(routeCoords, {
      color: "#0ea5e9",
      weight: 6,
      opacity: 0.14,
    }).addTo(group);

    L.polyline(routeCoords, {
      color: "#38bdf8",
      weight: 2.2,
      opacity: 0.72,
    }).addTo(group);

    // Dashed coverage links from each node to its assigned patrol van
    if (showCoverageLinks) {
      data.coverage_links.forEach((lnk) => {
        if (lnk.node_id === lnk.unit_node_id) return;
        L.polyline(
          [
            [lnk.from_lat, lnk.from_lon],
            [lnk.to_lat, lnk.to_lon],
          ],
          {
            color: "#64748b",
            weight: 1.3,
            opacity: 0.45,
            dashArray: "4 6",
          }
        ).addTo(group);
      });
    }

    // Optional static toll-plaza baseline pins
    if (showStaticBaseline) {
      const baselineSet = new Set(data.static_baseline_node_ids);
      data.nodes.forEach((n) => {
        if (!baselineSet.has(n.id)) return;
        L.circleMarker([n.lat, n.lon], {
          radius: 10,
          color: "#94a3b8",
          weight: 1.5,
          dashArray: "3 3",
          fillOpacity: 0,
        })
          .bindTooltip(`Static Toll Baseline: ${n.name}`, { direction: "left" })
          .addTo(group);
      });
    }

    // Risk circles for every NH-44 checkpoint (click to simulate incident!)
    data.nodes.forEach((node) => {
      const col = riskColor(node.risk_score);
      const radiusM = 7500 + node.risk_score * 240;

      const circle = L.circle([node.lat, node.lon], {
        color: col,
        fillColor: col,
        weight: node.sensor_status !== "ok" ? 2 : 1,
        dashArray: node.sensor_status === "missing" ? "4 4" : undefined,
        fillOpacity: node.risk_score >= 80 ? 0.34 : 0.22,
        radius: radiusM,
      }).addTo(group);

      const sensorBadge =
        node.sensor_status === "missing"
          ? `<span style="color:#f87171;font-weight:600">SENSOR OFFLINE</span>`
          : node.sensor_status === "delayed"
            ? `<span style="color:#fbbf24;font-weight:600">DELAYED ${node.sensor_delay_min}m</span>`
            : `<span style="color:#4ade80;font-weight:600">LIVE</span>`;

      circle.bindTooltip(
        `<div style="font-size:11px;line-height:1.45">
          <b>${node.name}</b> <span style="color:#94a3b8">(${node.km_marker} km)</span><br/>
          Risk: <b style="color:${col}">${node.risk_score}/100</b> · Vis: <b>${fmtVis(node.visibility_m)}</b><br/>
          <span style="color:#94a3b8">${node.weather_label} · Click to simulate accident</span>
        </div>`,
        { direction: "top", sticky: true }
      );

      circle.on("click", () => {
        onSimRef.current(node);
      });

      // Tiny center dot so clicking low-risk nodes is easy at wide zoom
      const dot = L.circleMarker([node.lat, node.lon], {
        radius: 3.5,
        color: "#0b0f17",
        weight: 1,
        fillColor: col,
        fillOpacity: 0.95,
      }).addTo(group);
      dot.on("click", () => {
        onSimRef.current(node);
      });
      // Keep sensorBadge used cleanly via popup on right-click or subtle info
      void sensorBadge;
    });

    // Helper for custom pulsing emergency vehicle DivIcons
    const makeIcon = (cls: string, text: string, offsetPx = 0) =>
      L.divIcon({
        className: "",
        html: `<div class="hs-marker-wrap ${cls}" style="transform: translate(${offsetPx}px, 0)"><span class="hs-pulse-ring"></span><span class="hs-marker-core">${text}</span></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

    // Patrol Vans
    if (showVans) {
      data.units.patrol_vans.forEach((u) => {
        const marker = L.marker([u.lat, u.lon], {
          icon: makeIcon("hs-van", "V", 0),
          zIndexOffset: 500,
        }).addTo(group);
        marker.bindTooltip(
          `<b>${u.unit_id} · Patrol Van</b><br/>${u.node_name} (km ${u.km_marker})<br/>Covers ${u.covered_nodes} checkpoints${u.relocated ? "<br/><span style='color:#38bdf8'>↻ Relocated</span>" : ""}`,
          { direction: "right" }
        );
        marker.on("click", () => {
          const nd = data.nodes.find((n) => n.id === u.node_id);
          if (nd) onSimRef.current(nd);
        });
      });
    }

    // Recovery Cranes (slight offset when overlapping a van)
    if (showCranes) {
      const vanIds = new Set(data.units.patrol_vans.map((v) => v.node_id));
      data.units.cranes.forEach((u) => {
        const offset = showVans && vanIds.has(u.node_id) ? 14 : 0;
        const marker = L.marker([u.lat, u.lon], {
          icon: makeIcon("hs-crane", "C", offset),
          zIndexOffset: 450,
        }).addTo(group);
        marker.bindTooltip(
          `<b>${u.unit_id} · Recovery Crane</b><br/>${u.node_name} (km ${u.km_marker})<br/>Risk: ${u.risk_score}/100`,
          { direction: "right" }
        );
      });
    }

    // Ambulances (slight opposite offset when overlapping)
    if (showAmbulances) {
      const vanIds = new Set(data.units.patrol_vans.map((v) => v.node_id));
      data.units.ambulances.forEach((u) => {
        const offset = showVans && vanIds.has(u.node_id) ? -14 : 0;
        const marker = L.marker([u.lat, u.lon], {
          icon: makeIcon("hs-ambulance", "A", offset),
          zIndexOffset: 480,
        }).addTo(group);
        marker.bindTooltip(
          `<b>${u.unit_id} · Ambulance</b><br/>${u.node_name} (km ${u.km_marker})<br/>Risk: ${u.risk_score}/100`,
          { direction: "left" }
        );
      });
    }
  }, [
    data,
    showCoverageLinks,
    showVans,
    showCranes,
    showAmbulances,
    showStaticBaseline,
  ]);

  // Render active simulated incident vectors & popup
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = incidentLayerRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();
    if (!incident) return;

    const { incident: inc, dispatched } = incident;

    // Draw dispatch lines from each unit to incident
    const routeSpecs: Array<{ unit?: typeof dispatched.patrol_vans; color: string; label: string }> = [
      { unit: dispatched.patrol_vans, color: "#38bdf8", label: "Patrol Van" },
      { unit: dispatched.cranes, color: "#f59e0b", label: "Recovery Crane" },
      { unit: dispatched.ambulances, color: "#fb7185", label: "Ambulance" },
    ];

    routeSpecs.forEach(({ unit, color }) => {
      if (!unit) return;
      L.polyline(
        [
          [unit.lat, unit.lon],
          [inc.lat, inc.lon],
        ],
        {
          color,
          weight: 2.8,
          opacity: 0.9,
          dashArray: "6 5",
        }
      ).addTo(group);
    });

    const incIcon = L.divIcon({
      className: "",
      html: `<div class="hs-marker-wrap hs-incident"><span class="hs-pulse-ring"></span><span class="hs-marker-core">!</span></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const rows = routeSpecs
      .filter((r) => Boolean(r.unit))
      .map(({ unit, color, label }) => {
        if (!unit) return "";
        return `<div style="display:flex;justify-content:space-between;gap:12px;font-size:11px;margin-top:4px;">
          <span style="color:${color}"><b>${label}</b> (${unit.unit_id})</span>
          <span style="color:#f8fafc"><b>${unit.eta_min} min</b> · ${unit.distance_km} km</span>
        </div>`;
      })
      .join("");

    const marker = L.marker([inc.lat, inc.lon], {
      icon: incIcon,
      zIndexOffset: 900,
    }).addTo(group);

    marker
      .bindPopup(
        `<div style="min-width:220px;">
          <div style="font-size:10px;letter-spacing:0.12em;color:#f87171;font-weight:700;text-transform:uppercase;">Simulated Incident Dispatch</div>
          <div style="font-size:15px;font-weight:700;margin-top:2px;">${inc.node_name} <span style="font-size:11px;color:#94a3b8;font-weight:400;">km ${inc.km_marker}</span></div>
          <div style="font-size:11px;color:#cbd5e1;margin-top:4px;">
            Vis: <b>${fmtVis(inc.visibility_m)}</b> · Speed: <b>${inc.response_speed_kmph} km/h</b>
            ${inc.fog_protocol_active ? `<span style="color:#fbbf24"> (Fog Protocol)</span>` : ""}
          </div>
          <div style="margin-top:8px;padding-top:6px;border-top:1px solid #263042;">${rows}</div>
        </div>`,
        { maxWidth: 300 }
      )
      .openPopup();
  }, [incident]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl border border-[#202736] bg-[#070a10]">
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-left hint overlay */}
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex items-center gap-2 rounded-full border border-[#253044] bg-[#090d14]/88 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
        <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
        {simulating
          ? "Calculating fog-adjusted ETA dispatch..."
          : "Click any NH-44 node to simulate an accident"}
      </div>

      {/* Bottom-left Legend */}
      <div className="absolute bottom-3 left-3 z-[400] rounded-xl border border-[#253044] bg-[#090d14]/90 p-3 text-[11px] text-slate-300 backdrop-blur-md">
        <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
          Corridor Legend
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> High (80+)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-sky-500 text-[8px] font-bold text-slate-950">
              V
            </span>
            Patrol Van
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Med (50–79)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded bg-amber-500 text-[8px] font-bold text-slate-950">
              C
            </span>
            Crane
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Low (&lt;50)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-rose-500 text-[8px] font-bold text-white">
              A
            </span>
            Ambulance
          </span>
        </div>
      </div>
    </div>
  );
}
