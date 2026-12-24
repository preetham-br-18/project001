import * as THREE from 'three';

export interface WebGLCapabilityReport {
  supported: boolean;
  isSoftwareGl: boolean;
  isReducedMotion: boolean;
  isMobile: boolean;
  isTouch: boolean;
}

export function detectWebGLCapabilities(): WebGLCapabilityReport {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      isSoftwareGl: true,
      isReducedMotion: true,
      isMobile: false,
      isTouch: false,
    };
  }

  const isReducedMotion = Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  const isMobile = window.innerWidth < 768;
  const isTouch = Boolean(
    window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window
  );

  let supported = false;
  let isSoftwareGl = false;

  try {
    const probe = document.createElement('canvas');
    const gl =
      (probe.getContext('webgl2', {
        antialias: true,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null) ||
      (probe.getContext('webgl', { antialias: true }) as WebGLRenderingContext | null);

    if (gl) {
      supported = true;
      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      const param = debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpuName = String(gl.getParameter(param) || '');
      isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software Rasterizer|Basic Render/i.test(
        gpuName
      );
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    supported = false;
    isSoftwareGl = true;
  }

  return {
    supported,
    isSoftwareGl,
    isReducedMotion,
    isMobile,
    isTouch,
  };
}

export function applyTextureSharpness(
  texture: THREE.Texture,
  renderer: THREE.WebGLRenderer,
  srgb = true
): THREE.Texture {
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  return texture;
}

export function createRadialParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2
    );
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.32, 'rgba(125, 211, 252, 0.85)');
    grad.addColorStop(0.7, 'rgba(14, 165, 233, 0.25)');
    grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRoundedCardTexture(opts: {
  kicker: string;
  title: string;
  metric: string;
  subline: string;
  accentHex?: string;
  dark?: boolean;
}): THREE.CanvasTexture {
  const width = 512;
  const height = 320;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const accent = opts.accentHex || '#38BDF8';
  const dark = opts.dark ?? true;

  if (ctx) {
    // Card base
    ctx.fillStyle = dark ? '#0A162E' : '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Subtle radial top accent
    const g = ctx.createRadialGradient(width * 0.85, height * 0.1, 10, width * 0.85, height * 0.1, 280);
    g.addColorStop(0, dark ? 'rgba(56, 189, 248, 0.24)' : 'rgba(10, 102, 194, 0.12)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);

    // Border inset
    ctx.strokeStyle = dark ? 'rgba(125, 211, 252, 0.35)' : 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, width - 20, height - 20);

    // Accent strip
    ctx.fillStyle = accent;
    ctx.fillRect(32, 34, 56, 6);

    // Kicker
    ctx.fillStyle = accent;
    ctx.font = 'bold 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.kicker.toUpperCase(), 32, 74);

    // Title
    ctx.fillStyle = dark ? '#F8FAFC' : '#0F172A';
    ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.title, 32, 128);

    // Metric block
    ctx.fillStyle = dark ? 'rgba(15, 34, 74, 0.9)' : '#F1F5F9';
    ctx.fillRect(32, 164, width - 64, 76);
    ctx.strokeStyle = dark ? 'rgba(56, 189, 248, 0.28)' : 'rgba(203, 213, 225, 0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 164, width - 64, 76);

    ctx.fillStyle = dark ? '#38BDF8' : '#0A66C2';
    ctx.font = '800 28px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.metric, 50, 212);

    // Subline
    ctx.fillStyle = dark ? '#94A3B8' : '#475569';
    ctx.font = '600 19px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.subline, 32, 278);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createLaptopDashboardTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 640;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Slate dark UI canvas
    ctx.fillStyle = '#071124';
    ctx.fillRect(0, 0, width, height);

    // Top bar
    ctx.fillStyle = '#0D1D3B';
    ctx.fillRect(0, 0, width, 64);
    ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('VirIntern Workspace', 74, 39);

    // Progress Header Card
    ctx.fillStyle = '#102448';
    ctx.fillRect(36, 92, width - 72, 152);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 92, width - 72, 152);

    ctx.fillStyle = '#38BDF8';
    ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('FULL-STACK ENGINEERING TRACK · 5 SEQUENTIAL MILESTONES', 64, 132);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 30px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('80% Milestone Mastery Verified', 64, 174);

    // Progress Bar
    ctx.fillStyle = '#1E3A68';
    ctx.fillRect(64, 198, 660, 16);
    const barGrad = ctx.createLinearGradient(64, 198, 600, 198);
    barGrad.addColorStop(0, '#0A66C2');
    barGrad.addColorStop(1, '#38BDF8');
    ctx.fillStyle = barGrad;
    ctx.fillRect(64, 198, 528, 16);

    // Ring gauge on right of header card
    ctx.strokeStyle = '#1E3A68';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(886, 168, 46, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(886, 168, 46, -Math.PI / 2, -Math.PI / 2 + Math.PI * 1.6);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('80%', 864, 176);

    // 4 Task Milestone Tiles
    const milestones = [
      { label: 'Task 1', title: 'Onboarding', status: 'Verified · 96/100', color: '#10B981' },
      { label: 'Task 2', title: 'Architecture', status: 'Verified · 92/100', color: '#10B981' },
      { label: 'Task 3', title: 'API Integration', status: 'Verified · 94/100', color: '#10B981' },
      { label: 'Task 4', title: 'CI/CD & Security', status: 'Verified · 91/100', color: '#10B981' },
    ];
    milestones.forEach((m, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 36 + col * 484;
      const y = 272 + row * 164;
      ctx.fillStyle = '#0D1E3D';
      ctx.fillRect(x, y, 466, 144);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(x, y, 466, 144);

      ctx.fillStyle = '#38BDF8';
      ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(m.label.toUpperCase(), x + 26, y + 38);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(m.title, x + 26, y + 76);

      ctx.fillStyle = m.color;
      ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(m.status, x + 26, y + 114);
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (ctx) {
    drawOfficialLogoIconOnCanvas(ctx, 28, 16, 32, () => {
      tex.needsUpdate = true;
    });
  }
  return tex;
}

let cachedBrandLogoImg: HTMLImageElement | null = null;
let brandLogoCallbacks: Array<() => void> = [];
let brandLogoLoading = false;

export function drawOfficialLogoIconOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  onDrawn?: () => void
): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  if (cachedBrandLogoImg && cachedBrandLogoImg.complete && cachedBrandLogoImg.naturalWidth > 0) {
    ctx.drawImage(cachedBrandLogoImg, x, y, size, size);
    onDrawn?.();
    return;
  }
  brandLogoCallbacks.push(() => {
    if (cachedBrandLogoImg) {
      ctx.drawImage(cachedBrandLogoImg, x, y, size, size);
      onDrawn?.();
    }
  });
  if (brandLogoLoading) return;
  brandLogoLoading = true;
  const img = new Image();
  img.onload = () => {
    cachedBrandLogoImg = img;
    const cbs = brandLogoCallbacks;
    brandLogoCallbacks = [];
    cbs.forEach((fn) => fn());
  };
  img.onerror = () => {
    brandLogoLoading = false;
    brandLogoCallbacks = [];
  };
  img.src = '/favicon.png';
}

export function createCertificateTexture(opts?: {
  recipient?: string;
  domain?: string;
  certId?: string;
}): THREE.CanvasTexture {
  const width = 1024;
  const height = 700;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Subtle satin off-white parchment canvas
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#FFFFFF');
    bg.addColorStop(0.55, '#F8FAFC');
    bg.addColorStop(1, '#EFF6FF');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Outer deep navy architectural frame
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, width - 48, height - 48);

    // Inner cyan-blue hairline frame
    ctx.strokeStyle = '#0A66C2';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(42, 42, width - 84, height - 84);

    // Top-left VirIntern crest (official icon drawn on load)
    ctx.fillStyle = '#0F172A';
    ctx.font = '800 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('VirIntern', 144, 108);
    ctx.fillStyle = '#475569';
    ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('OFFICIAL VERIFIED CREDENTIAL', 144, 130);

    // Certificate ID top-right
    ctx.fillStyle = '#0A66C2';
    ctx.font = '700 16px monospace';
    ctx.fillText(opts?.certId || 'VI-2026-ENG-904812', 710, 108);

    // Center headline
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0A66C2';
    ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('CERTIFICATE OF COMPLETION', width / 2, 210);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'italic 700 54px "Playfair Display", Georgia, serif';
    ctx.fillText(opts?.recipient || 'Verified Engineering Fellow', width / 2, 290);

    // Gold/cyan rule
    const ruleGrad = ctx.createLinearGradient(260, 0, width - 260, 0);
    ruleGrad.addColorStop(0, 'rgba(10,102,194,0.1)');
    ruleGrad.addColorStop(0.5, '#0A66C2');
    ruleGrad.addColorStop(1, 'rgba(6,182,212,0.1)');
    ctx.fillStyle = ruleGrad;
    ctx.fillRect(260, 322, width - 520, 3);

    ctx.fillStyle = '#334155';
    ctx.font = '500 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      'Successfully completed all 5 sequential rubric-verified milestones in',
      width / 2,
      382
    );

    ctx.fillStyle = '#0A66C2';
    ctx.font = '800 32px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(opts?.domain || 'AI & Full-Stack Software Engineering', width / 2, 434);

    // Footer signatures & holographic badge ring
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = 'italic 600 26px "Playfair Display", Georgia, serif';
    ctx.fillText('VirIntern Mentorship Board', 96, 560);
    ctx.fillStyle = '#64748B';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('AUTHORIZED PROGRAM SIGNATORY · 100% RUBRIC VERIFIED', 96, 590);

    // Verification seal
    ctx.beginPath();
    ctx.arc(845, 552, 54, 0, Math.PI * 2);
    ctx.fillStyle = '#0A66C2';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#38BDF8';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('VERIFIED', 845, 548);
    ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('100 / 100', 845, 568);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (ctx) {
    drawOfficialLogoIconOnCanvas(ctx, 76, 76, 52, () => {
      tex.needsUpdate = true;
    });
  }
  return tex;
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const anyObj = obj as any;
    if (anyObj.geometry && typeof anyObj.geometry.dispose === 'function') {
      anyObj.geometry.dispose();
    }
    const disposeMat = (m: any) => {
      if (!m) return;
      const texKeys = [
        'map',
        'emissiveMap',
        'roughnessMap',
        'metalnessMap',
        'normalMap',
        'alphaMap',
        'aoMap',
        'clearcoatMap',
        'transmissionMap',
      ];
      texKeys.forEach((k) => {
        if (m[k] && typeof m[k].dispose === 'function') {
          m[k].dispose();
        }
      });
      if (typeof m.dispose === 'function') {
        m.dispose();
      }
    };
    if (Array.isArray(anyObj.material)) {
      anyObj.material.forEach(disposeMat);
    } else if (anyObj.material) {
      disposeMat(anyObj.material);
    }
  });
}
