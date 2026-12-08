import { Activity, Box, PlusCircle, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { formatFileSize, type DownloadProgressInfo } from '../assets/assetCatalog';

interface ControlDockProps {
  modelName: string;
  modelIndex: number;
  modelCount: number;
  animationName: string;
  animationIndex: number;
  animationCount: number;
  isLoading: boolean;
  downloadProgress: DownloadProgressInfo | null;
  notice: string | null;
  onCycleModel: () => void;
  onCycleAnimation: () => void;
  onOpenImport: () => void;
  onOpenManager: () => void;
}

export default function ControlDock({
  modelName,
  modelIndex,
  modelCount,
  animationName,
  animationIndex,
  animationCount,
  isLoading,
  downloadProgress,
  notice,
  onCycleModel,
  onCycleAnimation,
  onOpenImport,
  onOpenManager,
}: ControlDockProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex flex-col items-center gap-2.5 px-4">
      {downloadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm rounded-lg border border-white/10 bg-[#14171f]/95 px-3.5 py-2.5 shadow-lg backdrop-blur-sm"
        >
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="truncate font-medium text-slate-100">
              加载 {downloadProgress.assetName}
            </span>
            <span className="text-slate-400 tabular-nums shrink-0">
              {downloadProgress.source === 'gdrive' ? 'Google 网盘' : '本地'}
              {downloadProgress.percent !== null ? ` · ${downloadProgress.percent}%` : ''}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-sky-400 transition-[width] duration-150"
              style={{
                width: `${downloadProgress.percent !== null ? downloadProgress.percent : 25}%`,
              }}
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {formatFileSize(downloadProgress.loadedBytes)}
            {downloadProgress.totalBytes
              ? ` / ${formatFileSize(downloadProgress.totalBytes)}`
              : ''}
          </p>
        </div>
      )}

      {!downloadProgress && notice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-white/10 bg-[#14171f]/95 px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-lg"
        >
          {notice}
        </div>
      )}

      <nav
        aria-label="模型、动作切换与资产管理控制栏"
        className="pointer-events-auto flex max-w-[96vw] items-center overflow-x-auto rounded-xl border border-white/10 bg-[#14171f]/95 p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
      >
        <button
          type="button"
          onClick={onCycleModel}
          disabled={isLoading}
          aria-label={`切换模型，当前为 ${modelName}`}
          className="group flex min-h-[44px] items-center gap-3 rounded-lg px-4 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="flex items-baseline gap-2">
            <span className="text-xs font-medium text-slate-400">切换模型</span>
            <span className="max-w-[120px] truncate text-sm font-semibold tracking-tight text-slate-100">
              {modelName}
            </span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {modelIndex + 1}/{modelCount}
            </span>
          </span>
          <RefreshCw
            className="ml-1 h-3.5 w-3.5 text-slate-400 transition-transform duration-200 group-hover:rotate-45 group-hover:text-sky-300 shrink-0"
            aria-hidden="true"
          />
        </button>

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onCycleAnimation}
          disabled={isLoading}
          aria-label={`切换动作，当前为 ${animationName}`}
          className="group flex min-h-[44px] items-center gap-3 rounded-lg px-4 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="flex items-baseline gap-2">
            <span className="text-xs font-medium text-slate-400">切换动作</span>
            <span className="max-w-[120px] truncate text-sm font-semibold tracking-tight text-slate-100">
              {animationName}
            </span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {animationIndex + 1}/{animationCount}
            </span>
          </span>
          <RefreshCw
            className="ml-1 h-3.5 w-3.5 text-slate-400 transition-transform duration-200 group-hover:rotate-45 group-hover:text-sky-300 shrink-0"
            aria-hidden="true"
          />
        </button>

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenImport}
          aria-label="添加本地 FBX/GLB 或 Google 网盘模型"
          className="group flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-sky-400/15 active:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlusCircle
            className="h-4 w-4 text-sky-400 transition-transform duration-150 group-hover:scale-105 shrink-0"
            aria-hidden="true"
          />
          <span className="text-sm font-medium tracking-tight text-slate-100">
            添加资产
          </span>
        </button>

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenManager}
          aria-label="管理项目中的模型、动作与本地缓存"
          className="flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left text-slate-200 transition-colors duration-150 hover:bg-white/[0.06] hover:text-slate-100 active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="text-sm font-medium tracking-tight">管理</span>
        </button>
      </nav>
    </div>
  );
}
