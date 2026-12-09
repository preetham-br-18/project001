import React from 'react';
import * as THREE from 'three';
import { Award, Layers, ShieldCheck } from 'lucide-react';
import { ThreeViewport, SceneBuilder } from './3d/ThreeViewport';
import {
  applyTextureSharpness,
  createRadialParticleTexture,
  createRoundedCardTexture,
} from './3d/threeHelpers';

const _pulsePos = new THREE.Vector3();
const _dummy = new THREE.Object3D();

const StaticHeroFallback: React.FC = () => (
  <div className="relative w-full h-[340px] sm:h-[400px] lg:h-[450px] flex items-center justify-center rounded-2xl border border-sky-400/20 vi-navy-glass p-8 overflow-hidden">
    <div className="relative flex flex-col items-center gap-4 text-center max-w-xs">
      <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-[#0A66C2] to-[#06B6D4] shadow-xl flex items-center justify-center text-white">
        <Layers className="w-11 h-11" />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-bold text-white">AI Neural Skill &amp; Talent Engine</p>
        <p className="text-xs text-slate-300 leading-relaxed">
          5-milestone structured virtual internships evaluated with AI rubrics, verifiable credentials, and partner hiring.
        </p>
      </div>
      <div className="flex items-center gap-4 text-[11px] font-semibold text-sky-300">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Rubric Verified
        </span>
        <span className="inline-flex items-center gap-1">
          <Award className="w-3.5 h-3.5 text-sky-400" /> Public IDs
        </span>
      </div>
    </div>
  </div>
);

interface Hero3DSceneProps {
  scrollProgressRef?: React.MutableRefObject<number>;
}

const buildHeroScene: SceneBuilder = ({ scene, camera, renderer, capabilities, disposables }) => {
  // Start slightly pulled back for cinematic entrance glide
  camera.position.set(0, 0.25, 9.6);

  // Calibrated 3-point studio lighting + cyan/cobalt rim
  const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x081229, 0.85);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.3);
  keyLight.position.set(4.5, 6.2, 5.5);
  scene.add(keyLight);

  const cyanRim = new THREE.DirectionalLight(0x38bdf8, 1.9);
  cyanRim.position.set(-5.5, -1.5, -4.5);
  scene.add(cyanRim);

  const cobaltFill = new THREE.DirectionalLight(0x2563eb, 1.1);
  cobaltFill.position.set(3.0, -4.0, 2.5);
  scene.add(cobaltFill);

  const root = new THREE.Group();
  scene.add(root);

  // 1. Central Holographic AI Neural Core (multi-part composite)
  const coreGroup = new THREE.Group();
  root.add(coreGroup);

  const outerGlassGeo = new THREE.IcosahedronGeometry(1.14, 1);
  const outerGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0ea5e9'),
    roughness: 0.1,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    ior: 1.52,
    transmission: capabilities.isSoftwareGl || capabilities.isMobile ? 0 : 0.55,
    transparent: true,
    opacity: capabilities.isSoftwareGl || capabilities.isMobile ? 0.52 : 0.94,
    thickness: 1.1,
  });
  const outerGlassMesh = new THREE.Mesh(outerGlassGeo, outerGlassMat);
  coreGroup.add(outerGlassMesh);
  disposables.push(outerGlassGeo, outerGlassMat);

  const innerCoreGeo = new THREE.DodecahedronGeometry(0.64, 0);
  const innerCoreMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e2e8f0'),
    emissive: new THREE.Color('#0284c7'),
    emissiveIntensity: 0.45,
    metalness: 0.92,
    roughness: 0.18,
  });
  const innerCoreMesh = new THREE.Mesh(innerCoreGeo, innerCoreMat);
  coreGroup.add(innerCoreMesh);
  disposables.push(innerCoreGeo, innerCoreMat);

  const cageGeo = new THREE.IcosahedronGeometry(1.36, 1);
  const cageEdges = new THREE.EdgesGeometry(cageGeo);
  const cageMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#38bdf8'),
    transparent: true,
    opacity: 0.38,
  });
  const cageLines = new THREE.LineSegments(cageEdges, cageMat);
  coreGroup.add(cageLines);
  disposables.push(cageGeo, cageEdges, cageMat);

  // 2. Precision Gimbal Rings + Instanced Telemetry Ticks
  const ring1Geo = new THREE.TorusGeometry(1.92, 0.04, 20, 96);
  const ring1Mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cbd5e1'),
    metalness: 0.9,
    roughness: 0.2,
  });
  const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
  ring1.rotation.set(Math.PI / 3.1, Math.PI / 7, 0);
  root.add(ring1);
  disposables.push(ring1Geo, ring1Mat);

  const ring2Geo = new THREE.TorusGeometry(2.38, 0.028, 16, 96);
  const ring2Mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#06b6d4'),
    emissive: new THREE.Color('#0891b2'),
    emissiveIntensity: 0.35,
    metalness: 0.78,
    roughness: 0.24,
  });
  const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
  ring2.rotation.set(-Math.PI / 4.2, Math.PI / 3, 0);
  root.add(ring2);
  disposables.push(ring2Geo, ring2Mat);

  const tickCount = 24;
  const tickGeo = new THREE.BoxGeometry(0.03, 0.09, 0.03);
  const tickMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7dd3fc'),
    emissive: new THREE.Color('#0284c7'),
    emissiveIntensity: 0.6,
    metalness: 0.6,
    roughness: 0.25,
  });
  const tickInstances = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
  for (let i = 0; i < tickCount; i++) {
    const a = (i / tickCount) * Math.PI * 2;
    _dummy.position.set(Math.cos(a) * 1.92, Math.sin(a) * 1.92, 0);
    _dummy.rotation.set(0, 0, a + Math.PI / 2);
    _dummy.scale.set(1, i % 6 === 0 ? 1.65 : 1, 1);
    _dummy.updateMatrix();
    tickInstances.setMatrixAt(i, _dummy.matrix);
  }
  tickInstances.instanceMatrix.needsUpdate = true;
  tickInstances.computeBoundingSphere();
  ring1.add(tickInstances);
  disposables.push(tickGeo, tickMat);

  // 3. Five Connected Skill Nodes + Curved Neural Pathways + Traveling Light Pulses
  const skillPositions = [
    new THREE.Vector3(-2.15, 0.95, 0.75),
    new THREE.Vector3(2.25, 1.05, -0.45),
    new THREE.Vector3(-1.85, -1.25, -0.65),
    new THREE.Vector3(2.05, -1.05, 0.8),
    new THREE.Vector3(0.05, 2.05, -0.95),
  ];
  const nodeGeo = new THREE.SphereGeometry(0.14, 22, 22);
  const haloGeo = new THREE.TorusGeometry(0.22, 0.015, 12, 36);
  const haloMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#38bdf8'),
    transparent: true,
    opacity: 0.55,
  });
  const nodeColors = ['#38bdf8', '#0a66c2', '#10b981', '#06b6d4', '#818cf8'];

  const curves: THREE.CatmullRomCurve3[] = [];
  const skillNodes: THREE.Group[] = [];

  skillPositions.forEach((pos, idx) => {
    const nodeGroup = new THREE.Group();
    nodeGroup.position.copy(pos);

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(nodeColors[idx]),
      emissive: new THREE.Color(nodeColors[idx]),
      emissiveIntensity: 0.45,
      metalness: 0.5,
      roughness: 0.2,
    });
    const sphere = new THREE.Mesh(nodeGeo, mat);
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2.4;
    nodeGroup.add(sphere, halo);
    root.add(nodeGroup);
    skillNodes.push(nodeGroup);
    disposables.push(mat);

    const mid = pos.clone().multiplyScalar(0.5);
    mid.y += idx % 2 === 0 ? 0.35 : -0.35;
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), mid, pos.clone()]);
    curves.push(curve);

    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.014, 6, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.28,
    });
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    root.add(tubeMesh);
    disposables.push(tubeGeo, tubeMat);
  });
  disposables.push(nodeGeo, haloGeo, haloMat);

  // Traveling neural data packets via InstancedMesh
  const pulseCount = curves.length * 2;
  const pulseGeo = new THREE.SphereGeometry(0.048, 12, 12);
  const pulseMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#e0f2fe') });
  const pulseInstanced = new THREE.InstancedMesh(pulseGeo, pulseMat, pulseCount);
  pulseInstanced.frustumCulled = false;
  root.add(pulseInstanced);
  disposables.push(pulseGeo, pulseMat);

  // 4. Floating Holographic Internship & Career Cards (3 crisp procedural CanvasTexture slabs)
  const cardConfigs = [
    {
      kicker: 'AI Rubric Engine',
      title: 'Instant Code Audit',
      metric: '94 / 100 Verified',
      subline: '70% minimum bar · Live feedback',
      accentHex: '#38BDF8',
      pos: new THREE.Vector3(-2.35, -0.22, 1.35),
      rot: new THREE.Euler(-0.04, 0.38, 0.03),
      phase: 0,
    },
    {
      kicker: 'Virtual Track',
      title: '5-Milestone Path',
      metric: '+20% Per Milestone',
      subline: 'Offer letter to Capstone deployment',
      accentHex: '#0EA5E9',
      pos: new THREE.Vector3(2.38, 0.48, 1.05),
      rot: new THREE.Euler(0.05, -0.42, -0.02),
      phase: 1.7,
    },
    {
      kicker: 'Partner Network',
      title: 'Talent Discovery',
      metric: 'Verified Portfolios',
      subline: 'Direct recruiter shortlisting',
      accentHex: '#10B981',
      pos: new THREE.Vector3(1.82, -1.55, 1.15),
      rot: new THREE.Euler(-0.08, -0.25, 0.02),
      phase: 3.1,
    },
  ];

  const cardGeo = new THREE.PlaneGeometry(1.58, 0.98);
  const cardFrameGeo = new THREE.BoxGeometry(1.64, 1.04, 0.04);
  const cardFrameMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0f172a'),
    metalness: 0.78,
    roughness: 0.25,
  });
  const floatingCards: Array<{
    group: THREE.Group;
    basePos: THREE.Vector3;
    baseRot: THREE.Euler;
    phase: number;
  }> = [];

  cardConfigs.forEach((cfg) => {
    const tex = applyTextureSharpness(createRoundedCardTexture(cfg), renderer, true);
    const faceMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.96,
    });
    const group = new THREE.Group();
    const backing = new THREE.Mesh(cardFrameGeo, cardFrameMat);
    const face = new THREE.Mesh(cardGeo, faceMat);
    face.position.z = 0.023;
    group.add(backing, face);
    group.position.copy(cfg.pos);
    group.rotation.copy(cfg.rot);
    root.add(group);
    floatingCards.push({
      group,
      basePos: cfg.pos,
      baseRot: cfg.rot,
      phase: cfg.phase,
    });
    disposables.push(tex, faceMat);
  });
  disposables.push(cardGeo, cardFrameGeo, cardFrameMat);

  // 5. Bounded Atmospheric Cyan Particle Field
  const particleCount = capabilities.isMobile ? 55 : 135;
  const pPositions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const r = 2.6 + Math.random() * 2.8;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    pPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pPositions[i * 3 + 1] = (Math.random() - 0.5) * 4.2;
    pPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) * 0.7;
  }
  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  const particleTex = createRadialParticleTexture();
  const particleMat = new THREE.PointsMaterial({
    size: capabilities.isMobile ? 0.1 : 0.09,
    map: particleTex,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: new THREE.Color('#7dd3fc'),
  });
  const particles = new THREE.Points(particleGeo, particleMat);
  root.add(particles);
  disposables.push(particleGeo, particleTex, particleMat);

  return ({ elapsed, dt, pointerX, pointerY, pointerActive, scrollProgress, dragYaw, dragPitch }) => {
    // Smooth entrance camera zoom + scroll parallax
    const targetZ = 7.45 + scrollProgress * 1.45;
    const targetCamY = 0.25 - scrollProgress * 0.65;
    camera.position.z = THREE.MathUtils.damp(camera.position.z, targetZ, 3.8, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamY, 3.8, dt);

    const pointerTargetY = (pointerActive ? pointerX * 0.34 : Math.sin(elapsed * 0.28) * 0.14) + dragYaw;
    const pointerTargetX =
      (pointerActive ? 0.08 + pointerY * 0.2 : 0.06 + Math.cos(elapsed * 0.24) * 0.06) +
      dragPitch +
      scrollProgress * 0.28;

    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, pointerTargetY, 4.2, dt);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, pointerTargetX, 4.2, dt);
    root.position.y = Math.sin(elapsed * 0.95) * 0.08;

    coreGroup.rotation.y += dt * 0.32;
    coreGroup.rotation.x += dt * 0.14;
    innerCoreMesh.rotation.y -= dt * 0.55;
    cageLines.rotation.y -= dt * 0.16;

    ring1.rotation.z += dt * 0.22;
    ring2.rotation.z -= dt * 0.18;

    for (let i = 0; i < skillNodes.length; i++) {
      const node = skillNodes[i];
      const base = skillPositions[i];
      node.position.y = base.y + Math.sin(elapsed * 1.3 + i * 1.1) * 0.09;
      node.rotation.y += dt * 0.6;
    }

    for (let i = 0; i < curves.length; i++) {
      const curve = curves[i];
      for (let j = 0; j < 2; j++) {
        const t = (elapsed * 0.36 + i * 0.21 + j * 0.5) % 1;
        curve.getPointAt(t, _pulsePos);
        _dummy.position.copy(_pulsePos);
        _dummy.rotation.set(0, 0, 0);
        const s = 0.75 + Math.sin(t * Math.PI) * 0.55;
        _dummy.scale.setScalar(s);
        _dummy.updateMatrix();
        pulseInstanced.setMatrixAt(i * 2 + j, _dummy.matrix);
      }
    }
    pulseInstanced.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < floatingCards.length; i++) {
      const fc = floatingCards[i];
      fc.group.position.y = fc.basePos.y + Math.sin(elapsed * 1.15 + fc.phase) * 0.085;
      fc.group.rotation.y = fc.baseRot.y + Math.sin(elapsed * 0.7 + fc.phase) * 0.04;
    }

    particles.rotation.y = elapsed * 0.045;
  };
};

const Hero3DScene: React.FC<Hero3DSceneProps> = ({ scrollProgressRef }) => {
  return (
    <div className="relative w-full h-[340px] sm:h-[400px] lg:h-[460px] rounded-2xl border border-sky-400/20 bg-[#050d20]/55 overflow-hidden">
      <ThreeViewport
        setupScene={buildHeroScene}
        fallback={<StaticHeroFallback />}
        ariaLabel="Interactive 3D AI Neural Core visualization for VirIntern"
        fov={39}
        cameraPosition={[0, 0.25, 7.45]}
        scrollProgressRef={scrollProgressRef}
      />
    </div>
  );
};

export default Hero3DScene;
