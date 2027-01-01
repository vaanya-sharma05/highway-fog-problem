import pandas as pd, requests

NUM_VANS = 25      # yahan se vans ki sankhya badlein
SPEED_KMPH = 40    # fog me patrol van ki speed
HOUR = 6           # subah 6 baje
MAX_KM = 100       # koi bhi point van se isse door na ho

places = pd.read_csv("locations.csv")
names, kms = places["name"].tolist(), places["km_marker"].tolist()

def fetch_visibility():
    """Sabhi jagahon ki visibility ek hi API call me (aaj, subah HOUR baje)."""
    r = requests.get("https://api.open-meteo.com/v1/forecast", timeout=30, params={
        "latitude": ",".join(map(str, places["lat"])),
        "longitude": ",".join(map(str, places["lon"])),
        "hourly": "visibility", "forecast_days": 1, "timezone": "Asia/Kolkata"})
    r.raise_for_status()
    return [x["hourly"]["visibility"][HOUR] for x in r.json()]

def get_risks():
    """Live risk; internet/API fail ho to sample (demo) risk."""
    try:
        risks = []
        for v, w in zip(fetch_visibility(), places["blackspot_weight"]):
            fog = max(0, (1000 - min(v, 1000)) / 10)
            risks.append(min(100, int(max(10, fog) * (0.5 + 0.1 * w))))
        return risks, "Live forecast"
    except Exception as e:
        print("Live data nahi mila, DEMO risk use ho raha hai:", e)
        return places["demo_risk"].tolist(), "Demo data (live nahi)"

def optimize(risks, p=NUM_VANS):
    """P-Median: total risk x distance minimum. Seedhi line (highway) par DP se exact jawab."""
    n = len(kms)
    p = min(p, n)
    seg = {}
    for a in range(n):
        for b in range(a, n):
            opts = [(sum(risks[i] * abs(kms[i] - kms[m]) for i in range(a, b+1)), m)
                    for m in range(a, b+1)
                    if max(kms[m] - kms[a], kms[b] - kms[m]) <= MAX_KM]
            if opts:
                seg[a, b] = min(opts)
    best = {(0, 0): (0, [])}
    for k in range(1, p + 1):
        for b in range(1, n + 1):
            opts = [(best[k-1, a][0] + seg[a, b-1][0], best[k-1, a][1] + [seg[a, b-1][1]])
                    for a in range(b) if (k-1, a) in best and (a, b-1) in seg]
            if opts:
                best[k, b] = min(opts)
    if (p, n) not in best:
        raise SystemExit("Itni vans se MAX_KM cover nahi hota: NUM_VANS ya MAX_KM badhayein.")
    return best[p, n][1]

def response_minutes(i, vans):
    return min(abs(kms[i] - kms[v]) for v in vans) / SPEED_KMPH * 60
