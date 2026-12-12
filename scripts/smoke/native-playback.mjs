import assert from 'node:assert/strict';
import { AnimationClip, AnimationMixer, Bone, BufferGeometry, Group, Mesh, MeshBasicMaterial, NumberKeyframeTrack, Object3D, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import { initEmbodyCore } from '../../dist/wasm.js';
import { renderScenePlayback, ThreeModelInspector, ThreeNativePlaybackConnector } from '../../dist/three.js';
import { createPlaybackTimer } from '../test/helpers/render-playback.mjs';

const wasm = await initEmbodyCore();
const model = new Group();
const target = new Object3D();
target.name = 'Target';
const face = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
face.name = 'Face';
face.morphTargetDictionary = { Smile: 0 };
face.morphTargetInfluences = [0];
const head = new Bone();
head.name = 'Head';
model.add(target, face, head);
const mixer = new AnimationMixer(model);
const inspection = new ThreeModelInspector().inspectModel(model);
const releases = [];
const connector = new ThreeNativePlaybackConnector(new wasm.NativePlaybackSession(), { model, inspection, mixer, onRelease: (handle) => releases.push(handle) });
connector.rebind(model.uuid, 'profile');
const timer = createPlaybackTimer();
let timestamp = 0;
const step = (seconds) => { timestamp += seconds * 1000; timer.update(timestamp); renderScenePlayback(model, timer); };
const close = (a, b) => assert(Math.abs(a - b) < 1e-5, `${a} != ${b}`);
const events = [];
connector.subscribe((event) => events.push(event));
const clip = new AnimationClip('move', 1, [
  new VectorKeyframeTrack('Target.position', [0, 0.5, 0.5, 1], [0, 0, 0, 0.5, 0, 0, 0.5, 0, 0, 1, 0, 0]),
]);

try {
  const first = connector.playNativeClip(clip, { finalPose: 'hold' });
  step(0.25); close(target.position.x, 0.25);
  connector.control(first, { type: 'pause' });
  step(1); close(target.position.x, 0.25);
  connector.control(first, { type: 'seek', seconds: 0.5 });
  step(0); close(target.position.x, 0.5);
  connector.control(first, { type: 'setSpeed', speed: 2 });
  connector.control(first, { type: 'resume' });
  connector.setRendering(false);
  step(10); close(target.position.x, 0.5);
  assert.equal(events.length, 0, 'a suspended render host cannot finish an animation');
  connector.setRendering(true);
  step(0.25); close(target.position.x, 1);
  assert.deepEqual(events.map((event) => event.type), ['completed']);
  const edited = clip.clone();
  for (let i = 0; i < edited.tracks[0].values.length; i += 3) edited.tracks[0].values[i] *= 0.5;
  const heldAction = connector.getAction(first);
  connector.replaceClip(first, edited);
  step(0); close(target.position.x, 0.5);
  assert.equal(connector.getAction(first), heldAction, 'editing strength retains native action and loop progress');
  connector.replaceClip(first, new AnimationClip('resampled', 1, [new VectorKeyframeTrack('Target.position', [0, 1], [0, 0, 0, 0.75, 0, 0])]));
  step(0); close(target.position.x, 0.75);
  assert.equal(connector.getAction(first), heldAction, 'resampling an authored easing curve retains native playback identity');
  connector.control(first, { type: 'stop' });
  assert.equal(events.length, 1, 'releasing a held pose does not settle it twice');
  assert.deepEqual(releases, [first], 'held resource release retires owner bookkeeping without another terminal event');

  // Two requests may deliberately share the same clip and target. Each owns a
  // distinct native action and participates in native weight normalization.
  const left = connector.playNativeClip(clip, { weight: 0.5, loop: { mode: 'repeat' } });
  const right = connector.playNativeClip(clip, { weight: 0.5, startSeconds: 0.5, loop: { mode: 'repeat' } });
  assert.notEqual(connector.getAction(left), connector.getAction(right));
  step(0); close(target.position.x, 0.25);
  const replacement = connector.playNativeClip(clip, { replace: left, loop: { mode: 'repeat', count: 2 } });
  assert.throws(() => connector.control(left, { type: 'stop' }), /stale/);
  assert(connector.getAction(right));
  connector.control(right, { type: 'stop' });
  step(1); assert(connector.getAction(replacement));
  step(1); assert.equal(connector.getAction(replacement), undefined);
  assert.equal(events.filter((event) => event.handle === replacement && event.type === 'completed').length, 1);

  const fading = connector.playNativeClip(clip, { loop: { mode: 'repeat' } });
  connector.fadeOut(fading, 0.25);
  step(0.125); assert(connector.getAction(fading));
  connector.control(fading, { type: 'pause' });
  const pausedFadeWeight = connector.getAction(fading).getEffectiveWeight();
  step(1); close(connector.getAction(fading).getEffectiveWeight(), pausedFadeWeight);
  connector.control(fading, { type: 'resume' });
  step(0.0625); close(connector.getAction(fading).getEffectiveWeight(), pausedFadeWeight / 2);
  step(0.0625); assert.equal(connector.getAction(fading), undefined);

  const pausedStop = connector.playNativeClip(clip, { loop: { mode: 'repeat' } });
  step(0.25);
  connector.control(pausedStop, { type: 'pause' });
  assert.throws(() => connector.fadeOut(pausedStop, -1), /nonnegative/, 'paused releases still validate the requested duration');
  assert(connector.getAction(pausedStop), 'invalid fade retains the paused request');
  connector.fadeOut(pausedStop, 0.12);
  assert.equal(connector.getAction(pausedStop), undefined, 'explicitly paused fade-out releases without a future frame or resume');
  assert.equal(events.filter(event => event.handle === pausedStop && event.type === 'cancelled').length, 1);
  assert.equal(releases.filter(handle => handle === pausedStop).length, 1);

  const heldFade = connector.playNativeClip(clip, { finalPose: 'hold' });
  step(1);
  assert.equal(connector.getAction(heldFade).paused, true, 'native completion clamps the held action');
  connector.fadeOut(heldFade, 0.5);
  step(0.125); close(connector.getAction(heldFade).getEffectiveWeight(), 0.75);
  connector.setRendering(false);
  step(2); close(connector.getAction(heldFade).getEffectiveWeight(), 0.75);
  connector.setRendering(true);
  step(0.125); close(connector.getAction(heldFade).getEffectiveWeight(), 0.5);
  step(0.25); assert.equal(connector.getAction(heldFade), undefined, 'completed holds still fade and release after render suspension');
  const rebound = connector.playNativeClip(clip);
  connector.rebind(model.uuid, 'next-profile');
  assert.equal(connector.getAction(rebound), undefined);
  assert.throws(() => connector.control(rebound, { type: 'seek', seconds: 0.5 }), /stale/);
  const zero = clip.clone(); zero.duration = 0;
  const immediate = connector.playNativeClip(zero, { finalPose: 'hold' });
  step(0.001);
  assert.equal(events.filter((event) => event.handle === immediate).length, 1);
  connector.control(immediate, { type: 'stop' });
  const empty = connector.playNativeClip(new AnimationClip('unmapped', 0.5, []));
  step(0.25);
  assert.equal(events.filter((event) => event.handle === empty).length, 0);
  step(0.25);
  assert.deepEqual(events.filter((event) => event.handle === empty).map((event) => event.type), ['completed']);

  const concreteClip = (name, destination, valueType, value) => ({
    name, durationSeconds: 1, channels: [{ id: 1, kind: 'face' }],
    tracks: [{ id: 1, channelId: 1, target: destination, valueType, times: [0, 1], values: [...value, ...value] }],
  });
  const [morphId, morphBinding] = [...inspection.morphBindings].find(([, binding]) => binding.mesh === face && binding.index === 0);
  const meshId = [...inspection.meshBindings].find(([, mesh]) => mesh === face)[0];
  const namedMorph = new AnimationClip('named-morph', 1, [
    new NumberKeyframeTrack('Face.morphTargetInfluences[Smile]', [0, 1], [0, 0.4]),
  ]);
  const numericMorph = new AnimationClip('numeric-morph', 1, [
    new NumberKeyframeTrack('Face.morphTargetInfluences[0]', [0, 1], [0.8, 0.8]),
  ]);
  const namedMorphHandle = connector.playNativeClip(namedMorph, { startSeconds: 0.5, loop: { mode: 'repeat' } });
  const numericMorphHandle = connector.playNativeClip(numericMorph, { loop: { mode: 'repeat' } });
  step(0); close(face.morphTargetInfluences[0], 0.5);
  const compiledMorph = connector.play(concreteClip('compiled-morph', { kind: 'morphTarget', meshId, morphTargetId: morphId }, 'scalar', [1]), { loop: { mode: 'repeat' } });
  step(0); close(face.morphTargetInfluences[0], 2 / 3);
  const namedAction = connector.getAction(namedMorphHandle);
  assert.equal(namedAction.getClip().tracks[0].name, `${morphBinding.mesh.uuid}.morphTargetInfluences[0]`);
  assert.equal(namedMorph.tracks[0].name, 'Face.morphTargetInfluences[Smile]', 'normalization never mutates the source name');
  const editedMorph = numericMorph.clone();
  editedMorph.tracks[0].values.set([0, 0.8]);
  connector.replaceClip(namedMorphHandle, editedMorph);
  assert.equal(connector.getAction(namedMorphHandle), namedAction, 'a numeric alias edits the existing named action');
  close(namedAction.time, 0.5);
  step(0); close(face.morphTargetInfluences[0], 2.2 / 3);
  assert.deepEqual(Array.from(namedMorph.tracks[0].values), Array.from(new Float32Array([0, 0.4])));
  assert.equal(editedMorph.tracks[0].name, 'Face.morphTargetInfluences[0]');
  for (const handle of [namedMorphHandle, numericMorphHandle, compiledMorph]) connector.control(handle, { type: 'stop' });

  const objectId = [...inspection.objectBindings].find(([, object]) => object === target)[0];
  const boneId = [...inspection.boneBindings].find(([, bone]) => bone === head)[0];
  const nativeTransforms = new AnimationClip('named-transforms', 1, [
    new VectorKeyframeTrack('Target.position', [0, 1], [2, 0, 0, 2, 0, 0]),
    new QuaternionKeyframeTrack('Head.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
  const transforms = connector.playNativeClip(nativeTransforms, { loop: { mode: 'repeat' } });
  const position = connector.play(concreteClip('compiled-position', { kind: 'objectTransform', objectId, property: 'position' }, 'vec3', [8, 0, 0]), { loop: { mode: 'repeat' } });
  const rotation = connector.play(concreteClip('compiled-rotation', { kind: 'boneTransform', boneId, property: 'rotation' }, 'quat', [0, 0, Math.SQRT1_2, Math.SQRT1_2]), { loop: { mode: 'repeat' } });
  step(0); close(target.position.x, 5); close(head.quaternion.z, Math.sin(Math.PI / 8));
  assert.deepEqual(nativeTransforms.tracks.map((track) => track.name), ['Target.position', 'Head.quaternion']);
  for (const handle of [transforms, position, rotation]) connector.control(handle, { type: 'stop' });
} finally {
  connector.dispose();
  connector.dispose();
  timer.dispose();
  face.geometry.dispose();
  face.material.dispose();
}
assert.equal(mixer.stats.actions.inUse, 0);
assert.equal(mixer.stats.actions.total, 0, 'replacement and disposal release owned native actions');

function replacementFixture(onRelease) {
  const root = new Group(), object = new Object3D();
  object.name = 'Target'; root.add(object);
  const nativeMixer = new AnimationMixer(root), notifications = [];
  const session = new wasm.NativePlaybackSession();
  const playback = new ThreeNativePlaybackConnector(session, {
    model: root, mixer: nativeMixer, inspection: new ThreeModelInspector().inspectModel(root), onRelease,
  });
  playback.rebind(root.uuid, 'replacement-errors');
  playback.subscribe(event => notifications.push(event));
  return { playback, nativeMixer, notifications, session };
}

// Owner cleanup may synchronously issue another native command. Its release
// batch must already be retired, and its terminal notification remains one-shot.
{
  const order = [];
  const f = replacementFixture(handle => {
    order.push(['release', handle]);
    f.playback.setTimeScale(1);
  });
  f.playback.subscribe(event => order.push([event.type, event.handle]));
  try {
    const predecessor = f.playback.playNativeClip(clip, { finalPose: 'hold' });
    const replacement = f.playback.playNativeClip(clip, { replace: predecessor });
    assert.deepEqual(order, [['release', predecessor], ['cancelled', predecessor]]);
    f.playback.control(replacement, { type: 'stop' });
    assert.deepEqual(order.slice(2), [['release', replacement], ['cancelled', replacement]]);
    assert.equal(f.nativeMixer.stats.actions.total, 0);
  } finally { f.playback.dispose(); }
}

// Rebind commits the new native binding before cleanup hooks can request work.
{
  const nextRoot = new Group(), nextTarget = new Object3D();
  nextTarget.name = 'Target'; nextRoot.add(nextTarget);
  const nextMixer = new AnimationMixer(nextRoot);
  let requestAfterRebind = true, admitted;
  const f = replacementFixture(() => {
    if (!requestAfterRebind) return;
    requestAfterRebind = false;
    admitted = f.playback.playNativeClip(clip, { finalPose: 'hold' });
    assert.equal(f.playback.getAction(admitted).getRoot(), nextRoot);
  });
  try {
    const predecessor = f.playback.playNativeClip(clip);
    f.playback.rebind(nextRoot.uuid, 'next-profile', {
      model: nextRoot, mixer: nextMixer, inspection: new ThreeModelInspector().inspectModel(nextRoot),
    });
    assert.equal(f.playback.getAction(predecessor), undefined);
    assert.equal(f.playback.getAction(admitted).getRoot(), nextRoot);
    assert.equal(f.notifications.filter(event => event.handle === predecessor).length, 1);
    assert.equal(f.nativeMixer.stats.actions.total, 0);
  } finally { f.playback.dispose(); }
  assert.equal(nextMixer.stats.actions.total, 0);
}

// A release callback can dispose the replacement and reenter dispose again.
// No newly admitted action or Wasm session may be left behind or freed twice.
{
  const released = [];
  const f = replacementFixture(handle => {
    released.push(handle);
    f.playback.dispose();
    assert.throws(() => f.playback.playNativeClip(clip), /disposed/);
  });
  const free = f.session.free;
  let frees = 0;
  f.session.free = function () { frees++; return free.call(this); };
  try {
    const predecessor = f.playback.playNativeClip(clip);
    const replacement = f.playback.playNativeClip(clip, { replace: predecessor });
    assert.deepEqual(released, [predecessor, replacement]);
    assert.equal(f.playback.getAction(replacement), undefined);
    assert.equal(f.nativeMixer.stats.actions.total, 0);
    assert.equal(frees, 1);
    f.playback.dispose();
    assert.equal(frees, 1);
  } finally { f.playback.dispose(); }
}

// Activation errors keep the existing failure contract: cleanup both incoming
// and outgoing resources, report the failed request, and never orphan an action.
{
  const { playback, nativeMixer, notifications } = replacementFixture();
  const predecessor = playback.playNativeClip(clip, { finalPose: 'hold' });
  const allocate = nativeMixer.clipAction;
  nativeMixer.clipAction = function (...args) {
    const action = allocate.apply(this, args);
    action.play = () => { throw new Error('simulated native activation failure'); };
    return action;
  };
  try {
    assert.throws(() => playback.playNativeClip(clip, { replace: predecessor }), /simulated native activation failure/);
    assert.equal(playback.getAction(predecessor), undefined);
    assert.equal(notifications.filter(event => event.handle === predecessor && event.type === 'cancelled').length, 1);
    const failure = notifications.find(event => event.type === 'error');
    assert.match(failure?.message ?? '', /simulated native activation failure/);
    assert.equal(playback.getAction(failure.handle), undefined);
    assert.equal(nativeMixer.stats.actions.total, 0);
  } finally { nativeMixer.clipAction = allocate; playback.dispose(); }
}

// If release must be retried, the successful activation is before the cursor:
// retrying cleanup must neither allocate nor start the incoming action again.
{
  const { playback, nativeMixer, notifications } = replacementFixture();
  const predecessor = playback.playNativeClip(clip, { finalPose: 'hold' });
  const outgoing = playback.getAction(predecessor), stop = outgoing.stop;
  let failRelease = true, activations = 0;
  outgoing.stop = function () {
    if (failRelease) { failRelease = false; throw new Error('simulated native release failure'); }
    return stop.call(this);
  };
  const allocate = nativeMixer.clipAction;
  nativeMixer.clipAction = function (...args) {
    const action = allocate.apply(this, args), play = action.play;
    action.play = function () { activations++; return play.call(this); };
    return action;
  };
  try {
    assert.throws(() => playback.playNativeClip(clip, { replace: predecessor }), /simulated native release failure/);
    assert.equal(activations, 1);
    assert.equal(notifications.length, 0, 'cleanup failure defers terminal callbacks');
    playback.setTimeScale(1); // The next owning operation retries pending cleanup.
    assert.equal(activations, 1);
    assert.equal(playback.getAction(predecessor), undefined);
    assert.equal(notifications.filter(event => event.handle === predecessor && event.type === 'cancelled').length, 1);
    assert.equal(nativeMixer.stats.actions.inUse, 1);
  } finally { nativeMixer.clipAction = allocate; playback.dispose(); }
  assert.equal(nativeMixer.stats.actions.total, 0);
}

// Retried cleanup can itself dispose the connector. The waiting operation must
// recheck ownership rather than proceed against the session that callback freed.
{
  const f = replacementFixture(() => f.playback.dispose());
  const predecessor = f.playback.playNativeClip(clip), outgoing = f.playback.getAction(predecessor);
  const stop = outgoing.stop;
  let failRelease = true;
  outgoing.stop = function () {
    if (failRelease) { failRelease = false; throw new Error('retry before owner disposal'); }
    return stop.call(this);
  };
  try {
    assert.throws(() => f.playback.playNativeClip(clip, { replace: predecessor }), /retry before owner disposal/);
    assert.throws(() => f.playback.setTimeScale(2), /disposed/);
    assert.equal(f.nativeMixer.timeScale, 1);
    assert.equal(f.nativeMixer.stats.actions.total, 0);
  } finally { f.playback.dispose(); }
}

// Successful releases stay recorded across a later failure in the same batch,
// so retry publishes each owner hook and cancellation once, after all cleanup.
{
  const released = [], f = replacementFixture(handle => released.push(handle));
  const first = f.playback.playNativeClip(clip), second = f.playback.playNativeClip(clip);
  const outgoing = f.playback.getAction(second), stop = outgoing.stop;
  let failRelease = true;
  outgoing.stop = function () {
    if (failRelease) { failRelease = false; throw new Error('second release needs retry'); }
    return stop.call(this);
  };
  try {
    assert.throws(() => f.playback.dispose(), /second release needs retry/);
    assert.equal(f.playback.getAction(first), undefined);
    assert(f.playback.getAction(second));
    assert.deepEqual(released, []);
    assert.deepEqual(f.notifications, []);
    f.playback.dispose();
    assert.deepEqual(released, [first, second]);
    assert.deepEqual(f.notifications.map(event => [event.type, event.handle]), [['cancelled', first], ['cancelled', second]]);
    assert.equal(f.nativeMixer.stats.actions.total, 0);
  } finally { f.playback.dispose(); }
}

// Post-mix physics shares the renderer clock and cannot prevent another
// character's sample or native completion when its own input fails.
{
  const scene = new Group(), frameTimer = createPlaybackTimer();
  const entries = [], order = [], observations = [], failures = [];
  let disposeSibling = false, rejectFirst = false;
  for (let index = 0; index < 2; index++) {
    const root = new Group(), object = new Object3D();
    object.name = 'Moving'; root.add(object); scene.add(root);
    const nativeMixer = new AnimationMixer(root), update = nativeMixer.update.bind(nativeMixer);
    nativeMixer.update = delta => { order.push(`mix-${index}`); return update(delta); };
    const playback = new ThreeNativePlaybackConnector(new wasm.NativePlaybackSession(), {
      model: root, mixer: nativeMixer, inspection: new ThreeModelInspector().inspectModel(root),
      onError: error => failures.push(error),
      afterSample: elapsed => {
        order.push(`sample-${index}`);
        observations.push({ index, elapsed, positions: entries.map(entry => entry.object.position.x) });
        if (index === 0 && disposeSibling) entries[1].playback.dispose();
        if (index === 0 && rejectFirst) throw new Error('invalid simulated hair input');
      },
    });
    playback.rebind(root.uuid, 'post-mix');
    playback.subscribe(event => order.push(`${event.type}-${index}`));
    entries.push({ object, playback, nativeMixer });
  }
  const move = new AnimationClip('observed-motion', 1, [new VectorKeyframeTrack('Moving.position', [0, 1], [0, 0, 0, 1, 0, 0])]);
  try {
    for (const entry of entries) entry.playback.playNativeClip(move);
    renderScenePlayback(scene, frameTimer.update(250));
    assert.deepEqual(order, ['mix-0', 'mix-1', 'sample-0', 'sample-1']);
    for (const sample of observations) {
      close(sample.elapsed, 0.25);
      sample.positions.forEach(value => close(value, 0.25));
    }
    order.length = 0; observations.length = 0; rejectFirst = true;
    renderScenePlayback(scene, frameTimer.update(1100));
    assert.deepEqual(order, ['mix-0', 'mix-1', 'sample-0', 'sample-1', 'completed-0', 'completed-1']);
    await Promise.resolve();
    assert.equal(failures.length, 1);
    assert.match(failures[0].message, /invalid simulated hair input/);
    for (const entry of entries) assert.equal(entry.nativeMixer.stats.actions.inUse, 0, 'sample failure does not prevent native release');

    order.length = 0; observations.length = 0; rejectFirst = false;
    entries[0].playback.setTimeScale(-2);
    renderScenePlayback(scene, frameTimer.update(1200));
    close(observations[0].elapsed, 0.2);
    close(observations[1].elapsed, 0.1);

    order.length = 0; observations.length = 0; disposeSibling = true;
    renderScenePlayback(scene, frameTimer.update(1300));
    assert.deepEqual(order, ['mix-0', 'mix-1', 'sample-0'], 'a disposed binding in the frame snapshot cannot call its freed owner');
    order.length = 0;
    entries[0].playback.setRendering(false);
    renderScenePlayback(scene, frameTimer.update(1400));
    assert.deepEqual(order, [], 'suspended bindings have neither a second clock nor a response callback');
  } finally {
    for (const entry of entries) entry.playback.dispose();
    frameTimer.dispose();
  }
}
