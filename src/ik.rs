//! Renderer-neutral, bounded positional IK. Host playback supplies the evaluated FK pose.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use wasm_bindgen::prelude::*;

type Vec3 = [f64; 3];
type Quat = [f64; 4];
const IDENTITY: Quat = [0., 0., 0., 1.];
fn one() -> f64 {
    1.
}
fn tolerance() -> f64 {
    0.001
}
fn iterations() -> usize {
    24
}
fn damping() -> f64 {
    0.1
}
fn orientation_tolerance() -> f64 {
    0.01
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Solver {
    TwoBone,
    Ccd,
    Fabrik,
    Dls,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Node {
    parent: Option<usize>,
    position: Vec3,
    rotation: Quat,
    scale: f64,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pose {
    nodes: Vec<Node>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Limit {
    node: usize,
    reference: Quat,
    min: Vec3,
    max: Vec3,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Goal {
    id: String,
    chain: Vec<usize>,
    solver: Solver,
    target: Vec3,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pole: Option<Vec3>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    orientation: Option<Quat>,
    #[serde(default = "one")]
    weight: f64,
    #[serde(default = "tolerance")]
    tolerance: f64,
    #[serde(default = "iterations")]
    max_iterations: usize,
    #[serde(default = "damping")]
    damping: f64,
    #[serde(default = "orientation_tolerance")]
    orientation_tolerance: f64,
    #[serde(default)]
    limits: Vec<Limit>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    id: String,
    solver: Solver,
    position_error: f64,
    orientation_error_radians: Option<f64>,
    reached: bool,
    iterations: usize,
}
#[derive(Serialize)]
struct Write {
    node: usize,
    rotation: Quat,
}
#[derive(Serialize)]
struct Frame {
    writes: Vec<Write>,
    reports: Vec<Report>,
}
#[derive(Clone, Copy)]
struct World {
    p: Vec3,
    q: Quat,
    s: f64,
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: Vec3, s: f64) -> Vec3 {
    a.map(|v| v * s)
}
fn dot(a: Vec3, b: Vec3) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn length(a: Vec3) -> f64 {
    dot(a, a).sqrt()
}
fn unit(a: Vec3) -> Vec3 {
    let n = length(a);
    if n > 1e-12 {
        scale(a, 1. / n)
    } else {
        [1., 0., 0.]
    }
}
fn inverse(q: Quat) -> Quat {
    [-q[0], -q[1], -q[2], q[3]]
}
fn normalize(q: Quat) -> Quat {
    let n = q.iter().map(|v| v * v).sum::<f64>().sqrt();
    q.map(|v| v / n)
}
fn mul(a: Quat, b: Quat) -> Quat {
    normalize([
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ])
}
fn rotate(q: Quat, v: Vec3) -> Vec3 {
    let t = scale(cross([q[0], q[1], q[2]], v), 2.);
    add(v, add(scale(t, q[3]), cross([q[0], q[1], q[2]], t)))
}
fn axis_angle(axis: Vec3, angle: f64) -> Quat {
    let a = scale(unit(axis), (angle / 2.).sin());
    [a[0], a[1], a[2], (angle / 2.).cos()]
}
fn perpendicular(v: Vec3) -> Vec3 {
    unit(cross(
        v,
        if v[0].abs() < 0.8 {
            [1., 0., 0.]
        } else {
            [0., 1., 0.]
        },
    ))
}
fn from_to(a: Vec3, b: Vec3) -> Quat {
    let a = unit(a);
    let b = unit(b);
    let d = dot(a, b).clamp(-1., 1.);
    if d < -0.999999 {
        return axis_angle(perpendicular(a), std::f64::consts::PI);
    }
    let c = cross(a, b);
    normalize([c[0], c[1], c[2], 1. + d])
}
fn blend(a: Quat, mut b: Quat, t: f64) -> Quat {
    let mut d = a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    if d < 0. {
        b = b.map(|v| -v);
        d = -d;
    }
    if d > 0.9995 {
        return normalize(std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t));
    }
    let angle = d.clamp(-1., 1.).acos();
    let s = angle.sin();
    std::array::from_fn(|i| (a[i] * ((1. - t) * angle).sin() + b[i] * (t * angle).sin()) / s)
}
fn euler(q: Quat) -> Vec3 {
    let [x, y, z, w] = q;
    let m13 = 2. * (x * z + w * y);
    if m13.abs() < 0.9999999 {
        [
            (-2. * (y * z - w * x)).atan2(1. - 2. * (x * x + y * y)),
            m13.clamp(-1., 1.).asin(),
            (-2. * (x * y - w * z)).atan2(1. - 2. * (y * y + z * z)),
        ]
    } else {
        [
            (2. * (y * z + w * x)).atan2(1. - 2. * (x * x + z * z)),
            m13.clamp(-1., 1.).asin(),
            0.,
        ]
    }
}
fn from_euler(v: Vec3) -> Quat {
    mul(
        mul(
            axis_angle([1., 0., 0.], v[0]),
            axis_angle([0., 1., 0.], v[1]),
        ),
        axis_angle([0., 0., 1.], v[2]),
    )
}
fn constrain(pose: &mut Pose, g: &Goal, node: usize) {
    if let Some(l) = g.limits.iter().find(|l| l.node == node) {
        let v = euler(mul(inverse(l.reference), pose.nodes[node].rotation));
        pose.nodes[node].rotation = mul(
            l.reference,
            from_euler(std::array::from_fn(|i| v[i].clamp(l.min[i], l.max[i]))),
        );
    }
}
fn worlds(pose: &Pose) -> Vec<World> {
    let mut out: Vec<World> = Vec::with_capacity(pose.nodes.len());
    for n in &pose.nodes {
        let parent = n.parent.map(|p| out[p]).unwrap_or(World {
            p: [0.; 3],
            q: IDENTITY,
            s: 1.,
        });
        out.push(World {
            p: add(parent.p, rotate(parent.q, scale(n.position, parent.s))),
            q: mul(parent.q, n.rotation),
            s: parent.s * n.scale,
        });
    }
    out
}
fn set_world_rotation(pose: &mut Pose, g: &Goal, node: usize, q: Quat) {
    let w = worlds(pose);
    let parent = pose.nodes[node].parent.map(|p| w[p].q).unwrap_or(IDENTITY);
    pose.nodes[node].rotation = mul(inverse(parent), q);
    constrain(pose, g, node);
}
fn aim(pose: &mut Pose, g: &Goal, node: usize, child: usize, target: Vec3) {
    let w = worlds(pose);
    let a = sub(w[child].p, w[node].p);
    let b = sub(target, w[node].p);
    if length(a) > 1e-10 && length(b) > 1e-10 {
        set_world_rotation(pose, g, node, mul(from_to(a, b), w[node].q));
    }
}
fn finite(a: &[f64]) -> bool {
    a.iter().all(|v| v.is_finite() && v.abs() <= 1e8)
}
fn valid_quaternion(q: Quat) -> bool {
    finite(&q) && (q.iter().map(|v| v * v).sum::<f64>() - 1.).abs() < 1e-4
}
fn validate_pose(pose: &Pose) -> Result<(), String> {
    if pose.nodes.is_empty() || pose.nodes.len() > 512 {
        return Err("IK pose requires 1..512 hierarchy nodes".into());
    }
    for (i, n) in pose.nodes.iter().enumerate() {
        if n.parent.is_some_and(|p| p >= i)
            || !finite(&n.position)
            || !valid_quaternion(n.rotation)
            || !n.scale.is_finite()
            || !(1e-8..=1e8).contains(&n.scale)
        {
            return Err(format!("Invalid IK node {i}: require parent-first hierarchy, finite transforms and positive uniform scale"));
        }
    }
    let w = worlds(pose);
    if w.iter()
        .any(|n| !finite(&n.p) || !n.s.is_finite() || n.s > 1e12)
    {
        return Err("IK hierarchy transform overflow".into());
    }
    Ok(())
}
fn validate_goal(g: &Goal, pose: &Pose) -> Result<(), String> {
    if g.id.trim().is_empty()
        || g.id.len() > 128
        || !(3..=32).contains(&g.chain.len())
        || (g.solver == Solver::TwoBone && g.chain.len() != 3)
    {
        return Err(
            "IK requires a nonempty id and 3..32 chain nodes; twoBone requires exactly three"
                .into(),
        );
    }
    if !finite(&g.target)
        || g.pole.is_some_and(|v| !finite(&v))
        || g.orientation.is_some_and(|q| !valid_quaternion(q))
        || !g.weight.is_finite()
        || !(0. ..=1.).contains(&g.weight)
        || !g.tolerance.is_finite()
        || !(1e-8..=1.).contains(&g.tolerance)
        || !(1..=64).contains(&g.max_iterations)
        || !g.damping.is_finite()
        || !(1e-4..=10.).contains(&g.damping)
        || !g.orientation_tolerance.is_finite()
        || !(1e-8..=std::f64::consts::PI).contains(&g.orientation_tolerance)
    {
        return Err("Invalid IK target, weight, tolerance, iterations or damping".into());
    }
    let mut seen = BTreeSet::new();
    let w = worlds(pose);
    for (i, &node) in g.chain.iter().enumerate() {
        if node >= pose.nodes.len() || !seen.insert(node) {
            return Err("IK chain contains missing or duplicate nodes".into());
        }
        if i > 0
            && (pose.nodes[node].parent != Some(g.chain[i - 1])
                || length(sub(w[node].p, w[g.chain[i - 1]].p)) < 1e-8)
        {
            return Err("IK chain requires consecutive parents and nonzero segment lengths".into());
        }
    }
    let mut limited = BTreeSet::new();
    for l in &g.limits {
        if !seen.contains(&l.node)
            || !limited.insert(l.node)
            || !valid_quaternion(l.reference)
            || !finite(&l.min)
            || !finite(&l.max)
            || (0..3).any(|i| {
                l.min[i] > l.max[i]
                    || l.min[i] < -std::f64::consts::PI
                    || l.max[i] > std::f64::consts::PI
            })
        {
            return Err("IK joint limits require unique chain nodes and XYZ radians within [-pi, pi] relative to a unit reference quaternion".into());
        }
    }
    Ok(())
}
/// Law-of-cosines solve with a pole-selected bend plane and no segment stretch.
fn analytic(pose: &mut Pose, g: &Goal) -> usize {
    let [root, mid, tip] = [g.chain[0], g.chain[1], g.chain[2]];
    let w = worlds(pose);
    let a = length(sub(w[mid].p, w[root].p));
    let b = length(sub(w[tip].p, w[mid].p));
    let delta = sub(g.target, w[root].p);
    let dir = if length(delta) > 1e-10 {
        unit(delta)
    } else {
        unit(sub(w[tip].p, w[root].p))
    };
    let d = length(delta).clamp((a - b).abs().max(1e-9), a + b);
    let along = (a * a - b * b + d * d) / (2. * d);
    let height = (a * a - along * along).max(0.).sqrt();
    let hint = sub(g.pole.unwrap_or(w[mid].p), w[root].p);
    let bend = sub(hint, scale(dir, dot(hint, dir)));
    let bend = if length(bend) > 1e-8 {
        unit(bend)
    } else {
        perpendicular(dir)
    };
    let elbow = add(w[root].p, add(scale(dir, along), scale(bend, height)));
    let end = add(w[root].p, scale(dir, d));
    aim(pose, g, root, mid, elbow);
    aim(pose, g, mid, tip, end);
    1
}
/// Rotate each ancestor toward the effector target, working tip-to-root.
fn ccd(pose: &mut Pose, g: &Goal) -> usize {
    let tip = *g.chain.last().unwrap();
    for iteration in 0..g.max_iterations {
        if length(sub(worlds(pose)[tip].p, g.target)) <= g.tolerance {
            return iteration;
        }
        for &joint in g.chain[..g.chain.len() - 1].iter().rev() {
            aim(pose, g, joint, tip, g.target);
        }
    }
    g.max_iterations
}
/// Backward/forward positional passes followed by constrained local-rotation reconstruction.
fn fabrik(pose: &mut Pose, g: &Goal) -> usize {
    let w = worlds(pose);
    let mut p: Vec<Vec3> = g.chain.iter().map(|i| w[*i].p).collect();
    let root = p[0];
    let end = p.len() - 1;
    let lengths: Vec<f64> = p.windows(2).map(|s| length(sub(s[1], s[0]))).collect();
    let mut count = 0;
    if length(sub(g.target, root)) >= lengths.iter().sum::<f64>() {
        let dir = unit(sub(g.target, root));
        for i in 0..end {
            p[i + 1] = add(p[i], scale(dir, lengths[i]));
        }
    } else {
        for iteration in 0..g.max_iterations {
            count = iteration + 1;
            p[end] = g.target;
            for i in (0..end).rev() {
                p[i] = add(p[i + 1], scale(unit(sub(p[i], p[i + 1])), lengths[i]));
            }
            p[0] = root;
            for i in 0..end {
                p[i + 1] = add(p[i], scale(unit(sub(p[i + 1], p[i])), lengths[i]));
            }
            if length(sub(p[end], g.target)) <= g.tolerance {
                break;
            }
        }
    }
    for i in 0..end {
        aim(pose, g, g.chain[i], g.chain[i + 1], p[i + 1]);
    }
    count
}
fn solve3(mut a: [[f64; 3]; 3], mut b: Vec3) -> Vec3 {
    for i in 0..3 {
        let pivot = (i..3)
            .max_by(|x, y| a[*x][i].abs().total_cmp(&a[*y][i].abs()))
            .unwrap();
        a.swap(i, pivot);
        b.swap(i, pivot);
        let d = a[i][i];
        if d.abs() < 1e-18 {
            return [0.; 3];
        }
        for j in i..3 {
            a[i][j] /= d;
        }
        b[i] /= d;
        let pivot_row = a[i];
        let pivot_value = b[i];
        for k in 0..3 {
            if k != i {
                let f = a[k][i];
                for j in i..3 {
                    a[k][j] -= f * pivot_row[j];
                }
                b[k] -= f * pivot_value;
            }
        }
    }
    b
}
/// Positional Jacobian step: delta = J^T (J J^T + damping^2 I)^-1 error.
fn dls(pose: &mut Pose, g: &Goal) -> usize {
    let tip = *g.chain.last().unwrap();
    for iteration in 0..g.max_iterations {
        let w = worlds(pose);
        let error = sub(g.target, w[tip].p);
        if length(error) <= g.tolerance {
            return iteration;
        }
        let mut columns = Vec::new();
        for &joint in &g.chain[..g.chain.len() - 1] {
            for axis in [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]] {
                columns.push(cross(rotate(w[joint].q, axis), sub(w[tip].p, w[joint].p)));
            }
        }
        let mut normal = [[0.; 3]; 3];
        for i in 0..3 {
            for j in 0..3 {
                normal[i][j] = columns.iter().map(|v| v[i] * v[j]).sum::<f64>();
            }
            normal[i][i] += g.damping * g.damping;
        }
        let v = solve3(normal, error);
        for (i, &joint) in g.chain[..g.chain.len() - 1].iter().enumerate() {
            let step = std::array::from_fn(|axis| dot(columns[i * 3 + axis], v).clamp(-0.25, 0.25));
            pose.nodes[joint].rotation = mul(pose.nodes[joint].rotation, from_euler(step));
            constrain(pose, g, joint);
        }
    }
    g.max_iterations
}
fn solve(pose: &Pose, goals: &BTreeMap<String, Goal>) -> Frame {
    let mut solved = pose.clone();
    let mut reports = Vec::new();
    let mut writes = BTreeSet::new();
    for g in goals.values() {
        if g.weight == 0. {
            continue;
        }
        let used = match g.solver {
            Solver::TwoBone => analytic(&mut solved, g),
            Solver::Ccd => ccd(&mut solved, g),
            Solver::Fabrik => fabrik(&mut solved, g),
            Solver::Dls => dls(&mut solved, g),
        };
        let tip = *g.chain.last().unwrap();
        if let Some(q) = g.orientation {
            set_world_rotation(&mut solved, g, tip, q);
        }
        for &joint in &g.chain {
            solved.nodes[joint].rotation = blend(
                pose.nodes[joint].rotation,
                solved.nodes[joint].rotation,
                g.weight,
            );
            constrain(&mut solved, g, joint);
            writes.insert(joint);
        }
        let error = length(sub(worlds(&solved)[tip].p, g.target));
        let orientation_error = g.orientation.map(|target| {
            let q = worlds(&solved)[tip].q;
            2. * q
                .iter()
                .zip(target)
                .map(|(x, y)| x * y)
                .sum::<f64>()
                .abs()
                .clamp(0., 1.)
                .acos()
        });
        reports.push(Report {
            id: g.id.clone(),
            solver: g.solver,
            position_error: error,
            orientation_error_radians: orientation_error,
            reached: error <= g.tolerance
                && orientation_error.map_or(true, |e| e <= g.orientation_tolerance),
            iterations: used,
        });
    }
    Frame {
        writes: writes
            .into_iter()
            .map(|node| Write {
                node,
                rotation: solved.nodes[node].rotation,
            })
            .collect(),
        reports,
    }
}
fn read_pose(json: &str) -> Result<Pose, String> {
    if json.len() > 1024 * 1024 {
        return Err("IK pose exceeds 1 MiB".into());
    }
    let pose: Pose = serde_json::from_str(json).map_err(|e| format!("Invalid IK pose: {e}"))?;
    validate_pose(&pose)?;
    Ok(pose)
}
fn error(e: String) -> JsError {
    JsError::new(&e)
}

/// Owns accepted goals. The adapter supplies primitive FK frames; no clock or renderer objects.
#[wasm_bindgen]
pub struct IkRuntime {
    goals: BTreeMap<String, Goal>,
}
#[wasm_bindgen]
impl IkRuntime {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            goals: BTreeMap::new(),
        }
    }
    pub fn set_goal(&mut self, goal_json: &str, pose_json: &str) -> Result<(), JsError> {
        let pose = read_pose(pose_json).map_err(error)?;
        if goal_json.len() > 65536 {
            return Err(error("IK goal exceeds 64 KiB".into()));
        }
        let goal: Goal =
            serde_json::from_str(goal_json).map_err(|e| error(format!("Invalid IK goal: {e}")))?;
        validate_goal(&goal, &pose).map_err(error)?;
        if self.goals.len() >= 8 && !self.goals.contains_key(&goal.id) {
            return Err(error("At most eight IK goals can be active".into()));
        }
        // Shared joints or ancestor chains would otherwise be order-dependent.
        for old in self.goals.values().filter(|old| old.id != goal.id) {
            validate_goal(old, &pose).map_err(error)?;
            let mut affected = BTreeSet::new();
            for &node in &old.chain {
                let mut n = Some(node);
                while let Some(i) = n {
                    affected.insert(i);
                    n = pose.nodes[i].parent;
                }
            }
            if goal.chain.iter().any(|n| old.chain.contains(n))
                || goal.chain[..goal.chain.len() - 1]
                    .iter()
                    .any(|n| affected.contains(n))
                || old.chain[..old.chain.len() - 1].iter().any(|n| {
                    let mut p = Some(goal.chain[0]);
                    while let Some(i) = p {
                        if i == *n {
                            return true;
                        }
                        p = pose.nodes[i].parent;
                    }
                    false
                })
            {
                return Err(error(format!("IK goal {} overlaps {}", goal.id, old.id)));
            }
        }
        self.goals.insert(goal.id.clone(), goal);
        Ok(())
    }
    pub fn set_solver(
        &mut self,
        id: &str,
        solver_json: &str,
        pose_json: &str,
    ) -> Result<(), JsError> {
        let mut goal = self
            .goals
            .get(id)
            .ok_or_else(|| error(format!("Unknown IK goal {id}")))?
            .clone();
        goal.solver = serde_json::from_str(solver_json)
            .map_err(|e| error(format!("Invalid IK solver: {e}")))?;
        self.set_goal(
            &serde_json::to_string(&goal).map_err(|e| error(e.to_string()))?,
            pose_json,
        )
    }
    pub fn release_goal(&mut self, id: &str) {
        self.goals.remove(id);
    }
    pub fn clear(&mut self) {
        self.goals.clear();
    }
    pub fn has_goals(&self) -> bool {
        !self.goals.is_empty()
    }
    pub fn goals_json(&self) -> String {
        serde_json::to_string(&self.goals.values().collect::<Vec<_>>()).unwrap()
    }
    pub fn solve_frame(&self, pose_json: &str) -> Result<String, JsError> {
        let pose = read_pose(pose_json).map_err(error)?;
        for g in self.goals.values() {
            validate_goal(g, &pose).map_err(error)?;
        }
        serde_json::to_string(&solve(&pose, &self.goals)).map_err(|e| error(e.to_string()))
    }
}

#[cfg(test)]
mod tests;
