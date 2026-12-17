import * as THREE from 'three';

/** 把 GLB 内的占位材质替换为 Web 端 PBR 材质（BaseColor / Normal / ORM 三贴图）。 */

interface PbrDef {
  set: string;
  normal: number;
  ao: number;
  env: number;
}

export const PBR_DEFS: Record<string, PbrDef> = {
  M_ARK9_Armor_CeramicWhite: { set: 'ArmorCeramic', normal: 1.25, ao: 0.85, env: 0.85 },
  M_ARK9_Armor_TitaniumGrey: { set: 'ArmorTitanium', normal: 1.25, ao: 0.85, env: 1.0 },
  M_ARK9_Metal_Gunmetal: { set: 'MetalGunmetal', normal: 1.25, ao: 0.85, env: 1.1 },
  M_ARK9_Metal_Structure: { set: 'MetalStructure', normal: 1.3, ao: 0.9, env: 0.9 },
  M_ARK9_Accent_Orange: { set: 'AccentOrange', normal: 1.15, ao: 0.8, env: 0.75 },
  M_ARK9_Rubber_Track: { set: 'RubberTrack', normal: 1.35, ao: 0.9, env: 0.55 },
  M_ARK9_Polymer_Cable: { set: 'PolymerCable', normal: 1.1, ao: 0.8, env: 0.6 },
  M_ARK9_Radar_Radome: { set: 'RadarRadome', normal: 1.1, ao: 0.75, env: 0.7 },
};

export async function applyArk9Materials(
  root: THREE.Object3D,
  baseUrl: string,
  renderer: THREE.WebGLRenderer
): Promise<{ meshes: number; pbr: number; special: number; missing: number }> {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const materialMap = new Map<string, THREE.Material>();

  const loadTex = async (url: string, srgb: boolean): Promise<THREE.Texture> => {
    const t = await loader.loadAsync(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };

  await Promise.all(
    Object.entries(PBR_DEFS).map(async ([matName, def]) => {
      const [map, normalMap, orm] = await Promise.all([
        loadTex(`${base}pbr/${def.set}_BaseColor.jpg`, true),
        loadTex(`${base}pbr/${def.set}_Normal.jpg`, false),
        loadTex(`${base}pbr/${def.set}_ORM.jpg`, false),
      ]);
      const aoMap = orm.clone();
      aoMap.channel = 0;
      aoMap.needsUpdate = true;
      const mat = new THREE.MeshStandardMaterial({
        name: matName,
        map,
        normalMap,
        roughnessMap: orm,
        metalnessMap: orm,
        aoMap,
        roughness: 1.0,
        metalness: 1.0,
        aoMapIntensity: def.ao,
        envMapIntensity: def.env,
        normalScale: new THREE.Vector2(def.normal, def.normal),
      });
      materialMap.set(matName, mat);
    })
  );

  // 光学玻璃与自发光材质（用于泛光与识别灯）
  materialMap.set(
    'M_ARK9_Glass_Optics',
    new THREE.MeshPhysicalMaterial({
      name: 'M_ARK9_Glass_Optics',
      color: 0x0b1a26,
      metalness: 0.25,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.0,
    })
  );
  materialMap.set(
    'M_ARK9_Emission_Cyan',
    new THREE.MeshStandardMaterial({
      name: 'M_ARK9_Emission_Cyan',
      color: 0x0a222b,
      emissive: new THREE.Color(0x35dcff),
      emissiveIntensity: 3.4,
      roughness: 0.35,
      metalness: 0.2,
      envMapIntensity: 0.5,
    })
  );
  materialMap.set(
    'M_ARK9_Emission_Orange',
    new THREE.MeshStandardMaterial({
      name: 'M_ARK9_Emission_Orange',
      color: 0x2a1206,
      emissive: new THREE.Color(0xff6a1c),
      emissiveIntensity: 3.2,
      roughness: 0.35,
      metalness: 0.2,
      envMapIntensity: 0.5,
    })
  );

  let meshes = 0;
  let pbr = 0;
  let special = 0;
  let missing = 0;
  const seenOld = new Set<THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    const old = mesh.material as THREE.Material;
    const nm = old?.name ?? '';
    const repl = materialMap.get(nm);
    if (repl) {
      if (nm.includes('Emission') || nm.includes('Glass')) special++;
      else pbr++;
      mesh.material = repl;
      seenOld.add(old);
    } else {
      missing++;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 履带链节与小型细节阴影保留，但避免透明材质投射异常
    if (repl && (repl as THREE.MeshStandardMaterial).transparent) mesh.castShadow = false;
  });
  seenOld.forEach((m) => m.dispose());
  return { meshes, pbr, special, missing };
}