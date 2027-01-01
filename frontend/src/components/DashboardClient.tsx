"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Ambulance,
  CloudFog,
  Gauge,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Siren,
  SlidersHorizontal,
  Truck,
  Wifi,
  WifiOff,
  Wrench,
} from "lucide-react";
import CorridorMap from "./CorridorMap";
import ChartsPanel from "./ChartsPanel";
import { fetchCorridor, refreshLiveData, sendAlert, simulateIncident } from "@/lib/api";
import type { CorridorNode, CorridorResponse, IncidentResponse } from "@/lib/types";

function fmtVis(vis: number | null): string {
  if (vis === null || vis === undefined) return "OFFLINE";
  if (vis >= 1000) return `${(vis / 1000).toFixed(1)} km`;
  return `${Math.round(vis)} m`;
}

function sourceBadgeMeta(source: CorridorResponse["data_source"] | null) {
  if (source === "simulation") {
    return {
      label: "SIMULATION MODE",
      dot: "bg-amber-400",
      cls: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    };
  }
  if (source === "cached") {
    return {
      label: "CACHED OPEN-METEO",
      dot: "bg-sky-400",
      cls: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    };
  }
  return {
    label: "LIVE OPEN-METEO",
    dot: "bg-emerald-400",
    cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  };
}

export default function DashboardClient() {
  const [hour, setHour] = useState<string | number>("current");
  const [vans, setVans] = useState<number>(12);
  const [mode, setMode] = useState<"live" | "simulation">("live");
  const [noisySensors, setNoisySensors] = useState<boolean>(false);
  const [shiftPenalty, setShiftPenalty] = useState<number>(180);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [showCoverageLinks, setShowCoverageLinks] = useState<boolean>(true);
  const [showVans, setShowVans] = useState<boolean>(true);
  const [showCranes, setShowCranes] = useState<boolean>(true);
  const [showAmbulances, setShowAmbulances] = useState<boolean>(true);
  const [showStaticBaseline, setShowStaticBaseline] = useState<boolean>(false);

  const [data, setData] = useState<CorridorResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [incident, setIncident] = useState<IncidentResponse | null>(null);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [alertStatus, setAlertStatus] = useState<string | null>(null);
  const [sendingAlert, setSendingAlert] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>("");

  const loadCorridor = useCallback(async () => {
    setError(null);
    try {
      const resp = await fetchCorridor({
        hour,
        vans,
        mode,
        noisySensors,
        shiftPenalty,
      });
      setData(resp);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to HIGHWAY-SHIELD backend API."
      );
    } finally {
      setLoading(false);
    }
  }, [hour, vans, mode, noisySensors, shiftPenalty]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCorridor();
    }, 120);
    return () => clearTimeout(timer);
  }, [loadCorridor]);

  // 24-hour Play/Pause timeline animation
  useEffect(() => {
    if (!isPlaying) return;
    const interval = setInterval(() => {
      setHour((prev) => {
        const base =
          prev === "current" ? data?.selected_hour ?? new Date().getHours() : Number(prev);
        return (base + 1) % 24;
      });
    }, 1500);
    return () => clearInterval(interval);
  }, [isPlaying, data?.selected_hour]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await refreshLiveData({ hour, vans, noisySensors });
      if (mode !== "live") {
        setMode("live");
      } else {
        await loadCorridor();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to refresh Open-Meteo data."
      );
    } finally {
      setRefreshing(false);
    }
  };

  const handleSimulateNode = useCallback(
    async (node: CorridorNode) => {
      setSimulating(true);
      setAlertStatus(null);
      try {
        const resp = await simulateIncident({
          lat: node.lat,
          lon: node.lon,
          node_id: node.id,
          hour,
          vans,
          mode,
          noisy_sensors: noisySensors,
        });
        setIncident(resp);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Incident dispatch failed.");
      } finally {
        setSimulating(false);
      }
    },
    [hour, vans, mode, noisySensors]
  );

  const handleSendAlert = async (payload?: {
    node_name?: string;
    risk_score?: number;
    vms_message?: string;
  }) => {
    setSendingAlert(true);
    setAlertStatus(null);
    try {
      const target =
        payload ||
        (incident
          ? {
              node_name: incident.incident.node_name,
              risk_score: incident.incident.risk_score,
              vms_message: incident.incident.vms_message,
            }
          : data?.summary.peak_node
            ? {
                node_name: data.summary.peak_node.name,
                risk_score: data.summary.peak_node.risk_score,
                vms_message: data.vms_alerts[0]?.message,
              }
            : {});
      const resp = await sendAlert(target);
      setAlertStatus(
        resp.sent
          ? `Delivered via Telegram (${resp.timestamp_ist})`
          : `Logged to console (Telegram env vars not set)`
      );
    } catch (err) {
      setAlertStatus(err instanceof Error ? err.message : "Alert delivery failed.");
    } finally {
      setSendingAlert(false);
    }
  };

  const activeHour = hour === "current" ? data?.selected_hour ?? 0 : Number(hour);
  const badge = sourceBadgeMeta(data?.data_source ?? (mode === "simulation" ? "simulation" : "live"));

  const filteredNodes = useMemo(() => {
    if (!data) return [];
    const q = searchTerm.trim().toLowerCase();
    const sorted = [...data.nodes].sort((a, b) => b.risk_score - a.risk_score);
    if (!q) return sorted;
    return sorted.filter(
      (n) => n.name.toLowerCase().includes(q) || n.state.toLowerCase().includes(q)
    );
  }, [data, searchTerm]);

  return (
    <div className="min-h-screen bg-[#07090d] text-[#e6edf3]">
      {/* Top Status Bar */}
      <header className="sticky top-0 z-[500] border-b border-[#1c2330] bg-[#080b10]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/10 text-sky-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">
                  HIGHWAY-SHIELD
                </h1>
                <span className="hidden rounded border border-[#263042] bg-[#121720] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline">
                  NH-44 · 3,745 KM
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Dynamic Fog &amp; Accident Blackspot Dispatch · Srinagar → Kanyakumari
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold ${badge.cls}`}
            >
              <span className="relative flex h-2 w-2">
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${badge.dot}`}
                />
                <span className={`relative inline-flex h-2 w-2 rounded-full ${badge.dot}`} />
              </span>
              {badge.label}
            </div>

            <div className="hidden rounded-full border border-[#202736] bg-[#0d1117] px-3 py-1 font-mono text-[11px] text-slate-300 md:block">
              Last Updated: {data?.last_updated_ist ?? "Fetching..."}
            </div>

            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Refreshing..." : "Refresh Live Data"}
            </button>

            <button
              onClick={() => handleSendAlert()}
              disabled={sendingAlert || !data}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#2a3447] bg-[#121720] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {sendingAlert ? "Sending..." : "Send Alert"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-4 lg:px-6">
        {/* Alert / Error / Stale Cache Banners */}
        {error && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
              <span>
                <b>Live Data Error:</b> {error} (No silent fallback—switch to Winter Fog Simulation Mode or retry.)
              </span>
            </span>
            <button
              onClick={() => setMode("simulation")}
              className="cursor-pointer rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
            >
              Use Simulation Mode
            </button>
          </div>
        )}

        {data?.warning && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />
            {data.warning}
          </div>
        )}

        {alertStatus && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
            <span>{alertStatus}</span>
            <button
              onClick={() => setAlertStatus(null)}
              className="cursor-pointer text-[11px] text-emerald-300 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Benchmark Strip */}
        <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Dynamic Avg ETA</span>
              <Gauge className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {data ? `${data.benchmark.dynamic_avg_min}m` : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Static: {data ? `${data.benchmark.static_avg_min}m` : "—"}
            </div>
          </div>

          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Response Speedup</span>
              <Activity className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-400">
              {data ? `${data.benchmark.pct_faster}%` : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {data ? `${data.benchmark.avg_minutes_saved}m saved avg` : "500 bursts"}
            </div>
          </div>

          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>P90 Response Time</span>
              <Radio className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {data ? `${data.benchmark.dynamic_p90_min}m` : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Static P90: {data ? `${data.benchmark.static_p90_min}m` : "—"}
            </div>
          </div>

          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>High-Risk Zones</span>
              <CloudFog className="h-3.5 w-3.5 text-red-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-red-400">
              {data ? data.summary.high_risk_count : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {data ? `${data.summary.medium_risk_count} amber · ${data.summary.low_visibility_count} <1km vis` : "53 nodes"}
            </div>
          </div>

          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Peak Hazard Node</span>
              <Siren className="h-3.5 w-3.5 text-rose-400" />
            </div>
            <div className="mt-1.5 truncate text-lg font-bold text-white">
              {data ? data.summary.peak_node.name : "—"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {data
                ? `Risk ${data.summary.peak_node.risk_score}/100 · Vis ${fmtVis(data.summary.peak_node.visibility_m)}`
                : "NH-44"}
            </div>
          </div>

          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>OR-Tools Active Fleet</span>
              <Truck className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {data ? data.solver.fleet_summary.total_units : "—"}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
              {data
                ? `${data.solver.fleet_summary.patrol_vans}V · ${data.solver.fleet_summary.cranes}C · ${data.solver.fleet_summary.ambulances}A`
                : "PV / CR / AM"}
            </div>
          </div>
        </section>

        {/* Main Workspace: Full-India Map + Command Controls */}
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Map */}
          <div className="h-[540px] xl:col-span-8 xl:h-[640px]">
            <CorridorMap
              data={data}
              incident={incident}
              showCoverageLinks={showCoverageLinks}
              showVans={showVans}
              showCranes={showCranes}
              showAmbulances={showAmbulances}
              showStaticBaseline={showStaticBaseline}
              onSimulateNode={handleSimulateNode}
              simulating={simulating}
            />
          </div>

          {/* Right Control & Dispatch Sidebar */}
          <aside className="flex flex-col gap-4 xl:col-span-4">
            {/* Dispatch Controls Card */}
            <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <SlidersHorizontal className="h-4 w-4 text-sky-400" />
                  Dispatch Controls
                </h2>
                <span className="font-mono text-[10px] text-slate-400">
                  {data?.solver.patrol_status ?? "CP-SAT"}
                </span>
              </div>

              {/* Mode Toggle */}
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#202736] bg-[#080b10] p-1">
                <button
                  onClick={() => setMode("live")}
                  className={`cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    mode === "live"
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : "text-slate-400 hover:text-white border border-transparent"
                  }`}
                >
                  Live Open-Meteo
                </button>
                <button
                  onClick={() => setMode("simulation")}
                  className={`cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    mode === "simulation"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                      : "text-slate-400 hover:text-white border border-transparent"
                  }`}
                >
                  Winter Fog Sim
                </button>
              </div>

              {/* Fleet Size Slider */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Patrol Van Fleet Size</span>
                  <span className="font-mono font-semibold text-sky-300">{vans} vans</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={30}
                  value={vans}
                  onChange={(e) => setVans(Number(e.target.value))}
                  className="hs-slider w-full"
                />
                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                  <span>3 min</span>
                  <span>
                    {data
                      ? `+${data.solver.fleet_summary.cranes} cranes · +${data.solver.fleet_summary.ambulances} amb`
                      : "scaled"}
                  </span>
                  <span>30 max</span>
                </div>
              </div>

              {/* Shift Penalty Slider */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Shift Penalty (Anti-Thrash)</span>
                  <span className="font-mono text-slate-300">
                    {shiftPenalty} · {data?.solver.relocated_units ?? 0} moved
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={600}
                  step={30}
                  value={shiftPenalty}
                  onChange={(e) => setShiftPenalty(Number(e.target.value))}
                  className="hs-slider w-full"
                />
              </div>

              {/* Noisy / Delayed Sensor Toggle */}
              <button
                onClick={() => setNoisySensors((v) => !v)}
                className={`flex w-full cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-xs transition ${
                  noisySensors
                    ? "border-amber-500/45 bg-amber-500/12 text-amber-200"
                    : "border-[#202736] bg-[#080b10] text-slate-300 hover:border-[#32405a]"
                }`}
              >
                <span className="flex items-center gap-2">
                  {noisySensors ? (
                    <WifiOff className="h-4 w-4 text-amber-400" />
                  ) : (
                    <Wifi className="h-4 w-4 text-emerald-400" />
                  )}
                  Noisy / Delayed Sensors (20–30m)
                </span>
                <span className="font-mono text-[10px] uppercase">
                  {noisySensors ? "ON" : "OFF"}
                </span>
              </button>

              {/* Layer Visibility Pills */}
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Map Layers
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: "Vans", active: showVans, toggle: () => setShowVans((v) => !v) },
                    { label: "Cranes", active: showCranes, toggle: () => setShowCranes((v) => !v) },
                    { label: "Ambulances", active: showAmbulances, toggle: () => setShowAmbulances((v) => !v) },
                    { label: "Coverage Links", active: showCoverageLinks, toggle: () => setShowCoverageLinks((v) => !v) },
                    { label: "Toll Baseline", active: showStaticBaseline, toggle: () => setShowStaticBaseline((v) => !v) },
                  ].map((item) => (
                    <button
                      key={item.label}
                      onClick={item.toggle}
                      className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition ${
                        item.active
                          ? "border-sky-500/45 bg-sky-500/15 text-sky-200"
                          : "border-[#232c3d] bg-[#080b10] text-slate-500 hover:text-slate-300"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Active Incident Dispatch Card */}
            <div className="flex-1 rounded-2xl border border-[#202736] bg-[#0d1117] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Siren className="h-4 w-4 text-rose-400" />
                  Incident Dispatch Console
                </h2>
                {incident && (
                  <button
                    onClick={() => setIncident(null)}
                    className="cursor-pointer font-mono text-[10px] text-slate-400 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>

              {incident ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-red-500/30 bg-red-500/8 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">
                        {incident.incident.node_name}
                      </span>
                      <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] text-red-300">
                        Risk {incident.incident.risk_score}/100
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-300">
                      {incident.incident.state} · km {incident.incident.km_marker} · Vis{" "}
                      <b>{fmtVis(incident.incident.visibility_m)}</b>
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-amber-300">
                      Dispatch speed: {incident.incident.response_speed_kmph} km/h
                      {incident.incident.fog_protocol_active
                        ? " (Dense Fog <200m Protocol)"
                        : " (Standard Corridor Speed)"}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {incident.dispatched.patrol_vans && (
                      <div className="flex items-center justify-between rounded-xl border border-[#202736] bg-[#080b10] px-3 py-2 text-xs">
                        <span className="flex items-center gap-2 text-sky-300">
                          <Truck className="h-4 w-4" />
                          <span>
                            <b className="text-white">{incident.dispatched.patrol_vans.unit_id}</b>{" "}
                            <span className="text-slate-400">
                              from {incident.dispatched.patrol_vans.node_name}
                            </span>
                          </span>
                        </span>
                        <span className="font-mono font-semibold text-white">
                          {incident.dispatched.patrol_vans.eta_min}m
                        </span>
                      </div>
                    )}
                    {incident.dispatched.cranes && (
                      <div className="flex items-center justify-between rounded-xl border border-[#202736] bg-[#080b10] px-3 py-2 text-xs">
                        <span className="flex items-center gap-2 text-amber-300">
                          <Wrench className="h-4 w-4" />
                          <span>
                            <b className="text-white">{incident.dispatched.cranes.unit_id}</b>{" "}
                            <span className="text-slate-400">
                              from {incident.dispatched.cranes.node_name}
                            </span>
                          </span>
                        </span>
                        <span className="font-mono font-semibold text-white">
                          {incident.dispatched.cranes.eta_min}m
                        </span>
                      </div>
                    )}
                    {incident.dispatched.ambulances && (
                      <div className="flex items-center justify-between rounded-xl border border-[#202736] bg-[#080b10] px-3 py-2 text-xs">
                        <span className="flex items-center gap-2 text-rose-300">
                          <Ambulance className="h-4 w-4" />
                          <span>
                            <b className="text-white">{incident.dispatched.ambulances.unit_id}</b>{" "}
                            <span className="text-slate-400">
                              from {incident.dispatched.ambulances.node_name}
                            </span>
                          </span>
                        </span>
                        <span className="font-mono font-semibold text-white">
                          {incident.dispatched.ambulances.eta_min}m
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#202736] bg-[#121720] p-2.5 font-mono text-[10px] leading-relaxed text-amber-200">
                    VMS: {incident.incident.vms_message}
                  </div>
                </div>
              ) : (
                <div className="flex h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-[#263042] bg-[#080b10] px-4 text-center">
                  <Siren className="mb-2 h-6 w-6 text-slate-600" />
                  <p className="text-xs font-medium text-slate-300">
                    No active incident simulation
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Click any node on the NH-44 map or table below to dispatch the nearest Patrol Van, Crane &amp; Ambulance.
                  </p>
                </div>
              )}
            </div>
          </aside>
        </section>

        {/* 24-Hour Time Slider Control Bar */}
        <section className="rounded-2xl border border-[#202736] bg-[#0d1117] px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => setIsPlaying((p) => !p)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? "Pause" : "Play 24h"}
            </button>

            <button
              onClick={() => {
                setIsPlaying(false);
                setHour("current");
              }}
              className={`cursor-pointer rounded-full border px-3 py-1.5 font-mono text-[11px] transition ${
                hour === "current"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-[#263042] bg-[#080b10] text-slate-400 hover:text-white"
              }`}
            >
              Now ({String(data?.current_ist_hour ?? new Date().getHours()).padStart(2, "0")}:00 IST)
            </button>

            <div className="flex min-w-[240px] flex-1 items-center gap-3">
              <span className="font-mono text-xs text-slate-400">00:00</span>
              <input
                type="range"
                min={0}
                max={23}
                value={activeHour}
                onChange={(e) => {
                  setIsPlaying(false);
                  setHour(Number(e.target.value));
                }}
                className="hs-slider flex-1"
              />
              <span className="font-mono text-xs text-slate-400">23:00</span>
            </div>

            <div className="rounded-lg border border-[#263042] bg-[#080b10] px-3 py-1 font-mono text-xs font-semibold text-white">
              {String(activeHour).padStart(2, "0")}:00 IST
              {hour === "current" ? " (Live)" : " (Forecast)"}
            </div>
          </div>
        </section>

        {/* Analytics Charts (Recharts) */}
        {data && (
          <ChartsPanel
            hourlyProfile={data.hourly_profile}
            selectedHour={data.selected_hour}
            benchmark={data.benchmark}
          />
        )}

        {/* VMS Advisory Strip + Live Telemetry Table */}
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Live VMS Messages */}
          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4 xl:col-span-4">
            <h3 className="mb-3 text-sm font-semibold text-white">
              Top VMS Advisory Signs
            </h3>
            <div className="hs-scroll max-h-[340px] space-y-2 overflow-y-auto pr-1">
              {(data?.vms_alerts ?? []).map((a) => (
                <button
                  key={a.node_id}
                  onClick={() => {
                    const nd = data?.nodes.find((n) => n.id === a.node_id);
                    if (nd) void handleSimulateNode(nd);
                  }}
                  className="w-full cursor-pointer rounded-xl border border-[#202736] bg-[#080b10] p-2.5 text-left transition hover:border-sky-500/40"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white">
                      {a.node_name}{" "}
                      <span className="font-normal text-slate-500">km {a.km_marker}</span>
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        a.risk_score >= 80
                          ? "text-red-400"
                          : a.risk_score >= 50
                            ? "text-amber-400"
                            : "text-emerald-400"
                      }`}
                    >
                      {a.risk_score}/100
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[10px] leading-relaxed text-amber-200/90">
                    {a.message}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* All NH-44 Checkpoints Telemetry Table */}
          <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4 xl:col-span-8">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  NH-44 Live Checkpoint Telemetry ({data?.nodes.length ?? 53})
                </h3>
                <p className="text-xs text-slate-400">
                  Sorted by composite risk score — click any row to simulate dispatch
                </p>
              </div>
              <input
                type="text"
                placeholder="Filter city or state..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="rounded-full border border-[#263042] bg-[#080b10] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div className="hs-scroll max-h-[340px] overflow-auto rounded-xl border border-[#1d2432]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#121720] text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5">Checkpoint</th>
                    <th className="px-3 py-2.5">KM</th>
                    <th className="px-3 py-2.5">Risk</th>
                    <th className="px-3 py-2.5">Vis</th>
                    <th className="px-3 py-2.5">Temp / Dew</th>
                    <th className="px-3 py-2.5">Wind</th>
                    <th className="px-3 py-2.5">Rain</th>
                    <th className="px-3 py-2.5">Units</th>
                    <th className="px-3 py-2.5">Sensor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a2230]">
                  {loading && !data ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-8 text-center text-slate-400">
                        Fetching live Open-Meteo telemetry for 53 NH-44 checkpoints...
                      </td>
                    </tr>
                  ) : (
                    filteredNodes.map((n) => (
                      <tr
                        key={n.id}
                        onClick={() => void handleSimulateNode(n)}
                        className="cursor-pointer transition hover:bg-[#131a26]"
                      >
                        <td className="px-3 py-2 font-medium text-white">
                          {n.name}
                          <div className="text-[10px] font-normal text-slate-500">{n.state}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-400">{n.km_marker}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                              n.risk_score >= 80
                                ? "bg-red-500/20 text-red-300"
                                : n.risk_score >= 50
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-emerald-500/15 text-emerald-300"
                            }`}
                          >
                            {n.risk_score}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-200">
                          {fmtVis(n.visibility_m)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-300">
                          {n.temperature_c ?? "—"}° / {n.dew_point_c ?? "—"}°
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-300">
                          {n.wind_kmh ?? "—"} km/h
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-300">
                          {n.precipitation_mm ?? 0} mm
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px]">
                          <div className="flex gap-1">
                            {n.has_patrol_van && (
                              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-300">
                                V
                              </span>
                            )}
                            {n.has_crane && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                                C
                              </span>
                            )}
                            {n.has_ambulance && (
                              <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                                A
                              </span>
                            )}
                            {!n.has_patrol_van && !n.has_crane && !n.has_ambulance && (
                              <span className="text-slate-600">—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px]">
                          {n.sensor_status === "missing" ? (
                            <span className="text-red-400">OFFLINE</span>
                          ) : n.sensor_status === "delayed" ? (
                            <span className="text-amber-400">-{n.sensor_delay_min}m</span>
                          ) : (
                            <span className="text-emerald-400">OK</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
