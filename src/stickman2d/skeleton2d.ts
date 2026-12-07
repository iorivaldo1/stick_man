export interface Point2D {
  x: number;
  y: number;
}

/**
 * 2D Stickman Pose in local character coordinates (facing +X = right, +Y = up).
 * All angles are in DEGREES relative to standard anatomical directions:
 * - torso: 0 = upright (+Y), positive = leaning forward (+X), negative = leaning back (-X)
 * - head: relative to torso (0 = aligned with torso)
 * - upperArm (front/back): 0 = straight down (-Y), positive = swung forward (+X), negative = swung back (-X)
 * - forearm (front/back): relative to upperArm; positive = elbow bends forward/up (natural elbow flex)
 * - thigh (front/back): 0 = straight down (-Y), positive = leg lifted forward (+X), negative = leg swept back (-X)
 * - shin (front/back): relative to thigh; negative = knee bends backward (natural knee flex)
 * - foot (front/back): relative to shin + 90deg forward; 0 = perpendicular to shin
 */
export interface Pose2D {
  /** Horizontal offset from character anchor (in character-height units, 1.0 = standing height) */
  rootX: number;
  /** Vertical offset above default hip height (0 = standing; positive = airborne; negative = crouch) */
  rootY: number;
  torso: number;
  head: number;
  frontUpperArm: number;
  frontForearm: number;
  backUpperArm: number;
  backForearm: number;
  frontThigh: number;
  frontShin: number;
  frontFoot: number;
  backThigh: number;
  backShin: number;
  backFoot: number;
  /** If true, skips automatic lowest-foot ground clamp (e.g. mid-air jump / flying kick) */
  airborne?: boolean;
}

export interface SolvedJoints2D {
  hip: Point2D;
  shoulder: Point2D;
  neck: Point2D;
  headCenter: Point2D;
  frontElbow: Point2D;
  frontHand: Point2D;
  backElbow: Point2D;
  backHand: Point2D;
  frontKnee: Point2D;
  frontAnkle: Point2D;
  frontToe: Point2D;
  backKnee: Point2D;
  backAnkle: Point2D;
  backToe: Point2D;
  /** Lowest foot Y in world space before ground shift */
  lowestY: number;
}

/** Agile martial-arts stickman proportions normalized to 1.0 standing unit height */
export const STICKMAN_PROPORTIONS = {
  hipRestY: 0.48,
  torsoLen: 0.29,
  neckLen: 0.045,
  headRadius: 0.088,
  upperArmLen: 0.195,
  forearmLen: 0.185,
  thighLen: 0.245,
  shinLen: 0.235,
  footLen: 0.068,
} as const;

export const DEG = Math.PI / 180;

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function createNeutralPose2D(): Pose2D {
  return {
    rootX: 0,
    rootY: 0,
    torso: 4,
    head: -4,
    frontUpperArm: 22,
    frontForearm: 78,
    backUpperArm: -12,
    backForearm: 68,
    frontThigh: 12,
    frontShin: -18,
    frontFoot: 6,
    backThigh: -14,
    backShin: -14,
    backFoot: 18,
    airborne: false,
  };
}

export function lerpPose2D(a: Pose2D, b: Pose2D, t: number): Pose2D {
  const s = clamp(t, 0, 1);
  return {
    rootX: a.rootX + (b.rootX - a.rootX) * s,
    rootY: a.rootY + (b.rootY - a.rootY) * s,
    torso: a.torso + (b.torso - a.torso) * s,
    head: a.head + (b.head - a.head) * s,
    frontUpperArm: a.frontUpperArm + (b.frontUpperArm - a.frontUpperArm) * s,
    frontForearm: a.frontForearm + (b.frontForearm - a.frontForearm) * s,
    backUpperArm: a.backUpperArm + (b.backUpperArm - a.backUpperArm) * s,
    backForearm: a.backForearm + (b.backForearm - a.backForearm) * s,
    frontThigh: a.frontThigh + (b.frontThigh - a.frontThigh) * s,
    frontShin: a.frontShin + (b.frontShin - a.frontShin) * s,
    frontFoot: a.frontFoot + (b.frontFoot - a.frontFoot) * s,
    backThigh: a.backThigh + (b.backThigh - a.backThigh) * s,
    backShin: a.backShin + (b.backShin - a.backShin) * s,
    backFoot: a.backFoot + (b.backFoot - a.backFoot) * s,
    airborne: s < 0.5 ? a.airborne : b.airborne,
  };
}

export interface PoseKeyframe {
  /** Normalized clip time in [0, 1] */
  t: number;
  pose: Pose2D;
  /** Optional easing curve into this keyframe */
  ease?: 'linear' | 'smooth' | 'snapOut' | 'snapIn';
}

function applyEase(u: number, mode: PoseKeyframe['ease']): number {
  const t = clamp(u, 0, 1);
  switch (mode) {
    case 'linear':
      return t;
    case 'snapOut':
      return 1 - Math.pow(1 - t, 3);
    case 'snapIn':
      return t * t * t;
    case 'smooth':
    default:
      return t * t * (3 - 2 * t);
  }
}

export function sampleKeyframeTrack(
  keyframes: readonly PoseKeyframe[],
  normalizedTime: number
): Pose2D {
  if (keyframes.length === 0) return createNeutralPose2D();
  if (keyframes.length === 1) return keyframes[0].pose;

  const t = ((normalizedTime % 1) + 1) % 1;
  for (let i = 0; i < keyframes.length - 1; i++) {
    const k0 = keyframes[i];
    const k1 = keyframes[i + 1];
    if (t >= k0.t && t <= k1.t) {
      const span = Math.max(1e-5, k1.t - k0.t);
      const localU = (t - k0.t) / span;
      return lerpPose2D(k0.pose, k1.pose, applyEase(localU, k1.ease));
    }
  }
  return keyframes[keyframes.length - 1].pose;
}

/**
 * Forward Kinematics solver in normalized space (y = 0 is floor, +y is UP).
 * `facing`: +1 faces right (+X), -1 faces left (-X).
 */
export function solveStickmanJoints(
  pose: Pose2D,
  anchorX: number,
  facing: 1 | -1
): SolvedJoints2D {
  const P = STICKMAN_PROPORTIONS;
  const f = facing;

  const hipX = anchorX + pose.rootX * f;
  const hipY = P.hipRestY + pose.rootY;

  // Torso goes UP (+Y) tilted forward (+X * f) by pose.torso degrees
  const torsoRad = pose.torso * DEG;
  const shoulderX = hipX + Math.sin(torsoRad) * P.torsoLen * f;
  const shoulderY = hipY + Math.cos(torsoRad) * P.torsoLen;

  const headRad = (pose.torso + pose.head) * DEG;
  const neckX = shoulderX + Math.sin(headRad) * P.neckLen * f;
  const neckY = shoulderY + Math.cos(headRad) * P.neckLen;
  const headCenterX = neckX + Math.sin(headRad) * (P.headRadius * 0.92) * f;
  const headCenterY = neckY + Math.cos(headRad) * (P.headRadius * 0.92);

  // Arms originate at shoulder; angle 0 = straight down (-Y), positive swings forward (+X * f)
  const solveLimb = (
    ox: number,
    oy: number,
    upperDeg: number,
    lowerRelDeg: number,
    upperLen: number,
    lowerLen: number
  ): { mid: Point2D; end: Point2D; lowerWorldRad: number } => {
    const r1 = upperDeg * DEG;
    const mx = ox + Math.sin(r1) * upperLen * f;
    const my = oy - Math.cos(r1) * upperLen;

    const r2 = (upperDeg + lowerRelDeg) * DEG;
    const ex = mx + Math.sin(r2) * lowerLen * f;
    const ey = my - Math.cos(r2) * lowerLen;
    return { mid: { x: mx, y: my }, end: { x: ex, y: ey }, lowerWorldRad: r2 };
  };

  const frontArm = solveLimb(
    shoulderX,
    shoulderY - 0.015,
    pose.frontUpperArm,
    pose.frontForearm,
    P.upperArmLen,
    P.forearmLen
  );
  const backArm = solveLimb(
    shoulderX,
    shoulderY - 0.015,
    pose.backUpperArm,
    pose.backForearm,
    P.upperArmLen,
    P.forearmLen
  );

  const frontLeg = solveLimb(
    hipX,
    hipY,
    pose.frontThigh,
    pose.frontShin,
    P.thighLen,
    P.shinLen
  );
  const backLeg = solveLimb(
    hipX,
    hipY,
    pose.backThigh,
    pose.backShin,
    P.thighLen,
    P.shinLen
  );

  // Feet extend perpendicular forward (+90deg from shin) + foot pitch offset
  const frontFootRad = frontLeg.lowerWorldRad + (90 + pose.frontFoot) * DEG;
  const frontToe: Point2D = {
    x: frontLeg.end.x + Math.sin(frontFootRad) * P.footLen * f,
    y: frontLeg.end.y - Math.cos(frontFootRad) * P.footLen,
  };

  const backFootRad = backLeg.lowerWorldRad + (90 + pose.backFoot) * DEG;
  const backToe: Point2D = {
    x: backLeg.end.x + Math.sin(backFootRad) * P.footLen * f,
    y: backLeg.end.y - Math.cos(backFootRad) * P.footLen,
  };

  // Foot grounding: keep lowest ankle/toe flush at y = 0 unless explicitly airborne
  const lowestFootY = Math.min(
    frontLeg.end.y,
    frontToe.y,
    backLeg.end.y,
    backToe.y
  );

  let shiftY = 0;
  if (pose.airborne) {
    // Still never allow limbs to penetrate below floor y = 0
    if (lowestFootY < 0) shiftY = -lowestFootY;
  } else {
    shiftY = -lowestFootY;
  }

  const lift = (pt: Point2D): Point2D => ({ x: pt.x, y: pt.y + shiftY });

  return {
    hip: lift({ x: hipX, y: hipY }),
    shoulder: lift({ x: shoulderX, y: shoulderY }),
    neck: lift({ x: neckX, y: neckY }),
    headCenter: lift({ x: headCenterX, y: headCenterY }),
    frontElbow: lift(frontArm.mid),
    frontHand: lift(frontArm.end),
    backElbow: lift(backArm.mid),
    backHand: lift(backArm.end),
    frontKnee: lift(frontLeg.mid),
    frontAnkle: lift(frontLeg.end),
    frontToe: lift(frontToe),
    backKnee: lift(backLeg.mid),
    backAnkle: lift(backLeg.end),
    backToe: lift(backToe),
    lowestY: lowestFootY + shiftY,
  };
}
