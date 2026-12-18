import json, struct
p = r"D:\sgames\blender-work\scifi_tank_ARK9\web\public\models\ark9.glb"
with open(p, "rb") as f: data = f.read()
jlen = struct.unpack_from("<I", data, 12)[0]
j = json.loads(data[20:20+jlen].decode("utf8"))
nodes = j["nodes"]; names=[n.get("name","") for n in nodes]
root = nodes[names.index("ARK9_ROOT")]
lo=[1e9]*3; hi=[-1e9]*3
def walk(nm, off=(0,0,0), depth=0):
    n = nodes[names.index(nm)]
    t = n.get("translation",[0,0,0])
    o = (off[0]+t[0], off[1]+t[1], off[2]+t[2])
    m = n.get("mesh")
    if m is not None and depth==1:
        for pr in j["meshes"][m]["primitives"]:
            acc = j["accessors"][pr["attributes"]["POSITION"]]
            for k in range(3):
                lo[k]=min(lo[k],acc["min"][k]+o[k]); hi[k]=max(hi[k],acc["max"][k]+o[k])
    for c in n.get("children",[]):
        cn = nodes[c]
        if cn.get("name","").startswith("RIG_") or cn.get("name","").startswith("ARK9_TRACK"): continue
        walk(cn["name"], o, depth+1)
for c in root.get("children",[]):
    cn = nodes[c]; nm = cn.get("name","")
    if nm.startswith("RIG_") or nm.startswith("ARK9_TRACK"): continue
    walk(nm, (0,0,0), 1)
print("ARK9_ROOT static hull bbox", [round(v,2) for v in lo], [round(v,2) for v in hi])
# list direct children names of ARK9_ROOT that are meshes with their bbox
for c in root.get("children",[]):
    cn = nodes[c]; m = cn.get("mesh"); nm = cn.get("name","")
    if m is None: continue
    lo2=[1e9]*3; hi2=[-1e9]*3
    for pr in j["meshes"][m]["primitives"]:
        acc = j["accessors"][pr["attributes"]["POSITION"]]
        for k in range(3):
            lo2[k]=min(lo2[k],acc["min"][k]); hi2[k]=max(hi2[k],acc["max"][k])
    if "Hull" in nm or "HULL" in nm or "Light" in nm or "Fender" in nm or "Rear" in nm or "Front" in nm or "Engine" in nm or "Deck" in nm or "Corner" in nm or "Stowage" in nm:
        print(f"  {nm}: min={[round(v,2) for v in lo2]} max={[round(v,2) for v in hi2]} t={cn.get('translation')}")
