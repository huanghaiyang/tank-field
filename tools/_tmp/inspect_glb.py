# -*- coding: utf-8 -*-
"""Inspect GLB: embedded images (mime, size), bufferView size distribution, mesh primitives & accessor sizes."""
import json
import struct
import sys

def inspect(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF'
    off = 12
    json_chunk = None
    bin_chunk = None
    while off < length:
        clen, ctype = struct.unpack_from('<II', data, off)
        chunk = data[off+8:off+8+clen]
        if ctype == 0x4E4F534A:
            json_chunk = json.loads(chunk.decode('utf-8'))
        elif ctype == 0x004E4942:
            bin_chunk = chunk
        off += 8 + clen
    g = json_chunk
    print('=' * 70)
    print(path, 'file_bytes', len(data), 'bin_bytes', len(bin_chunk) if bin_chunk else 0)
    print('nodes', len(g.get('nodes', [])), 'meshes', len(g.get('meshes', [])), 'materials', len(g.get('materials', [])),
          'animations', len(g.get('animations', [])), 'skins', len(g.get('skins', [])))
    bvs = g.get('bufferViews', [])
    imgs = g.get('images', [])
    img_total = 0
    for i, im in enumerate(imgs):
        bv = bvs[im['bufferView']] if 'bufferView' in im else None
        n = bv['byteLength'] if bv else -1
        img_total += max(n, 0)
        print('  image[%d] %-28s %-10s %8d bytes (bv offset %s)' % (i, im.get('name', ''), im.get('mimeType', ''), n, bv.get('byteOffset') if bv else None))
    print('  images total bytes', img_total)
    # accessor bytes grouped by kind
    accs = g.get('accessors', [])
    mesh_bytes = 0
    for m in g.get('meshes', []):
        for p in m.get('primitives', []):
            for k, a in p.get('attributes', {}).items():
                acc = accs[a]
                bv = bvs[acc['bufferView']]
                mesh_bytes += bv['byteLength']
            if 'indices' in p:
                acc = accs[p['indices']]
                bv = bvs[acc['bufferView']]
                mesh_bytes += bv['byteLength']
    anim_bytes = 0
    for a in g.get('animations', []):
        for s in a.get('samplers', []):
            for k in ('input', 'output'):
                acc = accs[s[k]]
                if 'bufferView' in acc:
                    anim_bytes += bvs[acc['bufferView']]['byteLength']
    print('  mesh+anim bufferView bytes (may double count shared) mesh=%d anim=%d' % (mesh_bytes, anim_bytes))
    # distinct image sizes via PIL
    try:
        from PIL import Image
        import io
        for i, im in enumerate(imgs):
            if 'bufferView' in im:
                bv = bvs[im['bufferView']]
                raw = bin_chunk[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
                try:
                    pim = Image.open(io.BytesIO(raw))
                    print('    image[%d] %s %s %s' % (i, im.get('name', ''), pim.size, pim.mode))
                except Exception as e:
                    print('    image[%d] decode err %s' % (i, e))
    except ImportError:
        print('  PIL not available')

if __name__ == '__main__':
    for p in sys.argv[1:]:
        inspect(p)