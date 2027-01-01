"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BenchmarkMetrics, HourlyPoint } from "@/lib/types";

interface ChartsPanelProps {
  hourlyProfile: HourlyPoint[];
  selectedHour: number;
  benchmark: BenchmarkMetrics;
}

const tooltipStyle = {
  backgroundColor: "#0f141d",
  border: "1px solid #263042",
  borderRadius: "10px",
  fontSize: "12px",
  color: "#e6edf3",
};

export default function ChartsPanel({
  hourlyProfile,
  selectedHour,
  benchmark,
}: ChartsPanelProps) {
  const activeLabel = `${String(selectedHour).padStart(2, "0")}:00`;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* 1. 24-Hour Corridor Risk Forecast */}
      <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">
              24-Hour Corridor Risk Curve
            </h3>
            <p className="text-xs text-slate-400">
              Mean NH-44 risk &amp; active critical zones
            </p>
          </div>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
            {activeLabel} IST
          </span>
        </div>
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={hourlyProfile}>
              <defs>
                <linearGradient id="riskFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1b2230" />
              <XAxis
                dataKey="label"
                tick={{ fill: "#8b96a8", fontSize: 10 }}
                interval={3}
                axisLine={{ stroke: "#263042" }}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fill: "#8b96a8", fontSize: 10 }}
                axisLine={{ stroke: "#263042" }}
                width={32}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <ReferenceLine
                x={activeLabel}
                stroke="#38bdf8"
                strokeDasharray="4 4"
                strokeWidth={1.5}
              />
              <Area
                type="monotone"
                dataKey="avg_risk"
                name="Avg Risk"
                stroke="#ef4444"
                strokeWidth={2}
                fill="url(#riskFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 2. Monte Carlo Histogram (500 weighted bursts) */}
      <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Monte Carlo Dispatch ({benchmark.trials} Bursts)
            </h3>
            <p className="text-xs text-slate-400">
              Static toll plazas vs OR-Tools CP-SAT fleet
            </p>
          </div>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
            {benchmark.pct_faster >= 0 ? `${benchmark.pct_faster}% faster` : `${benchmark.pct_faster}%`}
          </span>
        </div>
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={benchmark.histogram}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1b2230" />
              <XAxis
                dataKey="bucket"
                tick={{ fill: "#8b96a8", fontSize: 10 }}
                axisLine={{ stroke: "#263042" }}
              />
              <YAxis
                tick={{ fill: "#8b96a8", fontSize: 10 }}
                axisLine={{ stroke: "#263042" }}
                width={32}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: "11px", color: "#94a3b8" }} />
              <Bar
                dataKey="static"
                name="Static Baseline"
                fill="#475569"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="dynamic"
                name="HIGHWAY-SHIELD"
                fill="#38bdf8"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 3. Regional Avg ETA Comparison */}
      <div className="rounded-2xl border border-[#202736] bg-[#0d1117] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Regional Avg ETA (min)
            </h3>
            <p className="text-xs text-slate-400">
              North, Central &amp; South NH-44 sectors
            </p>
          </div>
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
            P90 {benchmark.dynamic_p90_min}m
          </span>
        </div>
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={benchmark.regional} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#1b2230" />
              <XAxis
                type="number"
                tick={{ fill: "#8b96a8", fontSize: 10 }}
                axisLine={{ stroke: "#263042" }}
              />
              <YAxis
                type="category"
                dataKey="region"
                width={106}
                tick={{ fill: "#94a3b8", fontSize: 10 }}
                axisLine={{ stroke: "#263042" }}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: "11px", color: "#94a3b8" }} />
              <Bar
                dataKey="static_avg_min"
                name="Static (min)"
                fill="#475569"
                radius={[0, 4, 4, 0]}
              />
              <Bar
                dataKey="dynamic_avg_min"
                name="Dynamic (min)"
                fill="#22c55e"
                radius={[0, 4, 4, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
