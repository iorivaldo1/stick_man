import {
  ChevronDown,
  ChevronUp,
  CircleDot,
  Flame,
  Pause,
  Play,
  Sparkles,
  Square,
  Swords,
  User,
  Users,
  Wind,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  getClipsByCategory,
  type CombatCategoryId,
  type CombatClipId,
} from '../stickman2d/combatClips';
import type { BackdropMode, FighterColor } from '../stickman2d/renderStage2d';
import type { StageMode } from './StickmanStage2D';

export interface CombatDockProps {
  mode: StageMode;
  onModeChange: (mode: StageMode) => void;
  backdrop: BackdropMode;
  onBackdropChange: (backdrop: BackdropMode) => void;
  soloColor: FighterColor;
  onSoloColorChange: (color: FighterColor) => void;
  activeCategory: CombatCategoryId;
  onCategoryChange: (cat: CombatCategoryId) => void;
  activeClip: CombatClipId;
  onSelectClip: (clip: CombatClipId) => void;
  playing: boolean;
  onTogglePlay: () => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  showTrails: boolean;
  onToggleTrails: () => void;
  showJoints: boolean;
  onToggleJoints: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const CATEGORIES: readonly CombatCategoryId[] = ['kicks', 'punches', 'defense'];

export default function CombatDock({
  mode,
  onModeChange,
  backdrop,
  onBackdropChange,
  soloColor,
  onSoloColorChange,
  activeCategory,
  onCategoryChange,
  activeClip,
  onSelectClip,
  playing,
  onTogglePlay,
  speed,
  onSpeedChange,
  showTrails,
  onToggleTrails,
  showJoints,
  onToggleJoints,
  collapsed,
  onToggleCollapse,
}: CombatDockProps) {
  const clipsInCategory = getClipsByCategory(activeCategory);

  if (collapsed) {
    return (
      <div className="pointer-events-auto fixed bottom-5 left-1/2 z-20 -translate-x-1/2">
        <button
          type="button"
          data-testid="dock-expand-btn"
          onClick={onToggleCollapse}
          className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#10141f]/92 px-4 py-2 text-xs font-medium text-slate-100 shadow-lg transition-colors hover:border-amber-400/50 hover:bg-[#171c2b]"
        >
          <Swords className="h-3.5 w-3.5 text-amber-400" />
          <span>展开格斗动作控制</span>
          <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="2D 火柴人格斗动作控制栏"
      data-testid="combat-dock"
      className="pointer-events-auto fixed bottom-5 left-1/2 z-20 w-[min(95vw,820px)] -translate-x-1/2 rounded-2xl border border-white/12 bg-[#10141f]/92 px-4 py-3 text-slate-100 shadow-2xl"
    >
      {/* Row 1: Mode, Backdrop, Playback & Visual FX Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Solo / Duel Switch */}
          <div className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
            <button
              type="button"
              data-testid="mode-duel"
              aria-pressed={mode === 'duel'}
              onClick={() => onModeChange('duel')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode === 'duel'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>双人对打</span>
            </button>
            <button
              type="button"
              data-testid="mode-solo"
              aria-pressed={mode === 'solo'}
              onClick={() => onModeChange('solo')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode === 'solo'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              <span>单人展示</span>
            </button>
          </div>

          {/* Minimal / Starry Backdrop Switch */}
          <div className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
            <button
              type="button"
              data-testid="backdrop-minimal"
              aria-pressed={backdrop === 'minimal'}
              onClick={() => onBackdropChange('minimal')}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                backdrop === 'minimal'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Square className="h-3 w-3" />
              <span>简约舞台</span>
            </button>
            <button
              type="button"
              data-testid="backdrop-starry"
              aria-pressed={backdrop === 'starry'}
              onClick={() => onBackdropChange('starry')}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                backdrop === 'starry'
                  ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              <span>星空背景</span>
            </button>
          </div>

          {/* Solo Fighter Color Switch */}
          {mode === 'solo' && (
            <div className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
              <button
                type="button"
                data-testid="solo-color-white"
                aria-pressed={soloColor === 'white'}
                onClick={() => onSoloColorChange('white')}
                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  soloColor === 'white'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                白
              </button>
              <button
                type="button"
                data-testid="solo-color-black"
                aria-pressed={soloColor === 'black'}
                onClick={() => onSoloColorChange('black')}
                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  soloColor === 'black'
                    ? 'bg-slate-950 text-white ring-1 ring-white/30'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                黑
              </button>
            </div>
          )}
        </div>

        {/* Right Controls: Play/Pause, Trails, Joints, Collapse */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="btn-play-toggle"
            onClick={onTogglePlay}
            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-100 transition-colors hover:border-white/25 hover:bg-white/10"
            title="播放 / 暂停 (Space)"
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5 text-amber-300" />
            ) : (
              <Play className="h-3.5 w-3.5 text-emerald-300" />
            )}
            <span>{playing ? '暂停' : '播放'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-trails-toggle"
            aria-pressed={showTrails}
            onClick={onToggleTrails}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
              showTrails
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
            title="开启/关闭动作残影"
          >
            <Wind className="h-3.5 w-3.5" />
            <span>残影</span>
          </button>

          <button
            type="button"
            data-testid="btn-joints-toggle"
            aria-pressed={showJoints}
            onClick={onToggleJoints}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
              showJoints
                ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
            title="显示/隐藏 2D 关节点"
          >
            <CircleDot className="h-3.5 w-3.5" />
            <span>关节</span>
          </button>

          <button
            type="button"
            data-testid="dock-collapse-btn"
            onClick={onToggleCollapse}
            className="flex items-center justify-center rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
            aria-label="收起控制栏"
            title="收起控制栏 (H)"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Category Tabs + Auto Sparring Quick Trigger + Speed Slider */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {mode === 'duel' && (
            <button
              type="button"
              data-testid="clip-autoSparring"
              aria-pressed={activeClip === 'autoSparring'}
              onClick={() => onSelectClip('autoSparring')}
              className={`mr-1 flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                activeClip === 'autoSparring'
                  ? 'border-amber-400/75 bg-amber-500/25 text-amber-100'
                  : 'border-white/10 bg-white/5 text-slate-200 hover:border-amber-400/40 hover:bg-white/10'
              }`}
            >
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              <span>自动对招</span>
            </button>
          )}

          {CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                data-testid={`cat-${cat}`}
                onClick={() => onCategoryChange(cat)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-white/15 text-white'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span className="shrink-0 text-slate-400">倍速</span>
          <input
            type="range"
            data-testid="speed-slider"
            min={0.25}
            max={1.5}
            step={0.05}
            value={speed}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
            className="dock-slider h-1.5 w-24 cursor-pointer sm:w-28"
          />
          <span className="w-10 text-right font-mono tabular-nums text-amber-200">
            {speed.toFixed(2)}x
          </span>
        </label>
      </div>

      {/* Row 3: Combat Moves Strip for Active Category */}
      <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {clipsInCategory.map((clip) => {
          const isActive = activeClip === clip.id;
          return (
            <button
              key={clip.id}
              type="button"
              data-testid={`clip-${clip.id}`}
              aria-pressed={isActive}
              onClick={() => onSelectClip(clip.id)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'border-amber-400/75 bg-amber-500/25 text-white'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25 hover:bg-white/10 hover:text-white'
              }`}
            >
              {clip.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
