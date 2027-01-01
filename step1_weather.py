from common import *
print(f"NH-44 (Srinagar -> Kanyakumari): aaj {HOUR} baje ki visibility\n")
for n, km, v in zip(names, kms, fetch_visibility()):
    print(f"{n:16} | km {km:5} | Visibility: {v} m")
