import type { CorridorResponse, IncidentResponse, SendAlertResponse } from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) detail = String(err.detail);
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchCorridor(params: {
  hour: string | number;
  vans: number;
  mode: "live" | "simulation";
  noisySensors: boolean;
  shiftPenalty?: number;
}): Promise<CorridorResponse> {
  const qs = new URLSearchParams({
    hour: String(params.hour),
    vans: String(params.vans),
    mode: params.mode,
    noisy_sensors: String(params.noisySensors),
    shift_penalty: String(params.shiftPenalty ?? 180),
  });
  const res = await fetch(`${API_BASE}/api/corridor?${qs.toString()}`, {
    cache: "no-store",
  });
  return parseJson<CorridorResponse>(res);
}

export async function refreshLiveData(params: {
  hour: string | number;
  vans: number;
  noisySensors: boolean;
}): Promise<{ refreshed: boolean; data_source: string; last_updated_ist: string; warning: string | null }> {
  const qs = new URLSearchParams({
    hour: String(params.hour),
    vans: String(params.vans),
    noisy_sensors: String(params.noisySensors),
  });
  const res = await fetch(`${API_BASE}/api/refresh?${qs.toString()}`, {
    method: "POST",
  });
  return parseJson(res);
}

export async function simulateIncident(payload: {
  lat: number;
  lon: number;
  node_id: number;
  hour: string | number;
  vans: number;
  mode: "live" | "simulation";
  noisy_sensors: boolean;
}): Promise<IncidentResponse> {
  const res = await fetch(`${API_BASE}/api/simulate-incident`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...payload,
      hour: String(payload.hour),
    }),
  });
  return parseJson<IncidentResponse>(res);
}

export async function sendAlert(payload: {
  node_name?: string;
  risk_score?: number;
  vms_message?: string;
  message?: string;
}): Promise<SendAlertResponse> {
  const res = await fetch(`${API_BASE}/api/send-alert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<SendAlertResponse>(res);
}
