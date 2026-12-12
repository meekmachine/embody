import {
  AdditiveAnimationBlendMode, AnimationClip, AnimationUtils, LoopOnce, LoopPingPong,
  NormalAnimationBlendMode, PropertyBinding, Quaternion, Vector3, Euler, InterpolateDiscrete, InterpolateLinear,
} from 'three';
import type { AnimationAction, Camera, KeyframeTrack, Mesh, Object3D, PerspectiveCamera } from 'three';
import type { AUDescriptor, GazeBindingCalibration } from '@lovelace_lol/embody/wasm';
import type { GazeGeometryFacts } from './gazeGeometry';
import { initEmbodyCore, requireInitializedEmbodyCore, DEFAULT_HAIR_COLOR_APPEARANCE } from '@lovelace_lol/embody/wasm';
import type { RuntimeCore } from '@lovelace_lol/embody/wasm';
import {
  ThreeFrameApplier, ThreeModelInspector, createAnimationClipFromClipIR,
  serializeAnimationClips,
} from './index';
import type { ClipIR, ClipIRTrack, ThreeModelInspection } from './index';
import {
  bindModelReferencePose, captureModelReferencePose, extendModelReferencePose,
} from './reference-pose';
import type { ThreeModelReferencePose, ThreeReferencePoseNode } from './reference-pose';
import { convertMixamoFbxToVrmAnimations, createAnimationClipFromVrmAnimation, inspectVrmAnimation } from './vrm-animation';
import type { VrmAnimationFile, VrmAnimationInfo, VrmAnimationUnits } from './vrm-animation';
import { ThreeNativePlaybackConnector } from './nativePlayback';
import { withComponentTracks } from './clipBindings';
import type { ThreeNativePlaybackControl, ThreeNativePlaybackEvent, ThreeNativePlaybackOptions } from './nativePlayback';
import type {
  AnimationClipInfo, HairAppearanceState, HairColorAppearance,
  HairPhysicsRuntimeConfig, HairPhysicsRuntimeConfigUpdate, MeshCategory,
  MeshInfo, Profile, ProfileInput, ThreeResolvedMaterialConfig,
} from './authoringTypes';

type JsonObject = Record<string, any>;
type NativeTrack = KeyframeTrack & { createInterpolant: ((result?: Float32Array) => { evaluate(time: number): ArrayLike<number> }) & { isInterpolantFactoryMethodGLTFCubicSpline?: boolean } };
export type RustEmbodyHostConfig = {
  profileMode?: 'preset' | 'profile';
  presetId?: string;
  presetType?: string;
  profile?: ProfileInput;
  meshes?: Mesh[];
  referencePose?: ThreeModelReferencePose;
};
export type CharacterPlaybackOptions = JsonObject;
/** Semantic AU values keyed by numeric AU id. */
export type CharacterAUState = {
  live: Record<string, number>;
  animated: Record<string, number>;
  total: Record<string, number>;
  unreadable: string[];
};
export type CharacterAUGoalMeasurement = { distance: number; reversal: boolean; current: Record<string, number> };
export type CharacterPlaybackEvent = ThreeNativePlaybackEvent & { actionId: string; clipName: string };
export type CharacterLiveControlQuery =
  | { kind: 'au'; id: number }
  | { kind: 'continuum'; negative: number; positive: number }
  | { kind: 'viseme'; id: number | string }
  | { kind: 'morph'; key: number | string; meshNames?: string[] }
  | { kind: 'bone'; name: string; property: 'rotation' | 'position' | 'scale' }
  | { kind: 'targets'; targets: ClipIRTrack['target'][] };
export type CharacterLiveControlBlocker = {
  name: string; actionId: string; targets: ClipIRTrack['target'][]; keepPoseSupported: boolean;
};
export type CharacterLiveControlAvailability = {
  bindingGeneration: number; revision: number; available: boolean; blockers: CharacterLiveControlBlocker[];
};
export type CharacterKeepPoseResult = { accepted: boolean; reason?: string };
/** Plain saved-pose data; native Rust resolves mappings and raw bone transforms. */
export type CharacterPoseInput = {
  aus?: Record<string, number>; auBalances?: Record<string, number>; auMixWeights?: Record<string, number>;
  morphs?: Record<string, number>; includeFacialExpression?: boolean; semanticPose?: unknown; migrationError?: string;
  bones?: Record<string, {
    rawName?: string; displayName?: string; semanticKeys?: string[]; source?: string;
    rotation?: [number, number, number, number]; position?: [number, number, number]; scale?: [number, number, number];
    rotationEuler?: { pitch: number; yaw: number; roll: number; order?: 'XYZ' | 'YXZ' | 'ZXY' | 'ZYX' | 'YZX' | 'XZY'; unit?: 'degrees' };
  }>;
};
export class LiveControlLockedError extends Error {
  readonly code = 'LIVE_CONTROL_LOCKED';
  constructor(readonly availability: CharacterLiveControlAvailability) {
    super(`Live control is driven by animation: ${availability.blockers.map((blocker) => blocker.name).join(', ')}.`);
    this.name = 'LiveControlLockedError';
  }
}
export interface CharacterPlaybackHandle {
  readonly name: string;
  actionId?: string;
  promise: Promise<CharacterPlaybackEvent>;
  readonly finished: Promise<CharacterPlaybackEvent>;
  play(): CharacterPlaybackHandle;
  stop(): CharacterPlaybackHandle;
  cancel(): CharacterPlaybackHandle;
  /** Retire this captured definition without stopping admitted native actions. */
  retireDefinition(): void;
  pause(): CharacterPlaybackHandle;
  resume(): CharacterPlaybackHandle;
  setWeight(value: number): CharacterPlaybackHandle;
  setIntensity(value: number): CharacterPlaybackHandle;
  setSpeed(value: number): CharacterPlaybackHandle;
  setPlaybackRate(value: number): CharacterPlaybackHandle;
  setTime(value: number): CharacterPlaybackHandle;
  seek(value: number): CharacterPlaybackHandle;
  updateParams(value: CharacterPlaybackOptions): CharacterPlaybackHandle;
  setParams(value: CharacterPlaybackOptions): CharacterPlaybackHandle;
  subscribe(listener: ((event: CharacterPlaybackEvent) => void) | { next(event: CharacterPlaybackEvent): void }): () => void;
}
export interface CharacterTransitionHandle {
  promise: Promise<void>;
  pause(): void;
  resume(): void;
  cancel(): void;
}

type Source =
  | { name: string; kind: 'native'; clip: AnimationClip }
  | { name: string; kind: 'curves' | 'typed' | 'pose'; input: any; options: CharacterPlaybackOptions }
  | { name: string; kind: 'compiled'; clip: ClipIR };
/**
 * Who requested a playback. Stop All and crossfade act only on `caller`
 * playbacks. Aggregate pause/resume also controls `live` setter transitions,
 * while `hair` actions follow explicit hair controls and the render step.
 */
type PlaybackOwner = 'caller' | 'live' | 'hair';
type Playback = {
  id: string;
  source: Source;
  owner: PlaybackOwner;
  options: CharacterPlaybackOptions;
  connector: ThreeNativePlaybackConnector;
  terminal: boolean;
  inheritedStarts: Map<string, number[]>;
  targets: ClipIRTrack['target'][];
  replay(options: CharacterPlaybackOptions): CharacterPlaybackHandle;
  notify(event: CharacterPlaybackEvent): void;
};
const json = (value: unknown): string => JSON.stringify(value ?? {});
const targetKey = (target: ClipIRTrack['target']): string => JSON.stringify([target.kind, target.meshId, target.morphTargetId, target.boneId, target.objectId, target.property]);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const parse = <T = any>(value: string): T => JSON.parse(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const intensity = (options: CharacterPlaybackOptions, fallback = 1): number => {
  const value = options.intensityScale ?? options.intensity ?? options.weight;
  return finite(value) ? Math.max(0, Math.min(2, value)) : fallback;
};
/** An outgoing action's effective weight relative to the incoming action's. */
const weightRatio = (outgoing: AnimationAction, options: CharacterPlaybackOptions): number =>
  outgoing.getEffectiveWeight() / (finite(options.mixerWeight) && options.mixerWeight > 0 ? options.mixerWeight : 1);
/**
 * A partially weighted sample's contribution, expressed at the incoming
 * action's weight: the outgoing value moved toward `neutral` by `ratio`.
 * A fading action contributes value x weight, so inheriting the raw track
 * value would jump back up to the unfaded pose.
 */
const weighted = (sample: number[], neutral: number[] | undefined, ratio: number, quaternion: boolean): number[] => {
  if (ratio === 1) return sample;
  if (quaternion) return new Quaternion().fromArray(neutral ?? [0, 0, 0, 1]).slerp(new Quaternion().fromArray(sample), ratio).toArray();
  return sample.map((value, axis) => (neutral?.[axis] ?? 0) + (value - (neutral?.[axis] ?? 0)) * ratio);
};
const presetId = (value?: string): string => value?.trim().toLowerCase() || 'cc4';
const HAIR_RESPONSE = '__embody_hair_response';
const HAIR_IMPULSE_CLIP = '__embody_hair_impulse';
/** Captured model-space head chain, expressed in the bound local reference for Rust. */
type HairHeadObservation = {
  boneName: string;
  chain: Object3D[];
  reference: number[];
  modelToReference: Quaternion;
  rotation: Quaternion;
};

export function supportsRustEmbodyPreset(value?: string): boolean {
  return requireInitializedEmbodyCore().has_preset(presetId(value));
}

/** Character commands compile in Rust and play exclusively on the native connector. */
export class Embody {
  readonly meshes: Mesh[] = [];
  meshByName = new Map<string, Mesh>();
  bones: ThreeModelInspection['bones'] = {};
  private readonly wasm = requireInitializedEmbodyCore();
  private core: RuntimeCore;
  private readonly inspector = new ThreeModelInspector();
  private readonly applier = new ThreeFrameApplier();
  private readonly references = new WeakMap<Object3D, ThreeModelReferencePose>();
  private referenceBindings: ReadonlyMap<Object3D, ThreeReferencePoseNode> = new Map();
  private boundModel?: Object3D;
  get model(): Object3D | undefined { return this.boundModel; }
  private inspection?: ThreeModelInspection;
  private connector?: ThreeNativePlaybackConnector;
  private profile: JsonObject;
  private profileSource: JsonObject;
  private readonly profileMode: 'preset' | 'profile';
  private readonly preset: string;
  private readonly sources = new Map<string, Source>();
  private readonly retiredSources = new WeakSet<Source>();
  private readonly vrmAnimations = new Map<string, { model: Object3D; clip: AnimationClip }>();
  private readonly playbacks = new Map<string, Playback>();
  private readonly current = new Map<string, Playback>();
  private playDepth = 0;
  private readonly pendingEvents: ThreeNativePlaybackEvent[] = [];
  private readonly pendingReleases: Playback[] = [];
  private bindingGeneration = 0;
  private gazeReferenceRevision = -1;
  private gazeReferenceFrames = '[]';
  private gazeRolesRevision = -1;
  private gazeRoles: Record<string, Object3D> = {};
  private readonly gazeScratch = { cameraPosition: new Vector3(), cameraRotation: new Quaternion(),
    modelPosition: new Vector3(), modelRotation: new Quaternion(), modelScale: new Vector3(),
    cameraScale: new Vector3(), origin: new Vector3(), point: new Vector3() };
  private availabilityRevision = 0;
  private availabilitySignature = '';
  private readonly availabilityListeners = new Set<(value: CharacterLiveControlAvailability) => void>();
  private disposed = false;
  private rendering = true;
  private timeScale = 1;
  private nextLiveTarget = 0;
  private readonly suppressedLiveTargets = new Set<string>();
  private syncingLiveTargets = false;
  private releasingBinding = false;
  private readonly liveTargets = new Map<string, { track: ClipIRTrack; handle: CharacterPlaybackHandle; releasing: boolean }>();
  private readonly hairObjects = new Map<string, Mesh>();
  private hairHeadObservation?: HairHeadObservation;
  private hairConfig: JsonObject = {};
  private hairAppearance: HairAppearanceState = {
    hairColor: copy(DEFAULT_HAIR_COLOR_APPEARANCE),
    eyebrowColor: copy(DEFAULT_HAIR_COLOR_APPEARANCE),
    showOutline: false, outlineColor: '#000000', outlineOpacity: 1,
  };

  constructor(private readonly config: RustEmbodyHostConfig = {}) {
    const mode = config.profileMode ?? 'preset';
    if (mode !== 'profile' && mode !== 'preset') throw new Error(`Unknown profile mode: ${mode}`);
    if (mode === 'profile' && !config.profile) throw new Error('Resolved profile mode requires a profile object.');
    this.profileMode = mode;
    this.preset = presetId(config.presetId ?? config.presetType);
    if (mode === 'preset' && !this.wasm.has_preset(this.preset)) throw new Error(`Unknown Embody preset: ${this.preset}`);
    this.profileSource = this.validateProfile(config.profile ?? {});
    this.profile = this.resolveProfile(this.profileSource);
    this.core = new this.wasm.RuntimeCore(0);
  }

  static async create(config: RustEmbodyHostConfig = {}): Promise<Embody> {
    await initEmbodyCore();
    return new Embody(config);
  }

  private assertAlive(): void { if (this.disposed) throw new Error('Character is disposed.'); }
  private requireModel(): Object3D {
    this.assertAlive();
    if (!this.boundModel) throw new Error('Bind a character model with onReady before using this operation.');
    return this.boundModel;
  }
  private requireConnector(): ThreeNativePlaybackConnector {
    this.requireModel();
    if (!this.connector) throw new Error('Character playback is not bound.');
    return this.connector;
  }
  private validateProfile(value: JsonObject): JsonObject {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Embody profile must be a JSON object.');
    return copy(value);
  }
  private resolveProfile(value: JsonObject): JsonObject {
    return this.profileMode === 'profile' ? copy(value) : parse(this.wasm.merge_embedded_preset(this.preset, json(value)));
  }

  onReady(options: { model: Object3D; meshes?: Mesh[]; animations?: AnimationClip[]; referencePose?: ThreeModelReferencePose }): void {
    this.assertAlive();
    const model = options.model;
    if (!model?.isObject3D) throw new Error('onReady requires a Three Object3D model.');
    this.applier.clearMeshHighlights();
    const reference = this.references.get(model) ?? options.referencePose ?? (!this.boundModel ? this.config.referencePose : undefined) ?? captureModelReferencePose(model);
    const inspection = this.inspector.inspectModel(model, { meshes: options.meshes, profile: this.profile, referencePose: reference });
    this.bind(model, reference, inspection, this.profileSource, this.profile);
    if (options.animations) this.loadAnimationClips(options.animations);
  }

  private bind(model: Object3D, reference: ThreeModelReferencePose, inspection: ThreeModelInspection, source: JsonObject, profile: JsonObject, preserveLiveState = true): void {
    // Prepare every fallible profile/reference operation before releasing the old binding.
    const referenceBindings = bindModelReferencePose(model, reference);
    // Inspection stays live; release clips need the separately captured baseline.
    const runtimeDescriptor = {
      ...inspection.descriptor,
      morphTargets: inspection.descriptor.morphTargets.map((morph) => {
        const binding = inspection.morphBindings.get(morph.id);
        const baseline = binding && referenceBindings.get(binding.mesh)?.morphInfluences?.[binding.index];
        return { ...morph, initialValue: baseline ?? morph.initialValue };
      }),
    };
    const replacingModel = !!this.boundModel && this.boundModel !== model;
    const core = new this.wasm.RuntimeCore(0);
    try {
      if (this.profileMode === 'profile') core.configure_with_profile(json(source), json(runtimeDescriptor));
      else core.configure_with_preset(this.preset, json(source), json(runtimeDescriptor));
      if (preserveLiveState && this.boundModel) core.copy_live_state_from(this.core);
      for (const registered of replacingModel ? [] : this.sources.values()) {
        if (registered.kind === 'native') {
          const [clip] = serializeAnimationClips(model, [registered.clip], inspection);
          core.register_animation_clip(json(clip), 'baked');
        }
      }
    } catch (error) { core.free(); throw error; }
    this.releasingBinding = true;
    try { this.connector?.dispose(); }
    catch (error) { core.free(); throw error; }
    finally { this.releasingBinding = false; }
    this.core.free();
    this.core = core;
    if (replacingModel) { this.sources.clear(); this.vrmAnimations.clear(); }
    this.boundModel = model;
    this.inspection = inspection;
    this.referenceBindings = referenceBindings;
    this.references.set(model, reference);
    this.profileSource = source;
    this.profile = profile;
    this.bindingGeneration += 1;
    this.playbacks.clear();
    this.current.clear();
    this.liveTargets.clear();
    this.suppressedLiveTargets.clear();
    this.meshes.splice(0, this.meshes.length, ...(inspection.morphMeshes.length ? inspection.morphMeshes : inspection.allMeshes));
    this.meshByName = inspection.meshByName;
    this.bones = inspection.bones;
    this.applier.setBindings(inspection);
    this.applier.applyMeshMaterialConfigs(model, profile.meshes ?? {});
    const session = new this.wasm.NativePlaybackSession();
    try {
      this.connector = new ThreeNativePlaybackConnector(session, {
        model, inspection,
        onFrame: (deltaSeconds) => {
          if (this.disposed) return;
          this.applier.applyMeshHighlightFrame(parse(this.core.advance_mesh_highlight(deltaSeconds)));
        },
        onRelease: (id) => {
          const playback = this.playbacks.get(id);
          if (!playback?.terminal) return;
          // A held predecessor is released synchronously during replacement.
          // Its semantic record must survive until the new slot inherits it.
          if (this.playDepth) this.pendingReleases.push(playback);
          else this.forget(playback);
        },
        afterSample: (mixerDeltaSeconds) => this.sampleHairResponse(mixerDeltaSeconds, true),
      });
    }
    catch (error) { session.free(); throw error; }
    this.connector.rebind(model.uuid, String(this.bindingGeneration));
    this.connector.setRendering(this.rendering);
    this.connector.setTimeScale(this.timeScale);
    this.connector.subscribe((event) => this.onPlaybackEvent(event));
    this.hairConfig = parse(this.core.get_hair_config_json());
    this.bindHairHead(model, inspection);
    this.registerHairObjects(inspection.allMeshes.filter((mesh) => ['hair', 'eyebrow'].includes(this.meshCategory(mesh))));
    if (preserveLiveState) this.commitLive();
    this.publishLiveControlAvailability();
  }

  bindModel(meshes?: Mesh[]): void {
    const model = this.requireModel();
    this.applier.clearMeshHighlights();
    const reference = this.references.get(model)!;
    const inspection = this.inspector.inspectModel(model, { meshes, profile: this.profile, referencePose: reference });
    this.bind(model, reference, inspection, this.profileSource, this.profile);
  }
  extendReferencePose(): ThreeModelReferencePose {
    const model = this.requireModel();
    this.applier.clearMeshHighlights();
    const reference = extendModelReferencePose(model, this.references.get(model)!);
    const inspection = this.inspector.inspectModel(model, { profile: this.profile, referencePose: reference });
    this.bind(model, reference, inspection, this.profileSource, this.profile);
    return reference;
  }
  setProfile(value: ProfileInput): void {
    this.assertAlive();
    const source = this.validateProfile(value);
    const profile = this.resolveProfile(source);
    if (!this.boundModel) { this.profileSource = source; this.profile = profile; return; }
    this.applier.clearMeshHighlights();
    const reference = this.references.get(this.boundModel)!;
    const inspection = this.inspector.inspectModel(this.boundModel, { profile, referencePose: reference });
    this.bind(this.boundModel, reference, inspection, source, profile, false);
  }
  getProfile(): Partial<Profile> { return this.profile; }
  getGazeBindingRevision(): number { return this.bindingGeneration; }
  private gazeRoleBones(): Record<string, Object3D> {
    if (this.gazeRolesRevision !== this.bindingGeneration) {
      const roles = parse<Record<string, number>>(this.core.get_gaze_geometry_roles_json());
      this.gazeRoles = Object.fromEntries(Object.entries(roles).flatMap(([role, id]) => {
        const bone = this.inspection?.boneBindings.get(id); return bone ? [[role, bone]] : [];
      }));
      this.gazeRolesRevision = this.bindingGeneration;
    }
    return this.gazeRoles;
  }
  /** Plain scene observations; does not calculate policy or mutate playback. */
  getGazeGeometryFacts(camera: Camera): GazeGeometryFacts {
    const model = this.requireModel();
    const perspective = camera as PerspectiveCamera;
    if (!perspective?.isPerspectiveCamera) throw new Error('Gaze geometry requires a perspective camera.');
    if (perspective.view?.enabled || perspective.filmOffset) throw new Error('Gaze geometry does not support cropped or shifted camera projections.');
    const s = this.gazeScratch;
    model.updateWorldMatrix(true, false); camera.updateWorldMatrix(true, false);
    model.getWorldPosition(s.modelPosition); model.getWorldQuaternion(s.modelRotation); model.getWorldScale(s.modelScale);
    camera.getWorldPosition(s.cameraPosition); camera.getWorldQuaternion(s.cameraRotation); camera.getWorldScale(s.cameraScale);
    for (const scale of [s.modelScale, s.cameraScale]) {
      const largest = Math.max(scale.x, scale.y, scale.z), smallest = Math.min(scale.x, scale.y, scale.z);
      if (!(smallest > 0) || largest - smallest > 1e-6 * largest) throw new Error('Gaze geometry requires positive uniform world scale.');
    }
    const roles = this.gazeRoleBones();
    const mapped = (role: string): Object3D | undefined => roles[role];
    const eyes = [mapped('leftEye'), mapped('rightEye')].filter((eye): eye is Object3D => !!eye);
    const origins = eyes.length ? eyes : [mapped('head')].filter((head): head is Object3D => !!head);
    if (!origins.length) throw new Error('Gaze geometry requires mapped eye or head humanoid roles.');
    s.origin.set(0, 0, 0);
    for (const bone of origins) { bone.updateWorldMatrix(true, false); s.origin.add(bone.getWorldPosition(s.point)); }
    s.origin.multiplyScalar(1 / origins.length);
    const facts: GazeGeometryFacts = {
      cameraPosition: s.cameraPosition.toArray() as [number, number, number],
      cameraQuaternion: s.cameraRotation.toArray() as [number, number, number, number],
      characterWorldQuaternion: s.modelRotation.toArray() as [number, number, number, number],
      eyeOriginWorld: s.origin.toArray() as [number, number, number],
      verticalFovDegrees: perspective.getEffectiveFOV(), aspect: perspective.aspect,
      characterWorldPosition: s.modelPosition.toArray() as [number, number, number],
      characterWorldScale: s.modelScale.toArray() as [number, number, number],
      bindingRevision: this.bindingGeneration,
    };
    const values = [...facts.cameraPosition, ...facts.cameraQuaternion, ...facts.characterWorldQuaternion,
      ...facts.eyeOriginWorld, ...facts.characterWorldPosition, ...facts.characterWorldScale, facts.verticalFovDegrees, facts.aspect];
    if (!values.every(Number.isFinite) || !(facts.verticalFovDegrees > 0 && facts.verticalFovDegrees < 180) || !(facts.aspect > 0)
      || s.cameraPosition.distanceToSquared(s.origin) <= 1e-20) throw new Error('Gaze scene geometry is invalid or coincident.');
    return facts;
  }
  /** Read saved source calibration from the current resolved profile/reference. */
  getGazeBindingCalibration(bindings: unknown): GazeBindingCalibration {
    const model = this.requireModel();
    if (this.gazeReferenceRevision !== this.bindingGeneration) {
      const rotations = new Map<Object3D, Quaternion>();
      const referenceRotation = (object: Object3D): Quaternion => {
        if (object === model) return new Quaternion();
        const accepted = rotations.get(object); if (accepted) return accepted;
        const reference = this.referenceBindings.get(object);
        if (!reference || !object.parent) throw new Error('Gaze calibration reference hierarchy is unavailable.');
        const { rotation, scale } = reference.transform;
        if (Math.min(scale.x, scale.y, scale.z) <= 0 || Math.max(scale.x, scale.y, scale.z) - Math.min(scale.x, scale.y, scale.z) > 1e-6 * Math.max(scale.x, scale.y, scale.z)) throw new Error('Gaze calibration requires positive uniform reference scale.');
        const result = referenceRotation(object.parent).clone().multiply(new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w));
        rotations.set(object, result); return result;
      };
      const gazeBones = new Set(Object.values(this.gazeRoleBones()));
      this.gazeReferenceFrames = json([...this.inspection!.boneBindings].filter(([, bone]) => gazeBones.has(bone))
        .map(([boneId, bone]) => ({ boneId, rotation: referenceRotation(bone).toArray() })));
      this.gazeReferenceRevision = this.bindingGeneration;
    }
    return parse(this.core.get_gaze_binding_calibration_json(json(bindings), this.gazeReferenceFrames));
  }
  getProfileMode(): 'preset' | 'profile' { return this.profileMode; }
  getPresetId(): string | null { return this.profileMode === 'preset' ? this.preset : null; }
  supportsPreset(value?: string): boolean { return supportsRustEmbodyPreset(value); }

  private onPlaybackEvent(event: ThreeNativePlaybackEvent): void {
    if (this.playDepth) { this.pendingEvents.push(event); return; }
    const playback = this.playbacks.get(event.handle);
    if (!playback) return;
    playback.terminal = true;
    if (!playback.connector.getAction(playback.id)) this.forget(playback);
    playback.notify({ ...event, actionId: event.handle, clipName: playback.source.name });
    this.publishLiveControlAvailability();
  }
  private flushPendingPlaybackEvents(): void {
    while (!this.playDepth && this.pendingReleases.length) {
      const playback = this.pendingReleases.shift()!;
      if (this.playbacks.get(playback.id) === playback) this.forget(playback);
    }
    while (!this.playDepth && this.pendingEvents.length) this.onPlaybackEvent(this.pendingEvents.shift()!);
  }
  private compile(source: Source, options: CharacterPlaybackOptions): ClipIR {
    const buildOptions = { ...('options' in source ? source.options : {}), ...options, intensityScale: intensity(options) };
    switch (source.kind) {
      case 'curves': return parse(this.core.build_clip(source.name, json(source.input), json(buildOptions)));
      case 'typed': return parse(this.core.build_typed_clip(source.name, json(source.input), json(buildOptions)));
      case 'pose': return parse(this.core.build_pose_clip(source.name, json(source.input), json(buildOptions)));
      case 'compiled': return source.clip;
      case 'native': throw new Error('Native animation sources do not require AU compilation.');
    }
  }

  private restValues(track: KeyframeTrack): number[] | undefined {
    const model = this.requireModel();
    const parsed = PropertyBinding.parseTrackName(track.name);
    let object = PropertyBinding.findNode(model, parsed.nodeName) as Object3D | undefined;
    if (parsed.objectName === 'bones' && object) {
      const skeleton = (object as Object3D & { skeleton?: { bones: Object3D[] } }).skeleton;
      object = skeleton?.bones.find((bone) => bone.name === String(parsed.objectIndex)) ??
        skeleton?.bones[Number(parsed.objectIndex)];
    }
    if (!object) return undefined;
    const reference = this.referenceBindings.get(object);
    if (!reference) return undefined;
    switch (parsed.propertyName) {
      case 'quaternion': return Object.values(reference.transform.rotation);
      case 'rotation': {
        const rotation = reference.transform.rotation;
        const euler = reference.rotationEuler ?? new Euler().setFromQuaternion(new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w), reference.rotationOrder);
        const axis = parsed.propertyIndex;
        return axis === 'x' || axis === 'y' || axis === 'z' ? [euler[axis]] : [euler.x, euler.y, euler.z];
      }
      case 'position': return Object.values(reference.transform.position);
      case 'scale': return Object.values(reference.transform.scale);
      case 'weights':
      case 'morphTargetInfluences': {
        const mesh = object as Mesh;
        const index = typeof parsed.propertyIndex === 'string' && !/^\d+$/.test(parsed.propertyIndex)
          ? mesh.morphTargetDictionary?.[parsed.propertyIndex] : Number(parsed.propertyIndex);
        return [reference.morphInfluences?.[index ?? -1] ?? 0];
      }
      default: return undefined;
    }
  }

  private materialize(source: Source, options: CharacterPlaybackOptions, inheritedStarts = new Map<string, number[]>()): AnimationClip {
    if (!this.inspection) throw new Error('Character has no model inspection.');
    const nativeSource = source.kind === 'native';
    let ir: ClipIR | undefined;
    if (!nativeSource) {
      ir = this.compile(source, options);
    }
    const clip = nativeSource ? withComponentTracks(source.clip).clone() : createAnimationClipFromClipIR(ir!, this.inspection);
    if (ir) {
      const predecessor = this.current.get(source.name);
      const outgoing = predecessor?.connector.getAction(predecessor.id);
      for (let index = 0; index < ir.tracks.length; index += 1) {
        if (!ir.tracks[index].inheritStart) continue;
        const track = clip.tracks[index];
        if (!track) throw new Error('Every inherited track must bind to the character.');
        const startKey = `${index}:${track.name}`;
        let previous = inheritedStarts.get(startKey);
        if (!previous && options.blendMode === 'additive') {
          // Additive inheritance belongs to this request's contribution, not
          // the full mixed pose containing baked clips and other controls.
          const rest = this.restValues(track);
          const candidates = outgoing?.getClip().tracks;
          const oldTrack = candidates?.[index]?.name === track.name ? candidates[index] : candidates?.find((candidate) => candidate.name === track.name);
          if (oldTrack && outgoing) {
            const sample = Array.from((oldTrack as NativeTrack).createInterpolant().evaluate(outgoing.time));
            const quaternion = track.ValueTypeName === 'quaternion';
            const ratio = weightRatio(outgoing, options);
            // Additive samples are offsets from neutral; normal samples are
            // absolute and fade toward the captured reference.
            previous = outgoing.blendMode === AdditiveAnimationBlendMode
              ? weighted(sample, undefined, ratio, quaternion)
              : weighted(sample, rest, ratio, quaternion);
            if (outgoing.blendMode === AdditiveAnimationBlendMode && rest) {
              previous = track.ValueTypeName === 'quaternion'
                ? new Quaternion().fromArray(rest).multiply(new Quaternion().fromArray(previous)).toArray()
                : previous.map((value, axis) => value + rest[axis]);
            }
          } else if (rest) previous = rest;
        }
        if (previous) track.values.set(previous, 0);
        inheritedStarts.set(startKey, previous ?? Array.from(track.values.subarray(0, track.getValueSize())));
      }
    }
    const authoredAdditive = clip.blendMode === AdditiveAnimationBlendMode;
    const scale = intensity(options);
    const additive = options.blendMode === 'additive' || (options.blendMode === undefined && authoredAdditive);
    // Native custom curves remain exact at their authored settings. Editing
    // strength/blend/easing materializes their native interpolant once into
    // ordinary keyframes; no custom sampling occurs during rendering.
    this.applyEasing(clip, options.easing ?? 'linear', nativeSource && (scale !== 1 || additive !== authoredAdditive));
    if (nativeSource && scale !== 1) {
      for (const track of clip.tracks) {
        const rest = authoredAdditive ? (track.ValueTypeName === 'quaternion' ? [0, 0, 0, 1] : Array(track.getValueSize()).fill(0)) : this.restValues(track);
        if (!rest) continue;
        const stride = track.getValueSize();
        const cubic = (track as NativeTrack).createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline === true;
        const width = cubic ? stride / 3 : stride;
        for (let offset = 0; offset < track.values.length; offset += stride) {
          const sample = offset + (cubic ? width : 0);
          if (track.ValueTypeName === 'quaternion') {
            const neutral = new Quaternion().fromArray(rest);
            const value = new Quaternion().fromArray(track.values, sample);
            neutral.slerp(value, scale).toArray(track.values, sample);
          } else {
            for (let axis = 0; axis < width; axis += 1) {
              track.values[sample + axis] = rest[axis] + (track.values[sample + axis] - rest[axis]) * scale;
              if (cubic) {
                track.values[offset + axis] *= scale;
                track.values[offset + 2 * width + axis] *= scale;
              }
            }
          }
        }
      }
    }
    if (additive && !authoredAdditive) {
      const reference = clip.clone();
      for (const track of reference.tracks) {
        const rest = this.restValues(track);
        if (!rest) continue;
        const width = track.getValueSize();
        for (let offset = 0; offset < track.values.length; offset += width) track.values.set(rest, offset);
      }
      const explicitReference = options.additiveReferenceTimeSec;
      if (finite(explicitReference)) AnimationUtils.makeClipAdditive(clip, explicitReference * 30, clip.clone(), 30);
      else AnimationUtils.makeClipAdditive(clip, 0, reference, 30);
    }
    if (!additive && authoredAdditive) {
      // Native additive clips contain offsets; restore captured reference values.
      for (const track of clip.tracks) {
        const rest = this.restValues(track);
        if (!rest) continue;
        const width = track.getValueSize();
        for (let offset = 0; offset < track.values.length; offset += width) {
          if (track.ValueTypeName === 'quaternion') new Quaternion().fromArray(rest).multiply(new Quaternion().fromArray(track.values, offset)).toArray(track.values, offset);
          else for (let axis = 0; axis < width; axis += 1) track.values[offset + axis] += rest[axis];
        }
      }
    }
    clip.blendMode = additive ? AdditiveAnimationBlendMode : NormalAnimationBlendMode;
    return clip;
  }

  private applyEasing(clip: AnimationClip, easing: string, resampleCustom = false): void {
    if (easing === 'linear' && !resampleCustom) return;
    const curve = (progress: number): number => {
      switch (easing) {
        case 'easeIn': return progress * progress;
        case 'easeOut': return 1 - (1 - progress) ** 2;
        case 'easeInOut': return progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
        case 'easeInOutCubic': return progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
        default: return progress;
      }
    };
    for (const track of clip.tracks) {
      if (track.getInterpolation() === InterpolateDiscrete || track.times.length === 0) continue;
      const customInterpolant = (track as NativeTrack).createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline === true;
      if (track.times.length === 1) {
        if (customInterpolant && resampleCustom) {
          track.values = new Float32Array((track as NativeTrack).createInterpolant().evaluate(track.times[0]));
          track.setInterpolation(InterpolateLinear);
        }
        continue;
      }
      if ((customInterpolant || track.getInterpolation() !== InterpolateLinear) && easing === 'linear' && !resampleCustom) continue;
      const stride = track.getValueSize();
      const width = customInterpolant ? stride / 3 : stride;
      const interpolant = (track as NativeTrack).createInterpolant();
      const times: number[] = [];
      const values: number[] = [];
      const append = (time: number, value: ArrayLike<number>) => { times.push(time); for (let axis = 0; axis < width; axis += 1) values.push(value[axis]); };
      for (let index = 0; index < track.times.length - 1; index += 1) {
        const start = track.times[index];
        const end = track.times[index + 1];
        // Retain duplicate keyframe times and their authored values verbatim.
        const offset = index * stride + (customInterpolant ? width : 0);
        append(start, track.values.subarray(offset, offset + width));
        if (end <= start) continue;
        for (let part = 1; part < 16; part += 1) {
          const progress = part / 16;
          append(start + (end - start) * progress, interpolant.evaluate(start + (end - start) * curve(progress)));
        }
      }
      const lastOffset = (track.times.length - 1) * stride + (customInterpolant ? width : 0);
      append(track.times[track.times.length - 1], track.values.subarray(lastOffset, lastOffset + width));
      track.times = new Float32Array(times);
      track.values = new Float32Array(values);
      if (customInterpolant || track.getInterpolation() !== InterpolateLinear) track.setInterpolation(InterpolateLinear);
    }
  }

  private nativeOptions(options: CharacterPlaybackOptions, clip: AnimationClip): ThreeNativePlaybackOptions {
    const mode = clip.duration === 0 ? 'once' : options.loopMode ?? (options.loop === true ? 'repeat' : 'once');
    const count = finite(options.repeatCount) && options.repeatCount > 0 ? options.repeatCount : null;
    let speed = options.speed ?? options.playbackRate ?? options.rate ?? options.timeScale ?? 1;
    if (options.reverse === true) speed = -Math.abs(speed);
    return {
      startSeconds: finite(options.time) ? options.time : finite(options.offsetSec) ? options.offsetSec : speed < 0 ? clip.duration : 0,
      speed,
      weight: finite(options.mixerWeight) ? options.mixerWeight : 1,
      blendMode: clip.blendMode === AdditiveAnimationBlendMode ? 'additive' : 'normal',
      loop: { mode: mode === 'once' ? 'once' : mode === 'pingpong' || mode === 'pingPong' ? 'pingPong' : 'repeat', count: mode === 'once' ? 1 : count },
      finalPose: options.finalPose === 'release' || options.clampWhenFinished === false ? 'release' : 'hold',
    };
  }
  private validateEasing(options: CharacterPlaybackOptions): void {
    if (options.easing !== undefined && !['linear', 'easeIn', 'easeOut', 'easeInOut', 'easeInOutCubic'].includes(options.easing)) throw new Error(`Unknown playback easing: ${options.easing}`);
  }

  private handle(source: Source, options: CharacterPlaybackOptions, autoPlay: boolean, owner: PlaybackOwner = 'caller'): CharacterPlaybackHandle {
    options = { ...('options' in source ? source.options : {}), ...options };
    const listeners = new Set<(event: CharacterPlaybackEvent) => void>();
    const generation = this.bindingGeneration;
    let current: Playback | undefined;
    let resolvePromise: (event: CharacterPlaybackEvent) => void = () => {};
    const result = { name: source.name } as CharacterPlaybackHandle;
    Object.defineProperty(result, 'finished', { get: () => result.promise, enumerable: true });
    const newPromise = () => { result.promise = new Promise((resolve) => { resolvePromise = resolve; }); };
    newPromise();
    result.subscribe = (listener) => {
      const callback = typeof listener === 'function' ? listener : (event: CharacterPlaybackEvent) => listener.next(event);
      listeners.add(callback);
      return () => { listeners.delete(callback); };
    };
    result.retireDefinition = () => {
      // Every handle sharing this exact definition loses replay authority, even
      // when a newer same-name source has already replaced it. No tombstone map
      // retains abandoned source data, and active native instances keep ownership.
      if (this.disposed || generation !== this.bindingGeneration) return;
      this.retiredSources.add(source);
      if (this.sources.get(source.name) !== source) return;
      this.core.cleanup_snippet(source.name);
      this.sources.delete(source.name);
      if (source.kind === 'native' && this.vrmAnimations.get(source.name)?.clip === source.clip)
        this.vrmAnimations.delete(source.name);
    };
    const start = (): CharacterPlaybackHandle => {
      if (generation !== this.bindingGeneration) throw new Error('Playback handle belongs to an obsolete model binding.');
      if (this.retiredSources.has(source)) throw new Error('Playback definition has been retired; build a new request before playing it.');
      this.validateEasing(options);
      const connector = this.requireConnector();
      const inheritedStarts = new Map<string, number[]>();
      const clip = this.materialize(source, options, inheritedStarts);
      const [concreteClip] = serializeAnimationClips(this.requireModel(), [clip], this.inspection!);
      // Admission performs no hair work: hair observes the rendered head pose
      // once per render step instead (sampleHairResponse).
      const previous = this.current.get(source.name);
      const outgoing = previous ? connector.getAction(previous.id) : undefined;
      // Native replacement stops the outgoing action and resets its time.
      // Preserve its semantic sample before admitting the replacement.
      const predecessorTime = outgoing ? outgoing.time : Number.NaN;
      const predecessorWeightRatio = outgoing ? weightRatio(outgoing, options) : 1;
      const settings = this.nativeOptions(options, clip);
      if (previous && connector.getAction(previous.id)) settings.replace = previous.id;
      if (current) newPromise();
      const resolve = resolvePromise;
      let settled = false;
      this.playDepth += 1;
      let id: string;
      try { id = connector.playNativeClip(clip, settings); }
      catch (error) {
        this.playDepth -= 1;
        this.flushPendingPlaybackEvents();
        throw error;
      }
      try {
        // Record before the replaced action's deferred events can forget its
        // slot: the predecessor's semantic keys resolve this slot's start.
        if (source.kind === 'curves') {
          this.core.record_semantic_slot(source.name, json(source.input), intensity(options), options.easing ?? 'linear',
            predecessorTime, predecessorWeightRatio);
        } else this.core.release_semantic_slot(source.name);
      } catch (error) {
        connector.control(id, { type: 'stop' });
        this.playDepth -= 1;
        this.flushPendingPlaybackEvents();
        throw error;
      }
      const playback: Playback = {
        id, source, owner, options: { ...options, intensityScale: intensity(options) }, connector, terminal: false, inheritedStarts,
        targets: concreteClip.tracks.map((track) => track.target),
        replay: (next) => { options = next; return start(); },
        notify: (event) => {
          if (settled) return;
          settled = true;
          resolve(event);
          for (const listener of [...listeners]) {
            try { listener(event); }
            catch (error) { queueMicrotask(() => { throw error; }); }
          }
        },
      };
      current = playback;
      result.actionId = id;
      this.playbacks.set(id, playback);
      this.current.set(source.name, playback);
      const ensure = () => {
        this.assertAlive();
        if (this.connector !== connector || !connector.getAction(id)) throw new Error('Unknown, released or obsolete playback handle.');
      };
      const control = (command: ThreeNativePlaybackControl): CharacterPlaybackHandle => {
        ensure();
        connector.control(id, command);
        if (command.type === 'stop') this.forget(playback);
        return result;
      };
      result.stop = result.cancel = () => {
        if (this.connector !== connector || !connector.getAction(id)) return result;
        ensure();
        const seconds = finite(playback.options.fadeOutSec) ? playback.options.fadeOutSec : 0;
        // A held, completed action still contributes its final pose; fading
        // it is the native way to release that pose without a jump.
        if (seconds > 0) connector.fadeOut(id, seconds);
        else control({ type: 'stop' });
        return result;
      };
      result.pause = () => control({ type: 'pause' });
      result.resume = () => {
        ensure();
        if (playback.terminal) {
          options = { ...playback.options, time: connector.getAction(id)!.time };
          return start();
        }
        return control({ type: 'resume' });
      };
      result.setSpeed = result.setPlaybackRate = (speed) => { ensure(); this.updatePlayback(playback, { speed }); return result; };
      result.setTime = result.seek = (seconds) => control({ type: 'seek', seconds });
      result.setWeight = result.setIntensity = (value) => {
        ensure();
        this.updatePlayback(playback, { intensityScale: value });
        return result;
      };
      result.updateParams = result.setParams = (value) => { ensure(); this.updatePlayback(playback, value); return result; };
      try {
        const fade = options.fadeInSec ?? options.crossfadeDuration;
        if (finite(fade) && fade > 0) connector.fadeIn(id, fade);
      } finally {
        this.playDepth -= 1;
        this.flushPendingPlaybackEvents();
      }
      this.publishLiveControlAvailability();
      return result;
    };
    result.play = () => { if (current) options = { ...current.options }; return start(); };
    const beforePlay = () => { throw new Error('Play this compiled clip before changing playback.'); };
    // A prepared clip has options but owns no native action to stop or pause.
    result.stop = result.cancel = () => result;
    result.pause = result.resume = beforePlay;
    result.updateParams = result.setParams = (patch) => {
      this.assertAlive();
      this.validateEasing(patch);
      options = { ...options, ...patch };
      if ('finalPose' in patch && !('clampWhenFinished' in patch)) options.clampWhenFinished = patch.finalPose !== 'release';
      if ('clampWhenFinished' in patch && !('finalPose' in patch)) options.finalPose = patch.clampWhenFinished === false ? 'release' : 'hold';
      if ('loop' in patch && !('loopMode' in patch)) options.loopMode = patch.loop ? 'repeat' : 'once';
      if ('loopMode' in patch && !('repeatCount' in patch)) delete options.repeatCount;
      if ('weight' in patch || 'intensity' in patch || 'intensityScale' in patch) options.intensityScale = intensity(patch);
      if ('time' in patch || 'offsetSec' in patch) options.time = patch.time ?? patch.offsetSec;
      if ('speed' in patch || 'playbackRate' in patch || 'rate' in patch || 'timeScale' in patch || 'reverse' in patch) {
        let speed = patch.speed ?? patch.playbackRate ?? patch.rate ?? patch.timeScale ?? options.speed ?? options.playbackRate ?? options.rate ?? options.timeScale ?? 1;
        if ('reverse' in patch) speed = Math.abs(speed) * (patch.reverse ? -1 : 1);
        options.speed = speed;
        delete options.reverse;
      }
      return result;
    };
    result.setWeight = result.setIntensity = (value) => result.updateParams({ intensityScale: value });
    result.setSpeed = result.setPlaybackRate = (speed) => result.updateParams({ speed });
    result.setTime = result.seek = (time) => result.updateParams({ time });
    return autoPlay ? start() : result;
  }

  private forget(playback: Playback): void {
    this.playbacks.delete(playback.id);
    if (this.current.get(playback.source.name) === playback) {
      this.current.delete(playback.source.name);
      this.core.release_semantic_slot(playback.source.name);
    }
    this.publishLiveControlAvailability();
  }
  private updatePlayback(playback: Playback, patch: CharacterPlaybackOptions): void {
    this.validateEasing(patch);
    const connector = playback.connector;
    const action = connector.getAction(playback.id);
    if (connector !== this.connector || !action) throw new Error('Unknown, released or obsolete playback handle.');
    const options = { ...playback.options, ...patch };
    if ('finalPose' in patch && !('clampWhenFinished' in patch)) options.clampWhenFinished = patch.finalPose !== 'release';
    if ('clampWhenFinished' in patch && !('finalPose' in patch)) options.finalPose = patch.clampWhenFinished === false ? 'release' : 'hold';
    if ('loop' in patch && !('loopMode' in patch)) options.loopMode = patch.loop ? 'repeat' : 'once';
    if ('loopMode' in patch && !('repeatCount' in patch)) delete options.repeatCount;
    if ('weight' in patch || 'intensity' in patch || 'intensityScale' in patch) options.intensityScale = intensity(patch);
    if (['weight', 'intensity', 'intensityScale', 'blendMode', 'easing', 'balance', 'balanceMap', 'mixWeights'].some((key) => key in patch)) {
      if (this.retiredSources.has(playback.source)) throw new Error('Playback definition has been retired; build a new request before editing its samples.');
      const clip = this.materialize(playback.source, options, playback.inheritedStarts);
      const [concrete] = serializeAnimationClips(this.requireModel(), [clip], this.inspection!);
      connector.replaceClip(playback.id, clip);
      playback.targets = concrete.tracks.map((track) => track.target);
      if (playback.source.kind === 'curves') this.core.restyle_semantic_slot(playback.source.name, intensity(options), options.easing ?? 'linear');
      if ('blendMode' in patch) connector.control(playback.id, { type: 'setBlendMode', blendMode: clip.blendMode === AdditiveAnimationBlendMode ? 'additive' : 'normal' });
    }
    if ('mixerWeight' in patch) connector.control(playback.id, { type: 'setWeight', weight: patch.mixerWeight });
    if ('speed' in patch || 'playbackRate' in patch || 'rate' in patch || 'timeScale' in patch || 'reverse' in patch) {
      let speed = patch.speed ?? patch.playbackRate ?? patch.rate ?? patch.timeScale ?? action.timeScale;
      if ('reverse' in patch) speed = Math.abs(speed) * (patch.reverse ? -1 : 1);
      connector.control(playback.id, { type: 'setSpeed', speed });
      options.speed = speed;
      delete options.reverse;
    }
    if ('time' in patch || 'offsetSec' in patch) {
      options.time = patch.time ?? patch.offsetSec;
      connector.control(playback.id, { type: 'seek', seconds: options.time });
    }
    if ('loopMode' in patch || 'loop' in patch || 'repeatCount' in patch) {
      if (playback.terminal) {
        playback.replay({ ...options, time: action.time });
        return;
      }
      connector.control(playback.id, { type: 'setLoop', loop: this.nativeOptions(options, action.getClip()).loop! });
    }
    if ('clampWhenFinished' in patch || 'finalPose' in patch) connector.control(playback.id, { type: 'setFinalPose', finalPose: this.nativeOptions(options, action.getClip()).finalPose! });
    playback.options = options;
    if (!connector.getAction(playback.id)) this.forget(playback);
    this.publishLiveControlAvailability();
  }

  supportsVrmAnimation(): boolean { return true; }
  convertMixamoFbxToVrmAnimations(bytes: ArrayBuffer, options: VrmAnimationUnits): VrmAnimationFile[] {
    this.requireModel();
    return convertMixamoFbxToVrmAnimations(bytes, options);
  }
  getVrmAnimationInfo(bytes: Uint8Array): VrmAnimationInfo {
    this.requireModel();
    const document = inspectVrmAnimation(bytes);
    return { name: document.name, durationSeconds: document.durationSeconds, trackCount: document.tracks.length };
  }
  /** Registers a source; Animation owns the later playback request. */
  registerVrmAnimation(name: string, bytes: Uint8Array, options: VrmAnimationUnits): void {
    if (typeof name !== 'string' || !name.trim()) throw new Error('VRM Animation requires a nonempty clip name.');
    const model = this.requireModel();
    const clip = createAnimationClipFromVrmAnimation(bytes, model, {
      name, metersPerUnit: options.metersPerUnit,
      referencePose: this.references.get(model)!, profile: this.profile,
    });
    // Save ownership only after native registration accepts the complete clip.
    this.registerAnimationClips([clip]);
    this.vrmAnimations.set(name, { model, clip });
  }
  /** Stale editor cleanup must not remove a later same-name native source. */
  releaseVrmAnimation(name: string): void {
    const registered = this.vrmAnimations.get(name);
    const source = this.sources.get(name);
    if (registered && !this.disposed && registered.model === this.boundModel &&
        source?.kind === 'native' && source.clip === registered.clip) this.removeAnimationClip(name);
    this.vrmAnimations.delete(name);
  }

  registerAnimationClips(clips: AnimationClip[]): void {
    const model = this.requireModel();
    for (const clip of clips) {
      if (this.sources.get(clip.name)?.kind === 'native' && (this.sources.get(clip.name) as { clip: AnimationClip }).clip === clip) continue;
      const [ir] = serializeAnimationClips(model, [clip], this.inspection!);
      this.core.register_animation_clip(json(ir), 'baked');
      this.sources.set(clip.name, { name: clip.name, kind: 'native', clip });
    }
  }
  loadAnimationClips(clips: AnimationClip[]): void {
    this.stopAllAnimations();
    this.vrmAnimations.clear();
    for (const source of [...this.sources.values()]) if (source.kind === 'native') {
      this.sources.delete(source.name);
      this.core.remove_animation_clip(source.name);
    }
    this.registerAnimationClips(clips ?? []);
    this.sampleHairResponse(0);
  }
  removeAnimationClip(name: string): boolean {
    this.stopAnimation(name);
    this.sources.delete(name);
    return this.core.remove_animation_clip(name);
  }
  getAnimationClips(): AnimationClipInfo[] { return parse(this.core.get_animation_clips()); }
  playAnimation(name: string, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    const source = this.sources.get(name);
    if (!source) throw new Error(`Unknown animation clip: ${name}`);
    return this.handle(source, options, true);
  }
  private build(source: Source, options: CharacterPlaybackOptions, play: boolean, owner: PlaybackOwner = 'caller'): CharacterPlaybackHandle {
    this.requireModel();
    this.validateEasing(options);
    this.compile(source, options);
    this.sources.set(source.name, source);
    return this.handle(source, options, play, owner);
  }
  buildClip(name: string, curves: JsonObject, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    if (options.semanticAnimation) throw new Error('Decode legacy named animation tracks to numeric AU curves before building a clip.');
    return this.build({ name, kind: 'curves', input: copy(curves), options: copy(options) }, options, false);
  }
  snippetToClip(name: string, curves: JsonObject, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle { return this.buildClip(name, curves, options); }
  buildTypedClip(name: string, channels: any[], options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    return this.build({ name, kind: 'typed', input: copy(channels), options: copy(options) }, options, false);
  }
  typedSnippetToClip(name: string, channels: any[], options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle { return this.buildTypedClip(name, channels, options); }
  buildPoseClip(name: string, pose: CharacterPoseInput, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    return this.build({ name, kind: 'pose', input: copy(pose), options: copy(options) }, options, false);
  }
  playPose(name: string, pose: CharacterPoseInput, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    return this.buildPoseClip(name, pose, options).play();
  }
  playSnippet(snippet: string | { name: string; curves: JsonObject }, curvesOrOptions: JsonObject = {}, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    return typeof snippet === 'string' ? this.buildClip(snippet, curvesOrOptions, options).play() : this.buildClip(snippet.name, snippet.curves, curvesOrOptions).play();
  }
  playTypedSnippet(snippet: { name: string; channels: any[] }, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle { return this.buildTypedClip(snippet.name, snippet.channels, options).play(); }
  playClip(value: string | CharacterPlaybackHandle): CharacterPlaybackHandle { return typeof value === 'string' ? this.playAnimation(value) : value.play(); }
  supportsClipCurves(): boolean { return true; }
  cleanupSnippet(name: string): void { this.stopAnimation(name); this.sources.delete(name); this.core.cleanup_snippet(name); }
  crossfadeTo(name: string, seconds: number, options: CharacterPlaybackOptions = {}): CharacterPlaybackHandle {
    // Live setter targets and hair actions are not part of a caller's crossfade.
    const outgoing = [...this.current.values()].filter((playback) => playback.owner === 'caller');
    const handle = this.playAnimation(name, { ...options, fadeInSec: seconds });
    for (const playback of outgoing) if (playback.connector.getAction(playback.id)) playback.connector.fadeOut(playback.id, seconds);
    return handle;
  }
  stopAnimation(name: string): void {
    const playback = this.current.get(name);
    if (!playback) return;
    if (playback.connector.getAction(playback.id)) playback.connector.control(playback.id, { type: 'stop' });
    this.forget(playback);
  }
  /** Stop every caller playback. Live setter targets and hair actions keep running. */
  stopAllAnimations(): void {
    for (const playback of [...this.playbacks.values()]) {
      if (playback.owner !== 'caller') continue;
      if (playback.connector.getAction(playback.id)) playback.connector.control(playback.id, { type: 'stop' });
      this.forget(playback);
    }
  }
  pauseAnimation(name: string): void {
    if (name === HAIR_RESPONSE) this.core.set_hair_response_paused(true);
    const p = this.current.get(name); if (p) p.connector.control(p.id, { type: 'pause' });
  }
  resumeAnimation(name: string): void {
    if (name === HAIR_RESPONSE) {
      this.core.set_hair_response_paused(false);
      this.sampleHairResponse(0);
    }
    const p = this.current.get(name);
    if (!p) return;
    if (p.terminal) p.replay({ ...p.options, time: p.connector.getAction(p.id)?.time ?? 0 });
    else p.connector.control(p.id, { type: 'resume' });
  }
  // Hair actions follow the hair configuration and Embody.stop()/start(), not caller pause commands.
  pauseAllAnimations(): void { for (const p of this.playbacks.values()) if (!p.terminal && p.owner !== 'hair') p.connector.control(p.id, { type: 'pause' }); }
  resumeAllAnimations(): void { for (const [name, p] of [...this.current]) if (p.owner !== 'hair') this.resumeAnimation(name); }
  updateClipParams(name: string, options: CharacterPlaybackOptions): void { const p = this.current.get(name); if (p) this.updatePlayback(p, options); }
  setAnimationSpeed(name: string, value: number): void { this.updateClipParams(name, { speed: value }); }
  setAnimationIntensity(name: string, value: number): void { this.updateClipParams(name, { intensityScale: value }); }
  setAnimationLoop(name: string, value: boolean): void { this.updateClipParams(name, { loopMode: value ? 'repeat' : 'once' }); }
  setAnimationLoopMode(name: string, value: string): void { this.updateClipParams(name, { loopMode: value }); }
  setAnimationRepeatCount(name: string, value: number | null): void { this.updateClipParams(name, { loopMode: 'repeat', repeatCount: value }); }
  setAnimationReverse(name: string, value: boolean): void { this.updateClipParams(name, { reverse: value }); }
  setAnimationBlendMode(name: string, value: string): void { this.updateClipParams(name, { blendMode: value }); }
  setAnimationEasing(name: string, value: string): void { this.validateEasing({ easing: value }); this.updateClipParams(name, { easing: value }); }
  seekAnimation(name: string, value: number): void { this.updateClipParams(name, { time: value }); }
  setAnimationTime(name: string, value: number): void { this.seekAnimation(name, value); }
  setSnippetTime(name: string, value: number): void { this.seekAnimation(name, value); }
  seekSnippet(name: string, value: number): void { this.seekAnimation(name, value); }
  seek(name: string, value: number): void { this.seekAnimation(name, value); }
  setAnimationTimeScale(value: number): void { this.requireConnector().setTimeScale(value); this.timeScale = value; }
  getAnimationState(name: string): JsonObject {
    const p = this.current.get(name);
    const action = p?.connector.getAction(p.id);
    if (!action || !p) { if (p) this.forget(p); return { name, playing: false, isPlaying: false }; }
    const playing = action.isRunning();
    return { name, actionId: p.id, playing, isPlaying: playing, paused: action.paused, completed: p.terminal,
      time: action.time, duration: action.getClip().duration, speed: action.timeScale,
      intensityScale: intensity(p.options), mixerWeight: action.getEffectiveWeight(),
      loopMode: action.loop === LoopOnce ? 'once' : action.loop === LoopPingPong ? 'pingpong' : 'repeat',
      repeatCount: Number.isFinite(action.repetitions) ? action.repetitions : null,
      blendMode: action.blendMode === AdditiveAnimationBlendMode ? 'additive' : 'replace' };
  }
  getPlayingAnimations(): string[] { return [...this.current.keys()].filter((name) => this.getAnimationState(name).playing); }

  private controlTargets(query: CharacterLiveControlQuery | { kind: 'all' }): ClipIRTrack['target'][] {
    return query.kind === 'targets' ? query.targets : parse(this.core.live_control_targets_json(json(query)));
  }
  private keepPoseStatus(playback: Playback): CharacterKeepPoseResult {
    const action = playback.connector.getAction(playback.id);
    const absolutePose = playback.source.kind === 'pose' && action?.blendMode === NormalAnimationBlendMode;
    if (!action || (!absolutePose && (playback.source.kind !== 'curves' || action.blendMode !== AdditiveAnimationBlendMode ||
        Object.keys(playback.source.input).some((key) => !/^\d+$/.test(key))))) {
      return { accepted: false, reason: 'Keep pose supports isolated additive numeric-AU clips or equivalent AU-only saved poses.' };
    }
    if (absolutePose && action.getEffectiveWeight() !== 1) return { accepted: false, reason: 'Pose transfer requires a full-weight normal action.' };
    const selected = new Set(playback.targets.map(targetKey));
    for (const other of this.playbacks.values()) {
      if (other === playback || !other.connector.getAction(other.id)) continue;
      if (other.targets.some((target) => selected.has(targetKey(target)))) {
        return { accepted: false, reason: 'Another live or animated contribution drives the same target.' };
      }
    }
    return absolutePose
      ? parse(this.core.pose_keep_pose_status(json((playback.source as Extract<Source, { kind: 'curves' | 'typed' | 'pose' }>).input), json(playback.options)))
      : parse(this.core.semantic_keep_pose_status(playback.source.name, action.time, action.getEffectiveWeight(), json(playback.options)));
  }
  /** No frame sampling: native action membership remains authoritative while paused, held or fading. */
  getLiveControlAvailability(query?: CharacterLiveControlQuery): CharacterLiveControlAvailability {
    this.assertAlive();
    const selected = query && new Set(this.controlTargets(query).map(targetKey));
    const blockers: CharacterLiveControlBlocker[] = [];
    for (const playback of this.playbacks.values()) {
      if (playback.owner !== 'caller' || playback.connector !== this.connector || !playback.connector.getAction(playback.id)) continue;
      if (selected && !playback.targets.some((target) => selected.has(targetKey(target)))) continue;
      blockers.push({ name: playback.source.name, actionId: playback.id, targets: copy(playback.targets), keepPoseSupported: this.keepPoseStatus(playback).accepted });
    }
    return { bindingGeneration: this.bindingGeneration, revision: this.availabilityRevision, available: blockers.length === 0, blockers };
  }
  /** Initial snapshot, then actual native admission/release changes; unsubscribe is idempotent. */
  subscribeLiveControlAvailability(listener: (value: CharacterLiveControlAvailability) => void): () => void {
    this.assertAlive();
    this.availabilityListeners.add(listener);
    try { listener(this.getLiveControlAvailability()); }
    catch (error) { this.availabilityListeners.delete(listener); throw error; }
    return () => { this.availabilityListeners.delete(listener); };
  }
  /** A normal saved pose temporarily replaces only its concrete live baseline. */
  private syncPoseLiveTargets(): void {
    if (this.syncingLiveTargets || this.playDepth || !this.connector || this.disposed) return;
    this.syncingLiveTargets = true;
    try {
      const selected = new Set<string>();
      for (const playback of this.playbacks.values()) {
        const action = playback.connector.getAction(playback.id);
        if (playback.source.kind === 'pose' && action?.blendMode === NormalAnimationBlendMode)
          for (const target of playback.targets) selected.add(targetKey(target));
      }
      for (const [key, live] of this.liveTargets) {
        if (!selected.has(key) || this.suppressedLiveTargets.has(key)) continue;
        this.suppressedLiveTargets.add(key);
        live.handle.stop();
      }
      let restore = false;
      for (const key of this.suppressedLiveTargets) {
        if (selected.has(key)) continue;
        this.suppressedLiveTargets.delete(key);
        this.liveTargets.delete(key);
        restore = true;
      }
      if (restore) {
        this.core.begin_live_command();
        this.commitLive();
      }
    } finally { this.syncingLiveTargets = false; }
  }
  private publishLiveControlAvailability(): void {
    if (this.disposed || this.playDepth || this.releasingBinding) return;
    this.syncPoseLiveTargets();
    const snapshot = this.getLiveControlAvailability();
    const signature = json([snapshot.bindingGeneration, snapshot.blockers]);
    if (signature === this.availabilitySignature) return;
    this.availabilitySignature = signature;
    snapshot.revision = ++this.availabilityRevision;
    for (const listener of [...this.availabilityListeners]) {
      try { listener(copy(snapshot)); }
      catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }
  private assertLiveControlAvailable(query: CharacterLiveControlQuery | { kind: 'all' }): void {
    const availability = this.getLiveControlAvailability({ kind: 'targets', targets: this.controlTargets(query) });
    if (!availability.available) throw new LiveControlLockedError(availability);
  }
  /** Release only an exactly transferable contribution; unsupported cases have no effects. */
  stopAnimationKeepPose(name: string): CharacterKeepPoseResult {
    this.requireModel();
    const playback = this.current.get(name);
    if (!playback) return { accepted: false, reason: 'The animation is not active.' };
    const status = this.keepPoseStatus(playback);
    if (!status.accepted) return status;
    const action = playback.connector.getAction(playback.id)!;
    const time = action.time;
    const weight = action.getEffectiveWeight();
    this.playDepth += 1;
    try {
      playback.connector.control(playback.id, { type: 'stop' });
      const accepted: CharacterKeepPoseResult = playback.source.kind === 'pose'
        ? parse(this.core.transfer_pose_to_live(json(playback.source.input), json(playback.options)))
        : parse(this.core.transfer_semantic_slot_to_live(name, time, weight, json(playback.options)));
      if (!accepted.accepted) throw new Error('A prevalidated keep-pose transfer changed during native release.');
      this.forget(playback);
      this.commitLive();
    } finally {
      this.playDepth -= 1;
      this.flushPendingPlaybackEvents();
      this.publishLiveControlAvailability();
    }
    return { accepted: true };
  }

  private commitLive(durationMs = 0): CharacterPlaybackHandle[] {
    const connector = this.requireConnector();
    const duration = Math.max(0, durationMs) / 1000;
    const clip = parse<ClipIR>(this.core.build_live_clip('__embody_live', duration));
    const touched = new Set(parse<ClipIRTrack['target'][]>(this.core.live_command_targets_json()).map(targetKey));
    const tracks = new Map<string, ClipIRTrack>(clip.tracks.map((track) => [targetKey(track.target), track]));
    const handles: CharacterPlaybackHandle[] = [];
    for (const [key, previous] of this.liveTargets) {
      if (tracks.has(key)) continue;
      if (previous.releasing && !touched.has(key)) continue;
      const action = previous.handle.actionId && connector.getAction(previous.handle.actionId);
      if (!action || duration === 0) {
        previous.handle.stop();
        this.liveTargets.delete(key);
        continue;
      }
      // Fade this action's own contribution. Inheriting the already mixed pose
      // would blend it a second time and jump when the released track disappears.
      const nativeTrack = action.getClip().tracks[0] as NativeTrack;
      const sample = Array.from(nativeTrack.createInterpolant().evaluate(action.time));
      const released: ClipIRTrack = { ...previous.track, times: [0, duration], values: [...sample, ...sample], inheritStart: false };
      const releaseClip = { ...clip, name: previous.handle.name, tracks: [released] };
      const handle = this.handle({ name: releaseClip.name, kind: 'compiled', clip: releaseClip },
        { loopMode: 'once', finalPose: 'release', mixerWeight: action.getEffectiveWeight() }, true, 'live');
      connector.fadeOut(handle.actionId!, duration);
      const record = { track: released, handle, releasing: true };
      this.liveTargets.set(key, record);
      void handle.promise.then(() => { if (this.liveTargets.get(key) === record) this.liveTargets.delete(key); });
      handles.push(handle);
    }
    for (const [key, track] of tracks) {
      if (this.suppressedLiveTargets.has(key)) continue;
      const previous = this.liveTargets.get(key);
      const endpoint = (value: ClipIRTrack) => value.values.slice(value.values.length / value.times.length * (value.times.length - 1));
      // Rust identifies semantic command destinations. Concrete targets outside
      // that command keep their native action, including an intentionally cancelled one.
      if (previous && !previous.releasing && !touched.has(key) && json(endpoint(previous.track)) === json(endpoint(track))) continue;
      const name = previous?.handle.name ?? `__embody_live_${this.nextLiveTarget++}`;
      const outgoing = previous?.handle.actionId && connector.getAction(previous.handle.actionId);
      let nativeTrack = track;
      if (duration > 0 && outgoing) {
        const outgoingTrack = outgoing.getClip().tracks[0] as NativeTrack;
        // Continue from this target's own (possibly fading) contribution.
        const start = weighted(Array.from(outgoingTrack.createInterpolant().evaluate(outgoing.time)),
          this.restValues(outgoingTrack), outgoing.getEffectiveWeight(), outgoingTrack.ValueTypeName === 'quaternion');
        nativeTrack = { ...track, values: [...start, ...endpoint(track)], inheritStart: false };
      }
      const targetClip = { ...clip, name, tracks: [nativeTrack] };
      const handle = this.handle({ name, kind: 'compiled', clip: targetClip }, { loopMode: 'once', finalPose: 'hold' }, true, 'live');
      this.liveTargets.set(key, { track, handle, releasing: false });
      handles.push(handle);
    }
    return handles;
  }
  private mutateLive(mutate: () => void, durationMs = 0, query: CharacterLiveControlQuery | { kind: 'all' } = { kind: 'all' }): CharacterPlaybackHandle[] {
    this.requireModel();
    this.assertLiveControlAvailable(query);
    this.core.begin_live_command();
    mutate();
    return this.commitLive(durationMs);
  }
  private transition(handles: CharacterPlaybackHandle[]): CharacterTransitionHandle {
    // A single control may own several concrete tracks. Replacement of one
    // shared target must not settle or cancel its other independent targets.
    let settled = handles.length === 0;
    const promise = Promise.all(handles.map((handle) => handle.promise)).then(() => { settled = true; });
    const control = (command: 'pause' | 'resume' | 'cancel') => {
      if (settled) return;
      for (const handle of handles) {
        const playback = handle.actionId && this.playbacks.get(handle.actionId);
        if (!playback || !playback.connector.getAction(playback.id)) continue;
        if (command === 'cancel' || !playback.terminal) handle[command]();
      }
    };
    return { promise, pause: () => control('pause'), resume: () => control('resume'), cancel: () => control('cancel') };
  }
  setAU(id: number, value: number, balance = this.core.get_au_balance(id)): void { this.mutateLive(() => this.core.set_au_signed(id, value, balance), 0, { kind: 'au', id }); }
  getAU(id: number): number { return this.core.get_au(id); }
  getAUBalance(id: number): number { return this.core.get_au_balance(id); }
  getAUDescriptors(): AUDescriptor[] { return parse(this.core.get_au_descriptors_json()); }
  setContinuum(negative: number, positive: number, value: number, balance = NaN): void { this.mutateLive(() => this.core.set_continuum(negative, positive, value, balance), 0, { kind: 'continuum', negative, positive }); }
  getContinuum(negative: number, positive: number): number { return this.core.get_continuum(negative, positive); }
  /**
   * One clip slot's own semantic AU contribution right now (`{auId: value}`),
   * evaluated in Rust at the native action's time and effective weight.
   * Null when the slot is not playing or was not an AU-curve clip.
   */
  readAUContribution(name: string): Record<string, number> | null {
    const playback = this.current.get(name);
    const action = playback?.connector.getAction(playback.id);
    return playback && action ? parse(this.core.read_semantic_slot(name, action.time, action.getEffectiveWeight())) : null;
  }
  /**
   * On-demand AU state: live control values, active AU-curve clip
   * contributions and their sum. Baked/native and typed clips cannot be
   * inverted to AU values and are listed as `unreadable`, never estimated.
   */
  readAUState(): CharacterAUState {
    const active: Array<{ name: string; time: number; weight: number }> = [];
    const unreadable: string[] = [];
    for (const [name, playback] of this.current) {
      const action = playback.connector.getAction(playback.id);
      if (!action) continue;
      if (playback.source.kind === 'curves') active.push({ name, time: action.time, weight: action.getEffectiveWeight() });
      // Compiled sources are Embody's own live-control and hair tracks.
      else if (playback.source.kind !== 'compiled') unreadable.push(name);
    }
    return { ...parse<Omit<CharacterAUState, 'unreadable'>>(this.core.read_semantic_state(json(active))), unreadable };
  }
  /**
   * Distance from a slot's current contribution to AU destinations, measured
   * along profile continuum pairs, and whether it reverses unfinished travel.
   * A slot that is not playing is at zero. Callers choose any timing policy.
   */
  measureAUGoal(name: string, destinations: Record<string, number>): CharacterAUGoalMeasurement {
    const playback = this.current.get(name);
    const action = playback?.connector.getAction(playback.id);
    const unfinished = !!playback && !!action && !playback.terminal && action.time < action.getClip().duration;
    return parse(this.core.measure_au_goal(name, action?.time ?? Number.NaN, action?.getEffectiveWeight() ?? Number.NaN,
      json(destinations), unfinished));
  }
  transitionAU(id: number, value: number, durationMs = 200, balance = this.core.get_au_balance(id)): CharacterTransitionHandle { return this.transition(this.mutateLive(() => this.core.set_au_signed(id, value, balance), durationMs, { kind: 'au', id })); }
  setViseme(index: number, value: number, jawScale = 1): void { this.mutateLive(() => { this.core.set_viseme(index, value); this.core.set_viseme_jaw_scale(index, jawScale); }, 0, { kind: 'viseme', id: index }); }
  getViseme(index: number): number { return this.core.get_viseme(index); }
  getVisemeJawScale(index: number): number { return this.core.get_viseme_jaw_scale(index); }
  setVisemeById(id: string, value: number, jawScale = 1): void { const index = this.core.viseme_slot_index(id); if (index < 0) throw new Error(`Unknown viseme: ${id}`); this.setViseme(index, value, jawScale); }
  transitionViseme(index: number, value: number, durationMs = 80, jawScale = 1): CharacterTransitionHandle { return this.transition(this.mutateLive(() => { this.core.set_viseme(index, value); this.core.set_viseme_jaw_scale(index, jawScale); }, durationMs, { kind: 'viseme', id: index })); }
  transitionVisemeById(id: string, value: number, durationMs = 80, jawScale = 1): CharacterTransitionHandle { const index = this.core.viseme_slot_index(id); if (index < 0) return this.transition([]); return this.transitionViseme(index, value, durationMs, jawScale); }
  setAUMixWeight(id: number, value: number): void {
    const weight = Math.max(0, Math.min(1, value));
    this.mutateLive(() => this.core.set_au_mix_weight(id, weight), 0, { kind: 'au', id });
    (this.profile.auMixDefaults ??= {})[id] = weight;
    (this.profileSource.auMixDefaults ??= {})[id] = weight;
  }
  getAUMixWeight(id: number): number { return this.core.get_au_mix_weight(id); }
  hasLeftRightBones(id: number): boolean { return this.core.has_left_right_bones(id); }
  setMorph(key: string | number, value: number, meshNames: string[] = []): void { this.mutateLive(() => { if (typeof key === 'number') this.core.set_morph_index(key, value, json(meshNames)); else this.core.set_morph(key, value, json(meshNames)); }, 0, { kind: 'morph', key, meshNames }); }
  setMorphOnMeshes(meshNames: string[], key: string | number, value: number): void { this.setMorph(key, value, meshNames); }
  releaseMorph(key: string | number, meshNames: string[] = []): void { this.mutateLive(() => { if (typeof key === 'number') this.core.release_morph_index(key, json(meshNames)); else this.core.release_morph(key, json(meshNames)); }, 0, { kind: 'morph', key, meshNames }); }
  transitionMorph(key: string | number, value: number, durationMs = 120, meshNames: string[] = []): CharacterTransitionHandle { return this.transition(this.mutateLive(() => { if (typeof key === 'number') this.core.set_morph_index(key, value, json(meshNames)); else this.core.set_morph(key, value, json(meshNames)); }, durationMs, { kind: 'morph', key, meshNames })); }

  getMorphTargets(): Record<string, string[]> { return Object.fromEntries(this.meshes.map((mesh) => [mesh.name, Object.keys(mesh.morphTargetDictionary ?? {}).sort()])); }
  getMorphTargetIndices(): Record<string, { name: string; index: number }[]> { return Object.fromEntries(this.meshes.map((mesh) => [mesh.name, Object.entries(mesh.morphTargetDictionary ?? {}).map(([name, index]) => ({ name, index })).sort((a, b) => a.index - b.index)])); }
  addMorphTarget(target: Parameters<ThreeFrameApplier['addMorphTarget']>[1], options?: Parameters<ThreeFrameApplier['addMorphTarget']>[2]): number { const index = this.applier.addMorphTarget(this.requireModel(), target, options); this.bindModel(); return index; }
  addMorphTargets(targets: Parameters<ThreeFrameApplier['addMorphTargets']>[1], options?: Parameters<ThreeFrameApplier['addMorphTargets']>[2]): Record<string, number> { const result = this.applier.addMorphTargets(this.requireModel(), targets, options); this.bindModel(); return result; }
  private meshCategory(mesh: Object3D): MeshCategory { return this.profile.meshes?.[mesh.name]?.category ?? 'other'; }
  getMeshList(): MeshInfo[] { return (this.inspection?.allMeshes ?? []).map((mesh) => ({ name: mesh.name, visible: mesh.visible, morphCount: mesh.morphTargetInfluences?.length ?? 0, category: this.meshCategory(mesh) })); }
  getBones(): ThreeModelInspection['bones'] { return this.bones; }
  private meshProfile(name: string): JsonObject { return (this.profile.meshes ??= {})[name] ??= { category: 'other' }; }
  setMeshVisible(name: string, visible: boolean): void { this.applier.setMeshVisible(this.requireModel(), name, visible); this.meshProfile(name).visible = visible; }
  highlightMesh(name: string | null, color?: number, value?: number): void {
    this.requireModel();
    this.core.request_mesh_highlight(name ?? undefined, color, value);
    this.applier.applyMeshHighlightFrame(parse(this.core.evaluate_mesh_highlight_frame()));
  }
  getMeshMaterialConfig(name: string): ThreeResolvedMaterialConfig | null { return this.applier.getMeshMaterialConfig(this.requireModel(), name); }
  setMeshMaterialConfig(name: string, value: Parameters<ThreeFrameApplier['setMeshMaterialConfig']>[2]): void { this.applier.setMeshMaterialConfig(this.requireModel(), name, value); const entry = this.meshProfile(name); entry.material = { ...entry.material, ...value }; }

  registerHairObjects(objects: Object3D[]): { name: string; isMesh: boolean; isEyebrow: boolean }[] {
    this.hairObjects.clear();
    for (const object of objects) if ((object as Mesh).isMesh) this.hairObjects.set(object.name, object as Mesh);
    for (const category of ['hair', 'eyebrow'] as const) {
      const mesh = [...this.hairObjects.values()].find((object) => this.meshCategory(object) === category);
      const material: any = mesh && (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);
      if (material) this.hairAppearance[`${category}Color`] = { ...this.hairAppearance[`${category}Color`], baseColor: material.color ? `#${material.color.getHexString()}` : '#000000', emissive: material.emissive ? `#${material.emissive.getHexString()}` : '#000000', emissiveIntensity: material.emissiveIntensity ?? 0 };
    }
    for (const [name, playback] of [...this.current]) if (playback.owner === 'hair') this.stopAnimation(name);
    this.core.reset_hair_response();
    this.sampleHairResponse(0);
    return [...this.hairObjects.values()].map((mesh) => ({ name: mesh.name, isMesh: true, isEyebrow: this.meshCategory(mesh) === 'eyebrow' }));
  }
  getRegisteredHairObjects(): Object3D[] { return [...this.hairObjects.values()]; }
  getHairMorphTargets(name?: string): string[] { const meshes = name ? [this.hairObjects.get(name)] : [...this.hairObjects.values()]; return [...new Set(meshes.flatMap((mesh) => Object.keys(mesh?.morphTargetDictionary ?? {})))].sort(); }
  getHairAppearance(): HairAppearanceState { return copy(this.hairAppearance); }
  private setHairAppearance(category: 'hair' | 'eyebrow', value: string | Partial<HairColorAppearance>): void {
    const key = `${category}Color` as const;
    const next = parse(this.wasm.normalize_hair_color_appearance_json(json(value), json(this.hairAppearance[key])));
    this.hairAppearance[key] = next;
    this.applier.applyHairAppearance([...this.hairObjects.values()].filter((mesh) => this.meshCategory(mesh) === category), next);
  }
  setHairColor(value: string | Partial<HairColorAppearance>): void { this.setHairAppearance('hair', value); }
  setEyebrowColor(value: string | Partial<HairColorAppearance>): void { this.setHairAppearance('eyebrow', value); }
  setHairBaseColor(value: string): void { this.setHairColor({ baseColor: value }); }
  setEyebrowBaseColor(value: string): void { this.setEyebrowColor({ baseColor: value }); }
  setHairGlow(color: string, value: number): void { this.setHairColor({ emissive: color, emissiveIntensity: value }); }
  setEyebrowGlow(color: string, value: number): void { this.setEyebrowColor({ emissive: color, emissiveIntensity: value }); }
  setHairOutline(value: { show: boolean; color?: string; opacity?: number }): void { Object.assign(this.hairAppearance, { showOutline: value.show }, value.color ? { outlineColor: value.color } : {}, value.opacity !== undefined ? { outlineOpacity: value.opacity } : {}); }
  private hairClipOptions(options: CharacterPlaybackOptions): CharacterPlaybackOptions {
    return { ...options, meshNames: [...this.hairObjects.keys()], source: 'hair', blendMode: 'additive' };
  }
  private bindHairHead(model: Object3D, inspection: ThreeModelInspection): void {
    this.hairHeadObservation = undefined;
    const binding = parse<{ boneId: number; boneName: string; reference: number[] } | null>(this.core.get_hair_head_binding_json());
    const head = binding && inspection.boneBindings.get(binding.boneId);
    if (!binding || !head) return;
    const chain: Object3D[] = [];
    for (let node: Object3D | null = head; node && node !== model; node = node.parent) chain.push(node);
    if (!chain.length || chain[chain.length - 1].parent !== model) return;
    const reference = new Quaternion();
    const node = new Quaternion();
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const rotation = this.referenceBindings.get(chain[index])?.transform.rotation;
      reference.multiply(rotation ? node.set(rotation.x, rotation.y, rotation.z, rotation.w) : chain[index].quaternion);
    }
    this.hairHeadObservation = {
      boneName: binding.boneName, chain, reference: binding.reference,
      modelToReference: new Quaternion().fromArray(binding.reference).multiply(reference.normalize().invert()),
      rotation: new Quaternion(),
    };
  }
  private sampleHairResponse(deltaSeconds: number, observeHead = false): void {
    if (this.disposed || !this.connector || !this.inspection) return;
    if (!this.hairConfig.enabled || !this.hairObjects.size) {
      this.stopAnimation(HAIR_RESPONSE);
      return;
    }
    const previous = this.current.get(HAIR_RESPONSE);
    const action = previous?.connector.getAction(previous.id);
    // Paused state still reconciles edited/cleared target bindings, without
    // advancing dynamics. Pausing only the head lets the hair keep settling.
    const head = this.hairHeadObservation;
    // Synchronous binding/configuration may precede restored live controls'
    // first native sample. Only a fully mixed renderer frame may prime head
    // history, avoiding a false kick from that temporary reference pose.
    let pose: { boneName: string; reference: number[]; current: number[] } | null = null;
    if (observeHead && head) {
      // localReference^-1 * current sent to Rust equals the captured model-space
      // reference^-1 * rendered head rotation, including parent neck/spine motion.
      const rotation = head.rotation.copy(head.modelToReference);
      for (let index = head.chain.length - 1; index >= 0; index -= 1) rotation.multiply(head.chain[index].quaternion);
      pose = { boneName: head.boneName, reference: head.reference, current: rotation.normalize().toArray() };
    }
    const ir = parse<ClipIR>(this.core.build_hair_response_clip(HAIR_RESPONSE, JSON.stringify(pose), action?.paused ? 0 : deltaSeconds,
      json({ meshNames: [...this.hairObjects.keys()] })));
    if (!ir.tracks.length) { this.stopAnimation(HAIR_RESPONSE); return; }
    const clip = createAnimationClipFromClipIR(ir, this.inspection);
    // Rust emits zero-neutral offsets, not absolute reference morph values.
    clip.blendMode = AdditiveAnimationBlendMode;
    const oldTracks = action?.getClip().tracks;
    const sameBindings = oldTracks && oldTracks.length === clip.tracks.length && clip.tracks.every((track, index) => {
      const old = oldTracks[index];
      return old.name === track.name && old.ValueTypeName === track.ValueTypeName && old.getValueSize() === track.getValueSize();
    });
    if (previous && action && sameBindings) {
      this.connector.replaceClip(previous.id, clip);
      previous.source = { name: HAIR_RESPONSE, kind: 'native', clip };
    } else {
      // Binding changes alone require a new native action. Numerical edits,
      // head retargets and ordinary frames retain both action and Rust state.
      const handle = this.handle({ name: HAIR_RESPONSE, kind: 'native', clip }, { loopMode: 'repeat', blendMode: 'additive' }, true, 'hair');
      if (action?.paused || this.core.is_hair_response_paused()) handle.pause();
    }
  }
  setHairPhysicsEnabled(value: boolean): void { this.setHairPhysicsConfig({ enabled: value }); }
  isHairPhysicsEnabled(): boolean { return !!this.hairConfig.enabled; }
  setHairPhysicsConfig(value: HairPhysicsRuntimeConfigUpdate): void {
    this.assertAlive();
    this.hairConfig = parse(this.core.set_hair_config_json(json(value)));
    if (!this.hairConfig.enabled) {
      for (const [name, playback] of [...this.current]) if (playback.owner === 'hair') this.stopAnimation(name);
    }
    this.sampleHairResponse(0);
  }
  getHairPhysicsConfig(): Partial<HairPhysicsRuntimeConfig> { return copy(this.hairConfig); }
  validateHairMorphTargets(): string[] {
    return parse(this.core.get_missing_hair_morph_targets_json(json(this.getHairMorphTargets())));
  }
  applyHairStateToObject(name: string, state: JsonObject): void {
    const mesh = this.hairObjects.get(name);
    if (!mesh) return;
    if (state.visible !== undefined) mesh.visible = state.visible;
    if (state.scale) mesh.scale.set(state.scale.x, state.scale.y, state.scale.z);
    if (state.position) mesh.position.set(state.position.x, state.position.y, state.position.z);
    if (state.color) this.applier.applyHairAppearance([mesh], state.color);
  }
  playHairImpulse(horizontal: number, vertical: number): CharacterPlaybackHandle | undefined {
    if (!this.hairConfig.enabled || !this.hairObjects.size) return undefined;
    const curves = parse(this.wasm.build_hair_impulse_curves(json(this.hairConfig), this.hairConfig.impulseClipDuration, horizontal, vertical));
    if (!Object.keys(curves).length) return undefined;
    const options = this.hairClipOptions({ loopMode: 'once', finalPose: 'release' });
    return this.build({ name: HAIR_IMPULSE_CLIP, kind: 'curves', input: curves, options: copy(options) }, options, true, 'hair');
  }
  start(): void { this.assertAlive(); this.rendering = true; this.connector?.setRendering(true); }
  stop(): void { this.assertAlive(); this.rendering = false; this.connector?.setRendering(false); }
  clear(): void { this.mutateLive(() => this.core.clear()); }
  resetToNeutral(): void { this.clear(); }
  dispose(): void {
    if (this.disposed) return;
    this.releasingBinding = true;
    try { this.connector?.dispose(); }
    finally { this.releasingBinding = false; }
    this.applier.clearMeshHighlights();
    this.playbacks.clear();
    this.current.clear();
    this.sources.clear();
    this.vrmAnimations.clear();
    this.hairObjects.clear();
    this.hairHeadObservation = undefined;
    this.meshes.length = 0;
    this.meshByName.clear();
    this.bones = {};
    this.liveTargets.clear();
    this.suppressedLiveTargets.clear();
    this.connector = undefined;
    this.inspection = undefined;
    this.boundModel = undefined;
    this.publishLiveControlAvailability();
    this.availabilityListeners.clear();
    this.core.free();
    this.disposed = true;
  }
}

export function createRustEmbodyHostUnbound(config: RustEmbodyHostConfig = {}): Embody { return new Embody(config); }
export async function createRustEmbodyHost(model: Object3D, config: RustEmbodyHostConfig = {}): Promise<Embody> {
  const character = await Embody.create(config);
  try { character.onReady({ model, meshes: config.meshes, referencePose: config.referencePose }); return character; }
  catch (error) { character.dispose(); throw error; }
}
