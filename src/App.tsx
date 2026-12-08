import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteCachedGlb } from './assets/assetCache';
import {
  ANIMATION_ASSETS,
  MODEL_ASSETS,
  deleteProjectAsset,
  fetchAssetCatalog,
  registerDriveAsset,
  uploadSplitAssets,
  type AnimationAsset,
  type AssetCategory,
  type AssetSource,
  type DownloadProgressInfo,
  type ModelAsset,
  type UploadProgressInfo,
} from './assets/assetCatalog';
import AssetImportModal, {
  type RegisterDrivePayload,
  type UploadedAssetsPayload,
} from './components/AssetImportModal';
import AssetManagerModal from './components/AssetManagerModal';
import ControlDock from './components/ControlDock';
import StageViewer from './components/StageViewer';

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

  // Sync live project catalog (local + registered Google Drive links) on initial load
  useEffect(() => {
    let cancelled = false;
    fetchAssetCatalog()
      .then((catalog) => {
        if (cancelled) return;
        applyRefreshedCatalog(catalog.models, catalog.animations, { preserveCurrentUrl: true });
      })
      .catch((err) => {
        console.warn('Could not fetch live asset catalog, using defaults:', err);
      });

    return () => {
      cancelled = true;
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, [applyRefreshedCatalog]);

  const handleCycleModel = useCallback(() => {
    if (models.length <= 1) {
      showHint('当前仅有 1 个模型，可点击「添加资产」上传或挂载 Google 网盘模型');
      return;
    }
    setModelIndex((prev) => (prev + 1) % models.length);
  }, [models.length, showHint]);

  const handleCycleAnimation = useCallback(() => {
    if (animations.length <= 1) {
      setReplayTick((prev) => prev + 1);
      showHint(`当前仅有「${activeAnimation.name}」动作，已重播；可点击「添加资产」导入新动作`);
      return;
    }
    setAnimationIndex((prev) => (prev + 1) % animations.length);
  }, [animations.length, activeAnimation.name, showHint]);

  const handleSubmitLocalUpload = useCallback(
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
      showHint(`已分片保存并切换：${parts.join('、')}`);
    },
    [applyRefreshedCatalog, showHint]
  );

  const handleSubmitDriveRegister = useCallback(
    async (payload: RegisterDrivePayload) => {
      const response = await registerDriveAsset(payload);
      const isModel = response.registered.category === 'models';
      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, {
        preserveCurrentUrl: false,
        selectModelName: isModel ? response.registered.name : undefined,
        selectAnimationName: !isModel ? response.registered.name : undefined,
      });

      const label = isModel ? '模型' : '动作';
      showHint(`已挂载 Google 网盘${label}「${response.registered.name}」，正在分片加载预览`);
    },
    [applyRefreshedCatalog, showHint]
  );

  const handleDeleteAsset = useCallback(
    async (type: AssetCategory, name: string, source?: AssetSource, url?: string) => {
      const response = await deleteProjectAsset(type, name, source);
      if (url) {
        await deleteCachedGlb(url);
      }
      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, {
        preserveCurrentUrl: true,
      });
      const label = type === 'models' ? '模型' : '动作';
      const action = source === 'gdrive' ? '移除网盘链接' : '删除';
      showHint(`已${action}${label}「${name}」`);
    },
    [applyRefreshedCatalog, showHint]
  );

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#1e222b]">
      <StageViewer
        modelAsset={activeModel}
        animationAsset={activeAnimation}
        replayTick={replayTick}
        onLoadingChange={setIsLoading}
        onDownloadProgress={setDownloadProgress}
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
        onCycleModel={handleCycleModel}
        onCycleAnimation={handleCycleAnimation}
        onOpenImport={() => setImportOpen(true)}
        onOpenManager={() => setManagerOpen(true)}
      />

      <AssetImportModal
        open={importOpen}
        existingModelNames={models.map((m) => m.name)}
        existingAnimationNames={animations.map((a) => a.name)}
        onClose={() => setImportOpen(false)}
        onSubmitLocalUpload={handleSubmitLocalUpload}
        onSubmitDriveRegister={handleSubmitDriveRegister}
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
        onDeleteAsset={handleDeleteAsset}
      />
    </main>
  );
}
