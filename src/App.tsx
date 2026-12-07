import { useCallback, useEffect, useState } from 'react';
import CombatDock from './components/CombatDock';
import StickmanStage2D, { type StageMode } from './components/StickmanStage2D';
import {
  COMBAT_CLIP_MAP,
  type CombatCategoryId,
  type CombatClipId,
} from './stickman2d/combatClips';
import type { BackdropMode, FighterColor } from './stickman2d/renderStage2d';

export default function App() {
  const [mode, setMode] = useState<StageMode>('duel');
  const [backdrop, setBackdrop] = useState<BackdropMode>('minimal');
  const [soloColor, setSoloColor] = useState<FighterColor>('white');
  const [activeCategory, setActiveCategory] = useState<CombatCategoryId>('kicks');
  const [activeClip, setActiveClip] = useState<CombatClipId>('autoSparring');
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1.0);
  const [showTrails, setShowTrails] = useState<boolean>(true);
  const [showJoints, setShowJoints] = useState<boolean>(false);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);

  const handleModeChange = useCallback(
    (nextMode: StageMode) => {
      setMode(nextMode);
      if (nextMode === 'solo' && activeClip === 'autoSparring') {
        setActiveClip('highKick');
        setActiveCategory('kicks');
      }
    },
    [activeClip]
  );

  const handleSelectClip = useCallback((clip: CombatClipId) => {
    setActiveClip(clip);
    setPlaying(true);
    if (clip !== 'autoSparring') {
      setActiveCategory(COMBAT_CLIP_MAP[clip].category);
    }
  }, []);

  // Keyboard shortcuts: Space (Play/Pause), H (Collapse Dock), B (Backdrop), M (Mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      } else if (e.key === 'b' || e.key === 'B') {
        setBackdrop((b) => (b === 'minimal' ? 'starry' : 'minimal'));
      } else if (e.key === 'm' || e.key === 'M') {
        setMode((prev) => {
          const next = prev === 'duel' ? 'solo' : 'duel';
          if (next === 'solo') {
            setActiveClip((c) => (c === 'autoSparring' ? 'highKick' : c));
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentClipLabel =
    activeClip === 'autoSparring'
      ? '双人自动对招'
      : COMBAT_CLIP_MAP[activeClip].label;

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#4a4e56] select-none">
      <StickmanStage2D
        mode={mode}
        backdrop={backdrop}
        soloColor={soloColor}
        activeClip={activeClip}
        playing={playing}
        speed={speed}
        showTrails={showTrails}
        showJoints={showJoints}
      />

      {/* Clean unboxed top-left viewport title */}
      <header className="pointer-events-none fixed top-5 left-6 z-10 flex flex-col gap-0.5">
        <h1 className="text-base font-semibold tracking-wide text-white/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.45)]">
          2D 格斗火柴人
        </h1>
        <p className="font-mono text-[11px] tracking-wider text-slate-200/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]">
          {mode === 'duel' ? '双人对打' : '单人展示'} · {currentClipLabel} · 60 FPS
        </p>
      </header>

      <CombatDock
        mode={mode}
        onModeChange={handleModeChange}
        backdrop={backdrop}
        onBackdropChange={setBackdrop}
        soloColor={soloColor}
        onSoloColorChange={setSoloColor}
        activeCategory={activeCategory}
        onCategoryChange={setActiveCategory}
        activeClip={activeClip}
        onSelectClip={handleSelectClip}
        playing={playing}
        onTogglePlay={() => setPlaying((p) => !p)}
        speed={speed}
        onSpeedChange={setSpeed}
        showTrails={showTrails}
        onToggleTrails={() => setShowTrails((t) => !t)}
        showJoints={showJoints}
        onToggleJoints={() => setShowJoints((j) => !j)}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((c) => !c)}
      />
    </main>
  );
}
