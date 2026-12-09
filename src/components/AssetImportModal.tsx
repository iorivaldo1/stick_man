import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Box,
  CheckCircle2,
  FileUp,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Server,
  Upload,
  X,
} from 'lucide-react';
import {
  classifyAnimationByName,
  getPresetCategoryLabel,
  type AnimationCategoryDef,
} from '../assets/animationCategories';
import {
  checkRemoteStorageStatus,
  clearAdminToken,
  formatFileSize,
  getAdminToken,
  verifyAdminToken,
  type RemoteStorageStatus,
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
  animationCategoryId?: string;
}

interface AssetImportModalProps {
  open: boolean;
  existingModelNames: string[];
  existingAnimationNames: string[];
  categories: AnimationCategoryDef[];
  onClose: () => void;
  onSubmitCloudUpload: (
    payload: UploadedAssetsPayload,
    onProgress: (info: UploadProgressInfo) => void
  ) => Promise<void>;
}

export default function AssetImportModal({
  open,
  existingModelNames,
  existingAnimationNames,
  categories,
  onClose,
  onSubmitCloudUpload,
}: AssetImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Spring Boot cloud server connection & admin unlock state
  const [serverStatus, setServerStatus] = useState<RemoteStorageStatus | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [isVerifyingToken, setIsVerifyingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(Boolean(getAdminToken()));

  // Local FBX / GLB parse & upload state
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
  const [selectedAnimCategory, setSelectedAnimCategory] = useState('');
  const [clipIndex, setClipIndex] = useState(0);

  const probeServer = useCallback(async () => {
    setCheckingServer(true);
    try {
      const status = await checkRemoteStorageStatus();
      setServerStatus(status);
    } finally {
      setCheckingServer(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setSession(null);
      setParseError(null);
      setSubmitError(null);
      setUploadProgress(null);
      setIsDragging(false);
      setTokenInput('');
      setTokenError(null);
      setSelectedAnimCategory('');
      return;
    }

    setIsUnlocked(Boolean(getAdminToken()));
    void probeServer();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isSubmitting, onClose, probeServer]);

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
        setSelectedAnimCategory('');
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
    if (isSubmitting) return;
    handlePickFile(event.dataTransfer.files?.[0]);
  };

  const handleVerifyToken = async () => {
    setIsVerifyingToken(true);
    setTokenError(null);
    try {
      await verifyAdminToken(tokenInput);
      setIsUnlocked(true);
      setTokenInput('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '口令验证失败';
      setTokenError(msg);
    } finally {
      setIsVerifyingToken(false);
    }
  };

  const handleLockToken = () => {
    clearAdminToken();
    setIsUnlocked(false);
  };

  const trimmedModelName = modelName.trim();
  const trimmedAnimName = animationName.trim();
  const modelNameValid = !saveModel || isValidAssetName(trimmedModelName);
  const animNameValid = !saveAnimation || isValidAssetName(trimmedAnimName);
  const hasAnySelected = saveModel || saveAnimation;
  const serverReady = Boolean(serverStatus?.connected);
  const authSatisfied = !serverStatus?.authRequired || isUnlocked;

  const canSubmit =
    Boolean(session) &&
    serverReady &&
    authSatisfied &&
    !isParsing &&
    !isSubmitting &&
    hasAnySelected &&
    modelNameValid &&
    animNameValid;

  const modelWillOverwrite =
    saveModel && Boolean(trimmedModelName) && existingModelNames.includes(trimmedModelName);
  const animWillOverwrite =
    saveAnimation && Boolean(trimmedAnimName) && existingAnimationNames.includes(trimmedAnimName);

  const handleConfirmUpload = async () => {
    if (!session || !canSubmit) return;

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

      await onSubmitCloudUpload(
        {
          modelName: saveModel ? trimmedModelName : undefined,
          modelGlb: exported.modelGlb,
          animationName: saveAnimation ? trimmedAnimName : undefined,
          animationGlb: exported.animationGlb,
          animationCategoryId:
            saveAnimation && selectedAnimCategory ? selectedAnimCategory : undefined,
        },
        (progress) => setUploadProgress(progress)
      );

      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传至云服务器失败，请重试';
      setSubmitError(msg);
      if (!getAdminToken()) {
        setIsUnlocked(false);
      }
    } finally {
      setIsSubmitting(false);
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
              上传模型与动作至云服务器
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              所有上传文件直传 Spring Boot 云服务器（4 MB 分片 · 最高 500 MB），不写入本项目目录
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Cloud server connection status strip */}
        <div className="border-b border-white/10 bg-[#10131a] px-5 py-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Server className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              {checkingServer ? (
                <span className="text-slate-400">正在检测 Spring Boot 云服务器连接…</span>
              ) : serverStatus?.connected ? (
                <span className="truncate text-emerald-300" title={serverStatus.baseUrl}>
                  云服务器已连接 · {serverStatus.baseUrl.replace(/^https?:\/\//, '')}
                </span>
              ) : serverStatus?.configured ? (
                <span className="truncate text-amber-300" title={serverStatus.baseUrl}>
                  无法连接 {serverStatus.baseUrl.replace(/^https?:\/\//, '')} · {serverStatus.error}
                </span>
              ) : (
                <span className="truncate text-amber-300">
                  未配置云服务器地址（VITE_API_BASE_URL）
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={checkingServer || isSubmitting}
              onClick={() => void probeServer()}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${checkingServer ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>重测</span>
            </button>
          </div>

          {!checkingServer && serverStatus && !serverStatus.configured && (
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
              请先将仓库内的 <code className="text-slate-200">springboot-storage/</code>{' '}
              部署到你的云服务器，再在前端环境变量中配置{' '}
              <code className="text-slate-200">VITE_API_BASE_URL=https://你的域名</code>。
            </p>
          )}
        </div>

        {/* Modal body */}
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {/* Admin write-access unlock section when Spring Boot requires Bearer token */}
          {serverStatus?.connected && serverStatus.authRequired && (
            <div className="rounded-lg border border-white/10 bg-[#0f1218] p-3">
              {isUnlocked ? (
                <div className="flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>管理员写权限已解锁 · 仅本次页面内存有效</span>
                  </div>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleLockToken}
                    className="inline-flex items-center gap-1 text-slate-400 transition-colors hover:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    <span>锁定</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <label
                    htmlFor="admin-token-input"
                    className="flex items-center gap-1.5 text-xs font-medium text-slate-300"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>验证云服务器管理员口令以开启上传</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="admin-token-input"
                      type="password"
                      value={tokenInput}
                      disabled={isVerifyingToken}
                      onChange={(e) => {
                        setTokenInput(e.target.value);
                        setTokenError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleVerifyToken();
                        }
                      }}
                      placeholder="输入 Spring Boot 的 GLB_STORAGE_TOKEN"
                      className="flex-1 min-w-0 rounded-lg border border-white/15 bg-[#14171f] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={isVerifyingToken || !tokenInput.trim()}
                      onClick={() => void handleVerifyToken()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#1b202c] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-[#252c3b] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isVerifyingToken ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" aria-hidden="true" />
                      ) : (
                        <span>验证</span>
                      )}
                    </button>
                  </div>
                  {tokenError && <p className="text-xs text-red-300">{tokenError}</p>}
                </div>
              )}
            </div>
          )}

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
                浏览器本地 3D 预览拆解 · 4 MB 分片直传至云服务器 · 最高支持 500 MB
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0f1218] px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-100" title={selectedFile.name}>
                  {selectedFile.name}
                </p>
                <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                  {formatFileSize(selectedFile.size)} · 4 MB 分片直传云服务器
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
                    GLB 模型将保留原始贴图与压缩无损直传云服务器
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
                    <span className="text-sm font-medium text-slate-100">保存为云端模型</span>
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
                        云端或目录中已存在同名模型，确认上传将覆盖更新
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
                    <span className="text-sm font-medium text-slate-100">保存为云端动作</span>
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
                        已存在同名动作，确认上传将覆盖更新
                      </p>
                    ) : null}

                    <div className="flex items-center gap-2 pt-0.5">
                      <label
                        htmlFor="upload-anim-category"
                        className="text-xs text-slate-400 whitespace-nowrap shrink-0"
                      >
                        动作分类
                      </label>
                      <select
                        id="upload-anim-category"
                        value={selectedAnimCategory}
                        disabled={isSubmitting}
                        onChange={(e) => setSelectedAnimCategory(e.target.value)}
                        className="flex-1 min-w-0 rounded-lg border border-white/15 bg-[#0f1218] px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                      >
                        <option value="">
                          自动识别（{getPresetCategoryLabel(classifyAnimationByName(trimmedAnimName))}）
                        </option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.label}
                            {!cat.builtin ? '（自定义）' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {!hasAnySelected && (
                <p className="text-xs text-amber-300">
                  请至少勾选「保存为云端模型」或「保存为云端动作」其中一项。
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

        {/* Modal footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-white/10 px-5 py-3.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="min-h-[40px] rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            取消
          </button>

          <button
            type="button"
            onClick={() => void handleConfirmUpload()}
            disabled={!canSubmit}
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
                <span>上传至云服务器</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
