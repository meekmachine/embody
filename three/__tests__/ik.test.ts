import { AnimationClip, Bone, Group, QuaternionKeyframeTrack, Timer, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { Embody } from '../character';
import { renderScenePlayback } from '../playbackRendering';
import type { IKSolver } from '../ik';

function fixture() {
  const model = new Group(); const root = new Bone(); const mid = new Bone(); const tip = new Bone();
  root.name = 'Root'; mid.name = 'Elbow'; tip.name = 'Hand'; mid.position.x = 1; tip.position.x = 1;
  root.add(mid); mid.add(tip); model.add(root);
  const engine = new Embody({ profileMode: 'profile', profile: {} });
  engine.onReady({ model });
  return { model, root, mid, tip, engine };
}
const solvers: IKSolver[] = ['twoBone', 'ccd', 'fabrik', 'dls'];
it.each(solvers)('%s reaches a model-space target and releases to the original FK pose', solver => {
  const { engine, root, tip } = fixture();
  try {
    engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver, target: [1, 1, 0], maxIterations: 64 });
    expect(tip.getWorldPosition(new Vector3()).distanceTo(new Vector3(1, 1, 0))).toBeLessThan(0.002);
    engine.releaseIKGoal('hand'); expect(root.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    expect(tip.getWorldPosition(new Vector3()).toArray()).toEqual([2, 0, 0]);
  } finally { engine.dispose(); }
});
it('switches algorithms without replacing the accepted target, and rejects invalid replacements atomically', () => {
  const { engine } = fixture();
  try {
    engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver: 'twoBone', target: [1, 1, 0] });
    for (const solver of solvers) { engine.setIKSolver('hand', solver); expect(engine.getIKState().goals[0]).toMatchObject({ solver, target: [1, 1, 0] }); }
    expect(() => engine.setIKGoal({ id: 'hand', bones: ['Missing', 'Elbow', 'Hand'], solver: 'ccd', target: [1, 0, 0] })).toThrow();
    expect(engine.getIKState().goals[0].target).toEqual([1, 1, 0]);
    expect(() => engine.setIKSolver('hand', 'unknown' as IKSolver)).toThrow();
    expect(() => engine.setIKGoal({ id: 'other', bones: ['Root', 'Elbow', 'Hand'], solver: 'ccd', target: [0, 1, 0] })).toThrow(/overlap/i);
  } finally { engine.dispose(); }
});
it('restores native baselines before sampling and before action original-state capture', () => {
  const { model, root, engine } = fixture(); const timer = new Timer();
  try {
    engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver: 'twoBone', target: [1, 1, 0] });
    engine.registerAnimationClips([new AnimationClip('FK', 1, [new QuaternionKeyframeTrack('Root.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])])]);
    const handle = engine.playAnimation('FK');
    for (let i = 0; i < 4; i++) { timer.update(i * 16); renderScenePlayback(model, timer); }
    engine.releaseIKGoal('hand'); handle.stop();
    expect(root.quaternion.toArray()).toEqual([0, 0, 0, 1]);
    engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver: 'ccd', target: [1, 1, 0] });
    engine.setProfile({}); expect(engine.getIKState().goals).toEqual([]);
  } finally { engine.dispose(); timer.dispose(); }
});
it('requires finite targets and uniform scale, and excludes scene placement from solving', () => {
  const { model, mid, tip, engine } = fixture();
  try {
    model.position.set(10, 0, 0); model.rotation.y = Math.PI / 2;
    engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver: 'twoBone', target: [1, 1, 0] });
    expect(model.worldToLocal(tip.getWorldPosition(new Vector3())).distanceTo(new Vector3(1, 1, 0))).toBeLessThan(0.002);
    expect(() => engine.setIKGoal({ id: 'hand', bones: ['Root', 'Elbow', 'Hand'], solver: 'ccd', target: [NaN, 0, 0] })).toThrow();
    mid.scale.set(1, 2, 1);
    expect(() => engine.setIKSolver('hand', 'dls')).toThrow(/scale/i);
  } finally { engine.dispose(); }
});

it('rejects two-bone switching on a longer chain without discarding the accepted iterative goal', () => {
  const { model, engine } = fixture();
  const end = new Bone(); end.name = 'End'; end.position.x = 1;
  model.getObjectByName('Hand')!.add(end);
  engine.extendReferencePose();
  try {
    engine.setIKGoal({ id: 'chain', bones: ['Root', 'Elbow', 'Hand', 'End'], solver: 'ccd', target: [1.5, 1.5, 0] });
    expect(() => engine.setIKSolver('chain', 'twoBone')).toThrow(/exactly three/);
    expect(engine.getIKState().goals[0].solver).toBe('ccd');
    expect(engine.readAUState().unreadable).toContain('ik/chain');
    engine.clearIKGoals();
    expect(engine.readAUState().unreadable).not.toContain('ik/chain');
  } finally { engine.dispose(); }
});
