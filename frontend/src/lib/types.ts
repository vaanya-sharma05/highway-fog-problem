export type DataSource = "live" | "cached" | "simulation";

export interface RiskBreakdown {
  visibility_penalty: number;
  dew_spread_c: number | null;
  dew_bonus: number;
  wind_bonus: number;
  rain_penalty: number;
  weather_code_bonus: number;
  missing_sensor_penalty: number;
  blackspot_multiplier: number;
}

export interface CorridorNode {
  id: number;
  name: string;
  state: string;
  lat: number;
  lon: number;
  km_marker: number;
  is_toll: boolean;
  blackspot_weight: number;
  temperature_c: number | null;
  dew_point_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  visibility_m: number | null;
  precipitation_mm: number | null;
  weather_code: number | null;
  weather_label: string;
  risk_score: number;
  risk_level: "high" | "medium" | "low";
  risk_breakdown: RiskBreakdown;
  sensor_status: "ok" | "delayed" | "missing";
  sensor_delay_min: number;
  vms_message: string;
  has_patrol_van?: boolean;
  has_crane?: boolean;
  has_ambulance?: boolean;
}

export interface DeployedUnit {
  unit_id: string;
  type: "patrol_van" | "crane" | "ambulance";
  node_id: number;
  node_name: string;
  state: string;
  lat: number;
  lon: number;
  km_marker: number;
  risk_score: number;
  covered_nodes: number;
  relocated: boolean;
}

export interface CoverageLink {
  node_id: number;
  node_name: string;
  from_lat: number;
  from_lon: number;
  unit_node_id: number;
  unit_node_name: string;
  to_lat: number;
  to_lon: number;
  distance_km: number;
  eta_min: number;
}

export interface HourlyPoint {
  hour: number;
  label: string;
  avg_risk: number;
  high_risk_nodes: number;
  min_visibility_m: number | null;
}

export interface BenchmarkMetrics {
  trials: number;
  static_avg_min: number;
  dynamic_avg_min: number;
  static_p90_min: number;
  dynamic_p90_min: number;
  avg_minutes_saved: number;
  pct_faster: number;
  histogram: { bucket: string; static: number; dynamic: number }[];
  regional: {
    region: string;
    static_avg_min: number;
    dynamic_avg_min: number;
    incidents: number;
  }[];
}

export interface VmsAlert {
  node_id: number;
  node_name: string;
  state: string;
  km_marker: number;
  risk_score: number;
  visibility_m: number | null;
  message: string;
}

export interface CorridorResponse {
  nodes: CorridorNode[];
  hourly_profile: HourlyPoint[];
  selected_hour: number;
  current_ist_hour: number;
  is_current_hour: boolean;
  data_source: DataSource;
  last_updated_ist: string;
  cache_ttl_seconds: number;
  warning: string | null;
  noisy_sensors: boolean;
  units: {
    patrol_vans: DeployedUnit[];
    cranes: DeployedUnit[];
    ambulances: DeployedUnit[];
  };
  static_baseline_node_ids: number[];
  coverage_links: CoverageLink[];
  benchmark: BenchmarkMetrics;
  solver: {
    engine: string;
    patrol_status: string;
    crane_status: string;
    ambulance_status: string;
    shift_penalty: number;
    relocated_units: number;
    fleet_summary: {
      patrol_vans: number;
      cranes: number;
      ambulances: number;
      total_units: number;
    };
  };
  summary: {
    total_nodes: number;
    corridor_km: number;
    avg_risk: number;
    high_risk_count: number;
    medium_risk_count: number;
    low_visibility_count: number;
    peak_node: {
      id: number;
      name: string;
      state: string;
      risk_score: number;
      visibility_m: number | null;
    };
  };
  vms_alerts: VmsAlert[];
}

export interface DispatchedUnit extends DeployedUnit {
  label: string;
  distance_km: number;
  speed_kmph: number;
  eta_min: number;
}

export interface IncidentResponse {
  incident: {
    node_id: number;
    node_name: string;
    state: string;
    lat: number;
    lon: number;
    km_marker: number;
    visibility_m: number | null;
    risk_score: number;
    weather_label: string;
    vms_message: string;
    response_speed_kmph: number;
    fog_protocol_active: boolean;
  };
  dispatched: {
    patrol_vans?: DispatchedUnit;
    cranes?: DispatchedUnit;
    ambulances?: DispatchedUnit;
  };
  data_source: DataSource;
  last_updated_ist: string;
}

export interface SendAlertResponse {
  sent: boolean;
  channel: "telegram" | "console";
  detail: string;
  preview: string;
  timestamp_ist: string;
}
