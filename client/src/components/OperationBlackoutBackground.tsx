import React, { useEffect, useRef } from 'react';
import './OperationBlackoutBackground.css';

export const ANIMATION_SETTINGS = {
  palette: {
    deepNavy: '#080D18',
    nearBlack: '#050810',
    blueGrey: '#142334',
    neuralGreen: '#00FF9C',
    aiCyan: '#00E5FF',
    electricBlue: '#3987FF',
    whiteHighlight: '#E6F1FF'
  },
  pointCloud: {
    baseCount: 120,
    rotationSpeedY: 0.045,
    rotationSpeedX: 0.018,
    perspective: 760,
    radiusZ: 340
  },
  neuralGraph: {
    baseNodeCount: 52,
    maxConnectionDist: 215,
    driftSpeed: 0.16,
    pulseSpawnInterval: 1.15,
    pulseSpeed: 0.48,
    maxActivePulses: 12
  },
  dataStreams: {
    pathwayCount: 5,
    particlesPerPathway: 4,
    baseSpeed: 0.055
  },
  lightWaves: {
    count: 3,
    speed: 0.08
  },
  parallax: {
    pointerStrength: 22,
    smoothing: 0.045
  },
  calmCenter: {
    radiusRatio: 0.34,
    minOpacityFactor: 0.28
  }
} as const;

interface OperationBlackoutBackgroundProps {
  zIndex?: number;
  reduceMotion?: boolean;
}

export const OperationBlackoutBackground: React.FC<OperationBlackoutBackgroundProps> = ({
  zIndex = 0,
  reduceMotion = false
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const reduceMotionPropRef = useRef(reduceMotion);
  reduceMotionPropRef.current = reduceMotion;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isReducedMotion = () => reducedMotionQuery.matches || reduceMotionPropRef.current;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let animFrameId: number | null = null;
    let lastTime = 0;
    let elapsedTime = 0;
    let isTabHidden = document.hidden;
    let pulseTimer = 0;

    const pointer = { targetX: 0, targetY: 0, currentX: 0, currentY: 0 };

    let cloudPoints: Array<{ x: number; y: number; z: number; size: number; color: string; alpha: number }> = [];
    let neuralNodes: Array<{
      baseX: number;
      baseY: number;
      x: number;
      y: number;
      ampX: number;
      ampY: number;
      freqX: number;
      freqY: number;
      phase: number;
      depth: number;
      radius: number;
      activation: number;
      accent: string;
    }> = [];
    let neuralEdges: Array<{ a: number; b: number; strength: number }> = [];
    let activePulses: Array<{ fromIdx: number; toIdx: number; progress: number; speed: number; color: string }> = [];
    let dataPathways: Array<{
      p0: { x: number; y: number };
      p1: { x: number; y: number };
      p2: { x: number; y: number };
      p3: { x: number; y: number };
      depth: number;
      particles: Array<{ t: number; speed: number; size: number; color: string }>;
    }> = [];
    let lightWaves: Array<{ phase: number; speed: number; color: string; radiusRatio: number }> = [];

    const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const hexToRgba = (hex: string, alpha: number) => {
      const clean = hex.replace('#', '');
      const r = parseInt(clean.substring(0, 2), 16);
      const g = parseInt(clean.substring(2, 4), 16);
      const b = parseInt(clean.substring(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(4)})`;
    };

    const getCalmCenterFactor = (x: number, y: number) => {
      const dist = Math.hypot(x - width * 0.5, y - height * 0.5);
      const calmRadius = Math.max(width, height) * ANIMATION_SETTINGS.calmCenter.radiusRatio;
      if (dist >= calmRadius) return 1;
      const t = dist / calmRadius;
      return lerp(ANIMATION_SETTINGS.calmCenter.minOpacityFactor, 1, t * t * (3 - 2 * t));
    };

    const getScaleFactor = () => clamp(Math.sqrt((width * height) / (1920 * 1080)), 0.45, 1.35);

    const initScene = () => {
      const scale = getScaleFactor();
      const { palette } = ANIMATION_SETTINGS;
      const colors = [palette.electricBlue, palette.aiCyan, palette.blueGrey, palette.neuralGreen, palette.whiteHighlight];

      const cloudCount = Math.round(ANIMATION_SETTINGS.pointCloud.baseCount * scale);
      cloudPoints = Array.from({ length: cloudCount }, (_, i) => {
        const isManifold = i < cloudCount * 0.72;
        let x3: number;
        let y3: number;
        let z3: number;
        if (isManifold) {
          const u = (i / (cloudCount * 0.72)) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
          const v = Math.random() * Math.PI * 2;
          const majorR = Math.min(width, height) * 0.36;
          const minorR = Math.min(width, height) * 0.11;
          x3 = (majorR + minorR * Math.cos(v)) * Math.cos(u);
          y3 = (majorR + minorR * Math.cos(v)) * Math.sin(u) * 0.65;
          z3 = minorR * Math.sin(v) * 1.4;
        } else {
          x3 = (Math.random() - 0.5) * width * 0.95;
          y3 = (Math.random() - 0.5) * height * 0.95;
          z3 = (Math.random() - 0.5) * ANIMATION_SETTINGS.pointCloud.radiusZ * 2;
        }
        const pick = Math.random();
        const color =
          pick > 0.92 ? colors[4] : pick > 0.78 ? colors[3] : pick > 0.48 ? colors[1] : pick > 0.25 ? colors[2] : colors[0];
        return { x: x3, y: y3, z: z3, size: 0.9 + Math.random() * 1.6, color, alpha: 0.18 + Math.random() * 0.45 };
      });

      const nodeCount = Math.round(ANIMATION_SETTINGS.neuralGraph.baseNodeCount * scale);
      neuralNodes = Array.from({ length: nodeCount }, () => {
        let nx = Math.random() * width;
        let ny = Math.random() * height;
        const dx = nx - width * 0.5;
        const dy = ny - height * 0.5;
        if (Math.hypot(dx, dy) / (Math.min(width, height) * 0.5) < 0.48 && Math.random() < 0.72) {
          const angle = Math.atan2(dy, dx);
          const push = Math.min(width, height) * (0.34 + Math.random() * 0.28);
          nx = width * 0.5 + Math.cos(angle) * push;
          ny = height * 0.5 + Math.sin(angle) * push;
        }
        return {
          baseX: nx,
          baseY: ny,
          x: nx,
          y: ny,
          ampX: 12 + Math.random() * 24,
          ampY: 12 + Math.random() * 24,
          freqX: 0.25 + Math.random() * 0.45,
          freqY: 0.22 + Math.random() * 0.45,
          phase: Math.random() * Math.PI * 2,
          depth: 0.35 + Math.random() * 0.65,
          radius: 1.5 + Math.random() * 2.0,
          activation: 0,
          accent: Math.random() > 0.45 ? palette.aiCyan : palette.neuralGreen
        };
      });

      activePulses = [];

      const pCount = ANIMATION_SETTINGS.dataStreams.pathwayCount;
      dataPathways = Array.from({ length: pCount }, (_, i) => ({
        p0: { x: -40, y: height * (0.12 + (i / pCount) * 0.76) },
        p1: { x: width * (0.25 + Math.random() * 0.15), y: height * (0.1 + Math.random() * 0.8) },
        p2: { x: width * (0.6 + Math.random() * 0.18), y: height * (0.1 + Math.random() * 0.8) },
        p3: { x: width + 40, y: height * (0.88 - (i / pCount) * 0.72) },
        depth: 0.25 + (i / pCount) * 0.45,
        particles: Array.from({ length: ANIMATION_SETTINGS.dataStreams.particlesPerPathway }, (_, j) => ({
          t: j / ANIMATION_SETTINGS.dataStreams.particlesPerPathway + Math.random() * 0.12,
          speed: ANIMATION_SETTINGS.dataStreams.baseSpeed * (0.75 + Math.random() * 0.55),
          size: 1.1 + Math.random() * 1.2,
          color: j % 2 === 0 ? palette.aiCyan : palette.neuralGreen
        }))
      }));

      const waveColors = [palette.electricBlue, palette.aiCyan, palette.blueGrey];
      lightWaves = Array.from({ length: ANIMATION_SETTINGS.lightWaves.count }, (_, i) => ({
        phase: i * ((Math.PI * 2) / ANIMATION_SETTINGS.lightWaves.count),
        speed: ANIMATION_SETTINGS.lightWaves.speed * (0.8 + i * 0.2),
        color: waveColors[i % waveColors.length],
        radiusRatio: 0.35 + i * 0.12
      }));
    };

    const cubicBezier = (
      p0: { x: number; y: number },
      p1: { x: number; y: number },
      p2: { x: number; y: number },
      p3: { x: number; y: number },
      t: number
    ) => {
      const u = 1 - t;
      return {
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
      };
    };

    const update = (dt: number) => {
      elapsedTime += dt;
      const targetX = pointer.targetX + Math.sin(elapsedTime * 0.18) * 0.28;
      const targetY = pointer.targetY + Math.cos(elapsedTime * 0.14) * 0.22;
      pointer.currentX = lerp(pointer.currentX, targetX, ANIMATION_SETTINGS.parallax.smoothing);
      pointer.currentY = lerp(pointer.currentY, targetY, ANIMATION_SETTINGS.parallax.smoothing);

      if (svgRef.current) {
        const sx = pointer.currentX * ANIMATION_SETTINGS.parallax.pointerStrength * 0.45;
        const sy = pointer.currentY * ANIMATION_SETTINGS.parallax.pointerStrength * 0.45;
        svgRef.current.style.transform = `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0)`;
      }

      const drift = ANIMATION_SETTINGS.neuralGraph.driftSpeed;
      for (const n of neuralNodes) {
        n.x =
          n.baseX +
          Math.sin(elapsedTime * n.freqX * drift + n.phase) * n.ampX +
          pointer.currentX * ANIMATION_SETTINGS.parallax.pointerStrength * n.depth;
        n.y =
          n.baseY +
          Math.cos(elapsedTime * n.freqY * drift + n.phase * 1.3) * n.ampY +
          pointer.currentY * ANIMATION_SETTINGS.parallax.pointerStrength * n.depth;
        n.activation = Math.max(0, n.activation - dt * 0.65);
      }

      const maxDist = ANIMATION_SETTINGS.neuralGraph.maxConnectionDist * getScaleFactor();
      const maxDistSq = maxDist * maxDist;
      neuralEdges = [];
      for (let i = 0; i < neuralNodes.length; i++) {
        for (let j = i + 1; j < neuralNodes.length; j++) {
          const dSq = (neuralNodes[i].x - neuralNodes[j].x) ** 2 + (neuralNodes[i].y - neuralNodes[j].y) ** 2;
          if (dSq < maxDistSq) neuralEdges.push({ a: i, b: j, strength: 1 - Math.sqrt(dSq) / maxDist });
        }
      }

      pulseTimer += dt;
      if (pulseTimer >= ANIMATION_SETTINGS.neuralGraph.pulseSpawnInterval) {
        pulseTimer = 0;
        if (neuralEdges.length > 0 && activePulses.length < ANIMATION_SETTINGS.neuralGraph.maxActivePulses) {
          const edge = neuralEdges[Math.floor(Math.random() * neuralEdges.length)];
          const rev = Math.random() > 0.5;
          const fromIdx = rev ? edge.b : edge.a;
          const toIdx = rev ? edge.a : edge.b;
          neuralNodes[fromIdx].activation = Math.max(neuralNodes[fromIdx].activation, 0.75);
          activePulses.push({
            fromIdx,
            toIdx,
            progress: 0,
            speed: ANIMATION_SETTINGS.neuralGraph.pulseSpeed * (0.85 + Math.random() * 0.35),
            color: Math.random() > 0.38 ? ANIMATION_SETTINGS.palette.aiCyan : ANIMATION_SETTINGS.palette.neuralGreen
          });
        }
      }

      for (let i = activePulses.length - 1; i >= 0; i--) {
        activePulses[i].progress += activePulses[i].speed * dt;
        if (activePulses[i].progress >= 1) {
          neuralNodes[activePulses[i].toIdx].activation = 1;
          activePulses.splice(i, 1);
        }
      }

      for (const path of dataPathways) {
        for (const pt of path.particles) pt.t = (pt.t + pt.speed * dt) % 1;
      }
    };

    const renderFrame = () => {
      ctx.clearRect(0, 0, width, height);
      const { palette } = ANIMATION_SETTINGS;

      for (const w of lightWaves) {
        const angle = elapsedTime * w.speed + w.phase;
        const wx = width * 0.5 + Math.cos(angle) * width * 0.36;
        const wy = height * 0.5 + Math.sin(angle * 0.8) * height * 0.32;
        const r = Math.max(width, height) * w.radiusRatio;
        const grad = ctx.createRadialGradient(wx, wy, 0, wx, wy, r);
        grad.addColorStop(0, hexToRgba(w.color, 0.042));
        grad.addColorStop(0.5, hexToRgba(w.color, 0.015));
        grad.addColorStop(1, 'rgba(5, 8, 16, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      const rotY = elapsedTime * ANIMATION_SETTINGS.pointCloud.rotationSpeedY;
      const rotX = elapsedTime * ANIMATION_SETTINGS.pointCloud.rotationSpeedX;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const fov = ANIMATION_SETTINGS.pointCloud.perspective;
      const cx = width * 0.5 + pointer.currentX * ANIMATION_SETTINGS.parallax.pointerStrength * 0.6;
      const cy = height * 0.5 + pointer.currentY * ANIMATION_SETTINGS.parallax.pointerStrength * 0.6;

      for (const pt of cloudPoints) {
        const x1 = pt.x * cosY - pt.z * sinY;
        const z1 = pt.z * cosY + pt.x * sinY;
        const y2 = pt.y * cosX - z1 * sinX;
        const z2 = z1 * cosX + pt.y * sinX;
        const scaleProj = fov / (fov + z2 + 320);
        if (scaleProj <= 0) continue;
        const sx = cx + x1 * scaleProj;
        const sy = cy + y2 * scaleProj;
        if (sx < -20 || sx > width + 20 || sy < -20 || sy > height + 20) continue;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.6, pt.size * scaleProj), 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(pt.color, clamp(pt.alpha * scaleProj * getCalmCenterFactor(sx, sy), 0.02, 0.72));
        ctx.fill();
      }

      for (const path of dataPathways) {
        const px = pointer.currentX * ANIMATION_SETTINGS.parallax.pointerStrength * path.depth;
        const py = pointer.currentY * ANIMATION_SETTINGS.parallax.pointerStrength * path.depth;
        ctx.save();
        ctx.translate(px, py);
        ctx.beginPath();
        ctx.moveTo(path.p0.x, path.p0.y);
        ctx.bezierCurveTo(path.p1.x, path.p1.y, path.p2.x, path.p2.y, path.p3.x, path.p3.y);
        ctx.strokeStyle = hexToRgba(palette.blueGrey, 0.22);
        ctx.lineWidth = 0.85;
        ctx.stroke();

        for (const pt of path.particles) {
          const pos = cubicBezier(path.p0, path.p1, path.p2, path.p3, pt.t);
          const alpha = 0.45 * getCalmCenterFactor(pos.x + px, pos.y + py);
          const glow = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, pt.size * 4.5);
          glow.addColorStop(0, hexToRgba(pt.color, alpha));
          glow.addColorStop(1, hexToRgba(pt.color, 0));
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, pt.size * 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, pt.size * 0.9, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(palette.whiteHighlight, alpha * 0.85);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.lineWidth = 0.85;
      for (const edge of neuralEdges) {
        const a = neuralNodes[edge.a];
        const b = neuralNodes[edge.b];
        const alpha = edge.strength * 0.24 * getCalmCenterFactor((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
        if (alpha < 0.01) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = hexToRgba(palette.electricBlue, alpha);
        ctx.stroke();
      }

      for (const p of activePulses) {
        const a = neuralNodes[p.fromIdx];
        const b = neuralNodes[p.toIdx];
        const x = lerp(a.x, b.x, p.progress);
        const y = lerp(a.y, b.y, p.progress);
        const calm = getCalmCenterFactor(x, y);
        const tail = Math.max(0, p.progress - 0.22);
        const tx = lerp(a.x, b.x, tail);
        const ty = lerp(a.y, b.y, tail);
        const trailGrad = ctx.createLinearGradient(tx, ty, x, y);
        trailGrad.addColorStop(0, hexToRgba(p.color, 0));
        trailGrad.addColorStop(1, hexToRgba(p.color, 0.72 * calm));
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(x, y);
        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        const headGlow = ctx.createRadialGradient(x, y, 0, x, y, 9);
        headGlow.addColorStop(0, hexToRgba(palette.whiteHighlight, 0.75 * calm));
        headGlow.addColorStop(0.35, hexToRgba(p.color, 0.45 * calm));
        headGlow.addColorStop(1, hexToRgba(p.color, 0));
        ctx.fillStyle = headGlow;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const n of neuralNodes) {
        const calm = getCalmCenterFactor(n.x, n.y);
        const baseAlpha = (0.35 + n.activation * 0.55) * calm;
        if (n.activation > 0.05) {
          const halo = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.radius * 5.5);
          halo.addColorStop(0, hexToRgba(n.accent, 0.38 * n.activation * calm));
          halo.addColorStop(1, hexToRgba(n.accent, 0));
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.radius * 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle =
          n.activation > 0.15 ? hexToRgba(n.accent, baseAlpha) : hexToRgba(palette.electricBlue, baseAlpha * 0.85);
        ctx.fill();
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initScene();
      if (isReducedMotion()) {
        update(0);
        renderFrame();
      }
    };

    const loop = (timestamp: number) => {
      if (isTabHidden || isReducedMotion()) return;
      if (!lastTime) lastTime = timestamp;
      const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
      lastTime = timestamp;
      update(dt);
      renderFrame();
      animFrameId = window.requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (isReducedMotion() || isTabHidden) return;
      if (animFrameId !== null) window.cancelAnimationFrame(animFrameId);
      lastTime = 0;
      animFrameId = window.requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      if (animFrameId !== null) {
        window.cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isReducedMotion() || !width || !height) return;
      pointer.targetX = (e.clientX / width - 0.5) * 2;
      pointer.targetY = (e.clientY / height - 0.5) * 2;
    };

    const onVisibilityChange = () => {
      isTabHidden = document.hidden;
      if (isTabHidden) stopLoop();
      else startLoop();
    };

    const onMotionChange = () => {
      if (isReducedMotion()) {
        stopLoop();
        renderFrame();
      } else {
        startLoop();
      }
    };

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery.addEventListener('change', onMotionChange);

    resize();
    if (isReducedMotion()) {
      update(0);
      renderFrame();
    } else {
      startLoop();
    }

    return () => {
      stopLoop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery.removeEventListener('change', onMotionChange);
    };
  }, [reduceMotion]);

  return (
    <div
      className={`ob-ai-bg${reduceMotion ? ' ob-ai-bg--reduced' : ''}`}
      style={{ zIndex }}
      aria-hidden="true"
    >
      <div className="ob-ai-bg__bloom ob-ai-bg__bloom--cyan" />
      <div className="ob-ai-bg__bloom ob-ai-bg__bloom--blue" />
      <div className="ob-ai-bg__bloom ob-ai-bg__bloom--neural" />

      <svg
        ref={svgRef}
        className="ob-ai-bg__svg"
        viewBox="0 0 1920 1080"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="obVecGradA" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#3987FF" stopOpacity="0.16" />
            <stop offset="50%" stopColor="#142334" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#00E5FF" stopOpacity="0.14" />
          </linearGradient>
          <linearGradient id="obVecGradB" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#00FF9C" stopOpacity="0.10" />
            <stop offset="50%" stopColor="#142334" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#3987FF" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        <g opacity="0.35" stroke="#142334" strokeWidth="0.75">
          <path d="M -120 260 Q 480 120, 960 540 T 2040 820" />
          <path d="M -120 820 Q 480 960, 960 540 T 2040 260" />
          <path d="M 320 -80 Q 640 540, 320 1160" />
          <path d="M 1600 -80 Q 1280 540, 1600 1160" />
        </g>
        <g className="ob-ai-bg__svg-ring-slow">
          <circle cx="960" cy="540" r="460" stroke="url(#obVecGradA)" strokeWidth="0.8" strokeDasharray="3 14" />
          <circle cx="960" cy="540" r="640" stroke="#142334" strokeWidth="0.75" strokeOpacity="0.45" />
          <ellipse cx="960" cy="540" rx="780" ry="310" transform="rotate(-14 960 540)" stroke="url(#obVecGradB)" strokeWidth="0.75" />
        </g>
        <g className="ob-ai-bg__svg-ring-reverse">
          <circle cx="960" cy="540" r="545" stroke="#3987FF" strokeWidth="0.6" strokeOpacity="0.12" strokeDasharray="1 22" />
          <ellipse cx="960" cy="540" rx="820" ry="360" transform="rotate(18 960 540)" stroke="#142334" strokeWidth="0.7" strokeOpacity="0.5" />
          <polygon points="960,95 1440,540 960,985 480,540" stroke="#142334" strokeWidth="0.65" strokeOpacity="0.32" />
        </g>
      </svg>

      <canvas ref={canvasRef} className="ob-ai-bg__canvas" />
      <div className="ob-ai-bg__vignette" />
    </div>
  );
};
