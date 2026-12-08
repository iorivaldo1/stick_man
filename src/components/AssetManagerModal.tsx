import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Box,
  Database,
  KeyRound,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearAllCachedGlbs,
  getCacheStats,
  type CacheStats,
} from '../assets/assetCache';
import {
  formatFileSize,
  getAdminToken,
  verifyAdminToken,
  type AnimationAsset,
  type AssetCategory,
  type ModelAsset,
} from '../assets/assetCatalog';

interface AssetManagerModalProps {
  open: boolean;
  models: ModelAsset[];
  animations: AnimationAsset[];
  activeModelName: string;
  activeAnimationName: string;
  onClose: () => void;
  onSelectModel: (index: number) => void;
  onSelectAnimation: (index: number) => void;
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

export default function AssetManagerModal({
  open,
  models,
  animations,
  activeModelName,
  activeAnimationName,
  onClose,
  onSelectModel,
  onSelectAnimation,
  onDeleteRemoteAsset,
}: AssetManagerModalProps) {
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
      return;
    }

    void refreshCacheStats();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deletingKey && !clearingCache) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, deletingKey, clearingCache, onClose, refreshCacheStats]);

  if (!open) return null;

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
      await clearAllCachedGlbs();
      await refreshCacheStats();
    } finally {
      setClearingCache(false);
    }
  };

  const renderSection = (
    title: string,
    type: AssetCategory,
    items: Array<ModelAsset | AnimationAsset>,
    activeName: string,
    onSelect: (index: number) => void,
    icon: 'model' | 'animation'
  ) => {
    return (
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-center gap-2">
            {icon === 'model' ? (
              <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            ) : (
              <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            )}
            <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
            <span className="text-xs text-slate-500 tabular-nums">{items.length} 项</span>
          </div>
          <span className="text-xs text-slate-500">云服务器 · 内置演示</span>
        </div>

        <div className="divide-y divide-white/[0.08] rounded-lg border border-white/10 bg-[#10131a]">
          {items.map((item, idx) => {
            const isActive = item.name === activeName;
            const key = `${type}:${item.name}`;
            const isConfirming =
              confirming?.type === type && confirming?.name === item.name;
            const isDeleting = deletingKey === key;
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
                  {isConfirming && confirming ? (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => void handleConfirmDelete(confirming)}
                        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md bg-red-500 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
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
                        className="min-h-[32px] rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      {!isActive && (
                        <button
                          type="button"
                          disabled={Boolean(deletingKey)}
                          onClick={() => onSelect(idx)}
                          className="min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          预览
                        </button>
                      )}
                      {isRemote ? (
                        <button
                          type="button"
                          disabled={Boolean(deletingKey)}
                          title={`从云服务器删除 ${item.name}`}
                          aria-label={`删除云端${title} ${item.name}`}
                          onClick={() => {
                            setErrorMessage(null);
                            setConfirming({ type, name: item.name, url: item.url });
                          }}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>删除</span>
                        </button>
                      ) : (
                        <span className="px-2 text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                          只读
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-manager-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div>
            <h2
              id="asset-manager-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              管理资产与本地缓存
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              预览与管理云服务器模型、内置演示资产及浏览器离线缓存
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

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {errorMessage && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {needsUnlock && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-[#0f1218] p-3">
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

          {renderSection('模型', 'models', models, activeModelName, onSelectModel, 'model')}

          {renderSection(
            '动作',
            'animations',
            animations,
            activeAnimationName,
            onSelectAnimation,
            'animation'
          )}
        </div>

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
