import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  Copy,
  ListOrdered,
  Play,
  Plus,
  Repeat,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  getCategoryLabel,
  type AnimationCategoryDef,
} from '../assets/animationCategories';
import {
  createStepId,
  type ActiveComboState,
  type ComboPreset,
  type ComboStep,
} from '../assets/comboPresets';
import type { CategorizedAnimationItem } from './ModelActionPopover';

interface ComboBuilderModalProps {
  open: boolean;
  categorizedAnimations: CategorizedAnimationItem[];
  categories: AnimationCategoryDef[];
  categoryCounts: Record<string, number>;
  presets: ComboPreset[];
  activeCombo: ActiveComboState | null;
  onClose: () => void;
  onSavePreset: (preset: { id?: string; name: string; steps: ComboStep[]; loop: boolean }) => void;
  onDeletePreset: (id: string) => void;
  onExecuteCombo: (combo: ActiveComboState) => void;
}

export default function ComboBuilderModal({
  open,
  categorizedAnimations,
  categories,
  categoryCounts,
  presets,
  activeCombo,
  onClose,
  onSavePreset,
  onDeletePreset,
  onExecuteCombo,
}: ComboBuilderModalProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [comboName, setComboName] = useState('自定义组合');
  const [editingPresetId, setEditingPresetId] = useState<string | undefined>(undefined);
  const [steps, setSteps] = useState<ComboStep[]>([]);
  const [loop, setLoop] = useState(true);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      setSelectedCategoryId('all');
      setSavedNotice(null);
      return;
    }

    if (activeCombo) {
      setComboName(activeCombo.name);
      setSteps(activeCombo.steps.map((s) => ({ ...s })));
      setLoop(activeCombo.loop);
      setEditingPresetId(undefined);
    } else {
      setComboName('自定义组合');
      setSteps([]);
      setLoop(true);
      setEditingPresetId(undefined);
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, activeCombo, onClose]);

  const availableNameSet = useMemo(
    () => new Set(categorizedAnimations.map((item) => item.asset.name)),
    [categorizedAnimations]
  );

  const stepCountByName = useMemo(() => {
    const counts = new Map<string, number>();
    for (const step of steps) {
      counts.set(step.animationName, (counts.get(step.animationName) || 0) + 1);
    }
    return counts;
  }, [steps]);

  const filteredAnimations = useMemo(() => {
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

  const validSteps = useMemo(
    () => steps.filter((s) => availableNameSet.has(s.animationName)),
    [steps, availableNameSet]
  );

  if (!open) return null;

  const handleAddAnimation = (animationName: string) => {
    setSteps((prev) => [...prev, { id: createStepId(), animationName }]);
    setSavedNotice(null);
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleDuplicateStep = (index: number) => {
    const item = steps[index];
    if (!item) return;
    setSteps((prev) => [
      ...prev.slice(0, index + 1),
      { id: createStepId(), animationName: item.animationName },
      ...prev.slice(index + 1),
    ]);
  };

  const handleRemoveStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id));
  };

  const handleLoadPreset = (preset: ComboPreset) => {
    setEditingPresetId(preset.id);
    setComboName(preset.name);
    setSteps(preset.steps.map((s) => ({ id: createStepId(), animationName: s.animationName })));
    setLoop(preset.loop);
    setSavedNotice(null);
  };

  const handleSaveCurrentPreset = () => {
    if (validSteps.length === 0) return;
    const trimmed = comboName.trim() || '未命名组合';
    onSavePreset({
      id: editingPresetId,
      name: trimmed,
      steps: validSteps,
      loop,
    });
    setComboName(trimmed);
    setSavedNotice(`已保存预设「${trimmed}」`);
  };

  const handleExecute = () => {
    if (validSteps.length === 0) return;
    onExecuteCombo({
      name: comboName.trim() || '自定义组合',
      steps: validSteps,
      loop,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="combo-builder-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4 py-6"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div>
            <h2
              id="combo-builder-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              编排动作组合
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              从左侧按分类或搜索挑选动作加入右侧队列，模型将按顺序平滑融合连续执行
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭组合编排弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body: 2-column layout on desktop */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-white/10 overflow-hidden md:grid-cols-2 md:divide-x md:divide-y-0">
          {/* Left: Animation Library */}
          <div className="flex min-h-0 flex-col p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-100">动作库</h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {filteredAnimations.length}/{categorizedAnimations.length}
                </span>
              </div>
            </div>

            {/* Category filter strip */}
            <div
              role="tablist"
              aria-label="按分类筛选动作库"
              className="mb-2.5 flex items-center gap-1 overflow-x-auto pb-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedCategoryId === 'all'}
                onClick={() => setSelectedCategoryId('all')}
                className={`min-h-[28px] rounded-md px-2 py-1 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategoryId === 'all'
                    ? 'bg-sky-400/20 text-sky-300'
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
                    className={`min-h-[28px] rounded-md px-2 py-1 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

            {/* Search input */}
            <div className="relative mb-3">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索动作名称，例如 Punch、Dance、街舞…"
                className="w-full rounded-lg border border-white/15 bg-[#0f1218] py-2 pr-8 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="清空搜索"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="min-h-[200px] flex-1 divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/10 bg-[#10131a]">
              {filteredAnimations.length === 0 ? (
                <div className="flex h-32 items-center justify-center text-xs text-slate-500">
                  未找到匹配的动作
                </div>
              ) : (
                filteredAnimations.map((item) => {
                  const anim = item.asset;
                  const count = stepCountByName.get(anim.name) || 0;
                  const catLabel = getCategoryLabel(item.categoryId, categories);
                  return (
                    <div
                      key={anim.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="truncate text-xs font-medium text-slate-100"
                            title={anim.name}
                          >
                            {anim.name}
                          </span>
                          {count > 0 && (
                            <span className="rounded bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 tabular-nums shrink-0">
                              ×{count}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {catLabel} · {anim.source === 'remote' ? '云服务器' : '内置演示'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddAnimation(anim.name)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-white/10 bg-[#171c26] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/40 hover:bg-sky-400/15 hover:text-sky-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>添加</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Queue & Presets */}
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
            {/* Saved presets strip */}
            {presets.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Bookmark className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                  <span>已保存组合预设</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((preset) => (
                    <div
                      key={preset.id}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
                        editingPresetId === preset.id
                          ? 'border-sky-400/60 bg-sky-400/10 text-sky-200'
                          : 'border-white/10 bg-[#10131a] text-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadPreset(preset)}
                        className="font-medium hover:text-white cursor-pointer"
                        title={`载入 ${preset.name} (${preset.steps.length} 个动作)`}
                      >
                        {preset.name}
                        <span className="ml-1 text-[10px] text-slate-500 tabular-nums">
                          ({preset.steps.length})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onExecuteCombo({
                            name: preset.name,
                            steps: preset.steps,
                            loop: preset.loop,
                          });
                          onClose();
                        }}
                        aria-label={`直接执行 ${preset.name}`}
                        title="直接执行"
                        className="rounded p-0.5 text-sky-400 hover:bg-sky-400/20 cursor-pointer"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingPresetId === preset.id) {
                            setEditingPresetId(undefined);
                          }
                          onDeletePreset(preset.id);
                        }}
                        aria-label={`删除预设 ${preset.name}`}
                        title="删除预设"
                        className="rounded p-0.5 text-slate-500 hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Combo name + Save */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={comboName}
                onChange={(e) => {
                  setComboName(e.target.value);
                  setSavedNotice(null);
                }}
                placeholder="输入组合名称，例如 连招一套"
                aria-label="组合名称"
                className="flex-1 min-w-0 rounded-lg border border-white/15 bg-[#0f1218] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
              />
              <button
                type="button"
                disabled={validSteps.length === 0}
                onClick={handleSaveCurrentPreset}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#1b202c] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#252c3b] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>保存预设</span>
              </button>
            </div>

            {savedNotice && (
              <p className="text-[11px] text-emerald-300">{savedNotice}</p>
            )}

            {/* Queue header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ListOrdered className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-100">执行队列</h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {steps.length} 个动作
                </span>
              </div>
              {steps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSteps([])}
                  className="text-xs text-slate-400 transition-colors hover:text-red-300 cursor-pointer"
                >
                  清空队列
                </button>
              )}
            </div>

            {/* Queue list */}
            <div className="min-h-[180px] flex-1 divide-y divide-white/[0.06] overflow-y-auto rounded-lg border border-white/10 bg-[#10131a]">
              {steps.length === 0 ? (
                <div className="flex h-full min-h-[180px] flex-col items-center justify-center px-4 text-center">
                  <p className="text-xs font-medium text-slate-400">尚未添加任何动作</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    请在左侧动作库点击「添加」，支持按顺序重复添加同一动作
                  </p>
                </div>
              ) : (
                steps.map((step, idx) => {
                  const isMissing = !availableNameSet.has(step.animationName);
                  return (
                    <div
                      key={step.id}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="w-5 text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={`truncate text-xs font-medium ${
                            isMissing ? 'text-red-300 line-through' : 'text-slate-100'
                          }`}
                          title={step.animationName}
                        >
                          {step.animationName}
                        </span>
                        {isMissing && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] text-red-400 shrink-0"
                            title="该动作已从目录中删除"
                          >
                            <AlertCircle className="h-3 w-3" aria-hidden="true" />
                            <span>已失效</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveStep(idx, -1)}
                          aria-label="上移"
                          title="上移"
                          className="rounded p-1 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === steps.length - 1}
                          onClick={() => handleMoveStep(idx, 1)}
                          aria-label="下移"
                          title="下移"
                          className="rounded p-1 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateStep(idx)}
                          aria-label="复制一份"
                          title="复制一份"
                          className="rounded p-1 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveStep(step.id)}
                          aria-label="移除"
                          title="移除"
                          className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Loop toggle */}
            <label className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#10131a] px-3 py-2.5 cursor-pointer">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-200">
                <Repeat className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                <span>循环播放整套组合</span>
              </span>
              <input
                type="checkbox"
                checked={loop}
                onChange={(e) => setLoop(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-slate-900 text-sky-400 focus:ring-sky-400/70"
              />
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-5 py-3.5 shrink-0">
          <span className="text-xs text-slate-400 tabular-nums">
            {validSteps.length > 0
              ? `已就绪 ${validSteps.length} 个动作 · ${loop ? '循环执行' : '单次执行'}`
              : '请至少添加 1 个有效动作'}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-white/10 px-4 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={validSteps.length === 0}
              onClick={handleExecute}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-sky-400 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 active:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>执行组合动作</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
