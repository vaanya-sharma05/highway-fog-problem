import json
from common import *

risks, source = get_risks()
smart_vans = optimize(risks)
n = len(names)
lats, lons = places["lat"].tolist(), places["lon"].tolist()

# 3. JavaScript ke liye data JSON me ready karo
nodes_data = []
for i in range(n):
    nodes_data.append({
        "name": names[i],
        "lat": lats[i],
        "lon": lons[i],
        "km": kms[i],
        "risk": risks[i],
        "has_van": i in smart_vans
    })

nodes_json = json.dumps(nodes_data)

# 4. HTML + Leaflet Map banao
html_code = f"""<!DOCTYPE html>
<html>
<head>
    <title>HIGHWAY-SHIELD | NH-44 Fog Dispatch</title>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <style>
        body {{ margin: 0; background: #0f172a; color: white; font-family: sans-serif; }}
        #header {{ padding: 15px 25px; background: #1e293b; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; }}
        #map {{ height: calc(100vh - 70px); width: 100%; }}
        .badge {{ background: #ef4444; padding: 5px 12px; border-radius: 20px; font-size: 13px; font-weight: bold; }}
        .legend {{ background: rgba(15, 23, 42, 0.9); padding: 12px; border-radius: 8px; border: 1px solid #334155; color: #e2e8f0; line-height: 1.6; }}
    </style>
</head>
<body>
    <div id="header">
        <div>
            <h2 style="margin:0;">HIGHWAY-SHIELD</h2>
            <small style="color:#94a3b8;">NH-44 (Srinagar → Kanyakumari) | Fog-Risk Dynamic Patrol Dispatch</small>
        </div>
        <div class="badge">{len(smart_vans)} Patrol Vans | {source}</div>
    </div>
    <div id="map"></div>

    <script>
        const nodes = {nodes_json};

        // Poora NH-44 dikhao
        const map = L.map('map').fitBounds(nodes.map(n => [n.lat, n.lon]));

        // Dark mode free map tiles (CartoDB Dark Matter)
        L.tileLayer('https://{{s}}.basemaps.cartocdn.com/dark_all/{{z}}/{{x}}/{{y}}{{r}}.png', {{
            attribution: '&copy; OpenStreetMap &copy; CARTO'
        }}).addTo(map);

        // NH-44 line draw karo
        const routeCoords = nodes.map(n => [n.lat, n.lon]);
        L.polyline(routeCoords, {{ color: '#38bdf8', weight: 3, opacity: 0.7 }}).addTo(map);

        // Har jagah par circle aur Van marker lagao
        nodes.forEach(node => {{
            const color = node.risk >= 80 ? '#ef4444' : (node.risk >= 50 ? '#f59e0b' : '#22c55e');

            // Fog Risk Circle
            L.circle([node.lat, node.lon], {{
                color: color,
                fillColor: color,
                fillOpacity: 0.35,
                radius: 3000 + node.risk * 150  // jitna zyada risk, utna bada circle
            }}).addTo(map).bindPopup(`
                <b>${{node.name}}</b><br>
                KM Marker: ${{node.km}} km<br>
                Fog Risk Score: <b>${{node.risk}}/100</b><br>
                Patrol Van: ${{node.has_van ? '<b>DEPLOYED HERE</b>' : 'Covered by nearest van'}}
            `);

            // Agar yahan Patrol Van khadi hai to special white dot dikhao
            if (node.has_van) {{
                L.circleMarker([node.lat, node.lon], {{
                    radius: 8,
                    fillColor: '#ffffff',
                    color: '#38bdf8',
                    weight: 3,
                    fillOpacity: 1
                }}).addTo(map).bindTooltip(`VAN: ${{node.name}}`, {{ permanent: false, direction: 'right' }});
            }}
        }});

        // Bottom-right Legend
        const legend = L.control({{ position: 'bottomright' }});
        legend.onAdd = function() {{
            const div = L.DomUtil.create('div', 'legend');
            div.innerHTML = `
                <b>Legend</b><br>
                <span style="color:#ef4444;">●</span> High Fog Risk (80+)<br>
                <span style="color:#f59e0b;">●</span> Medium Risk (50–79)<br>
                <span style="color:#22c55e;">●</span> Low Risk (&lt;50)<br>
                <span style="color:#38bdf8;">◉</span> Deployed Patrol Van
            `;
            return div;
        }};
        legend.addTo(map);
    </script>
</body>
</html>
"""

with open("dashboard.html", "w", encoding="utf-8") as f:
    f.write(html_code)

print("Success! 'dashboard.html' ban gaya hai. Ab isse double-click karke browser me kholo!")