# HIGHWAY-SHIELD

**Dynamic Highway Fog & Accident Blackspot Dispatch System** covering the full **NH-44 corridor** in India (`Srinagar → Kanyakumari`, **3,745 km**, **53 real GPS checkpoints** including Jammu, Jalandhar, Ludhiana, Ambala, Karnal, Panipat, Delhi, Agra, Gwalior, Jhansi, Nagpur, Hyderabad, Bengaluru, Salem, Madurai, and Kanyakumari).

---

## Key Features

- **LIVE Data by Default (`mode=live`)**
  - Pulls real-time `current` conditions and 24-hour `hourly` forecasts from the free **Open-Meteo API** (`https://api.open-meteo.com/v1/forecast`, no API key required) using a single batched coordinate request (`timezone=Asia/Kolkata`).
  - **10-minute in-memory cache**, manual **Refresh Live Data** button, **Last Updated: [IST Timestamp]** badge, and explicit **`LIVE OPEN-METEO`** / **`CACHED OPEN-METEO`** / **`SIMULATION MODE`** status indicators.
  - Never silently fakes live data if Open-Meteo is unreachable.
- **Composite Hourly Risk Engine (0–100)**
  - Visibility penalty (sharp spike below `1000 m`), Temperature–Dew Point spread (`< 2 °C` radiation fog bonus), low wind bonus (`< 6 km/h`), heavy rain penalty (`> 2 mm/h`, amplified for Central/South stretches), WMO weather-code modifier, and historical `blackspot_weight` multiplier.
- **Google OR-Tools CP-SAT Multi-Resource Optimizer**
  - Dynamically solves the p-median / covering problem across all 53 checkpoints for **3 vehicle types**: **Patrol Vans**, **Recovery Cranes**, and **Ambulances**.
  - Configurable fleet size (`3`–`30` patrol vans) and **Shift Penalty** slider to prevent unnecessary fleet thrashing.
- **Monte Carlo Validation (500 Weighted Incident Bursts)**
  - Compares a **Static Baseline** (fixed major toll plazas) against **HIGHWAY-SHIELD Dynamic Optimization**.
  - Returns average ETA, 90th-percentile (P90) ETA, `% faster response`, regional comparison (North/Central/South), and distribution histograms.
- **Interactive Dark-Mode Command Center (Next.js + Leaflet + Recharts)**
  - Full-India **CartoDB Dark Matter** map with NH-44 polyline, color-coded risk circles (`Green <50`, `Amber 50–79`, `Red 80+`), pulsing vehicle icons (`V`, `C`, `A`), dashed coverage links, and optional static baseline overlay.
  - **Click-to-Simulate Accident** on any node or table row → dispatches nearest Patrol Van, Recovery Crane, and Ambulance with fog-adjusted ETA (`40 km/h` if visibility `< 200 m`, else `70 km/h`).
  - **24-Hour Time Slider** (`00:00` → `23:00` IST) with Play/Pause animation, defaulting to the current IST hour.
  - **Noisy / Delayed Sensor Toggle** (simulates 20–30 min delayed or offline visibility alerts).
  - **Optional Winter Fog Simulation Mode** strictly for testing/demos.
  - **VMS Warning Advisory Boards** and optional **Telegram Bot Alerts** (`/api/send-alert`).

---

## Architecture

```text
highway-shield/
├── backend/
│   ├── data/nh44_nodes.csv      # 53 NH-44 GPS checkpoints (id, name, state, lat, lon, km_marker, is_toll, blackspot_weight)
│   ├── data_engine.py           # Open-Meteo batched client, 10-min cache, risk scoring, VMS & noise simulation
│   ├── optimizer.py             # Google OR-Tools CP-SAT p-median solver & 500-burst Monte Carlo benchmark
│   ├── main.py                  # FastAPI server (CORS, /api/corridor, /api/refresh, /api/simulate-incident, /api/send-alert)
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── src/app/                 # Next.js App Router (layout, page, dark Tailwind + Leaflet CSS)
    ├── src/components/
    │   ├── CorridorMap.tsx      # Interactive Leaflet map (CartoDB Dark Matter, pulsing markers, dispatch popups)
    │   ├── ChartsPanel.tsx      # Recharts 24h risk curve, Monte Carlo histogram & regional ETA bars
    │   └── DashboardClient.tsx  # Full command center UI & state controls
    ├── src/lib/                 # API client & TypeScript types
    ├── package.json
    └── .env.example
```

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Service health check & node count |
| `GET` | `/api/corridor?hour=current&vans=12&mode=live&noisy_sensors=false&shift_penalty=180` | Live weather/risk scores, OR-Tools unit placements, coverage links, VMS messages, Monte Carlo benchmark, `data_source`, `last_updated_ist` |
| `POST` | `/api/refresh` | Forces a fresh Open-Meteo pull and refreshes the 10-minute cache |
| `POST` | `/api/simulate-incident` | Accepts `{ lat, lon, node_id, hour, vans, mode, noisy_sensors }` and returns nearest Patrol Van, Crane & Ambulance with fog-adjusted ETA |
| `POST` | `/api/send-alert` | Sends alert via Telegram (`TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` from `.env`); logs gracefully to console if missing |

---

## Setup & Run Locally

### 1. Backend (FastAPI + OR-Tools)
```bash
cd backend
pip install -r requirements.txt
cp .env.example .env   # Optional: add Telegram credentials
uvicorn main:app --reload --port 8000
```

### 2. Frontend (Next.js App Router)
```bash
cd frontend
npm install
cp .env.example .env.local   # Optional: override NEXT_PUBLIC_API_URL
npm run dev
```

Open **http://localhost:3000**.

---

## Validation Metrics Notes
- Every request runs **500 risk-weighted Monte Carlo incident bursts** comparing evenly spaced major toll plazas (`is_toll=1`) against the OR-Tools CP-SAT positions for the active hour, fleet size, and weather snapshot.
- Travel speed automatically switches to **40 km/h** when checkpoint visibility drops below **200 m** (dense fog protocol), and **70 km/h** otherwise (plus a **1.5 min** dispatch mobilization buffer).
- Note: Historical `blackspot_weight` values and `km_marker` positions in `nh44_nodes.csv` are corridor approximations; replace them with official MoRTH/NHAI blackspot registries for field deployment.
