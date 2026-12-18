# -*- coding: utf-8 -*-
"""Dump track link local bbox and susp arm vertex silhouette (z-y bins) to locate pivot hub."""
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
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]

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
    return [[R[i][j] * s[j] for j in range(3)] + [t[i]] for i in range(3)] + [[0, 0, 0, 1]]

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
        world[i] = mat_mul(wm(parent[i]), L) if i in parent else L
        return world[i]
    for i in range(len(nodes)):
        wm(i)
    return parent, world

def positions(g, binc, ni):
    n = g['nodes'][ni]
    mesh = g['meshes'][n['mesh']]
    out = []
    for prim in mesh['primitives']:
        acc = g['accessors'][prim['attributes']['POSITION']]
        bv = g['bufferViews'][acc['bufferView']]
        off = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        cnt = acc['count']
        stride = bv.get('byteStride', 12)
        for i in range(cnt):
            x, y, z = struct.unpack_from('<fff', binc, off + i * stride)
            out.append((x, y, z))
    return out

def main(path):
    g, binc = load_glb(path)
    nodes = g['nodes']
    by = {n.get('name', ''): i for i, n in enumerate(nodes)}
    parent, world = build(g)

    for nm in ['ARK9_TRACK_L_11', 'ARK9_TRACK_L_01']:
        ni = by[nm]
        pts = positions(g, binc, ni)
        mn = [min(p[k] for p in pts) for k in range(3)]
        mx = [max(p[k] for p in pts) for k in range(3)]
        print('%s verts=%d local bbox x[%.3f,%.3f] y[%.3f,%.3f] z[%.3f,%.3f]' % (nm, len(pts), mn[0], mx[0], mn[1], mx[1], mn[2], mx[2]))

    # susp arm silhouette in world (side L, wheel 04 at z=0)
    ni = by['ARK9_SUSP_ARM_L_04']
    pts = positions(g, binc, ni)
    W = world[ni]
    ws = [[sum(W[r][c] * p[c] for c in range(3)) + W[r][3] for r in range(3)] for p in pts]
    print('arm L_04 verts', len(ws), 'world bbox z[%.3f,%.3f] y[%.3f,%.3f] x[%.3f,%.3f]' % (
        min(p[2] for p in ws), max(p[2] for p in ws), min(p[1] for p in ws), max(p[1] for p in ws), min(p[0] for p in ws), max(p[0] for p in ws)))
    # bin occupancy z (0.02) x y (0.02)
    z0, z1 = min(p[2] for p in ws), max(p[2] for p in ws)
    y0, y1 = min(p[1] for p in ws), max(p[1] for p in ws)
    nz, ny = 24, 16
    grid = [[0] * nz for _ in range(ny)]
    for p in ws:
        iz = min(nz - 1, int((p[2] - z0) / (z1 - z0 + 1e-9) * nz))
        iy = min(ny - 1, int((p[1] - y0) / (y1 - y0 + 1e-9) * ny))
        grid[iy][iz] += 1
    print('arm silhouette (rows: y high->low, cols: z low->high), z %.3f..%.3f step %.3f, y %.3f..%.3f step %.3f' % (z0, z1, (z1 - z0) / nz, y0, y1, (y1 - y0) / ny))
    for iy in range(ny - 1, -1, -1):
        print('y=%.3f ' % (y0 + (iy + 0.5) * (y1 - y0) / ny) + ''.join('#' if c > 2 else ('+' if c > 0 else '.') for c in grid[iy]))
    # find hub: for each z slice, compute mean y and max y - min y
    print('z-slices: z, count, ymin, ymax, ymean')
    nb = 12
    for i in range(nb):
        za = z0 + (z1 - z0) * i / nb
        zb = z0 + (z1 - z0) * (i + 1) / nb
        sel = [p for p in ws if za <= p[2] <= zb]
        if sel:
            print('  z[%.3f,%.3f] n=%4d y[%.3f,%.3f] mean %.3f' % (za, zb, len(sel), min(p[1] for p in sel), max(p[1] for p in sel), sum(p[1] for p in sel) / len(sel)))
    # local frame of arm: origin & bbox
    ni = by['ARK9_SUSP_ARM_L_04']
    pts = positions(g, binc, ni)
    mn = [min(p[k] for p in pts) for k in range(3)]
    mx = [max(p[k] for p in pts) for k in range(3)]
    print('arm local bbox x[%.3f,%.3f] y[%.3f,%.3f] z[%.3f,%.3f]' % (mn[0], mx[0], mn[1], mx[1], mn[2], mx[2]))

    # wheel local bbox & hub width
    for nm in ['ARK9_WHEEL_L_04', 'ARK9_AXLE_L_04', 'ARK9_IDLER_L', 'ARK9_SPROCKET_L', 'ARK9_ROLLER_L_01']:
        pts = positions(g, binc, by[nm])
        mn = [min(p[k] for p in pts) for k in range(3)]
        mx = [max(p[k] for p in pts) for k in range(3)]
        print('%-18s local bbox x[%.3f,%.3f] y[%.3f,%.3f] z[%.3f,%.3f]' % (nm, mn[0], mx[0], mn[1], mx[1], mn[2], mx[2]))

if __name__ == '__main__':
    main(sys.argv[1])