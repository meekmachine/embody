import { AnimationClip, BoxGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, Texture } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterModelLoadResult } from '../../model';
import type { CharacterSceneRenderer, ReadyDefaultCharacterScene } from '../../scene';
import { createCharacterHost } from '../../characterHost';
import type { CharacterHostPreparation } from '../../characterHost';
import { listPortraitSurfaces } from '../../portraitAppearance';

const acquisition = vi.hoisted(() => ({
  load: vi.fn(), scene: vi.fn(), release: vi.fn(), engines: [] as Array<{
    start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>;
    onReady: ReturnType<typeof vi.fn>; bindModel: ReturnType<typeof vi.fn>; config: unknown;
  }>,
  prepare: vi.fn(), cancelPreparation: undefined as (() => void) | undefined, controllerDisposed: vi.fn(),
  mappings: vi.fn(), regions: vi.fn(), frame: vi.fn(),
}));
vi.mock('@lovelace_lol/embody/wasm', () => ({ initEmbodyCore: async () => ({}) }));
vi.mock('../../model', () => ({
  loadCharacterModel: (...args: unknown[]) => acquisition.load(...args),
  applyCharacterModelTransform: vi.fn(),
  disposeCharacterModel: (scene: Scene | null, model: Group) => { scene?.remove(model); acquisition.release(model); },
}));
vi.mock('../../scene', () => ({ createDefaultCharacterSceneAsync: (...args: unknown[]) => acquisition.scene(...args) }));
vi.mock('../../authoring', () => ({ validateMappings: (...args: unknown[]) => acquisition.mappings(...args) }));
vi.mock('../../character', () => ({
  Embody: class {
    start = vi.fn(); stop = vi.fn(); dispose = vi.fn(); onReady = vi.fn(); bindModel = vi.fn();
    constructor(readonly config: unknown) { acquisition.engines.push(this); }
  },
}));
// These doubles isolate acquisition and disposal. Native mixer behavior is
// covered separately; the lifecycle must also settle without another frame.
vi.mock('../ThreeAnnotationController', () => ({
  ThreeAnnotationController: class {
    setModel = vi.fn(); focusFullBody = acquisition.frame;
    prepareRegionsForReveal = acquisition.regions;
    prepareModelForRender = (...args: unknown[]) => acquisition.prepare(...args);
    dispose() { acquisition.controllerDisposed(); acquisition.cancelPreparation?.(); }
  },
}));

function model(): CharacterModelLoadResult { return { model: new Group(), meshes: [], animations: [], gltf: null }; }
function scene() {
  let leases = 0;
  const state = {
    scene: new Scene(), camera: new PerspectiveCamera(), backend: 'webgl' as const,
    renderer: { domElement: {} } as CharacterSceneRenderer,
    resize: vi.fn(), dispose: vi.fn(async () => {}), setSceneSettings: vi.fn(), lighting: {},
    rendering: {
      releaseSceneResources: vi.fn(async (release: () => void) => { expect(leases).toBe(0); release(); }),
      getSnapshot: () => ({ renderer: state.renderer, backend: state.backend, status: 'ready' }),
      getSettings: () => ({ preference: 'webgl' }),
      setSettings: vi.fn(async () => {}),
      acquireRenderer: vi.fn(() => {
        leases += 1;
        return { renderer: state.renderer, release() { leases -= 1; } };
      }),
      acquireRendererAsync: vi.fn(async () => state.rendering.acquireRenderer()),
    },
  };
  return state;
}
const container = {} as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks(); acquisition.engines.length = 0; acquisition.cancelPreparation = undefined;
  acquisition.prepare.mockResolvedValue(undefined);
  acquisition.frame.mockResolvedValue(undefined);
  acquisition.mappings.mockReturnValue({ corrections: [] });
});

describe('character host acquisition and disposal', () => {
  it('applies portrait finishes to exact slots and restores the imported materials on replacement', async () => {
    const authoredCornea = new MeshStandardMaterial({ name: 'Cornea', map: new Texture(), opacity: 0.25, transparent: true });
    const authoredSkin = new MeshStandardMaterial({ name: 'Skin', roughness: 0.35 });
    const eye = new Mesh(new BoxGeometry(), [authoredSkin, authoredCornea]); eye.name = 'Eye';
    const other = new Mesh(new BoxGeometry(), authoredCornea); other.name = 'Other';
    const loaded = model(); loaded.model.add(eye, other);
    expect(listPortraitSurfaces(loaded.model)).toContainEqual({ meshName: 'Eye', materialName: 'Cornea', materialIndex: 1 });
    acquisition.scene.mockResolvedValueOnce(scene());
    const replacement = model();
    acquisition.load.mockResolvedValueOnce(loaded).mockResolvedValueOnce(replacement);
    const host = await createCharacterHost({ container, character: {
      modelUrl: 'portrait.glb',
      scene: { portraitAppearance: [
        { meshName: 'Eye', materialName: 'Skin', materialIndex: 0, role: 'skin', strength: 0.7 },
        { meshName: 'Eye', materialName: 'Cornea', materialIndex: 1, role: 'cornea', strength: 0.8 },
        { meshName: 'Other', materialName: 'Stale name', materialIndex: 0, role: 'tearLine', strength: 1 },
      ] },
    } });
    const [skin, cornea] = eye.material as MeshPhysicalMaterial[];
    expect(skin).toBeInstanceOf(MeshPhysicalMaterial);
    expect(skin.roughness).toBeGreaterThan(authoredSkin.roughness);
    expect(skin.sheen).toBeGreaterThan(0);
    expect(cornea).toBeInstanceOf(MeshPhysicalMaterial);
    expect(cornea).toMatchObject({ clearcoat: 0.8, transparent: true, opacity: 0.25 });
    expect(cornea.map).toBe(authoredCornea.map);
    expect(other.material).toBe(authoredCornea);
    const dispose = vi.spyOn(cornea, 'dispose');
    const disposeTexture = vi.spyOn(authoredCornea.map!, 'dispose');
    await host.setCharacter({ modelUrl: 'authored.glb' });
    expect(eye.material).toEqual([authoredSkin, authoredCornea]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(disposeTexture).not.toHaveBeenCalled();
    await host.dispose();
  });

  it('invalidates geometry before cleanup and memoizes reentrant observer disposal', async () => {
    acquisition.scene.mockResolvedValueOnce(scene()); acquisition.load.mockResolvedValueOnce(model());
    const host = await createCharacterHost({ container, character: { modelUrl: 'geometry-lifetime.glb' } });
    host.engine.getGazeGeometryFacts = () => ({ cameraPosition: [0, 0, 5], cameraQuaternion: [0, 0, 0, 1],
      characterWorldQuaternion: [0, 0, 0, 1], eyeOriginWorld: [0, 0, 0], characterWorldPosition: [0, 0, 0],
      characterWorldScale: [1, 1, 1], bindingRevision: 1, verticalFovDegrees: 60, aspect: 1 });
    let nested: Promise<void> | undefined;
    host.subscribeGazeGeometry(event => {
      if (!event.available && event.reason === 'disposed') {
        expect(acquisition.engines[0].dispose).not.toHaveBeenCalled();
        nested = host.dispose();
      }
    });
    const disposal = host.dispose(); expect(nested).toBe(disposal); await disposal;
    expect(acquisition.engines[0].dispose).toHaveBeenCalledOnce();
    expect(acquisition.controllerDisposed).toHaveBeenCalledOnce();
  });
  it('uses application asset delivery, prepares authored edits and respects saved camera configuration', async () => {
    const owned = scene(); const loaded = model();
    loaded.animations.push(new AnimationClip('Deferred', 1, []));
    acquisition.scene.mockResolvedValueOnce(owned);
    const delivery = vi.fn(async () => loaded);
    const prepare = vi.fn(({ engine, model: object }: CharacterHostPreparation) => {
      expect(engine).toBe(acquisition.engines[0]);
      expect(object.visible).toBe(false);
      expect(object.userData.embodyCharacterModel).toBe(true);
    });
    const annotationConfig = { characterId: 'custom', regions: [], defaultRegion: 'face', playIntroOnLoad: false };
    const host = await createCharacterHost({
      container, character: { modelUrl: 'authorized.glb', profile: {}, annotationConfig },
      embody: { profileMode: 'profile' }, registerEmbeddedAnimations: false,
      loadModel: delivery, prepareCharacter: prepare,
    });
    try {
      expect(delivery).toHaveBeenCalledWith('authorized.glb', expect.objectContaining({ signal: expect.any(AbortSignal) }));
      expect(acquisition.load).not.toHaveBeenCalled();
      expect(prepare).toHaveBeenCalledOnce();
      expect(acquisition.engines[0].onReady).toHaveBeenCalledWith({ model: loaded.model, meshes: [] });
      expect(acquisition.engines[0].bindModel).toHaveBeenCalledOnce();
      expect(acquisition.regions).toHaveBeenCalledWith(annotationConfig);
      expect(acquisition.frame).not.toHaveBeenCalled();
      expect(host.cameraController).not.toBeNull();
      expect(host.model.visible).toBe(true);
      expect(host.animations).toEqual(loaded.animations);
    } finally { await host.dispose(); }
  });

  it('applies Rust model mapping corrections to the exact profile and annotation input', async () => {
    const owned = scene(); const loaded = model();
    acquisition.scene.mockResolvedValueOnce(owned); acquisition.load.mockResolvedValueOnce(loaded);
    acquisition.mappings.mockReturnValueOnce({ corrections: [{ applied: true }], suggestedConfig: { boneNodes: { HEAD: 'ActualHead' } } });
    const host = await createCharacterHost({ container,
      character: { modelUrl: 'first.glb', profile: { boneNodes: { HEAD: 'old' } }, annotationConfig: { characterId: 'custom', regions: [] } },
      embody: { profileMode: 'profile' },
    });
    try {
      expect(acquisition.engines[0].config).toMatchObject({ profileMode: 'profile', profile: { boneNodes: { HEAD: 'ActualHead' } } });
      expect(acquisition.regions).toHaveBeenCalledWith(expect.objectContaining({ boneNodes: { HEAD: 'ActualHead' } }));
    } finally { await host.dispose(); }
  });

  it('releases a superseded delivered model and publishes only the latest replacement', async () => {
    const owned = scene(); const first = model(); const second = model(); const third = model();
    acquisition.scene.mockResolvedValueOnce(owned); acquisition.load.mockResolvedValueOnce(first);
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb' }, autoFrame: false });
    let deliver!: (value: CharacterModelLoadResult) => void;
    let entered!: () => void;
    const loading = new Promise<void>(resolve => { entered = resolve; });
    acquisition.load.mockImplementationOnce(() => { entered(); return new Promise(resolve => { deliver = resolve; }); });
    acquisition.load.mockResolvedValueOnce(third);
    const obsolete = host.setCharacter({ modelUrl: 'second.glb' });
    const rejection = expect(obsolete).rejects.toMatchObject({ name: 'AbortError' });
    await loading;
    const latest = host.setCharacter({ modelUrl: 'third.glb' });
    deliver(second);
    await rejection;
    await latest;
    expect(host.model).toBe(third.model);
    expect(acquisition.release.mock.calls.map(([value]) => value)).toEqual([second.model, first.model]);
    await host.dispose();
  });

  it('cancels a replacement during authored preparation without revealing it', async () => {
    const owned = scene(); const first = model(); const second = model();
    acquisition.scene.mockResolvedValueOnce(owned); acquisition.load.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    let enter!: () => void; let resume!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const pause = new Promise<void>(resolve => { resume = resolve; });
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb' }, autoFrame: false,
      prepareCharacter: async ({ model: value }) => { if (value === second.model) { enter(); await pause; } },
    });
    const signal = new AbortController();
    const replacing = host.setCharacter({ modelUrl: 'second.glb' }, undefined, signal.signal);
    const rejected = expect(replacing).rejects.toMatchObject({ name: 'AbortError' });
    await entered;
    signal.abort(); resume();
    await rejected;
    expect(host.model).toBe(first.model);
    expect(acquisition.engines[0].dispose).not.toHaveBeenCalled();
    expect(acquisition.release).toHaveBeenCalledWith(second.model);
    await host.dispose();
  });

  it('keeps construction cancellation separate from the returned host lifetime', async () => {
    const owned = scene(); const first = model(); const second = model();
    acquisition.scene.mockResolvedValueOnce(owned); acquisition.load.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const signal = new AbortController();
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb', scene: { cameraFov: 60 } },
      signal: signal.signal, autoFrame: false });
    signal.abort();
    await host.setCharacter({ modelUrl: 'second.glb' });
    expect(host.model).toBe(second.model);
    expect(owned.setSceneSettings).toHaveBeenLastCalledWith({});
    await host.dispose();
  });

  it('releases an acquired model when creation is aborted before scene acquisition', async () => {
    const signal = new AbortController();
    const loaded = model();
    acquisition.load.mockImplementationOnce(async () => { signal.abort(); return loaded; });
    await expect(createCharacterHost({ container, character: { modelUrl: 'first.glb' }, signal: signal.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(acquisition.scene).not.toHaveBeenCalled();
    expect(acquisition.release).toHaveBeenCalledOnce();
    expect(acquisition.release).toHaveBeenCalledWith(loaded.model);
  });

  it('drains borrowed rendering before releasing the model without disposing the external scene', async () => {
    const external = scene(); const loaded = model();
    let release!: () => void;
    let enterDrain!: () => void;
    const draining = new Promise<void>(resolve => { enterDrain = resolve; });
    external.rendering.releaseSceneResources.mockImplementationOnce(callback => new Promise<void>(resolve => {
      release = () => { callback(); resolve(); };
      enterDrain();
    }));
    acquisition.load.mockResolvedValueOnce(loaded);
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb' }, external: external as unknown as ReadyDefaultCharacterScene });
    const disposing = host.dispose();
    await draining;
    expect(acquisition.release).not.toHaveBeenCalled();
    release(); await disposing;
    expect(acquisition.release).toHaveBeenCalledWith(loaded.model);
    expect(external.dispose).not.toHaveBeenCalled();
    expect(host.dispose()).toBe(disposing);
  });

  it('cancels a replacement waiting for a frame before awaiting its disposal', async () => {
    const owned = scene(); const first = model(); const second = model();
    acquisition.scene.mockResolvedValueOnce(owned);
    acquisition.load.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb' }, autoFrame: false });
    let entered!: () => void;
    const preparing = new Promise<void>(resolve => { entered = resolve; });
    acquisition.prepare.mockImplementationOnce(() => new Promise<void>((_, reject) => {
      acquisition.cancelPreparation = () => reject(new Error('preparation cancelled'));
      entered();
    }));
    const replacement = host.setCharacter({ modelUrl: 'second.glb' });
    const rejected = expect(replacement).rejects.toThrow('preparation cancelled');
    await preparing;
    await host.dispose();
    await rejected;
    expect(acquisition.controllerDisposed).toHaveBeenCalledOnce();
    expect(acquisition.release.mock.calls.map(([value]) => value)).toEqual([second.model, first.model]);
    expect(acquisition.engines.every(engine => engine.dispose.mock.calls.length === 1)).toBe(true);
    expect(owned.dispose).toHaveBeenCalledOnce();
  });

  it.each(['cancel', 'dispose'] as const)('releases a renderer lease granted after replacement %s', async action => {
    const owned = scene(), first = model(), second = model();
    acquisition.scene.mockResolvedValueOnce(owned);
    acquisition.load.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const host = await createCharacterHost({ container, character: { modelUrl: 'first.glb' }, autoFrame: false });
    let entered!: () => void, resume!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { resume = resolve; });
    owned.rendering.acquireRendererAsync.mockImplementationOnce(async () => {
      entered(); await gate;
      return owned.rendering.acquireRenderer();
    });
    const cancellation = new AbortController();
    const replacement = host.setCharacter({ modelUrl: 'second.glb' }, undefined, cancellation.signal);
    const rejected = expect(replacement).rejects.toMatchObject({ name: 'AbortError' });
    await waiting;
    let disposal: Promise<void> | undefined;
    if (action === 'cancel') cancellation.abort(); else disposal = host.dispose();
    resume(); await rejected;
    // The fixture's releaseSceneResources asserts that no lease remains held.
    expect(acquisition.release).toHaveBeenCalledWith(second.model);
    expect(host.model).toBe(first.model);
    await (disposal ?? host.dispose());
  });
});


describe('character host palette background', () => {
  function coloredModel(color: string) {
    const value = model();
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color }));
    value.model.add(mesh);
    return { value, release() { mesh.geometry.dispose(); mesh.material.dispose(); } };
  }

  it('colors the mount for the selected character, switches palettes and restores host styling on disposal', async () => {
    const first = coloredModel('#cd765c'); const second = coloredModel('#26969c');
    const mount = { style: { background: 'original' } } as unknown as HTMLElement;
    acquisition.scene.mockResolvedValueOnce(scene());
    acquisition.load.mockResolvedValueOnce(first.value).mockResolvedValueOnce(second.value);
    const host = await createCharacterHost({ container: mount, character: { modelUrl: 'palette-coral.glb' } });
    try {
      const coralBackground = mount.style.background;
      expect(coralBackground).toContain('radial-gradient');
      await host.setCharacter({ modelUrl: 'palette-teal.glb' });
      expect(mount.style.background).toContain('radial-gradient');
      expect(mount.style.background).not.toBe(coralBackground);
      const tealBackground = mount.style.background;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(mount.style.background).toBe(tealBackground);
    } finally { await host.dispose(); first.release(); second.release(); }
    expect(mount.style.background).toBe('original');
    // Deferred texture extraction must not repaint a disposed host.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mount.style.background).toBe('original');
  });

  it('does not repaint after disposal while texture extraction is pending', async () => {
    const loaded = coloredModel('#cd765c');
    const mount = { style: { background: 'original' } } as unknown as HTMLElement;
    acquisition.scene.mockResolvedValueOnce(scene()); acquisition.load.mockResolvedValueOnce(loaded.value);
    const host = await createCharacterHost({ container: mount, character: { modelUrl: 'dispose-palette.glb' } });
    await host.dispose();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mount.style.background).toBe('original');
    loaded.release();
  });

  it.each([{ background: '#123456' }, { background: null }, { type: 'void' as const }])(
    'preserves explicit scene appearance %j', async settings => {
      const loaded = coloredModel('#cd765c');
      const mount = { style: { background: 'original' } } as unknown as HTMLElement;
      acquisition.scene.mockResolvedValueOnce(scene()); acquisition.load.mockResolvedValueOnce(loaded.value);
      const host = await createCharacterHost({ container: mount, character: { modelUrl: 'explicit.glb', scene: settings } });
      try { expect(mount.style.background).toBe('original'); }
      finally { await host.dispose(); loaded.release(); }
    },
  );
});
