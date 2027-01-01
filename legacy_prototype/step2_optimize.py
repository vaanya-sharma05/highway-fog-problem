from common import *
risks, source = get_risks()
vans = optimize(risks)
print(f"{source}: {len(vans)} vans yahan khadi karein")
for j in vans:
    print(f" -> {names[j]} (km {kms[j]})")
print(f"Sabse door point tak response: {max(response_minutes(i, vans) for i in range(len(names))):.0f} min")
