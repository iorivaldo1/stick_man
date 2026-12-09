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
  retargetClipForModel,
  type AnimationSourceMeta,
} from '../three/animationRetarget';

const TARGET_HEIGHT = 1.8;
const CROSSFADE_DURATION = 0.28;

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
  animationAsset: AnimationAsset;
  comboAssets?: AnimationAsset[] | null;
  comboLoop?: boolean;
  comboPaused?: boolean;
  replayTick: number;
  onLoadingChange?: (loading: boolean) => void;
  onDownloadProgress?: (progress: DownloadProgressInfo | null) => void;
  onComboStatusChange?: (status: ComboPlaybackStatus | null) => void;
  onError?: (message: string | null) => void;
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
  comboPaused = false,
  replayTick,
  onLoadingChange,
  onDownloadProgress,
  onComboStatusChange,
  onError,
}: StageViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const onLoadingChangeRef = useRef(onLoadingChange);
  const onDownloadProgressRef = useRef(onDownloadProgress);
  const onComboStatusChangeRef = useRef(onComboStatusChange);
  const onErrorRef = useRef(onError);
  onLoadingChangeRef.current = onLoadingChange;
  onDownloadProgressRef.current = onDownloadProgress;
  onComboStatusChangeRef.current = onComboStatusChange;
  onErrorRef.current = onError;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const loaderRef = useRef<GLTFLoader | null>(null);
  const modelCacheRef = useRef<Map<string, GLTF>>(new Map());
  const animCacheRef = useRef<Map<string, CachedAnimation>>(new Map());

  const activeModelIdRef = useRef<string | null>(null);
  const activeAnimKeyRef = useRef<string | null>(null);
  const lastReplayTickRef = useRef<number>(replayTick);
  const activeModelObjRef = useRef<THREE.Object3D | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const loadSeqRef = useRef(0);

  const comboQueueRef = useRef<ComboActionEntry[]>([]);
  const comboStepRef = useRef(0);
  const comboTransitioningRef = useRef(false);
  const comboFinishedRef = useRef(false);
  const comboLoopRef = useRef(comboLoop);
  const comboPausedRef = useRef(comboPaused);
  const lastReportedRef = useRef<{ step: number; pct: number; finished: boolean }>({
    step: -1,
    pct: -1,
    finished: false,
  });

  comboLoopRef.current = comboLoop;
  comboPausedRef.current = comboPaused;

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

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0, 1.38, 3.65);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.5;
    controls.maxDistance = 8.5;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 0.94, 0);
    controls.update();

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

    // Matte studio floor stage + soft contact grounding shadow
    const floorGeo = new THREE.CircleGeometry(3.5, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x262b36,
      roughness: 0.9,
      metalness: 0.06,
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

      if (mixerRef.current && !comboPausedRef.current) {
        mixerRef.current.update(dt);

        const queue = comboQueueRef.current;
        if (queue.length > 0) {
          const idx = comboStepRef.current;
          const cur = queue[idx];
          if (cur && cur.duration > 0) {
            if (queue.length === 1) {
              if (!comboLoopRef.current && cur.action.time >= cur.duration - 1e-3) {
                comboFinishedRef.current = true;
              }
            } else if (!comboTransitioningRef.current && !comboFinishedRef.current) {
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
                  comboTransitioningRef.current = true;
                  next.action.reset();
                  next.action.setEffectiveTimeScale(1);
                  next.action.setEffectiveWeight(1);
                  next.action.play();
                  cur.action.crossFadeTo(next.action, fadeDuration, false);
                  activeActionRef.current = next.action;
                  comboStepRef.current = nextIdx;
                  comboTransitioningRef.current = false;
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
                : Math.min(1, Math.max(0, rawProgress % 1 || (rawProgress >= 1 ? 1 : 0)));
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
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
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

      envTarget.dispose();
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
        only.action.reset().play();
      }
    } else if (comboLoop && comboFinishedRef.current) {
      comboFinishedRef.current = false;
      const prev = activeActionRef.current;
      const first = queue[0];
      first.action.reset();
      first.action.setEffectiveTimeScale(1);
      first.action.setEffectiveWeight(1);
      first.action.play();
      if (prev && prev !== first.action) {
        prev.crossFadeTo(first.action, Math.min(CROSSFADE_DURATION, first.duration * 0.35), false);
      }
      activeActionRef.current = first.action;
      comboStepRef.current = 0;
    }
  }, [comboLoop]);

  // Load & bind model and animation (or combo sequence) whenever selection changes
  useEffect(() => {
    const scene = sceneRef.current;
    const loader = loaderRef.current;
    if (!scene || !loader) return;

    const isComboMode = Boolean(comboAssets && comboAssets.length > 0);
    const animKey = isComboMode
      ? `combo:${comboAssets!.map((a) => a.url).join('|')}`
      : `single:${animationAsset.url}`;

    const needsModelSwap = activeModelIdRef.current !== modelAsset.url;
    const needsAnimSwap =
      activeAnimKeyRef.current !== animKey ||
      lastReplayTickRef.current !== replayTick;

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
        const targetAnims = isComboMode ? comboAssets! : [animationAsset];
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
          comboQueueRef.current = [];

          const clonedModel = SkeletonUtils.clone(modelGltf.scene);
          normalizeAndGroundModel(clonedModel);
          scene.add(clonedModel);

          activeModelObjRef.current = clonedModel;
          activeModelIdRef.current = modelAsset.url;
          currentModel = clonedModel;
          mixerRef.current = new THREE.AnimationMixer(clonedModel);
        }

        const mixer = mixerRef.current;
        if (currentModel && mixer) {
          const prevAction = activeActionRef.current;
          const oldQueue = comboQueueRef.current;

          if (isComboMode) {
            const nextQueue: ComboActionEntry[] = targetAnims.map((asset, stepIdx) => {
              const animEntry = loadedByUrl.get(asset.url)!;
              const boundClip = retargetClipForModel(
                animEntry.clip,
                currentModel!,
                modelAsset.name,
                animEntry.meta
              );
              const uniqueClip = boundClip.clone();
              uniqueClip.name = `${boundClip.name}__combo_${stepIdx}`;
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
            comboTransitioningRef.current = false;
            comboFinishedRef.current = false;
            lastReportedRef.current = { step: -1, pct: -1, finished: false };

            const first = nextQueue[0];
            first.action.reset();
            first.action.setEffectiveTimeScale(1);
            first.action.setEffectiveWeight(1);
            first.action.play();
            if (prevAction && prevAction !== first.action) {
              prevAction.crossFadeTo(first.action, CROSSFADE_DURATION, false);
            }

            oldQueue.forEach((item) => {
              if (item.action !== prevAction) {
                item.action.stop();
              }
              mixer.uncacheClip(item.clip);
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
          } else {
            comboQueueRef.current = [];
            comboStepRef.current = 0;
            comboTransitioningRef.current = false;
            comboFinishedRef.current = false;
            lastReportedRef.current = { step: -1, pct: -1, finished: false };
            onComboStatusChangeRef.current?.(null);

            const animEntry = loadedByUrl.get(animationAsset.url)!;
            const boundClip = retargetClipForModel(
              animEntry.clip,
              currentModel,
              modelAsset.name,
              animEntry.meta
            );
            const nextAction = mixer.clipAction(boundClip);
            nextAction.setLoop(THREE.LoopRepeat, Infinity);

            if (prevAction && prevAction !== nextAction) {
              nextAction.reset();
              nextAction.setEffectiveTimeScale(1);
              nextAction.setEffectiveWeight(1);
              nextAction.play();
              prevAction.crossFadeTo(nextAction, CROSSFADE_DURATION, false);
            } else {
              nextAction.reset();
              nextAction.setEffectiveTimeScale(1);
              nextAction.setEffectiveWeight(1);
              nextAction.play();
            }

            oldQueue.forEach((item) => {
              if (item.action !== prevAction) {
                item.action.stop();
              }
              mixer.uncacheClip(item.clip);
            });

            activeActionRef.current = nextAction;
            activeAnimKeyRef.current = animKey;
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
