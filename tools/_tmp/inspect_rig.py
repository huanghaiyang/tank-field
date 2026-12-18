# -*- coding: utf-8 -*-
"""Inspect ARK-9 GLB rig nodes: wheels / sprocket / idler / rollers / carriers / skirts / track links."""
import json
import math
import struct
import sys

def load_glb(path):
    d = open(path, 'rb').read()
    clen, ctype = struct.unpack_from('<II', d, 12)
    g = json.loads(d[20:20 + clen].decode('utf-8'))
    off = 20 + clen
    blen, btype = struct.unpack_from('<II', d, off)
    binc = d[off + 8: off + 8 + blen]
    return g, binc

def node_world(g, idx):
    # compute world translation (assuming no scale / simple TRS)
    parents = {}
    for i, n in enumerate(g['nodes']):
        for c in n.get('children', []):
            parents[c] = i
    chain = []
    cur = idx
    while cur is not None:
        chain.append(cur)
        cur = parents.get(cur)
    chain.reverse()
    x = y = z = 0.0
    for c in chain:
        n = g['nodes'][c]
        t = n.get('translation', [0, 0, 0])
        x += t[0]; y += t[1]; z += t[2]
    return (x, y, z)

def main(path):
    g, binc = load_glb(path)
    nodes = g['nodes']
    by_name = {n.get('name', ''): i for i, n in enumerate(nodes)}
    print('total nodes', len(nodes))
    # print all rig node world positions
    for prefix in ['ARK9_WHEEL_L_', 'ARK9_WHEEL_R_', 'RIG_Sprocket_', 'RIG_Idler_', 'RIG_Roller_', 'RIG_Susp_Carrier_', 'RIG_Skirt_', 'RIG_Turret_Yaw', 'RIG_Gun_Pitch', 'ARK9_ROOT', 'RIG_Susp_']:
        for i, n in enumerate(nodes):
            nm = n.get('name', '')
            if nm.startswith(prefix):
                w = node_world(g, i)
                print('%-28s world=(%.3f, %.3f, %.3f) mesh=%s children=%d' % (nm, w[0], w[1], w[2], 'mesh' in n, len(n.get('children', []))))
    # all names containing Susp / Arm / Spring / Damper / Road
    names = [n.get('name', '') for n in nodes]
    hits = [x for x in names if any(k in x.lower() for k in ('susp', 'arm', 'spring', 'damper', 'road', 'torsion', 'bogie', 'wheel'))]
    print('suspicious names:', hits[:80])

if __name__ == '__main__':
    main(sys.argv[1])