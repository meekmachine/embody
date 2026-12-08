import { Material, MathUtils, Mesh, MeshPhysicalMaterial, MeshStandardMaterial } from 'three';
import type { Object3D } from 'three';

export type PortraitSurfaceRole = 'skin' | 'cornea' | 'tearLine';
export type PortraitSurface = { meshName: string; materialIndex: number; materialName: string };
export type PortraitAppearance = readonly (PortraitSurface & { role: PortraitSurfaceRole; strength: number })[];

const MAX_SURFACES = 32;
const MAX_NAME_LENGTH = 256;

export function normalizePortraitAppearance(value: unknown): PortraitAppearance | null {
  if (!Array.isArray(value) || value.length > MAX_SURFACES) return null;
  const targets = new Set<string>();
  const result: PortraitAppearance[number][] = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
    const { meshName, materialIndex, materialName, role, strength } = item;
    if (typeof meshName !== 'string' || !meshName.trim() || meshName.length > MAX_NAME_LENGTH
      || typeof materialName !== 'string' || materialName.length > MAX_NAME_LENGTH
      || !Number.isInteger(materialIndex) || materialIndex < 0 || materialIndex > 255
      || (role !== 'skin' && role !== 'cornea' && role !== 'tearLine')
      || typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1) return null;
    const key = JSON.stringify([meshName, materialIndex]);
    if (targets.has(key)) return null;
    targets.add(key);
    result.push({ meshName, materialIndex, materialName, role, strength });
  }
  return result;
}

function namedMeshes(model: Object3D) {
  const meshes = new Map<string, Mesh | null>();
  model.traverse(object => {
    if (!(object instanceof Mesh) || !object.name.trim() || object.name.length > MAX_NAME_LENGTH) return;
    meshes.set(object.name, meshes.has(object.name) ? null : object);
  });
  return meshes;
}

function compatibleMaterial(value: Material | undefined): value is MeshStandardMaterial {
  return value instanceof MeshStandardMaterial
    && (value.type === 'MeshStandardMaterial' || value.type === 'MeshPhysicalMaterial')
    && value.onBeforeCompile === Material.prototype.onBeforeCompile
    && value.customProgramCacheKey === Material.prototype.customProgramCacheKey;
}

export function listPortraitSurfaces(model: Object3D): PortraitSurface[] {
  const surfaces: PortraitSurface[] = [];
  for (const [meshName, mesh] of namedMeshes(model)) {
    if (!mesh) continue;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material, materialIndex) => {
      if (materialIndex <= 255 && compatibleMaterial(material) && material.name.length <= MAX_NAME_LENGTH) {
        surfaces.push({ meshName, materialIndex, materialName: material.name });
      }
    });
  }
  return surfaces;
}

function withPortraitFinish(source: MeshStandardMaterial, role: PortraitSurfaceRole, strength: number) {
  const material = new MeshPhysicalMaterial();
  if (source instanceof MeshPhysicalMaterial) {
    material.copy(source);
  } else {
    const physicalDefines = material.defines;
    MeshStandardMaterial.prototype.copy.call(material, source);
    material.defines = physicalDefines;
  }

  if (role === 'skin') {
    // A broad, subtle grazing lobe and gentler base highlights approximate
    // softer skin without a thickness texture or a renderer-specific shader.
    material.roughness = MathUtils.lerp(material.roughness, Math.max(material.roughness, 0.58), strength);
    material.specularIntensity *= 1 - 0.25 * strength;
    material.sheenColor.lerp(material.color, 0.6 * strength);
    material.sheen = Math.max(material.sheen, 0.28 * strength);
    material.sheenRoughness = MathUtils.lerp(material.sheenRoughness, 0.8, strength * 0.5);
  } else {
    const coat = role === 'cornea' ? 1 : 0.75;
    const roughness = role === 'cornea' ? 0.08 : 0.19;
    const targetRoughness = material.clearcoat > 0 ? Math.min(roughness, material.clearcoatRoughness) : roughness;
    const sourceRoughness = material.clearcoat > 0 ? material.clearcoatRoughness : targetRoughness;
    material.clearcoat = MathUtils.lerp(material.clearcoat, Math.max(material.clearcoat, coat), strength);
    material.clearcoatRoughness = MathUtils.lerp(sourceRoughness, targetRoughness, strength);
  }
  return material;
}

/** Apply before the material profile binds. The host retires the rig first. */
export function applyPortraitAppearance(model: Object3D, input: unknown): (() => void) | undefined {
  const appearance = normalizePortraitAppearance(input);
  if (!appearance?.some(surface => surface.strength > 0)) return undefined;
  const meshes = namedMeshes(model);
  const originals = new Map<Mesh, Mesh['material']>();
  const owned: MeshPhysicalMaterial[] = [];
  const release = () => {
    for (const [mesh, material] of originals) mesh.material = material;
    for (const material of owned) material.dispose();
    originals.clear();
    owned.length = 0;
  };

  try {
    for (const surface of appearance) {
      if (surface.strength === 0) continue;
      const mesh = meshes.get(surface.meshName);
      if (!mesh) continue;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const source = materials[surface.materialIndex];
      if (!compatibleMaterial(source) || source.name !== surface.materialName) continue;
      const material = withPortraitFinish(source, surface.role, surface.strength);
      owned.push(material);
      if (!originals.has(mesh)) originals.set(mesh, mesh.material);
      if (Array.isArray(mesh.material)) {
        mesh.material = materials.map((value, index) => index === surface.materialIndex ? material : value);
      } else {
        mesh.material = material;
      }
    }
  } catch (error) {
    release();
    throw error;
  }
  return owned.length ? release : undefined;
}
