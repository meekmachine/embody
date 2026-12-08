import { Quaternion, Vector3 } from 'three';
import type { Object3D } from 'three';
import { requireInitializedEmbodyCore } from '@lovelace_lol/embody/wasm';
import type { ThreeModelInspection } from './index';

export type IKSolver = 'twoBone' | 'ccd' | 'fabrik' | 'dls';
export type IKVector3 = [number, number, number];
export type IKQuaternion = [number, number, number, number];
export type IKJointLimit = {
  bone: string;
  /** Local reference quaternion; min/max are XYZ Euler offsets in radians. */
  reference: IKQuaternion;
  min: IKVector3;
  max: IKVector3;
};
export type IKGoal = {
  id: string;
  /** Consecutive parent-to-child bones, including the end effector. */
  bones: string[];
  solver: IKSolver;
  /** Target and optional orientation/pole are in model coordinates and model units. */
  target: IKVector3;
  pole?: IKVector3;
  orientation?: IKQuaternion;
  weight?: number;
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
  orientationTolerance?: number;
  limits?: IKJointLimit[];
};
export type IKReport = { id: string; solver: IKSolver; positionError: number; orientationErrorRadians: number | null; reached: boolean; iterations: number };
export type IKState = { goals: IKGoal[]; reports: IKReport[]; error?: string };
export type IKHumanoidChain = {
  id: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';
  label: string;
  available: boolean;
  bones: string[];
  target?: IKVector3;
  pole?: IKVector3;
  reason?: string;
};
type CoreGoal = Omit<IKGoal, 'bones' | 'limits'> & { chain: number[]; limits: Array<Omit<IKJointLimit, 'bone'> & { node: number }> };
type PoseWrite = { node: number; rotation: IKQuaternion };

/** Renderer bindings and borrowed FK snapshots only. Rust owns goals, validation and solving. */
export class ThreeIKController {
  private readonly core = new (requireInitializedEmbodyCore().IkRuntime)();
  private readonly objects: Object3D[];
  private readonly indices: Map<Object3D, number>;
  private readonly base = new Map<Object3D, { original: Quaternion; applied: Quaternion }>();
  private reports: IKReport[] = [];
  private error?: string;

  constructor(private readonly model: Object3D, private readonly inspection: ThreeModelInspection, private readonly profile: unknown) {
    const needed = new Set<Object3D>([model]);
    for (const bone of inspection.boneBindings.values()) {
      for (let node: Object3D | null = bone; node && node !== model; node = node.parent) needed.add(node);
    }
    this.objects = [];
    model.traverse(node => { if (needed.has(node)) this.objects.push(node); });
    this.indices = new Map(this.objects.map((node, index) => [node, index]));
  }
  private bone(name: string): Object3D {
    const matches = [...this.inspection.boneBindings.values()].filter(bone => bone.name === name);
    if (matches.length !== 1) throw new Error(`IK bone ${name} must resolve uniquely.`);
    return matches[0];
  }
  private pose(): string {
    return JSON.stringify({ nodes: this.objects.map(node => {
      if (node === this.model) return { parent: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: 1 };
      if (!node.matrixAutoUpdate) throw new Error(`IK requires automatic local TRS matrices on ${node.name}.`);
      const [x, y, z] = node.scale.toArray();
      if (Math.abs(x - y) > 1e-6 * Math.abs(x) || Math.abs(x - z) > 1e-6 * Math.abs(x)) throw new Error(`IK requires uniform scale on ${node.name}.`);
      return { parent: this.indices.get(node.parent!), position: node.position.toArray(), rotation: node.quaternion.toArray(), scale: x };
    }) });
  }
  /** Restore only this controller's writes before sampling/capturing native playback. */
  restore(): void {
    for (const [bone, snapshot] of this.base) {
      // A later external authoring write supersedes our last correction.
      if (bone.quaternion.equals(snapshot.applied)) bone.quaternion.copy(snapshot.original);
    }
    if (this.base.size) this.model.updateMatrixWorld(true);
    this.base.clear();
  }
  setGoal(goal: IKGoal): void {
    this.restore();
    try {
      const { bones, limits, ...settings } = goal;
      const descriptor = { ...settings, chain: bones.map(name => this.indices.get(this.bone(name))!),
        limits: (limits ?? []).map(({ bone, ...limit }) => ({ ...limit, node: this.indices.get(this.bone(bone))! })) };
      this.core.set_goal(JSON.stringify(descriptor), this.pose());
    } finally { this.sample(); }
  }
  setSolver(id: string, solver: IKSolver): void {
    this.restore();
    try { this.core.set_solver(id, JSON.stringify(solver), this.pose()); }
    finally { this.sample(); }
  }
  releaseGoal(id: string): void { this.restore(); this.core.release_goal(id); this.sample(); }
  clear(): void { this.restore(); this.core.clear(); this.reports = []; this.error = undefined; }
  sample(): void {
    this.restore();
    if (!this.core.has_goals()) { this.reports = []; this.error = undefined; return; }
    try {
      const frame = JSON.parse(this.core.solve_frame(this.pose())) as { writes: PoseWrite[]; reports: IKReport[] };
      for (const write of frame.writes) {
        const bone = this.objects[write.node];
        const original = bone.quaternion.clone();
        bone.quaternion.fromArray(write.rotation);
        this.base.set(bone, { original, applied: bone.quaternion.clone() });
      }
      this.model.updateMatrixWorld(true);
      this.reports = frame.reports; this.error = undefined;
    } catch (error) {
      this.restore(); this.reports = [];
      this.error = error instanceof Error ? error.message : String(error);
    }
  }
  state(): IKState {
    const goals = (JSON.parse(this.core.goals_json()) as CoreGoal[]).map(({ chain, limits, ...goal }) => ({ ...goal,
      bones: chain.map(index => this.objects[index].name),
      limits: limits.map(({ node, ...limit }) => ({ ...limit, bone: this.objects[node].name })),
    }));
    return { goals, reports: this.reports.map(report => ({ ...report })), ...(this.error ? { error: this.error } : {}) };
  }
  humanoidChains(): IKHumanoidChain[] {
    const resolution = JSON.parse(requireInitializedEmbodyCore().validate_humanoid_characterization(
      JSON.stringify(this.profile), JSON.stringify(this.inspection.descriptor),
    )) as { roles: Record<string, { boneName: string }> };
    const definitions = [
      ['leftArm', 'Left arm', 'leftUpperArm', 'leftLowerArm', 'leftHand'],
      ['rightArm', 'Right arm', 'rightUpperArm', 'rightLowerArm', 'rightHand'],
      ['leftLeg', 'Left leg', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot'],
      ['rightLeg', 'Right leg', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'],
    ] as const;
    this.model.updateWorldMatrix(true, true);
    return definitions.map(([id, label, ...roles]) => {
      try {
        const joints = roles.map(role => {
          const binding = resolution.roles[role];
          if (!binding) throw new Error(`Map humanoid role ${role} in Model → Bones.`);
          return this.bone(binding.boneName);
        });
        if (new Set(joints).size !== 3) throw new Error('IK limb roles must resolve to three distinct bones.');
        const chain: Object3D[] = [joints[0]];
        for (let i = 1; i < joints.length; i++) {
          const path: Object3D[] = []; let node: Object3D | null = joints[i];
          while (node && node !== joints[i - 1]) { path.unshift(node); node = node.parent; }
          if (!node || path.some(node => !(node as Object3D & { isBone?: boolean }).isBone)) throw new Error('Chain must contain consecutive bone parents.');
          chain.push(...path);
        }
        const localPoint = (node: Object3D) => this.model.worldToLocal(node.getWorldPosition(new Vector3())).toArray() as IKVector3;
        return { id, label, available: true, bones: chain.map(node => node.name), target: localPoint(joints[2]), pole: localPoint(joints[1]) };
      } catch (error) { return { id, label, available: false, bones: [], reason: error instanceof Error ? error.message : String(error) }; }
    });
  }
  dispose(): void { this.clear(); this.core.free(); }
}
