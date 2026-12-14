import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadGlbBinaryWithCache, type ModelAsset } from '../assets/assetCatalog';

const THUMB_WIDTH = 240;
const THUMB_HEIGHT = 320;
const TARGET_HEIGHT = 1.8;

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.05,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(4, 6, 10, 0.58)');
    grad.addColorStop(0.55, 'rgba(4, 6, 10, 0.22)');
    grad.addColorStop(1, 'rgba(4, 6, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of materials) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.aoMap?.dispose();
        std.emissiveMap?.dispose();
        std.alphaMap?.dispose();
        std.bumpMap?.dispose();
        mat.dispose();
      }
    }
  });
}

function normalizeAndMeasure(model: THREE.Object3D): THREE.Vector3 {
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  model.scale.set(1, 1, 1);
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3(1, TARGET_HEIGHT, 1);
  box.getSize(size);

  if (!box.isEmpty() && Number.isFinite(box.min.y) && size.y > 1e-3) {
    const scale = TARGET_HEIGHT / size.y;
    model.scale.multiplyScalar(scale);
    model.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(model);
    if (!scaledBox.isEmpty() && Number.isFinite(scaledBox.min.y)) {
      const center = new THREE.Vector3();
      scaledBox.getCenter(center);
      model.position.x -= center.x;
      model.position.z -= center.z;
      model.position.y -= scaledBox.min.y;
      model.updateMatrixWorld(true);
      scaledBox.getSize(size);
    }
  }

  model.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.frustumCulled = false;
    }
  });

  return size;
}

export interface ModelThumbnailSession {
  renderThumbnail: (model: ModelAsset, signal?: AbortSignal) => Promise<string>;
  dispose: () => void;
}

/**
 * Creates a single shared offscreen WebGLRenderer studio rig for rendering
 * sequential 3D portrait thumbnails without exhausting browser WebGL contexts.
 * Caller MUST call `dispose()` when the batch finishes or component unmounts.
 */
export function createModelThumbnailSession(): ModelThumbnailSession {
  const isSoftwareGl = detectSoftwareWebGL();
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x121620);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmremGenerator.dispose();

  // Balanced 3-point studio lighting matching main StageViewer
  const hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x202533, 1.0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.25);
  keyLight.position.set(2.6, 5.2, 4.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xc8dcff, 1.4);
  rimLight.position.set(-2.4, 3.2, -3.8);
  scene.add(rimLight);

  // Subtle studio plinth + soft radial contact shadow
  const floorGeo = new THREE.CircleGeometry(1.15, 40);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x1c2230,
    roughness: 0.92,
    metalness: 0.04,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  scene.add(floorMesh);

  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(1.45, 1.45);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.position.y = 0.004;
  scene.add(shadowPlane);

  const aspect = THUMB_WIDTH / THUMB_HEIGHT;
  const fovDeg = 34;
  const camera = new THREE.PerspectiveCamera(fovDeg, aspect, 0.05, 50);

  const loader = new GLTFLoader();
  let disposed = false;

  const renderThumbnail = async (
    model: ModelAsset,
    signal?: AbortSignal
  ): Promise<string> => {
    if (disposed || signal?.aborted) {
      throw new DOMException('缩略图渲染已取消', 'AbortError');
    }

    const { buffer } = await loadGlbBinaryWithCache(model, { signal });
    if (disposed || signal?.aborted) {
      throw new DOMException('缩略图渲染已取消', 'AbortError');
    }

    const gltf = await loader.parseAsync(buffer, '');
    if (disposed || signal?.aborted) {
      disposeObject3D(gltf.scene);
      throw new DOMException('缩略图渲染已取消', 'AbortError');
    }

    const root = gltf.scene;
    const size = normalizeAndMeasure(root);
    scene.add(root);

    try {
      // Auto-frame portrait camera with comfortable headroom & arm clearance
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
      const tanHalfH = tanHalfV * aspect;
      const targetY = Math.max(0.5, size.y * 0.51);
      const distY = (size.y * 0.5 * 1.2) / tanHalfV;
      const horizSpan = Math.max(size.x, size.z * 0.9, 0.7);
      const distX = (horizSpan * 0.5 * 1.26) / tanHalfH;
      const dist = Math.max(distY, distX, 2.5);

      const az = THREE.MathUtils.degToRad(20);
      const el = THREE.MathUtils.degToRad(7);
      camera.position.set(
        Math.sin(az) * Math.cos(el) * dist,
        targetY + Math.sin(el) * dist,
        Math.cos(az) * Math.cos(el) * dist
      );
      camera.lookAt(0, targetY, 0);
      camera.updateProjectionMatrix();

      renderer.render(scene, camera);

      // Capture synchronously right after render before drawing buffer clears
      let dataUrl = renderer.domElement.toDataURL('image/webp', 0.86);
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = renderer.domElement.toDataURL('image/png');
      }
      return dataUrl;
    } finally {
      scene.remove(root);
      disposeObject3D(root);
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    envTarget.dispose();
    floorGeo.dispose();
    floorMat.dispose();
    shadowTex.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    renderer.dispose();
    const gl = renderer.getContext();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  };

  return { renderThumbnail, dispose };
}
