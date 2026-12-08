# Switchable inverse kinematics

Embody adds model-space position constraints to the current animated skeleton.
The native character exposes four independent numerical algorithms: `twoBone`,
`ccd`, `fabrik` and `dls`. Rust owns accepted goals, validation and numerical
computation. Three samples existing clips, supplies the evaluated FK pose and
applies the resulting local rotations. Polymer schedules discrete goal commands;
LoomLarge's Body panel authors session goals and chooses the solver.

## Native API

After `initEmbodyCore()` and `character.onReady({ model })`:

```ts
const arm = character.getIKChains().find(chain => chain.id === 'leftArm');
if (!arm?.available || !arm.target) throw new Error(arm?.reason ?? 'Map the left arm first');
character.setIKGoal({
  id: 'reach', bones: arm.bones, solver: 'twoBone',
  target: [0.4, 1.2, 0.2], pole: arm.pole, weight: 1,
});
character.setIKSolver('reach', 'ccd');
character.setIKSolver('reach', 'fabrik');
character.setIKSolver('reach', 'dls');
const { goals, reports, error } = character.getIKState();
character.releaseIKGoal('reach');
```

`supportsIK()` reports API availability. `getIKChains()` resolves arm/leg roles
through the effective humanoid characterization and actual loaded bones; it
reports missing or ambiguous mappings without guessing raw bone names. Custom
`IKGoal.bones` arrays use unique exact names and consecutive bone parents. Include
intermediate bones explicitly. `twoBone` requires exactly three nodes; the other
solvers accept 3..32. Goal replacement and solver switching validate completely
before replacing the accepted source. Rejected changes preserve that source.

All positions, including bend hints, use model-local coordinates and model units.
The model container's scene placement is excluded. No T-pose is required by IK;
this does not relax the separate VRMA import reference requirements. Every
inspected ancestor beneath the model container must have positive uniform local
scale and automatically updated local TRS matrices. The pose is bounded
to 512 hierarchy nodes. At most eight goals can be active. Overlapping chains
and ancestor/descendant constraints reject; coordinated full-body optimization
is not implemented.

Common options:

| Field | Meaning |
| --- | --- |
| `target` | End-effector bone origin position in model coordinates. |
| `orientation` | Optional model-space unit quaternion XYZW applied through the tip joint. It does not distribute wrist twist across the chain. |
| `pole` | Optional model-space bend hint used by `twoBone`. Other algorithms retain their own starting-pose preference. |
| `weight` | 0..1, default 1. Spherical blend from evaluated FK local rotations to solved rotations; zero produces no writes. Explicit joint limits apply after blending for nonzero weights. |
| `tolerance` | Position tolerance in model units, default 0.001; allowed 1e-8..1. |
| `orientationTolerance` | Orientation tolerance in radians, default 0.01; allowed 1e-8..pi. |
| `maxIterations` | 1..64, default 24. Bounds iterative work; two-bone uses a direct solution. |
| `damping` | DLS damping in model-distance units, default 0.1; allowed 1e-4..10. |
| `limits` | Optional `{ bone, reference, min, max }` entries. `reference` is a local unit quaternion; `min`/`max` are XYZ Euler offsets in radians within [-pi, pi]. These are authored mathematical limits, not inferred anatomical bounds. |

Reports describe the final weighted, constrained pose: `positionError`, optional
`orientationErrorRadians` (null when absent), `reached`, solver and iterations.
An unreachable or iteration-limited target returns residual error and
`reached: false`; it never stretches the bones or silently substitutes another
solver. FABRIK solves segment positions then reconstructs local rotations; limits
can increase its final residual. DLS solves positional Jacobian updates with
positive damping; optional end orientation uses the tip joint just as in the
other algorithms. Straight or constrained starting poses can remain unresolved.
A bend hint selects the two-bone bending plane; degeneracy has a deterministic
fallback. No algorithm promises collision avoidance, dynamic balance, foot-contact
detection, ground queries, twist-bone distribution or automatic muscle morphs.

## Render and lifecycle contract

The existing host render step restores the controller's previous writes, samples
all native mixers, solves constraints, then runs final-pose observers such as
hair response. Original local rotations are also restored before native playback
operations capture their baselines, and constraints are reapplied afterward.
There is no second timer, animation loop, clip sampler or Polymer pose solver.
FK snapshots are temporary renderer bindings, not another semantic state store.

Model/profile rebinding and disposal clear goals and restore their original
objects. Releasing one goal preserves other independent goals and underlying
clip playback. External writes that supersede a last IK quaternion are retained.
Zero influence leaves FK unchanged. IK remains a spatial constraint when a clip
is paused; it has no independent playhead. Runtime frame errors leave the FK
pose intact and appear in `getIKState().error`.

IK does not change live AU values or synthesize AU curves. `readAUState()` lists
active nonzero goals as `ik/<id>` in `unreadable`; `getIKState()` is their separate
diagnostic surface. Mapped morphs continue following their authored AU sources.

## Polymer and LoomLarge

Applications should call Animation's `setIKGoal`, `setIKSolver` and
`releaseIKGoal`. Named methods use the UI owner group and accept an optional
request ID. Generic Animation input supports the same command names with
`sourceAgency`. The scheduler checks ownership before mutating a goal, emits
correlated acceptance/error events and releases its owned goals on disposal.
Acceptance is not a claim that a target is reachable. UI Stop All releases its
own IK goals; Pause/Resume retain spatial goals while controlling clips.

Toolbox → Body → Inverse kinematics selects an arm/leg, edits XYZ target and
two-bone bend hint, sets influence and applies a goal. Switching an active solver
keeps the accepted target and other settings. Reach status is read explicitly,
without frame polling. Changing the limb, character, mapping revision or editor
owner releases the old preview. Goals are session-only and are not saved to
Character/Mapping/Persona records. All three linked packages must be adopted
before the UI capability becomes available.

Rust numerical tests, native adapter lifecycle tests, Polymer ownership tests
and UI command tests are source for CI. Real-asset and performance acceptance
remain separate; no runtime or visual results are claimed by this document.
