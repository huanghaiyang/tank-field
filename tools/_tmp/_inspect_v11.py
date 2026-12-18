import json, struct, sys
p = r"D:\sgames\blender-work\scifi_tank_ARK9\web\public\models\ark9.glb"
with open(p, "rb") as f:
    data = f.read()
jlen = struct.unpack_from("<I", data, 12)[0]
j = json.loads(data[20:20+jlen].decode("utf8"))
nodes = j["nodes"]
names = [n.get("name","") for n in nodes]
def idx(name):
    for i,n in enumerate(names):
        if n == name: return i
    return -1
# print subtree of DRONE_Tubes
def show(i, depth=0):
    n = nodes[i]
    t = n.get("translation"); r = n.get("rotation"); s = n.get("scale")
    mesh = n.get("mesh")
    print("  "*depth + f"{n.get('name','')} t={t} r={r} s={s} mesh={mesh}")
    for c in n.get("children", []):
        show(c, depth+1)
for nm in ["ARK9_DRONE_Tubes", "ARK9_APS_L", "ARK9_APS_R", "ARK9_HULL_Lights"]:
    i = idx(nm)
    print("=== ", nm, i)
    if i >= 0: show(i)
    # find parent
    for k,n in enumerate(nodes):
        if i in n.get("children", []):
            print("   parent:", n.get("name"), "t=", n.get("translation"))
# accessors bbox for APS & DRONE tubes meshes
for nm in ["ARK9_APS_L", "ARK9_APS_R", "ARK9_DRONE_Tubes", "ARK9_HULL_Lights", "ARK9_DRONE_D01", "ARK9_DRONE_D02", "ARK9_DRONE_D03", "ARK9_DRONE_D04"]:
    i = idx(nm)
    if i < 0: continue
    n = nodes[i]
    m = n.get("mesh")
    if m is None: continue
    mins=[1e9]*3; maxs=[-1e9]*3
    for pr in j["meshes"][m]["primitives"]:
        acc = j["accessors"][pr["attributes"]["POSITION"]]
        for k in range(3):
            mins[k]=min(mins[k],acc["min"][k]); maxs[k]=max(maxs[k],acc["max"][k])
    print(nm, "bbox min", [round(v,3) for v in mins], "max", [round(v,3) for v in maxs], "prims", len(j["meshes"][m]["primitives"]))
