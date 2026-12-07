import { useEffect, useRef } from 'react';
import {
  evaluateDuelFrame,
  evaluateSingleClip,
  type CombatClipId,
  type SingleClipId,
} from '../stickman2d/combatClips';
import {
  createStarfield2D,
  drawImpactSpark2D,
  drawMinimalBackdrop,
  drawStarryBackdrop,
  drawStickman2D,
  worldToScreen,
  type BackdropMode,
  type FighterColor,
} from '../stickman2d/renderStage2d';
import {
  createNeutralPose2D,
  lerpPose2D,
  solveStickmanJoints,
  type Pose2D,
  type SolvedJoints2D,
} from '../stickman2d/skeleton2d';

export type StageMode = 'duel' | 'solo';

export interface StickmanStage2DProps {
  mode: StageMode;
  backdrop: BackdropMode;
  soloColor: FighterColor;
  activeClip: CombatClipId;
  playing: boolean;
  speed: number;
  showTrails: boolean;
  showJoints: boolean;
}

const PANORAMA_URL = '/assets/aistudio/bg1_41904657.jpeg';
const CROSSFADE_SECONDS = 0.14;
const TRAIL_SLOTS = 4;

function detectSoftwareGl(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') || probe.getContext('webgl');
  if (!gl) return false;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = dbg
    ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '')
    : String(gl.getParameter(gl.RENDERER) ?? '');
  return /SwiftShader|llvmpipe|Software|Basic Render/i.test(rendererName);
}

export default function StickmanStage2D({
  mode,
  backdrop,
  soloColor,
  activeClip,
  playing,
  speed,
  showTrails,
  showJoints,
}: StickmanStage2DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    mode,
    backdrop,
    soloColor,
    activeClip,
    playing,
    speed,
    showTrails,
    showJoints,
  });
  propsRef.current = {
    mode,
    backdrop,
    soloColor,
    activeClip,
    playing,
    speed,
    showTrails,
    showJoints,
  };

  // Track clip transitions smoothly without tearing down Canvas or resetting loop
  const transitionRef = useRef({
    clip: activeClip,
    prevWhitePose: createNeutralPose2D(),
    prevBlackPose: createNeutralPose2D(),
    currWhitePose: createNeutralPose2D(),
    currBlackPose: createNeutralPose2D(),
    blendElapsed: CROSSFADE_SECONDS,
    clipTime: 0,
  });

  useEffect(() => {
    const tr = transitionRef.current;
    if (tr.clip !== activeClip) {
      tr.prevWhitePose = { ...tr.currWhitePose };
      tr.prevBlackPose = { ...tr.currBlackPose };
      tr.clip = activeClip;
      tr.clipTime = 0;
      tr.blendElapsed = 0;
    }
  }, [activeClip]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const isSoftwareGl = detectSoftwareGl();
    const ctx = canvas.getContext('2d', { willReadFrequently: isSoftwareGl });
    if (!ctx) return;

    const stars = createStarfield2D(220);
    const panoramaImg = new Image();
    panoramaImg.src = PANORAMA_URL;

    let width = Math.max(1, canvas.clientWidth);
    let height = Math.max(1, canvas.clientHeight);
    let dpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      dpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, canvas.clientWidth);
      height = Math.max(1, canvas.clientHeight);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const whiteTrail: SolvedJoints2D[] = [];
    const blackTrail: SolvedJoints2D[] = [];
    let trailTimer = 0;

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let lastMs = performance.now();
    const startMs = lastMs;

    const scheduleNext = () => {
      if (disposed) return;
      if (isSoftwareGl) {
        timerId = window.setTimeout(() => renderFrame(performance.now()), 33);
      } else {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.06, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;
      const elapsedSeconds = (now - startMs) / 1000;

      const p = propsRef.current;
      const tr = transitionRef.current;

      if (p.playing) {
        tr.clipTime += dt * p.speed;
      }
      if (tr.blendElapsed < CROSSFADE_SECONDS) {
        tr.blendElapsed = Math.min(CROSSFADE_SECONDS, tr.blendElapsed + dt);
      }
      const blendAlpha =
        CROSSFADE_SECONDS > 0 ? tr.blendElapsed / CROSSFADE_SECONDS : 1;
      const smoothBlend = blendAlpha * blendAlpha * (3 - 2 * blendAlpha);

      // Evaluate target poses for current frame
      let targetWhite: Pose2D;
      let targetBlack: Pose2D;
      let impactIntensity = 0;
      let impactLimb: 'frontHand' | 'backHand' | 'frontToe' | 'backToe' | null = null;
      let attacker: 'white' | 'black' = 'white';

      if (p.mode === 'duel') {
        const duel = evaluateDuelFrame(tr.clip, tr.clipTime);
        targetWhite = duel.whitePose;
        targetBlack = duel.blackPose;
        impactIntensity = duel.impactIntensity;
        impactLimb = duel.impactLimb;
        attacker = duel.attacker;
      } else {
        const soloClipId: SingleClipId =
          tr.clip === 'autoSparring' ? 'highKick' : tr.clip;
        targetWhite = evaluateSingleClip(soloClipId, tr.clipTime);
        targetBlack = targetWhite;
      }

      const finalWhite =
        smoothBlend < 1
          ? lerpPose2D(tr.prevWhitePose, targetWhite, smoothBlend)
          : targetWhite;
      const finalBlack =
        smoothBlend < 1
          ? lerpPose2D(tr.prevBlackPose, targetBlack, smoothBlend)
          : targetBlack;

      tr.currWhitePose = finalWhite;
      tr.currBlackPose = finalBlack;

      // Stage coordinate metrics: keep fighters generously above bottom control dock
      const dockClearance = Math.min(200, Math.max(152, height * 0.23));
      const floorY = height - dockClearance;
      const scalePx = Math.min(height * 0.44, width * 0.34, 340);
      const originX = width * 0.5;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Backdrop (Minimalist Charcoal Arena OR Twilight Starry Panorama)
      if (p.backdrop === 'minimal') {
        drawMinimalBackdrop(ctx, width, height, floorY);
      } else {
        drawStarryBackdrop(ctx, width, height, floorY, elapsedSeconds, panoramaImg, stars);
      }

      // 2. Solve 2D FK joints
      const duelSpacing = 0.44;
      const whiteAnchor = p.mode === 'duel' ? -duelSpacing : 0;
      const blackAnchor = duelSpacing;

      const whiteJoints = solveStickmanJoints(finalWhite, whiteAnchor, 1);
      const blackJoints =
        p.mode === 'duel'
          ? solveStickmanJoints(finalBlack, blackAnchor, -1)
          : null;

      // Record motion trail snapshots at ~30Hz while playing
      trailTimer += dt;
      if (p.showTrails && p.playing && trailTimer >= 0.032) {
        trailTimer = 0;
        whiteTrail.push(whiteJoints);
        if (whiteTrail.length > TRAIL_SLOTS) whiteTrail.shift();
        if (blackJoints) {
          blackTrail.push(blackJoints);
          if (blackTrail.length > TRAIL_SLOTS) blackTrail.shift();
        } else {
          blackTrail.length = 0;
        }
      } else if (!p.showTrails) {
        whiteTrail.length = 0;
        blackTrail.length = 0;
      }

      // 3. Draw decaying kinetic motion trails
      if (p.showTrails) {
        const primaryColor: FighterColor = p.mode === 'duel' ? 'white' : p.soloColor;
        for (let i = 0; i < whiteTrail.length; i++) {
          const frac = (i + 1) / (whiteTrail.length + 1);
          drawStickman2D(ctx, whiteTrail[i], {
            color: primaryColor,
            originX,
            floorY,
            scalePx,
            alpha: frac * 0.22,
            drawShadow: false,
            showJoints: false,
            backdrop: p.backdrop,
          });
        }
        if (p.mode === 'duel') {
          for (let i = 0; i < blackTrail.length; i++) {
            const frac = (i + 1) / (blackTrail.length + 1);
            drawStickman2D(ctx, blackTrail[i], {
              color: 'black',
              originX,
              floorY,
              scalePx,
              alpha: frac * 0.2,
              drawShadow: false,
              showJoints: false,
              backdrop: p.backdrop,
            });
          }
        }
      }

      // 4. Draw primary stickman fighter(s)
      if (p.mode === 'duel' && blackJoints) {
        // Draw defender first so attacker's striking limb cleanly overlaps in foreground
        if (attacker === 'white') {
          drawStickman2D(ctx, blackJoints, {
            color: 'black',
            originX,
            floorY,
            scalePx,
            showJoints: p.showJoints,
            backdrop: p.backdrop,
          });
          drawStickman2D(ctx, whiteJoints, {
            color: 'white',
            originX,
            floorY,
            scalePx,
            showJoints: p.showJoints,
            backdrop: p.backdrop,
          });
        } else {
          drawStickman2D(ctx, whiteJoints, {
            color: 'white',
            originX,
            floorY,
            scalePx,
            showJoints: p.showJoints,
            backdrop: p.backdrop,
          });
          drawStickman2D(ctx, blackJoints, {
            color: 'black',
            originX,
            floorY,
            scalePx,
            showJoints: p.showJoints,
            backdrop: p.backdrop,
          });
        }

        // 5. Crisp 2D martial-arts impact flash at exact strike contact extremity
        if (impactIntensity > 0.05 && impactLimb) {
          const attackerJoints = attacker === 'white' ? whiteJoints : blackJoints;
          const strikePt = attackerJoints[impactLimb];
          const screenPt = worldToScreen(strikePt, originX, floorY, scalePx);
          drawImpactSpark2D(ctx, screenPt, impactIntensity, scalePx);
        }
      } else {
        drawStickman2D(ctx, whiteJoints, {
          color: p.soloColor,
          originX,
          floorY,
          scalePx,
          showJoints: p.showJoints,
          backdrop: p.backdrop,
        });
      }

      ctx.restore();
      scheduleNext();
    };

    renderFrame(performance.now());

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      data-testid="stickman-2d-canvas"
      data-mode={mode}
      data-backdrop={backdrop}
      data-clip={activeClip}
      data-solo-color={soloColor}
      aria-label="2D 格斗火柴人动作舞台"
      className="block h-full w-full"
    />
  );
}
