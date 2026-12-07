import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Polyfill FileReader for Three.js GLTFExporter in Node.js
if (typeof globalThis.FileReader === 'undefined') {
  class NodeFileReader {
    constructor() {
      this.result = null;
      this.onload = null;
      this.onloadend = null;
      this.onerror = null;
    }

    readAsArrayBuffer(blob) {
      blob
        .arrayBuffer()
        .then((buffer) => {
          this.result = buffer;
          if (typeof this.onload === 'function') this.onload({ target: this });
          if (typeof this.onloadend === 'function') this.onloadend({ target: this });
        })
        .catch((err) => {
          if (typeof this.onerror === 'function') this.onerror(err);
        });
    }

    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buffer) => {
          const base64 = Buffer.from(buffer).toString('base64');
          const mime = blob.type || 'application/octet-stream';
          this.result = `data:${mime};base64,${base64}`;
          if (typeof this.onload === 'function') this.onload({ target: this });
          if (typeof this.onloadend === 'function') this.onloadend({ target: this });
        })
        .catch((err) => {
          if (typeof this.onerror === 'function') this.onerror(err);
        });
    }
  }
  globalThis.FileReader = NodeFileReader;
}

function parseArgs(argv) {
  const args = { input: '', model: '', anim: '', outModels: 'public/models', outAnims: 'public/animations' };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--model' && argv[i + 1]) {
      args.model = argv[++i];
    } else if (token === '--anim' && argv[i + 1]) {
      args.anim = argv[++i];
    } else if (token === '--out-models' && argv[i + 1]) {
      args.outModels = argv[++i];
    } else if (token === '--out-anims' && argv[i + 1]) {
      args.outAnims = argv[++i];
    } else if (!token.startsWith('--') && !args.input) {
      args.input = token;
    }
  }
  return args;
}

function toStandardMaterial(mat) {
  if (!mat) return mat;
  if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
    return mat;
  }

  const nameLower = (mat.name || '').toLowerCase();
  const isJointOrMetal = nameLower.includes('joint') || nameLower.includes('metal') || nameLower.includes('armor');
  const shininess = typeof mat.shininess === 'number' ? mat.shininess : 30;
  const derivedRoughness = THREE.MathUtils.clamp(1 - Math.sqrt(Math.max(shininess, 1) / 120), 0.28, 0.78);

  const std = new THREE.MeshStandardMaterial({
    name: mat.name || '',
    color: mat.color ? mat.color.clone() : new THREE.Color(0xcccccc),
    emissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
    emissiveIntensity: typeof mat.emissiveIntensity === 'number' ? mat.emissiveIntensity : 1,
    roughness: isJointOrMetal ? 0.34 : derivedRoughness,
    metalness: isJointOrMetal ? 0.45 : 0.14,
    opacity: typeof mat.opacity === 'number' ? mat.opacity : 1,
    transparent: Boolean(mat.transparent),
    alphaTest: typeof mat.alphaTest === 'number' ? mat.alphaTest : 0,
    side: typeof mat.side === 'number' ? mat.side : THREE.FrontSide,
    vertexColors: Boolean(mat.vertexColors),
  });

  // Preserve valid texture maps only when backed by real image data
  if (mat.map && mat.map.image) std.map = mat.map;
  if (mat.normalMap && mat.normalMap.image) std.normalMap = mat.normalMap;
  if (mat.roughnessMap && mat.roughnessMap.image) std.roughnessMap = mat.roughnessMap;
  if (mat.metalnessMap && mat.metalnessMap.image) std.metalnessMap = mat.metalnessMap;
  if (mat.aoMap && mat.aoMap.image) std.aoMap = mat.aoMap;
  if (mat.emissiveMap && mat.emissiveMap.image) std.emissiveMap = mat.emissiveMap;

  return std;
}

function disambiguateDuplicateBoneNames(root) {
  const seenCounts = new Map();
  // Breadth-first traversal guarantees parent bones keep canonical names
  const queue = [root];
  while (queue.length > 0) {
    const node = queue.shift();
    if (node.isBone && node.name) {
      const count = seenCounts.get(node.name) || 0;
      if (count > 0) {
        node.name = `${node.name}__skin${count}`;
      }
      seenCounts.set(node.name.replace(/__skin\d+$/, ''), count + 1);
    }
    for (const child of node.children) {
      queue.push(child);
    }
  }
}

function cloneSkeletonHierarchy(node, referencedNames) {
  if (node.isMesh || node.isSkinnedMesh || node.isLight || node.isCamera) {
    return null;
  }

  // Skip duplicate non-animated leaf bone clones
  if (node.isBone && /__skin\d+$/.test(node.name) && !referencedNames.has(node.name)) {
    return null;
  }

  const clone = node.isBone ? new THREE.Bone() : new THREE.Group();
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

function findPrimaryHipsBone(root) {
  let hips = null;
  root.traverse((obj) => {
    if (hips || !obj.isBone) return;
    if (/hips/i.test(obj.name) && !/__skin\d+$/.test(obj.name)) {
      hips = obj;
    }
  });
  return hips;
}

function optimizeMeshGeometry(mesh) {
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

async function exportGlb(object3d, animations = []) {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(object3d, {
    binary: true,
    animations,
    onlyVisible: false,
  });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error('Expected binary ArrayBuffer from GLTFExporter');
  }
  return Buffer.from(result);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input || !args.model || !args.anim) {
    console.error('Usage: node scripts/split-fbx.mjs <input.fbx> --model <name> --anim <name>');
    process.exit(1);
  }

  const inputPath = path.resolve(args.input);
  if (!fs.existsSync(inputPath)) {
    console.error(`Input FBX not found: ${inputPath}`);
    process.exit(1);
  }

  const rawBuf = fs.readFileSync(inputPath);
  const arrayBuffer = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);

  const loader = new FBXLoader();
  const group = loader.parse(arrayBuffer, path.dirname(inputPath) + path.sep);

  // Measure bind-pose height & hips height before exporting
  group.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(group);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  disambiguateDuplicateBoneNames(group);

  const hipsBone = findPrimaryHipsBone(group);
  let restHipsY = 0;
  if (hipsBone) {
    const hipsPos = new THREE.Vector3();
    hipsBone.getWorldPosition(hipsPos);
    restHipsY = hipsPos.y - (Number.isFinite(rawBox.min.y) ? rawBox.min.y : 0);
  }

  // Convert legacy Phong/Lambert materials to PBR MeshStandardMaterial and index geometry
  group.traverse((obj) => {
    if (obj.isMesh) {
      optimizeMeshGeometry(obj);
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map(toStandardMaterial);
        } else {
          obj.material = toStandardMaterial(obj.material);
        }
      }
    }
  });

  // Pick the primary non-empty AnimationClip
  const validClips = (group.animations || []).filter((c) => c.tracks && c.tracks.length > 0 && c.duration > 0);
  validClips.sort((a, b) => b.tracks.length - a.tracks.length || b.duration - a.duration);
  const sourceClip = validClips[0];
  if (!sourceClip) {
    throw new Error(`No non-empty AnimationClip found in ${args.input}`);
  }

  const animClip = sourceClip.clone();
  animClip.name = args.anim;
  animClip.optimize();

  // Strip animations from model scene before model GLB export
  group.animations = [];
  group.name = args.model;
  group.userData = {
    ...(group.userData || {}),
    modelName: args.model,
    sourceModelHeight: rawSize.y,
    restHipsHeight: restHipsY,
  };

  // Build compact skeleton-only scene for animation GLB export
  const referencedBoneNames = new Set(
    animClip.tracks.map((track) => track.name.split('.')[0])
  );
  const animRigRoot = cloneSkeletonHierarchy(group, referencedBoneNames);
  if (!animRigRoot) {
    throw new Error('Failed to build skeleton hierarchy for animation export');
  }
  animRigRoot.name = `${args.anim}_rig`;
  animRigRoot.userData = {
    animationName: args.anim,
    sourceModelName: args.model,
    sourceModelHeight: rawSize.y,
    restHipsHeight: restHipsY,
  };

  fs.mkdirSync(path.resolve(args.outModels), { recursive: true });
  fs.mkdirSync(path.resolve(args.outAnims), { recursive: true });

  const modelOutPath = path.resolve(args.outModels, `${args.model}.glb`);
  const animOutPath = path.resolve(args.outAnims, `${args.anim}.glb`);

  const modelGlb = await exportGlb(group, []);
  fs.writeFileSync(modelOutPath, modelGlb);

  const animGlb = await exportGlb(animRigRoot, [animClip]);
  fs.writeFileSync(animOutPath, animGlb);

  console.log(
    JSON.stringify(
      {
        input: path.relative(process.cwd(), inputPath),
        inputSizeKB: +(rawBuf.length / 1024).toFixed(1),
        modelOut: path.relative(process.cwd(), modelOutPath),
        modelSizeKB: +(modelGlb.length / 1024).toFixed(1),
        animOut: path.relative(process.cwd(), animOutPath),
        animSizeKB: +(animGlb.length / 1024).toFixed(1),
        tracks: animClip.tracks.length,
        durationSec: +animClip.duration.toFixed(2),
        sourceModelHeight: +rawSize.y.toFixed(2),
        restHipsHeight: +restHipsY.toFixed(2),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
