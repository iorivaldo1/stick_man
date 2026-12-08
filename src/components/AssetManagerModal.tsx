import { useEffect, useState } from 'react';
import { Activity, AlertCircle, Box, Loader2, Trash2, X } from 'lucide-react';
import type {
  AnimationAsset,
  AssetCategory,
  ModelAsset,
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
  onDeleteAsset: (type: AssetCategory, name: string) => Promise<void>;
}

interface PendingConfirm {
  type: AssetCategory;
  name: string;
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
  onDeleteAsset,
}: AssetManagerModalProps) {
  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirming(null);
      setDeletingKey(null);
      setErrorMessage(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deletingKey) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, deletingKey, onClose]);

  if (!open) return null;

  const handleConfirmDelete = async (type: AssetCategory, name: string) => {
    const key = `${type}:${name}`;
    setDeletingKey(key);
    setErrorMessage(null);
    try {
      await onDeleteAsset(type, name);
      setConfirming(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '删除失败，请重试';
      setErrorMessage(msg);
    } finally {
      setDeletingKey(null);
    }
  };

  const renderSection = (
    title: string,
    pathHint: string,
    type: AssetCategory,
    items: Array<{ id: string; name: string }>,
    activeName: string,
    onSelect: (index: number) => void,
    icon: 'model' | 'animation'
  ) => {
    const isLastItem = items.length <= 1;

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
          <span className="text-xs text-slate-500">{pathHint}</span>
        </div>

        <div className="divide-y divide-white/[0.08] rounded-lg border border-white/10 bg-[#10131a]">
          {items.map((item, idx) => {
            const isActive = item.name === activeName;
            const key = `${type}:${item.name}`;
            const isConfirming =
              confirming?.type === type && confirming?.name === item.name;
            const isDeleting = deletingKey === key;

            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex items-baseline gap-2.5">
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

                <div className="flex items-center gap-1.5 shrink-0">
                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(deletingKey)}
                        onClick={() => handleConfirmDelete(type, item.name)}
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
                        onClick={() => setConfirming(null)}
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
                      <button
                        type="button"
                        disabled={isLastItem || Boolean(deletingKey)}
                        title={isLastItem ? '每个分类至少保留 1 项资产' : `删除 ${item.name}`}
                        aria-label={`删除${title} ${item.name}`}
                        onClick={() => {
                          setErrorMessage(null);
                          setConfirming({ type, name: item.name });
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-red-500/15 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>删除</span>
                      </button>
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
      <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div>
            <h2
              id="asset-manager-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              管理项目资产
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              预览或删除已保存到项目目录的模型与动作文件
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(deletingKey)}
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

          {renderSection(
            '模型',
            '/public/models',
            'models',
            models,
            activeModelName,
            onSelectModel,
            'model'
          )}

          {renderSection(
            '动作',
            '/public/animations',
            'animations',
            animations,
            activeAnimationName,
            onSelectAnimation,
            'animation'
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-5 py-3 shrink-0">
          <span className="text-xs text-slate-500">每类至少保留 1 项资产</span>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(deletingKey)}
            className="min-h-[38px] rounded-lg border border-white/10 px-4 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
