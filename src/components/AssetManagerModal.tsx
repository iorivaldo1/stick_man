import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Box,
  Database,
  FolderPlus,
  KeyRound,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  classifyAnimationByName,
  getCategoryLabel,
  getPresetCategoryLabel,
  hasManualCategoryOverride,
  resolveAnimationCategoryId,
  type AnimationCategoryDef,
  type AnimationCategoryStore,
} from '../assets/animationCategories';
import {
  clearAllCachedGlbs,
  getCacheStats,
  type CacheStats,
} from '../assets/assetCache';
import { clearAllCachedThumbnails } from '../assets/modelThumbnailCache';
import {
  formatFileSize,
  getAdminToken,
  verifyAdminToken,
  type AnimationAsset,
  type AssetCategory,
  type ModelAsset,
} from '../assets/assetCatalog';

export type ManagerTab = 'animations' | 'models';

interface AssetManagerModalProps {
  open: boolean;
  initialTab?: ManagerTab;
  models: ModelAsset[];
  animations: AnimationAsset[];
  categories: AnimationCategoryDef[];
  categoryCounts: Record<string, number>;
  categoryStore: AnimationCategoryStore;
  selectedCategoryId: string;
  activeModelName: string;
  activeAnimationName: string;
  onClose: () => void;
  onSelectModel: (index: number) => void;
  onSelectAnimation: (index: number) => void;
  onSelectCategory: (categoryId: string) => void;
  onCreateCategory: (label: string) => { error?: string };
  onDeleteCategory: (categoryId: string) => void;
  onSetAnimationCategory: (animName: string, categoryId: string | null) => void;
  onDeleteRemoteAsset: (
    type: AssetCategory,
    name: string,
    url: string
  ) => Promise<void>;
}

interface PendingConfirm {
  type: AssetCategory;
  name: string;
  url: string;
}

const RESET_TO_AUTO_VALUE = '__reset_auto__';

export default function AssetManagerModal({
  open,
  initialTab = 'animations',
  models,
  animations,
  categories,
  categoryCounts,
  categoryStore,
  selectedCategoryId,
  activeModelName,
  activeAnimationName,
  onClose,
  onSelectModel,
  onSelectAnimation,
  onSelectCategory,
  onCreateCategory,
  onDeleteCategory,
  onSetAnimationCategory,
  onDeleteRemoteAsset,
}: AssetManagerModalProps) {
  const [activeTab, setActiveTab] = useState<ManagerTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [verifyingToken, setVerifyingToken] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats>({
    totalBytes: 0,
    entryCount: 0,
    cachedKeys: new Set(),
  });
  const [clearingCache, setClearingCache] = useState(false);

  const refreshCacheStats = useCallback(async () => {
    const stats = await getCacheStats();
    setCacheStats(stats);
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirming(null);
      setDeletingKey(null);
      setErrorMessage(null);
      setNeedsUnlock(false);
      setTokenInput('');
      setSearchQuery('');
      setCreatingCategory(false);
      setNewCategoryName('');
      setCategoryError(null);
      return;
    }

    setActiveTab(initialTab);
    void refreshCacheStats();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deletingKey && !clearingCache) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, initialTab, deletingKey, clearingCache, onClose, refreshCacheStats]);

  const presetCategories = useMemo(
    () => categories.filter((c) => c.builtin),
    [categories]
  );
  const customCategories = useMemo(
    () => categories.filter((c) => !c.builtin),
    [categories]
  );

  const filteredAnimations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return animations
      .map((item, originalIndex) => ({
        item,
        originalIndex,
        categoryId: resolveAnimationCategoryId(item.name, categoryStore),
      }))
      .filter(({ item, categoryId }) => {
        if (selectedCategoryId !== 'all' && categoryId !== selectedCategoryId) {
          return false;
        }
        if (q && !item.name.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
  }, [animations, categoryStore, selectedCategoryId, searchQuery]);

  if (!open) return null;

  const activeCategoryLabel =
    selectedCategoryId === 'all'
      ? null
      : getCategoryLabel(selectedCategoryId, categories);

  const handleSubmitNewCategory = () => {
    const result = onCreateCategory(newCategoryName);
    if (result.error) {
      setCategoryError(result.error);
      return;
    }
    setNewCategoryName('');
    setCategoryError(null);
    setCreatingCategory(false);
  };

  const handleConfirmDelete = async (target: PendingConfirm) => {
    const key = `${target.type}:${target.name}`;
    setDeletingKey(key);
    setErrorMessage(null);
    try {
      await onDeleteRemoteAsset(target.type, target.name, target.url);
      setConfirming(null);
      setNeedsUnlock(false);
      await refreshCacheStats();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除失败，请重试';
      setErrorMessage(msg);
      if (!getAdminToken()) {
        setNeedsUnlock(true);
      }
    } finally {
      setDeletingKey(null);
    }
  };

  const handleVerifyInlineToken = async () => {
    setVerifyingToken(true);
    setErrorMessage(null);
    try {
      await verifyAdminToken(tokenInput);
      setTokenInput('');
      setNeedsUnlock(false);
      if (confirming) {
        await handleConfirmDelete(confirming);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '口令校验失败';
      setErrorMessage(msg);
    } finally {
      setVerifyingToken(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      await Promise.all([clearAllCachedGlbs(), clearAllCachedThumbnails()]);
      await refreshCacheStats();
    } finally {
      setClearingCache(false);
    }
  };

  const renderDeleteControls = (
    type: AssetCategory,
    typeLabel: string,
    item: ModelAsset | AnimationAsset,
    originalIndex: number,
    isActive: boolean,
    onSelect: (index: number) => void
  ) => {
    const key = `${type}:${item.name}`;
    const isConfirming = confirming?.type === type && confirming?.name === item.name;
    const isDeleting = deletingKey === key;
    const isRemote = item.source === 'remote';

    if (isConfirming && confirming) {
      return (
        <>
          <button
            type="button"
            disabled={Boolean(deletingKey)}
            onClick={() => void handleConfirmDelete(confirming)}
            className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md bg-red-500 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDeleting ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                <span>删除中</span>
              </>
            ) : (
              <span>确认删除</span>
            )}
          </button>
          <button
            type="button"
            disabled={Boolean(deletingKey)}
            onClick={() => {
              setConfirming(null);
              setNeedsUnlock(false);
            }}
            className="min-h-[30px] rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            取消
          </button>
        </>
      );
    }

    return (
      <>
        {!isActive && (
          <button
            type="button"
            disabled={Boolean(deletingKey)}
            onClick={() => onSelect(originalIndex)}
            className="min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            预览
          </button>
        )}
        {isRemote ? (
          <button
            type="button"
            disabled={Boolean(deletingKey)}
            title={`从云服务器删除 ${item.name}`}
            aria-label={`删除云端${typeLabel} ${item.name}`}
            onClick={() => {
              setErrorMessage(null);
              setConfirming({ type, name: item.name, url: item.url });
            }}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">删除</span>
          </button>
        ) : (
          <span className="px-2 text-[11px] text-slate-500 whitespace-nowrap shrink-0">
            只读
          </span>
        )}
      </>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-manager-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4 py-6"
    >
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div>
            <h2
              id="asset-manager-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              管理资产与动作分类
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              动作按名称自动归类，可手动调整分类或新建自定义分类（本地自动保存）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(deletingKey) || clearingCache}
            aria-label="关闭管理面板"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Primary segmented tab bar: Animations vs Models */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#10131a] px-5 py-2.5 shrink-0">
          <div role="tablist" aria-label="资产类型" className="flex items-center gap-1.5">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'animations'}
              onClick={() => setActiveTab('animations')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'animations'
                  ? 'bg-sky-400/15 text-sky-300'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              }`}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>动作 {animations.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'models'}
              onClick={() => setActiveTab('models')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'models'
                  ? 'bg-sky-400/15 text-sky-300'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              }`}
            >
              <Box className="h-3.5 w-3.5" aria-hidden="true" />
              <span>模型 {models.length}</span>
            </button>
          </div>

          {activeTab === 'animations' && (
            <button
              type="button"
              onClick={() => {
                setCreatingCategory((prev) => !prev);
                setCategoryError(null);
              }}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/40 hover:bg-sky-400/10 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>新建分类</span>
            </button>
          )}
        </div>

        {/* Modal body */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-5 py-4">
          {errorMessage && (
            <div className="mb-3 flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200 shrink-0">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {needsUnlock && (
            <div className="mb-3 space-y-2 rounded-lg border border-white/10 bg-[#0f1218] p-3 shrink-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <KeyRound className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                <span>验证管理员口令以继续删除云端文件</span>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={tokenInput}
                  disabled={verifyingToken}
                  onChange={(e) => setTokenInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleVerifyInlineToken();
                    }
                  }}
                  placeholder="输入 Spring Boot 的 GLB_STORAGE_TOKEN"
                  className="flex-1 min-w-0 rounded-lg border border-white/15 bg-[#14171f] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                />
                <button
                  type="button"
                  disabled={verifyingToken || !tokenInput.trim()}
                  onClick={() => void handleVerifyInlineToken()}
                  className="inline-flex min-h-[34px] items-center rounded-lg bg-sky-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {verifyingToken ? '验证中…' : '验证并删除'}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'animations' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              {/* Inline new custom category form */}
              {creatingCategory && (
                <div className="space-y-1.5 rounded-lg border border-sky-400/25 bg-[#10131a] p-3 shrink-0">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newCategoryName}
                      maxLength={16}
                      autoFocus
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        setCategoryError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSubmitNewCategory();
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setCreatingCategory(false);
                          setCategoryError(null);
                        }
                      }}
                      placeholder="输入自定义分类名称，例如 武器 / 过场 / 常用"
                      aria-label="新分类名称"
                      className="flex-1 min-w-0 rounded-lg border border-white/15 bg-[#14171f] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                    />
                    <button
                      type="button"
                      onClick={handleSubmitNewCategory}
                      className="min-h-[32px] rounded-lg bg-sky-400 px-3 py-1 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      创建
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingCategory(false);
                        setNewCategoryName('');
                        setCategoryError(null);
                      }}
                      className="min-h-[32px] rounded-lg border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                  {categoryError && <p className="text-xs text-red-300">{categoryError}</p>}
                </div>
              )}

              {/* Category filter tabs (presets + custom with delete button) */}
              <div
                role="tablist"
                aria-label="按分类筛选动作"
                className="flex flex-wrap items-center gap-1.5 shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedCategoryId === 'all'}
                  onClick={() => onSelectCategory('all')}
                  className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedCategoryId === 'all'
                      ? 'bg-sky-400/20 text-sky-300'
                      : 'bg-[#10131a] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                  }`}
                >
                  全部 {animations.length}
                </button>
                {categories.map((cat) => {
                  const count = categoryCounts[cat.id] ?? 0;
                  const active = selectedCategoryId === cat.id;
                  return (
                    <div
                      key={cat.id}
                      className={`inline-flex items-center rounded-md transition-colors ${
                        active
                          ? 'bg-sky-400/20 text-sky-300'
                          : 'bg-[#10131a] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => onSelectCategory(cat.id)}
                        className={`min-h-[30px] py-1 text-xs font-medium tabular-nums whitespace-nowrap cursor-pointer ${
                          cat.builtin ? 'px-2.5' : 'pl-2.5 pr-1.5'
                        }`}
                      >
                        {cat.label} {count}
                      </button>
                      {!cat.builtin && (
                        <button
                          type="button"
                          onClick={() => onDeleteCategory(cat.id)}
                          title={`删除自定义分类「${cat.label}」（其下动作将恢复自动归类）`}
                          aria-label={`删除自定义分类 ${cat.label}`}
                          className="mr-1 flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-red-500/20 hover:text-red-300 cursor-pointer"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Search bar */}
              <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#10131a] px-3 py-2 shrink-0">
                <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                <input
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
                    aria-label="清空搜索"
                    className="text-slate-500 transition-colors hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
                <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                  {filteredAnimations.length} 项
                </span>
              </div>

              {/* Scrollable animation rows */}
              <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-white/10 bg-[#10131a]">
                {filteredAnimations.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                    <p className="text-xs text-slate-400">
                      {searchQuery
                        ? `未找到包含「${searchQuery}」的动作`
                        : '当前分类下暂无动作，可在其他分类中将动作调整至此分类'}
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
                  <div className="divide-y divide-white/[0.07]">
                    {filteredAnimations.map(({ item, originalIndex, categoryId }) => {
                      const isActive = item.name === activeAnimationName;
                      const isRemote = item.source === 'remote';
                      const isCached = cacheStats.cachedKeys.has(item.url);
                      const isManual = hasManualCategoryOverride(item.name, categoryStore);
                      const autoLabel = getPresetCategoryLabel(
                        classifyAnimationByName(item.name)
                      );

                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:flex-nowrap"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span
                                className="truncate text-sm font-medium text-slate-100"
                                title={item.name}
                              >
                                {item.name}
                              </span>
                              {isActive && (
                                <span className="text-xs font-medium text-sky-400 whitespace-nowrap shrink-0">
                                  当前使用
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                              <span>{isRemote ? '云服务器' : '内置演示'}</span>
                              {typeof item.sizeBytes === 'number' && item.sizeBytes > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatFileSize(item.sizeBytes)}</span>
                                </>
                              )}
                              {isCached && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-400/90">已缓存</span>
                                </>
                              )}
                              {isManual && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-sky-400/80">手动分类</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <select
                              value={categoryId}
                              disabled={Boolean(deletingKey)}
                              aria-label={`设置动作 ${item.name} 的分类`}
                              onChange={(e) => {
                                const next = e.target.value;
                                if (next === RESET_TO_AUTO_VALUE) {
                                  onSetAnimationCategory(item.name, null);
                                } else {
                                  onSetAnimationCategory(item.name, next);
                                }
                              }}
                              className="h-[30px] max-w-[116px] rounded-md border border-white/10 bg-[#14171f] px-2 text-xs text-slate-200 transition-colors hover:border-white/20 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-45 cursor-pointer"
                            >
                              <optgroup label="预设分类">
                                {presetCategories.map((cat) => (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.label}
                                  </option>
                                ))}
                              </optgroup>
                              {customCategories.length > 0 && (
                                <optgroup label="自定义分类">
                                  {customCategories.map((cat) => (
                                    <option key={cat.id} value={cat.id}>
                                      {cat.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              {isManual && (
                                <option value={RESET_TO_AUTO_VALUE}>
                                  ↺ 恢复自动（{autoLabel}）
                                </option>
                              )}
                            </select>

                            {renderDeleteControls(
                              'animations',
                              '动作',
                              item,
                              originalIndex,
                              isActive,
                              onSelectAnimation
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Models tab */
            <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-white/10 bg-[#10131a]">
              <div className="divide-y divide-white/[0.08]">
                {models.map((item, idx) => {
                  const isActive = item.name === activeModelName;
                  const isRemote = item.source === 'remote';
                  const isCached = cacheStats.cachedKeys.has(item.url);

                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span
                            className="truncate text-sm font-medium text-slate-100"
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          {isActive && (
                            <span className="text-xs font-medium text-sky-400 whitespace-nowrap shrink-0">
                              当前使用
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                          <span>{isRemote ? '云服务器' : '内置演示'}</span>
                          {typeof item.sizeBytes === 'number' && item.sizeBytes > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatFileSize(item.sizeBytes)}</span>
                            </>
                          )}
                          {isCached && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-400/90">已缓存</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {renderDeleteControls(
                          'models',
                          '模型',
                          item,
                          idx,
                          isActive,
                          onSelectModel
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
            <Database className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <span>
              本地缓存 {formatFileSize(cacheStats.totalBytes)} ({cacheStats.entryCount} 项)
            </span>
            {cacheStats.entryCount > 0 && (
              <button
                type="button"
                disabled={clearingCache || Boolean(deletingKey)}
                onClick={() => void handleClearCache()}
                className="ml-1 text-xs font-medium text-sky-400 transition-colors hover:text-sky-300 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                {clearingCache ? '清理中…' : '清空缓存'}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(deletingKey) || clearingCache}
            className="min-h-[38px] rounded-lg border border-white/10 px-4 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
