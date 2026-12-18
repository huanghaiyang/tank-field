# -*- coding: utf-8 -*-
import sys
sys.path.insert(0, r'D:\sgames\blender-work\scifi_tank_ARK9\tools\_tmp')
import inspect_rig2 as ir
g, binc = ir.load_glb(sys.argv[1])
nodes = g['nodes']; by = {n.get('name',''): i for i,n in enumerate(nodes)}
parent, world = ir.build(g)
for nm in ['RIG_Susp_Carrier_L_01','ARK9_SUSP_ARM_L_01','ARK9_AXLE_L_01','ARK9_WHEEL_L_01','RIG_Idler_L','RIG_Sprocket_L','RIG_Roller_L_01','ARK9_TRACK_L_01','RIG_Skirt_L_01','RIG_Turret_Yaw']:
    i = by[nm]; p = parent.get(i)
    print('%-24s parent=%-24s localT=%s' % (nm, nodes[p].get('name') if p is not None else '-', [round(v,3) for v in nodes[i].get('translation',[0,0,0])]))