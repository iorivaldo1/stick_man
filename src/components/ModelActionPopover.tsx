import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Check,
  ChevronDown,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  getCategoryLabel,
  type AnimationCategoryDef,
} from '../assets/animationCategories';
import {
  formatFileSize,
  type AnimationAsset,
  type ModelAsset,
} from '../assets/assetCatalog';
import {
  deleteCachedThumbnail,
  getCachedThumbnail,
  getMemoryCachedThumbnail,
  putCachedThumbnail,
} from '../assets/modelThumbnailCache';
import {
  createModelThumbnailSession,
  type ModelThumbnailSession,
} from '../three/modelThumbnailRenderer';
import type { StageModelInstance } from './StageViewer';

export interface CategorizedAnimationItem {
  asset: AnimationAsset;
  index: number;
  categoryId: string;
}

type ActiveSubPanel = 'none' | 'model' | 'action' | 'rotate';
type ThumbStatus = 'idle' | 'loading' | 'ready' | 'error';

const ROTATE_STEP_STORAGE_KEY = 'cubebox_rotate_step_deg_v1';
const DEFAULT_ROTATE_STEP_DEG = 30;
const ROTATE_STEP_PRESETS = [15, 30, 45, 90, 180] as const;

function loadRotateStepDeg(): number {
  try {
    const raw = window.localStorage.getItem(ROTATE_STEP_STORAGE_KEY);
    if (!raw) return DEFAULT_ROTATE_STEP_DEG;
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 360) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ROTATE_STEP_DEG;
}

function formatDegreeValue(deg: number): string {
  return Number.isInteger(deg) ? String(deg) : deg.toFixed(1).replace(/\.0$/, '');
}

interface ThumbEntry {
  status: ThumbStatus;
  dataUrl?: string;
}

interface ModelActionPopoverProps {
  anchorRef: React.RefObject<HTMLDivElement | null>;
  instance: StageModelInstance | null;
  globalIsPlaying: boolean;
  canRemove: boolean;
  models: ModelAsset[];
  categorizedAnimations: CategorizedAnimationItem[];
  categories: AnimationCategoryDef[];
  categoryCounts: Record<string, number>;
  catalogLoading: boolean;
  onSelectModelForInstance: (instanceId: string, model: ModelAsset) => void;
  onSelectAnimation: (instanceId: string, animation: AnimationAsset | null) => void;
  onToggleInstancePlay: (instanceId: string) => void;
  onRotateInstance: (instanceId: string, deltaDeg: number) => void;
  onResetInstanceRotation: (instanceId: string) => void;
  onRemoveInstance: (instanceId: string) => void;
  onOpenCategoryManager: () => void;
  onClose: () => void;
}

export default function ModelActionPopover({
  anchorRef,
  instance,
  globalIsPlaying,
  canRemove,
  models,
  categorizedAnimations,
  categories,
  categoryCounts,
  catalogLoading,
  onSelectModelForInstance,
  onSelectAnimation,
  onToggleInstancePlay,
  onRotateInstance,
  onResetInstanceRotation,
  onRemoveInstance,
  onOpenCategoryManager,
  onClose,
}: ModelActionPopoverProps) {
  const [activePanel, setActivePanel] = useState<ActiveSubPanel>('none');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [actionSearch, setActionSearch] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [thumbs, setThumbs] = useState<Record<string, ThumbEntry>>({});
  const [thumbRetryTick, setThumbRetryTick] = useState(0);
  const [rotateStepDeg, setRotateStepDeg] = useState<number>(() => loadRotateStepDeg());
  const [rotateInputValue, setRotateInputValue] = useState<string>(() =>
    formatDegreeValue(loadRotateStepDeg())
  );

  const tabsRef = useRef<HTMLDivElement | null>(null);

  const applyRotateStepDeg = (nextVal: number) => {
    const clamped = Math.max(1, Math.min(360, Math.round(nextVal * 10) / 10));
    setRotateStepDeg(clamped);
    setRotateInputValue(formatDegreeValue(clamped));
    try {
      window.localStorage.setItem(ROTATE_STEP_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  };

  const commitRotateInput = () => {
    const parsed = Number.parseFloat(rotateInputValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      applyRotateStepDeg(parsed);
    } else {
      setRotateInputValue(formatDegreeValue(rotateStepDeg));
    }
  };

  // Reset sub-panel whenever user clicks a different model instance
  useEffect(() => {
    setActivePanel('none');
    setActionSearch('');
    setModelSearch('');
  }, [instance?.instanceId]);

  // Escape steps back cleanly: close sub-panel first, then close radial orbs
  useEffect(() => {
    if (!instance) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (activePanel !== 'none') {
        setActivePanel('none');
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [instance, activePanel, onClose]);

  // Hydrate cached 3D thumbnails & render missing ones when Model Switcher sub-panel opens
  useEffect(() => {
    if (!instance || activePanel !== 'model' || models.length === 0) return;

    let cancelled = false;
    const abortController = new AbortController();
    let session: ModelThumbnailSession | null = null;

    const run = async () => {
      const memHits: Record<string, ThumbEntry> = {};
      for (const m of models) {
        const mem = getMemoryCachedThumbnail(m.url);
        if (mem) {
          memHits[m.url] = { status: 'ready', dataUrl: mem };
        }
      }
      if (Object.keys(memHits).length > 0 && !cancelled) {
        setThumbs((prev) => ({ ...prev, ...memHits }));
      }

      const missing: ModelAsset[] = [];
      const dbHits: Record<string, ThumbEntry> = {};

      await Promise.all(
        models.map(async (m) => {
          if (memHits[m.url]) return;
          const cached = await getCachedThumbnail(m.url);
          if (cached) {
            dbHits[m.url] = { status: 'ready', dataUrl: cached };
          } else {
            missing.push(m);
          }
        })
      );

      if (cancelled) return;
      if (Object.keys(dbHits).length > 0) {
        setThumbs((prev) => ({ ...prev, ...dbHits }));
      }
      if (missing.length === 0) return;

      // Prioritize current model first
      const curUrl = instance.model.url;
      missing.sort((a, b) => (a.url === curUrl ? -1 : b.url === curUrl ? 1 : 0));

      try {
        session = createModelThumbnailSession();
      } catch {
        if (!cancelled) {
          setThumbs((prev) => {
            const next = { ...prev };
            for (const m of missing) next[m.url] = { status: 'error' };
            return next;
          });
        }
        return;
      }

      for (const m of missing) {
        if (cancelled || abortController.signal.aborted) break;
        setThumbs((prev) => ({ ...prev, [m.url]: { status: 'loading' } }));
        try {
          const dataUrl = await session.renderThumbnail(m, abortController.signal);
          if (cancelled || abortController.signal.aborted) break;
          await putCachedThumbnail(m.url, dataUrl);
          if (cancelled) break;
          setThumbs((prev) => ({ ...prev, [m.url]: { status: 'ready', dataUrl } }));
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || cancelled) break;
          setThumbs((prev) => ({ ...prev, [m.url]: { status: 'error' } }));
        }
      }
    };

    void run().finally(() => {
      if (session) {
        session.dispose();
        session = null;
      }
    });

    return () => {
      cancelled = true;
      abortController.abort();
      if (session) {
        session.dispose();
        session = null;
      }
    };
  }, [instance, activePanel, models, thumbRetryTick]);

  const activeCategoryLabel =
    selectedCategoryId === 'all'
      ? null
      : getCategoryLabel(selectedCategoryId, categories);

  const visibleAnimations = useMemo(() => {
    const q = actionSearch.trim().toLowerCase();
    return categorizedAnimations.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) {
        return false;
      }
      if (q && !item.asset.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [categorizedAnimations, selectedCategoryId, actionSearch]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => !q || m.name.toLowerCase().includes(q));
  }, [models, modelSearch]);

  if (!instance) return null;

  const isEffectivelyPlaying =
    Boolean(instance.animation) && globalIsPlaying && instance.isPlaying;
  const activeAnimUrl = instance.animation?.url ?? null;
  const currentHeadingDeg =
    ((Math.round((-instance.rotationY * 180) / Math.PI) % 360) + 360) % 360;
  const stepLabel = formatDegreeValue(rotateStepDeg);

  const handleRetryThumb = async (model: ModelAsset) => {
    await deleteCachedThumbnail(model.url);
    setThumbs((prev) => ({ ...prev, [model.url]: { status: 'idle' } }));
    setThumbRetryTick((prev) => prev + 1);
  };

  return (
    <div
      ref={anchorRef}
      role="region"
      aria-label={`模型 ${instance.model.name} 快捷控制`}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{
        opacity: 0,
        pointerEvents: 'none',
        transform: 'translate3d(-9999px, -9999px, 0)',
      }}
      className="fixed top-0 left-0 z-30 flex flex-col items-center will-change-transform transition-opacity duration-150"
    >
      {/* Expandable Panel: Model Switcher (Triggered by Orb #2) */}
      {activePanel === 'model' && (
        <section
          role="dialog"
          aria-label={`为 ${instance.model.name} 切换模型`}
          className="animate-panel-in mb-3 flex w-[328px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#131720] text-slate-100 shadow-[0_24px_60px_rgba(0,0,0,0.68)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="text-xs font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                切换模型
              </span>
              <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                {models.length} 款
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveInstance(instance.instanceId)}
                  title="从棋盘移除此模型"
                  aria-label="从棋盘移除此模型"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setActivePanel('none')}
                title="收起切换模型面板"
                aria-label="收起切换模型面板"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Search */}
          <div className="px-3 pt-2.5 pb-2">
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0d1017] px-2.5 py-1.5 focus-within:border-sky-400/50 transition-colors">
              <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="搜索模型名称…"
                aria-label="搜索模型名称"
                className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              {modelSearch && (
                <button
                  type="button"
                  onClick={() => setModelSearch('')}
                  aria-label="清空模型搜索词"
                  className="text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* 2-Column 3D Thumbnail Grid */}
          <div className="max-h-[252px] overflow-y-auto px-3 pb-3">
            {filteredModels.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                未找到包含「{modelSearch}」的模型
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {filteredModels.map((model) => {
                  const isActive = model.url === instance.model.url;
                  const entry = thumbs[model.url];
                  const status: ThumbStatus = entry?.status ?? 'idle';

                  return (
                    <div
                      key={model.id}
                      className={`group relative overflow-hidden rounded-xl border transition-all duration-150 ${
                        isActive
                          ? 'border-sky-400/75 bg-sky-400/[0.1]'
                          : 'border-white/[0.08] bg-[#0d1017] hover:border-white/20 hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectModelForInstance(instance.instanceId, model)}
                        aria-pressed={isActive}
                        className="flex w-full flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400/80 cursor-pointer"
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#10141e]">
                          {status === 'ready' && entry?.dataUrl ? (
                            <img
                              src={entry.dataUrl}
                              alt={`${model.name} 预览`}
                              referrerPolicy="no-referrer"
                              draggable={false}
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : status === 'error' ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-500">
                              <Box className="h-5 w-5 opacity-60" aria-hidden="true" />
                              <span className="text-[10px]">渲染失败</span>
                            </div>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-slate-500">
                              <Loader2
                                className={`h-4 w-4 text-sky-400/80 ${
                                  status === 'loading' ? 'animate-spin' : 'opacity-40'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="text-[10px]">
                                {status === 'loading' ? '渲染中…' : '等待预览'}
                              </span>
                            </div>
                          )}

                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-sky-400 text-slate-950 shadow-sm"
                            >
                              <Check className="h-3 w-3 stroke-[2.75]" />
                            </span>
                          )}
                        </div>

                        <div className="space-y-0.5 px-2.5 py-2">
                          <div className="truncate text-xs font-semibold text-slate-100" title={model.name}>
                            {model.name}
                          </div>
                          <div className="truncate text-[10px] text-slate-500 tabular-nums">
                            {model.source === 'remote' ? '云端' : '内置'}
                            {typeof model.sizeBytes === 'number' && model.sizeBytes > 0
                              ? ` · ${formatFileSize(model.sizeBytes)}`
                              : ''}
                          </div>
                        </div>
                      </button>

                      {status === 'error' && (
                        <button
                          type="button"
                          onClick={() => void handleRetryThumb(model)}
                          aria-label={`重试渲染 ${model.name}`}
                          className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md border border-white/15 bg-[#131720]/95 px-1.5 py-0.5 text-[10px] text-slate-200 hover:text-sky-300 cursor-pointer"
                        >
                          <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>重试</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Expandable Panel: Action Switcher (Triggered by Orb #3) */}
      {activePanel === 'action' && (
        <section
          role="dialog"
          aria-label={`为 ${instance.model.name} 切换动作`}
          className="animate-panel-in mb-3 flex w-[328px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#131720] text-slate-100 shadow-[0_24px_60px_rgba(0,0,0,0.68)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="text-xs font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                切换动作
              </span>
              <span className="text-[11px] text-slate-500" aria-hidden="true">
                ·
              </span>
              <span
                className="truncate text-[11px] font-medium text-sky-400"
                title={instance.animation?.name ?? '静置'}
              >
                {instance.animation?.name ?? (catalogLoading ? '加载中…' : '静置')}
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={onOpenCategoryManager}
                title="管理动作分类"
                aria-label="管理动作分类"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-sky-300 cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setActivePanel('none')}
                title="收起切换动作面板"
                aria-label="收起切换动作面板"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Scrollbar-free horizontal category tabs (mouse-wheel horizontal scroll enabled) */}
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="按分类筛选动作"
            onWheel={(e) => {
              if (tabsRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                tabsRef.current.scrollLeft += e.deltaY;
              }
            }}
            className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-white/[0.07] px-3 py-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedCategoryId === 'all'}
              onClick={() => setSelectedCategoryId('all')}
              className={`min-h-[28px] rounded-lg px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategoryId === 'all'
                  ? 'bg-sky-400/18 text-sky-300'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              }`}
            >
              全部 {categorizedAnimations.length}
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
                  onClick={() => setSelectedCategoryId(cat.id)}
                  className={`min-h-[28px] rounded-lg px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-400/18 text-sky-300'
                      : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                  }`}
                >
                  {cat.label} {count}
                </button>
              );
            })}
          </div>

          {/* Search input */}
          <div className="px-3 pt-2.5 pb-2">
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0d1017] px-2.5 py-1.5 focus-within:border-sky-400/50 transition-colors">
              <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <input
                type="text"
                value={actionSearch}
                onChange={(e) => setActionSearch(e.target.value)}
                placeholder={
                  activeCategoryLabel ? `在「${activeCategoryLabel}」中搜索…` : '搜索动作名称…'
                }
                aria-label="搜索动作名称"
                className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              {actionSearch && (
                <button
                  type="button"
                  onClick={() => setActionSearch('')}
                  aria-label="清空搜索词"
                  className="text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Action List with ultra-slim dark scrollbar */}
          <div className="max-h-[212px] overflow-y-auto px-2 pb-2.5">
            {!actionSearch && selectedCategoryId === 'all' && (
              <button
                type="button"
                onClick={() => onSelectAnimation(instance.instanceId, null)}
                className={`mb-1 flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  activeAnimUrl === null
                    ? 'bg-sky-400/[0.14] text-sky-200 ring-1 ring-inset ring-sky-400/30'
                    : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {activeAnimUrl === null && (
                    <Check className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate font-medium">静置（默认姿态）</span>
                </span>
                <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">无动作</span>
              </button>
            )}

            {visibleAnimations.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-7 text-center">
                <p className="text-xs text-slate-400">
                  {catalogLoading
                    ? '正在加载云端动作…'
                    : actionSearch
                      ? `未找到「${actionSearch}」`
                      : '该分类下暂无动作'}
                </p>
                {(actionSearch || selectedCategoryId !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setActionSearch('');
                      setSelectedCategoryId('all');
                    }}
                    className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.06] cursor-pointer"
                  >
                    查看全部
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleAnimations.map((item) => {
                  const isActive = activeAnimUrl === item.asset.url;
                  const catLabel = getCategoryLabel(item.categoryId, categories);
                  return (
                    <button
                      key={item.asset.id}
                      type="button"
                      onClick={() => onSelectAnimation(instance.instanceId, item.asset)}
                      className={`flex min-h-[36px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-sky-400/[0.14] text-sky-200 ring-1 ring-inset ring-sky-400/30'
                          : 'text-slate-200 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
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

      {/* Expandable Panel: Custom Rotation Angle Settings (Triggered by Rotate Step Label / Right-Click) */}
      {activePanel === 'rotate' && (
        <section
          role="dialog"
          aria-label="自定义绕中线旋转角度"
          className="animate-panel-in mb-3 flex w-[280px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#131720] text-slate-100 shadow-[0_24px_60px_rgba(0,0,0,0.68)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="text-xs font-semibold tracking-tight text-slate-100 whitespace-nowrap">
                绕中线旋转
              </span>
              <span className="text-[11px] font-['JetBrains_Mono',monospace] text-sky-400 tabular-nums whitespace-nowrap">
                {currentHeadingDeg}°
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActivePanel('none')}
              title="收起旋转设置"
              aria-label="收起旋转设置"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-3 p-3.5">
            {/* Custom step input */}
            <div className="space-y-1.5">
              <label
                htmlFor="rotate-step-deg-input"
                className="flex items-center justify-between text-[11px] text-slate-400"
              >
                <span>每次点击旋转度数</span>
                <span className="text-[10px] text-slate-500">1° – 360°</span>
              </label>
              <div className="flex items-center gap-2">
                <div className="flex flex-1 items-center rounded-xl border border-white/[0.08] bg-[#0d1017] px-3 py-1.5 focus-within:border-sky-400/50 transition-colors">
                  <input
                    id="rotate-step-deg-input"
                    type="number"
                    min={1}
                    max={360}
                    step="any"
                    value={rotateInputValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRotateInputValue(val);
                      const parsed = Number.parseFloat(val);
                      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 360) {
                        setRotateStepDeg(Math.round(parsed * 10) / 10);
                        try {
                          window.localStorage.setItem(
                            ROTATE_STEP_STORAGE_KEY,
                            String(Math.round(parsed * 10) / 10)
                          );
                        } catch {
                          // ignore
                        }
                      }
                    }}
                    onBlur={commitRotateInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitRotateInput();
                        onRotateInstance(instance.instanceId, rotateStepDeg);
                      }
                    }}
                    className="w-full min-w-0 bg-transparent text-xs font-['JetBrains_Mono',monospace] text-slate-100 tabular-nums focus:outline-none"
                  />
                  <span className="ml-1 text-xs text-slate-500 select-none">°</span>
                </div>
                <button
                  type="button"
                  onClick={() => onResetInstanceRotation(instance.instanceId)}
                  disabled={currentHeadingDeg === 0}
                  className="min-h-[32px] rounded-xl border border-white/[0.09] px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  归零
                </button>
              </div>
            </div>

            {/* Quick preset step buttons */}
            <div className="grid grid-cols-5 gap-1">
              {ROTATE_STEP_PRESETS.map((preset) => {
                const active = Math.abs(rotateStepDeg - preset) < 0.05;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyRotateStepDeg(preset)}
                    className={`min-h-[28px] rounded-lg text-[11px] font-medium font-['JetBrains_Mono',monospace] tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-sky-400/20 text-sky-300 ring-1 ring-inset ring-sky-400/35'
                        : 'bg-[#0d1017] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    {preset}°
                  </button>
                );
              })}
            </div>

            {/* Direct CCW / CW rotation actions */}
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => onRotateInstance(instance.instanceId, -rotateStepDeg)}
                className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-[#0d1017] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/45 hover:text-sky-300 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">-{stepLabel}°</span>
              </button>
              <button
                type="button"
                onClick={() => onRotateInstance(instance.instanceId, rotateStepDeg)}
                className="flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl bg-sky-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 cursor-pointer whitespace-nowrap"
              >
                <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">+{stepLabel}°</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 4 Circular Control Orbs Floating Above Clicked Model */}
      <div className="flex items-end gap-3">
        {/* Orb 1: Pause / Resume */}
        <div className="animate-orb-in flex flex-col items-center gap-1" style={{ animationDelay: '0ms' }}>
          <button
            type="button"
            onClick={() => onToggleInstancePlay(instance.instanceId)}
            aria-pressed={isEffectivelyPlaying}
            aria-label={isEffectivelyPlaying ? '暂停此模型动作' : '继续播放此模型动作'}
            title={isEffectivelyPlaying ? '暂停' : '继续'}
            className={`group flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 cursor-pointer ${
              isEffectivelyPlaying
                ? 'border-white/15 bg-[#131720] text-slate-100 shadow-[0_10px_28px_rgba(0,0,0,0.58)] hover:-translate-y-0.5 hover:border-sky-400/60 hover:text-sky-300'
                : 'border-sky-400/55 bg-[#152233] text-sky-300 shadow-[0_10px_28px_rgba(0,0,0,0.58)] hover:-translate-y-0.5 hover:border-sky-300 hover:bg-sky-400 hover:text-slate-950'
            }`}
          >
            {isEffectivelyPlaying ? (
              <Pause className="h-[18px] w-[18px]" aria-hidden="true" />
            ) : (
              <Play className="h-[18px] w-[18px] translate-x-[1px]" aria-hidden="true" />
            )}
          </button>
          <span className="text-[10px] font-medium tracking-wide text-slate-200 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] select-none whitespace-nowrap">
            {isEffectivelyPlaying ? '暂停' : '继续'}
          </span>
        </div>

        {/* Orb 2 (Inner-Left Elevated): Switch Model */}
        <div
          className="animate-orb-in -translate-y-1.5 flex flex-col items-center gap-1"
          style={{ animationDelay: '30ms' }}
        >
          <button
            type="button"
            onClick={() =>
              setActivePanel((prev) => (prev === 'model' ? 'none' : 'model'))
            }
            aria-expanded={activePanel === 'model'}
            aria-label="打开切换模型界面"
            title="切换模型"
            className={`group flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 cursor-pointer ${
              activePanel === 'model'
                ? 'border-sky-300 bg-sky-400 text-slate-950 shadow-[0_10px_28px_rgba(56,189,248,0.38)]'
                : 'border-white/15 bg-[#131720] text-slate-100 shadow-[0_12px_30px_rgba(0,0,0,0.62)] hover:-translate-y-0.5 hover:border-sky-400/60 hover:text-sky-300'
            }`}
          >
            <Box className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
          <span
            className={`text-[10px] font-medium tracking-wide drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] select-none whitespace-nowrap ${
              activePanel === 'model' ? 'text-sky-300' : 'text-slate-200'
            }`}
          >
            切换模型
          </span>
        </div>

        {/* Orb 3 (Inner-Right Elevated): Switch Action */}
        <div
          className="animate-orb-in -translate-y-1.5 flex flex-col items-center gap-1"
          style={{ animationDelay: '60ms' }}
        >
          <button
            type="button"
            onClick={() =>
              setActivePanel((prev) => (prev === 'action' ? 'none' : 'action'))
            }
            aria-expanded={activePanel === 'action'}
            aria-label="打开切换动作界面"
            title="切换动作"
            className={`group flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 cursor-pointer ${
              activePanel === 'action'
                ? 'border-sky-300 bg-sky-400 text-slate-950 shadow-[0_10px_28px_rgba(56,189,248,0.38)]'
                : 'border-white/15 bg-[#131720] text-slate-100 shadow-[0_12px_30px_rgba(0,0,0,0.62)] hover:-translate-y-0.5 hover:border-sky-400/60 hover:text-sky-300'
            }`}
          >
            <Activity className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
          <span
            className={`text-[10px] font-medium tracking-wide drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] select-none whitespace-nowrap ${
              activePanel === 'action' ? 'text-sky-300' : 'text-slate-200'
            }`}
          >
            切换动作
          </span>
        </div>

        {/* Orb 4: Rotate around model vertical centerline (click to rotate by stepDeg; click degree label or right-click to customize) */}
        <div className="animate-orb-in flex flex-col items-center gap-1" style={{ animationDelay: '90ms' }}>
          <button
            type="button"
            onClick={() => onRotateInstance(instance.instanceId, rotateStepDeg)}
            onContextMenu={(e) => {
              e.preventDefault();
              setActivePanel((prev) => (prev === 'rotate' ? 'none' : 'rotate'));
            }}
            aria-label={`绕模型中线旋转 ${stepLabel} 度`}
            title={`点击旋转 ${stepLabel}°（点击下方度数或右键可自定义角度）`}
            className={`group flex h-11 w-11 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 cursor-pointer ${
              activePanel === 'rotate'
                ? 'border-sky-300 bg-sky-400 text-slate-950 shadow-[0_10px_28px_rgba(56,189,248,0.38)]'
                : 'border-white/15 bg-[#131720] text-slate-100 shadow-[0_10px_28px_rgba(0,0,0,0.58)] hover:-translate-y-0.5 hover:border-sky-400/60 hover:text-sky-300 active:scale-95'
            }`}
          >
            <RotateCw
              className="h-[18px] w-[18px] transition-transform duration-150 group-active:rotate-45"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={() =>
              setActivePanel((prev) => (prev === 'rotate' ? 'none' : 'rotate'))
            }
            aria-expanded={activePanel === 'rotate'}
            aria-label={`自定义旋转度数，当前每次 ${stepLabel} 度`}
            title="点击自定义每次旋转度数"
            className={`inline-flex items-center gap-0.5 rounded px-1 text-[10px] font-medium tracking-wide tabular-nums drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] transition-colors cursor-pointer whitespace-nowrap ${
              activePanel === 'rotate'
                ? 'text-sky-300'
                : 'text-slate-200 hover:text-sky-300'
            }`}
          >
            <span>旋转 {stepLabel}°</span>
            <ChevronDown
              className={`h-2.5 w-2.5 transition-transform duration-150 ${
                activePanel === 'rotate' ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Quiet unboxed caption showing selected model & active animation */}
      {activePanel === 'none' && (
        <div className="mt-1.5 flex max-w-[260px] items-center gap-1.5 text-[11px] font-medium text-slate-300 drop-shadow-[0_1px_6px_rgba(0,0,0,0.95)] select-none">
          <span className="truncate text-slate-100">{instance.model.name}</span>
          <span className="text-slate-500" aria-hidden="true">
            ·
          </span>
          <span className="truncate text-sky-300">
            {instance.animation?.name ?? (catalogLoading ? '加载中…' : '静置')}
          </span>
          {currentHeadingDeg !== 0 && (
            <>
              <span className="text-slate-500" aria-hidden="true">
                ·
              </span>
              <span className="font-['JetBrains_Mono',monospace] text-[10px] text-slate-400 tabular-nums shrink-0">
                {currentHeadingDeg}°
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
