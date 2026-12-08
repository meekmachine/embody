# Adapter Boundary

Embody's renderer-neutral runtime is Rust/Wasm. A renderer adapter may only:

1. inspect engine objects and serialize stable IDs plus primitive data;
2. convert ClipIR ↔ native clips (`createAnimationClipFromClipIR`,
   `serializeAnimationClips`);
3. apply packed Rust **live** frame writes to engine objects;
4. schedule ClipIR on the host animation mixer (playback/lerp/blend);
5. perform engine-owned resource operations such as loading and disposal;
6. observe the rendered pose once per host render step, after the mixer has
   sampled, and pass primitive data to Rust (the Three character host does this
   for the [continuous hair response](../README.md#hair-motion)). Observation borrows
   the host's render step; an adapter must not start its own loop, interval or
   animation frame request for it.

IK extends the host render boundary with an explicit constraint stage: restore
previous constraint writes, sample native clips, pass the FK snapshot to Rust,
apply solved local rotations, then observe the final pose. Rust's `IkRuntime`
owns accepted goals and numerical solving. Adapters retain only renderer bindings
and temporary capture/restore snapshots; Polymer supplies discrete commands.
See [IK](IK.md). Spatial influence is a constraint blend, not a second clip clock
or Rust animation sampler.

An adapter must not resolve profiles, classify mesh categories, or maintain a
second copy of AU/viseme runtime state. Clip time evaluation, blending, and
lerping belong to the host mixer — not Rust.

The current Three.js adapter and native character API are in `three/`. Embody
owns `AnimationMixer` scheduling and the character render binding. Polymer
provides the application facade and agency intent; LoomLarge does not import
Embody internals.

VRM Animation body interchange follows the same split. Rust owns Mixamo role
mapping, reference/hierarchy validation, rotation basis math, hip-height/unit
conversion and the portable GLB contract. Three inspects explicit references or
skin bind inverses, parses FBX, releases parser resources and materializes native
clips. Playback/blending remain host-owned. No Three sampling loop or alternative
JavaScript retargeting core is introduced. See [the supported contract](ANIMATION_REFERENCE_POSES.md#mixamo-fbx-and-vrm-animation-body-interchange).

`createSceneSceneryRenderer` owns native scenery model parsing, placement wrappers,
background textures, cancellation and resource release. Applications supply a
resolved layout and an abortable authorized byte loader. Scenery asset catalogs,
saved layouts and Persona/Character/Interaction selection precedence remain with
the application. The adapter does not create another renderer, animation clock,
character binding or lighting environment. See the
[scenery lifecycle](SCENE_READINESS.md#scenery-layouts-and-background-ownership).

Annotation adapters additionally capture raw pointer/wheel input, inspect native
bounds/vertex attributes and execute Rust-planned native raycasts. Rust's
`AnnotationRuntime` owns camera integration, regions, target selection, marker
placement/state and packed layout. `AnnotationLifecycle` owns deadlines; a browser
timer only wakes it to emit effects. The adapter keeps native object handles and
promise/callback resources, never an independent annotation state machine. See
[the annotation contract](../README.md#annotation-runtime).
