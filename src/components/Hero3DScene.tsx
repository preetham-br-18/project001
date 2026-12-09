import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Award, Layers, ShieldCheck } from 'lucide-react';

function detectSoftwareOrUnsupportedWebGL(): boolean {
  if (typeof window === 'undefined') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return true;
  }
  try {
    const testCanvas = document.createElement('canvas');
    const gl =
      (testCanvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' }) as WebGLRenderingContext | null) ||
      (testCanvas.getContext('webgl', { antialias: true }) as WebGLRenderingContext | null);
    if (!gl) return true;
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      const renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|Software Rasterizer/i.test(renderer)) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

const StaticSceneFallback: React.FC = () => (
  <div className="relative w-full h-full flex items-center justify-center rounded-2xl border border-slate-200/80 bg-gradient-to-br from-slate-50 via-white to-blue-50/60 p-8 overflow-hidden">
    <div className="relative flex flex-col items-center gap-4 text-center max-w-xs">
      <div className="w-28 h-28 rounded-3xl bg-gradient-to-br from-[#0A66C2] to-indigo-600 shadow-xl flex items-center justify-center text-white">
        <Layers className="w-12 h-12" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-bold text-slate-900">5-Milestone Skill Engine</p>
        <p className="text-xs text-slate-600 leading-relaxed">
          Structured virtual tracks with rubric evaluation, verified certificates, and direct partner hiring.
        </p>
      </div>
      <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-700">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#057642]" /> Rubric Verified
        </span>
        <span className="inline-flex items-center gap-1">
          <Award className="w-3.5 h-3.5 text-[#0A66C2]" /> Public IDs
        </span>
      </div>
    </div>
  </div>
);

const Hero3DScene: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [useFallback, setUseFallback] = useState<boolean>(() => detectSoftwareOrUnsupportedWebGL());

  useEffect(() => {
    if (useFallback) return;
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let pmremGenerator: THREE.PMREMGenerator | null = null;
    let envRenderTarget: THREE.WebGLRenderTarget | null = null;
    let roomEnv: RoomEnvironment | null = null;
    let rafId = 0;

    const disposables: Array<{ dispose: () => void }> = [];

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setUseFallback(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.4, 7.6);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    // Studio IBL via RoomEnvironment
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    roomEnv = new RoomEnvironment();
    envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRenderTarget.texture;

    // Calibrated key, fill, and rim lighting
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 1.0);
    fillLight.position.set(-5, -2, 3);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x818cf8, 1.5);
    rimLight.position.set(0, 4, -5);
    scene.add(rimLight);

    // Composite hero sculptural assembly representing VirIntern's 5-milestone skill core
    const assembly = new THREE.Group();
    scene.add(assembly);

    // 1. Central precision core (layered cobalt physical glass + inner metallic hub)
    const coreGeo = new THREE.IcosahedronGeometry(1.18, 1);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#0a66c2'),
      roughness: 0.12,
      metalness: 0.1,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      ior: 1.5,
      transmission: 0.35,
      thickness: 1.2,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    assembly.add(coreMesh);
    disposables.push(coreGeo, coreMat);

    const innerHubGeo = new THREE.OctahedronGeometry(0.62, 0);
    const innerHubMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#e2e8f0'),
      metalness: 0.92,
      roughness: 0.18,
    });
    const innerHub = new THREE.Mesh(innerHubGeo, innerHubMat);
    assembly.add(innerHub);
    disposables.push(innerHubGeo, innerHubMat);

    // 2. Subtle structural wireframe lattice around core
    const cageGeo = new THREE.IcosahedronGeometry(1.42, 1);
    const cageEdges = new THREE.EdgesGeometry(cageGeo);
    const cageMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#64748b'),
      transparent: true,
      opacity: 0.24,
    });
    const cageLines = new THREE.LineSegments(cageEdges, cageMat);
    assembly.add(cageLines);
    disposables.push(cageGeo, cageEdges, cageMat);

    // 3. Dual anodized precision gimbal rings
    const ringPrimaryGeo = new THREE.TorusGeometry(2.05, 0.055, 24, 96);
    const ringPrimaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#cbd5e1'),
      metalness: 0.88,
      roughness: 0.22,
    });
    const ringPrimary = new THREE.Mesh(ringPrimaryGeo, ringPrimaryMat);
    ringPrimary.rotation.set(Math.PI / 3, Math.PI / 6, 0);
    assembly.add(ringPrimary);
    disposables.push(ringPrimaryGeo, ringPrimaryMat);

    const ringSecondaryGeo = new THREE.TorusGeometry(2.45, 0.036, 20, 96);
    const ringSecondaryMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#4f46e5'),
      metalness: 0.78,
      roughness: 0.28,
    });
    const ringSecondary = new THREE.Mesh(ringSecondaryGeo, ringSecondaryMat);
    ringSecondary.rotation.set(-Math.PI / 4, Math.PI / 3, 0);
    assembly.add(ringSecondary);
    disposables.push(ringSecondaryGeo, ringSecondaryMat);

    // 4. Five milestone orbital nodes representing the 5 sequential internship levels
    const nodeGeo = new THREE.SphereGeometry(0.145, 24, 24);
    const nodeColors = ['#0a66c2', '#4f46e5', '#057642', '#0284c7', '#1e293b'];
    const milestoneNodes: Array<{
      mesh: THREE.Mesh;
      radius: number;
      speed: number;
      phase: number;
      tilt: number;
    }> = [];

    nodeColors.forEach((hex, idx) => {
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        metalness: 0.45,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(nodeGeo, mat);
      assembly.add(mesh);
      disposables.push(mat);
      milestoneNodes.push({
        mesh,
        radius: idx % 2 === 0 ? 2.05 : 2.45,
        speed: 0.35 + idx * 0.06,
        phase: (idx * Math.PI * 2) / 5,
        tilt: idx % 2 === 0 ? 0.65 : -0.55,
      });
    });
    disposables.push(nodeGeo);

    // Pointer interaction target (damped smoothly)
    const targetRot = { x: 0.12, y: 0 };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      targetRot.y = nx * 0.42;
      targetRot.x = 0.12 + ny * 0.24;
    };
    const handlePointerLeave = () => {
      targetRot.x = 0.12;
      targetRot.y = 0;
    };

    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave);

    // ResizeObserver for crisp responsive sizing
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (!renderer || !camera) return;
        const w = Math.max(entry.contentRect.width, 280);
        const h = Math.max(entry.contentRect.height, 280);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }
    });
    resizeObserver.observe(container);

    let lastTime = performance.now();
    let elapsed = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      if (!renderer || !scene || !camera) return;

      assembly.rotation.x = THREE.MathUtils.damp(assembly.rotation.x, targetRot.x, 4.5, dt);
      assembly.rotation.y = THREE.MathUtils.damp(assembly.rotation.y, targetRot.y, 4.5, dt);

      coreMesh.rotation.y += dt * 0.28;
      coreMesh.rotation.x += dt * 0.14;
      innerHub.rotation.y -= dt * 0.45;
      cageLines.rotation.y -= dt * 0.12;

      ringPrimary.rotation.z += dt * 0.18;
      ringSecondary.rotation.z -= dt * 0.14;

      for (let i = 0; i < milestoneNodes.length; i++) {
        const n = milestoneNodes[i];
        const angle = elapsed * n.speed + n.phase;
        const x = Math.cos(angle) * n.radius;
        const z = Math.sin(angle) * n.radius;
        const y = Math.sin(angle + n.phase) * n.radius * n.tilt;
        n.mesh.position.set(x, y, z);
      }

      assembly.position.y = Math.sin(elapsed * 1.1) * 0.08;
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);

      disposables.forEach((d) => {
        try {
          d.dispose();
        } catch {}
      });
      if (envRenderTarget) envRenderTarget.dispose();
      if (roomEnv) roomEnv.dispose();
      if (pmremGenerator) pmremGenerator.dispose();
      if (renderer) {
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      }
    };
  }, [useFallback]);

  if (useFallback) {
    return <StaticSceneFallback />;
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[320px] sm:h-[380px] lg:h-[420px] rounded-2xl border border-slate-200/80 bg-gradient-to-br from-slate-50 via-white to-blue-50/50 overflow-hidden shadow-xs"
      aria-label="Interactive 3D visualization of VirIntern 5-milestone skill engine"
    />
  );
};

export default Hero3DScene;
