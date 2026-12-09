import * as THREE from 'three';
import { SceneBuilder } from './ThreeViewport';
import {
  applyTextureSharpness,
  createCertificateTexture,
  createLaptopDashboardTexture,
  createRoundedCardTexture,
} from './threeHelpers';

const _vec = new THREE.Vector3();
const _dummy = new THREE.Object3D();

/**
 * A. Internship Section: Floating Brushed Laptop + 3D Task Cards + Certificate Plaque
 */
export const buildInternshipWorkspaceScene: SceneBuilder = ({
  scene,
  renderer,
  capabilities,
  disposables,
}) => {
  scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x38bdf8, 1.5);
  rim.position.set(-4, 2, -4);
  scene.add(rim);

  const root = new THREE.Group();
  scene.add(root);

  // Composite 3D Laptop
  const laptop = new THREE.Group();
  root.add(laptop);

  const chassisMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cbd5e1'),
    metalness: 0.86,
    roughness: 0.24,
  });
  const darkDeckMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0f172a'),
    metalness: 0.3,
    roughness: 0.65,
  });

  const baseGeo = new THREE.BoxGeometry(2.6, 0.08, 1.75);
  const baseMesh = new THREE.Mesh(baseGeo, chassisMat);
  baseMesh.position.set(0, -0.58, 0.42);
  laptop.add(baseMesh);

  const keyboardGeo = new THREE.PlaneGeometry(2.25, 0.92);
  const keyboardMesh = new THREE.Mesh(keyboardGeo, darkDeckMat);
  keyboardMesh.rotation.x = -Math.PI / 2;
  keyboardMesh.position.set(0, -0.538, 0.22);
  laptop.add(keyboardMesh);

  const trackpadGeo = new THREE.PlaneGeometry(0.72, 0.46);
  const trackpadMesh = new THREE.Mesh(trackpadGeo, chassisMat);
  trackpadMesh.rotation.x = -Math.PI / 2;
  trackpadMesh.position.set(0, -0.537, 0.96);
  laptop.add(trackpadMesh);

  // Hinged Lid Group
  const lidGroup = new THREE.Group();
  lidGroup.position.set(0, -0.54, -0.44);
  lidGroup.rotation.x = -0.22;
  laptop.add(lidGroup);

  const lidBackGeo = new THREE.BoxGeometry(2.6, 1.66, 0.06);
  const lidBack = new THREE.Mesh(lidBackGeo, chassisMat);
  lidBack.position.set(0, 0.83, 0);
  lidGroup.add(lidBack);

  const dashTex = applyTextureSharpness(createLaptopDashboardTexture(), renderer, true);
  const screenGeo = new THREE.PlaneGeometry(2.44, 1.5);
  const screenMat = new THREE.MeshBasicMaterial({ map: dashTex });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.set(0, 0.83, 0.032);
  lidGroup.add(screenMesh);

  disposables.push(
    chassisMat,
    darkDeckMat,
    baseGeo,
    keyboardGeo,
    trackpadGeo,
    lidBackGeo,
    dashTex,
    screenGeo,
    screenMat
  );

  // Floating 3D Task Cards + Completion Indicators
  const taskSpecs = [
    {
      kicker: 'Task 01 · Verified',
      title: 'Offer & Setup',
      metric: '98 / 100 Pass',
      subline: '+20% Verified Progress',
      accentHex: '#10B981',
      pos: new THREE.Vector3(-2.1, 0.72, 0.55),
      rotY: 0.35,
    },
    {
      kicker: 'Task 03 · Active',
      title: 'API Architecture',
      metric: 'AI Pre-Check Ready',
      subline: 'Repo + Live Deployment',
      accentHex: '#38BDF8',
      pos: new THREE.Vector3(2.15, 0.86, 0.35),
      rotY: -0.35,
    },
    {
      kicker: 'Milestone Output',
      title: 'Capstone Ready',
      metric: 'Certificate Track',
      subline: 'Public Verification ID',
      accentHex: '#0A66C2',
      pos: new THREE.Vector3(2.05, -0.35, 0.95),
      rotY: -0.28,
    },
  ];

  const tGeo = new THREE.PlaneGeometry(1.32, 0.84);
  const tBoxGeo = new THREE.BoxGeometry(1.38, 0.9, 0.04);
  const tBoxMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0b1730'),
    metalness: 0.65,
    roughness: 0.28,
  });
  const checkGeo = new THREE.TorusGeometry(0.11, 0.028, 12, 32);
  const checkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#10b981'),
    emissive: new THREE.Color('#059669'),
    emissiveIntensity: 0.45,
    metalness: 0.5,
    roughness: 0.25,
  });

  const floatingCards: Array<{ grp: THREE.Group; baseY: number; phase: number }> = [];
  taskSpecs.forEach((spec, i) => {
    const tex = applyTextureSharpness(createRoundedCardTexture(spec), renderer, true);
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    const grp = new THREE.Group();
    const frame = new THREE.Mesh(tBoxGeo, tBoxMat);
    const face = new THREE.Mesh(tGeo, mat);
    face.position.z = 0.022;
    const badge = new THREE.Mesh(checkGeo, checkMat);
    badge.position.set(0.55, 0.38, 0.045);
    grp.add(frame, face, badge);
    grp.position.copy(spec.pos);
    grp.rotation.y = spec.rotY;
    root.add(grp);
    floatingCards.push({ grp, baseY: spec.pos.y, phase: i * 1.4 });
    disposables.push(tex, mat);
  });
  disposables.push(tGeo, tBoxGeo, tBoxMat, checkGeo, checkMat);

  if (capabilities.isMobile) {
    root.scale.setScalar(0.82);
  }

  return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
    const ty = (pointerActive ? pointerX * 0.28 : Math.sin(elapsed * 0.4) * 0.18) + dragYaw;
    const tx = (pointerActive ? 0.1 + pointerY * 0.16 : 0.1) + dragPitch;
    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 4, dt);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 4, dt);
    laptop.position.y = Math.sin(elapsed * 1.0) * 0.05;

    for (let i = 0; i < floatingCards.length; i++) {
      const item = floatingCards[i];
      item.grp.position.y = item.baseY + Math.sin(elapsed * 1.25 + item.phase) * 0.08;
    }
  };
};

/**
 * B. Skill Assessment Section: Concentric Progress Rings + Glowing Competency Nodes
 */
export function buildSkillAssessmentScene(focusTierRef: { current: number }): SceneBuilder {
  return ({ scene, capabilities, disposables }) => {
    scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x081229, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(4, 5, 5);
    scene.add(key);
    const cyan = new THREE.DirectionalLight(0x06b6d4, 1.8);
    cyan.position.set(-4, -2, -3);
    scene.add(cyan);

    const root = new THREE.Group();
    scene.add(root);

    // Central competency crystal
    const prismGeo = new THREE.OctahedronGeometry(0.75, 0);
    const prismMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#0ea5e9'),
      metalness: 0.25,
      roughness: 0.12,
      clearcoat: 1.0,
      transmission: capabilities.isSoftwareGl || capabilities.isMobile ? 0 : 0.45,
      transparent: true,
      opacity: 0.92,
    });
    const prism = new THREE.Mesh(prismGeo, prismMat);
    root.add(prism);
    disposables.push(prismGeo, prismMat);

    // 3 Concentric Competency Arc Rings (representing 70% Pass, 85% Distinction, 100% Capstone)
    const ringConfigs = [
      { radius: 1.32, arc: Math.PI * 1.45, color: '#38bdf8', tiltX: 0.45, tiltY: 0.2 },
      { radius: 1.78, arc: Math.PI * 1.7, color: '#0a66c2', tiltX: -0.38, tiltY: 0.55 },
      { radius: 2.22, arc: Math.PI * 1.9, color: '#10b981', tiltX: 0.22, tiltY: -0.45 },
    ];

    const rings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; baseTiltX: number }> = [];
    ringConfigs.forEach((cfg) => {
      const geo = new THREE.TorusGeometry(cfg.radius, 0.055, 20, 96, cfg.arc);
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(cfg.color),
        emissive: new THREE.Color(cfg.color),
        emissiveIntensity: 0.32,
        metalness: 0.72,
        roughness: 0.22,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(cfg.tiltX, cfg.tiltY, 0);
      root.add(mesh);
      rings.push({ mesh, mat, baseTiltX: cfg.tiltX });
      disposables.push(geo, mat);
    });

    // 6 Skill Nodes + Radial Vectors
    const nodeCount = 6;
    const nodeGeo = new THREE.SphereGeometry(0.13, 20, 20);
    const skillNodes: THREE.Mesh[] = [];
    const linePts: THREE.Vector3[] = [];

    for (let i = 0; i < nodeCount; i++) {
      const angle = (i / nodeCount) * Math.PI * 2;
      const rad = 2.05;
      const y = Math.sin(i * 1.4) * 0.55;
      const x = Math.cos(angle) * rad;
      const z = Math.sin(angle) * rad;
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(i % 2 === 0 ? '#38bdf8' : '#e2e8f0'),
        emissive: new THREE.Color('#0284c7'),
        emissiveIntensity: 0.38,
        metalness: 0.65,
        roughness: 0.2,
      });
      const node = new THREE.Mesh(nodeGeo, mat);
      node.position.set(x, y, z);
      root.add(node);
      skillNodes.push(node);
      disposables.push(mat);

      linePts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(x, y, z));
    }
    disposables.push(nodeGeo);

    const radialGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    const radialMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.35,
    });
    const radials = new THREE.LineSegments(radialGeo, radialMat);
    root.add(radials);
    disposables.push(radialGeo, radialMat);

    return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
      const activeTier = focusTierRef.current;
      const ty = (pointerActive ? pointerX * 0.32 : elapsed * 0.18) + dragYaw;
      const tx = (pointerActive ? pointerY * 0.22 : 0.1) + dragPitch;
      root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 3.8, dt);
      root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 3.8, dt);

      prism.rotation.y += dt * 0.55;
      prism.rotation.z = Math.sin(elapsed * 0.9) * 0.15;

      rings.forEach((r, idx) => {
        r.mesh.rotation.z += dt * (idx % 2 === 0 ? 0.36 : -0.28);
        const isHighlighted = activeTier === idx;
        r.mat.emissiveIntensity = THREE.MathUtils.damp(
          r.mat.emissiveIntensity,
          isHighlighted ? 0.95 : 0.25,
          6,
          dt
        );
        const targetScale = isHighlighted ? 1.07 : 1.0;
        r.mesh.scale.setScalar(THREE.MathUtils.damp(r.mesh.scale.x, targetScale, 6, dt));
      });
    };
  };
}

/**
 * C. Talent Discovery Section: Connected Profile Medallions + Floating Candidate Cards + Network Pulses
 */
export const buildTalentDiscoveryScene: SceneBuilder = ({
  scene,
  renderer,
  capabilities,
  disposables,
}) => {
  scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x081229, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 6, 5);
  scene.add(key);

  const root = new THREE.Group();
  scene.add(root);

  // Central Radar Hub
  const hubGeo = new THREE.CylinderGeometry(0.62, 0.72, 0.18, 36);
  const hubMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0a66c2'),
    emissive: new THREE.Color('#0284c7'),
    emissiveIntensity: 0.45,
    metalness: 0.8,
    roughness: 0.2,
  });
  const hub = new THREE.Mesh(hubGeo, hubMat);
  root.add(hub);
  disposables.push(hubGeo, hubMat);

  const sweepRingGeo = new THREE.RingGeometry(1.05, 1.09, 64);
  const sweepRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#38bdf8'),
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.45,
  });
  const sweepRing = new THREE.Mesh(sweepRingGeo, sweepRingMat);
  sweepRing.rotation.x = Math.PI / 2;
  root.add(sweepRing);
  disposables.push(sweepRingGeo, sweepRingMat);

  const candidates = [
    {
      kicker: 'AI & ML Track',
      title: 'Top 5% Cohort',
      metric: '96 Avg · 5/5 Tasks',
      subline: 'Verified Repo & Demo',
      accentHex: '#38BDF8',
      pos: new THREE.Vector3(-1.95, 0.78, 0.55),
    },
    {
      kicker: 'Full-Stack Web',
      title: 'Shortlist Ready',
      metric: '92 Avg · Cloud Ready',
      subline: 'Public Credential ID',
      accentHex: '#10B981',
      pos: new THREE.Vector3(1.98, 0.65, 0.45),
    },
    {
      kicker: 'Cybersecurity',
      title: 'Verified Intern',
      metric: '94 Avg · Honor Badge',
      subline: 'Direct Interview Eligible',
      accentHex: '#818CF8',
      pos: new THREE.Vector3(0.05, -1.25, 1.05),
    },
  ];

  const cardGeo = new THREE.PlaneGeometry(1.38, 0.86);
  const cardBackGeo = new THREE.BoxGeometry(1.44, 0.92, 0.035);
  const cardBackMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0f172a'),
    metalness: 0.7,
    roughness: 0.25,
  });
  const avatarGeo = new THREE.SphereGeometry(0.19, 20, 20);
  const avatarMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#38bdf8'),
    metalness: 0.5,
    roughness: 0.2,
  });

  const nodes: Array<{ grp: THREE.Group; baseY: number; phase: number }> = [];
  const curves: THREE.CatmullRomCurve3[] = [];

  candidates.forEach((c, idx) => {
    const tex = applyTextureSharpness(createRoundedCardTexture(c), renderer, true);
    const faceMat = new THREE.MeshBasicMaterial({ map: tex });
    const grp = new THREE.Group();
    const back = new THREE.Mesh(cardBackGeo, cardBackMat);
    const face = new THREE.Mesh(cardGeo, faceMat);
    face.position.z = 0.02;
    const avatar = new THREE.Mesh(avatarGeo, avatarMat);
    avatar.position.set(-0.55, 0.45, 0.06);
    grp.add(back, face, avatar);
    grp.position.copy(c.pos);
    grp.rotation.y = idx === 0 ? 0.25 : idx === 1 ? -0.25 : 0;
    root.add(grp);
    nodes.push({ grp, baseY: c.pos.y, phase: idx * 1.9 });
    disposables.push(tex, faceMat);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      c.pos.clone().multiplyScalar(0.5).add(new THREE.Vector3(0, 0.45, 0)),
      c.pos.clone(),
    ]);
    curves.push(curve);
    const tubeGeo = new THREE.TubeGeometry(curve, 22, 0.015, 6, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.4,
    });
    root.add(new THREE.Mesh(tubeGeo, tubeMat));
    disposables.push(tubeGeo, tubeMat);
  });
  disposables.push(cardGeo, cardBackGeo, cardBackMat, avatarGeo, avatarMat);

  const pulseGeo = new THREE.SphereGeometry(0.05, 10, 10);
  const pulseMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff') });
  const pulses = new THREE.InstancedMesh(pulseGeo, pulseMat, curves.length);
  pulses.frustumCulled = false;
  root.add(pulses);
  disposables.push(pulseGeo, pulseMat);

  if (capabilities.isMobile) root.scale.setScalar(0.84);

  return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
    const ty = (pointerActive ? pointerX * 0.28 : Math.sin(elapsed * 0.35) * 0.16) + dragYaw;
    const tx = (pointerActive ? 0.15 + pointerY * 0.16 : 0.16) + dragPitch;
    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 4, dt);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 4, dt);

    hub.rotation.y += dt * 0.5;
    const s = 1 + Math.sin(elapsed * 2) * 0.06;
    sweepRing.scale.setScalar(s);

    nodes.forEach((n) => {
      n.grp.position.y = n.baseY + Math.sin(elapsed * 1.15 + n.phase) * 0.08;
    });

    curves.forEach((curve, i) => {
      const t = (elapsed * 0.42 + i * 0.33) % 1;
      curve.getPointAt(t, _vec);
      _dummy.position.copy(_vec);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      pulses.setMatrixAt(i, _dummy.matrix);
    });
    pulses.instanceMatrix.needsUpdate = true;
  };
};

/**
 * D. Career Growth Section: 5-Step Ascending Pathway + Floating Achievement Crest
 */
export const buildCareerGrowthScene: SceneBuilder = ({
  scene,
  capabilities,
  disposables,
}) => {
  scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0a162e, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.3);
  key.position.set(5, 7, 5);
  scene.add(key);

  const root = new THREE.Group();
  root.position.y = -0.35;
  scene.add(root);

  const steps: THREE.Group[] = [];
  const stepCount = 5;
  const stepMatBase = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0a66c2'),
    metalness: 0.35,
    roughness: 0.18,
    clearcoat: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#38bdf8'),
    emissive: new THREE.Color('#0284c7'),
    emissiveIntensity: 0.5,
    metalness: 0.8,
    roughness: 0.2,
  });

  for (let i = 0; i < stepCount; i++) {
    const height = 0.42 + i * 0.38;
    const stepGeo = new THREE.BoxGeometry(0.68, height, 0.92);
    const trimGeo = new THREE.BoxGeometry(0.7, 0.045, 0.94);

    const stepGroup = new THREE.Group();
    const body = new THREE.Mesh(stepGeo, stepMatBase);
    body.position.y = height / 2 - 1.0;

    const topTrim = new THREE.Mesh(trimGeo, trimMat);
    topTrim.position.y = height - 1.0 + 0.022;

    stepGroup.add(body, topTrim);
    stepGroup.position.x = (i - 2) * 0.78;
    stepGroup.position.z = (2 - i) * 0.18;
    root.add(stepGroup);
    steps.push(stepGroup);
    disposables.push(stepGeo, trimGeo);
  }
  disposables.push(stepMatBase, trimMat);

  // Floating Achievement Crest above Step 5
  const trophyGroup = new THREE.Group();
  trophyGroup.position.set(1.56, 1.95, -0.36);
  root.add(trophyGroup);

  const gemGeo = new THREE.OctahedronGeometry(0.36, 0);
  const gemMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#10b981'),
    emissive: new THREE.Color('#059669'),
    emissiveIntensity: 0.35,
    metalness: 0.25,
    roughness: 0.1,
    clearcoat: 1.0,
  });
  const gem = new THREE.Mesh(gemGeo, gemMat);

  const orbitRingGeo = new THREE.TorusGeometry(0.55, 0.022, 16, 48);
  const orbitRingMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#f8fafc'),
    metalness: 0.9,
    roughness: 0.15,
  });
  const orbitRing = new THREE.Mesh(orbitRingGeo, orbitRingMat);
  orbitRing.rotation.x = Math.PI / 2.6;
  trophyGroup.add(gem, orbitRing);
  disposables.push(gemGeo, gemMat, orbitRingGeo, orbitRingMat);

  if (capabilities.isMobile) root.scale.setScalar(0.84);

  return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
    const ty = (pointerActive ? pointerX * 0.32 : -0.25 + Math.sin(elapsed * 0.35) * 0.15) + dragYaw;
    const tx = (pointerActive ? 0.12 + pointerY * 0.15 : 0.12) + dragPitch;
    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 3.8, dt);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 3.8, dt);

    steps.forEach((s, i) => {
      s.position.y = Math.sin(elapsed * 1.4 - i * 0.5) * 0.04;
    });

    trophyGroup.position.y = 1.95 + Math.sin(elapsed * 1.8) * 0.1;
    gem.rotation.y += dt * 0.9;
    orbitRing.rotation.z -= dt * 0.6;
  };
};

/**
 * E. Company Section: Architectural Corporate Atrium + Floating Job Role Cards + Hiring Arcs
 */
export const buildCompanyEcosystemScene: SceneBuilder = ({
  scene,
  renderer,
  capabilities,
  disposables,
}) => {
  scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0b162c, 0.95));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 5);
  scene.add(key);

  const root = new THREE.Group();
  root.position.y = -0.3;
  scene.add(root);

  // Plinth
  const plinthGeo = new THREE.CylinderGeometry(2.1, 2.25, 0.16, 48);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0f172a'),
    metalness: 0.7,
    roughness: 0.3,
  });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.y = -1.0;
  root.add(plinth);
  disposables.push(plinthGeo, plinthMat);

  // 3 Stepped Glass-and-Steel Corporate Towers
  const glassTowerMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0a66c2'),
    metalness: 0.4,
    roughness: 0.15,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.88,
  });
  const towerSpecs = [
    { w: 0.62, h: 2.05, d: 0.62, x: 0, z: 0 },
    { w: 0.48, h: 1.48, d: 0.48, x: -0.68, z: 0.25 },
    { w: 0.52, h: 1.68, d: 0.52, x: 0.66, z: -0.22 },
  ];
  towerSpecs.forEach((t) => {
    const geo = new THREE.BoxGeometry(t.w, t.h, t.d);
    const mesh = new THREE.Mesh(geo, glassTowerMat);
    mesh.position.set(t.x, -0.92 + t.h / 2, t.z);
    root.add(mesh);
    disposables.push(geo);
  });
  disposables.push(glassTowerMat);

  // Floating Job Posting Cards
  const jobs = [
    {
      kicker: 'Verified Partner',
      title: 'Frontend Intern',
      metric: '₹25,000 / mo · Remote',
      subline: 'React · TypeScript · Tailwind',
      accentHex: '#38BDF8',
      pos: new THREE.Vector3(-1.95, 0.95, 0.85),
      rotY: 0.3,
    },
    {
      kicker: 'Direct Role',
      title: 'AI Engineer Trainee',
      metric: '₹35,000 / mo · Hybrid',
      subline: 'Python · LLM Evals · APIs',
      accentHex: '#10B981',
      pos: new THREE.Vector3(1.98, 1.05, 0.65),
      rotY: -0.32,
    },
  ];
  const jGeo = new THREE.PlaneGeometry(1.36, 0.85);
  const jBackGeo = new THREE.BoxGeometry(1.42, 0.91, 0.035);
  const jBackMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#09142c'),
    metalness: 0.72,
    roughness: 0.26,
  });
  const jobCards: Array<{ grp: THREE.Group; baseY: number; phase: number }> = [];
  jobs.forEach((j, idx) => {
    const tex = applyTextureSharpness(createRoundedCardTexture(j), renderer, true);
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(jBackGeo, jBackMat));
    const face = new THREE.Mesh(jGeo, mat);
    face.position.z = 0.02;
    grp.add(face);
    grp.position.copy(j.pos);
    grp.rotation.y = j.rotY;
    root.add(grp);
    jobCards.push({ grp, baseY: j.pos.y, phase: idx * 2.1 });
    disposables.push(tex, mat);
  });
  disposables.push(jGeo, jBackGeo, jBackMat);

  if (capabilities.isMobile) root.scale.setScalar(0.84);

  return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
    const ty = (pointerActive ? pointerX * 0.28 : Math.sin(elapsed * 0.35) * 0.2) + dragYaw;
    const tx = (pointerActive ? 0.1 + pointerY * 0.14 : 0.1) + dragPitch;
    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 4, dt);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 4, dt);

    jobCards.forEach((jc) => {
      jc.grp.position.y = jc.baseY + Math.sin(elapsed * 1.2 + jc.phase) * 0.08;
    });
  };
}

/**
 * F. Certificate Section: Beveled 3D Optical-Glass Certificate Plaque + Embossed Verification Seal
 */
export function buildCertificateShowcaseScene(opts?: {
  recipient?: string;
  domain?: string;
  certId?: string;
}): SceneBuilder {
  return ({ scene, renderer, capabilities, disposables }) => {
    scene.add(new THREE.HemisphereLight(0xf0f9ff, 0x0f172a, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 2.35);
    key.position.set(3.5, 5, 6);
    scene.add(key);
    const cyan = new THREE.DirectionalLight(0x38bdf8, 1.5);
    cyan.position.set(-4, -2, 3);
    scene.add(cyan);

    const root = new THREE.Group();
    scene.add(root);

    // Outer optical-glass beveled slab
    const outerGeo = new THREE.BoxGeometry(3.85, 2.68, 0.11);
    const outerMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#e0f2fe'),
      metalness: 0.12,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transmission: capabilities.isSoftwareGl || capabilities.isMobile ? 0 : 0.45,
      transparent: true,
      opacity: capabilities.isSoftwareGl || capabilities.isMobile ? 0.45 : 0.92,
    });
    const outerSlab = new THREE.Mesh(outerGeo, outerMat);
    root.add(outerSlab);
    disposables.push(outerGeo, outerMat);

    // Metallic rim trim
    const rimGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(3.87, 2.7, 0.12));
    const rimMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.7,
    });
    root.add(new THREE.LineSegments(rimGeo, rimMat));
    disposables.push(rimGeo, rimMat);

    // Crisp Certificate Face
    const certTex = applyTextureSharpness(createCertificateTexture(opts), renderer, true);
    const certGeo = new THREE.PlaneGeometry(3.56, 2.42);
    const certMat = new THREE.MeshStandardMaterial({
      map: certTex,
      roughness: 0.32,
      metalness: 0.05,
    });
    const certFace = new THREE.Mesh(certGeo, certMat);
    certFace.position.z = 0.06;
    root.add(certFace);
    disposables.push(certTex, certGeo, certMat);

    // Embossed Floating Holographic Verification Medallion
    const sealGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.05, 36);
    const sealMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#0ea5e9'),
      emissive: new THREE.Color('#0284c7'),
      emissiveIntensity: 0.4,
      metalness: 0.92,
      roughness: 0.16,
    });
    const seal = new THREE.Mesh(sealGeo, sealMat);
    seal.rotation.x = Math.PI / 2;
    seal.position.set(1.26, -0.78, 0.11);
    root.add(seal);
    disposables.push(sealGeo, sealMat);

    if (capabilities.isMobile) root.scale.setScalar(0.78);

    return ({ elapsed, dt, pointerX, pointerY, pointerActive, dragYaw, dragPitch }) => {
      const ty = (pointerActive ? pointerX * 0.35 : Math.sin(elapsed * 0.55) * 0.22) + dragYaw;
      const tx = (pointerActive ? pointerY * 0.2 : Math.cos(elapsed * 0.45) * 0.06) + dragPitch;
      root.rotation.y = THREE.MathUtils.damp(root.rotation.y, ty, 4, dt);
      root.rotation.x = THREE.MathUtils.damp(root.rotation.x, tx, 4, dt);
      root.position.y = Math.sin(elapsed * 1.1) * 0.055;
      seal.rotation.z += dt * 0.8;
    };
  };
}
