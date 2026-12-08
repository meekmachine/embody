use super::*;
fn pose() -> Pose {
    Pose {
        nodes: vec![
            Node {
                parent: None,
                position: [0.; 3],
                rotation: IDENTITY,
                scale: 1.,
            },
            Node {
                parent: Some(0),
                position: [1., 0., 0.],
                rotation: IDENTITY,
                scale: 1.,
            },
            Node {
                parent: Some(1),
                position: [1., 0., 0.],
                rotation: IDENTITY,
                scale: 1.,
            },
        ],
    }
}
fn goal(solver: Solver) -> Goal {
    Goal {
        id: "hand".into(),
        chain: vec![0, 1, 2],
        solver,
        target: [1., 1., 0.],
        pole: Some([0., 1., 0.]),
        orientation: None,
        weight: 1.,
        tolerance: 0.001,
        max_iterations: 64,
        damping: 0.1,
        orientation_tolerance: 0.01,
        limits: vec![],
    }
}
fn apply(p: &Pose, frame: &Frame) -> Pose {
    let mut p = p.clone();
    for w in &frame.writes {
        p.nodes[w.node].rotation = w.rotation;
    }
    p
}
#[test]
fn all_four_reach_a_target_without_changing_lengths_or_input() {
    for solver in [Solver::TwoBone, Solver::Ccd, Solver::Fabrik, Solver::Dls] {
        let p = pose();
        let g = goal(solver);
        let frame = solve(&p, &BTreeMap::from([(g.id.clone(), g)]));
        let output = apply(&p, &frame);
        let w = worlds(&output);
        assert!(length(sub(w[2].p, [1., 1., 0.])) < 0.002, "{solver:?}");
        assert!((length(sub(w[1].p, w[0].p)) - 1.).abs() < 1e-8);
        assert!((length(sub(w[2].p, w[1].p)) - 1.).abs() < 1e-8);
        assert_eq!(p.nodes[0].rotation, IDENTITY);
        assert!(frame.reports[0].reached);
    }
}
#[test]
fn unreachable_targets_remain_finite_and_report_residual() {
    for solver in [Solver::TwoBone, Solver::Ccd, Solver::Fabrik, Solver::Dls] {
        let mut g = goal(solver);
        g.target = [20., 20., 0.];
        let p = pose();
        let frame = solve(&p, &BTreeMap::from([(g.id.clone(), g)]));
        assert!(!frame.reports[0].reached);
        assert!(frame.reports[0].position_error > 20.);
        for w in frame.writes {
            assert!(valid_quaternion(w.rotation));
        }
    }
}
#[test]
fn limits_weight_and_orientation_are_shared_by_every_solver() {
    for solver in [Solver::TwoBone, Solver::Ccd, Solver::Fabrik, Solver::Dls] {
        let p = pose();
        let mut g = goal(solver);
        g.weight = 0.;
        assert!(solve(&p, &BTreeMap::from([(g.id.clone(), g.clone())]))
            .writes
            .is_empty());
        g.weight = 1.;
        g.orientation = Some(axis_angle([0., 1., 0.], 0.5));
        let out = apply(&p, &solve(&p, &BTreeMap::from([(g.id.clone(), g.clone())])));
        assert!(
            dot(
                rotate(worlds(&out)[2].q, [0., 0., 1.]),
                rotate(g.orientation.unwrap(), [0., 0., 1.])
            ) > 0.99999
        );
        g.limits = vec![
            Limit {
                node: 0,
                reference: IDENTITY,
                min: [0.; 3],
                max: [0.; 3],
            },
            Limit {
                node: 1,
                reference: IDENTITY,
                min: [0.; 3],
                max: [0.; 3],
            },
        ];
        let frame = solve(&p, &BTreeMap::from([(g.id.clone(), g)]));
        assert!(!frame.reports[0].reached);
        let out = apply(&p, &frame);
        assert_eq!(out.nodes[0].rotation, IDENTITY);
        assert_eq!(out.nodes[1].rotation, IDENTITY);
    }
}
#[test]
fn analytic_pole_selects_the_bend_plane() {
    let mut g = goal(Solver::TwoBone);
    g.target = [1., 0., 0.];
    g.pole = Some([0., 0., 1.]);
    let p = pose();
    let result = apply(&p, &solve(&p, &BTreeMap::from([(g.id.clone(), g)])));
    assert!(worlds(&result)[1].p[2] > 0.8);
}
#[test]
fn invalid_inputs_and_unsupported_chains_reject() {
    let mut p = pose();
    p.nodes[1].parent = Some(2);
    assert!(validate_pose(&p).is_err());
    let p = pose();
    let mut g = goal(Solver::Ccd);
    g.target[0] = f64::NAN;
    assert!(validate_goal(&g, &p).is_err());
    g = goal(Solver::TwoBone);
    g.chain = vec![0, 2, 1];
    assert!(validate_goal(&g, &p).is_err());
    let mut p = pose();
    p.nodes[1].position = [0.; 3];
    assert!(validate_goal(&goal(Solver::Dls), &p).is_err());
    let mut g = goal(Solver::Fabrik);
    g.max_iterations = 65;
    assert!(validate_goal(&g, &pose()).is_err());
}
#[test]
fn iterative_solvers_support_longer_chains_and_rotated_roots() {
    for solver in [Solver::Ccd, Solver::Fabrik, Solver::Dls] {
        let mut p = pose();
        p.nodes.push(Node {
            parent: Some(2),
            position: [1., 0., 0.],
            rotation: IDENTITY,
            scale: 1.,
        });
        p.nodes[0].rotation = axis_angle([0., 0., 1.], 0.4);
        let mut g = goal(solver);
        g.chain.push(3);
        g.target = [1.5, 1.5, 0.];
        validate_goal(&g, &p).unwrap();
        let frame = solve(&p, &BTreeMap::from([(g.id.clone(), g)]));
        assert!(frame.reports[0].position_error < 0.003, "{solver:?}");
    }
}
