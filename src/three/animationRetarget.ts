import * as THREE from 'three';

export interface AnimationSourceMeta {
  sourceModelName?: string;
  sourceModelHeight?: number;
  restHipsHeight?: number;
}

/**
 * Normalizes Mixamo / FBX / glTF bone names into a canonical lowercase key
 * so clips exported from one humanoid rig can drive another humanoid rig cleanly.
 */
export function normalizeBoneName(name: string): string {
  return name
    .replace(/__skin\d+$/i, '')
    .replace(/^mixamorig\d*[:_]?/i, '')
    .replace(/^armature[:_|/]/i, '')
    .replace(/^bip0*\d+[:_\s]?/i, '')
    .replace(/^character\d*[:_]?/i, '')
    .replace(/[\s:_-]+/g, '')
    .toLowerCase();
}

function collectModelBoneIndex(root: THREE.Object3D): {
  exactNames: Set<string>;
  normalizedToExact: Map<string, string>;
  hipsBone: THREE.Bone | null;
} {
  const exactNames = new Set<string>();
  const normalizedToExact = new Map<string, string>();
  let hipsBone: THREE.Bone | null = null;

  root.traverse((obj) => {
    if (!(obj as THREE.Bone).isBone || !obj.name) return;
    if (/__skin\d+$/i.test(obj.name)) return;

    exactNames.add(obj.name);
    const key = normalizeBoneName(obj.name);
    if (!normalizedToExact.has(key)) {
      normalizedToExact.set(key, obj.name);
    }
    if (!hipsBone && (key === 'hips' || key === 'pelvis' || key === 'root')) {
      hipsBone = obj as THREE.Bone;
    }
  });

  return { exactNames, normalizedToExact, hipsBone };
}

export function measureLocalHipsHeight(root: THREE.Object3D): number {
  const { hipsBone } = collectModelBoneIndex(root);
  if (!hipsBone) return 0;

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const hipsWorld = new THREE.Vector3();
  hipsBone.getWorldPosition(hipsWorld);

  const scaleY = Math.abs(root.scale.y) > 1e-6 ? Math.abs(root.scale.y) : 1;
  if (!box.isEmpty() && Number.isFinite(box.min.y)) {
    return (hipsWorld.y - box.min.y) / scaleY;
  }
  return hipsBone.position.y;
}

/**
 * Adapts an AnimationClip to a target rigged model:
 * - Resolves bone track names via exact or normalized humanoid matching.
 * - Scales root hips translation tracks proportionally to the target rig's hips height.
 * - Drops non-root translation tracks when retargeting across different character models
 *   to avoid limb stretching while preserving full rotational fidelity.
 */
export function retargetClipForModel(
  sourceClip: THREE.AnimationClip,
  targetModel: THREE.Object3D,
  targetModelName: string,
  sourceMeta: AnimationSourceMeta = {}
): THREE.AnimationClip {
  const { exactNames, normalizedToExact } = collectModelBoneIndex(targetModel);
  const isSameSourceModel =
    Boolean(sourceMeta.sourceModelName) &&
    sourceMeta.sourceModelName?.toLowerCase() === targetModelName.toLowerCase();

  const targetLocalHipsHeight = measureLocalHipsHeight(targetModel);
  const sourceRestHipsHeight = sourceMeta.restHipsHeight || 0;
  let hipsPositionScale = 1;
  if (
    !isSameSourceModel &&
    sourceRestHipsHeight > 1e-4 &&
    targetLocalHipsHeight > 1e-4
  ) {
    hipsPositionScale = targetLocalHipsHeight / sourceRestHipsHeight;
  }

  const adaptedTracks: THREE.KeyframeTrack[] = [];

  for (const track of sourceClip.tracks) {
    const dotIdx = track.name.indexOf('.');
    if (dotIdx === -1) continue;

    const rawBoneName = track.name.slice(0, dotIdx);
    const propertyPath = track.name.slice(dotIdx); // e.g. ".quaternion", ".position"
    const normalizedKey = normalizeBoneName(rawBoneName);

    let resolvedBoneName: string | undefined;
    if (exactNames.has(rawBoneName)) {
      resolvedBoneName = rawBoneName;
    } else {
      resolvedBoneName = normalizedToExact.get(normalizedKey);
    }

    if (!resolvedBoneName) {
      continue;
    }

    const isHips = normalizedKey === 'hips' || normalizedKey === 'pelvis';
    const isPositionTrack = propertyPath === '.position';
    const isScaleTrack = propertyPath === '.scale';

    // When retargeting across distinct rigs, keep rotations + scaled hips translation only
    if (!isSameSourceModel && isScaleTrack) {
      continue;
    }
    if (!isSameSourceModel && isPositionTrack && !isHips) {
      continue;
    }

    const clonedTrack = track.clone();
    clonedTrack.name = `${resolvedBoneName}${propertyPath}`;

    if (isPositionTrack && isHips && Math.abs(hipsPositionScale - 1) > 1e-4) {
      const scaledValues = new Float32Array(clonedTrack.values.length);
      for (let i = 0; i < clonedTrack.values.length; i++) {
        scaledValues[i] = clonedTrack.values[i] * hipsPositionScale;
      }
      clonedTrack.values = scaledValues;
    }

    adaptedTracks.push(clonedTrack);
  }

  return new THREE.AnimationClip(
    `${sourceClip.name}__${targetModelName}`,
    sourceClip.duration,
    adaptedTracks
  );
}
