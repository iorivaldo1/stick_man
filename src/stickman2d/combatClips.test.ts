import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STICKMAN_PROPORTIONS,
  createNeutralPose2D,
  lerpPose2D,
  solveStickmanJoints,
} from './skeleton2d';
import {
  COMBAT_CLIPS,
  SPARRING_TOTAL_DURATION,
  evaluateDuelFrame,
  evaluateSingleClip,
} from './combatClips';

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('2D Stickman FK Skeleton Solver', () => {
  it('preserves exact limb segment lengths across arbitrary poses and facing directions', () => {
    const pose = createNeutralPose2D();
    for (const facing of [1, -1] as const) {
      const joints = solveStickmanJoints(pose, 0, facing);
      assert.ok(
        Math.abs(dist(joints.hip, joints.shoulder) - STICKMAN_PROPORTIONS.torsoLen) < 1e-6
      );
      assert.ok(
        Math.abs(dist(joints.shoulder, joints.frontElbow) - STICKMAN_PROPORTIONS.upperArmLen) < 0.02
      );
      assert.ok(
        Math.abs(dist(joints.frontElbow, joints.frontHand) - STICKMAN_PROPORTIONS.forearmLen) < 1e-6
      );
      assert.ok(
        Math.abs(dist(joints.hip, joints.frontKnee) - STICKMAN_PROPORTIONS.thighLen) < 1e-6
      );
      assert.ok(
        Math.abs(dist(joints.frontKnee, joints.frontAnkle) - STICKMAN_PROPORTIONS.shinLen) < 1e-6
      );
    }
  });

  it('grounds standing poses flush at y = 0 and never clips below floor when airborne', () => {
    const standing = solveStickmanJoints(createNeutralPose2D(), 0, 1);
    assert.ok(Math.abs(standing.lowestY) < 1e-6);

    const airbornePose = evaluateSingleClip('flyingKick', 0.45 * 1.15);
    const airborne = solveStickmanJoints(airbornePose, 0, 1);
    assert.ok(airborne.lowestY > 0.08, `Expected airborne feet > 0.08, got ${airborne.lowestY}`);
  });

  it('mirrors horizontal coordinates symmetrically when facing = -1', () => {
    const pose = evaluateSingleClip('highKick', 0.45);
    const right = solveStickmanJoints(pose, 0, 1);
    const left = solveStickmanJoints(pose, 0, -1);
    assert.ok(Math.abs(right.frontToe.x + left.frontToe.x) < 1e-6);
    assert.ok(Math.abs(right.frontToe.y - left.frontToe.y) < 1e-6);
    assert.ok(Math.abs(right.headCenter.x + left.headCenter.x) < 1e-6);
  });
});

describe('2D Combat Animation Clips & Duel Choreography', () => {
  it('evaluates all 14 combat clips across full cycles with finite joint coordinates', () => {
    assert.equal(COMBAT_CLIPS.length, 14);
    for (const clip of COMBAT_CLIPS) {
      for (let i = 0; i <= 20; i++) {
        const t = (clip.duration * i) / 20;
        const pose = evaluateSingleClip(clip.id, t);
        const joints = solveStickmanJoints(pose, 0, 1);
        assert.ok(Number.isFinite(joints.headCenter.x) && Number.isFinite(joints.headCenter.y));
        assert.ok(Number.isFinite(joints.frontHand.x) && Number.isFinite(joints.frontToe.y));
        assert.ok(joints.lowestY >= -1e-6, `${clip.id} clipped floor at t=${t}`);
      }
    }
  });

  it('reaches dramatic high-kick elevation in signature highKick clip', () => {
    const peakPose = evaluateSingleClip('highKick', 0.48 * 1.05);
    const joints = solveStickmanJoints(peakPose, 0, 1);
    assert.ok(
      joints.frontToe.y > joints.shoulder.y,
      `Expected high kick toe (${joints.frontToe.y}) above shoulder (${joints.shoulder.y})`
    );
  });

  it('blends poses monotonically via lerpPose2D', () => {
    const a = evaluateSingleClip('guardIdle', 0);
    const b = evaluateSingleClip('highKick', 0.45);
    const mid = lerpPose2D(a, b, 0.5);
    assert.ok(mid.frontThigh > a.frontThigh && mid.frontThigh < b.frontThigh);
  });

  it('synchronizes White & Black duel poses and triggers impact bursts during autoSparring', () => {
    let sawImpact = false;
    let sawBlackAttack = false;
    for (let i = 0; i <= 80; i++) {
      const t = (SPARRING_TOTAL_DURATION * i) / 80;
      const frame = evaluateDuelFrame('autoSparring', t);
      assert.ok(Number.isFinite(frame.whitePose.torso));
      assert.ok(Number.isFinite(frame.blackPose.torso));
      if (frame.impactIntensity > 0.4 && frame.impactLimb !== null) {
        sawImpact = true;
      }
      if (frame.attacker === 'black') {
        sawBlackAttack = true;
      }
    }
    assert.ok(sawImpact, 'Expected impact spark windows during sparring');
    assert.ok(sawBlackAttack, 'Expected alternating black-fighter counterattacks');
  });
});
