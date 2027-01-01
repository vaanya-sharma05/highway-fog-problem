HIGHWAY-SHIELD: NH-44 (Srinagar -> Kanyakumari)

Chalane ke liye:
  pip install pandas requests
  python step1_weather.py     (live visibility, internet chahiye)
  python step2_optimize.py    (van positions)
  python step3_compare.py     (simulation)
  python step4_map.py         (dashboard.html banata hai)

Dhyan dein:
- Saath wala dashboard.html DEMO risk se bana hai. step4 chalane par live data aayega.
- demo_risk aur blackspot_weight andaze hain, asli accident data nahi.
- Coordinates aur km_marker approx hain; map par line shehron ko seedha jodti hai, asli road nahi.
- OR-Tools ki jagah exact DP (P-Median) use hua hai.
- NUM_VANS common.py me badlein.
