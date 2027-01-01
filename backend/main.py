"""FastAPI server for HIGHWAY-SHIELD: Dynamic Highway Fog & Blackspot Dispatch."""

from __future__ import annotations

import os
from typing import Any, Dict, Optional

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from data_engine import LiveDataUnavailableError, format_ist, now_ist, weather_cache
from optimizer import dispatch_for_incident, optimize_corridor

load_dotenv()

app = FastAPI(
    title="HIGHWAY-SHIELD API",
    description="Dynamic NH-44 Fog & Accident Blackspot Dispatch Optimization Engine",
    version="1.0.0",
)

allowed_origins = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins if allowed_origins else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class IncidentRequest(BaseModel):
    lat: Optional[float] = None
    lon: Optional[float] = None
    node_id: Optional[int] = None
    hour: str = "current"
    vans: int = Field(default=12, ge=3, le=30)
    mode: str = "live"
    noisy_sensors: bool = False


class AlertRequest(BaseModel):
    message: Optional[str] = None
    node_name: Optional[str] = None
    risk_score: Optional[int] = None
    vms_message: Optional[str] = None


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "HIGHWAY-SHIELD",
        "nodes": len(weather_cache.nodes),
        "timestamp_ist": format_ist(now_ist()),
    }


@app.get("/api/corridor")
def get_corridor(
    hour: str = Query(default="current", description="'current' or integer 0..23"),
    vans: int = Query(default=12, ge=3, le=30, description="Number of patrol vans"),
    mode: str = Query(default="live", pattern="^(live|simulation)$"),
    noisy_sensors: bool = Query(default=False),
    shift_penalty: int = Query(default=180, ge=0, le=1000),
) -> Dict[str, Any]:
    try:
        snapshot = weather_cache.build_snapshot(
            hour_param=hour,
            mode=mode,
            noisy_sensors=noisy_sensors,
            force_refresh=False,
        )
    except LiveDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    opt = optimize_corridor(
        nodes=snapshot["nodes"],
        num_vans=vans,
        shift_penalty=shift_penalty,
        mode=snapshot["data_source"] if snapshot["data_source"] == "simulation" else "live",
        selected_hour=snapshot["selected_hour"],
        noisy_sensors=noisy_sensors,
    )

    nodes = snapshot["nodes"]
    patrol_node_ids = {u["node_id"] for u in opt["units"]["patrol_vans"]}
    crane_node_ids = {u["node_id"] for u in opt["units"]["cranes"]}
    amb_node_ids = {u["node_id"] for u in opt["units"]["ambulances"]}

    for nd in nodes:
        nd["has_patrol_van"] = nd["id"] in patrol_node_ids
        nd["has_crane"] = nd["id"] in crane_node_ids
        nd["has_ambulance"] = nd["id"] in amb_node_ids

    high_risk = [n for n in nodes if n["risk_score"] >= 80]
    med_risk = [n for n in nodes if 50 <= n["risk_score"] < 80]
    low_vis = [n for n in nodes if n.get("visibility_m") is not None and n["visibility_m"] < 1000]
    avg_risk = round(sum(n["risk_score"] for n in nodes) / max(1, len(nodes)), 1)
    peak_node = max(nodes, key=lambda n: n["risk_score"])

    return {
        **snapshot,
        **opt,
        "summary": {
            "total_nodes": len(nodes),
            "corridor_km": nodes[-1]["km_marker"] if nodes else 3745,
            "avg_risk": avg_risk,
            "high_risk_count": len(high_risk),
            "medium_risk_count": len(med_risk),
            "low_visibility_count": len(low_vis),
            "peak_node": {
                "id": peak_node["id"],
                "name": peak_node["name"],
                "state": peak_node["state"],
                "risk_score": peak_node["risk_score"],
                "visibility_m": peak_node.get("visibility_m"),
            },
        },
        "vms_alerts": [
            {
                "node_id": n["id"],
                "node_name": n["name"],
                "state": n["state"],
                "km_marker": n["km_marker"],
                "risk_score": n["risk_score"],
                "visibility_m": n.get("visibility_m"),
                "message": n["vms_message"],
            }
            for n in sorted(nodes, key=lambda x: x["risk_score"], reverse=True)[:10]
        ],
    }


@app.post("/api/refresh")
def refresh_live_data(
    hour: str = Query(default="current"),
    vans: int = Query(default=12, ge=3, le=30),
    noisy_sensors: bool = Query(default=False),
) -> Dict[str, Any]:
    """Force a fresh Open-Meteo pull and refresh the in-memory cache."""
    try:
        snapshot = weather_cache.build_snapshot(
            hour_param=hour,
            mode="live",
            noisy_sensors=noisy_sensors,
            force_refresh=True,
        )
    except LiveDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    opt = optimize_corridor(
        nodes=snapshot["nodes"],
        num_vans=vans,
        mode="live",
        selected_hour=snapshot["selected_hour"],
        noisy_sensors=noisy_sensors,
    )
    return {
        "refreshed": snapshot["data_source"] == "live",
        "data_source": snapshot["data_source"],
        "last_updated_ist": snapshot["last_updated_ist"],
        "warning": snapshot["warning"],
        "node_count": len(snapshot["nodes"]),
        "benchmark": opt["benchmark"],
    }


@app.post("/api/simulate-incident")
def simulate_incident(req: IncidentRequest) -> Dict[str, Any]:
    """Dispatch nearest Patrol Van, Recovery Crane & Ambulance with fog-adjusted ETA."""
    try:
        snapshot = weather_cache.build_snapshot(
            hour_param=req.hour,
            mode=req.mode,
            noisy_sensors=req.noisy_sensors,
            force_refresh=False,
        )
    except LiveDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    opt = optimize_corridor(
        nodes=snapshot["nodes"],
        num_vans=req.vans,
        mode=snapshot["data_source"] if snapshot["data_source"] == "simulation" else "live",
        selected_hour=snapshot["selected_hour"],
        noisy_sensors=req.noisy_sensors,
    )

    try:
        result = dispatch_for_incident(
            nodes=snapshot["nodes"],
            units=opt["units"],
            lat=req.lat,
            lon=req.lon,
            node_id=req.node_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        **result,
        "data_source": snapshot["data_source"],
        "last_updated_ist": snapshot["last_updated_ist"],
    }


@app.post("/api/send-alert")
def send_alert(req: AlertRequest) -> Dict[str, Any]:
    """Send alert via Telegram Bot API if configured, else log gracefully to console."""
    text = req.message or (
        f"HIGHWAY-SHIELD ALERT\n"
        f"Checkpoint: {req.node_name or 'NH-44 Corridor'}\n"
        f"Risk Score: {req.risk_score if req.risk_score is not None else 'N/A'}/100\n"
        f"VMS: {req.vms_message or 'Reduce speed and activate fog lamps.'}\n"
        f"Timestamp: {format_ist(now_ist())}"
    )

    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()

    if not token or not chat_id:
        print(f"[HIGHWAY-SHIELD ALERT | CONSOLE MODE]\n{text}\n")
        return {
            "sent": False,
            "channel": "console",
            "detail": "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured; alert logged to backend console.",
            "preview": text,
            "timestamp_ist": format_ist(now_ist()),
        }

    try:
        resp = requests.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={"chat_id": chat_id, "text": text},
            timeout=10,
        )
        resp.raise_for_status()
        return {
            "sent": True,
            "channel": "telegram",
            "detail": "Alert delivered to Telegram.",
            "preview": text,
            "timestamp_ist": format_ist(now_ist()),
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Telegram delivery failed: {exc}") from exc
