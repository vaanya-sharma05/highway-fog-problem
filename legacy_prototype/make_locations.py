import csv, math
# name, lat, lon, blackspot_weight (1-5, ANDAZA: asli accident data se badlein), demo_risk
DATA = """Srinagar,34.084,74.797,3,60
Anantnag,33.731,75.149,3,55
Qazigund,33.590,75.165,4,65
Banihal,33.436,75.194,5,60
Ramban,33.243,75.239,5,55
Udhampur,32.924,75.142,4,45
Jammu,32.727,74.857,3,60
Samba,32.562,75.120,3,65
Kathua,32.370,75.520,3,65
Pathankot,32.264,75.642,3,70
Mukerian,31.951,75.616,3,75
Jalandhar,31.326,75.576,4,80
Ludhiana,30.901,75.857,5,85
Khanna,30.707,76.217,4,80
Rajpura,30.484,76.594,3,75
Ambala,30.340,76.836,5,90
Kurukshetra,29.970,76.878,4,85
Karnal,29.686,76.991,5,95
Panipat,29.391,76.964,3,80
Sonipat,28.995,77.015,3,75
Delhi,28.704,77.102,4,80
Faridabad,28.408,77.318,3,70
Palwal,28.144,77.326,3,70
Mathura,27.492,77.674,4,75
Agra,27.177,78.008,4,80
Dholpur,26.697,77.893,3,60
Morena,26.497,78.000,3,60
Gwalior,26.218,78.183,4,65
Jhansi,25.448,78.569,3,50
Lalitpur,24.690,78.418,3,40
Sagar,23.839,78.739,3,30
Narsinghpur,22.950,79.190,3,25
Seoni,22.085,79.550,3,30
Nagpur,21.146,79.088,4,30
Hinganghat,20.549,78.839,3,20
Adilabad,19.664,78.532,3,20
Nirmal,19.096,78.344,3,20
Kamareddy,18.320,78.337,3,15
Hyderabad,17.385,78.487,4,15
Jadcherla,16.765,78.138,3,15
Kurnool,15.828,78.037,3,15
Anantapur,14.682,77.601,3,10
Chikkaballapur,13.435,77.728,3,20
Bengaluru,12.972,77.595,4,15
Krishnagiri,12.519,78.214,3,15
Dharmapuri,12.121,78.158,3,10
Salem,11.664,78.146,3,10
Karur,10.960,78.077,3,10
Dindigul,10.367,77.980,3,10
Madurai,9.925,78.120,3,10
Virudhunagar,9.568,77.962,3,10
Tirunelveli,8.714,77.757,3,10
Kanyakumari,8.088,77.538,3,10"""

def hav(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2-p1)/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(math.radians(b[1]-a[1])/2)**2
    return 12742 * math.asin(math.sqrt(h))

rows = [l.split(",") for l in DATA.splitlines()]
cum = [0]
for a, b in zip(rows, rows[1:]):
    cum.append(cum[-1] + hav((float(a[1]), float(a[2])), (float(b[1]), float(b[2]))))
with open("locations.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow("id name lat lon km_marker blackspot_weight demo_risk".split())
    for i, r in enumerate(rows):
        w.writerow([i, *r[:3], round(cum[i] * 3745 / cum[-1]), r[3], r[4]])
