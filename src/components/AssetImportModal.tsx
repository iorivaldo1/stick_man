import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Box,
  CheckCircle2,
  Cloud,
  FileUp,
  Link2,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatFileSize,
  inspectDriveLink,
  type AssetCategory,
  type DriveInspectResult,
  type UploadProgressInfo,
} from '../assets/assetCatalog';
import {
  isValidAssetName,
  parseAssetFile,
  type ParsedFbxSession,
  type SplitExportResult,
} from '../three/fbxSplitter';
import FbxPreviewCanvas from './FbxPreviewCanvas';

export interface UploadedAssetsPayload {
  modelName?: string;
  modelGlb?: Blob;
  animationName?: string;
  animationGlb?: Blob;
}

export interface RegisterDrivePayload {
  urlOrId: string;
  category: AssetCategory;
  name: string;
}

interface AssetImportModalProps {
  open: boolean;
  existingModelNames: string[];
  existingAnimationNames: string[];
  onClose: () => void;
  onSubmitLocalUpload: (
    payload: UploadedAssetsPayload,
    onProgress: (info: UploadProgressInfo) => void
  ) => Promise<void>;
  onSubmitDriveRegister: (payload: RegisterDrivePayload) => Promise<void>;
}

type ImportTab = 'local' | 'gdrive';

export default function AssetImportModal({
  open,
  existingModelNames,
  existingAnimationNames,
  onClose,
  onSubmitLocalUpload,
  onSubmitDriveRegister,
}: AssetImportModalProps) {
  const [activeTab, setActiveTab] = useState<ImportTab>('local');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Local file upload state (FBX or GLB)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [session, setSession] = useState<ParsedFbxSession | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);

  const [saveModel, setSaveModel] = useState(false);
  const [modelName, setModelName] = useState('');
  const [saveAnimation, setSaveAnimation] = useState(false);
  const [animationName, setAnimationName] = useState('');
  const [clipIndex, setClipIndex] = useState(0);

  // Google Drive public share link state
  const [driveUrl, setDriveUrl] = useState('');
  const [isInspecting, setIsInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<DriveInspectResult | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveCategory, setDriveCategory] = useState<AssetCategory>('models');
  const [driveAssetName, setDriveAssetName] = useState('');
  const [isRegisteringDrive, setIsRegisteringDrive] = useState(false);

  const isBusy = isSubmitting || isRegisteringDrive;

  // Reset modal state when closed
  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setSession(null);
      setParseError(null);
      setSubmitError(null);
      setUploadProgress(null);
      setIsDragging(false);
      setDriveUrl('');
      setInspectResult(null);
      setDriveError(null);
      setDriveAssetName('');
      setDriveCategory('models');
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isBusy, onClose]);

  // Parse selected local FBX or GLB file
  useEffect(() => {
    if (!selectedFile) {
      setSession(null);
      setParseError(null);
      setSubmitError(null);
      return;
    }

    let cancelled = false;
    let activeSession: ParsedFbxSession | null = null;

    setIsParsing(true);
    setParseError(null);
    setSubmitError(null);
    setUploadProgress(null);
    setSession(null);

    parseAssetFile(selectedFile)
      .then((parsed) => {
        if (cancelled) {
          parsed.dispose();
          return;
        }
        activeSession = parsed;
        setSession(parsed);
        setSaveModel(parsed.hasModel);
        setModelName(parsed.defaultModelName);
        setSaveAnimation(parsed.clips.length > 0 && (!parsed.hasModel || parsed.fileKind === 'fbx'));
        setAnimationName(parsed.defaultAnimationName);
        setClipIndex(0);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '解析文件失败，请确认格式有效';
        setParseError(msg);
      })
      .finally(() => {
        if (!cancelled) {
          setIsParsing(false);
        }
      });

    return () => {
      cancelled = true;
      if (activeSession) {
        activeSession.dispose();
      }
    };
  }, [selectedFile]);

  if (!open) return null;

  const handlePickFile = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.fbx') && !lower.endsWith('.glb')) {
      setParseError('仅支持 .fbx 或 .glb 格式的 3D 模型与动作文件');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    handlePickFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (isBusy) return;
    handlePickFile(event.dataTransfer.files?.[0]);
  };

  // Local upload validation
  const trimmedModelName = modelName.trim();
  const trimmedAnimName = animationName.trim();
  const modelNameValid = !saveModel || isValidAssetName(trimmedModelName);
  const animNameValid = !saveAnimation || isValidAssetName(trimmedAnimName);
  const hasAnySelected = saveModel || saveAnimation;
  const canSubmitLocal =
    Boolean(session) &&
    !isParsing &&
    !isSubmitting &&
    hasAnySelected &&
    modelNameValid &&
    animNameValid;

  const modelWillOverwrite =
    saveModel && Boolean(trimmedModelName) && existingModelNames.includes(trimmedModelName);
  const animWillOverwrite =
    saveAnimation && Boolean(trimmedAnimName) && existingAnimationNames.includes(trimmedAnimName);

  const handleConfirmLocalUpload = async () => {
    if (!session || !canSubmitLocal) return;

    setIsSubmitting(true);
    setSubmitError(null);
    setUploadProgress(null);

    try {
      const exported: SplitExportResult = await session.exportGlbs({
        saveModel,
        modelName: trimmedModelName,
        saveAnimation,
        animationName: trimmedAnimName,
        clipIndex,
      });

      await onSubmitLocalUpload(
        {
          modelName: saveModel ? trimmedModelName : undefined,
          modelGlb: exported.modelGlb,
          animationName: saveAnimation ? trimmedAnimName : undefined,
          animationGlb: exported.animationGlb,
        },
        (progress) => setUploadProgress(progress)
      );

      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '分片上传或保存失败，请重试';
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Google Drive inspect & register handlers
  const handleInspectDrive = async () => {
    const trimmed = driveUrl.trim();
    if (!trimmed) {
      setDriveError('请先粘贴 Google 网盘公开分享链接');
      return;
    }

    setIsInspecting(true);
    setDriveError(null);
    setInspectResult(null);

    try {
      const result = await inspectDriveLink(trimmed);
      setInspectResult(result);
      setDriveAssetName(result.suggestedName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '检测网盘链接失败，请确认权限已公开';
      setDriveError(msg);
    } finally {
      setIsInspecting(false);
    }
  };

  const trimmedDriveName = driveAssetName.trim();
  const driveNameValid = isValidAssetName(trimmedDriveName);
  const driveWillOverwrite =
    Boolean(trimmedDriveName) &&
    (driveCategory === 'models'
      ? existingModelNames.includes(trimmedDriveName)
      : existingAnimationNames.includes(trimmedDriveName));
  const canRegisterDrive =
    Boolean(inspectResult) && !isInspecting && !isRegisteringDrive && driveNameValid;

  const handleConfirmDriveRegister = async () => {
    if (!inspectResult || !canRegisterDrive) return;

    setIsRegisteringDrive(true);
    setDriveError(null);

    try {
      await onSubmitDriveRegister({
        urlOrId: inspectResult.fileId,
        category: driveCategory,
        name: trimmedDriveName,
      });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '添加网盘资产失败，请重试';
      setDriveError(msg);
    } finally {
      setIsRegisteringDrive(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-import-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4 py-6"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        {/* Modal header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="asset-import-modal-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              添加 3D 模型与动作
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              支持本地分片上传大体积 FBX / GLB（最高 500 MB），或挂载 Google 网盘公开链接
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Segmented tab bar */}
        <div className="border-b border-white/10 px-5 py-3 shrink-0">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0f1218] p-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setActiveTab('local')}
              className={`inline-flex min-h-[36px] items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'local'
                  ? 'bg-[#1f2532] text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Upload className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span>本地上传 (FBX / GLB)</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setActiveTab('gdrive')}
              className={`inline-flex min-h-[36px] items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'gdrive'
                  ? 'bg-[#1f2532] text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cloud className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span>Google 网盘公开链接</span>
            </button>
          </div>
        </div>

        {/* Modal body */}
        <div className="overflow-y-auto px-5 py-4">
          {activeTab === 'local' ? (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".fbx,.glb"
                onChange={handleFileInputChange}
                className="hidden"
                aria-hidden="true"
                tabIndex={-1}
              />

              {/* File picker dropzone */}
              {!selectedFile ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors cursor-pointer ${
                    isDragging
                      ? 'border-sky-400 bg-sky-400/10'
                      : 'border-white/15 bg-[#0f1218] hover:border-white/25 hover:bg-white/[0.02]'
                  }`}
                >
                  <FileUp className="h-7 w-7 text-sky-400" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-slate-100">
                    点击选择或拖拽 .fbx / .glb 文件到此处
                  </p>
                  <p className="mt-1.5 text-xs text-slate-400">
                    自动启用 4 MB 分片传输，突破 20 MB 限制 · 单文件最高 500 MB
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0f1218] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-100" title={selectedFile.name}>
                      {selectedFile.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                      {formatFileSize(selectedFile.size)} · 4 MB 分片上传
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[32px] rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    更换文件
                  </button>
                </div>
              )}

              {isParsing && (
                <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-sky-400" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-200">
                    正在解析 3D 模型与骨骼动作…
                  </p>
                  <p className="text-xs text-slate-400">大体积文件在本地解析可能需要数秒</p>
                </div>
              )}

              {!isParsing && parseError && (
                <div className="flex items-start gap-3 rounded-lg border border-red-400/25 bg-red-500/10 p-3.5 text-sm text-red-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-medium">无法解析该文件</p>
                    <p className="mt-1 text-xs text-red-200/80">{parseError}</p>
                  </div>
                </div>
              )}

              {!isParsing && session && (
                <div className="space-y-4">
                  <FbxPreviewCanvas session={session} clipIndex={clipIndex} />

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                      <span>{session.fileKind.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{session.meshCount} 个网格</span>
                      <span aria-hidden="true">·</span>
                      <span>{session.boneCount} 根骨骼</span>
                      <span aria-hidden="true">·</span>
                      <span>{session.clips.length} 段动画</span>
                    </div>
                    {session.fileKind === 'glb' && session.hasModel && (
                      <p className="text-xs text-slate-500">
                        GLB 模型将保留原始压缩与贴图无损分片直传，无需二次转码
                      </p>
                    )}
                  </div>

                  {/* Save Model option */}
                  <div className="space-y-2.5 border-t border-white/10 pt-4">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={saveModel}
                          disabled={!session.hasModel || isSubmitting}
                          onChange={(e) => setSaveModel(e.target.checked)}
                          className="h-4 w-4 rounded border-white/20 bg-slate-900 text-sky-400 focus:ring-sky-400/70 disabled:opacity-40"
                        />
                        <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                        <span className="text-sm font-medium text-slate-100">保存为模型</span>
                      </span>
                      {!session.hasModel && (
                        <span className="text-xs text-slate-500">未检测到网格</span>
                      )}
                    </label>

                    {saveModel && (
                      <div className="pl-6.5 space-y-1.5">
                        <input
                          type="text"
                          value={modelName}
                          disabled={isSubmitting}
                          onChange={(e) => setModelName(e.target.value)}
                          placeholder="输入模型名称，例如 soldier"
                          className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                        />
                        {!modelNameValid ? (
                          <p className="text-xs text-red-300">
                            名称仅支持中英文、数字、下划线和短横线
                          </p>
                        ) : modelWillOverwrite ? (
                          <p className="text-xs text-amber-300">
                            已存在同名模型，确认保存将覆盖更新
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {/* Save Animation option */}
                  <div className="space-y-2.5 border-t border-white/10 pt-4">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={saveAnimation}
                          disabled={session.clips.length === 0 || isSubmitting}
                          onChange={(e) => setSaveAnimation(e.target.checked)}
                          className="h-4 w-4 rounded border-white/20 bg-slate-900 text-sky-400 focus:ring-sky-400/70 disabled:opacity-40"
                        />
                        <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                        <span className="text-sm font-medium text-slate-100">保存为动作</span>
                      </span>
                      {session.clips.length === 0 && (
                        <span className="text-xs text-slate-500">未检测到动画</span>
                      )}
                    </label>

                    {saveAnimation && (
                      <div className="pl-6.5 space-y-2">
                        {session.clips.length > 1 && (
                          <select
                            value={clipIndex}
                            disabled={isSubmitting}
                            onChange={(e) => setClipIndex(Number(e.target.value))}
                            aria-label="选择动画片段"
                            className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-xs text-slate-200 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                          >
                            {session.clips.map((clip) => (
                              <option key={clip.index} value={clip.index}>
                                {clip.name} ({clip.duration.toFixed(2)}s · {clip.trackCount} 轨道)
                              </option>
                            ))}
                          </select>
                        )}

                        <input
                          type="text"
                          value={animationName}
                          disabled={isSubmitting}
                          onChange={(e) => setAnimationName(e.target.value)}
                          placeholder="输入动作名称，例如 开火"
                          className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                        />
                        {!animNameValid ? (
                          <p className="text-xs text-red-300">
                            名称仅支持中英文、数字、下划线和短横线
                          </p>
                        ) : animWillOverwrite ? (
                          <p className="text-xs text-amber-300">
                            已存在同名动作，确认保存将覆盖更新
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {!hasAnySelected && (
                    <p className="text-xs text-amber-300">
                      请至少勾选「保存为模型」或「保存为动作」其中一项。
                    </p>
                  )}

                  {isSubmitting && uploadProgress && (
                    <div className="space-y-1.5 rounded-lg border border-white/10 bg-[#0f1218] p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-slate-200">
                          正在上传 {uploadProgress.label}
                        </span>
                        <span className="text-slate-400 tabular-nums shrink-0">
                          分片 {uploadProgress.chunkIndex}/{uploadProgress.totalChunks} ·{' '}
                          {uploadProgress.percent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full bg-sky-400 transition-[width] duration-150"
                          style={{ width: `${uploadProgress.percent}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {formatFileSize(uploadProgress.loadedBytes)} /{' '}
                        {formatFileSize(uploadProgress.totalBytes)}
                      </p>
                    </div>
                  )}

                  {submitError && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
                      <span>{submitError}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: Google Drive public share link */
            <div className="space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="gdrive-link-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  Google 网盘公开分享链接（.glb 文件）
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Link2
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      id="gdrive-link-input"
                      type="text"
                      value={driveUrl}
                      disabled={isInspecting || isRegisteringDrive}
                      onChange={(e) => {
                        setDriveUrl(e.target.value);
                        setInspectResult(null);
                        setDriveError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleInspectDrive();
                        }
                      }}
                      placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                      className="w-full rounded-lg border border-white/15 bg-[#0f1218] py-2 pr-3 pl-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isInspecting || isRegisteringDrive || !driveUrl.trim()}
                    onClick={() => void handleInspectDrive()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#1b202c] px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-[#252c3b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isInspecting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" aria-hidden="true" />
                        <span>检测中</span>
                      </>
                    ) : (
                      <span>检测链接</span>
                    )}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">
                  请先将 Google 网盘中的 `.glb` 文件共享权限设为「知道链接的任何人（查看者）」。后端将通过 4 MB 分片流式代理加载，所有访客免登录即可预览，并自动缓存到浏览器本地。
                </p>
              </div>

              {driveError && (
                <div className="flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                  <span className="leading-relaxed">{driveError}</span>
                </div>
              )}

              {inspectResult && (
                <div className="space-y-4 border-t border-white/10 pt-4">
                  <div className="flex items-start gap-2.5 rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-3">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-medium text-emerald-200">
                        链接验证通过，已确认为有效二进制 GLB 文件
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-200/80 tabular-nums">
                        {inspectResult.fileName && (
                          <>
                            <span className="truncate max-w-[200px]">{inspectResult.fileName}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>{formatFileSize(inspectResult.sizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{inspectResult.supportsRange ? '支持分片流式加载' : '支持流式加载'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Category selector */}
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-slate-300">添加到分类</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isRegisteringDrive}
                        onClick={() => setDriveCategory('models')}
                        className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                          driveCategory === 'models'
                            ? 'border-sky-400/60 bg-sky-400/15 text-slate-100'
                            : 'border-white/10 bg-[#0f1218] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Box className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        <span>角色模型</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRegisteringDrive}
                        onClick={() => setDriveCategory('animations')}
                        className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                          driveCategory === 'animations'
                            ? 'border-sky-400/60 bg-sky-400/15 text-slate-100'
                            : 'border-white/10 bg-[#0f1218] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Activity className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                        <span>骨骼动作</span>
                      </button>
                    </div>
                  </div>

                  {/* Display name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="gdrive-asset-name"
                      className="block text-xs font-medium text-slate-300"
                    >
                      展示名称
                    </label>
                    <input
                      id="gdrive-asset-name"
                      type="text"
                      value={driveAssetName}
                      disabled={isRegisteringDrive}
                      onChange={(e) => setDriveAssetName(e.target.value)}
                      placeholder="输入展示名称，例如 机甲战士"
                      className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                    />
                    {!driveNameValid ? (
                      <p className="text-xs text-red-300">
                        名称仅支持中英文、数字、下划线和短横线
                      </p>
                    ) : driveWillOverwrite ? (
                      <p className="text-xs text-amber-300">
                        已存在同名{driveCategory === 'models' ? '模型' : '动作'}，提交将更新关联链接
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-white/10 px-5 py-3.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="min-h-[40px] rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            取消
          </button>

          {activeTab === 'local' ? (
            <button
              type="button"
              onClick={() => void handleConfirmLocalUpload()}
              disabled={!canSubmitLocal}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 active:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>分片上传中…</span>
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>确认上传保存</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleConfirmDriveRegister()}
              disabled={!canRegisterDrive}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 active:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRegisteringDrive ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>添加中…</span>
                </>
              ) : (
                <>
                  <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>添加到展示台</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
