"""Multi-Resource Optimization & Monte Carlo Benchmark Engine for HIGHWAY-SHIELD.

Uses Google OR-Tools CP-SAT to solve the dynamic p-median / covering problem
across NH-44 for 3 emergency unit types:
  - Patrol Vans
  - Recovery Cranes
  - Ambulances

Supports a Shift Penalty to prevent unnecessary fleet thrashing and runs a
500-burst weighted Monte Carlo benchmark comparing Static Toll-Plaza Baseline
against HIGHWAY-SHIELD Dynamic Optimization.
"""

from __future__ import annotations

import math
import random
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from ortools.sat.python import cp_model

from data_engine import haversine_km

# Tracks prior patrol van deployment per mode to apply shift penalty smoothly
_PREVIOUS_DEPLOYMENTS: Dict[str, List[int]] = {}


def _corridor_distance_matrix(nodes: List[Dict[str, Any]]) -> List[List[int]]:
    """Highway km distance matrix between every pair of NH-44 checkpoints."""
    kms = [int(n["km_marker"]) for n in nodes]
    n = len(kms)
    return [[abs(kms[i] - kms[j]) for j in range(n)] for i in range(n)]


def solve_p_median_cpsat(
    weights: List[float],
    dist_matrix: List[List[int]],
    num_units: int,
    prev_indices: Optional[List[int]] = None,
    shift_penalty: int = 180,
    max_time_sec: float = 2.0,
) -> Tuple[List[int], List[int], str]:
    """Solve p-median covering via Google OR-Tools CP-SAT.

    Returns (unit_node_indices, assignment_node_to_unit_idx, solver_status).
    """
    n = len(weights)
    p = max(1, min(int(num_units), n))

    model = cp_model.CpModel()
    y = [model.NewBoolVar(f"open_{j}") for j in range(n)]
    x = [[model.NewBoolVar(f"assign_{i}_{j}") for j in range(n)] for i in range(n)]

    # Exactly p active units
    model.Add(sum(y) == p)

    # Every node must be covered by exactly one active unit
    for i in range(n):
        model.Add(sum(x[i][j] for j in range(n)) == 1)
        for j in range(n):
            model.Add(x[i][j] <= y[j])

    # Scale float weights to integers cleanly for CP-SAT
    int_weights = [max(1, int(round(w * 10))) for w in weights]

    obj_terms = []
    for i in range(n):
        wi = int_weights[i]
        for j in range(n):
            cost = wi * dist_matrix[i][j]
            if cost > 0:
                obj_terms.append(cost * x[i][j])

    # Shift penalty discourages churning units away from prior stations
    if prev_indices and shift_penalty > 0:
        prev_set = set(prev_indices)
        # Scale shift penalty to match weighted-distance scale
        scaled_penalty = int(shift_penalty * 100)
        for j in range(n):
            if j not in prev_set:
                obj_terms.append(scaled_penalty * y[j])

    model.Minimize(sum(obj_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max_time_sec
    solver.parameters.num_search_workers = 4
    status = solver.Solve(model)
    status_name = solver.StatusName(status)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        # Fallback: greedy spread if solver times out unexpectedly
        step = max(1, n // p)
        chosen = [min(n - 1, idx * step) for idx in range(p)]
        chosen = sorted(set(chosen))
        while len(chosen) < p:
            for c in range(n):
                if c not in chosen:
                    chosen.append(c)
                    break
        chosen.sort()
        assignments = [min(chosen, key=lambda j: dist_matrix[i][j]) for i in range(n)]
        return chosen, assignments, f"FALLBACK ({status_name})"

    chosen = [j for j in range(n) if solver.Value(y[j]) == 1]
    assignments = []
    for i in range(n):
        assigned = chosen[0]
        for j in chosen:
            if solver.Value(x[i][j]) == 1:
                assigned = j
                break
        assignments.append(assigned)
    return chosen, assignments, status_name


def _static_toll_baseline(nodes: List[Dict[str, Any]], num_units: int) -> List[int]:
    """Select fixed major toll plazas evenly spaced along NH-44 as the baseline."""
    toll_ids = [i for i, n in enumerate(nodes) if n.get("is_toll")]
    pool = toll_ids if len(toll_ids) >= num_units else list(range(len(nodes)))
    p = max(1, min(num_units, len(pool)))
    if p == len(pool):
        return pool
    # Pick evenly spaced indices across the toll plaza pool
    idxs = sorted(set(int(round(k * (len(pool) - 1) / (p - 1))) for k in range(p)))
    # Ensure exact count
    candidate = 0
    while len(idxs) < p:
        if candidate not in idxs:
            idxs.append(candidate)
        candidate += 1
    idxs.sort()
    return [pool[i] for i in idxs[:p]]


def _travel_speed_kmph(visibility_m: Optional[float]) -> float:
    """Fog-adjusted emergency response speed: 40 km/h if visibility < 200m, else 70 km/h."""
    if visibility_m is None or visibility_m < 200:
        return 40.0
    return 70.0


def _response_minutes(node_idx: int, unit_indices: List[int], nodes: List[Dict[str, Any]], dist_matrix: List[List[int]]) -> Tuple[float, int, float]:
    """Return (eta_minutes, nearest_unit_node_idx, distance_km)."""
    nearest_j = min(unit_indices, key=lambda j: dist_matrix[node_idx][j])
    dist_km = float(dist_matrix[node_idx][nearest_j])
    speed = _travel_speed_kmph(nodes[node_idx].get("visibility_m"))
    # Include 1.5 min dispatch mobilization time for realism
    eta_min = 1.5 + (dist_km / speed) * 60.0
    return eta_min, nearest_j, dist_km


def run_monte_carlo_benchmark(
    nodes: List[Dict[str, Any]],
    dist_matrix: List[List[int]],
    static_vans: List[int],
    dynamic_vans: List[int],
    seed_key: Tuple[Any, ...],
    num_trials: int = 500,
) -> Dict[str, Any]:
    """Run 500 risk-weighted incident bursts comparing Static vs Dynamic fleets."""
    rng = random.Random(hash(seed_key) & 0xFFFFFFFF)
    weights = [max(1.0, float(n["risk_score"])) for n in nodes]
    sampled = rng.choices(range(len(nodes)), weights=weights, k=num_trials)

    static_times = np.array(
        [_response_minutes(i, static_vans, nodes, dist_matrix)[0] for i in sampled],
        dtype=float,
    )
    dynamic_times = np.array(
        [_response_minutes(i, dynamic_vans, nodes, dist_matrix)[0] for i in sampled],
        dtype=float,
    )

    static_avg = float(np.mean(static_times))
    dynamic_avg = float(np.mean(dynamic_times))
    static_p90 = float(np.percentile(static_times, 90))
    dynamic_p90 = float(np.percentile(dynamic_times, 90))
    pct_faster = ((static_avg - dynamic_avg) / static_avg * 100.0) if static_avg > 0 else 0.0

    # Distribution histogram buckets (minutes)
    bins = [(0, 15, "0–15m"), (15, 30, "15–30m"), (30, 60, "30–60m"), (60, 90, "60–90m"), (90, 9999, "90m+")]
    histogram = []
    for lo, hi, label in bins:
        histogram.append(
            {
                "bucket": label,
                "static": int(np.sum((static_times >= lo) & (static_times < hi))),
                "dynamic": int(np.sum((dynamic_times >= lo) & (dynamic_times < hi))),
            }
        )

    # Regional comparison (North / Central / South)
    regions = [
        ("North (0–1100 km)", lambda n: n["km_marker"] <= 1100),
        ("Central (1100–2450 km)", lambda n: 1100 < n["km_marker"] <= 2450),
        ("South (2450+ km)", lambda n: n["km_marker"] > 2450),
    ]
    regional = []
    for rname, pred in regions:
        r_idx = [idx for idx in sampled if pred(nodes[idx])]
        if not r_idx:
            continue
        s_avg = float(np.mean([_response_minutes(i, static_vans, nodes, dist_matrix)[0] for i in r_idx]))
        d_avg = float(np.mean([_response_minutes(i, dynamic_vans, nodes, dist_matrix)[0] for i in r_idx]))
        regional.append(
            {
                "region": rname,
                "static_avg_min": round(s_avg, 1),
                "dynamic_avg_min": round(d_avg, 1),
                "incidents": len(r_idx),
            }
        )

    return {
        "trials": num_trials,
        "static_avg_min": round(static_avg, 1),
        "dynamic_avg_min": round(dynamic_avg, 1),
        "static_p90_min": round(static_p90, 1),
        "dynamic_p90_min": round(dynamic_p90, 1),
        "avg_minutes_saved": round(static_avg - dynamic_avg, 1),
        "pct_faster": round(pct_faster, 1),
        "histogram": histogram,
        "regional": regional,
    }


def optimize_corridor(
    nodes: List[Dict[str, Any]],
    num_vans: int = 12,
    shift_penalty: int = 180,
    mode: str = "live",
    selected_hour: int = 0,
    noisy_sensors: bool = False,
) -> Dict[str, Any]:
    """Run multi-resource CP-SAT optimization for Patrol Vans, Cranes & Ambulances."""
    num_vans = max(3, min(30, int(num_vans)))
    dist_matrix = _corridor_distance_matrix(nodes)

    patrol_weights = [float(n["risk_score"]) for n in nodes]
    crane_weights = [
        float(n["risk_score"]) * (0.7 + 0.16 * n["blackspot_weight"]) for n in nodes
    ]
    ambulance_weights = [
        max(18.0, float(n["risk_score"]) * 1.1) for n in nodes
    ]

    num_cranes = max(2, min(18, int(round(num_vans * 0.5))))
    num_ambulances = max(2, min(20, int(round(num_vans * 0.6))))

    prev_key = f"{mode}:{num_vans}"
    prev_vans = _PREVIOUS_DEPLOYMENTS.get(prev_key)

    patrol_nodes, patrol_assign, patrol_status = solve_p_median_cpsat(
        patrol_weights, dist_matrix, num_vans, prev_indices=prev_vans, shift_penalty=shift_penalty
    )
    _PREVIOUS_DEPLOYMENTS[prev_key] = patrol_nodes

    crane_nodes, _, crane_status = solve_p_median_cpsat(
        crane_weights, dist_matrix, num_cranes, prev_indices=None, shift_penalty=0
    )
    ambulance_nodes, _, amb_status = solve_p_median_cpsat(
        ambulance_weights, dist_matrix, num_ambulances, prev_indices=None, shift_penalty=0
    )

    static_baseline_nodes = _static_toll_baseline(nodes, num_vans)

    # Relocations vs previous run
    relocated_count = 0
    if prev_vans:
        relocated_count = len(set(patrol_nodes) - set(prev_vans))

    def _build_units(indices: List[int], unit_type: str, prefix: str) -> List[Dict[str, Any]]:
        result = []
        for idx_num, node_idx in enumerate(indices, start=1):
            nd = nodes[node_idx]
            covered_count = (
                sum(1 for a in patrol_assign if a == node_idx)
                if unit_type == "patrol_van"
                else 0
            )
            result.append(
                {
                    "unit_id": f"{prefix}-{idx_num:02d}",
                    "type": unit_type,
                    "node_id": nd["id"],
                    "node_name": nd["name"],
                    "state": nd["state"],
                    "lat": nd["lat"],
                    "lon": nd["lon"],
                    "km_marker": nd["km_marker"],
                    "risk_score": nd["risk_score"],
                    "covered_nodes": covered_count,
                    "relocated": bool(prev_vans and node_idx not in prev_vans) if unit_type == "patrol_van" else False,
                }
            )
        return result

    units = {
        "patrol_vans": _build_units(patrol_nodes, "patrol_van", "PV"),
        "cranes": _build_units(crane_nodes, "crane", "CR"),
        "ambulances": _build_units(ambulance_nodes, "ambulance", "AM"),
    }

    # Build coverage links connecting every checkpoint to its assigned patrol van
    coverage_links = []
    for i, nd in enumerate(nodes):
        assigned_idx = patrol_assign[i]
        target = nodes[assigned_idx]
        dist_km = float(dist_matrix[i][assigned_idx])
        eta_min = round(1.5 + dist_km / _travel_speed_kmph(nd.get("visibility_m")) * 60.0, 1)
        coverage_links.append(
            {
                "node_id": nd["id"],
                "node_name": nd["name"],
                "from_lat": nd["lat"],
                "from_lon": nd["lon"],
                "unit_node_id": target["id"],
                "unit_node_name": target["name"],
                "to_lat": target["lat"],
                "to_lon": target["lon"],
                "distance_km": dist_km,
                "eta_min": eta_min,
            }
        )

    benchmark = run_monte_carlo_benchmark(
        nodes,
        dist_matrix,
        static_baseline_nodes,
        patrol_nodes,
        seed_key=(mode, selected_hour, num_vans, noisy_sensors),
        num_trials=500,
    )

    return {
        "units": units,
        "static_baseline_node_ids": [nodes[j]["id"] for j in static_baseline_nodes],
        "coverage_links": coverage_links,
        "benchmark": benchmark,
        "solver": {
            "engine": "Google OR-Tools CP-SAT",
            "patrol_status": patrol_status,
            "crane_status": crane_status,
            "ambulance_status": amb_status,
            "shift_penalty": shift_penalty,
            "relocated_units": relocated_count,
            "fleet_summary": {
                "patrol_vans": len(patrol_nodes),
                "cranes": len(crane_nodes),
                "ambulances": len(ambulance_nodes),
                "total_units": len(patrol_nodes) + len(crane_nodes) + len(ambulance_nodes),
            },
        },
    }


def dispatch_for_incident(
    nodes: List[Dict[str, Any]],
    units: Dict[str, List[Dict[str, Any]]],
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    node_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Find nearest Patrol Van, Crane, and Ambulance with fog-adjusted ETA."""
    if node_id is not None:
        target_node = next((n for n in nodes if n["id"] == int(node_id)), None)
    else:
        target_node = None

    if target_node is None:
        if lat is None or lon is None:
            raise ValueError("Provide either node_id or both lat and lon.")
        target_node = min(nodes, key=lambda n: haversine_km(lat, lon, n["lat"], n["lon"]))

    inc_lat = float(lat) if lat is not None else target_node["lat"]
    inc_lon = float(lon) if lon is not None else target_node["lon"]
    vis = target_node.get("visibility_m")
    speed_kmph = _travel_speed_kmph(vis)

    dispatched: Dict[str, Dict[str, Any]] = {}
    for key, label in [
        ("patrol_vans", "Patrol Van"),
        ("cranes", "Recovery Crane"),
        ("ambulances", "Ambulance"),
    ]:
        pool = units.get(key) or []
        if not pool:
            continue
        best = min(pool, key=lambda u: abs(u["km_marker"] - target_node["km_marker"]))
        corridor_dist = abs(best["km_marker"] - target_node["km_marker"])
        straight_dist = haversine_km(inc_lat, inc_lon, best["lat"], best["lon"])
        # Use max to account for road curvature when user clicks slightly off-node
        dist_km = round(max(float(corridor_dist), straight_dist * 1.15), 1)
        eta_min = round(1.5 + (dist_km / speed_kmph) * 60.0, 1)
        dispatched[key] = {
            **best,
            "label": label,
            "distance_km": dist_km,
            "speed_kmph": speed_kmph,
            "eta_min": eta_min,
        }

    return {
        "incident": {
            "node_id": target_node["id"],
            "node_name": target_node["name"],
            "state": target_node["state"],
            "lat": inc_lat,
            "lon": inc_lon,
            "km_marker": target_node["km_marker"],
            "visibility_m": vis,
            "risk_score": target_node["risk_score"],
            "weather_label": target_node["weather_label"],
            "vms_message": target_node["vms_message"],
            "response_speed_kmph": speed_kmph,
            "fog_protocol_active": speed_kmph <= 40.0,
        },
        "dispatched": dispatched,
    }
