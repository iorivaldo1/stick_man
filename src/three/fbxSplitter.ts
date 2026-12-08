import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ParsedClipInfo {
  index: number;
  name: string;
  duration: number;
  trackCount: number;
}

export interface ParsedFbxSession {
  fileName: string;
  fileKind: 'fbx' | 'glb';
  fileSizeBytes: number;
  hasModel: boolean;
  meshCount: number;
  meshNames: string[];
  boneCount: number;
  clips: ParsedClipInfo[];
  defaultModelName: string;
  defaultAnimationName: string;
  sourceModelHeight: number;
  restHipsHeight: number;
  createPreviewClone: () => { model: THREE.Object3D; clips: THREE.AnimationClip[] };
  exportGlbs: (options: SplitExportOptions) => Promise<SplitExportResult>;
  dispose: () => void;
}

export interface SplitExportOptions {
  saveModel: boolean;
  modelName: string;
  saveAnimation: boolean;
  animationName: string;
  clipIndex: number;
}

export interface SplitExportResult {
  modelGlb?: Blob;
  animationGlb?: Blob;
}

const GENERIC_CLIP_NAMES = new Set([
  'mixamo.com',
  'take 001',
  'take001',
  'scene',
  'animation',
  'clip',
  'default',
]);

export function sanitizeAssetName(raw: string): string {
  return raw
    .trim()
    .replace(/\.[^.]+$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function isValidAssetName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('..')) return false;
  return /^[\u4e00-\u9fa5A-Za-z0-9_-]+$/.test(trimmed);
}

function disambiguateDuplicateBoneNames(root: THREE.Object3D): void {
  const seenCounts = new Map<string, number>();
  const queue: THREE.Object3D[] = [root];

  while (queue.length > 0) {
    const node = queue.shift()!;
    if ((node as THREE.Bone).isBone && node.name) {
      const baseName = node.name;
      const count = seenCounts.get(baseName) || 0;
      if (count > 0) {
        node.name = `${baseName}__skin${count}`;
      }
      seenCounts.set(baseName, count + 1);
    }
    for (const child of node.children) {
      queue.push(child);
    }
  }
}

function findPrimaryHipsBone(root: THREE.Object3D): THREE.Bone | null {
  let hips: THREE.Bone | null = null;
  root.traverse((obj) => {
    if (hips || !(obj as THREE.Bone).isBone) return;
    if (/hips|pelvis/i.test(obj.name) && !/__skin\d+$/i.test(obj.name)) {
      hips = obj as THREE.Bone;
    }
  });
  return hips;
}

function toStandardMaterial(mat: THREE.Material): THREE.Material {
  if (
    (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial ||
    (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
  ) {
    return mat;
  }

  const phong = mat as THREE.MeshPhongMaterial;
  const nameLower = (mat.name || '').toLowerCase();
  const isJointOrMetal =
    nameLower.includes('joint') ||
    nameLower.includes('metal') ||
    nameLower.includes('armor') ||
    nameLower.includes('gun') ||
    nameLower.includes('weapon');
  const shininess = typeof phong.shininess === 'number' ? phong.shininess : 30;
  const derivedRoughness = THREE.MathUtils.clamp(
    1 - Math.sqrt(Math.max(shininess, 1) / 120),
    0.28,
    0.78
  );

  const std = new THREE.MeshStandardMaterial({
    name: mat.name || '',
    color: phong.color ? phong.color.clone() : new THREE.Color(0xcccccc),
    emissive: phong.emissive ? phong.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity:
      typeof phong.emissiveIntensity === 'number' ? phong.emissiveIntensity : 1,
    roughness: isJointOrMetal ? 0.36 : derivedRoughness,
    metalness: isJointOrMetal ? 0.42 : 0.14,
    opacity: typeof mat.opacity === 'number' ? mat.opacity : 1,
    transparent: Boolean(mat.transparent),
    alphaTest: typeof mat.alphaTest === 'number' ? mat.alphaTest : 0,
    side: typeof mat.side === 'number' ? mat.side : THREE.FrontSide,
    vertexColors: Boolean(mat.vertexColors),
  });

  if (phong.map) std.map = phong.map;
  if (phong.normalMap) std.normalMap = phong.normalMap;
  if (phong.aoMap) std.aoMap = phong.aoMap;
  if (phong.emissiveMap) std.emissiveMap = phong.emissiveMap;

  return std;
}

function optimizeMeshGeometry(mesh: THREE.Mesh): void {
  if (!mesh.geometry || mesh.geometry.index) return;
  try {
    const indexed = mergeVertices(mesh.geometry, 1e-4);
    indexed.computeBoundingBox();
    indexed.computeBoundingSphere();
    mesh.geometry.dispose();
    mesh.geometry = indexed;
  } catch {
    // Keep original geometry if attributes cannot be merged safely
  }
}

function cloneSkeletonHierarchy(
  node: THREE.Object3D,
  referencedNames: Set<string>
): THREE.Object3D | null {
  if (
    (node as THREE.Mesh).isMesh ||
    (node as THREE.SkinnedMesh).isSkinnedMesh ||
    (node as THREE.Light).isLight ||
    (node as THREE.Camera).isCamera
  ) {
    return null;
  }

  if (
    (node as THREE.Bone).isBone &&
    /__skin\d+$/i.test(node.name) &&
    !referencedNames.has(node.name)
  ) {
    return null;
  }

  const clone = (node as THREE.Bone).isBone ? new THREE.Bone() : new THREE.Group();
  clone.name = node.name;
  clone.position.copy(node.position);
  clone.quaternion.copy(node.quaternion);
  clone.scale.copy(node.scale);

  for (const child of node.children) {
    const childClone = cloneSkeletonHierarchy(child, referencedNames);
    if (childClone) {
      clone.add(childClone);
    }
  }
  return clone;
}

async function waitForTexturesLoaded(root: THREE.Object3D): Promise<void> {
  const images = new Set<HTMLImageElement>();
  const collectTexture = (tex?: THREE.Texture | null) => {
    if (!tex || !tex.image) return;
    if (typeof HTMLImageElement !== 'undefined' && tex.image instanceof HTMLImageElement) {
      if (!tex.image.complete) {
        images.add(tex.image);
      }
    }
  };

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const m = mat as THREE.MeshStandardMaterial;
      collectTexture(m.map);
      collectTexture(m.normalMap);
      collectTexture(m.roughnessMap);
      collectTexture(m.metalnessMap);
      collectTexture(m.aoMap);
      collectTexture(m.emissiveMap);
    }
  });

  if (images.size === 0) return;

  await Promise.all(
    Array.from(images).map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = window.setTimeout(resolve, 4000);
          const done = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        })
    )
  );
}

function disposeGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const m = mat as THREE.MeshStandardMaterial;
      m.map?.dispose();
      m.normalMap?.dispose();
      m.roughnessMap?.dispose();
      m.metalnessMap?.dispose();
      m.aoMap?.dispose();
      m.emissiveMap?.dispose();
      mat.dispose();
    }
  });
}

async function exportBinaryGlb(
  object3d: THREE.Object3D,
  animations: THREE.AnimationClip[]
): Promise<Blob> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(object3d, {
    binary: true,
    animations,
    onlyVisible: false,
  });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error('导出二进制 GLB 失败');
  }
  return new Blob([result], { type: 'model/gltf-binary' });
}

export async function parseFbxFile(file: File): Promise<ParsedFbxSession> {
  const arrayBuffer = await file.arrayBuffer();
  const loader = new FBXLoader();
  const group = loader.parse(arrayBuffer, '');

  // Measure bind-pose dimensions before any mutations
  group.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(group);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  disambiguateDuplicateBoneNames(group);

  let meshCount = 0;
  let boneCount = 0;
  const meshNames: string[] = [];
  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshCount++;
      if (obj.name) meshNames.push(obj.name);
    }
    if ((obj as THREE.Bone).isBone && !/__skin\d+$/i.test(obj.name)) boneCount++;
  });

  const hipsBone = findPrimaryHipsBone(group);
  let restHipsHeight = 0;
  if (hipsBone) {
    const hipsPos = new THREE.Vector3();
    hipsBone.getWorldPosition(hipsPos);
    restHipsHeight = hipsPos.y - (Number.isFinite(rawBox.min.y) ? rawBox.min.y : 0);
  }

  const validClips = (group.animations || [])
    .filter((clip) => clip.tracks.length > 0 && clip.duration > 0)
    .sort((a, b) => b.tracks.length - a.tracks.length || b.duration - a.duration);

  const fileStem = sanitizeAssetName(file.name) || 'character';
  const primaryClip = validClips[0];
  let defaultAnimationName = fileStem;
  if (primaryClip?.name) {
    const cleanClip = sanitizeAssetName(primaryClip.name.split('|').pop() || primaryClip.name);
    if (cleanClip && !GENERIC_CLIP_NAMES.has(primaryClip.name.trim().toLowerCase())) {
      defaultAnimationName = cleanClip;
    }
  }

  let materialsPrepared = false;
  let disposed = false;

  return {
    fileName: file.name,
    fileKind: 'fbx',
    fileSizeBytes: file.size,
    hasModel: meshCount > 0,
    meshCount,
    meshNames,
    boneCount,
    clips: validClips.map((clip, index) => ({
      index,
      name: clip.name || `动作 ${index + 1}`,
      duration: clip.duration,
      trackCount: clip.tracks.length,
    })),
    defaultModelName: fileStem,
    defaultAnimationName,
    sourceModelHeight: Number.isFinite(rawSize.y) ? rawSize.y : 0,
    restHipsHeight: Number.isFinite(restHipsHeight) ? restHipsHeight : 0,
    createPreviewClone: () => {
      const cloned = SkeletonUtils.clone(group);
      cloned.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.material) {
            if (Array.isArray(mesh.material)) {
              mesh.material = mesh.material.map((m) => toStandardMaterial(m).clone());
            } else {
              mesh.material = toStandardMaterial(mesh.material).clone();
            }
          }
          mesh.frustumCulled = false;
        }
      });
      return {
        model: cloned,
        clips: validClips.map((c) => c.clone()),
      };
    },
    exportGlbs: async (options: SplitExportOptions): Promise<SplitExportResult> => {
      if (disposed) {
        throw new Error('解析会话已释放，请重新选择文件');
      }

      const result: SplitExportResult = {};

      if (options.saveAnimation) {
        const chosenClip = validClips[options.clipIndex] || validClips[0];
        if (!chosenClip) {
          throw new Error('当前 FBX 文件中未包含有效动画轨道');
        }
        const animClip = chosenClip.clone();
        animClip.name = options.animationName.trim();
        animClip.optimize();

        const referencedBones = new Set(
          animClip.tracks.map((track) => track.name.split('.')[0])
        );
        const animRigRoot = cloneSkeletonHierarchy(group, referencedBones);
        if (!animRigRoot) {
          throw new Error('未能从 FBX 中提取骨骼节点层级');
        }

        animRigRoot.name = `${animClip.name}_rig`;
        animRigRoot.userData = {
          animationName: animClip.name,
          sourceModelName: options.saveModel ? options.modelName.trim() : fileStem,
          sourceModelHeight: Number.isFinite(rawSize.y) ? rawSize.y : 0,
          restHipsHeight: Number.isFinite(restHipsHeight) ? restHipsHeight : 0,
        };

        result.animationGlb = await exportBinaryGlb(animRigRoot, [animClip]);
      }

      if (options.saveModel) {
        if (meshCount === 0) {
          throw new Error('当前 FBX 文件中未包含网格模型');
        }

        await waitForTexturesLoaded(group);

        if (!materialsPrepared) {
          group.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              optimizeMeshGeometry(mesh);
              if (mesh.material) {
                if (Array.isArray(mesh.material)) {
                  mesh.material = mesh.material.map(toStandardMaterial);
                } else {
                  mesh.material = toStandardMaterial(mesh.material);
                }
              }
            }
          });
          materialsPrepared = true;
        }

        const prevAnims = group.animations;
        group.animations = [];
        group.name = options.modelName.trim();
        group.userData = {
          ...(group.userData || {}),
          modelName: options.modelName.trim(),
          sourceModelHeight: Number.isFinite(rawSize.y) ? rawSize.y : 0,
          restHipsHeight: Number.isFinite(restHipsHeight) ? restHipsHeight : 0,
        };

        try {
          result.modelGlb = await exportBinaryGlb(group, []);
        } finally {
          group.animations = prevAnims;
        }
      }

      return result;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      disposeGroup(group);
    },
  };
}

export async function parseGlbFile(file: File): Promise<ParsedFbxSession> {
  const arrayBuffer = await file.arrayBuffer();
  if (arrayBuffer.byteLength < 12) {
    throw new Error('该文件体积过小，不是有效的二进制 GLB 模型');
  }
  const magic = new DataView(arrayBuffer, 0, 4).getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error('文件头校验失败，请选择有效的二进制 .glb 文件');
  }

  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(arrayBuffer, '');
  const group = gltf.scene;

  group.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(group);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  let meshCount = 0;
  let boneCount = 0;
  const meshNames: string[] = [];
  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshCount++;
      if (obj.name) meshNames.push(obj.name);
    }
    if ((obj as THREE.Bone).isBone) boneCount++;
  });

  const hipsBone = findPrimaryHipsBone(group);
  let restHipsHeight = 0;
  if (hipsBone) {
    const hipsPos = new THREE.Vector3();
    hipsBone.getWorldPosition(hipsPos);
    restHipsHeight = hipsPos.y - (Number.isFinite(rawBox.min.y) ? rawBox.min.y : 0);
  }

  const validClips = (gltf.animations || [])
    .filter((clip) => clip.tracks.length > 0 && clip.duration > 0)
    .sort((a, b) => b.tracks.length - a.tracks.length || b.duration - a.duration);

  const fileStem = sanitizeAssetName(file.name) || 'character';
  const primaryClip = validClips[0];
  let defaultAnimationName = fileStem;
  if (primaryClip?.name) {
    const cleanClip = sanitizeAssetName(primaryClip.name.split('|').pop() || primaryClip.name);
    if (cleanClip && !GENERIC_CLIP_NAMES.has(primaryClip.name.trim().toLowerCase())) {
      defaultAnimationName = cleanClip;
    }
  }

  let disposed = false;

  return {
    fileName: file.name,
    fileKind: 'glb',
    fileSizeBytes: file.size,
    hasModel: meshCount > 0,
    meshCount,
    meshNames,
    boneCount,
    clips: validClips.map((clip, index) => ({
      index,
      name: clip.name || `动作 ${index + 1}`,
      duration: clip.duration,
      trackCount: clip.tracks.length,
    })),
    defaultModelName: fileStem,
    defaultAnimationName,
    sourceModelHeight: Number.isFinite(rawSize.y) ? rawSize.y : 0,
    restHipsHeight: Number.isFinite(restHipsHeight) ? restHipsHeight : 0,
    createPreviewClone: () => {
      const cloned = SkeletonUtils.clone(group);
      cloned.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.material) {
            if (Array.isArray(mesh.material)) {
              mesh.material = mesh.material.map((m) => m.clone());
            } else {
              mesh.material = mesh.material.clone();
            }
          }
          mesh.frustumCulled = false;
        }
      });
      return {
        model: cloned,
        clips: validClips.map((c) => c.clone()),
      };
    },
    exportGlbs: async (options: SplitExportOptions): Promise<SplitExportResult> => {
      if (disposed) {
        throw new Error('解析会话已释放，请重新选择文件');
      }

      const result: SplitExportResult = {};

      // Preserve the original GLB file directly when saving a model (no re-encoding or bloat for 20-500MB models)
      if (options.saveModel) {
        if (meshCount === 0) {
          throw new Error('当前 GLB 文件中未包含网格模型');
        }
        result.modelGlb = file;
      }

      if (options.saveAnimation) {
        const chosenClip = validClips[options.clipIndex] || validClips[0];
        if (!chosenClip) {
          throw new Error('当前 GLB 文件中未包含有效动画轨道');
        }
        // If this is already a pure animation GLB with a single clip, upload it directly
        if (meshCount === 0 && validClips.length === 1) {
          result.animationGlb = file;
        } else {
          const animClip = chosenClip.clone();
          animClip.name = options.animationName.trim();
          animClip.optimize();

          const referencedBones = new Set(
            animClip.tracks.map((track) => track.name.split('.')[0])
          );
          const animRigRoot = cloneSkeletonHierarchy(group, referencedBones);
          if (!animRigRoot) {
            throw new Error('未能从 GLB 中提取骨骼节点层级');
          }

          animRigRoot.name = `${animClip.name}_rig`;
          animRigRoot.userData = {
            animationName: animClip.name,
            sourceModelName: options.saveModel ? options.modelName.trim() : fileStem,
            sourceModelHeight: Number.isFinite(rawSize.y) ? rawSize.y : 0,
            restHipsHeight: Number.isFinite(restHipsHeight) ? restHipsHeight : 0,
          };

          result.animationGlb = await exportBinaryGlb(animRigRoot, [animClip]);
        }
      }

      return result;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      disposeGroup(group);
    },
  };
}

export async function parseAssetFile(file: File): Promise<ParsedFbxSession> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.glb')) {
    return parseGlbFile(file);
  }
  if (lower.endsWith('.fbx')) {
    return parseFbxFile(file);
  }
  throw new Error('仅支持 .fbx 或 .glb 格式的 3D 模型与动作文件');
}

