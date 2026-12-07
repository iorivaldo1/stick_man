import {
  sampleKeyframeTrack,
  type Pose2D,
  type PoseKeyframe,
} from './skeleton2d';

export type CombatCategoryId = 'kicks' | 'punches' | 'defense';

export type CombatClipId =
  | 'autoSparring'
  | 'highKick'
  | 'roundhouseKick'
  | 'lowSweep'
  | 'flyingKick'
  | 'doubleSideKick'
  | 'guardIdle'
  | 'jabCross'
  | 'uppercut'
  | 'heavyHook'
  | 'dashPunch'
  | 'block'
  | 'duck'
  | 'hitRecoil'
  | 'backRoll';

export type SingleClipId = Exclude<CombatClipId, 'autoSparring'>;

export interface ImpactWindow {
  /** Normalized peak time [0, 1] when strike lands */
  t: number;
  /** Which attacking extremity strikes */
  limb: 'frontHand' | 'backHand' | 'frontToe' | 'backToe';
}

export interface CombatClipSpec {
  id: SingleClipId;
  label: string;
  category: CombatCategoryId;
  duration: number;
  keyframes: readonly PoseKeyframe[];
  /** Paired reaction clip played by the opposing fighter in Duel mode */
  duelReaction: SingleClipId;
  /** Optional timing offset (0..1) applied to defender reaction */
  duelReactionPhaseOffset?: number;
  /** Strike hit windows for impact sparks in Duel mode */
  impacts?: readonly ImpactWindow[];
}

export const CATEGORY_LABELS: Record<CombatCategoryId, string> = {
  kicks: '腿法',
  punches: '拳法',
  defense: '防御与受击',
};

// Reusable martial-arts ready guard stance
const GUARD_BASE: Pose2D = {
  rootX: 0,
  rootY: -0.02,
  torso: 9,
  head: -7,
  frontUpperArm: 36,
  frontForearm: 96,
  backUpperArm: -6,
  backForearm: 112,
  frontThigh: 20,
  frontShin: -24,
  frontFoot: 4,
  backThigh: -22,
  backShin: -18,
  backFoot: 28,
};

const GUARD_BREATH: Pose2D = {
  ...GUARD_BASE,
  rootY: -0.038,
  torso: 12,
  head: -9,
  frontUpperArm: 42,
  frontForearm: 92,
  backUpperArm: 0,
  backForearm: 108,
  frontThigh: 24,
  frontShin: -30,
  backThigh: -24,
  backShin: -24,
};

const CLIPS_LIST: readonly CombatClipSpec[] = [
  // ===================== KICKS (腿法) =====================
  {
    // Signature pose directly inspired by user's reference image: deep back-lean + razor-high front kick!
    id: 'highKick',
    label: '招牌高踢',
    category: 'kicks',
    duration: 1.05,
    duelReaction: 'hitRecoil',
    duelReactionPhaseOffset: -0.04,
    impacts: [{ t: 0.42, limb: 'frontToe' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.18,
        ease: 'smooth',
        pose: {
          rootX: -0.04,
          rootY: -0.04,
          torso: -14,
          head: 16,
          frontUpperArm: 18,
          frontForearm: 108,
          backUpperArm: -28,
          backForearm: 96,
          frontThigh: 72,
          frontShin: -98,
          frontFoot: 26,
          backThigh: -14,
          backShin: -22,
          backFoot: 24,
        },
      },
      {
        t: 0.36,
        ease: 'snapOut',
        pose: {
          rootX: 0.08,
          rootY: -0.03,
          torso: -52,
          head: 36,
          frontUpperArm: 44,
          frontForearm: 102,
          backUpperArm: -48,
          backForearm: 95,
          frontThigh: 132,
          frontShin: -4,
          frontFoot: -42,
          backThigh: -16,
          backShin: -8,
          backFoot: 22,
        },
      },
      {
        t: 0.56,
        ease: 'linear',
        pose: {
          rootX: 0.09,
          rootY: -0.03,
          torso: -56,
          head: 40,
          frontUpperArm: 48,
          frontForearm: 106,
          backUpperArm: -52,
          backForearm: 92,
          frontThigh: 136,
          frontShin: -3,
          frontFoot: -45,
          backThigh: -18,
          backShin: -6,
          backFoot: 22,
        },
      },
      {
        t: 0.78,
        ease: 'smooth',
        pose: {
          rootX: 0.02,
          rootY: -0.03,
          torso: -10,
          head: 8,
          frontUpperArm: 30,
          frontForearm: 98,
          backUpperArm: -16,
          backForearm: 106,
          frontThigh: 54,
          frontShin: -72,
          frontFoot: 18,
          backThigh: -18,
          backShin: -18,
          backFoot: 26,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'roundhouseKick',
    label: '回旋踢',
    category: 'kicks',
    duration: 1.1,
    duelReaction: 'block',
    duelReactionPhaseOffset: -0.02,
    impacts: [{ t: 0.46, limb: 'backToe' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.22,
        ease: 'smooth',
        pose: {
          rootX: 0.05,
          rootY: -0.05,
          torso: 26,
          head: -18,
          frontUpperArm: -28,
          frontForearm: 88,
          backUpperArm: 52,
          backForearm: 92,
          frontThigh: 24,
          frontShin: -34,
          frontFoot: 10,
          backThigh: 58,
          backShin: -115,
          backFoot: 34,
        },
      },
      {
        t: 0.44,
        ease: 'snapOut',
        pose: {
          rootX: 0.14,
          rootY: 0.03,
          torso: -42,
          head: 32,
          frontUpperArm: -54,
          frontForearm: 66,
          backUpperArm: 36,
          backForearm: 104,
          frontThigh: -14,
          frontShin: -10,
          frontFoot: 22,
          backThigh: 112,
          backShin: -6,
          backFoot: -48,
        },
      },
      {
        t: 0.62,
        ease: 'smooth',
        pose: {
          rootX: 0.12,
          rootY: 0.01,
          torso: -32,
          head: 24,
          frontUpperArm: -38,
          frontForearm: 74,
          backUpperArm: 26,
          backForearm: 102,
          frontThigh: -12,
          frontShin: -14,
          frontFoot: 22,
          backThigh: 86,
          backShin: -64,
          backFoot: -10,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'lowSweep',
    label: '低扫腿',
    category: 'kicks',
    duration: 1.0,
    duelReaction: 'hitRecoil',
    duelReactionPhaseOffset: 0.0,
    impacts: [{ t: 0.45, limb: 'frontToe' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.22,
        ease: 'smooth',
        pose: {
          rootX: -0.02,
          rootY: -0.18,
          torso: 34,
          head: -24,
          frontUpperArm: 14,
          frontForearm: 72,
          backUpperArm: -38,
          backForearm: 44,
          frontThigh: 58,
          frontShin: -104,
          frontFoot: 22,
          backThigh: 38,
          backShin: -106,
          backFoot: 44,
        },
      },
      {
        t: 0.46,
        ease: 'snapOut',
        pose: {
          rootX: 0.12,
          rootY: -0.22,
          torso: -24,
          head: 26,
          frontUpperArm: -52,
          frontForearm: 22,
          backUpperArm: 22,
          backForearm: 96,
          frontThigh: 86,
          frontShin: -6,
          frontFoot: -36,
          backThigh: 18,
          backShin: -116,
          backFoot: 55,
        },
      },
      {
        t: 0.68,
        ease: 'smooth',
        pose: {
          rootX: 0.08,
          rootY: -0.18,
          torso: -10,
          head: 14,
          frontUpperArm: -26,
          frontForearm: 48,
          backUpperArm: 14,
          backForearm: 92,
          frontThigh: 64,
          frontShin: -48,
          frontFoot: 0,
          backThigh: 10,
          backShin: -96,
          backFoot: 42,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'flyingKick',
    label: '腾空飞踢',
    category: 'kicks',
    duration: 1.15,
    duelReaction: 'block',
    duelReactionPhaseOffset: 0.04,
    impacts: [{ t: 0.48, limb: 'frontToe' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.16,
        ease: 'smooth',
        pose: {
          rootX: -0.10,
          rootY: -0.11,
          torso: 28,
          head: -18,
          frontUpperArm: -32,
          frontForearm: 74,
          backUpperArm: -48,
          backForearm: 68,
          frontThigh: 46,
          frontShin: -84,
          frontFoot: 28,
          backThigh: 22,
          backShin: -78,
          backFoot: 40,
        },
      },
      {
        t: 0.42,
        ease: 'snapOut',
        pose: {
          rootX: 0.18,
          rootY: 0.24,
          torso: -36,
          head: 32,
          frontUpperArm: -48,
          frontForearm: 56,
          backUpperArm: 54,
          backForearm: 78,
          frontThigh: 102,
          frontShin: -4,
          frontFoot: -34,
          backThigh: 32,
          backShin: -116,
          backFoot: 42,
          airborne: true,
        },
      },
      {
        t: 0.62,
        ease: 'linear',
        pose: {
          rootX: 0.16,
          rootY: 0.16,
          torso: -26,
          head: 24,
          frontUpperArm: -34,
          frontForearm: 64,
          backUpperArm: 36,
          backForearm: 88,
          frontThigh: 96,
          frontShin: -14,
          frontFoot: -24,
          backThigh: 18,
          backShin: -96,
          backFoot: 34,
          airborne: true,
        },
      },
      {
        t: 0.80,
        ease: 'smooth',
        pose: {
          rootX: 0.04,
          rootY: -0.09,
          torso: 20,
          head: -14,
          frontUpperArm: 28,
          frontForearm: 88,
          backUpperArm: -18,
          backForearm: 96,
          frontThigh: 38,
          frontShin: -64,
          frontFoot: 20,
          backThigh: -16,
          backShin: -42,
          backFoot: 36,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'doubleSideKick',
    label: '二连侧踢',
    category: 'kicks',
    duration: 1.25,
    duelReaction: 'hitRecoil',
    duelReactionPhaseOffset: -0.02,
    impacts: [
      { t: 0.28, limb: 'frontToe' },
      { t: 0.62, limb: 'frontToe' },
    ],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.15,
        ease: 'smooth',
        pose: {
          rootX: 0.02,
          rootY: -0.03,
          torso: -18,
          head: 16,
          frontUpperArm: 26,
          frontForearm: 102,
          backUpperArm: -24,
          backForearm: 98,
          frontThigh: 78,
          frontShin: -102,
          frontFoot: 24,
          backThigh: -14,
          backShin: -16,
          backFoot: 24,
        },
      },
      {
        t: 0.28,
        ease: 'snapOut',
        pose: {
          rootX: 0.08,
          rootY: -0.02,
          torso: -32,
          head: 26,
          frontUpperArm: 34,
          frontForearm: 106,
          backUpperArm: -38,
          backForearm: 86,
          frontThigh: 92,
          frontShin: -4,
          frontFoot: -12,
          backThigh: -16,
          backShin: -12,
          backFoot: 24,
        },
      },
      {
        t: 0.45,
        ease: 'smooth',
        pose: {
          rootX: 0.06,
          rootY: -0.02,
          torso: -24,
          head: 20,
          frontUpperArm: 30,
          frontForearm: 104,
          backUpperArm: -32,
          backForearm: 92,
          frontThigh: 84,
          frontShin: -106,
          frontFoot: 24,
          backThigh: -15,
          backShin: -14,
          backFoot: 24,
        },
      },
      {
        t: 0.62,
        ease: 'snapOut',
        pose: {
          rootX: 0.12,
          rootY: -0.02,
          torso: -50,
          head: 38,
          frontUpperArm: 46,
          frontForearm: 106,
          backUpperArm: -54,
          backForearm: 84,
          frontThigh: 132,
          frontShin: -3,
          frontFoot: -34,
          backThigh: -18,
          backShin: -8,
          backFoot: 22,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },

  // ===================== PUNCHES (拳法) =====================
  {
    id: 'guardIdle',
    label: '格斗待机',
    category: 'punches',
    duration: 1.15,
    duelReaction: 'guardIdle',
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      { t: 0.5, pose: GUARD_BREATH, ease: 'smooth' },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'jabCross',
    label: '刺拳连击',
    category: 'punches',
    duration: 0.92,
    duelReaction: 'block',
    duelReactionPhaseOffset: 0.0,
    impacts: [
      { t: 0.24, limb: 'frontHand' },
      { t: 0.58, limb: 'backHand' },
    ],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.24,
        ease: 'snapOut',
        pose: {
          rootX: 0.10,
          rootY: -0.03,
          torso: 18,
          head: -12,
          frontUpperArm: 92,
          frontForearm: 4,
          backUpperArm: -18,
          backForearm: 118,
          frontThigh: 30,
          frontShin: -34,
          frontFoot: 4,
          backThigh: -26,
          backShin: -14,
          backFoot: 32,
        },
      },
      {
        t: 0.38,
        ease: 'smooth',
        pose: {
          ...GUARD_BASE,
          rootX: 0.05,
          torso: 12,
          frontUpperArm: 22,
          frontForearm: 112,
          backUpperArm: -28,
          backForearm: 116,
        },
      },
      {
        t: 0.58,
        ease: 'snapOut',
        pose: {
          rootX: 0.16,
          rootY: -0.04,
          torso: 28,
          head: -18,
          frontUpperArm: -22,
          frontForearm: 112,
          backUpperArm: 96,
          backForearm: 4,
          frontThigh: 36,
          frontShin: -44,
          frontFoot: 8,
          backThigh: -32,
          backShin: -10,
          backFoot: 36,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'uppercut',
    label: '上勾拳',
    category: 'punches',
    duration: 0.95,
    duelReaction: 'hitRecoil',
    duelReactionPhaseOffset: 0.02,
    impacts: [{ t: 0.48, limb: 'backHand' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.24,
        ease: 'smooth',
        pose: {
          rootX: 0.02,
          rootY: -0.12,
          torso: 26,
          head: -18,
          frontUpperArm: 18,
          frontForearm: 108,
          backUpperArm: -34,
          backForearm: 88,
          frontThigh: 42,
          frontShin: -68,
          frontFoot: 22,
          backThigh: -18,
          backShin: -56,
          backFoot: 42,
        },
      },
      {
        t: 0.48,
        ease: 'snapOut',
        pose: {
          rootX: 0.14,
          rootY: 0.04,
          torso: -10,
          head: 8,
          frontUpperArm: -24,
          frontForearm: 102,
          backUpperArm: 112,
          backForearm: 68,
          frontThigh: 22,
          frontShin: -12,
          frontFoot: -6,
          backThigh: -26,
          backShin: -8,
          backFoot: 34,
        },
      },
      {
        t: 0.68,
        ease: 'smooth',
        pose: {
          rootX: 0.11,
          rootY: 0.0,
          torso: -4,
          head: 4,
          frontUpperArm: -12,
          frontForearm: 104,
          backUpperArm: 96,
          backForearm: 74,
          frontThigh: 22,
          frontShin: -20,
          frontFoot: 0,
          backThigh: -22,
          backShin: -14,
          backFoot: 30,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'heavyHook',
    label: '重摆拳',
    category: 'punches',
    duration: 1.0,
    duelReaction: 'duck',
    duelReactionPhaseOffset: -0.04,
    impacts: [{ t: 0.46, limb: 'frontHand' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.24,
        ease: 'smooth',
        pose: {
          rootX: -0.06,
          rootY: -0.05,
          torso: -8,
          head: 8,
          frontUpperArm: -48,
          frontForearm: 64,
          backUpperArm: 22,
          backForearm: 104,
          frontThigh: 18,
          frontShin: -28,
          frontFoot: 8,
          backThigh: -26,
          backShin: -24,
          backFoot: 30,
        },
      },
      {
        t: 0.46,
        ease: 'snapOut',
        pose: {
          rootX: 0.17,
          rootY: -0.04,
          torso: 30,
          head: -22,
          frontUpperArm: 88,
          frontForearm: 38,
          backUpperArm: -34,
          backForearm: 92,
          frontThigh: 38,
          frontShin: -46,
          frontFoot: 8,
          backThigh: -32,
          backShin: -12,
          backFoot: 38,
        },
      },
      {
        t: 0.66,
        ease: 'smooth',
        pose: {
          rootX: 0.14,
          rootY: -0.03,
          torso: 24,
          head: -16,
          frontUpperArm: 74,
          frontForearm: 58,
          backUpperArm: -24,
          backForearm: 96,
          frontThigh: 32,
          frontShin: -38,
          frontFoot: 6,
          backThigh: -26,
          backShin: -14,
          backFoot: 34,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'dashPunch',
    label: '冲刺直拳',
    category: 'punches',
    duration: 1.0,
    duelReaction: 'hitRecoil',
    duelReactionPhaseOffset: 0.0,
    impacts: [{ t: 0.44, limb: 'frontHand' }],
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.20,
        ease: 'smooth',
        pose: {
          rootX: -0.14,
          rootY: -0.10,
          torso: 34,
          head: -26,
          frontUpperArm: -42,
          frontForearm: 92,
          backUpperArm: -56,
          backForearm: 74,
          frontThigh: 44,
          frontShin: -76,
          frontFoot: 24,
          backThigh: -30,
          backShin: -36,
          backFoot: 42,
        },
      },
      {
        t: 0.44,
        ease: 'snapOut',
        pose: {
          rootX: 0.20,
          rootY: -0.07,
          torso: 36,
          head: -28,
          frontUpperArm: 96,
          frontForearm: 3,
          backUpperArm: -54,
          backForearm: 68,
          frontThigh: 46,
          frontShin: -58,
          frontFoot: 12,
          backThigh: -44,
          backShin: -8,
          backFoot: 44,
        },
      },
      {
        t: 0.68,
        ease: 'smooth',
        pose: {
          rootX: 0.14,
          rootY: -0.05,
          torso: 24,
          head: -18,
          frontUpperArm: 74,
          frontForearm: 32,
          backUpperArm: -28,
          backForearm: 92,
          frontThigh: 34,
          frontShin: -44,
          frontFoot: 8,
          backThigh: -30,
          backShin: -14,
          backFoot: 34,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },

  // ===================== DEFENSE & REACTIONS (防御与受击) =====================
  {
    id: 'block',
    label: '双臂格挡',
    category: 'defense',
    duration: 0.95,
    duelReaction: 'jabCross',
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.22,
        ease: 'snapOut',
        pose: {
          rootX: -0.05,
          rootY: -0.05,
          torso: -4,
          head: 12,
          frontUpperArm: 54,
          frontForearm: 112,
          backUpperArm: 42,
          backForearm: 116,
          frontThigh: 26,
          frontShin: -42,
          frontFoot: 14,
          backThigh: -28,
          backShin: -22,
          backFoot: 34,
        },
      },
      {
        t: 0.62,
        ease: 'linear',
        pose: {
          rootX: -0.08,
          rootY: -0.06,
          torso: -8,
          head: 14,
          frontUpperArm: 58,
          frontForearm: 114,
          backUpperArm: 46,
          backForearm: 118,
          frontThigh: 28,
          frontShin: -46,
          frontFoot: 16,
          backThigh: -32,
          backShin: -24,
          backFoot: 36,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'duck',
    label: '下蹲闪避',
    category: 'defense',
    duration: 0.92,
    duelReaction: 'heavyHook',
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.28,
        ease: 'snapOut',
        pose: {
          rootX: 0.02,
          rootY: -0.22,
          torso: 44,
          head: -22,
          frontUpperArm: 26,
          frontForearm: 114,
          backUpperArm: -6,
          backForearm: 118,
          frontThigh: 64,
          frontShin: -116,
          frontFoot: 38,
          backThigh: 22,
          backShin: -112,
          backFoot: 56,
        },
      },
      {
        t: 0.60,
        ease: 'linear',
        pose: {
          rootX: 0.04,
          rootY: -0.23,
          torso: 48,
          head: -24,
          frontUpperArm: 28,
          frontForearm: 116,
          backUpperArm: -4,
          backForearm: 120,
          frontThigh: 66,
          frontShin: -118,
          frontFoot: 38,
          backThigh: 24,
          backShin: -114,
          backFoot: 58,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'hitRecoil',
    label: '受击后仰',
    category: 'defense',
    duration: 0.95,
    duelReaction: 'highKick',
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.25,
        ease: 'smooth',
        pose: GUARD_BREATH,
      },
      {
        t: 0.44,
        ease: 'snapOut',
        pose: {
          rootX: -0.15,
          rootY: -0.02,
          torso: -32,
          head: -24,
          frontUpperArm: 62,
          frontForearm: 38,
          backUpperArm: -46,
          backForearm: 44,
          frontThigh: 26,
          frontShin: -22,
          frontFoot: 4,
          backThigh: -32,
          backShin: -34,
          backFoot: 36,
        },
      },
      {
        t: 0.68,
        ease: 'smooth',
        pose: {
          rootX: -0.12,
          rootY: -0.04,
          torso: -18,
          head: -10,
          frontUpperArm: 42,
          frontForearm: 68,
          backUpperArm: -28,
          backForearm: 74,
          frontThigh: 24,
          frontShin: -30,
          frontFoot: 8,
          backThigh: -26,
          backShin: -26,
          backFoot: 32,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
  {
    id: 'backRoll',
    label: '后滚翻受身',
    category: 'defense',
    duration: 1.15,
    duelReaction: 'dashPunch',
    keyframes: [
      { t: 0.0, pose: GUARD_BASE },
      {
        t: 0.18,
        ease: 'smooth',
        pose: {
          rootX: -0.06,
          rootY: -0.15,
          torso: 22,
          head: 14,
          frontUpperArm: 42,
          frontForearm: 92,
          backUpperArm: 18,
          backForearm: 96,
          frontThigh: 58,
          frontShin: -108,
          frontFoot: 34,
          backThigh: 38,
          backShin: -102,
          backFoot: 44,
        },
      },
      {
        t: 0.42,
        ease: 'smooth',
        pose: {
          rootX: -0.18,
          rootY: 0.06,
          torso: -115,
          head: 34,
          frontUpperArm: 120,
          frontForearm: 72,
          backUpperArm: 95,
          backForearm: 78,
          frontThigh: 128,
          frontShin: -116,
          frontFoot: 28,
          backThigh: 112,
          backShin: -112,
          backFoot: 28,
          airborne: true,
        },
      },
      {
        t: 0.64,
        ease: 'smooth',
        pose: {
          rootX: -0.22,
          rootY: 0.02,
          torso: -225,
          head: 32,
          frontUpperArm: 220,
          frontForearm: 64,
          backUpperArm: 195,
          backForearm: 68,
          frontThigh: 235,
          frontShin: -110,
          frontFoot: 22,
          backThigh: 215,
          backShin: -106,
          backFoot: 24,
          airborne: true,
        },
      },
      {
        t: 0.82,
        ease: 'smooth',
        pose: {
          rootX: -0.10,
          rootY: -0.12,
          torso: 26,
          head: -16,
          frontUpperArm: 28,
          frontForearm: 88,
          backUpperArm: -18,
          backForearm: 92,
          frontThigh: 46,
          frontShin: -78,
          frontFoot: 24,
          backThigh: -14,
          backShin: -44,
          backFoot: 34,
        },
      },
      { t: 1.0, pose: GUARD_BASE, ease: 'smooth' },
    ],
  },
];

export const COMBAT_CLIPS: readonly CombatClipSpec[] = CLIPS_LIST;

export const COMBAT_CLIP_MAP: Record<SingleClipId, CombatClipSpec> = Object.fromEntries(
  CLIPS_LIST.map((clip) => [clip.id, clip])
) as Record<SingleClipId, CombatClipSpec>;

export function getClipsByCategory(category: CombatCategoryId): CombatClipSpec[] {
  return CLIPS_LIST.filter((c) => c.category === category);
}

export function evaluateSingleClip(clipId: SingleClipId, timeSeconds: number): Pose2D {
  const spec = COMBAT_CLIP_MAP[clipId];
  const dur = Math.max(0.05, spec.duration);
  const norm = (((timeSeconds % dur) + dur) % dur) / dur;
  return sampleKeyframeTrack(spec.keyframes, norm);
}

/** Choreographed multi-move Duel Sparring sequence (White vs. Black) */
export interface SparringBeat {
  whiteClip: SingleClipId;
  blackClip: SingleClipId;
  attacker: 'white' | 'black';
  duration: number;
}

export const SPARRING_SEQUENCE: readonly SparringBeat[] = [
  // Opens immediately with the iconic reference-image White High Kick vs Black Hit/Guard!
  { whiteClip: 'highKick', blackClip: 'hitRecoil', attacker: 'white', duration: 1.1 },
  { whiteClip: 'block', blackClip: 'jabCross', attacker: 'black', duration: 0.98 },
  { whiteClip: 'uppercut', blackClip: 'hitRecoil', attacker: 'white', duration: 1.0 },
  { whiteClip: 'duck', blackClip: 'heavyHook', attacker: 'black', duration: 0.98 },
  { whiteClip: 'roundhouseKick', blackClip: 'block', attacker: 'white', duration: 1.12 },
  { whiteClip: 'backRoll', blackClip: 'dashPunch', attacker: 'black', duration: 1.12 },
  { whiteClip: 'flyingKick', blackClip: 'block', attacker: 'white', duration: 1.18 },
  { whiteClip: 'doubleSideKick', blackClip: 'hitRecoil', attacker: 'white', duration: 1.25 },
];

export const SPARRING_TOTAL_DURATION = SPARRING_SEQUENCE.reduce(
  (sum, beat) => sum + beat.duration,
  0
);

export interface DuelFrameResult {
  whitePose: Pose2D;
  blackPose: Pose2D;
  activeWhiteClip: SingleClipId;
  activeBlackClip: SingleClipId;
  attacker: 'white' | 'black';
  /** 0..1 intensity of impact burst at current frame */
  impactIntensity: number;
  impactLimb: ImpactWindow['limb'] | null;
}

function computeImpactAtNorm(
  spec: CombatClipSpec,
  norm: number
): { intensity: number; limb: ImpactWindow['limb'] | null } {
  if (!spec.impacts || spec.impacts.length === 0) {
    return { intensity: 0, limb: null };
  }
  const halfWindow = 0.085;
  for (const imp of spec.impacts) {
    const dist = Math.abs(norm - imp.t);
    if (dist <= halfWindow) {
      const intensity = Math.pow(1 - dist / halfWindow, 1.4);
      return { intensity, limb: imp.limb };
    }
  }
  return { intensity: 0, limb: null };
}

/**
 * Evaluates synchronized White & Black fighter poses for any selected CombatClipId.
 */
export function evaluateDuelFrame(
  clipId: CombatClipId,
  timeSeconds: number
): DuelFrameResult {
  if (clipId === 'autoSparring') {
    const looped =
      ((timeSeconds % SPARRING_TOTAL_DURATION) + SPARRING_TOTAL_DURATION) %
      SPARRING_TOTAL_DURATION;
    let cursor = 0;
    for (let i = 0; i < SPARRING_SEQUENCE.length; i++) {
      const beat = SPARRING_SEQUENCE[i];
      if (looped < cursor + beat.duration || i === SPARRING_SEQUENCE.length - 1) {
        const localT = looped - cursor;
        const norm = localT / beat.duration;
        const whiteSpec = COMBAT_CLIP_MAP[beat.whiteClip];
        const blackSpec = COMBAT_CLIP_MAP[beat.blackClip];
        const whitePose = sampleKeyframeTrack(whiteSpec.keyframes, norm);
        const blackPose = sampleKeyframeTrack(blackSpec.keyframes, norm);

        const attackerSpec = beat.attacker === 'white' ? whiteSpec : blackSpec;
        const impact = computeImpactAtNorm(attackerSpec, norm);
        return {
          whitePose,
          blackPose,
          activeWhiteClip: beat.whiteClip,
          activeBlackClip: beat.blackClip,
          attacker: beat.attacker,
          impactIntensity: impact.intensity,
          impactLimb: impact.limb,
        };
      }
      cursor += beat.duration;
    }
  }

  const singleId = clipId as SingleClipId;
  const spec = COMBAT_CLIP_MAP[singleId];
  const dur = Math.max(0.05, spec.duration);
  const norm = (((timeSeconds % dur) + dur) % dur) / dur;
  const whitePose = sampleKeyframeTrack(spec.keyframes, norm);

  const reactSpec = COMBAT_CLIP_MAP[spec.duelReaction];
  const reactOffset = spec.duelReactionPhaseOffset ?? 0;
  const reactNorm = ((norm + reactOffset) % 1 + 1) % 1;
  const blackPose = sampleKeyframeTrack(reactSpec.keyframes, reactNorm);

  // If user selected a defense/reaction clip for white, black becomes the attacker
  const whiteIsDefending = spec.category === 'defense';
  const attacker: 'white' | 'black' = whiteIsDefending ? 'black' : 'white';
  const impact = computeImpactAtNorm(
    whiteIsDefending ? reactSpec : spec,
    whiteIsDefending ? reactNorm : norm
  );

  return {
    whitePose,
    blackPose,
    activeWhiteClip: singleId,
    activeBlackClip: spec.duelReaction,
    attacker,
    impactIntensity: impact.intensity,
    impactLimb: impact.limb,
  };
}
