import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  GripVertical,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { formatFileSize, type ModelAsset } from '../assets/assetCatalog';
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

type ThumbStatus = 'idle' | 'loading' | 'ready' | 'error';

interface ThumbEntry {
  status: ThumbStatus;
  dataUrl?: string;
}

interface ModelPickerModalProps {
  open: boolean;
  models: ModelAsset[];
  activeModelUrl: string | null;
  placedCountByUrl: Record<string, number>;
  isStageLoading: boolean;
  suppressEscape?: boolean;
  onDragModelStart?: (model: ModelAsset) => void;
  onDragModelEnd?: () => void;
  onClose: () => void;
}

export default function ModelPickerModal({
  open,
  models,
  activeModelUrl,
  placedCountByUrl,
  isStageLoading,
  suppressEscape = false,
  onDragModelStart,
  onDragModelEnd,
  onClose,
}: ModelPickerModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [thumbs, setThumbs] = useState<Record<string, ThumbEntry>>({});
  const [renderTrigger, setRenderTrigger] = useState(0);
  const [queueProgress, setQueueProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [refreshingAll, setRefreshingAll] = useState(false);

  const activeModelUrlRef = useRef(activeModelUrl);
  activeModelUrlRef.current = activeModelUrl;

  // Close on Escape when no higher-layer modal is open
  useEffect(() => {
    if (!open || suppressEscape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, suppressEscape, onClose]);

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
    }
  }, [open]);

  // Hydrate cached thumbnails and sequentially render any missing 3D previews
  useEffect(() => {
    if (!open || models.length === 0) {
      setQueueProgress(null);
      return;
    }

    let cancelled = false;
    const abortController = new AbortController();
    let session: ModelThumbnailSession | null = null;

    const run = async () => {
      const initialMap: Record<string, ThumbEntry> = {};
      for (const m of models) {
        const mem = getMemoryCachedThumbnail(m.url);
        if (mem) {
          initialMap[m.url] = { status: 'ready', dataUrl: mem };
        }
      }
      if (Object.keys(initialMap).length > 0 && !cancelled) {
        setThumbs((prev) => ({ ...prev, ...initialMap }));
      }

      const missing: ModelAsset[] = [];
      const dbResolved: Record<string, ThumbEntry> = {};

      await Promise.all(
        models.map(async (model) => {
          if (initialMap[model.url]) return;
          const cached = await getCachedThumbnail(model.url);
          if (cached) {
            dbResolved[model.url] = { status: 'ready', dataUrl: cached };
          } else {
            missing.push(model);
          }
        })
      );

      if (cancelled) return;

      if (Object.keys(dbResolved).length > 0) {
        setThumbs((prev) => ({ ...prev, ...dbResolved }));
      }

      if (missing.length === 0) {
        setQueueProgress(null);
        setRefreshingAll(false);
        return;
      }

      const priorityUrl = activeModelUrlRef.current;
      missing.sort((a, b) => {
        if (a.url === priorityUrl) return -1;
        if (b.url === priorityUrl) return 1;
        return 0;
      });

      setQueueProgress({ done: 0, total: missing.length });

      setThumbs((prev) => {
        const next = { ...prev };
        for (const m of missing) {
          if (!next[m.url] || next[m.url].status === 'error') {
            next[m.url] = { status: 'idle' };
          }
        }
        return next;
      });

      try {
        session = createModelThumbnailSession();
      } catch (err) {
        console.warn('Failed to initialize offscreen thumbnail renderer:', err);
        if (!cancelled) {
          setThumbs((prev) => {
            const next = { ...prev };
            for (const m of missing) {
              next[m.url] = { status: 'error' };
            }
            return next;
          });
          setQueueProgress(null);
          setRefreshingAll(false);
        }
        return;
      }

      let completed = 0;
      for (const model of missing) {
        if (cancelled || abortController.signal.aborted) break;

        setThumbs((prev) => ({
          ...prev,
          [model.url]: { status: 'loading' },
        }));

        try {
          const dataUrl = await session.renderThumbnail(model, abortController.signal);
          if (cancelled || abortController.signal.aborted) break;
          await putCachedThumbnail(model.url, dataUrl);
          if (cancelled) break;
          setThumbs((prev) => ({
            ...prev,
            [model.url]: { status: 'ready', dataUrl },
          }));
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || cancelled) {
            break;
          }
          console.warn(`Thumbnail render failed for ${model.name}:`, err);
          setThumbs((prev) => ({
            ...prev,
            [model.url]: { status: 'error' },
          }));
        }

        completed += 1;
        if (!cancelled) {
          setQueueProgress({ done: completed, total: missing.length });
        }
      }

      if (!cancelled) {
        setQueueProgress(null);
        setRefreshingAll(false);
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
  }, [open, models, renderTrigger]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models
      .map((model, originalIndex) => ({ model, originalIndex }))
      .filter(({ model }) => !q || model.name.toLowerCase().includes(q));
  }, [models, searchQuery]);

  if (!open) return null;

  const handleRefreshAll = async () => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    await Promise.all(models.map((m) => deleteCachedThumbnail(m.url)));
    setThumbs({});
    setRenderTrigger((prev) => prev + 1);
  };

  const handleRetrySingle = async (model: ModelAsset) => {
    await deleteCachedThumbnail(model.url);
    setThumbs((prev) => ({
      ...prev,
      [model.url]: { status: 'idle' },
    }));
    setRenderTrigger((prev) => prev + 1);
  };

  return (
    <aside
      aria-label="模型预览与拖放窗口"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="animate-panel-in pointer-events-auto fixed inset-x-4 bottom-24 z-20 flex max-h-[56vh] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#131720] text-slate-100 shadow-[0_24px_60px_rgba(0,0,0,0.64)] md:inset-x-auto md:top-4 md:bottom-24 md:left-4 md:max-h-none md:w-[368px] lg:w-[404px]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3 shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            模型预览
          </h2>
          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
            {models.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {queueProgress && (
            <span className="mr-1 text-[11px] font-medium text-sky-400/90 tabular-nums whitespace-nowrap">
              生成预览 {queueProgress.done}/{queueProgress.total}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={Boolean(queueProgress) || refreshingAll}
            title="重新渲染全部模型缩略图"
            aria-label="重新渲染全部模型缩略图"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 disabled:cursor-wait disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${queueProgress || refreshingAll ? 'animate-spin text-sky-400' : ''}`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="收起模型预览窗口 (Esc)"
            aria-label="关闭模型预览窗口"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="border-b border-white/[0.07] px-3.5 py-2.5 shrink-0">
        <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0d1017] px-3 py-1.5 focus-within:border-sky-400/50 transition-colors">
          <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索模型名称…"
            aria-label="搜索模型名称"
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
        </div>
      </div>

      {/* Scrollable 2-column thumbnail gallery */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {filteredModels.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <p className="text-xs text-slate-400">
              {searchQuery ? `未找到包含「${searchQuery}」的模型` : '暂无可用模型'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 cursor-pointer"
              >
                查看全部模型
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {filteredModels.map(({ model, originalIndex }) => {
              const placedCount = placedCountByUrl[model.url] ?? 0;
              const entry = thumbs[model.url];
              const status: ThumbStatus = entry?.status ?? 'idle';

              return (
                <div
                  key={model.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      'application/x-cubebox-model-index',
                      String(originalIndex)
                    );
                    e.dataTransfer.setData('text/plain', model.name);
                    e.dataTransfer.effectAllowed = 'copy';
                    onDragModelStart?.(model);
                  }}
                  onDragEnd={() => {
                    onDragModelEnd?.();
                  }}
                  title={`拖动「${model.name}」到主舞台棋盘放置`}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0d1017] transition-colors hover:border-sky-400/45 hover:bg-white/[0.03] cursor-grab active:cursor-grabbing select-none"
                >
                  <div className="flex w-full flex-1 flex-col text-left">
                    {/* 3:4 Portrait 3D Thumbnail Frame */}
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#121620]">
                      {status === 'ready' && entry?.dataUrl ? (
                        <img
                          src={entry.dataUrl}
                          alt={`${model.name} 3D 预览`}
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                      ) : status === 'error' ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center">
                          <Box className="h-6 w-6 text-slate-600" aria-hidden="true" />
                          <span className="text-[11px] text-slate-500">预览渲染失败</span>
                        </div>
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center">
                          <Loader2
                            className={`h-5 w-5 text-sky-400/80 ${
                              status === 'loading' ? 'animate-spin' : 'opacity-40'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="text-[11px] text-slate-500">
                            {status === 'loading' ? '正在渲染预览…' : '等待生成…'}
                          </span>
                        </div>
                      )}

                      {/* Subtle drag handle indicator on hover */}
                      <span
                        aria-hidden="true"
                        className="absolute top-2 left-2 flex h-5 w-5 items-center justify-center rounded bg-[#10131a]/80 text-slate-400 opacity-0 transition-opacity group-hover:opacity-100"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                    </div>

                    {/* Clean unboxed card metadata */}
                    <div className="space-y-0.5 px-2.5 py-2">
                      <div className="flex items-baseline justify-between gap-1.5">
                        <span
                          className="truncate text-xs font-semibold text-slate-100"
                          title={model.name}
                        >
                          {model.name}
                        </span>
                        {placedCount > 0 && (
                          <span className="text-[10px] font-medium text-sky-400 tabular-nums whitespace-nowrap shrink-0">
                            场上 ×{placedCount}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-slate-500 tabular-nums">
                        {model.source === 'remote' ? '云服务器' : '内置演示'}
                        {typeof model.sizeBytes === 'number' && model.sizeBytes > 0
                          ? ` · ${formatFileSize(model.sizeBytes)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {/* Non-nested retry affordance if thumbnail failed */}
                  {status === 'error' && (
                    <button
                      type="button"
                      onClick={() => void handleRetrySingle(model)}
                      aria-label={`重新生成 ${model.name} 的缩略图`}
                      className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md border border-white/15 bg-[#14171f]/95 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-sky-400/50 hover:text-sky-300 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>重试</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-white/10 px-4 py-2.5 shrink-0">
        <span className="truncate text-[11px] text-slate-400">
          {isStageLoading
            ? '主舞台加载模型中…'
            : '拖动卡片到主舞台放置 · 点击不会影响棋盘模型'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[30px] rounded-md border border-white/10 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          完成
        </button>
      </div>
    </aside>
  );
}
