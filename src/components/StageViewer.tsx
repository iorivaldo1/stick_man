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

interface CachedAnimation {
  clip: THREE.AnimationClip;
  meta: AnimationSourceMeta;
}

export interface ComboPlaybackStatus {
  stepIndex: number;
  totalSteps: number;
  animationName: string;
  stepProgress: number;
  isFinished: boolean;
}

interface ComboActionEntry {
  action: THREE.AnimationAction;
  clip: THREE.AnimationClip;
  duration: number;
  animationName: string;
}

interface StageViewerProps {
  modelAsset: ModelAsset;
  animationAsset: AnimationAsset | null;
  comboAssets?: AnimationAsset[] | null;
  comboLoop?: boolean;
  replayTick: number;
  resetCameraTick?: number;
  isPlaying: boolean;
  onLoadingChange?: (loading: boolean) => void;
  onDownloadProgress?: (progress: DownloadProgressInfo | null) => void;
  onComboStatusChange?: (status: ComboPlaybackStatus | null) => void;
  onError?: (message: string | null) => void;
  onCameraChange?: (params: CameraParams) => void;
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

    // Subtle grout seam along tile boundaries for crisp grazing-angle definition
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
  modelAsset,
  animationAsset,
  comboAssets = null,
  comboLoop = true,
  replayTick,
  resetCameraTick = 0,
  isPlaying,
  onLoadingChange,
  onDownloadProgress,
  onComboStatusChange,
  onError,
  onCameraChange,
}: StageViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const onLoadingChangeRef = useRef(onLoadingChange);
  const onDownloadProgressRef = useRef(onDownloadProgress);
  const onComboStatusChangeRef = useRef(onComboStatusChange);
  const onErrorRef = useRef(onError);
  const onCameraChangeRef = useRef(onCameraChange);
  onLoadingChangeRef.current = onLoadingChange;
  onDownloadProgressRef.current = onDownloadProgress;
  onComboStatusChangeRef.current = onComboStatusChange;
  onErrorRef.current = onError;
  onCameraChangeRef.current = onCameraChange;

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const emitCameraRef = useRef<((force?: boolean) => void) | null>(null);
  const lastResetTickRef = useRef(resetCameraTick);
  const loaderRef = useRef<GLTFLoader | null>(null);
  const modelCacheRef = useRef<Map<string, GLTF>>(new Map());
  const animCacheRef = useRef<Map<string, CachedAnimation>>(new Map());

  const activeModelIdRef = useRef<string | null>(null);
  const activeAnimKeyRef = useRef<string | null>(null);
  const lastReplayTickRef = useRef<number>(replayTick);
  const activeModelObjRef = useRef<THREE.Object3D | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const boundClipCacheRef = useRef<Map<string, THREE.AnimationClip>>(new Map());
  const loadSeqRef = useRef(0);

  const comboQueueRef = useRef<ComboActionEntry[]>([]);
  const comboStepRef = useRef(0);
  const comboFinishedRef = useRef(false);
  const comboLoopRef = useRef(comboLoop);
  const lastReportedRef = useRef<{ step: number; pct: number; finished: boolean }>({
    step: -1,
    pct: -1,
    finished: false,
  });

  comboLoopRef.current = comboLoop;

  // Sync play/pause state to active action(s) without resetting the scene
  useEffect(() => {
    const queue = comboQueueRef.current;
    if (queue.length > 0) {
      if (isPlaying && comboFinishedRef.current) {
        // Restart play-once combo cleanly from step 0 when user hits Play after completion
        comboFinishedRef.current = false;
        const first = queue[0];
        queue.forEach((item) => {
          item.action.stop();
          item.action.paused = false;
        });
        first.action.reset();
        first.action.setEffectiveTimeScale(1);
        first.action.setEffectiveWeight(1);
        first.action.paused = false;
        first.action.play();
        activeActionRef.current = first.action;
        comboStepRef.current = 0;
        lastReportedRef.current = { step: -1, pct: -1, finished: false };
        return;
      }

      for (const item of queue) {
        item.action.paused = !isPlaying;
      }
      const cur = activeActionRef.current;
      if (cur && isPlaying && !cur.isRunning()) {
        cur.play();
      }
      return;
    }

    const action = activeActionRef.current;
    if (!action) return;
    action.paused = !isPlaying;
    if (isPlaying && !action.isRunning()) {
      action.play();
    }
  }, [isPlaying]);

  // Dynamically update loop mode for active combo without reloading assets
  useEffect(() => {
    const queue = comboQueueRef.current;
    const mixer = mixerRef.current;
    if (!mixer || queue.length === 0) return;

    if (queue.length === 1) {
      const only = queue[0];
      only.action.setLoop(comboLoop ? THREE.LoopRepeat : THREE.LoopOnce, comboLoop ? Infinity : 1);
      only.action.clampWhenFinished = !comboLoop;
      if (comboLoop && comboFinishedRef.current) {
        comboFinishedRef.current = false;
        only.action.reset();
        only.action.paused = !isPlayingRef.current;
        only.action.play();
      }
    } else if (comboLoop && comboFinishedRef.current) {
      comboFinishedRef.current = false;
      const prev = activeActionRef.current;
      const first = queue[0];
      first.action.reset();
      first.action.setEffectiveTimeScale(1);
      first.action.setEffectiveWeight(1);
      first.action.paused = !isPlayingRef.current;
      first.action.play();
      if (prev && prev !== first.action && isPlayingRef.current) {
        prev.crossFadeTo(first.action, Math.min(CROSSFADE_DURATION, first.duration * 0.35), false);
      } else if (prev && prev !== first.action) {
        prev.stop();
      }
      activeActionRef.current = first.action;
      comboStepRef.current = 0;
    }
  }, [comboLoop]);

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

  // Initialize WebGLRenderer, studio lighting, environment, and animation loop once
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
    container.appendChild(renderer.domElement);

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
    scene.fog = new THREE.FogExp2(0x1e222b, 0.045);
    sceneRef.current = scene;

    // Procedural studio environment map for realistic PBR reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV, width / height, 0.1, 100);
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

    // Balanced three-point studio lighting (warm key, cool fill, crisp rim)
    const hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x232834, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 2.2);
    keyLight.position.set(3.2, 6.2, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -2.6;
    keyLight.shadow.camera.right = 2.6;
    keyLight.shadow.camera.top = 2.6;
    keyLight.shadow.camera.bottom = -2.6;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcfe0ff, 1.35);
    rimLight.position.set(-2.6, 3.6, -4.2);
    scene.add(rimLight);

    // Studio checkerboard square floor stage + soft contact grounding shadow
    const floorTex = createCheckerboardFloorTexture(
      8,
      renderer.capabilities.getMaxAnisotropy()
    );
    const floorGeo = new THREE.PlaneGeometry(8, 8);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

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
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.position.y = 0.003;
    scene.add(contactPlane);

    loaderRef.current = new GLTFLoader();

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

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.05);
      lastTime = now;

      if (mixerRef.current) {
        mixerRef.current.update(dt);

        const queue = comboQueueRef.current;
        if (queue.length > 0 && isPlayingRef.current) {
          const idx = comboStepRef.current;
          const cur = queue[idx];
          if (cur && cur.duration > 0) {
            if (queue.length === 1) {
              if (!comboLoopRef.current && cur.action.time >= cur.duration - 1e-3) {
                comboFinishedRef.current = true;
              }
            } else if (!comboFinishedRef.current) {
              const hasNext = idx + 1 < queue.length || comboLoopRef.current;
              if (hasNext) {
                const nextIdx = (idx + 1) % queue.length;
                const next = queue[nextIdx];
                const fadeDuration = Math.min(
                  CROSSFADE_DURATION,
                  cur.duration * 0.35,
                  next.duration * 0.35
                );
                if (cur.action.time >= Math.max(0, cur.duration - fadeDuration)) {
                  next.action.reset();
                  next.action.setEffectiveTimeScale(1);
                  next.action.setEffectiveWeight(1);
                  next.action.paused = false;
                  next.action.play();
                  cur.action.crossFadeTo(next.action, fadeDuration, false);
                  activeActionRef.current = next.action;
                  comboStepRef.current = nextIdx;
                }
              } else if (cur.action.time >= cur.duration - 1e-3) {
                comboFinishedRef.current = true;
              }
            }

            const activeIdx = comboStepRef.current;
            const activeEntry = queue[activeIdx];
            if (activeEntry && activeEntry.duration > 0) {
              const rawProgress = activeEntry.action.time / activeEntry.duration;
              const stepProgress = comboFinishedRef.current
                ? 1
                : Math.min(1, Math.max(0, rawProgress >= 1 ? rawProgress % 1 || 1 : rawProgress));
              const pct = Math.round(stepProgress * 50);
              const last = lastReportedRef.current;
              if (
                last.step !== activeIdx ||
                last.pct !== pct ||
                last.finished !== comboFinishedRef.current
              ) {
                lastReportedRef.current = {
                  step: activeIdx,
                  pct,
                  finished: comboFinishedRef.current,
                };
                onComboStatusChangeRef.current?.({
                  stepIndex: activeIdx,
                  totalSteps: queue.length,
                  animationName: activeEntry.animationName,
                  stepProgress,
                  isFinished: comboFinishedRef.current,
                });
              }
            }
          }
        }
      }
      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    const modelCache = modelCacheRef.current;
    const animCache = animCacheRef.current;

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.clearTimeout(trailingCamTimer);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('change', handleControlsChange);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
      cameraRef.current = null;
      controlsRef.current = null;
      emitCameraRef.current = null;
      if (mixerRef.current) {
        mixerRef.current.stopAllAction();
        mixerRef.current = null;
      }
      if (activeModelObjRef.current) {
        scene.remove(activeModelObjRef.current);
        activeModelObjRef.current = null;
      }
      activeModelIdRef.current = null;
      activeAnimKeyRef.current = null;
      activeActionRef.current = null;
      comboQueueRef.current = [];

      modelCache.forEach((gltf) => disposeObjectResources(gltf.scene));
      modelCache.clear();
      animCache.clear();
      boundClipCacheRef.current.clear();

      envTarget.dispose();
      floorTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      contactTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      renderer.dispose();
      sceneRef.current = null;

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Load & bind model and animation (or combo sequence) whenever selection changes
  useEffect(() => {
    const scene = sceneRef.current;
    const loader = loaderRef.current;
    if (!scene || !loader) return;

    const isComboMode = Boolean(comboAssets && comboAssets.length > 0);
    const animKey = isComboMode
      ? `combo:${comboAssets!.map((a) => a.url).join('|')}`
      : animationAsset
        ? `single:${animationAsset.url}`
        : null;

    const needsModelSwap = activeModelIdRef.current !== modelAsset.url;
    const needsAnimSwap =
      activeAnimKeyRef.current !== animKey ||
      (Boolean(animKey) && lastReplayTickRef.current !== replayTick);

    if (!needsModelSwap && !needsAnimSwap) {
      return;
    }

    lastReplayTickRef.current = replayTick;

    const seq = ++loadSeqRef.current;
    const abortController = new AbortController();
    onLoadingChangeRef.current?.(true);
    onDownloadProgressRef.current?.(null);
    onErrorRef.current?.(null);

    const loadModelGlb = async (asset: ModelAsset): Promise<GLTF> => {
      const cached = modelCacheRef.current.get(asset.url);
      if (cached) return cached;
      const { buffer } = await loadGlbBinaryWithCache(asset, {
        signal: abortController.signal,
        onProgress: (info) => {
          if (seq === loadSeqRef.current) {
            onDownloadProgressRef.current?.(info);
          }
        },
      });
      if (seq !== loadSeqRef.current) {
        throw new DOMException('加载已切换', 'AbortError');
      }
      const gltf = await loader.parseAsync(buffer, '');
      modelCacheRef.current.set(asset.url, gltf);
      return gltf;
    };

    const loadAnimationGlb = async (
      asset: AnimationAsset,
      reportProgress: boolean
    ): Promise<CachedAnimation> => {
      const cached = animCacheRef.current.get(asset.url);
      if (cached) return cached;
      const { buffer } = await loadGlbBinaryWithCache(asset, {
        signal: abortController.signal,
        onProgress: (info) => {
          if (seq === loadSeqRef.current && reportProgress) {
            onDownloadProgressRef.current?.(info);
          }
        },
      });
      if (seq !== loadSeqRef.current) {
        throw new DOMException('加载已切换', 'AbortError');
      }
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
    };

    (async () => {
      try {
        const targetAnims = isComboMode
          ? comboAssets!
          : animationAsset
            ? [animationAsset]
            : [];
        const uniqueAnims = Array.from(
          new Map(targetAnims.map((a) => [a.url, a])).values()
        );

        const [modelGltf, ...loadedEntries] = await Promise.all([
          needsModelSwap ? loadModelGlb(modelAsset) : Promise.resolve(null),
          ...uniqueAnims.map((a, i) => loadAnimationGlb(a, !needsModelSwap && i === 0)),
        ]);

        if (seq !== loadSeqRef.current || !sceneRef.current) return;

        const loadedByUrl = new Map<string, CachedAnimation>();
        uniqueAnims.forEach((a, i) => {
          loadedByUrl.set(a.url, loadedEntries[i]);
        });

        let currentModel = activeModelObjRef.current;
        if (needsModelSwap && modelGltf) {
          if (mixerRef.current) {
            mixerRef.current.stopAllAction();
            mixerRef.current = null;
          }
          if (activeModelObjRef.current) {
            scene.remove(activeModelObjRef.current);
          }
          activeActionRef.current = null;
          activeAnimKeyRef.current = null;
          comboQueueRef.current = [];

          const clonedModel = SkeletonUtils.clone(modelGltf.scene);
          normalizeAndGroundModel(clonedModel);
          captureRestHipsHeight(clonedModel);
          scene.add(clonedModel);

          activeModelObjRef.current = clonedModel;
          activeModelIdRef.current = modelAsset.url;
          currentModel = clonedModel;
          boundClipCacheRef.current.clear();
          mixerRef.current = new THREE.AnimationMixer(clonedModel);
        }

        const mixer = mixerRef.current;
        if (currentModel && mixer) {
          const prevAction = activeActionRef.current;
          const oldQueue = comboQueueRef.current;

          const getBoundClip = (asset: AnimationAsset, entry: CachedAnimation) => {
            let bound = boundClipCacheRef.current.get(asset.url);
            if (!bound) {
              bound = retargetClipForModel(
                entry.clip,
                currentModel!,
                modelAsset.name,
                entry.meta
              );
              boundClipCacheRef.current.set(asset.url, bound);
            }
            return bound;
          };

          if (isComboMode) {
            const nextQueue: ComboActionEntry[] = targetAnims.map((asset, stepIdx) => {
              const animEntry = loadedByUrl.get(asset.url)!;
              const baseBound = getBoundClip(asset, animEntry);
              const uniqueClip = baseBound.clone();
              uniqueClip.name = `${baseBound.name}__combo_${stepIdx}`;
              const action = mixer.clipAction(uniqueClip);
              if (targetAnims.length === 1) {
                action.setLoop(
                  comboLoopRef.current ? THREE.LoopRepeat : THREE.LoopOnce,
                  comboLoopRef.current ? Infinity : 1
                );
                action.clampWhenFinished = !comboLoopRef.current;
              } else {
                action.setLoop(THREE.LoopOnce, 1);
                action.clampWhenFinished = true;
              }
              return {
                action,
                clip: uniqueClip,
                duration: Math.max(0.05, uniqueClip.duration),
                animationName: asset.name,
              };
            });

            comboQueueRef.current = nextQueue;
            comboStepRef.current = 0;
            comboFinishedRef.current = false;
            lastReportedRef.current = { step: -1, pct: -1, finished: false };

            const first = nextQueue[0];
            if (prevAction && prevAction !== first.action && isPlayingRef.current) {
              first.action.reset();
              first.action.setEffectiveTimeScale(1);
              first.action.setEffectiveWeight(1);
              first.action.paused = false;
              first.action.play();
              prevAction.crossFadeTo(first.action, CROSSFADE_DURATION, false);
            } else {
              if (prevAction && prevAction !== first.action) {
                prevAction.stop();
              }
              first.action.reset();
              first.action.setEffectiveTimeScale(1);
              first.action.setEffectiveWeight(1);
              first.action.play();
              first.action.paused = !isPlayingRef.current;
              if (!isPlayingRef.current) {
                mixer.update(0);
              }
            }

            oldQueue.forEach((item) => {
              if (item.action !== prevAction) {
                item.action.stop();
                mixer.uncacheClip(item.clip);
              }
            });

            activeActionRef.current = first.action;
            activeAnimKeyRef.current = animKey;

            onComboStatusChangeRef.current?.({
              stepIndex: 0,
              totalSteps: nextQueue.length,
              animationName: first.animationName,
              stepProgress: 0,
              isFinished: false,
            });
          } else if (animationAsset) {
            comboQueueRef.current = [];
            comboStepRef.current = 0;
            comboFinishedRef.current = false;
            lastReportedRef.current = { step: -1, pct: -1, finished: false };
            onComboStatusChangeRef.current?.(null);

            const animEntry = loadedByUrl.get(animationAsset.url)!;
            const boundClip = getBoundClip(animationAsset, animEntry);
            const nextAction = mixer.clipAction(boundClip);
            nextAction.setLoop(THREE.LoopRepeat, Infinity);

            if (prevAction && prevAction !== nextAction && isPlayingRef.current) {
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
              nextAction.paused = !isPlayingRef.current;
              if (!isPlayingRef.current) {
                mixer.update(0);
              }
            }

            oldQueue.forEach((item) => {
              if (item.action !== prevAction) {
                item.action.stop();
                mixer.uncacheClip(item.clip);
              }
            });

            activeActionRef.current = nextAction;
            activeAnimKeyRef.current = animKey;
          } else {
            comboQueueRef.current = [];
            comboStepRef.current = 0;
            comboFinishedRef.current = false;
            lastReportedRef.current = { step: -1, pct: -1, finished: false };
            onComboStatusChangeRef.current?.(null);

            oldQueue.forEach((item) => {
              item.action.stop();
              mixer.uncacheClip(item.clip);
            });
            if (activeActionRef.current) {
              activeActionRef.current.stop();
              activeActionRef.current = null;
            }
            activeAnimKeyRef.current = null;
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || seq !== loadSeqRef.current) {
          return;
        }
        const msg = err instanceof Error ? err.message : '资源加载失败';
        console.error('StageViewer load error:', err);
        onErrorRef.current?.(msg);
      } finally {
        if (seq === loadSeqRef.current) {
          onDownloadProgressRef.current?.(null);
          onLoadingChangeRef.current?.(false);
        }
      }
    })();

    return () => {
      abortController.abort();
    };
  }, [modelAsset, animationAsset, comboAssets, replayTick]);

  return (
    <div className="relative h-full w-full select-none">
      <div ref={mountRef} className="h-full w-full" />
      {contextLost && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#1e222b]/95 px-6 text-center">
          <div className="max-w-sm border border-white/10 bg-[#14171f] px-6 py-5 rounded-xl">
            <p className="text-sm font-medium text-slate-100">3D 渲染上下文暂时中断</p>
            <p className="mt-1.5 text-xs text-slate-400">正在等待浏览器恢复 WebGL 渲染环境，或请刷新页面重试。</p>
          </div>
        </div>
      )}
    </div>
  );
}
