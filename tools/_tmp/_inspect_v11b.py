import json, struct
p = r"D:\sgames\blender-work\scifi_tank_ARK9\web\public\models\ark9.glb"
with open(p, "rb") as f: data = f.read()
jlen = struct.unpack_from("<I", data, 12)[0]
j = json.loads(data[20:20+jlen].decode("utf8"))
nodes = j["nodes"]; names=[n.get("name","") for n in nodes]; mats = j["materials"]
for nm in ["ARK9_APS_L", "ARK9_APS_R", "ARK9_DRONE_Tubes", "ARK9_HULL_Lights", "ARK9_DRONE_D01"]:
    i = names.index(nm); n = nodes[i]; m = n["mesh"]
    print("==", nm)
    for pr in j["meshes"][m]["primitives"]:
        acc = j["accessors"][pr["attributes"]["POSITION"]]
        mat = mats[pr["material"]]["name"] if "material" in pr else "?"
        print("   prim mat=%-28s min=%s max=%s" % (mat, [round(v,3) for v in acc["min"]], [round(v,3) for v in acc["max"]]))
# turret children list with names & translation
t = nodes[names.index("RIG_Turret_Yaw")]
print("Turret children count", len(t.get("children", [])))
for c in t.get("children", []):
    cn = nodes[c]
    print("   ", cn.get("name"), cn.get("translation"))
# all RIG_ nodes with their translations
print("=== RIG nodes")
for n in nodes:
    nm = n.get("name","")
    if nm.startswith("RIG_"):
        print("  ", nm, n.get("translation"))
