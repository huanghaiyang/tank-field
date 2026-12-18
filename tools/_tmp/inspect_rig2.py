# -*- coding: utf-8 -*-
"""Inspect ARK-9 rig: hierarchy, world transforms, mesh bboxes for susp arms / wheels / track links."""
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

def q2m(q):
    x, y, z, w = q
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]

def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]

def node_local(n):
    if 'matrix' in n:
        m = n['matrix']
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    t = n.get('translation', [0, 0, 0])
    r = n.get('rotation', [0, 0, 0, 1])
    s = n.get('scale', [1, 1, 1])
    R = q2m(r)
    M = [[R[i][j] * s[j] for j in range(3)] + [t[i]] for i in range(3)]
    M.append([0, 0, 0, 1])
    return M

def build(g):
    nodes = g['nodes']
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []):
            parent[c] = i
    world = {}

    def wm(i):
        if i in world:
            return world[i]
        L = node_local(nodes[i])
        if i in parent:
            M = mat_mul(wm(parent[i]), L)
        else:
            M = L
        world[i] = M
        return M

    for i in range(len(nodes)):
        wm(i)
    return parent, world

def mesh_bbox_world(g, binc, ni, world_mat):
    n = g['nodes'][ni]
    if 'mesh' not in n:
        return None
    mesh = g['meshes'][n['mesh']]
    mn = [1e9] * 3
    mx = [-1e9] * 3
    for prim in mesh['primitives']:
        acc = g['accessors'][prim['attributes']['POSITION']]
        a = acc['min']
        b = acc['max']
        for cx in (a[0], b[0]):
            for cy in (a[1], b[1]):
                for cz in (a[2], b[2]):
                    v = [cx, cy, cz]
                    w = [sum(world_mat[r][c] * v[c] for c in range(3)) + world_mat[r][3] for r in range(3)]
                    for k in range(3):
                        mn[k] = min(mn[k], w[k])
                        mx[k] = max(mx[k], w[k])
    return mn, mx

def main(path):
    g, binc = load_glb(path)
    nodes = g['nodes']
    by_name = {n.get('name', ''): i for i, n in enumerate(nodes)}
    parent, world = build(g)

    def pchain(ni):
        out = []
        c = ni
        while c is not None:
            out.append(nodes[c].get('name', '?'))
            c = parent.get(c)
        return ' <- '.join(out)

    def show(nm):
        if nm not in by_name:
            print('MISSING', nm)
            return
        ni = by_name[nm]
        M = world[ni]
        print('%-26s parent=%s  pos=(%.3f,%.3f,%.3f)' % (nm, nodes[parent[ni]].get('name', '-') if ni in parent else '-', M[0][3], M[1][3], M[2][3]))
        t = nodes[ni].get('translation', [0, 0, 0])
        r = nodes[ni].get('rotation', [0, 0, 0, 1])
        print('    local T=(%.3f,%.3f,%.3f) R=(%.3f,%.3f,%.3f,%.3f) mesh=%s kids=%s' % (t[0], t[1], t[2], r[0], r[1], r[2], r[3], 'mesh' in nodes[ni], [nodes[c].get('name', '?') for c in nodes[ni].get('children', [])][:8]))
        bb = mesh_bbox_world(g, binc, ni, M)
        if bb:
            print('    bbox min=(%.3f,%.3f,%.3f) max=(%.3f,%.3f,%.3f)' % (bb[0][0], bb[0][1], bb[0][2], bb[1][0], bb[1][1], bb[1][2]))

    print('=== carrier L_01 subtree ===')
    for c in nodes[by_name['RIG_Susp_Carrier_L_01']].get('children', []):
        show(nodes[c].get('name'))
        for cc in nodes[c].get('children', []):
            show(nodes[cc].get('name'))
    print('=== wheel / arm / sprocket / idler / roller ===')
    for nm in ['ARK9_WHEEL_L_01', 'ARK9_SUSP_ARM_L_01', 'ARK9_WHEEL_L_04', 'ARK9_SUSP_ARM_L_04', 'ARK9_WHEEL_R_01', 'ARK9_SUSP_ARM_R_01']:
        show(nm)
    print('idler kids:', [nodes[c].get('name') for c in nodes[by_name['RIG_Idler_L']].get('children', [])])
    print('sprocket kids:', [nodes[c].get('name') for c in nodes[by_name['RIG_Sprocket_L']].get('children', [])])
    print('roller kids:', [nodes[c].get('name') for c in nodes[by_name['RIG_Roller_L_01']].get('children', [])])
    for nm in ['RIG_Idler_L', 'RIG_Sprocket_L', 'RIG_Roller_L_01']:
        for c in nodes[by_name[nm]].get('children', []):
            show(nodes[c].get('name'))
            for cc in nodes[c].get('children', []):
                show(nodes[cc].get('name'))
    print('=== track links L ===')
    pts = []
    for i in range(1, 75):
        nm = 'ARK9_TRACK_L_%02d' % i
        ni = by_name.get(nm)
        if ni is None:
            continue
        M = world[ni]
        t = nodes[ni].get('translation', [0, 0, 0])
        r = nodes[ni].get('rotation', [0, 0, 0, 1])
        pts.append((i, M[0][3], M[1][3], M[2][3], t, r))
    print('count L', len(pts))
    for p in pts[:6]:
        print('  %02d world=(%.3f, %.3f, %.3f) localT=(%.3f,%.3f,%.3f) R=(%.3f,%.3f,%.3f,%.3f)' % (p[0], p[1], p[2], p[3], p[4][0], p[4][1], p[4][2], p[5][0], p[5][1], p[5][2], p[5][3]))
    # loop geometry
    zs = [p[3] for p in pts]
    ys = [p[2] for p in pts]
    print('z range %.3f..%.3f  y range %.3f..%.3f' % (min(zs), max(zs), min(ys), max(ys)))
    # spacing
    d = []
    for i in range(len(pts)):
        a = pts[i]
        b = pts[(i + 1) % len(pts)]
        d.append(math.sqrt((a[2] - b[2]) ** 2 + (a[3] - b[3]) ** 2))
    print('spacing min %.4f max %.4f avg %.4f' % (min(d), max(d), sum(d) / len(d)))
    # tangent angle & rotation angle for each link: check relation rotX(a) mapping +Z to tangent
    print('idx   z      y     tangAng(atan2(y,z) from +Z)   q=' )
    for i in range(len(pts)):
        a = pts[i]
        b = pts[(i + 1) % len(pts)]
        ty = b[2] - a[2]
        tz = b[3] - a[3]
        ang = math.degrees(math.atan2(ty, tz))
        # rotation angle around X from quaternion
        x, y, z0, w = a[5]
        angq = math.degrees(2 * math.atan2(x, w))
        if i < 20 or i % 6 == 0:
            print('  %02d  %6.3f %6.3f  tang=%7.1f  qx=%7.1f  q=(%.3f,%.3f,%.3f,%.3f)' % (a[0], a[3], a[2], ang, angq, x, y, z0, w))
    # bbox of one link
    show('ARK9_TRACK_L_01')
    show('ARK9_TRACK_L_40')

if __name__ == '__main__':
    main(sys.argv[1])