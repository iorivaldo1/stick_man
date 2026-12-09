import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deleteCachedGlb } from './assets/assetCache';
import {
  ANIMATION_ASSETS,
  MODEL_ASSETS,
  deleteRemoteAsset,
  fetchAssetCatalog,
  uploadSplitAssets,
  type AnimationAsset,
  type AssetCategory,
  type DownloadProgressInfo,
  type ModelAsset,
  type UploadProgressInfo,
} from './assets/assetCatalog';
import {
  deleteComboPreset,
  loadComboPresets,
  upsertComboPreset,
  type ActiveComboState,
  type ComboPreset,
  type ComboStep,
} from './assets/comboPresets';
import AssetImportModal, {
  type UploadedAssetsPayload,
} from './components/AssetImportModal';
import AssetManagerModal from './components/AssetManagerModal';
import ComboBuilderModal from './components/ComboBuilderModal';
import ControlDock from './components/ControlDock';
import StageViewer, { type ComboPlaybackStatus } from './components/StageViewer';

export default function App() {
  const [models, setModels] = useState<ModelAsset[]>(MODEL_ASSETS);
  const [animations, setAnimations] = useState<AnimationAsset[]>(ANIMATION_ASSETS);
  const [modelIndex, setModelIndex] = useState(0);
  const [animationIndex, setAnimationIndex] = useState(0);
  const [replayTick, setReplayTick] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [comboBuilderOpen, setComboBuilderOpen] = useState(false);
  const [comboPresets, setComboPresets] = useState<ComboPreset[]>(() => loadComboPresets());
  const [activeCombo, setActiveCombo] = useState<ActiveComboState | null>(null);
  const [comboPaused, setComboPaused] = useState(false);
  const [comboStatus, setComboStatus] = useState<ComboPlaybackStatus | null>(null);

  const hintTimerRef = useRef<number | null>(null);
  const activeModelNameRef = useRef(MODEL_ASSETS[0].name);
  const activeAnimNameRef = useRef(ANIMATION_ASSETS[0].name);

  const activeModel = models[modelIndex] ?? models[0];
  const activeAnimation = animations[animationIndex] ?? animations[0];
  activeModelNameRef.current = activeModel.name;
  activeAnimNameRef.current = activeAnimation.name;

  const showHint = useCallback((message: string) => {
    setHintMessage(message);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      setHintMessage(null);
      hintTimerRef.current = null;
    }, 3500);
  }, []);

  const applyRefreshedCatalog = useCallback(
    (
      nextModels: ModelAsset[],
      nextAnimations: AnimationAsset[],
      options?: {
        preserveCurrentUrl?: boolean;
        selectModelName?: string;
        selectAnimationName?: string;
      }
    ) => {
      const preserveCurrentUrl = options?.preserveCurrentUrl ?? true;
      const targetModelName = options?.selectModelName ?? activeModelNameRef.current;
      const targetAnimName = options?.selectAnimationName ?? activeAnimNameRef.current;

      setModels((prevModels) => {
        const prevActive = prevModels.find((m) => m.name === activeModelNameRef.current);
        const merged = nextModels.map((item) =>
          preserveCurrentUrl && prevActive && item.name === prevActive.name
            ? { ...item, url: prevActive.url }
            : item
        );
        const nextIdx = merged.findIndex((m) => m.name === targetModelName);
        setModelIndex(nextIdx >= 0 ? nextIdx : 0);
        return merged;
      });

      setAnimations((prevAnims) => {
        const prevActive = prevAnims.find((a) => a.name === activeAnimNameRef.current);
        const merged = nextAnimations.map((item) =>
          preserveCurrentUrl && prevActive && item.name === prevActive.name
            ? { ...item, url: prevActive.url }
            : item
        );
        const nextIdx = merged.findIndex((a) => a.name === targetAnimName);
        setAnimationIndex(nextIdx >= 0 ? nextIdx : 0);
        return merged;
      });
    },
    []
  );

  // Merge built-in demo assets with Spring Boot cloud server catalog on load
  useEffect(() => {
    let cancelled = false;
    fetchAssetCatalog()
      .then((catalog) => {
        if (cancelled) return;
        applyRefreshedCatalog(catalog.models, catalog.animations, { preserveCurrentUrl: true });
        if (catalog.remoteError) {
          showHint(`云服务器暂不可达，已加载内置演示资产`);
        }
      })
      .catch((err) => {
        console.warn('Could not fetch remote catalog, using built-in defaults:', err);
      });

    return () => {
      cancelled = true;
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, [applyRefreshedCatalog, showHint]);

  const handleCycleModel = useCallback(() => {
    if (models.length <= 1) {
      showHint('当前仅有 1 个模型，可点击「添加资产」上传至云服务器');
      return;
    }
    setModelIndex((prev) => (prev + 1) % models.length);
  }, [models.length, showHint]);

  const resolvedComboAssets = useMemo(() => {
    if (!activeCombo) return null;
    const byName = new Map(animations.map((a) => [a.name, a]));
    const resolved = activeCombo.steps
      .map((s) => byName.get(s.animationName))
      .filter((a): a is AnimationAsset => Boolean(a));
    return resolved.length > 0 ? resolved : null;
  }, [activeCombo, animations]);

  const handleCycleAnimation = useCallback(() => {
    if (activeCombo) {
      setActiveCombo(null);
      setComboPaused(false);
      setComboStatus(null);
      showHint('已退出组合模式，切换为单动作循环');
      return;
    }
    if (animations.length <= 1) {
      setReplayTick((prev) => prev + 1);
      showHint(`当前仅有「${activeAnimation.name}」动作，已重播；可点击「添加资产」上传新动作`);
      return;
    }
    setAnimationIndex((prev) => (prev + 1) % animations.length);
  }, [activeCombo, animations.length, activeAnimation.name, showHint]);

  const handleSaveComboPreset = useCallback(
    (preset: { id?: string; name: string; steps: ComboStep[]; loop: boolean }) => {
      setComboPresets((prev) => upsertComboPreset(prev, preset));
    },
    []
  );

  const handleDeleteComboPreset = useCallback((id: string) => {
    setComboPresets((prev) => deleteComboPreset(prev, id));
  }, []);

  const handleExecuteCombo = useCallback(
    (combo: ActiveComboState) => {
      setActiveCombo(combo);
      setComboPaused(false);
      setReplayTick((prev) => prev + 1);
      showHint(`开始执行组合「${combo.name}」（${combo.steps.length} 个动作）`);
    },
    [showHint]
  );

  const handleExitCombo = useCallback(() => {
    setActiveCombo(null);
    setComboPaused(false);
    setComboStatus(null);
    showHint('已退出组合动作模式');
  }, [showHint]);

  const handleSubmitCloudUpload = useCallback(
    async (
      payload: UploadedAssetsPayload,
      onProgress: (info: UploadProgressInfo) => void
    ) => {
      const response = await uploadSplitAssets(payload, onProgress);
      const savedCurrentModel =
        Boolean(response.saved.model) && response.saved.model === activeModelNameRef.current;
      const savedCurrentAnim =
        Boolean(response.saved.animation) &&
        response.saved.animation === activeAnimNameRef.current;

      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, {
        preserveCurrentUrl: !savedCurrentModel && !savedCurrentAnim,
        selectModelName: response.saved.model,
        selectAnimationName: response.saved.animation,
      });

      const parts: string[] = [];
      if (response.saved.model) parts.push(`模型 ${response.saved.model}`);
      if (response.saved.animation) parts.push(`动作 ${response.saved.animation}`);
      showHint(`已上传至云服务器并切换：${parts.join('、')}`);
    },
    [applyRefreshedCatalog, showHint]
  );

  const handleDeleteRemoteAsset = useCallback(
    async (type: AssetCategory, name: string, url: string) => {
      const response = await deleteRemoteAsset(type, name);
      await deleteCachedGlb(url);
      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, {
        preserveCurrentUrl: true,
      });
      const label = type === 'models' ? '模型' : '动作';
      showHint(`已从云服务器删除${label}「${name}」`);
    },
    [applyRefreshedCatalog, showHint]
  );

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#1e222b]">
      <StageViewer
        modelAsset={activeModel}
        animationAsset={activeAnimation}
        comboAssets={resolvedComboAssets}
        comboLoop={activeCombo?.loop ?? true}
        comboPaused={comboPaused}
        replayTick={replayTick}
        onLoadingChange={setIsLoading}
        onDownloadProgress={setDownloadProgress}
        onComboStatusChange={setComboStatus}
        onError={setErrorMessage}
      />

      <ControlDock
        modelName={activeModel.name}
        modelIndex={modelIndex}
        modelCount={models.length}
        animationName={activeAnimation.name}
        animationIndex={animationIndex}
        animationCount={animations.length}
        isLoading={isLoading}
        downloadProgress={downloadProgress}
        notice={errorMessage ?? hintMessage}
        activeCombo={activeCombo}
        comboStatus={comboStatus}
        comboPaused={comboPaused}
        onCycleModel={handleCycleModel}
        onCycleAnimation={handleCycleAnimation}
        onOpenComboBuilder={() => setComboBuilderOpen(true)}
        onToggleComboPause={() => setComboPaused((p) => !p)}
        onReplayCombo={() => {
          setComboPaused(false);
          setReplayTick((t) => t + 1);
        }}
        onToggleComboLoop={() =>
          setActiveCombo((prev) => (prev ? { ...prev, loop: !prev.loop } : null))
        }
        onExitCombo={handleExitCombo}
        onOpenImport={() => setImportOpen(true)}
        onOpenManager={() => setManagerOpen(true)}
      />

      <ComboBuilderModal
        open={comboBuilderOpen}
        animations={animations}
        presets={comboPresets}
        activeCombo={activeCombo}
        onClose={() => setComboBuilderOpen(false)}
        onSavePreset={handleSaveComboPreset}
        onDeletePreset={handleDeleteComboPreset}
        onExecuteCombo={handleExecuteCombo}
      />

      <AssetImportModal
        open={importOpen}
        existingModelNames={models.map((m) => m.name)}
        existingAnimationNames={animations.map((a) => a.name)}
        onClose={() => setImportOpen(false)}
        onSubmitCloudUpload={handleSubmitCloudUpload}
      />

      <AssetManagerModal
        open={managerOpen}
        models={models}
        animations={animations}
        activeModelName={activeModel.name}
        activeAnimationName={activeAnimation.name}
        onClose={() => setManagerOpen(false)}
        onSelectModel={(idx) => setModelIndex(idx)}
        onSelectAnimation={(idx) => setAnimationIndex(idx)}
        onDeleteRemoteAsset={handleDeleteRemoteAsset}
      />
    </main>
  );
}
