import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ANIMATION_ASSETS,
  MODEL_ASSETS,
  deleteProjectAsset,
  fetchAssetCatalog,
  uploadSplitAssets,
  type AnimationAsset,
  type AssetCategory,
  type ModelAsset,
} from './assets/assetCatalog';
import AssetManagerModal from './components/AssetManagerModal';
import ControlDock from './components/ControlDock';
import FbxUploadModal, { type UploadedAssetsPayload } from './components/FbxUploadModal';
import StageViewer from './components/StageViewer';

export default function App() {
  const [models, setModels] = useState<ModelAsset[]>(MODEL_ASSETS);
  const [animations, setAnimations] = useState<AnimationAsset[]>(ANIMATION_ASSETS);
  const [modelIndex, setModelIndex] = useState(0);
  const [animationIndex, setAnimationIndex] = useState(0);
  const [replayTick, setReplayTick] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [pendingFbxFile, setPendingFbxFile] = useState<File | null>(null);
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
    }, 3000);
  }, []);

  // Merge refreshed catalog while preserving the currently active model & animation
  const applyRefreshedCatalog = useCallback(
    (nextModels: ModelAsset[], nextAnimations: AnimationAsset[], preserveCurrentUrl: boolean) => {
      setModels((prevModels) => {
        const currentName = activeModelNameRef.current;
        const prevActive = prevModels.find((m) => m.name === currentName);
        const merged = nextModels.map((item) =>
          preserveCurrentUrl && prevActive && item.name === prevActive.name
            ? { ...item, url: prevActive.url }
            : item
        );
        const nextIdx = merged.findIndex((m) => m.name === currentName);
        setModelIndex(nextIdx >= 0 ? nextIdx : 0);
        return merged;
      });

      setAnimations((prevAnims) => {
        const currentName = activeAnimNameRef.current;
        const prevActive = prevAnims.find((a) => a.name === currentName);
        const merged = nextAnimations.map((item) =>
          preserveCurrentUrl && prevActive && item.name === prevActive.name
            ? { ...item, url: prevActive.url }
            : item
        );
        const nextIdx = merged.findIndex((a) => a.name === currentName);
        setAnimationIndex(nextIdx >= 0 ? nextIdx : 0);
        return merged;
      });
    },
    []
  );

  // Sync live project catalog on initial load
  useEffect(() => {
    let cancelled = false;
    fetchAssetCatalog()
      .then((catalog) => {
        if (cancelled) return;
        applyRefreshedCatalog(catalog.models, catalog.animations, true);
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
      showHint('当前仅有 1 个模型，可点击右侧「上传 FBX」添加新模型');
      return;
    }
    setModelIndex((prev) => (prev + 1) % models.length);
  }, [models.length, showHint]);

  const handleCycleAnimation = useCallback(() => {
    if (animations.length <= 1) {
      setReplayTick((prev) => prev + 1);
      showHint(`当前仅有「${activeAnimation.name}」动作，已重播；可点击「上传 FBX」添加新动作`);
      return;
    }
    setAnimationIndex((prev) => (prev + 1) % animations.length);
  }, [animations.length, activeAnimation.name, showHint]);

  const handleSelectFbxFile = useCallback(
    (file: File) => {
      if (!file.name.toLowerCase().endsWith('.fbx')) {
        showHint('请选择 .fbx 格式的 3D 模型或动作文件');
        return;
      }
      setPendingFbxFile(file);
    },
    [showHint]
  );

  const handleSubmitSplit = useCallback(
    async (payload: UploadedAssetsPayload) => {
      const response = await uploadSplitAssets(payload);
      const savedCurrentModel =
        Boolean(response.saved.model) && response.saved.model === activeModelNameRef.current;
      const savedCurrentAnim =
        Boolean(response.saved.animation) &&
        response.saved.animation === activeAnimNameRef.current;

      applyRefreshedCatalog(
        response.catalog.models,
        response.catalog.animations,
        !savedCurrentModel && !savedCurrentAnim
      );

      const parts: string[] = [];
      if (response.saved.model) parts.push(`模型 ${response.saved.model}`);
      if (response.saved.animation) parts.push(`动作 ${response.saved.animation}`);
      showHint(`已保存到项目：${parts.join('、')}，可点击切换预览`);
    },
    [applyRefreshedCatalog, showHint]
  );

  const handleDeleteAsset = useCallback(
    async (type: AssetCategory, name: string) => {
      const response = await deleteProjectAsset(type, name);
      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, true);
      const label = type === 'models' ? '模型' : '动作';
      showHint(`已从项目中删除${label}「${name}」`);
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
        notice={errorMessage ?? hintMessage}
        onCycleModel={handleCycleModel}
        onCycleAnimation={handleCycleAnimation}
        onSelectFbxFile={handleSelectFbxFile}
        onOpenManager={() => setManagerOpen(true)}
      />

      <FbxUploadModal
        file={pendingFbxFile}
        existingModelNames={models.map((m) => m.name)}
        existingAnimationNames={animations.map((a) => a.name)}
        onClose={() => setPendingFbxFile(null)}
        onSubmitSplit={handleSubmitSplit}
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
