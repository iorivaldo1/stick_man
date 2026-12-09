import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Check,
  ChevronUp,
  Layers,
  Pause,
  Pencil,
  Play,
  PlusCircle,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  getCategoryLabel,
  type AnimationCategoryDef,
} from '../assets/animationCategories';
import {
  formatFileSize,
  type AnimationAsset,
  type DownloadProgressInfo,
} from '../assets/assetCatalog';
import type { ActiveComboState } from '../assets/comboPresets';
import type { ComboPlaybackStatus } from './StageViewer';

export interface CategorizedAnimationItem {
  asset: AnimationAsset;
  index: number;
  categoryId: string;
}

interface ControlDockProps {
  modelName: string;
  modelIndex: number;
  modelCount: number;
  animationName: string;
  animationIndex: number;
  animationCount: number;
  categorizedAnimations: CategorizedAnimationItem[];
  categories: AnimationCategoryDef[];
  categoryCounts: Record<string, number>;
  selectedCategoryId: string;
  isPlaying: boolean;
  isLoading: boolean;
  downloadProgress: DownloadProgressInfo | null;
  notice: string | null;
  activeCombo: ActiveComboState | null;
  comboStatus: ComboPlaybackStatus | null;
  onTogglePlay: () => void;
  onCycleModel: () => void;
  onCycleAnimation: () => void;
  onSelectCategory: (categoryId: string) => void;
  onSelectAnimation: (index: number) => void;
  onOpenComboBuilder: () => void;
  onReplayCombo: () => void;
  onToggleComboLoop: () => void;
  onExitCombo: () => void;
  onOpenImport: () => void;
  onOpenManager: (tab?: 'animations' | 'models') => void;
}

export default function ControlDock({
  modelName,
  modelIndex,
  modelCount,
  animationName,
  animationIndex,
  animationCount,
  categorizedAnimations,
  categories,
  categoryCounts,
  selectedCategoryId,
  isPlaying,
  isLoading,
  downloadProgress,
  notice,
  activeCombo,
  comboStatus,
  onTogglePlay,
  onCycleModel,
  onCycleAnimation,
  onSelectCategory,
  onSelectAnimation,
  onOpenComboBuilder,
  onReplayCombo,
  onToggleComboLoop,
  onExitCombo,
  onOpenImport,
  onOpenManager,
}: ControlDockProps) {
  const [animMenuOpen, setAnimMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!animMenuOpen) {
      setSearchQuery('');
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setAnimMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAnimMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [animMenuOpen]);

  const activeCategoryLabel =
    selectedCategoryId === 'all'
      ? null
      : getCategoryLabel(selectedCategoryId, categories);

  const visibleAnimations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categorizedAnimations.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) {
        return false;
      }
      if (q && !item.asset.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [categorizedAnimations, selectedCategoryId, searchQuery]);

  // Counter displayed on the bottom dock reflects active category scope
  const scopedItems = useMemo(() => {
    if (selectedCategoryId === 'all') return categorizedAnimations;
    return categorizedAnimations.filter((item) => item.categoryId === selectedCategoryId);
  }, [categorizedAnimations, selectedCategoryId]);

  const scopedPosition = useMemo(() => {
    if (scopedItems.length === 0) return 0;
    const pos = scopedItems.findIndex((item) => item.index === animationIndex);
    return pos >= 0 ? pos + 1 : 0;
  }, [scopedItems, animationIndex]);

  const counterText =
    selectedCategoryId === 'all'
      ? animationCount > 0
        ? `${animationIndex + 1}/${animationCount}`
        : '0/0'
      : scopedPosition > 0
        ? `${scopedPosition}/${scopedItems.length}`
        : `${scopedItems.length}项`;

  return (
    <div
      ref={wrapperRef}
      className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex flex-col items-center gap-2.5 px-4"
    >
      {downloadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-sm rounded-lg border border-white/10 bg-[#14171f]/95 px-3.5 py-2.5 shadow-lg"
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

      {!downloadProgress && !animMenuOpen && notice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-white/10 bg-[#14171f]/95 px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-lg"
        >
          {notice}
        </div>
      )}

      {/* Active Combo Playback HUD */}
      {!animMenuOpen && activeCombo && (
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
                title={
                  activeCombo.loop
                    ? '当前：循环播放（点击切换单次）'
                    : '当前：单次播放（点击切换循环）'
                }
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
                const isDone =
                  i < comboStatus.stepIndex ||
                  (comboStatus.isFinished && i === comboStatus.stepIndex);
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

      {/* Upward Quick Animation Category Popover */}
      {animMenuOpen && (
        <section
          aria-label="动作分类快捷选择"
          className="pointer-events-auto flex w-full max-w-[580px] flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_20px_54px_rgba(0,0,0,0.6)]"
        >
          {/* Category filter bar + close button */}
          <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5">
            <div
              role="tablist"
              aria-label="按分类筛选动作"
              className="flex flex-1 items-center gap-1 overflow-x-auto pb-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedCategoryId === 'all'}
                onClick={() => onSelectCategory('all')}
                className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
                  selectedCategoryId === 'all'
                    ? 'bg-sky-400/20 text-sky-300'
                    : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                }`}
              >
                全部 {animationCount}
              </button>
              {categories.map((cat) => {
                const count = categoryCounts[cat.id] ?? 0;
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectCategory(cat.id)}
                    className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
                      active
                        ? 'bg-sky-400/20 text-sky-300'
                        : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    {cat.label} {count}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setAnimMenuOpen(false)}
              aria-label="关闭动作快捷菜单"
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 shrink-0 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Search input row */}
          <div className="flex items-center gap-2 border-b border-white/[0.07] px-3 py-2">
            <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeCategoryLabel
                  ? `在「${activeCategoryLabel}」中搜索动作…`
                  : '搜索动作名称…'
              }
              aria-label="搜索动作名称"
              className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索词"
                className="text-slate-500 transition-colors hover:text-slate-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAnimMenuOpen(false);
                onOpenManager('animations');
              }}
              className="text-[11px] font-medium text-slate-400 transition-colors hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              编辑分类
            </button>
          </div>

          {/* Scrollable animation list */}
          <div className="max-h-[224px] overflow-y-auto p-2">
            {visibleAnimations.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                <p className="text-xs text-slate-400">
                  {searchQuery
                    ? `未找到包含「${searchQuery}」的动作`
                    : '当前分类下暂无动作'}
                </p>
                {(searchQuery || selectedCategoryId !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      onSelectCategory('all');
                    }}
                    className="rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 cursor-pointer"
                  >
                    查看全部动作
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {visibleAnimations.map((item) => {
                  const isActive = item.index === animationIndex;
                  const catLabel = getCategoryLabel(item.categoryId, categories);
                  return (
                    <button
                      key={item.asset.id}
                      type="button"
                      onClick={() => onSelectAnimation(item.index)}
                      className={`flex min-h-[34px] items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
                        isActive
                          ? 'bg-sky-400/15 text-sky-200'
                          : 'text-slate-200 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {isActive && (
                          <Check className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        )}
                        <span className="truncate font-medium" title={item.asset.name}>
                          {item.asset.name}
                        </span>
                      </span>
                      {selectedCategoryId === 'all' && (
                        <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                          {catLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Single-row Minimalist Bottom Control Dock */}
      <nav
        aria-label="模型、动作切换与播放控制栏"
        className="pointer-events-auto flex max-w-[96vw] items-center overflow-x-auto rounded-xl border border-white/10 bg-[#14171f]/95 p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
      >
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={isLoading || animationCount === 0}
          aria-label={isPlaying ? '暂停动画 (空格)' : '播放动画 (空格)'}
          title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
          className="flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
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

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={onCycleModel}
          disabled={isLoading}
          aria-label={`切换模型，当前为 ${modelName}`}
          className="group flex min-h-[44px] items-center gap-3 rounded-lg px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
          <span className="flex items-baseline gap-2">
            <span className="text-xs font-medium text-slate-400">模型</span>
            <span className="max-w-[115px] truncate text-sm font-semibold tracking-tight text-slate-100">
              {modelName}
            </span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {modelIndex + 1}/{modelCount}
            </span>
          </span>
          <RefreshCw
            className="h-3.5 w-3.5 text-slate-400 transition-transform duration-200 group-hover:rotate-45 group-hover:text-sky-300 shrink-0"
            aria-hidden="true"
          />
        </button>

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        {/* Animation quick category menu trigger + direct cycle button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setAnimMenuOpen((prev) => !prev)}
            disabled={animationCount === 0}
            aria-expanded={animMenuOpen}
            aria-label={`打开动作分类快捷菜单，当前为 ${animationName}`}
            className={`group flex min-h-[44px] items-center gap-2.5 rounded-lg px-3.5 py-2 text-left text-slate-100 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer ${
              animMenuOpen ? 'bg-white/[0.08]' : 'hover:bg-white/[0.06] active:bg-white/[0.1]'
            }`}
          >
            <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="flex items-baseline gap-2">
              <span className="text-xs font-medium text-slate-400">
                {activeCategoryLabel ? `动作 · ${activeCategoryLabel}` : '动作'}
              </span>
              <span className="max-w-[130px] truncate text-sm font-semibold tracking-tight text-slate-100">
                {animationName}
              </span>
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {counterText}
              </span>
            </span>
            <ChevronUp
              className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-150 shrink-0 ${
                animMenuOpen ? 'rotate-180 text-sky-300' : 'group-hover:text-sky-300'
              }`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onCycleAnimation}
            disabled={isLoading || animationCount === 0}
            aria-label={
              activeCategoryLabel
                ? `切换「${activeCategoryLabel}」分类下的下一个动作`
                : '切换到下一个动作'
            }
            title={
              activeCategoryLabel
                ? `下一个（${activeCategoryLabel}）`
                : '下一个动作'
            }
            className="group flex h-10 w-9 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-sky-300 active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-wait disabled:opacity-50 shrink-0 cursor-pointer"
          >
            <RefreshCw
              className="h-3.5 w-3.5 transition-transform duration-200 group-hover:rotate-45"
              aria-hidden="true"
            />
          </button>
        </div>

        <div className="mx-1 h-6 w-px bg-white/10 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={() => {
            setAnimMenuOpen(false);
            onOpenComboBuilder();
          }}
          disabled={animationCount === 0}
          aria-label="编排并执行自定义动作组合"
          className={`group flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer ${
            activeCombo
              ? 'bg-sky-400/15 text-sky-200 hover:bg-sky-400/20'
              : 'text-slate-100 hover:bg-white/[0.06] active:bg-white/[0.1]'
          }`}
        >
          <Layers
            className="h-4 w-4 text-sky-400 transition-transform duration-150 group-hover:scale-105 shrink-0"
            aria-hidden="true"
          />
          <span className="text-sm font-medium tracking-tight">组合动作</span>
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
          aria-label="上传模型与动作至云服务器"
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
          onClick={() => onOpenManager('animations')}
          aria-label="管理模型、动作分类与本地缓存"
          className="flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 py-2 text-left text-slate-200 transition-colors duration-150 hover:bg-white/[0.06] hover:text-slate-100 active:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="text-sm font-medium tracking-tight">管理</span>
        </button>
      </nav>
    </div>
  );
}
