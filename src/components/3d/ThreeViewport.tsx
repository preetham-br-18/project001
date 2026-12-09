import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  WebGLCapabilityReport,
  detectWebGLCapabilities,
  disposeObject3D,
} from './threeHelpers';

export interface SceneBuildContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  capabilities: WebGLCapabilityReport;
  disposables: Array<{ dispose: () => void }>;
}

export interface SceneFrameState {
  elapsed: number;
  dt: number;
  pointerX: number;
  pointerY: number;
  pointerActive: boolean;
  scrollProgress: number;
  dragYaw: number;
  dragPitch: number;
}

export type SceneBuilder = (
  ctx: SceneBuildContext
) => (frame: SceneFrameState) => void;

interface ThreeViewportProps {
  setupScene: SceneBuilder;
  fallback: React.ReactNode;
  className?: string;
  ariaLabel: string;
  fov?: number;
  cameraPosition?: [number, number, number];
  scrollProgressRef?: React.MutableRefObject<number>;
  backgroundHex?: number | null;
  enableDragRotate?: boolean;
  sceneVersionKey?: string | number;
}

export const ThreeViewport: React.FC<ThreeViewportProps> = ({
  setupScene,
  fallback,
  className = '',
  ariaLabel,
  fov = 38,
  cameraPosition = [0, 0.35, 7.6],
  scrollProgressRef,
  backgroundHex = null,
  enableDragRotate = true,
  sceneVersionKey = 'v1',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const setupRef = useRef(setupScene);
  setupRef.current = setupScene;

  const [capabilities] = useState<WebGLCapabilityReport>(() =>
    detectWebGLCapabilities()
  );
  const [contextFailed, setContextFailed] = useState<boolean>(
    () => !capabilities.supported || capabilities.isReducedMotion
  );

  useEffect(() => {
    if (contextFailed) return;
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let pmremGenerator: THREE.PMREMGenerator | null = null;
    let roomEnv: RoomEnvironment | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let frameId = 0;
    let disposed = false;
    let isVisible = true;
    const disposables: Array<{ dispose: () => void }> = [];

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !capabilities.isSoftwareGl,
        alpha: backgroundHex === null,
        powerPreference: 'high-performance',
      });
    } catch {
      setContextFailed(true);
      return;
    }

    const maxDpr = capabilities.isSoftwareGl
      ? 1
      : capabilities.isMobile
      ? 1.5
      : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = false;
    if (backgroundHex !== null) {
      renderer.setClearColor(backgroundHex, 1);
    }

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'pan-y';
    container.appendChild(canvas);

    scene = new THREE.Scene();
    const width = Math.max(container.clientWidth, 280);
    const height = Math.max(container.clientHeight, 240);
    camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 100);
    camera.position.set(cameraPosition[0], cameraPosition[1], cameraPosition[2]);
    renderer.setSize(width, height, false);

    // Studio reflection map via RoomEnvironment on all hardware tiers
    pmremGenerator = new THREE.PMREMGenerator(renderer);
    roomEnv = new RoomEnvironment();
    envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;

    const updateFrame = setupRef.current({
      scene,
      camera,
      renderer,
      capabilities,
      disposables,
    });

    if (!capabilities.isSoftwareGl) {
      try {
        renderer.compile(scene, camera);
      } catch {
        // Non-fatal shader pre-warm
      }
    }

    // Pointer & gentle drag tracking (non-blocking for vertical page scroll)
    const pointerState = {
      x: 0,
      y: 0,
      active: false,
      dragging: false,
      lastClientX: 0,
      lastClientY: 0,
      dragYaw: 0,
      dragPitch: 0,
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!enableDragRotate) return;
      pointerState.dragging = true;
      pointerState.lastClientX = e.clientX;
      pointerState.lastClientY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') {
        const rect = container.getBoundingClientRect();
        if (rect.width && rect.height) {
          pointerState.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
          pointerState.y = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
          pointerState.active = true;
        }
      }
      if (pointerState.dragging && enableDragRotate) {
        const dx = e.clientX - pointerState.lastClientX;
        const dy = e.clientY - pointerState.lastClientY;
        pointerState.lastClientX = e.clientX;
        pointerState.lastClientY = e.clientY;
        pointerState.dragYaw = THREE.MathUtils.clamp(
          pointerState.dragYaw + dx * 0.006,
          -0.95,
          0.95
        );
        pointerState.dragPitch = THREE.MathUtils.clamp(
          pointerState.dragPitch + dy * 0.004,
          -0.45,
          0.45
        );
      }
    };

    const onPointerUp = () => {
      pointerState.dragging = false;
    };

    const onPointerLeave = () => {
      pointerState.active = false;
      pointerState.dragging = false;
    };

    container.addEventListener('pointerdown', onPointerDown, { passive: true });
    container.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const onContextLost = (e: Event) => {
      e.preventDefault();
      isVisible = false;
    };
    const onContextRestored = () => {
      isVisible = true;
      scheduleNextFrame();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (!renderer || !camera || disposed) return;
        const w = Math.max(entry.contentRect.width, 260);
        const h = Math.max(entry.contentRect.height, 220);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      }
    });
    resizeObserver.observe(container);

    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      if (disposed || !renderer) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          try {
            if (sync) gl.deleteSync(sync);
          } catch {}
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    function scheduleNextFrame() {
      if (disposed || !isVisible) return;
      if (capabilities.isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    function tick() {
      if (disposed || !isVisible || !renderer || !scene || !camera) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      // Gently relax manual drag offsets back toward neutral when released
      if (!pointerState.dragging) {
        pointerState.dragYaw = THREE.MathUtils.damp(pointerState.dragYaw, 0, 1.8, dt);
        pointerState.dragPitch = THREE.MathUtils.damp(pointerState.dragPitch, 0, 1.8, dt);
      }

      updateFrame({
        elapsed,
        dt,
        pointerX: pointerState.x,
        pointerY: pointerState.y,
        pointerActive: pointerState.active,
        scrollProgress: scrollProgressRef ? scrollProgressRef.current : 0,
        dragYaw: pointerState.dragYaw,
        dragPitch: pointerState.dragPitch,
      });

      renderer.render(scene, camera);
      scheduleNextFrame();
    }

    // Visibility-aware loop: pauses completely when scrolled out of viewport
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible && !isVisible) {
          isVisible = true;
          lastTime = performance.now();
          scheduleNextFrame();
        } else if (!visible) {
          isVisible = false;
          cancelAnimationFrame(frameId);
          clearTimeout(frameId);
        }
      },
      { threshold: 0.02 }
    );
    intersectionObserver.observe(container);

    // Draw initial frame immediately
    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      if (scene) disposeObject3D(scene);
      disposables.forEach((d) => {
        try {
          d.dispose();
        } catch {}
      });
      if (envTarget) envTarget.dispose();
      if (roomEnv) roomEnv.dispose();
      if (pmremGenerator) pmremGenerator.dispose();
      if (renderer) {
        renderer.dispose();
        if (canvas.parentNode === container) {
          container.removeChild(canvas);
        }
      }
    };
  }, [contextFailed, fov, backgroundHex, enableDragRotate, sceneVersionKey]);

  if (contextFailed) {
    return <>{fallback}</>;
  }

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-hidden select-none ${className}`}
      aria-label={ariaLabel}
    />
  );
};
