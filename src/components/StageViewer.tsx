import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  loadGlbBinaryWithCache,
  type AnimationAsset,
  type DownloadProgressInfo,
  type ModelAsset,
} from '../assets/assetCatalog';
import {
  captureRestHipsHeight,
  measureAnimationRigHipsHeight,
  retargetClipForModel,
  type AnimationSourceMeta,
} from '../three/animationRetarget';
import type { CameraParams } from './CameraPanel';

const TARGET_HEIGHT = 1.8;
const CROSSFADE_DURATION = 0.28;
const DEFAULT_CAMERA_POS = new THREE.Vector3(-5.92, 4.27, 6.98);
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0.0, 0.94, 0.0);
const DEFAULT_CAMERA_FOV = 40;

export const CHECKERBOARD_SIZE = 24;
export const CHECKERBOARD_HALF = CHECKERBOARD_SIZE / 2;
const BOARD_MARGIN = 0.55;
const DRAG_THRESHOLD_PX = 5;

export interface StageModelInstance {
  instanceId: string;
  model: ModelAsset;
  position: { x: number; z: number };
  rotationY: number;
  animation: AnimationAsset | null;
  isPlaying: boolean;
}

interface CachedAnimation {
  clip: THREE.AnimationClip;
  meta: AnimationSourceMeta;
}

interface RuntimeInstance {
  instanceId: string;
  rootGroup: THREE.Group;
  hitProxy: THREE.Mesh;
  contactShadow: THREE.Mesh;
  selectionRing: THREE.Mesh;
  selectionRingMat: THREE.MeshBasicMaterial;
  modelObj: THREE.Object3D | null;
  modelUrl: string | null;
  modelName: string;
  mixer: THREE.AnimationMixer | null;
  activeAction: THREE.AnimationAction | null;
  animUrl: string | null;
  targetRotationY: number;
  isPlaying: boolean;
  boundClips: Map<string, THREE.AnimationClip>;
  loadSeq: number;
  abortController: AbortController | null;
}

interface StageViewerProps {
  instances: StageModelInstance[];
  selectedInstanceId: string | null;
  globalIsPlaying: boolean;
  resetCameraTick?: number;
  draggingModelFromCatalog?: ModelAsset | null;
  draggingModelIndex?: number | null;
  popoverAnchorRef?: React.RefObject<HTMLDivElement | null>;
  onSelectInstance: (instanceId: string | null) => void;
  onMoveInstance: (instanceId: string, position: { x: number; z: number }) => void;
  onDropModelAtPosition: (modelIndex: number, position: { x: number; z: number }) => void;
  onLoadingChange?: (loading: boolean) => void;
  onDownloadProgress?: (progress: DownloadProgressInfo | null) => void;
  onError?: (message: string | null) => void;
  onCameraChange?: (params: CameraParams) => void;
}

// Reusable math objects (zero GC in render/pointer loops)
const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _anchorWorld = new THREE.Vector3();

function clampToBoard(val: number): number {
  const limit = CHECKERBOARD_HALF - BOARD_MARGIN;
  return Math.max(-limit, Math.min(limit, val));
}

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
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(6, 8, 12, 0.56)');
    grad.addColorStop(0.55, 'rgba(6, 8, 12, 0.22)');
    grad.addColorStop(1, 'rgba(6, 8, 12, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCheckerboardFloorTexture(
  repeatCount: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 512;
  const half = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const lightTile = '#333a4a';
    const darkTile = '#222734';
    ctx.fillStyle = darkTile;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = lightTile;
    ctx.fillRect(0, 0, half, half);
    ctx.fillRect(half, half, half, half);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(half, 0);
    ctx.lineTo(half, size);
    ctx.moveTo(0, half);
    ctx.lineTo(size, half);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatCount, repeatCount);
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function normalizeAndGroundModel(model: THREE.Object3D): void {
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  model.scale.set(1, 1, 1);
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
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
    }
  }

  model.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
    }
  });
}

function extractAnimationMeta(gltf: GLTF): AnimationSourceMeta {
  const meta: AnimationSourceMeta = {};
  const inspect = (obj?: THREE.Object3D | null) => {
    if (!obj || !obj.userData) return;
    if (typeof obj.userData.sourceModelName === 'string' && !meta.sourceModelName) {
      meta.sourceModelName = obj.userData.sourceModelName;
    }
    if (typeof obj.userData.sourceModelHeight === 'number' && !meta.sourceModelHeight) {
      meta.sourceModelHeight = obj.userData.sourceModelHeight;
    }
    if (typeof obj.userData.restHipsHeight === 'number' && !meta.restHipsHeight) {
      meta.restHipsHeight = obj.userData.restHipsHeight;
    }
  };

  inspect(gltf.scene);
  for (const child of gltf.scene.children) {
    inspect(child);
  }
  if (!meta.restHipsHeight || meta.restHipsHeight <= 1e-4) {
    const derived = measureAnimationRigHipsHeight(gltf.scene);
    if (derived > 1e-4) {
      meta.restHipsHeight = derived;
    }
  }
  return meta;
}

function disposeObjectResources(root: THREE.Object3D): void {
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
        mat.dispose();
      }
    }
  });
}

export default function StageViewer({
  instances,
  selectedInstanceId,
  globalIsPlaying,
  resetCameraTick = 0,
  draggingModelFromCatalog = null,
  draggingModelIndex = null,
  popoverAnchorRef,
  onSelectInstance,
  onMoveInstance,
  onDropModelAtPosition,
  onLoadingChange,
  onDownloadProgress,
  onError,
  onCameraChange,
}: StageViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [isDragOverStage, setIsDragOverStage] = useState(false);

  const onSelectInstanceRef = useRef(onSelectInstance);
  const onMoveInstanceRef = useRef(onMoveInstance);
  const onDropModelAtPositionRef = useRef(onDropModelAtPosition);
  const onLoadingChangeRef = useRef(onLoadingChange);
  const onDownloadProgressRef = useRef(onDownloadProgress);
  const onErrorRef = useRef(onError);
  const onCameraChangeRef = useRef(onCameraChange);

  onSelectInstanceRef.current = onSelectInstance;
  onMoveInstanceRef.current = onMoveInstance;
  onDropModelAtPositionRef.current = onDropModelAtPosition;
  onLoadingChangeRef.current = onLoadingChange;
  onDownloadProgressRef.current = onDownloadProgress;
  onErrorRef.current = onError;
  onCameraChangeRef.current = onCameraChange;

  const globalIsPlayingRef = useRef(globalIsPlaying);
  globalIsPlayingRef.current = globalIsPlaying;

  const selectedInstanceIdRef = useRef(selectedInstanceId);
  selectedInstanceIdRef.current = selectedInstanceId;

  const popoverAnchorRefMirror = useRef(popoverAnchorRef);
  popoverAnchorRefMirror.current = popoverAnchorRef;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const emitCameraRef = useRef<((force?: boolean) => void) | null>(null);
  const lastResetTickRef = useRef(resetCameraTick);
  const loaderRef = useRef<GLTFLoader | null>(null);

  const modelCacheRef = useRef<Map<string, GLTF>>(new Map());
  const modelInflightRef = useRef<Map<string, Promise<GLTF>>>(new Map());
  const animCacheRef = useRef<Map<string, CachedAnimation>>(new Map());
  const animInflightRef = useRef<Map<string, Promise<CachedAnimation>>>(new Map());

  const runtimeMapRef = useRef<Map<string, RuntimeInstance>>(new Map());
  const sharedResourcesRef = useRef<{
    hitProxyGeo: THREE.CylinderGeometry;
    hitProxyMat: THREE.MeshBasicMaterial;
    contactGeo: THREE.PlaneGeometry;
    contactMat: THREE.MeshBasicMaterial;
    ringGeo: THREE.RingGeometry;
    dropMarker: THREE.Group;
  } | null>(null);

  const activeLoadsCountRef = useRef(0);

  // Pointer interaction state for clicking & dragging models on the checkerboard
  const pointerStateRef = useRef<{
    pointerId: number | null;
    instanceId: string | null;
    startClientX: number;
    startClientY: number;
    isDragging: boolean;
    offsetX: number;
    offsetZ: number;
    hoveredId: string | null;
    emptyDownX: number;
    emptyDownY: number;
    emptyPointerId: number | null;
  }>({
    pointerId: null,
    instanceId: null,
    startClientX: 0,
    startClientY: 0,
    isDragging: false,
    offsetX: 0,
    offsetZ: 0,
    hoveredId: null,
    emptyDownX: 0,
    emptyDownY: 0,
    emptyPointerId: null,
  });

  // Hide 3D drop marker whenever catalog drag ends
  useEffect(() => {
    if (!draggingModelFromCatalog) {
      setIsDragOverStage(false);
      if (sharedResourcesRef.current) {
        sharedResourcesRef.current.dropMarker.visible = false;
      }
    }
  }, [draggingModelFromCatalog]);

  // Update visual selection rings whenever selectedInstanceId changes
  useEffect(() => {
    const hoveredId = pointerStateRef.current.hoveredId;
    runtimeMapRef.current.forEach((rt) => {
      const isSelected = rt.instanceId === selectedInstanceId;
      const isHovered = rt.instanceId === hoveredId;
      rt.selectionRing.visible = isSelected || isHovered;
      rt.selectionRingMat.opacity = isSelected ? 0.92 : 0.42;
      rt.selectionRingMat.color.setHex(isSelected ? 0x38bdf8 : 0xe2e8f0);
    });
  }, [selectedInstanceId]);

  // Sync play/pause across all instances when globalIsPlaying changes
  useEffect(() => {
    runtimeMapRef.current.forEach((rt) => {
      if (!rt.activeAction) return;
      const shouldPlay = globalIsPlaying && rt.isPlaying;
      rt.activeAction.paused = !shouldPlay;
      if (shouldPlay && !rt.activeAction.isRunning()) {
        rt.activeAction.play();
      }
    });
  }, [globalIsPlaying]);

  // Reset camera & orbit target on explicit user action
  useEffect(() => {
    if (resetCameraTick === lastResetTickRef.current) return;
    lastResetTickRef.current = resetCameraTick;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.fov = DEFAULT_CAMERA_FOV;
    camera.position.copy(DEFAULT_CAMERA_POS);
    camera.updateProjectionMatrix();
    controls.target.copy(DEFAULT_CAMERA_TARGET);
    controls.update();
    emitCameraRef.current?.(true);
  }, [resetCameraTick]);

  // Initialize WebGLRenderer, studio lighting, enlarged checkerboard, pointer picking/dragging, and render loop
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (!disposed) setContextLost(true);
    };
    const handleContextRestored = () => {
      if (!disposed) setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1e222b);
    scene.fog = new THREE.FogExp2(0x1e222b, 0.014);
    sceneRef.current = scene;

    // Procedural studio environment map for realistic PBR reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV, width / height, 0.1, 220);
    camera.position.copy(DEFAULT_CAMERA_POS);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.5;
    controls.maxDistance = 100;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.copy(DEFAULT_CAMERA_TARGET);
    controls.update();
    controlsRef.current = controls;

    let lastCamEmitTime = 0;
    let lastCamSignature = '';
    let trailingCamTimer = 0;

    const pushCameraSnapshot = (force = false) => {
      if (disposed || !onCameraChangeRef.current) return;
      const dist = camera.position.distanceTo(controls.target);
      const polarDeg = THREE.MathUtils.radToDeg(controls.getPolarAngle());
      const azimuthDeg = THREE.MathUtils.radToDeg(controls.getAzimuthalAngle());
      const sig = [
        Math.round(camera.position.x * 100),
        Math.round(camera.position.y * 100),
        Math.round(camera.position.z * 100),
        Math.round(controls.target.x * 100),
        Math.round(controls.target.y * 100),
        Math.round(controls.target.z * 100),
        Math.round(dist * 100),
        Math.round(polarDeg * 10),
        Math.round(azimuthDeg * 10),
        Math.round(camera.fov * 10),
        Math.round(camera.aspect * 100),
      ].join('|');

      if (!force && sig === lastCamSignature) return;
      lastCamSignature = sig;
      lastCamEmitTime = performance.now();

      onCameraChangeRef.current({
        position: {
          x: camera.position.x,
          y: camera.position.y,
          z: camera.position.z,
        },
        target: {
          x: controls.target.x,
          y: controls.target.y,
          z: controls.target.z,
        },
        distance: dist,
        polarDeg,
        azimuthDeg,
        fov: camera.fov,
        near: camera.near,
        far: camera.far,
        aspect: camera.aspect,
      });
    };

    const scheduleCameraEmit = (force = false) => {
      if (force) {
        if (trailingCamTimer) {
          window.clearTimeout(trailingCamTimer);
          trailingCamTimer = 0;
        }
        pushCameraSnapshot(true);
        return;
      }
      const now = performance.now();
      const elapsed = now - lastCamEmitTime;
      if (elapsed >= 50) {
        pushCameraSnapshot(false);
      } else if (!trailingCamTimer) {
        trailingCamTimer = window.setTimeout(() => {
          trailingCamTimer = 0;
          pushCameraSnapshot(false);
        }, 50 - elapsed);
      }
    };

    emitCameraRef.current = scheduleCameraEmit;
    const handleControlsChange = () => scheduleCameraEmit(false);
    controls.addEventListener('change', handleControlsChange);
    pushCameraSnapshot(true);

    // Balanced three-point studio lighting covering enlarged 24m x 24m board
    const hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x232834, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.2);
    keyLight.position.set(8.5, 16, 10.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -14;
    keyLight.shadow.camera.right = 14;
    keyLight.shadow.camera.top = 14;
    keyLight.shadow.camera.bottom = -14;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 42;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.025;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcfe0ff, 1.35);
    rimLight.position.set(-7.5, 8.0, -10.5);
    scene.add(rimLight);

    // Enlarged 24m x 24m studio checkerboard stage (32 x 32 alternating 0.75m tiles)
    const floorTex = createCheckerboardFloorTexture(
      16,
      renderer.capabilities.getMaxAnisotropy()
    );
    const floorGeo = new THREE.PlaneGeometry(CHECKERBOARD_SIZE, CHECKERBOARD_SIZE);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // Crisp subtle perimeter frame around the checkerboard edge
    const borderGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(CHECKERBOARD_SIZE, 0.04, CHECKERBOARD_SIZE)
    );
    const borderMat = new THREE.LineBasicMaterial({
      color: 0x4b5568,
      transparent: true,
      opacity: 0.55,
    });
    const borderLines = new THREE.LineSegments(borderGeo, borderMat);
    borderLines.position.y = -0.015;
    scene.add(borderLines);

    // Shared per-instance geometries & materials (contact shadow, hit proxy, selection ring)
    const hitProxyGeo = new THREE.CylinderGeometry(0.46, 0.46, 1.9, 12);
    hitProxyGeo.translate(0, 0.95, 0);
    const hitProxyMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      transparent: true,
      opacity: 0,
    });

    const contactTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(1.75, 1.75);
    contactGeo.rotateX(-Math.PI / 2);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const ringGeo = new THREE.RingGeometry(0.54, 0.63, 48);
    ringGeo.rotateX(-Math.PI / 2);

    // 3D drop target marker shown while dragging a model from the preview window over the board
    const dropMarker = new THREE.Group();
    dropMarker.visible = false;
    const dropOuterGeo = new THREE.RingGeometry(0.56, 0.66, 48);
    dropOuterGeo.rotateX(-Math.PI / 2);
    const dropOuterMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dropOuter = new THREE.Mesh(dropOuterGeo, dropOuterMat);
    dropOuter.position.y = 0.012;
    const dropFillGeo = new THREE.CircleGeometry(0.56, 40);
    dropFillGeo.rotateX(-Math.PI / 2);
    const dropFillMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const dropFill = new THREE.Mesh(dropFillGeo, dropFillMat);
    dropFill.position.y = 0.01;
    dropMarker.add(dropFill, dropOuter);
    scene.add(dropMarker);

    sharedResourcesRef.current = {
      hitProxyGeo,
      hitProxyMat,
      contactGeo,
      contactMat,
      ringGeo,
      dropMarker,
    };

    loaderRef.current = new GLTFLoader();

    // Pointer raycasting helpers
    const setNdcFromClient = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickInstanceAt = (clientX: number, clientY: number): RuntimeInstance | null => {
      setNdcFromClient(clientX, clientY);
      _raycaster.setFromCamera(_ndc, camera);
      const proxies: THREE.Object3D[] = [];
      runtimeMapRef.current.forEach((rt) => {
        if (rt.rootGroup.visible) {
          proxies.push(rt.hitProxy);
        }
      });
      if (proxies.length === 0) return null;
      const hits = _raycaster.intersectObjects(proxies, false);
      if (hits.length === 0) return null;
      const hitId = hits[0].object.userData.instanceId as string | undefined;
      return hitId ? runtimeMapRef.current.get(hitId) ?? null : null;
    };

    const intersectGroundAt = (clientX: number, clientY: number, out: THREE.Vector3): boolean => {
      setNdcFromClient(clientX, clientY);
      _raycaster.setFromCamera(_ndc, camera);
      return _raycaster.ray.intersectPlane(_groundPlane, out) !== null;
    };

    const refreshRingVisuals = () => {
      const selId = selectedInstanceIdRef.current;
      const hovId = pointerStateRef.current.hoveredId;
      const dragId = pointerStateRef.current.isDragging
        ? pointerStateRef.current.instanceId
        : null;
      runtimeMapRef.current.forEach((rt) => {
        const isDrag = rt.instanceId === dragId;
        const isSel = rt.instanceId === selId;
        const isHov = rt.instanceId === hovId;
        rt.selectionRing.visible = isDrag || isSel || isHov;
        if (isDrag || isSel) {
          rt.selectionRingMat.color.setHex(0x38bdf8);
          rt.selectionRingMat.opacity = isDrag ? 1.0 : 0.92;
        } else {
          rt.selectionRingMat.color.setHex(0xe2e8f0);
          rt.selectionRingMat.opacity = 0.42;
        }
      });
    };

    let lastHoverCheckTime = 0;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return; // left-click / primary touch only
      const hit = pickInstanceAt(event.clientX, event.clientY);
      const ps = pointerStateRef.current;

      if (hit) {
        ps.pointerId = event.pointerId;
        ps.instanceId = hit.instanceId;
        ps.startClientX = event.clientX;
        ps.startClientY = event.clientY;
        ps.isDragging = false;
        ps.emptyPointerId = null;

        if (intersectGroundAt(event.clientX, event.clientY, _hitPoint)) {
          ps.offsetX = hit.rootGroup.position.x - _hitPoint.x;
          ps.offsetZ = hit.rootGroup.position.z - _hitPoint.z;
        } else {
          ps.offsetX = 0;
          ps.offsetZ = 0;
        }

        // Pause OrbitControls immediately so dragging moves the model instead of rotating camera
        controls.enabled = false;
        try {
          renderer.domElement.setPointerCapture(event.pointerId);
        } catch {
          // ignore if capture is unavailable
        }
        renderer.domElement.style.cursor = 'grabbing';
      } else {
        ps.pointerId = null;
        ps.instanceId = null;
        ps.isDragging = false;
        ps.emptyPointerId = event.pointerId;
        ps.emptyDownX = event.clientX;
        ps.emptyDownY = event.clientY;
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const ps = pointerStateRef.current;
      if (ps.pointerId === event.pointerId && ps.instanceId) {
        const rt = runtimeMapRef.current.get(ps.instanceId);
        if (!rt) return;

        const distPx = Math.hypot(
          event.clientX - ps.startClientX,
          event.clientY - ps.startClientY
        );
        if (!ps.isDragging && distPx > DRAG_THRESHOLD_PX) {
          ps.isDragging = true;
          refreshRingVisuals();
        }

        if (ps.isDragging && intersectGroundAt(event.clientX, event.clientY, _hitPoint)) {
          const nextX = clampToBoard(_hitPoint.x + ps.offsetX);
          const nextZ = clampToBoard(_hitPoint.z + ps.offsetZ);
          rt.rootGroup.position.set(nextX, 0, nextZ);
        }
        return;
      }

      // Throttled hover raycast for grab cursor & subtle floor hover ring
      const now = performance.now();
      if (now - lastHoverCheckTime < 40) return;
      lastHoverCheckTime = now;

      const hovered = pickInstanceAt(event.clientX, event.clientY);
      const nextHovId = hovered?.instanceId ?? null;
      if (nextHovId !== ps.hoveredId) {
        ps.hoveredId = nextHovId;
        renderer.domElement.style.cursor = nextHovId ? 'grab' : '';
        refreshRingVisuals();
      }
    };

    const finishPointerInteraction = (event: PointerEvent, cancelled: boolean) => {
      const ps = pointerStateRef.current;

      if (ps.pointerId === event.pointerId && ps.instanceId) {
        const targetId = ps.instanceId;
        const wasDragging = ps.isDragging;
        ps.pointerId = null;
        ps.instanceId = null;
        ps.isDragging = false;

        controls.enabled = true;
        try {
          if (renderer.domElement.hasPointerCapture(event.pointerId)) {
            renderer.domElement.releasePointerCapture(event.pointerId);
          }
        } catch {
          // ignore
        }

        const rt = runtimeMapRef.current.get(targetId);
        if (wasDragging && rt) {
          onMoveInstanceRef.current(targetId, {
            x: rt.rootGroup.position.x,
            z: rt.rootGroup.position.z,
          });
        } else if (!cancelled && rt) {
          // Single click on model -> select & open action tag above model
          onSelectInstanceRef.current(targetId);
        }

        const hovered = pickInstanceAt(event.clientX, event.clientY);
        ps.hoveredId = hovered?.instanceId ?? null;
        renderer.domElement.style.cursor = ps.hoveredId ? 'grab' : '';
        refreshRingVisuals();
        return;
      }

      if (ps.emptyPointerId === event.pointerId) {
        ps.emptyPointerId = null;
        if (!cancelled) {
          const distPx = Math.hypot(
            event.clientX - ps.emptyDownX,
            event.clientY - ps.emptyDownY
          );
          if (distPx <= DRAG_THRESHOLD_PX && selectedInstanceIdRef.current !== null) {
            onSelectInstanceRef.current(null);
          }
        }
      }
    };

    const handlePointerUp = (event: PointerEvent) => finishPointerInteraction(event, false);
    const handlePointerCancel = (event: PointerEvent) => finishPointerInteraction(event, true);

    // Attach pointerdown in capture phase so we intercept model drags before OrbitControls grabs the event
    renderer.domElement.addEventListener('pointerdown', handlePointerDown, { capture: true });
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);

    const handleResize = () => {
      if (disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      scheduleCameraEmit(true);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let timerId = 0;
    let lastTime = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(cb, 80);
        }
      };
      timerId = window.setTimeout(poll, 5);
    };

    const updateFloatingPopoverPosition = () => {
      const anchorEl = popoverAnchorRefMirror.current?.current;
      if (!anchorEl) return;

      const selId = selectedInstanceIdRef.current;
      const ps = pointerStateRef.current;
      const isDraggingSelected = ps.isDragging && ps.instanceId === selId;
      const rt = selId ? runtimeMapRef.current.get(selId) : undefined;

      if (!rt || !rt.rootGroup.visible || isDraggingSelected) {
        anchorEl.style.opacity = '0';
        anchorEl.style.pointerEvents = 'none';
        return;
      }

      _anchorWorld.set(
        rt.rootGroup.position.x,
        TARGET_HEIGHT + 0.16,
        rt.rootGroup.position.z
      );
      _anchorWorld.project(camera);

      // Hide when behind camera
      if (_anchorWorld.z < -1 || _anchorWorld.z > 1) {
        anchorEl.style.opacity = '0';
        anchorEl.style.pointerEvents = 'none';
        return;
      }

      const rect = container.getBoundingClientRect();
      const screenX = (_anchorWorld.x * 0.5 + 0.5) * rect.width;
      const screenY = (-_anchorWorld.y * 0.5 + 0.5) * rect.height;

      const popW = anchorEl.offsetWidth || 196;
      const popH = anchorEl.offsetHeight || 88;

      const left = Math.max(12, Math.min(screenX - popW / 2, rect.width - popW - 12));
      const top = Math.max(14, Math.min(screenY - popH - 10, rect.height - popH - 96));

      anchorEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
      anchorEl.style.opacity = '1';
      anchorEl.style.pointerEvents = 'auto';
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.05);
      lastTime = now;

      runtimeMapRef.current.forEach((rt) => {
        if (rt.mixer) {
          rt.mixer.update(dt);
        }
        const rotDiff = rt.targetRotationY - rt.rootGroup.rotation.y;
        if (Math.abs(rotDiff) > 5e-4) {
          rt.rootGroup.rotation.y = THREE.MathUtils.damp(
            rt.rootGroup.rotation.y,
            rt.targetRotationY,
            14,
            dt
          );
        } else if (rotDiff !== 0) {
          rt.rootGroup.rotation.y = rt.targetRotationY;
        }
      });

      controls.update();
      renderer.render(scene, camera);
      updateFloatingPopoverPosition();

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    const modelCache = modelCacheRef.current;
    const animCache = animCacheRef.current;
    const runtimeMap = runtimeMapRef.current;

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.clearTimeout(trailingCamTimer);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('change', handleControlsChange);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown, {
        capture: true,
      });
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
      cameraRef.current = null;
      controlsRef.current = null;
      rendererRef.current = null;
      emitCameraRef.current = null;

      runtimeMap.forEach((rt) => {
        rt.abortController?.abort();
        rt.mixer?.stopAllAction();
        rt.selectionRingMat.dispose();
        scene.remove(rt.rootGroup);
      });
      runtimeMap.clear();

      modelCache.forEach((gltf) => disposeObjectResources(gltf.scene));
      modelCache.clear();
      modelInflightRef.current.clear();
      animCache.clear();
      animInflightRef.current.clear();

      envTarget.dispose();
      floorTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      borderGeo.dispose();
      borderMat.dispose();
      hitProxyGeo.dispose();
      hitProxyMat.dispose();
      contactTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      ringGeo.dispose();
      dropOuterGeo.dispose();
      dropOuterMat.dispose();
      dropFillGeo.dispose();
      dropFillMat.dispose();
      sharedResourcesRef.current = null;

      renderer.dispose();
      sceneRef.current = null;

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Reconcile React `instances` array with live Three.js runtime instances
  useEffect(() => {
    const scene = sceneRef.current;
    const loader = loaderRef.current;
    const shared = sharedResourcesRef.current;
    if (!scene || !loader || !shared) return;

    const runtimeMap = runtimeMapRef.current;
    const desiredIds = new Set(instances.map((inst) => inst.instanceId));

    // 1. Remove instances that are no longer in the scene
    runtimeMap.forEach((rt, id) => {
      if (!desiredIds.has(id)) {
        rt.abortController?.abort();
        rt.mixer?.stopAllAction();
        rt.selectionRingMat.dispose();
        scene.remove(rt.rootGroup);
        runtimeMap.delete(id);
      }
    });

    const loadModelGlb = (asset: ModelAsset): Promise<GLTF> => {
      const cached = modelCacheRef.current.get(asset.url);
      if (cached) return Promise.resolve(cached);
      const existing = modelInflightRef.current.get(asset.url);
      if (existing) return existing;

      const promise = (async () => {
        const { buffer } = await loadGlbBinaryWithCache(asset, {
          onProgress: (info) => {
            onDownloadProgressRef.current?.(info);
          },
        });
        const gltf = await loader.parseAsync(buffer, '');
        modelCacheRef.current.set(asset.url, gltf);
        return gltf;
      })().finally(() => {
        modelInflightRef.current.delete(asset.url);
      });

      modelInflightRef.current.set(asset.url, promise);
      return promise;
    };

    const loadAnimationGlb = (asset: AnimationAsset): Promise<CachedAnimation> => {
      const cached = animCacheRef.current.get(asset.url);
      if (cached) return Promise.resolve(cached);
      const existing = animInflightRef.current.get(asset.url);
      if (existing) return existing;

      const promise = (async () => {
        const { buffer } = await loadGlbBinaryWithCache(asset, {
          onProgress: (info) => {
            onDownloadProgressRef.current?.(info);
          },
        });
        const gltf = await loader.parseAsync(buffer, '');
        const clip = gltf.animations.find((c) => c.tracks.length > 0);
        if (!clip) {
          throw new Error(`动作文件 ${asset.name} 中未包含有效动画轨道`);
        }
        const entry: CachedAnimation = {
          clip,
          meta: extractAnimationMeta(gltf),
        };
        animCacheRef.current.set(asset.url, entry);
        return entry;
      })().finally(() => {
        animInflightRef.current.delete(asset.url);
      });

      animInflightRef.current.set(asset.url, promise);
      return promise;
    };

    // 2. Create or update each instance
    for (const inst of instances) {
      let rt = runtimeMap.get(inst.instanceId);
      if (!rt) {
        const rootGroup = new THREE.Group();
        rootGroup.position.set(
          clampToBoard(inst.position.x),
          0,
          clampToBoard(inst.position.z)
        );
        rootGroup.rotation.y = inst.rotationY;

        const hitProxy = new THREE.Mesh(shared.hitProxyGeo, shared.hitProxyMat);
        hitProxy.userData.instanceId = inst.instanceId;
        rootGroup.add(hitProxy);

        const contactShadow = new THREE.Mesh(shared.contactGeo, shared.contactMat);
        contactShadow.position.y = 0.003;
        rootGroup.add(contactShadow);

        const selectionRingMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const selectionRing = new THREE.Mesh(shared.ringGeo, selectionRingMat);
        selectionRing.position.y = 0.008;
        selectionRing.visible = inst.instanceId === selectedInstanceIdRef.current;
        rootGroup.add(selectionRing);

        scene.add(rootGroup);

        rt = {
          instanceId: inst.instanceId,
          rootGroup,
          hitProxy,
          contactShadow,
          selectionRing,
          selectionRingMat,
          modelObj: null,
          modelUrl: null,
          modelName: inst.model.name,
          mixer: null,
          activeAction: null,
          animUrl: null,
          targetRotationY: inst.rotationY,
          isPlaying: inst.isPlaying,
          boundClips: new Map(),
          loadSeq: 0,
          abortController: null,
        };
        runtimeMap.set(inst.instanceId, rt);
      }

      // Sync position if not currently being dragged by pointer
      const isCurrentlyDragged =
        pointerStateRef.current.isDragging &&
        pointerStateRef.current.instanceId === inst.instanceId;
      if (!isCurrentlyDragged) {
        rt.rootGroup.position.set(
          clampToBoard(inst.position.x),
          0,
          clampToBoard(inst.position.z)
        );
      }
      rt.targetRotationY = inst.rotationY;

      // Sync individual play/pause state
      rt.isPlaying = inst.isPlaying;
      if (rt.activeAction) {
        const shouldPlay = globalIsPlayingRef.current && inst.isPlaying;
        rt.activeAction.paused = !shouldPlay;
        if (shouldPlay && !rt.activeAction.isRunning()) {
          rt.activeAction.play();
        }
      }

      const desiredModelUrl = inst.model.url;
      const desiredAnimUrl = inst.animation?.url ?? null;
      const needsModelSwap = rt.modelUrl !== desiredModelUrl;
      const needsAnimSwap = rt.animUrl !== desiredAnimUrl;

      if (!needsModelSwap && !needsAnimSwap) {
        continue;
      }

      // Trigger async load & bind for this instance
      const targetRt = rt;
      const seq = ++targetRt.loadSeq;
      targetRt.abortController?.abort();
      const abortController = new AbortController();
      targetRt.abortController = abortController;

      activeLoadsCountRef.current += 1;
      onLoadingChangeRef.current?.(true);
      onErrorRef.current?.(null);

      void (async () => {
        try {
          const [modelGltf, animEntry] = await Promise.all([
            needsModelSwap ? loadModelGlb(inst.model) : Promise.resolve(null),
            desiredAnimUrl && inst.animation
              ? loadAnimationGlb(inst.animation)
              : Promise.resolve(null),
          ]);

          if (
            seq !== targetRt.loadSeq ||
            abortController.signal.aborted ||
            !runtimeMapRef.current.has(inst.instanceId)
          ) {
            return;
          }

          if (needsModelSwap && modelGltf) {
            if (targetRt.mixer) {
              targetRt.mixer.stopAllAction();
              targetRt.mixer = null;
            }
            if (targetRt.modelObj) {
              targetRt.rootGroup.remove(targetRt.modelObj);
              targetRt.modelObj = null;
            }
            targetRt.activeAction = null;
            targetRt.animUrl = null;
            targetRt.boundClips.clear();

            const clonedModel = SkeletonUtils.clone(modelGltf.scene);
            normalizeAndGroundModel(clonedModel);
            captureRestHipsHeight(clonedModel);
            targetRt.rootGroup.add(clonedModel);

            targetRt.modelObj = clonedModel;
            targetRt.modelUrl = inst.model.url;
            targetRt.modelName = inst.model.name;
            targetRt.mixer = new THREE.AnimationMixer(clonedModel);
          }

          if (targetRt.modelObj && targetRt.mixer) {
            const prevAction = targetRt.activeAction;
            const shouldPlay = globalIsPlayingRef.current && targetRt.isPlaying;

            if (animEntry && inst.animation) {
              let boundClip = targetRt.boundClips.get(inst.animation.url);
              if (!boundClip) {
                boundClip = retargetClipForModel(
                  animEntry.clip,
                  targetRt.modelObj,
                  targetRt.modelName,
                  animEntry.meta
                );
                targetRt.boundClips.set(inst.animation.url, boundClip);
              }

              const nextAction = targetRt.mixer.clipAction(boundClip);
              nextAction.setLoop(THREE.LoopRepeat, Infinity);

              if (prevAction && prevAction !== nextAction && shouldPlay) {
                nextAction.reset();
                nextAction.setEffectiveTimeScale(1);
                nextAction.setEffectiveWeight(1);
                nextAction.paused = false;
                nextAction.play();
                prevAction.crossFadeTo(nextAction, CROSSFADE_DURATION, false);
              } else {
                if (prevAction && prevAction !== nextAction) {
                  prevAction.stop();
                }
                nextAction.reset();
                nextAction.setEffectiveTimeScale(1);
                nextAction.setEffectiveWeight(1);
                nextAction.play();
                nextAction.paused = !shouldPlay;
                if (!shouldPlay) {
                  targetRt.mixer.update(0);
                }
              }

              targetRt.activeAction = nextAction;
              targetRt.animUrl = inst.animation.url;
            } else {
              // Return to rest pose cleanly by stopping active action and re-cloning rest pose if needed
              if (prevAction) {
                prevAction.stop();
                targetRt.activeAction = null;
              }
              if (targetRt.animUrl !== null) {
                // Re-clone rest pose from cache so bones snap back cleanly to T-pose/rest pose
                const cachedGltf = targetRt.modelUrl
                  ? modelCacheRef.current.get(targetRt.modelUrl)
                  : null;
                if (cachedGltf) {
                  targetRt.mixer.stopAllAction();
                  targetRt.rootGroup.remove(targetRt.modelObj);
                  const freshRest = SkeletonUtils.clone(cachedGltf.scene);
                  normalizeAndGroundModel(freshRest);
                  captureRestHipsHeight(freshRest);
                  targetRt.rootGroup.add(freshRest);
                  targetRt.modelObj = freshRest;
                  targetRt.boundClips.clear();
                  targetRt.mixer = new THREE.AnimationMixer(freshRest);
                }
              }
              targetRt.animUrl = null;
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || seq !== targetRt.loadSeq) {
            return;
          }
          const msg = err instanceof Error ? err.message : '资源加载失败';
          console.error('StageViewer load error:', err);
          onErrorRef.current?.(msg);
        } finally {
          activeLoadsCountRef.current = Math.max(0, activeLoadsCountRef.current - 1);
          if (activeLoadsCountRef.current === 0) {
            onDownloadProgressRef.current?.(null);
            onLoadingChangeRef.current?.(false);
          }
        }
      })();
    }
  }, [instances]);

  // Compute checkerboard drop point from screen drag coordinates
  const getDropBoardPosition = (
    clientX: number,
    clientY: number
  ): { x: number; z: number } | null => {
    const camera = cameraRef.current;
    const renderer = rendererRef.current;
    if (!camera || !renderer) return null;

    const rect = renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, camera);
    const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
    if (!hit) return null;
    return {
      x: clampToBoard(_hitPoint.x),
      z: clampToBoard(_hitPoint.z),
    };
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    const hasModelPayload =
      Boolean(draggingModelFromCatalog) ||
      event.dataTransfer.types.includes('application/x-cubebox-model-index');
    if (!hasModelPayload) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setIsDragOverStage(true);

    const pos = getDropBoardPosition(event.clientX, event.clientY);
    if (sharedResourcesRef.current) {
      if (pos) {
        sharedResourcesRef.current.dropMarker.position.set(pos.x, 0, pos.z);
        sharedResourcesRef.current.dropMarker.visible = true;
      } else {
        sharedResourcesRef.current.dropMarker.visible = false;
      }
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setIsDragOverStage(false);
    if (sharedResourcesRef.current) {
      sharedResourcesRef.current.dropMarker.visible = false;
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOverStage(false);
    if (sharedResourcesRef.current) {
      sharedResourcesRef.current.dropMarker.visible = false;
    }

    const rawIdx = event.dataTransfer.getData('application/x-cubebox-model-index');
    const parsedFromTransfer = rawIdx !== '' ? Number.parseInt(rawIdx, 10) : Number.NaN;
    const resolvedIdx = Number.isFinite(parsedFromTransfer)
      ? parsedFromTransfer
      : typeof draggingModelIndex === 'number'
        ? draggingModelIndex
        : -1;
    if (resolvedIdx < 0) return;

    const pos = getDropBoardPosition(event.clientX, event.clientY) ?? { x: 0, z: 0 };
    onDropModelAtPositionRef.current(resolvedIdx, pos);
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-full w-full select-none"
    >
      <div ref={mountRef} className="h-full w-full" />

      {isDragOverStage && (
        <div className="pointer-events-none absolute inset-4 z-10 rounded-xl border-2 border-dashed border-sky-400/55 bg-sky-400/[0.03] transition-opacity">
          <div className="absolute top-4 left-1/2 -translate-x-1/2 rounded-lg border border-sky-400/35 bg-[#14171f]/95 px-3.5 py-1.5 text-xs font-medium text-sky-200 shadow-lg">
            松开即可将{draggingModelFromCatalog ? `「${draggingModelFromCatalog.name}」` : '模型'}放置到棋盘
          </div>
        </div>
      )}

      {contextLost && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#1e222b]/95 px-6 text-center">
          <div className="max-w-sm rounded-xl border border-white/10 bg-[#14171f] px-6 py-5">
            <p className="text-sm font-medium text-slate-100">3D 渲染上下文暂时中断</p>
            <p className="mt-1.5 text-xs text-slate-400">
              正在等待浏览器恢复 WebGL 渲染环境，或请刷新页面重试。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
