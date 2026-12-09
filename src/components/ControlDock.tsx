import {
  Activity,
  Box,
  Layers,
  Pause,
  Pencil,
  Play,
  PlusCircle,
  RefreshCw,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { formatFileSize, type DownloadProgressInfo } from '../assets/assetCatalog';
import type { ActiveComboState } from '../assets/comboPresets';
import type { ComboPlaybackStatus } from './StageViewer';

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
  activeCombo: ActiveComboState | null;
  comboStatus: ComboPlaybackStatus | null;
  comboPaused: boolean;
  onCycleModel: () => void;
  onCycleAnimation: () => void;
  onOpenComboBuilder: () => void;
  onToggleComboPause: () => void;
  onReplayCombo: () => void;
  onToggleComboLoop: () => void;
  onExitCombo: () => void;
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
  activeCombo,
  comboStatus,
  comboPaused,
  onCycleModel,
  onCycleAnimation,
  onOpenComboBuilder,
  onToggleComboPause,
  onReplayCombo,
  onToggleComboLoop,
  onExitCombo,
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
              {downloadProgress.source === 'remote' ? '云服务器' : '内置演示'}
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

      {activeCombo && (
        <div className="pointer-events-auto w-full max-w-xl rounded-xl border border-sky-400/25 bg-[#14171f]/95 px-3.5 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Layers className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="truncate font-semibold text-slate-100">{activeCombo.name}</span>
              {comboStatus && (
                <span className="truncate text-slate-400 tabular-nums">
                  · {comboStatus.stepIndex + 1}/{comboStatus.totalSteps} {comboStatus.animationName}
                  {comboStatus.isFinished ? ' (已完成)' : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleComboPause}
                aria-label={comboPaused ? '继续播放组合' : '暂停组合'}
                title={comboPaused ? '继续' : '暂停'}
                className="rounded-md p-1.5 text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                {comboPaused ? (
                  <Play className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                ) : (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onReplayCombo}
                aria-label="重播整套组合"
                title="重播"
                className="rounded-md p-1.5 text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onToggleComboLoop}
                aria-label={activeCombo.loop ? '切换为单次播放' : '切换为循环播放'}
                title={activeCombo.loop ? '当前：循环播放（点击切换单次）' : '当前：单次播放（点击切换循环）'}
                className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                  activeCombo.loop
                    ? 'bg-sky-400/15 text-sky-300 hover:bg-sky-400/25'
                    : 'text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenComboBuilder}
                aria-label="编辑当前组合"
                title="编辑组合"
                className="rounded-md p-1.5 text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onExitCombo}
                aria-label="退出组合模式"
                title="退出组合模式"
                className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {comboStatus && comboStatus.totalSteps > 0 && (
            <div className="mt-2 flex gap-1">
              {Array.from({ length: comboStatus.totalSteps }).map((_, i) => {
                const isDone = i < comboStatus.stepIndex || (comboStatus.isFinished && i === comboStatus.stepIndex);
                const isCurrent = i === comboStatus.stepIndex && !comboStatus.isFinished;
                const widthPct = isDone
                  ? 100
                  : isCurrent
                    ? Math.round(comboStatus.stepProgress * 100)
                    : 0;
                return (
                  <div
                    key={i}
                    className="h-1 flex-1 overflow-hidden rounded-full bg-white/10"
                  >
                    <div
                      className={`h-full transition-[width] duration-100 ${
                        isDone ? 'bg-sky-400/80' : 'bg-sky-400'
                      }`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
          )}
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
          onClick={onOpenComboBuilder}
          aria-label="编排并执行自定义动作组合"
          className={`group flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer ${
            activeCombo
              ? 'bg-sky-400/15 text-sky-200 hover:bg-sky-400/20'
              : 'text-slate-100 hover:bg-white/[0.06] active:bg-white/[0.1]'
          }`}
        >
          <Layers
            className="h-4 w-4 text-sky-400 transition-transform duration-150 group-hover:scale-105 shrink-0"
            aria-hidden="true"
          />
          <span className="text-sm font-medium tracking-tight">
            组合动作
          </span>
          {activeCombo && (
            <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 tabular-nums">
              {activeCombo.steps.length}
            </span>
          )}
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
