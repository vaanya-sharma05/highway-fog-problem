import random
from common import *
risks, source = get_risks()
smart = optimize(risks)
# Baseline: utni hi vans, barabar doori par (fair comparison)
step = kms[-1] / len(smart)
static = [min(range(len(kms)), key=lambda i: abs(kms[i] - (k + 0.5) * step)) for k in range(len(smart))]
random.seed(42)
accidents = random.choices(range(len(kms)), weights=risks, k=5000)
a = sum(response_minutes(i, static) for i in accidents) / len(accidents)
b = sum(response_minutes(i, smart) for i in accidents) / len(accidents)
print(f"{source} | {len(smart)} vans | simulation")
print(f"Barabar doori wali vans: {a:.1f} min")
print(f"HIGHWAY-SHIELD:          {b:.1f} min")
print(f"Time saved:              {(a - b) / a * 100:.1f}%")
