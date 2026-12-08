import type { MeshHighlightFrame } from '../wasm/highlighting';
import {
  AdditiveBlending,
  AnimationClip,
  BufferAttribute,
  Euler,
  InterpolateDiscrete,
  MeshBasicMaterial,
  MultiplyBlending,
  NoBlending,
  NormalBlending,
  NumberKeyframeTrack,
  PropertyBinding,
  Quaternion,
  QuaternionKeyframeTrack,
  SubtractiveBlending,
  VectorKeyframeTrack,
} from 'three';
export * from './annotations/index';
export * from './vrm-animation';
export * from './authoring';
export * from './character';
export * from './characterHost';
export { renderScenePlayback, createScenePlaybackFrame } from './playbackRendering';
import { bindModelReferencePose } from './reference-pose';
import { concreteTrackName, withComponentTracks } from './clipBindings';
import type { ThreeModelReferencePose, ThreeReferencePoseNode } from './reference-pose';
import type { BlendingMode, MeshMaterialSettings, MeshSurfaceSlot, ThreeResolvedMaterialConfig } from './authoringTypes';
import { MeshSurfaceOverrides } from './meshSurfaceOverrides';

export { captureModelReferencePose, bindModelReferencePose, extendModelReferencePose } from './reference-pose';
export type { ThreeModelReferencePose, ThreeReferencePoseNode } from './reference-pose';
export { ThreeNativePlaybackConnector } from './nativePlayback';
export type {
  ThreeNativeLoop,
  ThreeNativePlaybackOptions,
  ThreeNativePlaybackControl,
  ThreeNativePlaybackEvent,
  ThreeNativePlaybackBinding,
} from './nativePlayback';
import type {
  KeyframeTrack,
  Material,
  Mesh,
  Object3D,
} from 'three';

export const THREE_BLENDING_MODES = {
  Normal: NormalBlending,
  Additive: AdditiveBlending,
  Subtractive: SubtractiveBlending,
  Multiply: MultiplyBlending,
  None: NoBlending,
} as const;
export const BLENDING_MODES = THREE_BLENDING_MODES;

type BoneEntry = {
  obj: Object3D;
  basePos: { x: number; y: number; z: number };
  baseQuat: ReturnType<Object3D['quaternion']['clone']>;
  baseEuler: { x: number; y: number; z: number; order: string };
};

const MORPH_ATTRIBUTE_SEMANTICS = ['position', 'normal', 'tangent', 'color'] as const;
type MorphAttributeSemantic = typeof MORPH_ATTRIBUTE_SEMANTICS[number];

type MorphTargetInput = {
  meshName: string;
  name: string;
  relative?: boolean;
  position: ArrayLike<number>;
  normal?: ArrayLike<number>;
  tangent?: ArrayLike<number>;
  color?: ArrayLike<number>;
};

type AddMorphTargetOptions = {
  forceGeometryReplacement?: boolean;
  replace?: boolean;
  resetInfluence?: boolean;
};

type MorphMutationStage = {
  mesh: Mesh;
  sourceGeometry: Mesh['geometry'];
  geometry: Mesh['geometry'];
  dictionary: Record<string, number>;
  influences: number[];
};

const createNeutralMorphAttribute = (
  geometry: Mesh['geometry'],
  semantic: MorphAttributeSemantic,
  name: string,
) => {
  const base = geometry.getAttribute(semantic);
  if (!base) throw new Error(`Cannot create ${semantic} morph data without a base attribute`);

  const values = new Float32Array(base.count * base.itemSize);
  if (!geometry.morphTargetsRelative) {
    for (let vertexIndex = 0; vertexIndex < base.count; vertexIndex += 1) {
      for (let component = 0; component < base.itemSize; component += 1) {
        values[vertexIndex * base.itemSize + component] = base.getComponent(vertexIndex, component);
      }
    }
  }

  const attribute = new BufferAttribute(values, base.itemSize);
  attribute.name = name;
  return attribute;
};

const createMorphAttribute = (
  geometry: Mesh['geometry'],
  semantic: MorphAttributeSemantic,
  name: string,
  data: ArrayLike<number>,
  sourceIsRelative: boolean,
) => {
  const base = geometry.getAttribute(semantic);
  if (!base || data.length !== base.count * base.itemSize) {
    throw new Error(`Invalid ${semantic} morph data length`);
  }

  const values = new Float32Array(Array.from(data));
  const destinationIsRelative = geometry.morphTargetsRelative;
  if (sourceIsRelative !== destinationIsRelative) {
    for (let vertexIndex = 0; vertexIndex < base.count; vertexIndex += 1) {
      for (let component = 0; component < base.itemSize; component += 1) {
        const offset = vertexIndex * base.itemSize + component;
        const baseValue = base.getComponent(vertexIndex, component);
        values[offset] = destinationIsRelative
          ? values[offset] - baseValue
          : values[offset] + baseValue;
      }
    }
  }

  const attribute = new BufferAttribute(values, base.itemSize);
  attribute.name = name;
  return attribute;
};

export type ThreeModelInspection = {
  descriptor: Record<string, unknown> & {
    morphTargets: Array<{
      id: number;
      meshId: number | undefined;
      name: string;
      hostIndex: number;
      initialValue: number;
    }>;
  };
  meshByName: Map<string, Mesh>;
  allMeshes: Mesh[];
  morphMeshes: Mesh[];
  bones: Record<string, BoneEntry>;
  meshBindings: Map<number, Mesh>;
  morphBindings: Map<number, { mesh: Mesh; index: number }>;
  boneBindings: Map<number, Object3D>;
  objectBindings: Map<number, Object3D>;
};

const transform = (obj: Object3D) => ({
  position: { x: obj.position.x, y: obj.position.y, z: obj.position.z },
  rotation: { x: obj.quaternion.x, y: obj.quaternion.y, z: obj.quaternion.z, w: obj.quaternion.w },
  scale: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z },
});

const snapshot = (obj: Object3D, reference?: ThreeReferencePoseNode): BoneEntry => {
  if (!reference) {
    return {
      obj,
      basePos: { x: obj.position.x, y: obj.position.y, z: obj.position.z },
      baseQuat: obj.quaternion.clone(),
      baseEuler: { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z, order: obj.rotation.order },
    };
  }
  const { position, rotation } = reference.transform;
  const baseQuat = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  const euler = reference.rotationEuler ?? new Euler().setFromQuaternion(baseQuat, reference.rotationOrder);
  return {
    obj,
    basePos: { ...position },
    baseQuat,
    baseEuler: { x: euler.x, y: euler.y, z: euler.z, order: reference.rotationOrder },
  };
};

const boneDepth = (obj: Object3D) => {
  let depth = 0;
  let parent = obj.parent;
  while (parent) {
    if ((parent as any).isBone || parent.type === 'Bone') depth += 1;
    parent = parent.parent;
  }
  return depth;
};

const morphEntries = (mesh: Mesh) => {
  const dictionary = mesh.morphTargetDictionary
    ?? (mesh.geometry as unknown as { morphTargetDictionary?: Record<string, number> }).morphTargetDictionary;
  if (dictionary) {
    return Object.entries(dictionary)
      .map(([name, index]) => ({ name, index }))
      .sort((left, right) => left.index - right.index);
  }
  return (mesh.morphTargetInfluences ?? []).map((_, index) => ({ name: `morph_${index}`, index }));
};

export class ThreeModelInspector {
  inspectModel(model: Object3D, options: {
    meshes?: Mesh[];
    profile?: any;
    /** Explicit reference captured before playback; omitted keeps legacy current-pose inspection. */
    referencePose?: ThreeModelReferencePose;
  } = {}): ThreeModelInspection {
    const references = options.referencePose ? bindModelReferencePose(model, options.referencePose) : undefined;
    const restTransform = (object: Object3D) => {
      const reference = references?.get(object);
      return reference ? {
        position: { ...reference.transform.position },
        rotation: { ...reference.transform.rotation },
        scale: { ...reference.transform.scale },
      } : transform(object);
    };
    const objects: Object3D[] = [];
    const allMeshes: Mesh[] = [];
    const boneObjects: Object3D[] = [];
    model.traverse((obj: any) => {
      if (highlightOverlays.has(obj)) return;
      objects.push(obj);
      if (obj.isMesh) allMeshes.push(obj);
      if (obj.isBone || obj.type === 'Bone') boneObjects.push(obj);
    });
    const inputMeshes = options.meshes ?? [];
    const morphMeshes = Array.from(new Set([...inputMeshes, ...allMeshes.filter((mesh) => morphEntries(mesh).length > 0)]));
    const meshByName = new Map(allMeshes.filter((mesh) => mesh.name).map((mesh) => [mesh.name, mesh]));
    const meshBindings = new Map(allMeshes.map((mesh, index) => [index + 1, mesh]));
    const boneBindings = new Map(boneObjects.map((bone, index) => [index + 1, bone]));
    const objectBindings = new Map(objects.map((object, index) => [index + 1, object]));
    const meshIds = new Map(Array.from(meshBindings, ([id, mesh]) => [mesh, id]));
    const boneIds = new Map(Array.from(boneBindings, ([id, bone]) => [bone, id]));
    const objectIds = new Map(Array.from(objectBindings, ([id, object]) => [object, id]));
    const morphBindings = new Map<number, { mesh: Mesh; index: number }>();
    const morphTargets: ThreeModelInspection['descriptor']['morphTargets'] = [];
    const morphIdsByMesh = new Map<Mesh, number[]>();
    let morphId = 1;
    for (const mesh of allMeshes) {
      const ids: number[] = [];
      for (const entry of morphEntries(mesh)) {
        ids.push(morphId);
        morphBindings.set(morphId, { mesh, index: entry.index });
        morphTargets.push({
          id: morphId,
          meshId: meshIds.get(mesh),
          name: entry.name,
          hostIndex: entry.index,
          initialValue: mesh.morphTargetInfluences?.[entry.index] ?? 0,
        });
        morphId += 1;
      }
      morphIdsByMesh.set(mesh, ids);
    }
    const bones: Record<string, BoneEntry> = {};
    for (const bone of boneObjects) {
      if (bone.name) bones[bone.name] = snapshot(bone, references?.get(bone));
    }
    const profile = options.profile;
    if (profile?.boneNodes) {
      for (const [key, base] of Object.entries(profile.boneNodes as Record<string, string>)) {
        const prefix = profile.bonePrefix ?? '';
        const suffix = profile.boneSuffix ?? '';
        const name = `${base.startsWith(prefix) ? '' : prefix}${base}${base.endsWith(suffix) ? '' : suffix}`;
        const object = model.getObjectByName(name) ?? model.getObjectByName(base);
        if (object) bones[key] = bones[object.name] ?? snapshot(object, references?.get(object));
      }
    }
    return {
      descriptor: {
        id: model.uuid,
        name: model.name || undefined,
        meshes: allMeshes.map((mesh) => ({
          id: meshIds.get(mesh),
          name: mesh.name,
          morphTargetIds: morphIdsByMesh.get(mesh) ?? [],
          visible: mesh.visible,
        })),
        morphTargets,
        bones: boneObjects.map((bone) => {
          const world = references?.get(bone)?.worldPosition ?? bone.getWorldPosition(bone.position.clone());
          const parent = bone.parent && ((bone.parent as any).isBone || bone.parent.type === 'Bone')
            ? bone.parent.name || null
            : null;
          return {
            id: boneIds.get(bone),
            name: bone.name,
            parentName: parent,
            worldPosition: { x: world.x, y: world.y, z: world.z },
            depth: boneDepth(bone),
            restTransform: restTransform(bone),
          };
        }),
        objects: objects.map((object) => ({
          id: objectIds.get(object),
          name: object.name,
          isBone: !!((object as any).isBone || object.type === 'Bone'),
          isCamera: !!(object as any).isCamera,
          restTransform: restTransform(object),
        })),
      },
      meshByName,
      allMeshes,
      morphMeshes,
      bones,
      meshBindings,
      morphBindings,
      boneBindings,
      objectBindings,
    };
  }
}

const findTrackTarget = (model: Object3D, track: KeyframeTrack) => {
  try {
    const parsed = PropertyBinding.parseTrackName(track.name);
    const key = parsed.objectName === 'bones' && parsed.objectIndex
      ? String(parsed.objectIndex)
      : parsed.nodeName;
    const object = key
      ? model.getObjectByProperty('uuid', key) ?? PropertyBinding.findNode(model, key)
      : model;
    return { parsed, object };
  } catch {
    return null;
  }
};

export type ClipIRTrack = {
  id?: number;
  channelId?: number;
  target: {
    kind?: string;
    meshId?: number;
    morphTargetId?: number;
    boneId?: number;
    objectId?: number;
    property?: string;
  };
  valueType: string;
  times: number[];
  values: number[];
  interpolation?: string;
  /** Replace the first sample with the bound property's current value. */
  inheritStart?: boolean;
  sourceName?: string;
};

export type ClipIR = {
  name: string;
  durationSeconds?: number;
  channels?: Array<{ id: number; kind: string; name?: string }>;
  tracks: ClipIRTrack[];
};

/**
 * Convert host-neutral ClipIR (concrete morph/bone tracks) into a Three.js
 * AnimationClip. The host AnimationMixer owns playback and lerping.
 *
 * Inherited starts are captured from the current scene during this call. Cache
 * the ClipIR and call this again immediately before each play/replay, including
 * utterance replacement. Reusing a returned AnimationClip retains its old start.
 * The source ClipIR is never modified. A delayed inherited first key holds the
 * captured pose until that timestamp, matching ordinary Three track sampling.
 */
export function createAnimationClipFromClipIR(
  clip: ClipIR,
  inspection: ThreeModelInspection,
): AnimationClip {
  const tracks: KeyframeTrack[] = [];
  for (const track of clip.tracks ?? []) {
    const kind = track.target?.kind;
    const trackName = concreteTrackName(track.target, inspection);
    if (!trackName) continue;
    const times = Array.from(track.times ?? []);
    const values = Array.from(track.values ?? []);
    if (!times.length || !values.length) continue;
    // Imported step tracks must keep their hold semantics on the host mixer.
    // Omitted/linear interpolation retains the existing Three default.
    const interpolation = track.interpolation === 'step' ? InterpolateDiscrete : undefined;

    if (kind === 'morphTarget') {
      const binding = inspection.morphBindings.get(Number(track.target.morphTargetId));
      if (!binding?.mesh) continue;
      if (track.inheritStart) {
        values[0] = binding.mesh.morphTargetInfluences?.[binding.index] ?? 0;
      }
      tracks.push(new NumberKeyframeTrack(trackName, times, values, interpolation));
      continue;
    }

    if (kind === 'boneTransform' || kind === 'objectTransform') {
      const object = kind === 'boneTransform'
        ? inspection.boneBindings.get(Number(track.target.boneId))
        : inspection.objectBindings.get(Number(track.target.objectId));
      if (!object) continue;
      const property = track.target.property ?? 'rotation';
      if (property === 'rotation' || property === 'quaternion') {
        if (track.inheritStart) object.quaternion.toArray(values, 0);
        tracks.push(new QuaternionKeyframeTrack(trackName, times, values, interpolation));
      } else if (property === 'eulerX' || property === 'eulerY' || property === 'eulerZ') {
        const axis = property.slice(-1).toLowerCase() as 'x' | 'y' | 'z';
        if (track.inheritStart) values[0] = object.rotation[axis];
        tracks.push(new NumberKeyframeTrack(trackName, times, values, interpolation));
      } else if (property === 'position') {
        if (track.inheritStart) object.position.toArray(values, 0);
        tracks.push(new VectorKeyframeTrack(trackName, times, values, interpolation));
      } else if (property === 'scale') {
        if (track.inheritStart) object.scale.toArray(values, 0);
        tracks.push(new VectorKeyframeTrack(trackName, times, values, interpolation));
      }
      continue;
    }

    if (kind === 'meshVisibility') {
      const mesh = inspection.meshBindings.get(Number(track.target.meshId));
      if (!mesh) continue;
      if (track.inheritStart) values[0] = Number(mesh.visible);
      tracks.push(new NumberKeyframeTrack(trackName, times, values, interpolation));
    }
  }

  const duration = Number.isFinite(clip.durationSeconds)
    ? Number(clip.durationSeconds)
    : -1;
  return new AnimationClip(clip.name || 'clip', duration, tracks);
}

export function serializeAnimationClips(
  model: Object3D,
  clips: readonly AnimationClip[],
  inspection: ThreeModelInspection,
) {
  const meshIds = new Map(Array.from(inspection.meshBindings, ([id, mesh]) => [mesh, id]));
  const boneIds = new Map<object, number>(Array.from(inspection.boneBindings, ([id, bone]) => [bone, id]));
  const objectIds = new Map<object, number>(Array.from(inspection.objectBindings, ([id, object]) => [object, id]));
  const morphIds = new Map<Mesh, Map<number, number>>();
  for (const [id, { mesh, index }] of inspection.morphBindings) {
    let indices = morphIds.get(mesh);
    if (!indices) { indices = new Map(); morphIds.set(mesh, indices); }
    if (!indices.has(index)) indices.set(index, id);
  }
  // A catalog commonly repeats the same destinations in many clips. Resolve
  // each track name once per call; nothing survives a model/profile rebind.
  const destinations = new Map<string, ReturnType<typeof findTrackTarget>>();
  return clips.map((clip) => {
    const tracks: ClipIRTrack[] = [];
    const channelKinds = new Map<string, number>();
    const channelId = (kind: 'face' | 'body' | 'scene') => {
      const existing = channelKinds.get(kind);
      if (existing) return existing;
      const id = channelKinds.size + 1;
      channelKinds.set(kind, id);
      return id;
    };
    withComponentTracks(clip).tracks.forEach((track, index) => {
      let found = destinations.get(track.name);
      if (found === undefined) {
        found = findTrackTarget(model, track);
        destinations.set(track.name, found);
      }
      if (!found?.object) return;
      const { parsed, object } = found;
      let target: ClipIRTrack['target'] | null = null;
      const property = parsed.propertyName;
      if ((property === 'morphTargetInfluences' || property === 'weights') && (object as any).isMesh) {
        const mesh = object as Mesh;
        const requested = parsed.propertyIndex;
        const indexValue = typeof requested === 'number'
          ? requested
          : Number.isFinite(Number(requested))
            ? Number(requested)
            : mesh.morphTargetDictionary?.[String(requested)];
        if (indexValue === undefined) return;
        const morphTargetId = morphIds.get(mesh)?.get(indexValue);
        if (morphTargetId !== undefined) target = { kind: 'morphTarget', meshId: meshIds.get(mesh), morphTargetId };
      } else if (property === 'visible' && (object as any).isMesh) {
        target = { kind: 'meshVisibility', meshId: meshIds.get(object as Mesh) };
      } else {
        const transformProperty = property === 'rotation' && ['x', 'y', 'z'].includes(String(parsed.propertyIndex))
          ? `euler${String(parsed.propertyIndex).toUpperCase()}`
          : property === 'quaternion'
            ? 'rotation'
            : property === 'position'
              ? 'position'
              : property === 'scale'
                ? 'scale'
                : null;
        if (transformProperty) {
          const boneId = boneIds.get(object);
          target = boneId
            ? { kind: 'boneTransform', boneId, property: transformProperty }
            : { kind: 'objectTransform', objectId: objectIds.get(object), property: transformProperty };
        }
      }
      if (!target) return;
      const kind = target.kind === 'morphTarget'
        ? 'face'
        : target.kind === 'boneTransform'
          ? 'body'
          : 'scene';
      // glTF cubic tracks store in-tangent/value/out-tangent per key. The
      // registry/validation view describes values; native playback retains
      // the original track and its Three interpolant, including its tangents.
      const cubic = !!(track as KeyframeTrack & {
        createInterpolant: { isInterpolantFactoryMethodGLTFCubicSpline?: boolean };
      }).createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline;
      const size = track.getValueSize() / (cubic ? 3 : 1);
      if (!track.values.every(Number.isFinite)) {
        throw new Error(`Animation track ${JSON.stringify(track.name)} contains non-finite samples.`);
      }
      const values = cubic
        ? Array.from(track.times).flatMap((_, key) => Array.from(track.values.slice((key * 3 + 1) * size, (key * 3 + 2) * size)))
        : Array.from(track.values);
      tracks.push({
        id: index + 1,
        channelId: channelId(kind),
        target,
        valueType: size === 4 ? 'quat' : size === 3 ? 'vec3' : 'scalar',
        times: Array.from(track.times),
        values,
        interpolation: track.getInterpolation() === InterpolateDiscrete ? 'step' : 'linear',
        sourceName: track.name,
      });
    });
    return {
      name: clip.name,
      durationSeconds: clip.duration,
      channels: Array.from(channelKinds, ([kind, id]) => ({ id, kind, name: kind })),
      tracks,
    };
  });
}

type MaterialConfig = MeshMaterialSettings;

const materials = (value: Material | Material[] | undefined): Material[] =>
  value ? (Array.isArray(value) ? value : [value]) : [];

const highlightOverlays = new WeakSet<Object3D>();

export class ThreeFrameApplier {
  private meshes = new Map<number, Mesh>();
  private morphs = new Map<number, { mesh: Mesh; index: number }>();
  private bones = new Map<number, Object3D>();
  private objects = new Map<number, Object3D>();
  private highlighted = new Map<Mesh, { original: Material | Material[]; overlay: Mesh }>();
  private surfaces = new MeshSurfaceOverrides();

  setBindings(inspection: ThreeModelInspection) {
    this.clearMeshHighlights();
    this.meshes = new Map(inspection.meshBindings);
    this.morphs = new Map(inspection.morphBindings);
    this.bones = new Map(inspection.boneBindings);
    this.objects = new Map(inspection.objectBindings);
  }

  applyPackedMorphFrameDelta(values: ArrayLike<number>, stride = 4) {
    for (let offset = 0; offset + stride <= values.length; offset += stride) {
      const binding = this.morphs.get(values[offset + 1]);
      if (binding?.mesh.morphTargetInfluences) {
        binding.mesh.morphTargetInfluences[binding.index] = values[offset + 2] ?? 0;
      }
    }
  }

  applyPackedBoneFrameDelta(values: ArrayLike<number>, stride = 9) {
    for (let offset = 0; offset + stride <= values.length; offset += stride) {
      const bone = this.bones.get(values[offset]);
      if (!bone) continue;
      const flags = values[offset + 8] ?? 0;
      if (flags & 1) bone.position.set(values[offset + 1], values[offset + 2], values[offset + 3]);
      if (flags & 2) bone.quaternion.set(values[offset + 4], values[offset + 5], values[offset + 6], values[offset + 7]).normalize();
      bone.updateMatrixWorld(false);
    }
  }

  applySceneFrame(frame: string | Record<string, any>) {
    const value = typeof frame === 'string' ? JSON.parse(frame) : frame;
    for (const write of value.boneScales ?? []) this.bones.get(write.boneId)?.scale.fromArray(write.scale);
    for (const write of value.objects ?? []) {
      const object = this.objects.get(write.objectId);
      if (!object) continue;
      if (write.position) object.position.fromArray(write.position);
      if (write.rotation) object.quaternion.fromArray(write.rotation).normalize();
      if (write.scale) object.scale.fromArray(write.scale);
      object.updateMatrixWorld(false);
    }
    for (const write of value.meshes ?? []) {
      const mesh = this.meshes.get(write.meshId);
      if (mesh) mesh.visible = write.visible;
    }
  }

  applyMeshMaterialConfigs(root: Object3D, configs: Record<string, { visible?: boolean; material?: MaterialConfig }>) {
    const byName = new Map<string, Mesh[]>();
    root.traverse(object => {
      const mesh = object as Mesh;
      if (!mesh.isMesh || !mesh.name) return;
      const namesakes = byName.get(mesh.name);
      if (namesakes) namesakes.push(mesh);
      else byName.set(mesh.name, [mesh]);
      const config = configs[mesh.name];
      if (!config) return;
      // Profile replay runs when a model binds and when its profile changes.
      // A visibility-only entry is just as authored as a material override.
      if (typeof config.visible === 'boolean') mesh.visible = config.visible;
      if (config.material) this.applyHighlightedMeshMaterial(mesh, config.material);
    });
    for (const [name, meshes] of byName) {
      const surfaces = meshes.length === 1 ? configs[name]?.material?.surfaces : undefined;
      for (const mesh of meshes) this.applySurfaces(mesh, surfaces ?? {}, true);
    }
  }

  getMeshMaterialConfig(root: Object3D, name: string): ThreeResolvedMaterialConfig | null {
    let result: ThreeResolvedMaterialConfig | null = null;
    this.visitMesh(root, name, (mesh) => {
      const material: any = materials((mesh as any).material)[0];
      if (!material) return;
      const blending = (Object.keys(THREE_BLENDING_MODES) as BlendingMode[]).find(key => THREE_BLENDING_MODES[key] === material.blending) ?? 'Normal';
      result = { renderOrder: mesh.renderOrder, transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite, depthTest: material.depthTest, blending };
    });
    return result;
  }

  setMeshMaterialConfig(root: Object3D, name: string, config: MaterialConfig) {
    const meshes: Mesh[] = [];
    this.visitMesh(root, name, (mesh) => {
      meshes.push(mesh);
      this.applyHighlightedMeshMaterial(mesh, config);
    });
    if (meshes.length === 1 && config.surfaces) this.applySurfaces(meshes[0], config.surfaces, false);
  }

  getMeshMaterialSurfaces(root: Object3D, name: string): MeshSurfaceSlot[] {
    const meshes: Mesh[] = [];
    this.visitMesh(root, name, mesh => meshes.push(mesh));
    if (meshes.length !== 1) return [];
    const [mesh] = meshes;
    return this.surfaces.read(mesh, this.highlighted.get(mesh)?.original ?? mesh.material);
  }

  clearMeshSurfaceOverrides(): void {
    this.clearMeshHighlights();
    this.surfaces.clear();
  }

  private applySurfaces(mesh: Mesh, surfaces: NonNullable<MaterialConfig['surfaces']>, replace: boolean): void {
    const highlight = this.highlighted.get(mesh);
    if (highlight) {
      highlight.original = this.surfaces.apply(mesh, highlight.original, surfaces, replace);
      this.surfaces.syncHighlight(mesh.material, highlight.original);
    } else {
      mesh.material = this.surfaces.apply(mesh, mesh.material, surfaces, replace);
    }
  }

  private applyHighlightedMeshMaterial(mesh: Mesh, config: MaterialConfig): void {
    this.applyMaterial(mesh, config);
    const original = this.highlighted.get(mesh)?.original;
    if (!original) return;
    const highlighted = mesh.material;
    try {
      mesh.material = original;
      this.applyMaterial(mesh, config);
    } finally {
      mesh.material = highlighted;
    }
  }

  setMeshVisible(root: Object3D, name: string, visible: boolean) {
    this.visitMesh(root, name, (mesh) => { mesh.visible = visible; });
  }

  /** Apply a complete Rust snapshot. Only native resources and ID bindings live here. */
  applyMeshHighlightFrame(frame: MeshHighlightFrame): void {
    if (frame.version !== 1) throw new Error(`Unsupported mesh highlight frame version: ${frame.version}`);
    const selected = new Set(frame.highlights.map(write => this.meshes.get(write.meshId)));
    for (const mesh of this.highlighted.keys()) {
      if (!selected.has(mesh)) this.clearMeshHighlight(mesh);
    }
    for (const write of frame.highlights) {
      if (write.edgeMode !== 'triangles') throw new Error(`Unsupported highlight edge mode: ${write.edgeMode}`);
      const mesh = this.meshes.get(write.meshId);
      if (!mesh) continue;
      let state = this.highlighted.get(mesh);
      if (!state) {
        const original = mesh.material;
        // Isolate temporary fill changes when several meshes share a material.
        const copies = materials(original).map(material => {
          const copy = material.clone();
          // Offset the fill just enough to keep coplanar wire edges visible.
          copy.polygonOffset = true;
          copy.polygonOffsetFactor = 1;
          copy.polygonOffsetUnits = 1;
          return copy;
        });
        mesh.material = Array.isArray(original) ? copies : copies[0];
        const overlay = mesh.clone(false);
        overlay.name = '';
        overlay.userData = {};
        overlay.position.set(0, 0, 0);
        overlay.quaternion.identity();
        overlay.scale.set(1, 1, 1);
        overlay.matrix.identity();
        overlay.matrixAutoUpdate = true;
        overlay.visible = true;
        overlay.castShadow = overlay.receiveShadow = false;
        overlay.raycast = () => {};
        overlay.material = new MeshBasicMaterial({ wireframe: write.edgeMode === 'triangles', transparent: true, depthWrite: false, toneMapped: false });
        overlay.onBeforeRender = () => {
          overlay.geometry = mesh.geometry;
          overlay.morphTargetInfluences = mesh.morphTargetInfluences;
        };
        highlightOverlays.add(overlay);
        mesh.add(overlay);
        state = { original, overlay };
        this.highlighted.set(mesh, state);
      }
      for (const material of materials(mesh.material) as any[]) {
        if (!material.emissive) continue;
        material.emissive.setRGB(...write.fillColor);
        material.emissiveIntensity = write.fillIntensity;
      }
      const edges = state.overlay.material as MeshBasicMaterial;
      edges.color.setRGB(...write.edgeColor);
      edges.opacity = write.edgeOpacity;
      edges.side = materials(mesh.material)[0]?.side ?? edges.side;
      state.overlay.renderOrder = mesh.renderOrder + 1;
    }
  }

  clearMeshHighlights(): void {
    for (const mesh of this.highlighted.keys()) this.clearMeshHighlight(mesh);
  }

  private clearMeshHighlight(mesh: Mesh): void {
    const state = this.highlighted.get(mesh)!;
    state.overlay.removeFromParent();
    (state.overlay.material as Material).dispose();
    // Geometry and skeleton belong to the source mesh and must stay alive.
    for (const material of materials(mesh.material)) material.dispose();
    mesh.material = state.original;
    this.highlighted.delete(mesh);
  }

  applyHairAppearance(meshes: readonly Mesh[], appearance: any) {
    for (const mesh of meshes) {
      for (const material of materials((mesh as any).material) as any[]) {
        if (appearance.baseColor && material.color) material.color.set(appearance.baseColor);
        if (appearance.emissive && material.emissive) material.emissive.set(appearance.emissive);
        if (typeof appearance.emissiveIntensity === 'number') material.emissiveIntensity = appearance.emissiveIntensity;
        material.needsUpdate = true;
      }
    }
  }

  addMorphTarget(
    root: Object3D,
    target: MorphTargetInput,
    options: AddMorphTargetOptions = {},
  ) {
    return this.addMorphTargets(root, [target], options)[`${target.meshName}:${target.name}`];
  }

  addMorphTargets(
    root: Object3D,
    targets: readonly MorphTargetInput[],
    options: AddMorphTargetOptions = {},
  ) {
    if (targets.length === 0) return {};

    const stages = new Map<string, MorphMutationStage>();
    const result: Record<string, number> = {};
    const batchKeys = new Set<string>();

    try {
      for (const target of targets) {
        const key = `${target.meshName}:${target.name}`;
        if (batchKeys.has(key)) throw new Error(`Morph target appears more than once in batch: ${key}`);
        batchKeys.add(key);

        let stage = stages.get(target.meshName);
        if (!stage) {
          const mesh = root.getObjectByName(target.meshName) as Mesh | null;
          if (!mesh || !(mesh as any).isMesh) throw new Error(`Mesh not found: ${target.meshName}`);
          stage = {
            mesh,
            sourceGeometry: mesh.geometry,
            geometry: mesh.geometry.clone(),
            dictionary: {
              ...(mesh.morphTargetDictionary
                ?? (mesh.geometry as unknown as { morphTargetDictionary?: Record<string, number> })
                  .morphTargetDictionary
                ?? {}),
            },
            influences: [...(mesh.morphTargetInfluences ?? [])],
          };
          stages.set(target.meshName, stage);
        }

        result[key] = this.applyMorphTargetToStage(stage, target, options);
      }
    } catch (error) {
      for (const stage of stages.values()) stage.geometry.dispose();
      throw error;
    }

    const replaceGeometry = options.forceGeometryReplacement !== false;
    for (const stage of stages.values()) {
      const committedGeometry: any = replaceGeometry ? stage.geometry : stage.sourceGeometry;
      if (!replaceGeometry) {
        committedGeometry.morphAttributes = stage.geometry.morphAttributes;
        committedGeometry.morphTargetsRelative = stage.geometry.morphTargetsRelative;
        committedGeometry.boundingBox = stage.geometry.boundingBox;
        committedGeometry.boundingSphere = stage.geometry.boundingSphere;
      }
      committedGeometry.morphTargetDictionary = { ...stage.dictionary };
      stage.mesh.geometry = committedGeometry;
      stage.mesh.morphTargetDictionary = { ...stage.dictionary };
      stage.mesh.morphTargetInfluences = [...stage.influences];
      if (!replaceGeometry) stage.geometry.dispose();
    }
    if (replaceGeometry) {
      const replacedGeometries = new Set(Array.from(stages.values(), (stage) => stage.sourceGeometry));
      for (const sourceGeometry of replacedGeometries) {
        let stillInUse = false;
        root.traverse((object: any) => {
          if (object.isMesh && object.geometry === sourceGeometry) stillInUse = true;
        });
        if (!stillInUse) sourceGeometry.dispose();
      }
    }

    return result;
  }

  private applyMorphTargetToStage(
    stage: MorphMutationStage,
    target: MorphTargetInput,
    options: AddMorphTargetOptions,
  ) {
    const geometry: any = stage.geometry;
    const dictionary = stage.dictionary;
    if (!target.name?.trim()) throw new Error(`Morph target name is required for mesh: ${target.meshName}`);
    const configuredIndex = dictionary[target.name];
    const existing = Number.isInteger(configuredIndex) && configuredIndex >= 0
      ? configuredIndex
      : undefined;
    if (existing !== undefined && !options.replace) throw new Error(`Morph target already exists: ${target.name}`);

    const usedIndices = Object.values(dictionary)
      .map((value) => {
        if (!Number.isInteger(value) || value < 0) throw new Error(`Invalid morph target index on ${target.meshName}: ${value}`);
        return value;
      });
    const currentTargetCount = Math.max(
      0,
      ...Object.values(geometry.morphAttributes as Record<string, unknown[]>).map((attributes) => attributes?.length ?? 0),
      usedIndices.length > 0 ? Math.max(...usedIndices) + 1 : 0,
      stage.influences.length,
    );
    const index = existing ?? currentTargetCount;
    const targetCount = Math.max(currentTargetCount, index + 1);
    const sourceIsRelative = target.relative !== false;
    if (currentTargetCount === 0) geometry.morphTargetsRelative = sourceIsRelative;

    for (const semantic of MORPH_ATTRIBUTE_SEMANTICS) {
      const data = target[semantic] as ArrayLike<number> | undefined;
      const existingAttributes = geometry.morphAttributes[semantic] as Array<BufferAttribute | undefined> | undefined;
      if (!data && existingAttributes?.length === 0) {
        delete geometry.morphAttributes[semantic];
        continue;
      }
      if (!data && !existingAttributes) continue;

      const base = geometry.getAttribute(semantic);
      if (!base || (data && data.length !== base.count * base.itemSize)) {
        throw new Error(`Invalid ${semantic} morph data length`);
      }

      const attributes = [...(existingAttributes ?? [])];
      for (let targetIndex = 0; targetIndex < targetCount; targetIndex += 1) {
        if (targetIndex === index && data) {
          attributes[targetIndex] = createMorphAttribute(
            geometry,
            semantic,
            target.name,
            data,
            sourceIsRelative,
          );
        } else if (!attributes[targetIndex] || targetIndex === index) {
          attributes[targetIndex] = createNeutralMorphAttribute(
            geometry,
            semantic,
            targetIndex === index ? target.name : `morph_${targetIndex}`,
          );
        }
      }
      geometry.morphAttributes[semantic] = attributes;
    }

    dictionary[target.name] = index;
    geometry.morphTargetDictionary = { ...dictionary };
    while (stage.influences.length < targetCount) stage.influences.push(0);
    if (options.resetInfluence !== false) stage.influences[index] = 0;
    geometry.computeBoundingBox?.();
    geometry.computeBoundingSphere?.();
    return index;
  }

  private applyMaterial(mesh: Mesh, config: MaterialConfig) {
    if (typeof config.renderOrder === 'number') mesh.renderOrder = config.renderOrder;
    for (const material of materials((mesh as any).material) as any[]) {
      let changed = false;
      const assign = (key: string, value: unknown) => {
        if (material[key] === value) return;
        material[key] = value;
        changed = true;
      };
      if (typeof config.opacity === 'number') assign('opacity', config.opacity);
      if (typeof config.transparent === 'boolean') assign('transparent', config.transparent);
      else if (typeof config.opacity === 'number' && config.opacity < 1) assign('transparent', true);
      if (typeof config.depthWrite === 'boolean') assign('depthWrite', config.depthWrite);
      if (typeof config.depthTest === 'boolean') assign('depthTest', config.depthTest);
      if (config.blending) assign('blending', THREE_BLENDING_MODES[config.blending]);
      // Profile replacement also replays unchanged materials after mapping edits.
      // Invalidate renderer programs only when an authored material value changes.
      if (changed) material.needsUpdate = true;
    }
  }

  private visitMesh(root: Object3D, name: string, visit: (mesh: Mesh) => void) {
    root.traverse((object: any) => { if (object.isMesh && object.name === name) visit(object); });
  }
}

export const collectMorphMeshes = (root: Object3D) => {
  const meshes: Mesh[] = [];
  root.traverse((object: any) => { if (object.isMesh && !highlightOverlays.has(object) && morphEntries(object).length > 0) meshes.push(object); });
  return meshes;
};

export * from './model';
export * from './scene';
export type { GazeGeometryFacts, GazeGeometryObservation } from './gazeGeometry';
export { acquireCharacterSceneVideoCapture } from './sceneVideoCapture';
export type { CharacterSceneVideoCapture, CharacterSceneVideoCaptureOptions } from './sceneVideoCapture';
export * from './scenery';

export * from './editor/SkeletonOverlay';
export * from './editor/morphVertexPreview';
