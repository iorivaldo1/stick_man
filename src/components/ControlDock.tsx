import {
  Box,
  ChevronUp,
  Pause,
  Play,
  PlusCircle,
  SlidersHorizontal,
} from 'lucide-react';
import {
  formatFileSize,
  type DownloadProgressInfo,
} from '../assets/assetCatalog';

interface ControlDockProps {
  stageModelCount: number;
  catalogModelCount: number;
  selectedModelName: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  downloadProgress: DownloadProgressInfo | null;
  notice: string | null;
  modelPickerOpen: boolean;
  onTogglePlay: () => void;
  onToggleModelPicker: () => void;
  onOpenImport: () => void;
  onOpenManager: (tab?: 'animations' | 'models') => void;
}

export default function ControlDock({
  stageModelCount,
  catalogModelCount,
  selectedModelName,
  isPlaying,
  isLoading,
  downloadProgress,
  notice,
  modelPickerOpen,
  onTogglePlay,
  onToggleModelPicker,
  onOpenImport,
  onOpenManager,
}: ControlDockProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex flex-col items-center gap-2.5 px-4">
      {downloadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm rounded-2xl border border-white/[0.11] bg-[#131720] px-4 py-3 shadow-[0_18px_48px_rgba(0,0,0,0.58)]"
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
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full bg-sky-400 transition-[width] duration-150"
              style={{
                width: `${downloadProgress.percent !== null ? downloadProgress.percent : 25}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400 tabular-nums">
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
          className="rounded-xl border border-white/[0.11] bg-[#131720] px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-[0_14px_36px_rgba(0,0,0,0.52)]"
        >
          {notice}
        </div>
      )}

      {/* Minimalist Single-Row Bottom Control Dock */}
      <nav
        aria-label="舞台播放与模型控制栏"
        className="no-scrollbar pointer-events-auto flex max-w-[96vw] items-center overflow-x-auto rounded-2xl border border-white/[0.11] bg-[#131720] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.56)]"
      >
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={isLoading || stageModelCount === 0}
          aria-label={isPlaying ? '暂停全部模型动画 (空格)' : '播放全部模型动画 (空格)'}
          title={isPlaying ? '暂停全部 (Space)' : '播放全部 (Space)'}
          className="flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isPlaying ? (
            <>
              <Pause className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-sm font-medium tracking-tight text-slate-100">暂停</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-sm font-medium tracking-tight text-slate-100">播放</span>
            </>
          )}
        </button>

        <div className="mx-1 h-5 w-px bg-white/[0.09] shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleModelPicker}
          aria-expanded={modelPickerOpen}
          aria-label="打开或收起模型预览窗口"
          className={`group flex min-h-[42px] items-center gap-2.5 rounded-xl px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer ${
            modelPickerOpen
              ? 'bg-sky-400/[0.14] text-sky-200'
              : 'hover:bg-white/[0.06] active:bg-white/[0.1]'
          }`}
        >
          <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="flex items-baseline gap-2">
            <span className="text-xs font-medium text-slate-400">模型</span>
            <span className="max-w-[120px] truncate text-sm font-semibold tracking-tight text-slate-100">
              {selectedModelName ?? `棋盘 ${stageModelCount} 个`}
            </span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {catalogModelCount} 款
            </span>
          </span>
          <ChevronUp
            className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
              modelPickerOpen ? 'rotate-180 text-sky-300' : 'group-hover:text-sky-300'
            }`}
            aria-hidden="true"
          />
        </button>

        <div className="mx-1 h-5 w-px bg-white/[0.09] shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenImport}
          aria-label="上传模型与动作至云服务器"
          className="group flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-sky-400/15 active:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlusCircle
            className="h-4 w-4 text-sky-400 transition-transform duration-150 group-hover:scale-105 shrink-0"
            aria-hidden="true"
          />
          <span className="text-sm font-medium tracking-tight text-slate-100">
            添加资产
          </span>
        </button>

        <div className="mx-1 h-5 w-px bg-white/[0.09] shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={() => onOpenManager('models')}
          aria-label="管理模型、动作分类与本地缓存"
          className="flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 py-2 text-left text-slate-200 transition-colors duration-150 hover:bg-white/[0.06] hover:text-slate-100 active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="text-sm font-medium tracking-tight">管理</span>
        </button>
      </nav>
    </div>
  );
}
