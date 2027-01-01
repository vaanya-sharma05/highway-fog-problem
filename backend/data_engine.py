"""Data & Live Risk Engine for HIGHWAY-SHIELD (NH-44 corridor).

Fetches real-time current conditions and 24-hour hourly forecasts from the free
Open-Meteo API using batched comma-separated coordinates, caches responses in
memory for 10 minutes, and computes transparent 0-100 risk scores.
"""

from __future__ import annotations

import math
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
import requests

try:
    from zoneinfo import ZoneInfo

    IST = ZoneInfo("Asia/Kolkata")
except Exception:  # pragma: no cover - fallback when tzdata is absent on Windows
    IST = timezone(timedelta(hours=5, minutes=30), name="IST")

DATA_PATH = Path(__file__).parent / "data" / "nh44_nodes.csv"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
CACHE_TTL_SECONDS = 600  # 10 minutes

HOURLY_VARS = (
    "temperature_2m,dew_point_2m,relative_humidity_2m,"
    "wind_speed_10m,visibility,precipitation,weather_code"
)
CURRENT_VARS = (
    "temperature_2m,dew_point_2m,relative_humidity_2m,"
    "wind_speed_10m,visibility,precipitation,weather_code"
)

WMO_LABELS: Dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Rain showers",
    81: "Moderate showers",
    82: "Violent showers",
    85: "Snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm w/ hail",
    99: "Severe thunderstorm",
}


class LiveDataUnavailableError(RuntimeError):
    """Raised when live Open-Meteo data cannot be fetched and no cache exists."""


def now_ist() -> datetime:
    return datetime.now(IST)


def format_ist(dt: datetime) -> str:
    return dt.astimezone(IST).strftime("%d %b %Y, %H:%M:%S IST")


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(min(1.0, a)))


def load_nodes() -> List[Dict[str, Any]]:
    df = pd.read_csv(DATA_PATH)
    nodes: List[Dict[str, Any]] = []
    for row in df.to_dict(orient="records"):
        nodes.append(
            {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "state": str(row["state"]),
                "lat": float(row["lat"]),
                "lon": float(row["lon"]),
                "km_marker": int(row["km_marker"]),
                "is_toll": bool(int(row["is_toll"])),
                "blackspot_weight": int(row["blackspot_weight"]),
            }
        )
    return nodes


def weather_label(code: Optional[int]) -> str:
    if code is None:
        return "Unknown"
    return WMO_LABELS.get(int(code), f"WMO {int(code)}")


def compute_risk(
    visibility_m: Optional[float],
    temp_c: Optional[float],
    dew_point_c: Optional[float],
    wind_kmh: Optional[float],
    precip_mm: Optional[float],
    weather_code: Optional[int],
    blackspot_weight: int,
    km_marker: int,
    humidity_pct: Optional[float] = None,
) -> Tuple[int, Dict[str, Any]]:
    """Compute a transparent 0-100 composite hazard risk score."""
    vis = 10000.0 if visibility_m is None else max(0.0, float(visibility_m))
    wind = 10.0 if wind_kmh is None else max(0.0, float(wind_kmh))
    precip = 0.0 if precip_mm is None else max(0.0, float(precip_mm))
    code = 0 if weather_code is None else int(weather_code)

    # 1. Visibility penalty: sharp spike below 1000m
    if vis < 200:
        vis_penalty = 56.0 + (200.0 - vis) / 200.0 * 10.0  # 56..66
    elif vis < 500:
        vis_penalty = 40.0 + (500.0 - vis) / 300.0 * 16.0  # 40..56
    elif vis < 1000:
        vis_penalty = 20.0 + (1000.0 - vis) / 500.0 * 20.0  # 20..40
    elif vis < 2500:
        vis_penalty = 8.0 + (2500.0 - vis) / 1500.0 * 12.0  # 8..20
    elif vis < 5000:
        vis_penalty = (5000.0 - vis) / 2500.0 * 8.0  # 0..8
    else:
        vis_penalty = 0.0

    # 2. Temperature - Dew Point spread (radiation fog formation indicator)
    spread = None
    dew_bonus = 0.0
    if temp_c is not None and dew_point_c is not None:
        spread = round(float(temp_c) - float(dew_point_c), 2)
        if spread < 1.0:
            dew_bonus = 18.0
        elif spread < 2.0:
            dew_bonus = 12.0 + (2.0 - spread) * 6.0
        elif spread < 3.5:
            dew_bonus = (3.5 - spread) / 1.5 * 8.0

    # 3. Low wind bonus (< 6 km/h traps ground fog)
    wind_bonus = 0.0
    if wind < 6.0:
        humidity_factor = 1.0 if (humidity_pct is not None and humidity_pct >= 75) or (spread is not None and spread < 3.0) else 0.5
        wind_bonus = ((6.0 - wind) / 6.0) * 10.0 * humidity_factor

    # 4. Heavy rain penalty (> 2 mm/h), amplified on Central/South highway stretches
    rain_penalty = 0.0
    if precip > 2.0:
        south_mult = 1.25 if km_marker >= 1500 else 1.0
        rain_penalty = min(30.0, (12.0 + (precip - 2.0) * 2.5) * south_mult)
    elif precip > 0.3:
        rain_penalty = (precip / 2.0) * 6.0

    # 5. WMO code severity modifier
    code_bonus = 0.0
    if code in (45, 48):
        code_bonus = 10.0
    elif code in (95, 96, 99):
        code_bonus = 14.0
    elif code in (65, 67, 82):
        code_bonus = 8.0
    elif code in (51, 53, 55, 61, 63, 80, 81):
        code_bonus = 4.0

    # Missing visibility alert adds modest uncertainty caution
    missing_vis_penalty = 12.0 if visibility_m is None else 0.0

    # 6. Baseline ambient highway risk + blackspot multiplier
    base_raw = 8.0 + vis_penalty + dew_bonus + wind_bonus + rain_penalty + code_bonus + missing_vis_penalty
    multiplier = 0.72 + 0.08 * max(1, min(5, int(blackspot_weight)))
    score = int(round(max(5.0, min(100.0, base_raw * multiplier))))

    breakdown = {
        "visibility_penalty": round(vis_penalty, 1),
        "dew_spread_c": spread,
        "dew_bonus": round(dew_bonus, 1),
        "wind_bonus": round(wind_bonus, 1),
        "rain_penalty": round(rain_penalty, 1),
        "weather_code_bonus": round(code_bonus, 1),
        "missing_sensor_penalty": round(missing_vis_penalty, 1),
        "blackspot_multiplier": round(multiplier, 2),
    }
    return score, breakdown


def build_vms_message(node: Dict[str, Any]) -> str:
    """Generate Variable Message Sign (VMS) advisory text for a checkpoint."""
    vis = node.get("visibility_m")
    precip = node.get("precipitation_mm") or 0.0
    risk = node["risk_score"]
    name = node["name"].upper()

    if node.get("sensor_status") == "missing":
        return f"CAUTION {name}: VIS SENSOR OFFLINE · DRIVE BELOW 50 KM/H · FOG LIGHTS ON"
    if vis is not None and vis < 200:
        return f"SEVERE FOG ALERT {name}: VIS {int(vis)}M · MAX 40 KM/H · USE HAZARD & FOG LAMPS"
    if precip > 2.0:
        return f"HEAVY RAIN {name}: {precip:.1f} MM/H · HYDROPLANING RISK · KEEP 60M GAP"
    if risk >= 80:
        vis_txt = f"{int(vis)}M" if vis is not None else "LOW"
        return f"CRITICAL CORRIDOR {name}: VIS {vis_txt} · PATROL ACTIVE · REDUCE SPEED"
    if risk >= 50:
        vis_txt = f"{int(vis)}M" if vis is not None else "MOD"
        return f"ADVISORY {name}: REDUCED VIS ({vis_txt}) · STAY IN LANE · NO OVERTAKING"
    return f"CLEAR {name}: NH-44 NORMAL FLOW · FOLLOW POSTED SPEED LIMITS"


def _deterministic_noise_type(node_id: int, hour: int) -> Optional[str]:
    """Deterministic simulation of delayed (20-30m) or missing sensors (~24% of nodes)."""
    bucket = (node_id * 17 + hour * 11 + 5) % 13
    if bucket == 0:
        return "missing"
    if bucket in (3, 8):
        return "delayed"
    return None


def _simulate_winter_fog_entry(node: Dict[str, Any], hour: int) -> Dict[str, Any]:
    """Generate synthetic Winter Fog Simulation Mode telemetry for one node/hour."""
    km = node["km_marker"]
    # Dense radiation fog peaks across J&K -> Punjab -> Haryana -> Delhi -> Agra at 04:00-07:00 IST
    north_intensity = 0.0
    if 180 <= km <= 1250:
        # Bell curve centered near Karnal/Ambala (km 700)
        north_intensity = math.exp(-((km - 680.0) / 360.0) ** 2)
    elif km < 180:
        north_intensity = 0.55  # Valley mist (Srinagar -> Banihal)
    elif km <= 1550:
        north_intensity = 0.25 * max(0.0, 1.0 - (km - 1250.0) / 350.0)

    # Diurnal curve peaking at 05:30 IST
    hour_dist = min(abs(hour - 5.5), 24.0 - abs(hour - 5.5))
    diurnal = math.exp(-(hour_dist / 3.4) ** 2)
    fog_strength = north_intensity * diurnal

    # Mild rain cell in South/Central stretch around afternoon/evening for multi-hazard demo
    rain_wave = math.exp(-((km - 2450.0) / 380.0) ** 2) * math.exp(-((hour - 17.0) / 3.2) ** 2)
    precip = round(max(0.0, rain_wave * 6.8), 1)

    if fog_strength > 0.65:
        vis = int(max(60, 260 - (fog_strength - 0.65) * 520 + (node["id"] % 5) * 14))
        wcode = 45
    elif fog_strength > 0.35:
        vis = int(320 + (0.65 - fog_strength) * 1800)
        wcode = 45
    elif precip > 2.5:
        vis = int(max(900, 4200 - precip * 450))
        wcode = 63 if precip < 5 else 65
    else:
        vis = int(max(1800, 9500 - fog_strength * 7500 - precip * 400))
        wcode = 2 if km > 2000 else 1

    # Temperature profile by latitude & hour
    lat = node["lat"]
    base_temp = 6.0 + (34.0 - lat) * 0.72
    temp_swing = 6.5 * math.sin((hour - 8) / 24.0 * 2 * math.pi)
    temp = round(base_temp + temp_swing, 1)
    spread = round(max(0.3, (1.0 - fog_strength) * 6.5 + (0.2 if precip > 2 else 0.0)), 1)
    dew = round(temp - spread, 1)
    humidity = int(min(100, max(35, round(100 - spread * 7.5))))
    wind = round(max(1.5, 14.0 - fog_strength * 11.5 + (node["id"] % 4) * 0.8), 1)

    return {
        "temperature_2m": temp,
        "dew_point_2m": dew,
        "relative_humidity_2m": humidity,
        "wind_speed_10m": wind,
        "visibility": vis,
        "precipitation": precip,
        "weather_code": wcode,
    }


class OpenMeteoCache:
    """In-memory 10-minute cache for batched Open-Meteo NH-44 telemetry."""

    def __init__(self, ttl_seconds: int = CACHE_TTL_SECONDS) -> None:
        self.ttl_seconds = ttl_seconds
        self._nodes: List[Dict[str, Any]] = load_nodes()
        self._raw_payload: Optional[List[Dict[str, Any]]] = None
        self._fetched_at_epoch: float = 0.0
        self._fetched_at_ist: Optional[str] = None
        self._last_error: Optional[str] = None

    @property
    def nodes(self) -> List[Dict[str, Any]]:
        return self._nodes

    def _fetch_from_open_meteo(self) -> List[Dict[str, Any]]:
        """Fetch live current + 24h hourly telemetry in one batched API call."""
        lats = ",".join(f"{n['lat']:.3f}" for n in self._nodes)
        lons = ",".join(f"{n['lon']:.3f}" for n in self._nodes)
        params = {
            "latitude": lats,
            "longitude": lons,
            "current": CURRENT_VARS,
            "hourly": HOURLY_VARS,
            "forecast_days": 1,
            "timezone": "Asia/Kolkata",
        }
        resp = requests.get(OPEN_METEO_URL, params=params, timeout=25)
        resp.raise_for_status()
        payload = resp.json()
        if isinstance(payload, dict):
            payload = [payload]
        if not isinstance(payload, list) or len(payload) != len(self._nodes):
            raise ValueError(
                f"Unexpected Open-Meteo response size: expected {len(self._nodes)}, got {len(payload) if isinstance(payload, list) else type(payload)}"
            )
        return payload

    def get_weather_bundle(self, force_refresh: bool = False) -> Tuple[List[Dict[str, Any]], str, str, Optional[str]]:
        """Return (payload, data_source, last_updated_ist, warning)."""
        now_epoch = time.time()
        cache_fresh = (
            self._raw_payload is not None
            and (now_epoch - self._fetched_at_epoch) < self.ttl_seconds
        )

        if cache_fresh and not force_refresh:
            return self._raw_payload, "cached", self._fetched_at_ist or format_ist(now_ist()), None

        try:
            payload = self._fetch_from_open_meteo()
            self._raw_payload = payload
            self._fetched_at_epoch = time.time()
            self._fetched_at_ist = format_ist(now_ist())
            self._last_error = None
            return payload, "live", self._fetched_at_ist, None
        except Exception as exc:
            self._last_error = str(exc)
            if self._raw_payload is not None:
                warning = f"Live refresh failed ({exc}); serving cached Open-Meteo snapshot."
                return self._raw_payload, "cached", self._fetched_at_ist or format_ist(now_ist()), warning
            raise LiveDataUnavailableError(
                f"Open-Meteo live API is unavailable and no cached data exists: {exc}"
            ) from exc

    def _extract_telemetry(
        self, entry: Dict[str, Any], hour: int, use_current: bool
    ) -> Dict[str, Any]:
        if use_current and isinstance(entry.get("current"), dict):
            src = entry["current"]
            return {
                "temperature_2m": src.get("temperature_2m"),
                "dew_point_2m": src.get("dew_point_2m"),
                "relative_humidity_2m": src.get("relative_humidity_2m"),
                "wind_speed_10m": src.get("wind_speed_10m"),
                "visibility": src.get("visibility"),
                "precipitation": src.get("precipitation"),
                "weather_code": src.get("weather_code"),
            }

        hourly = entry.get("hourly") or {}

        def _val(key: str, h: int) -> Any:
            arr = hourly.get(key)
            if isinstance(arr, list) and 0 <= h < len(arr):
                return arr[h]
            return None

        return {
            "temperature_2m": _val("temperature_2m", hour),
            "dew_point_2m": _val("dew_point_2m", hour),
            "relative_humidity_2m": _val("relative_humidity_2m", hour),
            "wind_speed_10m": _val("wind_speed_10m", hour),
            "visibility": _val("visibility", hour),
            "precipitation": _val("precipitation", hour),
            "weather_code": _val("weather_code", hour),
        }

    def build_snapshot(
        self,
        hour_param: str = "current",
        mode: str = "live",
        noisy_sensors: bool = False,
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        """Build enriched NH-44 node snapshots + 24-hour corridor profile."""
        current_ist = now_ist()
        current_hour = current_ist.hour
        use_current = hour_param == "current" or hour_param is None or str(hour_param).strip() == ""
        if use_current:
            selected_hour = current_hour
        else:
            try:
                selected_hour = max(0, min(23, int(hour_param)))
            except ValueError:
                selected_hour = current_hour
                use_current = True

        mode = "simulation" if str(mode).lower() == "simulation" else "live"
        warning: Optional[str] = None
        payload: Optional[List[Dict[str, Any]]] = None

        if mode == "simulation":
            data_source = "simulation"
            last_updated_ist = format_ist(current_ist)
        else:
            payload, data_source, last_updated_ist, warning = self.get_weather_bundle(
                force_refresh=force_refresh
            )

        enriched_nodes: List[Dict[str, Any]] = []
        hourly_corridor_avg: List[float] = [0.0] * 24
        hourly_high_risk_count: List[int] = [0] * 24
        hourly_min_vis: List[float] = [100000.0] * 24

        for idx, base in enumerate(self._nodes):
            # Compute 24h profile per node for timeline charts & forecast sparklines
            for h in range(24):
                if mode == "simulation":
                    ht = _simulate_winter_fog_entry(base, h)
                else:
                    ht = self._extract_telemetry(payload[idx], h, use_current=False)  # type: ignore[index]
                hrisk, _ = compute_risk(
                    ht.get("visibility"),
                    ht.get("temperature_2m"),
                    ht.get("dew_point_2m"),
                    ht.get("wind_speed_10m"),
                    ht.get("precipitation"),
                    ht.get("weather_code"),
                    base["blackspot_weight"],
                    base["km_marker"],
                    ht.get("relative_humidity_2m"),
                )
                hourly_corridor_avg[h] += hrisk
                if hrisk >= 80:
                    hourly_high_risk_count[h] += 1
                vis_h = ht.get("visibility")
                if vis_h is not None and vis_h < hourly_min_vis[h]:
                    hourly_min_vis[h] = float(vis_h)

            if mode == "simulation":
                tel = _simulate_winter_fog_entry(base, selected_hour)
            else:
                tel = self._extract_telemetry(payload[idx], selected_hour, use_current=use_current)  # type: ignore[index]

            sensor_status = "ok"
            sensor_delay_min = 0
            if noisy_sensors:
                noise = _deterministic_noise_type(base["id"], selected_hour)
                if noise == "missing":
                    tel["visibility"] = None
                    sensor_status = "missing"
                elif noise == "delayed":
                    prev_h = (selected_hour - 1) % 24
                    prev_tel = (
                        _simulate_winter_fog_entry(base, prev_h)
                        if mode == "simulation"
                        else self._extract_telemetry(payload[idx], prev_h, use_current=False)  # type: ignore[index]
                    )
                    tel["visibility"] = prev_tel.get("visibility")
                    tel["temperature_2m"] = prev_tel.get("temperature_2m")
                    tel["dew_point_2m"] = prev_tel.get("dew_point_2m")
                    sensor_status = "delayed"
                    sensor_delay_min = 20 + ((base["id"] * 3 + selected_hour) % 11)

            score, breakdown = compute_risk(
                tel.get("visibility"),
                tel.get("temperature_2m"),
                tel.get("dew_point_2m"),
                tel.get("wind_speed_10m"),
                tel.get("precipitation"),
                tel.get("weather_code"),
                base["blackspot_weight"],
                base["km_marker"],
                tel.get("relative_humidity_2m"),
            )

            node_obj = {
                **base,
                "temperature_c": None if tel.get("temperature_2m") is None else round(float(tel["temperature_2m"]), 1),
                "dew_point_c": None if tel.get("dew_point_2m") is None else round(float(tel["dew_point_2m"]), 1),
                "humidity_pct": None if tel.get("relative_humidity_2m") is None else round(float(tel["relative_humidity_2m"]), 0),
                "wind_kmh": None if tel.get("wind_speed_10m") is None else round(float(tel["wind_speed_10m"]), 1),
                "visibility_m": None if tel.get("visibility") is None else round(float(tel["visibility"]), 0),
                "precipitation_mm": None if tel.get("precipitation") is None else round(float(tel["precipitation"]), 2),
                "weather_code": None if tel.get("weather_code") is None else int(tel["weather_code"]),
                "weather_label": weather_label(tel.get("weather_code")),
                "risk_score": score,
                "risk_level": "high" if score >= 80 else ("medium" if score >= 50 else "low"),
                "risk_breakdown": breakdown,
                "sensor_status": sensor_status,
                "sensor_delay_min": sensor_delay_min,
            }
            node_obj["vms_message"] = build_vms_message(node_obj)
            enriched_nodes.append(node_obj)

        n_count = max(1, len(self._nodes))
        hourly_profile = [
            {
                "hour": h,
                "label": f"{h:02d}:00",
                "avg_risk": round(hourly_corridor_avg[h] / n_count, 1),
                "high_risk_nodes": hourly_high_risk_count[h],
                "min_visibility_m": int(hourly_min_vis[h]) if hourly_min_vis[h] < 100000 else None,
            }
            for h in range(24)
        ]

        return {
            "nodes": enriched_nodes,
            "hourly_profile": hourly_profile,
            "selected_hour": selected_hour,
            "current_ist_hour": current_hour,
            "is_current_hour": use_current,
            "data_source": data_source,
            "last_updated_ist": last_updated_ist,
            "cache_ttl_seconds": self.ttl_seconds,
            "warning": warning,
            "noisy_sensors": noisy_sensors,
        }


weather_cache = OpenMeteoCache()
