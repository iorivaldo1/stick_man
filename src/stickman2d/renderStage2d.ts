import {
  STICKMAN_PROPORTIONS,
  type Point2D,
  type SolvedJoints2D,
} from './skeleton2d';

export type BackdropMode = 'minimal' | 'starry';
export type FighterColor = 'white' | 'black';

export interface Star2D {
  /** Normalized x in [0, 1) */
  u: number;
  /** Normalized y in [0, 1) */
  v: number;
  radius: number;
  color: string;
  phase: number;
  speed: number;
  isHero: boolean;
}

export function createStarfield2D(count = 220): Star2D[] {
  let seed = 73915;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const colors = ['#fffdf5', '#dceeff', '#ffedc7', '#f2e0ff', '#ffd6b3'];
  const stars: Star2D[] = [];
  const heroCount = Math.floor(count * 0.11);

  for (let i = 0; i < count; i++) {
    const isHero = i < heroCount;
    // Denser in the upper twilight sky, delicate reflections below horizon
    const inSky = isHero || rand() < 0.8;
    const v = inSky ? Math.pow(rand(), 0.9) * 0.56 : 0.56 + rand() * 0.36;
    stars.push({
      u: rand(),
      v,
      radius: isHero ? 1.8 + rand() * 1.4 : 0.7 + Math.pow(rand(), 1.8) * 1.3,
      color: colors[Math.floor(rand() * colors.length)],
      phase: rand() * Math.PI * 2,
      speed: isHero ? 1.5 + rand() * 2.0 : 1.9 + rand() * 3.2,
      isHero,
    });
  }
  return stars;
}

export function drawMinimalBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number
): void {
  // Matte charcoal-slate studio arena matching the classic 2D stickman reference
  const bg = ctx.createRadialGradient(
    width * 0.5,
    floorY - height * 0.24,
    width * 0.05,
    width * 0.5,
    floorY - height * 0.12,
    Math.max(width, height) * 0.78
  );
  bg.addColorStop(0, '#5a5e67');
  bg.addColorStop(0.58, '#4a4e56');
  bg.addColorStop(1, '#373a41');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle floor ground plane tone transition
  const floorGrad = ctx.createLinearGradient(0, floorY - 12, 0, height);
  floorGrad.addColorStop(0, 'rgba(28, 30, 36, 0.0)');
  floorGrad.addColorStop(0.18, 'rgba(28, 30, 36, 0.22)');
  floorGrad.addColorStop(1, 'rgba(20, 22, 27, 0.42)');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, floorY - 12, width, height - floorY + 12);

  // Crisp subtle horizon line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(width * 0.08, floorY + 2);
  ctx.lineTo(width * 0.92, floorY + 2);
  ctx.stroke();
}

export function drawStarryBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number,
  elapsedSeconds: number,
  panoramaImg: HTMLImageElement | null,
  stars: readonly Star2D[]
): void {
  if (panoramaImg && panoramaImg.complete && panoramaImg.naturalWidth > 0) {
    // Seamless horizontal panoramic cover loop with gentle twilight drift
    const imgAspect = panoramaImg.naturalWidth / panoramaImg.naturalHeight;
    const drawH = Math.max(height, width / imgAspect);
    const drawW = drawH * imgAspect;
    const drawY = (height - drawH) * 0.5;
    const driftPx = ((elapsedSeconds * 10) % drawW + drawW) % drawW;

    ctx.drawImage(panoramaImg, -driftPx, drawY, drawW, drawH);
    ctx.drawImage(panoramaImg, drawW - driftPx, drawY, drawW, drawH);
    if (drawW - driftPx < width) {
      ctx.drawImage(panoramaImg, drawW * 2 - driftPx, drawY, drawW, drawH);
    }
  } else {
    const fallback = ctx.createLinearGradient(0, 0, 0, height);
    fallback.addColorStop(0, '#3a415b');
    fallback.addColorStop(0.55, '#686b86');
    fallback.addColorStop(1, '#31374d');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, width, height);
  }

  // Layered twinkling stars with soft halo + 4-point cross flares
  ctx.save();
  const starDrift = (elapsedSeconds * 0.004) % 1;
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const sx = (((s.u - starDrift) % 1) + 1) % 1 * width;
    const sy = s.v * height;
    const waveA = Math.sin(elapsedSeconds * s.speed + s.phase);
    const waveB = Math.sin(elapsedSeconds * s.speed * 2.13 + s.phase * 1.7);
    const twinkle = Math.min(
      1,
      Math.max(0.18, 0.35 + 0.45 * (waveA * 0.5 + 0.5) + 0.25 * (waveB * 0.5 + 0.5))
    );

    // Soft atmospheric halo
    ctx.globalAlpha = twinkle * (s.isHero ? 0.35 : 0.22);
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(sx, sy, s.radius * 2.6, 0, Math.PI * 2);
    ctx.fill();

    // 4-point diffraction cross flare on bright hero stars
    if (s.isHero) {
      const spikeLen = s.radius * (3.8 + twinkle * 2.8);
      ctx.globalAlpha = twinkle * 0.72;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx - spikeLen, sy);
      ctx.lineTo(sx + spikeLen, sy);
      ctx.moveTo(sx, sy - spikeLen);
      ctx.lineTo(sx, sy + spikeLen);
      ctx.stroke();
    }

    // Crisp incandescent star core
    ctx.globalAlpha = Math.min(1, twinkle * 1.05);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sx, sy, s.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Gentle grounding sheen around stage floor
  const groundMist = ctx.createRadialGradient(
    width * 0.5,
    floorY + 8,
    16,
    width * 0.5,
    floorY + 8,
    Math.min(width * 0.42, 380)
  );
  groundMist.addColorStop(0, 'rgba(14, 18, 32, 0.24)');
  groundMist.addColorStop(1, 'rgba(14, 18, 32, 0.0)');
  ctx.fillStyle = groundMist;
  ctx.beginPath();
  ctx.ellipse(width * 0.5, floorY + 8, Math.min(width * 0.42, 380), 42, 0, 0, Math.PI * 2);
  ctx.fill();
}

export interface StickmanDrawOptions {
  color: FighterColor;
  originX: number;
  floorY: number;
  scalePx: number;
  alpha?: number;
  drawShadow?: boolean;
  showJoints?: boolean;
  backdrop: BackdropMode;
}

export function worldToScreen(
  pt: Point2D,
  originX: number,
  floorY: number,
  scalePx: number
): Point2D {
  return {
    x: originX + pt.x * scalePx,
    y: floorY - pt.y * scalePx,
  };
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  points: Point2D[],
  lineWidth: number,
  color: string
): void {
  if (points.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();
}

/**
 * Draws a crisp, minimalist classic 2D stickman silhouette matching the reference image:
 * smooth rounded strokes, subtle far-limb depth tint, solid circular head, oval ground shadow.
 */
export function drawStickman2D(
  ctx: CanvasRenderingContext2D,
  joints: SolvedJoints2D,
  opts: StickmanDrawOptions
): void {
  const {
    color,
    originX,
    floorY,
    scalePx,
    alpha = 1,
    drawShadow = true,
    showJoints = false,
    backdrop,
  } = opts;

  const toScr = (p: Point2D) => worldToScreen(p, originX, floorY, scalePx);

  const hip = toScr(joints.hip);
  const shoulder = toScr(joints.shoulder);
  const head = toScr(joints.headCenter);
  const fElbow = toScr(joints.frontElbow);
  const fHand = toScr(joints.frontHand);
  const bElbow = toScr(joints.backElbow);
  const bHand = toScr(joints.backHand);
  const fKnee = toScr(joints.frontKnee);
  const fAnkle = toScr(joints.frontAnkle);
  const fToe = toScr(joints.frontToe);
  const bKnee = toScr(joints.backKnee);
  const bAnkle = toScr(joints.backAnkle);
  const bToe = toScr(joints.backToe);

  // Classic athletic stickman proportions: thick rounded silhouette strokes
  const torsoWidth = scalePx * 0.088;
  const legWidth = scalePx * 0.068;
  const armWidth = scalePx * 0.060;
  const footWidth = scalePx * 0.056;
  const headRadius = STICKMAN_PROPORTIONS.headRadius * scalePx;

  // Ground oval shadow directly beneath hip X, scaling softly when airborne
  if (drawShadow && alpha > 0.5) {
    const airFactor = Math.max(0.48, 1 - Math.max(0, joints.lowestY) * 1.4);
    const shadowRx = scalePx * 0.30 * airFactor;
    const shadowRy = scalePx * 0.052 * airFactor;
    ctx.save();
    ctx.fillStyle =
      backdrop === 'minimal'
        ? `rgba(18, 20, 26, ${(0.44 * airFactor).toFixed(3)})`
        : `rgba(10, 14, 28, ${(0.38 * airFactor).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(hip.x, floorY + scalePx * 0.032, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const primaryColor = color === 'white' ? '#F4F6FA' : '#0E1117';
  const backLimbColor = color === 'white' ? '#D6DCE6' : '#232834';

  ctx.save();
  ctx.globalAlpha = alpha;

  // Lightweight subtle contrast rim for black silhouette on starry twilight background (zero shadowBlur overhead)
  if (backdrop === 'starry' && color === 'black' && alpha > 0.5) {
    const rim = 'rgba(220, 232, 255, 0.28)';
    const pad = Math.max(2, scalePx * 0.012);
    strokePolyline(ctx, [hip, bKnee, bAnkle], legWidth + pad, rim);
    strokePolyline(ctx, [shoulder, bElbow, bHand], armWidth + pad, rim);
    strokePolyline(ctx, [hip, shoulder], torsoWidth + pad, rim);
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(head.x, head.y, headRadius + pad * 0.5, 0, Math.PI * 2);
    ctx.fill();
    strokePolyline(ctx, [hip, fKnee, fAnkle], legWidth + pad, rim);
    strokePolyline(ctx, [shoulder, fElbow, fHand], armWidth + pad, rim);
  }

  // 1. Back limbs first (painter's order with subtle depth contrast)
  strokePolyline(ctx, [hip, bKnee, bAnkle], legWidth, backLimbColor);
  strokePolyline(ctx, [bAnkle, bToe], footWidth, backLimbColor);
  strokePolyline(ctx, [shoulder, bElbow, bHand], armWidth, backLimbColor);

  // 2. Torso & Solid Circular Head
  strokePolyline(ctx, [hip, shoulder], torsoWidth, primaryColor);
  ctx.fillStyle = primaryColor;
  ctx.beginPath();
  ctx.arc(head.x, head.y, headRadius, 0, Math.PI * 2);
  ctx.fill();

  // 3. Front limbs on top
  strokePolyline(ctx, [hip, fKnee, fAnkle], legWidth, primaryColor);
  strokePolyline(ctx, [fAnkle, fToe], footWidth, primaryColor);
  strokePolyline(ctx, [shoulder, fElbow, fHand], armWidth, primaryColor);

  // Optional minimalist joint pivot dots for animation study
  if (showJoints && alpha > 0.5) {
    const pts = [hip, shoulder, fElbow, fHand, bElbow, bHand, fKnee, fAnkle, bKnee, bAnkle];
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.5;
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(3.2, scalePx * 0.014), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Draws a crisp 2D martial-arts comic impact starburst at the strike contact point.
 */
export function drawImpactSpark2D(
  ctx: CanvasRenderingContext2D,
  screenPos: Point2D,
  intensity: number,
  scalePx: number
): void {
  if (intensity <= 0.05) return;

  ctx.save();
  ctx.translate(screenPos.x, screenPos.y);

  const outerR = scalePx * (0.09 + (1 - intensity) * 0.14);
  const innerR = outerR * 0.34;
  const spikes = 7;

  // Expanding shockwave ring
  ctx.globalAlpha = intensity * 0.65;
  ctx.strokeStyle = '#FDE68A';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, outerR * 0.92, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp comic star flash
  ctx.globalAlpha = Math.min(1, intensity * 0.95);
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / spikes - Math.PI / 4;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Bright white incandescent center
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, 0, innerR * 0.72, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}
