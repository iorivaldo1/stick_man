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
import { deleteCachedThumbnail } from './assets/modelThumbnailCache';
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
import AssetImportModal, {
  type UploadedAssetsPayload,
} from './components/AssetImportModal';
import AssetManagerModal, { type ManagerTab } from './components/AssetManagerModal';
import CameraPanel, { type CameraParams } from './components/CameraPanel';
import ControlDock from './components/ControlDock';
import ModelActionPopover, {
  type CategorizedAnimationItem,
} from './components/ModelActionPopover';
import ModelPickerModal from './components/ModelPickerModal';
import StageViewer, { type StageModelInstance } from './components/StageViewer';

let nextInstanceSeq = 1;
function createInstanceId(): string {
  return `stage-model-${nextInstanceSeq++}`;
}

export default function App() {
  const [models, setModels] = useState<ModelAsset[]>(MODEL_ASSETS);
  const [animations, setAnimations] = useState<AnimationAsset[]>(ANIMATION_ASSETS);

  const [stageInstances, setStageInstances] = useState<StageModelInstance[]>(() => {
    const initialModel = MODEL_ASSETS[0];
    if (!initialModel) return [];
    return [
      {
        instanceId: createInstanceId(),
        model: initialModel,
        position: { x: 0, z: 0 },
        rotationY: 0,
        animation: ANIMATION_ASSETS[0] ?? null,
        isPlaying: true,
      },
    ];
  });
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [draggingCatalogModel, setDraggingCatalogModel] = useState<{
    model: ModelAsset;
    index: number;
  } | null>(null);

  const [resetCameraTick, setResetCameraTick] = useState(0);
  const [cameraParams, setCameraParams] = useState<CameraParams | null>(null);
  const [globalIsPlaying, setGlobalIsPlaying] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hintMessage, setHintMessage] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerInitialTab, setManagerInitialTab] = useState<ManagerTab>('models');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  const [categoryStore, setCategoryStore] = useState<AnimationCategoryStore>(() =>
    loadAnimationCategoryStore()
  );
  const [managerCategoryId, setManagerCategoryId] = useState<string>('all');

  const [catalogLoading, setCatalogLoading] = useState(true);
  const hintTimerRef = useRef<number | null>(null);
  const popoverAnchorRef = useRef<HTMLDivElement | null>(null);
  const initialDefaultAnimAssignedRef = useRef(false);
  const selectedInstanceIdRef = useRef<string | null>(selectedInstanceId);
  selectedInstanceIdRef.current = selectedInstanceId;

  const selectedInstance = useMemo(
    () => stageInstances.find((inst) => inst.instanceId === selectedInstanceId) ?? null,
    [stageInstances, selectedInstanceId]
  );

  const primaryInstance = selectedInstance ?? stageInstances[0] ?? null;

  const placedCountByUrl = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const inst of stageInstances) {
      counts[inst.model.url] = (counts[inst.model.url] ?? 0) + 1;
    }
    return counts;
  }, [stageInstances]);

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

  const pickDefaultAnimation = useCallback((list: AnimationAsset[]): AnimationAsset | null => {
    if (list.length === 0) return null;
    const idleMatch = list.find((a) => /\bidle\b|breathing|standing|待机/i.test(a.name));
    return idleMatch ?? list[0];
  }, []);

  const applyRefreshedCatalog = useCallback(
    (
      nextModels: ModelAsset[],
      nextAnimations: AnimationAsset[],
      options?: {
        preserveCurrentUrl?: boolean;
        applyUploadedModelName?: string;
        applyUploadedAnimationName?: string;
      }
    ) => {
      const preserveCurrentUrl = options?.preserveCurrentUrl ?? true;

      setModels((prevModels) => {
        const prevByName = new Map(prevModels.map((m) => [m.name, m]));
        return nextModels.map((item) => {
          const prev = prevByName.get(item.name);
          if (preserveCurrentUrl && prev && item.name !== options?.applyUploadedModelName) {
            return { ...item, url: prev.url };
          }
          return item;
        });
      });

      setAnimations((prevAnims) => {
        const prevByName = new Map(prevAnims.map((a) => [a.name, a]));
        return nextAnimations.map((item) => {
          const prev = prevByName.get(item.name);
          if (preserveCurrentUrl && prev && item.name !== options?.applyUploadedAnimationName) {
            return { ...item, url: prev.url };
          }
          return item;
        });
      });

      // Keep stage instances synced with catalog additions/overwrites/deletions
      const modelByName = new Map(nextModels.map((m) => [m.name, m]));
      const animByName = new Map(nextAnimations.map((a) => [a.name, a]));
      const fallbackModel = nextModels[0] ?? null;
      const defaultAnim = pickDefaultAnimation(nextAnimations);

      setStageInstances((prevInstances) => {
        let updated = prevInstances
          .map((inst) => {
            const matchedModel = modelByName.get(inst.model.name);
            const nextModel = matchedModel
              ? preserveCurrentUrl && inst.model.name !== options?.applyUploadedModelName
                ? inst.model
                : matchedModel
              : fallbackModel;

            if (!nextModel) return null;

            let nextAnim = inst.animation;
            if (inst.animation) {
              const matchedAnim = animByName.get(inst.animation.name);
              if (!matchedAnim) {
                nextAnim = null;
              } else if (
                !preserveCurrentUrl ||
                inst.animation.name === options?.applyUploadedAnimationName
              ) {
                nextAnim = matchedAnim;
              }
            } else if (!initialDefaultAnimAssignedRef.current && defaultAnim) {
              nextAnim = defaultAnim;
            }

            return {
              ...inst,
              model: nextModel,
              animation: nextAnim,
            };
          })
          .filter((item): item is StageModelInstance => Boolean(item));

        if (!initialDefaultAnimAssignedRef.current && defaultAnim && updated.length > 0) {
          initialDefaultAnimAssignedRef.current = true;
        }

        // If user just uploaded a model or animation, apply it to the selected/primary instance
        const uploadedModel = options?.applyUploadedModelName
          ? modelByName.get(options.applyUploadedModelName)
          : undefined;
        const uploadedAnim = options?.applyUploadedAnimationName
          ? animByName.get(options.applyUploadedAnimationName)
          : undefined;

        if (uploadedModel || uploadedAnim) {
          if (updated.length === 0 && (uploadedModel || fallbackModel)) {
            updated = [
              {
                instanceId: createInstanceId(),
                model: uploadedModel ?? fallbackModel!,
                position: { x: 0, z: 0 },
                rotationY: 0,
                animation: uploadedAnim ?? defaultAnim,
                isPlaying: true,
              },
            ];
          } else {
            const targetId = selectedInstanceIdRef.current ?? updated[0]?.instanceId;
            updated = updated.map((inst) =>
              inst.instanceId === targetId
                ? {
                    ...inst,
                    model: uploadedModel ?? inst.model,
                    animation: uploadedAnim ?? inst.animation,
                    isPlaying: uploadedAnim ? true : inst.isPlaying,
                  }
                : inst
            );
          }
        }

        return updated;
      });
    },
    [pickDefaultAnimation]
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

  const handleTogglePlay = useCallback(() => {
    setGlobalIsPlaying((prev) => !prev);
  }, []);

  // Spacebar toggles Play / Pause when not typing or inside a modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || importOpen || managerOpen) return;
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
  }, [importOpen, managerOpen, handleTogglePlay]);

  const handleMoveInstance = useCallback(
    (instanceId: string, position: { x: number; z: number }) => {
      setStageInstances((prev) =>
        prev.map((inst) =>
          inst.instanceId === instanceId ? { ...inst, position } : inst
        )
      );
    },
    []
  );

  const handleDropModelAtPosition = useCallback(
    (modelIndex: number, position: { x: number; z: number }) => {
      const targetModel = models[modelIndex];
      if (!targetModel) return;
      const defaultAnim = pickDefaultAnimation(animations);
      const newInstance: StageModelInstance = {
        instanceId: createInstanceId(),
        model: targetModel,
        position,
        rotationY: 0,
        animation: defaultAnim,
        isPlaying: true,
      };
      setStageInstances((prev) => [...prev, newInstance]);
      setDraggingCatalogModel(null);
      showHint(`已将「${targetModel.name}」放置到棋盘，单击模型可单独选择动作`);
    },
    [models, animations, pickDefaultAnimation, showHint]
  );

  const handleSelectModelFromPicker = useCallback(
    (modelIndex: number) => {
      const targetModel = models[modelIndex];
      if (!targetModel) return;

      setStageInstances((prev) => {
        if (prev.length === 0) {
          return [
            {
              instanceId: createInstanceId(),
              model: targetModel,
              position: { x: 0, z: 0 },
              rotationY: 0,
              animation: pickDefaultAnimation(animations),
              isPlaying: true,
            },
          ];
        }
        const targetId = selectedInstanceId ?? prev[0].instanceId;
        return prev.map((inst) =>
          inst.instanceId === targetId ? { ...inst, model: targetModel } : inst
        );
      });
    },
    [models, animations, selectedInstanceId, pickDefaultAnimation]
  );

  const handleSelectInstanceAnimation = useCallback(
    (instanceId: string, animation: AnimationAsset | null) => {
      setStageInstances((prev) =>
        prev.map((inst) =>
          inst.instanceId === instanceId
            ? { ...inst, animation, isPlaying: Boolean(animation) }
            : inst
        )
      );
      if (animation && !globalIsPlaying) {
        setGlobalIsPlaying(true);
      }
    },
    [globalIsPlaying]
  );

  const handleSelectModelForInstance = useCallback(
    (instanceId: string, model: ModelAsset) => {
      setStageInstances((prev) =>
        prev.map((inst) =>
          inst.instanceId === instanceId ? { ...inst, model } : inst
        )
      );
    },
    []
  );

  const handleRotateInstance = useCallback((instanceId: string, deltaDeg: number) => {
    const deltaRad = (deltaDeg * Math.PI) / 180;
    setStageInstances((prev) =>
      prev.map((inst) =>
        inst.instanceId === instanceId
          ? { ...inst, rotationY: inst.rotationY - deltaRad }
          : inst
      )
    );
  }, []);

  const handleResetInstanceRotation = useCallback((instanceId: string) => {
    setStageInstances((prev) =>
      prev.map((inst) =>
        inst.instanceId === instanceId ? { ...inst, rotationY: 0 } : inst
      )
    );
  }, []);

  const handleToggleInstancePlay = useCallback(
    (instanceId: string) => {
      const target = stageInstances.find((inst) => inst.instanceId === instanceId);
      if (!target) return;

      // If this model currently has no animation assigned, assign the default animation & play
      if (!target.animation) {
        const defaultAnim = pickDefaultAnimation(animations);
        if (!defaultAnim) {
          showHint('云端暂无可用动作');
          return;
        }
        setStageInstances((prev) =>
          prev.map((inst) =>
            inst.instanceId === instanceId
              ? { ...inst, animation: defaultAnim, isPlaying: true }
              : inst
          )
        );
        if (!globalIsPlaying) setGlobalIsPlaying(true);
        return;
      }

      // If global stage is paused, resuming this model also unpauses global playback
      if (!globalIsPlaying) {
        setGlobalIsPlaying(true);
        setStageInstances((prev) =>
          prev.map((inst) =>
            inst.instanceId === instanceId ? { ...inst, isPlaying: true } : inst
          )
        );
        return;
      }

      setStageInstances((prev) =>
        prev.map((inst) =>
          inst.instanceId === instanceId ? { ...inst, isPlaying: !inst.isPlaying } : inst
        )
      );
    },
    [stageInstances, animations, globalIsPlaying, pickDefaultAnimation, showHint]
  );

  const handleRemoveInstance = useCallback(
    (instanceId: string) => {
      setStageInstances((prev) => prev.filter((inst) => inst.instanceId !== instanceId));
      setSelectedInstanceId((prev) => (prev === instanceId ? null : prev));
      showHint('已从棋盘移除该模型');
    },
    [showHint]
  );

  const handleSelectAnimationFromManager = useCallback(
    (animIndex: number) => {
      const targetAnim = animations[animIndex];
      if (!targetAnim) return;
      const targetId = selectedInstanceId ?? stageInstances[0]?.instanceId;
      if (!targetId) return;
      handleSelectInstanceAnimation(targetId, targetAnim);
    },
    [animations, selectedInstanceId, stageInstances, handleSelectInstanceAnimation]
  );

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
      if (managerCategoryId === categoryId) {
        setManagerCategoryId('all');
      }
      showHint(`已删除自定义分类「${label}」，相关动作已恢复自动归类`);
    },
    [allCategories, categoryStore, managerCategoryId, showHint]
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

  const handleOpenManager = useCallback((tab: ManagerTab = 'models') => {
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
      }

      applyRefreshedCatalog(response.catalog.models, response.catalog.animations, {
        preserveCurrentUrl: true,
        applyUploadedModelName: response.saved.model,
        applyUploadedAnimationName: response.saved.animation,
      });

      const parts: string[] = [];
      if (response.saved.model) parts.push(`模型 ${response.saved.model}`);
      if (response.saved.animation) parts.push(`动作 ${response.saved.animation}`);
      showHint(`已上传至云服务器并应用：${parts.join('、')}`);
    },
    [applyRefreshedCatalog, handleSetAnimationCategory, showHint]
  );

  const handleDeleteRemoteAsset = useCallback(
    async (type: AssetCategory, name: string, url: string) => {
      const response = await deleteRemoteAsset(type, name);
      await deleteCachedGlb(url);
      if (type === 'models') {
        await deleteCachedThumbnail(url);
      }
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
        instances={stageInstances}
        selectedInstanceId={selectedInstanceId}
        globalIsPlaying={globalIsPlaying}
        resetCameraTick={resetCameraTick}
        draggingModelFromCatalog={draggingCatalogModel?.model ?? null}
        draggingModelIndex={draggingCatalogModel?.index ?? null}
        popoverAnchorRef={popoverAnchorRef}
        onSelectInstance={setSelectedInstanceId}
        onMoveInstance={handleMoveInstance}
        onDropModelAtPosition={handleDropModelAtPosition}
        onLoadingChange={setIsLoading}
        onDownloadProgress={setDownloadProgress}
        onError={setErrorMessage}
        onCameraChange={setCameraParams}
      />

      <ModelActionPopover
        anchorRef={popoverAnchorRef}
        instance={selectedInstance}
        globalIsPlaying={globalIsPlaying}
        canRemove={stageInstances.length > 1}
        models={models}
        categorizedAnimations={categorizedAnimations}
        categories={allCategories}
        categoryCounts={categoryCounts}
        catalogLoading={catalogLoading}
        onSelectModelForInstance={handleSelectModelForInstance}
        onSelectAnimation={handleSelectInstanceAnimation}
        onToggleInstancePlay={handleToggleInstancePlay}
        onRotateInstance={handleRotateInstance}
        onResetInstanceRotation={handleResetInstanceRotation}
        onRemoveInstance={handleRemoveInstance}
        onOpenCategoryManager={() => handleOpenManager('animations')}
        onClose={() => setSelectedInstanceId(null)}
      />

      <CameraPanel
        params={cameraParams}
        onResetCamera={() => setResetCameraTick((prev) => prev + 1)}
      />

      <ModelPickerModal
        open={modelPickerOpen}
        models={models}
        activeModelUrl={primaryInstance?.model.url ?? null}
        placedCountByUrl={placedCountByUrl}
        isStageLoading={isLoading}
        suppressEscape={importOpen || managerOpen}
        onDragModelStart={(model) => {
          const idx = models.findIndex((m) => m.id === model.id);
          setDraggingCatalogModel(idx >= 0 ? { model, index: idx } : null);
        }}
        onDragModelEnd={() => setDraggingCatalogModel(null)}
        onClose={() => setModelPickerOpen(false)}
      />

      <ControlDock
        stageModelCount={stageInstances.length}
        catalogModelCount={models.length}
        selectedModelName={selectedInstance?.model.name ?? null}
        isPlaying={globalIsPlaying}
        isLoading={isLoading}
        downloadProgress={downloadProgress}
        notice={errorMessage ?? hintMessage}
        modelPickerOpen={modelPickerOpen}
        onTogglePlay={handleTogglePlay}
        onToggleModelPicker={() => setModelPickerOpen((prev) => !prev)}
        onOpenImport={() => setImportOpen(true)}
        onOpenManager={handleOpenManager}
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
        selectedCategoryId={managerCategoryId}
        activeModelName={primaryInstance?.model.name ?? ''}
        activeAnimationName={primaryInstance?.animation?.name ?? ''}
        onClose={() => setManagerOpen(false)}
        onSelectModel={handleSelectModelFromPicker}
        onSelectAnimation={handleSelectAnimationFromManager}
        onSelectCategory={setManagerCategoryId}
        onCreateCategory={handleCreateCategory}
        onDeleteCategory={handleDeleteCategory}
        onSetAnimationCategory={handleSetAnimationCategory}
        onDeleteRemoteAsset={handleDeleteRemoteAsset}
      />
    </main>
  );
}
