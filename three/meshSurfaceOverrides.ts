import { MeshPhysicalMaterial, MeshStandardMaterial, type Material, type Mesh } from 'three';
import type { MeshSurfaceSettings, MeshSurfaceSlot } from './authoringTypes';

type MaterialSlots = Material | Material[];
type EditedSurface = {
  imported: MeshStandardMaterial;
  material: MeshStandardMaterial;
  settings: MeshSurfaceSettings;
};

function materialSlots(material: MaterialSlots): Material[] {
  return Array.isArray(material) ? material : [material];
}

function bounded(value: number | undefined, maximum = 1): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(maximum, Math.max(0, value))
    : undefined;
}

function supportedSettings(material: MeshStandardMaterial, settings: MeshSurfaceSettings): MeshSurfaceSettings {
  const roughness = bounded(settings.roughness);
  const metalness = bounded(settings.metalness);
  const normalMapStrength = material.normalMap ? bounded(settings.normalMapStrength, 2) : undefined;
  const clearcoat = material instanceof MeshPhysicalMaterial ? bounded(settings.clearcoat) : undefined;
  const clearcoatRoughness = material instanceof MeshPhysicalMaterial ? bounded(settings.clearcoatRoughness) : undefined;
  return {
    ...(roughness === undefined ? {} : { roughness }),
    ...(metalness === undefined ? {} : { metalness }),
    ...(normalMapStrength === undefined ? {} : { normalMapStrength }),
    ...(clearcoat === undefined ? {} : { clearcoat }),
    ...(clearcoatRoughness === undefined ? {} : { clearcoatRoughness }),
  };
}

function applySurface({ imported, material, settings }: EditedSurface): void {
  material.roughness = settings.roughness ?? imported.roughness;
  material.metalness = settings.metalness ?? imported.metalness;
  material.normalScale.copy(imported.normalScale).multiplyScalar(settings.normalMapStrength ?? 1);
  if (material instanceof MeshPhysicalMaterial && imported instanceof MeshPhysicalMaterial) {
    material.clearcoat = settings.clearcoat ?? imported.clearcoat;
    material.clearcoatRoughness = settings.clearcoatRoughness ?? imported.clearcoatRoughness;
  }
}

/** The rig owns these material copies; model disposal still owns their shared textures. */
export class MeshSurfaceOverrides {
  private edited = new Map<Mesh, Map<number, EditedSurface>>();

  read(mesh: Mesh, materials: MaterialSlots): MeshSurfaceSlot[] {
    const edits = this.edited.get(mesh);
    return materialSlots(materials).flatMap((material, slot) => {
      if (!(material instanceof MeshStandardMaterial)) return [];
      const previous = edits?.get(slot);
      const edited = previous?.material === material ? previous : undefined;
      return [{
        slot,
        name: material.name,
        settings: {
          roughness: material.roughness,
          metalness: material.metalness,
          ...(material.normalMap ? { normalMapStrength: edited?.settings.normalMapStrength ?? 1 } : {}),
          ...(material instanceof MeshPhysicalMaterial
            ? { clearcoat: material.clearcoat, clearcoatRoughness: material.clearcoatRoughness }
            : {}),
        },
      }];
    });
  }

  apply(mesh: Mesh, materials: MaterialSlots, surfaces: Record<number, MeshSurfaceSettings>, replace: boolean): MaterialSlots {
    if (!this.edited.has(mesh) && !Object.keys(surfaces).length) return materials;
    const edits = this.edited.get(mesh) ?? new Map<number, EditedSurface>();
    let replacedMaterial = false;
    const nextMaterials = materialSlots(materials).map((material, slot) => {
      const savedSurface = surfaces[slot];
      if (!replace && !savedSurface) return material;
      let edited = edits.get(slot);
      if (edited && edited.material !== material) {
        edited.material.dispose();
        edits.delete(slot);
        edited = undefined;
      }
      if (!(material instanceof MeshStandardMaterial)) return material;
      const settings = supportedSettings(material, replace ? savedSurface ?? {} : { ...edited?.settings, ...savedSurface });
      if (!edited) {
        if (!Object.keys(settings).length) return material;
        const copy = material.clone();
        copy.onBeforeCompile = material.onBeforeCompile;
        copy.customProgramCacheKey = material.customProgramCacheKey;
        edited = { imported: material, material: copy, settings };
        edits.set(slot, edited);
        replacedMaterial = true;
      } else {
        edited.settings = settings;
      }
      applySurface(edited);
      return edited.material;
    });
    if (edits.size) this.edited.set(mesh, edits);
    else this.edited.delete(mesh);
    return replacedMaterial ? (Array.isArray(materials) ? nextMaterials : nextMaterials[0]) : materials;
  }

  syncHighlight(highlight: MaterialSlots, surface: MaterialSlots): void {
    const sources = materialSlots(surface);
    materialSlots(highlight).forEach((material, slot) => {
      const source = sources[slot];
      if (material instanceof MeshStandardMaterial && source instanceof MeshStandardMaterial) {
        material.roughness = source.roughness;
        material.metalness = source.metalness;
        material.normalScale.copy(source.normalScale);
      }
      if (material instanceof MeshPhysicalMaterial && source instanceof MeshPhysicalMaterial) {
        material.clearcoat = source.clearcoat;
        material.clearcoatRoughness = source.clearcoatRoughness;
      }
    });
  }

  clear(): void {
    for (const [mesh, edits] of this.edited) {
      const original = mesh.material;
      const restored = materialSlots(original).map((material, slot) => {
        const edited = edits.get(slot);
        return edited && material === edited.material ? edited.imported : material;
      });
      mesh.material = Array.isArray(original) ? restored : restored[0];
      for (const { material } of edits.values()) material.dispose();
    }
    this.edited.clear();
  }
}
