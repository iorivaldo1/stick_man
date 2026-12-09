import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ParsedFbxSession } from '../three/fbxSplitter';

interface FbxPreviewCanvasProps {
  session: ParsedFbxSession;
  clipIndex: number;
}

const PREVIEW_TARGET_HEIGHT = 1.75;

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

function createPreviewCheckerTexture(
  repeatCount: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 256;
  const half = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#222734';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#333a4a';
    ctx.fillRect(0, 0, half, half);
    ctx.fillRect(half, half, half, half);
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

export default function FbxPreviewCanvas({ session, clipIndex }: FbxPreviewCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const clipsRef = useRef<THREE.AnimationClip[]>([]);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || !session.hasModel) return;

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
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x181c24);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(0, 1.25, 3.15);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 6;
    controls.target.set(0, 0.9, 0);
    controls.update();

    const hemi = new THREE.HemisphereLight(0xdce8ff, 0x262c38, 1.05);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff6ea, 2.0);
    key.position.set(2.8, 5.0, 3.6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xcfe0ff, 1.25);
    rim.position.set(-2.4, 3.0, -3.5);
    scene.add(rim);

    const floorTex = createPreviewCheckerTexture(
      4,
      renderer.capabilities.getMaxAnisotropy()
    );
    const floorGeo = new THREE.PlaneGeometry(3.2, 3.2);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.9,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    scene.add(floor);

    const { model, clips } = session.createPreviewClone();
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    if (!box.isEmpty() && Number.isFinite(box.min.y) && size.y > 1e-3) {
      const scale = PREVIEW_TARGET_HEIGHT / size.y;
      model.scale.multiplyScalar(scale);
      model.updateMatrixWorld(true);
      const scaledBox = new THREE.Box3().setFromObject(model);
      if (!scaledBox.isEmpty() && Number.isFinite(scaledBox.min.y)) {
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y -= scaledBox.min.y;
      }
    }
    scene.add(model);

    const mixer = new THREE.AnimationMixer(model);
    mixerRef.current = mixer;
    clipsRef.current = clips;

    const initialClip = clips[clipIndex] || clips[0];
    if (initialClip) {
      const action = mixer.clipAction(initialClip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
      activeActionRef.current = action;
    }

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

      mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.dispose();
      mixer.stopAllAction();
      mixerRef.current = null;
      clipsRef.current = [];
      activeActionRef.current = null;

      // Dispose cloned materials without disposing geometries owned by the export session
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            mat?.dispose();
          }
        }
      });

      floorTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      envTarget.dispose();
      const gl = renderer.getContext();
      renderer.dispose();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // Intentionally initialize once per parsed FBX session; clipIndex updates smoothly below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    const mixer = mixerRef.current;
    const clips = clipsRef.current;
    if (!mixer || clips.length === 0) return;

    const targetClip = clips[clipIndex] || clips[0];
    if (!targetClip) return;

    const nextAction = mixer.clipAction(targetClip);
    const prevAction = activeActionRef.current;
    if (prevAction === nextAction) return;

    nextAction.reset();
    nextAction.setLoop(THREE.LoopRepeat, Infinity);
    nextAction.play();
    if (prevAction) {
      prevAction.crossFadeTo(nextAction, 0.2, false);
    }
    activeActionRef.current = nextAction;
  }, [clipIndex]);

  if (!session.hasModel) {
    return (
      <div className="flex h-36 w-full flex-col items-center justify-center rounded-lg border border-white/10 bg-[#10131a] px-4 text-center">
        <p className="text-xs font-medium text-slate-300">此文件仅含骨骼动作，不含角色网格</p>
        <p className="mt-1 text-[11px] text-slate-500">
          可直接保存为独立动作 .glb，并应用到项目中的任意角色模型
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-48 w-full overflow-hidden rounded-lg border border-white/10 bg-[#181c24]">
      <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      <div className="pointer-events-none absolute right-2.5 bottom-2 text-[11px] text-slate-400">
        拖拽可旋转预览
      </div>
    </div>
  );
}
