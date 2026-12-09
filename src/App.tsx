import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createCustomCategory,
  deleteCustomCategory,
  getAllCategories,
  getCategoryLabel,
  loadAnimationCategoryStore,
  resolveAnimationCategoryId,
  saveAnimationCategoryStore,
  setAnimationCategoryOverride,
  type AnimationCategoryStore,
} from './assets/animationCategories';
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
import AssetManagerModal, { type ManagerTab } from './components/AssetManagerModal';
import CameraPanel, { type CameraParams } from './components/CameraPanel';
import ComboBuilderModal from './components/ComboBuilderModal';
import ControlDock, { type CategorizedAnimationItem } from './components/ControlDock';
import StageViewer, { type ComboPlaybackStatus } from './components/StageViewer';

export default function App() {
  const [models, setModels] = useState<ModelAsset[]>(MODEL_ASSETS);
  const [animations, setAnimations] = useState<AnimationAsset[]>(ANIMATION_ASSETS);
  const [modelIndex, setModelIndex] = useState(0);
  const [animationIndex, setAnimationIndex] = useState(0);
  const [replayTick, setReplayTick] = useState(0);
  const [resetCameraTick, setResetCameraTick] = useState(0);
  const [cameraParams, setCameraParams] = useState<CameraParams | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerInitialTab, setManagerInitialTab] = useState<ManagerTab>('animations');
  const [comboBuilderOpen, setComboBuilderOpen] = useState(false);
  const [comboPresets, setComboPresets] = useState<ComboPreset[]>(() => loadComboPresets());
  const [activeCombo, setActiveCombo] = useState<ActiveComboState | null>(null);
  const [comboStatus, setComboStatus] = useState<ComboPlaybackStatus | null>(null);

  const [categoryStore, setCategoryStore] = useState<AnimationCategoryStore>(() =>
    loadAnimationCategoryStore()
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');

  const [catalogLoading, setCatalogLoading] = useState(true);
  const hintTimerRef = useRef<number | null>(null);
  const activeModelNameRef = useRef(MODEL_ASSETS[0]?.name ?? '');
  const activeAnimNameRef = useRef(ANIMATION_ASSETS[0]?.name ?? '');

  const activeModel = models[modelIndex] ?? models[0] ?? MODEL_ASSETS[0];
  const activeAnimation = animations[animationIndex] ?? animations[0] ?? null;
  activeModelNameRef.current = activeModel?.name ?? '';
  activeAnimNameRef.current = activeAnimation?.name ?? '';

  const allCategories = useMemo(
    () => getAllCategories(categoryStore),
    [categoryStore]
  );

  const categorizedAnimations = useMemo<CategorizedAnimationItem[]>(
    () =>
      animations.map((asset, index) => ({
        asset,
        index,
        categoryId: resolveAnimationCategoryId(asset.name, categoryStore),
      })),
    [animations, categoryStore]
  );

  const categoryCounts = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const item of categorizedAnimations) {
      counts[item.categoryId] = (counts[item.categoryId] ?? 0) + 1;
    }
    return counts;
  }, [categorizedAnimations]);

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
          showHint('云服务器暂不可达，动作列表加载失败');
        }
      })
      .catch((err) => {
        console.warn('Could not fetch remote catalog, using built-in defaults:', err);
      })
      .finally(() => {
        if (!cancelled) {
          setCatalogLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, [applyRefreshedCatalog, showHint]);

  const resolvedComboAssets = useMemo(() => {
    if (!activeCombo) return null;
    const byName = new Map(animations.map((a) => [a.name, a]));
    const resolved = activeCombo.steps
      .map((s) => byName.get(s.animationName))
      .filter((a): a is AnimationAsset => Boolean(a));
    return resolved.length > 0 ? resolved : null;
  }, [activeCombo, animations]);

  const handleTogglePlay = useCallback(() => {
    if (activeCombo && comboStatus?.isFinished) {
      setIsPlaying(true);
      setReplayTick((prev) => prev + 1);
      return;
    }
    setIsPlaying((prev) => !prev);
  }, [activeCombo, comboStatus?.isFinished]);

  // Spacebar toggles Play / Pause when not typing or inside a modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || importOpen || managerOpen || comboBuilderOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [importOpen, managerOpen, comboBuilderOpen, handleTogglePlay]);

  const handleCycleModel = useCallback(() => {
    if (models.length <= 1) {
      showHint('当前仅有 1 个模型，可点击「添加资产」上传至云服务器');
      return;
    }
    setModelIndex((prev) => (prev + 1) % models.length);
  }, [models.length, showHint]);

  const handleSelectSingleAnimation = useCallback((idx: number) => {
    setActiveCombo(null);
    setComboStatus(null);
    setAnimationIndex(idx);
  }, []);

  const handleCycleAnimation = useCallback(() => {
    if (activeCombo) {
      setActiveCombo(null);
      setComboStatus(null);
      showHint('已退出组合模式，切换为单动作循环');
      return;
    }
    if (animations.length === 0) {
      showHint('云端暂无动作，可点击「添加资产」上传至云服务器');
      return;
    }

    const scoped =
      selectedCategoryId === 'all'
        ? categorizedAnimations
        : categorizedAnimations.filter((item) => item.categoryId === selectedCategoryId);

    if (scoped.length === 0) {
      const label = getCategoryLabel(selectedCategoryId, allCategories);
      showHint(`「${label}」分类下暂无动作，请切换其他分类或在管理中归类`);
      return;
    }

    if (scoped.length === 1) {
      const only = scoped[0];
      if (only.index === animationIndex) {
        setReplayTick((prev) => prev + 1);
        showHint(`当前分类仅有「${only.asset.name}」，已重播`);
      } else {
        setAnimationIndex(only.index);
      }
      return;
    }

    const currentPos = scoped.findIndex((item) => item.index === animationIndex);
    const nextItem = currentPos >= 0 ? scoped[(currentPos + 1) % scoped.length] : scoped[0];
    setAnimationIndex(nextItem.index);
  }, [
    activeCombo,
    animations.length,
    selectedCategoryId,
    categorizedAnimations,
    allCategories,
    animationIndex,
    showHint,
  ]);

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
      setIsPlaying(true);
      setReplayTick((prev) => prev + 1);
      showHint(`开始执行组合「${combo.name}」（${combo.steps.length} 个动作）`);
    },
    [showHint]
  );

  const handleExitCombo = useCallback(() => {
    setActiveCombo(null);
    setComboStatus(null);
    showHint('已退出组合动作模式');
  }, [showHint]);

  const handleCreateCategory = useCallback(
    (label: string): { error?: string } => {
      const result = createCustomCategory(categoryStore, label);
      if (result.error) {
        return { error: result.error };
      }
      setCategoryStore(result.store);
      saveAnimationCategoryStore(result.store);
      if (result.created) {
        showHint(`已新建分类「${result.created.label}」`);
      }
      return {};
    },
    [categoryStore, showHint]
  );

  const handleDeleteCategory = useCallback(
    (categoryId: string) => {
      const label = getCategoryLabel(categoryId, allCategories);
      const nextStore = deleteCustomCategory(categoryStore, categoryId);
      setCategoryStore(nextStore);
      saveAnimationCategoryStore(nextStore);
      if (selectedCategoryId === categoryId) {
        setSelectedCategoryId('all');
      }
      showHint(`已删除自定义分类「${label}」，相关动作已恢复自动归类`);
    },
    [allCategories, categoryStore, selectedCategoryId, showHint]
  );

  const handleSetAnimationCategory = useCallback(
    (animName: string, categoryId: string | null) => {
      setCategoryStore((prev) => {
        const nextStore = setAnimationCategoryOverride(prev, animName, categoryId);
        saveAnimationCategoryStore(nextStore);
        return nextStore;
      });
    },
    []
  );

  const handleOpenManager = useCallback((tab: ManagerTab = 'animations') => {
    setManagerInitialTab(tab);
    setManagerOpen(true);
  }, []);

  const handleSubmitCloudUpload = useCallback(
    async (
      payload: UploadedAssetsPayload,
      onProgress: (info: UploadProgressInfo) => void
    ) => {
      const response = await uploadSplitAssets(payload, onProgress);

      if (response.saved.animation && payload.animationCategoryId) {
        handleSetAnimationCategory(response.saved.animation, payload.animationCategoryId);
        if (
          selectedCategoryId !== 'all' &&
          selectedCategoryId !== payload.animationCategoryId
        ) {
          setSelectedCategoryId(payload.animationCategoryId);
        }
      } else if (response.saved.animation && selectedCategoryId !== 'all') {
        setSelectedCategoryId('all');
      }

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
    [applyRefreshedCatalog, handleSetAnimationCategory, selectedCategoryId, showHint]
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
        replayTick={replayTick}
        resetCameraTick={resetCameraTick}
        isPlaying={isPlaying}
        onLoadingChange={setIsLoading}
        onDownloadProgress={setDownloadProgress}
        onComboStatusChange={setComboStatus}
        onError={setErrorMessage}
        onCameraChange={setCameraParams}
      />

      <CameraPanel
        params={cameraParams}
        onResetCamera={() => setResetCameraTick((prev) => prev + 1)}
      />

      <ControlDock
        modelName={activeModel.name}
        modelIndex={modelIndex}
        modelCount={models.length}
        animationName={activeAnimation?.name ?? (catalogLoading ? '云端加载中…' : '暂无动作')}
        animationIndex={activeAnimation ? animationIndex : -1}
        animationCount={animations.length}
        categorizedAnimations={categorizedAnimations}
        categories={allCategories}
        categoryCounts={categoryCounts}
        selectedCategoryId={selectedCategoryId}
        isPlaying={isPlaying}
        isLoading={isLoading}
        downloadProgress={downloadProgress}
        notice={errorMessage ?? hintMessage}
        activeCombo={activeCombo}
        comboStatus={comboStatus}
        onTogglePlay={handleTogglePlay}
        onCycleModel={handleCycleModel}
        onCycleAnimation={handleCycleAnimation}
        onSelectCategory={setSelectedCategoryId}
        onSelectAnimation={handleSelectSingleAnimation}
        onOpenComboBuilder={() => setComboBuilderOpen(true)}
        onReplayCombo={() => {
          setIsPlaying(true);
          setReplayTick((prev) => prev + 1);
        }}
        onToggleComboLoop={() =>
          setActiveCombo((prev) => (prev ? { ...prev, loop: !prev.loop } : null))
        }
        onExitCombo={handleExitCombo}
        onOpenImport={() => setImportOpen(true)}
        onOpenManager={handleOpenManager}
      />

      <ComboBuilderModal
        open={comboBuilderOpen}
        categorizedAnimations={categorizedAnimations}
        categories={allCategories}
        categoryCounts={categoryCounts}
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
        categories={allCategories}
        onClose={() => setImportOpen(false)}
        onSubmitCloudUpload={handleSubmitCloudUpload}
      />

      <AssetManagerModal
        open={managerOpen}
        initialTab={managerInitialTab}
        models={models}
        animations={animations}
        categories={allCategories}
        categoryCounts={categoryCounts}
        categoryStore={categoryStore}
        selectedCategoryId={selectedCategoryId}
        activeModelName={activeModel.name}
        activeAnimationName={activeAnimation?.name ?? ''}
        onClose={() => setManagerOpen(false)}
        onSelectModel={(idx) => setModelIndex(idx)}
        onSelectAnimation={handleSelectSingleAnimation}
        onSelectCategory={setSelectedCategoryId}
        onCreateCategory={handleCreateCategory}
        onDeleteCategory={handleDeleteCategory}
        onSetAnimationCategory={handleSetAnimationCategory}
        onDeleteRemoteAsset={handleDeleteRemoteAsset}
      />
    </main>
  );
}
