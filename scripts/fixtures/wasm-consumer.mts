// This fixture is copied into an isolated consumer of the packed package.
// The error assertions below fail if the public loader regresses to `any`.
import { initEmbodyCore as initFromRoot, getAUDescriptors as rootAUDescriptors, LEGACY_BODY_CONTROL_AUS, decodeLegacyPose, type AUDescriptor as RootAUDescriptor, type ControlCategory } from '@lovelace_lol/embody';
import {
  getAUDescriptors as wasmAUDescriptors,
  type AUDescriptor as WasmAUDescriptor,
  getEmbodyCore,
  decodeLegacyAnimation,
  initEmbodyCore,
  requireInitializedEmbodyCore,
  type EmbodyCore,
  type RuntimeCore,
  type NativePlaybackSession,
} from '@lovelace_lol/embody/wasm';
import { Object3D, type WebGLRenderer } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { inspectActorModel, prepareActorModel, type PreparedActorModel } from '@lovelace_lol/embody/model-tools';
declare const actorSource: Uint8Array;
const actorInspection = await inspectActorModel(actorSource);
const actorBytes: number = actorInspection.byteLength;
const actorPreparation: PreparedActorModel = await prepareActorModel(actorSource, { kind: 'low-resolution', targetRatio: 0.5 });
// @ts-expect-error Model preparation uses byte buffers, not network URLs.
inspectActorModel('https://example.com/model.glb');
// @ts-expect-error Actor preparation kinds are an explicit public union.
prepareActorModel(actorSource, { kind: 'guess-clothes' });
import {
  getAUDescriptors as threeAUDescriptors,
  getAUBoneBindingStates,
  getAUBoneBindingState,
  getBoneAxisBindingState,
  getBilateralAxisBindingState,
  buildBoneAuOptions,
  findNodeKeyForBone,
  ensureBilateralBoneNodeKeys,
  applyBoneAxisBindingUpdate,
  applyBilateralAxisBindingUpdate,
  createBoneAxisAu,
  createBilateralBoneAxisAu,
  setAUMorphTargets,
  getMeshNamesForAUProfile,
  hasLeftRightMorphs,
  isMixedAU,
  resolveContinuumDisplayLabel,
  resolveHumanoidCharacterization,
  setHumanoidRoleBinding,
  validateHumanoidCharacterization,
  type AUBoneBindingState,
  type AUDescriptor as ThreeAUDescriptor,
  bindModelReferencePose,
  captureModelReferencePose,
  extendModelReferencePose,
  createDefaultCharacterScene,
  createDefaultCharacterSceneAsync,
  createCharacterHost,
  createRustEmbodyHost,
  createRustEmbodyHostUnbound,
  type CharacterHost,
  type CharacterHostOptions,
  type DefaultCharacterScene,
  type DefaultCharacterSceneAsyncOptions,
  type ReadyDefaultCharacterScene,
  type CharacterSceneBackend,
  type CharacterSceneRenderer,
  type CharacterSceneRendererPreference,
  type ThreeModelReferencePose,
  Embody,
  type Profile,
  type ProfileInput,
  type MeshInfo,
  type MeshCategory,
  type HairAppearanceState,
  type HairPhysicsRuntimeConfig,
  type ThreeResolvedMaterialConfig,
  type AnimationClipInfo,
  type BakedClipChannelInfo,
  type CharacterPlaybackHandle,
  type CharacterPlaybackEvent,
  ThreeNativePlaybackConnector,
  ThreeAnnotations,
  ThreeAnnotationController,
  resolveAnnotationCharacterConfig,
  createRuntimeAnnotationPreviewLifecycle,
  type AnnotationCharacterConfig,
  type MarkerStateSnapshot,
  type ThreeAnnotationControllerConfig,
  type ThreeAnnotationControls,
} from '@lovelace_lol/embody/three';

const boneStates: Record<number, AUBoneBindingState> = getAUBoneBindingStates({}, [12, 26] as const);
const mappedBone: string | null = boneStates[12].boneName;
void mappedBone;
// @ts-expect-error Bone queries require numeric AU ids.
getAUBoneBindingStates({}, ['12']);

const annotationProfile: AnnotationCharacterConfig = { characterId: 'consumer', auPresetType: 'cc4' };
const resolvedAnnotationProfile = await resolveAnnotationCharacterConfig(annotationProfile);
declare const cameraOptions: ThreeAnnotationControllerConfig;
const controller = await ThreeAnnotationController.create(cameraOptions);
const annotationControls: ThreeAnnotationControls = controller.controls;
annotationControls.enabled = true;
declare const renderModel: import('three').Object3D;
const modelReady: Promise<void> = controller.prepareModelForRender(renderModel, { signal: new AbortController().signal });
void modelReady;
// @ts-expect-error Readiness requires a Three model, not a serialized profile.
controller.prepareModelForRender({ characterId: 'consumer' });
// @ts-expect-error Cancellation uses an AbortSignal.
controller.prepareModelForRender(renderModel, { signal: true });
await controller.loadRegions(resolvedAnnotationProfile);
controller.subscribeMarkerState((state: MarkerStateSnapshot) => { const visible: boolean = state.visible; });
const preview = createRuntimeAnnotationPreviewLifecycle({ getAutoClearMs: () => undefined });
preview.start(); preview.dispose();
// @ts-expect-error Annotation constructors retain required Three scene inputs.
new ThreeAnnotations({});
// @ts-expect-error Camera methods retain public region-name types.
controller.focusRegion(123);

const core: EmbodyCore = await initEmbodyCore();
const decodedSavedPose = decodeLegacyPose({ label: 'saved pose', aus: { '26': 0.5 } });
const decodedSavedAnimation = decodeLegacyAnimation({ label: 'saved animation', curves: {} });
const savedPoseLabel: string = decodedSavedPose.label;
const savedAnimationLabel: string = decodedSavedAnimation.label;
void [savedPoseLabel, savedAnimationLabel];
const character = new Embody({ profileMode: 'profile', profile: {} });
const vrmaSupported: boolean = character.supportsVrmAnimation();
const convertedVrma: import('@lovelace_lol/embody/three').VrmAnimationFile[] = character.convertMixamoFbxToVrmAnimations(new ArrayBuffer(0), { metersPerUnit: 0.01 });
const vrmaInfo: import('@lovelace_lol/embody/three').VrmAnimationInfo = character.getVrmAnimationInfo(new Uint8Array(0));
character.registerVrmAnimation('portable', new Uint8Array(0), { metersPerUnit: 1 });
character.releaseVrmAnimation('portable');
// @ts-expect-error Target units must be explicit.
character.registerVrmAnimation('portable', new Uint8Array(0), {});
// @ts-expect-error Registration uses the character's captured reference.
character.registerVrmAnimation('portable', new Uint8Array(0), { metersPerUnit: 1, referencePose: {} });

const contribution: Record<string, number> | null = character.readAUContribution('head-yaw');
const auState: import('@lovelace_lol/embody').CharacterAUState = character.readAUState();
const auGoal: import('@lovelace_lol/embody').CharacterAUGoalMeasurement = character.measureAUGoal('head-yaw', { 51: 0, 52: 0.5 });
const unreadableSources: string[] = auState.unreadable;
const remainingTravel: number = auGoal.distance;
// @ts-expect-error Semantic reads require a named slot.
character.readAUContribution(51);
// @ts-expect-error AU goal destinations contain numeric values.
character.measureAUGoal('head-yaw', { 51: 'left' });
// Native constructors, factories and the scene host expose the same class.
const initializedCharacter: Embody = await Embody.create({ profileMode: 'profile', profile: {} });
const unboundCharacter: Embody = createRustEmbodyHostUnbound({ profile: { appMetadata: { owner: 'consumer' } } });
const boundCharacter: Embody = await createRustEmbodyHost(new Object3D(), { profileMode: 'profile', profile: {} });
const acceptedProfile: Partial<Profile> = character.getProfile();
character.setProfile({ ...acceptedProfile, appMetadata: { owner: 'consumer' } });
declare const namedProfile: Profile;
character.setProfile(namedProfile);
const namedProfileInput: ProfileInput = namedProfile;
createRustEmbodyHostUnbound({ profile: namedProfile });
character.setProfile({ appMetadata: { owner: 'consumer' } });
const mappingInput: Omit<Partial<Profile>, 'annotationRegions'> = { boneNodes: { HEAD: 'Head' } };
const mappedHead: string | undefined = mappingInput.boneNodes?.HEAD;
// @ts-expect-error Omit must preserve known mapping value types.
const wrongMapping: Omit<Partial<Profile>, 'annotationRegions'> = { boneNodes: { HEAD: 1 } };
const bilateral: boolean = hasLeftRightMorphs(acceptedProfile, 12);
const mixed: boolean = isMixedAU(acceptedProfile, 12);
const continuumLabel: string = resolveContinuumDisplayLabel(acceptedProfile, 51, 52);
const sparseCharacterization = resolveHumanoidCharacterization(acceptedProfile);
const sparseValidation = validateHumanoidCharacterization(new Object3D(), acceptedProfile);
const roleEditedProfile: Partial<Profile> = setHumanoidRoleBinding({}, 'head', 'Head');
// @ts-expect-error Rust omits empty tables from a role mutation's result.
const completeRoleProfile: Profile = setHumanoidRoleBinding({}, 'head', null);
// Bone/morph editors can chain native sparse reads through the owning helpers.
const nodeKey: string | null = findNodeKeyForBone('Head', acceptedProfile);
const boneAUOptions: Array<{ value: string; label: string; detail?: string }> = buildBoneAuOptions(acceptedProfile);
const auBinding = getAUBoneBindingState(acceptedProfile, 51);
const axisBinding = getBoneAxisBindingState(acceptedProfile, 'Head', 'yaw');
const bilateralBinding = getBilateralAxisBindingState(acceptedProfile, 'LeftEye', 'yaw');
const pairedNodes: Partial<Profile> = ensureBilateralBoneNodeKeys(acceptedProfile, 'LeftEye', 'RightEye');
const axisCreated = createBoneAxisAu(acceptedProfile, 'Head', 'yaw', 'positive');
const bilateralCreated = createBilateralBoneAxisAu(pairedNodes, 'LeftEye', 'yaw', 'shared', 'positive');
const axisUpdated: Partial<Profile> = applyBoneAxisBindingUpdate(axisCreated.profile, 'Head', 'yaw', { positiveAuId: axisCreated.auId });
const bilateralUpdated: Partial<Profile> = applyBilateralAxisBindingUpdate(bilateralCreated.profile, 'LeftEye', 'yaw', 'shared', { positiveAuId: bilateralCreated.auId });
const morphEdited = setAUMorphTargets(acceptedProfile, 12, 'center', ['Smile']);
const editedMorphs: Array<string | number> = morphEdited.auToMorphs[12].center;
const unmappedMeshes: string[] = getMeshNamesForAUProfile({}, 12);
const editedMeshNames: string[] = getMeshNamesForAUProfile(morphEdited, 12);
// @ts-expect-error Mesh routing queries retain numeric AU ids with sparse profiles.
getMeshNamesForAUProfile(morphEdited, '12');
// @ts-expect-error Bone authoring results do not invent absent mapping tables.
const completeAxisProfile: Profile = axisCreated.profile;
const meshEntries: MeshInfo[] = character.getMeshList();
const unassignedCategory: MeshCategory = 'other';
const appearance: HairAppearanceState = character.getHairAppearance();
const hairConfig: Partial<HairPhysicsRuntimeConfig> = character.getHairPhysicsConfig();
const stiffness: number | undefined = hairConfig.stiffness;
character.setHairPhysicsConfig({ stiffness: 7.5, morphTargets: { swayLeft: { key: 'HairLeft', axis: 'yaw' } } });
character.setHairPhysicsConfig({ morphTargets: { swayLeft: 'HairLeft', headUp: { HairUp: 1 } } });
character.setHairColor({ baseColor: appearance.hairColor.baseColor });
const material: ThreeResolvedMaterialConfig | null = character.getMeshMaterialConfig('Hair');
character.setMeshMaterialConfig('Hair', { opacity: material?.opacity ?? 1, blending: 'Normal' });
const clipCatalog: AnimationClipInfo[] = character.getAnimationClips();
const clipChannels: BakedClipChannelInfo[] = clipCatalog[0].channels;
const nativeHandle: CharacterPlaybackHandle = character.playSnippet('smile', { 12: [{ time: 0, intensity: 0 }, { time: 1, intensity: 0.5 }] });
const nativeCompletion: Promise<CharacterPlaybackEvent> = nativeHandle.pause().resume().setIntensity(0.5).seek(0.2).finished;
character.pauseAllAnimations();
character.resumeAllAnimations();
character.updateClipParams('smile', { speed: 0.5 });
// @ts-expect-error Sparse resolved profiles do not acquire missing mappings.
const completeProfile: Profile = character.getProfile();
// @ts-expect-error An unbound character's hair config is empty until binding.
const completeHairConfig: HairPhysicsRuntimeConfig = unboundCharacter.getHairPhysicsConfig();
// @ts-expect-error Known profile fields retain their canonical shape alongside extensions.
character.setProfile({ boneNodes: 'Head' });
// @ts-expect-error Hair tuning uses numeric values.
character.setHairPhysicsConfig({ stiffness: 'soft' });
// @ts-expect-error Material results retain numeric opacity.
const wrongOpacity: string = material!.opacity;
// @ts-expect-error Clip catalog entries retain channel playability.
const wrongPlayability: string = clipChannels[0].playable;
// @ts-expect-error Native characters have no arbitrary operations.
character.missingCharacterOperation();
// @ts-expect-error Factories retain that same native member contract.
unboundCharacter.missingCharacterOperation();
void [initializedCharacter, boundCharacter, namedProfileInput, mappedHead, bilateral, mixed, continuumLabel,
  sparseCharacterization, sparseValidation, roleEditedProfile, nodeKey, boneAUOptions, auBinding, axisBinding,
  bilateralBinding, axisUpdated, bilateralUpdated, editedMorphs, unmappedMeshes, editedMeshNames,
  meshEntries, unassignedCategory, stiffness, nativeCompletion];
const rootAUs: RootAUDescriptor[] = rootAUDescriptors({});
const wasmAUs: WasmAUDescriptor[] = wasmAUDescriptors({}, { bones: [] });
const threeAUs: ThreeAUDescriptor[] = threeAUDescriptors({});
const characterAUs: RootAUDescriptor[] = character.getAUDescriptors();
const legacyPositiveAU: number = LEGACY_BODY_CONTROL_AUS['body.elbowFlex'].positiveAuId;
// @ts-expect-error Historical decoder identities are immutable.
LEGACY_BODY_CONTROL_AUS['body.elbowFlex'].positiveAuId = 42;
const sideSelection: boolean = rootAUs[0].bilateral;
const actualSides: Array<'left' | 'right' | 'center'> = rootAUs[0].availableSides;
const category: ControlCategory = rootAUs[0].category;
const configuredBoneSupport: boolean = rootAUs[0].hasConfiguredBones;
const configuredMorphSupport: boolean = rootAUs[0].hasConfiguredMorphs;
// @ts-expect-error Visemes have their own slot API, outside the AU descriptor category vocabulary.
const invalidCategory: 'viseme' = rootAUs[0].category;
void [category, configuredBoneSupport, configuredMorphSupport];
void [wasmAUs, threeAUs, characterAUs, sideSelection, actualSides];
// @ts-expect-error Available sides must keep their explicit side vocabulary.
const invalidSide: 'both' = rootAUs[0].availableSides[0];
// @ts-expect-error Named semantic pose APIs have been retired.
character.getSemanticPoseCatalog();

character.onReady({ model: new Object3D() });
character.start();
character.stop();
// @ts-expect-error Public character controls cannot drive an animation clock.
character.update(0.016);
character.dispose();
declare const connector: ThreeNativePlaybackConnector;
connector.control('opaque', { type: 'setWeight', weight: 0.5 });
// @ts-expect-error Native weight is a number, not semantic intensity metadata.
connector.control('opaque', { type: 'setWeight', weight: 'strong' });
const runtime: RuntimeCore = new core.RuntimeCore(15);
runtime.configure_with_preset('cc4', '{}', '{}');
runtime.set_au(12, 0.5, 0);
runtime.load_au_morph_bindings(new Float32Array([12, 2, 0, 0, 1]));
runtime.set_mixed_aus(new Uint32Array([12]));
const value: number = runtime.get_au(12);
const balance: number = runtime.get_au_balance(12);
const viseme: number = runtime.get_viseme(0);
const jawScale: number = runtime.get_viseme_jaw_scale(0);
const frame: Float32Array = runtime.evaluate_active_morph_frame();
const clip: string = runtime.build_clip('smile', '{}', '{}');
const live: string = runtime.build_live_clip('live', 0.2);
runtime.record_semantic_slot('smile', '{}', 1, 'linear', Number.NaN, 1);
const slot: string = runtime.read_semantic_slot('smile', 0, 1);
const state: string = runtime.read_semantic_state('[]');
const goal: string = runtime.measure_au_goal('smile', 0, 1, '{}', false);
const released: boolean = runtime.release_semantic_slot('smile');
const removed: boolean = runtime.remove_animation_clip('smile');
runtime.free();

// Lifecycle signatures come only from generated wasm-bindgen declarations.
const playback: NativePlaybackSession = new core.NativePlaybackSession();
const bindingBatch: string = playback.rebind('model', 'profile');
const playBatch: string = playback.play(clip, '{}');
const controlBatch: string = playback.control('opaque-handle', '{"type":"pause"}');
const editBatch: string = playback.replace_clip('opaque-handle', clip);
const eventBatch: string = playback.notify('{"type":"completed","handle":"opaque-handle"}');
const disposalBatch: string = playback.dispose();
playback.free();
// @ts-expect-error Playback takes serialized ClipIR, not a renderer object.
playback.play({}, '{}');
// @ts-expect-error Native controls require both handle and serialized request.
playback.control('opaque-handle');
// @ts-expect-error Handle identity is an opaque string.
playback.control(1, '{"type":"stop"}');
// @ts-expect-error Native callbacks are serialized events, not a frame delta.
playback.notify(0.016);
// @ts-expect-error This protocol has no frame update or elapsed-time API.
playback.update(0.016);
// @ts-expect-error The semantic compiler no longer has a compatibility clock.
runtime.update(0.016);
// @ts-expect-error Returned command batches retain their generated string type.
const wrongPlaybackBatch: number = playback.dispose();

const result: Float32Array = core.solve_bilateral_values(1, 0);
const presets: string[] = core.list_presets();
const profile: string = core.resolve_profile_view('{}');
const solver = new core.HairPhysicsSolver(core.default_hair_physics_config_values());
const hairFrame: Float32Array = solver.update(0.016, new Float32Array(5));
solver.free();

// Inferred types matter as well as explicitly annotated consumers.
const inferred = await initEmbodyCore();
const inferredRuntime = new inferred.RuntimeCore(0);
// @ts-expect-error Unknown Wasm module exports must be rejected.
inferred.missing_export();
// @ts-expect-error Runtime methods must come from wasm-bindgen declarations.
inferredRuntime.missing_method();
// @ts-expect-error AU ids are numeric.
inferredRuntime.set_au('12', 0.5, 0);
// @ts-expect-error Balance lookup requires a numeric AU id.
inferredRuntime.get_au_balance('12');
// @ts-expect-error Stored AU balances retain their generated numeric type.
const wrongBalance: string = inferredRuntime.get_au_balance(12);
// @ts-expect-error Direct viseme slots are numeric.
inferredRuntime.get_viseme('0');
// @ts-expect-error Direct jaw scales retain their generated numeric type.
const wrongJawScale: string = inferredRuntime.get_viseme_jaw_scale(0);
// @ts-expect-error All required arguments remain required.
inferredRuntime.set_au(12, 0.5);
// @ts-expect-error Packed Rust f32 slices require Float32Array.
inferredRuntime.load_au_morph_bindings([12, 2, 0, 0, 1]);
// @ts-expect-error Return values must retain their generated types.
const wrongFrame: string = inferredRuntime.evaluate_morph_frame_delta();
// @ts-expect-error Constructors retain numeric argument types.
new inferred.RuntimeCore('15');
// @ts-expect-error Helpers retain their argument types.
inferred.solve_bilateral_values('1', 0);
// @ts-expect-error Helpers retain their return types.
const wrongResult: number = inferred.solve_bilateral_values(1, 0);

// Every public route to the module must preserve the generated shape.
const rootCore = await initFromRoot();
const aliasCore = await getEmbodyCore();
const initializedCore = requireInitializedEmbodyCore();
// @ts-expect-error The root entrypoint must not widen the loader return type.
rootCore.missing_export();
// @ts-expect-error The async alias must not widen the loader return type.
aliasCore.missing_export();
// @ts-expect-error The synchronous accessor must not widen the loader return type.
initializedCore.missing_export();

// The packed Three entrypoint retains the immutable reference contract too.
const model = new Object3D();
const reference: ThreeModelReferencePose = captureModelReferencePose(model);
const extendedReference: ThreeModelReferencePose = extendModelReferencePose(model, reference);
const referenceNode = bindModelReferencePose(model, extendedReference).get(model);
if (referenceNode?.morphInfluences) {
  const influences: readonly number[] = referenceNode.morphInfluences;
  // @ts-expect-error Captured morph baselines are immutable.
  referenceNode.morphInfluences[0] = 1;
}
if (referenceNode?.rotationEuler) {
  // @ts-expect-error Authored Euler reference values are immutable.
  referenceNode.rotationEuler.x = 0;
}
// @ts-expect-error Extension requires an explicit prior reference snapshot.
extendModelReferencePose(model);

// Scene readiness is additive and cannot accidentally widen to an `any` renderer.
declare const container: HTMLElement;
// The current scene owner exposes the renamed annotation controller to consumers.
declare const hostOptions: CharacterHostOptions;
const pendingHost: Promise<CharacterHost> = createCharacterHost({
  ...hostOptions,
  camera: { transitionDuration: 250 },
  onCharacterReady: ({ cameraController, engine }) => {
    const annotations: ThreeAnnotationController | null = cameraController;
    const mappedActions: RootAUDescriptor[] = engine.getAUDescriptors();
    annotations?.setMarkersVisible(true);
    // @ts-expect-error Host callbacks must not erase the annotation API's types.
    cameraController?.focusRegion(123);
    void mappedActions;
  },
});
const loadedHost = await pendingHost;
const canonicalHostEngine: Embody = loadedHost.engine;
const hostEngineType: CharacterHost['engine'] = character;
const hostProfile: Partial<Profile> = loadedHost.engine.getProfile();
const hostClips: AnimationClipInfo[] = loadedHost.engine.getAnimationClips();
// @ts-expect-error The host engine is the native API, not an arbitrary method bag.
loadedHost.engine.missingCharacterOperation();
const hostAnnotations: ThreeAnnotationController | null = loadedHost.cameraController;
void [legacyPositiveAU, hostAnnotations, canonicalHostEngine, hostEngineType, hostProfile, hostClips];
const sceneOptions: DefaultCharacterSceneAsyncOptions = {
  type: 'studio', renderer: 'webgpu', signal: new AbortController().signal, lighting: { envMapEnabled: true },
  onDeviceLost: (error: Error) => { console.error(error.message); },
};
const pendingScene: Promise<ReadyDefaultCharacterScene> = createDefaultCharacterSceneAsync(container, sceneOptions);
const preference: CharacterSceneRendererPreference = 'auto';
const automaticScene: Promise<ReadyDefaultCharacterScene> = createDefaultCharacterSceneAsync(container, { renderer: preference });
const defaultScene: Promise<ReadyDefaultCharacterScene> = createDefaultCharacterSceneAsync(container);
const readyScene = await pendingScene;
const backend: CharacterSceneBackend = readyScene.backend;
// @ts-expect-error Auto is a preference, never a resolved backend.
const unresolvedBackend: CharacterSceneBackend = 'auto';
const renderer: CharacterSceneRenderer = readyScene.renderer;
if (readyScene.backend === 'webgpu') {
  const nativeRenderer: WebGPURenderer = readyScene.renderer;
  // @ts-expect-error Native WebGPU is not a WebGL renderer.
  const incorrectRenderer: WebGLRenderer = readyScene.renderer;
} else {
  const glRenderer: WebGLRenderer = readyScene.renderer;
}
new ThreeAnnotationController({
  ...cameraOptions, renderer,
  renderFrame: async (activeRenderer, scene, camera) => { activeRenderer.render(scene, camera); },
  resizeRenderer: (activeRenderer, width, height) => { activeRenderer.setSize(width, height); },
  onRenderError: (error: Error) => { console.error(error.message); },
});
readyScene.resize();
readyScene.dispose();
const synchronousScene: DefaultCharacterScene = createDefaultCharacterScene(container);
synchronousScene.dispose();
// @ts-expect-error Scene construction requires an HTMLElement.
createDefaultCharacterSceneAsync('container');
// @ts-expect-error Cancellation requires an AbortSignal, not a flag.
createDefaultCharacterSceneAsync(container, { signal: true });
// @ts-expect-error The backend choice must be a supported renderer.
createDefaultCharacterSceneAsync(container, { renderer: 'vulkan' });
// @ts-expect-error Native WebGPU creation requires the asynchronous factory.
createDefaultCharacterScene(container, { renderer: 'webgpu' });
// @ts-expect-error Automatic renderer selection also requires the asynchronous factory.
createDefaultCharacterScene(container, { renderer: 'auto' });
// @ts-expect-error Lighting values retain their actual type.
createDefaultCharacterSceneAsync(container, { lighting: { exposure: 'bright' } });
// @ts-expect-error The caller must await readiness before using the renderer.
pendingScene.renderer.render(readyScene.scene, readyScene.camera);
// @ts-expect-error The renderer remains concrete, not an any-typed capability bag.
readyScene.renderer.nonexistentMethod();

// The renamed runtime is typed directly from the generated Rust exports.
const annotationRuntime = new core.AnnotationRuntime('{}');
const annotationSnapshot: string = annotationRuntime.snapshot();
const annotationCamera: Float32Array = annotationRuntime.camera_frame(0, new Float32Array(10));
const annotationIds: Uint32Array = annotationRuntime.tracked_objects();
// @ts-expect-error Annotation time is milliseconds as a number.
annotationRuntime.command('visibility', '{}', '0');
// @ts-expect-error Packed transforms use generated float-array types.
annotationRuntime.observe_transforms([1, 2, 3]);
annotationRuntime.dispose(); annotationRuntime.free();
const lifecycle = new core.AnnotationLifecycle('preview', 1200);
const deadline: number | undefined = lifecycle.deadline();
lifecycle.free();

// Camera geometry is a renderer-neutral public computation, independent of annotations.
import { solveGazeGeometry, mapGazeAnglesToBindingTargets, solveGazeBindingTargets,
  type GazeGeometryInput, type GazeBindingCalibration } from '@lovelace_lol/embody/wasm';
import type { GazeGeometryObservation } from '@lovelace_lol/embody/three';
const geometryInput: GazeGeometryInput = {
  cameraPosition: [0, 0, 5], cameraQuaternion: [0, 0, 0, 1],
  characterWorldQuaternion: [0, 0, 0, 1], eyeOriginWorld: [0, 0, 0],
  verticalFovDegrees: 60, aspect: 1, target: { kind: 'screen', x: 0, y: 0 },
};
const characterBearingDegrees: number = solveGazeGeometry(geometryInput).cameraAnglesDegrees.yaw;
const calibratedBindings: GazeBindingCalibration = {};
const sourceCoordinate: number | undefined = mapGazeAnglesToBindingTargets(calibratedBindings, { headYaw: characterBearingDegrees }).targets.headYaw;
const remainingYaw: number = solveGazeBindingTargets(calibratedBindings, {
  headAnglesDegrees: { yaw: 10, pitch: 0, roll: 0 }, eyeAnglesDegrees: { yaw: 10, pitch: 0 },
  headRollTarget: 0.25,
  headEnabled: true, eyesEnabled: true, headIntensity: 1, eyeIntensity: 1, intensity: 1,
}).residualAnglesDegrees.yaw;
declare const geometryHost: CharacterHost;
const detachGeometry: () => void = geometryHost.subscribeGazeGeometry((event: GazeGeometryObservation) => {
  if (event.available) { const revision: number = event.facts.bindingRevision; void revision; }
});
// @ts-expect-error Geometry targets use a declared coordinate mode, not renderer handles.
solveGazeGeometry({ ...geometryInput, target: { kind: 'mesh', name: 'Head' } });
void sourceCoordinate; void remainingYaw; void detachGeometry;


// The native API and all solver choices are part of the packed consumer surface.
declare const ikCharacter: import('@lovelace_lol/embody/three').Embody;
ikCharacter.setIKGoal({ id: 'hand', bones: ['arm', 'elbow', 'hand'], solver: 'twoBone', target: [1, 1, 0] });
for (const solver of ['twoBone', 'ccd', 'fabrik', 'dls'] as const) ikCharacter.setIKSolver('hand', solver);
const ikState: import('@lovelace_lol/embody/three').IKState = ikCharacter.getIKState();
void ikState;
// @ts-expect-error Solver names are closed.
ikCharacter.setIKSolver('hand', 'unknown');
ikCharacter.releaseIKGoal('hand');
