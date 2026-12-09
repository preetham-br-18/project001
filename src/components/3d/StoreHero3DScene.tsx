import React, { useMemo } from 'react';
import * as THREE from 'three';
import { BookOpen, Sparkles, Layers } from 'lucide-react';
import { ThreeViewport, SceneBuilder } from './ThreeViewport';
import {
  applyTextureSharpness,
  createRadialParticleTexture,
} from './threeHelpers';

export interface StoreShowcaseBookMeta {
  title: string;
  category: string;
  formatLabel?: string;
}

interface StoreHero3DSceneProps {
  featuredBooks?: StoreShowcaseBookMeta[];
  className?: string;
}

const DEFAULT_SHOWCASE_BOOKS: StoreShowcaseBookMeta[] = [
  {
    title: 'Interview Mastery Playbook',
    category: 'Interview Preparation',
    formatLabel: 'Digital Ebook',
  },
  {
    title: 'Campus Placement Blueprint',
    category: 'Placement Preparation',
    formatLabel: 'Prep Kit',
  },
  {
    title: 'Applied AI Systems Handbook',
    category: 'AI and Machine Learning',
    formatLabel: 'Technical Guide',
  },
];

function wrapBookTitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 3 ? `${last.slice(0, -1)}…` : last;
  }
  return lines;
}

function createEbookCoverTexture(opts: {
  title: string;
  category: string;
  formatLabel: string;
  palette: 'cobalt' | 'indigo' | 'cyan';
}): THREE.CanvasTexture {
  const width = 512;
  const height = 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const palettes = {
    cobalt: {
      bgStart: '#06142E',
      bgEnd: '#0A3B7A',
      accent: '#38BDF8',
      ribbon: '#0A66C2',
      glow: 'rgba(56, 189, 248, 0.36)',
    },
    indigo: {
      bgStart: '#0D1036',
      bgEnd: '#2B2475',
      accent: '#818CF8',
      ribbon: '#4F46E5',
      glow: 'rgba(129, 140, 248, 0.34)',
    },
    cyan: {
      bgStart: '#041B2D',
      bgEnd: '#0C4A6E',
      accent: '#22D3EE',
      ribbon: '#0284C7',
      glow: 'rgba(34, 211, 238, 0.34)',
    },
  };
  const theme = palettes[opts.palette];

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, theme.bgStart);
    grad.addColorStop(1, theme.bgEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle geometric orb reflection
    const orb = ctx.createRadialGradient(width * 0.78, height * 0.22, 16, width * 0.78, height * 0.22, 260);
    orb.addColorStop(0, theme.glow);
    orb.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, width, height);

    // Subtle architectural grid rules
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1.5;
    for (let x = 44; x < width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 60; y < height; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Left spine crease groove
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(22, 0, 3, height);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
    ctx.fillRect(16, 0, 6, height);

    // Inner editorial border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 36, width - 74, height - 72);

    // Brand mark + VirIntern Store header
    ctx.fillStyle = theme.accent;
    ctx.fillRect(62, 62, 42, 42);
    ctx.fillStyle = '#041226';
    ctx.font = '800 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('VI', 72, 90);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 17px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('VIRINTERN STORE', 118, 88);

    // Category label pill
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(62, 136, Math.min(360, opts.category.length * 11 + 36), 36);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(62, 136, Math.min(360, opts.category.length * 11 + 36), 36);

    ctx.fillStyle = theme.accent;
    ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.category.toUpperCase().slice(0, 30), 78, 160);

    // Book title
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 40px "Plus Jakarta Sans", system-ui, sans-serif';
    const titleLines = wrapBookTitle(ctx, opts.title, width - 132, 4);
    titleLines.forEach((line, idx) => {
      ctx.fillText(line, 62, 248 + idx * 52);
    });

    // Abstract layered graphic badge in lower-mid section
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(width - 130, 500, 62, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(width - 130, 500, 82, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = theme.ribbon;
    ctx.fillRect(62, 540, 110, 6);

    // Format + Edition footer
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(opts.formatLabel.toUpperCase(), 62, 608);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.font = '500 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('Structured Study & Career Resource', 62, 638);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function build3DBookMesh(opts: {
  title: string;
  category: string;
  formatLabel: string;
  palette: 'cobalt' | 'indigo' | 'cyan';
  renderer: THREE.WebGLRenderer;
  disposables: Array<{ dispose: () => void }>;
}): THREE.Group {
  const bookGroup = new THREE.Group();
  const bookW = 1.65;
  const bookH = 2.34;
  const bookD = 0.22;

  const coverTex = applyTextureSharpness(
    createEbookCoverTexture({
      title: opts.title,
      category: opts.category,
      formatLabel: opts.formatLabel,
      palette: opts.palette,
    }),
    opts.renderer,
    true
  );
  opts.disposables.push(coverTex);

  const spineColors = {
    cobalt: 0x093b7a,
    indigo: 0x2e2782,
    cyan: 0x0e557e,
  };

  // Cream-white page block slightly inset inside hardcover
  const pagesGeo = new THREE.BoxGeometry(bookW - 0.06, bookH - 0.08, bookD - 0.04);
  const pagesMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.85,
    metalness: 0.02,
  });
  const pagesMesh = new THREE.Mesh(pagesGeo, pagesMat);
  pagesMesh.position.set(0.02, 0, 0);
  bookGroup.add(pagesMesh);

  // Front hardcover face
  const coverBoardGeo = new THREE.BoxGeometry(bookW, bookH, 0.032);
  const boardEdgeMat = new THREE.MeshStandardMaterial({
    color: spineColors[opts.palette],
    roughness: 0.35,
    metalness: 0.45,
  });
  const frontFaceMat = new THREE.MeshStandardMaterial({
    map: coverTex,
    roughness: 0.28,
    metalness: 0.16,
  });
  const frontBoard = new THREE.Mesh(coverBoardGeo, [
    boardEdgeMat,
    boardEdgeMat,
    boardEdgeMat,
    boardEdgeMat,
    frontFaceMat,
    boardEdgeMat,
  ]);
  frontBoard.position.set(0, 0, bookD / 2 - 0.014);
  bookGroup.add(frontBoard);

  // Back hardcover face
  const backBoard = new THREE.Mesh(coverBoardGeo, boardEdgeMat);
  backBoard.position.set(0, 0, -bookD / 2 + 0.014);
  bookGroup.add(backBoard);

  // Rounded-feel metallic spine
  const spineGeo = new THREE.BoxGeometry(0.06, bookH, bookD);
  const spineMat = new THREE.MeshStandardMaterial({
    color: spineColors[opts.palette],
    roughness: 0.25,
    metalness: 0.65,
  });
  const spineMesh = new THREE.Mesh(spineGeo, spineMat);
  spineMesh.position.set(-bookW / 2 + 0.02, 0, 0);
  bookGroup.add(spineMesh);

  return bookGroup;
}

export const StoreHero3DScene: React.FC<StoreHero3DSceneProps> = ({
  featuredBooks,
  className = '',
}) => {
  const booksForScene = useMemo(() => {
    const source = featuredBooks && featuredBooks.length > 0 ? featuredBooks : DEFAULT_SHOWCASE_BOOKS;
    return [
      source[0] || DEFAULT_SHOWCASE_BOOKS[0],
      source[1] || source[0] || DEFAULT_SHOWCASE_BOOKS[1],
      source[2] || source[0] || DEFAULT_SHOWCASE_BOOKS[2],
    ];
  }, [featuredBooks]);

  const sceneKey = useMemo(
    () => booksForScene.map((b) => `${b.title}|${b.category}`).join('::'),
    [booksForScene]
  );

  const setupScene: SceneBuilder = ({ scene, camera, renderer, capabilities, disposables }) => {
    const root = new THREE.Group();
    scene.add(root);

    // Studio key, rim, and fill lights
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.65);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.55);
    keyLight.position.set(4.5, 5.5, 6);
    scene.add(keyLight);

    const cyanRim = new THREE.DirectionalLight(0x38bdf8, 1.45);
    cyanRim.position.set(-5, 2.5, -3);
    scene.add(cyanRim);

    const indigoFill = new THREE.PointLight(0x6366f1, 1.6, 16);
    indigoFill.position.set(2.5, -2, 3.5);
    scene.add(indigoFill);

    // Center focal book + two flanking angled books
    const primaryBook = build3DBookMesh({
      title: booksForScene[0].title,
      category: booksForScene[0].category,
      formatLabel: booksForScene[0].formatLabel || 'Digital Edition',
      palette: 'cobalt',
      renderer,
      disposables,
    });
    primaryBook.position.set(0, 0.08, 0.55);
    primaryBook.rotation.set(-0.04, -0.22, 0.02);
    root.add(primaryBook);

    const leftBook = build3DBookMesh({
      title: booksForScene[1].title,
      category: booksForScene[1].category,
      formatLabel: booksForScene[1].formatLabel || 'Study Guide',
      palette: 'indigo',
      renderer,
      disposables,
    });
    leftBook.scale.setScalar(0.78);
    leftBook.position.set(-1.95, -0.18, -0.65);
    leftBook.rotation.set(0.05, 0.36, -0.06);
    root.add(leftBook);

    const rightBook = build3DBookMesh({
      title: booksForScene[2].title,
      category: booksForScene[2].category,
      formatLabel: booksForScene[2].formatLabel || 'Resource Kit',
      palette: 'cyan',
      renderer,
      disposables,
    });
    rightBook.scale.setScalar(0.78);
    rightBook.position.set(1.95, 0.14, -0.65);
    rightBook.rotation.set(-0.05, -0.42, 0.05);
    root.add(rightBook);

    // Sleek orbital telemetry rings around the book cluster
    const ringGeo = new THREE.TorusGeometry(2.85, 0.015, 12, 96);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.42,
      roughness: 0.2,
      metalness: 0.8,
    });
    const outerRing = new THREE.Mesh(ringGeo, ringMat);
    outerRing.rotation.set(Math.PI * 0.42, 0.14, 0);
    outerRing.position.set(0, -0.35, -0.2);
    root.add(outerRing);

    // Subtle floating luminosity dust
    const particleCount = capabilities.isMobile ? 28 : 54;
    const positions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 8.2;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 4.6;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 4.5 - 0.8;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const particleTex = createRadialParticleTexture();
    disposables.push(particleTex);
    const particleMat = new THREE.PointsMaterial({
      size: 0.11,
      map: particleTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    root.add(particles);

    return (frame) => {
      const t = frame.elapsed;
      const targetYaw = (frame.pointerActive ? frame.pointerX * 0.24 : 0) + frame.dragYaw;
      const targetPitch = (frame.pointerActive ? -frame.pointerY * 0.14 : 0) + frame.dragPitch;

      root.rotation.y = THREE.MathUtils.damp(root.rotation.y, targetYaw, 3.2, frame.dt);
      root.rotation.x = THREE.MathUtils.damp(root.rotation.x, targetPitch, 3.2, frame.dt);

      primaryBook.position.y = 0.08 + Math.sin(t * 1.15) * 0.11;
      primaryBook.rotation.y = -0.22 + Math.sin(t * 0.6) * 0.12;

      leftBook.position.y = -0.18 + Math.sin(t * 1.0 + 1.4) * 0.09;
      leftBook.rotation.y = 0.36 + Math.cos(t * 0.55) * 0.1;

      rightBook.position.y = 0.14 + Math.sin(t * 1.05 + 2.6) * 0.1;
      rightBook.rotation.y = -0.42 + Math.sin(t * 0.5 + 1.1) * 0.1;

      outerRing.rotation.z = t * 0.14;
      particles.rotation.y = t * 0.03;

      camera.lookAt(0, 0, 0);
    };
  };

  const fallback = (
    <div className="relative w-full h-full flex items-center justify-center p-6">
      <div className="relative flex items-center justify-center gap-4">
        <div className="hidden sm:flex w-36 h-52 rounded-xl bg-gradient-to-br from-indigo-950 via-indigo-800 to-blue-900 border border-indigo-400/35 shadow-2xl p-4 flex-col justify-between transform -rotate-6 translate-y-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
            {booksForScene[1].category}
          </span>
          <p className="text-sm font-extrabold text-white leading-snug line-clamp-3">
            {booksForScene[1].title}
          </p>
          <Layers className="w-4 h-4 text-indigo-300" />
        </div>
        <div className="w-44 h-64 rounded-xl bg-gradient-to-br from-slate-950 via-blue-900 to-cyan-900 border border-cyan-400/45 shadow-2xl shadow-cyan-500/20 p-5 flex flex-col justify-between z-10">
          <div className="flex items-center justify-between">
            <span className="px-2 py-0.5 rounded bg-cyan-400/20 text-cyan-200 text-[10px] font-bold uppercase tracking-wider">
              VirIntern Store
            </span>
            <Sparkles className="w-4 h-4 text-cyan-300" />
          </div>
          <div>
            <p className="text-[11px] font-semibold text-cyan-300 uppercase tracking-wider mb-1">
              {booksForScene[0].category}
            </p>
            <p className="text-base font-extrabold text-white leading-snug line-clamp-3">
              {booksForScene[0].title}
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300 font-semibold">
            <BookOpen className="w-3.5 h-3.5 text-cyan-300" />
            <span>{booksForScene[0].formatLabel || 'Digital Ebook'}</span>
          </div>
        </div>
        <div className="hidden sm:flex w-36 h-52 rounded-xl bg-gradient-to-br from-slate-900 via-cyan-900 to-blue-950 border border-cyan-400/30 shadow-2xl p-4 flex-col justify-between transform rotate-6 translate-y-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
            {booksForScene[2].category}
          </span>
          <p className="text-sm font-extrabold text-white leading-snug line-clamp-3">
            {booksForScene[2].title}
          </p>
          <BookOpen className="w-4 h-4 text-cyan-300" />
        </div>
      </div>
    </div>
  );

  return (
    <div className={`relative w-full h-full min-h-[290px] sm:min-h-[360px] ${className}`}>
      <ThreeViewport
        setupScene={setupScene}
        fallback={fallback}
        ariaLabel="Interactive 3D VirIntern Store digital ebooks showcase"
        fov={37}
        cameraPosition={[0, 0.25, 6.2]}
        enableDragRotate={true}
        sceneVersionKey={sceneKey}
      />
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-slate-950/60 border border-white/15 backdrop-blur-md text-[11px] font-medium text-sky-200/90 whitespace-nowrap">
        Drag to rotate 3D editions
      </div>
    </div>
  );
};

export default StoreHero3DScene;
