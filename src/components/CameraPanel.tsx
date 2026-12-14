import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RotateCcw,
} from 'lucide-react';

export interface CameraParams {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  distance: number;
  polarDeg: number;
  azimuthDeg: number;
  fov: number;
  near: number;
  far: number;
  aspect: number;
}

interface CameraPanelProps {
  params: CameraParams | null;
  onResetCamera: () => void;
}

function fmt(value: number, digits = 2): string {
  const fixed = value.toFixed(digits);
  return fixed === '-0.00' || fixed === '-0.0' ? (0).toFixed(digits) : fixed;
}

export default function CameraPanel({ params, onResetCamera }: CameraPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    if (!params) return;
    const payload = {
      position: [
        Number(params.position.x.toFixed(3)),
        Number(params.position.y.toFixed(3)),
        Number(params.position.z.toFixed(3)),
      ],
      target: [
        Number(params.target.x.toFixed(3)),
        Number(params.target.y.toFixed(3)),
        Number(params.target.z.toFixed(3)),
      ],
      distance: Number(params.distance.toFixed(3)),
      polarDeg: Number(params.polarDeg.toFixed(1)),
      azimuthDeg: Number(params.azimuthDeg.toFixed(1)),
      fov: Number(params.fov.toFixed(1)),
      near: params.near,
      far: params.far,
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  if (collapsed) {
    return (
      <div className="fixed top-4 right-4 z-20">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          aria-label="展开相机参数面板"
          className="flex min-h-[38px] items-center gap-2 rounded-2xl border border-white/[0.11] bg-[#131720] px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-[0_14px_36px_rgba(0,0,0,0.48)] transition-colors hover:bg-[#191f2b] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
          <span>相机参数</span>
          <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="相机参数面板"
      className="fixed top-4 right-4 z-20 w-[260px] rounded-2xl border border-white/[0.11] bg-[#131720] text-slate-100 shadow-[0_18px_48px_rgba(0,0,0,0.56)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            相机参数
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!params}
            title={copied ? '已复制相机参数 JSON' : '复制相机参数'}
            aria-label="复制相机参数"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 disabled:opacity-40 cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onResetCamera}
            title="重置默认视角"
            aria-label="重置默认视角"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-expanded={true}
            title="收起面板"
            aria-label="收起相机参数面板"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="space-y-2.5 px-3.5 py-3 text-[11px] font-['JetBrains_Mono',monospace] tabular-nums">
        {/* Position */}
        <div className="space-y-1">
          <div className="flex items-center justify-between font-sans text-[11px] text-slate-400">
            <span>位置 Position</span>
            <span className="text-[10px] text-slate-500">m</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-rose-400/90">X</span>
              <span className="text-slate-100">{params ? fmt(params.position.x) : '--'}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-emerald-400/90">Y</span>
              <span className="text-slate-100">{params ? fmt(params.position.y) : '--'}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-sky-400/90">Z</span>
              <span className="text-slate-100">{params ? fmt(params.position.z) : '--'}</span>
            </div>
          </div>
        </div>

        {/* Target */}
        <div className="space-y-1">
          <div className="flex items-center justify-between font-sans text-[11px] text-slate-400">
            <span>目标 Target</span>
            <span className="text-[10px] text-slate-500">m</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-rose-400/90">X</span>
              <span className="text-slate-100">{params ? fmt(params.target.x) : '--'}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-emerald-400/90">Y</span>
              <span className="text-slate-100">{params ? fmt(params.target.y) : '--'}</span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0d1017] px-2 py-1">
              <span className="text-sky-400/90">Z</span>
              <span className="text-slate-100">{params ? fmt(params.target.z) : '--'}</span>
            </div>
          </div>
        </div>

        {/* Orbit & Lens metrics */}
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">距离</span>
            <span className="text-slate-100">
              {params ? `${fmt(params.distance)}m` : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">视场 FOV</span>
            <span className="text-slate-100">
              {params ? `${fmt(params.fov, 1)}°` : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">仰角 Polar</span>
            <span className="text-slate-100">
              {params ? `${fmt(params.polarDeg, 1)}°` : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">方位 Azim</span>
            <span className="text-slate-100">
              {params ? `${fmt(params.azimuthDeg, 1)}°` : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">裁剪面</span>
            <span className="text-slate-200">
              {params ? `${params.near}/${params.far}` : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="font-sans text-slate-400">宽高比</span>
            <span className="text-slate-200">
              {params ? fmt(params.aspect) : '--'}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
